// Edge-pan / pointer-lock defect family (bot-loop #635; probe in
// ~/workspace/skirmish-study/handoffs/edgepan-probe.md).
//
// THE DEFECTS (pristine c03c5fa), all in the client:
//   (1) enterGameCapture asked fullscreen FIRST: requestFullscreen()
//       consumes the transient activation the lock request needed,
//       so the lock was refused and the "Click to capture the
//       mouse" pill stayed up after every click.
//   (2) requestGamePointerLock's lockRequestInFlight guard had no
//       timeout: a promise that never settles (tab unfocused /
//       backgrounded) swallowed every later pill click forever,
//       with no visible reason.
//   (3) The pill sits at z 30, below the full-screen overlays
//       (z 40) and under the open chat box (same z, later in the
//       DOM): with one of those open the pill looked clickable
//       but no click reached it.
//   (4) document mouseleave nulled mouseClientPt, so edge-pan in
//       an unlocked windowed match died after exactly one frame's
//       step — the last in-window mousemove — and never resumed.
//   (5) Nothing on screen said which state was gating the arrow
//       keys (locked / chat-open / replay / paused / ended), so a
//       dead arrow key was undiagnosable without the code.
//
// THE FIX (client JS only): lock before fullscreen; a 5 s
// watchdog releases the guard and names the refusal on the
// pill; the pill hides while any full-screen overlay or the
// chat box is open; mouseleave clamps the last point to the
// viewport edge while the match can still pan; a small
// persistent pan-state line names the gating state.
//
// The harness slices the REAL functions out of app.js
// (occorder/applykeys-style) and runs them against stub state.
// Every test below FAILS on pristine c03c5fa and PASSES with
// the fix, except the two pins marked "kept" — behaviour that
// must be identical on both trees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { edgePan } from './hotkeys.js';

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(join(here, '..', 'app.js'), 'utf8');

function sliceFn(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `${startMarker} found in app.js`);
  const b = src.indexOf(endMarker, a + startMarker.length);
  assert.ok(b > a, `${endMarker} found after ${startMarker}`);
  return src.slice(a, b);
}

function sliceFnOpt(src, startMarker, endMarker, fallbackMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `${startMarker} found in app.js`);
  let b = src.indexOf(endMarker, a + startMarker.length);
  if (b < 0 && fallbackMarker) b = src.indexOf(fallbackMarker, a + startMarker.length);
  assert.ok(b > a, `${endMarker} found after ${startMarker}`);
  return src.slice(a, b);
}

const hasDropFn = appJs.includes('function dropMouseClientPt()');
const hasCaptureBlocked = appJs.includes('function captureBlocked()');
const hasPanState = appJs.includes('function syncPanState()');
const hasLockTimeout = appJs.includes('LOCK_REQUEST_TIMEOUT_MS');
const hasEndLockRequest = appJs.includes('function endLockRequest()');

const cameraPanGatedSrc = sliceFn(appJs, 'function cameraPanGated() {', '\nfunction applyKeys');
const dropSrc = hasDropFn
  ? sliceFn(appJs, 'function dropMouseClientPt() {', '\n// --- Fullscreen + pointer lock')
  : '';
const pointerLockSupportedSrc = sliceFnOpt(appJs, 'function pointerLockSupported() {', '\n// A full-screen overlay', '\n// The pill shows');
const captureBlockedSrc = hasCaptureBlocked
  ? sliceFn(appJs, 'function captureBlocked() {', '\n// The pill shows')
  : '';
const syncCaptureOverlaySrc = sliceFnOpt(appJs, 'function syncCaptureOverlay() {', '\n// The pan-state line', '\nfunction positionLockCursor');
const panStateTextSrc = hasPanState
  ? sliceFn(appJs, 'function panStateText() {', '\nfunction syncPanState')
  : '';
const syncPanStateSrc = hasPanState
  ? sliceFn(appJs, 'function syncPanState() {', '\nfunction positionLockCursor')
  : '';
