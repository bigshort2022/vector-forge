# oMLX and Qwen4 for Vector Forge and omp

Status: approved 2026-12-23, then revised after the [parameter investigation](../../plans/2026-12-23-omlx-qwen4-parameters-investigation.md) and again to use the Qwen4 weights already on this Mac.

## Goal

Run one local Qwen4 server on the 64 GB M4 Pro Mac that:

- draws better Vector Forge designs from loose briefs than `qwen2.5-coder:7b`;
- works as a coding model for omp;
- can take on further uses by adding a profile, not another server.

### Not in this project

- The "look and fix" loop. This project only decides whether to design it.
- Training an adapter. This project only saves examples for it.
- Moving hermes, zeroclaw, or omp's `qwen4-local` provider to the new server.
- Changes to the older `com.omlx.qwen4` server, its weights, or its LaunchAgent.
- Access from `m5` or any other machine.
- Changes to `omp local`, PMQTU, or Ollama.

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
| oMLX | 0.8.9 release wheel for Python 3.12, checksum verified, with its `grammar` extra |
| Location | `~/.omlx-forge` holds the install, a link to the model, the cache, settings, and API key |
| Model | `mlx-community/Qwen4-35B-A3B-4bit-text`, already in `~/Models/qwen4/mlx-4bit-text` and used through a link |
| Revision | `a273992c21ffb7ce7fdfd67c360a6497d5bb364f`; text only, with no image input or MTP head |
| Alias | `qwen4` |
| Address | `127.0.0.1:8000`, API key required |
| Memory limit | 40 GB, custom tier |
| N-gram table | On SSD (`qwen4_ple_ssd_offload: true`) |
| SSD cache | 30 GB maximum; no in-memory cache |
| Parallel requests | 4 maximum |
| Speculative decoding | MTP and DFlash explicitly off |
| Trust Remote Code | Off |

Rules:

- The server runs in a terminal through `scripts/omlx.sh start`. It refuses to start if port 8000 or 8080 is in use, because two loaded Qwen4 models leave too little memory.
- Load-time settings (MTP, DFlash, adapters) are set on the model, never in a profile. Different values would reload the model when switching profiles.
- If oMLX refuses to load the model's Python files, stop. Do not turn Trust Remote Code on, because that skips the hash check.
- Before each download, check that at least 25 GB will remain free after the download and the 30 GB cache.
- The API key is stored in `~/.omlx-forge/api-key`, readable only by the user. It is never committed, logged, or passed as a command-line argument.

## 2. Profiles

| | `qwen4:design` | `qwen4:code` |
|---|---|---|
| Client | Vector Forge | omp |
| Temperature, top-p, top-k | 1.0, 0.95, 20 | 1.0, 0.95, 20 |
| Min-p, presence, repetition | 0, 0, 1.0 | 0, 0, 1.0 |
| Thinking | On, budget 4,000 tokens | Set by omp, budget 8,192 tokens |
| Output limit, including thinking | 12,000 tokens | 16,384 tokens |
| Prompt limit | 16,384 tokens | 98,304 tokens |

Vector Forge sends no sampling values unless an experiment sets one. omp gets a new `qwen4-omlx` provider; its default model does not change.

### First check

Before Vector Forge changes, `bench/first-check.mjs` must show that:

1. both profiles are listed, and a request without the key is refused;
2. reasoning is returned separately, and the answer matches the schema;
3. thinking stops at its budget and an answer still follows;
4. a cut-off answer is reported as `length`;
5. the format holds even when the prompt asks for prose.

If any part fails, stop and revise this spec.

## 3. Vector Forge changes

### Command line

```sh
node forge.mjs generate MODEL "design brief" [--json] [--server ollama|omlx]
```

- `--server` defaults to `ollama`. Existing commands and requests to Ollama do not change.
- The options may appear in either order after the brief.
- An unknown, repeated, or incomplete option prints usage and exits with code 2.

### Files

| File | Responsibility |
|---|---|
| `vector.mjs` | Scene schemas, instructions, validation, rendering, and `generate` |
| `backends.mjs` (new) | One function per server: takes a model, messages, and schema; returns the answer text and usage |
| `forge.mjs` | Arguments, output, and error display |

No packages are added.

### oMLX requests

1. `GET /v1/models`. The model must be listed before the brief is sent.
2. `POST /v1/chat/completions` with `structured_outputs`, which fails if the schema cannot be enforced.
3. Read only the final answer. Reasoning is never parsed or printed.

