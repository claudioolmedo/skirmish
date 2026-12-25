// Skirmish II minimap — standalone module for the play page.
//
// Pure functions only: no DOM access, no sim access. The caller (app.js)
// feeds it a plain state snapshot each frame and a 2D context; all
// coordinate math lives here so it can be unit-tested headlessly
// (see minimap.test.mjs).
//
// The minimap is a DIAMOND using the same 2:1 dimetric projection as
// the main view (world x-y -> u, (x+y)/2 -> v), so it reads as a small
// copy of the world rather than a rotated square. A useful consequence
// of sharing the projection: the camera viewport is an AXIS-ALIGNED
// rectangle on the minimap (see viewportRect).
//
// World model (mirrors sim/src/grid.rs): the world is the square
// [-worldHalf, worldHalf) on both axes; the grid is gridW x gridH
// cells of cellSize world units; obstacles is a flat row-major array
// indexed gy * gridW + gx, truthy = blocked.

/**
 * Create the minimap geometry for a canvas of `width` x `height` px.
 * Fits the whole world diamond inside, centered, with `pad` px slack.
 */
export function createMinimap({ worldHalf, width, height, pad = 2 }) {
  if (!(worldHalf > 0) || !(width > 0) || !(height > 0)) {
    throw new Error('createMinimap: worldHalf, width and height must be positive');
  }
  // Iso extents: u = wx - wy spans [-2H, 2H]; v = (wx + wy)/2 spans [-H, H].
  const spanU = 4 * worldHalf;
  const spanV = 2 * worldHalf;
  const scale = Math.min((width - 2 * pad) / spanU, (height - 2 * pad) / spanV);
  return { worldHalf, width, height, scale, cx: width / 2, cy: height / 2 };
}

/** World point -> minimap pixel [mx, my]. */
export function worldToMinimap(g, wx, wy) {
  return [
    g.cx + (wx - wy) * g.scale,
    g.cy + ((wx + wy) / 2) * g.scale,
  ];
}

/** Minimap pixel -> world point [wx, wy] (exact inverse of worldToMinimap). */
export function minimapToWorld(g, mx, my) {
  const u = (mx - g.cx) / g.scale;
  const v = (my - g.cy) / g.scale;
  return [v + u / 2, v - u / 2];
}

/**
 * The camera viewport as an axis-aligned rect in minimap pixels.
 * `cam` mirrors app.js camera state: { s, ox, oy, viewW, viewH } where
 * (ox, oy) is the screen position of world (0,0) and s is screen px
 * per iso unit. In iso space the visible region is the rect
 * u in [-ox/s, (viewW-ox)/s], v in [-oy/s, (viewH-oy)/s] — axis-aligned
 * because the minimap shares the main view's projection.
 * The rect may extend past the diamond (screen corners can see outside
 * the world); renderMinimap clips it to the diamond.
 */
export function viewportRect(g, cam) {
  const u0 = -cam.ox / cam.s;
  const u1 = (cam.viewW - cam.ox) / cam.s;
  const v0 = -cam.oy / cam.s;
  const v1 = (cam.viewH - cam.oy) / cam.s;
  return {
    x: g.cx + u0 * g.scale,
    y: g.cy + v0 * g.scale,
    w: (u1 - u0) * g.scale,
    h: (v1 - v0) * g.scale,
  };
}

/**
 * Camera offsets [ox, oy] that center the main view on world (wx, wy)
 * at zoom `s` — the same math as app.js centerCamera. Minimap clicks
 * use this: minimapToWorld, then cameraCenteredOn.
 */
export function cameraCenteredOn(wx, wy, s, viewW, viewH) {
  return [
    viewW / 2 - (wx - wy) * s,
    viewH / 2 - ((wx + wy) / 2) * s,
  ];
}

/** Path the world diamond on `ctx` (does not fill or stroke it). */
export function diamondPath(ctx, g) {
  const H = g.worldHalf;
  const [tx, ty] = worldToMinimap(g, -H, -H); // top corner
  const [rx, ry] = worldToMinimap(g, H, -H); // right corner
  const [bx, by] = worldToMinimap(g, H, H); // bottom corner
  const [lx, ly] = worldToMinimap(g, -H, H); // left corner
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(rx, ry);
  ctx.lineTo(bx, by);
  ctx.lineTo(lx, ly);
  ctx.closePath();
}

