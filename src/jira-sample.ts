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

function belongsToSample(issue: JiraIssue, project: string) {
  const issueProject = issue.fields.project as { key?: string } | undefined;
  return issueProject?.key === project && jiraLabels(issue.fields).includes(sampleLabel);
}

async function readSampleIssue(id: string, project: string): Promise<JiraIssue | undefined> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${id}?fields=project,labels,status`);
  if (response.status === 404) return undefined;
  const issue = await responseJson<JiraIssue>(response, 'Check Jira sample issue');
  return belongsToSample(issue, project) ? issue : undefined;
}

async function fetchSampleIssues(ids: string[], project: string) {
  const issues: JiraIssue[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ issueIdsOrKeys: batch, fields: sampleFields }),
    });
    const result = await responseJson<{ issues: JiraIssue[] }>(response, 'Read Jira sample issues');
    issues.push(...result.issues.filter((issue) => belongsToSample(issue, project)));
    // Jira reports missing or inaccessible issues per ID. Confirm each omission before replacing a case.
    const returned = new Set(result.issues.map(({ id }) => id));
    const omitted = batch.filter((id) => !returned.has(id));
    const checked = await inBatches(omitted, (id) => readSampleIssue(id, project));
    for (const outcome of checked) {
      if (outcome.status === 'rejected') throw outcome.reason;
      if (outcome.value) issues.push(outcome.value);
    }
  }
  return issues;
}

async function inBatches<T, R>(items: T[], operation: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = [];
  for (let start = 0; start < items.length; start += 8) {
    results.push(...await Promise.allSettled(items.slice(start, start + 8).map(operation)));
  }
  return results;
}

async function sampleIssueIds(project: string) {
  const [tracked, found] = await Promise.all([
    kvs.get<string[]>(journalKey(project)),
    searchIssues(labelQuery(project), sampleFields),
  ]);
  return [...new Set([...(tracked ?? []), ...found.map(({ id }) => id)])];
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
  const ids = await sampleIssueIds(project);
  const existing = await fetchSampleIssues(ids, project);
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
    const read = await fetchSampleIssues(created.map(({ id }) => id), project);
    register(read);
    const readIds = new Set(read.map(({ id }) => id));
    for (const issue of created) {
      if (!readIds.has(issue.id)) problems.push(`Could not read ${issue.key} after creation.`);
    }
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
  const ids = await sampleIssueIds(project);
  const remaining: string[] = [];
  const problems: string[] = [];
  const deletions = await inBatches(ids, async (id) => {
    const issue = await readSampleIssue(id, project);
    if (!issue) return false;
    // Omit deleteSubtasks so a sample issue cannot cascade to other issues.
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${id}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`${issue.key}: HTTP ${response.status}`);
    return response.ok;
  });
  let deleted = 0;
  for (const [index, result] of deletions.entries()) {
    if (result.status === 'fulfilled') {
      if (result.value) deleted++;
    } else {
      remaining.push(ids[index]);
      problems.push(`Could not verify or delete Jira issue ${ids[index]}: ${String(result.reason)}.`);
    }
  }
  if (remaining.length) await kvs.set(journalKey(project), remaining);
  else await kvs.delete(journalKey(project));
  return { deleted, problems };
}
