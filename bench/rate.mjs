// Blind ratings. "pairs A B" compares two result files brief by brief; "grade FILE" scores each drawing from 1 to 5.
// Each answer is appended to bench-results/ratings.jsonl as it is given.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { render } from '../vector.mjs';

const [mode, ...files] = process.argv.slice(2);
if (!(mode === 'pairs' && files.length === 2) && !(mode === 'grade' && files.length === 1)) {
  console.error('usage: node bench/rate.mjs pairs A.jsonl B.jsonl | grade FILE.jsonl');
  process.exit(2);
}
const load = async file => (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const shuffle = items => {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
};
const escape = text => text.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]);
const page = items => `<!doctype html><meta charset="utf-8"><title>Rate drawings</title>
<style>body{font:16px system-ui;margin:2rem;background:#f4f4f4}svg{width:320px;height:320px;background:#fff;margin:.5rem}</style>
${items.map((item, i) => `<h2>${i + 1}. ${escape(item.brief)}</h2>${item.scenes.map(render).join('')}`).join('\n')}`;

let items;
if (mode === 'pairs') {
  const [a, b] = (await Promise.all(files.map(load))).map(rows => rows.filter(row => row.repeat === 1));
  const partner = (row, rows, file) => {
    const found = rows.find(other => other.brief === row.brief);
    if (!found) throw new Error(`${file} has no first run for: ${row.brief}`);
    return found;
  };
  for (const row of b) partner(row, a, files[0]);
  items = a.map(row => {
    const sides = shuffle([{file: files[0], scene: row.scene}, {file: files[1], scene: partner(row, b, files[1]).scene}]);
    return {brief: row.brief, files: sides.map(s => s.file), scenes: sides.map(s => s.scene)};
  });
} else {
  items = (await load(files[0])).map(row => ({brief: row.brief, repeat: row.repeat, scenes: [row.scene]}));
}
// An invalid drawing loses its pair, or gets no grade, without being shown.
const shown = shuffle(items.filter(item => item.scenes.every(Boolean)));
await mkdir('bench-results', {recursive: true});
await writeFile('bench-results/rate.html', page(shown));
console.log(`Open bench-results/rate.html (${shown.length} to rate).`);

const input = createInterface({input: process.stdin, output: process.stdout});
const lines = input[Symbol.asyncIterator]();
const ask = async (question, pattern) => {
  input.setPrompt(question); // so that editing a reply redraws the question
  for (;;) {
    if (!input.closed) input.prompt(); // piped replies can still be waiting after the input closes
    const {value, done} = await lines.next();
    if (done) throw new Error('Input ended before every drawing was rated.');
    if (pattern.test(value.trim())) return value.trim();
  }
};
const session = new Date().toISOString(); // tells repeated sessions apart
const save = row => appendFile('bench-results/ratings.jsonl', JSON.stringify({mode, session, ...row}) + '\n');
if (mode === 'pairs') {
  const wins = {[files[0]]: 0, [files[1]]: 0, tie: 0};
  const record = async (brief, winner, mark) => {
    wins[winner]++;
    await save({files, brief, winner, ...mark});
  };
  for (const item of items.filter(item => !item.scenes.every(Boolean))) {
    await record(item.brief, item.files[item.scenes.findIndex(Boolean)] ?? 'tie', {invalid: true});
  }
  for (const [i, item] of shown.entries()) {
    const reply = await ask(`${i + 1}. better: (l)eft, (r)ight or (t)ie? `, /^[lrt]$/);
    await record(item.brief, reply === 't' ? 'tie' : item.files[reply === 'l' ? 0 : 1]);
  }
  console.log(wins);
} else {
  const grades = [];
  for (const [i, {brief, repeat}] of shown.entries()) {
    const rated = {brief, repeat, grade: Number(await ask(`${i + 1}. score 1-5? `, /^[1-5]$/))};
    await save({file: files[0], ...rated});
    grades.push(rated);
  }
  console.log({drawings: items.length, invalid: items.length - shown.length, good: grades.filter(({grade}) => grade >= 4).length, grades});
}
input.close();
