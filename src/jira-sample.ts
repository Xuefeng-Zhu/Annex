import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { doneTransition, sampleCaseLabel, sampleIssueEvidence, sampleLabel, selectIssueType,
  type JiraTransition } from './core/jira-evidence';
import { generateSample } from './core/sample';
import { jiraLabels, responseJson, searchIssues, type JiraIssue } from './jira';
import { issueFields, jsonHeaders, projectIssueTypes, type CreatedIssue } from './jira-work';

const labelQuery = (project: string) => `project = "${project}" AND labels = "${sampleLabel}"`;
const journalKey = (project: string) => `sample-jira:${project}`;
const sampleFields = ['project', 'labels', 'status'];

async function readSampleIssue(id: string, project: string): Promise<JiraIssue | undefined> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${id}?fields=project,labels,status`);
  if (response.status === 404) return undefined;
  const issue = await responseJson<JiraIssue>(response, 'Check Jira sample issue');
  const issueProject = issue.fields.project as { key?: string } | undefined;
  if (issueProject?.key === project && jiraLabels(issue.fields).includes(sampleLabel)) return issue;
}

async function inBatches<T, R>(items: T[], operation: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = [];
  for (let start = 0; start < items.length; start += 8) {
    results.push(...await Promise.allSettled(items.slice(start, start + 8).map(operation)));
  }
  return results;
}

async function sampleIssues(project: string) {
  const [tracked, found] = await Promise.all([
    kvs.get<string[]>(journalKey(project)),
    searchIssues(labelQuery(project), sampleFields),
  ]);
  const ids = [...new Set([...(tracked ?? []), ...found.map(({ id }) => id)])];
  const results = await inBatches(ids, (id) => readSampleIssue(id, project));
  return { ids, results };
}

async function resolve(issue: JiraIssue): Promise<boolean> {
  const status = issue.fields.status as { name?: string; statusCategory?: { key?: string } } | undefined;
  if (status?.statusCategory?.key === 'done' || status?.name?.toLowerCase() === 'done') return true;
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/transitions`);
  const { transitions } = await responseJson<{ transitions: JiraTransition[] }>(response, 'Read Jira transitions');
  const transition = doneTransition(transitions);
  if (!transition) return false;
  const updated = await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/transitions`, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ transition: { id: transition.id } }),
  });
  if (!updated.ok) throw new Error(`${issue.key}: transition failed (HTTP ${updated.status})`);
  return true;
}

export async function seedSampleIssues(project: string) {
  const tickets = generateSample().tickets;
  const { ids, results } = await sampleIssues(project);
  // A failed read cannot establish that the corresponding sample case is missing.
  const existing = results.flatMap((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value ? [result.value] : [];
  });
  const fixtureKeys = new Map(tickets.map(({ key }) => [sampleCaseLabel(key), key]));
  const byFixture = new Map<string, JiraIssue>();
  function register(issues: JiraIssue[]) {
    for (const issue of issues) {
      const label = jiraLabels(issue.fields).find((label) => fixtureKeys.has(label));
      if (label && !byFixture.has(fixtureKeys.get(label)!)) byFixture.set(fixtureKeys.get(label)!, issue);
    }
  }
  register(existing);
  const missing = tickets.filter(({ key }) => !byFixture.has(key));
  let created: CreatedIssue[] = [];
  const problems: string[] = [];

  if (missing.length) {
    const types = await projectIssueTypes(project);
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulk`, {
      method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({ issueUpdates: missing.map((ticket) => {
        const { labels, lines } = sampleIssueEvidence(ticket);
        return { fields: issueFields(project, selectIssueType(types, ticket.kind), ticket.summary, labels, lines) };
      }) }),
    });
    const result = await responseJson<{ issues?: CreatedIssue[]; errors?: unknown[] }>(response, 'Bulk-create Jira sample');
    created = result.issues ?? [];
    await kvs.set(journalKey(project), [...new Set([...ids, ...created.map(({ id }) => id)])]);
    if (created.length !== missing.length || result.errors?.length) {
      problems.push(`Jira created ${created.length} of ${missing.length} requested sample issues.`);
    }
    const reads = await inBatches(created, ({ id }) => readSampleIssue(id, project));
    register(reads.flatMap((result, index) => {
      if (result.status === 'fulfilled' && result.value) return [result.value];
      problems.push(`Could not read ${created[index].key} after creation.`);
      return [];
    }));
  }

  const issues = [...byFixture.values()];
  const outcomes = await inBatches(issues, resolve);
  let done = 0;
  let withoutDone = 0;
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === 'rejected') {
      problems.push(`${issues[index].key}: could not transition to Done. ${String(outcome.reason)}`);
    } else if (outcome.value) done++;
    else withoutDone++;
  }
  return { created: created.length, done, withoutDone, problems,
    issueKeys: Object.fromEntries([...byFixture].map(([fixture, { key }]) => [fixture, key])) };
}

export async function deleteSampleIssues(project: string) {
  const { ids, results } = await sampleIssues(project);
  const remaining: string[] = [];
  const problems: string[] = [];
  const verified = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value ? [result.value] : [];
    remaining.push(ids[index]);
    problems.push(`Could not confirm that Jira issue ${ids[index]} belongs to this project's sample.`);
    return [];
  });
  const deletions = await inBatches(verified, async (issue) => {
    // Omit deleteSubtasks so a sample issue cannot cascade to other issues.
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
    return response.ok;
  });
  let deleted = 0;
  for (const [index, result] of deletions.entries()) {
    if (result.status === 'fulfilled') {
      if (result.value) deleted++;
    } else {
      remaining.push(verified[index].id);
      problems.push(`Could not delete ${verified[index].key}: ${String(result.reason)}.`);
    }
  }
  if (remaining.length) await kvs.set(journalKey(project), remaining);
  else await kvs.delete(journalKey(project));
  return { deleted, problems };
}
