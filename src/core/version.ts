import { createHash } from 'node:crypto';

export interface AgentConfig {
  instructions: string;
  knowledge: Record<string, number>;
  actions: readonly string[];
  model: string;
}

export type AgentDiff = Partial<{
  [Field in keyof AgentConfig]: { before: AgentConfig[Field]; after: AgentConfig[Field] };
}>;

export interface AgentVersion {
  hash: string;
  config: AgentConfig;
  createdAt: string;
  diff: AgentDiff;
}

export function sortKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.entries(item).sort(([a], [b]) => sortKeys(a, b)));
    }
    return item;
  });
}

export function sha256(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function normalize(config: AgentConfig): AgentConfig {
  return {
    instructions: config.instructions,
    knowledge: { ...config.knowledge },
    actions: [...new Set(config.actions)].sort(sortKeys),
    model: config.model,
  };
}

export function diffAgentConfigs(before: AgentConfig, after: AgentConfig): AgentDiff {
  const previous = normalize(before);
  const current = normalize(after);
  function change<Value>(before: Value, after: Value) {
    return canonicalJson(before) === canonicalJson(after) ? undefined : { before, after };
  }
  const instructions = change(previous.instructions, current.instructions);
  const knowledge = change(previous.knowledge, current.knowledge);
  const actions = change(previous.actions, current.actions);
  const model = change(previous.model, current.model);
  return {
    ...(instructions && { instructions }),
    ...(knowledge && { knowledge }),
    ...(actions && { actions }),
    ...(model && { model }),
  };
}

export function createAgentVersion(
  config: AgentConfig,
  createdAt: string,
  previous?: AgentVersion,
): AgentVersion {
  const snapshot = normalize(config);
  return {
    hash: sha256(snapshot),
    config: snapshot,
    createdAt: new Date(createdAt).toISOString(),
    diff: previous ? diffAgentConfigs(previous.config, snapshot) : {},
  };
}
