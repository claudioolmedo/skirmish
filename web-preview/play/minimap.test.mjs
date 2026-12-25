// Headless tests for minimap.js — run with:  node --test minimap.test.mjs
// (from web-preview/play/). Uses a recording stub 2D context: every
// method the renderer calls is counted, so draw behavior is assertable
// without a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createMinimap,
  worldToMinimap,
  minimapToWorld,
  viewportRect,
  cameraCenteredOn,
  renderMinimap,
  NODE_COLORS,
  ALERT_COLOR,
  MM_NODE_RING,
  NODE_COLORS_TONAL,
  nodeDotColor,
  nodeDotRadius,
  nodeDotRadiusFor,
  nodeDotShape,
  MM_FOREST_MASS,
  forestMassRadius,
  MM_FOREST_CANOPY,
  MM_FOREST_CANOPY_MULT,
  forestCanopyRadius,
  forestClusterFills,
  MM_MIN_FOREST_MASS_R,
  MM_LAND,
  MM_LAND_DIM,
  MM_BERRY_RING,
  nodeRingColor,
  MM_MIN_NODE_R,
  nodeRingWidth,
  MM_MIN_STONE_R,
  MM_BERRY_CORE,
  berryCoreRadius,
  berryOuterRingRadius,
  MM_BERRY_MASS,
  berryMassRadius,
  berryClusterFills,
  MM_GOLD_MASS,
  MM_MIN_GOLD_R,
  goldMassRadius,
  MM_STONE_MASS,
  MM_STONE_MASS_MULT,
  stoneMassRadius,
} from './minimap.js';

// Sim constants (sim/src/grid.rs): world [-100, 100), 50x50 cells of 4.
const H = 100;
const MM = { width: 220, height: 124, pad: 2 };

function makeStubCtx() {
  const calls = {
    beginPath: 0, moveTo: 0, lineTo: 0, closePath: 0, fill: 0,
    stroke: 0, clip: 0, save: 0, restore: 0, arc: 0, fillRect: 0,
    strokeRect: 0,
  };
  const ctx = { calls, fillStyle: '', strokeStyle: '', lineWidth: 1 };
  for (const name of Object.keys(calls)) {
    ctx[name] = () => { calls[name]++; };
  }
  return ctx;
}

function emptyState(extra = {}) {
  return {
    gridW: 50, gridH: 50, cellSize: 4,
    obstacles: new Uint8Array(50 * 50),
    nodes: [], buildings: [], entities: [], cam: null,
    ...extra,
  };
}

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('geometry: fit and center', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  // spanU = 400, spanV = 200 -> scale = min(216/400, 120/200) = 0.54
  assert.ok(near(g.scale, 0.54), `scale ${g.scale}`);
  assert.equal(g.cx, 110);
  assert.equal(g.cy, 62);
  assert.throws(() => createMinimap({ worldHalf: 0, width: 10, height: 10 }));
});

test('worldToMinimap: diamond corners and center', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const t = g.scale;
  const eq = ([mx, my], [ex, ey]) => assert.ok(near(mx, ex) && near(my, ey), `${mx},${my} != ${ex},${ey}`);
  eq(worldToMinimap(g, 0, 0), [110, 62]); // world center -> canvas center
  eq(worldToMinimap(g, -H, -H), [110, 62 - H * t]); // top corner
  eq(worldToMinimap(g, H, H), [110, 62 + H * t]); // bottom corner
  eq(worldToMinimap(g, -H, H), [110 - 2 * H * t, 62]); // left corner
  eq(worldToMinimap(g, H, -H), [110 + 2 * H * t, 62]); // right corner
});

test('minimapToWorld inverts worldToMinimap', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  for (const [wx, wy] of [[0, 0], [37.5, -82.25], [-100, 100], [99.9, 0.1], [-45, -45]]) {
    const [mx, my] = worldToMinimap(g, wx, wy);
    const [bx, by] = minimapToWorld(g, mx, my);
    assert.ok(near(bx, wx, 1e-9) && near(by, wy, 1e-9), `round-trip ${wx},${wy} -> ${bx},${by}`);
  }
});

test('viewportRect: centered camera maps to a rect centered on its focus', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  // Camera centered on world (10, -20) at zoom 5 over a 1000x800 view.
  const [ox, oy] = cameraCenteredOn(10, -20, 5, 1000, 800);
  assert.equal(ox, 500 - (10 - (-20)) * 5); // 350
  assert.equal(oy, 400 - ((10 + (-20)) / 2) * 5); // 425
  const r = viewportRect(g, { s: 5, ox, oy, viewW: 1000, viewH: 800 });
  // Visible iso span: u in [-70, 130], v in [-85, 75] -> 200 x 160 iso units.
  assert.ok(near(r.w, 200 * g.scale));
  assert.ok(near(r.h, 160 * g.scale));
  // The rect's center, mapped back to the world, is the camera focus.
  const [wx, wy] = minimapToWorld(g, r.x + r.w / 2, r.y + r.h / 2);
  assert.ok(near(wx, 10) && near(wy, -20), `focus ${wx},${wy}`);
});

test('renderMinimap: ground, clip and border with an empty world', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const ctx = makeStubCtx();
  renderMinimap(ctx, g, emptyState());
  assert.equal(ctx.calls.save, 1);
  assert.equal(ctx.calls.clip, 1);
  assert.equal(ctx.calls.restore, 1);
  assert.ok(ctx.calls.fill >= 1, 'ground filled');
  assert.ok(ctx.calls.stroke >= 1, 'border stroked');
  assert.equal(ctx.calls.arc, 0, 'no dots in an empty world');
  assert.equal(ctx.calls.strokeRect, 0, 'no viewport without a camera');
});

