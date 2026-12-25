import { readFile } from 'node:fs/promises';
import { backends } from './backends.mjs';
import { generate, render } from './vector.mjs';

const usage = `Vector Forge — Node 24, no packages required

  node forge.mjs generate MODEL "design brief" > mark.svg
  node forge.mjs generate MODEL "design brief" --json > mark.json
  node forge.mjs generate qwen4:design "design brief" --server omlx > mark.svg
  node forge.mjs render mark.json > mark.svg
  node forge.mjs render prism.json > prism.svg

Generate uses an installed local GGUF model in Ollama on 127.0.0.1:11434.
With --server omlx it uses oMLX on 127.0.0.1:8000. Before generating:
  scripts/omlx.sh start                            (in another terminal)
  export OMLX_API_KEY=$(<~/.omlx-forge/api-key)
To install oMLX, follow Task 1 in docs/superpowers/plans/2026-12-23-omlx-qwen4.md.
Render runs offline. Edit JSON shapes and render again to refine a design.
Use new filenames: shell redirection overwrites existing files.`;

// Returns undefined for unknown, repeated or incomplete options.
function options(args) {
  const found = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !found.json) found.json = true;
    else if (args[i] === '--server' && !found.server && Object.hasOwn(backends, args[i+1] ?? '')) found.server = args[++i];
    else return;
  }
  return found;
}

const [command, ...args] = process.argv.slice(2);
const flags = options(args.slice(2));
try {
  if (!command || command === '--help') {
    console.log(usage);
  } else if (command === 'render' && args.length === 1) {
    process.stdout.write(render(JSON.parse(await readFile(args[0], 'utf8'))));
  } else if (command === 'generate' && args.length >= 2 && flags) {
    const {scene, svg} = await generate(args[0], args[1], {server: flags.server});
    if (flags.json) console.log(JSON.stringify(scene, null, 2));
    else process.stdout.write(svg);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) {
  console.error('Vector Forge:', error.message);
  process.exitCode = 1;
}
