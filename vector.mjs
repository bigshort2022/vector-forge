import { backends, DesignError, omlxCall } from './backends.mjs';
import { kinds, systemFor } from './kinds.mjs';

const color = /^#[a-fA-F0-9]{6}$/;
const maxShapes = 32;
const maxPoints = 64;
const types = ['circle', 'rect', 'polygon', 'curve'];
const format = {
  type: 'object', required: ['shapes'], additionalProperties: false,
  properties: {
    shapes: {
      type: 'array', minItems: 1, maxItems: maxShapes,
      items: {
        type: 'object', required: ['type', 'points', 'fill'], additionalProperties: false,
        properties: {
          type: { type: 'string', enum: types },
          points: { type: 'array', minItems: 3, maxItems: maxPoints,
            items: { type: 'integer', minimum: 0, maximum: 100 } },
          fill: { type: 'string', pattern: color.source },
        },
      },
    },
  },
};

// Only emit known SVG elements and attributes. Never splice in model-supplied markup.
function element(shape, index) {
  const fail = reason => { throw new Error(`Invalid shape ${index + 1}: ${reason}`); };
  const {type, points: p, fill} = shape ?? {};
  if (!types.includes(type) || Object.keys(shape).length !== 3) fail('expected type, points and fill');
  if (typeof fill !== 'string' || !color.test(fill)) fail('fill must be #RRGGBB');
  if (!Array.isArray(p) || p.length < 3 || p.length > maxPoints ||
      !p.every(n => Number.isInteger(n) && n >= 0 && n <= 100)) fail('expected integer coordinates from 0 to 100');
  const [x, y, a, b] = p;
  const paint = `fill="${fill}"/>`;
  switch (type) {
    case 'circle':
      if (p.length !== 3 || !a || a > Math.min(x, y, 100-x, 100-y)) fail('circle must fit inside canvas');
      return `<circle cx="${x}" cy="${y}" r="${a}" ${paint}`;
    case 'rect':
      if (p.length !== 4 || !a || !b || x+a > 100 || y+b > 100) fail('rectangle must fit inside canvas');
      return `<rect x="${x}" y="${y}" width="${a}" height="${b}" ${paint}`;
    case 'polygon': {
      if (p.length < 6 || p.length % 2) fail('expected at least three coordinate pairs');
      let area = 0, pairs = '';
      for (let i = 0; i < p.length; i += 2) {
        const j = (i + 2) % p.length;
        area += p[i]*p[j+1] - p[j]*p[i+1];
        pairs += `${i ? ' ' : ''}${p[i]},${p[i+1]}`;
      }
      if (!area) fail('polygon has no signed area');
      return `<polygon points="${pairs}" ${paint}`;
    }
    case 'curve':
      if ((p.length - 2) % 6) fail('expected a starting point and cubic control/control/end triples');
      return `<path d="M${x} ${y} C${p.slice(2).join(' ')} Z" ${paint}`;
  }
}

