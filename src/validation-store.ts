import { kvs } from '@forge/kvs';
import { confluenceAvailable, publishReport } from './confluence';
import { renderReport, type ReportData } from './core/report';
import { runSample, sampleAgentId } from './core/sample';
import { signRun, type SignatureRecord } from './core/signature';
import { buildSuite, compareRuns, runValidation, type RunComparison, type ValidationRun } from './core/validation';
import { createAgentVersion, sha256, sortKeys, type AgentConfig, type AgentVersion } from './core/version';
import { readResolvedTickets, requireProjectAdmin, requireVisibleIssues, searchIssues } from './jira';
import { deleteSampleIssues, seedSampleIssues } from './jira-sample';
import { attachReport, createGxpIssue, type CreatedIssue } from './jira-work';
import { listByPrefix, putOnce, withStorageLock } from './storage';

interface StoredRun {
  agentId: string;
  owner: string;
  version: AgentVersion;
  run: ValidationRun;
  comparison?: RunComparison;
}

const runPrefix = (project: string, agent = '') => `run:${project}:${agent}${agent ? ':' : ''}`;
const approvalKey = (project: string, agent: string, id: string) => `approval:${project}:${agent}:${id}`;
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
    { agentId: sampleAgentId, owner: sampleOwner, version: sample.version1, run: sample.baseline },
    { agentId: sampleAgentId, owner: sampleOwner, version: sample.version2, run: sample.candidate,
      comparison: sample.comparison },
  ];
}

async function getRun(project: string, agent: string, id: string): Promise<StoredRun> {
  const stored = agent === sampleAgentId
    ? sampleRuns(await readSample(project)).find(({ run }) => run.id === id)
    : await kvs.get<StoredRun>(`${runPrefix(project, agent)}${id}`);
  if (!stored) throw new Error('Validation run not found');
  if (agent !== sampleAgentId) await requireVisibleIssues(stored.run.cases.map(({ caseId }) => caseId));
  return stored;
}

