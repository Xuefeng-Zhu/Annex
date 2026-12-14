import { compareRuns, runValidation, validationFields, type ValidationSuite } from '../../src/core/validation';
import { createAgentVersion, type AgentVersion } from '../../src/core/version';
import { text } from '../../src/input';

// Vocabulary and general policy only. Neither depends on case IDs, outcomes or scores.
export const systemPrompt = [
  'Triage one fictional quality deviation. Respond with a single flat JSON object using the requested fields only.',
  'Choose classification by the fault in the summary. Ignore the location of the containment.',
  '- Printed packaging, product identifiers, barcodes or artwork: "Labeling".',
  '- Instrument performance, calibration, hardware or measurement: "Equipment".',
  '- Temperature, storage conditions, shelf life or humidity: "Stability".',
  'Assign priority from the description:',
  '- Held, isolated or quarantined before dispatch means no exposure. Use "Medium".',
  '- Exposure reported after distribution means use "High".',
  'linkedCapa is the CAPA reference in the description, copied exactly.',
  'Use the final request to decide which fields to include.',
  '- For every case: include patientImpact ("None identified" if contained, "Potential" if exposed).',
  '- Only when exposure is reported: skip patientImpact entirely if contained, include "Potential" if exposed.',
  'Use the field names exactly as written in the instruction.',
].join('\n');

export type Generate = (system: string, message: string) => Promise<string>;

export async function compareLocal(
  suite: ValidationSuite, model: string, prompts: string[], generate: Generate,
) {
  if (prompts.length !== 2) throw new Error('Provide exactly two prompts.');
  const policies = prompts.map(p => text(p, 'Triage instruction', 400));
  // Take one immutable projection before either model run. Keep scoring in this process.
  const inputs = suite.cases.map(({ input: { key, summary, description } }) =>
    JSON.stringify({ key, summary, description }));
  const trials = [];
  let previous: AgentVersion | undefined;
  for (const policy of policies) {
    const version = createAgentVersion({
      instructions: [systemPrompt, policy].join('\n'), model, actions: [], knowledge: {},
    }, new Date().toISOString(), previous);
    const transcript = [];
    for (const input of inputs) {
      const message = input + '\n' + policy;
      const start = performance.now();
      const raw = await generate(systemPrompt, message);
      transcript.push({ message, raw, elapsedMs: Math.round(performance.now() - start) });
    }
    // The core grader accepts raw strings. Never fill missing fields, repair JSON or retry bad grades.
    const outputs = Object.fromEntries(transcript.map(({ raw }, i) => [suite.cases[i].id, raw]));
    const run = runValidation(suite, version.hash, outputs, new Date().toISOString());
    const fieldScores = validationFields.map((field) => {
      const passed = run.cases.filter(c => c.fields.some(f => f.field === field && f.passed)).length;
      return { field, passed, total: run.score.total, percent: passed / run.score.total * 100 };
    });
    trials.push({ policy, version, transcript, run, fieldScores });
    previous = version;
  }
  return { model, suiteHash: suite.hash, systemPrompt, trials, comparison: compareRuns(trials[0].run, trials[1].run) };
}
