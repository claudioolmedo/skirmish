// Ground-detail pins (bot-loop ground-detail package, diagnosis in
// run #1079): the ground draw filled every cell with one of two
// flat checker colours, so flat ground had NO texture at any
// Quality level and Low/Medium/High were indistinguishable on the
// ground itself. The fix is presentation-only:
//   1. groundHash(gx, gy, salt) — deterministic [0,1) per cell,
//      the treeHash mixing pattern keyed on integer cell coords.
//   2. A bounded per-cell tone term (fine grain ±0.055 + 4x4-block
//      patch ±0.03, total |gtone| <= 0.085) folded into the same
//      shade() calls as the MAP-05 relief.
//   3. A speckle pass (grass tufts + light speck) gated by
//      Q.groundDetail — false at LOW, true at MEDIUM/HIGH — and
//      by on-screen cell size, fog==2 cells only.
// These pins measure the REAL groundHash extracted from app.js
// over a 200x200 lattice and the REAL LEVEL_SETTINGS from
// quality.js. They FAIL on the pre-fix tree (no groundHash, no
// groundDetail setting) and pass after. No sim file is part of
// the package; the golden hash cannot move.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { LEVEL_SETTINGS } from './quality.js';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

const fn = appJs.match(/function groundHash\(gx, gy, salt\) \{[\s\S]*?\n\}/);
assert.ok(fn, 'groundHash found in app.js');
const sandbox = { Math };
vm.createContext(sandbox);
vm.runInContext(fn[0], sandbox);
const { groundHash } = sandbox;

test('groundHash is deterministic and in [0,1)', () => {
  for (let gy = 0; gy < 50; gy++) {
    for (let gx = 0; gx < 50; gx++) {
      for (const salt of [5, 9, 21, 47]) {
        const a = groundHash(gx, gy, salt);
        const b = groundHash(gx, gy, salt);
        assert.equal(a, b, 'same cell+salt, same value');
        assert.ok(a >= 0 && a < 1, `range: ${a}`);
      }
    }
  }
});

test('groundHash spreads over the full range (no lattice degeneracy)', () => {
  const buckets = [0, 0, 0, 0];
  let sum = 0;
  const N = 200;
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const h = groundHash(gx, gy, 5);
      buckets[Math.min(3, Math.floor(h * 4))]++;
      sum += h;
    }
  }
  const total = N * N;
  for (const b of buckets) {
    assert.ok(b / total > 0.18 && b / total < 0.32,
      `quartile share out of band: ${buckets}`);
  }
  const mean = sum / total;
  assert.ok(mean > 0.47 && mean < 0.53, `mean ${mean}`);
});

test('neighbouring cells are decorrelated (grain, not stripes)', () => {
  let close = 0;
  let pairs = 0;
  for (let gy = 0; gy < 120; gy++) {
    for (let gx = 0; gx < 119; gx++) {
      const d = Math.abs(groundHash(gx, gy, 5) - groundHash(gx + 1, gy, 5));
      if (d < 0.05) close++;
      pairs++;
    }
  }
  assert.ok(close / pairs < 0.15, `adjacent-close share ${close / pairs}`);
});

test('the tone term folded into shade() is bounded by ±0.15 (g1texture, run #1130)', () => {
  for (let gy = 0; gy < 200; gy++) {
    for (let gx = 0; gx < 200; gx++) {
      const gtone = (groundHash(gx, gy, 5) - 0.5) * 0.20
        + (groundHash(gx >> 2, gy >> 2, 9) - 0.5) * 0.10;
      assert.ok(Math.abs(gtone) <= 0.15 + 1e-9, `gtone ${gtone}`);
    }
  }
  // The widened grain must actually out-read the old ±0.085 band
  // on a real share of cells, or the checker stays dominant.
  let strong = 0;
  let total = 0;
  for (let gy = 0; gy < 200; gy++) {
    for (let gx = 0; gx < 200; gx++) {
      const gtone = (groundHash(gx, gy, 5) - 0.5) * 0.20
        + (groundHash(gx >> 2, gy >> 2, 9) - 0.5) * 0.10;
      if (Math.abs(gtone) > 0.085) strong++;
      total++;
    }
  }
  assert.ok(strong / total > 0.15, `strong-grain share ${strong / total}`);
});

