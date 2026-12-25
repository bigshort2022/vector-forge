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

const usage = {completion_tokens: 9};
const answer = (content, finish_reason = 'stop') => ({choices: [{message: {content}, finish_reason}], usage});
const good = answer(JSON.stringify(sceneOf('#112233')));
const outOfMemory = {error: {message: 'out of memory'}};
const drawArgs = ['--model', 'm', '--set', 'holdout', '--out', 'out.jsonl'];
// Gives these replies in order, then good ones, so carrying on after a failure would add rows.
const serve = (...replies) => `const replies = ${JSON.stringify(replies)};
  globalThis.fetch = async url => Response.json(url.endsWith('/models') ? {data: [{id: 'm'}]} : replies.shift() ?? ${JSON.stringify(good)});`;

test('draw records failed designs, but stops at the first server failure without a row', t => {
  const {run, rows} = sandbox(t);
  const preload = serve(good, answer('{"sha', 'length'), answer('{"shapes":[]}'), outOfMemory);
  const {status, stderr} = run('draw.mjs', drawArgs, {preload});
  assert.equal(status, 1);
  assert.match(stderr, /out of memory\nKept 3 rows in out\.jsonl\. Use a new --out/);
  assert.deepEqual(rows('out.jsonl').map(({scene, error, usage, text}) => ({scene, error, usage, text})), [
    {scene: sceneOf('#112233'), error: undefined, usage, text: undefined},
    {scene: undefined, error: 'oMLX returned an incomplete design. Try a simpler brief.', usage, text: '{"sha'},
    {scene: undefined, error: 'Expected an object containing only shapes (1–32)', usage, text: '{"shapes":[]}'},
  ]);
});

test('draw leaves no file when it stops before the first row', t => {
  const {run, exists} = sandbox(t);
  const {status, stderr} = run('draw.mjs', drawArgs, {preload: serve(outOfMemory)});
  assert.equal(status, 1);
  assert.match(stderr, /out of memory/);
  assert.doesNotMatch(stderr, /Kept/);
  assert(!exists('out.jsonl'));
});

test('draw rejects invalid numbers before the file is created', t => {
  const {run, exists} = sandbox(t);
  for (const option of [
    ...['0', '-1', '1.5', 'two', ''].map(value => `--repeat=${value}`),
    ...['0,3', '-1', 'warm', ''].map(value => `--temperature=${value}`),
    ...['2k', '-1', '1.5', ''].map(value => `--budget=${value}`),
    ...['1', '5', 'two', ''].map(value => `--best=${value}`),
  ]) {
    const {status, stderr} = run('draw.mjs', [...drawArgs, option], {preload: serve()});
    assert.equal(status, 2, option);
    assert.match(stderr, /^usage:/);
    assert(!exists('out.jsonl'));
  }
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
  const saved = rows('bench-results/ratings.jsonl');
  const [{session}] = saved;
  assert(Date.parse(session));
  assert.deepEqual(saved, [
    {mode: 'pairs', session, files, brief: 'four', winner: 'b.jsonl', invalid: true},
    {mode: 'pairs', session, files, brief: 'five', winner: 'tie', invalid: true},
    ...winners.map((winner, i) => ({mode: 'pairs', session, files, brief: shown[i].brief, winner})),
  ]);
  const count = file => winners.filter(winner => winner === file).length;
  assert.match(stdout, new RegExp(`'a.jsonl': ${count('a.jsonl')}, 'b.jsonl': ${count('b.jsonl') + 1}, tie: 2 `));
});

