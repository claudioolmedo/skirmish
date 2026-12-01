// Tree variety regression pins (bot-loop front 6, Claudio's
// order 2026-10-28: "fazer vários tipos diferentes de árvores,
// para ficar mais parecido ao DE — todas as árvores são
// iguais").
//
// Before this front every tree drew the same widened-pine
// sprite; the only per-tree differences were a flip, a ±8%
// scale and a 10% tint bucket — live, every forest still read
// as one stamped tree. Now four TYPES with distinct
// silhouettes/tones (classic, spire, broad, round) are assigned
// per tree. These pins keep: (1) the assignment deterministic
// (position hash — a tree must never change type between
// frames, damage stages or its fall); (2) every type's art on
// the closed front-1 contract (same 300x393 canvas as the
// classic, so TREE_H/TREE_WIDE draw math and the filled-tile
// read are unchanged); (3) the damage-stage sequence present
// for every type; (4) the change presentation-only (no sim
// file is part of it — treefeedback.test.mjs pins the sim
// stand geometry separately and stays untouched).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');
const nodesDir = join(here, '..', 'assets-original', 'nodes');

const TYPES = [
  ['tree', 'treeSpire', 'treeBroad', 'treeRound'],
  ['tree.png', 'tree-spire.png', 'tree-broad.png', 'tree-round.png'],
];

test('four tree types are loaded as node art, each with both damage stages', () => {
  for (const stem of ['tree-spire', 'tree-broad', 'tree-round']) {
    for (const suffix of ['', '-dmg1', '-dmg2']) {
      assert.match(appJs, new RegExp(`'${stem}${suffix}\\.png'`), `${stem}${suffix}.png is in NODE_ART_FILES`);
      assert.ok(existsSync(join(nodesDir, `${stem}${suffix}.png`)), `${stem}${suffix}.png exists`);
    }
  }
});

test('every variant art file is on the classic canvas contract (300x393)', () => {
  // Same canvas => same aspect => the filled-tile draw math
  // pinned by treefeedback.test.mjs holds for every type.
  for (const stem of ['tree', 'tree-spire', 'tree-broad', 'tree-round']) {
    for (const suffix of ['', '-dmg1', '-dmg2']) {
      const png = readFileSync(join(nodesDir, `${stem}${suffix}.png`));
      assert.equal(png.readUInt32BE(16), 300, `${stem}${suffix}.png width`);
      assert.equal(png.readUInt32BE(20), 393, `${stem}${suffix}.png height`);
    }
  }
});

