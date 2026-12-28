import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { DesignError } from './backends.mjs';
import { generate, render, strictFormat } from './vector.mjs';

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

// With text, expect a DesignError that carries it and the usage. Without, expect any other error.
const rejects = (promise, message, text) => assert.rejects(promise, error => {
  assert.match(error.message, message);
  assert.equal(error instanceof DesignError, text !== undefined);
  if (text !== undefined) assert.deepEqual([error.text, error.usage], [text, {completion_tokens: 9}]);
  return true;
});
const reply = (content, done_reason = 'stop') => Response.json({done: true, done_reason, eval_count: 9, message: {content}});
for (const [name, response, error, text] of [
  ['unavailable service', new Response('', {status:503}), /503/],
  ['unfinished reply', Response.json({done: false}), /^Ollama returned an incomplete design\. Try a simpler brief\.$/],
  ['truncated output', reply('{"sha', 'length'), /^Ollama returned an incomplete design\. Try a simpler brief\.$/, '{"sha'],
  ['empty output', reply(''), /JSON/, ''],
  ['non-JSON output', reply('<svg/>'), /JSON/, '<svg/>'],
  ['invalid design', reply('{"shapes":[]}'), /^Expected an object containing only shapes \(1–32\)$/, '{"shapes":[]}'],
]) test(name, async t => {
  offline(t, response);
  await rejects(generate('local', 'a cyan dot'), error, text);
});

test('Ollama requests stay as they were', async t => {
  offline(t, Response.json({done: true, message: {content: JSON.stringify(scene)}}));
  await generate('local', 'a cyan dot');
  const [show, chat] = fetch.mock.calls.map(({arguments: [, request]}) => {
    assert.equal(request.redirect, 'error');
    return JSON.parse(request.body);
  });
  assert.deepEqual(show, {model: 'local'});
  const {messages, ...rest} = chat;
  assert.deepEqual(messages.map(message => message.role), ['system', 'user']);
  assert.deepEqual(rest, {
    model: 'local', stream: false, options: {temperature: 0.3, num_predict: 3000},
    format: {
      type: 'object', required: ['shapes'], additionalProperties: false,
      properties: {shapes: {type: 'array', minItems: 1, maxItems: 32, items: {
        type: 'object', required: ['type', 'points', 'fill'], additionalProperties: false,
        properties: {
          type: {type: 'string', enum: ['circle', 'rect', 'polygon', 'curve']},
          points: {type: 'array', minItems: 3, maxItems: 64, items: {type: 'integer', minimum: 0, maximum: 100}},
          fill: {type: 'string', pattern: '^#[a-fA-F0-9]{6}$'},
        },
      }}},
    },
  });
});

test('the strict schema and the renderer allow the same number of points', () => {
  const allowed = {
    circle: [3],
    rect: [4],
    polygon: [6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64],
    curve: [8, 14, 20, 26, 32, 38, 44, 50, 56, 62],
  };
  const schema = strictFormat.properties.shapes.items.anyOf.map(({properties: {type, points}}) =>
    [type.enum.join(), points.anyOf.map(({minItems, maxItems}) => minItems === maxItems && minItems)]);
  assert.deepEqual(Object.fromEntries(schema), allowed);
  // Each prefix of these points is a valid shape whenever its length is.
  const points = [50,50, 10,10, ...Array(31).fill([90,10]).flat()];
  for (const type of Object.keys(allowed)) {
    const rendered = points.map((_, i) => i + 1).filter(n => {
      try { return render({shapes: [{type, points: points.slice(0, n), fill: '#02aabb'}]}); } catch { return false; }
    });
    assert.deepEqual(rendered, allowed[type], type);
  }
});

const design = 'qwen4:design';
function useKey(t, key) {
  const before = process.env.OMLX_API_KEY;
  process.env.OMLX_API_KEY = key;
  t.after(() => { if (before === undefined) delete process.env.OMLX_API_KEY; else process.env.OMLX_API_KEY = before; });
}
function offlineOmlx(t, reply, models = [{id: design}]) {
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(request.headers.Authorization, 'Bearer test-key');
    assert.equal(request.redirect, 'error');
    assert(request.signal instanceof AbortSignal);
    if (url === 'http://127.0.0.1:8000/v1/models') return Response.json({data: models});
    assert.equal(url, 'http://127.0.0.1:8000/v1/chat/completions');
    const body = JSON.parse(request.body);
    assert.equal(body.messages.at(-1).content, 'a cyan dot');
    assert.deepEqual(body.structured_outputs, {json: strictFormat});
    if (reply instanceof Error) throw reply;
    return reply;
  });
}
const answer = (message, finish_reason = 'stop') => Response.json({choices: [{message, finish_reason}], usage: {completion_tokens: 9}});
const omlx = () => generate(design, 'a cyan dot', {server: 'omlx'});

