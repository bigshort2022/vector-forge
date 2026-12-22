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

export function render(scene) {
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

async function ollama(route, data) {
  const response = await fetch(`http://127.0.0.1:11434/api/${route}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120_000),
    headers: {'Content-Type':'application/json'}, body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error(`Ollama ${route} returned HTTP ${response.status}. Check ollama list and the server.`);
  return response.json();
}

export async function generate(model, brief) {
  if (!brief.trim() || !model.trim()) throw new Error('Provide a model name and a non-empty design brief.');
  const localOnly = 'Choose an installed local GGUF model, not a cloud model.';
  if (/cloud/i.test(model)) throw new Error(localOnly);
  // Check metadata before releasing the brief, including for renamed cloud models.
  const info = await ollama('show', {model});
  if (info.details?.format !== 'gguf' || info.remote_model || info.remote_host) throw new Error(localOnly);
  const result = await ollama('chat', {
    model, stream: false, format, options: { temperature: 0.3, num_predict: 3000 },
    messages: [{role:'system', content:instructions}, {role:'user', content:brief}],
  });
  if (!result.done || result.done_reason === 'length') throw new Error('Ollama returned an incomplete design. Try a simpler brief.');
  const scene = JSON.parse(result.message?.content);
  return {scene, svg: render(scene)};
}
