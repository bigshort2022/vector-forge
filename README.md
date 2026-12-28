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

### Set up once

You need [`uv`](https://docs.astral.sh/uv/), the Hugging Face CLI (`hf`) and about 60 GB of free disk space. Install oMLX and create a key for it:

```sh
mkdir -p ~/.omlx-forge/models && chmod 700 ~/.omlx-forge
wheel=omlx-0.8.9-cp312-cp312-macosx_15_0_universal2.whl
curl -fL -o ~/.omlx-forge/$wheel https://github.com/jundot/omlx/releases/download/v0.8.9/$wheel
echo "2483ead24e549df4f30262b856c5433b15f6e4a0330f8b024879a1f47aac410d  $HOME/.omlx-forge/$wheel" | shasum -a 256 -c
uv venv --python 3.12 ~/.omlx-forge/venv
uv pip install --python ~/.omlx-forge/venv/bin/python "omlx[grammar] @ file://$HOME/.omlx-forge/$wheel"
(umask 077; openssl rand -hex 32 > ~/.omlx-forge/api-key)
```

Stop if the checksum line does not end in `OK`. Then download the drawing model (35 GB) and the vision model that compares versions (5 GB):

```sh
hf download unsloth/Qwen4-35B-A3B-MLX-4bit --local-dir ~/.omlx-forge/models/Qwen4-35B-A3B-MLX-4bit
hf download mlx-community/Qwen3-VL-8B-Instruct-4bit --local-dir ~/.omlx-forge/models/Qwen3-VL-8B-Instruct-4bit
```

Start the server with `scripts/omlx.sh start`, and in another terminal give it the settings for drawing:

```sh
M=Qwen4-35B-A3B-MLX-4bit
scripts/omlx.sh admin PUT models/$M/settings '{"model_alias":"qwen4","temperature":1.0,"top_p":0.95,"top_k":20,"min_p":0.0,"presence_penalty":0.0,"repetition_penalty":1.0,"force_sampling":false,"qwen4_ple_ssd_offload":true,"mtp_enabled":false,"dflash_enabled":false,"trust_remote_code":false}'
scripts/omlx.sh admin POST models/$M/profiles '{"name":"design","display_name":"Design","api_name":"design","expose_as_model":true,"settings":{"temperature":1.0,"top_p":0.95,"top_k":20,"min_p":0.0,"presence_penalty":0.0,"repetition_penalty":1.0,"force_sampling":false,"enable_thinking":true,"thinking_budget_enabled":true,"thinking_budget_tokens":2000,"max_tokens":12000,"max_context_window":32768}}'
```

### Draw

Start the server in one terminal:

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

Two features also use the vision model:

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
