// Scores a drawing from 1 to 5 for how well it matches its brief, with a local vision model in oMLX.
// The prompts are from SVG-Score (arXiv:2609.03806, appendix B.3), where this model ordered about 75% of pairs as people did.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DesignError, omlxCall } from './backends.mjs';
import { render } from './vector.mjs';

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

// macOS converts the SVG. The white background matters: transparent pixels can reach the model as black.
async function png(scene) {
  const dir = await mkdtemp(join(tmpdir(), 'forge-judge-'));
  try {
    const [svg, image] = [join(dir, 'drawing.svg'), join(dir, 'drawing.png')];
    // sips misreads sizes in percent, so the background needs the numbers.
    await writeFile(svg, render(scene).replace(/<svg[^>]*viewBox="0 0 (\d+) (\d+)"[^>]*>/, (tag, width, height) => `${tag}<rect width="${width}" height="${height}" fill="#ffffff"/>`));
    await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'png', svg, '--out', image]);
    return await readFile(image, 'base64');
  } finally {
    await rm(dir, {recursive: true});
  }
}

// Most good drawings score 5. The average over the digits the judge considered separates a sure 5 from a doubtful one.
function weighted(tokens = [], score) {
  const digit = token => /^\s*[1-5]\s*$/.test(token);
  const options = tokens.findLast(({token}) => digit(token))?.top_logprobs?.filter(({token}) => digit(token)) ?? [];
  let total = 0, sum = 0;
  for (const {token, logprob} of options) {
    const probability = Math.exp(logprob);
    total += probability;
    sum += probability * Number(token);
  }
  return total ? sum / total : score;
}

export async function judge(brief, scene, {signal} = {}) {
  const result = await omlxCall('chat/completions', {
    model, stream: false, temperature: 0, max_tokens: 1000, logprobs: true, top_logprobs: 20,
    messages: [
      {role: 'system', content: system},
      {role: 'user', content: [
        {type: 'image_url', image_url: {url: `data:image/png;base64,${await png(scene)}`}},
        {type: 'text', text: question(brief)},
      ]},
    ],
  }, {signal});
  const {message, logprobs} = result.choices?.[0] ?? {};
  const text = message?.content ?? '';
  const score = Number(text.match(/<score>\s*([1-5])\s*<\/score>/)?.[1]);
  if (!score) throw new DesignError(`The judge gave no score for "${brief}": ${text.slice(0, 200)}`, {usage: result.usage, text});
  const reason = message.reasoning_content || text.replace(/<score>[^]*/, '').replace(/<\/?think>/g, '');
  return {score, weighted: weighted(logprobs?.content, score), reason: reason.trim()};
}
