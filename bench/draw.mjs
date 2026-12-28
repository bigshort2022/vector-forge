// Draws every brief in a set and appends one JSON line per run. Sequential on purpose: parallel runs change the timing.
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { DesignError } from '../backends.mjs';
import { best, maxVersions } from '../best.mjs';
import { kinds } from '../kinds.mjs';
import { generate } from '../vector.mjs';

const {values: v} = parseArgs({options: {
  server: {type: 'string', default: 'omlx'}, model: {type: 'string'}, set: {type: 'string', default: 'tuning'},
  repeat: {type: 'string', default: '1'}, temperature: {type: 'string'}, budget: {type: 'string'}, out: {type: 'string'},
  best: {type: 'string'}, kind: {type: 'string', default: 'simple'},
}});
const briefs = JSON.parse(await readFile(new URL('briefs.json', import.meta.url), 'utf8'))[v.set];
// Checked here because NaN becomes null in JSON, and oMLX then silently uses the profile's value.
if (!v.model || !v.out || !briefs || !/^[1-9]\d*$/.test(v.repeat)
  || !/^\d+(\.\d+)?$/.test(v.temperature ?? '0') || !/^\d+$/.test(v.budget ?? '0')
  || !['simple', ...Object.keys(kinds)].includes(v.kind) || (v.kind !== 'simple' && v.server !== 'omlx')
  || (v.best !== undefined && (!/^[2-9]$/.test(v.best) || Number(v.best) > maxVersions || v.server !== 'omlx'))) {
  console.error('usage: node bench/draw.mjs --model MODEL --out FILE [--server omlx|ollama] [--set NAME] [--kind simple|logo|3d|illustration|marketing] [--repeat N] [--temperature T] [--budget TOKENS] [--best N]');
  process.exit(2);
}
const request = {
  ...(v.temperature && {temperature: Number(v.temperature)}),
  ...(v.budget && {thinking_budget: Number(v.budget)}),
};
await mkdir(dirname(v.out), {recursive: true});
await writeFile(v.out, '', {flag: 'wx'}); // never overwrite earlier results
let valid = 0, runs = 0;
for (let repeat = 1; repeat <= Number(v.repeat); repeat++) {
  for (const brief of briefs) {
    const start = performance.now();
    const row = {brief, repeat, server: v.server, model: v.model, kind: v.kind, request, at: new Date().toISOString()};
    try {
      const {scene, usage, winner, versions} = v.best ? await best(v.model, brief, Number(v.best), {kind: v.kind, request})
        : await generate(v.model, brief, {server: v.server, kind: v.kind, request});
      Object.assign(row, {scene, usage, winner, versions: versions?.map(({svg, ...version}) => version)});
      valid++;
    } catch (error) {
      // A setup or server failure says nothing about the model, so it must not count as an invalid drawing.
      if (!(error instanceof DesignError)) {
        console.error(`Stopped at "${brief}": ${error.message}`);
        if (runs) console.error(`Kept ${runs} rows in ${v.out}. Use a new --out to run again.`);
        else await rm(v.out);
        process.exit(1);
      }
      Object.assign(row, {error: error.message, usage: error.usage, text: error.text});
    }
    row.seconds = (performance.now() - start) / 1000;
    runs++;
    await appendFile(v.out, JSON.stringify(row) + '\n');
    console.log(`${row.error ? 'FAIL' : 'ok  '} ${row.seconds.toFixed(1)}s ${brief.slice(0, 60)}${row.error ? ` — ${row.error}` : ''}`);
  }
}
console.log(`valid ${valid}/${runs}`);
