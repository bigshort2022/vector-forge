// Turns text into outlines, so a drawing looks the same on computers that lack its fonts.
// The files in fonts/ are made by scripts/fonts.py.
import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';

const files = {sans: 'Figtree', serif: 'Literata', didone: 'LibreBodoni', slab: 'Aleo'};
export const fonts = Object.keys(files);
export const weights = ['regular', 'bold'];
const shift = {start: 0, middle: 0.5, end: 1};
export const anchors = Object.keys(shift);

const loaded = new Map();
function load(font, weight) {
  const name = `${files[font]}-${weight}`;
  if (!loaded.has(name)) {
    const parsed = opentype.parse(new Uint8Array(readFileSync(new URL(`fonts/${name}.ttf`, import.meta.url))).buffer);
    loaded.set(name, {parsed, kerning: parsed.position.getKerningTables('latn')});
  }
  return loaded.get(name);
}

// Returns the d of a path. x is the start, middle or end of the line and y its baseline.
export function outline({text, font, weight, size, spacing, anchor, x, y}) {
  const {parsed, kerning} = load(font, weight);
  const scale = size / parsed.unitsPerEm;
  let width = 0, previous;
  const placed = Array.from(text.normalize('NFC'), character => {
    if (!parsed.hasChar(character)) throw new Error(`the ${font} font has no "${character}"`);
    const glyph = parsed.charToGlyph(character);
    if (previous) {
      // opentype.js stops at the first table that knows the left letter, but every table counts.
      const kern = kerning.reduce((sum, table) => sum + parsed.position.getKerningValue([table], previous.index, glyph.index), 0);
      width += kern * scale + spacing;
    }
    const at = width;
    width += glyph.advanceWidth * scale;
    previous = glyph;
    return {glyph, at};
  });
  const left = x - width * shift[anchor];
  const open = placed.map(({glyph, at}) => glyph.getPath(left + at, y, size).toPathData(2)).join('');
  return `${open.replaceAll('M', 'ZM').slice(1)}Z`; // opentype.js leaves contours open, which shows once text has an outline
}
