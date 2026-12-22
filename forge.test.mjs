import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generate, render } from './vector.mjs';

const dot = { type: 'circle', points: [50, 50, 10], fill: '#02aabb' };
const scene = { shapes: [dot] };

test('saved artwork renders from the CLI as editable ordered SVG, without a model', () => {
  const svg = execFileSync(process.execPath, ['forge.mjs', 'render', 'prism.json'], {
    cwd: new URL('.', import.meta.url), timeout: 120_000, encoding: 'utf8',
  });
  assert.match(svg, /<svg [^>]*viewBox="0 0 100 100"/);
  assert.match(svg, /<polygon points="50,6 90,29 50,52 10,29"[^>]*#55d5ce[\s\S]+<polygon [^>]*#5641be/);
  assert.match(svg, /<circle cx="50" cy="29" r="7" fill="#ffffff"/);
});

test('a closed cubic silhouette uses the supplied handles, in order', () => {
  const svg = render({ shapes: [{ type: 'curve', points: [10,80, 10,10, 90,10, 90,80], fill: '#9900AA' }] });
  assert.match(svg, /d="M10 80 C10 10 90 10 90 80 Z"/);
});

test('reject unsafe paint, invalid coordinates, degenerate geometry and unbounded scenes', () => {
  for (const changes of [{fill:'red" onload="alert(1)'}, {type:'script'}, {points:[1,2,'4']},
    {points:[Infinity,2,4]}, {points:[30,50,0]}, {type:'polygon',points:[2,3,4,5,6]},
    {type:'polygon',points:[0,0,1,1,2,2]}, {type:'curve',points:[1,2,3,4,5,6]},
    {type:'rect',points:[10,10,100,40]}, {onclick:'alert(1)'}]) {
    assert.throws(() => render({shapes:[{...dot,...changes}]}), /shape 1/i);
  }
  for (const shapes of [[], Array(33).fill(dot)]) assert.throws(() => render({shapes}), /shapes/);
});

function offline(t, reply, metadata = { details: { format: 'gguf' } }) {
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const body = JSON.parse(request.body);
    if (url === 'http://127.0.0.1:11434/api/show') return Response.json(metadata);
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(body.messages.at(-1).content, 'a cyan dot');
    assert.equal(body.format.properties.shapes.type, 'array');
    return reply;
  });
}

test('offline Ollama protocol: convert a structured response into SVG', async t => {
  offline(t, Response.json({ done:true, message:{ content: JSON.stringify(scene) } }));
  const result = await generate('local:latest', 'a cyan dot');
  assert.deepEqual(result.scene, scene);
  assert.match(result.svg, /<circle cx="50" cy="50" r="10" fill="#02aabb"/);
});

test('do not transmit a brief to a cloud model or a cloud alias', async t => {
  offline(t, null, { details:{format:''} });
  await assert.rejects(generate('example:cloud', 'private'), /local GGUF/);
  await assert.rejects(generate('alias', 'private'), /local GGUF/);
  assert.equal(fetch.mock.calls.length, 1);
});

for (const [name, response, error] of [
  ['unavailable service', new Response('', {status:503}), /503/],
  ['truncated output', Response.json({done:true, done_reason:'length', message:{content:'{}'}}), /incomplete/],
  ['non-JSON output', Response.json({done:true, message:{content:'<svg/>'}}), /JSON/],
  ['invalid design', Response.json({done:true, message:{content:'{"shapes":[]}'}}), /shapes/],
]) test(name, async t => {
  offline(t, response);
  await assert.rejects(generate('local', 'a cyan dot'), error);
});
