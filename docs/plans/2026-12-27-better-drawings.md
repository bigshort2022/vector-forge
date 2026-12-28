# Better drawings: improvement plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Vector Forge from a generator of simple flat shapes into one that makes good logos, 3D scenes, illustrations and marketing pictures, and later complete brand kits.

**Approach:** Give the model real design advice for each kind of drawing, a richer format to draw in, and code for the things models are bad at: perspective, measuring text and checking layouts.

**Tech stack:** Node 24 or later with `opentype.js`, oMLX with `Qwen4-35B-A3B-MLX-4bit`, macOS `sips`.

**Status:** Steps 1 to 3 are done (Tasks 1 and 2 below, and text saved as shapes). Task 3, the measurement, is open. Steps 4 and 5 are designs, and each needs its own detailed plan before work starts.

---

## Why drawings look basic today

| Cause | Where | Effect |
|---|---|---|
| The whole design advice is one line: "prefer 3–12 simple shapes, strong silhouettes and negative space" | `instructions` in `vector.mjs` | Every brief gets the same flat clip-art treatment |
| Only circles, rectangles, polygons and closed curves, each in one solid color | `format` in `vector.mjs` | No light, depth, outlines or transparency |
| No text | same | Letters are built from polygons: "Ember" came out as "EIM MIE" and "U4AI" as "U4" |
| A square canvas with whole-number coordinates from 0 to 100 | same | No banners, and coarse curves |
| 3D is left to the model | same | Wrong perspective, and parts that float |
| The judge only asks whether the drawing matches the brief | `judge.mjs` | Ugly drawings can score 5 |

## What was tested

All on this Mac on 2026-12-26 and 2026-12-27, with the same model and thinking budget as today.

- **Side by side:** four briefs, drawn once each with today's generator and with a prototype. The prototype was clearly better on all four, in the agent's opinion. Drawing took 36–79 s instead of 34–42 s.
- **The new code:** 9 more drawings, all valid, in 34–87 s. The model picked the right kind of drawing for all 9 briefs, in about 0.4 s each once it was loaded.
- **Old drawings:** 51 saved drawings render exactly as before.
- **Self-check:** the model was shown its own drawing and asked to fix it. It repaired a headline that ran into the picture, but added a stray glow to one drawing and emptied another. It is not reliable enough to use without a check (step 4).

This is a small sample, and nobody but the agent has judged it. Task 3 measures it properly.

- **Through Studio and the command line, 2026-12-27:** 16 drawings, 14 valid. One failed on a path command the checker rejects and one on a gradient that was never defined. The format now allows only known path commands, and the next 8 drawings were all valid.

**Still weak:** logos. The name is sometimes missing: in 2 of the last 6 logos. Two castles drawn in Studio also had no clear gate, although the judge gave both 5 out of 5. Until step 4, use `--best 4` for logos and look at the result.

## Order of work

| Step | Result | State |
|---|---|---|
| 1. Kinds, advice and a richer format | Better logos, illustrations and banners | Done |
| 2. 3D builder | Correct isometric scenes | Done |
| 3. Text saved as shapes | The same lettering on every computer, and text that can be measured | Done |
| 4. Layout checks and better scoring | Fewer bad drawings; a self-check that can be trusted | Design below |
| 5. Brand kits | One brief gives a matching set of files | Design below |

Text came before scoring and brand kits because of a problem found while testing. `sips`, which makes the judge's picture, draws some bold fonts much narrower than browsers do, so the judge could not see some text collisions. Step 3 solved it.

## Rules for all steps

