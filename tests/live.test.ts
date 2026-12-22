import { writeFileSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';
import { compileTriage } from '../src/core/triage';
import { gradeCase } from '../src/core/validation';
import { defaultPrompts } from '../src/live-contract';
import { liveSuite } from '../src/live-suite';

const state = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), canRelease: true, canRead: true, issue: vi.fn(),
}));
vi.mock('@forge/kvs', () => {
  function set(key: string, value: unknown, options?: {keyPolicy?: string}) {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && state.kv.has(key)) throw new Error('Duplicate');
    state.kv.set(key, JSON.parse(JSON.stringify(value)));
  }
  return { WhereConditions: { beginsWith: (s: string) => s }, kvs: {
    get: async (key: string) => structuredClone(state.kv.get(key)),
    set: async (...args: Parameters<typeof set>) => set(...args),
    delete: async (key: string) => state.kv.delete(key),
    transact: () => {
      const writes = new Map<string, unknown>();
      return { set(key: string, value: unknown) { writes.set(key, value); return this; },
        execute: async () => writes.forEach((value, key) => set(key, value)) };
    },
    query: () => ({ where: (_k: string, prefix: string) => ({ limit: () => ({
      getMany: async () => ({ results: [...state.kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) }),
    }) }) }),
  } };
});
vi.mock('../src/jira', () => ({
  requireProjectAdmin: async () => { if (!state.canRead) throw new Error('No project access'); },
  requireReleaseAdmin: async () => { if (!state.canRelease) throw new Error('Admin required'); },
  requireVisibleIssues: state.issue, readResolvedTickets: state.issue, searchIssues: async () => [],
}));
vi.mock('../src/jira-sample', () => ({}));
vi.mock('../src/confluence', () => ({}));
vi.mock('../src/jira-work', () => ({
  createGxpIssue: async () => ({ id: '12', key: 'TEST-12' }),
  attachReport: async () => ({ issueKey: 'TEST-12', attachmentId: '17' }),
}));

import { execute } from '../src/live';
import { handler, type UiResolvers } from '../src/index';
import { getAgentStatus, getValidationReport } from '../src/actions';

async function invoke<T extends keyof UiResolvers>(functionKey: T, payload: unknown, user = 'runner') {
  const context = { extension: { project: { key: 'TEST' } } };
  return await handler({ call: { functionKey, payload }, context }, { principal: { accountId: user } }) as Awaited<ReturnType<UiResolvers[T]>>;
}
const query = { projectKey: 'TEST', agentId: 'annex-live' };
const request = { dataset: 'mixed', prompts: defaultPrompts };

beforeEach(() => {
  state.kv.clear();
  state.issue.mockReset();
  state.canRead = state.canRelease = true;
});

test('only held-out inputs reach the model, and changing answer keys only changes grades', () => {
  const original = liveSuite('mixed');
  const poisoned = structuredClone(original);
  for (const row of poisoned.cases) row.expected.priority = 'MARKER';
  const a = execute(original, defaultPrompts);
  const b = execute(poisoned, defaultPrompts);
  expect(a).toEqual(b);
  expect(Object.isFrozen(a.inputs[0])).toBe(true);
  expect(Object.keys(a.inputs[0]).sort()).toEqual(['description', 'key', 'kind', 'summary']);
  const output = a.trials[0].outputs['LAB-101'];
  expect(gradeCase(original.cases[0], output).passed).toBe(true);
  expect(gradeCase(poisoned.cases[0], output).passed).toBe(false);
  const model = compileTriage(defaultPrompts[0]);
  expect(model({ ...a.inputs[0], summary: 'Balance calibration', description: 'Units reached clinics. See CAPA-93.' }))
    .toEqual({classification: 'Equipment', patientImpact: 'Potential', priority: 'High', linkedCapa: 'CAPA-93'});
  expect(model({ ...a.inputs[0], summary: 'xyz', description: 'xyz' })).toEqual({});
});

test('inference honors editable prompts, selected cohorts and invalid input without touching Jira', async () => {
  const changed = 'Return classification, priority, linkedCapa and patientImpact. Set priority to High.';
  const { result } = await invoke('liveCompare', { dataset: 'contained', prompts: [changed, defaultPrompts[0]] });
  expect(result.trials.map(r => r.run.score.passed)).toEqual([0, 3]);
  expect(result.trials[1].comparison?.fixes).toHaveLength(3);
  const { result: noDrift } = await invoke('liveCompare', { dataset: 'exposed', prompts: defaultPrompts });
  expect(noDrift.trials.map(r => r.run.score.passed)).toEqual([3, 3]);
  expect(noDrift.suiteHash).not.toBe(result.suiteHash);
  const before = structuredClone(state.kv);
  for (const invalid of [{ ...request, dataset: 'secret' }, { ...request, prompts: ['one'] },
    { ...request, prompts: [changed, 'return unknown'] }, { ...request, prompts: [changed, 'a'.repeat(401)] }]) {
    await expect(invoke('liveCompare', invalid)).rejects.toThrow();
  }
  state.canRead = false;
  await expect(invoke('liveCompare', request)).rejects.toThrow('No project access');
  expect(state.kv).toEqual(before);
  expect(state.issue).not.toHaveBeenCalled();
});

