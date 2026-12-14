import { kvs, WhereConditions } from '@forge/kvs';
import { claimToleranceMs, verifyClaims, type ActionClaim, type ChangeValue } from './core/claims';
import { sha256 } from './core/version';
import { jiraIssue, readChangelog } from './jira';
import { projectKey } from './input';
import { listByPrefix, withStorageLock } from './storage';

interface StoredClaim extends ActionClaim {
  issueId: string;
  previousId?: string;
}

const prefix = (issueId: string) => `claim:${issueId}:`;
const headKey = (issueId: string) => `claim-head:${issueId}`;
export const claimWriteLock = (project: string) => `lock:claims:${project}`;

// The legacy prefix can lag a write. Follow the transactional head through any
// gaps, reusing indexed rows and fetching only missing claims by direct key.
export async function issueClaims(issueId: string): Promise<ActionClaim[]> {
  const rows = await listByPrefix<StoredClaim>(prefix(issueId));
  const byId = new Map(rows.map(row => [row.id, row]));
  const visited = new Set<string>();
  let id = await kvs.get<string>(headKey(issueId));
  while (id) {
    const row: StoredClaim | undefined = byId.get(id) ?? await kvs.get<StoredClaim>(prefix(issueId) + id);
    if (visited.has(id) || !row || row.id !== id || row.issueId !== issueId) {
      throw new Error('Incomplete claim history. Retry before approving release.');
    }
    visited.add(id);
    byId.set(id, row);
    id = row.previousId;
  }
  return [...byId.values()].map(({ issueId: _issueId, previousId: _previous, ...claim }) => claim);
}

export async function recordIssueClaim(input: {
  authorId: string; agentId: string; issueKey: string; requestId: string;
  at: string; changes: Record<string, ChangeValue>;
}) {
  const issue = await jiraIssue(input.issueKey);
  const at = new Date(input.at).toISOString();
  if (Date.parse(at) > Date.now() + claimToleranceMs) throw new Error('Claim timestamp is in the future');
  const id = sha256({ authorId: input.authorId, requestId: input.requestId, issue: issue.id });
  const claim: StoredClaim = {
    id, issueId: issue.id, issueKey: issue.key, agentId: input.agentId,
    authorId: input.authorId, at, changes: input.changes,
  };
  const project = projectKey((issue.fields.project as { key?: string } | undefined)?.key);
  return withStorageLock(claimWriteLock(project), async () => {
    const key = prefix(issue.id) + id;
    const existing = await kvs.get<StoredClaim>(key);
    if (existing) {
      const { previousId: _previous, ...stored } = existing;
      if (sha256({ ...stored, issueKey: claim.issueKey }) !== sha256(claim)) {
        throw new Error('Request ID already belongs to a different claim');
      }
    } else {
      const previousId = await kvs.get<string>(headKey(issue.id));
      await kvs.transact().set(key, previousId ? { ...claim, previousId } : claim)
        .set(headKey(issue.id), id).execute();
    }
    return { id, issueKey: issue.key, at };
  });
}

async function getEvidence(issueId: string, issueKey: string, actor: 'user' | 'app') {
  const claims = (await issueClaims(issueId)).map(claim => ({ ...claim, issueKey }));
  const changes = claims.length ? await readChangelog(issueId, issueKey, actor) : [];
  // Keep evidence available to match other claims while the collection window is open.
  const verification = verifyClaims(claims, changes).filter((result) => {
    if (result.status !== 'missing') return true;
    const claim = claims.find(({ id }) => id === result.claimId)!;
    return Date.parse(claim.at) + claimToleranceMs <= Date.now();
  });
  return { claims, verification };
}

export async function verifyIssueAsUser(issueKey: string, project?: string) {
  const issue = await jiraIssue(issueKey);
  const issueProject = issue.fields.project as { key?: string } | undefined;
  if (project && issueProject?.key !== project) throw new Error('Choose an issue in the current Jira project');
  const [evidence, check] = await Promise.all([
    getEvidence(issue.id, issue.key, 'user'),
    kvs.get<{ checkedAt: string }>(`verification:${issue.id}`),
  ]);
  return { ...evidence, lastAutomaticCheck: check?.checkedAt ?? null };
}

export async function reconcileIssue(issueId: string, issueKey: string) {
  const evidence = await getEvidence(issueId, issueKey, 'app');
  if (evidence.claims.length) {
    const counts = { matched: 0, mismatch: 0, missing: 0, 'unclaimed-change': 0 };
    for (const { status } of evidence.verification) counts[status]++;
    await kvs.set(`verification:${issueId}`, { checkedAt: new Date().toISOString(), counts });
  }
}

export async function reconcileClaimBatch() {
  const cursorKey = 'claim-scan-cursor';
  const cursor = await kvs.get<string>(cursorKey);
  const query = kvs.query().where('key', WhereConditions.beginsWith('claim:')).limit(10);
  const page = await (cursor ? query.cursor(cursor) : query).getMany<StoredClaim>();
  const byIssue = new Map(page.results.map(({ value }) => [value.issueId, value.issueKey]));
  const results = await Promise.allSettled([...byIssue].map(([id, key]) => reconcileIssue(id, key)));
  // Advance even when one issue has been deleted or lost app access.
  if (page.nextCursor) await kvs.set(cursorKey, page.nextCursor);
  else await kvs.delete(cursorKey);
  for (const result of results) {
    if (result.status === 'rejected') console.error('Claim reconciliation failed', result.reason);
  }
}
