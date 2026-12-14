import { compileTriage, modelId } from './core/triage';
import type { ValidationSuite } from './core/validation';
import { text } from './input';
import { requireProjectAdmin } from './jira';
import type { LiveRequest, LiveResult } from './live-contract';
import { liveSuite } from './live-suite';
import { saveLiveRuns } from './validation-store';

export function execute(suite: ValidationSuite, prompts: string[]) {
  const inputs = Object.freeze(suite.cases.map(({ input: { key, kind, summary, description } }) =>
    Object.freeze({ key, kind, summary, description })));
  const trials = prompts.map(raw => {
    const instructions = text(raw, 'Triage instruction', 400);
    const agent = compileTriage(instructions);
    const outputs = Object.fromEntries(inputs.map(input => [input.key, agent(input)]));
    return { config: { instructions, model: modelId, actions: ['classify_deviation'], knowledge: {} }, outputs };
  });
  return { inputs, trials };
}

export async function liveCompare(project: string, owner: string, request: LiveRequest): Promise<LiveResult> {
  await requireProjectAdmin(project);
  if (!Array.isArray(request.prompts) || request.prompts.length !== 2) throw new Error('Provide two prompts.');
  const suite = liveSuite(request.dataset);
  const { inputs, trials } = execute(suite, request.prompts);
  const records = await saveLiveRuns(project, owner, suite, trials);
  return { suiteHash: suite.hash, model: modelId, inputs: [...inputs], trials: records };
}