const positionLockCursorSrc = sliceFn(appJs, 'function positionLockCursor() {', '\nfunction syncPointerLock');
const syncPointerLockSrc = sliceFn(appJs, 'function syncPointerLock() {', '\nfunction advanceVirtualCursor');
const clearLockTimerSrc = hasEndLockRequest
  ? sliceFn(appJs, 'function clearLockRequestTimer() {', '\n// The request is over')
  : '';
const endLockRequestSrc = hasEndLockRequest
  ? sliceFn(appJs, 'function endLockRequest() {', '\nfunction pointerLockSupported')
  : '';
const requestLockSrc = sliceFn(appJs, 'function requestGamePointerLock() {', '\n// pointerlockerror');
const onLockErrorSrc = sliceFn(appJs, 'function onPointerLockError() {', '\nfunction exitGamePointerLock');
const isFullscreenSrc = sliceFn(appJs, 'function isFullscreen() {', '\nfunction syncFullscreenUi');
const fsHintSrc = sliceFn(appJs, 'function fsHintAlreadyShown() {', '\nfunction markFsHintShown');
const requestFullscreenSrc = sliceFn(appJs, 'function requestGameFullscreen() {', '\nfunction toggleFullscreen');
const enterCaptureSrc = sliceFn(appJs, 'function enterGameCapture() {', '\n// --- Locked-event routing');
const chatElementsSrc = sliceFn(appJs, 'function chatElements() {', '\nfunction chatInputOpen');
const chatInputOpenSrc = sliceFn(appJs, 'function chatInputOpen() {', '\nfunction openChatInput');

const STR = {
  'capture.click': 'Click to capture the mouse',
  'capture.refused': 'Browser refused the capture — click again',
  'capture.timeout': 'Capture request timed out — click again',
  'panstate.locked': 'Mouse locked · arrow keys pan',
  'panstate.unlocked': 'Mouse unlocked · arrow keys pan',
  'panstate.chat': 'Chat open · arrows type in chat',
  'panstate.replay': 'Replay · camera keys off',
  'panstate.paused': 'Paused · camera keys off',
  'panstate.ended': 'Match ended · camera keys off',
  'chat.placeholder': 'Say something…',
};
const t = (k) => STR[k] ?? k;

function makeTimers() {
  const timers = [];
  return {
    timers,
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout: (id) => { const rec = timers.find((x) => x.id === id); if (rec) rec.cleared = true; },
    fire: (i = 0) => { const rec = timers[i]; if (rec && !rec.cleared) rec.fn(); },
  };
}

