import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { best } from './best.mjs';
import { studio } from './studio.mjs';

process.env.OMLX_API_KEY = 'test-key';
const drawing = size => ({shapes: [{type: 'circle', points: [50, 50, size], fill: '#112233'}]});
const streamed = (content, finish_reason = 'stop') => new Response(
  `data: ${JSON.stringify({choices: [{delta: {content}, finish_reason}]})}\n\ndata: [DONE]\n\n`);
// A judge's answer whose score token had these probabilities.
const scored = (score, odds = {[score]: 1}) => Response.json({choices: [{
  message: {content: `<think>Because.</think>\n<score>${score}</score>`},
  logprobs: {content: [{token: '4', top_logprobs: []}, {token: String(score), top_logprobs: Object.entries({...odds, x: 0.01})
    .map(([token, probability]) => ({token, logprob: Math.log(probability)}))}, {token: '</', top_logprobs: []}]},
}]});

// Replies to drawing requests and to judge requests, each in order. Which drawing is judged first varies.
function offline(t, drawings, scores) {
  const calls = {drawn: 0, judged: 0, messages: []};
  t.mock.method(globalThis, 'fetch', async (url, {body, signal}) => {
    if (url.endsWith('/models')) return Response.json({data: [{id: 'm'}, {id: 'qwen4:design'}]});
    const {logprobs: judging, messages} = JSON.parse(body);
    if (!judging) calls.messages.push(messages);
    const reply = judging ? scores[calls.judged++] : drawings[calls.drawn++];
    return typeof reply === 'function' ? reply(signal) : reply;
  });
  return calls;
}
const drawn = size => streamed(JSON.stringify(drawing(size)));

test('best keeps the version with the highest score, skipping invalid ones', async t => {
  offline(t, [drawn(10), streamed('{"shapes":[]}'), drawn(30)], [scored(2), scored(4)]);
  const events = [];
  const result = await best('m', 'dot', 3, {onEvent: event => events.push(event)});
  assert.deepEqual([result.score, result.reason], [4, 'Because.']);
  assert([0, 2].includes(result.winner));
  assert.deepEqual(result.scene, drawing([10, undefined, 30][result.winner]));
  assert.match(result.svg, new RegExp(`r="${result.scene.shapes[0].points[2]}"`));
  assert.match(events.find(event => event.error).error, /only shapes/);
  assert.equal(events.find(event => event.score === 4).version, result.winner);
  assert.deepEqual(events.at(-1), {winner: result.winner});
});

test('best separates equal scores by how sure the judge was', async t => {
  offline(t, [drawn(10), drawn(20), drawn(30)], [scored(5, {5: 0.6, 4: 0.4}), scored(5, {5: 0.9, 4: 0.1}), scored(5, {5: 0.8, 1: 0.2})]);
  const {winner, versions} = await best('m', 'dot', 3);
  const weights = versions.map(({weighted}) => Math.round(weighted * 10) / 10);
  assert.equal(weights[winner], 4.9);
  assert.deepEqual(weights.toSorted(), [4.2, 4.6, 4.9]);
});

test('best still returns a drawing when the judge gives no score', async t => {
  const silent = () => Response.json({choices: [{message: {content: 'Nice.'}}]});
  offline(t, [streamed('{'), drawn(20)], [silent()]);
  const {winner, scene, score} = await best('m', 'dot', 2);
  assert.deepEqual([winner, scene, score], [1, drawing(20), undefined]);
});

test('best fails when no version is valid', async t => {
  const calls = offline(t, [streamed('{'), streamed('{"shapes":[]}')], []);
  await assert.rejects(best('m', 'dot', 2), /None of the 2 versions was a valid drawing/);
  assert.equal(calls.judged, 0);
});

test('best ends the other versions when the server fails', async t => {
  let other;
  offline(t, [signal => new Promise((_, reject) => { other = signal; signal.onabort = () => reject(signal.reason); }),
    Response.json({error: {message: 'out of memory'}}, {status: 500})], []);
  await assert.rejects(best('m', 'dot', 2), /out of memory/);
  assert(other.aborted);
});

