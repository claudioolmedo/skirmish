// Destroyed Town Center must stop rendering (bot-loop #628):
// live sessions #627/#628-A watched a razed TC keep its intact
// sprite (roofs, lit windows, shadow) indefinitely — clickable
// as nothing ("No selection") while enemy units stood clipped
// inside its footprint — and its square kept plotting on the
// minimap. Root cause, proven in app.js: the sim tombstones dead
// entities (never removes them) and the TC draw branch pushed
// drawTC for every KIND_TC entity with no HP check, while every
// other unit branch skips hp < 1 — and the minimap loop exempted
// TCs from its dead-skip outright. The rubble decal
// (RUBBLE_FADE_MS = 20 s) masked it briefly, which is why one
// session (#628-B) saw ruins and the others saw the intact
// building. These pins keep the HP check on both render paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

test('main view: the TC draw branch skips a tombstoned (hp < 1) Town Center', () => {
  const marker = "// Sort by the TC's base/front edge so units in front overlap it.";
  const at = appJs.indexOf(marker);
  assert.ok(at >= 0, 'the TC draw branch exists');
  const head = appJs.slice(Math.max(0, at - 600), at);
  assert.ok(head.includes('if (kinds[i] === KIND_TC) {'),
    'the branch is the KIND_TC draw branch');
  assert.ok(head.includes('if (st.hp[i * 2] < 1) continue;'),
    'a dead TC draws nothing — the HP pair decides, as in tcReservedCells');
});

test('minimap: no exemption lets a dead Town Center keep plotting', () => {
  assert.ok(!appJs.includes('kinds[i] !== KIND_TC && st.hp[i * 2] < 1'),
    'the minimap dead-skip must not exempt KIND_TC');
  const at = appJs.indexOf('const mmEntities = [];');
  assert.ok(at >= 0, 'the minimap entity loop exists');
  const loop = appJs.slice(at, at + 400);
  assert.ok(loop.includes('if (st.hp[i * 2] < 1) continue;'),
    'the minimap loop skips dead entities including dead TCs');
});
