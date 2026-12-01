// Unit tests for lobby.js (M9) — run from web-preview/play/:
//   node --test lobby.test.mjs
// The directory payload shaping, row models and sort orders behind
// the play page's open-games lobby browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LOBBIES_REFRESH_MS, MAX_LOBBY_ROWS, LOBBY_MAP_NAME,
  PING_GOOD_MS, PING_OK_MS, pingQuality,
  parseLobbies, lobbyTitle, lobbyRowModel, sortLobbyRows, joinTarget,
  filterLobbyRows, selectionSurvives,
} from './lobby.js';

test('parseLobbies accepts a well-formed directory payload', () => {
  const parsed = parseLobbies({
    open: [
      { room: 'abc123def4', region: 'wnam', players: 1, createdAt: 2000 },
      { room: 'zzz999yyyy', region: 'weur', players: 1, createdAt: 1000 },
    ],
    inProgress: 3,
  });
  assert.equal(parsed.inProgress, 3);
  assert.equal(parsed.open.length, 2);
  // Lobby order is oldest first, regardless of payload order.
  assert.equal(parsed.open[0].room, 'zzz999yyyy');
  assert.equal(parsed.open[1].room, 'abc123def4');
  assert.deepEqual(parsed.open[0], {
    room: 'zzz999yyyy', region: 'weur', players: 1, createdAt: 1000, locked: false,
    mapSize: 0,
  });
});

test('parseLobbies rejects payloads that are not directory-shaped', () => {
  assert.equal(parseLobbies(null), null);
  assert.equal(parseLobbies(42), null);
  assert.equal(parseLobbies('open'), null);
  assert.equal(parseLobbies({}), null);
  assert.equal(parseLobbies({ open: 'nope' }), null);
  assert.deepEqual(parseLobbies({ open: [] }), { open: [], inProgress: 0 });
});

test('parseLobbies drops junk entries and clamps inProgress', () => {
  const parsed = parseLobbies({
    open: [
      { room: 'probe-wnam-x1', region: 'wnam', players: 1, createdAt: 1 },
      { room: 'full000000', region: 'wnam', players: 2, createdAt: 2 },
      { room: 'bad room!', region: 'wnam', players: 1, createdAt: 3 },
      { room: 42, region: 'wnam', players: 1, createdAt: 4 },
      null,
      'garbage',
      { room: 'good000001', region: 'sam', players: 1, createdAt: 5 },
      { room: 'good000002', players: 1 },
    ],
    inProgress: -4,
  });
  assert.equal(parsed.inProgress, 0);
  // createdAt 0 (missing in the payload) sorts before createdAt 5.
  assert.deepEqual(parsed.open.map((g) => g.room), ['good000002', 'good000001']);
  const noTs = parsed.open.find((g) => g.room === 'good000002');
  assert.equal(noTs.createdAt, 0);
  assert.equal(noTs.region, '');
});

test('parseLobbies caps the list length', () => {
  const open = [];
  for (let i = 0; i < MAX_LOBBY_ROWS + 10; i++) {
    open.push({ room: `room${String(i).padStart(6, '0')}`, region: 'wnam', players: 1, createdAt: i });
  }
  assert.equal(parseLobbies({ open, inProgress: 0 }).open.length, MAX_LOBBY_ROWS);
});

test('lobbyTitle and lobbyRowModel read like a DE lobby row', () => {
  assert.equal(lobbyTitle('North America West'), '1v1 Arabia — North America West');
  const row = lobbyRowModel(
    { room: 'abc123def4', region: 'wnam', players: 1, createdAt: 7 },
    { regionName: 'North America West', pingMs: 46.4 });
  assert.equal(row.title, '1v1 Arabia — North America West');
  assert.equal(row.server, 'North America West');
  assert.equal(row.playersText, '1/2');
  assert.equal(row.pingText, '46 ms');
  assert.equal(row.pingMs, 46.4);
  const unmeasured = lobbyRowModel(
    { room: 'abc123def4', region: 'oc', players: 1, createdAt: 7 },
    { regionName: 'Oceania', pingMs: null });
  assert.equal(unmeasured.pingText, '…');
  assert.equal(unmeasured.pingMs, null);
  // No name known: fall back to the region id rather than blank.
  const raw = lobbyRowModel(
    { room: 'abc123def4', region: 'eeur', players: 1, createdAt: 7 }, {});
  assert.equal(raw.server, 'eeur');
});

