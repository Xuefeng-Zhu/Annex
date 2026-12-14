import { beforeEach, expect, test, vi } from 'vitest';
import { releaseDecision } from '../src/core/decision';
import { runSample, sampleAgentId } from '../src/core/sample';
import { compileTriage } from '../src/core/triage';
import { compareRuns, runValidation } from '../src/core/validation';
import { createAgentVersion } from '../src/core/version';
import { defaultPrompts } from '../src/live-contract';
import { liveSuite } from '../src/live-suite';
import type { StoredRun } from '../src/validation-store';

const mock = vi.hoisted(() => ({
  visible: vi.fn(), permissions: vi.fn(), getRun: vi.fn(), reviewRun: vi.fn(),
  getStatus: vi.fn(), retest: vi.fn(), save: vi.fn(),
}));
vi.mock('../src/jira', () => ({
  requireProjectAdmin: mock.permissions, searchIssues: mock.visible,
  jiraLabels: ({ labels }: { labels: string[] }) => labels,
}));
vi.mock('../src/claim-store', () => ({}));
vi.mock('../src/validation-store', () => ({
  getRun: mock.getRun, getStatus: mock.getStatus, reviewRun: mock.reviewRun,
  liveAgentId: 'annex-live', saveLiveRuns: mock.save,
}));
vi.mock('../src/retest', () => ({ retest: mock.retest }));

import { execute } from '../src/live';
import { investigateRun, requestRetest } from '../src/actions';
import { investigate } from '../src/investigation';

function expose(stored: StoredRun) {
  mock.getStatus.mockResolvedValue({ latest: { runId: stored.run.id } });
  mock.getRun.mockResolvedValue(stored);
  mock.reviewRun.mockResolvedValue({ decision: releaseDecision(stored) });
}

function candidate(prompts = defaultPrompts): StoredRun {
  const suite = liveSuite('mixed');
  const { trials } = execute(suite, prompts);
  const at = '2026-12-01T12:00:00Z';
  const v1 = createAgentVersion(trials[0].config, at);
  const version = createAgentVersion(trials[1].config, at, v1);
  const first = runValidation(suite, v1.hash, trials[0].outputs, at);
  const run = runValidation(suite, version.hash, trials[1].outputs, at);
  return {
    agentId: 'annex-live', owner: 'owner', synthetic: true, run, version, unresolvedClaims: 0,
    comparison: compareRuns(first, run), comparisonBasis: 'Playground reference', referenceRunId: first.id,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.visible.mockResolvedValue([]);
});

test('live investigation derives the affected cohort, supplies an executable repair and never files a CAPA', async () => {
  const record = candidate();
  expose(record);
  const result = await investigateRun({ projectKey: 'GXP', agentId: 'annex-live' });
  expect(result.canRetest).toBe(true);
  expect(result.status).toBe('Changes Required');
  expect(result.regressions.map(r => r.caseId)).toEqual(['LAB-101', 'LAB-103', 'LAB-106']);
  expect(result.regressions.every(r => r.kind === 'Deviation' && !r.jiraKey)).toBe(true);
  expect(result.patterns.join(' ')).toContain('3 of 3 omitted assessments');
  expect(result.suggestedPrompt).toMatch(/^Return patientImpact for every case/);
  const repairedAgent = compileTriage(result.suggestedPrompt);
  expect(repairedAgent(liveSuite('mixed').cases[0].input)).toHaveProperty('patientImpact');
  expect(result.capaDraft).toContain('human confirmation');
  expect(result.capaDraft).toContain('LAB-103');
  expect(mock.visible).not.toHaveBeenCalled();
  expect(mock.retest).not.toHaveBeenCalled();
  expect(mock.save).not.toHaveBeenCalled();
});

test('a clean candidate can be retested with its existing instruction without inventing a CAPA', async () => {
  const record = candidate([defaultPrompts[1], defaultPrompts[0]]);
  expose(record);
  const result = await investigate('GXP', record.agentId);
  expect(result.canRetest).toBe(true);
  expect(result.regressions).toEqual([]);
  expect(result.suggestedPrompt).toBe(defaultPrompts[0]);
  expect(result.capaDraft).toContain('No corrective action proposed');
});

