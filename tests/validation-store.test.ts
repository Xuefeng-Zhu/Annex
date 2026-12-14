import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getAgentStatus, getValidationReport } from '../src/actions';
import { claimWriteLock, issueClaims, recordIssueClaim } from '../src/claim-store';
import { buildSuite } from '../src/core/validation';
import { generateSample, sampleAgentId } from '../src/core/sample';

const fake = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  requireAdmin: vi.fn(),
  requireReleaseAdmin: vi.fn(),
  stale: false,
  staleClaims: false,
  changelog: vi.fn(),
  requireVisible: vi.fn(),
  publishReport: vi.fn(),
  confluenceAvailable: vi.fn(),
  createGxpIssue: vi.fn(),
  attachReport: vi.fn(),
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => fake.data.get(key),
    set: async (key: string, value: unknown, options?: { keyPolicy: string }) => {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && fake.data.has(key)) throw new Error('Already exists');
      fake.data.set(key, value);
    },
    delete: async (key: string) => { fake.data.delete(key); },
    transact: () => {
      const writes = new Map<string, unknown>();
      return {
        set(key: string, value: unknown) { writes.set(key, value); return this; },
        async execute() { for (const [key, value] of writes) fake.data.set(key, value); },
      };
    },
    query: () => ({
      where: (_field: string, prefix: string) => ({
        limit: () => ({
          getMany: async () => ({
            results: (fake.stale && prefix.startsWith('run:')) || (fake.staleClaims && prefix.startsWith('claim:'))
              ? [] : [...fake.data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })),
          }),
        }),
      }),
    }),
  },
  WhereConditions: { beginsWith: (prefix: string) => prefix },
}));
vi.mock('../src/jira-sample', () => ({
  seedSampleIssues: async () => ({
    issueKeys: Object.fromEntries(generateSample().tickets.map(({ key }) => [key, key])),
  }),
  deleteSampleIssues: async () => ({ deleted: 40, problems: [] }),
}));
vi.mock('../src/confluence', () => ({
  publishReport: fake.publishReport, confluenceAvailable: fake.confluenceAvailable,
}));
vi.mock('../src/jira-work', () => ({
  createGxpIssue: fake.createGxpIssue, attachReport: fake.attachReport,
}));
vi.mock('../src/jira', () => ({
  jiraIssue: async (key: string) => ({ key, id: key.split('-')[1], fields: { project: { key: 'DEV' } } }),
  readChangelog: fake.changelog,
  requireReleaseAdmin: fake.requireReleaseAdmin,
  requireProjectAdmin: fake.requireAdmin,
  requireVisibleIssues: fake.requireVisible,
  searchIssues: async () => [],
  readResolvedTickets: async () => generateSample().tickets.map((t, i) => ({ ...t, issueId: String(i + 1) })),
}));

import { approve, decideRelease, fileRunDeviation, getReport, getStatus, listJiraReports, liveAgentId,
  loadSample, projectDashboard, publish, reviewRun, saveLiveRuns,
  readJiraReport, replay, resetSample } from '../src/validation-store';

