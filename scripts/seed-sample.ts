// Pre-seed the 40 GxP sample issues over the Jira REST API (CI only).
// The app's "Load GxP sample" button later finds them by label and only records state, so there are no duplicates.
import { doneTransition, sampleCaseLabel, sampleIssueEvidence, sampleLabel, selectIssueType } from '../src/core/jira-evidence';
import { generateSample } from '../src/core/sample';
import { issueFields } from '../src/jira-work';

const site = process.env.SITE ?? 'fankzhu.atlassian.net';
const project = process.env.PROJECT ?? 'GXP';
const auth = 'Basic ' + Buffer.from(`${process.env.FORGE_EMAIL}:${process.env.FORGE_API_TOKEN}`).toString('base64');
const base = `https://${site}/rest/api/3`;

async function jira<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(base + path, { ...init, headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${res.status} ${text.slice(0, 500)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

async function main() {
const tickets = generateSample().tickets;
const existing = await jira<{ issues: { key: string; fields: { labels: string[] } }[] }>('/search/jql', {
  method: 'POST', body: JSON.stringify({ jql: `project = "${project}" AND labels = "${sampleLabel}"`, fields: ['labels'], maxResults: 100 }),
});
const have = new Set(existing.issues.flatMap((i) => i.fields.labels));
const missing = tickets.filter((t) => !have.has(sampleCaseLabel(t.key)));
console.log(`existing ${existing.issues.length}, creating ${missing.length}`);
const types = (await jira<{ issueTypes: any[] }>(`/issue/createmeta/${project}/issuetypes?maxResults=50`)).issueTypes;
console.log('issue types:', types.map((t) => t.name).join(', '));
let created: { id: string; key: string }[] = [];
for (let i = 0; i < missing.length; i += 50) {
  const r = await jira<{ issues: { id: string; key: string }[]; errors: unknown[] }>('/issue/bulk', {
    method: 'POST', body: JSON.stringify({ issueUpdates: missing.slice(i, i + 50).map((t) => {
      const { labels, lines } = sampleIssueEvidence(t);
      return { fields: issueFields(project, selectIssueType(types, t.kind), t.summary, labels, lines) };
    }) }),
  });
  created.push(...r.issues);
  if (r.errors?.length) console.log('errors:', JSON.stringify(r.errors).slice(0, 800));
}
console.log(`created ${created.length}`);
const all = await jira<{ issues: { id: string; key: string; fields: any }[] }>('/search/jql', {
  method: 'POST', body: JSON.stringify({ jql: `project = "${project}" AND labels = "${sampleLabel}"`, fields: ['status'], maxResults: 100 }),
});
let done = 0;
for (const issue of all.issues) {
  if (issue.fields.status?.statusCategory?.key === 'done') { done++; continue; }
  const { transitions } = await jira<{ transitions: any[] }>(`/issue/${issue.id}/transitions`);
  const t = doneTransition(transitions);
  if (!t) continue;
  await jira(`/issue/${issue.id}/transitions`, { method: 'POST', body: JSON.stringify({ transition: { id: t.id } }) });
  done++;
}
console.log(`sample issues ${all.issues.length}, done ${done}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
