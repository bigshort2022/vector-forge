import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from './vector.mjs';
const draw = points => render({shapes: [{type: 'ellipse', points, fill: '#112233'}]});
test('ellipse renders', () => {
  const tag = draw([50, 40, 30, 20]).match(/<ellipse [^>]*>/)?.[0] ?? '';
  for (const part of ['cx="50"', 'cy="40"', 'rx="30"', 'ry="20"', 'fill="#112233"']) assert.ok(tag.includes(part), part);
  draw([50, 50, 50, 50]);
});
test('ellipse rejects bad geometry', () => {
  for (const points of [[50, 50, 51, 10], [50, 95, 10, 6], [50, 50, 0, 10], [50, 50, 10, 0], [50, 50, 10], [50, 50, 10, 10, 10]]) {
    assert.throws(() => draw(points), /shape 1/i, String(points));
  }
});
