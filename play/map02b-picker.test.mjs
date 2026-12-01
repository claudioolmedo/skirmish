// MAP-02 fourth slice — Lobby map-size picker wiring pins.
// Run from web-preview/play/:
//   node --test map02b-picker.test.mjs
//
// The picker (Tiny / Small / Medium / Large / Huge, default Tiny) lives in the
// Lobby create panel and rides the same plumbing the victory
// settings and the team assignment ride: createGame reads it
// into net.mapSize, the 'start' handshake carries it to the
// guest, the resync and the replay meta carry it to a rebuild /
// a playback, and buildMatchSim routes a non-default size to
// the sized WASM export. A Tiny pick changes nothing anywhere:
// default rooms, default replays and default room summaries read
// exactly as before. The options name the base dimension too
// (DE shows it since update 107882); the room summary keeps
// the bare name ("· Medium", "· Large", "· Huge").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  normalizeMapSize, mapSizeIsDefault, mapSizeLabel, MAP_SIZE_LABELS,
} from './netplay.js';
import { roomConfigText } from './room.js';
import { STRINGS } from './i18n.js';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');
const indexHtml = readFileSync(join(here, 'index.html'), 'utf8');
const wasmRs = readFileSync(join(here, '..', '..', 'sim', 'src', 'wasm.rs'), 'utf8');

function fnBody(sig) {
  const start = appJs.indexOf(sig);
  assert.ok(start >= 0, `${sig} exists`);
  const end = appJs.indexOf('\n}\n', start);
  assert.ok(end > start, `${sig} is delimited`);
  return appJs.slice(start, end);
}

// ------------------------------------------------------------ picker markup

test('the create panel offers Tiny / Small / Medium / Large / Huge, default Tiny', () => {
  assert.ok(indexHtml.includes('id="create-map-size"'), 'picker select exists');
  assert.ok(indexHtml.includes('<option value="0" selected>Tiny (120×120)</option>'), 'Tiny is the default');
  assert.ok(indexHtml.includes('<option value="1">Small (144×144)</option>'), 'Small offered');
  assert.ok(indexHtml.includes('<option value="2">Medium (168×168)</option>'), 'Medium offered');
  assert.ok(indexHtml.includes('<option value="3">Large (200×200)</option>'), 'Large offered');
  assert.ok(indexHtml.includes('<option value="4">Huge (240×240)</option>'), 'Huge offered');
  assert.ok(indexHtml.includes('id="set-map-size-name"'), 'picker row has its label span');
  // The Map row itself stays the fixed fact it was: Arabia only.
  assert.ok(indexHtml.includes('id="set-map-value">Arabia</span>'), 'Map stays Arabia');
  // The dimensions are the MAP-02 table's own (research-de/
  // map02-sizes-scaling.md): Tiny 120, Small 144, Medium 168,
  // Large 200, Huge 240. The summary label stays the bare name — see the
  // room-summary test below ("· Medium", "· Large", "· Huge", no dimension).
});

// ------------------------------------------------------------ size helpers

