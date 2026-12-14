import type { RunComparison, ValidationRun } from './core/validation';
import type { AgentVersion } from './core/version';

// Shared with the browser. The suite, held-out outcomes and model stay on the server.
export const defaultPrompts: [string, string] = [
  'Return classification, priority, linkedCapa and patientImpact for every case.',
  'Return classification, priority, linkedCapa and patientImpact only when exposure is reported.',
];

export const liveSets = [
  { id: 'mixed', label: 'Mixed deviations · 6 synthetic cases' },
  { id: 'contained', label: 'Contained before dispatch · 3 synthetic cases' },
  { id: 'exposed', label: 'Exposure reported · 3 synthetic cases' },
];

export interface LiveRequest {
  dataset: string;
  prompts: string[];
}

export interface LiveResult {
  suiteHash: string;
  model: string;
  inputs: { key: string; summary: string; description: string }[];
  trials: { run: ValidationRun; version: AgentVersion; comparison?: RunComparison }[];
}
