// Keeps finished drawings on disk, one file per description. Each line is JSON: first {brief, versions, at}, then the events
// of the run without their SVG, then one line per fix. Lines are only ever added, so a crash cannot damage earlier ones.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from './vector.mjs';

export function openHistory(folder) {
  mkdirSync(folder, {recursive: true});
  const file = id => join(folder, `${id}.jsonl`);
  // The line break comes first, so a line cut short by a crash cannot swallow the next one.
  const append = (id, lines) => appendFileSync(file(id), lines.map(line => `\n${JSON.stringify(line)}`).join(''));

  // Returns {id, brief, versions, at, events}, or nothing when there is no such drawing.
  function load(id) {
    if (!/^[\w-]+$/.test(id)) return;
    let text;
    try {
      text = readFileSync(file(id), 'utf8');
    } catch {
      return;
    }
    const [start, ...events] = text.split('\n').flatMap(line => {
      try {
        const event = JSON.parse(line);
        return [event.scene ? {...event, id, svg: render(event.scene)} : event];
      } catch {
        return []; // cut short, or edited into something that is not a drawing
      }
    });
    if (start?.brief && start.versions) return {id, ...start, events};
  }

  return {
    load,

    // Newest first. Each is shown by its last fix, or else the judge's choice, or else its first version.
    list: () => readdirSync(folder).filter(name => name.endsWith('.jsonl')).sort().reverse().flatMap(name => {
      const saved = load(name.slice(0, -'.jsonl'.length));
      if (!saved) return [];
      const drawings = saved.events.filter(({svg}) => svg);
      const winner = saved.events.find(event => event.winner !== undefined)?.winner;
      const cover = drawings.findLast(({from}) => from) ?? drawings.find(({version}) => version === winner) ?? drawings[0];
      return cover ? [{id: saved.id, brief: saved.brief, svg: cover.svg}] : [];
    }),

    // Returns a function that saves the events of a run and gives finished versions their id and number.
    // Nothing is written until a version is finished, so failed runs leave no trace.
    record(brief, versions) {
      const at = new Date().toISOString();
      const id = `${at.replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`;
      const waiting = [{brief, versions, at}];
      let started = false;
      return event => {
        if (event.thinking || event.latest) return event;
        const {svg, ...kept} = event;
        if (event.done) {
          started = true;
          kept.number = event.version + 1;
        }
        waiting.push(kept);
        if (started) append(id, waiting.splice(0));
        return event.done ? {...kept, id, svg} : event;
      };
    },

    // Returns {brief, scene, notes} for a saved version, notes being the changes that led to it, or nothing.
    version(id, number) {
      const saved = load(id);
      const find = wanted => saved?.events.find(event => event.svg && event.number === wanted);
      const drawing = find(number), notes = [];
      for (let step = drawing; step?.from; step = find(step.from)) notes.unshift(step.change);
      return drawing && {brief: saved.brief, scene: drawing.scene, notes};
    },

    // Saves a fix of version `from` and returns it as an event.
    addFix(id, from, change, {scene, svg}) {
      const {versions, events} = load(id) ?? {};
      if (!versions) throw new Error('This drawing was removed from the drawings folder.');
      const number = Math.max(versions, ...events.map(event => event.number ?? 0)) + 1; // another tab may have added one
      const fix = {done: true, number, from, change, scene};
      append(id, [fix]);
      return {...fix, id, svg};
    },
  };
}