const send = (server, {path = '/draw', method = 'POST', headers = {}, body = ''} = {}) => new Promise((resolve, reject) => {
  const {port} = server.address();
  const request = httpRequest({port, host: '127.0.0.1', path, method, headers: {host: `127.0.0.1:${port}`, ...(method === 'POST' && {origin: `http://127.0.0.1:${port}`}), ...headers}},
    async response => {
      let text = '';
      for await (const part of response.setEncoding('utf8')) text += part;
      resolve({status: response.statusCode, text});
    });
  request.on('error', reject).end(body);
});
function temporary(t) {
  const folder = mkdtempSync(join(tmpdir(), 'forge-'));
  t.after(() => rmSync(folder, {recursive: true}));
  return folder;
}
async function open(t, folder = temporary(t)) {
  const server = await studio(0, folder);
  t.after(() => server.close());
  return server;
}
const post = async (server, path, body) => {
  const {status, text} = await send(server, {path, body: JSON.stringify(body)});
  return {status, events: text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))};
};
const get = async (server, path) => {
  const {status, text} = await send(server, {method: 'GET', path});
  return status === 200 ? JSON.parse(text) : status;
};

test('studio serves the page and streams a run', async t => {
  offline(t, [drawn(10), drawn(20)], [scored(3), scored(5)]);
  const server = await open(t);
  const page = await send(server, {method: 'GET', path: '/'});
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>Vector Forge/);
  const {status, text} = await send(server, {body: JSON.stringify({brief: 'dot', versions: 2})});
  assert.equal(status, 200);
  const events = text.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.at(-1), {winner: events.find(event => event.score === 5).version});
});

test('studio redraws a version with a change, keeping earlier changes', async t => {
  const calls = offline(t, [drawn(5), drawn(10), drawn(20), drawn(30)], [scored(5)]);
  const server = await open(t);
  const {id} = (await post(server, '/draw', {brief: 'dot', versions: 1})).events.find(event => event.done);
  const fix = async (number, change) => (await post(server, '/fix', {id, number, change})).events.at(-1);
  const first = await fix(1, 'make it bigger');
  assert.deepEqual([first.done, first.number, first.from, first.scene], [true, 2, 1, drawing(10)]);
  assert.match(first.svg, /r="10"/);
  assert.equal((await fix(2, 'make it red')).number, 3);
  const other = await fix(1, 'make it blue');
  assert.deepEqual([other.number, other.from], [4, 1]);
  const [, one, two, three] = calls.messages;
  assert.deepEqual(one.map(({role}) => role), ['system', 'user', 'assistant', 'user']);
  assert.deepEqual([one[1].content, JSON.parse(one[2].content)], ['dot', drawing(5)]);
  assert.match(one[3].content, /^Make this change to the drawing above: make it bigger\n/);
  assert.match(two[3].content, /keep them:\n- make it bigger\n\nMake this change to the drawing above: make it red\n/);
  assert.match(three[3].content, /^Make this change to the drawing above: make it blue\n/);
});

test('studio refuses to fix without a saved drawing and a change', async t => {
  const calls = offline(t, [drawn(5)], [scored(5)]);
  const server = await open(t);
  const {id} = (await post(server, '/draw', {brief: 'dot', versions: 1})).events.find(event => event.done);
  const good = {id, number: 1, change: 'bigger'};
  for (const bad of [{id: undefined}, {id: 'missing'}, {id: `../${id}`}, {number: 2}, {number: undefined}, {change: undefined}, {change: ' '}]) {
    assert.equal((await post(server, '/fix', {...good, ...bad})).status, 400, JSON.stringify(bad));
  }
  assert.equal((await send(server, {path: '/fix', headers: {origin: 'https://example.com'}, body: JSON.stringify(good)})).status, 403);
  assert.equal(calls.drawn, 1);
});

test('history survives a restart, newest first, with scores and fixes', async t => {
  offline(t, [drawn(5), drawn(6), drawn(7), drawn(8)], [scored(2), scored(4), scored(5)]);
  const folder = temporary(t);
  const before = await open(t, folder);
  const live = (await post(before, '/draw', {brief: 'first', versions: 2})).events;
  const {id} = live.find(event => event.done), {winner} = live.at(-1);
  await new Promise(resolve => setTimeout(resolve, 5)); // ids are ordered by the millisecond
  await post(before, '/draw', {brief: 'second', versions: 1});

  const after = await open(t, folder);
  const list = await get(after, '/history');
  assert.deepEqual(list.map(({brief}) => brief), ['second', 'first']);
  assert.equal(list[1].svg, live.find(event => event.done && event.version === winner).svg);
  await post(after, '/fix', {id, number: 1, change: 'bigger'});
  const saved = await get(after, `/history/${id}`);
  assert.deepEqual([saved.brief, saved.versions], ['first', 2]);
  assert.deepEqual(saved.events.slice(0, -1), live.filter(event => !event.thinking && !event.latest));
  assert.deepEqual([saved.events.at(-1).number, saved.events.at(-1).change], [3, 'bigger']);
  assert.match((await get(after, '/history'))[1].svg, /r="8"/);
});

