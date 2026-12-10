import { kvs } from '@forge/kvs';
import { publishReport } from './confluence';
import { renderReport } from './core/report';
import { runSample, sampleAgentId } from './core/sample';
import { signRun, type SignatureRecord } from './core/signature';
import { buildSuite, compareRuns, runValidation, type RunComparison, type ValidationRun } from './core/validation';
import { createAgentVersion, sortKeys, type AgentConfig, type AgentVersion } from './core/version';
import { readResolvedTickets, requireProjectAdmin, requireVisibleIssues } from './jira';
import { deleteSampleIssues, seedSampleIssues } from './jira-sample';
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

export async function getReport(project: string, agent: string, id: string) {
  await requireProjectAdmin(project);
  const { run, version, comparison } = await getRun(project, agent, id);
  const signature = await kvs.get<SignatureRecord>(approvalKey(project, agent, id));
  const storageXhtml = renderReport({ agentName: agent, run, version, comparison, signature });
  return { id, storageXhtml, signature: signature ?? null };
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

export async function publish(project: string, agent: string, id: string, spaceId: string) {
  const { storageXhtml, signature } = await getReport(project, agent, id);
  if (!signature) throw new Error('QA approval is required before publishing');
  const key = `report:${project}:${agent}:${id}:${spaceId}`;
  const published = await kvs.get<{ id: string }>(key);
  if (published) return published;
  const { id: pageId } = await publishReport(spaceId, `Validation report ${project} ${agent} ${id}`, storageXhtml);
  return putOnce(key, { id: pageId });
}