- **Safety stays as it is.** Model output is checked value by value, and only known SVG elements and attributes are written. No markup from the model is ever used.
- **Old drawings keep opening.** A scene without `kind` always uses the old renderer. New scenes store their own `kind` and `size`, so changing a canvas later does not alter saved work.
- **Ollama stays on simple shapes.** Its small model managed only 7 valid drawings of 16 even in the simple format.
- **Do not start Studio or draw with the model** unless the user has asked for that work in the current conversation, and stop it afterwards. See `AGENTS.md`.
- **Leave the user's files alone:** `logo.svg`, `prism.svg`, `sailboat.json` and `sailboat.svg` are not part of this work. Do not commit them.
- **The repository is public.** Pushing publishes the change, so ask first.

---

# Steps 1 and 2: kinds, richer format and 3D

## Design

`--kind` chooses `logo`, `3d`, `illustration`, `marketing`, `simple` or `auto`. With oMLX the default is `auto`: a very short request without thinking picks the kind. Studio gets the same choice as a menu.

| File | Responsibility |
|---|---|
| `flat.mjs` (new) | Format, checks and renderer for flat drawings: paths, rounded rectangles, ellipses, text, gradients, outlines, opacity |
| `solids.mjs` (new) | Format, checks and renderer for 3D: perspective, shading, and which part hides which |
| `kinds.mjs` (new) | Canvas size, format and design advice for each kind |
| `kinds.test.mjs` (new) | Tests for the three files above |
| `vector.mjs` | Chooses the renderer; sends the right advice and format; `pickKind`; live progress for the new formats |
| `forge.mjs`, `studio.mjs`, `studio.html`, `best.mjs` | `--kind`, the Studio menu, other canvas shapes, live 3D |
| `judge.mjs` | White background for any canvas size |
| `bench/draw.mjs`, `bench/briefs.json` | `--kind`; 8 briefs and 4 holdout briefs for each kind |

Decisions that are easy to undo by mistake:

- **Gradient names are made from their contents.** Studio shows several drawings on one page, where two different gradients called "sky" would mix up their colors.
- **The judge's background uses numbers, not `100%`.** `sips` misreads percentages.
- **Paths are checked number by number.** The format can cut a long path short, and a browser would silently draw half of it.
- **Windows and doors are panels on a box,** not thin boxes, so they cannot float or end up behind the wall.
- **3D drawings are redrawn whole while they stream,** because each new part changes the scale and the drawing order.

## Task 1: Apply the patch (done, commit `5071c74`)

**Files:** all files in the table above, and `README.md`.

- [x] **Step 1: Apply it and run the tests.** 84 tests passed. One existing test in `forge.test.mjs` now passes `--kind simple`, because the default with oMLX has changed.
- [x] **Step 2: Give the model more room**

The largest test request used 12,869 of the 16,384 tokens allowed, and asking for a change to a large drawing needs more. This setting lives in the oMLX server, not in the project, so another computer needs it too:

```bash
export OMLX_API_KEY=$(<~/.omlx-forge/api-key)
M=Qwen4-35B-A3B-MLX-4bit
scripts/omlx.sh admin GET models/$M/profiles | jq '.. | objects | select(.name? == "design") | .settings | .max_context_window = 32768 | {settings: .}' > /tmp/design-profile.json
jq . /tmp/design-profile.json
scripts/omlx.sh admin PUT models/$M/profiles/design "$(</tmp/design-profile.json)"
scripts/omlx.sh admin GET models/$M/profiles | jq '.. | objects | select(.name? == "design") | .settings.max_context_window'
```

The last command prints `32768`.

## Task 2: Check Studio in a browser (done)

Checked in Chromium on 2026-12-27:

| Did this | Result |
|---|---|
| Drew 2 versions of "An isometric castle with four towers and a gate" with "Pick for me" | The status named the kind "3D scene", and the finished scenes had no parts left behind |
| Drew 4 versions of "A busy harbor with fishing boats at sunrise" as an illustration | Sheets were 4:3, and every version kept its own colors |
| Drew 2 versions of "A launch banner for Ember Mug, a mug that keeps drinks hot" as a marketing banner | Wide sheets, and the pen marks followed the shapes |
| Pressed "Fix this one" on the banner and asked for a green button | Only the button and its text color changed, and the drawing kept its size |
| Reloaded, then opened a drawing from before this change | Both opened correctly |
| Narrowed the window to 390 and 320 pixels | The buttons ran off the page. Fixed: they now wrap |

