// Combat & movement FX (G4 presentation pass, 2026-12-23) —
// impact flashes where a projectile lands, and dust puffs under
// moving cavalry. Pure logic + tiny state lists, unit-testable in
// Node like clickmarker.js. All state is client-side presentation:
// nothing here touches the sim, commands, or determinism, and the
// caller gates every pass on Q.groundDetail (LOW sheds them, like
// every cosmetic pass). No blood — the game's tone stays clean.
//
// Impact flashes: the client already reads sim.projectiles()
// every frame (flat sextets: sx, sy, tx, ty, spawnTick, endTick).
// A projectile that was present last frame and is gone now has
// ARRIVED; the flash spawns at its target point. Spawning is
// diff-based, so a projectile is never flashed at launch, and a
// projectile still in flight flashes nothing.
export const FLASH_MS = 220;
export const FLASH_CAP = 32;

export function projKey(p, off) {
  // Identity of one projectile sextet: its launch window + target.
  return `${p[off + 4]}:${p[off + 5]}:${p[off + 2]}:${p[off + 3]}`;
}

export class ImpactFlashes {
  constructor() {
    this.list = []; // {x, y, t0}
    this.prev = new Map(); // projKey -> {x, y}
  }

  // Feed one frame's flat projectile array. Returns the flashes
  // spawned by this frame (arrivals since the previous frame).
  observe(proj, now) {
    const cur = new Map();
    for (let p = 0; p + 5 < proj.length; p += 6) {
      cur.set(projKey(proj, p), { x: proj[p + 2], y: proj[p + 3] });
    }
    const spawned = [];
    for (const [k, v] of this.prev) {
      if (!cur.has(k)) {
        this.list.push({ x: v.x, y: v.y, t0: now });
        spawned.push({ x: v.x, y: v.y });
      }
    }
    if (this.list.length > FLASH_CAP) {
      this.list.splice(0, this.list.length - FLASH_CAP);
    }
    this.prev = cur;
    return spawned;
  }

  active(now) {
    this.list = this.list.filter((f) => now - f.t0 < FLASH_MS);
    return this.list.map((f) => ({ x: f.x, y: f.y, t: (now - f.t0) / FLASH_MS }));
  }

  clear() {
    this.list.length = 0;
    this.prev.clear();
  }
}

// Geometry of one impact flash at progress t: a small ring that
// expands while fading, plus 4 spark spokes whose length peaks
// mid-life. Pure function of t so tests can pin the shape. Alpha
// and radius floors keep it visible at game zoom (the G3 lesson:
// a cosmetic pass nobody can see is not a pass).
export function flashShape(t) {
  const ringR = 0.25 + 0.85 * t; // world units
  const alpha = 1 - t;
  const spark = Math.sin(Math.PI * Math.min(1, t * 1.15)); // 0->1->0
  return { ringR, alpha, sparkLen: 0.28 + 0.5 * spark };
}

// Cavalry dust: puffs spawned under a cavalry unit that is
// actually moving. Fed per frame with (id, isCavalry, x, y, now);
// a puff spawns only after the unit has travelled DUST_STEP world
// units since its last puff and at most one per DUST_MS — a
// standing horse raises no dust, and a gallop reads as a trail,
// not a cloud. Foot units never spawn (their pace raises none
// worth drawing, and the pass stays cheap).
export const DUST_MS = 650;
export const DUST_STEP = 1.1;
export const DUST_MIN_INTERVAL = 200;
export const DUST_CAP = 48;

export class MoveDust {
  constructor() {
    this.list = []; // {x, y, t0}
    this.track = new Map(); // id -> {x, y, lastPuff}
  }

  feed(id, isCavalry, x, y, now) {
    if (!isCavalry) { this.track.delete(id); return false; }
    const tr = this.track.get(id);
    if (!tr) {
      this.track.set(id, { x, y, lastPuff: -Infinity });
      return false;
    }
    const d = Math.hypot(x - tr.x, y - tr.y);
    if (d >= DUST_STEP && now - tr.lastPuff >= DUST_MIN_INTERVAL) {
      this.list.push({ x, y, t0: now });
      if (this.list.length > DUST_CAP) {
        this.list.splice(0, this.list.length - DUST_CAP);
      }
      this.track.set(id, { x, y, lastPuff: now });
      return true;
    }
    return false;
  }

  // Drop tracking for ids not fed this frame (dead/removed units).
  prune(liveIds) {
    for (const id of this.track.keys()) {
      if (!liveIds.has(id)) this.track.delete(id);
    }
  }

  active(now) {
    this.list = this.list.filter((f) => now - f.t0 < DUST_MS);
    return this.list.map((f) => ({ x: f.x, y: f.y, t: (now - f.t0) / DUST_MS }));
  }

  clear() {
    this.list.length = 0;
    this.track.clear();
  }
}

// Dust puff shape at progress t: radius grows, alpha fades; the
// puff also drifts up-screen slightly (caller applies the rise).
export function dustShape(t) {
  return { r: 0.35 + 0.75 * t, alpha: 0.34 * (1 - t), rise: 0.5 * t };
}

// The cavalry kind tags (sim EntityKind order, mirrored in
// app.js KIND_NAME): Scout Cavalry, Knight, Light Cavalry,
// Cavalry Archer. Mounted speed is what raises the dust.
export const CAVALRY_KINDS = new Set([2, 12, 13, 14]);
export function isCavalryKind(kind) {
  return CAVALRY_KINDS.has(kind);
}
