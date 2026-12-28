import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathSteps } from './flat.mjs';
import { kinds } from './kinds.mjs';
import { fonts, outline, weights } from './type.mjs';
import { generate, pickKind, render } from './vector.mjs';

process.env.OMLX_API_KEY = 'test-key';
const gradients = [{id: 'sky', kind: 'linear', angle: 90, stops: [{at: 0, color: '#112233'}, {at: 1, color: '#445566'}]}];
const rect = {type: 'rect', x: 0, y: 0, w: 512, h: 512, r: 8, fill: '@sky'};
const text = {type: 'text', x: 256, y: 400, size: 72, text: 'U4AI', font: 'sans', weight: 'bold', spacing: 0, anchor: 'middle', fill: '#112233'};
const logo = (...shapes) => ({kind: 'logo', size: [512, 512], concept: 'c', gradients, shapes});
const box = {type: 'box', x: 0, y: 0, z: 0, w: 4, d: 4, h: 4, color: '#aa8866'};
const solid = (...solids) => ({kind: '3d', size: [800, 700], concept: 'c', background: '#ffffff', solids});
const fills = svg => [...svg.matchAll(/<g>.*?fill="(#\w+)"/g)].map(([, fill]) => fill);

test('flat drawings: gradients, text and the canvas size', () => {
  const svg = render(logo(rect, text));
  assert.match(svg, /viewBox="0 0 512 512"/);
  const [, name] = svg.match(/<linearGradient id="(\w+)" gradientTransform="rotate\(90 0\.5 0\.5\)">/);
  assert.match(svg, new RegExp(`<rect [^>]*fill="url\\(#${name}\\)"/>`));
  assert.match(svg, /<path role="img" aria-label="U4AI" d="M[^"]+Z" fill="#112233"\/>/);
  assert.doesNotMatch(svg, /<text|font-family/);
});

test('two drawings share a gradient name only when the gradients are equal', () => {
  const nameIn = scene => render(scene).match(/Gradient id="(\w+)"/)[1];
  const other = {...logo(rect), gradients: [{...gradients[0], angle: 0}]};
  assert.equal(nameIn(logo(rect)), nameIn(logo(rect, text)));
  assert.notEqual(nameIn(logo(rect)), nameIn(other));
});

test('text cannot add markup', () => {
  assert.match(render(logo({...text, text: '<a href="x">&'})), /aria-label="&#60;a href=&#34;x&#34;&#62;&#38;" d="/);
});

const line = {size: 48, spacing: 0, x: 0, y: 0};
const left = (options, anchor) => Math.min(...pathStarts(outline({...line, ...options, anchor})));
const pathStarts = d => [...d.matchAll(/M(-?[\d.]+)/g)].map(([, x]) => Number(x));

test('text is as wide as Chromium draws it with the same fonts', () => {
  // getComputedTextLength() at 48 pixels, without the space Chromium adds after the last letter. The pairs need kerning.
  const widths = {
    sans: [[470.31, 359.05], [485.77, 371.58]], serif: [[497.28, 396.48], [517.5, 404.64]],
    didone: [[471.56, 377.86], [486.2, 387.61]], slab: [[493.73, 376.72], [502.66, 381.12]],
  };
  for (const font of fonts) weights.forEach((weight, i) => {
    [{text: 'AVATAR Type & Wave'}, {text: 'WAVE LTD. ’Ty', spacing: 4}].forEach((options, j) => {
      const at = anchor => left({...options, font, weight}, anchor);
      const width = at('start') - at('end');
      assert(Math.abs(width - widths[font][i][j]) < 0.1, `${font} ${weight} "${options.text}" is ${width} wide`);
      assert(Math.abs(at('start') - at('middle') - width / 2) < 0.1);
    });
  });
});

test('text: every contour is closed, so outlined letters have no gaps', () => {
  const d = outline({...line, text: 'B o', font: 'slab', weight: 'bold', anchor: 'start'});
  assert.match(d, /^(M[^MZ]+Z){5}$/); // three contours in B, two in o
});

test('text: accents work in either form, and a missing character is named', () => {
  const drawn = text => outline({...line, text, font: 'serif', weight: 'bold', anchor: 'start'});
  assert.equal(drawn('Café'.normalize('NFD')), drawn('Café'.normalize('NFC')));
  assert.throws(() => render(logo(rect, {...text, text: 'Hi 🚀'})), /^Error: Invalid shape 2: the sans font has no "🚀"/);
});

test('flat drawings reject anything outside the format, naming the shape', () => {
  for (const bad of [{...rect, fill: 'url(#x)'}, {...rect, fill: '@nope'}, {...rect, onclick: 'x'}, {...rect, w: 0}, {...rect, x: 1e9}, {...rect, x: '1'},
    {...text, font: 'constructor'}, {...text, text: ' '}, {...text, text: 'a\u0000'}, {type: 'image', fill: 'none'},
    {type: 'path', d: 'M0 0L9 9"/><script>', fill: 'none'}, {type: 'path', d: 'M0 0C1 1 2 2 3', fill: 'none'}, {type: 'path', d: 'L1 1', fill: 'none'}, null]) {
    assert.throws(() => render(logo(rect, bad)), /^Error: Invalid shape 2: /, JSON.stringify(bad));
  }
  assert.throws(() => render(logo()), /1 to 70 shapes/);
  assert.throws(() => render({...logo(rect), kind: 'toString'}), /Unknown kind/);
  assert.throws(() => render({...logo(rect), size: [512, '9" onload="x']}), /size/);
});

test('path numbers may be packed the way SVG allows', () => {
  assert.deepEqual(pathSteps('M10-5L.5,1.25Z').map(({values}) => values), [[10, -5], [0.5, 1.25], []]);
});

test('3D: nearer solids are drawn over farther ones, whatever order they come in', () => {
  const far = {...box, color: '#aa0000'}, near = {...box, x: 4, color: '#00aa00'}, above = {...box, z: 4, color: '#0000aa'};
  assert.deepEqual(fills(render(solid(above, near, far))).at(0), '#aa0000');
  for (const solids of [[near, far], [far, near]]) assert.deepEqual(fills(render(solid(...solids))), ['#aa0000', '#00aa00']);
});

test('3D: a base slab is drawn before what stands on it', () => {
  const slab = {...box, x: -8, y: -8, z: -1, w: 20, d: 20, h: 1, color: '#cccccc'};
  assert.deepEqual(fills(render(solid(box, slab))), ['#cccccc', '#aa8866']);
});

test('3D: panels are drawn with their box, and need one', () => {
  const panel = {type: 'panel', on: 'shop', side: 'left', shape: 'arch', u: 1, v: 0, w: 1, h: 2, color: '#123456'};
  assert.match(render(solid(panel, {...box, id: 'shop'})), /<g>(<polygon [^>]*>){3}<polygon [^>]*fill="#123456"[^>]*><\/g>/);
  assert.throws(() => render(solid(box, panel)), /Invalid solid 2: no box has the id shop/);
});

test('3D: every type of solid draws with finite numbers', () => {
  for (const type of ['box', 'rounded', 'cylinder', 'cone', 'pyramid', 'roof', 'sphere', 'stairs']) {
    assert.doesNotMatch(render(solid({...box, type})), /NaN|Infinity|undefined/, type);
  }
  assert.throws(() => render(solid({...box, h: 0})), /Invalid solid 1/);
});

const model = 'qwen4:design';
function offline(t, reply) {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, {body}) => {
    if (url.endsWith('/models')) return Response.json({data: [{id: model}]});
    bodies.push(JSON.parse(body));
    return reply(bodies.at(-1));
  });
  return bodies;
}
const whole = content => Response.json({choices: [{message: {content}, finish_reason: 'stop'}]});
const streamed = content => new Response(ReadableStream.from([...content, null].map(c => new TextEncoder().encode(
  `data: ${JSON.stringify({choices: [{delta: c ? {content: c} : {}, finish_reason: c ? null : 'stop'}]})}\n\n`)))); // one character at a time
