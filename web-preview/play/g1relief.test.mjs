// G1 relief-rim pins: raised cells gain a lit rim on their upper
// edges and strata lines on 2+ level cliff faces, gated by
// Q.groundDetail (LOW sheds the pass). Presentation only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
test('relief rim is gated by Q.groundDetail inside the raised-cell branch', () => {
  const i = app.indexOf('G1 relief rim + cliff strata');
  assert.ok(i > 0);
  const seg = app.slice(i - 200, i + 1600);
  assert.match(seg, /if \(Q\.groundDetail\)/);
});
test('rim strokes the two upper edges in a pale warm tone', () => {
  assert.match(app, /rgba\(255,246,214,0\.38\)/);
  assert.match(app, /ctx\.moveTo\(cx - hw, cy\); ctx\.lineTo\(cx, cy - hh\)/);
  assert.match(app, /ctx\.moveTo\(cx, cy - hh\); ctx\.lineTo\(cx \+ hw, cy\)/);
});
test('strata lines only on drops of 2+ levels', () => {
  assert.match(app, /const dropSE = hgt - Math\.min\(hS, hE\);/);
  assert.match(app, /if \(dropSE >= 2\)/);
  assert.match(app, /rgba\(20,14,8,0\.30\)/);
});
test('rim pass does not touch the sim relief term or ELEV_LIFT', () => {
  assert.match(app, /0\.24 \* \(2 \* \(hE - hW\) \+ \(hS - hN\)\) \/ 3/);
  assert.ok(!app.includes('g1relief-sim'));
});