The schema for oMLX sets the exact number of points each shape type allows. The renderer still checks bounds and area. The address is fixed, redirects are errors, and each request times out after 10 minutes. A server that sends nothing at all fails after 5 minutes, because Node's `fetch` gives up by itself; oMLX normally sends keep-alive data while it works.

### Errors

Every case exits with code 1, writes nothing to standard output, and never retries or switches server or model.

| Case | Message |
|---|---|
| Server not running | Start oMLX on `127.0.0.1:8000` |
| No key, a key with invalid characters, or a rejected key | Says which, without showing the key |
| Model not listed | Names the model |
| Server unavailable (HTTP 503) | The server's reason, or "busy, try again shortly" when it gives none |
| Schema not enforceable, or any other server error | The server's reason, including errors sent as HTTP 200 |
| Answer cut off | The design was incomplete; try a simpler brief |
| Timeout | oMLX did not answer within 10 minutes |
| Nothing received for 5 minutes | oMLX stopped responding |
| Invalid scene | The existing validator message |

## 4. Measuring

Results go in `bench-results/`, which git ignores. Drawings run one at a time.

### Speed and caching

- Each speed run uses a real design request and an 18,000-token code prompt: one warm-up and five measured runs of each.
- Caching uses three new 18,000-token prompts, each sent cold, repeated, and then with a different question.

**Goal:** the first token arrives at least 5 times sooner for a repeated prompt. The different-question result is reported without a goal.

### Drawings

16 tuning briefs and 12 holdout briefs are fixed in `bench/briefs.json`. The holdouts are used only for the final decision.

1. **Temperature:** draw all 16 briefs twice at 1.0 and twice at 0.3. The user compares the first drawing of each brief, blind, in 16 pairs. Use 0.3 only if it wins at least 12.
2. **Validity:** draw the 16 briefs once more at the chosen temperature, for 48 in total. **Goal:** at least 43 of 48 valid, and no brief that fails all three times.
3. **Today's model:** draw the 16 briefs once with `qwen2.5-coder:7b` and compare validity only.

### Coding

omp attempts five tasks with `qwen4:code`, each in a throwaway copy without the docs, benchmarks, or git history. Hidden acceptance tests decide the result.

**Goal:** at least 4 of 5 pass. This checks that the setup works; it is too small to compare models.

## 5. Experiments

| Experiment | Runs | Adopt if |
|---|---|---|
| DFlash2, `incoai/Qwen4-35B-A3B-DFlash2` at `c5a9152602aa9af9165e518f1df3aa09688217fe` | Off, DFlash2, off again | At least 10% faster on one workload with ranges that do not overlap, and no more than 3% slower on the other |
| N-gram table in memory | One speed run, compared with the "off" runs | The user decides, from the speed gained and the extra memory used |
| Thinking budget of 2,000 | Only if 10% or more of drawings use at least 2,000 thinking tokens: 32 drawings and 16 blind pairs | The 4,000 budget wins no more than 10 pairs |

Speed results count only if the two "off" runs agree within 3%. After adopting a drafter, rerun the first check.

### Deferred

- **oQ4e with MTP:** download `mlx-community/Qwen4-35B-A3B-oQ4e-mtp` (35.2 GB, revision `b2ba2a33a33b9885ec2795ad418bcf54735499d1`) only if drawings or code fall short, or if the look-and-fix loop is built, because the loop needs image input. MTP can be tested then.
- **oQ6e:** test it only if oQ4e also shows a specific fault. Revision `d60cd0314fde847dc6e2eae7ed757006fefbb7ed`.
- **omp adapter:** on 0.8.9 it would reload the model when switching profiles. Reconsider when oMLX can switch adapters per request for Qwen4.

## 6. Decision on the "look and fix" loop

With the final settings, draw the 12 holdout briefs twice. The user grades each from 1 to 5, and invalid drawings count as failures.

| Drawings graded 4 or 5, of 24 | Decision |
|---|---|
| 11 or fewer | Design the loop as a separate project |
| 12 to 17 | Try one round of written feedback on the failures by hand, then decide |
| 18 or more | Do not build it |

If the validity goal was missed, improve the instructions first.

## 7. Examples for later training

`bench-results/` keeps each brief, scene, setting, and rating (`ratings.jsonl`). Consider a separate training project only with about 300 drawings graded 4 or 5 and a remaining quality gap. Keep both brief sets out of any training data.

## 8. Undo

1. Stop the server and delete `~/.omlx-forge`.
2. Delete `~/.omlx/bin/omlx-cluster-python` if it still points into `~/.omlx-forge`. oMLX writes it on each start, and the older server recreates it.
3. Restore omp's `models.yml` from its backup.
4. Vector Forge continues to work with Ollama, which stays the default.
