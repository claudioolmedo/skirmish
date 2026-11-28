// qualityactive (bot-loop run #596) — the pause menu's toggle rows
// (Visual Quality, Game Speed) mark the picked option with
// .btn.active. Live sessions #594, #595 and #596 all clicked
// Quality "Low" and reported the selection never moved off Medium:
// the active style was ONLY a 2px gold outline, indistinguishable
// from a keyboard/mouse focus ring at a glance, with no toast.
// A player judges by what they can see, so the active pick must
// carry a filled background (like the mode rows' checked fill),
// not just an outline. This pins that floor in play.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'play.css'), 'utf8');

test('.btn.active carries a filled background, not only an outline', () => {
  const m = css.match(/\.btn\.active\s*\{([^}]*)\}/);
  assert.ok(m, '.btn.active rule found in play.css');
  const body = m[1];
  assert.match(body, /outline:\s*2px solid/, 'gold outline kept');
  assert.match(
    body, /background:\s*rgba\(217,\s*164,\s*65/,
    '.btn.active must have the tan fill so the picked option is visible');
  assert.match(body, /font-weight:\s*700/, '.btn.active label is bold');
});
