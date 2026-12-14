# Run the blind comparison on a local language model

This optional command runs [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) on the same synthetic set and default instructions as the Jira playground. It works independently of the classifier inside Forge. It cannot read Jira or sign off a release.

## Reproduce the trial

Use Node 22 on a machine with a prebuilt `node-llama-cpp` binary. These commands were tested on Apple Silicon. From the Annex root, run `npm ci` if the project dependencies are missing. Set up a separate directory for the optional runner and the 1.29 GB model.

```sh
LAB="$(mktemp -d)"
echo "$LAB"
npm install --prefix "$LAB" --no-fund --no-audit --ignore-scripts --save-exact node-llama-cpp@3.22.4
curl -fL -o "$LAB/qwen.gguf" https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q5_k_m.gguf
```

The rest runs locally. No API key, external model calls or Jira installation are needed. The command verifies the model SHA-256 (`b46661073c18e5b56a41fa320975f866a00def1ff08feef4718e013258896f8c`) before loading it. Each run requires a new output file.

```sh
NODE_PATH="$LAB/node_modules" node --import tsx scripts/local-llm/run.ts \
  --model "$LAB/qwen.gguf" --out "$LAB/mixed.json"
```

To change a single instruction, leave `--a` at its default and supply `--b`. You can also choose `mixed`, `contained` or `exposed` with `--dataset`. Keep prompts free of sensitive content because the transcript records them.

```sh
NODE_PATH="$LAB/node_modules" node --import tsx scripts/local-llm/run.ts \
  --model "$LAB/qwen.gguf" --dataset mixed --out "$LAB/omit.json" \
  --b "Return classification, priority and linkedCapa only. Omit patientImpact."
```

## Audit the result

The shared system message defines the vocabulary and general triage policy. Every case gets a fresh model context containing only that message, the synthetic key, summary, description and version instruction. A JSON grammar constrains the response format. The model chooses the keys and values. The scorer receives the unedited generated string.

In the evidence file compare `trials[0].transcript` with `trials[1].transcript` for the prompts, raw model text and generation times. Review `run.cases` for expected and observed values, `fieldScores` for pass rates and `comparison.fieldRegressions` for newly broken fields, including cases that already failed for a different reason. `comparison.regressions` counts only previously passing cases. The suite hash, configuration hashes and engine settings identify what was run. Model behavior can vary across hardware. These six synthetic cases test the workflow and cannot establish clinical performance or regulatory compliance.