test('normalizeMapSize: tags 0–4 pass, junk falls back to Tiny', () => {
  assert.equal(normalizeMapSize(0), 0);
  assert.equal(normalizeMapSize(1), 1);
  assert.equal(normalizeMapSize(2), 2);
  assert.equal(normalizeMapSize(3), 3);
  assert.equal(normalizeMapSize(4), 4);
  assert.equal(normalizeMapSize('1'), 1, 'select values arrive as strings');
  assert.equal(normalizeMapSize('2'), 2);
  assert.equal(normalizeMapSize('3'), 3);
  assert.equal(normalizeMapSize('4'), 4);
  assert.equal(normalizeMapSize(undefined), 0);
  assert.equal(normalizeMapSize(null), 0);
  assert.equal(normalizeMapSize('tiny'), 0);
  assert.equal(normalizeMapSize(5), 0, 'no size carries tag 5 yet');
  assert.equal(normalizeMapSize(-1), 0);
  assert.equal(normalizeMapSize(1.5), 0, 'fractional tag');
  assert.deepEqual(MAP_SIZE_LABELS, ['Tiny', 'Small', 'Medium', 'Large', 'Huge']);
  assert.equal(mapSizeIsDefault(0), true);
  assert.equal(mapSizeIsDefault(1), false);
  assert.equal(mapSizeIsDefault(2), false);
  assert.equal(mapSizeIsDefault(3), false);
  assert.equal(mapSizeIsDefault(4), false);
  assert.equal(mapSizeIsDefault('junk'), true, 'junk reads default');
  assert.equal(mapSizeLabel(0), 'Tiny');
  assert.equal(mapSizeLabel(1), 'Small');
  assert.equal(mapSizeLabel(2), 'Medium');
  assert.equal(mapSizeLabel(3), 'Large');
  assert.equal(mapSizeLabel(4), 'Huge');
  assert.equal(mapSizeLabel(9), 'Tiny', 'unknown tag labels Tiny');
});

// ------------------------------------------------------------ buildMatchSim

test('buildMatchSim routes a non-default size to the sized export, with fallback', () => {
  const body = fnBody('function buildMatchSim(');
  assert.ok(body.includes("typeof WasmSim.new_match_victory_teams_kind_size === 'function'"),
    'the sized export is guarded like the teams export');
  assert.ok(body.includes('WasmSim.new_match_victory_teams_kind_size(seed, modeTag, v.timeLimitTicks, v.scoreTarget, victoryFlags(v), packTeamsWithLock(t, u), 0, s)'),
    'kind 0 (Arabia, the only kind) and the size tag ride the sized export');
  assert.ok(body.includes("WasmSim.new_match_victory_teams(seed, modeTag, v.timeLimitTicks, v.scoreTarget, victoryFlags(v), packTeamsWithLock(t, u))"),
    'the teams path stands for default sizes');
  assert.ok(body.includes('WasmSim.new_match(seed, modeTag)'),
    'the plain path stands for default everything');
  assert.ok(wasmRs.includes('pub fn new_match_victory_teams_kind_size('),
    'wasm export new_match_victory_teams_kind_size exists');
  assert.ok(wasmRs.includes('pub fn map_size_tag(&self) -> u32'),
    'wasm export map_size_tag exists');
});

// ------------------------------------------------------------ create panel → net

test('createGame reads the picker into net.mapSize', () => {
  assert.ok(appJs.includes("createMapSize: document.getElementById('create-map-size')"),
    'netUi looks the picker up');
  assert.ok(appJs.includes('net.mapSize = normalizeMapSize('),
    'createGame normalizes the pick into net.mapSize');
  assert.ok(appJs.includes("netUi.createMapSize ? Number(netUi.createMapSize.value) : 0"),
    'an absent picker reads as Tiny, like an absent speed reads standard');
  assert.ok(appJs.includes('mapSize: 0, // MAP-02'),
    'a fresh net controller starts Tiny');
});

// ------------------------------------------------------------ handshake

test('a solo match always builds Tiny, even after a sized room match', () => {
  const reset = fnBody('function resetSim(');
  assert.ok(reset.includes('matchMapSize = 0;'),
    'resetSim clears the size: solo has no size surface');
  assert.ok(reset.includes('matchTeamsUnlocked, matchMapSize)'),
    'the solo build passes the (Tiny) size explicitly');
});

test('refreshWorldLayers rebuilds the minimap geometry from the live size', () => {
  const body = fnBody('function refreshWorldLayers(');
  assert.ok(body.includes('mmGeom = createMinimap({'),
    'the minimap geometry follows the adopted sim, not the Tiny load probe');
  assert.ok(body.includes('worldHalf: HALF'), 'it scales from the live half-size');
});