test('G1 intra-cell mottle is wired in the speckle pass (run #1130)', () => {
  assert.ok(appJs.includes('groundHash(gx, gy, 223 + s * 7)'), 'mottle x hash-placed');
  assert.ok(appJs.includes('groundHash(gx, gy, 229 + s * 7)'), 'mottle y hash-placed');
  assert.ok(appJs.includes('rgba(22,48,18,0.28)'), 'dark worn-earth mottle on grass (legibility floor, run #1130)');
  assert.ok(appJs.includes('rgba(208,234,164,0.22)'), 'pale dry-grass mottle on grass (legibility floor, run #1130)');
  assert.ok(appJs.includes('hw*0.34'), 'mottle legibility floor documented (hw*0.34 core width, run #1130)');
});

test('G1 mottle softening: two-layer hash-rotated ellipses, no fillRect (run #1131)', () => {
  assert.ok(appJs.includes('groundHash(gx, gy, 241 + s * 7)'), 'mottle rotation hash-placed');
  assert.ok(appJs.includes('hw * 0.30'), 'mottle halo radius hw*0.30');
  assert.ok(appJs.includes('hw * 0.19'), 'mottle core radius hw*0.19');
  assert.ok(appJs.includes('rgba(22,48,18,0.12)'), 'dark halo at low alpha');
  assert.ok(appJs.includes('rgba(208,234,164,0.10)'), 'pale halo at low alpha');
  assert.ok(appJs.includes('ctx.ellipse(mx, my'), 'mottle drawn as ellipses');
  assert.ok(!appJs.includes('ctx.fillRect(mx, my'), 'mottle no longer a hard rectangle');
});

test('app.js wires the tone term and the gated speckle pass', () => {
  assert.ok(appJs.includes('relief + gtone'), 'tone folded into flat shade()');
  assert.ok(appJs.includes('hgt * 0.09 + relief + gtone'), 'tone folded into raised shade()');
  assert.ok(appJs.includes('if (Q.groundDetail && hw >= 12)'), 'speckle pass gate');
  assert.ok(appJs.includes('if (FOG[fi] !== 2) continue;'), 'speckles only on visible cells');
});

test('v2 surfaces: shore specks, wildflowers, water shimmer are wired', () => {
  // Shoreline cells take wet-sand specks, not grass tufts.
  assert.ok(appJs.includes('const isShore = SHORE.has(fi);'), 'shore branch present');
  assert.ok(appJs.includes("groundHash(gx, gy, 81 + s * 7)"), 'shore speck placement hashed');
  // Wildflowers: sparse (~10%) hash-gated dots on plain grass.
  assert.ok(appJs.includes('groundHash(gx, gy, 71) > 0.90'), 'flower gate');
  // Water shimmer: 4-phase cycle over water/shallows only.
  assert.ok(appJs.includes('Math.floor(Date.now() / 700) % 4'), 'shimmer phase clock');
  assert.ok(appJs.includes('61 + wphase'), 'shimmer salt cycles with the phase');
  assert.ok(appJs.includes('if (tag !== 1 && tag !== 2) continue;'), 'shimmer limited to water tags');
  // Zoom-scaled tufts.
  assert.ok(appJs.includes('const tuftCount = hw >= 26 ? 3 : 2;'), 'tuft count scales with zoom');
});

test('quality settings: LOW sheds ground detail, MEDIUM/HIGH keep it', () => {
  assert.equal(LEVEL_SETTINGS.low.groundDetail, false);
  assert.equal(LEVEL_SETTINGS.medium.groundDetail, true);
  assert.equal(LEVEL_SETTINGS.high.groundDetail, true);
});

