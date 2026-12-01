// Minimap explored-terrain DIM palette verification (mmdim, bot-loop
// run #635 follow-up to the mmretention probe).
//
// The probe proved the render plumbing correct but the DIM palette
// too dark to see: MM_*_DIM at 1.43-2.37:1 vs the shroud, painted as
// ~1 px diamonds, so explored terrain never showed on the minimap
// although the main view showed it dimmed. The fix (minimap.js)
// lifts DIM toward the main view's effective explored brightness
// (FULL veiled 25% toward the main view's veil colour #06080c) and
// lifts the lowest FULL elevations so the DIM-vs-FULL gap survives.
//
// This smoke drives the REAL ../app.js in Node against a stub DOM
// (mmprobe harness, run #632, + auto-explore's window-listener
// capture and hand-pumped rAF) and checks the FIXED palette on the
// live code path: the DIM census still grows as the Scout explores
// (plumbing unchanged), every DIM fillStyle now measures >= 2.5:1
// vs the shroud, and a synthetic side-by-side render shows shroud /
// DIM / FULL as three distinct 1x1 fills at minimap scale.
//
// Run from web-preview/play/ (needs ../pkg built, see
// ./web-preview/build.sh):
//   node mmdim.smoke.mjs
// A smoke, not a unit test: not picked up by `node --test`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createMinimap,
  renderMinimap,
  SHROUD_COLOR, MM_LAND, MM_LAND_DIM, MM_WATER, MM_WATER_DIM,
  MM_SHALLOWS, MM_SHALLOWS_DIM, MM_DIRT, MM_DIRT_DIM, MM_SAND,
  MM_SAND_DIM, MM_SNOW, MM_SNOW_DIM, MM_ICE, MM_ICE_DIM,
  MM_ICE_NAV, MM_ICE_NAV_DIM, MM_BEACH, MM_BEACH_DIM,
  MM_MANGROVE, MM_MANGROVE_DIM,
} from './minimap.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WASM_BYTES = readFileSync(new URL('../pkg/skirmish_sim_bg.wasm', import.meta.url));

const DIM_SET = new Set([
  ...MM_LAND_DIM, MM_WATER_DIM, MM_SHALLOWS_DIM, MM_DIRT_DIM,
  MM_SAND_DIM, MM_SNOW_DIM, MM_ICE_DIM, MM_ICE_NAV_DIM,
  MM_BEACH_DIM, MM_MANGROVE_DIM,
]);
const FULL_SET = new Set([
  ...MM_LAND, MM_WATER, MM_SHALLOWS, MM_DIRT, MM_SAND, MM_SNOW,
  MM_ICE, MM_ICE_NAV, MM_BEACH, MM_MANGROVE,
]);

