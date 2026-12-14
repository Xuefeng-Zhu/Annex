import { kvs } from '@forge/kvs';
import { claimWriteLock, issueClaims, verifyIssueAsUser } from './claim-store';
import { releaseDecision, reviewHash, type ComparisonBasis, type ReleaseChoice,
  type RetestEvidence, type ReleaseDecision, type ReleaseRecord } from './core/decision';
import { confluenceAvailable, publishReport } from './confluence';
import { renderReport, type ReportData } from './core/report';
import { runSample, sampleAgentId } from './core/sample';
import { signRun, type SignatureRecord } from './core/signature';
import { buildSuite, compareRuns, runValidation, type RunComparison, type ValidationRun, type ValidationSuite } from './core/validation';
import { createAgentVersion, sha256, sortKeys, type AgentConfig, type AgentVersion } from './core/version';
import { readResolvedTickets, requireProjectAdmin, requireReleaseAdmin, requireVisibleIssues, searchIssues } from './jira';
import { deleteSampleIssues, seedSampleIssues } from './jira-sample';
import { attachReport, createGxpIssue, type CreatedIssue } from './jira-work';
import { listByPrefix, putOnce, withStorageLock } from './storage';

export const liveAgentId = 'annex-live';

export interface StoredRun {
  agentId: string;
  owner: string;
  version: AgentVersion;
  run: ValidationRun;
  comparison?: RunComparison;
  comparisonBasis?: ComparisonBasis;
  unresolvedClaims?: number;
  synthetic?: boolean;
  referenceRunId?: string;
  retest?: RetestEvidence;
  sourceIssues?: Record<string, string>;
}

const runPrefix = (project: string, agent = '') => `run:${project}:${agent}${agent ? ':' : ''}`;
const approvalKey = (project: string, agent: string, id: string) => `approval:${project}:${agent}:${id}`;
const releaseKey = (project: string, agent: string, id: string) => `release:${project}:${agent}:${id}`;
const holdKey = (project: string, agent: string, id: string) => `claim-hold:${project}:${agent}:${id}`;
const headKey = (project: string, agent: string) => `run-head:${project}:${agent}`;
const runLock = (project: string, agent: string) => `lock:runs:${project}:${agent}`;
const sampleKey = (project: string) => `sample:${project}`;
type SampleState = string | { owner: string; issueKeys: Record<string, string> };

async function readSample(project: string) {
  const state = await kvs.get<SampleState>(sampleKey(project));
  if (!state) return undefined;
  return typeof state === 'string'
    ? { owner: state, sample: runSample() }
    : { owner: state.owner, sample: runSample(state.issueKeys) };
}

function sampleRuns(state: Awaited<ReturnType<typeof readSample>>): StoredRun[] {
  if (!state) return [];
  const { sample, owner: sampleOwner } = state;
  return [
    { agentId: sampleAgentId, owner: sampleOwner, version: sample.version1, run: sample.baseline, unresolvedClaims: 0 },
    { agentId: sampleAgentId, owner: sampleOwner, version: sample.version2, run: sample.candidate,
      comparison: sample.comparison, comparisonBasis: 'Fixture reference',
      unresolvedClaims: sample.verification.filter(({ status }) => status !== 'matched').length },
  ];
}

// Caller must first check project access. This function checks issue-level visibility.
export async function getRun(project: string, agent: string, id: string): Promise<StoredRun> {
  const stored = agent === sampleAgentId
    ? sampleRuns(await readSample(project)).find(({ run }) => run.id === id)
    : await kvs.get<StoredRun>(`${runPrefix(project, agent)}${id}`);
  if (!stored) throw new Error('Validation run not found');
  if (agent !== sampleAgentId && !stored.synthetic) {
    await requireVisibleIssues(stored.run.cases.map(({ caseId }) => caseId));
  }
  return stored;
}

