// G3 contact-shadow pins: the shared shadow() gains a wide soft
// halo under its core ellipse, gated by Q.groundDetail (LOW sheds
// the halo; the core shadow is unchanged). Presentation only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
test('halo is gated by Q.groundDetail inside shadow()', () => {
  const i = app.indexOf('G3 contact-shadow richness');
  assert.ok(i > 0);
  const seg = app.slice(i - 100, i + 700);
  assert.match(seg, /if \(Q\.groundDetail\)/);
});
test('halo is wider and softer than the core', () => {
  assert.match(app, /rgba\(0,0,0,0\.12\)/);
  assert.match(app, /ctx\.ellipse\(sx, sy, rx \* 1\.45, \(rx \* 1\.45\) \/ 2/);
});
test('core shadow unchanged (alpha and shape)', () => {
  assert.match(app, /rgba\(0,0,0,0\.28\)/);
  assert.match(app, /ctx\.ellipse\(sx, sy, rx, rx \/ 2, 0, 0, Math\.PI \* 2\)/);
});
test('shadow still sheds entirely when Q.shadows is off', () => {
  const i = app.indexOf('function shadow(sx, sy, rx)');
  assert.ok(i > 0);
  assert.match(app.slice(i, i + 200), /if \(!Q\.shadows\) return;/);
});
