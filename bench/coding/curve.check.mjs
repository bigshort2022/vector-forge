import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from './vector.mjs';
const draw = n => render({shapes: [{type: 'curve', points: Array(n).fill(20), fill: '#112233'}]});
test('curves need a start and whole cubic segments', () => {
  for (const n of [8, 14, 62]) draw(n);
  for (const n of [3, 5, 6, 7, 9, 10, 11, 13, 17, 64]) assert.throws(() => draw(n), /shape 1/i, String(n));
});
