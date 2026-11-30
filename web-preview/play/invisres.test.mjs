// Invisible-resource regression pins (bot-loop runs #630/#631):
// some trees rendered as ONLY a dark shadow oval + a floating green
// amount bar, with no visible sprite; right-click proof showed one
// was a wood node (a villager gathered +10 wood from it).
//
// Root cause, in app.js: drawTree draws the shadow, then draws the
// sprite through drawTreeImage(treeTinted(im, bucket)). treeTinted
// returns the source <img> only for tint bucket 0 (neutral); for
// buckets 1 (warm) and 2 (cool) it returns a baked offscreen
// <canvas>. drawTreeImage sized the draw from
// im.naturalWidth/im.naturalHeight — a canvas has neither, so both
// read undefined, the width came out NaN, and the 2D context
// silently IGNORED the drawImage (spec: a 2D call with a non-finite
// numeric argument must be ignored — no throw, no pixels).
// drawTree returned normally, the caller drew the amount bar, and
// the tree stood as shadow + bar only.
//
// The tint bucket comes from the position hash, and every node sits
// on a cell center (sim: grid.cell_center, 4 world units a cell), so
// a fixed share of trees — bucket 1, ~1/3 of positions on the Tiny
// lattice — was invisible; inside dense forest the neighbours'
// overlapping canopies masked most gaps, which is why live sessions
// noticed only the isolated ones.
//
// These pins execute the REAL functions extracted verbatim from
// app.js (treeHash, treeVariant, treeStageImage, treeTinted,
// drawTreeImage, drawTree and their helpers) in a vm sandbox with a
// spec-faithful stub canvas — drawImage with a non-finite argument
// is ignored and records nothing, exactly like a browser — and
// assert a warm-tinted tree at a real lattice position actually
// paints its sprite. Fails on the pre-fix app.js (no sprite call
// recorded), passes after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

// --- spec-faithful stub canvas --------------------------------------
// drawImage with a non-finite argument is IGNORED (HTML Canvas 2D
// Context: "any method call with a numeric argument whose value is
// infinite or a NaN value must be ignored"); finite calls are
// recorded so the test can see what actually painted.
function makeCtx() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(_t, k) {
      if (k === 'drawImage') {
        return (im, ...rest) => {
          if (rest.some((v) => typeof v === 'number' && !Number.isFinite(v))) return;
          calls.push({ im, args: rest });
        };
      }
      if (typeof k === 'string') return () => {};
      return undefined;
    },
    set: () => true,
  });
  return { ctx, calls };
}

class StubCanvas {
  constructor() {
    this.width = 300;
    this.height = 393;
    this._ctx = makeCtx();
  }
  getContext() { return this._ctx.ctx; }
}

function fakeImg() {
  // A loaded node-art image: the real tree PNGs are 300x393.
  return { complete: true, naturalWidth: 300, naturalHeight: 393 };
}

// --- boot the real tree code ----------------------------------------
// The contiguous slice of app.js from TREE_H to the end of drawTree
// holds treeHash, treeFallAngle, treeTinted, TREE_VARIANTS,
// treeVariant, treeStageImage, drawTreeImage and drawTree. It needs
// only spriteReady/shadow/drawSpriteH (defined above it) and the
// globals below as sandbox entries.
const sliceStart = appJs.indexOf('const TREE_H = 6.8;');
assert.ok(sliceStart >= 0, 'TREE_H anchor found in app.js');
const sliceEnd = appJs.indexOf('// A falling tree mid-tip-over', sliceStart);
assert.ok(sliceEnd > sliceStart, 'drawTree end anchor found in app.js');
const treeSlice = appJs.slice(sliceStart, sliceEnd);

