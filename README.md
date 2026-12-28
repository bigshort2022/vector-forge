# Vector Forge

Describe a drawing and get an editable SVG, made by a language model running on your own computer.

The model returns a JSON list of shapes, or of solids for a 3D scene. Vector Forge checks every part and writes the SVG itself, so markup from the model never reaches the file. To refine a drawing, edit the JSON and render it again.

## Try it without a model

You need Node 24 or newer. `npm install` adds one small package, which reads fonts.

```sh
git clone https://github.com/bigshort2022/vector-forge.git
cd vector-forge
npm install
node forge.mjs render prism.json > prism.svg
```

## Generate with Ollama

Start Ollama, then use the name of a GGUF model you have installed. Cloud models are refused.

```sh
node forge.mjs generate MODEL "a lighthouse on a cliff at night" --json > lighthouse.json
node forge.mjs render lighthouse.json > lighthouse.svg
```

Leave out `--json` to get the SVG directly. Ollama models draw simple flat shapes; the kinds below need oMLX.

## Generate with oMLX

This needs a Mac with Apple silicon and enough memory for Qwen4-35B-A3B. It was built and tested on an M4 Pro with 64 GB.

Set it up with [Task 1 of the plan](docs/superpowers/plans/2026-12-23-omlx-qwen4.md#task-1-install-the-server). That task expects the `mlx-community/Qwen4-35B-A3B-4bit-text` weights to be in `~/Models/qwen4/mlx-4bit-text` already. Then start the server in one terminal:

```sh
scripts/omlx.sh start
```

And draw in another:

```sh
export OMLX_API_KEY=$(<~/.omlx-forge/api-key)
node forge.mjs generate qwen4:design "a lighthouse on a cliff at night" --server omlx > lighthouse.svg
```

Vector Forge picks the kind of drawing from your description. To choose it yourself, add `--kind`:

| Kind | Draws |
|---|---|
| `logo` | One simple mark, with the name set in real type |
| `3d` | An isometric scene with perspective and shading worked out by the program |
| `illustration` | A layered scene with light, shadow and gradients |
| `marketing` | A 1200 by 630 banner with a headline and a button |
| `simple` | Flat shapes on a small canvas, as with Ollama |

Text is saved as shapes, so a drawing looks the same on every computer. The fonts cover Latin letters with accents, digits and common punctuation. To change the words later, edit the JSON and render it again.

Two features also need the vision model `Qwen3-VL-8B-Instruct-4bit` in `~/.omlx-forge/models`:

- `--best 4` draws up to four versions and keeps the one the vision model says matches best.
- `node forge.mjs studio` serves a local page at http://127.0.0.1:8765 where you can watch versions being drawn and ask for changes. Finished drawings are kept in `drawings/`.

## Tests

```sh
node --test
```

The tests don't need a model or a server.

## License

[Creative Commons Attribution 4.0 International](LICENSE) (CC BY 4.0). You may use, share and change this work, including commercially, if you credit b33jman, link to this repository and the license, and say what you changed.

Two parts are not covered by this license:

- The judging prompt in `judge.mjs` comes from SVG-Score ([arXiv:2609.03806](https://arxiv.org/abs/2609.03806)).
- The fonts in `fonts/` are Figtree, Literata, Libre Bodoni and Aleo, under the SIL Open Font License 1.1. Each has its license next to it. `scripts/fonts.py` made these smaller copies from the originals in [Google Fonts](https://github.com/google/fonts).
