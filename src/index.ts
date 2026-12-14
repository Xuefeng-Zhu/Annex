import { makeResolver } from '@forge/resolver';
import { verifyIssueAsUser } from './claim-store';
import { agentId, issueKey, projectKey, requireAccount, runId, spaceId, text } from './input';
import { investigate } from './investigation';
import { retest, type RetestRequest } from './retest';
import { liveCompare } from './live';
import type { LiveRequest, LiveResult } from './live-contract';
import { approve, decideRelease, fileRunDeviation, listJiraReports, loadSample, projectConfluenceAvailable,
  projectDashboard, publish, readJiraReport, resetSample, reviewRun } from './validation-store';

type RunSelection = { agentId: string; runId: string };
type Dashboard = ReturnType<typeof projectDashboard>;

export type UiResolvers = {
  dashboard: () => Dashboard;
  loadSample: () => Promise<{ dashboard: Awaited<Dashboard>; sample: Awaited<ReturnType<typeof loadSample>> }>;
  resetSample: () => Promise<{ dashboard: Awaited<Dashboard>; sample: Awaited<ReturnType<typeof resetSample>> }>;
  review: (payload: RunSelection) => ReturnType<typeof reviewRun>;
  investigate: (payload: RunSelection) => ReturnType<typeof investigate>;
  retest: (payload: RetestRequest) => Promise<{ result: Awaited<ReturnType<typeof retest>>; dashboard: Awaited<Dashboard> }>;
  liveCompare: (payload: LiveRequest) => Promise<{ result: LiveResult; dashboard: Awaited<Dashboard> }>;
  decideRelease: (payload: RunSelection & { reason: string; choice: 'Approved' | 'Rejected' }) => Dashboard;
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

  investigate: ({ payload, context }) =>
    investigate(projectKey(context.extension?.project?.key), agentId(payload.agentId), runId(payload.runId)),

  retest: async ({ payload, context }) => {
    const project = projectKey(context.extension?.project?.key);
    const result = await retest(project, requireAccount(context.accountId), payload);
    return { result, dashboard: await projectDashboard(project) };
  },

  liveCompare: async ({ context, payload }) => {
    const project = projectKey(context.extension?.project?.key);
    const result = await liveCompare(project, requireAccount(context.accountId), payload);
    return { result, dashboard: await projectDashboard(project) };
  },

  decideRelease: async ({ context, payload }) => {
    const project = projectKey(context.extension?.project?.key);
    if (payload.choice !== 'Approved' && payload.choice !== 'Rejected') throw new Error('Choose a release decision.');
    await decideRelease(project, agentId(payload.agentId), runId(payload.runId),
      requireAccount(context.accountId), text(payload.reason, 'Release reason', 1000), payload.choice);
    return projectDashboard(project);
  },

  approve: async ({ payload, context }) => {
    const project = projectKey(context.extension?.project?.key);
    await approve(project, agentId(payload.agentId), runId(payload.runId),
      requireAccount(context.accountId), text(payload.reason, 'Evidence review reason', 1000));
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
