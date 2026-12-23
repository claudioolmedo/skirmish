// Node tests for the G4 combat/movement FX logic (play/fx.js).
// Run: node --test play/fx.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

import {
  ImpactFlashes, MoveDust, projKey, flashShape, dustShape,
  isCavalryKind, FLASH_MS, FLASH_CAP, DUST_MS, DUST_STEP, DUST_CAP,
} from './fx.js';

const P = (sx, sy, tx, ty, a, b) => [sx, sy, tx, ty, a, b];

test('projKey identifies a projectile by launch window + target', () => {
  assert.equal(projKey(P(1, 2, 9, 8, 100, 130), 0), '100:130:9:8');
  assert.notEqual(projKey(P(1, 2, 9, 8, 100, 130), 0), projKey(P(1, 2, 9, 8, 101, 130), 0));
});

test('impact flash spawns on ARRIVAL (disappearance), never at launch or mid-flight', () => {
  const f = new ImpactFlashes();
  assert.deepEqual(f.observe(P(0, 0, 10, 10, 5, 20), 1000), []); // launch frame
  assert.deepEqual(f.observe(P(0, 0, 10, 10, 5, 20), 1050), []); // still flying
  const spawned = f.observe([], 1100); // gone -> arrived
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].x, 10);
  assert.equal(spawned[0].y, 10);
  const act = f.active(1150);
  assert.equal(act.length, 1);
  assert.ok(act[0].t > 0 && act[0].t < 1);
});

test('two projectiles in flight: only the arrived one flashes', () => {
  const f = new ImpactFlashes();
  f.observe([...P(0, 0, 10, 10, 5, 20), ...P(0, 0, 20, 4, 6, 30)], 0);
  const spawned = f.observe(P(0, 0, 20, 4, 6, 30), 50);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].x, 10);
});

test('flashes expire after FLASH_MS and the list is capped', () => {
  const f = new ImpactFlashes();
  f.observe(P(0, 0, 1, 1, 1, 2), 0);
  f.observe([], 10);
  assert.equal(f.active(10 + FLASH_MS - 1).length, 1);
  assert.equal(f.active(10 + FLASH_MS).length, 0);
  for (let i = 0; i < FLASH_CAP + 10; i++) {
    f.observe(P(0, 0, i, i, i, i + 1), 1000 + i * 20);
    f.observe([], 1000 + i * 20 + 10);
  }
  assert.ok(f.list.length <= FLASH_CAP);
});

test('flash shape: ring expands, alpha fades, sparks peak mid-life and stay visible', () => {
  const s0 = flashShape(0);
  const sMid = flashShape(0.5);
  const sEnd = flashShape(0.99);
  assert.ok(sMid.ringR > s0.ringR && sEnd.ringR > sMid.ringR);
  assert.ok(s0.alpha > sMid.alpha && sMid.alpha > sEnd.alpha);
  assert.ok(sMid.sparkLen > s0.sparkLen);
  // Visibility floor (G3 lesson): mid-life the ring is at least
  // half a world unit across and still clearly opaque.
  assert.ok(sMid.ringR >= 0.5);
  assert.ok(sMid.alpha >= 0.45);
});

test('cavalry dust: only cavalry, only while moving, rate-limited', () => {
  const d = new MoveDust();
  // Foot unit never raises dust, however far it walks.
  d.feed(1, false, 0, 0, 0);
  assert.equal(d.feed(1, false, 5, 0, 300), false);
  assert.equal(d.active(300).length, 0);
  // Cavalry standing still raises none.
  d.feed(2, true, 0, 0, 0);
  assert.equal(d.feed(2, true, 0.1, 0, 300), false);
  // Cavalry that travelled DUST_STEP raises one puff...
  assert.equal(d.feed(2, true, DUST_STEP + 0.1, 0, 400), true);
  assert.equal(d.active(400).length, 1);
  // ...and not another until it travels again past the interval.
  assert.equal(d.feed(2, true, DUST_STEP + 0.3, 0, 450), false);
  assert.equal(d.feed(2, true, 2 * DUST_STEP + 0.3, 0, 700), true);
});

test('dust expires, prunes dead units, and is capped', () => {
  const d = new MoveDust();
  d.feed(7, true, 0, 0, 0);
  d.feed(7, true, 2, 0, 300);
  assert.equal(d.active(300 + DUST_MS).length, 0);
  d.prune(new Set());
  assert.equal(d.track.size, 0);
  for (let i = 0; i < DUST_CAP + 8; i++) {
    d.feed(9, true, i * 2, 0, 1000 + i * 250);
  }
  assert.ok(d.list.length <= DUST_CAP);
});

test('dust shape grows and fades with a visible alpha floor early', () => {
  const a = dustShape(0);
  const b = dustShape(0.5);
  assert.ok(b.r > a.r);
  assert.ok(a.alpha > b.alpha && b.alpha > 0);
  assert.ok(a.alpha >= 0.3);
});

test('app.js wires the FX passes gated on Q.groundDetail (LOW sheds)', () => {
  assert.ok(appJs.includes("from './play/fx.js'"), 'fx import present');
  assert.ok(appJs.includes('impactFlashes.observe(proj, performance.now())'), 'arrival observation wired');
  assert.ok(appJs.includes('moveDust.feed(i, true,'), 'cavalry dust feed wired');
  // Every draw/feed site sits behind the groundDetail gate.
  const sites = appJs.split('Q.groundDetail').length - 1;
  assert.ok(sites >= 4, `groundDetail gate sites: ${sites}`);
  assert.ok(appJs.includes('Q.projTrail && Q.groundDetail'), 'arrow trail needs both passes');
});

test('cavalry kinds are exactly the mounted tags', () => {
  for (const k of [2, 12, 13, 14]) assert.ok(isCavalryKind(k), `kind ${k}`);
  for (const k of [0, 3, 4, 9, 16, 20]) assert.ok(!isCavalryKind(k), `kind ${k}`);
});
