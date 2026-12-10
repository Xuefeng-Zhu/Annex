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
