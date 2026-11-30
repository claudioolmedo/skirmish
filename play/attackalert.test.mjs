// Attack alert (INF-01) end-to-end harness — bot-loop #629.
//
// THE GAP (live evidence, runs #628): two sessions watched a Town
// Center take sustained damage for minutes (sound on, eyes on the
// minimap) and saw/heard NO attack warning at all — no bell/horn,
// no flashing minimap X. The mechanism EXISTS in code (the per-frame
// own-HP diff in updateAudioWorldState + the alerts.js located
// marker + the minimap X painter), so this harness drives the REAL
// updateAudioWorldState out of app.js against a fake client whose
// Town Center loses HP, and records whether the cue fires, whether
// the located alert is set, and whether renderMinimap actually
// paints the X. If this harness is green, the chain works and the
// live non-observation is a visibility/sampling question (a 10 px X
// blinking 300 ms in 500 ms, 6 s per 9 s gate, in sampled
// screenshots — and automated testers cannot hear audio at all),
// not a broken wire. If it is red, the failing case names the
// broken link. Sim untouched; app.js untouched by the harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  firstHpDrop, nearestHpDrop, alertDue, alertFresh, alertFlashOn,
} from './alerts.js';
import { distanceGain } from './audio.js';
import {
  renderMinimap, createMinimap, worldToMinimap, ALERT_COLOR,
} from './minimap.js';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

function sliceFn(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `${startMarker} found in app.js`);
  const b = src.indexOf(endMarker, a + startMarker.length);
  assert.ok(b > a, `${endMarker} found after ${startMarker}`);
  return src.slice(a, b);
}

const updateSrc = sliceFn(
  appJs,
  'function updateAudioWorldState(housedNow) {',
  '\n/// One training attempt for a train button',
);

// Build the REAL updateAudioWorldState from app.js against a stubbed
// client. `world` is the mutable fake sim state the tests drive:
// one own villager, one own soldier, one own Town Center.
function makeClient(world) {
  const calls = { attack: [], cues: [], scaled: [], sfx: [], ambience: 0 };
  let clock = 1000;
  const env = {
    sim: { tick_count: () => 0 },
    playback: null,
    localOwner: 0,
    canvas: { width: 800, height: 600 },
    camS: 5,
    camOx: 0,
    camOy: 0,
    performance: { now: () => clock },
    firstHpDrop,
    nearestHpDrop,
    alertDue,
    distanceGain,
    // Camera centred on the TC, so the combat-noise branch (if it
    // fires) sees distance 0 and cannot swallow the alert path.
    s2w: () => [world.tcX, world.tcY],
    entityState: () => ({
      kinds: [0, 3],
      owners: [0, 0],
      hp: [world.vilHp, 45, world.solHp, 40],
      pos: [10, 10, 20, 20],
      count: 2,
      garrisoned: [],
    }),
    buildingList: () => ([{
      id: 1, kind: 0, x: world.tcX, y: world.tcY,
      owner: 0, hpFrac: world.tcHpFrac,
    }]),
    playAttackAlert: (town) => { calls.attack.push(town); },
    playAudioCue: (cue) => { calls.cues.push(cue); },
    playAudioCueScaled: (cue) => { calls.scaled.push(cue); },
    playSfx: (key) => { calls.sfx.push(key); },
    playAmbience: () => { calls.ambience += 1; },
  };
  const preamble = [
    'let audioPrevHp = null;',
    'let audioPrevHpAll = null;',
    'let audioPrevMetaAll = null;',
    'let audioPrevSheepOwners = new Map();',
    'let audioHousedPrev = false;',
    'let lastAttackAlert = null;',
  ].join('\n');
  const factory = new Function(
    ...Object.keys(env),
    `${preamble}\n${updateSrc}\nreturn { updateAudioWorldState, getAlert: () => lastAttackAlert };`,
  );
  const api = factory(...Object.values(env));
  return {
    ...api,
    calls,
    setClock: (t) => { clock = t; },
    frame: () => api.updateAudioWorldState(false),
  };
}

const freshWorld = () => ({ vilHp: 45, solHp: 40, tcHpFrac: 1.0, tcX: 60, tcY: 60 });

// ------------------------------------------------------------------
// The cue + located alert, driven by the real function.
// ------------------------------------------------------------------

test('TC hpFrac drop fires the town (bell) alert and locates it at the TC', () => {
  const world = freshWorld();
  const c2 = makeClient(world);
  c2.frame(); // seeds the previous-HP snapshot; nothing to compare yet
  assert.deepEqual(c2.calls.attack, [], 'the seed frame alerts nothing');
  world.tcHpFrac = 0.9; // the TC takes a hit: 2400 -> ~2160
  c2.setClock(2000);
  c2.frame();
  assert.deepEqual(c2.calls.attack, [true], 'one town alert for the TC hit');
  const alert = c2.getAlert();
  assert.ok(alert, 'the located alert is set');
  assert.equal(alert.x, 60, 'alert x is the TC');
  assert.equal(alert.y, 60, 'alert y is the TC');
  assert.equal(alert.at, 2000, 'alert timestamp is the drop frame');
  assert.ok(alertFresh(alert, 2000), 'the alert is fresh at once');
  assert.ok(alertFlashOn(alert, 2100), 'the blink is lit 100 ms in');
});

