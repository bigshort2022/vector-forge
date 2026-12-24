// Speed and prompt-cache tests for the oMLX server. Close other GPU work first.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { omlxCall } from '../backends.mjs';
import { messagesFor, strictFormat } from '../vector.mjs';

const [mode, label] = process.argv.slice(2);
if (!['decode', 'cache'].includes(mode) || !label) {
  console.error('usage: node bench/speed.mjs decode|cache LABEL');
  process.exit(2);
}
// About 18,000 tokens of real code from the pinned oMLX install.
const source = `${process.env.OMLX_FORGE_HOME ?? `${homedir()}/.omlx-forge`}/venv/lib/python3.12/site-packages/omlx/server.py`;
const code = (await readFile(source, 'utf8')).slice(0, 72_000);
const nonce = () => `Run ${crypto.randomUUID()}\n`; // first in the prompt, so no earlier run can be reused
const codeMessages = (id, question) => [{role: 'system', content: id + code}, {role: 'user', content: question}];
const median = numbers => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)];
const cached = usage => usage.prompt_tokens_details?.cached_tokens ?? 0;
await mkdir('bench-results', {recursive: true});
const save = row => appendFile('bench-results/speed.jsonl', JSON.stringify({label, mode, at: new Date().toISOString(), ...row}) + '\n');

if (mode === 'decode') {
  const workloads = {
    design: () => ({model: 'qwen4:design', messages: messagesFor('A lighthouse on a cliff at night with its beam shining over the sea'),
      structured_outputs: {json: strictFormat}}),
    code: () => ({model: 'qwen4:code', max_tokens: 512, messages: codeMessages(nonce(), 'Write a unit test for the first function in this file.')}),
  };
  for (const [workload, body] of Object.entries(workloads)) {
    const rates = [];
    for (let run = 0; run < 6; run++) {
      const {usage} = await omlxCall('chat/completions', {stream: false, ...body()});
      await save({workload, run, usage});
      if (run) rates.push(usage.generation_tokens_per_second); // run 0 is warm-up
    }
    console.log(`${label} ${workload}: median ${median(rates)} tok/s, range ${Math.min(...rates)}-${Math.max(...rates)}`);
  }
} else {
  const ratios = {repeat: [], question: []};
  for (let prompt = 0; prompt < 3; prompt++) {
    const id = nonce();
    const first = 'Summarise this file in one sentence.';
    const timed = async question => (await omlxCall('chat/completions',
      {stream: false, model: 'qwen4:code', max_tokens: 1, messages: codeMessages(id, question)})).usage;
    const cold = await timed(first);
    if (cached(cold)) throw new Error('The cold run reused cached tokens; the test is not valid.');
    const repeat = await timed(first);
    const question = await timed('Which function would you refactor first?');
    await save({prompt, cold, repeat, question});
    ratios.repeat.push(cold.time_to_first_token / repeat.time_to_first_token);
    ratios.question.push(cold.time_to_first_token / question.time_to_first_token);
    console.log(`cold ${cold.time_to_first_token}s, repeat ${repeat.time_to_first_token}s (${cached(repeat)} cached), new question ${question.time_to_first_token}s (${cached(question)} cached)`);
  }
  console.log(`${label}: identical prompt ${median(ratios.repeat).toFixed(1)}x sooner, new question ${median(ratios.question).toFixed(1)}x sooner`);
}
