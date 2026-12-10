import { recordIssueClaim, verifyIssueAsUser } from './claim-store';
import { agentConfig, agentId, claimChanges, issueKey, jsonObject, projectKey, requireAccount,
  runId, text, timestamp } from './input';
import { getReport, getStatus, replay } from './validation-store';

type Inputs = Record<string, unknown>;
interface ActorContext {
  accountId?: string;
  principal?: { accountId?: string };
}

export async function recordClaim(payload: Inputs, context: ActorContext) {
  return recordIssueClaim({
    authorId: requireAccount(context.accountId ?? context.principal?.accountId),
    agentId: agentId(payload.agentId),
    issueKey: issueKey(payload.issueKey),
    requestId: text(payload.requestId, 'Request ID'),
    at: timestamp(payload.at),
    changes: claimChanges(payload.changesJson),
  });
}

export async function verifyClaims(payload: Inputs) {
  return verifyIssueAsUser(issueKey(payload.issueKey));
}

export async function getAgentStatus(payload: Inputs) {
  return getStatus(projectKey(payload.projectKey), agentId(payload.agentId));
}

export async function runValidation(payload: Inputs, context: ActorContext) {
  return replay(
    projectKey(payload.projectKey),
    agentId(payload.agentId),
    requireAccount(context.accountId ?? context.principal?.accountId),
    agentConfig(payload.configJson),
    jsonObject(payload.outputsJson, 'Replay output'),
  );
}

export async function getValidationReport(payload: Inputs) {
  return getReport(projectKey(payload.projectKey), agentId(payload.agentId), runId(payload.runId));
}
