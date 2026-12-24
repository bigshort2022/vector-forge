# oMLX and Qwen4 parameters investigation -- 2026-12-23

## Problem statement

The approved spec set server, sampling, token, format, and test parameters mostly from documentation and third-party benchmarks. This investigation checked them before the implementation plan was written.

## Method

Seven independent agents each tested one hypothesis against the oMLX 0.8.9 source, the pinned model files, this Mac's earlier Qwen4 benchmarks, and published papers. They also gathered evidence on each other's hypotheses. No model was run, so claims about 0.8.9 on this Mac come from reading source and stay unproven until the plan's first check.

## Correction

Earlier planning said oMLX was not installed and Qwen4 was not downloaded. That was wrong. This Mac has:

- an oMLX 0.8.6rc1 server (`com.omlx.qwen4`, port 8080), stopped since 2026-12-16 and still configured in omp, hermes, and zeroclaw;
- 30 GB of plain 4-bit, text-only Qwen4 weights in `~/Models/qwen4/mlx-4bit-text`;
- benchmark results in `~/sandbox/qwen4-bench`;
- a one-time reboot benchmark (`local.qwen4.restart-bench`) that checks those weights and that LaunchAgent.

Free disk space was also out of date: 212 GiB, not 72 GB.

## Consensus findings, by impact

### 1. Thinking followed by schema-constrained JSON is supported (CONFIRMED in source, 93%; H1, H2, H3, H5)

oMLX's Qwen4 grammar allows free text until `</think>`, then enforces the schema, and the thinking budget applies to the first part. An offline test with the same grammar library passed. `response_format` only warns when a schema cannot be enforced; `structured_outputs` returns HTTP 400, so the plan uses that.

### 2. The approved tests could not support the decisions based on them (CONFIRMED, 90%; H7, H2, H3)

A model that is truly 90% valid passes "18 of 20" only 68% of the time, and an 80% model still passes 21% of the time. "Two more valid" and "one more coding task" would often be noise. Speed tests are far steadier: repeated local runs varied by about 1%.

### 3. Speculative decoding turns itself on (CONFIRMED in source, 90%; H2, H5)

oMLX enables MTP for a newly found model that has an MTP head, so the baseline must turn it off explicitly. It is a load-time setting: different values in two profiles would reload the model on every switch.

### 4. The omp adapter breaks the one-loaded-model design (CONFIRMED in source, 90%; H4, H5, H6)

On 0.8.9, Qwen4 cannot switch adapters per request, so an adapter on `qwen4:code` alone would reload the model whenever Vector Forge and omp alternate. Its own documentation also reports rejected edits rising from 10.2% to 21.1% on a 4-bit model.

### 5. The token and time limits were too tight (CONFIRMED, 90%; H3, H1)

`max_tokens` includes thinking. After 4,000 thinking tokens, 8,000 leaves too little room for the largest allowed scenes. Failures after two seconds arrive as HTTP 200 with an error body, and a cut-off during thinking returns no `content` field.

### 6. Official sampling suits this model better than 0.3 (LIKELY, 75%; H2, H6, H7)

Qwen recommends temperature 1.0, top-p 0.95, and top-k 20 for thinking. The grammar protects the JSON syntax at any temperature, but nobody has tested geometry, so the plan compares both.

### 7. Memory fits, and the cache can be larger (CONFIRMED by arithmetic, 90%; H4)

Four 64K requests need about 27 GiB, or 33 GiB if buffers double. Earlier local prompts reached 92,595 tokens, so a 64K limit would have rejected some. Cached prompts were about 8 times sooner on this Mac.

## Contested

**Model build.** H6 preferred oQ6e because it stays closer to the original model. H7 and published task scores found no measurable benefit. Decision: keep oQ4e, and test oQ6e only if a specific oQ4e fault appears. Disk space no longer prevents keeping both.

## Disproved

| Hypothesis | Why |
|---|---|
| H4: the memory, cache, context, and parallel limits cannot all hold | They fit, with room to spare |
| H5: speculative decoding should be on from the start | The gain on this Mac is unproven, and it switches off for parallel requests when any of them uses a schema |
| H3, in part: ordinary designs will time out | 8,000 tokens take about 100 seconds at this Mac's measured speed |

## Security

The model's Python files contain no network, subprocess, or dynamic-code calls in the reviewed sections and pattern scan. They match the official Qwen files, and oMLX pins their hashes. Keep Trust Remote Code off: turning it on skips that hash check.