describe('validation workflow with mocked Forge storage and product APIs', () => {
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    fake.stale = false;
    fake.requireReleaseAdmin.mockReset().mockResolvedValue(undefined);
    fake.staleClaims = false;
    fake.changelog.mockReset().mockResolvedValue([]);
    fake.data.clear();
    fake.requireAdmin.mockReset().mockResolvedValue(undefined);
    fake.requireVisible.mockReset().mockResolvedValue(undefined);
    fake.publishReport.mockReset().mockResolvedValue({ id: '321' });
    fake.confluenceAvailable.mockReset().mockResolvedValue(true);
    fake.createGxpIssue.mockReset().mockResolvedValue({ id: '123', key: 'DEV-41' });
    fake.attachReport.mockReset().mockResolvedValue({ issueKey: 'DEV-41', attachmentId: '1234' });
  });

  test('keeps the failed fixture blocked after review and reuses an unchanged report', async () => {
    await loadSample('DEV', 'owner-account');
    await loadSample('DEV', 'another-account');
    const dashboard = await projectDashboard('DEV');
    const [baseline, candidate] = dashboard.sample!.runs;
    expect([baseline.score.passed, candidate.score.passed]).toEqual([38, 29]);
    expect(candidate.owner).toBe('owner-account');
    expect(await getStatus('DEV', sampleAgentId)).toMatchObject({
      status: 'Changes Required', validatedVersion: null,
      latest: { comparisonBasis: 'Fixture reference', decision: { unresolvedClaims: 2 } },
    });
    await expect(publish('DEV', sampleAgentId, candidate.runId, '123')).rejects.toThrow('QA evidence review');
    expect(fake.publishReport).not.toHaveBeenCalled();

    const signature = await approve('DEV', sampleAgentId, candidate.runId, 'qa-account', 'Reviewed evidence');
    expect(signature.accountId).toBe('qa-account');
    expect(await approve('DEV', sampleAgentId, candidate.runId, 'other', 'Repeated approval')).toEqual(signature);
    expect(await getStatus('DEV', sampleAgentId)).toMatchObject({
      status: 'Changes Required', validatedVersion: null,
      latest: { decision: { release: null }, signature },
    });
    await expect(decideRelease('DEV', sampleAgentId, candidate.runId, 'qa-account', 'Promote', 'Approved'))
      .rejects.toThrow('Release blocked');
    expect(await publish('DEV', sampleAgentId, candidate.runId, '123')).toEqual({ destination: 'confluence', id: '321' });
    expect(await publish('DEV', sampleAgentId, candidate.runId, '123')).toEqual({ destination: 'confluence', id: '321' });
    expect(fake.publishReport).toHaveBeenCalledOnce();
    expect(fake.publishReport.mock.calls[0][2]).toContain(signature.runHash);
    expect(fake.publishReport.mock.calls[0][2]).toContain('Changes Required');
    expect(fake.publishReport.mock.calls[0][2]).toContain('Release withheld');
  });

  test('preserves the signed Jira report when delivery fails and retries it without another change', async () => {
    await loadSample('DEV', 'owner');
    const { latest } = await getStatus('DEV', sampleAgentId);
    const id = latest!.runId;
    const signature = await approve('DEV', sampleAgentId, id, 'qa-account', 'Reviewed');
    fake.confluenceAvailable.mockResolvedValue(false);
    fake.attachReport.mockRejectedValueOnce(new Error('Attachment failed'));

    await expect(publish('DEV', sampleAgentId, id, '123')).rejects.toThrow('Attachment failed');
    expect(await readJiraReport('DEV', sampleAgentId, id)).toMatchObject({ evidence: { signature } });
    const published = { destination: 'jira', id, issueKey: 'DEV-41', attachmentId: '1234' };
    expect(await publish('DEV', sampleAgentId, id)).toEqual(published);
    expect(await publish('DEV', sampleAgentId, id)).toEqual(published);
    expect(fake.publishReport).not.toHaveBeenCalled();
    expect(fake.createGxpIssue).toHaveBeenCalledOnce();
    expect(fake.attachReport.mock.lastCall?.[3]).toContain(signature.runHash);

    await resetSample('DEV');
    expect((await projectDashboard('DEV')).sample).toBeNull();
    expect((await getReport('DEV', sampleAgentId, id)).signature).toEqual(signature);
  });

  test('files a deterministic Deviation for a failing run and reuses the Jira issue on retry', async () => {
    await loadSample('DEV', 'owner');
    const { latest } = await getStatus('DEV', sampleAgentId);
    const id = latest!.runId;
    await fileRunDeviation('DEV', sampleAgentId, id);
    await fileRunDeviation('DEV', sampleAgentId, id);
    expect(fake.createGxpIssue).toHaveBeenCalledExactlyOnceWith(
      'DEV', 'Deviation', expect.stringContaining(sampleAgentId),
      expect.arrayContaining(['DEV-3: patientImpact']), expect.arrayContaining(['gxp-risk-high']),
    );
  });

  test('compares uploads against the approved baseline through same-millisecond writes and stale queries', async () => {
    const sample = generateSample();
    vi.useFakeTimers();
    vi.setSystemTime('2026-12-09T05:00:00.000Z');
    fake.stale = true;
    const passing = Object.fromEntries(sample.tickets.map(({ key, outcome }) => [key, outcome]));
    const previous = await replay('DEV', 'external-agent', 'owner', sample.version1.config, passing);
    await approve('DEV', 'external-agent', previous.runId, 'qa-account', 'Reviewed baseline');
    await decideRelease('DEV', 'external-agent', previous.runId, 'qa-account', 'All fields verified', 'Approved');
    const current = await replay('DEV', 'external-agent', 'owner', sample.version2.config, sample.outputs2);
    expect(current).toMatchObject({ regressions: 11, fixes: 0, delta: -27.5, risk: 'high' });
    await approve('DEV', 'external-agent', current.runId, 'qa-account', 'Evidence reviewed');
    const repeat = await replay('DEV', 'external-agent', 'owner', sample.version2.config, sample.outputs2);
    expect(repeat.runId).not.toBe(current.runId);
    expect(repeat.regressions).toBe(11);
    expect(await getStatus('DEV', 'external-agent')).toMatchObject({
      status: 'Changes Required', validatedVersion: previous.versionHash, latest: { runId: repeat.runId },
    });
    fake.requireVisible.mockRejectedValueOnce(new Error('Source issue is restricted'));
    await expect(getReport('DEV', 'external-agent', current.runId)).rejects.toThrow('restricted');
  });

  test('requires project administration for signatures and publication', async () => {
    await loadSample('DEV', 'owner');
    const { latest } = await getStatus('DEV', sampleAgentId);
    fake.requireAdmin.mockRejectedValue(new Error('Project administration required'));
    await expect(approve('DEV', sampleAgentId, latest!.runId, 'user', 'Review')).rejects.toThrow('administration');
    await expect(publish('DEV', sampleAgentId, latest!.runId, '123')).rejects.toThrow('administration');
    expect(fake.publishReport).not.toHaveBeenCalled();
  });
  test('dashboard, review, shared Rovo/MCP actions, saved report and Jira attachment agree after rejection', async () => {
    await loadSample('DEV', 'owner');
    const { latest } = await getStatus('DEV', sampleAgentId);
    const id = latest!.runId;
    await approve('DEV', sampleAgentId, id, 'reviewer', 'Reviewed the gaps');
    await publish('DEV', sampleAgentId, id);
    const decision = await decideRelease('DEV', sampleAgentId, id, 'owner', 'Investigate patient impact', 'Rejected');
    expect(decision).toMatchObject({ status: 'Rejected', release: { accountId: 'owner', choice: 'Rejected' } });
    const args = { projectKey: 'DEV', agentId: sampleAgentId, runId: id };
    expect((await getAgentStatus(args)).status).toBe('Rejected');
    expect((await getValidationReport(args)).decision).toEqual(decision);
    expect((await projectDashboard('DEV')).sample!.runs[1].decision).toEqual(decision);
    expect((await reviewRun('DEV', sampleAgentId, id)).decision).toEqual(decision);
    expect((await readJiraReport('DEV', sampleAgentId, id)).evidence.decision).toEqual(decision);
    expect((await listJiraReports('DEV'))[0].attachmentId).toBeUndefined();
    await publish('DEV', sampleAgentId, id);
    expect(fake.attachReport.mock.calls[0][2]).not.toBe(fake.attachReport.mock.calls[1][2]);
    expect(fake.attachReport.mock.calls[1][3]).toContain('Investigate patient impact');
    expect(fake.attachReport.mock.calls[1][3]).toContain('Rejected');
    expect((await listJiraReports('DEV'))[0].attachmentId).toBe('1234');
    await expect(decideRelease('DEV', sampleAgentId, id, 'other', 'Override', 'Approved')).rejects.toThrow('final');
  });

  test('only a separate administrator can approve clean runs, after a distinct evidence signature', async () => {
    const sample = generateSample();
    const suite = buildSuite(sample.tickets.slice(0, 1));
    const config = sample.version1.config;
    const outputs = { 'DEV-1': sample.tickets[0].outcome };
    const [{ run }, second] = await saveLiveRuns('DEV', 'owner', suite, [
      { config, outputs }, { config: sample.version2.config, outputs: {} },
    ]);
    expect(second.comparisonBasis).toBe('Playground reference');
    expect(second.comparison?.regressions).toHaveLength(1);
    const decide = (actor: string) => decideRelease('DEV', liveAgentId, run.id, actor, 'Clean results', 'Approved');
    await expect(decide('admin')).rejects.toThrow('Sign the evidence');
    await approve('DEV', liveAgentId, run.id, 'owner', 'Checked');
    expect((await reviewRun('DEV', liveAgentId, run.id)).decision.status).toBe('Pending Review');
    await expect(decide('owner')).rejects.toThrow('independent');
    fake.requireReleaseAdmin.mockRejectedValueOnce(new Error('Administrator required'));
    await expect(decide('editor')).rejects.toThrow('Administrator');
    expect(await decide('admin')).toMatchObject({ status: 'Approved', blockers: [] });
    const status = await getStatus('DEV', liveAgentId);
    expect(status).toMatchObject({ status: 'Changes Required', approvedRunId: run.id, latest: { runId: second.run.id } });
    expect((await getReport('DEV', liveAgentId, run.id)).storageXhtml).toContain('Release approved.');
    expect(fake.requireVisible).not.toHaveBeenCalled();
    await expect(replay('DEV', liveAgentId, 'owner', config, outputs)).rejects.toThrow('reserved');
  });

  test('unresolved claim alone blocks passing scores, including new claims discovered before approval', async () => {
    const sample = generateSample();
    const passing = Object.fromEntries(sample.tickets.map(({ key, outcome }) => [key, outcome]));
    const agent = 'external';
    const clean = await replay('DEV', agent, 'owner', sample.version1.config, passing);
    const claim = { ...sample.claims[0], agentId: agent };
    fake.data.set('claim:1:example', claim);
    await approve('DEV', agent, clean.runId, 'qa', 'Checked');
    await expect(decideRelease('DEV', agent, clean.runId, 'qa', 'All good', 'Approved'))
      .rejects.toThrow('New unresolved claims');
    expect((await getStatus('DEV', agent)).status).toBe('Changes Required');
    expect((await getReport('DEV', agent, clean.runId)).decision.unresolvedClaims).toBe(1);
    const current = await replay('DEV', agent, 'owner', sample.version1.config, passing);
    expect(current.decision).toMatchObject({ status: 'Changes Required', unresolvedClaims: 1 });
    await approve('DEV', agent, current.runId, 'qa', 'Checked');
    await expect(decideRelease('DEV', agent, current.runId, 'qa', 'All good', 'Approved'))
      .rejects.toThrow('unresolved claim');
    expect((await getStatus('DEV', agent)).validatedVersion).toBeNull();
  });

  test('a newly recorded claim holds release even when every claim prefix query is stale', async () => {
    const sample = generateSample();
    const passing = Object.fromEntries(sample.tickets.map(({ key, outcome }) => [key, outcome]));
    const agent = 'external';
    const clean = await replay('DEV', agent, 'owner', sample.version1.config, passing);
    await approve('DEV', agent, clean.runId, 'qa', 'Review');
    fake.staleClaims = true;
    const input = { ...sample.claims[0], agentId: agent, requestId: 'review-1', at: new Date().toISOString() };
    const first = await recordIssueClaim(input);
    const other = await recordIssueClaim({ ...input, requestId: 'review-2', agentId: 'other' });
    expect(await recordIssueClaim(input)).toEqual(first);
    await expect(recordIssueClaim({ ...input, changes: { priority: 'Low' } })).rejects.toThrow('different claim');
    expect((await issueClaims('1')).map(c => c.id)).toEqual([other.id, first.id]);
    await expect(decideRelease('DEV', agent, clean.runId, 'qa', 'Inspect', 'Approved')).rejects.toThrow('New unresolved');
    expect(await getStatus('DEV', agent)).toMatchObject({ status: 'Changes Required', approvedRunId: null });
    expect((await getReport('DEV', agent, clean.runId)).decision.unresolvedClaims).toBe(1);
    fake.staleClaims = false;
    expect(await issueClaims('1')).toHaveLength(2);
    fake.data.delete('claim:1:' + first.id);
    await expect(issueClaims('1')).rejects.toThrow('Incomplete claim history');
  });

  test('a release cannot interleave with a claim write and matching evidence can still be approved', async () => {
    const sample = generateSample();
    const passing = Object.fromEntries(sample.tickets.map(({ key, outcome }) => [key, outcome]));
    const agent = 'external';
    const clean = await replay('DEV', agent, 'owner', sample.version1.config, passing);
    await approve('DEV', agent, clean.runId, 'qa', 'Review');
    fake.data.set(claimWriteLock('DEV'), true);
    await expect(decideRelease('DEV', agent, clean.runId, 'qa', 'Inspect', 'Approved')).rejects.toThrow('in progress');
    expect((await getStatus('DEV', agent)).approvedRunId).toBeNull();
    fake.data.delete(claimWriteLock('DEV'));
    await recordIssueClaim({ ...sample.claims[0], agentId: agent, requestId: 'matched' });
    fake.staleClaims = true;
    fake.changelog.mockResolvedValue([sample.changes[0]]);
    await decideRelease('DEV', agent, clean.runId, 'qa', 'All evidence matched', 'Approved');
    expect((await getStatus('DEV', agent)).approvedRunId).toBe(clean.runId);
  });

  test('legacy evidence lacking claim results cannot become a baseline', async () => {
    const sample = generateSample();
    const passing = Object.fromEntries(sample.tickets.map(({ key, outcome }) => [key, outcome]));
    const first = await replay('DEV', 'external', 'owner', sample.version1.config, passing);
    await approve('DEV', 'external', first.runId, 'qa', 'Legacy approval');
    const record = fake.data.get(`run:DEV:external:${first.runId}`) as { unresolvedClaims?: number };
    delete record.unresolvedClaims;
    expect(await getStatus('DEV', 'external')).toMatchObject({ status: 'Changes Required', validatedVersion: null });
    await expect(decideRelease('DEV', 'external', first.runId, 'admin', 'Override', 'Approved'))
      .rejects.toThrow('Claim checks unavailable');
  });
});