test('sortLobbyRows sorts by location with lobby order as the tiebreak', () => {
  const mk = (server, createdAt) => ({
    room: `${server}${createdAt}`, server, createdAt, pingMs: null,
  });
  const rows = [mk('Weur', 3), mk('Enam', 2), mk('Enam', 1), mk('Apac', 9)];
  assert.deepEqual(
    sortLobbyRows(rows, 'location', 1).map((r) => r.server + r.createdAt),
    ['Apac9', 'Enam1', 'Enam2', 'Weur3']);
  assert.deepEqual(
    sortLobbyRows(rows, 'location', -1).map((r) => r.server + r.createdAt),
    ['Weur3', 'Enam2', 'Enam1', 'Apac9']);
  // Input is not mutated.
  assert.equal(rows[0].server, 'Weur');
});

test('sortLobbyRows by ping keeps unmeasured rows last in both directions', () => {
  const mk = (pingMs, createdAt) => ({
    room: `r${createdAt}`, server: 'Wnam', createdAt, pingMs,
  });
  const rows = [mk(null, 1), mk(90, 2), mk(30, 3), mk(null, 4)];
  assert.deepEqual(sortLobbyRows(rows, 'ping', 1).map((r) => r.createdAt), [3, 2, 1, 4]);
  assert.deepEqual(sortLobbyRows(rows, 'ping', -1).map((r) => r.createdAt), [3, 2, 1, 4]);
  assert.deepEqual(sortLobbyRows(rows, 'created', -1).map((r) => r.createdAt), [4, 3, 2, 1]);
  assert.deepEqual(sortLobbyRows(rows).map((r) => r.createdAt), [1, 2, 3, 4]);
});

test('joinTarget validates the room and defaults the region', () => {
  assert.deepEqual(
    joinTarget({ room: 'abc123def4', region: 'weur' }),
    { room: 'abc123def4', region: 'weur', private: false });
  assert.deepEqual(
    joinTarget({ room: 'abc123def4' }),
    { room: 'abc123def4', region: 'wnam', private: false });
  assert.equal(joinTarget(null), null);
  assert.equal(joinTarget({ room: 'bad room' }), null);
  assert.equal(joinTarget({}), null);
});

test('parseLobbies keeps the M10 locked flag — strictly boolean', () => {
  const parsed = parseLobbies({
    open: [
      { room: 'lockroom01', region: 'wnam', players: 1, createdAt: 5, locked: true },
      { room: 'openroom01', region: 'weur', players: 1, createdAt: 6 },
      { room: 'junkroom01', region: 'sam', players: 1, createdAt: 7, locked: 'yes' },
    ],
    inProgress: 0,
  });
  assert.equal(parsed.open[0].locked, true);
  assert.equal(parsed.open[1].locked, false);
  // Anything but a literal true is not a lock (and never a password).
  assert.equal(parsed.open[2].locked, false);
});

// Lobby-size: the directory entry carries the room's map-size
// tag, normalized the same way the 'start' handshake normalizes
// it — a missing or junk tag reads as Tiny, the default.
test('parseLobbies carries the map size; missing or junk reads Tiny', () => {
  const parsed = parseLobbies({
    open: [
      { room: 'large0001', region: 'wnam', players: 1, createdAt: 1, mapSize: 3 },
      { room: 'tiny00001', region: 'weur', players: 1, createdAt: 2 },
      { room: 'junk00001', region: 'sam', players: 1, createdAt: 3, mapSize: 'huge' },
      { room: 'big000001', region: 'apac', players: 1, createdAt: 4, mapSize: 9 },
      { room: 'neg000001', region: 'oc', players: 1, createdAt: 5, mapSize: -1 },
      { room: 'huge00001', region: 'eeur', players: 1, createdAt: 6, mapSize: 4 },
    ],
    inProgress: 0,
  });
  assert.deepEqual(parsed.open.map((g) => g.mapSize), [3, 0, 0, 0, 0, 4]);
});