test('renderMinimap: obstacles, live nodes only, entities, viewport', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const obstacles = new Uint8Array(50 * 50);
  obstacles[10 * 50 + 10] = 1;
  obstacles[20 * 50 + 30] = 1;
  const ctx = makeStubCtx();
  renderMinimap(ctx, g, emptyState({
    obstacles,
    nodes: [
      { x: 0, y: 0, kind: 2, amount: 800 }, // gold, live
      { x: 5, y: 5, kind: 0, amount: 0 }, // depleted tree: skipped
      { x: -8, y: 3, kind: 1, amount: 125 }, // berry, live
    ],
    buildings: [
      { x: 12, y: 12, kind: 0, complete: true }, // house: filled diamond
      { x: 20, y: 20, kind: 0, complete: false }, // construction: stroked diamond
      { x: 30, y: 30, kind: 1, complete: true }, // finished farm: skipped (node draws it)
    ],
    entities: [
      { x: 1, y: 1, kind: 0, color: '#4da3ff', selected: true },
      { x: 2, y: 2, kind: 0, color: '#4da3ff' },
      { x: 0, y: 0, kind: 1, color: '#4da3ff' }, // Town Center
    ],
    cam: { s: 5, ox: 500, oy: 400, viewW: 1000, viewH: 800 },
  }));
  // arcs: 2 live nodes + gold underlay for the selected villager
  // + 2 villager dots (the TC is a fillRect) = 5.
  assert.equal(ctx.calls.arc, 5, `arc calls ${ctx.calls.arc}`);
  assert.equal(ctx.calls.fillRect, 1, 'TC square');
  assert.equal(ctx.calls.strokeRect, 1, 'viewport rect');
  // fills: ground + 2 obstacle cells + 2 nodes + 1 house + selected
  // underlay + 2 villagers + TC counted via fillRect; fill() itself:
  // ground, 2 obstacles, 2 nodes, house, underlay, 2 villagers = 9.
  assert.equal(ctx.calls.fill, 9, `fill calls ${ctx.calls.fill}`);
  // M3: two carcass node kinds (hunt + herd) extend the palette 5 -> 7.
  // Water W2 (ECO-15): the two fish node kinds extend it 7 -> 9.
  assert.equal(NODE_COLORS.length, 10);
});

// --- M7: fog/terrain base -------------------------------------------
// With fog + terrain layers present, the ground is drawn per cell
// (an affine-transformed fillRect per cell): unexplored cells in
// the shroud color, water and land shaded by fog state. The legacy
// state (no layers) must keep the old ground + obstacle rendering
// exactly — the tests above pin it; this one pins the new branch.
test('fog base: per-cell terrain under fog states (M7)', () => {
  const fills = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
    arc() {}, strokeRect() {},
    setTransform() {},
    fillRect(x, y, w, h) { fills.push({ x, y, fill: this.fillStyle }); },
  };
  const g = createMinimap({ worldHalf: 240, width: 220, height: 124, pad: 2 });
  const GW = 120, GH = 120;
  const terrain = new Uint8Array(GW * GH);
  const heights = new Uint8Array(GW * GH);
  const fog = new Uint8Array(GW * GH); // all unexplored
  terrain[5 * GW + 5] = 1; // a water cell...
  fog[5 * GW + 5] = 2;     // ...currently visible
  fog[6 * GW + 6] = 1;     // an explored land cell
  heights[6 * GW + 6] = 3;
  renderMinimap(ctx, g, {
    gridW: GW, gridH: GH, cellSize: 4,
    obstacles: new Uint8Array(GW * GH),
    terrain, heights, fog,
    nodes: [], buildings: [], entities: [], cam: null,
  });
  // One base rect per cell, in row-major cell order.
  assert.equal(fills.length, GW * GH);
  assert.equal(fills[0].fill, '#05070a', 'unexplored = shroud');
  assert.equal(fills[5 * GW + 5].fill, '#3073b0', 'visible water');
  assert.equal(fills[6 * GW + 6].fill, '#4e713b', 'explored land at height 3 (dim)');
  assert.deepEqual([fills[6 * GW + 6].x, fills[6 * GW + 6].y], [6, 6]);
});

test('fog base: shallows (terrain 2, Water W1) render as lighter water', () => {
  const fills = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
    arc() {}, strokeRect() {},
    setTransform() {},
    fillRect(x, y, w, h) { fills.push({ x, y, fill: this.fillStyle }); },
  };
  const g = createMinimap({ worldHalf: 240, width: 220, height: 124, pad: 2 });
  const GW = 120, GH = 120;
  const terrain = new Uint8Array(GW * GH);
  const heights = new Uint8Array(GW * GH);
  const fog = new Uint8Array(GW * GH);
  terrain[5 * GW + 5] = 2; // a shallows cell...
  fog[5 * GW + 5] = 2;     // ...currently visible
  terrain[6 * GW + 6] = 2; // a shallows cell...
  fog[6 * GW + 6] = 1;     // ...explored only
  renderMinimap(ctx, g, {
    gridW: GW, gridH: GH, cellSize: 4,
    obstacles: new Uint8Array(GW * GH),
    terrain, heights, fog,
    nodes: [], buildings: [], entities: [], cam: null,
  });
  assert.equal(fills[5 * GW + 5].fill, '#6dadd8', 'visible shallows = light water');
  assert.equal(fills[6 * GW + 6].fill, '#5384a5', 'explored shallows = dim light water');
});

// --- G6: tonal mosaic + supersampled backing store ------------------
// The tonal pass (mmToneColor, run #1129) was code-correct but read
// as flat green live for 20 straight runs: at the old 220x124
// backing store a terrain cell is ~1 device px and the 4x4 tonal
// patches average out. These pins hold both legs of the fix:
// (1) tonal rendering actually varies land colours, patch-coherently
//     and deterministically, and never tones the shroud;
// (2) the shipped canvas backing store is supersampled 2x so the
//     mosaic reaches the eye.
import { mmToneColor, MM_TONE_FACTORS } from './minimap.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

test('G6 tonal: land colours vary by patch, deterministically', () => {
  const seen = new Set();
  for (let gy = 0; gy < 40; gy++) {
    for (let gx = 0; gx < 40; gx++) {
      const c = mmToneColor('#466b34', gx, gy);
      assert.equal(c, mmToneColor('#466b34', gx, gy), 'deterministic');
      seen.add(c);
    }
  }
  assert.ok(seen.size >= 3, `tonal mosaic needs >=3 shades, got ${seen.size}`);
  // Patch coherence: inside one 4x4 block, at most 3 distinct shades
  // (the patch factor, plus the fine-grain extreme nudges either way).
  for (let by = 0; by < 10; by++) {
    for (let bx = 0; bx < 10; bx++) {
      const block = new Set();
      for (let gy = by * 4; gy < by * 4 + 4; gy++) {
        for (let gx = bx * 4; gx < bx * 4 + 4; gx++) block.add(mmToneColor('#466b34', gx, gy));
      }
      assert.ok(block.size <= 3, `block ${bx},${by} has ${block.size} shades`);
    }
  }
  // Factors are bounded and centred: mean exactly 1.00.
  const mean = MM_TONE_FACTORS.reduce((a, b) => a + b, 0) / MM_TONE_FACTORS.length;
  assert.ok(Math.abs(mean - 1) < 1e-9, `factor mean ${mean}`);
  assert.ok(Math.min(...MM_TONE_FACTORS) >= 0.8 && Math.max(...MM_TONE_FACTORS) <= 1.2);
});