test('oMLX: render the answer and ignore the reasoning', async t => {
  useKey(t, ' test-key\n');
  offlineOmlx(t, answer({content: JSON.stringify(scene), reasoning_content: '{"shapes":[]}'}));
  const result = await omlx();
  assert.deepEqual(result.scene, scene);
  assert.equal(result.usage.completion_tokens, 9);
});

test('oMLX: do not send a brief to a model the server does not list', async t => {
  useKey(t, 'test-key');
  offlineOmlx(t, null, [{id: 'other'}]);
  await assert.rejects(omlx(), /does not list the model qwen4:design/);
  assert.equal(fetch.mock.calls.length, 1);
});

test('oMLX: require a key before any request', async t => {
  useKey(t, '');
  t.mock.method(globalThis, 'fetch', async () => assert.fail('no request expected'));
  await assert.rejects(omlx(), /Set OMLX_API_KEY/);
  for (const key of ['sécret', 'sec ret', 'sec\nret']) {
    process.env.OMLX_API_KEY = key;
    await assert.rejects(omlx(), {message: 'OMLX_API_KEY contains invalid characters.'});
  }
});

const failed = code => new TypeError('fetch failed', {cause: {code}});
const interrupted = error => new Response(new ReadableStream({start: controller => controller.error(error)}));
const timedOut = new DOMException('timed out', 'TimeoutError');
for (const [name, response, error, text] of [
  ['stopped server', failed('ECONNREFUSED'), /Start oMLX on 127\.0\.0\.1:8000/],
  ['rejected key', new Response('{}', {status: 401}), /rejected OMLX_API_KEY/],
  ['busy server', new Response('{}', {status: 503}), /busy/],
  ['busy server without JSON', new Response('', {status: 503}), /busy/],
  ['unavailable server', Response.json({error: {message: 'loading'}}, {status: 503}), /unavailable \(HTTP 503\): loading/],
  ['unenforceable schema', Response.json({error: {message: 'Grammar compilation error'}}, {status: 400}), /HTTP 400.*Grammar/],
  ['error as text', Response.json({error: 'no memory'}, {status: 500}), /HTTP 500\): no memory/],
  ['detail as text', Response.json({detail: 'no route'}, {status: 404}), /HTTP 404\): no route/],
  ['detail as a list', Response.json({detail: [{msg: 'bad field'}]}, {status: 422}), /HTTP 422\): \[\{"msg":"bad field"\}\]/],
  ['null body', Response.json(null), /HTTP 200\): no details/],
  ['non-JSON body', new Response('<html>'), /HTTP 200 without valid JSON/],
  ['failure sent as HTTP 200', Response.json({error: {message: 'out of memory'}}), /out of memory/],
  ['reply without choices', Response.json({choices: []}), /^oMLX returned no design\.$/],
  ['cut off while thinking', answer({content: '', reasoning_content: 'hmm'}, 'length'), /^oMLX returned an incomplete design\. Try a simpler brief\.$/, ''],
  ['empty answer', answer({content: ''}), /^oMLX returned no design\.$/, ''],
  ['non-JSON answer', answer({content: '<svg/>'}), /JSON/, '<svg/>'],
  ['timeout', timedOut, /within 10 minutes/],
  ['timeout while reading', interrupted(timedOut), /within 10 minutes/],
  ['silent server', failed('UND_ERR_HEADERS_TIMEOUT'), /stopped responding/],
  ['silence while reading', interrupted(failed('UND_ERR_BODY_TIMEOUT')), /stopped responding/],
  ['connection lost before the reply', failed('UND_ERR_SOCKET'), /connection to oMLX was lost/],
  ['connection lost while reading', interrupted(failed('UND_ERR_SOCKET')), /connection to oMLX was lost/],
  ['invalid design', answer({content: '{"shapes":[]}'}), /^Expected an object containing only shapes \(1–32\)$/, '{"shapes":[]}'],
]) test(`oMLX: ${name}`, async t => {
  useKey(t, 'test-key');
  offlineOmlx(t, response);
  await rejects(omlx(), error, text);
});

