// Flat drawings with gradients, outlines, transparency and real text.
// Every value is checked before it is used, and no markup from the model reaches the SVG.
import { createHash } from 'node:crypto';

const hex = '#[0-9a-fA-F]{6}';
const id = '[a-z0-9]{1,12}';
const number = {type: 'number'};
export const colorFormat = {type: 'string', pattern: `^${hex}$`};
export const object = (properties, optional = []) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties).filter(key => !optional.includes(key)),
});

// macOS draws these weights the same in browsers and in sips, which makes the judge's picture. Other weights and Futura differ.
const fonts = {
  sans: {family: 'Avenir Next, Segoe UI, sans-serif', regular: 400, bold: 800},
  serif: {family: 'Georgia, serif', regular: 400, bold: 700},
  didone: {family: 'Didot, Bodoni MT, serif', regular: 400, bold: 700},
  slab: {family: 'Rockwell, Roboto Slab, serif', regular: 400, bold: 700},
};
const anchors = ['start', 'middle', 'end'];
const maxShapes = 70;

const paint = {type: 'string', pattern: `^(none|${hex}|@${id})$`};
const shape = (type, properties) => object({type: {type: 'string', enum: [type]}, ...properties,
  fill: paint, stroke: paint, strokeWidth: number, opacity: number}, ['stroke', 'strokeWidth', 'opacity']);
export const flatFormat = object({
  concept: {type: 'string', maxLength: 300},
  gradients: {type: 'array', maxItems: 8, items: object({
    id: {type: 'string', pattern: `^${id}$`}, kind: {type: 'string', enum: ['linear', 'radial']}, angle: number,
    stops: {type: 'array', minItems: 2, maxItems: 4, items: object({at: number, color: colorFormat})},
  })},
  shapes: {type: 'array', minItems: 1, maxItems: maxShapes, items: {anyOf: [
    shape('path', {d: {type: 'string', maxLength: 1500}}),
    shape('rect', {x: number, y: number, w: number, h: number, r: number}),
    shape('ellipse', {cx: number, cy: number, rx: number, ry: number}),
    shape('text', {x: number, y: number, size: number, text: {type: 'string', pattern: '^[^{}]{1,80}$'},
      font: {type: 'string', enum: Object.keys(fonts)}, weight: {type: 'string', enum: ['regular', 'bold']},
      spacing: number, anchor: {type: 'string', enum: anchors}}),
  ]}},
});

export const invalid = reason => { throw new Error(reason); };
export function measure(value, low = -4000, high = 4000) {
  if (typeof value !== 'number' || !(value >= low && value <= high)) invalid(`expected a number from ${low} to ${high}`);
  return Math.round(value * 100) / 100;
}
export const checkColor = value => new RegExp(`^${hex}$`).test(value) ? value : invalid('colors must be #RRGGBB');
export function only(value, keys) {
  if (!value || typeof value !== 'object' || !Object.keys(value).every(key => keys.includes(key))) invalid(`expected only ${keys.join(', ')}`);
}
export const escape = text => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

// Named after its contents: Studio puts several drawings on one page, where equal names must mean equal gradients.
export function gradient(kind, stops, angle = 0) {
  const inside = stops.map(({at, color}) => `<stop offset="${measure(at, 0, 1)}" stop-color="${checkColor(color)}"/>`).join('');
  const turn = kind === 'linear' && angle ? ` gradientTransform="rotate(${measure(angle)} 0.5 0.5)"` : '';
  const name = `g${createHash('sha1').update(kind + turn + inside).digest('hex').slice(0, 10)}`;
  return {fill: `url(#${name})`, svg: `<${kind}Gradient id="${name}"${turn}>${inside}</${kind}Gradient>`};
}

// Numbers each command needs. A path cut short would otherwise be drawn up to the mistake.
const needs = {M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, A: 7, Z: 0};
export function pathSteps(d) {
  if (typeof d !== 'string' || !/^M[0-9MLHVCQAZ ,.-]+$/.test(d)) invalid('a path must start with M and use only M L H V C Q A Z');
  return [...d.matchAll(/([A-Z])([^A-Z]*)/g)].map(([, command, rest]) => {
    const values = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    if (/[^ ,]/.test(rest.replace(/-?(?:\d+\.?\d*|\.\d+)/g, ''))) invalid('a path contains a broken number');
    if (needs[command] ? !values.length || values.length % needs[command] : values.length) invalid(`${command} needs ${needs[command]} numbers`);
    values.forEach(value => measure(value));
    return {command, values};
  });
}