test('G6 tonal: renderMinimap tones land but never the shroud', () => {
  const fills = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
    arc() {}, strokeRect() {}, setTransform() {},
    fillRect(x, y, w, h) { fills.push({ x, y, fill: this.fillStyle }); },
  };
  const g = createMinimap({ worldHalf: 240, width: 440, height: 248, pad: 2 });
  const GW = 120, GH = 120;
  const terrain = new Uint8Array(GW * GH);
  const heights = new Uint8Array(GW * GH);
  const fog = new Uint8Array(GW * GH);
  for (let i = 0; i < GW * GH; i++) fog[i] = 2; // all visible land
  fog[0] = 0; // one shroud cell
  renderMinimap(ctx, g, {
    gridW: GW, gridH: GH, cellSize: 4,
    obstacles: new Uint8Array(GW * GH),
    terrain, heights, fog, tonal: true,
    nodes: [], buildings: [], entities: [], cam: null,
  });
  assert.equal(fills[0].fill, '#05070a', 'shroud never toned');
  const land = new Set(fills.slice(1).map((f) => f.fill));
  assert.ok(land.size >= 3, `visible land must mosaic, got ${land.size} shades`);
});

test('G6: minimap canvas backing store is supersampled 2x', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const html = readFileSync(join(here, 'index.html'), 'utf8');
  const m = html.match(/<canvas id="minimap" width="(\d+)" height="(\d+)"/);
  assert.ok(m, 'minimap canvas tag found');
  assert.ok(Number(m[1]) >= 440 && Number(m[2]) >= 248,
    `backing store ${m[1]}x${m[2]} must be >= 440x248 (2x of the CSS box)`);
});

test('G6 node dots: tonal pass enlarges dots x1.7 and rings each live node; plain pass unchanged', () => {
  const plain = nodeDotRadius(4, 0.54, false);
  const toned = nodeDotRadius(4, 0.54, true);
  assert.ok(near(toned, plain * 1.7), `tonal radius ${toned} vs plain ${plain}`);
  assert.ok(plain >= 1.1, 'plain radius keeps the visibility floor');
  assert.equal(MM_NODE_RING, 'rgba(5, 7, 10, 0.55)');
  // v3 (#1138): the tonal centre is a brightened variant of the plain
  // colour for every kind; stone lifts to near-white and tree to a
  // vivid green so the two can no longer merge at native size.
  for (let k = 0; k < NODE_COLORS.length; k++) {
    assert.equal(nodeDotColor(k, false), NODE_COLORS[k], `plain kind ${k} unchanged`);
    assert.equal(nodeDotColor(k, true), NODE_COLORS_TONAL[k], `tonal kind ${k}`);
    assert.notEqual(NODE_COLORS_TONAL[k], NODE_COLORS[k], `tonal kind ${k} differs`);
  }
  assert.equal(NODE_COLORS_TONAL[3], '#eef1f5', 'stone reads near-white in tonal');
  assert.equal(NODE_COLORS_TONAL[0], '#4caf50', 'tree reads vivid green in tonal');
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 2, amount: 800 }, // gold, live
    { x: 5, y: 5, kind: 3, amount: 250 }, // stone, live
    { x: -8, y: 3, kind: 0, amount: 0 }, // depleted: skipped, no ring
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  // Tonal adds exactly one ring stroke per LIVE node; the gold ring
  // re-arcs, but since v6 the stone dot is a SQUARE path (fill +
  // ring), so it adds no arc.
  assert.equal(on.calls.stroke, off.calls.stroke + 2, 'one ring per live node');
  assert.equal(on.calls.arc, off.calls.arc + 1, 'v14: gold mass arc (+1) + gold ring re-arc (+1) while the stone fill arc becomes a square path (-1); v16: stone mass arc (+1); v19: stone mass is a square plate (lines, no arc)');
  assert.equal(on.calls.fill, off.calls.fill + 2, 'v14: one gold-mass fill added; v16: one stone-mass fill added');
  assert.equal(on.calls.fillRect, off.calls.fillRect, 'fillRects unchanged');
});

