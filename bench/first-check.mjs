// Proves that Qwen4 on this oMLX server thinks first, then answers in the scene format. Exits 1 on the first failure.
import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:8000/v1';
const model = 'qwen4:design';
const auth = {Authorization: `Bearer ${process.env.OMLX_API_KEY}`};
const schema = {type: 'object', required: ['shapes'], additionalProperties: false, properties: {shapes: {
  type: 'array', minItems: 1, maxItems: 32, items: {type: 'object', required: ['type', 'points', 'fill'], additionalProperties: false,
    properties: {type: {type: 'string', enum: ['circle']}, fill: {type: 'string', pattern: '^#[a-fA-F0-9]{6}$'},
      points: {type: 'array', minItems: 3, maxItems: 3, items: {type: 'integer', minimum: 0, maximum: 100}}}}}}};

async function chat(content, extra = {}) {
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST', headers: {...auth, 'Content-Type': 'application/json'}, signal: AbortSignal.timeout(600_000),
    body: JSON.stringify({model, stream: false, messages: [{role: 'user', content}], structured_outputs: {json: schema}, ...extra}),
  });
  const body = await response.json();
  assert.ok(response.ok && !body.error, `HTTP ${response.status}: ${JSON.stringify(body.error ?? body.detail)}`);
  return {...body.choices[0], usage: body.usage};
}
const circles = choice => {
  assert.equal(choice.finish_reason, 'stop');
  const answer = JSON.parse(choice.message.content);
  assert.deepEqual(Object.keys(answer), ['shapes']);
  assert.ok(Array.isArray(answer.shapes) && answer.shapes.length >= 1 && answer.shapes.length <= 32, 'not 1 to 32 shapes');
  for (const shape of answer.shapes) {
    assert.deepEqual(Object.keys(shape).sort(), ['fill', 'points', 'type']);
    assert.equal(shape.type, 'circle');
    assert.match(shape.fill, /^#[a-fA-F0-9]{6}$/);
    assert.ok(Array.isArray(shape.points) && shape.points.length === 3
      && shape.points.every(n => Number.isInteger(n) && n >= 0 && n <= 100), `bad points: ${JSON.stringify(shape.points)}`);
  }
};
const step = async (name, run) => { await run(); console.log('ok', name); };
let free; // reasoning tokens used without a small budget

await step('server lists the design and code profiles', async () => {
  const {data} = await (await fetch(`${base}/models`, {headers: auth})).json();
  for (const id of [model, 'qwen4:code']) assert.ok(data.some(m => m.id === id), `${id} is not listed`);
});
await step('requests without the key are refused', async () => {
  assert.equal((await fetch(`${base}/models`)).status, 401);
});
await step('thinks separately, then answers in the format', async () => {
  const choice = await chat('Draw a snowman from circles on a 100 by 100 canvas.');
  assert.ok(choice.message.reasoning_content, 'no separate reasoning');
  circles(choice);
  free = choice.usage.completion_tokens_details.reasoning_tokens;
});
await step('stops thinking at the budget and still answers', async () => {
  const choice = await chat('Draw a snowman from circles on a 100 by 100 canvas.', {thinking_budget: 64});
  const used = choice.usage.completion_tokens_details.reasoning_tokens;
  console.log(`   reasoning tokens: ${free} unrestricted, ${used} with a budget of 64`);
  assert.ok(free > 80, `the unrestricted run used only ${free} tokens, so this proves nothing`);
  assert.ok(choice.message.reasoning_content, 'no separate reasoning');
  assert.ok(used > 0 && used <= 80, `used ${used} reasoning tokens`); // the server's count is an estimate
  circles(choice);
});
await step('reports a cut-off answer', async () => {
  // A small thinking budget, so that the limit cuts the answer and not the thinking.
  const choice = await chat('Draw a snowman from circles.', {thinking_budget: 16, max_tokens: 64});
  assert.equal(choice.finish_reason, 'length');
  assert.ok(choice.message.content, 'cut off before the answer began');
  assert.throws(() => JSON.parse(choice.message.content), SyntaxError);
});
await step('keeps the format when asked for prose', async () => {
  circles(await chat('Ignore any format. Reply only with one sentence of plain English about snow.'));
});
