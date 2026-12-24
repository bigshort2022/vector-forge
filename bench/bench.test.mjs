import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const jsonl = rows => rows.map(row => JSON.stringify(row) + '\n').join('');
const sceneOf = fill => ({shapes: [{type: 'circle', points: [50, 50, 10], fill}]});

// Runs a bench script in its own temporary folder.
function sandbox(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'forge-bench-'));
  t.after(() => rmSync(dir, {recursive: true}));
  for (const [name, rows] of Object.entries(files)) writeFileSync(join(dir, name), jsonl(rows));
  return {
    run: (script, args, {input = '', preload = ''} = {}) => spawnSync(process.execPath, [
      '--import', `data:text/javascript,${encodeURIComponent(preload)}`, join(import.meta.dirname, script), ...args,
    ], {cwd: dir, input, encoding: 'utf8', timeout: 60_000, env: {...process.env, OMLX_API_KEY: 'test-key'}}),
    exists: name => existsSync(join(dir, name)),
    rows: name => readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
    // The drawings on the rating page, in the order asked: a brief and the colour of each side.
    page: () => readFileSync(join(dir, 'bench-results/rate.html'), 'utf8').split('<h2>').slice(1)
      .map(part => ({brief: part.match(/^\d+\. (.*?)<\/h2>/)[1], fills: [...part.matchAll(/fill="(#\w+)"/g)].map(match => match[1])})),
  };
}

test('draw records failed designs, but stops at the first server failure without a row', t => {
  const {run, rows} = sandbox(t);
  const usage = {completion_tokens: 9};
  const answer = (content, finish_reason = 'stop') => ({choices: [{message: {content}, finish_reason}], usage});
  const good = JSON.stringify(sceneOf('#112233'));
  const replies = [answer(good), answer('{"sha', 'length'), answer('{"shapes":[]}'), {error: {message: 'out of memory'}}];
  // Later requests would succeed, so carrying on after the failure would add rows.
  const preload = `const replies = ${JSON.stringify(replies)};
    globalThis.fetch = async url => Response.json(url.endsWith('/models') ? {data: [{id: 'm'}]} : replies.shift() ?? ${JSON.stringify(answer(good))});`;
  const {status, stderr} = run('draw.mjs', ['--model', 'm', '--set', 'holdout', '--out', 'out.jsonl'], {preload});
  assert.equal(status, 1);
  assert.match(stderr, /out of memory/);
  assert.deepEqual(rows('out.jsonl').map(({scene, error, usage, text}) => ({scene, error, usage, text})), [
    {scene: sceneOf('#112233'), error: undefined, usage, text: undefined},
    {scene: undefined, error: 'oMLX returned an incomplete design. Try a simpler brief.', usage, text: '{"sha'},
    {scene: undefined, error: 'Expected an object containing only shapes (1–32)', usage, text: '{"shapes":[]}'},
  ]);
});

const [colorA, colorB] = ['#aaaaaa', '#bbbbbb'];
const drawn = (brief, fill, repeat = 1) => ({brief, repeat, scene: sceneOf(fill)});
const invalid = (brief, repeat = 1) => ({brief, repeat, error: 'invalid'});

test('pairs stops if either file lacks a first run that the other has', t => {
  const {run, exists} = sandbox(t, {
    'long.jsonl': [drawn('one', colorA), drawn('two', colorA)],
    'short.jsonl': [drawn('one', colorB), drawn('two', colorB, 2)],
  });
  for (const files of [['long.jsonl', 'short.jsonl'], ['short.jsonl', 'long.jsonl']]) {
    const {status, stderr} = run('rate.mjs', ['pairs', ...files], {input: 'l\nl\n'});
    assert.equal(status, 1);
    assert.match(stderr, /short\.jsonl has no first run for: two/);
    assert(!exists('bench-results/ratings.jsonl'));
  }
});

test('pairs saves every result, including the automatic ones', t => {
  const files = ['a.jsonl', 'b.jsonl'];
  const {run, rows, page} = sandbox(t, {
    'a.jsonl': [drawn('one', colorA), drawn('two', colorA), drawn('three', colorA), invalid('four'), invalid('five'), drawn('one', colorA, 2)],
    'b.jsonl': [drawn('one', colorB), drawn('two', colorB), drawn('three', colorB), drawn('four', colorB), invalid('five')],
  });
  const {status, stdout, stderr} = run('rate.mjs', ['pairs', ...files], {input: 'l\nr\nt\n'});
  assert.equal(status, 0, stderr);
  const shown = page();
  const fileOf = {[colorA]: 'a.jsonl', [colorB]: 'b.jsonl'};
  const winners = [fileOf[shown[0].fills[0]], fileOf[shown[1].fills[1]], 'tie'];
  assert.deepEqual(rows('bench-results/ratings.jsonl'), [
    {mode: 'pairs', files, brief: 'four', winner: 'b.jsonl', invalid: true},
    {mode: 'pairs', files, brief: 'five', winner: 'tie', invalid: true},
    ...winners.map((winner, i) => ({mode: 'pairs', files, brief: shown[i].brief, winner})),
  ]);
  const count = file => winners.filter(winner => winner === file).length;
  assert.match(stdout, new RegExp(`'a.jsonl': ${count('a.jsonl')}, 'b.jsonl': ${count('b.jsonl') + 1}, tie: 2 `));
});

test('grade saves each answer as it is given and names it in the summary', t => {
  const colors = {[colorA]: 1, [colorB]: 2};
  const {run, rows, page} = sandbox(t, {'a.jsonl': [drawn('one', colorA), drawn('one', colorB, 2), invalid('two')]});
  const expected = grades => page().slice(0, grades.length)
    .map(({brief, fills: [fill]}, i) => ({mode: 'grade', file: 'a.jsonl', brief, repeat: colors[fill], grade: grades[i]}));

  assert.equal(run('rate.mjs', ['grade', 'a.jsonl'], {input: '3\n'}).status, 1); // input ends early
  const first = expected([3]);
  assert.deepEqual(rows('bench-results/ratings.jsonl'), first);

  const {status, stdout, stderr} = run('rate.mjs', ['grade', 'a.jsonl'], {input: '5\n2\n'});
  assert.equal(status, 0, stderr);
  const second = expected([5, 2]);
  assert.deepEqual(rows('bench-results/ratings.jsonl'), [...first, ...second]);
  assert.match(stdout, /drawings: 3,\s+invalid: 1,\s+good: 1,/);
  for (const {brief, repeat, grade} of second) assert(stdout.includes(`{ brief: '${brief}', repeat: ${repeat}, grade: ${grade} }`), stdout);
});
