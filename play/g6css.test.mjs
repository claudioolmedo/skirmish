// G6 polish pins: hierarchy rules exist in play.css and no
// behaviour-bearing files changed shape (CSS-only package).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('./play.css', import.meta.url), 'utf8');
test('overlay titles carry the G6 hierarchy treatment', () => {
  assert.match(css, /\.overlay-card \.game-title-sm \{[^}]*letter-spacing: 0\.14em/);
  assert.match(css, /\.overlay-card \.overlay-sub \{[^}]*border-bottom: 1px solid rgba\(138, 90, 16, 0\.35\)/);
});
test('buttons have hover lift and a visible focus ring', () => {
  assert.match(css, /\.btn:not\(:disabled\):hover \{[^}]*translateY\(-1px\)/);
  assert.match(css, /\.btn:focus-visible[^{]*\{[^}]*outline: 2px solid #8a5a10/);
});
test('end-score table separates header and total rows', () => {
  assert.match(css, /\.end-score thead th \{[^}]*border-bottom: 2px solid/);
  assert.match(css, /\.end-score \.end-score-total th[^{]*\{[^}]*border-top: 2px solid/);
});
test('lobby headings get a hairline rule', () => {
  assert.match(css, /\.lobby-h \{ border-bottom: 1px solid rgba\(138, 90, 16, 0\.30\)/);
});
