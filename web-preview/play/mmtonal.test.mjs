// G6 minimap tonal pins (bot-loop graphics queue, run #1115): the
// minimap painted every terrain cell of a kind/elevation in ONE flat
// colour while the main view's ground carries deterministic per-cell
// tonal variation (grounddetail package) — live sessions #1109–#1114
// all read the minimap as "flat colours, no tonal detail of the main
// terrain". The fix is presentation-only, inside play/minimap.js:
//   1. mmToneHash — the groundHash mixing pattern keyed on cell
//      coords, deterministic [0,1) per (cell, salt).
//   2. mmToneColor — bounded factors [0.80..1.20] (fine grain salt 5,
//      coarse 4x4 patch salt 9), cached per (colour, bucket).
//      Widened in run #1121: the [0.90..1.10] first cut was never
//      visible live (#1115–#1121); a legibility pin below requires
//      the rendered land tones to span a >=1.30 luminance ratio.
//   3. renderMinimap applies the tone only when state.tonal is true
//      (app.js passes Q.groundDetail; LOW sheds it) and never to
//      shroud cells; the same factor hits a cell's FULL and DIM
//      variants, so DIM stays dimmer than FULL for the same cell.
// These pins FAIL on the pre-fix tree (no tonal path) and pass after.
// No sim file is part of the package; the golden hash cannot move.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMinimap,
  renderMinimap,
  mmToneHash,
  mmToneColor,
  mmLandToneColor,
  MM_TONE_FACTORS,
  MM_LAND,
  MM_LAND_DIM,
  SHROUD_COLOR,
} from './minimap.js';

const H = 100;
const MM = { width: 220, height: 124, pad: 2 };

function makeCtx() {
  const fills = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, fills,
    setTransform() {}, save() {}, restore() {}, clip() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, arc() {}, strokeRect() {},
    fillRect(x, y) { fills.push({ x, y, style: ctx.fillStyle }); },
  };
  return ctx;
}

function terrainState({ tonal = false, fogVal = 2, tag = 0 } = {}) {
  const n = 50 * 50;
  return {
    gridW: 50, gridH: 50, cellSize: 4,
    obstacles: new Uint8Array(n),
    terrain: new Uint8Array(n).fill(tag),
    heights: new Uint8Array(n),
    fog: new Uint8Array(n).fill(fogVal),
    nodes: [], buildings: [], entities: [], cam: null,
    tonal,
  };
}

function lum(style) {
  const m = String(style).match(/\d+(?:\.\d+)?/g).map(Number);
  const [r, g, b] = style.startsWith('#')
    ? [parseInt(style.slice(1, 3), 16), parseInt(style.slice(3, 5), 16), parseInt(style.slice(5, 7), 16)]
    : m;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('mmToneHash is deterministic and in [0,1)', () => {
  for (let gy = 0; gy < 50; gy++) {
    for (let gx = 0; gx < 50; gx++) {
      for (const salt of [5, 9]) {
        const a = mmToneHash(gx, gy, salt);
        assert.equal(a, mmToneHash(gx, gy, salt));
        assert.ok(a >= 0 && a < 1, `range ${a}`);
      }
    }
  }
});

test('tone factors are bounded and centred on 1', () => {
  for (const f of MM_TONE_FACTORS) assert.ok(f >= 0.78 && f <= 1.22, `factor ${f}`);
  const mean = MM_TONE_FACTORS.reduce((a, b) => a + b, 0) / MM_TONE_FACTORS.length;
  assert.ok(Math.abs(mean - 1) <= 0.03, `mean ${mean}`);
});

test('tone spread is wide enough to read at minimap scale (run #1121)', () => {
  // v23 (run #1159) supersedes the land reading of this pin: land
  // tone is chroma-driven so elevation luminance ordering survives
  // (see the v23 pin below), so for land the readable spread is
  // measured on the CHROMA channel; non-land terrain keeps the
  // luminance tone and keeps the original luminance-spread pin.
  const g = createMinimap({ worldHalf: H, ...MM });
  const chroma = (s) => {
    const m = s.match(/\d+(\.\d+)?/g).map(Number);
    return Math.max(...m) - Math.min(...m);
  };
  const ctx = makeCtx(); renderMinimap(ctx, g, terrainState({ tonal: true }));
  const chromas = ctx.fills.map((f) => chroma(f.style));
  const cSpread = Math.max(...chromas) / Math.min(...chromas);
  assert.ok(cSpread >= 1.30, `land tone chroma spread ${cSpread}`);
  const w = makeCtx(); renderMinimap(w, g, terrainState({ tonal: true, tag: 1 }));
  const lums = w.fills.map((f) => lum(f.style));
  const spread = Math.max(...lums) / Math.min(...lums);
  assert.ok(spread >= 1.30, `water tone luminance spread ${spread}`);
});

test('tonal OFF renders the flat palette exactly (pre-G6 behaviour)', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const ctx = makeCtx();
  renderMinimap(ctx, g, terrainState({ tonal: false }));
  assert.equal(ctx.fills.length, 2500);
  for (const f of ctx.fills) assert.equal(f.style, MM_LAND[0]);
});

