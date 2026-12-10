import api, { route } from '@forge/api';
import type { JiraChange } from './core/claims';
import type { HistoricalTicket } from './core/validation';

interface JiraIssue {
  id: string;
  key: string;
  fields: Record<string, unknown>;
}

interface JiraHistory {
  id: string;
  author?: { accountId?: string };
  created: string;
  items: {
    field: string;
    fieldId?: string;
    from?: string | null;
    fromString?: string | null;
    to?: string | null;
    toString?: string | null;
  }[];
}

export async function responseJson<T>(response: { ok: boolean; status: number; json(): Promise<unknown> }, operation: string) {
  if (!response.ok) throw new Error(`${operation} failed (HTTP ${response.status})`);
  return await response.json() as T;
}

export async function jiraIssue(issueKey: string): Promise<JiraIssue> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=project`);
  return responseJson<JiraIssue>(response, 'Read Jira issue');
}

export async function requireProjectAdmin(projectKey: string): Promise<void> {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`,
  );
  const { permissions } = await responseJson<{
    permissions: Record<string, { havePermission: boolean }>;
  }>(response, 'Check Jira project permission');
  if (!permissions.ADMINISTER_PROJECTS?.havePermission) {
    throw new Error('Jira project administration permission is required');
  }
}

export async function readChangelog(issueId: string, issueKey: string, actor: 'user' | 'app') {
  const client = actor === 'user' ? api.asUser() : api.asApp();
  const changes: JiraChange[] = [];
  let startAt = 0;
  for (;;) {
    const response = await client.requestJira(
      route`/rest/api/3/issue/${issueId}/changelog?startAt=${startAt}&maxResults=100`,
    );
    const page = await responseJson<{ values: JiraHistory[]; isLast: boolean }>(response, 'Read Jira changelog');
    for (const entry of page.values) {
      const authorId = entry.author?.accountId;
      if (!authorId) continue;
      entry.items.forEach((item, index) => changes.push({
        id: `${entry.id}:${index}`,
        issueKey,
        authorId,
        at: entry.created,
        field: item.fieldId ?? item.field,
        from: item.fromString ?? item.from ?? null,
        to: item.toString ?? item.to ?? null,
      }));
    }
    if (page.isLast || !page.values.length) return changes;
    startAt += page.values.length;
  }
}

interface JiraLink {
  inwardIssue?: { key: string; fields?: { issuetype?: { name: string } } };
  outwardIssue?: { key: string; fields?: { issuetype?: { name: string } } };
}

function fieldValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    if ('value' in value && typeof value.value === 'string') return value.value;
    if ('name' in value && typeof value.name === 'string') return value.name;
  }
  return undefined;
}

function descriptionText(value: unknown): string {
  if (typeof value === 'string') return value;
  const node = value as { type?: string; text?: string; content?: unknown[] } | null | undefined;
  if (!node) return '';
  if (node.type === 'text') return node.text ?? '';
  const separator = ['doc', 'bulletList', 'orderedList', 'listItem'].includes(node.type ?? '') ? '\n' : '';
  return node.content?.map(descriptionText).join(separator) ?? '';
}

export async function readResolvedTickets(projectKey: string): Promise<HistoricalTicket[]> {
  const classification = process.env.JIRA_CLASSIFICATION_FIELD;
  const patientImpact = process.env.JIRA_PATIENT_IMPACT_FIELD;
  if (!classification || !patientImpact || ![classification, patientImpact].every(
    (field) => /^customfield_\d+$/.test(field),
  )) {
    throw new Error('Configure JIRA_CLASSIFICATION_FIELD and JIRA_PATIENT_IMPACT_FIELD');
  }

  const result: HistoricalTicket[] = [];
  let nextPageToken: string | undefined;
  do {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql: `project = "${projectKey}" AND resolution IS NOT EMPTY AND issuetype IN ("Deviation", "CAPA") ORDER BY key ASC`,
        fields: ['summary', 'description', 'issuetype', 'priority', 'resolutiondate', 'issuelinks',
          classification, patientImpact],
        maxResults: 50,
        nextPageToken,
      }),
    });
    const page = await responseJson<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      response, 'Search resolved Jira issues',
    );
    for (const { key, fields } of page.issues) {
      const links = ((fields.issuelinks ?? []) as JiraLink[]).flatMap((link) => {
        const other = link.outwardIssue ?? link.inwardIssue;
        return other?.fields?.issuetype?.name === 'CAPA' ? [other.key] : [];
      });
      const linkedCapa = [...new Set(links)].sort()[0];
      result.push({
        key,
        kind: fieldValue(fields.issuetype) === 'CAPA' ? 'CAPA' : 'Deviation',
        resolvedAt: fieldValue(fields.resolutiondate) ?? null,
        summary: fieldValue(fields.summary) ?? '',
        description: descriptionText(fields.description),
        outcome: {
          classification: fieldValue(fields[classification]),
          patientImpact: fieldValue(fields[patientImpact]),
          priority: fieldValue(fields.priority),
          linkedCapa,
        },
      });
    }
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken);
  return result;
}

export async function requireVisibleIssues(keys: string[]) {
  for (let offset = 0; offset < keys.length; offset += 50) {
    const batch = keys.slice(offset, offset + 50);
    if (!batch.every((key) => /^[A-Z][A-Z0-9_]*-\d+$/.test(key))) {
      throw new Error('Stored validation has an invalid issue key');
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: `key IN (${batch.map((key) => JSON.stringify(key)).join(',')})`,
        fields: ['key'], maxResults: 50 }),
    });
    const { issues } = await responseJson<{ issues: JiraIssue[] }>(response, 'Check run evidence access');
    const visible = new Set(issues.map(({ key }) => key));
    if (batch.some((key) => !visible.has(key))) throw new Error('Some validation source issues are unavailable');
  }
}
