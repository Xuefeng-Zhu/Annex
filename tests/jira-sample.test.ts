import { beforeEach, expect, test, vi } from 'vitest';
import { runSample } from '../src/core/sample';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  kvs: new Map<string, unknown>(),
}));

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira: state.request }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((path, part, index) => path + (index ? String(values[index - 1]) : '') + part, ''),
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => state.kvs.get(key),
    set: async (key: string, value: unknown) => state.kvs.set(key, value),
    delete: async (key: string) => state.kvs.delete(key),
  },
}));

import { seedSampleIssues, deleteSampleIssues } from '../src/jira-sample';

type Issue = { id: string; key: string; fields: {
  project: { key: string }; labels: string[]; status: { statusCategory: { key: string } };
} };

const issues = new Map<string, Issue>();
const bulkSizes: number[] = [];
const deleted: string[] = [];
let batchLimit: number;

beforeEach(() => {
  state.kvs.clear();
  issues.clear();
  bulkSizes.length = 0;
  deleted.length = 0;
  batchLimit = 40;
  state.request.mockReset().mockImplementation(async (path: string, options?: { method: string; body?: string }) => {
    const response = (status: number, body?: unknown) => ({
      ok: status < 400, status, json: async () => body,
    });
    if (path === '/rest/api/3/search/jql') {
      expect(JSON.parse(options!.body!).jql).toBe('project = "SUP" AND labels = "va-sample"');
      // Deliberately return stale candidates, including ones whose project or label changed.
      return response(200, { issues: [...issues.values()], isLast: true });
    }
    if (path.startsWith('/rest/api/3/issue/createmeta/SUP/issuetypes?')) {
      return response(200, { issueTypes: [{ id: '10001', name: 'Service Request', subtask: false }], total: 1 });
    }
    if (path === '/rest/api/3/issue/bulkfetch') {
      const { issueIdsOrKeys } = JSON.parse(options!.body!) as { issueIdsOrKeys: string[] };
      const found = issueIdsOrKeys.flatMap((id) => issues.get(id) ?? []);
      return response(200, { issues: found, issueErrors: [] });
    }
    if (path === '/rest/api/3/issue/bulk') {
      const { issueUpdates } = JSON.parse(options!.body!) as {
        issueUpdates: { fields: { project: { key: string }; labels: string[]; issuetype: { id: string };
          description: { type: string } } }[];
      };
      bulkSizes.push(issueUpdates.length);
      const created = issueUpdates.slice(0, batchLimit).map(({ fields }) => {
        expect(fields.issuetype.id).toBe('10001');
        expect(fields.description.type).toBe('doc');
        const id = String(issues.size + 1);
        const issue: Issue = { id, key: `SUP-${id}`, fields: {
          ...fields, status: { statusCategory: { key: 'new' } },
        } };
        issues.set(id, issue);
        return { id, key: issue.key };
      });
      return response(201, { issues: created, errors: created.length < issueUpdates.length ? [{}] : [] });
    }
    const match = /^\/rest\/api\/3\/issue\/(\d+)(?:\?fields=.*|\/transitions)?$/.exec(path);
    if (!match) throw new Error(`Unexpected request ${path}`);
    const issue = issues.get(match[1]);
    if (!issue) return response(404);
    if (path.endsWith('/transitions')) {
      if (options?.method === 'POST') {
        issue.fields.status.statusCategory.key = 'done';
        return response(204);
      }
      return response(200, { transitions: issue.id === '40' ? [] : [{
        id: '9', name: 'Complete', to: { name: 'Done', statusCategory: { key: 'done' } },
      }] });
    }
    if (options?.method === 'DELETE') {
      deleted.push(issue.id);
      issues.delete(issue.id);
      return response(204);
    }
    return response(200, issue);
  });
});

test('retries only missing sample cases after a partial bulk create and preserves expected drift', async () => {
  batchLimit = 12;
  expect(await seedSampleIssues('SUP')).toMatchObject({ created: 12, done: 12, problems: [expect.any(String)] });
  batchLimit = 40;
  const result = await seedSampleIssues('SUP');
  expect(result).toMatchObject({ created: 28, done: 39, withoutDone: 1, problems: [] });
  expect(await seedSampleIssues('SUP')).toMatchObject({ created: 0, done: 39, withoutDone: 1 });
  expect(bulkSizes).toEqual([40, 28]);
  const { baseline, candidate, comparison, claims } = runSample(result.issueKeys);
  expect([baseline.score.passed, candidate.score.passed, comparison.regressions.length]).toEqual([38, 29, 9]);
  expect(claims[0].issueKey).toBe('SUP-1');
  expect(candidate.cases[0].fields.find(({ field }) => field === 'linkedCapa')?.expected).toBe('SUP-2');
});

test('reset rechecks both project and exact sample label before deleting', async () => {
  await seedSampleIssues('SUP');
  issues.get('1')!.fields.labels = ['va-sample-other'];
  issues.get('2')!.fields.project.key = 'OTHER';
  expect(await deleteSampleIssues('SUP')).toEqual({ deleted: 38, problems: [] });
  expect(deleted).not.toContain('1');
  expect(deleted).not.toContain('2');
  expect([...issues.keys()]).toEqual(['1', '2']);
});
