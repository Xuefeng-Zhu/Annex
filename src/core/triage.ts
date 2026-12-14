import type { ExpectedFields, ValidationCase, ValidationField } from './validation';
import { validationFields } from './validation';
import { sha256 } from './version';

// Separate training corpus. No case IDs, reference grades, scenario indexes or sample outputs.
// A small supervised text model can run entirely inside the Forge function.
const categories = {
  Labeling: ['Illegible printed date on the carton label', 'Wrong barcode on packaging', 'Misprint in expiry text'],
  Stability: ['Freezer excursion during transit', 'Cold storage outside temperature range', 'Room refrigeration alarm'],
  Equipment: ['Scale malfunction at inspection', 'Balance sensor readout unstable', 'Calibration overdue for test instrument'],
};
const custody = {
  exposed: ['Exposure reported following distribution', 'The product reached patients', 'Units distributed to clinics'],
  contained: ['Staff isolated inventory onsite', 'Warehouse hold before dispatch', 'Quarantined goods remained in storage'],
};

const tokens = (s: string) => s.toLowerCase().match(/[a-z]{3,}/g) ?? [];
function train<Label extends string>(data: Record<Label, string[]>) {
  const vocab = new Set<string>();
  const labels = (Object.keys(data) as Label[]).map(label => {
    const words = data[label].flatMap(tokens);
    const counts = new Map<string, number>();
    for (const w of words) {
      vocab.add(w);
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    return { label, counts, size: words.length, prior: Math.log(data[label].length) };
  });
  return (input: string) => {
    const words = tokens(input).filter(w => vocab.has(w));
    // Multinomial naive Bayes with add-one smoothing. Abstain on unknown text or ties.
    if (!words.length) return undefined;
    const ranked = labels.map(({ label, counts, size, prior }) => ({
      label, score: words.reduce((sum, w) => sum + Math.log(((counts.get(w) ?? 0) + 1) / (size + vocab.size)), prior),
    })).sort((a, b) => b.score - a.score);
    return ranked[0].score > ranked[1].score ? ranked[0].label : undefined;
  };
}

const classify = train(categories);
const exposure = train(custody);
export const modelId = 'triage-nb-v1-' + sha256({categories, custody}).slice(0, 12);

function parseInstructions(prompt: string) {
  const error = new Error('Start with Return and a list of fields. Optionally add "only when exposure is reported" after patientImpact or "Set priority to High."');
  const parsed = /^return\s+([^.]+?)\s*\.?(?:\s+set priority to (high|medium)\.?)?$/i.exec(prompt.trim());
  if (!parsed) throw error;
  const fields = new Set<ValidationField>();
  let conditional = false;
  for (const clause of parsed[1].replace(/,\s*and\s+/ig, ',').split(/,|\band\b/i)) {
    const name = clause.trim().replace(/\s+for every case$/i, '');
    const conditionalImpact = /^patientImpact\s+(?:only )?when (?:exposure is reported|obvious)$/i.test(name);
    const key = conditionalImpact ? 'patientImpact' : validationFields.find(f => f.toLowerCase() === name.toLowerCase());
    if (!key || fields.has(key)) throw error;
    fields.add(key);
    if (conditionalImpact) conditional = true;
  }
  return { fields, conditional, override: parsed[2] && (parsed[2].toLowerCase() === 'high' ? 'High' : 'Medium') };
}

export function compileTriage(prompt: string) {
  const { fields, conditional, override } = parseInstructions(prompt);
  return (input: Readonly<ValidationCase['input']>): Partial<ExpectedFields> => {
    const group = classify(input.summary);
    const state = exposure(input.description);
    const reference = input.description.match(/\bCAPA-\d+\b/i)?.[0].toUpperCase();
    const out: Partial<ExpectedFields> = {};
    if (fields.has('classification') && group) out.classification = group;
    if (fields.has('priority') && (override || state)) out.priority = override || (state === 'exposed' ? 'High' : 'Medium');
    if (fields.has('linkedCapa') && reference) out.linkedCapa = reference;
    if (fields.has('patientImpact') && state && (!conditional || state === 'exposed')) {
      out.patientImpact = state === 'exposed' ? 'Potential' : 'None identified';
    }
    return out;
  };
}
