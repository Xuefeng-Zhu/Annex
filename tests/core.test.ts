import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, test } from 'vitest';
import { verifyClaims } from '../src/core/claims';
import { renderReport } from '../src/core/report';
import { generateSample, runSample } from '../src/core/sample';
import { signRun, signatureMatchesRun } from '../src/core/signature';
import { buildSuite, compareRuns, gradeCase, runValidation } from '../src/core/validation';
import { createAgentVersion, diffAgentConfigs } from '../src/core/version';

const at = '2026-12-01T00:00:00Z';
const { tickets, claims, changes, version1, version2, outputs1 } = generateSample();
const suite = buildSuite(tickets);
const { baseline, candidate, comparison } = runSample();

describe('agent versions', () => {
  const config = {
    instructions: 'Triage quality records', knowledge: { '90': 2, '10': 3 },
    actions: ['record_claim', 'verify_claims'], model: 'triage-model',
  };

  test('hashes canonical configuration independently of timestamps and set ordering', () => {
    const prior = createAgentVersion(config, at);
    const current = createAgentVersion({
      ...config, knowledge: { '10': 3, '90': 2 },
      actions: ['verify_claims', 'record_claim', 'record_claim'],
    }, '2026-12-02T00:00:00Z', prior);
    expect(current.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(current.hash).toBe(prior.hash);
    expect(current.diff).toEqual({});
  });

  test.each([
    ['instructions', 'Updated instructions'],
    ['knowledge', { '10': 4, '12': 1 }],
    ['actions', ['verify_claims']],
    ['model', 'updated-model'],
  ] as const)('hashes and diffs changed %s', (field, after) => {
    const prior = createAgentVersion(config, at);
    const nextConfig = { ...config, [field]: after };
    const current = createAgentVersion(nextConfig, at, prior);
    expect(current.hash).not.toBe(prior.hash);
    expect(current.diff).toEqual({ [field]: { before: prior.config[field], after } });
    expect(current.diff).toEqual(diffAgentConfigs(config, nextConfig));
  });

  test('snapshots the configuration', () => {
    const mutable = structuredClone(config);
    const version = createAgentVersion(mutable, at);
    mutable.knowledge['90'] = 100;
    mutable.actions.push('another-action');
    expect(version.config).toEqual(config);
  });
});

describe('resolved-ticket validation', () => {
  test('is deterministic across source order and omits open tickets and expected outcomes from inputs', () => {
    const open = { ...tickets[0], key: 'DEV-41', resolvedAt: null, outcome: {} };
    const reordered = buildSuite([open, ...tickets.toReversed()]);
    expect(reordered).toEqual(suite);
    expect(reordered.cases).toHaveLength(40);
    expect(reordered.cases[0].input).not.toHaveProperty('outcome');
  });

  test('requires an actual resolved set, unique keys, and a separate CAPA link', () => {
    expect(() => buildSuite([])).toThrow('at least one resolved ticket');
    expect(() => buildSuite([tickets[0], tickets[0]])).toThrow('duplicate issue key');
    expect(() => buildSuite([{ ...tickets[0], resolvedAt: 'invalid' }])).toThrow('resolution timestamp');
    expect(() => buildSuite([{ ...tickets[0], outcome: { ...tickets[0].outcome, linkedCapa: undefined } }]))
      .toThrow('lacks linkedCapa');
    expect(() => buildSuite([{ ...tickets[0], outcome: { ...tickets[0].outcome, linkedCapa: 'DEV-1' } }]))
      .toThrow('another CAPA issue');
  });

  test('grades parsed JSON against all four fields with expected and actual evidence', () => {
    const [sampleCase] = suite.cases;
    const output = { ...sampleCase.expected, priority: 'Low', patientImpact: undefined, linkedCapa: null };
    const result = gradeCase(sampleCase, JSON.stringify(output));
    expect(result.passed).toBe(false);
    expect(result.fields).toEqual([
      { field: 'classification', expected: 'Stability', actual: 'Stability', passed: true, evidence: 'match' },
      { field: 'priority', expected: 'High', actual: 'Low', passed: false, evidence: 'wrong-value' },
      { field: 'patientImpact', expected: 'Potential', actual: null, passed: false, evidence: 'missing-field' },
      { field: 'linkedCapa', expected: 'DEV-2', actual: null, passed: false, evidence: 'wrong-value' },
    ]);
  });

  test.each(['{bad', 'null', '[]', '42', undefined])('fails each field for invalid output %s', (output) => {
    const grade = gradeCase(suite.cases[0], output);
    expect(grade.passed).toBe(false);
    expect(grade.fields.map(({ evidence }) => evidence)).toEqual(Array(4).fill('invalid-output'));
  });

  test('scores against the whole frozen suite and reports case and field drift', () => {
    expect(baseline.score).toEqual({ passed: 38, total: 40, percent: 95 });
    expect(candidate.score).toEqual({ passed: 29, total: 40, percent: 72.5 });
    expect(baseline.risk).toBe('medium');
    expect(candidate.risk).toBe('high');
    expect(comparison.deltaPercentagePoints).toBe(-22.5);
    expect(comparison.regressions).toHaveLength(9);
    expect(comparison.regressions.every(({ fields }) => fields.join() === 'patientImpact')).toBe(true);
    expect(comparison.fixes).toEqual([]);
    expect(compareRuns(candidate, baseline).fixes).toEqual(comparison.regressions);
  });

  test('detects field drift even when the case already failed', () => {
    const first = suite.cases[0];
    const output = { ...outputs1[first.id], patientImpact: 'Unknown' };
    const changed = runValidation(suite, version2.hash, { ...outputs1, [first.id]: output }, at);
    const drift = compareRuns(baseline, changed);
    expect(drift.regressions).toEqual([]);
    expect(drift.fieldRegressions).toEqual([{ caseId: first.id, fields: ['patientImpact'] }]);
  });

  test('rejects drift across changed source evidence', () => {
    const changed = buildSuite(tickets.slice(1));
    expect(() => compareRuns(baseline, runValidation(changed, version2.hash, {}, at)))
      .toThrow('same frozen validation suite');
  });

  test('fixture changes only the prompt and drops nine patientImpact fields', () => {
    const { outputs2 } = generateSample();
    expect(Object.keys(version2.diff)).toEqual(['instructions']);
    expect(Object.values(outputs2).filter((output) => !Object.hasOwn(output, 'patientImpact'))).toHaveLength(9);
    expect(new Set(tickets.map(({ kind }) => kind))).toEqual(new Set(['Deviation', 'CAPA']));
  });
});

describe('claim reconciliation', () => {
  test('finds exactly four matched claims, one mismatch and one missing claim', () => {
    expect(claims).toHaveLength(6);
    expect(verifyClaims(claims, changes).map(({ status }) => status))
      .toEqual(['matched', 'matched', 'matched', 'matched', 'mismatch', 'missing']);
  });

  test('uses inclusive tolerance boundaries, attributes changes and exposes extra edits', () => {
    const [claim] = claims;
    const [change] = changes;
    const result = verifyClaims([claim], [
      { ...change, id: 'boundary', at: '2026-11-24T11:58:00Z' },
      { ...change, id: 'late', at: '2026-11-24T12:02:00.001Z' },
      { ...change, id: 'other-author', authorId: 'human' },
      { ...change, id: 'other-issue', issueKey: 'DEV-400' },
      { ...change, id: 'extra', field: 'classification', to: null },
    ]);
    expect(result).toEqual([
      expect.objectContaining({ status: 'matched', change: expect.objectContaining({ id: 'boundary' }) }),
      expect.objectContaining({ status: 'unclaimed-change', change: expect.objectContaining({ id: 'extra' }) }),
    ]);
    expect(verifyClaims([claim], [change], 29_999)[0].status).toBe('missing');
    expect(verifyClaims([claim], [change], 30_000)[0].status).toBe('matched');
  });

  test('assigns evidence once, preferring exact values and supporting field clears', () => {
    const [claim] = claims;
    const [change] = changes;
    const disputed = { ...claim, id: 'first', changes: { priority: 'Low' } };
    const cleared = { ...claim, id: 'second', changes: { priority: null } };
    const actual = { ...change, to: null };
    expect(verifyClaims([cleared, disputed], [actual])).toEqual([
      { status: 'missing', claimId: 'first', field: 'priority', expected: 'Low' },
      { status: 'matched', claimId: 'second', field: 'priority', expected: null, change: actual },
    ]);
  });

  test('rejects invalid timestamps, duplicate IDs and invalid tolerance', () => {
    expect(() => verifyClaims(claims, changes, -1)).toThrow('non-negative');
    expect(() => verifyClaims([claims[0], claims[0]], changes)).toThrow('Duplicate evidence ID');
    expect(() => verifyClaims(claims, [{ ...changes[0], at: 'bad' }])).toThrow('Invalid evidence timestamp');
  });
});

describe('approval and report', () => {
  const signer = { accountId: 'qa-account', meaning: 'QA approval', reason: 'Reviewed <trace> & evidence' };

  test('records who, meaning, reason and UTC time and binds to the entire evidence record', () => {
    const signature = signRun(candidate, signer, '2026-12-01T01:00:00+01:00');
    expect(signature).toMatchObject({ ...signer, signedAt: '2026-12-01T00:00:00.000Z',
      runHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(signatureMatchesRun(signature, structuredClone(candidate))).toBe(true);
    const altered = structuredClone(candidate);
    altered.cases[0].fields[0].actual = 'changed';
    expect(signatureMatchesRun(signature, altered)).toBe(false);
    expect(signatureMatchesRun(signature, baseline)).toBe(false);
  });

  test('requires meaningful credentials, reason and valid chronology', () => {
    for (const field of Object.keys(signer)) {
      expect(() => signRun(candidate, { ...signer, [field]: '  ' }, at)).toThrow('requires');
    }
    expect(() => signRun(candidate, signer, '2026-11-01T00:00:00Z')).toThrow('precede');
    expect(() => signRun(candidate, signer, 'bad')).toThrow();
  });

  test('produces well-formed escaped Confluence storage XHTML with one row per field', () => {
    const signature = signRun(candidate, signer, at);
    const html = renderReport({ agentName: 'GxP <triage>\u0000', version: version2, run: candidate, comparison, signature });
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'application/xml');
    expect(doc.getElementsByTagName('h2').length).toBe(3);
    expect(doc.getElementsByTagName('tr').length).toBe(161);
    expect(doc.getElementsByTagName('trace').length).toBe(0);
    expect(doc.documentElement?.textContent).toContain(signer.reason);
    expect(html).toContain('9 regressions');
    expect(html).toContain(signature.runHash);
  });

  test('renders pending sign-off and rejects evidence bound to another run or version', () => {
    expect(renderReport({ agentName: 'Agent', version: version1, run: baseline })).toContain('QA signature pending');
    expect(() => renderReport({ agentName: 'Agent', version: version2, run: baseline })).toThrow('Report version');
    expect(() => renderReport({ agentName: 'Agent', version: version2, run: candidate,
      signature: signRun(baseline, signer, at) })).toThrow('Signature does not match');
  });
});