// Drawings made before there were kinds have only shapes, on a canvas of 100 by 100. They must keep rendering as they are.
export function render(scene) {
  if (scene?.kind !== undefined) {
    const {kind, size, concept, ...drawn} = scene;
    if (!Object.hasOwn(kinds, kind)) throw new Error('Unknown kind of drawing');
    if (!Array.isArray(size) || size.length !== 2 || !size.every(n => Number.isInteger(n) && n >= 64 && n <= 4000)) throw new Error('Expected a size from 64 to 4000');
    return kinds[kind].render(drawn, size);
  }
  const shapes = scene?.shapes;
  if (!Array.isArray(shapes) || !shapes.length || shapes.length > maxShapes || Object.keys(scene).length !== 1) {
    throw new Error(`Expected an object containing only shapes (1–${maxShapes})`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512">\n  ${shapes.map(element).join('\n  ')}\n</svg>\n`;
}

const instructions = `Design an original vector graphic. Return only JSON matching the schema.
Draw back to front on a transparent 100 by 100 canvas, origin top left, y increasing downwards.
Use integer coordinates, keep entire shapes in frame, prefer 3–12 simple shapes, strong silhouettes and negative space.
Each shape has a solid #RRGGBB fill. points is a flat array:
circle [centerX,centerY,radius]; rect [left,top,width,height]; polygon [x1,y1,x2,y2,x3,y3,...];
curve [startX,startY,control1X,control1Y,control2X,control2Y,endX,endY,...] with one or more cubic segments, closed automatically.
Use geometric shapes for lettering, no fonts or embedded images. Schema: ${JSON.stringify(format)}`;

// Valid lengths of points for each shape. JSON Schema cannot express bounds or area; render() checks those.
const lengths = {
  circle: [3],
  rect: [4],
  polygon: Array.from({length: 30}, (_, i) => 6 + 2*i),
  curve: Array.from({length: 10}, (_, i) => 8 + 6*i),
};
const {items: shapeFormat} = format.properties.shapes;
export const strictFormat = {
  ...format,
  properties: {shapes: {...format.properties.shapes, items: {
    anyOf: types.map(type => ({
      ...shapeFormat,
      properties: {
        type: {type: 'string', enum: [type]},
        points: {anyOf: lengths[type].map(n => ({...shapeFormat.properties.points, minItems: n, maxItems: n}))},
        fill: shapeFormat.properties.fill,
      },
    })),
  }}},
};

// kind and size are ours, so the model neither writes nor sees them.
const drawnBy = ({kind, size, ...drawn}) => drawn;
export const messagesFor = (brief, revise, kind = 'simple') => [
  {role: 'system', content: kind === 'simple' ? instructions : systemFor(kind)},
  {role: 'user', content: brief},
  ...(revise ? [{role: 'assistant', content: JSON.stringify(drawnBy(revise.scene))}, {role: 'user', content: changeRequest(revise.notes)}] : []),
];

// Asks the model which kind of drawing a brief needs. It answers without thinking, in under a second once the model is loaded.
export async function pickKind(model, brief, {signal} = {}) {
  const names = Object.keys(kinds);
  const result = await omlxCall('chat/completions', {
    model, stream: false, temperature: 0, max_tokens: 60, thinking_budget: 0,
    messages: [
      {role: 'system', content: `Pick the kind of drawing the brief asks for. When unsure, pick illustration.\n${names.map(name => `${name}: ${kinds[name].about}`).join('\n')}`},
      {role: 'user', content: brief},
    ],
    structured_outputs: {json: {type: 'object', additionalProperties: false, required: ['kind'], properties: {kind: {type: 'string', enum: names}}}},
  }, {signal});
  try {
    const {kind} = JSON.parse(result.choices[0].message.content);
    if (Object.hasOwn(kinds, kind)) return kind;
  } catch {}
  return 'illustration';
}

// The last note is the new one. Earlier ones are repeated because they can contradict the brief.
function changeRequest(notes) {
  const earlier = notes.slice(0, -1);
  return `${earlier.length ? `The drawing above already includes these changes, so keep them:\n${earlier.map(note => `- ${note}`).join('\n')}\n\n` : ''}\
Make this change to the drawing above: ${notes.at(-1)}
Redraw every shape the change affects. Copy all other shapes exactly as they are, in the same order. Return the complete drawing.`;
}

// Turns a growing answer into {thinking}, then {svg, shapes, latest} each time another shape is complete.
function progress(onProgress, kind) {
  if (kind !== 'simple') return progressOf(onProgress, kind);
  let done = 0;
  return ({content, reasoning_content}) => {
    if (!content.trim()) return onProgress({thinking: reasoning_content.slice(-600)});
    const shapes = [];
    for (const [text] of content.matchAll(/\{[^{}]*\}/g)) { // shapes contain no nested objects
      try {
        const shape = JSON.parse(text);
        element(shape, 0);
        shapes.push(shape);
      } catch {} // reported when the whole drawing is checked
    }
    if (shapes.length === done || shapes.length > maxShapes) return;
    done = shapes.length;
    onProgress({svg: render({shapes}), shapes: done, latest: shapes.at(-1)});
  };
}

// The same for the other kinds, where the concept and the gradients or background come before the list of parts.
function progressOf(onProgress, kind) {
  const {list, size} = kinds[kind];
  let done = 0;
  return ({content, reasoning_content}) => {
    if (!content.trim()) return onProgress({thinking: reasoning_content.slice(-600)});
    const [before, parts] = content.split(new RegExp(`,\\s*"${list}"\\s*:`));
    if (parts === undefined) return;
    const finished = parts.match(/\{[^{}]*\}/g) ?? []; // parts contain no nested objects, and text may not contain braces
    if (finished.length <= done) return;
    done = finished.length;
    try {
      const items = finished.map(text => JSON.parse(text));
      onProgress({svg: render({...JSON.parse(`${before}}`), [list]: items, kind, size}), shapes: items.length, latest: items.at(-1)});
    } catch {} // reported when the whole drawing is checked
  };
}

// revise, {scene, notes}, changes an earlier drawing of the brief instead of starting again. onProgress works with oMLX only.
export async function generate(model, brief, {server = 'ollama', request = {}, signal, onProgress, revise, kind = revise?.scene.kind ?? 'simple'} = {}) {
  if (!brief.trim() || !model.trim()) throw new Error('Provide a model name and a non-empty design brief.');
  const {text, usage} = await backends[server]({
    model, messages: messagesFor(brief, revise, kind), schema: format, strictSchema: kind === 'simple' ? strictFormat : kinds[kind].format, request, signal,
    onDelta: onProgress && progress(onProgress, kind),
  });
  try {
    const drawn = JSON.parse(text);
    const scene = kind === 'simple' ? drawn : {...drawn, kind, size: revise?.scene.size ?? kinds[kind].size};
    return {scene, svg: render(scene), usage};
  } catch (error) {
    throw new DesignError(error.message, {usage, text});
  }
}