test('G6 node dots v4: trees draw as diamonds in the tonal pass only; other kinds keep circles', () => {
  // Shape channel: only kind 0 (tree) and only when tonal.
  // (Since v6 kind 3 is 'square' — see the v6 test below.)
  assert.equal(nodeDotShape(0, true), 'diamond');
  assert.equal(nodeDotShape(0, false), 'circle');
  for (let k = 1; k < NODE_COLORS.length; k++) {
    if (k === 3) continue;
    assert.equal(nodeDotShape(k, true), 'circle', `kind ${k} stays circular`);
  }
  // Diamond radius is x1.25 the tonal round-dot radius; circles unchanged.
  const base = nodeDotRadius(4, 0.54, true);
  assert.ok(near(nodeDotRadiusFor(0, 4, 0.54, true), base * 1.25), 'tree diamond enlarged');
  assert.ok(near(nodeDotRadiusFor(2, 4, 0.54, true), MM_MIN_GOLD_R), 'v14: gold radius floored at MM_MIN_GOLD_R');
  assert.ok(near(nodeDotRadiusFor(0, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain tree unchanged');
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 0, amount: 100 }, // tree, live
    { x: 5, y: 5, kind: 2, amount: 800 }, // gold, live
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  // Plain: both nodes are arcs (fill arc + no ring arcs off).
  assert.equal(off.calls.arc, 2, 'plain pass: two circle dots');
  // Tonal: gold = fill arc + ring arc (2 arcs); tree = diamond paths
  // (fill + ring), i.e. 4 lineTo per trace x2 traces, no tree arc.
  assert.equal(on.calls.arc, 5, 'tonal pass: gold mass + dot arcs (mass + fill + ring) + tree forest-mass + canopy arcs (v5/v14/v15)');
  assert.equal(on.calls.lineTo - off.calls.lineTo, 6, 'tree diamond traced twice (fill + ring): 3 lineTo per trace');
  assert.equal(on.calls.closePath - off.calls.closePath, 2, 'tree diamond closed twice (fill + ring)');
  // v5 (#1140): the tonal pass adds exactly one forest-mass fill
  // for the live tree node (see the v5 test below); v14 adds one
  // gold-mass fill for the live gold node; v15 adds one forest
  // canopy fill for the live tree node.
  assert.equal(on.calls.fill, off.calls.fill + 3, 'one forest-mass fill (v5) + one gold-mass fill (v14) + one forest canopy fill (v15)');
});

test('G6 node dots v5: forest mass underlay for trees in the tonal pass only', () => {
  // Mass channel: only kind 0 (tree) and only when tonal.
  assert.equal(forestMassRadius(0, 4, 0.54, false), 0, 'plain pass: no mass');
  for (let k = 1; k < NODE_COLORS.length; k++) {
    assert.equal(forestMassRadius(k, 4, 0.54, true), 0, `kind ${k} gets no mass`);
  }
  const treeR = nodeDotRadiusFor(0, 4, 0.54, true);
  // v20 (#1156): at this geometry x2.1 computes below the absolute
  // floor, so the floor governs; at a larger scale x2.1 governs.
  assert.ok(near(forestMassRadius(0, 4, 0.54, true), Math.max(treeR * 2.1, MM_MIN_FOREST_MASS_R)), 'mass radius = max(x2.1 the tree diamond, v20 floor)');
  assert.ok(near(forestMassRadius(0, 4, 2.0, true), nodeDotRadiusFor(0, 4, 2.0, true) * 2.1), 'above the floor the x2.1 factor governs');
  // The mass colour must be darker than every land colour it can
  // sit on (dark-on-light is the channel): check luminance against
  // the darkest FULL and DIM land entries.
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  assert.ok(lum(MM_FOREST_MASS) < lum('#3b5c30'), 'mass darker than darkest DIM land');
  assert.ok(lum(MM_FOREST_MASS) < lum('#4d783c'), 'mass darker than darkest FULL land');
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 0, amount: 100 }, // tree, live
    { x: 5, y: 5, kind: 0, amount: 0 }, // tree, depleted: no mass
    { x: -5, y: -5, kind: 2, amount: 800 }, // gold: forest mass no; gold mass yes (v14)
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  // Tonal adds one forest-mass arc + fill for the one live tree
  // and (v14) one gold-mass arc + fill for the gold node; here
  // arcs: gold mass+fill+ring 3, tree mass 1, tree diamond 0 arcs.
  assert.equal(on.calls.fill, off.calls.fill + 3, 'one forest-mass fill + one canopy fill (v15) + one gold-mass fill (v14)');
  assert.equal(on.calls.arc, 5, 'tonal arcs: gold mass + gold fill + gold ring + tree mass + tree canopy');
  assert.equal(off.calls.arc, 2, 'plain arcs: tree + gold circle fills');
});

test('G6 node dots v6: stone squares and bigger light-ringed berries in the tonal pass only', () => {
  // Stone takes the shape channel; plain pass untouched.
  assert.equal(nodeDotShape(3, true), 'square');
  assert.equal(nodeDotShape(3, false), 'circle');
  assert.equal(nodeDotShape(1, true), 'circle', 'berries stay round');
  // Berry size channel: x1.3 the tonal round-dot radius (v7 then
  // floors it at MM_MIN_NODE_R — see the v7 test below); plain unchanged.
  const base = nodeDotRadius(4, 0.54, true);
  assert.ok(near(nodeDotRadiusFor(1, 4, 0.54, true), Math.max(base * 1.3, MM_MIN_NODE_R)), 'berry dot enlarged x1.3, floored by v7');
  assert.ok(near(nodeDotRadiusFor(1, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain berry unchanged');
  assert.ok(near(nodeDotRadiusFor(3, 4, 0.54, true), Math.max(base, MM_MIN_STONE_R)), 'stone square half-extent floored by v7, floor raised by v8');
  // Berry ring channel: v6 gave berries a light halo; v13 retired
  // it (it merged into the pale centre band live) — dark hairline
  // in both passes now.
  assert.equal(nodeRingColor(1, true), MM_NODE_RING, 'v13: berry light halo retired');
  assert.equal(nodeRingColor(1, false), MM_NODE_RING);
  assert.equal(nodeRingColor(3, true), MM_NODE_RING, 'stone keeps the dark hairline');
  assert.notEqual(MM_BERRY_RING, MM_NODE_RING);
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 3, amount: 250 }, // stone, live
    { x: 5, y: 5, kind: 1, amount: 125 }, // berries, live
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  // Plain: two circle dots (2 fill arcs), no rings.
  assert.equal(off.calls.arc, 2, 'plain pass: two circle dots');
  // Tonal: stone = square paths (fill + ring: 3 lineTo + 1 closePath
  // per trace); berries = v9 mass arc + fill arc + ring arc (3 arcs;
  // the v8 outer separator arc was retired by v9 and the v8 centre
  // pip by v13 — both near-white channels merged live).
  assert.equal(on.calls.arc, 3, 'tonal arcs: berry mass + fill + ring (v13: no pip); v19: stone mass plate is lines, no arc');
  assert.equal(on.calls.lineTo - off.calls.lineTo, 9, 'stone square traced twice (fill + ring) + v19 stone plate traced once');
  assert.equal(on.calls.closePath - off.calls.closePath, 3, 'stone square closed twice (fill + ring) + v19 plate closed once');
  assert.equal(on.calls.stroke, off.calls.stroke + 2, 'one ring per live node (v9 retired the berry outer ring)');
  assert.equal(on.calls.fill, off.calls.fill + 2, 'v9 berry mass + v16 stone mass are the extra fills (v13 retired the pip fill)');
});

test('G6 node dots v7: stone + berries get an absolute minimum size in the tonal pass only', () => {
  // At the native test scale the v6 radii are below the floor.
  assert.ok(nodeDotRadius(4, 0.54, true) < MM_MIN_NODE_R, 'precondition: tonal base below floor');
  assert.equal(MM_MIN_NODE_R, 3.0, 'floor is 3 px half-extent');
  assert.ok(near(nodeDotRadiusFor(3, 4, 0.54, true), MM_MIN_STONE_R), 'stone floored at the v8 stone floor');
  assert.ok(near(nodeDotRadiusFor(1, 4, 0.54, true), MM_MIN_NODE_R), 'berries floored at 3 px');
  // Above the floor the v6 sizing still rules (no cap, no change).
  assert.ok(near(nodeDotRadiusFor(3, 40, 0.54, true), nodeDotRadius(40, 0.54, true)), 'large stone unchanged');
  assert.ok(near(nodeDotRadiusFor(1, 40, 0.54, true), nodeDotRadius(40, 0.54, true) * 1.3), 'large berries keep x1.3');
  // Other kinds untouched by the floor; plain pass untouched for all.
  assert.ok(near(nodeDotRadiusFor(2, 4, 0.54, true), MM_MIN_GOLD_R), 'v14: gold floored at MM_MIN_GOLD_R');
  assert.ok(near(nodeDotRadiusFor(2, 40, 0.54, true), nodeDotRadius(40, 0.54, true)), 'v14: large gold above the floor unchanged');
  assert.ok(near(nodeDotRadiusFor(0, 4, 0.54, true), nodeDotRadius(4, 0.54, true) * 1.25), 'tree diamond not floored');
  assert.ok(near(nodeDotRadiusFor(3, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain stone unchanged');
  assert.ok(near(nodeDotRadiusFor(1, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain berries unchanged');
  // Berry ring width: 2 px in tonal, 1 px everywhere else.
  assert.equal(nodeRingWidth(1, true), 1, 'v13: berry ring back to 1 px with the halo retired');
  assert.equal(nodeRingWidth(1, false), 1);
  assert.equal(nodeRingWidth(3, true), 1);
  assert.equal(nodeRingWidth(2, true), 1);
  // Render-level: with berries last, the stub ctx ends at lineWidth 2
  // in the tonal pass and stays 1 in the plain pass (no rings drawn).
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 3, amount: 250 },
    { x: 5, y: 5, kind: 1, amount: 125 },
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  assert.equal(off.lineWidth, 1, 'plain pass never widens a ring');
  const on = makeStubCtx();
  const widthsAtStroke = [];
  const origStroke = on.stroke;
  on.stroke = () => { widthsAtStroke.push(on.lineWidth); origStroke(); };
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  assert.ok(!widthsAtStroke.includes(2), 'v13: no 2 px ring remains (the berry halo width retired with the halo)');
  assert.ok(widthsAtStroke.includes(1), 'tonal rings stay 1 px');
});

test('G6 node dots v8/v9: stone floor 4.5 px; berry centre pip kept, outer ring retired by v9 (tonal only)', () => {
  assert.equal(MM_MIN_STONE_R, 4.5, 'stone floor is 4.5 px half-extent');
  assert.ok(near(nodeDotRadiusFor(3, 4, 0.54, true), 4.5), 'stone floored at 4.5 px');
  assert.ok(near(nodeDotRadiusFor(1, 4, 0.54, true), MM_MIN_NODE_R), 'berries keep the 3 px floor');
  assert.ok(near(nodeDotRadiusFor(3, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain stone unchanged');
  // Berry separation helpers: tonal berries only.
  const r = nodeDotRadiusFor(1, 4, 0.54, true);
  assert.equal(berryCoreRadius(1, true, r), 0, 'v13: berry centre pip retired (merged into the pale centre band live)');
  assert.equal(berryCoreRadius(1, false, r), 0, 'no core in the plain pass');
  assert.equal(berryCoreRadius(3, true, r), 0, 'no core for stone');
  assert.equal(berryOuterRingRadius(1, true, r), 0, 'v9: outer separator retired (it merged into a dark blob live)');
  assert.equal(berryOuterRingRadius(1, false, r), 0, 'no outer ring in the plain pass');
  assert.equal(berryOuterRingRadius(2, true, r), 0, 'no outer ring for gold');
  assert.notEqual(MM_BERRY_CORE, MM_BERRY_RING, 'core differs from the halo ring');
});

test('G6 node dots v9/v10: berries get a vivid pink patch-mass underlay (tonal only)', () => {
  const r = nodeDotRadiusFor(1, 4, 0.54, true);
  assert.ok(near(berryMassRadius(1, 4, 0.54, true), r * 2.4), 'v10: berry mass is x2.4 the dot radius (closes the patch centre)');
  assert.ok(berryMassRadius(1, 4, 0.54, true) > r * 2, 'v10: mass discs overlap across a one-cell inter-bush gap');
  assert.equal(berryMassRadius(1, 4, 0.54, false), 0, 'no berry mass in the plain pass');
  assert.equal(berryMassRadius(0, 4, 0.54, true), 0, 'no berry mass for trees (forest has its own)');
  assert.equal(berryMassRadius(3, 4, 0.54, true), 0, 'no berry mass for stone');
  assert.notEqual(MM_BERRY_MASS, MM_FOREST_MASS, 'berry mass is not the forest dark green');
  assert.notEqual(MM_BERRY_MASS, nodeDotColor(1, true), 'berry mass differs from the bright dot on top');
  // Render-level: one live berry in tonal adds exactly one mass
  // arc + one mass fill over the plain pass's single dot.
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [{ x: 5, y: 5, kind: 1, amount: 125 }];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  assert.equal(off.calls.arc, 1, 'plain pass: one berry dot');
  assert.equal(on.calls.arc, 3, 'tonal arcs: berry mass + fill + ring (v13: pip retired)');
});

test('G6 node dots v11: berry cluster centre fill closes the ring hole (tonal only)', () => {
  // A ring of bushes like the live patch (#1147: hole ~7-8 px wide
  // at the centre of a ~17 px patch): one fill at the centroid,
  // reaching the farthest bush, so the centre is covered.
  const ring = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ring.push({ x: 50 + 6 * Math.cos(a), y: 50 + 6 * Math.sin(a) });
  }
  const fills = berryClusterFills(ring, 14.4);
  assert.equal(fills.length, 1, 'one fill for one linked cluster');
  assert.ok(near(fills[0].x, 50, 1e-6) && near(fills[0].y, 50, 1e-6), 'fill sits at the cluster centroid');
  assert.ok(fills[0].r >= 6 - 1e-6, 'fill reaches the ring bushes (centre hole covered)');
  // Pairs and singles never fill (v10 behaviour preserved).
  assert.equal(berryClusterFills(ring.slice(0, 2), 14.4).length, 0, 'a pair gets no centre fill');
  assert.equal(berryClusterFills([ring[0]], 14.4).length, 0, 'a single bush gets no centre fill');
  // Two far-apart clusters fill independently.
  const far = ring.map((p) => ({ x: p.x + 100, y: p.y }));
  assert.equal(berryClusterFills([...ring, ...far], 14.4).length, 2, 'two clusters, two fills');
  // Render-level: a 6-bush ring in tonal adds exactly one fill arc
  // over the per-bush arcs; the plain pass adds none.
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    nodes.push({ x: 10 * Math.cos(a), y: 10 * Math.sin(a), kind: 1, amount: 125 });
  }
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  assert.equal(off.calls.arc, 6, 'plain pass: six berry dots, no fills');
  assert.equal(on.calls.arc, 6 * 3 + 1, 'tonal arcs: per-bush mass/dot/ring (v13: no pip) + one cluster fill');
});

test('G6 node dots v12: berry cluster fill paints AFTER every forest-mass underlay', () => {
  // v11 painted the cluster fill before the node loop, so a tree's
  // dark forest-mass disc could overpaint the patch centre (live
  // #1147/#1148: dark residual hole at the centre). Record the
  // fillStyle of every arc-fill in order and pin the v12 order:
  // all MM_FOREST_MASS fills precede the LAST MM_BERRY_MASS fill
  // (the cluster fill), and berry dots paint after it.
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    nodes.push({ x: 10 * Math.cos(a), y: 10 * Math.sin(a), kind: 1, amount: 125 });
  }
  // A tree right at the patch centre — the v11 hole suspect.
  nodes.push({ x: 0, y: 0, kind: 0, amount: 200 });
  const order = [];
  const ctx = makeStubCtx();
  const origFill = ctx.fill;
  ctx.fill = () => { order.push(ctx.fillStyle); origFill(); };
  renderMinimap(ctx, g, emptyState({ nodes, tonal: true }));
  const lastForest = order.lastIndexOf(MM_FOREST_MASS);
  const lastBerryMass = order.lastIndexOf(MM_BERRY_MASS);
  assert.ok(lastForest >= 0, 'forest mass painted');
  assert.ok(lastBerryMass > lastForest, 'cluster fill is the last mass fill, after all forest mass');
  // Arc totals unchanged from v11: 6 berries x4 + 1 fill + 1 tree mass arc (its diamond dot/ring use lines, not arcs).
  assert.equal(ctx.calls.arc, 6 * 3 + 1 + 2, 'v12 order, v13 arc count (pip retired): per-bush mass/dot/ring + cluster fill + tree mass + tree canopy (v15)');
  // Plain pass: no mass, no fill, order trivially dot-only.
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  assert.equal(off.calls.arc, 7, 'plain pass: six berry dots + one tree dot, no fills');
});

test('G6 node dots v14: gold gets a patch-mass underlay + dot floor (tonal only)', () => {
  // Live #1150: gold 4/10 — 1-2 px pale specks, weakest type, no
  // mass channel and no size floor (every other patch resource
  // already had one: forest v5, stone v6-v8, berries v9-v13).
  const r = nodeDotRadiusFor(2, 4, 0.54, true);
  assert.equal(MM_MIN_GOLD_R, 3.0, 'gold floor is 3.0 px (the berry floor)');
  assert.ok(near(r, Math.max(nodeDotRadius(4, 0.54, true), MM_MIN_GOLD_R)), 'gold dot floored at MM_MIN_GOLD_R');
  assert.ok(near(goldMassRadius(2, 4, 0.54, true), r * 2.1), 'v14: gold mass is x2.1 the dot radius (the forest multiplier)');
  assert.ok(goldMassRadius(2, 4, 0.54, true) > r * 2, 'v14: mass discs overlap across a one-cell inter-node gap');
  assert.equal(goldMassRadius(2, 4, 0.54, false), 0, 'no gold mass in the plain pass');
  assert.equal(goldMassRadius(0, 4, 0.54, true), 0, 'no gold mass for trees');
  assert.equal(goldMassRadius(1, 4, 0.54, true), 0, 'no gold mass for berries');
  assert.equal(goldMassRadius(3, 4, 0.54, true), 0, 'no gold mass for stone');
  assert.notEqual(MM_GOLD_MASS, MM_FOREST_MASS, 'gold mass is not the forest dark green');
  assert.notEqual(MM_GOLD_MASS, MM_BERRY_MASS, 'gold mass is not the berry pink');
  assert.notEqual(MM_GOLD_MASS, nodeDotColor(2, true), 'gold mass differs from the bright dot on top');
  assert.ok(near(nodeDotRadiusFor(2, 4, 0.54, false), nodeDotRadius(4, 0.54, false)), 'plain gold unchanged');
  // Render-level: one live gold node in tonal adds exactly one
  // mass arc over the plain pass (dot + ring already counted).
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [{ x: 5, y: 5, kind: 2, amount: 800 }];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  assert.equal(off.calls.arc, 1, 'plain pass: one gold dot');
  assert.equal(on.calls.arc, 3, 'tonal arcs: gold mass + dot + ring');
});

test('G6 node dots v15: forest canopy core over the mass (tonal only)', () => {
  // Canopy channel: only kind 0 (tree) and only when tonal.
  assert.equal(forestCanopyRadius(0, 4, 0.54, false), 0, 'plain pass: no canopy');
  for (let k = 1; k < NODE_COLORS.length; k++) {
    assert.equal(forestCanopyRadius(k, 4, 0.54, true), 0, `kind ${k} gets no canopy`);
  }
  const treeR = nodeDotRadiusFor(0, 4, 0.54, true);
  assert.ok(near(forestCanopyRadius(0, 4, 0.54, true), Math.min(treeR * MM_FOREST_CANOPY_MULT, forestMassRadius(0, 4, 0.54, true) * 0.85)), 'canopy radius = min(x2.2 the tree diamond, 0.85 of the mass) — v21 (was x1.15 in v15)');
  assert.ok(forestCanopyRadius(0, 4, 0.54, true) < forestMassRadius(0, 4, 0.54, true), 'canopy sits inside the mass (dark rim survives)');
  // Two-tone separation: canopy is lighter than the mass and
  // differs from every land colour it can sit on.
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  assert.ok(lum(MM_FOREST_CANOPY) > lum(MM_FOREST_MASS), 'canopy lighter than the mass');
  assert.notEqual(MM_FOREST_CANOPY, MM_FOREST_MASS, 'canopy is not the mass colour');
  assert.notEqual(MM_FOREST_CANOPY, nodeDotColor(0, true), 'canopy differs from the vivid diamond on top');
  // Render-level + paint order: canopy fill comes after the mass
  // fill for the same tree and before the diamond dot.
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [{ x: 0, y: 0, kind: 0, amount: 100 }];
  const order = [];
  const ctx = makeStubCtx();
  const origFill = ctx.fill;
  ctx.fill = () => { order.push(ctx.fillStyle); origFill(); };
  renderMinimap(ctx, g, emptyState({ nodes, tonal: true }));
  const massAt = order.indexOf(MM_FOREST_MASS);
  const canopyAt = order.indexOf(MM_FOREST_CANOPY);
  assert.ok(massAt >= 0 && canopyAt > massAt, 'canopy painted after the mass');
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  // Plain tree dot is one circle arc; tonal tree is mass arc +
  // canopy arc + a diamond path (no dot arc) — net +1 arc, +2 fills.
  assert.equal(off.calls.arc, 1, 'plain pass: one tree dot arc');
  assert.equal(ctx.calls.arc, 2, 'tonal arcs: mass + canopy for one tree');
  assert.equal(ctx.calls.fill, off.calls.fill + 2, 'tonal adds mass + canopy fills for one tree');
});

test('G6 node dots v20: forest mass floor + canopy hue out of the land family (tonal only)', () => {
  // Live #1155 forest 6/10 (weakest type); live #1156 forest 1/10 —
  // 3 lone trees near the base invisible on the minimap. Diagnosis
  // (probe of the real renderMinimap): the mass paints and is the
  // darkest colour on the map, but at live scale it computes to
  // ~4.9 px backing (~2.5 px CSS) and the v15 canopy sat inside
  // the land luminance/hue family. v20: absolute mass floor +
  // canopy hue channel.
  const hue = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d === 0) return 0;
    if (mx === r) return 60 * (((g - b) / d) % 6);
    if (mx === g) return 60 * ((b - r) / d + 2);
    return 60 * ((r - g) / d + 4);
  };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  // Floor: at the test geometry the unfloored radius is ~4.9 px.
  assert.ok(MM_MIN_FOREST_MASS_R >= 6.0, 'v20: forest mass floor at least 6 px');
  assert.equal(forestMassRadius(0, 4, 0.54, true), MM_MIN_FOREST_MASS_R, 'v20: floor governs at small scale');
  assert.equal(forestMassRadius(0, 4, 0.54, false), 0, 'v20: no mass in the plain pass');
  // Canopy hue: at least 30 degrees clear of EVERY land colour,
  // FULL and DIM (tone factors scale RGB and never move hue, so
  // this separation holds at every tone step).
  const canopyHue = hue(MM_FOREST_CANOPY);
  for (const hex of [...MM_LAND, ...MM_LAND_DIM]) {
    assert.ok(hueDist(canopyHue, hue(hex)) >= 30, `v20: canopy hue ${canopyHue.toFixed(0)}deg is 30deg+ clear of land ${hex} (${hue(hex).toFixed(0)}deg)`);
  }
  // Two-tone body survives: canopy still lighter than the mass and
  // distinct from the vivid diamond on top.
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  assert.ok(lum(MM_FOREST_CANOPY) > lum(MM_FOREST_MASS), 'v20: canopy still lighter than the mass');
  assert.ok(hueDist(canopyHue, hue(nodeDotColor(0, true))) >= 15, 'v20: canopy hue distinct from the vivid diamond');
});

test('G6 node dots v16: stone gets a patch-mass underlay (tonal only)', () => {
  // Live #1151: stone 6/10 — the weakest type after the forest
  // fix. Every other patch resource already had a mass channel
  // (forest v5, berries v9, gold v14); stone's near-white square
  // sat on bare land with only its hairline ring.
  const r = nodeDotRadiusFor(3, 4, 0.54, true);
  assert.equal(r, MM_MIN_STONE_R, 'stone square floored at MM_MIN_STONE_R');
  assert.ok(near(stoneMassRadius(3, 4, 0.54, true), r * MM_STONE_MASS_MULT), 'v18: stone mass is xMM_STONE_MASS_MULT the square half-extent');
  assert.ok(MM_STONE_MASS_MULT >= 2.2, 'v18: mass factor at gold-body order (x2.1+) so a slate rim clears the square');
  assert.ok(stoneMassRadius(3, 4, 0.54, true) > r * Math.SQRT2, 'v16: mass disc backs the whole square, corners included');
  assert.equal(stoneMassRadius(3, 4, 0.54, false), 0, 'no stone mass in the plain pass');
  for (const k of [0, 1, 2, 4, 5]) {
    assert.equal(stoneMassRadius(k, 4, 0.54, true), 0, `no stone mass for kind ${k}`);
  }
  assert.notEqual(MM_STONE_MASS, MM_FOREST_MASS, 'stone mass is not the forest dark green');
  assert.notEqual(MM_STONE_MASS, MM_BERRY_MASS, 'stone mass is not the berry pink');
  assert.notEqual(MM_STONE_MASS, MM_GOLD_MASS, 'stone mass is not the gold amber');
  assert.notEqual(MM_STONE_MASS, nodeDotColor(3, true), 'stone mass differs from the near-white square on top');
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  assert.ok(lum(MM_STONE_MASS) < lum(nodeDotColor(3, true)), 'stone mass is darker than the square (dark body, light block)');
  // v17 (#1153): the v16 slate (#454b54, lum ~73) merged into black
  // fog live — the body must clear a mid-slate floor so it separates
  // from fog while staying well under the near-white square.
  assert.ok(lum(MM_STONE_MASS) > 100, 'v17: stone mass is a mid slate, separable from black fog');
  assert.ok(lum(MM_STONE_MASS) < 180, 'v17: stone mass stays a body tone, not a second bright dot');
  // v22 (#1158): the plate takes the HUE channel — live #1157/#1158
  // read the achromatic slate as building grey ("stone and building
  // grey are effectively the same colour"). The plate's hue must sit
  // in the blue family, 30deg+ clear of every building grey/parchment
  // and land hue, while its blue channel clearly dominates (the old
  // slate was near-neutral: b-r was only ~21 of 255).
  const hue = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d === 0) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return h * 60 < 0 ? h * 60 + 360 : h * 60;
  };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  const stoneHue = hue(MM_STONE_MASS);
  assert.ok(stoneHue >= 185 && stoneHue <= 235, `v22: stone plate hue is blue-family (${stoneHue.toFixed(0)}deg)`);
  const sn = parseInt(MM_STONE_MASS.slice(1), 16);
  assert.ok(((sn & 255) - ((sn >> 16) & 255)) >= 40, 'v22: stone plate blue channel dominates red by 40+ (was ~21 for the grey slate)');
  for (const hex of ['#e8e3d5', '#7a7a72', '#8d8578', '#8a6b42']) {
    assert.ok(hueDist(stoneHue, hue(hex)) >= 30, `v22: stone hue 30deg+ clear of building colour ${hex}`);
  }
  // The one blue-grey building kind (#6f6f76) is near-neutral
  // (saturation ~0.06); the plate must be far more chromatic so
  // the two never merge the way the old neutral slate did.
  const sat = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const mx = Math.max((n >> 16) & 255, (n >> 8) & 255, n & 255);
    const mn = Math.min((n >> 16) & 255, (n >> 8) & 255, n & 255);
    return mx === 0 ? 0 : (mx - mn) / mx;
  };
  assert.ok(sat(MM_STONE_MASS) >= 4 * sat('#6f6f76'), 'v22: stone plate is 4x+ more chromatic than the blue-grey building kind');
  // Render-level: one live stone node in tonal adds exactly one
  // mass arc over the plain pass (square dot + ring use lines).
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [{ x: 5, y: 5, kind: 3, amount: 800 }];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  // Plain stone is a circle dot (1 arc); tonal stone is a square
  // path (0 arcs) plus the v19 mass PLATE (lines, 0 arcs) — the
  // mass is the one extra fill, traced as a square.
  assert.equal(off.calls.arc, 1, 'plain pass: one stone circle dot arc');
  assert.equal(on.calls.arc, 0, 'v19 tonal arcs: none — stone dot, ring and mass plate are all square paths');
  assert.equal(on.calls.fill, off.calls.fill + 1, 'tonal adds exactly the stone mass fill');
  assert.equal(on.calls.lineTo - off.calls.lineTo, 9, 'v19: stone plate + dot + ring = three square traces');
  assert.equal(on.calls.closePath - off.calls.closePath, 3, 'v19: three square traces, three closes');
});

test('G6 node dots v21: canopy carries the forest mark + cluster fill (tonal only)', () => {
  // Live #1157: a real 7-tree grove on the confirmed v20 build
  // scored forest 2/10, isolated 1/10 — "tiny dark-green blob,
  // easily missed". Raster probe of the real renderMinimap
  // (Tiny geometry): forest paints solid but the canopy was
  // only 6.4% of forest px; 77% was the darkest mass, so the
  // mark reads as darkness/shadow, not forest. v21: canopy
  // radius x2.2 capped at 0.85 of the mass + canopy cluster
  // fills for 3+ linked trees.
  assert.ok(MM_FOREST_CANOPY_MULT >= 2.2, 'v21: canopy factor at least x2.2');
  assert.ok(forestCanopyRadius(0, 4, 0.4542, true) >= 5.0, 'v21: canopy radius >= 5 px at live Tiny scale (was 2.69)');
  assert.ok(forestCanopyRadius(0, 4, 0.4542, true) < forestMassRadius(0, 4, 0.4542, true), 'v21: dark rim survives at live scale');
  assert.ok(forestCanopyRadius(0, 4, 2.0, true) < forestMassRadius(0, 4, 2.0, true), 'v21: dark rim survives at large scale (cap governs)');
  // Cluster grouping: 3 linked trees earn one fill; a pair and a
  // lone tree earn none; far trees form their own cluster.
  const pts = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }, { x: 100, y: 100 }];
  const fills = forestClusterFills(pts, 12);
  assert.equal(fills.length, 1, 'v21: one fill for the linked trio');
  assert.ok(fills[0].r > 0, 'v21: fill reaches the farthest tree');
  assert.equal(forestClusterFills(pts.slice(0, 2), 12).length, 0, 'v21: no fill for a pair');
  // Render-level: 3 linked trees in tonal add exactly one canopy
  // cluster-fill arc over a lone-tree render scaled per tree —
  // counted directly: 3 trees tonal = 3 mass + 3 canopy + 1 fill
  // arcs; plain = 3 dot arcs and no fills.
  const g = createMinimap({ worldHalf: H, ...MM });
  const nodes = [
    { x: 0, y: 0, kind: 0, amount: 100 },
    { x: 4, y: 0, kind: 0, amount: 100 },
    { x: 0, y: 4, kind: 0, amount: 100 },
  ];
  const off = makeStubCtx();
  renderMinimap(off, g, emptyState({ nodes }));
  const on = makeStubCtx();
  renderMinimap(on, g, emptyState({ nodes, tonal: true }));
  assert.equal(off.calls.arc, 3, 'plain pass: three tree dot arcs');
  assert.equal(on.calls.arc, 7, 'v21 tonal arcs: 3 mass + 3 canopy + 1 cluster fill');
  const two = makeStubCtx();
  renderMinimap(two, g, emptyState({ nodes: nodes.slice(0, 2), tonal: true }));
  assert.equal(two.calls.arc, 4, 'v21: a pair gets mass + canopy only, no cluster fill');
});

test('renderMinimap: the INF-01 alert X paints only while its blink is lit', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const base = makeStubCtx();
  renderMinimap(base, g, emptyState());
  const lit = makeStubCtx();
  renderMinimap(lit, g, emptyState({ alert: { x: 10, y: -20, on: true } }));
  // The X is two crossed strokes: +1 stroke, +2 moveTo, +2 lineTo.
  assert.equal(lit.calls.stroke, base.calls.stroke + 1);
  assert.equal(lit.calls.moveTo, base.calls.moveTo + 2);
  assert.equal(lit.calls.lineTo, base.calls.lineTo + 2);
  const dark = makeStubCtx();
  renderMinimap(dark, g, emptyState({ alert: { x: 10, y: -20, on: false } }));
  assert.deepEqual(dark.calls, base.calls);
  assert.equal(ALERT_COLOR, '#e8402f');
});
