# oMLX and Qwen4 for Vector Forge and omp

Status: design approved 2026-12-23; written spec awaiting review.

## Goal

Run one local Qwen4 server on the 64 GB M4 Pro Mac that:

- draws better Vector Forge designs from loose briefs than `qwen2.5-coder:7b`;
- works as a coding model for omp;
- can take on further uses by adding a profile, not another server.

Baseline: in an informal test, `qwen2.5-coder:7b` produced 0 of 6 valid scenes from a loose sailboat brief. The drawing test below measures it again under controlled conditions.

### Not in this project

- The "look and fix" loop. This project only decides whether to build it.
- Training or distilling an adapter. This project only saves examples for it.
- Access from `m5` or any other machine.
- Changes to `omp local`, PMQTU, or the Ollama installation.
- PDF export.

## Overview

```mermaid
flowchart LR
  vf[Vector Forge] --> d[qwen4:design]
  omp[omp] --> c[qwen4:code]
  d --> m[One loaded Qwen4]
  c --> m
```

oMLX profiles share the loaded model and overlay their settings per request.

## 1. Server

| Item | Value |
|---|---|
| oMLX | 0.8.9 Mac app, automatic updates off during measurement |
| Model | `mlx-community/Qwen4-35B-A3B-oQ4e-mtp` |
| Revision | `b2ba2a33a33b9885ec2795ad418bcf54735499d1` (35.2 GB) |
| Alias | `qwen4` |
| Address | `127.0.0.1:8000`, API key required |
| N-gram table | Always on SSD (`qwen4_ple_ssd_offload: true`) |
| Memory limit | 40 GB |
| SSD cache | Fixed 10 GB maximum, not `auto` |
| Parallel requests | 4 maximum |
| Speculative decoding | Off for the baseline |

Rules:

- Review any Python code in the pinned model revision before allowing oMLX to run it. Stop and report if it does anything beyond defining or loading the model.
- Before each download, check that at least 25 GB will remain free after the download and the 10 GB cache.
- The API key is read from `OMLX_API_KEY`. It is never committed, logged, or passed as a command-line argument by Vector Forge.

## 2. Profiles

| | `qwen4:design` | `qwen4:code` |
|---|---|---|
| Client | Vector Forge | omp |
| Thinking | On, budget 4,000 tokens | On, model default |
| Temperature | 0.3, matching the current Ollama request | Model default |
| Output | Constrained by the scene JSON schema | Text and tool calls |
| Context limit | 16K tokens | 64K tokens |

omp gets a new provider entry for `qwen4:code`. Its current default model and the `omp local` profile do not change.

### First check: thinking with a schema

oMLX ignores the thinking budget when a bare JSON grammar applies from the first token. Its documentation says Qwen4 instead uses a native structural tag that allows thinking first. Before any Vector Forge code is written, send one request with the scene schema and confirm that:

1. reasoning is returned separately from the answer;
2. the answer parses as JSON matching the schema;
3. the thinking budget is respected.

If any part fails, stop and revise this spec. Do not work around it silently.

## 3. Vector Forge changes

### Command line

```sh
node forge.mjs generate MODEL "design brief" [--json] [--server ollama|omlx]
```

- `--server` defaults to `ollama`. Existing commands behave as before.
- The two options may appear in either order after the brief.
- An unknown option, repeated option, or unknown server prints the usage text and exits with code 2.

### Files

| File | Responsibility |
|---|---|
| `vector.mjs` | Scene schema, instructions, validation, rendering, and `generate` |
| `backends.mjs` (new) | One function per server: takes model, messages and schema; returns the answer text |
| `forge.mjs` | Arguments, output, and error display |

`generate(model, brief, server = 'ollama')` picks the backend, parses its answer, and renders it. Validation rules and SVG output do not change. No packages are added.

### oMLX requests

1. `GET /v1/models`. The requested model must be listed before the brief is sent.
2. `POST /v1/chat/completions` with the instructions, brief, JSON schema, `max_tokens: 8000`, and streaming off.
3. Read only the final answer. Reasoning is never parsed as a scene or printed.

The address is fixed to `http://127.0.0.1:8000`, redirects are errors, and each request times out after 5 minutes. The Ollama backend keeps its local-model checks, 3,000-token limit, and 2-minute timeout.

### Errors

Every case exits with code 1, writes nothing to standard output, and never retries or switches server or model.

| Case | Message must say |
|---|---|
| Server not running | Start oMLX on `127.0.0.1:8000` |
| `OMLX_API_KEY` not set | Set `OMLX_API_KEY` |
| HTTP 401 or 403 | The API key was rejected |
| Model not listed | The model name, and that oMLX does not list it |
| Answer cut off (`finish_reason: length`) | The design was incomplete; try a simpler brief |
| Timeout | oMLX did not answer within 5 minutes |
| Invalid scene | The existing validator message |

### Offline tests

The existing tests must pass. New tests use mocked responses to cover: a successful oMLX design; each error above; no brief sent when the model is not listed; reasoning kept out of the scene; and option parsing, including both option orders.