test('history keeps the versions finished before a failure, and nothing when none is', async t => {
  let fail;
  offline(t, [drawn(5), () => new Promise(resolve => { fail = resolve; }), streamed('{')], [scored(5)]);
  const server = await open(t);
  const run = post(server, '/draw', {brief: 'dot', versions: 2});
  while (!(await get(server, '/history')).length) await new Promise(resolve => setTimeout(resolve, 5));
  fail(Response.json({error: {message: 'out of memory'}}, {status: 500}));
  assert.match((await run).events.at(-1).failure, /out of memory/);
  await post(server, '/draw', {brief: 'nothing', versions: 1});
  const list = await get(server, '/history');
  assert.deepEqual(list.map(({brief}) => brief), ['dot']);
  assert.equal((await get(server, `/history/${list[0].id}`)).events.length, 1);
});

test('history skips damaged files and lines, and can still be added to', async t => {
  offline(t, [drawn(5), drawn(9)], [scored(5)]);
  const folder = temporary(t);
  const server = await open(t, folder);
  const {id} = (await post(server, '/draw', {brief: 'dot', versions: 1})).events.find(event => event.done);
  writeFileSync(join(folder, 'broken.jsonl'), 'null\n{"bri');
  writeFileSync(join(folder, '.DS_Store'), 'x');
  appendFileSync(join(folder, readdirSync(folder).find(name => name.startsWith(id))), '\n{"done":true,"number":2,"from":1,"sce');
  assert.equal((await post(server, '/fix', {id, number: 1, change: 'bigger'})).events.at(-1).number, 2);
  assert.deepEqual((await get(server, '/history')).map(saved => saved.id), [id]);
  assert.equal((await get(server, `/history/${id}`)).events.at(-1).change, 'bigger');
  for (const path of ['/history/broken', '/history/missing', '/history/', '/history/..%2Fforge', `/history/../${id}`]) {
    assert.equal(await get(server, path), 404, path);
  }
  assert.equal((await send(server, {method: 'GET', path: '/history', headers: {host: 'example.com'}})).status, 403);
});

test('studio reports a failure in the stream', async t => {
  offline(t, [Response.json({error: {message: 'out of memory'}}, {status: 500})], []);
  const {text} = await send(await open(t), {body: JSON.stringify({brief: 'dot', versions: 1})});
  assert.match(JSON.parse(text.trim().split('\n').at(-1)).failure, /out of memory/);
});

test('studio refuses other websites and bad requests without drawing', async t => {
  const calls = offline(t, [], []);
  const server = await open(t);
  const body = JSON.stringify({brief: 'dot', versions: 2});
  for (const headers of [{origin: 'https://example.com'}, {origin: 'null'}, {host: 'example.com'}, {host: 'example.com', origin: 'http://example.com'}]) {
    assert.equal((await send(server, {headers, body})).status, 403, JSON.stringify(headers));
  }
  for (const bad of ['', '[]', 'null', '{"brief":" ","versions":2}', '{"brief":"dot","versions":5}', '{"brief":"dot","versions":"2"}']) {
    assert.equal((await send(server, {body: bad})).status, 400, bad);
  }
  assert.equal((await send(server, {body: JSON.stringify({brief: 'x'.repeat(20_000), versions: 2})})).status, 413);
  assert.equal((await send(server, {method: 'GET', path: '/api-key'})).status, 404);
  assert.equal(calls.drawn, 0);
});

test('studio says when it is already running', async t => {
  const server = await open(t);
  await assert.rejects(studio(server.address().port, temporary(t)), /may already be running: open http:\/\/127\.0\.0\.1:\d+\./);
});

test('closing the page stops the drawing', async t => {
  let stopped;
  const started = new Promise(resolve => offline(t, [signal => new Promise((_, reject) => {
    stopped = once(signal, 'abort');
    signal.addEventListener('abort', () => reject(signal.reason));
    resolve();
  })], []));
  const server = await open(t);
  const {port} = server.address();
  const request = httpRequest({port, host: '127.0.0.1', path: '/draw', method: 'POST', headers: {origin: `http://127.0.0.1:${port}`}}).on('error', () => {});
  request.end(JSON.stringify({brief: 'dot', versions: 1}));
  await started;
  request.destroy();
  await stopped;
});
