import api, { route } from '@forge/api';
import { descriptionText, kindLabels, readGxpOutcome, sampleLabel } from './core/jira-evidence';
import type { JiraChange } from './core/claims';
import type { HistoricalTicket } from './core/validation';

export interface JiraIssue {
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

export const PROJECT_ACCESS_PERMISSIONS = ['ADMINISTER_PROJECTS', 'ADMINISTER', 'BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES'] as const;

/**
 * Team-managed projects often report ADMINISTER_PROJECTS=false through
 * /mypermissions even for the project's own admins, so also accept Jira
 * admins and members who can browse, create and edit issues in the project.
 */
export function hasProjectAccess(permissions: Record<string, { havePermission: boolean } | undefined>): boolean {
  const has = (key: string) => permissions[key]?.havePermission === true;
  if (has('ADMINISTER_PROJECTS') || has('ADMINISTER')) return true;
  return has('BROWSE_PROJECTS') && has('CREATE_ISSUES') && has('EDIT_ISSUES');
}

export function hasReleaseAccess(permissions: Record<string, { havePermission: boolean } | undefined>): boolean {
  return permissions.ADMINISTER_PROJECTS?.havePermission === true || permissions.ADMINISTER?.havePermission === true;
}

async function projectPermissions(projectKey: string) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${PROJECT_ACCESS_PERMISSIONS.join(',')}`,
  );
  const { permissions } = await responseJson<{
    permissions: Record<string, { havePermission: boolean }>;
  }>(response, 'Check Jira project permission');
  return permissions;
}

export async function requireReleaseAdmin(projectKey: string): Promise<void> {
  if (!hasReleaseAccess(await projectPermissions(projectKey))) {
    throw new Error('Release decisions require a Jira or project administrator.');
  }
}

export async function requireProjectAdmin(projectKey: string): Promise<void> {
  if (!hasProjectAccess(await projectPermissions(projectKey))) {
    throw new Error('You need permission to browse, create and edit issues in this Jira project (or be a project admin)');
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

export function jiraLabels(fields: JiraIssue['fields']): string[] {
  return Array.isArray(fields.labels) ? fields.labels : [];
}

export async function searchIssues(jql: string, fields: string[]): Promise<JiraIssue[]> {
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, fields, maxResults: 50, nextPageToken }),
    });
    const page = await responseJson<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      response, 'Search Jira issues',
    );
    issues.push(...page.issues);
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken);
  return issues;
}

export async function readResolvedTickets(projectKey: string): Promise<Array<HistoricalTicket & { issueId: string }>> {
  const [classification, patientImpact] = [
    process.env.JIRA_CLASSIFICATION_FIELD, process.env.JIRA_PATIENT_IMPACT_FIELD,
  ].map((field) => field && /^customfield_\d+$/.test(field) ? field : '');
  const issues = await searchIssues(
    `project = "${projectKey}" AND (labels IN ("${kindLabels.Deviation}", "${kindLabels.CAPA}") OR resolution IS NOT EMPTY) ORDER BY key ASC`,
    ['summary', 'description', 'labels', 'issuetype', 'priority', 'resolutiondate', 'status', 'updated', 'issuelinks',
      ...[classification, patientImpact].filter(Boolean)],
  );
  const sampleKeys = new Map<string, string>();
  for (const { key, fields } of issues) {
    const labels = jiraLabels(fields);
    if (!labels.includes(sampleLabel)) continue;
    const fixture = labels.find((label) => /^va-case-dev-\d+$/.test(label));
    if (fixture) sampleKeys.set(fixture.slice('va-case-'.length).toUpperCase(), key);
  }

  return issues.flatMap(({ id, key, fields }) => {
    const labels = jiraLabels(fields);
    const issueType = fieldValue(fields.issuetype);
    const kind = labels.includes(kindLabels.CAPA) || issueType === 'CAPA' ? 'CAPA'
      : labels.includes(kindLabels.Deviation) || issueType === 'Deviation' ? 'Deviation' : undefined;
    if (!kind || labels.includes(kindLabels['Change Control'])) return [];
    const status = fields.status as { statusCategory?: { key?: string } } | undefined;
    const resolvedAt = fieldValue(fields.resolutiondate)
      ?? (status?.statusCategory?.key === 'done' ? fieldValue(fields.updated) : undefined);
    if (!resolvedAt) return [];
    const description = descriptionText(fields.description);
    const outcome = readGxpOutcome(description);
    const linkedCapas = ((fields.issuelinks ?? []) as JiraLink[]).flatMap((link) => {
      const other = link.outwardIssue ?? link.inwardIssue;
      return other?.fields?.issuetype?.name === 'CAPA' ? [other.key] : [];
    }).sort();
    const linkedCapa = outcome.linkedCapa ?? linkedCapas[0];
    return [{
      issueId: id, key, kind, resolvedAt, summary: fieldValue(fields.summary) ?? '', description,
      outcome: {
        classification: outcome.classification ?? fieldValue(fields[classification]),
        patientImpact: outcome.patientImpact ?? fieldValue(fields[patientImpact]),
        priority: outcome.priority ?? fieldValue(fields.priority),
        linkedCapa: labels.includes(sampleLabel) && linkedCapa ? sampleKeys.get(linkedCapa) : linkedCapa,
      },
    }];
  });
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