test('tonal ON: land gains several distinct tones, deterministically', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const a = makeCtx(); renderMinimap(a, g, terrainState({ tonal: true }));
  const b = makeCtx(); renderMinimap(b, g, terrainState({ tonal: true }));
  const distinct = new Set(a.fills.map((f) => f.style));
  assert.ok(distinct.size >= 3, `distinct land tones ${distinct.size}`);
  assert.deepEqual(a.fills, b.fills, 'same grid, same tones across renders');
  const base = lum(MM_LAND[0]);
  for (const f of a.fills) {
    const ratio = lum(f.style) / base;
    assert.ok(ratio >= 0.75 && ratio <= 1.26, `tone ratio ${ratio}`);
  }
});

test('tonal ON: DIM of a cell stays dimmer than FULL of the same cell', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const full = makeCtx(); renderMinimap(full, g, terrainState({ tonal: true, fogVal: 2 }));
  const dim = makeCtx(); renderMinimap(dim, g, terrainState({ tonal: true, fogVal: 1 }));
  for (let i = 0; i < 2500; i++) {
    assert.ok(lum(dim.fills[i].style) < lum(full.fills[i].style),
      `cell ${i}: dim ${dim.fills[i].style} !< full ${full.fills[i].style}`);
  }
  assert.ok(lum(MM_LAND_DIM[0]) < lum(MM_LAND[0]));
});

test('tonal ON: shroud is never toned and water tones too', () => {
  const g = createMinimap({ worldHalf: H, ...MM });
  const sh = makeCtx(); renderMinimap(sh, g, terrainState({ tonal: true, fogVal: 0 }));
  for (const f of sh.fills) assert.equal(f.style, SHROUD_COLOR);
  const w = makeCtx(); renderMinimap(w, g, terrainState({ tonal: true, tag: 1 }));
  assert.ok(new Set(w.fills.map((f) => f.style)).size >= 3, 'water gains tones');
});

test('mmToneColor is stable per (colour, cell)', () => {
  assert.equal(mmToneColor('#4d783c', 7, 11), mmToneColor('#4d783c', 7, 11));
});