async function assessment(project: string, stored: StoredRun) {
  const { agentId, run } = stored;
  // The legacy key contains evidence review signatures only, never release authorization.
  const [signature, release, hold] = await Promise.all([
    kvs.get<SignatureRecord>(approvalKey(project, agentId, run.id)),
    kvs.get<ReleaseRecord>(releaseKey(project, agentId, run.id)),
    stored.sourceIssues ? kvs.get<number>(holdKey(project, agentId, run.id)) : undefined,
  ]);
  const unresolvedClaims = hold ?? stored.unresolvedClaims;
  return { signature, unresolvedClaims, decision: releaseDecision({ ...stored, unresolvedClaims, signature, release }) };
}

async function summarize(project: string, stored: StoredRun) {
  const { agentId, owner, run, version, comparison } = stored;
  const { signature, decision } = await assessment(project, stored);
  return {
    agentId, owner, runId: run.id, versionHash: version.hash, createdAt: run.createdAt,
    score: run.score, risk: run.risk, signature: signature ?? null, decision,
    comparisonBasis: stored.comparisonBasis ?? null, synthetic: !!stored.synthetic,
    suiteHash: run.suiteHash,
    referenceRunId: stored.referenceRunId ?? null, retestOf: stored.retest?.candidateRunId ?? null,
    regressions: comparison?.regressions.length ?? 0, fixes: comparison?.fixes.length ?? 0,
    delta: comparison?.deltaPercentagePoints ?? null,
  };
}

export async function loadSample(project: string, accountId: string) {
  await requireProjectAdmin(project);
  return withStorageLock(`lock:sample:${project}`, async () => {
    const result = await seedSampleIssues(project);
    if (Object.keys(result.issueKeys).length === 40) {
      const old = await kvs.get<SampleState>(sampleKey(project));
      const owner = typeof old === 'string' ? old : old?.owner ?? accountId;
      await kvs.set<SampleState>(sampleKey(project), { owner, issueKeys: result.issueKeys });
    }
    return result;
  });
}

export async function resetSample(project: string) {
  await requireProjectAdmin(project);
  return withStorageLock(`lock:sample:${project}`, async () => {
    const result = await deleteSampleIssues(project);
    if (!result.problems.length) await kvs.delete(sampleKey(project));
    return result;
  });
}

export async function projectDashboard(project: string) {
  await requireProjectAdmin(project);
  const stored = await listByPrefix<StoredRun>(runPrefix(project));
  const agents = new Set([liveAgentId, ...stored.map((record) => record.agentId)]);
  await Promise.all([...agents].map((agent) => includeRecent(project, agent, stored)));
  const state = await readSample(project);
  const samples = sampleRuns(state);
  return {
    runs: await Promise.all(stored.sort(newestFirst).map((record) => summarize(project, record))),
    sample: state ? {
      runs: await Promise.all(samples.map((record) => summarize(project, record))),
      verification: state.sample.verification,
      claims: state.sample.claims,
      comparison: state.sample.comparison,
    } : null,
  };
}

function newestFirst(a: StoredRun, b: StoredRun) {
  return sortKeys(b.run.createdAt, a.run.createdAt) || sortKeys(a.run.id, b.run.id);
}

// Prefix queries may lag writes. Always retrieve the recent IDs by strongly consistent direct keys.
async function includeRecent(project: string, agent: string, records: StoredRun[]) {
  const recent = await kvs.get<string[]>(headKey(project, agent)) ?? [];
  for (const id of recent) {
    if (records.some((r) => r.agentId === agent && r.run.id === id)) continue;
    const record = await kvs.get<StoredRun>(`${runPrefix(project, agent)}${id}`);
    if (!record) throw new Error('Recent validation evidence unavailable. Retry shortly.');
    records.push(record);
  }
}

async function agentRuns(project: string, agent: string) {
  const records = agent === sampleAgentId ? sampleRuns(await readSample(project))
    : await listByPrefix<StoredRun>(runPrefix(project, agent));
  if (agent !== sampleAgentId) await includeRecent(project, agent, records);
  return records.sort(newestFirst);
}

async function validatedBaseline(project: string, records: StoredRun[], suiteHash?: string) {
  for (const record of records) {
    if (suiteHash && suiteHash !== record.run.suiteHash) continue;
    if ((await assessment(project, record)).decision.status === 'Approved') return record;
  }
  return undefined;
}

