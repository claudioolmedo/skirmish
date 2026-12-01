// Tree-hash degeneracy regression pins (bot-loop #632, proposal 1
// of the invisres handoff): measured with the REAL treeHash over
// cell-center positions on the Tiny lattice, tint bucket 2 (cool)
// NEVER occurred and tree variants 2/3 (treeBroad, treeRound)
// NEVER occurred — the variety front only ever showed classic +
// spire, and the hash never left [0, 0.5), so every tree flipped
// the same way and the fall angle never covered the full circle.
//
// Cause: the old hash fed round(x*8)/round(y*8) into a single
// multiply, and on cell centers both quanta are ≡ 16 (mod 32),
// so the lattice aliasing collapsed the output's top bits to 2
// of 4 values. The fix (app.js treeHash) mixes with a murmur3-
// style avalanche, so every output bit depends on every input
// bit. These pins measure the REAL function over the REAL
// lattice — Tiny: 120x120 cells, CELL_SIZE 4, HALF 240, nodes at
// cell centers (sim: grid.cell_center) — and assert the spread
// directly. They FAIL on the pre-fix app.js (bucket 2 = 0,
// variants 2/3 = 0, every salt capped at 0.5) and pass after.
//
// The assignment stays deterministic per position (a tree never
// changes type/tint between frames, damage stages or its fall),
// and the change is presentation-only: which trees get which
// type/variant. No sim file is part of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

const fn = appJs.match(/function treeHash\(x, y, salt\) \{[\s\S]*?\n\}/);
assert.ok(fn, 'treeHash found in app.js');
const sandbox = { Math };
vm.createContext(sandbox);
vm.runInContext(fn[0], sandbox);
const { treeHash } = sandbox;

// Tiny lattice positions, in row-major order.
function* lattice() {
  for (let gy = 0; gy < 120; gy++) {
    for (let gx = 0; gx < 120; gx++) {
      yield [-240 + (gx + 0.5) * 4, -240 + (gy + 0.5) * 4];
    }
  }
}

test('all three tint buckets occur on the Tiny lattice, roughly evenly', () => {
  const buckets = [0, 0, 0];
  let n = 0;
  for (const [wx, wy] of lattice()) {
    const h = treeHash(wx, wy, 3);
    assert.ok(h >= 0 && h < 1, `treeHash in [0, 1): ${h}`);
    buckets[Math.floor(h * 3)]++;
    n++;
  }
  assert.equal(n, 14400, 'Tiny lattice has 14400 positions');
  // Even would be 33.3% each; the 28–38% band is far from the
  // pre-fix [66.3%, 33.7%, 0%] and loose enough to survive any
  // future hash retune that keeps the spread.
  for (let b = 0; b < 3; b++) {
    const share = buckets[b] / n;
    assert.ok(share > 0.28 && share < 0.38,
      `tint bucket ${b} is ${buckets[b]}/${n} (${(100 * share).toFixed(1)}%), expected ~1/3`);
  }
});

test('all four tree variants occur on the Tiny lattice, roughly evenly', () => {
  const variants = [0, 0, 0, 0];
  let n = 0;
  for (const [wx, wy] of lattice()) {
    variants[Math.floor(treeHash(wx, wy, 21) * 4)]++;
    n++;
  }
  // Even would be 25% each; the 20–30% band is far from the
  // pre-fix [49.7%, 50.3%, 0%, 0%].
  for (let v = 0; v < 4; v++) {
    const share = variants[v] / n;
    assert.ok(share > 0.20 && share < 0.30,
      `tree variant ${v} is ${variants[v]}/${n} (${(100 * share).toFixed(1)}%), expected ~1/4`);
  }
});

test('every 12x12 block of the lattice sees all buckets and all variants', () => {
  // Global evenness is not enough: a hash could be even overall
  // yet clustered, so that whole woodlines show one type. The
  // pre-fix hash fails every block (bucket 2 and variants 2/3
  // occur nowhere); the fixed hash shows all of them in each
  // 144-position block.
  for (let by = 0; by < 10; by++) {
    for (let bx = 0; bx < 10; bx++) {
      const buckets = new Set();
      const variants = new Set();
      for (let gy = by * 12; gy < by * 12 + 12; gy++) {
        for (let gx = bx * 12; gx < bx * 12 + 12; gx++) {
          const wx = -240 + (gx + 0.5) * 4;
          const wy = -240 + (gy + 0.5) * 4;
          buckets.add(Math.floor(treeHash(wx, wy, 3) * 3));
          variants.add(Math.floor(treeHash(wx, wy, 21) * 4));
        }
      }
      assert.equal(buckets.size, 3,
        `block (${bx}, ${by}) is missing a tint bucket: ${[...buckets]}`);
      assert.equal(variants.size, 4,
        `block (${bx}, ${by}) is missing a tree variant: ${[...variants]}`);
    }
  }
});

test('every salt in use spans the full [0, 1) range on the lattice', () => {
  // The pre-fix hash never exceeded 0.5 for ANY salt, so the
  // flip (salt 1, < 0.5) was always true, the scale (salt 2)
  // never rose above 1.0, and the fall angle (salt 7) never
  // covered the full circle. Each salt below is a real call
  // site in app.js: flip 1, scale 2, fall angle 7, wood-chip
  // scatter 11/13/17/19 (plus k+3).
  for (const salt of [1, 2, 7, 11, 13, 17, 19]) {
    let lo = 1;
    let hi = 0;
    for (const [wx, wy] of lattice()) {
      const h = treeHash(wx, wy, salt);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    assert.ok(lo < 0.25, `salt ${salt} reaches the low end: min ${lo.toFixed(3)}`);
    assert.ok(hi > 0.75, `salt ${salt} reaches the high end: max ${hi.toFixed(3)}`);
  }
});

test('the hash is deterministic per position (a tree never changes type)', () => {
  for (const [wx, wy] of [[-238, -238], [10, -42], [238, 238], [2, 2]]) {
    for (const salt of [1, 2, 3, 7, 21]) {
      assert.equal(treeHash(wx, wy, salt), treeHash(wx, wy, salt),
        `treeHash(${wx}, ${wy}, ${salt}) is stable`);
    }
  }
});