// Relative luminance + contrast ratio vs a reference (WCAG formula).
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}
function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The probe sim (same construction app.js does: seed 7, Normal
// Tiny) supplies ground truth for the START state only — the app
// sim diverges once the Scout explores.
const simMod = await import('../pkg/skirmish_sim.js');
await simMod.default(new Uint8Array(WASM_BYTES));
const probe = simMod.WasmSim.new_match(7, 2);
const PROBE_HALF = probe.world_half();
const PROBE_GW = probe.grid_width();
const PROBE_GH = probe.grid_height();
const PROBE_CS = probe.cell_size();
const probeFog0 = probe.fog();
let p0 = 0, p1 = 0, p2 = 0;
for (const v of probeFog0) { if (v === 0) p0++; else if (v === 1) p1++; else p2++; }

// ------------------------------------------------------------------ stubs
// (mmprobe harness, run #632, + auto-explore's window-listener
// capture and hand-pumped rAF so frames run without wall time.)

class RecCtx {
  constructor() {
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this._a = 1; this._b = 0; this._c = 0; this._d = 1; this._e = 0; this._f = 0;
    this.cur = this._fresh();
  }
  _fresh() {
    return { byColor: new Map(), viewports: [] };
  }
  beginWindow() { this.cur = this._fresh(); }
  snap() {
    const c = this.cur;
    let terrain = 0, shroud = 0, dim = 0, full = 0, other = 0;
    const otherColors = new Map();
    for (const [color, n] of c.byColor) {
      terrain += n;
      if (color === SHROUD_COLOR) shroud += n;
      else if (DIM_SET.has(color)) dim += n;
      else if (FULL_SET.has(color)) full += n;
      else { other += n; otherColors.set(color, n); }
    }
    const vps = c.viewports;
    return {
      terrainCells: terrain, shroudCells: shroud, dimCells: dim,
      fullCells: full, otherCells: other, otherColors,
      viewport: vps.length ? vps[vps.length - 1] : null,
      viewportFrames: vps.length,
    };
  }
  setTransform(a, b, c, d, e, f) { this._a = a; this._b = b; this._c = c; this._d = d; this._e = e; this._f = f; }
  fillRect(x, y, w, h) {
    // The terrain pass issues one 1x1 fillRect per cell; the TC
    // entity is a 6x6 fillRect. Only 1x1 counts are the census.
    if (w === 1 && h === 1) {
      const m = this.cur.byColor;
      m.set(this.fillStyle, (m.get(this.fillStyle) || 0) + 1);
    }
  }
  strokeRect(x, y, w, h) {
    this.cur.viewports.push({ x, y, w, h });
  }
  beginPath() {} moveTo() {} lineTo() {} closePath() {} fill() {} stroke() {}
  clip() {} save() {} restore() {} arc() {}
  measureText() { return { width: 10 }; }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  getImageData() { return { data: new Uint8ClampedArray(4) }; }
}
const MMCTX = new RecCtx();

class El {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.classList = {
      _set: new Set(),
      add(...cs) { cs.forEach((c) => this._set.add(c)); },
      remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
      toggle(c, on) { if (on === undefined) on = !this._set.has(c); on ? this._set.add(c) : this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    };
    this._listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.textContent = '';
    this._innerHTML = '';
    this.width = 300;
    this.height = 150;
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v); this.children = []; }
  addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
  removeEventListener() {}
  dispatch(ev, extra = {}) {
    const e = {
      preventDefault() {}, stopPropagation() {},
      target: this, currentTarget: this, ...extra,
    };
    for (const fn of this._listeners[ev] || []) fn(e);
    return e;
  }
  click() { this.dispatch('click'); }
  append(...kids) { this.children.push(...kids); }
  appendChild(k) { this.children.push(k); return k; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  closest() { return null; }
  focus() {}
  blur() {}
  remove() {}
  setPointerCapture() {}
  getBoundingClientRect() {
    return {
      left: 0, top: 0, right: this.width, bottom: this.height,
      width: this.width, height: this.height,
    };
  }
  getContext() { return this.id === 'minimap' ? MMCTX : CTX; }
}

const CTX = new Proxy({}, {
  get(t, p) {
    if (p === 'measureText') return () => ({ width: 10 });
    if (p === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    if (p === 'getLineDash') return () => [];
    if (p === 'createLinearGradient' || p === 'createRadialGradient') {
      return () => ({ addColorStop() {} });
    }
    if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
    if (typeof p === 'string' && !(p in t)) t[p] = () => {};
    return t[p];
  },
  set(t, p, v) { t[p] = v; return true; },
});

class FakeWS {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = {};
    this.sent = [];
    FakeWS.instances.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this._emit('open', {});
    });
  }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  _emit(ev, data) { for (const fn of this.listeners[ev] || []) fn(data); }
  send(data) {
    this.sent.push(data);
    if (data === 'probe') {
      queueMicrotask(() => {
        this._emit('message', { data: 'probe' });
        queueMicrotask(() => this._emit('message', { data: 'probe' }));
      });
    }
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this._emit('close', {});
  }
}

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
    _map: m,
  };
}

const winListeners = {};
const docListeners = {};
let rafCb = null;
let nowMs = 1000;

