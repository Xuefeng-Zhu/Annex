import api, { route } from '@forge/api';
import { responseJson } from './jira';

export async function publishReport(spaceId: string, title: string, value: string): Promise<{ id: string }> {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, title, status: 'current', body: { representation: 'storage', value } }),
  });
  return responseJson<{ id: string }>(response, 'Publish Confluence report');
}