export async function getStatus(project: string, agent: string) {
  await requireProjectAdmin(project);
  const records = await agentRuns(project, agent);
  const current = records[0];
  const validated = await validatedBaseline(project, records, current?.run.suiteHash);
  const latest = current ? await summarize(project, current) : null;
  return {
    agentId: agent,
    status: latest?.decision.status ?? 'Pending Review',
    validatedVersion: validated?.version.hash ?? null,
    approvedRunId: validated?.run.id ?? null,
    latest,
  };
}

// Only source issues in this run and claims from this agent can block its release.
// Include claims still waiting for evidence inside the reconciliation window.
async function claimExceptions(project: string, agent: string, sourceIssues: Record<string, string>) {
  let count = 0;
  await Promise.all(Object.entries(sourceIssues).map(async ([key, issueId]) => {
    const recorded = await issueClaims(issueId);
    if (!recorded.some((claim) => claim.agentId === agent)) return;
    const { claims, verification } = await verifyIssueAsUser(key, project);
    const relevant = claims.filter((claim) => claim.agentId === agent);
    if (recorded.some((claim) => claim.agentId === agent && !relevant.some((r) => r.id === claim.id))) {
      throw new Error('Claim evidence is still synchronizing. Retry shortly.');
    }
    for (const claim of relevant) {
      if (!Object.keys(claim.changes).every((field) => verification.some((v) =>
        v.status === 'matched' && v.claimId === claim.id && v.field === field))) count++;
    }
    count += verification.filter((v) => v.status === 'unclaimed-change'
      && relevant.some(({ authorId }) => authorId === v.change.authorId)).length;
  }));
  return count;
}

type Trial = { config: AgentConfig; outputs: Record<string, unknown> };

function gradeTrial(agentId: string, owner: string, suite: ValidationSuite, trial: Trial,
  previous: StoredRun | undefined, reference: StoredRun | undefined, basis: ComparisonBasis,
  unresolvedClaims: number, sourceIssues?: Record<string, string>): StoredRun {
  // Millisecond timestamps are part of the run ID. Allocate monotonically while holding the agent lock.
  const now = new Date(Math.max(Date.now(), previous ? Date.parse(previous.run.createdAt) + 1 : 0)).toISOString();
  const version = createAgentVersion(trial.config, now, previous?.version);
  const run = runValidation(suite, version.hash, trial.outputs, now);
  const record: StoredRun = { agentId, owner, version, run, unresolvedClaims };
  if (agentId === liveAgentId) record.synthetic = true;
  if (sourceIssues) record.sourceIssues = sourceIssues;
  if (reference) {
    record.referenceRunId = reference.run.id;
    record.comparison = compareRuns(reference.run, run);
    record.comparisonBasis = basis;
  }
  if (Buffer.byteLength(JSON.stringify(record)) > 200 * 1024) {
    throw new Error('Run evidence exceeds the storage limit of 200 KiB');
  }
  return record;
}

async function saveBatch(project: string, agent: string, records: StoredRun[], prior: StoredRun[]) {
  const transaction = kvs.transact();
  for (const record of records) transaction.set(`${runPrefix(project, agent)}${record.run.id}`, record);
  const ids = [...records.toReversed(), ...prior].slice(0, 8).map(({ run }) => run.id);
  await transaction.set(headKey(project, agent), ids).execute();
}

// This entry point is internal to the server's synthetic runner. External uploads use replay().
export async function saveLiveRuns(project: string, owner: string, suite: ValidationSuite, trials: Trial[]) {
  await requireProjectAdmin(project);
  if (!owner.trim() || !trials.length || trials.length > 2) throw new Error('Expected one or two live runs and an owner');
  return withStorageLock(runLock(project, liveAgentId), async () => {
    const history = await agentRuns(project, liveAgentId);
    const baseline = await validatedBaseline(project, history, suite.hash);
    const records: StoredRun[] = [];
    for (const trial of trials) {
      const reference = records[0] ?? baseline;
      records.push(gradeTrial(liveAgentId, owner, suite, trial, records.at(-1) ?? history[0], reference,
        records.length ? 'Playground reference' : 'Approved baseline', 0));
    }
    await saveBatch(project, liveAgentId, records, history);
    return records;
  });
}