test('real Forge resolver, status action, report and dashboard agree even after signing a failed candidate', async () => {
  const { dashboard, result } = await invoke('liveCompare', { ...request, owner: 'spoof', outputs: { bogus: true } });
  const [a, b] = result.trials;
  expect(a.run.suiteHash).toBe(b.run.suiteHash);
  expect([a.run.score.passed, b.run.score.passed]).toEqual([6, 3]);
  expect(b.comparison?.regressions.map(r => r.caseId)).toEqual(['LAB-101','LAB-103','LAB-106']);
  expect(dashboard.runs[0]).toMatchObject({ owner: 'runner', runId: b.run.id, decision: { status: 'Changes Required' } });
  const selection = { ...query, runId: b.run.id, reason: 'Synthetic review, release withheld.' };
  const signed = await invoke('approve', selection);
  const review = await invoke('review', selection);
  expect(signed.runs[0].decision).toEqual(review.decision);
  expect(review.decision.status).toBe('Changes Required');
  expect((await getValidationReport(selection)).decision).toEqual(review.decision);
  expect(await getAgentStatus(query)).toMatchObject({ status: 'Changes Required', validatedVersion: null });
  await expect(invoke('decideRelease', { ...selection, choice: 'Approved' }, 'other')).rejects.toThrow();
  state.canRelease = false;
  await expect(invoke('decideRelease', { ...selection, choice: 'Rejected' }, 'other')).rejects.toThrow('Admin');
  state.canRelease = true;
  const rejected = await invoke('decideRelease', { ...selection, choice: 'Rejected' }, 'qa');
  expect(rejected.runs[0].decision.status).toBe('Rejected');
  expect((await getValidationReport(selection)).storageXhtml).toContain('Rejected');
  expect(await getAgentStatus(query)).toMatchObject({ status: 'Rejected', validatedVersion: null });
  const base = { ...selection, runId: a.run.id, reason: 'Synthetic passing reference.' };
  await invoke('approve', base);
  await expect(invoke('decideRelease', { ...base, choice: 'Approved' })).rejects.toThrow(/independent/);
  await invoke('decideRelease', { ...base, choice: 'Approved' }, 'qa');
  expect(await getAgentStatus(query)).toMatchObject({ status: 'Rejected', approvedRunId: a.run.id });
  expect(state.issue).not.toHaveBeenCalled();
});

test('fresh installation rehearsal keeps the approved v1, rejected v2 and real retest linked across intervening runs', async () => {
  const { result } = await invoke('liveCompare', request);
  const [v1, v2] = result.trials;
  async function review(id: string, choice: 'Approved' | 'Rejected') {
    const p = { ...query, runId: id, reason: 'Synthetic workflow verification only.' };
    await invoke('approve', p, 'evidence-reviewer');
    await invoke('decideRelease', { ...p, choice }, 'independent-admin');
  }
  await review(v1.run.id, 'Approved');
  await review(v2.run.id, 'Rejected');
  const source = { ...query, runId: v2.run.id };
  const findings = await invoke('investigate', source);
  expect(findings.regressions.map(r => r.caseId)).toEqual(['LAB-101', 'LAB-103', 'LAB-106']);
  expect(findings.canRetest).toBe(true);
  expect(findings.status).toBe('Rejected');
  const stale = await invoke('liveCompare', { ...request, dataset: 'exposed' });
  expect(stale.result.suiteHash).not.toBe(result.suiteHash);
  await expect(invoke('retest', { runId: v1.run.id, prompt: defaultPrompts[0] })).rejects.toThrow(/v2/);
  const retry = await invoke('retest', { ...source, prompt: defaultPrompts[1] });
  expect(retry.result.vsCandidate.fixes).toHaveLength(0);
  expect(retry.dashboard.runs[0].decision.status).toBe('Changes Required');
  const { result: res, dashboard } = await invoke('retest', { ...source, prompt: findings.suggestedPrompt });
  expect(res.trials.map(t => t.run.score.passed)).toEqual([6, 3, 6]);
  expect(res.trials.every(t => t.run.suiteHash === result.suiteHash)).toBe(true);
  const v3 = res.trials[2];
  expect(res.vsCandidate.fixes).toHaveLength(3);
  expect(res.vsReference.regressions).toHaveLength(0);
  expect(dashboard.runs[0]).toMatchObject({ retestOf: v2.run.id, comparisonBasis: 'Approved baseline',
    decision: { status: 'Pending Review' } });
  expect(await getAgentStatus(query)).toMatchObject({ status: 'Pending Review', approvedRunId: v1.run.id });
  await expect(invoke('retest', { runId: v3.run.id, prompt: defaultPrompts[1] })).rejects.toThrow(/v2/);
  await review(v3.run.id, 'Approved');
  const selection = { ...query, runId: v3.run.id };
  const delivered = await invoke('publish', selection);
  const report = await getValidationReport(selection);
  expect(delivered.destination).toBe('jira');
  expect(report.decision.status).toBe('Approved');
  for (const id of [v1.run.id, v2.run.id, v3.run.id]) expect(report.storageXhtml).toContain(id);
  expect(report.storageXhtml).toContain('Fixed cases: LAB-101, LAB-103, LAB-106');
  expect(report.storageXhtml).toContain('3 fixes vs v2 · 0 regressions vs v1');
  expect(await getAgentStatus(query)).toMatchObject({ status: 'Approved', approvedRunId: v3.run.id });
  expect((await getValidationReport(source)).decision.status).toBe('Rejected');
  // Optional audit export for offline reproduction. Never read from a real tenant in this suite.
  if (process.env.ANNEX_SYNTHETIC_TRACE) {
    writeFileSync(process.env.ANNEX_SYNTHETIC_TRACE, JSON.stringify({
      scope: 'Synthetic cases, real resolver and classifier, in-memory Forge storage and simulated Jira users and delivery',
      investigation: findings, unchanged: retry.result.vsCandidate, corrected: res,
      beforeReview: dashboard.runs[0].decision, finalDecision: report.decision, report: report.storageXhtml,
    }, null, 2), { flag: 'wx' });
  }
  expect(state.issue).not.toHaveBeenCalled();
});
