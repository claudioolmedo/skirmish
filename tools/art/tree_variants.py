#!/usr/bin/env python3
"""
Tree variety generator (bot-loop front 6, Claudio's order
2026-10-28: "fazer vários tipos diferentes de árvores, para
ficar mais parecido ao DE — todas as árvores são iguais").

Derives three additional tree TYPES so a forest mixes silhouettes
the way DE forests do. Every variant keeps the closed front-1
contract: same 300x393 canvas, canopy spanning the full canvas
width, single centre trunk/anchor — so the renderer draw math
(TREE_H / TREE_WIDE, trunk anchor) is unchanged and every type
FILLS its tile.

Types (renderer assigns one per tree deterministically from a
position hash — see treeVariant in app.js):
  classic  tree.png (existing, from tree_widen.py — untouched)
  spire    one dominant tall pine + two small saplings low at
           the sides; cooler, deeper green (derived from the
           pine source, as before)
  broad    a TRUE broadleaf tree — wide flat-topped canopy of
           rounded leaf clusters on a short forking trunk
           (own source art: tree-source-broad.png, generated
           2026-11-30 in the pine's painterly style, white-keyed
           and placed on the 300x393 canvas by /tmp/treeart-prep.py);
           warmer green
  round    a TRUE round dense-crown tree — one big spherical
           crown of oak-like leaves on a single straight trunk
           (own source art: tree-source-round.png, same origin;
           the generated tall oval was re-proportioned to round
           and its long trunk shortened to classic proportions);
           lighter yellow-green

The 2026-10-28 broad/round were recompositions of the pine and
read as pines at play size (probe treevariety-probe.md: silhouette
IoU vs classic 0.77/0.73); the new broad/round are genuinely
different species silhouettes from distinct source art.

Each type also gets the two chop-damage stages, derived with
the same thinning + notch recipe as tree_widen.py (same fixed
seeds), so the tremble -> damage -> fall -> stump sequence is
identical for every type. Per-type FOLIAGE_BOTTOM keeps thin()
off the trunk (broad/round trunks start higher than the pine's).

All transforms are deterministic and purely pixel-level
processing of our own art — no new imagery. Re-run after
replacing the source pine (and re-run tree_widen.py first for
the classic set):

    python3 tools/art/tree_variants.py
"""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
NODES = os.path.join(HERE, '..', '..', 'web-preview',
                     'assets-original', 'nodes')
sys.path.insert(0, HERE)
from tree_widen import thin, notch  # noqa: E402  (same recipe)

W, H = 300, 393
FOLIAGE_BOTTOM = 305  # rows above this are foliage (tree_widen)


def foliage_only(im, bottom=FOLIAGE_BOTTOM):
    """Mask everything below the foliage line (scaled coords)."""
    a = np.asarray(im).copy()
    cut = int(bottom * im.height / H)
    a[cut:, :, 3] = 0
    return Image.fromarray(a)


def tint(im, mult, amt):
    """Deterministic per-type colour cast baked into the art."""
    a = np.asarray(im).astype(np.float32)
    m = np.array(mult, dtype=np.float32)
    a[:, :, :3] = np.clip(a[:, :, :3] * ((1 - amt) + amt * m), 0, 255)
    return Image.fromarray(a.astype(np.uint8))


def spire(src):
    out = Image.new('RGBA', (W, H))
    tuft = foliage_only(src.resize((120, 273), Image.LANCZOS))
    out.alpha_composite(tuft, (0, H - 200))
    out.alpha_composite(tuft, (W - 120, H - 200))
    centre = src.resize((190, H), Image.LANCZOS)
    out.alpha_composite(centre, ((W - 190) // 2, 0))
    return tint(out, (0.82, 1.04, 1.18), 0.55)  # cooler/deeper


def broad(_src):
    # Own source art (see module docstring); only the tone cast
    # is baked here, as for spire.
    return tint(Image.open(os.path.join(NODES, 'tree-source-broad.png')).convert('RGBA'),
                (1.14, 1.08, 0.80), 0.50)  # warmer


def round_tree(_src):
    # Own source art (see module docstring); only the tone cast
    # is baked here, as for spire.
    return tint(Image.open(os.path.join(NODES, 'tree-source-round.png')).convert('RGBA'),
                (1.06, 1.16, 0.88), 0.45)  # lighter


# Trunk x-ranges per type for the damage notch (centre trunk).
# broad/round measured on the new source art (alpha mask, rows
# 335-385); spire is the pine's trunk as before.
TRUNKS = {'spire': (136, 164), 'broad': (131, 168), 'round': (139, 160)}

# Lowest foliage row per type: thin() must not eat the trunk.
# spire is the pine (305, as in tree_widen); broad/round measured
# on the new source art.
FOLIAGE_BOTTOMS = {'spire': 305, 'broad': 291, 'round': 302}


def main():
    src = Image.open(os.path.join(NODES, 'tree-source.png')).convert('RGBA')
    makers = {'spire': spire, 'broad': broad, 'round': round_tree}
    for name, make in makers.items():
        base = make(src)
        base.save(os.path.join(NODES, f'tree-{name}.png'))
        print(f'tree-{name}.png: {base.width}x{base.height}')
        x0, x1 = TRUNKS[name]
        rng = np.random.default_rng(20261020)
        d1 = thin(base, 0.30, rng, bottom=FOLIAGE_BOTTOMS[name])
        d1 = notch(d1, x0, x0 + 13, 338, 376)
        d1.save(os.path.join(NODES, f'tree-{name}-dmg1.png'))
        print(f'tree-{name}-dmg1.png')
        rng = np.random.default_rng(20261021)
        d2 = thin(base, 0.60, rng, bottom=FOLIAGE_BOTTOMS[name])
        d2 = notch(d2, x0, x0 + 21, 336, 380)
        d2 = notch(d2, x1 - 9, x1, 318, 340, pale=False)
        d2.save(os.path.join(NODES, f'tree-{name}-dmg2.png'))
        print(f'tree-{name}-dmg2.png')


if __name__ == '__main__':
    main()