export async function saveRetest(project: string, owner: string, suite: ValidationSuite, trial: Trial,
  reference: StoredRun, candidate: StoredRun) {
  await requireProjectAdmin(project);
  return withStorageLock(runLock(project, liveAgentId), async () => {
    const history = await agentRuns(project, liveAgentId);
    const baseline = await validatedBaseline(project, history, suite.hash);
    const next = gradeTrial(liveAgentId, owner, suite, trial, history[0], baseline ?? reference,
      baseline ? 'Approved baseline' : 'Playground reference', 0);
    // Chronology and version lineage can differ when a second reviewer has run another experiment.
    const version = createAgentVersion(trial.config, next.run.createdAt, candidate.version);
    const retest = { referenceRunId: reference.run.id, candidateRunId: candidate.run.id,
      vsReference: compareRuns(reference.run, next.run), vsCandidate: compareRuns(candidate.run, next.run) };
    const stored = { ...next, version, retest };
    await saveBatch(project, liveAgentId, [stored], history);
    return stored;
  });
}

export async function replay(
  project: string, agent: string, owner: string, config: AgentConfig, outputs: Record<string, unknown>,
) {
  await requireProjectAdmin(project);
  if (agent === sampleAgentId || agent === liveAgentId) throw new Error('Choose an agent ID other than a reserved ID');
  const tickets = await readResolvedTickets(project);
  const suite = buildSuite(tickets);
  const sourceIssues = Object.fromEntries(tickets.map(({ key, issueId }) => [key, issueId]));
  if (!Object.values(sourceIssues).every((id) => /^\d+$/.test(id))) throw new Error('Invalid Jira issue ID');
  const flags = await claimExceptions(project, agent, sourceIssues);
  return withStorageLock(runLock(project, agent), async () => {
    const records = await agentRuns(project, agent);
    const baseline = await validatedBaseline(project, records, suite.hash);
    if (baseline) await requireVisibleIssues(baseline.run.cases.map(({ caseId }) => caseId));
    const record = gradeTrial(agent, owner, suite, { config, outputs }, records[0],
      baseline, 'Approved baseline', flags, sourceIssues);
    if (records[0] && records[0].version.hash !== record.version.hash) {
      await ensureRunIssue(project, record, 'Change Control');
    }
    await saveBatch(project, agent, [record], records);
    return summarize(project, record);
  });
}

export async function approve(project: string, agent: string, id: string, accountId: string, reason: string) {
  await requireProjectAdmin(project);
  const { run } = await getRun(project, agent, id);
  const signature = signRun(run, { accountId, meaning: 'Review of validation evidence only', reason },
    new Date(Math.max(Date.now(), Date.parse(run.createdAt))).toISOString());
  return putOnce(approvalKey(project, agent, run.id), signature);
}

export async function decideRelease(project: string, agent: string, id: string, accountId: string,
  reason: string, choice: ReleaseChoice) {
  await requireReleaseAdmin(project);
  if (choice !== 'Approved' && choice !== 'Rejected') throw new Error('Choose Approved or Rejected');
  return withStorageLock(runLock(project, agent), async () => {
    const stored = await getRun(project, agent, id);
    const { signature, decision, unresolvedClaims } = await assessment(project, stored);
    if (!signature) throw new Error('Sign the evidence before recording a release decision');
    if (decision.release) throw new Error('A final release decision already exists. Validate a new run.');
    const release: ReleaseRecord = {
      ...signRun(stored.run, { accountId, meaning: `Release decision: ${choice}`, reason },
        new Date(Math.max(Date.now(), Date.parse(signature.signedAt))).toISOString()),
      choice, reviewHash: reviewHash({ ...stored, signature, unresolvedClaims }),
    };
    const result = releaseDecision({ ...stored, signature, release, unresolvedClaims });
    if (result.status !== choice) throw new Error(`Release blocked: ${result.blockers.join(' ')}`);
    const persist = async () => {
      await kvs.set(releaseKey(project, agent, id), release, { keyPolicy: 'FAIL_IF_EXISTS' });
      return result;
    };
    if (choice !== 'Approved' || stored.synthetic) return persist();
    // Serialize the final Jira check and decision with incoming claims.
    return withStorageLock(claimWriteLock(project), async () => {
      if (!stored.sourceIssues) throw new Error('Missing claim sources. Run a new validation.');
      const flags = await claimExceptions(project, agent, stored.sourceIssues);
      if (flags) {
        await kvs.set(holdKey(project, agent, id), flags, { keyPolicy: 'FAIL_IF_EXISTS' });
        throw new Error('New unresolved claims were found. Resolve them and run a new validation.');
      }
      return persist();
    });
  });
}

