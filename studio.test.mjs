import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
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
async function open(t) {
  const server = await studio(0);
  t.after(() => server.close());
  return server;
}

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
  const calls = offline(t, [drawn(10), drawn(20)], []);
  const server = await open(t);
  const fix = async notes => {
    const {status, text} = await send(server, {path: '/fix', body: JSON.stringify({brief: 'dot', scene: drawing(5), notes})});
    assert.equal(status, 200);
    return JSON.parse(text.trim().split('\n').at(-1));
  };
  const first = await fix(['make it bigger']);
  assert.deepEqual([first.done, first.scene], [true, drawing(10)]);
  assert.match(first.svg, /r="10"/);
  await fix(['make it bigger', 'make it red']);
  const [one, two] = calls.messages;
  assert.deepEqual(one.map(({role}) => role), ['system', 'user', 'assistant', 'user']);
  assert.deepEqual([one[1].content, JSON.parse(one[2].content)], ['dot', drawing(5)]);
  assert.match(one[3].content, /^Make this change to the drawing above: make it bigger\n/);
  assert.match(two[3].content, /keep them:\n- make it bigger\n\nMake this change to the drawing above: make it red\n/);
  assert.equal(calls.judged, 0);
});

test('studio refuses to fix without a valid drawing and change', async t => {
  const calls = offline(t, [], []);
  const server = await open(t);
  const good = {brief: 'dot', scene: drawing(5), notes: ['bigger']};
  for (const bad of [{brief: ' '}, {scene: undefined}, {scene: {shapes: []}}, {scene: drawing(90)}, {notes: undefined}, {notes: []}, {notes: 'bigger'}, {notes: ['bigger', ' ']}]) {
    assert.equal((await send(server, {path: '/fix', body: JSON.stringify({...good, ...bad})})).status, 400, JSON.stringify(bad));
  }
  assert.equal((await send(server, {path: '/fix', headers: {origin: 'https://example.com'}, body: JSON.stringify(good)})).status, 403);
  assert.equal(calls.drawn, 0);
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
  await assert.rejects(studio(server.address().port), /may already be running: open http:\/\/127\.0\.0\.1:\d+\./);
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