const drawnBy = ({kind, size, ...drawn}) => drawn;

test('each kind sends its own advice and format, and its scene can be rendered again', async t => {
  for (const [kind, scene] of [['logo', logo(rect, text)], ['3d', solid(box)]]) {
    const bodies = offline(t, () => whole(JSON.stringify(drawnBy(scene))));
    const result = await generate(model, 'a shop', {server: 'omlx', kind});
    assert.deepEqual(result.scene, scene);
    assert.equal(render(result.scene), result.svg);
    assert.deepEqual(bodies[0].structured_outputs.json, kinds[kind].format);
    assert(bodies[0].messages[0].content.includes(kinds[kind].advice));
    t.mock.restoreAll();
  }
});

test('a change keeps the kind and the size of the drawing', async t => {
  const before = {...logo(rect), size: [640, 640]};
  const bodies = offline(t, () => whole(JSON.stringify(drawnBy(logo(rect, text)))));
  const {scene} = await generate(model, 'a shop', {server: 'omlx', revise: {scene: before, notes: ['add the name']}});
  assert.deepEqual(scene, {...logo(rect, text), size: [640, 640]});
  assert.deepEqual(JSON.parse(bodies[0].messages[2].content), drawnBy(before));
});

test('progress shows each finished part, with gradients', async t => {
  for (const [kind, scene, list] of [['logo', logo(rect, text), 'shapes'], ['3d', solid(box, {...box, x: 4}), 'solids']]) {
    offline(t, () => streamed(JSON.stringify(drawnBy(scene))));
    const seen = [];
    await generate(model, 'a shop', {server: 'omlx', kind, onProgress: event => seen.push(event)});
    assert.deepEqual(seen, [1, 2].map(n => ({svg: render({...scene, [list]: scene[list].slice(0, n)}), shapes: n, latest: scene[list][n - 1]})));
    t.mock.restoreAll();
  }
});

test('pickKind uses the answer, or illustration when there is none', async t => {
  let content = '{"kind": "3d"}';
  offline(t, () => whole(content));
  assert.equal(await pickKind(model, 'an isometric shop'), '3d');
  content = 'hm';
  assert.equal(await pickKind(model, 'an isometric shop'), 'illustration');
});

test('kind options: oMLX only, and only known kinds', () => {
  const run = (...args) => spawnSync(process.execPath, ['forge.mjs', 'generate', 'm', 'brief', ...args], {
    cwd: import.meta.dirname, encoding: 'utf8', env: {...process.env, OMLX_API_KEY: ''},
  });
  assert.match(run('--server', 'omlx', '--kind', '3d').stderr, /Set OMLX_API_KEY/);
  for (const args of [['--kind', 'logo'], ['--server', 'omlx', '--kind'], ['--server', 'omlx', '--kind', 'toString']]) assert.equal(run(...args).status, 2, args.join(' '));
});
