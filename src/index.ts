import { makeResolver } from '@forge/resolver';
import { verifyIssueAsUser } from './claim-store';
import { agentId, issueKey, projectKey, requireAccount, runId, spaceId, text } from './input';
import { approve, loadSample, projectDashboard, publish, reviewRun } from './validation-store';

type RunSelection = { agentId: string; runId: string };
type Dashboard = ReturnType<typeof projectDashboard>;

export type UiResolvers = {
  dashboard: () => Dashboard;
  loadSample: () => Dashboard;
  review: (payload: RunSelection) => ReturnType<typeof reviewRun>;
  approve: (payload: RunSelection & { reason: string }) => Dashboard;
  publish: (payload: RunSelection & { spaceId: string }) => ReturnType<typeof publish>;
  issueEvidence: () => ReturnType<typeof verifyIssueAsUser>;
};

export const handler = makeResolver<UiResolvers>({
  dashboard: ({ context }) => projectDashboard(projectKey(context.extension?.project?.key)),

  loadSample: async ({ context }) => {
    const project = projectKey(context.extension?.project?.key);
    await loadSample(project, requireAccount(context.accountId));
    return projectDashboard(project);
  },

  review: ({ payload, context }) =>
    reviewRun(projectKey(context.extension?.project?.key), agentId(payload.agentId), runId(payload.runId)),

  approve: async ({ payload, context }) => {
    const project = projectKey(context.extension?.project?.key);
    await approve(project, agentId(payload.agentId), runId(payload.runId),
      requireAccount(context.accountId), text(payload.reason, 'Approval reason', 1000));
    return projectDashboard(project);
  },

  publish: ({ payload, context }) =>
    publish(projectKey(context.extension?.project?.key), agentId(payload.agentId),
      runId(payload.runId), spaceId(payload.spaceId)),

  issueEvidence: ({ context }) => verifyIssueAsUser(issueKey(context.extension?.issue?.key)),
});