## Task 3: Measure the difference

- [ ] **Step 1: Draw the tuning briefs twice for each kind.** That is 64 drawings, or about an hour of the graphics processor.

```bash
for kind in logo 3d illustration marketing; do
  node bench/draw.mjs --model qwen4:design --kind $kind --set $kind --repeat 2 --out bench-results/new-$kind.jsonl
done
```

**Pass:** at least 58 of 64 are valid. If fewer are, read the `error` and `text` of the failed rows and fix the most common cause first.

- [ ] **Step 2: Look at every drawing and improve the advice**

```bash
node bench/rate.mjs grade bench-results/new-logo.jsonl   # then the other kinds
```

Change the advice in `kinds.mjs` only for faults that appear in at least 3 drawings. Change one thing at a time, draw that kind again and keep the change only if the fault becomes rarer. Do not use the holdout briefs here.

- [ ] **Step 3: Compare old and new on the holdout briefs**

```bash
for kind in logo 3d illustration marketing; do
  node bench/draw.mjs --model qwen4:design --kind simple --set $kind-holdout --out bench-results/holdout-simple-$kind.jsonl
  node bench/draw.mjs --model qwen4:design --kind $kind --set $kind-holdout --out bench-results/holdout-new-$kind.jsonl
  node bench/rate.mjs pairs bench-results/holdout-simple-$kind.jsonl bench-results/holdout-new-$kind.jsonl
done
```

The user picks the better drawing of each pair. The script hides which is which, although the richer style will often give it away.

**Pass:** the new drawings win at least 13 of the 16 pairs. By chance alone that happens about 1 time in 100.

- [ ] **Step 4: Check that hard briefs did not get worse**

```bash
node bench/draw.mjs --model qwen4:design --kind illustration --set hard --repeat 2 --out bench-results/hard-illustration.jsonl
node bench/judge.mjs score bench-results/hard.jsonl bench-results/hard-illustration.jsonl
```

**Pass:** the 95% interval of the difference is not entirely below 0. The old average was 4.33. The judge loads a second model, so close other heavy apps first.

- [ ] **Step 5: Write the results** to `docs/plans/2026-12-27-better-drawings-results.md`, including anything that failed, and commit.

---

# Step 3: Text saved as shapes (done)

**Problem:** text depended on fonts installed on the viewer's computer, and Vector Forge could not tell how wide a line is.

- `type.mjs` turns text into paths with `opentype.js` and the fonts in `fonts/`. `flat.mjs` writes that path instead of `<text>`, with the words in an `aria-label` for screen readers. Saved scenes keep the words, so text can still be changed.
- The fonts are Figtree (sans), Literata (serif), Libre Bodoni (didone) and Aleo (slab), each regular and bold. `scripts/fonts.py` makes the files.

Three faults in `opentype.js` 2.0.2 shaped this, so check them again before updating it:

- It spaces variable fonts by their default weight, so there is one plain file for each weight.
- It uses only the first kerning table that knows a letter. `type.mjs` adds up every table. Ligatures also differ from browsers, so the files have none.
- It leaves letter shapes open. `type.mjs` closes them, or outlined letters would have gaps.

