import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from './vector.mjs';
const good = {type: 'circle', points: [50, 50, 10], fill: '#112233'};
const message = shapes => { try { render({shapes}); } catch (error) { return error.message; } assert.fail('expected an error'); };
test('every invalid shape is named in order', () => {
  const text = message([{...good, fill: 'red'}, good, {...good, points: [1, 1, 50]}, {...good, type: 'star'}]);
  assert.match(text, /shape 1\b[^]*fill must be[^]*shape 3\b[^]*circle must fit[^]*shape 4\b[^]*expected type/i);
  assert.doesNotMatch(text, /shape 2\b/i);
});
test('one invalid shape keeps its message', () => {
  assert.equal(message([good, {...good, fill: 'red'}]), 'Invalid shape 2: fill must be #RRGGBB');
});