function boot() {
  const { ctx, calls } = makeCtx();
  const images = {};
  for (const key of ['tree', 'treeDmg1', 'treeDmg2',
    'treeSpire', 'treeSpireDmg1', 'treeSpireDmg2',
    'treeBroad', 'treeBroadDmg1', 'treeBroadDmg2',
    'treeRound', 'treeRoundDmg1', 'treeRoundDmg2']) {
    images[key] = fakeImg();
  }
  const sandbox = {
    console,
    Math,
    Map,
    performance: { now: () => 1000 },
    document: { createElement: (tag) => {
      assert.equal(tag, 'canvas', 'treeTinted only creates canvases');
      return new StubCanvas();
    } },
    ctx,
    Q: { shadows: true },
    NODE_ART: { img: images },
    SPRITES: { tree: fakeImg() },
    NODE_MAX: [100, 125, 800, 350, 175, 340, 100, 200, 250, 715],
    // spriteReady / shadow / drawSpriteH live above the slice in
    // app.js; the sandbox versions are the same few lines.
    spriteReady: (im) => !!im && im.complete && im.naturalWidth > 0,
    shadow: (sx, sy, rx) => {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, rx / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    drawSpriteH: (im, sx, sy, hWorld) => {
      if (!im || !im.complete || !(im.naturalWidth > 0)) return false;
      const h = hWorld * sandbox.camS;
      const w = h * (im.naturalWidth / im.naturalHeight);
      ctx.drawImage(im, sx - w / 2, sy - h, w, h);
      return true;
    },
    camS: 8,
  };
  sandbox.camS = 8;
  vm.createContext(sandbox);
  vm.runInContext(treeSlice, sandbox);
  return { sandbox, ctx, calls, images };
}

// --- lattice helpers -------------------------------------------------
// Nodes sit at cell centers: x = cx*4 + 2 - HALF (sim grid.rs
// CELL_SIZE = 4, lib.rs places nodes at grid.cell_center). Tiny:
// 120 tiles, HALF = 240.
function tintBucket(sandbox, wx, wy) {
  return Math.floor(sandbox.treeHash(wx, wy, 3) * 3);
}
function latticePositions(sandbox, wantBucket, count) {
  const out = [];
  for (let gy = 0; gy < 120 && out.length < count; gy++) {
    for (let gx = 0; gx < 120 && out.length < count; gx++) {
      const wx = -240 + (gx + 0.5) * 4;
      const wy = -240 + (gy + 0.5) * 4;
      if (tintBucket(sandbox, wx, wy) === wantBucket) out.push([wx, wy]);
    }
  }
  return out;
}

test('a warm-tinted tree paints its sprite (bot-loop #630/#631)', () => {
  const { sandbox, calls, images } = boot();
  const tinted = latticePositions(sandbox, 1, 5);
  assert.ok(tinted.length === 5, 'warm-tinted lattice positions exist');
  for (const [wx, wy] of tinted) {
    calls.length = 0;
    sandbox.drawTree(400, 300, 1, wx, wy);
    const sprite = calls.find((c) => c.args.length === 4);
    assert.ok(sprite, `tinted tree at (${wx}, ${wy}) issues a sprite drawImage`);
    assert.ok(sprite.args.every((v) => Number.isFinite(v)),
      `sprite draw at (${wx}, ${wy}) has finite geometry: ${sprite.args}`);
    assert.ok(sprite.args[2] > 0 && sprite.args[3] > 0,
      `sprite draw at (${wx}, ${wy}) has positive size: ${sprite.args}`);
    // The sprite is the tinted canvas baked from this tree's image:
    // bucket 1 always goes through treeTinted, never the raw image.
    assert.ok(sprite.im instanceof StubCanvas,
      `sprite draw at (${wx}, ${wy}) draws the tinted canvas`);
  }
});

test('an untinted tree still paints (control — passes before and after)', () => {
  const { sandbox, calls, images } = boot();
  const plain = latticePositions(sandbox, 0, 5);
  assert.ok(plain.length === 5, 'untinted lattice positions exist');
  for (const [wx, wy] of plain) {
    calls.length = 0;
    sandbox.drawTree(400, 300, 1, wx, wy);
    const sprite = calls.find((c) => c.args.length === 4);
    assert.ok(sprite, `untinted tree at (${wx}, ${wy}) issues a sprite drawImage`);
    assert.ok(sprite.args.every((v) => Number.isFinite(v)) && sprite.args[2] > 0,
      `sprite draw at (${wx}, ${wy}) is finite and positive`);
    const expected = sandbox.treeStageImage(1, sandbox.treeVariant(wx, wy));
    assert.equal(sprite.im, expected, 'untinted tree draws its variant image');
  }
});

test('every variant paints through the tint path at every damage stage', () => {
  const { sandbox, calls, images } = boot();
  for (const [variant, keys] of [
    [0, ['tree', 'treeDmg1', 'treeDmg2']],
    [1, ['treeSpire', 'treeSpireDmg1', 'treeSpireDmg2']],
    [2, ['treeBroad', 'treeBroadDmg1', 'treeBroadDmg2']],
    [3, ['treeRound', 'treeRoundDmg1', 'treeRoundDmg2']],
  ]) {
    for (const [stage, frac] of [[0, 1], [1, 0.5], [2, 0.2]]) {
      const im = sandbox.treeStageImage(frac, variant);
      assert.equal(im, images[keys[stage]], `variant ${variant} stage ${stage} resolves`);
      calls.length = 0;
      // Directly through the tint path, as drawTree does it.
      const tinted = sandbox.treeTinted(im, 1);
      sandbox.drawTreeImage(tinted, 400, 300, 0, 0, {});
      const sprite = calls.find((c) => c.args.length === 4);
      assert.ok(sprite, `variant ${variant} stage ${stage} tinted draws`);
      assert.ok(sprite.args.every((v) => Number.isFinite(v)) && sprite.args[2] > 0,
        `variant ${variant} stage ${stage} draw is finite and positive`);
    }
  }
});

test('drawTreeImage reads a canvas size when there is no natural size', () => {
  const fn = appJs.match(/function drawTreeImage\(im, sx, sy, wx, wy, opts = \{\}\) \{[\s\S]*?\n\}/);
  assert.ok(fn, 'drawTreeImage found in app.js');
  assert.match(fn[0], /im\.naturalWidth \|\| im\.width/,
    'drawTreeImage falls back to the canvas width');
  assert.match(fn[0], /im\.naturalHeight \|\| im\.height/,
    'drawTreeImage falls back to the canvas height');
});
