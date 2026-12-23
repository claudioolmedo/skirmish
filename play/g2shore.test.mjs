// G2 shore-foam concentration pins (bot-loop graphics queue):
// foam belongs at the land's edge. Water cells touching coast
// land foam more often and shallows there carry a second dash;
// deep water against land gains a sparse foam dash. Open-water
// shallows keep the original sparse read. Presentation only —
// the pass stays inside the Q.groundDetail water-shimmer block,
// so LOW sheds it with the rest of the water detail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('shore foam block computes land adjacency from coast tags', () => {
  const i = app.indexOf('G2 shore concentration (g2shore)');
  assert.ok(i > 0);
  const seg = app.slice(i, i + 1500);
  assert.match(seg, /const shoreEdge = /);
  assert.match(seg, /\[0, 3, 4, 5, 8\]\.includes\(TERRAIN\[fi - 1\]\)/);
  assert.match(seg, /\[0, 3, 4, 5, 8\]\.includes\(TERRAIN\[fi \+ GW\]\)/);
});

test('edge shallows foam at the lower threshold, open shallows keep 0.55', () => {
  assert.match(app, /groundHash\(gx, gy, 167 \+ wphase\) > \(shoreEdge \? 0\.25 : 0\.55\)/);
});

test('deep water foams only at the shore edge, sparser and dimmer', () => {
  assert.match(app, /shoreEdge && groundHash\(gx, gy, 167 \+ wphase\) > 0\.80/);
  assert.match(app, /tag === 2 \? 'rgba\(255,255,255,0\.55\)' : 'rgba\(255,255,255,0\.40\)'/);
});

test('edge shallows carry a second, shorter foam dash', () => {
  const i = app.indexOf('if (tag === 2 && shoreEdge)');
  assert.ok(i > 0);
  const seg = app.slice(i, i + 400);
  assert.match(seg, /hw \* 0\.18/);
  assert.match(seg, /groundHash\(gx, gy, 181\)/);
});

test('foam stays inside the Q.groundDetail water pass', () => {
  const gate = app.indexOf('if (Q.groundDetail && hw >= 10)');
  const foam = app.indexOf('G2 shore concentration (g2shore)');
  assert.ok(gate > 0 && foam > gate, 'foam block after the groundDetail gate');
});
