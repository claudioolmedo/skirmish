// End-screen technologies line, duplication (bot-loop #646): the live
// end screen read "Opponent: Loom, Feudal Age, Feudal Age". Root cause
// is in the sim's wasm view: tech_mask_of already sets the age bits
// (Feudal 1 / Castle 14 / Imperial 18) for a player in or past that
// age, and researched_techs_for both scanned those mask bits AND
// pushed the same age tags again — every Feudal+ player listed each
// age advancement twice. The fix dedups the sorted tag list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wasmRs = readFileSync(new URL('../../sim/src/wasm.rs', import.meta.url), 'utf8');

test('researched_techs_for dedups the age tags the mask already carries', () => {
  const rtf = wasmRs.match(/pub fn researched_techs_for[\s\S]*?\n    \}/);
  assert.ok(rtf, 'researched_techs_for found');
  assert.ok(
    rtf[0].includes('out.dedup()'),
    'researched_techs_for must dedup after sorting (mask scan + age pushes overlap)',
  );
});

// Mirror of the Rust algorithm, before and after the fix, on the exact
// live case: Loom (tag 0) researched, player in Feudal Age (tag 1) —
// tech_mask_of returns bits {0, 1}; the age push adds tag 1 again.
function tagsBefore(maskBits, ageTag) {
  const out = [...maskBits];
  for (const [need, tag] of [[1, 1], [2, 14], [3, 18]]) {
    if (ageTag >= need) out.push(tag);
  }
  return out.sort((a, b) => a - b);
}
function tagsAfter(maskBits, ageTag) {
  return [...new Set(tagsBefore(maskBits, ageTag))];
}

test('the old pipeline duplicates Feudal Age (the live defect)', () => {
  assert.deepEqual(tagsBefore([0, 1], 1), [0, 1, 1]);
});

test('the fixed pipeline lists each tech once', () => {
  assert.deepEqual(tagsAfter([0, 1], 1), [0, 1]);
  assert.deepEqual(tagsAfter([0, 1, 14], 2), [0, 1, 14]);
  assert.deepEqual(tagsAfter([0, 1, 14, 18], 3), [0, 1, 14, 18]);
  assert.deepEqual(tagsAfter([], 0), []);
});