// Node colors by sim NodeKind tag (0 tree, 1 berry, 2 gold, 3 stone,
// 4 farm, 5 hunt carcass, 6 herd carcass — M3; 7 shore fish,
// 8 deep fish — Water W2, ECO-15). Our own minimap
// palette — flat and readable at 2 px.
export const NODE_COLORS = ['#2e7d32', '#e0497e', '#ffd23e', '#a8adb5', '#86c860', '#b5542c', '#c97b4a', '#8fd8ef', '#2f8fb8', '#5ec8a8'];
export const GROUND_COLOR = '#44512f'; // muted moss — the unexplored-later base
export const OBSTACLE_COLOR = '#232a20'; // wall cells read as dark blocks
// M7 fog/terrain palette (VIS-10): unexplored is the black shroud;
// land shades climb with elevation; explored-but-not-visible cells
// draw in pre-dimmed variants (the minimap has no post-dim pass).
//
// mmdim (bot-loop #635): the DIM ramp is FULL veiled 25% toward the
// main view's own veil colour #06080c (app.js veils explored ground
// with rgba(6,8,12,0.48)) — same hue family, same dimming mechanism,
// a lighter veil because a minimap cell is a ~1 px diamond and the
// main view's 1.88:1 veiled land reads as black at that size. Every
// DIM entry measures >= 2.5:1 vs the shroud (darkest: LAND_DIM[0]
// 2.65:1) while staying ~55% of its FULL luminance, so explored
// ground reads as dimmed terrain, not shroud and not live-visible.
// The lowest FULL elevations were lifted to make that gap possible:
// FULL LAND[0] at 2.80:1 left no room for a DIM both >= 2.5:1 and
// visibly dimmer. Pinned by mmdim.test.mjs (floor + DIM < FULL).
// G6 elevation ramp widening (bot-loop #1160, v24): live #1159
// scored minimap elevation 2/10 and #1160 scored it 1/10 — v23
// fixed the CHANNEL (chroma tone, ordering guaranteed) but the
// ramp steps themselves were only ~x1.08 luminance, ~8 units
// apart, invisible at ~1 px per cell. v24 widens the ramp: FULL
// steps are now x1.147..x1.226 and DIM steps x1.123..x1.159
// (grey-luminance ratios), while every mmdim pin still holds —
// DIM[0] contrast vs shroud stays 2.65:1, every DIM stays
// strictly dimmer than its FULL counterpart, and both ramps stay
// monotonic. The v23 land-tone nudge worst ratio (1.062) stays
// below the new smallest step (DIM 1.123), so toned ordering by
// elevation is still guaranteed. Pinned by mmtonal.test.mjs.
export const SHROUD_COLOR = '#05070a';
export const MM_LAND = ['#4a7038', '#5c8a3e', '#6fa446', '#84bd50', '#9cd65e'];
export const MM_LAND_DIM = ['#3b5c30', '#476a34', '#527a3a', '#5e8a41', '#6b9a4a'];
export const MM_WATER = '#3073b0';
export const MM_WATER_DIM = '#265887';
// Water W1 (MAP-08): shallows (terrain tag 2) — the main view's
// lighter water, in full and pre-dimmed variants.
export const MM_SHALLOWS = '#6dadd8';
export const MM_SHALLOWS_DIM = '#5384a5';
// MAP03-B minimap colours (our own palette, matching the main
// view's ground colours): dirt, sand, snow, ice, navigable
// ice, beach, mangrove shallows — full and pre-dimmed variants.
export const MM_DIRT = '#8a6b48';
export const MM_DIRT_DIM = '#695239';
export const MM_SAND = '#c2a878';
export const MM_SAND_DIM = '#93805d';
export const MM_SNOW = '#e8edf2';
export const MM_SNOW_DIM = '#b0b4b9';
export const MM_ICE = '#a8c8dc';
export const MM_ICE_DIM = '#8098a8';
export const MM_ICE_NAV = '#8fbcd8';
export const MM_ICE_NAV_DIM = '#6d8fa5';
export const MM_BEACH = '#b8a06a';
export const MM_BEACH_DIM = '#8c7a53';
export const MM_MANGROVE = '#67a07e';
export const MM_MANGROVE_DIM = '#4f7a62';
// G6 tonal detail (bot-loop graphics queue): the main view's ground
// carries a deterministic per-cell tone (groundHash in app.js: fine
// grain + coarse patch), but the minimap painted every land cell of
// an elevation level in ONE flat colour, so the minimap read as flat
// colour areas while the world itself is textured. When the caller
// passes `tonal: true` (app.js passes Q.groundDetail — LOW sheds it,
// like every cosmetic pass), each terrain cell is shaded by a
// bounded factor from the same hash family in [0.80, 1.20]: the
// coarse 4x4 patch (salt 9) picks the factor and the fine grain
// (salt 5) nudges it one step only at its extremes (run #1129). The SAME factor
// applies to a cell's FULL and DIM variants, so dimmed explored
// ground stays dimmer than its live colour (factor ratio preserves
// the ~0.55 DIM/FULL luminance gap). Shroud cells are never toned.
// Without `tonal`, rendering is byte-identical to the pre-G6 pass —
// the headless palette pins (mmdim etc.) rely on that.
// Legibility widening (run #1121): the first cut's [0.90, 1.10]
// spread was code-verified but read as flat in six straight live
// sessions (#1115–#1121) — at minimap scale a cell is ~1 px and a
// ±10% step vanishes. The factors are widened to [0.80, 1.20]
// (mean exactly 1.00, ordering and the FULL/DIM relationship
// unchanged) so the tonal mosaic is actually visible to a player.
// Patch dominance (run #1129): widening alone STILL read flat live
// in #1122–#1129 — the per-cell fine grain averages out when a cell
// covers ~1 device pixel, so neighbouring tones blend into one
// uniform colour. The tone index is now driven by the 4x4 PATCH
// hash (salt 9): a whole block shares one factor, so the mosaic
// survives at ~4 px per patch; the fine grain (salt 5) only nudges
// the index one step at its extremes (<0.04 / >0.96), keeping a
// whisper of per-cell variation inside a patch.
export const MM_TONE_FACTORS = [0.80, 0.93, 1.07, 1.20];
export function mmToneHash(gx, gy, salt) {
  let h = Math.imul((gx + 1) ^ Math.imul(salt + 1, 0x9E3779B1), 0x85EBCA6B);
  h ^= Math.imul(gy + 1, 0xC2B2AE35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85EBCA6B);
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const mmToneCache = new Map();
export function mmToneIndex(gx, gy) {
  // Patch-dominant index (run #1129, see MM_TONE_FACTORS note):
  // the 4x4 block picks the factor; fine grain nudges only at
  // its extremes so patches stay coherent at minimap scale.
  let idx = Math.min(3, Math.floor(mmToneHash(gx >> 2, gy >> 2, 9) * 4));
  const fine = mmToneHash(gx, gy, 5);
  if (fine > 0.96 && idx < 3) idx += 1;
  else if (fine < 0.04 && idx > 0) idx -= 1;
  return idx;
}
export function mmToneColor(hex, gx, gy) {
  const idx = mmToneIndex(gx, gy);
  const key = `${hex}|${idx}`;
  let out = mmToneCache.get(key);
  if (out) return out;
  const f = MM_TONE_FACTORS[idx];
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const gg = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  out = `rgb(${r},${gg},${b})`;
  mmToneCache.set(key, out);
  return out;
}
// G6 elevation legibility (bot-loop #1159, v23): live #1158 scored
// minimap terrain/elevation 5/10 ("elevation edges barely register").
// Diagnosis before touching (palette math): the MM_LAND luminance
// steps between adjacent elevation levels are only ~x1.08, but the
// tonal pass multiplies luminance by up to x1.20 / x0.80 — a ratio of
// x1.5 between neighbouring patches — so the tonal mosaic completely
// swamps the elevation ramp: a level-0 patch at factor 1.20 is
// BRIGHTER than a level-4 patch at factor 0.80, and height is
// unreadable wherever tone and elevation disagree. Land cells
// therefore take a different tone channel: the patch factor drives
// CHROMA (saturation around the cell's own luminance, x0.72..x1.28)
// plus a compressed luminance nudge in [0.97, 1.03] whose worst-case
// ratio (1.03/0.97 = 1.062) stays below the smallest elevation step
// (LAND[1]/LAND[0] = 1.077 at v23; v24 widened the ramp, see
// the SHROUD_COLOR note — the smallest step is now DIM 1.123) — so toned luminance ordering by
// elevation is guaranteed at every patch boundary, while the mosaic
// still reads, now by saturation. Same patch index as mmToneColor,
// same FULL/DIM relationship (the factor is per-cell, not per-level),
// shroud never toned, plain (LOW) pass byte-identical. Non-land
// terrain keeps mmToneColor exactly. Pinned by mmtonal.test.mjs.
const mmLandToneCache = new Map();
export function mmLandToneColor(hex, gx, gy) {
  const idx = mmToneIndex(gx, gy);
  const key = `${hex}|L${idx}`;
  let out = mmLandToneCache.get(key);
  if (out) return out;
  const f = MM_TONE_FACTORS[idx];
  const cf = 1 + (f - 1) * 1.4; // chroma scale 0.72 .. 1.28
  const lf = 1 + (f - 1) * 0.15; // luminance nudge 0.97 .. 1.03
  const n = parseInt(hex.slice(1), 16);
  const r0 = (n >> 16) & 255, g0 = (n >> 8) & 255, b0 = n & 255;
  const grey = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
  const ch = (c) => Math.max(0, Math.min(255, Math.round((grey + (c - grey) * cf) * lf)));
  out = `rgb(${ch(r0)},${ch(g0)},${ch(b0)})`;
  mmLandToneCache.set(key, out);
  return out;
}
// G6 node-dot legibility (bot-loop #1137): at native minimap size a
// flat ~1.1 px dot in the node palette washes into the terrain —
// stone grey (#a8adb5) over grey-green land and tree green (#2e7d32)
// over land green were repeatedly read live as indistinguishable
// (#1136: "pontos de recursos difíceis de rotular; pedra cinzenta
// não se destacou"). When the caller passes `tonal` (the same
// Q.groundDetail flag as the terrain mosaic — LOW sheds it), each
// live node dot is drawn larger (x1.35) with a thin dark ring in the
// shroud hue family, so the dot separates from ANY terrain colour
// behind it while the palette itself is unchanged. Without `tonal`
// the node pass is byte-identical to before.
export const MM_NODE_RING = 'rgba(5, 7, 10, 0.55)';
export function nodeDotRadius(cellSize, scale, tonal) {
  const base = Math.max(1.1, cellSize * scale * 0.32);
  // x1.7 (was x1.35 in the first #1137 cut): the first cut's live
  // verification found the gain real but too subtle at native size
  // — the ring was not legible at 1x and stone/tree dots still
  // merged into the terrain. Native minimap size is the binding
  // constraint, so the dot itself has to be bigger.
  return tonal ? base * 1.7 : base;
}
// G6 node-dot v3 (bot-loop #1138): the #1137 second live read found
// the 1.5 px dark ring DOMINATED the dot at 1x — stone and tree both
// read as dark specks because the eye got the ring, not the centre.
// v3 inverts the emphasis: the tonal pass fills with a brightened,
// saturated variant of each node colour (same hues; stone lifts to
// near-white so it can never merge with dark land, tree lifts to a
// vivid green distinct from the moss terrain) and the ring thins to
// 1 px at lower alpha — a hairline separator, not the message.
// The plain (LOW) pass keeps NODE_COLORS byte-identical.
export const NODE_COLORS_TONAL = ['#4caf50', '#ff5c93', '#ffe14d', '#eef1f5', '#a5e075', '#d4693a', '#e08d57', '#a5e6f7', '#3fa9cf', '#7ce3c0'];
export function nodeDotColor(kind, tonal) {
  return (tonal ? NODE_COLORS_TONAL[kind] : NODE_COLORS[kind]) || '#ffffff';
}
// G6 node-dot v4 (bot-loop #1139): v3's live read scored 5/10 —
// berries/gold confident, stone fairly confident, but TREE dots
// stayed the weak type: vivid green on green terrain merges no
// matter how saturated the centre is, because colour is the only
// channel and the terrain owns that channel. v4 gives trees a
// SHAPE channel in the tonal pass only: a tree node draws as a
// diamond (the minimap's own world shape, read as a canopy) at
// x1.25 the round-dot radius, ringed with the same hairline.
// Every other kind keeps the v3 circle exactly; the plain (LOW)
// pass is byte-identical for all kinds.
export function nodeDotShape(kind, tonal) {
  if (!tonal) return 'circle';
  if (kind === 0) return 'diamond';
  if (kind === 3) return 'square';
  return 'circle';
}
// G6 node-dot v6 (bot-loop #1141): v5's live read scored the map
// 6/10 overall — forest mass fixed trees (7/10) and gold read 7/10,
// but stone stayed 5/10 and berries 4/10, the two weakest types.
// v6 gives each its own channel in the tonal pass only:
// - STONE (kind 3) takes the SHAPE channel like trees did in v4:
//   a square (a rock block, axis-aligned against the diamond world)
//   instead of a near-white circle that reads as a pale speck.
// - BERRIES (kind 1) take SIZE + RING channels: the dot grows x1.3
//   and its ring turns LIGHT (see MM_BERRY_RING) instead of the
//   dark hairline — a pink dot with a pale halo can no longer be
//   confused with the plain red enemy unit dots (live vigia in
//   #1140: "ponto rosa pode confundir-se com o Scout inimigo").
// The plain (LOW) pass is byte-identical for every kind.
export const MM_BERRY_RING = 'rgba(255, 238, 246, 0.95)';
export function nodeRingColor(kind, tonal) {
  // v13 (bot-loop #1149): RETIRED for berries — berries take the
  // dark hairline like every other kind. MM_BERRY_RING stays
  // exported so the v6 call sites/tests have a stable pin for its
  // removal. See the v13 note at berryCoreRadius below.
  return MM_NODE_RING;
}
// G6 node-dot v7 (bot-loop #1142): v6's live read was PARTIAL — the
// new stone square and berry ring exist in the served build, but at
// the native radius (~1.9 px) neither survives at 1x: stone read as
// 1-2 px white specks (3/10) and berries as tiny pink specks with no
// discernible ring (3/10). The shape/ring channels are capped by
// SIZE, so v7 imposes an ABSOLUTE MINIMUM radius in device pixels
// for the two weak kinds in the tonal pass only: stone squares and
// berry dots never draw below MM_MIN_NODE_R px half-extent, however
// small the cell/scale product is. Berries also get a 2 px ring so
// the light halo has the width to register. Other kinds keep their
// v4-v6 radii exactly; the plain (LOW) pass is byte-identical.
export const MM_MIN_NODE_R = 3.0;
export function nodeRingWidth(kind, tonal) {
  // v13: berries return to 1 px — the 2 px width existed only to
  // give the retired light halo presence (see v13 note below).
  return 1;
}
// G6 node-dot v8 (bot-loop #1143): v7's live read scored the map
// 4/10 overall — the 3.0 px floor helped (+1 stone, +1 berries)
// but stone still read as ~3-4 px whitish squares and the berry
// dots MERGED into one blob, so neither type was legible per node.
// v8 splits the two problems:
// - STONE gets a bigger floor: MM_MIN_STONE_R = 4.5 px half-extent
//   (a ~9 px square — a rock block, not a speck).
// - BERRIES keep the 3.0 floor but gain SEPARATION channels so
//   clustered dots read one by one even where their fills touch:
//   a dark outer separator ring just outside the light halo, and a
//   bright centre pip (MM_BERRY_CORE) — overlapping neighbours
//   still show one pip + one dark outline per bush.
// Tonal pass only, as always; the plain (LOW) pass is unchanged.
export const MM_MIN_STONE_R = 4.5;
export const MM_BERRY_CORE = '#fff5f9';
// G6 node-dot v13 (bot-loop #1149): the canvas-space probe the
// #1148 queue demanded, run on the REAL starting patch geometry
// (mapgen place_package: 6 bushes in a spread-1 cluster; Tiny
// 120x120, cellSize 4, minimap canvas 440x248 -> scale 0.4542,
// cell = 1.82 px). Measured: bush centres sit 1.82 px apart; the
// v10 mass discs (r 7.2) plus the v11/v12 cluster fill already
// cover the patch SOLIDLY in MM_BERRY_MASS — there is no fill
// hole left to fix. What live reads as a "pale band across the
// centre" (~9x4-5 px in #1148) is the DOT layer itself: six
// r 3.0 dots in #ff5c93 whose two near-white channels — the v6
// light halo ring (2 px, rgba(255,238,246,0.95)) and the v8
// centre pip (r 1.14, #fff5f9) — overlap at 1.82 px spacing into
// one continuous pale band, while the patch rim shows only the
// deep mass colour. v13 retires BOTH near-white channels for
// berries (the pip here; the halo in nodeRingColor above): the
// v9 patch mass is what separates berries from enemy red dots
// now, not the halo, and per-bush separation was superseded by
// the v9 patch-as-message design — the same reason v9 retired
// the outer ring. Berry dots keep their vivid #ff5c93 fill and
// the shared dark hairline. Tonal pass only; plain (LOW) pass
// byte-identical.
export function berryCoreRadius(kind, tonal, r) {
  // v13: RETIRED — always 0 (see note above). Kept as an export
  // so the v8 call sites/tests have a stable pin for its removal.
  return 0;
}
export function berryOuterRingRadius(kind, tonal, r) {
  // v9 (bot-loop #1144): RETIRED — always 0. Kept as an export so
  // the v8 call sites/tests have a stable pin for its removal.
  return 0;
}
// G6 node-dot v9 (bot-loop #1144): v8 was measured live on the
// CONFIRMED served build (md5 f9363969) — stone is FIXED (8/10,
// squares ~7-9 px), but berries still scored 4/10: the patch read
// as one dark blob, with no separator ring or centre pip
// discernible even in a 3x crop. Diagnosis: bush centres sit about
// one cell apart (~3 px at minimap scale), so v8's dark outer
// rings (r+2 = 5 px radius) overlap into a continuous DARK mass
// that swallows the pink centres — the separator became the blob.
// v9 retires the outer ring and gives berries the FOREST treatment
// (v5): the PATCH is the message. Each bush first paints a vivid
// deep-pink underlay disc (MM_BERRY_MASS at x1.7 the dot radius)
// that merges with its neighbours into one continuous bright-pink
// patch body — unmistakably berries: pink family, distinct from
// the forest's dark-green mass, gold's yellow and stone's white
// squares — while the bright dot, light halo and centre pip stay
// on top marking each bush. Tonal pass only; plain (LOW) pass
// byte-identical.
// G6 node-dot v10 (bot-loop #1146): v9 was measured live twice
// (#1144/#1145) — berries became the most findable type (8/10,
// vivid pink at a glance), but the patch still reads as a broken
// crescent/ring around a dark centre. Diagnosis closed in #1145:
// the bushes themselves form a loose arc and the centre is plain
// dark grass between bushes — at x1.7 the mass discs (r ~5.1 px on
// the 3.0 px floor) do not reach across that inter-bush gap, so
// the patch body keeps a hole that reads as "not berries" in the
// middle. v10 widens the mass to x2.4 the dot radius (r ~7.2 px on
// the floor): neighbouring discs now overlap across the centre of
// a typical patch, closing the hole into one solid pink body,
// while the bright dot, light halo and centre pip stay on top
// marking each bush. Tonal pass only; plain (LOW) pass unchanged.
// G6 node-dot v14 (bot-loop #1150): gold was the last resource
// kind with NO legibility channel of its own — live #1150 scored
// it 4/10, the weakest type: 1-2 px pale-yellow specks at native
// size, easy to miss and to confuse with stone. Gold nodes come
// in mine patches (clusters), so v14 gives gold the patch-mass
// treatment in the tonal pass only: a deep-amber underlay disc
// (MM_GOLD_MASS, x2.1 the dot radius, the forest multiplier)
// whose discs merge into one patch body, plus an absolute dot
// floor (MM_MIN_GOLD_R, the berry floor) so a lone mine still
// registers. The mass colour is a dark amber — distinct from the
// bright dot on top, the forest's dark green, the berries' pink
// and stone's near-white squares. Plain (LOW) pass byte-identical.
// G6 node-dot v16 (bot-loop #1152): stone was the last resource
// kind with NO mass channel of its own — live #1151 scored it
// 6/10, the weakest type after the forest fix: the near-white
// v8 square (floor 4.5 px) sits directly on explored land with
// only a 1 px hairline behind it, so a stone patch reads as
// scattered pale specks with no body, and a lone pile has no
// contrast anchor. v16 gives stone the patch-mass treatment in
// the tonal pass only: a dark slate underlay disc
// (MM_STONE_MASS, x1.5 the square's half-extent — just past the
// square's corner diagonal, sqrt(2) ~= 1.41, so the disc backs
// the whole square) whose discs merge across a patch into one
// slate body, with the near-white squares on top. The slate is
// distinct from the forest's dark green, gold's amber, the
// berries' pink and every land tone. Plain (LOW) pass
// byte-identical.
// G6 node-dot v17 (bot-loop #1153): live #1152 scored the v16
// stone body 6/10 — the squares read, but the slate body did
// NOT: at #454b54 (luminance ~73) the discs sit against black
// fog and a narrow explored strip and merge into the black, so
// the patch still reads as bare squares on nothing. v17 lifts
// the mass to a mid slate (#79828e, luminance ~128): bright
// enough to separate from fog black and from explored green,
// still far below the near-white square (#eef1f5) on top, and
// still distinct from forest green, gold amber and berry pink.
// Radius, gating and the plain (LOW) pass are unchanged.
// G6 node-dot v18 (bot-loop #1154): live #1153 reconfirmed the
// v17 body 6/10 with NO slate body visible, while gold and
// berries bodies read solidly in the same view. Diagnosis: at
// x1.5 the disc radius (~6.75 px) barely passes the square's
// corner diagonal (~6.36 px), so the body hides behind the
// square itself. v18 raises the mass factor to x2.2 — the same
// order as gold's x2.1, whose body reads — so a visible slate
// rim surrounds each square and discs merge into one patch
// body. Colour, gating and the plain (LOW) pass are unchanged.
// G6 node-dot v19 (bot-loop #1155): live #1154 reconfirmed the
// v18 body STILL not visible (stone 4/10), so this run diagnosed
// the pipeline BEFORE touching a factor, as the #1154 queue
// demanded: (1) code read — Pass A paints the stone mass disc
// before every dot, the caller passes tonal = Q.groundDetail
// (true at Medium/High), nodes are fog-filtered only by explored,
// kind 3 is StoneMine's sim tag; (2) served files — app.js and
// minimap.js md5s on the live site equal origin/main; (3) a
// software-raster probe of the REAL renderMinimap (Tiny geometry,
// 5-node stone cluster, all-visible fog) paints 284 slate pixels:
// the disc IS on the canvas, a rim at +7..+11 px from a node's
// centre, land again at +14 px. The paint is not missing — at
// the ~220x124 CSS display size (440x248 backing, 2x supersample)
// the achromatic slate disc reads as shadow/anti-aliasing around
// the squares, while gold's and berries' bodies read by HUE.
// v19 therefore changes the stone mass CHANNEL from a disc to a
// SQUARE PLATE — stone's own shape identity since v6: an
// axis-aligned slate plate of half-extent stoneMassRadius
// behind each square. A plate's straight edges and corners
// cannot be read as a soft shadow, neighbouring plates merge
// into one solid patch block (centres sit ~2 px apart), and the
// geometry is strictly larger than the disc it replaces (area
// 4r^2 vs pi r^2). Colour, factor, gating and the plain (LOW)
// pass are unchanged.
// G6 node-dot v22 (bot-loop #1158): live #1157 scored stone
// 3/10 next to the Town Center and live #1158 scored it 2/10 —
// "no distinguishable stone mark next to the TC; stone and
// building grey are effectively the same colour at minimap
// scale". Diagnosis before touching (software-raster probe of
// the REAL renderMinimap, Tiny geometry, 5-node stone cluster):
// the v19 plate IS painted solid (340 slate px, 23x21 px bbox)
// and neighbouring buildings overpaint only ~16% of it (287 px
// with a TC + House + Barracks at live-like distances) — the
// paint and the geometry are fine. The failure is the CHANNEL:
// stone was the last kind whose body AND dot are both
// achromatic, and on this minimap the buildings own the grey
// family (parchment #e8e3d5 diamonds ~ the near-white square;
// grey kinds #6f6f76 / #7a7a72 / #8d8578 ~ the slate plate).
// Every kind that reads live — gold, berries, forest — reads
// by HUE. v22 therefore moves the stone plate into the one hue
// family no land, building or resource owns: a desaturated
// steel blue (#647d99, hue ~212°, luminance ~122 — inside the
// v17 bounds, still well under the near-white square). The
// plate's square shape, factor, gating and the plain (LOW)
// pass are unchanged; player-blue unit dots stay small circles
// in a far more saturated blue, a different mark entirely.
export const MM_STONE_MASS = '#647d99';
export const MM_STONE_MASS_MULT = 2.2;
export function stoneMassRadius(kind, cellSize, scale, tonal) {
  if (!tonal || kind !== 3) return 0;
  return nodeDotRadiusFor(kind, cellSize, scale, tonal) * MM_STONE_MASS_MULT;
}
export const MM_GOLD_MASS = '#9a7b12';
export const MM_MIN_GOLD_R = 3.0;
export function goldMassRadius(kind, cellSize, scale, tonal) {
  if (!tonal || kind !== 2) return 0;
  return nodeDotRadiusFor(kind, cellSize, scale, tonal) * 2.1;
}
export const MM_BERRY_MASS = '#bf2a62';
export const MM_BERRY_MASS_MULT = 2.4;
export function berryMassRadius(kind, cellSize, scale, tonal) {
  if (!tonal || kind !== 1) return 0;
  return nodeDotRadiusFor(kind, cellSize, scale, tonal) * MM_BERRY_MASS_MULT;
}
// G6 node-dot v11 (bot-loop #1147): v10 was measured live with the
// geometry pinned (#1147, enlarged crops): the patch spans ~17x12 px
// with a dark centre hole ~7-8x6 px, dot centres ~2-3 px apart and a
// pink ring ~4-5 px thick. The bushes form a ring/arc whose centre
// sits farther from every bush than any disc radius can reach —
// widening the discs (v9 x1.7, v10 x2.4) only thickens the ring.
// v11 therefore fills the CENTRE of a berry cluster instead: berry
// nodes linked within one mass diameter are grouped, and a cluster
// of 3+ first paints a disc at its centroid reaching out to its
// farthest bush, so the union with the per-bush mass discs is one
// solid patch body. Single bushes and pairs draw exactly as v10.
// Tonal pass only; plain (LOW) pass unchanged.
export function berryClusterFills(points, linkDist) {
  const n = points.length;
  const parent = points.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      if (dx * dx + dy * dy <= linkDist * linkDist) {
        const a = find(i); const b = find(j);
        if (a !== b) parent[a] = b;
      }
    }
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(points[i]);
  }
  const fills = [];
  for (const g of groups.values()) {
    if (g.length < 3) continue;
    let cx = 0; let cy = 0;
    for (const p of g) { cx += p.x; cy += p.y; }
    cx /= g.length; cy /= g.length;
    let r = 0;
    for (const p of g) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
    fills.push({ x: cx, y: cy, r });
  }
  return fills;
}
// G6 node-dot v5 (bot-loop #1140): v4's live read scored tree
// legibility 4/10 — the forest read as a speckled green mass and
// the individual diamond shape did not survive at native size.
// v5 stops fighting for the individual tree and paints the FOREST
// AS A MASS instead: in the tonal pass each live tree node first
// gets a large, dark deep-green underlay disc (radius x2.1 the
// tree diamond). Neighbouring trees' discs overlap and merge into
// one continuous dark forest body — the dark-on-light channel the
// terrain cannot own (every land FULL/DIM colour is lighter), so
// forest area reads at a glance, with the vivid v4 diamond still
// centred on top marking the node itself. Other kinds get no
// underlay; the plain (LOW) pass is byte-identical.
export const MM_FOREST_MASS = '#17351f';
// G6 v20 (bot-loop #1156): live #1155 scored the forest 6/10 (the
// weakest type, in a view where stone had just been fixed to 8/10)
// and live #1156 scored it 1/10 — the only trees in the explored
// strip were 3 lone trees near the base and they were INVISIBLE:
// "no forest mass visible anywhere explored". Diagnosis before
// touching anything (code + palette math + a software-raster probe
// of the REAL renderMinimap, Tiny geometry): (1) the mass IS
// painted and IS the darkest thing on the map (lum 45 vs the
// darkest toned land at 65) — dense blocks rasterize 88% solid;
// the failure is SMALL groups: at the live Tiny scale the mass
// radius computes to ~4.9 px on the 440x248 backing (~2.5 px at
// CSS size), so a lone tree or a 3-tree grove is a speck whose
// interior is mostly the v15 canopy — and (2) the canopy colour
// #2e6b34 (lum 90, hue ~126°) sits INSIDE the toned land bands
// (FULL 85-174, DIM 65-132; land hues ~95-105°), so the core of
// every small forest mark is literally a land colour. v20 attacks
// both, in the tonal pass only: (a) an ABSOLUTE FLOOR on the mass
// radius (MM_MIN_FOREST_MASS_R = 6.0 px, the v7/v8/v14 floor
// mechanism — probe at the live Tiny geometry, mass pixels
// before -> after: lone tree 48 -> 92, 3-tree grove 76 -> 125,
// sparse grove 216 -> 331, dense block 191 -> 273); (b) the
// canopy takes the HUE channel out of the land family (see the
// v20 note at MM_FOREST_CANOPY). Factor x2.1, mass colour, gating
// and the plain (LOW) pass are unchanged.
export const MM_MIN_FOREST_MASS_R = 6.0;
export function forestMassRadius(kind, cellSize, scale, tonal) {
  if (!tonal || kind !== 0) return 0;
  return Math.max(nodeDotRadiusFor(kind, cellSize, scale, tonal) * 2.1, MM_MIN_FOREST_MASS_R);
}
// G6 v15 (bot-loop #1151): live #1150 scored the minimap forest
// 6/10 — the weakest remaining type. The v5 dark mass body reads
// as a FLAT dark patch that merges with the dim explored-land
// greens around it: one tone, no interior. v15 gives the forest
// body a second tone — a vivid canopy disc (MM_FOREST_CANOPY,
// x1.15 the tree diamond) painted on top of each mass disc, under
// the v4 diamond. The forest now reads dark-rim / vivid-core,
// a pairing no flat terrain colour owns, and dense woods gain a
// textured canopy interior instead of a black-green blob. Tonal
// pass only; the plain (LOW) pass is byte-identical.
// G6 v20 (bot-loop #1156): the v15 canopy #2e6b34 has hue ~126°
// and luminance 90 — inside the toned land luminance bands and
// only ~25° from the land hue family (~95-105°), so at native
// size a small forest mark's core reads as plain terrain (see
// the v20 diagnosis at MM_MIN_FOREST_MASS_R). The canopy moves
// to a blue-green pine (#2f7d4f, hue ~145°, lum ~105): ~40°+
// clear of every land hue at ANY tone factor (tone factors scale
// RGB, they do not move hue), still lighter than the mass
// (two-tone body survives) and still distinct from the vivid
// diamond on top (#4caf50, hue ~122°, lum ~147).
export const MM_FOREST_CANOPY = '#2f7d4f';
// G6 v21 (bot-loop #1157): live #1157 finally found a real grove
// (7 trees SE of base) on the confirmed v20 build — and scored
// the forest 2/10, isolated trees 1/10: the grove read as "a tiny
// dark-green blob ~15 px wide, easily missed". The raster probe
// of the REAL renderMinimap (Tiny geometry, 7-tree contiguous
// cluster + grove of 3 + lone tree, all-visible fog) closes the
// diagnosis: the blob IS painted and solid (481 forest px), but
// the v15/v20 canopy covers only 6.4% of it — 77% of every forest
// mark is the darkest mass (#17351f, lum 45), so at CSS size the
// mark's message is DARKNESS, which the eye files as shadow/fog,
// not as forest. The hue channel v20 bought is buried under a
// 2.69 px core inside a 6 px dark disc. v21 inverts the ratio in
// the tonal pass only: (a) the canopy radius factor rises
// x1.15 -> x2.2 of the tree diamond, capped at 0.85 of the mass
// radius so the dark rim survives at every scale (at the live
// Tiny scale: canopy r 2.69 -> 5.10 px against the 6.0 px mass
// floor); (b) clusters of 3+ trees linked within one mass
// diameter gain a canopy CLUSTER FILL (the berry v11 mechanism,
// reused): a canopy disc at the cluster centroid reaching its
// farthest tree + one canopy radius, painted after every
// underlay (the v12 order), so a grove's interior is canopy, not
// a dark pool with vivid specks. Probe after (same scene):
// forest px 481 -> 502, canopy share 6.4% -> 72.7% (mass px
// 371 -> 58 — the dark survives as the rim), cluster bbox
// unchanged (the mass still bounds the mark). Factor x2.1,
// mass colour, gating and the plain (LOW) pass are unchanged.
export const MM_FOREST_CANOPY_MULT = 2.2;
export function forestCanopyRadius(kind, cellSize, scale, tonal) {
  if (!tonal || kind !== 0) return 0;
  return Math.min(
    nodeDotRadiusFor(kind, cellSize, scale, tonal) * MM_FOREST_CANOPY_MULT,
    forestMassRadius(kind, cellSize, scale, tonal) * 0.85,
  );
}
export function forestClusterFills(points, linkDist) {
  // Same grouping math as berryClusterFills (v11): trees linked
  // within linkDist form a cluster; 3+ earn a centroid fill.
  return berryClusterFills(points, linkDist);
}
export function nodeDotRadiusFor(kind, cellSize, scale, tonal) {
  let r = nodeDotRadius(cellSize, scale, tonal);
  if (nodeDotShape(kind, tonal) === 'diamond') return r * 1.25;
  // v6: berries grow x1.3 in the tonal pass (size channel).
  if (tonal && kind === 1) r = r * 1.3;
  // v7: absolute minimum size for stone + berries (tonal only).
  // v8: stone's floor rises to MM_MIN_STONE_R (see v8 note above).
  if (tonal && kind === 3) return Math.max(r, MM_MIN_STONE_R);
  if (tonal && kind === 1) return Math.max(r, MM_MIN_NODE_R);
  // v14: gold gets the berry-size floor (see MM_GOLD_MASS note).
  if (tonal && kind === 2) return Math.max(r, MM_MIN_GOLD_R);
  return r;
}
export const BUILDING_COLOR = '#e8e3d5'; // own buildings when no color is given
export const VIEWPORT_COLOR = 'rgba(255, 255, 255, 0.9)';
export const SELECTED_COLOR = '#ffcf4d'; // matches the main view's selection gold
export const ALERT_COLOR = '#e8402f'; // INF-01 attack flash — the click-marker red family

