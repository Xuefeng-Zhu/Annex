import { recordIssueClaim, verifyIssueAsUser } from './claim-store';
import { agentConfig, agentId, claimChanges, issueKey, jsonObject, projectKey, requireAccount,
  runId, text, timestamp } from './input';
import { investigate } from './investigation';
import { retest } from './retest';
import { getReport, getStatus, liveAgentId, replay, reviewRun } from './validation-store';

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

export async function investigateRun(payload: Inputs) {
  return investigate(projectKey(payload.projectKey), agentId(payload.agentId),
    payload.runId === undefined ? undefined : runId(payload.runId));
}

export async function requestRetest(payload: Inputs, context: ActorContext) {
  if (payload.confirmation !== 'RUN RETEST') {
    throw new Error('Show the candidate run and prompt to the reviewer, then ask them to reply RUN RETEST.');
  }
  const owner = requireAccount(context.accountId ?? context.principal?.accountId);
  const project = projectKey(payload.projectKey);
  const result = await retest(project, owner, {
    runId: runId(payload.runId), prompt: text(payload.prompt, 'Triage instruction', 400),
  });
  const { run } = result.trials[2];
  const { decision } = await reviewRun(project, liveAgentId, run.id);
  return {
    agentId: liveAgentId, runId: run.id, suiteHash: result.suiteHash, status: decision.status,
    blockers: decision.blockers, scores: result.trials.map(t => t.run.score),
    vsCandidate: result.vsCandidate, vsReference: result.vsReference,
    remainingFailures: run.cases.filter(c => !c.passed).map(c => ({
      caseId: c.caseId, fields: c.fields.filter(f => !f.passed).map(f => f.field),
    })),
  };
}
