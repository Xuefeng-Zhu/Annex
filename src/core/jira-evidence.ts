import { validationFields, type ExpectedFields, type HistoricalTicket } from './validation';

export const sampleLabel = 'va-sample';
export const kindLabels = {
  'Change Control': 'gxp-change-control',
  Deviation: 'gxp-deviation',
  CAPA: 'gxp-capa',
} as const;
export type GxpKind = keyof typeof kindLabels;

export interface JiraIssueType {
  id: string;
  name: string;
  subtask: boolean;
}

export function selectIssueType(types: readonly JiraIssueType[], kind: GxpKind): JiraIssueType {
  const eligible = types.filter(({ subtask }) => !subtask);
  const named = (name: string) => eligible.find((type) => type.name.toLowerCase() === name.toLowerCase());
  const selected = named(kind) ?? named('Task') ?? eligible[0];
  if (!selected) throw new Error('This project has no creatable non-subtask issue type');
  return selected;
}

export const sampleCaseLabel = (fixtureKey: string) => `va-case-${fixtureKey.toLowerCase()}`;

export function adf(lines: readonly string[]) {
  return {
    type: 'doc', version: 1, content: lines.filter(Boolean).map((line) => ({
      type: 'paragraph', content: [{ type: 'text', text: line }],
    })),
  };
}

export function descriptionText(value: unknown): string {
  if (typeof value === 'string') return value;
  const node = value as { type?: string; text?: string; content?: unknown[] } | null | undefined;
  if (!node) return '';
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = ['doc', 'bulletList', 'orderedList', 'listItem'].includes(node.type ?? '') ? '\n' : '';
  return node.content?.map(descriptionText).join(separator) ?? '';
}

const outcomeLine = (field: keyof ExpectedFields) => `GxP ${field}: `;

export function readGxpOutcome(description: string): Partial<ExpectedFields> {
  const lines = description.split(/\r?\n/);
  const outcome: Partial<ExpectedFields> = {};
  for (const field of validationFields) {
    const prefix = outcomeLine(field);
    const value = lines.find((line) => line.startsWith(prefix))?.slice(prefix.length).trim();
    if (value) outcome[field] = value;
  }
  return outcome;
}

export function sampleIssueEvidence(ticket: HistoricalTicket) {
  const labels = [sampleLabel, sampleCaseLabel(ticket.key), kindLabels[ticket.kind]];
  const lines = [ticket.description];
  for (const field of validationFields) {
    const value = ticket.outcome[field];
    if (!value) continue;
    lines.push(outcomeLine(field) + value);
    labels.push(`gxp-${field.toLowerCase()}-${value.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
  }
  return { labels, lines };
}

export interface JiraTransition {
  id: string;
  name: string;
  to?: { name: string; statusCategory?: { key: string } };
}

export function doneTransition(transitions: readonly JiraTransition[]): JiraTransition | undefined {
  return transitions.find(({ to }) => to?.name.toLowerCase() === 'done')
    ?? transitions.find(({ name, to }) => name.toLowerCase() === 'done'
      && (!to?.statusCategory || to.statusCategory.key === 'done'))
    ?? transitions.find(({ to }) => to?.statusCategory?.key === 'done');
}