// v23 (run #1159): land tone must never break elevation ordering.
// The luminance tone's x1.5 patch-to-patch ratio swamped the ~x1.08
// MM_LAND steps (probe: all 4 level boundaries overlapped). The land
// tone is chroma-driven with a compressed luminance nudge, so across
// a wide cell grid the toned luminance ranges of adjacent levels
// must stay strictly ordered, FULL and DIM, while the mosaic still
// varies (more than one chroma value per level).
test('land tone preserves elevation luminance ordering (v23)', () => {
  const lumOf = (s) => {
    const m = s.match(/\d+(\.\d+)?/g).map(Number);
    return 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2];
  };
  const chromaOf = (s) => {
    const m = s.match(/\d+(\.\d+)?/g).map(Number);
    return Math.max(...m) - Math.min(...m);
  };
  for (const ramp of [MM_LAND, MM_LAND_DIM]) {
    let prevMax = -Infinity;
    for (let lvl = 0; lvl < ramp.length; lvl++) {
      let lo = Infinity, hi = -Infinity;
      const chromas = new Set();
      for (let gy = 0; gy < 64; gy++) {
        for (let gx = 0; gx < 64; gx++) {
          const c = mmLandToneColor(ramp[lvl], gx, gy);
          const L = lumOf(c);
          lo = Math.min(lo, L); hi = Math.max(hi, L);
          chromas.add(chromaOf(c));
        }
      }
      assert.ok(lo > prevMax, `level ${lvl} toned min ${lo.toFixed(2)} must exceed previous level max ${prevMax.toFixed(2)}`);
      assert.ok(chromas.size >= 3, `level ${lvl} mosaic chroma variety ${chromas.size}`);
      prevMax = hi;
    }
  }
  // And the render path really uses it: a tonal land scene at mixed
  // heights paints no colour outside the land-tone family.
  const g = createMinimap({ worldHalf: H, ...MM });
  const st = terrainState({ tonal: true });
  for (let i = 0; i < st.heights.length; i++) st.heights[i] = i % 5;
  const ctx = makeCtx(); renderMinimap(ctx, g, st);
  const allowed = new Set();
  for (const hex of MM_LAND) {
    for (let gy = 0; gy < 50; gy++) for (let gx = 0; gx < 50; gx++) allowed.add(mmLandToneColor(hex, gx, gy));
  }
  assert.ok(ctx.fills.length > 0);
  for (const f of ctx.fills) assert.ok(allowed.has(f.style), `land fill ${f.style} not from mmLandToneColor`);
});

// v24 (run #1160): the elevation ramp steps themselves must be
// wide enough to see at ~1 px per cell. v23's steps were ~x1.08
// and live scored elevation 1-2/10 twice; v24 requires every
// adjacent FULL step >= x1.14 and every DIM step >= x1.11
// (grey luminance), with total ramp span >= x1.85 FULL.
test('elevation ramp steps are wide enough to read (v24)', () => {
  const grey = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  };
  for (const [ramp, minStep] of [[MM_LAND, 1.14], [MM_LAND_DIM, 1.11]]) {
    for (let i = 1; i < ramp.length; i++) {
      const step = grey(ramp[i]) / grey(ramp[i - 1]);
      assert.ok(step >= minStep, `step ${i} is x${step.toFixed(3)}, below x${minStep}`);
    }
  }
  const span = grey(MM_LAND[MM_LAND.length - 1]) / grey(MM_LAND[0]);
  assert.ok(span >= 1.85, `FULL ramp span x${span.toFixed(2)}, below x1.85`);
});

test('tone is patch-dominant: a 4x4 block is (nearly) one tone (run #1129)', () => {
  // Per-cell grain averaged out at ~1 px/cell in live sessions
  // #1122-#1129 (minimap read as one flat green). Within any 4x4
  // patch one modal tone (the patch factor) must cover at least
  // 10 of 16 cells — extreme-fine nudges may speckle the rest —
  // and neighbouring patches must actually differ somewhere.
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      const counts = new Map();
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const c = mmToneColor('#4d783c', bx * 4 + x, by * 4 + y);
          counts.set(c, (counts.get(c) || 0) + 1);
        }
      }
      const modal = Math.max(...counts.values());
      assert.ok(modal >= 10, `patch ${bx},${by} modal tone covers only ${modal}/16 cells`);
    }
  }
  const patchTones = new Set();
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) patchTones.add(mmToneColor('#4d783c', bx * 4, by * 4));
  }
  assert.ok(patchTones.size >= 3, `distinct patch tones ${patchTones.size}`);
});
