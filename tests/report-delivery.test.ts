import { beforeEach, expect, test, vi } from 'vitest';
import { ProxyRequestError } from '@forge/api';
import { confluenceAvailable } from '../src/confluence';
import { attachReport } from '../src/jira-work';

const requests = vi.hoisted(() => ({ jira: vi.fn(), confluence: vi.fn() }));

vi.mock('@forge/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@forge/api')>(),
  default: {
    asApp: () => ({ requestConfluence: requests.confluence }),
    asUser: () => ({ requestJira: requests.jira }),
  },
  route: (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((path, part, index) => path + (index ? String(values[index - 1]) : '') + part, ''),
}));

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const change = (project: string, attachment: { id: string; filename: string }[] = []) => ok({
  key: 'SUP-41', fields: { project: { key: project }, labels: ['gxp-change-control'], attachment },
});

beforeEach(() => {
  requests.jira.mockReset();
  requests.confluence.mockReset();
});

test('detects optional Confluence and surfaces transient service failures', async () => {
  requests.confluence.mockResolvedValueOnce(ok({ results: [] }));
  expect(await confluenceAvailable()).toBe(true);
  expect(requests.confluence.mock.lastCall?.[0]).toBe('/wiki/api/v2/spaces?limit=1');
  requests.confluence.mockRejectedValueOnce(new ProxyRequestError(404, 'PRODUCT_NOT_FOUND'));
  expect(await confluenceAvailable()).toBe(false);
  requests.confluence.mockResolvedValueOnce({ ok: false, status: 403 });
  expect(await confluenceAvailable()).toBe(false);
  requests.confluence.mockResolvedValueOnce({ ok: false, status: 503 });
  await expect(confluenceAvailable()).rejects.toThrow('503');
});

test('posts the signed report as a multipart HTML attachment and reuses a prior upload', async () => {
  const html = '<h2>Installation Qualification</h2><p>Signed evidence</p>';
  const runId = 'a'.repeat(64);
  const filename = `validation-report-${runId}.html`;
  const uploaded = { issueKey: 'SUP-41', attachmentId: '321' };
  requests.jira.mockResolvedValueOnce(change('SUP')).mockResolvedValueOnce(ok([{ id: '321', filename }]));
  expect(await attachReport('SUP', '1234', runId, html)).toEqual(uploaded);
  const [url, upload] = requests.jira.mock.lastCall!;
  expect(url).toBe('/rest/api/3/issue/1234/attachments');
  expect(upload.headers['X-Atlassian-Token']).toBe('no-check');
  const boundary = upload.headers['Content-Type'].split('boundary=')[1];
  expect(upload.body).toContain(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"`);
  expect(upload.body).toContain(html);
  expect(upload.body).toContain(`--${boundary}--\r\n`);

  requests.jira.mockClear().mockResolvedValueOnce(change('SUP', [{ id: '321', filename }]));
  expect(await attachReport('SUP', '1234', runId, html)).toEqual(uploaded);
  expect(requests.jira).toHaveBeenCalledOnce();

  requests.jira.mockClear().mockResolvedValueOnce(change('OTHER'));
  await expect(attachReport('SUP', '1234', runId, html)).rejects.toThrow('no longer in this project');
  expect(requests.jira).toHaveBeenCalledOnce();
});
