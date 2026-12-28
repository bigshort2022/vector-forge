// 3D drawings. The model places solids on a grid; this file works out perspective, shading and which solid hides which.
import { checkColor, colorFormat, each, gradient, invalid, measure, object, only, page } from './flat.mjs';

const number = {type: 'number'};
const types = ['box', 'rounded', 'cylinder', 'cone', 'pyramid', 'roof', 'sphere', 'stairs'];
const round = ['cylinder', 'cone', 'sphere']; // d follows w
const sides = ['left', 'right', 'top'];
const panels = ['rect', 'arch', 'circle'];
const maxSolids = 80;
export const solidFormat = object({
  concept: {type: 'string', maxLength: 300},
  background: colorFormat,
  solids: {type: 'array', minItems: 1, maxItems: maxSolids, items: {anyOf: [
    object({type: {type: 'string', enum: types}, id: {type: 'string', pattern: '^[a-z0-9]{1,12}$'},
      x: number, y: number, z: number, w: number, d: number, h: number, color: colorFormat}, ['id']),
    object({type: {type: 'string', enum: ['panel']}, on: {type: 'string', pattern: '^[a-z0-9]{1,12}$'},
      side: {type: 'string', enum: sides}, shape: {type: 'string', enum: panels}, u: number, v: number, w: number, h: number, color: colorFormat}),
  ]}},
});

const mix = (color, other, share) => '#' + [1, 3, 5].map(i =>
  Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - share) + parseInt(other.slice(i, i + 2), 16) * share).toString(16).padStart(2, '0')).join('');
// Light comes from the upper left: tops are warm and light, right sides cool and dark.
const lighter = (color, share) => mix(color, '#fff8e8', share);
const darker = color => mix(color, '#1c1f4a', 0.32);

const flatten = (x, y, z) => [(x - y) * Math.sqrt(3) / 2, (x + y) / 2 - z];

// Draws hidden solids first. Solids that overlap have no right order, so those fall back to distance.
function order(solids) {
  const apart = (a, b) => a.x + a.w <= b.x + 1e-6 || a.y + a.d <= b.y + 1e-6 || a.z + a.h <= b.z + 1e-6;
  const hides = (a, b) => apart(b, a) && !apart(a, b);
  const left = [...solids], done = [];
  while (left.length) {
    let next = left.findIndex(a => !left.some(b => b !== a && hides(a, b)));
    if (next < 0) next = left.reduce((best, s, i) => s.x + s.y + s.z < left[best].x + left[best].y + left[best].z ? i : best, 0);
    done.push(...left.splice(next, 1));
  }
  return done;
}

function check(solid) {
  const color = checkColor(solid.color);
  if (solid.type === 'panel') {
    only(solid, ['type', 'on', 'side', 'shape', 'u', 'v', 'w', 'h', 'color']);
    if (!sides.includes(solid.side) || !panels.includes(solid.shape)) invalid('unknown side or shape');
    const [u, v, w, h] = [measure(solid.u, 0), measure(solid.v, 0), measure(solid.w, 0.01), measure(solid.h, 0.01)];
    return {...solid, u, v, w, h, color};
  }
  only(solid, ['type', 'id', 'x', 'y', 'z', 'w', 'd', 'h', 'color']);
  if (!types.includes(solid.type)) invalid('unknown type');
  const [x, y, z, w, h] = [measure(solid.x), measure(solid.y), measure(solid.z), measure(solid.w, 0.01), measure(solid.h, 0.01)];
  return {type: solid.type, id: solid.id, x, y, z, w, d: round.includes(solid.type) ? w : measure(solid.d, 0.01), h: solid.type === 'sphere' ? w : h, color};
}

// Steps rise away from the viewer along y.
const expand = solid => solid.type !== 'stairs' ? [solid] : Array.from({length: 5}, (_, i) =>
  ({...solid, type: 'box', id: i ? undefined : solid.id, y: solid.y + solid.d * i / 5, d: solid.d / 5, h: solid.h * (5 - i) / 5}));

