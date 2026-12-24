#!/usr/bin/env python3
"""Makes src/glyphs.js and fonts/*.woff2 from the full fonts. Only needed when the page wants a new sign or letter.

  pip install fonttools brotli
  npm pack @vexflow-fonts/bravura @vexflow-fonts/edwin @fontsource-variable/libre-franklin   (and unpack each)
  python3 tools/fonts.py bravura.otf edwin-roman.otf edwin-bold.otf libre-franklin-latin-wght-normal.woff2

The music signs are drawn as outlines, not as a font, so a page prints and scales without waiting for anything.
The licences ask that a changed font not keep its name, so the cut-down ones are renamed.
"""
import json, os, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.fontBuilder import FontBuilder

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SIGNS = {'gClef': 0xE050, 'fClef': 0xE062, 'whole': 0xE0A2, 'half': 0xE0A3, 'black': 0xE0A4, 'dot': 0xE1E7,
         'flat': 0xE260, 'natural': 0xE261, 'sharp': 0xE262, 'sharp2': 0xE263, 'flat2': 0xE264,
         'flag8u': 0xE240, 'flag8d': 0xE241, 'flag16u': 0xE242, 'flag16d': 0xE243,
         'rest1': 0xE4E3, 'rest2': 0xE4E4, 'rest4': 0xE4E5, 'rest8': 0xE4E6, 'rest16': 0xE4E7, 'brace': 0xE000,
         **{f't{i}': 0xE080 + i for i in range(10)}}
bravura, roman, bold, sans = sys.argv[1:5]

f = TTFont(bravura); gs = f.getGlyphSet(); cmap = f.getBestCmap(); out = {}
for name, code in SIGNS.items():
    # one unit is one staff space, y downwards, as the page draws
    pen = SVGPathPen(gs, ntos=lambda v: ('%.3f' % v).rstrip('0').rstrip('.').replace('-0.', '-.').lstrip('0') or '0')
    gs[cmap[code]].draw(TransformPen(pen, (1 / 250, 0, 0, -1 / 250, 0, 0)))
    b = BoundsPen(gs); gs[cmap[code]].draw(b)
    out[name] = {'d': pen.getCommands(), 'w': round(gs[cmap[code]].width / 250, 3), 'box': [round(v / 250, 3) for v in b.bounds]}
with open(os.path.join(root, 'src/glyphs.js'), 'w') as o:
    o.write('// Made by tools/fonts.py from Bravura (Steinberg, SIL Open Font License, fonts/OFL-Bravura.txt).\n'
            '// d: the outline, in staff spaces, y down; w: advance width; box: left, bottom, right, top, y up.\n'
            '(function (root) {\nroot.GLYPHS = {\n' + ',\n'.join(f'  {k}: {json.dumps(v)}' for k, v in out.items()) +
            '\n};\n})(typeof window !== \'undefined\' ? window : globalThis);\n')

def cut(src, dst, family, text, **kw):
    font = TTFont(src); opt = subset.Options(); opt.flavor = 'woff2'; opt.layout_features = ['kern', 'liga', 'mark', 'ccmp']; opt.hinting = False
    for k, v in kw.items(): setattr(opt, k, v)
    s = subset.Subsetter(opt); s.populate(text=text); s.subset(font)
    for r in list(font['name'].names):
        if r.nameID in (1, 3, 4, 6, 16): font['name'].setName(family.replace(' ', '') if r.nameID == 6 else family, r.nameID, r.platformID, r.platEncID, r.langID)
    if 'CFF ' in font:
        cff = font['CFF '].cff; cff.fontNames = [family.replace(' ', '')]; top = cff.topDictIndex[0]
        for k in ('FullName', 'FamilyName'):
            if hasattr(top, k): setattr(top, k, family)
    font.flavor = 'woff2'; font.save(os.path.join(root, 'fonts', dst)); print(dst, os.path.getsize(os.path.join(root, 'fonts', dst)))

TEXT = ''.join(chr(c) for c in range(32, 127)) + '‘’“”–—‑·×−…éàæöü©'
cut(roman, 'carol-roman.woff2', 'Carol Roman', TEXT)
cut(bold, 'carol-bold.woff2', 'Carol Bold', TEXT)
cut(sans, 'carol-sans.woff2', 'Carol Sans', TEXT)

# sharp and flat for chord names, which neither text font has: Bravura's, moved to sit on the line
def sign(code, k, dy):
    adv = gs[cmap[code]].width * k + 60; pen = T2CharStringPen(adv, gs); gs[cmap[code]].draw(TransformPen(pen, (k, 0, 0, k, 35, dy)))
    return adv, pen.getCharString()
s, b = sign(0xE262, 1.12, 350), sign(0xE260, 1.5, 130)
fb = FontBuilder(1000, isTTF=False); fb.setupGlyphOrder(['.notdef', 'sharp', 'flat'])
fb.setupCharacterMap({0x266F: 'sharp', 0x266D: 'flat'})
fb.setupCFF('CarolSigns', {'FullName': 'Carol Signs'}, {'.notdef': T2CharStringPen(500, gs).getCharString(), 'sharp': s[1], 'flat': b[1]}, {})
fb.setupHorizontalMetrics({'.notdef': (500, 0), 'sharp': (int(s[0]), 35), 'flat': (int(b[0]), 35)})
fb.setupHorizontalHeader(ascent=900, descent=-200); fb.setupNameTable({'familyName': 'Carol Signs', 'styleName': 'Regular'}); fb.setupOS2(sTypoAscender=900, sTypoDescender=-200, usWinAscent=900, usWinDescent=200); fb.setupPost()
fb.font.flavor = 'woff2'; fb.save(os.path.join(root, 'fonts/carol-signs.woff2'))
