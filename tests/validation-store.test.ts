import { beforeEach, describe, expect, test, vi } from 'vitest';
import { generateSample, sampleAgentId } from '../src/core/sample';

const fake = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  requireAdmin: vi.fn(),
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
    query: () => ({
      where: (_field: string, prefix: string) => ({
        limit: () => ({
          getMany: async () => ({
            results: [...fake.data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })),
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
  requireProjectAdmin: fake.requireAdmin,
  requireVisibleIssues: fake.requireVisible,
  searchIssues: async () => [],
  readResolvedTickets: async () => generateSample().tickets,
}));

import { approve, fileRunDeviation, getReport, getStatus, loadSample, projectDashboard, publish,
  readJiraReport, replay, resetSample } from '../src/validation-store';

describe('validation workflow with mocked Forge storage and product APIs', () => {
  beforeEach(() => {
    fake.data.clear();
    fake.requireAdmin.mockReset().mockResolvedValue(undefined);
    fake.requireVisible.mockReset().mockResolvedValue(undefined);
    fake.publishReport.mockReset().mockResolvedValue({ id: '321' });
    fake.confluenceAvailable.mockReset().mockResolvedValue(true);
    fake.createGxpIssue.mockReset().mockResolvedValue({ id: '123', key: 'DEV-41' });
    fake.attachReport.mockReset().mockResolvedValue({ issueKey: 'DEV-41', attachmentId: '1234' });
  });

  test('keeps the sample candidate unvalidated until QA signs and reuses a published page', async () => {
    await loadSample('DEV', 'owner-account');
    await loadSample('DEV', 'another-account');
    const dashboard = await projectDashboard('DEV');
    const [baseline, candidate] = dashboard.sample!.runs;
    expect([baseline.score.passed, candidate.score.passed]).toEqual([38, 29]);
    expect(candidate.owner).toBe('owner-account');
    expect(await getStatus('DEV', sampleAgentId)).toMatchObject({
      status: 'unvalidated', validatedVersion: baseline.versionHash,
    });
    await expect(publish('DEV', sampleAgentId, candidate.runId, '123')).rejects.toThrow('QA approval');
    expect(fake.publishReport).not.toHaveBeenCalled();

    const signature = await approve('DEV', sampleAgentId, candidate.runId, 'qa-account', 'Reviewed evidence');
    expect(signature.accountId).toBe('qa-account');
    expect(await approve('DEV', sampleAgentId, candidate.runId, 'other', 'Repeated approval')).toEqual(signature);
    expect(await getStatus('DEV', sampleAgentId)).toMatchObject({
      status: 'validated', validatedVersion: candidate.versionHash,
    });
    expect(await publish('DEV', sampleAgentId, candidate.runId, '123')).toEqual({ destination: 'confluence', id: '321' });
    expect(await publish('DEV', sampleAgentId, candidate.runId, '123')).toEqual({ destination: 'confluence', id: '321' });
    expect(fake.publishReport).toHaveBeenCalledOnce();
    expect(fake.publishReport.mock.calls[0][2]).toContain(signature.runHash);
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

  test('compares live agent replays against a signed baseline and checks source issue access', async () => {
    const sample = generateSample();
    const previous = await replay('DEV', 'external-agent', 'owner', sample.version1.config, sample.outputs1);
    await approve('DEV', 'external-agent', previous.runId, 'qa-account', 'Approved baseline');
    const current = await replay('DEV', 'external-agent', 'owner', sample.version2.config, sample.outputs2);
    expect(current).toMatchObject({ regressions: 9, fixes: 0, delta: -22.5, risk: 'high' });
    expect(await getStatus('DEV', 'external-agent')).toMatchObject({
      status: 'unvalidated', validatedVersion: previous.versionHash,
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
});