## Parameter changes

| Parameter | Approved | Now |
|---|---|---|
| Install | Mac app | Pinned 0.8.9 wheel in `~/.omlx-forge` |
| Design sampling | 0.3 | 1.0 / 0.95 / 20, tested against 0.3 |
| Design output limit | 8,000 | 12,000 |
| Request timeout | 5 minutes | 10 minutes |
| Code context | 64K | 96K (98,304) |
| Code thinking budget | None | 8,192 |
| SSD cache | 10 GB | 30 GB |
| MTP | Off | Off, set explicitly |
| Schema | One loose shape | Exact point counts for each shape type |
| oQ6e and omp adapter | Experiments | Deferred |
| Context compression, parallel drawings | Experiments | Dropped |

Context compression could save under 6% of memory, so it cannot reach its 10% goal. Vector Forge draws one design at a time, so parallel speed does not help it.

## Foundational papers

Scope: ideas the parameters depend on. The arXiv connector was unavailable, so papers were found and identified through arXiv's public API, which limited requests part-way. Coverage is therefore incomplete. "Read" describes what the agents inspected, not whole papers.

| Paper | Contribution used here | Read | Decision |
|---|---|---|---|
| [2307.09702v4](https://arxiv.org/abs/2307.09702v4) Efficient Guided Generation | Origin: constrained generation as state-machine transitions | Abstract | Candidate |
| [2411.15100v3](https://arxiv.org/abs/2411.15100v3) XGrammar | The grammar engine oMLX uses | Abstract | Candidate |
| [2408.02442v3](https://arxiv.org/abs/2408.02442v3) Let Me Speak Freely? | Limit: format rules can hurt reasoning; reasoning first largely avoids it | Methods and results, in part | Included |
| [2501.19393v3](https://arxiv.org/abs/2501.19393v3) s1 | Thinking budgets, and harm from very small ones | §3–5, in part | Included |
| [2211.17192v2](https://arxiv.org/abs/2211.17192v2), [2302.01318v1](https://arxiv.org/abs/2302.01318v1) Speculative decoding | Origin: faster output with the same distribution | Main theorems and excerpts | Included |
| [2404.19737v1](https://arxiv.org/abs/2404.19737v1) Multi-token prediction | Basis of MTP heads | Excerpts | Included |
| [2406.11235v4](https://arxiv.org/abs/2406.11235v4) QTIP | Basis of oMLX's trellis builds; not tested on Qwen4 or Macs | Abstract, conclusion, parts of §4 | Included |
| [2411.00640v1](https://arxiv.org/abs/2411.00640v1) Adding Error Bars to Evals | Paired comparisons, clustering, and power | §1–6 | Included |
| [2411.19379v3](https://arxiv.org/abs/2411.19379v3) Marconi | Limit: recurrent layers need exact saved states for cache reuse | Abstract | Candidate |
| [2303.17651v2](https://arxiv.org/abs/2303.17651v2) Self-Refine | Basis of the possible look-and-fix loop | Abstract | Candidate |
| [2203.14465v2](https://arxiv.org/abs/2203.14465v2) STaR | Basis of training on the model's own good answers | Abstract | Candidate |

Gaps: none of these tests Qwen4, schema-constrained drawing, or 4-bit models on a Mac. That is why the plan measures locally.

## First-principle questions

1. **Does temperature change geometry, not just syntax?** Answered by the paired 1.0 and 0.3 comparison.
2. **Are weak drawings a planning problem or a seeing problem?** If a hand-run feedback round fixes them, a look-and-fix loop is worth designing.
3. **Is speed or quality the limit in daily use?** Reasoning-token counts and the final 24 grades will show it.

## Evidence matrix

A = author, + = supports, − = contradicts, blank = not examined.

| Finding | H1 | H2 | H3 | H4 | H5 | H6 | H7 |
|---|---|---|---|---|---|---|---|
| 1. Thinking plus schema | A | + | + | | + | | |
| 2. Tests too small | | + | + | | | | A |
| 3. MTP turns itself on | | + | | | A | | |
| 4. Adapter reloads the model | | | | + | + | A | |
| 5. Limits too tight | + | + | A | | | | |
| 6. Official sampling | + | A | | | | + | + |
| 7. Memory fits | | | | A | + | + | |
| oQ6e over oQ4e | | | | | | A | − |
