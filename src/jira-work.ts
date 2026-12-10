import { randomUUID } from 'node:crypto';
import api, { route } from '@forge/api';
import { adf, kindLabels, selectIssueType, type GxpKind, type JiraIssueType } from './core/jira-evidence';
import { responseJson } from './jira';

export const jsonHeaders = { 'Content-Type': 'application/json' };

export interface CreatedIssue {
  id: string;
  key: string;
}

export async function projectIssueTypes(project: string): Promise<JiraIssueType[]> {
  const types: JiraIssueType[] = [];
  for (;;) {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/createmeta/${project}/issuetypes?startAt=${types.length}&maxResults=50`,
    );
    const page = await responseJson<{ issueTypes: JiraIssueType[]; total: number }>(response, 'Read creatable Jira issue types');
    types.push(...page.issueTypes);
    if (!page.issueTypes.length || types.length >= page.total) return types;
  }
}

export function issueFields(project: string, type: JiraIssueType, summary: string, labels: string[], lines: string[]) {
  return {
    project: { key: project }, issuetype: { id: type.id }, summary, labels, description: adf(lines),
  };
}

export async function createGxpIssue(project: string, kind: GxpKind, summary: string, lines: string[], labels: string[] = []) {
  const type = selectIssueType(await projectIssueTypes(project), kind);
  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ fields: issueFields(project, type, summary, [kindLabels[kind], ...labels], lines) }),
  });
  return responseJson<CreatedIssue>(response, `Create Jira ${kind}`);
}

interface Attachment {
  id: string;
  filename: string;
}

export async function attachReport(project: string, issueId: string, runId: string, xhtml: string) {
  const filename = `validation-report-${runId}.html`;
  const client = api.asUser();
  const issue = await responseJson<{ key: string; fields: {
    project: { key: string }; labels: string[]; attachment?: Attachment[];
  } }>(await client.requestJira(route`/rest/api/3/issue/${issueId}?fields=project,labels,attachment`),
    'Read Change Control attachments');
  if (issue.fields.project.key !== project || !issue.fields.labels.includes(kindLabels['Change Control'])) {
    throw new Error('Change Control issue is no longer in this project or is missing its GxP label');
  }
  const existing = issue.fields.attachment?.find((attachment) => attachment.filename === filename);
  if (existing) return { issueKey: issue.key, attachmentId: existing.id };

  const boundary = randomUUID();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Validation report</title>
<style>body{font:16px system-ui;margin:2rem}table{border-collapse:collapse}th,td{border:1px solid #aaa;padding:.35rem;text-align:left;overflow-wrap:anywhere}code{overflow-wrap:anywhere}</style>
</head><body>${xhtml}</body></html>`;
  const response = await client.requestJira(route`/rest/api/3/issue/${issueId}/attachments`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'X-Atlassian-Token': 'no-check' },
    body: [
      `--${boundary}`, `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      'Content-Type: text/html; charset=utf-8', '', html, `--${boundary}--`, '',
    ].join('\r\n'),
  });
  const [uploaded] = await responseJson<Attachment[]>(response, 'Attach HTML report to Change Control');
  if (!uploaded) throw new Error('Jira did not return the report attachment');
  return { issueKey: issue.key, attachmentId: uploaded.id };
}