test('judge shows each valid drawing with its brief, and scores invalid ones 1 without asking', t => {
  const {run, rows} = sandbox(t, {
    'a.jsonl': [drawn('one', colorA), invalid('two')],
    'b.jsonl': [drawn('one', colorB), drawn('two', colorB)],
  });
  const preload = `import {appendFileSync} from 'node:fs';
    const scores = [2, 5, 4];
    globalThis.fetch = async (url, {body}) => {
      const [image, text] = JSON.parse(body).messages[1].content;
      const png = Buffer.from(image.image_url.url.replace('data:image/png;base64,', ''), 'base64');
      appendFileSync('asked.jsonl', JSON.stringify([png.toString('latin1', 1, 4), text.text.match(/Description: (.*)/)[1]]) + '\\n');
      return Response.json({choices: [{message: {content: '<think>ok</think>\\n<score>' + scores.shift() + '</score>'}}]});
    };`;
  const {status, stdout, stderr} = run('judge.mjs', ['score', 'a.jsonl', 'b.jsonl'], {preload});
  assert.equal(status, 0, stderr);
  assert.deepEqual(rows('asked.jsonl'), [['PNG', 'one'], ['PNG', 'one'], ['PNG', 'two']]);
  assert.match(stdout, /a\.jsonl: mean 1\.50, scored 4 or 5: 0\/2, invalid: 1/);
  assert.match(stdout, /b\.jsonl: mean 4\.50, scored 4 or 5: 2\/2, invalid: 0/);
  assert.match(stdout, /b\.jsonl against a\.jsonl: 3\.00 \(95% interval 3\.00 to 3\.00, 2 briefs\)/);
});

test('judge stops when the model gives no score from 1 to 5', t => {
  const {run, exists} = sandbox(t, {'a.jsonl': [drawn('one', colorA)]});
  for (const content of ['Looks good', '<score>7</score>', '']) {
    const {status, stderr} = run('judge.mjs', ['score', 'a.jsonl'], {
      preload: `globalThis.fetch = async () => Response.json(${JSON.stringify(answer(content))});`,
    });
    assert.equal(status, 1);
    assert.match(stderr, /gave no score for "one"/);
    assert(!exists('a.scores.json'));
  }
});

test('agree compares the judge with the latest grades of that file', t => {
  const grade = (brief, grade, session = 'new', file = 'a.jsonl') => ({mode: 'grade', session, file, brief, repeat: 1, grade});
  const {run} = sandbox(t, {
    'a.scores.json': [[['one', 5], ['two', 3], ['three', 3], ['four', 4]].map(([brief, score]) => ({brief, repeat: 1, score}))],
    'ratings.jsonl': [grade('one', 1, 'old'), grade('one', 5), grade('two', 4), grade('three', 1), grade('four', 1), grade('one', 1, 'new', 'b.jsonl')],
  });
  const {status, stdout, stderr} = run('judge.mjs', ['agree', 'a.jsonl'], {preload: `import {mkdirSync, renameSync} from 'node:fs';
    mkdirSync('bench-results'); renameSync('ratings.jsonl', 'bench-results/ratings.jsonl');`});
  assert.equal(status, 0, stderr);
  assert.match(stdout, /4 drawings\. Your mean 2\.75, the judge's 3\.75, typical gap 1\.50/);
  assert.match(stdout, /Same order in 70% of 5 pairs/); // one-two, one-three, one-four agree; two-three ties; two-four is reversed
});

test('grade saves each answer as it is given and names it in the summary', t => {
  const colors = {[colorA]: 1, [colorB]: 2};
  const {run, rows, page} = sandbox(t, {'a.jsonl': [drawn('one', colorA), drawn('one', colorB, 2), invalid('two')]});
  const expected = (session, grades) => page().slice(0, grades.length)
    .map(({brief, fills: [fill]}, i) => ({mode: 'grade', session, file: 'a.jsonl', brief, repeat: colors[fill], grade: grades[i]}));

  const early = run('rate.mjs', ['grade', 'a.jsonl'], {input: '3\n'});
  assert.equal(early.status, 1);
  assert.match(early.stderr, /Input ended before every drawing was rated/);
  const first = rows('bench-results/ratings.jsonl');
  assert.deepEqual(first, expected(first[0].session, [3]));

  const {status, stdout, stderr} = run('rate.mjs', ['grade', 'a.jsonl'], {input: '5\n2\n'});
  assert.equal(status, 0, stderr);
  const saved = rows('bench-results/ratings.jsonl');
  const {session} = saved[1];
  assert.notEqual(session, first[0].session);
  const second = expected(session, [5, 2]);
  assert.deepEqual(saved, [...first, ...second]);
  assert.match(stdout, /drawings: 3,\s+invalid: 1,\s+good: 1,/);
  for (const {brief, repeat, grade} of second) assert(stdout.includes(`{ brief: '${brief}', repeat: ${repeat}, grade: ${grade} }`), stdout);
});
