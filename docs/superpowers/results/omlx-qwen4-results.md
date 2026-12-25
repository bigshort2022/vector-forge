# oMLX and Qwen4 measurements

Measured on 2026-12-23 and 2026-12-24 on an M4 Pro with 64 GB, oMLX 0.8.9 and `Qwen4-35B-A3B-4bit-text`.

## Settings kept

| Setting | Value | Why |
|---|---|---|
| Speculative decoding | DFlash2, default options | 79–86 tok/s against 65–68 without it |
| N-gram table | On SSD | In memory it used 10 GB more and was not faster |
| Drawing temperature | 1.0 | The default. The user skipped the blind comparison with 0.3 |
| Drawing thinking budget | 2,000 (was 4,000) | Faster with no fewer valid drawings, see below. Quality was compared by the agent on a contact sheet, not in the planned blind rating |
| SSD cache | 10 GB (was 30 GB) | The user asked for the disk space |

## Speed options tried on top of DFlash2

Short decode runs with 4 prompts per workload, mean tok/s per run. The default ran four times to show the noise.

| Option | Drawing | Code |
|---|---|---|
| Default | 83.3–89.3 | 91.8–93.1 |
| Block 3, adaptive | 84.1 | 92.0 |
| Block 3, fixed (two runs) | 90.3, 90.2 | 92.1, 96.6 |
| Block 4, fixed | 83.9 | 93.1 |
| Block 5 (two runs) | 82.9, 83.8 | 100.9, 91.1 |
| Block 8 | 88.8 | 88.5 |
| Unquantized drafter | 88.3 | 94.2 |
| Aggressive burst decoding | 86.5 | 95.5 |

None reached the 10% needed to change a setting. Fixed block 3 was the most consistent, at about 5% faster for drawings.

Reading an 8,300-token prompt on the Neural Engine ran at 834–862 tok/s, against 782–853 without it, so it stays off. Float16 activations are only supported on M1 and M2. The embedded MTP drafter is not in this model file.

## Caching

A 17,000-token prompt took 23–24 s the first time and 0.4 s when repeated with the 30 GB cache. With 10 GB it took about 21 s, then 0.6–0.8 s when repeated and 1.2–1.5 s with a new question.

## Drawings

| Run | Valid | Median time |
|---|---|---|
| Temperature 1.0, budget 4,000 | 44 of 48 | 52–53 s |
| Temperature 0.3, budget 4,000 | 32 of 32 | 42 s |
| Temperature 1.0, budget 2,000 | 32 of 32 | 30 s |
| `qwen2.5-coder:7b` in Ollama | 7 of 16 | |

The validity goal (43 of 48, no brief failing every time) was met.

## Not done

- **Look-and-fix loop:** undecided. It depends on the user's grades for the 24 holdout drawings, and the user skipped rating.
- **Coding tasks:** not run. They need the user to approve omp's actions.