test('lobbyRowModel reads the size after the map name — Tiny adds nothing', () => {
  const opts = { regionName: 'North America West', pingMs: 46 };
  const tiny = lobbyRowModel(
    { room: 'tiny00001', region: 'wnam', players: 1, createdAt: 7, mapSize: 0 }, opts);
  assert.equal(tiny.mapText, 'Arabia');
  const missing = lobbyRowModel(
    { room: 'tiny00001', region: 'wnam', players: 1, createdAt: 7 }, opts);
  assert.equal(missing.mapText, 'Arabia');
  const large = lobbyRowModel(
    { room: 'large0001', region: 'wnam', players: 1, createdAt: 7, mapSize: 3 }, opts);
  assert.equal(large.mapText, 'Arabia · Large');
  const medium = lobbyRowModel(
    { room: 'med000001', region: 'wnam', players: 1, createdAt: 7, mapSize: 2 }, opts);
  assert.equal(medium.mapText, 'Arabia · Medium');
  const huge = lobbyRowModel(
    { room: 'huge00001', region: 'wnam', players: 1, createdAt: 7, mapSize: 4 }, opts);
  assert.equal(huge.mapText, 'Arabia · Huge');
  // Junk normalizes to Tiny — never to an accidental larger map.
  const junk = lobbyRowModel(
    { room: 'junk00001', region: 'wnam', players: 1, createdAt: 7, mapSize: 9 }, opts);
  assert.equal(junk.mapText, 'Arabia');
  // A localized map name keeps its size suffix the same way.
  const localized = lobbyRowModel(
    { room: 'large0001', region: 'wnam', players: 1, createdAt: 7, mapSize: 3 },
    { ...opts, strings: { mapName: 'Arábia' } });
  assert.equal(localized.mapText, 'Arábia · Large');
});

test('lobbyRowModel carries the lock marker for locked rooms', () => {
  const locked = lobbyRowModel(
    { room: 'lockroom01', region: 'wnam', players: 1, createdAt: 5, locked: true },
    { regionName: 'North America West', pingMs: 42 });
  assert.equal(locked.locked, true);
  assert.equal(locked.lockText, '🔒');
  const open = lobbyRowModel(
    { room: 'openroom01', region: 'wnam', players: 1, createdAt: 6 },
    { regionName: 'North America West', pingMs: 42 });
  assert.equal(open.locked, false);
  assert.equal(open.lockText, '');
});

test('joinTarget joins a locked row as a private room', () => {
  assert.deepEqual(
    joinTarget({ room: 'lockroom01', region: 'eeur', locked: true }),
    { room: 'lockroom01', region: 'eeur', private: true });
});

test('the refresh cadence is the briefed ~5 s', () => {
  assert.equal(LOBBIES_REFRESH_MS, 5000);
});

// ---------------------------------------------------------------- M11

test('pingQuality bands: green < 120, yellow < 220, red above', () => {
  assert.equal(PING_GOOD_MS, 120);
  assert.equal(PING_OK_MS, 220);
  assert.equal(pingQuality(0), 'good');
  assert.equal(pingQuality(119), 'good');
  assert.equal(pingQuality(120), 'ok');
  assert.equal(pingQuality(219), 'ok');
  assert.equal(pingQuality(220), 'bad');
  assert.equal(pingQuality(900), 'bad');
  // No measurement yet: no band, in any disguise.
  assert.equal(pingQuality(null), null);
  assert.equal(pingQuality(undefined), null);
  assert.equal(pingQuality(NaN), null);
  assert.equal(pingQuality('46'), null);
});

