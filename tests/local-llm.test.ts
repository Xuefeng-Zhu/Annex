import { describe, expect, it, vi } from 'vitest';
import { compareLocal, systemPrompt } from '../scripts/local-llm/trial';
import { liveSuite } from '../src/live-suite';
import { defaultPrompts } from '../src/live-contract';

describe('offline LLM trial', () => {
  it('executes both instructions on identical blind projections, including when input has extra properties', async () => {
    const suite = liveSuite('mixed');
    for (const c of suite.cases) {
      c.expected.classification = 'secret-label';
      Object.assign(c.input, { answer: 'secret-label' });
    }
    const generate = vi.fn(async (_system: string, _message: string) => '{}');
    const result = await compareLocal(suite, 'test-model', defaultPrompts, generate);
    expect(generate).toHaveBeenCalledTimes(2 * suite.cases.length);
    for (const [i, p] of defaultPrompts.entries()) {
      const t = result.trials[i];
      expect(t.run.suiteHash).toBe(suite.hash);
      suite.cases.forEach(({ input: { key, summary, description } }, j) => {
        expect(generate.mock.calls[i * suite.cases.length + j]).toEqual([
          systemPrompt, JSON.stringify({ key, summary, description }) + '\n' + p,
        ]);
      });
    }
    expect(JSON.stringify(generate.mock.calls)).not.toContain('secret-label');
    expect(result.trials[0].version.hash).not.toBe(result.trials[1].version.hash);
  });

  it('preserves raw answers, distinguishes missing keys from invalid JSON and grades field-level regressions', async () => {
    const suite = liveSuite('mixed');
    const answers = suite.cases.map(c => JSON.stringify(c.expected));
    const candidate = answers.slice();
    const { patientImpact, ...rest } = suite.cases[0].expected;
    candidate[0] = JSON.stringify(rest);
    candidate[1] = 'malformed';
    const responses = [...answers, ...candidate];
    const result = await compareLocal(suite, 'test-model', defaultPrompts, async () => responses.shift()!);
    expect(result.comparison.regressions).toHaveLength(2);
    expect(result.comparison.fieldRegressions[0]).toEqual({ caseId: suite.cases[0].id, fields: ['patientImpact'] });
    const t = result.trials[1];
    expect(t.transcript.map(row => row.raw)).toEqual(candidate);
    expect(t.run.cases[0].fields).toContainEqual({
      field: 'patientImpact', actual: null, expected: patientImpact, evidence: 'missing-field', passed: false,
    });
    expect(t.run.cases[1].fields.every(f => f.evidence === 'invalid-output')).toBe(true);
    expect(t.fieldScores.find(s => s.field === 'patientImpact')?.passed).toBe(suite.cases.length - 2);
  });

  it('rejects incomplete instructions before inference and fails closed on runtime errors', async () => {
    const suite = liveSuite('mixed');
    const generate = vi.fn(async () => { throw new Error('no engine'); });
    await expect(compareLocal(suite, 'test-model', [defaultPrompts[0], ' '], generate)).rejects.toThrow('non-empty');
    expect(generate).not.toHaveBeenCalled();
    await expect(compareLocal(suite, 'test-model', defaultPrompts, generate)).rejects.toThrow('no engine');
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
