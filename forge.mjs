import { readFile } from 'node:fs/promises';
import { backends } from './backends.mjs';
import { best, maxVersions } from './best.mjs';
import { kinds } from './kinds.mjs';
import { studio } from './studio.mjs';
import { generate, pickKind, render } from './vector.mjs';

const port = 8765;
const usage = `Vector Forge — Node 24. Run npm install once first.

  node forge.mjs generate MODEL "design brief" > mark.svg
  node forge.mjs generate MODEL "design brief" --json > mark.json
  node forge.mjs generate qwen4:design "design brief" --server omlx > mark.svg
  node forge.mjs generate qwen4:design "design brief" --server omlx --best 4 > mark.svg
  node forge.mjs generate qwen4:design "design brief" --server omlx --kind logo > logo.svg
  node forge.mjs studio
  node forge.mjs render mark.json > mark.svg
  node forge.mjs render prism.json > prism.svg

Generate uses an installed local GGUF model in Ollama on 127.0.0.1:11434.
With --server omlx it uses oMLX on 127.0.0.1:8000. Before generating:
  scripts/omlx.sh start                            (in another terminal)
  export OMLX_API_KEY=$(<~/.omlx-forge/api-key)
To install oMLX, follow Task 1 in docs/superpowers/plans/2026-12-23-omlx-qwen4.md.
--kind is logo, 3d, illustration, marketing, simple (flat shapes, as with Ollama) or auto, which lets
the model pick and is the default with oMLX.
--best N draws 2 to ${maxVersions} versions and keeps the one a second local model says matches best.
Studio shows that happening on http://127.0.0.1:${port}, and redraws any version with a change
you ask for. It keeps every finished drawing in the drawings folder. Both need macOS and oMLX.
Render runs offline. Edit JSON shapes and render again to refine a design.
Use new filenames: shell redirection overwrites existing files.`;

// Returns undefined for unknown, repeated or incomplete options.
function options(args) {
  const found = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !found.json) found.json = true;
    else if (args[i] === '--server' && !found.server && Object.hasOwn(backends, args[i+1] ?? '')) found.server = args[++i];
    else if (args[i] === '--best' && !found.best && Number(args[i+1]) >= 2 && Number(args[i+1]) <= maxVersions && /^\d$/.test(args[i+1])) found.best = Number(args[++i]);
    else if (args[i] === '--kind' && !found.kind && ['auto', 'simple', ...Object.keys(kinds)].includes(args[i+1])) found.kind = args[++i];
    else return;
  }
  return (found.best || found.kind) && found.server !== 'omlx' ? undefined : found;
}

const [command, ...args] = process.argv.slice(2);
const flags = options(args.slice(2));
try {
  if (!command || command === '--help') {
    console.log(usage);
  } else if (command === 'render' && args.length === 1) {
    process.stdout.write(render(JSON.parse(await readFile(args[0], 'utf8'))));
  } else if (command === 'generate' && args.length >= 2 && flags) {
    const [model, brief] = args;
    const wanted = flags.kind ?? (flags.server === 'omlx' ? 'auto' : 'simple');
    const kind = wanted === 'auto' ? await pickKind(model, brief) : wanted;
    if (wanted === 'auto') console.error(`Drawing this as: ${kind}. Use --kind to choose another.`);
    const {scene, svg, winner, score} = flags.best ? await best(model, brief, flags.best, {kind}) : await generate(model, brief, {server: flags.server, kind});
    if (flags.best) console.error(`Kept version ${winner + 1} of ${flags.best}, scored ${score ?? 'nothing'} out of 5.`);
    if (flags.json) console.log(JSON.stringify(scene, null, 2));
    else process.stdout.write(svg);
  } else if (command === 'studio' && !args.length) {
    if (!process.env.OMLX_API_KEY?.trim()) throw new Error('Set OMLX_API_KEY to the oMLX server key.');
    await studio(port);
    console.log(`Open http://127.0.0.1:${port} in a browser. Press Ctrl-C here to stop.`);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) {
  console.error('Vector Forge:', error.message);
  process.exitCode = 1;
}