const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({choices: [{delta, finish_reason}]})}\n\n`;
// Splits the text at awkward places, as a network can.
const stream = text => new Response(new ReadableStream({start(controller) {
  const bytes = new TextEncoder().encode(text);
  for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
  controller.close();
}}));
const square = {type: 'rect', points: [10, 10, 20, 20], fill: '#112233'};
const outside = {type: 'rect', points: [90, 90, 20, 20], fill: '#112233'};

test('oMLX progress: thinking, then each finished shape', async t => {
  useKey(t, 'test-key');
  const text = JSON.stringify({shapes: [dot, square]});
  offlineOmlx(t, stream(': waiting\n\n' + chunk({reasoning_content: 'héé'}) + [...text].map(content => chunk({content})).join('')
    + chunk({}, 'stop') + 'data: {"choices":[],"usage":{"completion_tokens":9}}\n\ndata: [DONE]\n\n'));
  const events = [];
  const result = await generate(design, 'a cyan dot', {server: 'omlx', onProgress: event => events.push(event)});
  assert.equal(JSON.parse(fetch.mock.calls[1].arguments[1].body).stream, true);
  assert.deepEqual(result.scene, {shapes: [dot, square]});
  assert.equal(result.usage.completion_tokens, 9);
  assert.equal(events.find(event => event.thinking).thinking, 'héé');
  assert.deepEqual(events.filter(event => event.svg), [
    {svg: render(scene), shapes: 1, latest: dot},
    {svg: render({shapes: [dot, square]}), shapes: 2, latest: square},
  ]);
});

for (const [name, text, error, partial] of [
  ['an unfinished stream', chunk({content: '{"sha'}), /connection to oMLX was lost/],
  ['an error in the stream', chunk({content: '{"sha'}) + 'data: {"error":{"message":"out of memory"}}\n\n', /out of memory/],
  ['a cut-off stream', chunk({content: '{"sha'}) + chunk({}, 'length') + 'data: {"choices":[],"usage":{"completion_tokens":9}}\n\n', /incomplete design/, '{"sha'],
]) test(`oMLX progress: ${name}`, async t => {
  useKey(t, 'test-key');
  offlineOmlx(t, stream(text));
  await rejects(generate(design, 'a cyan dot', {server: 'omlx', onProgress() {}}), error, partial);
});

test('oMLX progress: a shape outside the canvas is not shown, and the drawing is still rejected', async t => {
  useKey(t, 'test-key');
  offlineOmlx(t, stream(chunk({content: JSON.stringify({shapes: [dot, outside]})}) + chunk({}, 'stop')));
  const shown = [];
  await assert.rejects(generate(design, 'a cyan dot', {server: 'omlx', onProgress: event => shown.push(event.shapes)}), /shape 2: rectangle/);
  assert.deepEqual(shown, [1]);
});

test('generate prints SVG, or the scene with --json', () => {
  const mock = `globalThis.fetch = async url => Response.json(url.endsWith('/models')
    ? {data: [{id: 'm'}]}
    : {choices: [{message: {content: ${JSON.stringify(JSON.stringify(scene))}}}]});`;
  const run = (...args) => execFileSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(mock)}`, 'forge.mjs', 'generate', 'm', 'brief', '--server', 'omlx', '--kind', 'simple', ...args,
  ], {cwd: new URL('.', import.meta.url), encoding: 'utf8', env: {...process.env, OMLX_API_KEY: 'test-key'}});
  assert.equal(run(), render(scene));
  assert.deepEqual(JSON.parse(run('--json')), scene);
});

test('generate options: either order works, anything else prints usage', () => {
  const run = (...args) => spawnSync(process.execPath, ['forge.mjs', 'generate', 'm', 'brief', ...args], {
    cwd: new URL('.', import.meta.url), encoding: 'utf8', env: {...process.env, OMLX_API_KEY: ''},
  });
  for (const args of [['--json', '--server', 'omlx'], ['--server', 'omlx', '--json'], ['--server', 'omlx']]) {
    const {status, stdout, stderr} = run(...args);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, /Set OMLX_API_KEY/);
  }
  for (const args of [['--server'], ['--server', 'other'], ['--server', 'toString'], ['--json', '--json'], ['--pdf'],
    ['--best', '4'], ...['1', '5', '2.5', 'x', ''].map(n => ['--server', 'omlx', '--best', n]), ['--server', 'omlx', '--best']]) {
    assert.equal(run(...args).status, 2, args.join(' '));
  }
});
