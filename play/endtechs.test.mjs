// End-screen technologies line (bot-loop #640–#644): with Loom researched
// and applied, the end screen read "Technologies researched — You: —".
// Sim probe (#644) proved the sim side correct (tech_mask_of = 0x1 after
// Loom, mask scan = [0]). Root cause is in the client: the wasm export
// returns Vec<u32>, which wasm-bindgen hands JS as a Uint32Array — and
// Uint32Array.prototype.map coerces the callback's string results back
// to numbers ('Loom' -> NaN -> 0), so .filter(Boolean) dropped every
// name and the line always fell back to "—".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const TECH_NAME = { 0: 'Loom', 1: 'Feudal Age' };

test('end-screen names materialise a plain Array from the wasm result', () => {
  assert.ok(
    app.includes('Array.from(sim.researched_techs_for(owner))'),
    'renderEndStats must Array.from() the Uint32Array before mapping to names',
  );
});

test('the old pipeline really does lose every name (Uint32Array coercion)', () => {
  const tags = new Uint32Array([0]); // what wasm-bindgen returns for vec![0]
  const names = tags
    .map((tag) => TECH_NAME[tag])
    .filter(Boolean)
    .join(', ');
  assert.equal(names, '');
});

test('the fixed pipeline lists the researched tech names', () => {
  const tags = new Uint32Array([0, 1]);
  const names = Array.from(tags)
    .map((tag) => TECH_NAME[tag])
    .filter(Boolean)
    .join(', ');
  assert.equal(names, 'Loom, Feudal Age');
});