function makeTab(href) {
  const elements = new Map();
  const url = new URL(href);
  const tab = {
    session: makeStorage(),
    local: makeStorage(),
    fetchCalls: [],
    el(id) {
      if (!elements.has(id)) elements.set(id, new El(id === 'view' || id === 'minimap' ? 'canvas' : 'div', id));
      return elements.get(id);
    },
  };
  tab.body = tab.el('body');
  const location = {
    get href() { return url.href; },
    get origin() { return url.origin; },
    get pathname() { return url.pathname; },
    get search() { return url.search; },
    get hash() { return url.hash; },
  };
  const document = {
    getElementById: (id) => tab.el(id),
    createElement: (tag) => new El(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
    removeEventListener() {},
    elementFromPoint: () => null,
    body: tab.body,
    documentElement: new El('html'),
    readyState: 'complete',
    hidden: false,
  };
  const history = {
    replaceState: (_a, _b, u) => {
      if (u != null) {
        const next = new URL(u, url.href);
        url.pathname = next.pathname;
        url.search = next.search;
        url.hash = next.hash;
      }
    },
    pushState() {},
  };
  const fetch = async (u) => {
    const s = String(u);
    tab.fetchCalls.push(s);
    if (s.endsWith('.wasm')) {
      return new Response(new Uint8Array(WASM_BYTES), {
        headers: { 'Content-Type': 'application/wasm' },
      });
    }
    if (s.endsWith('/regions')) {
      return { ok: true, json: async () => ({ regions: [{ id: 'wnam', label: 'North America West' }, { id: 'weur', label: 'Europe West' }] }) };
    }
    if (s.endsWith('/lobbies')) {
      return { ok: true, json: async () => ({ open: [], inProgress: 0 }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  tab.location = location;
  tab.document = document;
  tab.history = history;
  tab.fetch = fetch;
  return tab;
}

class FakeImage {
  static plan = { mode: 'load', delayMs: 0 };
  constructor() {
    this.onload = null; this.onerror = null;
    this._listeners = {};
    this.complete = false;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
  }
  addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
  removeEventListener(ev, fn) {
    const l = this._listeners[ev] || [];
    const i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  }
  set src(v) {
    this._src = v;
    const plan = FakeImage.plan;
    if (plan.mode === 'hang') return;
    setTimeout(() => {
      this.complete = true;
      this.naturalWidth = 64;
      this.naturalHeight = 64;
      for (const fn of this._listeners.load || []) fn({});
      if (this.onload) this.onload({});
    }, plan.delayMs || 0);
  }
  get src() { return this._src; }
}

function installGlobals(tab) {
  const on = (store) => (t, fn) => { (store[t] ||= []).push(fn); };
  const defs = {
    document: tab.document,
    location: tab.location,
    history: tab.history,
    sessionStorage: tab.session,
    localStorage: tab.local,
    WebSocket: FakeWS,
    fetch: tab.fetch,
    Image: FakeImage,
    navigator: {
      hardwareConcurrency: 4, deviceMemory: 8, maxTouchPoints: 0,
      userAgent: 'mmretention-smoke',
      clipboard: { writeText: () => Promise.resolve() },
    },
    window: {
      innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
      addEventListener: on(winListeners), removeEventListener() {},
    },
    // Hand-pumped rAF (auto-explore pattern): the frame loop
    // stays registered in rafCb; pump() drives it with a
    // synthetic clock, so game time advances without wall time.
    requestAnimationFrame: (cb) => { rafCb = cb; return 1; },
    cancelAnimationFrame: () => {},
    addEventListener: on(winListeners),
    removeEventListener: () => {},
  };
  for (const [k, v] of Object.entries(defs)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
}

function pump(n = 1, step = 50) {
  for (let i = 0; i < n; i += 1) {
    nowMs += step;
    const cb = rafCb;
    rafCb = null;
    assert.ok(cb, 'the frame loop stays registered');
    cb(nowMs);
  }
}
function key(code) {
  const ev = {
    code, key: '', target: tab.document.body, repeat: false,
    ctrlKey: false, shiftKey: false, metaKey: false, altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  };
  for (const fn of winListeners.keydown || []) fn(ev);
  return ev;
}
const cmdButtons = () => tab.el('cmd-grid').children.filter((c) => c.tagName === 'BUTTON');
const cmdIds = () => cmdButtons().map((b) => b.id);

// ------------------------------------------------------------------ run

const tab = makeTab('https://skirmish.online/play/');
installGlobals(tab);
for (const id of ['pause-menu', 'help-overlay', 'end-overlay',
  'online-overlay', 'desync-overlay', 'peer-overlay', 'loading-overlay',
  'score-overlay', 'techtree-overlay']) {
  tab.el(id).style.display = 'none';
}
await import('../app.js?mmdim=1');
await sleep(400);
tab.el('minimap').width = 220;
tab.el('minimap').height = 124;

console.log(`probe sim (seed 7, Normal, Tiny): grid ${PROBE_GW}x${PROBE_GH} cell ${PROBE_CS} worldHalf ${PROBE_HALF}`);
console.log(`probe fog tick0: f0=${p0} f1=${p1} f2=${p2} of ${p0 + p1 + p2} (${(p0 / (p0 + p1 + p2) * 100).toFixed(1)}% shroud, ${(p2 / (p0 + p1 + p2) * 100).toFixed(1)}% visible, 0 explored-not-visible)`);
const g = createMinimap({ worldHalf: PROBE_HALF, width: 220, height: 124 });
console.log(`mmGeom: scale=${g.scale} (cell ${PROBE_CS} wu -> ${(PROBE_CS * g.scale).toFixed(2)} px wide, ${(PROBE_CS * g.scale / 2).toFixed(2)} px tall per cell diamond)`);

// --- palette legibility: the fix's DIM floor, pure numbers ---
// Every DIM entry must clear 2.5:1 vs the shroud (the point where
// 1 px cells stop reading as black) and stay strictly dimmer than
// its FULL counterpart; the darkest DIM is the binding case.
console.log('--- palette vs SHROUD #05070a (relative luminance / WCAG contrast) ---');
console.log(`SHROUD lum=${lum(SHROUD_COLOR).toFixed(4)}`);
const DIM_PAIRS = [
  ...MM_LAND.map((full, i) => [`LAND[${i}]`, full, MM_LAND_DIM[i]]),
  ['WATER', MM_WATER, MM_WATER_DIM],
  ['SHALLOWS', MM_SHALLOWS, MM_SHALLOWS_DIM],
  ['DIRT', MM_DIRT, MM_DIRT_DIM],
  ['SAND', MM_SAND, MM_SAND_DIM],
  ['SNOW', MM_SNOW, MM_SNOW_DIM],
  ['ICE', MM_ICE, MM_ICE_DIM],
  ['ICE_NAV', MM_ICE_NAV, MM_ICE_NAV_DIM],
  ['BEACH', MM_BEACH, MM_BEACH_DIM],
  ['MANGROVE', MM_MANGROVE, MM_MANGROVE_DIM],
];
for (const [name, full, dim] of DIM_PAIRS) {
  const dc = contrast(dim, SHROUD_COLOR);
  const fc = contrast(full, SHROUD_COLOR);
  console.log(`${name.padEnd(9)} FULL ${full} ${fc.toFixed(2)}:1 | DIM ${dim} ${dc.toFixed(2)}:1  DIM/FULL lum=${(lum(dim) / lum(full)).toFixed(2)}`);
  assert.ok(dc >= 2.5, `DIM floor: ${name} DIM ${dim} is ${dc.toFixed(2)}:1 vs shroud, below 2.5:1`);
  assert.ok(lum(dim) < lum(full), `DIM/FULL: ${name} DIM ${dim} is not dimmer than FULL ${full}`);
}
console.log(`DIM floor: all ${DIM_PAIRS.length} DIM entries >= 2.5:1 vs shroud, all strictly dimmer than FULL`);

// --- side-by-side at minimap scale: shroud / DIM / FULL as 1x1 fills ---
// Three adjacent land cells at elevation 0, fog 0/1/2, through the
// real renderMinimap on a fresh recording context: the exact fills
// the live terrain pass issues, one per cell.
{
  const fills = [];
  const sideCtx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
    arc() {}, strokeRect() {},
    setTransform() {},
    fillRect(x, y, w, h) { fills.push({ x, y, fill: this.fillStyle }); },
  };
  const sg = createMinimap({ worldHalf: 240, width: 220, height: 124, pad: 2 });
  renderMinimap(sideCtx, sg, {
    gridW: 3, gridH: 1, cellSize: 4,
    obstacles: new Uint8Array(3),
    terrain: new Uint8Array(3),
    heights: new Uint8Array(3),
    fog: new Uint8Array([0, 1, 2]),
    nodes: [], buildings: [], entities: [], cam: null,
  });
  assert.equal(fills.length, 3, 'side-by-side: one 1x1 fill per cell');
  const [s0, s1, s2] = fills.map((f) => f.fill);
  console.log(`side-by-side 1x1 fills: shroud ${s0} / DIM ${s1} / FULL ${s2}`);
  assert.equal(s0, SHROUD_COLOR, 'side-by-side: fog 0 paints the shroud');
  assert.equal(s1, MM_LAND_DIM[0], 'side-by-side: fog 1 paints LAND_DIM[0]');
  assert.equal(s2, MM_LAND[0], 'side-by-side: fog 2 paints LAND[0]');
  assert.ok(lum(s1) > lum(s0) && lum(s1) < lum(s2),
    'side-by-side: DIM sits strictly between shroud and FULL in luminance');
  assert.ok(contrast(s1, SHROUD_COLOR) >= 2.5, 'side-by-side: DIM clears the 2.5:1 floor');
  console.log('side-by-side: DIM is distinguishable from both shroud and FULL at minimap scale');
}

// --- boot the solo match ---
tab.el('btn-solo').click();
let began = false;
for (let i = 0; i < 40 && !began; i += 1) {
  await sleep(250);
  began = tab.body.classList.contains('in-match');
}
assert.ok(began, 'solo match begins after the real load');
console.log('solo match started (in-match)');

const census = (label) => {
  MMCTX.beginWindow();
  pump(10);
  const s = MMCTX.snap();
  const frames = Math.max(1, s.viewportFrames);
  const per = (n) => (n / frames).toFixed(0);
  console.log(`${label}: frames=${frames} terrain/frame=${per(s.terrainCells)} shroud=${per(s.shroudCells)} (${(s.shroudCells / Math.max(1, s.terrainCells) * 100).toFixed(1)}%) DIM(f1)=${per(s.dimCells)} (${(s.dimCells / Math.max(1, s.terrainCells) * 100).toFixed(1)}%) FULL(f2)=${per(s.fullCells)} (${(s.fullCells / Math.max(1, s.terrainCells) * 100).toFixed(1)}%) other1x1=${per(s.otherCells)}${s.otherCells ? ` ${JSON.stringify([...s.otherColors])}` : ''}`);
  return s;
};

// --- baseline: start of match, Scout at base ---
const base = census('BASELINE (tick~0, Scout at base)');
assert.ok(base.terrainCells > 0, 'baseline: the terrain pass ran (terrainCells > 0)');
assert.ok(base.viewportFrames > 0, 'baseline: the minimap redrew (viewport rects present)');
const baseShroudPct = base.shroudCells / base.terrainCells;
console.log(`baseline check: shroud ${base.shroudCells}/${base.terrainCells} = ${(baseShroudPct * 100).toFixed(1)}% (probe sim tick0: ${(p0 / (p0 + p1 + p2) * 100).toFixed(1)}% f0)`);
assert.ok(Math.abs(baseShroudPct - p0 / (p0 + p1 + p2)) < 0.02,
  'baseline shroud share matches the probe sim fog (same FOG the main view uses)');

// --- explore through the REAL client path: ',' selects the Scout, G = AutoExplore ---
pump(3);
key('Comma');
pump(2);
console.log(`after ',': command panel = [${cmdIds().join(', ')}]`);
assert.ok(cmdIds().includes('auto-explore'), "the Scout's panel carries the AutoExplore toggle");
const btn = () => cmdButtons().find((b) => b.id === 'auto-explore');
assert.ok(btn() && !btn().className.includes('active'), 'AutoExplore starts off');
key('KeyG');
pump(4);
assert.ok(btn().className.includes('active'), 'G turned AutoExplore on');
console.log('AutoExplore ON via the real client path ("," then G)');

// --- explore: pump game time, census at intervals ---
let explored = null;
for (let chunk = 1; chunk <= 12; chunk += 1) {
  pump(300); // 300 frames x 50 ms = 15 s wall clock per chunk
  const s = census(`EXPLORE chunk ${chunk} (pumped ${(chunk * 300 + 10) * 50 / 1000}s wall)`);
  explored = s;
  if (s.dimCells / Math.max(1, s.terrainCells) > 0.05) break; // >5% explored-not-visible: corridor established
}

console.log('--- verdict numbers ---');
const tot = Math.max(1, explored.terrainCells);
console.log(`final per-frame census: shroud ${explored.shroudCells} (${(explored.shroudCells / tot * 100).toFixed(1)}%) DIM ${explored.dimCells} (${(explored.dimCells / tot * 100).toFixed(1)}%) FULL ${explored.fullCells} (${(explored.fullCells / tot * 100).toFixed(1)}%) of ${explored.terrainCells} terrain cells/frame`);
assert.ok(explored.dimCells > 0, 'VERDICT: f===1 cells ARE painted with DIM fills in the live code path (DIM census > 0 after exploration)');
assert.ok(explored.fullCells > 0, 'VERDICT: f===2 cells ARE painted with FULL fills in the live code path (FULL census > 0)');
assert.ok(explored.dimCells > base.dimCells, 'VERDICT: the DIM census GREW as the Scout explored — FOG passed to renderMinimap is refreshed, not a tick-0 snapshot');
console.log('MMDIM SMOKE: renderMinimap paints f=1 as DIM and f=2 as FULL from live refreshed FOG; every DIM entry clears 2.5:1 vs shroud and sits strictly between shroud and FULL');
process.exit(0);
