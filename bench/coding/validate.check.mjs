import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const run = file => spawnSync(process.execPath, ['forge.mjs', 'validate', file], {cwd: import.meta.dirname, encoding: 'utf8'});
test('validate is silent for a valid scene', () => {
  const {status, stdout, stderr} = run('prism.json');
  assert.deepEqual([status, stdout, stderr], [0, '', '']);
});
test('validate explains failures on stderr', () => {
  const dir = mkdtempSync(join(tmpdir(), 'validate-'));
  for (const [name, text, reason] of [
    ['bad.json', '{"shapes":[{"type":"circle","points":[1,1,50],"fill":"#112233"}]}', /shape 1.*circle/i],
    ['broken.json', '{"shapes":', /./],
  ]) {
    writeFileSync(join(dir, name), text);
    const {status, stdout, stderr} = run(join(dir, name));
    assert.equal(status, 1, name);
    assert.equal(stdout, '');
    assert.match(stderr, reason);
  }
});
