import type { ChangeValue } from './core/claims';
import type { AgentConfig } from './core/version';

export function text(value: unknown, label: string, max = 120): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label} must be non-empty text up to ${max} characters`);
  }
  return value.trim();
}

export function projectKey(value: unknown): string {
  const key = text(value, 'Project key').toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error('Invalid Jira project key');
  return key;
}

export function issueKey(value: unknown): string {
  const key = text(value, 'Issue key').toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new Error('Invalid Jira issue key');
  return key;
}

export function agentId(value: unknown): string {
  const id = text(value, 'Agent ID', 60);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid agent ID');
  return id;
}

export function runId(value: unknown): string {
  const id = text(value, 'Run ID');
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid run ID');
  return id;
}

export function spaceId(value: unknown): string {
  const id = text(value, 'Confluence space ID', 30);
  if (!/^\d+$/.test(id)) throw new Error('Confluence space ID must be numeric');
  return id;
}

export function timestamp(value: unknown) {
  const at = text(value, 'Claim timestamp', 40);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(at)
    || !Number.isFinite(Date.parse(at))) throw new Error('Provide an ISO 8601 timestamp with timezone');
  return at;
}

export function jsonObject(value: unknown, label: string, max = 180_000): Record<string, unknown> {
  const source = text(value, label, max);
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

export function claimChanges(value: unknown): Record<string, ChangeValue> {
  const changes = jsonObject(value, 'Claimed changes', 8_000);
  const entries = Object.entries(changes);
  if (!entries.length || entries.length > 30
    || !entries.every(([field, to]) => field.trim() && field.length <= 120
      && (typeof to === 'string' || to === null))) {
    throw new Error('Claimed changes must map 1–30 Jira field IDs to strings or null');
  }
  return changes as Record<string, ChangeValue>;
}

export function agentConfig(value: unknown): AgentConfig {
  const { instructions, knowledge, actions, model } = jsonObject(value, 'Agent configuration', 32_000);
  if (!knowledge || typeof knowledge !== 'object' || Array.isArray(knowledge)
    || !Object.entries(knowledge).every(([page, version]) =>
      /^\d+$/.test(page) && typeof version === 'number' && Number.isSafeInteger(version) && version > 0,
    )) {
    throw new Error('Knowledge must map numeric page IDs to positive version numbers');
  }
  if (!Array.isArray(actions) || !actions.every((action) => typeof action === 'string' && /^[\w-]+$/.test(action))) {
    throw new Error('Actions must be an array of action keys');
  }
  text(instructions, 'Instructions', 24_000);
  return {
    instructions: instructions as string, knowledge: knowledge as AgentConfig['knowledge'],
    actions, model: text(model, 'Model'),
  };
}

export function requireAccount(accountId?: string): string {
  if (!accountId) throw new Error('An authenticated Atlassian account is required');
  return accountId;
}
