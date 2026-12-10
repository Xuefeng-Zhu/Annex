import { sha256, sortKeys } from './version';

export const validationFields = ['classification', 'priority', 'patientImpact', 'linkedCapa'] as const;
export type ValidationField = typeof validationFields[number];
export type ExpectedFields = Record<ValidationField, string>;
export type TicketKind = 'Deviation' | 'CAPA';

export interface HistoricalTicket {
  key: string;
  kind: TicketKind;
  summary: string;
  description: string;
  resolvedAt: string | null;
  outcome: Partial<ExpectedFields>;
}

export interface ValidationCase {
  id: string;
  input: Pick<HistoricalTicket, 'key' | 'kind' | 'summary' | 'description'>;
  expected: ExpectedFields;
}

export interface ValidationSuite {
  hash: string;
  cases: ValidationCase[];
}

export function buildSuite(tickets: readonly HistoricalTicket[]): ValidationSuite {
  const cases: ValidationCase[] = [];
  const keys = new Set<string>();
  for (const ticket of tickets) {
    if (ticket.resolvedAt === null) continue;
    if (!Number.isFinite(Date.parse(ticket.resolvedAt))) {
      throw new Error(`Invalid resolution timestamp for ${ticket.key}`);
    }
    const key = ticket.key.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key) || keys.has(key)) {
      throw new Error(`Invalid or duplicate issue key: ${ticket.key}`);
    }
    keys.add(key);
    function required(field: ValidationField): string {
      const value = ticket.outcome[field];
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`Resolved issue ${key} lacks ${field}`);
      }
      return value.trim();
    }
    const linkedCapa = required('linkedCapa').toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(linkedCapa) || linkedCapa === key) {
      throw new Error(`Resolved issue ${key} must link to another CAPA issue`);
    }
    cases.push({
      id: key,
      input: { key, kind: ticket.kind, summary: ticket.summary, description: ticket.description },
      expected: {
        classification: required('classification'),
        priority: required('priority'),
        patientImpact: required('patientImpact'),
        linkedCapa,
      },
    });
  }
  cases.sort((a, b) => sortKeys(a.id, b.id));
  if (!cases.length) throw new Error('A validation suite needs at least one resolved ticket');
  return { hash: sha256(cases), cases };
}

export interface FieldGrade {
  field: ValidationField;
  passed: boolean;
  expected: string;
  actual: unknown;
  evidence: 'match' | 'wrong-value' | 'missing-field' | 'invalid-output';
}

export interface CaseGrade {
  caseId: string;
  passed: boolean;
  fields: FieldGrade[];
}

function parseOutput(output: unknown): Record<string, unknown> | undefined {
  if (typeof output === 'string') {
    try {
      output = JSON.parse(output);
    } catch {
      return undefined;
    }
  }
  if (output && typeof output === 'object' && !Array.isArray(output)) {
    return output as Record<string, unknown>;
  }
  return undefined;
}

export function gradeCase(testCase: ValidationCase, output: unknown): CaseGrade {
  const parsed = parseOutput(output);
  const fields = validationFields.map((field): FieldGrade => {
    const present = parsed !== undefined && Object.hasOwn(parsed, field);
    const actual = present ? parsed[field] : null;
    const expected = testCase.expected[field];
    const passed = present && actual === expected;
    const evidence = !parsed ? 'invalid-output'
      : !present ? 'missing-field'
        : passed ? 'match' : 'wrong-value';
    return { field, passed, expected, actual, evidence };
  });
  return { caseId: testCase.id, passed: fields.every(({ passed }) => passed), fields };
}

export interface ValidationRun {
  id: string;
  versionHash: string;
  suiteHash: string;
  createdAt: string;
  cases: CaseGrade[];
  score: { passed: number; total: number; percent: number };
  risk: 'low' | 'medium' | 'high';
}

export function runValidation(
  suite: ValidationSuite,
  versionHash: string,
  outputs: Readonly<Record<string, unknown>>,
  createdAt: string,
): ValidationRun {
  const cases = suite.cases.map((testCase) => gradeCase(testCase, outputs[testCase.id]));
  const passed = cases.filter((result) => result.passed).length;
  const criticalFailure = cases.some(({ fields }) => fields.some(
    ({ field, passed }) => !passed && (field === 'patientImpact' || field === 'linkedCapa'),
  ));
  const run = {
    versionHash,
    suiteHash: suite.hash,
    createdAt: new Date(createdAt).toISOString(),
    cases,
    score: { passed, total: cases.length, percent: passed / cases.length * 100 },
    risk: criticalFailure ? 'high' as const : passed === cases.length ? 'low' as const : 'medium' as const,
  };
  return { id: sha256(run), ...run };
}

interface CaseChange {
  caseId: string;
  fields: ValidationField[];
}

export interface RunComparison {
  previousVersion: string;
  currentVersion: string;
  previous: ValidationRun['score'];
  current: ValidationRun['score'];
  deltaPercentagePoints: number;
  regressions: CaseChange[];
  fixes: CaseChange[];
  fieldRegressions: CaseChange[];
  fieldFixes: CaseChange[];
}

export function compareRuns(previous: ValidationRun, current: ValidationRun): RunComparison {
  const priorCases = new Map(previous.cases.map((result) => [result.caseId, result]));
  if (previous.suiteHash !== current.suiteHash
    || priorCases.size !== current.cases.length
    || current.cases.some(({ caseId }) => !priorCases.has(caseId))) {
    throw new Error('Run comparison requires the same frozen validation suite');
  }

  const regressions: CaseChange[] = [];
  const fixes: CaseChange[] = [];
  const fieldRegressions: CaseChange[] = [];
  const fieldFixes: CaseChange[] = [];
  for (const result of current.cases) {
    const prior = priorCases.get(result.caseId)!;
    const priorFields = new Map(prior.fields.map(({ field, passed }) => [field, passed]));
    const regressed = result.fields.filter(({ field, passed }) => !passed && priorFields.get(field))
      .map(({ field }) => field);
    const fixed = result.fields.filter(({ field, passed }) => passed && priorFields.get(field) === false)
      .map(({ field }) => field);

    if (regressed.length) {
      const change = { caseId: result.caseId, fields: regressed };
      fieldRegressions.push(change);
      if (prior.passed) regressions.push(change);
    }
    if (fixed.length) {
      const change = { caseId: result.caseId, fields: fixed };
      fieldFixes.push(change);
      if (result.passed) fixes.push(change);
    }
  }
  return {
    previousVersion: previous.versionHash,
    currentVersion: current.versionHash,
    previous: previous.score,
    current: current.score,
    deltaPercentagePoints: current.score.percent - previous.score.percent,
    regressions,
    fixes,
    fieldRegressions,
    fieldFixes,
  };
}