interface JiraReport {
  evidence: ReportData;
  issueKey?: string;
  attachmentId?: string;
}

const jiraReportPrefix = (project: string) => `jira-report:${project}:`;
const jiraReportKey = (project: string, agent: string, id: string) => `${jiraReportPrefix(project)}${agent}:${id}`;

type AssessedReport = ReportData & { decision: ReleaseDecision };

async function reportData(project: string, agent: string, id: string, saved?: JiraReport): Promise<AssessedReport> {
  // A sample reset removes the fixture runs, but must preserve the signed report.
  const sample = agent === sampleAgentId && saved ? await readSample(project) : undefined;
  if (saved && agent === sampleAgentId && (!sample
    || !sampleRuns(sample).some(({ run }) => run.id === id))) {
    const { evidence } = saved;
    const decision = evidence.decision ?? releaseDecision({ ...evidence, owner: evidence.owner ?? '' });
    return { ...evidence, decision };
  }
  const stored = await getRun(project, agent, id);
  const { run, version, comparison, comparisonBasis, owner } = stored;
  const { signature, decision } = await assessment(project, stored);
  return { agentName: agent, run, version, owner, decision, synthetic: !!stored.synthetic,
    ...(stored.retest && { retest: stored.retest }),
    ...(comparison && { comparison }), ...(comparisonBasis && { comparisonBasis }), ...(signature && { signature }) };
}

async function readSavedReport(project: string, agent: string, id: string) {
  return kvs.get<JiraReport>(jiraReportKey(project, agent, id));
}

export async function getReport(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const data = await reportData(project, agent, id, await readSavedReport(project, agent, id));
  return { id, storageXhtml: renderReport(data), signature: data.signature ?? null, decision: data.decision };
}

export async function listJiraReports(project: string) {
  await requireProjectAdmin(project);
  const records = await listByPrefix<JiraReport>(jiraReportPrefix(project));
  return Promise.all(records.sort((a, b) => sortKeys(b.evidence.signature?.signedAt ?? '', a.evidence.signature?.signedAt ?? ''))
    .map(async ({ evidence, issueKey, attachmentId }) => {
      const { agentName: agentId, run: { id: runId } } = evidence;
      const latest = await kvs.get<ReleaseRecord>(releaseKey(project, agentId, runId));
      const hold = await kvs.get<number>(holdKey(project, agentId, runId));
      const current = evidence.decision && sha256(evidence.decision.release) === sha256(latest ?? null)
        && (!hold || evidence.decision.unresolvedClaims === hold);
      return { agentId, runId, signedAt: evidence.signature?.signedAt, issueKey,
        attachmentId: current ? attachmentId : undefined };
    }));
}

export async function readJiraReport(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const saved = await readSavedReport(project, agent, id);
  if (!saved) throw new Error('Jira validation report not found');
  const evidence = await reportData(project, agent, id, saved);
  return { issueKey: saved.issueKey, evidence, attachmentId: sha256(saved.evidence) === sha256(evidence)
    ? saved.attachmentId : undefined };
}

export async function projectConfluenceAvailable(project: string) {
  await requireProjectAdmin(project);
  return confluenceAvailable();
}