test('the size rides the start handshake both ways', () => {
  const host = fnBody('async function hostStartMatch(');
  assert.ok(host.includes('matchMapSize = normalizeMapSize(net.mapSize)'),
    'the host builds under its pick');
  assert.ok(host.includes('mapSize: matchMapSize, // MAP-02'),
    'the host sends the size in the start message');
  const guest = fnBody('async function guestHandleStart(');
  assert.ok(guest.includes('net.mapSize = normalizeMapSize(msg.mapSize)'),
    'the guest adopts the host size');
  assert.ok(guest.includes('matchTeamsUnlocked, matchMapSize)'),
    'the guest builds with the adopted size');
  // The AI-room path takes the pick too — the size is a property
  // of the map, not of the guest seat.
  const ai = fnBody('async function hostStartAiMatch(');
  assert.ok(ai.includes('matchMapSize = normalizeMapSize(net.mapSize)'),
    'an AI-room match builds under the host pick');
  assert.ok(appJs.includes('mapSize: matchMapSize }'),
    'Restart replays an AI-room match at the same size');
});

// ------------------------------------------------------------ hello / resync / replay

test('the size rides the hello, the resync and the replay meta', () => {
  const hello = fnBody('function sendHello(');
  assert.ok(hello.includes('mapSize: matchMapSize, // MAP-02'),
    'the host hello advertises the match size');
  assert.ok(appJs.includes("if (net.role === 'guest' && msg.mapSize !== undefined)"),
    'the guest adopts the advertised size display-only');
  const resync = fnBody('function sendResync(');
  assert.ok(resync.includes('mapSize: matchMapSize, // MAP-02'),
    'the resync carries the size for the rebuild');
  const meta = fnBody('function sizeMeta(');
  assert.ok(meta.includes('if (mapSizeIsDefault(s)) return {};'),
    'Tiny recordings stay exactly the pre-MAP-02 shape');
  assert.ok(meta.includes('return { mapSize: s };'),
    'a sized recording carries its tag');
  assert.ok(appJs.includes('...sizeMeta(matchMapSize)'),
    'recorders spread the size fragment');
  assert.ok(appJs.includes('matchMapSize = normalizeMapSize(rec.mapSize)'),
    'a replay rebuilds under its recorded size');
});

// ------------------------------------------------------------ room summary

test('the room summary names a non-default size and stays silent on Tiny', () => {
  const plain = roomConfigText({});
  assert.ok(!plain.includes('Tiny'), 'a Tiny room reads exactly as before');
  assert.ok(!plain.includes('Medium'), 'no size segment by default');
  const medium = roomConfigText({ mapSize: 2, mapSizeLabel: 'Medium' });
  assert.ok(medium.includes('Medium'), 'a Medium room names its size');
  const large = roomConfigText({ mapSize: 3, mapSizeLabel: 'Large' });
  assert.ok(large.includes('Large'), 'a Large room names its size');
  const huge = roomConfigText({ mapSize: 4, mapSizeLabel: 'Huge' });
  assert.ok(huge.includes('Huge'), 'a Huge room names its size');
  const small = roomConfigText({ mapSize: 1, mapSizeLabel: 'Small' });
  assert.ok(small.includes('Small'), 'a Small room names its size');
  assert.ok(appJs.includes('mapSize: normalizeMapSize(net.mapSize), // MAP-02'),
    'renderRoom passes the normalized size');
  assert.ok(appJs.includes('mapSizeLabel: mapSizeLabel(net.mapSize), // MAP-02'),
    'renderRoom passes the size label');
});

// ------------------------------------------------------------ i18n

test('the picker label is localized in all three locales', () => {
  assert.equal(STRINGS.en['set.mapSize'], 'Map size');
  assert.equal(STRINGS['pt-BR']['set.mapSize'], 'Tamanho do mapa');
  assert.equal(STRINGS.es['set.mapSize'], 'Tamaño del mapa');
  assert.ok(appJs.includes("setText('set-map-size-name', 'set.mapSize')"),
    'the label span takes its text from the tables');
});