function makeHarness({
  paused = false, matchEnded = false, playback = null, inMatch = true,
  pointerLocked = false, captureWanted = true,
  mouseClientPt = null, helpVisible = false, pauseMenuVisible = false,
  diploVisible = false, scoreVisible = false, techtreeVisible = false,
  endVisible = false, reportVisible = false, chatOpen = false,
  lockImpl = null, fullscreenImpl = null, calls = null,
} = {}) {
  const timers = makeTimers();
  const ov = (visible) => ({ style: { display: visible ? 'flex' : 'none' } });
  const chatBox = { hidden: !chatOpen };
  const chatInput = { value: '', placeholder: '', addEventListener() {}, focus() {}, blur() {} };
  const chatCodes = { textContent: '' };
  const documentStub = {
    body: { classList: { contains: (c) => c === 'in-match' && inMatch } },
    pointerLockElement: null,
    webkitPointerLockElement: null,
    fullscreenElement: null,
    webkitFullscreenElement: null,
    documentElement: {
      requestFullscreen: fullscreenImpl || (() => new Promise(() => {})),
    },
    getElementById: (id) => ({
      'chat-log': {}, 'chat-box': chatBox,
      'chat-codes': chatCodes, 'chat-input': chatInput,
    }[id] || null),
  };
  const canvas = {
    width: 1280,
    requestPointerLock: lockImpl || (() => new Promise(() => {})),
    webkitRequestPointerLock: undefined,
    getBoundingClientRect: () => ({ width: 1280 }),
  };
  const env = {
    paused, matchEnded, playback,
    document: documentStub,
    helpOverlay: ov(helpVisible),
    pauseMenu: ov(pauseMenuVisible),
    diploOverlay: ov(diploVisible),
    scoreOverlay: ov(scoreVisible),
    techtreeOverlay: ov(techtreeVisible),
    endOverlay: ov(endVisible),
    reportOverlay: ov(reportVisible),
    mouseClientPt,
    window: { innerWidth: 1280, innerHeight: 800 },
    captureOverlayEl: { hidden: true },
    // applyStaticStrings has already put the base label on the
    // pill by the time any of this runs; the fixed sync only
    // rewrites it when a refusal is outstanding.
    captureOverlayTxt: { textContent: 'Click to capture the mouse' },
    panStateEl: { hidden: true, textContent: '' },
    captureWanted, pointerLocked,
    lockRequestInFlight: false, lockRequestTimer: 0, lockRefusal: '',
    LOCK_REQUEST_TIMEOUT_MS: 5000,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, timers,
    virtualCursor: { x: 0, y: 0 },
    lockCursorEl: { hidden: true, style: {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    fsHintPending: false,
    TAUNT_CODES: ['11', '12'],
    TAUNTS: { 11: 'Yes', 12: 'No' },
    chatEls: null, chatBox,
    canvas, t,
  };
  const names = Object.keys(env);
  const factory = new Function(
    ...names,
    `${cameraPanGatedSrc}\n${dropSrc}\n${pointerLockSupportedSrc}\n${captureBlockedSrc}\n` +
    `${syncCaptureOverlaySrc}\n${panStateTextSrc}\n${syncPanStateSrc}\n${positionLockCursorSrc}\n` +
    `${syncPointerLockSrc}\n${clearLockTimerSrc}\n${endLockRequestSrc}\n${requestLockSrc}\n` +
    `${onLockErrorSrc}\n${isFullscreenSrc}\n${fsHintSrc}\n${requestFullscreenSrc}\n` +
    `${enterCaptureSrc}\n${chatElementsSrc}\n${chatInputOpenSrc}\n` +
    'return { ' +
    'get paused() { return paused; }, set paused(v) { paused = v; }, ' +
    'get matchEnded() { return matchEnded; }, set matchEnded(v) { matchEnded = v; }, ' +
    'get playback() { return playback; }, set playback(v) { playback = v; }, ' +
    'get mouseClientPt() { return mouseClientPt; }, set mouseClientPt(v) { mouseClientPt = v; }, ' +
    'get captureWanted() { return captureWanted; }, set captureWanted(v) { captureWanted = v; }, ' +
    'get pointerLocked() { return pointerLocked; }, set pointerLocked(v) { pointerLocked = v; }, ' +
    'get lockRequestInFlight() { return lockRequestInFlight; }, ' +
    'get lockRequestTimer() { return lockRequestTimer; }, ' +
    'get lockRefusal() { return lockRefusal; }, ' +
    'get fsHintPending() { return fsHintPending; }, ' +
    'dropMouseClientPt: typeof dropMouseClientPt === "function" ? dropMouseClientPt : null, ' +
    'captureBlocked: typeof captureBlocked === "function" ? captureBlocked : null, ' +
    'panStateText: typeof panStateText === "function" ? panStateText : null, ' +
    'syncPanState: typeof syncPanState === "function" ? syncPanState : null, ' +
    'syncCaptureOverlay, requestGamePointerLock, onPointerLockError, syncPointerLock, ' +
    'enterGameCapture, chatInputOpen, cameraPanGated, ' +
    'panStateEl, captureOverlayEl, captureOverlayTxt, chatBox, document, canvas, timers, virtualCursor, ' +
    'diploOverlay, scoreOverlay, techtreeOverlay, helpOverlay, pauseMenu, endOverlay, reportOverlay, ' +
    '};',
  );
  const h = factory(...names.map((k) => env[k]));
  h._calls = calls;
  return h;
}

const tick = async () => { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };

// ------------------------------------------------------------------
// Wiring pins (fail on pristine: the new code does not exist).

test('wiring: dropMouseClientPt clamps while the match can pan, and mouseleave is wired to it', () => {
  assert.ok(hasDropFn, 'dropMouseClientPt() is defined in app.js');
  assert.match(dropSrc, /cameraPanGated\(\)/,
    'the clamp only applies while the camera could still pan');
  assert.match(dropSrc, /Math\.min\(Math\.max\(mouseClientPt\.x, 0\)/,
    'the point is clamped to the viewport, never nulled, while live');
  assert.ok(appJs.includes("document.addEventListener('mouseleave', dropMouseClientPt)"),
    'the mouseleave listener calls dropMouseClientPt');
});

test('wiring: enterGameCapture requests the lock BEFORE fullscreen', () => {
  assert.ok(enterCaptureSrc.indexOf('requestGamePointerLock()') >= 0, 'enterGameCapture requests the lock');
  assert.ok(enterCaptureSrc.indexOf('requestGameFullscreen()') >= 0, 'enterGameCapture requests fullscreen');
  assert.ok(enterCaptureSrc.indexOf('requestGamePointerLock()') < enterCaptureSrc.indexOf('requestGameFullscreen()'),
    'the lock request comes first — requestFullscreen() consumes the transient activation');
});

test('wiring: the lock request has a 5 s watchdog that releases the guard', () => {
  assert.ok(hasLockTimeout, 'LOCK_REQUEST_TIMEOUT_MS is defined in app.js');
  assert.ok(hasEndLockRequest, 'endLockRequest() is defined in app.js');
  assert.match(requestLockSrc, /setTimeout/,
    'requestGamePointerLock arms a timeout');
  assert.match(requestLockSrc, /LOCK_REQUEST_TIMEOUT_MS/,
    'the timeout uses the named watchdog interval');
  assert.match(requestLockSrc, /capture\.timeout/,
    'the watchdog names the timeout on the pill');
});

test('wiring: the pill hides under overlays/chat and carries the refusal reason', () => {
  assert.ok(hasCaptureBlocked, 'captureBlocked() is defined in app.js');
  assert.match(captureBlockedSrc, /chatInputOpen\(\)/,
    'captureBlocked consults the open chat box');
  for (const name of ['helpOverlay', 'diploOverlay', 'scoreOverlay', 'techtreeOverlay', 'endOverlay', 'reportOverlay']) {
    assert.ok(captureBlockedSrc.includes(name), `captureBlocked checks ${name}`);
  }
  assert.match(syncCaptureOverlaySrc, /captureBlocked\(\)/,
    'syncCaptureOverlay consults captureBlocked()');
  assert.match(syncCaptureOverlaySrc, /lockRefusal/,
    'syncCaptureOverlay puts the refusal reason on the pill label');
  assert.match(syncCaptureOverlaySrc, /syncPanState\(\)/,
    'syncCaptureOverlay refreshes the pan-state line');
});

// ------------------------------------------------------------------
// Mouseleave clamp (all FAIL on pristine: no dropMouseClientPt).

test('(4) live match: mouseleave keeps the point, clamped to the edge, and edge-pan still steps', () => {
  assert.ok(hasDropFn, 'dropMouseClientPt() is defined in app.js');
  const h = makeHarness({ mouseClientPt: { x: 2, y: 400 } });
  h.dropMouseClientPt();
  assert.notEqual(h.mouseClientPt, null, 'the point survives mouseleave in a live match');
  assert.deepEqual(h.mouseClientPt, { x: 2, y: 400 }, 'an in-viewport point is untouched');
  assert.deepEqual(edgePan(h.mouseClientPt.x, h.mouseClientPt.y, 1280, 800, 6), { x: 1, y: 0 },
    'the kept point is still in the 6 px edge band, so edge-pan keeps running');
});

test('(4) live match: a point outside the viewport clamps to the edge instead of nulling', () => {
  assert.ok(hasDropFn, 'dropMouseClientPt() is defined in app.js');
  const h = makeHarness({ mouseClientPt: { x: -30, y: 900 } });
  h.dropMouseClientPt();
  assert.deepEqual(h.mouseClientPt, { x: 0, y: 799 },
    'the point clamps to the viewport corner it left by');
});

test('(4) gated match: mouseleave still drops the point when there is nothing to pan', () => {
  assert.ok(hasDropFn, 'dropMouseClientPt() is defined in app.js');
  for (const opts of [
    { paused: true, pauseMenuVisible: true },
    { matchEnded: true },
    { playback: { idx: 0 } },
    { inMatch: false },
    { helpVisible: true },
  ]) {
    const h = makeHarness({ mouseClientPt: { x: 2, y: 400 }, ...opts });
    h.dropMouseClientPt();
    assert.equal(h.mouseClientPt, null, `the point is dropped for ${JSON.stringify(opts)}`);
  }
});

// ------------------------------------------------------------------
// Pill visibility (FAIL on pristine: the pill shows under panels).

test('(3) baseline (kept): live uncaptured match, nothing open — the pill shows with its base label', () => {
  const h = makeHarness({});
  h.syncCaptureOverlay();
  assert.equal(h.captureOverlayEl.hidden, false, 'the pill shows');
  assert.equal(h.captureOverlayTxt.textContent, 'Click to capture the mouse', 'base label, no refusal');
});

test('(3) open chat box: the pill hides — its clicks would land on the chat box', () => {
  const h = makeHarness({ chatOpen: true });
  h.syncCaptureOverlay();
  assert.equal(h.captureOverlayEl.hidden, true, 'the pill hides while the chat box is open');
});

test('(3) any full-screen overlay open: the pill hides — its clicks would land on the panel', () => {
  const cases = [
    ['help', { helpVisible: true }],
    ['pause menu', { pauseMenuVisible: true }],
    ['diplomacy', { diploVisible: true }],
    ['score', { scoreVisible: true }],
    ['tech tree', { techtreeVisible: true }],
    ['end card', { endVisible: true }],
    ['report', { reportVisible: true }],
  ];
  for (const [name, opts] of cases) {
    const h = makeHarness({ ...opts });
    h.syncCaptureOverlay();
    assert.equal(h.captureOverlayEl.hidden, true, `the pill hides under the ${name} overlay`);
  }
});

test('(3) the pill returns the moment the panel closes', () => {
  const h = makeHarness({ diploVisible: true });
  h.syncCaptureOverlay();
  assert.equal(h.captureOverlayEl.hidden, true, 'hidden while diplomacy is open');
  h.diploOverlay.style.display = 'none';
  h.syncCaptureOverlay();
  assert.equal(h.captureOverlayEl.hidden, false, 'shown again once the panel closes');
});

// ------------------------------------------------------------------
// Lock-request guard: timeout + refusal (FAIL on pristine).

test('(2) a lock request that never settles: the 5 s watchdog releases the guard and names the timeout', () => {
  assert.ok(hasLockTimeout, 'LOCK_REQUEST_TIMEOUT_MS is defined in app.js');
  let calls = 0;
  const h = makeHarness({ lockImpl: () => { calls++; return new Promise(() => {}); } });
  h.requestGamePointerLock();
  assert.equal(h.lockRequestInFlight, true, 'the guard is up while the request is in flight');
  assert.equal(h.timers.timers.length, 1, 'one watchdog timer is armed');
  assert.equal(h.timers.timers[0].ms, 5000, 'the watchdog fires after 5 s');
  h.timers.fire(0);
  assert.equal(h.lockRequestInFlight, false, 'the watchdog releases the guard');
  assert.equal(h.lockRefusal, 'Capture request timed out — click again', 'the timeout is named');
  h.syncCaptureOverlay();
  assert.match(h.captureOverlayTxt.textContent, /timed out/,
    'the pill tells the player the request timed out');
  h.requestGamePointerLock();
  assert.equal(calls, 2, 'the next click issues a fresh lock request — the pill is not dead');
});

test('(2) a refused lock request: the guard releases and the pill names the refusal', async () => {
  let calls = 0;
  const h = makeHarness({ lockImpl: () => { calls++; return Promise.reject(new Error('SecurityError')); } });
  h.requestGamePointerLock();
  await tick();
  assert.equal(h.lockRequestInFlight, false, 'the guard releases on refusal');
  assert.equal(h.lockRefusal, 'Browser refused the capture — click again', 'the refusal is named');
  h.syncCaptureOverlay();
  assert.match(h.captureOverlayTxt.textContent, /refused/,
    'the pill tells the player the browser refused the capture');
  h.requestGamePointerLock();
  assert.equal(calls, 2, 'the next click retries');
});

test('(2) pointerlockerror: the guard releases and the pill names the refusal', () => {
  assert.ok(hasEndLockRequest, 'endLockRequest() is defined in app.js');
  const h = makeHarness({ lockImpl: () => new Promise(() => {}) });
  h.requestGamePointerLock();
  assert.equal(h.lockRequestInFlight, true);
  h.onPointerLockError();
  assert.equal(h.lockRequestInFlight, false, 'the guard releases on pointerlockerror');
  assert.equal(h.lockRefusal, 'Browser refused the capture — click again');
});

// ------------------------------------------------------------------
// Lock-first order (FAILS on pristine: fullscreen goes first and
// a never-settling fullscreen promise means the lock is never
// requested at all in this harness).

test('(1) enterGameCapture requests the lock before fullscreen', () => {
  const order = [];
  const h = makeHarness({
    lockImpl: () => { order.push('lock'); return new Promise(() => {}); },
    fullscreenImpl: () => { order.push('fullscreen'); return new Promise(() => {}); },
  });
  h.enterGameCapture();
  assert.deepEqual(order, ['lock', 'fullscreen'],
    'the lock is requested inside the click gesture, fullscreen follows');
});

// ------------------------------------------------------------------
// Pan-state line (FAIL on pristine: no syncPanState).

test('(5) the pan-state line names the gating state, and hides outside a match', () => {
  assert.ok(hasPanState, 'syncPanState() is defined in app.js');
  const text = (opts) => {
    const h = makeHarness({ ...opts });
    h.syncCaptureOverlay();
    return { hidden: h.panStateEl.hidden, text: h.panStateEl.textContent };
  };
  assert.deepEqual(text({}), { hidden: false, text: 'Mouse unlocked · arrow keys pan' }, 'live match, unlocked');
  assert.deepEqual(text({ chatOpen: true }).text, 'Chat open · arrows type in chat', 'chat open');
  assert.deepEqual(text({ playback: { idx: 0 } }).text, 'Replay · camera keys off', 'replay');
  assert.deepEqual(text({ paused: true, pauseMenuVisible: true }).text, 'Paused · camera keys off', 'paused');
  assert.deepEqual(text({ matchEnded: true }).text, 'Match ended · camera keys off', 'match ended');
  assert.deepEqual(text({ inMatch: false }).hidden, true, 'hidden outside a match');
});

test('(5) a granted lock clears the refusal, seeds the virtual cursor where the mouse was, and the state line says locked', () => {
  assert.ok(hasPanState, 'syncPanState() is defined in app.js');
  const h = makeHarness({ lockImpl: () => Promise.resolve(), mouseClientPt: { x: 300, y: 200 } });
  h.requestGamePointerLock();
  h.document.pointerLockElement = h.canvas;
  h.syncPointerLock();
  assert.equal(h.pointerLocked, true, 'the lock registers');
  assert.equal(h.lockRequestInFlight, false, 'the guard releases on grant');
  assert.equal(h.lockRefusal, '', 'a granted lock clears any refusal');
  assert.deepEqual({ x: h.virtualCursor.x, y: h.virtualCursor.y }, { x: 300, y: 200 },
    'kept: the virtual cursor seeds where the real cursor was captured — no jump on entry');
  h.syncCaptureOverlay();
  assert.equal(h.panStateEl.textContent, 'Mouse locked · arrow keys pan', 'the state line says locked');
});