test('lobbyRowModel carries the M11 columns: Map and ping quality', () => {
  const row = lobbyRowModel(
    { room: 'abc123def4', region: 'wnam', players: 1, createdAt: 7 },
    { regionName: 'North America West', pingMs: 46 });
  assert.equal(row.mapText, 'Arabia');
  assert.equal(LOBBY_MAP_NAME, 'Arabia');
  assert.equal(row.quality, 'good');
  const far = lobbyRowModel(
    { room: 'abc123def4', region: 'oc', players: 1, createdAt: 7 },
    { regionName: 'Oceania', pingMs: 260 });
  assert.equal(far.quality, 'bad');
  const unmeasured = lobbyRowModel(
    { room: 'abc123def4', region: 'oc', players: 1, createdAt: 7 },
    { regionName: 'Oceania', pingMs: null });
  assert.equal(unmeasured.quality, null);
});

const M11_ROWS = () => [
  lobbyRowModel(
    { room: 'westopen01', region: 'wnam', players: 1, createdAt: 1 },
    { regionName: 'North America West', pingMs: 40 }),
  lobbyRowModel(
    { room: 'westlock01', region: 'wnam', players: 1, createdAt: 2, locked: true },
    { regionName: 'North America West', pingMs: 55 }),
  lobbyRowModel(
    { room: 'euroopen01', region: 'weur', players: 1, createdAt: 3 },
    { regionName: 'Europe West', pingMs: 130 }),
];

test('filterLobbyRows: no filters keeps every row, in order', () => {
  const rows = M11_ROWS();
  assert.deepEqual(filterLobbyRows(rows).map((r) => r.room),
    ['westopen01', 'westlock01', 'euroopen01']);
  assert.deepEqual(filterLobbyRows(rows, {}).map((r) => r.room),
    ['westopen01', 'westlock01', 'euroopen01']);
  assert.equal(rows.length, 3); // input untouched
});

test('filterLobbyRows: search matches title text, case-insensitively', () => {
  const rows = M11_ROWS();
  assert.deepEqual(
    filterLobbyRows(rows, { search: 'europe' }).map((r) => r.room),
    ['euroopen01']);
  assert.deepEqual(
    filterLobbyRows(rows, { search: '  NORTH AMERICA ' }).map((r) => r.room),
    ['westopen01', 'westlock01']);
  assert.deepEqual(
    filterLobbyRows(rows, { search: 'arabia' }).map((r) => r.room),
    ['westopen01', 'westlock01', 'euroopen01']);
  assert.deepEqual(filterLobbyRows(rows, { search: 'oceania' }), []);
  assert.deepEqual(
    filterLobbyRows(rows, { search: '' }).map((r) => r.room),
    ['westopen01', 'westlock01', 'euroopen01']);
});

test('filterLobbyRows: the Password toggle hides locked rows when off', () => {
  const rows = M11_ROWS();
  assert.deepEqual(
    filterLobbyRows(rows, { showPassword: false }).map((r) => r.room),
    ['westopen01', 'euroopen01']);
  assert.deepEqual(
    filterLobbyRows(rows, { showPassword: true }).map((r) => r.room),
    ['westopen01', 'westlock01', 'euroopen01']);
});

test('filterLobbyRows: the Server filter keeps one region; filters combine', () => {
  const rows = M11_ROWS();
  assert.deepEqual(
    filterLobbyRows(rows, { region: 'weur' }).map((r) => r.room),
    ['euroopen01']);
  assert.deepEqual(
    filterLobbyRows(rows, { region: 'oc' }), []);
  assert.deepEqual(
    filterLobbyRows(rows, { region: 'wnam', showPassword: false }).map((r) => r.room),
    ['westopen01']);
  assert.deepEqual(
    filterLobbyRows(rows, { region: 'wnam', search: 'europe' }), []);
});

test('selectionSurvives: the selection lives only while its row does', () => {
  const rows = M11_ROWS();
  assert.equal(selectionSurvives('westlock01', rows), true);
  assert.equal(selectionSurvives('gone000001', rows), false);
  assert.equal(selectionSurvives(null, rows), false);
  assert.equal(selectionSurvives('', rows), false);
  assert.equal(selectionSurvives('westopen01', []), false);
  // A filtered view decides Join: hidden by the Password toggle,
  // the locked selection no longer survives.
  const visible = filterLobbyRows(rows, { showPassword: false });
  assert.equal(selectionSurvives('westlock01', visible), false);
  assert.equal(selectionSurvives('westopen01', visible), true);
});
