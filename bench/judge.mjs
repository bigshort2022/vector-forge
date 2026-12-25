// Scores drawings from 1 to 5 for how well they match their brief, with a local vision model in oMLX.
// The prompts are from SVG-Score (arXiv:2609.03806, appendix B.3), where this model ordered about 75% of pairs as people did.
// So trust averages over many drawings, not single scores.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { omlxCall } from '../backends.mjs';
import { render } from '../vector.mjs';

const model = 'Qwen3-VL-8B-Instruct-4bit';
const system = 'You are a vision-language evaluator that thinks step-by-step. Always analyze the image first, then provide your predictions in the exact format requested.';
const question = brief => `You are a concise evaluator of text-to-SVG faithfulness. Judge how well a generated SVG image matches its textual description.
Task: Compare the generated image to the text description below.
Text Description: ${brief}
Evaluation Criteria:
- Main objects and their presence;
- Object attributes (shape, size, color);
- Spatial relations and layout;
- Counts and numbers;
- Overall semantic match.
Scoring Rubric (1–5):
- 5: Very strong match; main objects, layout, and key attributes align.
- 4: Good match; overall scene corresponds with only minor issues.
- 3: Partial match; several core elements align but some details are wrong.
- 2: Weak match; similar topic but multiple important errors.
- 1: Unrelated or minimal overlap.
Instructions: First, briefly analyze what you observe in the image and how it compares to the description. Then, provide your final score.
Format your response as:
<think>Your brief reasoning here</think>
<score>X</score>
where X is a number from 1 to 5.`;

const [mode, ...files] = process.argv.slice(2);
if (!(mode === 'score' && files.length) && !(mode === 'agree' && files.length === 1)) {
  console.error('usage: node bench/judge.mjs score FILE.jsonl... | agree FILE.jsonl');
  process.exit(2);
}
const load = async file => (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const scoresOf = file => file.replace(/\.jsonl$/, '') + '.scores.json';
const mean = numbers => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;

// macOS converts the SVG. The white background matters: transparent pixels can reach the model as black.
async function png(scene, dir) {
  const [svg, image] = [join(dir, 'drawing.svg'), join(dir, 'drawing.png')];
  await writeFile(svg, render(scene).replace(/<svg[^>]*>/, tag => `${tag}<rect width="100" height="100" fill="#ffffff"/>`));
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', svg, '--out', image], {stdio: 'pipe'});
  return readFile(image, 'base64');
}

async function judge({brief, scene, error}, dir) {
  if (!scene) return {score: 1, reason: error, invalid: true};
  const result = await omlxCall('chat/completions', {model, stream: false, temperature: 0, max_tokens: 1000, messages: [
    {role: 'system', content: system},
    {role: 'user', content: [
      {type: 'image_url', image_url: {url: `data:image/png;base64,${await png(scene, dir)}`}},
      {type: 'text', text: question(brief)},
    ]},
  ]});
  const {content = '', reasoning_content} = result.choices?.[0]?.message ?? {};
  const score = content.match(/<score>\s*([1-5])\s*<\/score>/)?.[1];
  if (!score) throw new Error(`The judge gave no score for "${brief}": ${content.slice(0, 200)}`);
  const reason = reasoning_content || content.replace(/<score>[^]*/, '').replace(/<\/?think>/g, '');
  return {score: Number(score), reason: reason.trim()};
}

// 95% interval for the mean difference, resampling briefs because drawings of one brief are alike.
function interval(differences) {
  const means = Array.from({length: 5000}, () => mean(differences.map(() => differences[Math.floor(Math.random() * differences.length)])));
  means.sort((a, b) => a - b);
  return [means[125], means[4874]];
}

if (mode === 'score') {
  const dir = await mkdtemp(join(tmpdir(), 'forge-judge-'));
  const byBrief = [];
  try {
    for (const file of files) {
      const scores = [];
      for (const row of await load(file)) scores.push({brief: row.brief, repeat: row.repeat, ...await judge(row, dir)});
      await writeFile(scoresOf(file), JSON.stringify(scores, null, 1));
      const good = scores.filter(({score}) => score >= 4).length;
      console.log(`${file}: mean ${mean(scores.map(s => s.score)).toFixed(2)}, scored 4 or 5: ${good}/${scores.length}, invalid: ${scores.filter(s => s.invalid).length}`);
      for (const {brief, repeat, score, reason} of scores.filter(s => s.score <= 3).sort((a, b) => a.score - b.score).slice(0, 5)) {
        console.log(`  ${score} ${brief.slice(0, 50)} #${repeat}: ${reason.replace(/\s+/g, ' ').slice(0, 160)}`);
      }
      byBrief.push(Map.groupBy(scores, s => s.brief));
    }
  } finally {
    await rm(dir, {recursive: true});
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