test('villager HP drop fires the town alert; soldier HP drop fires the horn', () => {
  const world = freshWorld();
  const c = makeClient(world);
  c.frame();
  world.vilHp = 30;
  c.setClock(2000);
  c.frame();
  assert.deepEqual(c.calls.attack, [true], 'a hurt villager is a town alert');
  const world2 = freshWorld();
  const c2 = makeClient(world2);
  c2.frame();
  world2.solHp = 25;
  c2.setClock(2000);
  c2.frame();
  assert.deepEqual(c2.calls.attack, [false], 'a hurt soldier is the horn');
});

test('no HP drop, and HP rising, stay silent', () => {
  const world = freshWorld();
  const c = makeClient(world);
  c.frame();
  c.setClock(2000);
  c.frame(); // identical snapshot
  assert.deepEqual(c.calls.attack, [], 'a flat frame alerts nothing');
  world.tcHpFrac = 1.0; // cannot rise above the seed, but a heal path:
  world.vilHp = 45;
  c.setClock(3000);
  c.frame();
  assert.deepEqual(c.calls.attack, [], 'HP rising is not an attack');
  assert.equal(c.getAlert(), null, 'no located alert without a drop');
});

test('the cue fires per drop; the located marker re-arms only after the 9 s gate', () => {
  const world = freshWorld();
  const c = makeClient(world);
  c.frame();
  world.tcHpFrac = 0.9;
  c.setClock(2000);
  c.frame();
  assert.deepEqual(c.calls.attack, [true], 'first drop cues once');
  assert.equal(c.getAlert().at, 2000, 'marker set at the first drop');
  // A second drop 3 s later: the cue fires again (the audio engine's
  // own 9 s throttle is what paces the sound), but the marker stays.
  world.tcHpFrac = 0.8;
  c.setClock(5000);
  c.frame();
  assert.deepEqual(c.calls.attack, [true, true], 'second drop cues again');
  assert.equal(c.getAlert().at, 2000, 'marker does NOT move inside the gate');
  // Past the gate the marker follows the latest drop.
  world.tcHpFrac = 0.7;
  c.setClock(11000);
  c.frame();
  assert.equal(c.calls.attack.length, 3, 'third drop cues');
  assert.equal(c.getAlert().at, 11000, 'marker re-arms past 9 s');
});

// ------------------------------------------------------------------
// The minimap painter, driven for real.
// ------------------------------------------------------------------

function recordingCtx() {
  const calls = [];
  const store = {};
  const ctx = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'calls') return calls;
      return (...args) => { calls.push([prop, ...args]); };
    },
    set(_t, prop, value) {
      calls.push(['set', prop, value]);
      store[prop] = value;
      return true;
    },
  });
  return ctx;
}

const mmState = (alert) => ({
  gridW: 4, gridH: 4, cellSize: 1,
  obstacles: new Array(16).fill(0),
  nodes: [], buildings: [], entities: [],
  alert, flares: [], cam: null,
});

test('minimap: a lit alert paints a red X at the attack location', () => {
  const g = createMinimap({ worldHalf: 60, width: 200, height: 200 });
  const ctx = recordingCtx();
  renderMinimap(ctx, g, mmState({ x: 60, y: 60, on: true }));
  const [mx, my] = worldToMinimap(g, 60, 60);
  // Find the stroke issued while the strokeStyle was the alert red.
  let alertStroke = false;
  let style = null;
  for (const call of ctx.calls) {
    if (call[0] === 'set' && call[1] === 'strokeStyle') style = call[2];
    if (call[0] === 'stroke' && style === ALERT_COLOR) alertStroke = true;
  }
  assert.ok(alertStroke, 'the alert X is stroked in the alert red');
  const pts = ctx.calls
    .filter((call) => call[0] === 'moveTo' || call[0] === 'lineTo')
    .map((call) => [call[1], call[2]]);
  assert.ok(
    pts.some(([x, y]) => Math.abs(x - (mx - 5)) < 0.01 && Math.abs(y - (my - 5)) < 0.01),
    'the X reaches the alert point minus its radius',
  );
  assert.ok(
    pts.some(([x, y]) => Math.abs(x - (mx + 5)) < 0.01 && Math.abs(y - (my + 5)) < 0.01),
    'the X reaches the alert point plus its radius',
  );
});

test('minimap: an alert in its blink-off phase, or no alert, paints no X', () => {
  const g = createMinimap({ worldHalf: 60, width: 200, height: 200 });
  for (const alert of [{ x: 60, y: 60, on: false }, null]) {
    const ctx = recordingCtx();
    renderMinimap(ctx, g, mmState(alert));
    const strokedAlert = ctx.calls.some(
      (call, i) => call[0] === 'stroke' && ctx.calls
        .slice(0, i)
        .filter((c) => c[0] === 'set' && c[1] === 'strokeStyle')
        .at(-1)?.[2] === ALERT_COLOR,
    );
    assert.equal(strokedAlert, false, `no red X for alert ${JSON.stringify(alert)}`);
  }
});

// ------------------------------------------------------------------
// Wiring pin: the frame loop hands the located alert to the minimap.
// ------------------------------------------------------------------

test('wiring: app.js passes lastAttackAlert into renderMinimap with the alerts.js blink', () => {
  assert.ok(appJs.includes('alert: alertFresh(lastAttackAlert, performance.now())'),
    'the minimap call gates on alertFresh(lastAttackAlert)');
  assert.ok(appJs.includes('on: alertFlashOn(lastAttackAlert, performance.now())'),
    'the minimap call computes the blink from alertFlashOn(lastAttackAlert)');
  assert.ok(appJs.includes("if (alertDue(lastAttackAlert, now)) {"),
    'the located marker is re-armed behind the 9 s gate');
});