async function ensureRunIssue(project: string, { run, version, agentId }: Pick<StoredRun, 'run' | 'version' | 'agentId'>,
  kind: 'Change Control' | 'Deviation') {
  const hash = sha256([project, agentId, kind, kind === 'Change Control' ? version.hash : run.id]);
  const label = `va-evidence-${hash}`;
  const key = `work:${project}:${hash}`;
  return withStorageLock(`lock:${key}`, async () => {
    const stored = await kvs.get<CreatedIssue>(key);
    if (stored) return stored;
    const [existing] = await searchIssues(`project = "${project}" AND labels = "${label}"`, ['key']);
    const failed = run.cases.filter(({ passed }) => !passed);
    const details = kind === 'Change Control'
      ? Object.entries(version.diff).flatMap(([field, { before, after }]) => [
        `${field} before: ${JSON.stringify(before).slice(0, 1500)}`,
        `${field} after: ${JSON.stringify(after).slice(0, 1500)}`,
      ])
      : failed.slice(0, 20).map(({ caseId, fields }) =>
        `${caseId}: ${fields.filter(({ passed }) => !passed).map(({ field }) => field).join(', ')}`);
    if (kind === 'Deviation' && failed.length > 20) details.push('See the validation run for all failing cases.');
    const issue = existing ? { id: existing.id, key: existing.key } : await createGxpIssue(
      project, kind, `${kind}: ${agentId} validation`,
      [`Agent: ${agentId}`, `Version: ${version.hash}`, `Run: ${run.id}`,
        `Score: ${run.score.passed}/${run.score.total}`, `Risk: ${run.risk}`, ...details],
      [label, `gxp-agent-${agentId.toLowerCase()}`, `gxp-risk-${run.risk}`],
    );
    return putOnce(key, issue);
  });
}

export async function fileRunDeviation(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const stored = await getRun(project, agent, id);
  if (stored.run.score.passed === stored.run.score.total) throw new Error('This run has no failures');
  return ensureRunIssue(project, stored, 'Deviation');
}

export async function reviewRun(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const stored = await getRun(project, agent, id);
  return {
    ...await summarize(project, stored),
    retest: stored.retest ?? null, instructions: stored.synthetic ? stored.version.config.instructions : null,
    failures: stored.run.cases.filter(({ passed }) => !passed).map(({ caseId, fields }) => ({
      caseId, fields: fields.filter(({ passed }) => !passed),
    })),
  };
}

export async function publish(project: string, agent: string, id: string, spaceId?: string) {
  await requireProjectAdmin(project);
  const saved = await readSavedReport(project, agent, id);
  const evidence = await reportData(project, agent, id, saved);
  const revision = sha256(evidence);
  if (!evidence.signature) throw new Error('QA evidence review is required before publishing');
  const storageXhtml = renderReport(evidence);
  if (spaceId) {
    const key = `report:${project}:${agent}:${id}:${spaceId}:${revision}`;
    const previous = await kvs.get<{ id: string }>(key);
    if (previous) return { destination: 'confluence' as const, ...previous };
    if (await confluenceAvailable()) {
      return withStorageLock(`lock:${key}`, async () => {
        const existing = await kvs.get<{ id: string }>(key);
        const page = existing ?? await putOnce(key, await publishReport(
          spaceId, `Validation report ${project} ${agent} ${id} — ${evidence.decision.status}`, storageXhtml,
        ));
        return { destination: 'confluence' as const, ...page };
      });
    }
  }

  const key = jiraReportKey(project, agent, id);
  return withStorageLock(`lock:${key}`, async () => {
    // New decisions get new immutable attachments. Retries reuse the same revision.
    const existing = await readSavedReport(project, agent, id);
    const report: JiraReport = existing && sha256(existing.evidence) === revision ? existing : { evidence };
    if ((existing?.evidence.decision?.release && !evidence.decision.release)
      || (existing?.evidence.decision?.unresolvedClaims && !evidence.decision.unresolvedClaims)) {
      throw new Error('The release decision changed. Refresh and retry.');
    }
    if (report !== existing) await kvs.set<JiraReport>(key, report);
    if (report.attachmentId) {
      return { destination: 'jira' as const, id, issueKey: report.issueKey!, attachmentId: report.attachmentId };
    }
    const change = await ensureRunIssue(project, {
      agentId: agent, run: evidence.run, version: evidence.version,
    }, 'Change Control');
    const delivery = await attachReport(project, change.id, `${id}-${revision.slice(0, 12)}`, storageXhtml);
    await kvs.set<JiraReport>(key, { ...report, ...delivery });
    return { destination: 'jira' as const, id, ...delivery };
  });
}
