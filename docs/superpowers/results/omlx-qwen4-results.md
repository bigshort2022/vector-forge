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

## Drawing quality

`bench/judge.mjs` scores each drawing from 1 to 5 for how well it matches its brief, using `Qwen3-VL-8B-Instruct-4bit` (revision `defcdea7`) and the prompt from [SVG-Score](https://arxiv.org/abs/2609.03806). Invalid drawings score 1.

| Drawings | Mean | Scored 4 or 5 | Invalid |
|---|---|---|---|
| `qwen2.5-coder:7b`, tuning briefs | 1.25 | 1 of 16 | 9 |
| Qwen4, budget 4,000, tuning briefs | 4.31 | 26 of 32 | 3 |
| Qwen4, budget 2,000, tuning briefs | 4.72 | 30 of 32 | 0 |
| Qwen4, budget 2,000, holdout briefs | 4.71 | 22 of 24 | 0 |
| Qwen4, budget 2,000, hard briefs | 4.33 | 18 of 24 | 1 |
| Control: Qwen4 drawings with the wrong brief | 1.38 | 0 of 16 | 0 |

The 2,000 budget scored 0.44 higher than 4,000 (95% interval 0.03 to 0.88). That comes from its lack of invalid drawings: valid drawings alone averaged 4.72 and 4.66.

What the judge can be trusted with, from comparing its scores with the drawings:

- **Reliable:** missing or wrong subjects. It caught a cactus pot without a cactus, a train drawn as two lines and a missing white rook.
- **Unreliable:** counts, small details and rough execution. It gave 5 to four birds with two upside down instead of one, and 5 and 3 to two nearly identical taxis.
- **Little headroom:** most Qwen4 drawings score 5, so use the hard briefs to look for improvements.

No person has graded these drawings yet, so agreement with the user is unknown.

To run it again after a change, with new file names (`draw.mjs` never overwrites):

```bash
export OMLX_API_KEY=$(<~/.omlx-forge/api-key)
node bench/draw.mjs --model qwen4:design --set hard --repeat 2 --out bench-results/hard-2.jsonl
node bench/judge.mjs score bench-results/hard.jsonl bench-results/hard-2.jsonl
```

To check the judge against your own grades:

```bash
node bench/rate.mjs grade bench-results/hard.jsonl   # then open bench-results/rate.html
node bench/judge.mjs agree bench-results/hard.jsonl
```

## Best of several versions

`--best 4` draws four versions at once and keeps the one the judge scores highest. `node forge.mjs studio` shows this live.

On the 12 hard briefs, one run each:

- **Result:** all 12 kept drawings were valid. The winner differed from version 1, which is what a single run would have given, on 9 briefs. In a blind comparison of those 9 by the agent, the winner was better on 6, worse on 1 and tied on 2. The user has not compared them yet.
- **Why it helps:** it mainly removes failures. Of the 48 versions, 1 was invalid and 7 scored 1 or 2.
- **Judge scores:** version 1 averaged 4.00 and the kept drawings 4.83. This overstates the gain, because the same judge picked them.
- **Ties:** equal scores are separated by the judge's token probabilities, but it is nearly always certain, so a choice between two drawings that both score 5 means little.
- **Time:** a median of 76 s for four versions, against 28 s for one.

To compare them yourself, blind:

```bash
node bench/rate.mjs pairs bench-results/hard-first.jsonl bench-results/hard-best4.jsonl
```

## Not done

- **Look-and-fix loop:** undecided. It depends on the user's grades for the 24 holdout drawings, and the user skipped rating.
- **Coding tasks:** not run. They need the user to approve omp's actions.
