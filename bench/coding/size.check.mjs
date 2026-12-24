import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const run = (...args) => spawnSync(process.execPath, ['forge.mjs', 'render', 'prism.json', ...args], {cwd: import.meta.dirname, encoding: 'utf8'});
test('size sets width and height only', () => {
  const plain = run();
  assert.match(plain.stdout, /viewBox="0 0 100 100" width="512" height="512"/);
  for (const n of ['1', '64', '4096']) {
    const sized = run('--size', n);
    assert.equal(sized.status, 0);
    assert.equal(sized.stdout, plain.stdout.replace('width="512" height="512"', `width="${n}" height="${n}"`));
  }
});
test('bad sizes print usage', () => {
  for (const args of [['--size'], ['--size', '0'], ['--size', '4097'], ['--size', '1.5'], ['--size', '-5'], ['--size', 'big'], ['--size', '']]) {
    const {status, stdout} = run(...args);
    assert.equal(status, 2, args.join(' '));
    assert.equal(stdout, '');
  }
});