const look = ['type', 'fill', 'stroke', 'strokeWidth', 'opacity'];
function element(shape, paints) {
  const color = value => value === 'none' ? value : value?.[0] === '@' ? paints.get(value.slice(1)) ?? invalid(`no gradient is named ${value.slice(1)}`) : checkColor(value);
  const {fill, stroke = 'none', strokeWidth = 2, opacity = 1} = shape;
  const paint = `fill="${color(fill)}"`
    + (stroke === 'none' ? '' : ` stroke="${color(stroke)}" stroke-width="${measure(strokeWidth, 0, 400)}" stroke-linecap="round" stroke-linejoin="round"`)
    + (opacity === 1 ? '' : ` opacity="${measure(opacity, 0, 1)}"`) + '/>';
  switch (shape.type) {
    case 'path': {
      only(shape, [...look, 'd']);
      return `<path d="${pathSteps(shape.d).map(({command, values}) => command + values.join(' ')).join('')}" ${paint}`;
    }
    case 'rect': {
      only(shape, [...look, 'x', 'y', 'w', 'h', 'r']);
      return `<rect x="${measure(shape.x)}" y="${measure(shape.y)}" width="${measure(shape.w, 0.1)}" height="${measure(shape.h, 0.1)}" rx="${measure(shape.r, 0)}" ${paint}`;
    }
    case 'ellipse': {
      only(shape, [...look, 'cx', 'cy', 'rx', 'ry']);
      return `<ellipse cx="${measure(shape.cx)}" cy="${measure(shape.cy)}" rx="${measure(shape.rx, 0.1)}" ry="${measure(shape.ry, 0.1)}" ${paint}`;
    }
    case 'text': {
      const {x, y, size, text, font, weight, spacing, anchor} = shape;
      only(shape, [...look, 'x', 'y', 'size', 'text', 'font', 'weight', 'spacing', 'anchor']);
      if (!Object.hasOwn(fonts, font) || !['regular', 'bold'].includes(weight) || !anchors.includes(anchor)) invalid('unknown font, weight or anchor');
      if (typeof text !== 'string' || !text.trim() || text.length > 80 || /[\p{Cc}{}]/u.test(text)) invalid('text must be 1 to 80 ordinary characters');
      return `<text x="${measure(x)}" y="${measure(y)}" font-family="${fonts[font].family}" font-size="${measure(size, 4, 800)}" font-weight="${fonts[font][weight]}"`
        + ` letter-spacing="${measure(spacing, -50, 200)}" text-anchor="${anchor}" ${paint.slice(0, -2)}>${escape(text)}</text>`;
    }
    default: invalid('unknown type');
  }
}

export const page = ([width, height], children, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"${extra}>\n  ${children.join('\n  ')}\n</svg>\n`;

// Names the part that is wrong, because the message is shown next to the drawing.
export const each = (items, name, most, work) => {
  if (!Array.isArray(items) || !items.length || items.length > most) invalid(`Expected 1 to ${most} ${name}s`);
  return items.map((item, i) => {
    try { return work(item); } catch (error) { throw new Error(`Invalid ${name} ${i + 1}: ${error.message}`); }
  });
};

export function renderFlat({gradients, shapes}, size) {
  const paints = new Map(), defs = [];
  if (gradients?.length) each(gradients, 'gradient', 8, ({id, kind, angle, stops}) => {
    if (!['linear', 'radial'].includes(kind) || !Array.isArray(stops) || stops.length < 2) invalid('expected a linear or radial gradient with stops');
    const {fill, svg} = gradient(kind, stops, angle);
    paints.set(id, fill);
    if (!defs.includes(svg)) defs.push(svg);
  });
  return page(size, [`<defs>${defs.join('')}</defs>`, ...each(shapes, 'shape', maxShapes, shape => element(shape, paints))]);
}