test('the type assignment is a deterministic position hash (presentation only)', () => {
  assert.match(appJs, /function treeVariant\(x, y\) \{\s+return Math\.floor\(treeHash\(x, y, 21\) \* TREE_VARIANTS\.length\);/,
    'treeVariant derives the type from treeHash(x, y, 21)');
  assert.match(appJs, /const TREE_VARIANTS = \[/, 'the variant table exists');
  for (const key of TYPES[0]) assert.match(appJs, new RegExp(`'${key}'`), `${key} is in TREE_VARIANTS`);
  // Standing and falling draws agree on the type, or a tree
  // would change species mid-fall.
  assert.match(appJs, /treeStageImage\(frac, treeVariant\(wx, wy\)\)/, 'drawTree uses its tree variant');
  assert.match(appJs, /treeStageImage\(f\.stage === 0 \? 1 : f\.stage === 1 \? 0\.5 : 0\.2, treeVariant\(f\.x, f\.y\)\)/,
    'drawFallingTree uses the same variant for the same position');
});

test('an unloaded variant falls back to the classic set, never to nothing', () => {
  const fn = appJs.match(/function treeStageImage\(frac, variant = 0\) \{[\s\S]*?\n\}/);
  assert.ok(fn, 'treeStageImage found');
  assert.match(fn[0], /NODE_ART\.img\.tree/, 'classic fallback is in treeStageImage');
});

// Minimal PNG reader (8-bit, non-interlaced, colour types 0/2/6)
// so the tests below can look at the art itself instead of only
// at file names. The variant PNGs are written by PIL, which
// produces exactly this shape.
function readPngAlpha(path) {
  const buf = readFileSync(path);
  assert.equal(buf.readUInt32BE(0), 0x89504E47, 'PNG signature');
  let pos = 8; let width; let height; let colorType; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      assert.equal(data[8], 8, '8-bit PNG');
      assert.equal(data[12], 0, 'non-interlaced PNG');
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = { 0: 1, 2: 3, 6: 4 }[colorType];
  assert.ok(bpp, `supported colour type, got ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const alpha = new Uint8Array(width * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      const v = row[i];
      if (filter === 0) out[i] = v;
      else if (filter === 1) out[i] = (v + a) & 0xFF;
      else if (filter === 2) out[i] = (v + b) & 0xFF;
      else if (filter === 3) out[i] = (v + ((a + b) >> 1)) & 0xFF;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
        out[i] = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xFF;
      } else throw new Error(`unknown PNG filter ${filter}`);
    }
    for (let x = 0; x < width; x++) {
      alpha[y * width + x] = colorType === 6 ? out[x * 4 + 3]
        : colorType === 2 ? 255 : out[x];
    }
    prev = out;
  }
  return { width, height, alpha };
}

const VARIANT_FILES = {
  classic: 'tree.png', spire: 'tree-spire.png',
  broad: 'tree-broad.png', round: 'tree-round.png',
};

function playSizeMask(file) {
  // Silhouette at the size a player actually sees (60x79 px,
  // INITIAL_S = 8): nearest-sampled alpha, same as the probe
  // that caught the 2026-10-28 broad/round reading as pines.
  const { width, height, alpha } = readPngAlpha(join(nodesDir, file));
  const mask = new Uint8Array(60 * 79);
  for (let y = 0; y < 79; y++) {
    for (let x = 0; x < 60; x++) {
      const sx = Math.floor(x * width / 60);
      const sy = Math.floor(y * height / 79);
      mask[y * 60 + x] = alpha[sy * width + sx] > 8 ? 1 : 0;
    }
  }
  return mask;
}

function silhouetteIou(a, b) {
  let inter = 0; let union = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) inter++;
    if (a[i] || b[i]) union++;
  }
  return inter / union;
}

test('the four variant silhouettes are genuinely distinct at play size', () => {
  // Pins the treevariety probe (run #635): the 2026-10-28
  // broad/round were recompositions of the pine, silhouette IoU
  // vs classic 0.75/0.72 at 60x79 — players correctly read the
  // forest as "only classic pines". Distinct species must stay
  // under 0.70 against every other variant, not just classic.
  const masks = {};
  for (const [name, file] of Object.entries(VARIANT_FILES)) {
    masks[name] = playSizeMask(file);
  }
  const names = Object.keys(masks);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const iou = silhouetteIou(masks[names[i]], masks[names[j]]);
      assert.ok(iou < 0.70,
        `${names[i]} vs ${names[j]} silhouette IoU ${iou.toFixed(3)} >= 0.70 — variants read as the same tree`);
    }
  }
});

test('every base variant fills its tile (alpha spans most of the canvas)', () => {
  for (const [name, file] of Object.entries(VARIANT_FILES)) {
    const { width, height, alpha } = readPngAlpha(join(nodesDir, file));
    let minX = width; let maxX = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (alpha[y * width + x] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    assert.ok(maxX - minX + 1 >= 270,
      `${name} alpha spans only ${maxX - minX + 1}/300 px — the tree does not fill its tile`);
  }
});

test('damage stages strictly thin the foliage for every type', () => {
  for (const [name, file] of Object.entries(VARIANT_FILES)) {
    const counts = ['', '-dmg1', '-dmg2'].map((suffix) => {
      const stem = file.replace(/\.png$/, '');
      const { alpha } = readPngAlpha(join(nodesDir, `${stem}${suffix}.png`));
      let n = 0;
      for (let i = 0; i < alpha.length; i++) if (alpha[i] > 8) n++;
      return n;
    });
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2],
      `${name} foliage pixels must strictly decrease base -> dmg1 -> dmg2, got ${counts.join(' -> ')}`);
  }
});
