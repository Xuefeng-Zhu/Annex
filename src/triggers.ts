import { reconcileClaimBatch, reconcileIssue } from './claim-store';

export async function scheduled() {
  await reconcileClaimBatch();
  return { statusCode: 204 };
}

export async function issueUpdated(event: { issue?: { id?: string; key?: string } }) {
  if (event.issue?.id && event.issue.key) {
    await reconcileIssue(event.issue.id, event.issue.key);
  }
}
