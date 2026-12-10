import api, { ProxyRequestError, RequestProductNotAllowedError, route } from '@forge/api';
import { responseJson } from './jira';

export async function confluenceAvailable(): Promise<boolean> {
  const unavailable = (status: number) => [401, 403, 404].includes(status);
  try {
    const response = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?limit=1`, {
      headers: { Accept: 'application/json' },
    });
    if (unavailable(response.status)) return false;
    if (!response.ok) throw new Error(`Check Confluence availability failed (HTTP ${response.status})`);
    return true;
  } catch (error) {
    if (error instanceof RequestProductNotAllowedError
      || (error instanceof ProxyRequestError && unavailable(error.status))) return false;
    throw error;
  }
}

export async function publishReport(spaceId: string, title: string, value: string): Promise<{ id: string }> {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, title, status: 'current', body: { representation: 'storage', value } }),
  });
  return responseJson<{ id: string }>(response, 'Publish Confluence report');
}