export function renderSolids({background, solids: given}, [width, height]) {
  const checked = each(given, 'solid', maxSolids, check);
  const solids = checked.filter(({type}) => type !== 'panel').flatMap(expand);
  if (!solids.length) invalid('Expected at least one solid besides panels');
  // Scale the scene to fill the picture, leaving a margin.
  const corners = solids.flatMap(({x, y, z, w, d, h}) => [0, 1].flatMap(i => [0, 1].flatMap(j => [0, 1].map(k => flatten(x + i*w, y + j*d, z + k*h)))));
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - 100) / (right - left), (height - 100) / (bottom - top));
  const at = (x, y, z) => {
    const [a, b] = flatten(x, y, z);
    return [Math.round(((a - (left + right) / 2) * scale + width / 2) * 10) / 10, Math.round(((b - (top + bottom) / 2) * scale + height / 2) * 10) / 10];
  };
  const defs = new Set();
  const blend = (kind, stops) => {
    const {fill, svg} = gradient(kind, stops.map(([at, color]) => ({at, color})));
    defs.add(svg);
    return fill;
  };
  // The thin outline in the same color closes the hairline gaps browsers leave between neighbouring faces.
  const face = (points, color) => `<polygon points="${points.map(point => point.join()).join(' ')}" fill="${color}" stroke="${color}" stroke-width="0.6" stroke-linejoin="round"/>`;

  function panel({side, shape, u, v, w, h, color}, solid) {
    const place = {
      left: (a, b) => at(solid.x + a, solid.y + solid.d, solid.z + b),
      right: (a, b) => at(solid.x + solid.w, solid.y + solid.d - a, solid.z + b),
      top: (a, b) => at(solid.x + a, solid.y + b, solid.z + solid.h),
    }[side];
    const arc = (cu, cv, ru, rv, from, to) => Array.from({length: 17}, (_, i) => {
      const angle = from + (to - from) * i / 16;
      return place(cu + ru * Math.cos(angle), cv + rv * Math.sin(angle));
    });
    const rise = Math.min(w / 2, h);
    const points = shape === 'circle' ? arc(u + w/2, v + h/2, w/2, h/2, 0, 2 * Math.PI)
      : shape === 'arch' ? [place(u, v), place(u + w, v), ...arc(u + w/2, v + h - rise, w/2, rise, 0, Math.PI)]
      : [place(u, v), place(u + w, v), place(u + w, v + h), place(u, v + h)];
    return face(points, side === 'right' ? mix(color, '#1c1f4a', 0.18) : color);
  }

  function draw(solid) {
    const {type, x, y, z, w, d, h, color} = solid, X = x + w, Y = y + d, Z = z + h, shade = darker(color);
    const peak = at(x + w/2, y + d/2, Z);
    switch (type) {
      case 'box': return [face([at(x,Y,z), at(X,Y,z), at(X,Y,Z), at(x,Y,Z)], color), face([at(X,y,z), at(X,Y,z), at(X,Y,Z), at(X,y,Z)], shade),
        face([at(x,y,Z), at(X,y,Z), at(X,Y,Z), at(x,Y,Z)], lighter(color, 0.3))];
      case 'pyramid': return [face([at(x,Y,z), at(X,Y,z), peak], color), face([at(X,y,z), at(X,Y,z), peak], shade)];
      case 'roof': return [face([at(x,Y,z), at(X,Y,z), at(X,y + d/2,Z), at(x,y + d/2,Z)], lighter(color, 0.15)), face([at(X,y,z), at(X,Y,z), at(X,y + d/2,Z)], shade)];
      case 'rounded': {
        const r = Math.min(w, d) * 0.28;
        const corner = (cx, cy, from) => Array.from({length: 9}, (_, i) => {
          const angle = from + Math.PI / 2 * i / 8;
          return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
        });
        // Around the footprint from the corner nearest the viewer. The visible wall runs between its leftmost and rightmost points.
        const front = corner(X - r, Y - r, 0), leftEnd = corner(x + r, Y - r, Math.PI / 2), rightEnd = corner(X - r, y + r, -Math.PI / 2);
        const outline = [...front, ...leftEnd, ...corner(x + r, y + r, Math.PI), ...rightEnd];
        const wall = [...rightEnd.slice(4), ...front, ...leftEnd.slice(0, 5)];
        const [from, to] = [at(...wall.at(-1), z)[0], at(...wall[0], z)[0]];
        const share = ([px, py]) => Math.min(1, Math.max(0, (at(px, py, z)[0] - from) / (to - from)));
        return [face([...wall.map(p => at(...p, z)), ...wall.toReversed().map(p => at(...p, Z))],
          blend('linear', [[share(front.at(-1)), color], [share(front[0]), shade]])), face(outline.map(p => at(...p, Z)), lighter(color, 0.3))];
      }
    }
    // Round solids: a circle on the ground looks like an ellipse this wide and high.
    const [rx, ry] = [w/2 * Math.sqrt(1.5) * scale, w/2 * Math.sqrt(0.5) * scale].map(value => Math.round(value * 10) / 10);
    const [cx, base] = at(x + w/2, y + d/2, z);
    if (type === 'sphere') {
      return [`<circle cx="${cx}" cy="${at(x + w/2, y + d/2, z + w/2)[1]}" r="${Math.round(w/2 * scale * 10) / 10}" fill="${blend('radial', [[0, lighter(color, 0.4)], [0.5, color], [1, shade]])}"/>`];
    }
    const side = blend('linear', [[0, color], [0.35, lighter(color, 0.2)], [1, shade]]);
    if (type === 'cone') return [`<path d="M${cx - rx} ${base}A${rx} ${ry} 0 0 0 ${cx + rx} ${base}L${peak.join(' ')}Z" fill="${side}"/>`];
    return [`<path d="M${cx - rx} ${peak[1]}V${base}A${rx} ${ry} 0 0 0 ${cx + rx} ${base}V${peak[1]}Z" fill="${side}"/>`,
      `<ellipse cx="${cx}" cy="${peak[1]}" rx="${rx}" ry="${ry}" fill="${lighter(color, 0.3)}"/>`];
  }

  const owners = new Map(solids.filter(({type, id}) => type === 'box' && id).map(solid => [solid.id, solid]));
  checked.forEach((solid, i) => {
    if (solid.type === 'panel' && !owners.has(solid.on)) invalid(`Invalid solid ${i + 1}: no box has the id ${solid.on}`);
  });
  const parts = order(solids).map(solid => `<g>${[...draw(solid),
    ...checked.filter(({type, on}) => type === 'panel' && owners.get(on) === solid).map(item => panel(item, solid))].join('')}</g>`);
  // Studio redraws the whole picture for each new solid, because the scale and the order change.
  return page([width, height], [`<defs>${[...defs].join('')}</defs>`, `<rect width="${width}" height="${height}" fill="${checkColor(background)}"/>`, ...parts], ' data-redraw=""');
}