**Checked:**
- 48 lines of text are as wide as in Chromium with the same fonts, to within 0.02 pixels at size 48. The tests keep 16 of them.
- Four pictures look the same in Chromium, WebKit (Safari's engine), Firefox and `sips`.
- 189 drawings in the simple format render exactly as before.

**Left for step 4:** `outline` works out the width of a line but does not return it yet.

# Step 4: Layout checks and better scoring

**Part A: checks in code.** A new `checks.mjs` with `check(brief, scene)` returns a list of plain sentences such as "The name overlaps the mark". These need no model and always give the same answer:

| Kind | Checks |
|---|---|
| Logo | A name in the brief appears exactly once; the name does not touch the mark; everything is inside the canvas; the drawing is still recognizable in one color |
| Marketing | Text stays inside the margins and does not overlap other text or the picture; text contrast is at least 4.5 to 1, or 3 to 1 for headlines; the button text fits |
| 3D | No solid floats or overlaps another by more than a small amount; panels stay on their side |
| Illustration | The canvas is covered; the main subject is not tiny |

When a check fails, the model gets the list and one chance to fix it through the existing `revise` path.

**Part B: comparing two drawings.** A new judge looks at two pictures of the same brief and picks the better one for idea, composition, color, finish and match with the brief.

- Ask twice with the pictures swapped, and count only answers that agree. Models tend to prefer the first picture.
- Try both the current judge and Qwen4 itself, whose new weights can see images. Qwen4 needs no extra memory but may favor its own style.
- First collect at least 40 pairs graded by the user with `bench/rate.mjs`. **Use the new judge only if it agrees with the user on at least 75% of them.** Otherwise keep today's judge and rely on Part A.

**Part C: the self-check.** Show the model its own picture and let it improve the drawing once. Keep the new version only if it passes the checks and wins the comparison. Offer it as `--polish` and as a button in Studio, because it adds 35–100 s.

**Also needed:** the README's setup still points to the older text-only weights, which cannot see images. Update it to `unsloth/Qwen4-35B-A3B-MLX-4bit`.

**Done when:** over the 16 logo and marketing tuning briefs, drawn twice, no kept drawing has a missing name, touching text or text outside the margins; and the user prefers polished drawings in at least 13 of 16 pairs.

# Step 5: Brand kits

**Command:** `node forge.mjs kit "Harbor & Finch, a small seaside bakery" --out harbor-finch`

1. **Ideas:** the model writes four clearly different logo ideas in words, and draws one logo for each. The user picks one in Studio, or the judge picks with `--auto`. This matters most for logos, where a single try is often generic.
2. **Brand file:** `brand.json` holds the name, five colors with their roles, the font pair, the mark's shapes and a one-line description of the style. The program corrects colors whose contrast is too low.
3. **Files made by the program from the chosen mark, without the model:**

| File | Size |
|---|---|
| Logo: stacked, wide, mark only | SVG |
| Each logo in color, for dark backgrounds, and in one color | SVG |
| App icon | 1024 × 1024 |
| Color and font sheet | SVG |

4. **Files drawn by the model with the brand's colors and fonts:** banner 1200 × 630, square post 1080 × 1080, story 1080 × 1920. The program places the real logo, so it is never redrawn.
5. Everything is saved as SVG and PNG, with one overview page.

**Done when:** for 6 different businesses, every file uses only the brand's colors and fonts, the logo is identical everywhere, all checks from step 4 pass, and the user would use at least 4 of the 6 kits with only small changes.

---

## Risks

| Risk | What to do |
|---|---|
| Drawing takes about twice as long for rich scenes | Keep `simple` for quick sketches; do not raise the thinking budget without measuring |
| The advice makes every drawing look alike | Look for sameness in Task 3; the four ideas in step 5 address it for logos |
| Large drawings hit the token limit | Task 1 raises it; the limits are 70 shapes and 80 solids |
| Solids that overlap have no correct drawing order | The advice forbids it, and step 4 checks for it |
| Logos resemble existing brands | The tool cannot check this. Search for similar logos and trademarks before using one commercially |

## Not included

Photos and painted textures, animation, free camera angles in 3D, and any cloud model. Photographic images would need a separate image model next to Vector Forge.

## Start here

Task 3 needs about an hour of drawing and the user's choices. Step 4 Part A, the checks in code, needs neither and would catch the missing names.