## 4. Measuring

A new `bench.mjs` runs the drawing test and records ratings. Results go in `bench-results/`, which a new `.gitignore` excludes.

### Drawings

Four fixed briefs, five runs each, for `qwen4:design` on oMLX and `qwen2.5-coder:7b` on Ollama:

1. A sailboat on the sea at sunset: a large orange sun behind a boat with two white triangular sails and a dark brown hull, with blue waves across the bottom
2. A snowy mountain range under a full moon, with a dark pine forest in front
3. A friendly fox head logo, front view, in orange and cream
4. A steaming coffee cup on a saucer, seen from the side

For each run, save the brief, model, server, revision, settings, time taken, token counts, and either the scene or the error. `bench.mjs` then shows the valid drawings in a shuffled order with no model names and records a rating from 1 to 5 for each. Invalid runs count against validity and are not rated.

**Goal:** at least 18 of 20 Qwen4 scenes are valid.

### Coding

omp completes each task in a fresh throwaway copy of this repository using `qwen4:code`. Acceptance tests are written beforehand and kept outside the copy.

1. Add an `ellipse` shape type.
2. Add `--size N` to `render` to set the SVG width and height.
3. Fix a deliberately introduced bug in curve point-count validation.
4. Add a `validate FILE` command that prints nothing and exits 0 for a valid scene.
5. Report every invalid shape in a scene instead of only the first.

**Goal:** at least 4 of 5 tasks pass their acceptance tests and the existing tests.

### Caching

Send a 20,000-token prompt that is not in the cache, then send it again. Repeat with three different prompts and compare median time to first token.

**Goal:** the repeat reaches its first token at least 5 times sooner.

## 5. Experiments

Run these after the baseline, one change at a time. Return to the baseline settings before each one. Quality must not drop, checked only where the change could affect it:

- **MTP, DFlash2, context compression, and parallel drawings:** no fewer valid scenes and no fewer coding tasks passed. No new ratings.
- **Thinking budget:** no fewer valid scenes and no lower median rating.
- **omp adapter:** no fewer coding tasks passed.
- **oQ6e:** all three measures.

Only the thinking budget and oQ6e experiments need the user to rate more drawings, up to 20 each. After applying the experiments that pass, rerun the drawing and coding tests once with the combined settings. If quality drops, return to the baseline settings and report it.

| Experiment | Keep it if |
|---|---|
| Built-in speculative decoding (MTP) | Output is at least 10% faster |
| DFlash2 drafter, `incoai/Qwen4-35B-A3B-DFlash2` | Output is at least 10% faster than the better of baseline and MTP |
| Thinking budget of 2,000 | Median drawing time falls by at least 10% |
| Context (KV cache) compression | Peak memory on a 64K-token prompt falls by at least 10% |
| Four parallel drawings instead of one | Drawings per minute rise by at least 10% |
| omp adapter, `wolfiesch/Qwen4-35B-A3B-omp-v3-lora` | Coding output tokens fall by at least 10% |
| `mlx-community/Qwen4-35B-A3B-oQ6e-mtp` | At least 2 more valid scenes, a median rating at least 0.5 higher, or 1 more coding task passed |

Notes:

- Pinned revisions: DFlash2 `c5a9152602aa9af9165e518f1df3aa09688217fe`; omp adapter `06c6afa80e7f9954ed7d77d15aad0127a3293833`; oQ6e `d60cd0314fde847dc6e2eae7ed757006fefbb7ed`.
- The adapter applies to coding only. If oMLX cannot limit it to `qwen4:code`, test it alone and report that before adopting it.
- oQ6e is a 48.7 GB download and does not fit beside oQ4e. Run it last, and ask the user before deleting oQ4e.
- An experiment that does not run on oMLX 0.8.9 is recorded as unsupported and skipped.

These samples are small. The results guide choices for this Mac; they are not general claims about the models.

## 6. Decision on the "look and fix" loop

Use the final settings and check in this order:

1. **Fewer than 18 of 20 valid:** improve the instructions and rerun the drawing test.
2. **At least 18 valid, median rating below 4:** design the loop as a separate project.
3. **At least 18 valid, median rating 4 or higher:** do not build it.

## 7. Examples for later training

`bench-results/` keeps each brief, scene, and rating together so the data can be reused. Consider a separate training project only when there are about 300 drawings rated 4 or 5 and a quality gap remains. The four test briefs must be left out of any training data.

## 8. Order of work

1. Install oMLX, review the model code, download the model, and create the profiles.
2. Run the thinking-with-schema check.
3. Add the oMLX backend and offline tests to Vector Forge.
4. Connect omp to `qwen4:code`.
5. Add `bench.mjs`, then record the baseline.
6. Run the experiments and apply the ones that pass.
7. Make the "look and fix" decision and report the results.

## 9. Undo

Remove the oMLX app, its `~/.omlx` data, the downloaded models, and the omp provider entry. Vector Forge continues to work with Ollama, which stays the default.