function drawDiamond(ctx, g, cxWorld, cyWorld, halfWorld, fill) {
  // A world-axis-aligned square (center + half extent) projected to
  // the minimap: its four corners form the drawn diamond.
  const pts = [
    worldToMinimap(g, cxWorld - halfWorld, cyWorld - halfWorld),
    worldToMinimap(g, cxWorld + halfWorld, cyWorld - halfWorld),
    worldToMinimap(g, cxWorld + halfWorld, cyWorld + halfWorld),
    worldToMinimap(g, cxWorld - halfWorld, cyWorld + halfWorld),
  ];
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

/**
 * Render one minimap frame.
 *
 * state = {
 *   gridW, gridH, cellSize,
 *   obstacles: flat row-major array (truthy = blocked cell),
 *   terrain:   flat row-major bytes (0 land / 1 water)   — M7,
 *   heights:   flat row-major bytes (elevation levels)  — M7,
 *   fog:       flat row-major bytes (0 unexplored / 1 explored /
 *              2 visible) for the local player           — M7,
 *   nodes:     [{ x, y, kind, amount }],          // amount <= 0 skipped
 *   buildings: [{ x, y, kind, complete, color?, size? }], // size = footprint
 *                        // edge in cells (2 or 3); default 2 (M3)
 *   entities:  [{ x, y, kind, color, selected? }],  // kind: 0 villager, 1 TC,
 *                        // 2 scout, 3 militia, 4 archer, 5+ animals
 *   alert:     { x, y, on } | null,  // INF-01: the latest attack
 *                        // location; `on` is the blink phase the
 *                        // caller computed (play/alerts.js)
 *   flares:    [{ x, y, on, color }] // INF-04 (Teams T3b): ally
 *                        // flare markers — the same flashing-X
 *                        // painter as the alert, in the SENDER's
 *                        // player color; lifetime/blink are the
 *                        // caller's (play/alerts.js, 6 s adopted)
 *   cam:       { s, ox, oy, viewW, viewH } | null,  // null = no viewport rect
 *   tonal:     boolean — G6 per-cell tonal variation on the terrain
 *              pass (caller passes its ground-detail quality flag;
 *              absent/false keeps the flat palette exactly)
 * }
 *
 * Draw order: ground diamond, obstacle cells, nodes, buildings,
 * entities, viewport rect — everything after the ground is clipped to
 * the diamond, then the diamond border is stroked on top.
 *
 * M7: when `fog` and `terrain` are both present, the ground IS the
 * world as the local player knows it — a per-cell terrain base
 * (shroud black / dimmed explored / full visible, water and
 * elevation shaded) replaces the flat ground + obstacle diamonds.
 * The caller pre-filters nodes/buildings/entities by the same fog;
 * the base is the only part drawn here. Absent layers keep the
 * pre-M7 rendering exactly (the headless tests rely on it).
 *
 * Returns { terrainCells }: the number of terrain fillRects the
 * per-cell pass issued this call (gridW * gridH when the fog +
 * terrain pass ran, 0 when it did not — no layers, or a context
 * without setTransform). QUALITYLOG instrumentation (bot-loop
 * qualitylog, 2026-11-21): app.js reads this census off the REAL
 * render to report what the minimap pass actually painted; the
 * count changes no drawing, and callers that ignore the return
 * are unaffected.
 */
export function renderMinimap(ctx, g, state) {
  const H = g.worldHalf;
  const { gridW, gridH, cellSize, obstacles } = state;
  let terrainCells = 0; // QUALITYLOG census: terrain fillRects issued below

  // Ground.
  diamondPath(ctx, g);
  ctx.fillStyle = GROUND_COLOR;
  ctx.fill();

  ctx.save();
  diamondPath(ctx, g);
  ctx.clip();

  // M7 world base: per-cell terrain under fog, drawn with an
  // affine transform that maps the unit square of cell (gx, gy)
  // exactly onto its minimap diamond — 14k flat rects, no paths.
  if (state.fog && state.terrain) {
    const csPx = cellSize * g.scale;
    ctx.save();
    if (ctx.setTransform) {
      ctx.setTransform(
        csPx, csPx / 2, -csPx, csPx / 2,
        g.cx, g.cy - H * g.scale,
      );
      for (let gy = 0; gy < gridH; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
          const i = gy * gridW + gx;
          const f = state.fog[i];
          let col;
          let isLand = false;
          if (f === 0) col = SHROUD_COLOR;
          else if (state.terrain[i] === 1) col = f === 2 ? MM_WATER : MM_WATER_DIM;
          else if (state.terrain[i] === 2) col = f === 2 ? MM_SHALLOWS : MM_SHALLOWS_DIM;
          else if (state.terrain[i] === 3) col = f === 2 ? MM_DIRT : MM_DIRT_DIM;
          else if (state.terrain[i] === 4) col = f === 2 ? MM_SAND : MM_SAND_DIM;
          else if (state.terrain[i] === 5) col = f === 2 ? MM_SNOW : MM_SNOW_DIM;
          else if (state.terrain[i] === 6) col = f === 2 ? MM_ICE : MM_ICE_DIM;
          else if (state.terrain[i] === 7) col = f === 2 ? MM_ICE_NAV : MM_ICE_NAV_DIM;
          else if (state.terrain[i] === 8) col = f === 2 ? MM_BEACH : MM_BEACH_DIM;
          else if (state.terrain[i] === 9) col = f === 2 ? MM_MANGROVE : MM_MANGROVE_DIM;
          else {
            const h = Math.min(4, (state.heights && state.heights[i]) || 0);
            col = f === 2 ? MM_LAND[h] : MM_LAND_DIM[h];
            isLand = true;
          }
          // G6: per-cell tonal variation, same factor for FULL and
          // DIM of a cell; shroud (f === 0) is never toned. Land uses
          // the elevation-safe chroma tone (v23, mmLandToneColor);
          // every other terrain keeps the luminance tone.
          ctx.fillStyle = state.tonal && f !== 0
            ? (isLand ? mmLandToneColor(col, gx, gy) : mmToneColor(col, gx, gy))
            : col;
          ctx.fillRect(gx, gy, 1, 1);
          terrainCells += 1;
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();
  } else if (obstacles) {
    // Obstacle cells as dark diamonds (pre-M7 path).
    ctx.fillStyle = OBSTACLE_COLOR;
    for (let gy = 0; gy < gridH; gy++) {
      for (let gx = 0; gx < gridW; gx++) {
        if (!obstacles[gy * gridW + gx]) continue;
        const wx = -H + (gx + 0.5) * cellSize;
        const wy = -H + (gy + 0.5) * cellSize;
        drawDiamond(ctx, g, wx, wy, cellSize / 2, OBSTACLE_COLOR);
      }
    }
  }

  // G6 v12 (bot-loop #1148): paint order is now underlays first,
  // cluster fills second, dots last. In v11 the cluster fill was
  // painted BEFORE the node loop, so a neighbouring tree's forest-
  // mass disc (radius x2.1, dark green) painted later in that loop
  // could overpaint the berry patch centre — live #1147/#1148 both
  // still showed a dark residual hole (~4x5 px, then ~3 px) at the
  // patch centre despite the v11 fill. Pass A below paints every
  // mass underlay (forest + berry); the v11 cluster fills then go
  // on top of ALL underlays; the dot pass paints on top of that.
  // Same arcs, same colours — only the order changes. Tonal only;
  // the plain (LOW) pass is byte-identical.
  // Pass A: mass underlays only.
  for (const n of state.nodes || []) {
    if (n.amount <= 0) continue;
    const [mx, my] = worldToMinimap(g, n.x, n.y);
    // G6 v5: forest-mass underlay for tree nodes (tonal pass only).
    const massR = forestMassRadius(n.kind, cellSize, g.scale, state.tonal);
    if (massR > 0) {
      ctx.fillStyle = MM_FOREST_MASS;
      ctx.beginPath();
      ctx.arc(mx, my, massR, 0, Math.PI * 2);
      ctx.fill();
      // G6 v15: vivid canopy core on top of the mass (see
      // MM_FOREST_CANOPY note) — still Pass A, so cluster fills
      // and dots stay on top of it.
      const canopyR = forestCanopyRadius(n.kind, cellSize, g.scale, state.tonal);
      if (canopyR > 0) {
        ctx.fillStyle = MM_FOREST_CANOPY;
        ctx.beginPath();
        ctx.arc(mx, my, canopyR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // G6 v9: berry-patch mass underlay (tonal pass only) — see
    // MM_BERRY_MASS note. Painted before the dot, like the forest.
    const berryMassR = berryMassRadius(n.kind, cellSize, g.scale, state.tonal);
    if (berryMassR > 0) {
      ctx.fillStyle = MM_BERRY_MASS;
      ctx.beginPath();
      ctx.arc(mx, my, berryMassR, 0, Math.PI * 2);
      ctx.fill();
    }
    // G6 v14: gold-patch mass underlay (tonal pass only) — see
    // MM_GOLD_MASS note. Painted in Pass A like the other masses,
    // so berry cluster fills and all dots stay on top of it.
    const goldMassR = goldMassRadius(n.kind, cellSize, g.scale, state.tonal);
    if (goldMassR > 0) {
      ctx.fillStyle = MM_GOLD_MASS;
      ctx.beginPath();
      ctx.arc(mx, my, goldMassR, 0, Math.PI * 2);
      ctx.fill();
    }
    // G6 v16: stone-patch mass underlay (tonal pass only) — see
    // MM_STONE_MASS note. Painted in Pass A like the other
    // masses, so cluster fills and all dots stay on top of it.
    // G6 v19: the underlay is a SQUARE PLATE, not a disc (see
    // the v19 note at MM_STONE_MASS) — traced with the same
    // moveTo/lineTo square path as the stone dot itself.
    const stoneMassR = stoneMassRadius(n.kind, cellSize, g.scale, state.tonal);
    if (stoneMassR > 0) {
      ctx.fillStyle = MM_STONE_MASS;
      ctx.beginPath();
      ctx.moveTo(mx - stoneMassR, my - stoneMassR);
      ctx.lineTo(mx + stoneMassR, my - stoneMassR);
      ctx.lineTo(mx + stoneMassR, my + stoneMassR);
      ctx.lineTo(mx - stoneMassR, my + stoneMassR);
      ctx.closePath();
      ctx.fill();
    }
  }

  // G6 v11: berry-cluster centre fills (tonal pass only) — painted
  // after every mass underlay (v12) so the patch centre closes.
  if (state.tonal) {
    const berryPts = [];
    let berryLink = 0;
    for (const n of state.nodes || []) {
      if (n.amount <= 0 || n.kind !== 1) continue;
      const massR = berryMassRadius(n.kind, cellSize, g.scale, state.tonal);
      if (massR <= 0) continue;
      berryLink = massR * 2;
      const [mx, my] = worldToMinimap(g, n.x, n.y);
      berryPts.push({ x: mx, y: my });
    }
    if (berryPts.length >= 3) {
      ctx.fillStyle = MM_BERRY_MASS;
      for (const f of berryClusterFills(berryPts, berryLink)) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // G6 v21: forest-cluster canopy fills (see the v21 note at
    // MM_FOREST_CANOPY) — same slot in the v12 order as the berry
    // fills: after every underlay, before every dot.
    const treePts = [];
    let treeLink = 0;
    let treeCanopyR = 0;
    for (const n of state.nodes || []) {
      if (n.amount <= 0 || n.kind !== 0) continue;
      const massR = forestMassRadius(n.kind, cellSize, g.scale, state.tonal);
      if (massR <= 0) continue;
      treeLink = massR * 2;
      treeCanopyR = forestCanopyRadius(n.kind, cellSize, g.scale, state.tonal);
      const [mx, my] = worldToMinimap(g, n.x, n.y);
      treePts.push({ x: mx, y: my });
    }
    if (treePts.length >= 3) {
      ctx.fillStyle = MM_FOREST_CANOPY;
      for (const f of forestClusterFills(treePts, treeLink)) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r + treeCanopyR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Resource nodes as colored dots (pass B: dots/rings/pips on top
  // of every underlay and cluster fill — see the v12 note above).
  for (const n of state.nodes || []) {
    if (n.amount <= 0) continue;
    const [mx, my] = worldToMinimap(g, n.x, n.y);
    const nodeR = nodeDotRadiusFor(n.kind, cellSize, g.scale, state.tonal);
    const shape = nodeDotShape(n.kind, state.tonal);
    const traceDot = () => {
      ctx.beginPath();
      if (shape === 'diamond') {
        ctx.moveTo(mx, my - nodeR);
        ctx.lineTo(mx + nodeR, my);
        ctx.lineTo(mx, my + nodeR);
        ctx.lineTo(mx - nodeR, my);
        ctx.closePath();
      } else if (shape === 'square') {
        // v6: stone draws as an axis-aligned square (rock block).
        ctx.moveTo(mx - nodeR, my - nodeR);
        ctx.lineTo(mx + nodeR, my - nodeR);
        ctx.lineTo(mx + nodeR, my + nodeR);
        ctx.lineTo(mx - nodeR, my + nodeR);
        ctx.closePath();
      } else {
        ctx.arc(mx, my, nodeR, 0, Math.PI * 2);
      }
    };
    ctx.fillStyle = nodeDotColor(n.kind, state.tonal);
    traceDot();
    ctx.fill();
    // G6 legibility ring (see MM_NODE_RING): only in the tonal
    // (groundDetail) pass, so LOW keeps the plain dots exactly.
    // v3: hairline 1 px — the bright centre carries the type.
    // v4: the ring follows the dot's shape (diamond for trees).
    // v6: berries ring LIGHT (nodeRingColor), stone's ring follows
    // the new square shape.
    if (state.tonal) {
      ctx.strokeStyle = nodeRingColor(n.kind, state.tonal);
      // v7: berry ring is 2 px wide (nodeRingWidth); others stay 1.
      ctx.lineWidth = nodeRingWidth(n.kind, state.tonal);
      traceDot();
      ctx.stroke();
      // v8 berry centre pip (kept by v9): one bright centre per
      // bush on top of the v9 patch mass. The v8 dark outer
      // separator ring is RETIRED by v9 — at bush spacing it
      // merged into the dark blob it was meant to prevent.
      const coreR = berryCoreRadius(n.kind, state.tonal, nodeR);
      if (coreR > 0) {
        ctx.fillStyle = MM_BERRY_CORE;
        ctx.beginPath();
        ctx.arc(mx, my, coreR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Buildings as footprint diamonds — `size` carries each kind's
  // footprint edge from the sim (House/camps 2, Farm/Barracks 3).
  // Complete buildings are solid; under construction they are hollow.
  for (const b of state.buildings || []) {
    if (b.kind === 1 && b.complete) continue; // a finished farm reads as a node
    const color = b.color || BUILDING_COLOR;
    const half = (cellSize * (b.size || 2)) / 2;
    if (b.complete) {
      drawDiamond(ctx, g, b.x, b.y, half, color);
    } else {
      const pts = [
        worldToMinimap(g, b.x - half, b.y - half),
        worldToMinimap(g, b.x + half, b.y - half),
        worldToMinimap(g, b.x + half, b.y + half),
        worldToMinimap(g, b.x - half, b.y + half),
      ];
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Entities: villagers are dots in their player color; the Town
  // Center is a larger square. Selected units get a gold underlay.
  for (const e of state.entities || []) {
    const [mx, my] = worldToMinimap(g, e.x, e.y);
    if (e.selected) {
      ctx.fillStyle = SELECTED_COLOR;
      ctx.beginPath();
      ctx.arc(mx, my, e.kind === 1 ? 4.6 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = e.color || '#ffffff';
    if (e.kind === 1) {
      ctx.fillRect(mx - 3, my - 3, 6, 6);
    } else {
      ctx.beginPath();
      ctx.arc(mx, my, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // INF-01: the attack alert — a flashing X at the location
  // while its blink phase is lit (play/alerts.js owns the
  // lifetime and cadence; this renderer only paints).
  if (state.alert && state.alert.on) {
    const [mx, my] = worldToMinimap(g, state.alert.x, state.alert.y);
    const r = 5;
    ctx.strokeStyle = ALERT_COLOR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mx - r, my - r);
    ctx.lineTo(mx + r, my + r);
    ctx.moveTo(mx + r, my - r);
    ctx.lineTo(mx - r, my + r);
    ctx.stroke();
  }

  // INF-04 (Teams T3b): ally flares — the same flashing X as the
  // attack alert, painted in each sender's player color so a
  // flare never reads as an attack. The painter stays dumb: the
  // caller computes each marker's blink phase (`on`) from
  // play/alerts.js, exactly like the alert's.
  for (const f of state.flares || []) {
    if (!f || !f.on) continue;
    const [mx, my] = worldToMinimap(g, f.x, f.y);
    const r = 5;
    ctx.strokeStyle = f.color || ALERT_COLOR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mx - r, my - r);
    ctx.lineTo(mx + r, my + r);
    ctx.moveTo(mx + r, my - r);
    ctx.lineTo(mx - r, my + r);
    ctx.stroke();
  }

  // Camera viewport rectangle.
  if (state.cam) {
    const r = viewportRect(g, state.cam);
    ctx.strokeStyle = VIEWPORT_COLOR;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
  }

  ctx.restore();

  // Diamond border.
  diamondPath(ctx, g);
  ctx.strokeStyle = 'rgba(232, 227, 213, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();

  return { terrainCells };
}