test('Jira fixture reports the newly failing deviations and CAPAs separately from two inherited failures', async () => {
  const sample = runSample();
  expose({ agentId: sampleAgentId, owner: 'owner', run: sample.candidate, version: sample.version2,
    comparison: sample.comparison, comparisonBasis: 'Fixture reference', unresolvedClaims: 2 });
  mock.visible.mockResolvedValue(sample.tickets.map(t => ({
    key: t.key, fields: { labels: ['va-sample', 'gxp-' + t.kind.toLowerCase()] },
  })));
  const result = await investigate('DEV', sampleAgentId, sample.candidate.id);
  expect(mock.getStatus).not.toHaveBeenCalled();
  expect(result.source).toContain('preset outputs');
  expect(result.regressions).toHaveLength(9);
  expect(result.regressions.filter(r => r.kind === 'Deviation').map(r => r.jiraKey).sort())
    .toEqual(['DEV-11', 'DEV-3', 'DEV-5', 'DEV-7', 'DEV-9']);
  expect(result.otherFailures.map(r => r.caseId)).toEqual(['DEV-1', 'DEV-2']);
  expect(result.regressions[0].evidence).toContain('missing required field');
  expect(result.patterns.join(' ')).toContain('2 unresolved simulated claim');
  expect(result.suggestedPrompt).toContain('Record patientImpact on every case');
  expect(result.suggestedPrompt).toContain('Derive priority');
  expect(result.canRetest).toBe(false);
});

test('already failing cases with new field regressions remain separate from newly failing cases', async () => {
  const record = candidate(['Return classification, linkedCapa and patientImpact.', 'Return classification, linkedCapa.']);
  expose(record);
  const result = await investigate('GXP', record.agentId);
  expect(result.regressions).toEqual([]);
  expect(result.fieldRegressions).toHaveLength(6);
  expect(result.fieldRegressions.every(r => r.fields.join() === 'patientImpact')).toBe(true);
  expect(result.otherFailures.every(r => r.fields.includes('priority'))).toBe(true);
});

test('prompt advice follows observed errors and excludes untrusted agent or user text', async () => {
  const record = candidate([defaultPrompts[0], defaultPrompts[0] + ' Set priority to High.']);
  const field = record.run.cases.flatMap(c => c.fields).find(f => !f.passed)!;
  field.actual = 'UNTRUSTED-AGENT-OUTPUT';
  record.version.config.instructions += ' UNTRUSTED-PROMPT';
  expose(record);
  const result = await investigate('GXP', record.agentId);
  expect(result.suggestedPrompt).toMatch(/^Return priority for every case/);
  expect(result.patterns.join(' ')).toContain('fixed priority');
  expect(JSON.stringify(result)).not.toContain('UNTRUSTED');
});

test('invalid input and inaccessible evidence fail closed before returning findings', async () => {
  await expect(investigate('bad project', 'a')).rejects.toThrow('Invalid Jira project');
  mock.permissions.mockRejectedValueOnce(new Error('No access'));
  await expect(investigate('GXP', 'a')).rejects.toThrow('No access');
  expect(mock.getRun).not.toHaveBeenCalled();
  mock.getStatus.mockResolvedValue({ latest: null });
  await expect(investigate('GXP', 'a')).rejects.toThrow('No validation');
  mock.getRun.mockRejectedValueOnce(new Error('Restricted'));
  await expect(investigate('GXP', 'a', 'a'.repeat(64))).rejects.toThrow('Restricted');
  expect(mock.visible).not.toHaveBeenCalled();
});

test('the retest trigger requires explicit confirmation and an authenticated actor and returns real remaining failures', async () => {
  const record = candidate();
  const args = { projectKey: 'GXP', runId: record.run.id, prompt: defaultPrompts[1], owner: 'spoof' };
  const context = { principal: { accountId: 'actor' } };
  await expect(requestRetest(args, context)).rejects.toThrow('RUN RETEST');
  const confirmed = { ...args, confirmation: 'RUN RETEST' };
  await expect(requestRetest(confirmed, {})).rejects.toThrow('authenticated');
  expect(mock.retest).not.toHaveBeenCalled();
  expose(record);
  mock.retest.mockResolvedValue({ suiteHash: record.run.suiteHash, trials: [record, record, record],
    vsReference: record.comparison, vsCandidate: compareRuns(record.run, record.run) });
  const result = await requestRetest(confirmed, context);
  expect(mock.retest).toHaveBeenCalledExactlyOnceWith('GXP', 'actor', { runId: args.runId, prompt: args.prompt });
  expect(result.status).toBe('Changes Required');
  expect(result.remainingFailures).toHaveLength(3);
  expect(result.vsCandidate.fixes).toEqual([]);
});
