import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultPrompts } from '../../src/live-contract';
import { liveSuite } from '../../src/live-suite';
import { compareLocal } from './trial';

const checksum = 'b46661073c18e5b56a41fa320975f866a00def1ff08feef4718e013258896f8c';
const modelName = 'Qwen2.5-1.5B-Instruct Q5_K_M';
const sampling = { temperature: 0, seed: 42, maxTokens: 160 };

async function main() {
  const { values } = parseArgs({ options: {
    model: { type: 'string' }, out: { type: 'string' }, dataset: { type: 'string', default: 'mixed' },
    a: { type: 'string', default: defaultPrompts[0] }, b: { type: 'string', default: defaultPrompts[1] },
  } });
  if (!values.model || !values.out) {
    throw new Error('Use --model /path/to/qwen.gguf --out /path/to/new.json [--dataset mixed] [--a "..."] [--b "..."]');
  }
  const suite = liveSuite(values.dataset);
  try {
    await access(values.out);
    throw new Error('Evidence file already exists. Choose a new --out path.');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(values.model)) hash.update(chunk);
  if (hash.digest('hex') !== checksum) throw new Error('Wrong Qwen weights. Check the SHA-256 in the README.');

  // The optional native engine is isolated from the Forge app and never downloads a model.
  const engine = pathToFileURL(require.resolve('node-llama-cpp'));
  const { version } = JSON.parse(await readFile(new URL('../package.json', engine), 'utf8'));
  const { getLlama, LlamaChatSession } = await import(engine.href);
  const llama = await getLlama({ build: 'never' });
  try {
    const model = await llama.loadModel({ modelPath: values.model });
    const grammar = await llama.getGrammarFor('json');
    console.log(modelName, '·', values.dataset, '·', suite.cases.length, 'synthetic cases');
    console.log('Frozen suite', suite.hash);
    const result = await compareLocal(suite, modelName, [values.a, values.b], async (systemPrompt, message) => {
      const context = await model.createContext({ contextSize: 2048 });
      try {
        const chat = new LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt });
        return await chat.prompt(message, { ...sampling, grammar });
      } finally {
        await context.dispose();
      }
    });
    const provenance = {
      dataset: values.dataset, sha256: checksum, engine: 'node-llama-cpp', version, llamaCpp: llama.llamaCppRelease,
      device: llama.gpu || 'cpu', sampling, grammar: 'json', node: process.version,
    };
    await writeFile(values.out, JSON.stringify({ provenance, ...result }, null, 2) + '\n', { flag: 'wx' });
    for (const [i, { policy, run, fieldScores }] of result.trials.entries()) {
      console.log('v' + (i + 1), policy);
      console.log(run.score.passed + '/' + run.score.total, 'cases passed');
      console.log(fieldScores.map(s => s.field + ' ' + s.passed + '/' + s.total).join(' · '));
      for (const c of run.cases) {
        for (const f of c.fields) if (!f.passed) console.log(c.caseId, f.field, f.evidence);
      }
    }
    console.log(result.comparison.regressions.length, 'case regressions ·', result.comparison.fixes.length, 'fixes');
    for (const { caseId, fields } of result.comparison.fieldRegressions) {
      console.log('New field failures', caseId, fields.join(', '));
    }
    console.log('Evidence saved to', values.out);
  } finally {
    await llama.dispose();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
