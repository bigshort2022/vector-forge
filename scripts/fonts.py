# /// script
# dependencies = ["fonttools==4.60.1", "skia-pathops==0.8.0.post2"]
# ///
"""Makes the files in fonts/ from the variable fonts in github.com/google/fonts. Run: uv run scripts/fonts.py

type.mjs needs one plain file per weight: opentype.js spaces variable fonts by their default weight.
Ligatures are left out because opentype.js does not form them the way browsers do.
Only use fonts without a Reserved Font Name here, since these files are changed copies that keep the name.
"""
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import OverlapMode, instantiateVariableFont

source = 'https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl'
fonts = {
    'Figtree': ('figtree/Figtree%5Bwght%5D.ttf', 800, {}),
    'Literata': ('literata/Literata%5Bopsz%2Cwght%5D.ttf', 700, {'opsz': 24}),
    'LibreBodoni': ('librebodoni/LibreBodoni%5Bwght%5D.ttf', 700, {}),
    'Aleo': ('aleo/Aleo%5Bwght%5D.ttf', 700, {}),
}
# Latin letters with accents, digits, and common punctuation and signs.
characters = [*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x218, 0x21C), 0x1E9E]
characters += map(ord, '–—‘’‚“”„†•…‹›€™←↑→↓−≤≥')

folder = Path(__file__).parent.parent / 'fonts'
folder.mkdir(exist_ok=True)
for name, (path, bold, axes) in fonts.items():
    variable = urlopen(f'{source}/{path}').read()
    (folder / f'{name}-OFL.txt').write_bytes(urlopen(f'{source}/{path.split("/")[0]}/OFL.txt').read())
    for style, weight in (('regular', 400), ('bold', bold)):
        font = instantiateVariableFont(TTFont(BytesIO(variable)), {'wght': weight, **axes}, overlap=OverlapMode.REMOVE)
        options = subset.Options(hinting=False, layout_features=['kern'], name_IDs=['*'], notdef_outline=True)
        cutter = subset.Subsetter(options)
        cutter.populate(unicodes=characters)
        cutter.subset(font)
        font.save(folder / f'{name}-{style}.ttf')
