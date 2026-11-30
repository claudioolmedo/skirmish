// Headless two-client proof of the VIS-08 shared render (Teams T1
// client slice). NOT part of `node --test` (it needs the built WASM
// pkg, like netplay.integration.mjs). Run from web-preview/play/:
//   node teamsfog.integration.mjs
//
// Two real WasmSim instances in one Node process — the host seat and
// the guest seat of one allied room — built through the exact export
// the client uses (`WasmSim.new_match_victory_teams`, packed teams
// [1, 1]), stepped with the identical command stream (the foe scout
// rides 8 world units deeper into its own half, mirroring the staged
// pair in sim/src/teams_tests.rs), and then read through the exact
// read the live client renders (`fog_for(owner)` — what `myFog()`
// returns for a seat-aware match in app.js).
//
// What it proves, at the WASM boundary the client actually consumes
// (the Rust staged sims prove the same union in-crate; this proves
// the shipped read serves it):
//   1. the two allied sims agree on the state hash at every checked
//      tick (lockstep — the room's construction-hash check would
//      refuse anything else);
//   2. seat 0's rendered fog (`fog_for(0)`) contains currently-visible
//      cells its OWN grid (`fog()`) does not have — tiles only the
//      ally's scout can see, revealed to the teammate through the
//      shared read;
//   3. the distinct-teams control shows `fog_for(0)` identical to
//      `fog()` cell for cell, so a 1v1 renders exactly as before.
// Exit code 0 = pass; the summary line is the report evidence.

import { readFileSync } from 'node:fs';
import init, { WasmSim } from '../pkg/skirmish_sim.js';

const SEED = 42;
const MODE_TWO_PLAYER = 3;
const TICKS = 180;
const SCOUT_KIND_TAG = 2; // EntityKind::ScoutCavalry.tag()
const OWNER_HOST = 0;
const OWNER_GUEST = 2;

const fail = (msg) => {
  console.error('INTEGRATION FAIL:', msg);
  process.exit(1);
};

await init(readFileSync(new URL('../pkg/skirmish_sim_bg.wasm', import.meta.url)));

if (typeof WasmSim.new_match_victory_teams !== 'function') {
  fail('this pkg predates the Teams T1 constructor export (rebuild web-preview/pkg)');
}

// Pack a team pair the way netplay.js packTeams does: slot 0's team
// in bits 0-7, slot 1's in bits 8-15.
const packTeams = ([a, b]) => (a & 0xff) | ((b & 0xff) << 8);

function foeScout(sim) {
  const kinds = sim.entity_kinds();
  const owners = sim.entity_owners();
  const pos = sim.positions();
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] === SCOUT_KIND_TAG && owners[i] === OWNER_GUEST) {
      return { id: i, x: pos[i * 2], y: pos[i * 2 + 1] };
    }
  }
  return null;
}

function stepPair(sims, ticks) {
  for (let t = 0; t < ticks; t++) {
    for (const sim of sims) sim.tick();
  }
}

// Cells currently visible (2) in `a` that are not currently visible
// in `b` — the ally-only sight the shared read adds for a seat.
function visibleOnlyIn(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === 2 && b[i] !== 2) n++;
  return n;
}

// ---------------------------------------------------------- allied room
const allied = [
  WasmSim.new_match_victory_teams(SEED, MODE_TWO_PLAYER, 0, 0, 0, packTeams([1, 1])),
  WasmSim.new_match_victory_teams(SEED, MODE_TWO_PLAYER, 0, 0, 0, packTeams([1, 1])),
];
for (const sim of allied) {
  const scout = foeScout(sim);
  if (!scout) fail('no foe scout in the allied start');
  sim.push_move(scout.id, scout.x + 8, scout.y);
}
stepPair(allied, TICKS);
if (allied[0].state_hash() !== allied[1].state_hash()) {
  fail(`allied sims disagree on the state hash after ${TICKS} ticks`);
}
const shared0 = allied[0].fog_for(OWNER_HOST);
const own0 = allied[0].fog();
const shared2 = allied[0].fog_for(OWNER_GUEST);
const allyOnlyForHost = visibleOnlyIn(shared0, own0);
// `fog()` serves seat 0's own grid only, so the guest side is checked
// through the mirror: cells the union shows from seat 2 that seat 0's
// own grid lacks are tiles only the guest's units can see.
const allyOnlyForGuest = visibleOnlyIn(shared2, own0);
if (allyOnlyForHost === 0) {
  fail('fog_for(0) reveals nothing beyond seat 0\'s own grid — the shared read is not serving the union');
}
if (allyOnlyForGuest === 0) {
  fail('fog_for(2) reveals nothing beyond seat 0\'s own grid — the union is not symmetric');
}

// ------------------------------------------------------- distinct control
const distinct = [
  WasmSim.new_match_victory_teams(SEED, MODE_TWO_PLAYER, 0, 0, 0, packTeams([1, 2])),
  WasmSim.new_match_victory_teams(SEED, MODE_TWO_PLAYER, 0, 0, 0, packTeams([1, 2])),
];
for (const sim of distinct) {
  const scout = foeScout(sim);
  if (!scout) fail('no foe scout in the distinct-teams start');
  sim.push_move(scout.id, scout.x + 8, scout.y);
}
stepPair(distinct, TICKS);
if (distinct[0].state_hash() !== distinct[1].state_hash()) {
  fail(`distinct-teams sims disagree on the state hash after ${TICKS} ticks`);
}
const dShared = distinct[0].fog_for(OWNER_HOST);
const dOwn = distinct[0].fog();
if (dShared.length !== dOwn.length) fail('distinct fog_for/fog lengths differ');
for (let i = 0; i < dShared.length; i++) {
  if (dShared[i] !== dOwn[i]) {
    fail(`distinct-teams fog_for(0) differs from fog() at cell ${i} — a 1v1 would render differently`);
  }
}

console.log(
  `teamsfog: PASS — allied pair hash-agrees after ${TICKS} ticks; ` +
  `fog_for(0) adds ${allyOnlyForHost} ally-only visible cells over fog(), ` +
  `fog_for(2) adds ${allyOnlyForGuest}; distinct-teams fog_for(0) == fog() on all ${dShared.length} cells`,
);
