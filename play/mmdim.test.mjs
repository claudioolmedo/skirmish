// Minimap explored-terrain DIM palette floor (mmdim, bot-loop #635).
//
// The mmretention probe proved the old MM_*_DIM ramp read as black:
// 1.43-2.37:1 vs the shroud, painted as ~1 px diamonds, so explored
// terrain never showed on the minimap although the main view showed
// it dimmed. The fix lifts DIM toward the main view's effective
// explored brightness (FULL veiled 25% toward the main view's veil
// colour #06080c) and lifts the lowest FULL elevations so the
// DIM-vs-FULL gap survives. These tests pin the floor: every DIM
// entry must clear 2.5:1 vs SHROUD_COLOR and stay strictly dimmer
// than its FULL counterpart. They FAIL on pristine origin/main
// c03c5fa (darkest DIM 1.43:1) and PASS with the fix.
// Run with:  node --test mmdim.test.mjs   (from web-preview/play/)

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createMinimap,
  renderMinimap,
  SHROUD_COLOR,
  MM_LAND, MM_LAND_DIM,
  MM_WATER, MM_WATER_DIM,
  MM_SHALLOWS, MM_SHALLOWS_DIM,
  MM_DIRT, MM_DIRT_DIM,
  MM_SAND, MM_SAND_DIM,
  MM_SNOW, MM_SNOW_DIM,
  MM_ICE, MM_ICE_DIM,
  MM_ICE_NAV, MM_ICE_NAV_DIM,
  MM_BEACH, MM_BEACH_DIM,
  MM_MANGROVE, MM_MANGROVE_DIM,
} from './minimap.js';

// Every (FULL, DIM) pair in the palette, land by elevation.
const PAIRS = [
  ...MM_LAND.map((full, i) => [`LAND[${i}]`, full, MM_LAND_DIM[i]]),
  ['WATER', MM_WATER, MM_WATER_DIM],
  ['SHALLOWS', MM_SHALLOWS, MM_SHALLOWS_DIM],
  ['DIRT', MM_DIRT, MM_DIRT_DIM],
  ['SAND', MM_SAND, MM_SAND_DIM],
  ['SNOW', MM_SNOW, MM_SNOW_DIM],
  ['ICE', MM_ICE, MM_ICE_DIM],
  ['ICE_NAV', MM_ICE_NAV, MM_ICE_NAV_DIM],
  ['BEACH', MM_BEACH, MM_BEACH_DIM],
  ['MANGROVE', MM_MANGROVE, MM_MANGROVE_DIM],
];

// Relative luminance + contrast ratio (WCAG formula, as the probe used).
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}
function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('mmdim: every DIM entry clears 2.5:1 vs the shroud', () => {
  // The point where 1 px cells stop reading as black (probe: the
  // old darkest DIM was 1.43:1; the fix's darkest is 2.65:1).
  for (const [name, , dim] of PAIRS) {
    const c = contrast(dim, SHROUD_COLOR);
    assert.ok(c >= 2.5, `${name} DIM ${dim} is ${c.toFixed(2)}:1 vs shroud, below the 2.5:1 floor`);
  }
});

test('mmdim: every DIM entry is strictly dimmer than its FULL counterpart', () => {
  // Explored ground must stay visibly dimmer than live-visible
  // ground: same hue family, clearly lower luminance.
  for (const [name, full, dim] of PAIRS) {
    assert.ok(lum(dim) < lum(full),
      `${name} DIM ${dim} (lum ${lum(dim).toFixed(4)}) is not dimmer than FULL ${full} (lum ${lum(full).toFixed(4)})`);
  }
});

test('mmdim: land DIM and FULL ramps climb with elevation', () => {
  const mono = (arr) => arr.every((v, i) => i === 0 || v > arr[i - 1]);
  assert.ok(mono(MM_LAND.map(lum)), 'FULL land ramp must climb with elevation');
  assert.ok(mono(MM_LAND_DIM.map(lum)), 'DIM land ramp must climb with elevation');
});

test('mmdim: side-by-side at minimap scale — shroud / DIM / FULL are three distinct 1x1 fills', () => {
  // Three adjacent land cells at elevation 0, fog 0 (unexplored),
  // 1 (explored) and 2 (visible): the exact 1x1 fills the live
  // terrain pass issues. They must be three different colours,
  // ordered by luminance, with DIM clear of the shroud floor.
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
  const GW = 3, GH = 1;
  const terrain = new Uint8Array(GW * GH); // all land
  const heights = new Uint8Array(GW * GH); // all elevation 0
  const fog = new Uint8Array([0, 1, 2]);   // shroud / explored / visible
  renderMinimap(ctx, g, {
    gridW: GW, gridH: GH, cellSize: 4,
    obstacles: new Uint8Array(GW * GH),
    terrain, heights, fog,
    nodes: [], buildings: [], entities: [], cam: null,
  });
  assert.equal(fills.length, GW * GH, 'one 1x1 fill per cell');
  const [shroudFill, dimFill, fullFill] = fills.map((f) => f.fill);
  assert.equal(shroudFill, SHROUD_COLOR, 'unexplored cell paints the shroud');
  assert.equal(dimFill, MM_LAND_DIM[0], 'explored cell paints LAND_DIM[0]');
  assert.equal(fullFill, MM_LAND[0], 'visible cell paints LAND[0]');
  assert.notEqual(dimFill, shroudFill, 'DIM must differ from shroud at 1 px');
  assert.notEqual(dimFill, fullFill, 'DIM must differ from FULL at 1 px');
  assert.ok(lum(dimFill) > lum(shroudFill), 'DIM brighter than shroud');
  assert.ok(lum(dimFill) < lum(fullFill), 'DIM dimmer than FULL');
  assert.ok(contrast(dimFill, SHROUD_COLOR) >= 2.5,
    `DIM ${dimFill} is ${contrast(dimFill, SHROUD_COLOR).toFixed(2)}:1 vs shroud`);
});