test('G5 node glints: mines sparkle and berries densify, gated by groundDetail', () => {
  assert.ok(appJs.includes('function drawNodeGlints(sx, sy, wx, wy, kind)'), 'glint overlay present');
  assert.ok(appJs.includes("if (!Q.groundDetail) return;"), 'overlay sheds at LOW');
  assert.ok(appJs.includes('Math.floor(Date.now() / 700) % 4'), 'twinkle shares the shimmer clock');
  assert.ok(appJs.includes('treeHash(wx, wy, 181 + s * 7)'), 'berry dots hash-placed per node');
  assert.ok(appJs.includes('treeHash(wx, wy, 211 + s * 7)'), 'mine glints hash-placed per node');
  assert.ok(appJs.includes("drawNodeGlints(sx, sy, wx, wy, 'gold')"), 'gold overlay wired');
  assert.ok(appJs.includes("drawNodeGlints(sx, sy, wx, wy, 'stone')"), 'stone overlay wired');
  assert.ok(appJs.includes("drawNodeGlints(sx, sy, wx, wy, 'berry')"), 'berry overlay wired');
  // The overlay must run on the sprite path too, not only the vector fallback.
  assert.ok(appJs.includes("drawSpriteW(NODE_ART.img.gold, sx, sy, 2.6) || drawSpriteW(SPRITES.gold, sx, sy, 2.6)"), 'gold sprite path falls into overlay');
});

test('v3 surfaces: ice cracks, mangrove roots, shore foam are wired', () => {
  assert.ok(appJs.includes('tag !== 6 && tag !== 7'), 'ice tags admitted to speckle pass');
  assert.ok(appJs.includes('groundHash(gx, gy, 113 + s * 7)'), 'ice crack placement hashed');
  assert.ok(appJs.includes('groundHash(gx, gy, 149 + s * 7)'), 'mangrove root placement hashed');
  assert.ok(appJs.includes('167 + wphase'), 'shore foam cycles with shimmer phase');
  assert.ok(appJs.includes("groundHash(gx, gy, 167 + wphase) > (shoreEdge ? 0.25 : 0.55)"), 'foam concentrated at the shore edge (g2shore)');
});

test('G1-special softening (run #1132): special surfaces use soft ellipses, not hard fillRect specks', () => {
  // The grass mottle lesson (g1soft, #1131 live): tiny fillRect
  // specks read as hard rectangular bands. Ice glint, mangrove
  // roots/glint, snow drift/glint, sand ripples and wet-sand shore
  // specks are now halo+core ellipses at the same legibility floor.
  assert.ok(appJs.includes('ctx.ellipse(qx, qy'), 'ice/snow glint drawn as ellipse');
  assert.ok(appJs.includes('ctx.ellipse(px, py'), 'mangrove/snow/sand/shore specks drawn as ellipses');
  assert.ok(!appJs.includes('ctx.fillRect(qx, qy'), 'glints no longer hard rectangles');
  assert.ok(!appJs.includes('ctx.fillRect(px, py, Math.max(2, hw * 0.11)'), 'mangrove roots no longer hard rectangles');
  assert.ok(!appJs.includes('ctx.fillRect(px, py, Math.max(2, hw * 0.16)'), 'snow drift no longer a hard rectangle');
  assert.ok(appJs.includes("ctx.fillStyle = 'rgba(22,48,32,0.14)';"), 'mangrove halo alpha floor present');
  assert.ok(appJs.includes("ctx.fillStyle = 'rgba(165,185,205,0.10)';"), 'snow drift halo alpha floor present');
});

