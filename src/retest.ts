import { modelId } from './core/triage';
import { requireAccount, runId } from './input';
import { requireProjectAdmin } from './jira';
import { execute } from './live';
import { liveSets } from './live-contract';
import { liveSuite } from './live-suite';
import { getRun, liveAgentId, saveRetest } from './validation-store';

export interface RetestRequest { runId: string; prompt: string }

// Resolve the pair from the requested candidate, never from the latest run or client data.
export async function retest(project: string, owner: string, request: RetestRequest) {
  requireAccount(owner);
  await requireProjectAdmin(project);
  const candidate = await getRun(project, liveAgentId, runId(request.runId));
  if (!candidate.synthetic || !candidate.referenceRunId || candidate.retest ||
    candidate.comparisonBasis !== 'Playground reference') throw new Error('Choose a v2 playground run to retest.');
  const reference = await getRun(project, liveAgentId, candidate.referenceRunId);
  const suite = liveSets.map(s => liveSuite(s.id)).find(s => s.hash === candidate.run.suiteHash);
  if (!suite || !reference.synthetic || reference.run.suiteHash !== suite.hash ||
    candidate.comparison?.previousVersion !== reference.version.hash ||
    [reference, candidate].some(r => r.version.config.model !== modelId)) {
    throw new Error('Frozen input or model has changed. Run both prompts again.');
  }
  const { inputs, trials } = execute(suite, [request.prompt]);
  const third = await saveRetest(project, owner, suite, trials[0], reference, candidate);
  return { model: modelId, suiteHash: suite.hash, inputs: [...inputs], trials: [reference, candidate, third],
    vsReference: third.retest.vsReference, vsCandidate: third.retest.vsCandidate };
}
