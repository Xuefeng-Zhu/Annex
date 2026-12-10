import { makeResolver } from '@forge/resolver';
import { verifyIssueAsUser } from './claim-store';
import { agentId, issueKey, projectKey, requireAccount, runId, spaceId, text } from './input';
import { approve, fileRunDeviation, listJiraReports, loadSample, projectConfluenceAvailable,
  projectDashboard, publish, readJiraReport, resetSample, reviewRun } from './validation-store';

type RunSelection = { agentId: string; runId: string };
type Dashboard = ReturnType<typeof projectDashboard>;

export type UiResolvers = {
  dashboard: () => Dashboard;
  loadSample: () => Promise<{ dashboard: Awaited<Dashboard>; sample: Awaited<ReturnType<typeof loadSample>> }>;
  resetSample: () => Promise<{ dashboard: Awaited<Dashboard>; sample: Awaited<ReturnType<typeof resetSample>> }>;
  review: (payload: RunSelection) => ReturnType<typeof reviewRun>;
  approve: (payload: RunSelection & { reason: string }) => Dashboard;
  publish: (payload: RunSelection & { spaceId?: string }) => ReturnType<typeof publish>;
  reports: () => ReturnType<typeof listJiraReports>;
  report: (payload: RunSelection) => ReturnType<typeof readJiraReport>;
  confluence: () => ReturnType<typeof projectConfluenceAvailable>;
  fileDeviation: (payload: RunSelection) => ReturnType<typeof fileRunDeviation>;
  projectClaims: (payload: { issueKey: string }) => ReturnType<typeof verifyIssueAsUser>;
  issueEvidence: () => ReturnType<typeof verifyIssueAsUser>;
};

export const handler = makeResolver<UiResolvers>({
  dashboard: ({ context }) => projectDashboard(projectKey(context.extension?.project?.key)),

  loadSample: async ({ context }) => {
    const project = projectKey(context.extension?.project?.key);
    const sample = await loadSample(project, requireAccount(context.accountId));
    return { dashboard: await projectDashboard(project), sample };
  },

  resetSample: async ({ context }) => {
    const project = projectKey(context.extension?.project?.key);
    const sample = await resetSample(project);
    return { dashboard: await projectDashboard(project), sample };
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
      runId(payload.runId), payload.spaceId === undefined ? undefined : spaceId(payload.spaceId)),

  reports: ({ context }) => listJiraReports(projectKey(context.extension?.project?.key)),

  report: ({ payload, context }) => readJiraReport(projectKey(context.extension?.project?.key),
    agentId(payload.agentId), runId(payload.runId)),

  confluence: ({ context }) => projectConfluenceAvailable(projectKey(context.extension?.project?.key)),

  fileDeviation: ({ payload, context }) => fileRunDeviation(projectKey(context.extension?.project?.key),
    agentId(payload.agentId), runId(payload.runId)),

  projectClaims: ({ payload, context }) => verifyIssueAsUser(
    issueKey(payload.issueKey), projectKey(context.extension?.project?.key)),
  issueEvidence: ({ context }) => verifyIssueAsUser(issueKey(context.extension?.issue?.key)),
});