test('G3 ambient: chimney wisp and construction dust are wired and gated', () => {
  assert.ok(appJs.includes('G3 ambient life'), 'ambient pass present');
  assert.ok(appJs.includes('Q.groundDetail && b.kind !== 1'), 'ambient pass gated by groundDetail');
  assert.ok(appJs.includes('rgba(232,235,238'), 'pale wisp halo colour');
  assert.ok(appJs.includes('rgba(96,104,114'), 'grey wisp core colour (contrast against roofs/grass)');
  assert.ok(appJs.includes('rgba(178,152,106'), 'tan work-dust colour');
  assert.ok(appJs.includes('b.complete && b.hpFrac > 0.999'), 'wisp only on undamaged complete buildings');
  assert.ok(appJs.includes('nowA / 3000'), 'wisp uses a slow 3000ms cycle');
  assert.ok(appJs.includes('nowA / 1300'), 'dust uses a 1300ms cycle');
  // Legibility floor (run #1112): the first cut shipped at alpha
  // <= 0.22 and was never seen live. Pin the strengthened floors
  // so a future softening cannot silently re-invisibilise it.
  assert.ok(appJs.includes('0.38 * (1 - cyc * 0.55)'), 'wisp halo alpha floor 0.38');
  assert.ok(appJs.includes('0.42 * (1 - cyc)'), 'wisp core alpha floor 0.42');
  assert.ok(appJs.includes('0.62 * (1 - cyc)'), 'dust alpha floor 0.62 (G3-final legibility)');
  assert.ok(appJs.includes('0.45 + cyc * 1.15'), 'wisp radius floor');
  assert.ok(appJs.includes('k < 3'), 'three puffs per emitter');
  // G3-final (run #1114): the wisp is a shared helper, and the
  // Town Center (KIND_TC entity, drawn by drawTC) calls it from
  // its own branch — before this the TC wisp was impossible by
  // construction. The dust is born at the footprint's front
  // edge, not the slab-swallowed base centre.
  assert.ok(appJs.includes('function drawChimneyWisp(ax, topY, seedA)'), 'wisp extracted to a helper');
  assert.ok(appJs.includes('drawChimneyWisp(ax, topY, seedA)'), 'buildings call the wisp helper');
  assert.ok(appJs.includes('drawChimneyWisp(sx, sy - 8.6 * camS, i * 1.71)'), 'TC branch calls the wisp helper at roof height (8.6 — HP-bar height 5.4 rose only to the eave, run #1114 live proof)');
  assert.ok(appJs.includes('Q.groundDetail && hp >= maxHp * 0.85'), 'TC wisp gated, threshold 85% (Scout drain makes full-HP practically never — run #1114 live proof)');
  assert.ok(appJs.includes('const baseY = ay + b.size * camS'), 'dust born at the footprint front edge');
  assert.ok(appJs.includes('baseY - cyc * 1.8 * camS'), 'dust rises 1.8 * camS from the front edge');
  assert.ok(appJs.includes('0.55 + cyc * 1.30'), 'dust radius floor (G3-final)');
});

test('G5 canopy depth (run #1135): two soft layers over the tree sprite, gated', () => {
  assert.ok(appJs.includes('function drawCanopyDepth(sx, sy, wx, wy, opts = {})'), 'canopy depth pass present');
  assert.ok(appJs.includes('G5 canopy depth'), 'canopy pass labelled');
  // The pass must shed at LOW like every cosmetic pass.
  const pass = appJs.slice(appJs.indexOf('function drawCanopyDepth'), appJs.indexOf('function drawTree('));
  assert.ok(pass.includes('if (!Q.groundDetail) return;'), 'canopy pass gated by groundDetail');
  // Two layers: a cool shadow low in the crown, a warm light high in it.
  assert.ok(pass.includes("rgba(10,32,16,0.20)"), 'canopy shadow layer colour/alpha floor');
  assert.ok(pass.includes("rgba(216,255,176,0.14)"), 'canopy light layer colour/alpha floor');
  assert.ok(pass.includes('treeHash(wx, wy, 301)'), 'canopy jitter hash-placed per tree (salt 301)');
  assert.ok(pass.includes('treeHash(wx, wy, 307)'), 'canopy jitter hash-placed per tree (salt 307)');
  // Wired on the sprite path of drawTree, after the sprite itself.
  assert.ok(appJs.includes('drawCanopyDepth(sx, sy, wx, wy, { flip, scale, rot: lean + wob, ox })'), 'canopy pass wired in drawTree sprite path');
});
