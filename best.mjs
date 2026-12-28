import { DesignError } from './backends.mjs';
import { judge } from './judge.mjs';
import { generate } from './vector.mjs';

export const maxVersions = 4; // the oMLX server runs at most this many requests at once

// Draws several versions of a brief at once in oMLX and returns the one the judge likes best, with all versions.
// onEvent receives {version, ...} with one of: thinking, or svg, shapes and latest while drawing; then done, svg and scene, or error;
// then score, weighted and reason. The last event is {winner}.
export async function best(model, brief, versions, {kind, request, signal, onEvent = () => {}} = {}) {
  const stop = new AbortController(); // a server failure in one version ends the others
  const signals = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
  const each = async work => {
    try {
      return await Promise.all(Array.from({length: versions}, (_, version) => work(version)));
    } catch (error) {
      stop.abort();
      throw error;
    }
  };
  const drawings = await each(async version => {
    try {
      const {scene, svg, usage} = await generate(model, brief, {
        server: 'omlx', kind, request, signal: signals, onProgress: progress => onEvent({version, ...progress}),
      });
      onEvent({version, done: true, svg, scene});
      return {scene, svg, usage};
    } catch (error) {
      if (!(error instanceof DesignError)) throw error;
      onEvent({version, error: error.message});
      return {error: error.message, usage: error.usage};
    }
  });
  if (!drawings.some(({scene}) => scene)) {
    throw new DesignError(`None of the ${versions} versions was a valid drawing. The last problem: ${drawings.at(-1).error}`, {});
  }
  await each(async version => {
    const drawing = drawings[version];
    if (!drawing.scene) return;
    try {
      Object.assign(drawing, await judge(brief, drawing.scene, {signal: signals}));
    } catch (error) {
      if (!(error instanceof DesignError)) throw error;
      Object.assign(drawing, {weighted: 0, reason: 'The judge gave no score.'}); // still better than no drawing
    }
    const {score, weighted, reason} = drawing;
    onEvent({version, score, weighted, reason});
  });
  let winner = -1;
  for (const [version, {scene, weighted}] of drawings.entries()) {
    if (scene && (winner < 0 || weighted > drawings[winner].weighted)) winner = version;
  }
  onEvent({winner});
  return {...drawings[winner], winner, versions: drawings};
}