async function summarize(project: string, stored: StoredRun) {
  const { agentId, owner, run, version, comparison } = stored;
  const signature = await kvs.get<SignatureRecord>(approvalKey(project, agentId, run.id));
  return {
    agentId, owner, runId: run.id, versionHash: version.hash, createdAt: run.createdAt,
    score: run.score, risk: run.risk, signature: signature ?? null,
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

async function agentRuns(project: string, agent: string) {
  const records = agent === sampleAgentId ? sampleRuns(await readSample(project))
    : await listByPrefix<StoredRun>(runPrefix(project, agent));
  return records.sort(newestFirst);
}

async function validatedBaseline(project: string, records: StoredRun[], suiteHash?: string) {
  for (const record of records) {
    if (suiteHash && suiteHash !== record.run.suiteHash) continue;
    if (await kvs.get<SignatureRecord>(approvalKey(project, record.agentId, record.run.id))) return record;
  }
  return undefined;
}

export async function getStatus(project: string, agent: string) {
  await requireProjectAdmin(project);
  const records = await agentRuns(project, agent);
  const current = records[0];
  const validated = await validatedBaseline(project, records, current?.run.suiteHash);
  const baseline = validated ?? (agent === sampleAgentId ? records.at(-1) : undefined);
  return {
    agentId: agent,
    status: current && validated?.run.id === current.run.id ? 'validated' : 'unvalidated',
    validatedVersion: baseline?.version.hash ?? null,
    latest: current ? await summarize(project, current) : null,
  };
}

export async function replay(
  project: string, agent: string, owner: string, config: AgentConfig, outputs: Record<string, unknown>,
) {
  await requireProjectAdmin(project);
  if (agent === sampleAgentId) throw new Error('Choose an agent ID other than the reserved sample ID');
  const records = await agentRuns(project, agent);
  const suite = buildSuite(await readResolvedTickets(project));
  const baseline = await validatedBaseline(project, records, suite.hash);
  if (baseline) await requireVisibleIssues(baseline.run.cases.map(({ caseId }) => caseId));
  const now = new Date().toISOString();
  const version = createAgentVersion(config, now, records[0]?.version);
  const run = runValidation(suite, version.hash, outputs, now);
  const record: StoredRun = { agentId: agent, owner, version, run };
  if (baseline) record.comparison = compareRuns(baseline.run, run);
  if (Buffer.byteLength(JSON.stringify(record)) > 200 * 1024) {
    throw new Error('Run evidence exceeds the Phase 1 storage limit of 200 KiB');
  }
  if (records[0] && records[0].version.hash !== version.hash) {
    await ensureRunIssue(project, record, 'Change Control');
  }
  await putOnce(`${runPrefix(project, agent)}${run.id}`, record);
  return summarize(project, record);
}

export async function approve(project: string, agent: string, id: string, accountId: string, reason: string) {
  await requireProjectAdmin(project);
  const { run } = await getRun(project, agent, id);
  const signature = signRun(run, { accountId, meaning: 'QA approval of validation evidence', reason },
    new Date().toISOString());
  return putOnce(approvalKey(project, agent, run.id), signature);
}

interface JiraReport {
  evidence: ReportData;
  issueKey?: string;
  attachmentId?: string;
}

const jiraReportPrefix = (project: string) => `jira-report:${project}:`;
const jiraReportKey = (project: string, agent: string, id: string) => `${jiraReportPrefix(project)}${agent}:${id}`;

async function reportData(project: string, agent: string, id: string): Promise<ReportData> {
  const { run, version, comparison } = await getRun(project, agent, id);
  const signature = await kvs.get<SignatureRecord>(approvalKey(project, agent, id));
  return { agentName: agent, run, version, comparison, signature };
}

async function readSavedReport(project: string, agent: string, id: string) {
  const saved = await kvs.get<JiraReport>(jiraReportKey(project, agent, id));
  if (saved && agent !== sampleAgentId) {
    await requireVisibleIssues(saved.evidence.run.cases.map(({ caseId }) => caseId));
  }
  return saved;
}

export async function getReport(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const data = (await readSavedReport(project, agent, id))?.evidence ?? await reportData(project, agent, id);
  return { id, storageXhtml: renderReport(data), signature: data.signature ?? null };
}

export async function listJiraReports(project: string) {
  await requireProjectAdmin(project);
  const records = await listByPrefix<JiraReport>(jiraReportPrefix(project));
  return records.map(({ evidence, issueKey, attachmentId }) => ({
    agentId: evidence.agentName, runId: evidence.run.id, signedAt: evidence.signature?.signedAt,
    issueKey, attachmentId,
  })).sort((a, b) => sortKeys(b.signedAt ?? '', a.signedAt ?? ''));
}

export async function readJiraReport(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const saved = await readSavedReport(project, agent, id);
  if (!saved) throw new Error('Jira validation report not found');
  return saved;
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
    failures: stored.run.cases.filter(({ passed }) => !passed).map(({ caseId, fields }) => ({
      caseId, fields: fields.filter(({ passed }) => !passed),
    })),
  };
}

export async function publish(project: string, agent: string, id: string, spaceId?: string) {
  await requireProjectAdmin(project);
  const saved = await readSavedReport(project, agent, id);
  const evidence = saved?.evidence ?? await reportData(project, agent, id);
  if (!evidence.signature) throw new Error('QA approval is required before publishing');
  const storageXhtml = renderReport(evidence);
  if (spaceId) {
    const key = `report:${project}:${agent}:${id}:${spaceId}`;
    const previous = await kvs.get<{ id: string }>(key);
    if (previous) return { destination: 'confluence' as const, ...previous };
    if (await confluenceAvailable()) {
      return withStorageLock(`lock:${key}`, async () => {
        const existing = await kvs.get<{ id: string }>(key);
        const page = existing ?? await putOnce(key, await publishReport(
          spaceId, `Validation report ${project} ${agent} ${id}`, storageXhtml,
        ));
        return { destination: 'confluence' as const, ...page };
      });
    }
  }

  const key = jiraReportKey(project, agent, id);
  return withStorageLock(`lock:${key}`, async () => {
    // Save the signed snapshot before making Jira writes so an incomplete delivery can be retried.
    const report = await putOnce<JiraReport>(key, { evidence });
    if (report.attachmentId) {
      return { destination: 'jira' as const, id, issueKey: report.issueKey!, attachmentId: report.attachmentId };
    }
    const change = await ensureRunIssue(project, {
      agentId: agent, run: evidence.run, version: evidence.version,
    }, 'Change Control');
    const delivery = await attachReport(project, change.id, id, storageXhtml);
    await kvs.set<JiraReport>(key, { ...report, ...delivery });
    return { destination: 'jira' as const, id, ...delivery };
  });
}
