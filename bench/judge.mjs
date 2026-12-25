// Scores result files with the judge, which is right about 75% of the time. Trust averages over many drawings, not single scores.
import { readFile, writeFile } from 'node:fs/promises';
import { judge } from '../judge.mjs';

const [mode, ...files] = process.argv.slice(2);
if (!(mode === 'score' && files.length) && !(mode === 'agree' && files.length === 1)) {
  console.error('usage: node bench/judge.mjs score FILE.jsonl... | agree FILE.jsonl');
  process.exit(2);
}
const load = async file => (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const scoresOf = file => file.replace(/\.jsonl$/, '') + '.scores.json';
const mean = numbers => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;

const scoreRow = ({brief, scene, error}) => scene ? judge(brief, scene) : {score: 1, weighted: 1, reason: error, invalid: true};

// 95% interval for the mean difference, resampling briefs because drawings of one brief are alike.
function interval(differences) {
  const means = Array.from({length: 5000}, () => mean(differences.map(() => differences[Math.floor(Math.random() * differences.length)])));
  means.sort((a, b) => a - b);
  return [means[125], means[4874]];
}

if (mode === 'score') {
  const byBrief = [];
  for (const file of files) {
    const scores = [];
    for (const row of await load(file)) scores.push({brief: row.brief, repeat: row.repeat, ...await scoreRow(row)});
    await writeFile(scoresOf(file), JSON.stringify(scores, null, 1));
    const good = scores.filter(({score}) => score >= 4).length;
    console.log(`${file}: mean ${mean(scores.map(s => s.score)).toFixed(2)}, scored 4 or 5: ${good}/${scores.length}, invalid: ${scores.filter(s => s.invalid).length}`);
    for (const {brief, repeat, score, reason} of scores.filter(s => s.score <= 3).sort((a, b) => a.score - b.score).slice(0, 5)) {
      console.log(`  ${score} ${brief.slice(0, 50)} #${repeat}: ${reason.replace(/\s+/g, ' ').slice(0, 160)}`);
    }
    byBrief.push(Map.groupBy(scores, s => s.brief));
  }
  for (let i = 1; i < files.length; i++) {
    const differences = [...byBrief[0]].filter(([brief]) => byBrief[i].has(brief))
      .map(([brief, first]) => mean(byBrief[i].get(brief).map(s => s.score)) - mean(first.map(s => s.score)));
    if (!differences.length) continue;
    const [low, high] = interval(differences);
    console.log(`${files[i]} against ${files[0]}: ${mean(differences).toFixed(2)} (95% interval ${low.toFixed(2)} to ${high.toFixed(2)}, ${differences.length} briefs)`);
  }
} else {
  const [file] = files;
  const key = ({brief, repeat}) => JSON.stringify([brief, repeat]);
  const scores = new Map(JSON.parse(await readFile(scoresOf(file), 'utf8')).map(row => [key(row), row]));
  const ratings = (await load('bench-results/ratings.jsonl')).filter(row => row.mode === 'grade' && row.file === file);
  const rated = ratings.filter(({session}) => session === ratings.at(-1).session).map(row => ({...row, ...scores.get(key(row))}));
  if (!rated.length) throw new Error(`No grades for ${file}. Run: node bench/rate.mjs grade ${file}`);
  let pairs = 0, agreed = 0;
  for (const [i, a] of rated.entries()) {
    for (const b of rated.slice(i + 1)) {
      if (a.grade === b.grade) continue;
      pairs++;
      if (a.score === b.score) agreed += 0.5; // no better than a guess
      else if ((a.grade > b.grade) === (a.score > b.score)) agreed++;
    }
  }
  console.log(`${rated.length} drawings. Your mean ${mean(rated.map(r => r.grade)).toFixed(2)}, the judge's ${mean(rated.map(r => r.score)).toFixed(2)}, typical gap ${mean(rated.map(r => Math.abs(r.grade - r.score))).toFixed(2)}.`);
  console.log(pairs ? `Same order in ${Math.round(100 * agreed / pairs)}% of ${pairs} pairs you graded differently (50% is chance).` : 'You gave every drawing the same grade, so the order cannot be compared.');
}
