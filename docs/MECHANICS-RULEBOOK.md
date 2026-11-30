# Skirmish II — Mechanics Rulebook

**Date:** 2026-10-16
**Purpose:** The complete behavioral rulebook for Skirmish II. [`MECHANICS-STUDY.md`](MECHANICS-STUDY.md)
holds the *numbers* (unit/building tables, rates); [`GAP-ANALYSIS.md`](GAP-ANALYSIS.md) holds the
*inventory* (what exists vs. what is missing); [`OPENAGE-RESEARCH.md`](OPENAGE-RESEARCH.md) holds the
*engine lessons*. This document holds the **rules** — every behavioral law of
Age of Empires II DE's game mechanics, stated precisely, sourced from public
documentation, each with an implementation note for Skirmish II's architecture
and a status tag grounded in the actual code (`sim/src/*.rs`,
`web-preview/app.js`, `web-preview/play/`) as of 2026-10-16. The start-of-game
rules live in [`OPENING-SPEC.md`](OPENING-SPEC.md); opening-specific rules here cross-reference it.

**Clean-room note:** Compiled exclusively from public documentation — the Age
of Empires II wiki (Fandom), AoK Heaven community research, the original
developers' published papers (Bettner & Terrano; Pottinger), and openage's
public documentation. No game binary, game file, or extracted data was
accessed. Rules are stated in our own words; facts and numbers are recorded
as facts. Values that public sources do not verify are marked **UNVERIFIED**;
they are never guessed.

**Status legend:** **MATCHES** — Skirmish II behaves this way today ·
**DIFFERS** — Skirmish II has the system but behaves differently (the note says
how) · **MISSING** — not present. GAP references (e.g. GAP 6.1) point at
[`GAP-ANALYSIS.md`](GAP-ANALYSIS.md) items.

**Architecture shorthand used in implementation notes:** the sim is pure Rust,
fixed-point I16F16, 60 ticks/s, entities in an id-sorted `Vec` (never a
HashMap), commands as data applied FIFO at tick start, a seeded in-state
PCG32 RNG, and a per-tick FNV-1a hash over a canonical serialization.
"Data table" means a Rust table in the nyan *shape* (base records + named
patches) per OPENAGE-RESEARCH §2.7 — never code branches.

---

## 1. Simulation & time

**SIM-01 — Fixed timestep.** The simulation advances in fixed steps of
1/60 s of game time. Rendering and input are decoupled from the step;
nothing in the game world is integrated with a variable frame delta.
*Source:* Bettner & Terrano (GDC 2001); MECHANICS-STUDY §10.1. · *Impl:*
`TICKS_PER_SECOND = 60` in `lib.rs`; the client runs a fixed-step
accumulator. · *Status:* **MATCHES**.

**SIM-02 — One canonical state.** All gameplay state lives in a single
simulation state. The sim reads no wall clock, no platform entropy, no
local settings; the same (seed, settings, command stream) always produces
the same state on every platform, including WASM.
*Source:* OPENAGE-RESEARCH §2.6. · *Impl:* `Sim::new(seed)` + `tick()` are
pure; floats exist only at the WASM ABI boundary (`wasm.rs`) and are
converted to fixed-point on entry. · *Status:* **MATCHES**.

**SIM-03 — Commands are data, applied at tick boundaries.** Player intent
enters the sim only as command records, queued and applied in FIFO order at
the start of a tick. A later order for the same entity replaces the earlier
one unless the command type defines queuing (SEL-12).
*Source:* Bettner & Terrano; GAP 10.1. · *Impl:* `Command` enum + `commands`
queue drained in `tick()` phase 1. Today: Noop, Move, Gather, TrainVillager,
Build. · *Status:* **MATCHES** (command vocabulary grows per milestone).

**SIM-04 — Seeded RNG inside the state.** All randomness draws from one
seeded generator whose state is part of the game state. Every machine makes
the same number of draws in the same order; no draw ever happens in
rendering, UI, or unordered iteration.
*Source:* OPENAGE-RESEARCH §2.6 (the "RNG call count and order" rule). ·
*Impl:* hand-rolled PCG32 in `rng.rs`, words hashed every tick; gameplay
draws begin with M3 accuracy rolls (PRJ-03). · *Status:* **MATCHES**
(machinery in place; first consumers land in M3).

**SIM-05 — Per-tick state checksum.** After every tick, a checksum over a
canonical serialization of the full state (tick, RNG words, grid, stockpile,
nodes, queues, buildings, every entity field) is produced. Any divergence
anywhere changes the checksum — it is the desync detector and the regression
tripwire.
*Source:* Bettner & Terrano (checksummed "everything"); OPENAGE-RESEARCH
§2.6. · *Impl:* FNV-1a 64 in `hash.rs`, fed by `state_hash()` in a fixed
field order; golden-hash tests pin it. · *Status:* **MATCHES**.

**SIM-06 — Subsystem checksums for forensics.** World state, pathfinding,
targeting, and the RNG stream are checksummed separately in diagnostics, so
a desync report names the diverging subsystem, not just the tick.
*Source:* OPENAGE-RESEARCH §2.6, §5.4. · *Impl:* shipped in the
2026-10-21/22 night run — `Sim::state_hash_parts()` exposes a
`HashParts { rng, world, economy, targeting, full }` snapshot: each
part is the one FNV-1a stream read at a subsystem boundary (RNG
words → world/grid state → economy/buildings → entities/targeting/
projectiles), so a divergence localizes to the first differing
part; `state_hash()` stays the single combined value, and the
parts are pure reads of the same stream, so the golden hashes are
unchanged by construction. · *Status:* **MATCHES**.

**SIM-07 — Fixed phase order inside a tick.** A tick runs its phases in one
fixed order (today: apply commands → movement steering/integration → economy
(training, work cycles) → construction). The order is part of the rules:
reordering phases changes results and therefore the hash.
*Source:* Skirmish II architecture (ARCHITECTURE.md contract). · *Impl:*
`tick()` in `lib.rs`; new systems append phases in documented positions
(combat resolves after movement, before economy). · *Status:* **MATCHES**.

**SIM-08 — Stable iteration order.** Entities are stored sorted by id and
every system iterates in id order (or another single documented order).
Hash-map iteration order is never observed by sim logic.
*Source:* OPENAGE-RESEARCH §2.6 (determinism disciplines). · *Impl:* `Vec`
sorted by id everywhere; the grid A* uses a total-ordered heap; no HashMap
exists in the sim. · *Status:* **MATCHES**.

**SIM-09 — Fixed-point arithmetic only.** All gameplay math (positions,
HP, damage, resources, rates) is integer/fixed-point (I16F16). Rates that
are not exactly representable are stored as pre-rounded raw-bit constants,
converted once by hand at authoring time, never computed from floats at
runtime.
*Source:* OPENAGE-RESEARCH §1.3 (the reference engine family also uses a
16-bit fraction); Fiedler, "Floating Point Determinism". · *Impl:* the
`fixed` crate; see `econ.rs` header for the rate-constant convention. ·
*Status:* **MATCHES**.

**SIM-10 — World bounds are hard.** Entity positions are clamped to the
world rectangle every tick; nothing can leave the map (see MAP-11).
*Impl:* `clamp_pos` in `lib.rs`, applied on integration and on command
targets. · *Status:* **MATCHES**.

**SIM-11 — Game-speed setting scales time, not rules.** A match speed
setting (lobby speeds 1.0 / 1.5 / 2.0; DE's standard ranked speed is 1.7×)
multiplies how many game-seconds pass per real second. Per-game-second
behavior is identical at every speed.
*Source:* GAP 8.8; DE lobby conventions. · *Impl:* a client/host concern:
run more/fewer ticks per real second (fractional accumulator); the sim
itself never learns the speed. Shipped (bot-loop, 2026-10-28): the
setting exists at both match doors — the Create Lobby settings box for
a hosted match (the host's pick rides the 'start' handshake, so both
lockstep sessions pace their turns from the same value) and the pause
menu's speed row for a local match (applied on Restart, like the match
mode). `advanceTicks` and the session's turn interval both take the
match speed (`GAME_SPEEDS` 1.0 / 1.5 / 1.7 / 2.0 in play/netplay.js);
the replay meta records it and playback paces from it (pre-setting
replays pace at the standard 1.7×). The slow-machine max-ticks guard
still sheds backlog instead of dropping sim time (NET-03's concern,
unchanged). · *Status:* **MATCHES**.

**SIM-12 — Match identity.** A match is completely identified by (seed,
settings, command stream). This is what makes replays, saves, and lockstep
verification the same mechanism (NET-09, NET-10).
*Source:* Bettner & Terrano; GAP 8.9. · *Impl:* already true by
construction; a headless replay example exists (`sim/examples/replay.rs`).
· *Status:* **MATCHES** (principle); user-facing replay format is NET-09.

---

## 2. Map, terrain & elevation

**MAP-01 — The world is a tile grid; distances are in tiles.** All ranges,
speeds, and line-of-sight values in the data tables are expressed in tiles.
*Source:* MECHANICS-STUDY §4.2. · *Impl:* shipped (M7) — 1 cell = 1 tile
= 4 world units, on a 120×120-tile map (MAP-02); table values are
authored in tiles and converted once in the data tables (unit LoS, for
instance, is stored in world units as tiles × 4 — `units.rs`). ·
*Status:* **MATCHES**.

**MAP-02 — Map sizes.** Square maps from Tiny (120×120 tiles) to Ludicrous
(480×480); object counts and victory timers scale with size (VIC-02).
*Source:* GAP 7.2; Relic wiki (victory duration table by size). · *Impl:*
shipped in part (M7) — the 2-player size, Tiny 120×120 tiles, is the
world (world units [-240, 240), 1 tile = 1 cell = 4 units); the client
reads every dimension from the ABI, so sizes parameterize end-to-end
when more land. Extended (MAP-02 first slice, 2026-11-29): Small
(144×144, DE's second size) exists end-to-end as an opt-in — the
sim, the generator and the ABI are parameterized on `MapSize`
(Tiny default, Small tag 1): the grid carries its own dimension
(world half 288 on Small), the generator scales start separation
linearly with size, the elevation tile budget by area (RMS
`set-scale-by-size`, 100×100 base), and the neutral-forest count
by area (one forest on Tiny and on Small alike — 144²/120² =
1.44 → 1); the per-start package does NOT scale (DE deals the
same start package on every size) and the relic count stays five
on every 2-player size; the Wonder/Relic countdowns read the
size's row of VIC-02's table (200 years on Tiny and on Small
alike — 60,000 ticks). The Tiny stream is byte-identical (the
golden hash is unchanged; the size joins the hash only while
non-default) and saves round-trip through the stored grid
dimensions. No lobby size picker yet (a later slice): the size
is selected by the sim/API parameter only. Extended (MAP-02
second slice, 2026-11-30): Medium (168×168, DE's 4-player size,
tag 2) exists the same way — world half 336, start band
(25 + below(28), 42 + below(84)), elevation budget 3,528 tiles,
two neutral forests (168²/120² = 1.96 → 2), countdown still
200 years (60,000 ticks, the pre-107882 prose rule covers tiny,
small and medium alike); and the Lobby's Create Lobby panel now
carries a map-size picker (Tiny / Small / Medium, default Tiny)
that rides the 'start' handshake, the resync and the replay meta
to the sized ABI export, so both peers build the same sized sim;
refreshWorldLayers re-reads the dimensions from the adopted sim
and rebuilds the minimap geometry from its half-size, so a sized
match plots and clicks through its own scale (the load-time
probe's Tiny geometry is only the pre-match default). Extended
(MAP-02 third slice, 2026-11-30): Large (200×200, tag 3) exists
the same way — world half 400, start band (30 + below(33),
50 + below(100)), elevation budget 5,000 tiles, three neutral
forests (200²/120² = 2.78 → 3), countdown still 200 years
(60,000 ticks, kept at the same value as the other landed
sizes — no value invented; the wiki table's 300-year row for
the 200-tile size is filed under DE's name Normal for that
dimension, and applying it is a naming decision for the cycle,
not this slice — see the MAP-02c handoff); the picker now
offers Tiny / Small / Medium / Large (default Tiny) and the
room summary names a Large room "· Large". (Naming note: DE
names the 200-tile size Normal and reserves Large for 220;
this project's MAP-02 sequence names 200 Large — the
discrepancy is an open question, not settled here.) Extended
(MAP-02 fourth slice, 2026-11-30): Huge (240×240, tag 4) exists
the same way — world half 480, start band (36 + below(40),
60 + below(120)), elevation budget 7,200 tiles, four neutral
forests (240²/120² = 4.0 → 4), countdown still 200 years
(60,000 ticks, kept at the same value as the other landed
sizes — no value invented; the wiki table's 400-year row for
the 240-tile size is filed under DE's name Huge for that
dimension, and applying it is a victory-table decision for the
cycle, not this slice — see the MAP-02d handoff); the picker now
offers Tiny / Small / Medium / Large / Huge (default Tiny) and
the room summary names a Huge room "· Huge". (Naming flag,
open question: the 300-tile size is still listed below as
Gigantic, but research-de/map02-sizes-scaling.md §1 says 300 is
Enormous, a MORE_MAP_SIZES opt-in extra, and "Gigantic" is not
a standard DE size name — see the MAP-02d handoff.)
· *Status:* **DIFFERS** (Tiny + Small + Medium + Large + Huge exist;
Gigantic 300, Ludicrous 480 and their scaling still
wait — and the exact RMS neutral-object counts per size are not
in any public table, so further count scaling stays a proposal
until a size's counts are documented).

**MAP-03 — Terrain types gate movement and placement.** Terrains include
grass, dirt, sand, snow, ice, beach, shallows, and deep water. Each terrain
declares which movement domains may enter it and whether buildings may be
placed on it.
*Source:* GAP 7.3, 7.5. · *Impl:* shipped in part (M7) — a terrain
layer in `Grid` beside the blocked layers (land / water); passability
for the one domain that exists (land) is derived: water blocks
movement and placement, land admits both. The compile-time wall layout
is gone. Extended (Water W1, 2026-11-05): a third type, shallows
(terrain tag 2), with its own passability row — both movement domains
enter it, buildings may not stand on it except the Dock (MAP-08 as
amended, BLD-14); it renders as lighter water on the client and
minimap. · *Status:* **DIFFERS** (land, deep water and shallows exist
as types — dirt/sand/snow/ice/beach are not distinct terrains yet;
shorelines render as sand on the client only).

**MAP-04 — Forests are resource and obstacle at once.** A forest tile holds
one tree node (100 wood). A tree blocks pathing while it stands; when
chopped out, the tile frees immediately (the stump is visual only). Onager-
line attacks can fell trees (CMB-16).
*Source:* MECHANICS-STUDY §6.3; GAP 3.3, 6.9. · *Impl:* shipped (M7) —
node and obstacle are merged: a tree node *is* its cell's block (the
grid's node-block layer, set at generation) until the tick it depletes,
when the cell opens; gather orders path to a standing cell beside the
tree. · *Status:* **MATCHES** (the blocking rule; Onager-line felling
is CMB-16, still missing with the siege line).

**MAP-05 — Elevation is per-tile data, generated as RMS hill clumps.**
The map carries a discrete height level per tile — 7 levels (0–6),
independent of terrain type. Rendering lifts tiles by their height;
gameplay reads height *differences* only. Heights are generated by
the documented RMS elevation mechanism (`create_elevation`): hills
are clumps grown to a tile budget (`number-of-tiles`, scaled by map
size from the 100×100 base) in a rolled count (`number-of-clumps`),
each hill's height random up to the call's max-height — 6, the
classic ceiling; the DE's 8–16 editor range (update 141935) has no
documented random-map use and is not generated. A hill rises one
level per `spacing` ring in from its edge, so a clump with few base
tiles cannot climb as high. Elevation avoids player starts by
~9 tiles, and the Town Center area sits at the lowest level (0).
The raw mechanism's southward placement bias is not reproduced: DE
corrects it with `enable-balanced-elevation`, and this generator's
rotational symmetrization cancels any north–south bias by
construction. No target elevation *distribution* exists in the
public record — the mechanism is documented; the distribution is
random by design (research 2026-11-22,
`research-de/map05-map03-generation.md`).
*Source:* OPENAGE-RESEARCH §2.3; GAP 7.4; RMS reference
(`create_elevation` blocks/attributes); AoE2 Wiki, *Elevation*. ·
*Impl:* shipped (M7), converged 2026-11-22 — a height byte per cell
in `Grid`, hashed per tick, consumed by CMB-01's elevation factor
and the renderer's iso lift; the generator's
`mapgen::create_elevation` grows the clumps under the documented
parameters and start protections above. · *Status:* **MATCHES**.

**MAP-06 — Hill bonus is binary.** Any height advantage — one level is
enough — gives the full damage multiplier (CMB-05). It never scales with
the size of the height difference.
*Source:* MECHANICS-STUDY §1.4, confirmed by AoK Heaven elevation tests. ·
*Impl:* shipped (M7) — sign comparison at damage time inside CMB-01's
formula (`compute_damage_elev`); no float. · *Status:* **MATCHES**.

**MAP-07 — Cliffs are impassable elevation breaks.** A cliff is a border
between tiles where height changes discontinuously; land units can never
cross it, whatever the heights. (Whether the uphill damage penalty applies
across cliffs is AMBIGUOUS in the sources — MECHANICS-STUDY §1.4; the
working default is that the downhill bonus applies, the uphill penalty
does not.)
*Source:* OPENAGE-RESEARCH §2.3; MECHANICS-STUDY §1.4. · *Impl:*
built (Package L, 2026-10-30) — the generator authors one cliff
line per map plus its rotational mirror (`mapgen::author_cliffs`:
a height-4 shelf against a height-1 low strip, with height-2
falloffs, sited on unclaimed dry land ≥ 26 tiles from both Town
Centers, after the start flattening). Cliffness is derived from
the height layer alone — a border stepping by 3+ levels
(`grid::CLIFF_STEP`) is a cliff, so no extra state exists to
hash. Pathing treats the border as impassable (A* refuses the
step, diagonals included via the corner rule in
`Grid::move_crosses_cliff`); continuous movement slides along
or holds at the face instead of being shoved across; building
footprints may not straddle a cliff border; generation
validation floods under the same seal. The damage default is
implemented in `combat::apply_hit`: when the hit's own line
crosses a cliff face (`Grid::segment_crosses_cliff`), the
downhill bonus applies and the uphill penalty does not (an
uphill attacker fights at factor 1); every other pairing reads
its heights plainly, as before. Tests: grid unit tests
(predicates, A* seal, segment detection), a mapgen soak over 10
seeds (cliff faces present, paths never cross, maps validate),
and the determinism golden re-pinned with step attribution
(77bebfe5bb56356b → 3e199a9573417af3; probe-verified as the
authored heights alone). · *Status:* **MATCHES**.

**MAP-08 — Water belongs to ships.** Deep water admits only ships;
shallows are amphibious — they admit ships *and* land units (land units
wade). Land units path on land and shallows, never on deep water. The
shoreline is where the domains meet; Docks are placed straddling it
(BLD-14).
*Source:* GAP 7.5; amended 2026-11-05 (Water W1) — this entry's former
"no wading" parenthetical was a study error. The pinned evidence for
the amphibious reading: the AoE2 manual's Terrain list ("Shallows —
Water passable by land units and ships"); the wiki Ship article's lead
(ships pass shallow water; land terrains other than shallows/beach are
closed to them); the wiki Bog Islands, Rivers and Salt Marsh map
articles (shallows traversed by both domains); the wiki Dock and
Building articles (the Dock is built "in shallow water or on
shallows, next to the coast"; buildings are otherwise not constructed
on shallows). · *Impl:* shipped (Water W1, 2026-11-05) — terrain tag 2
(`TERRAIN_SHALLOWS`) beside land/deep water; the domain-parameterized
grid (MOV-11) admits shallows to both domains and deep water to the
water domain only; Normal building placement refuses deep water *and*
shallows, the Dock alone straddles (BLD-14). Mapgen rims every pond's
outermost water ring into shallows, and validation requires each pond
to carry a rim and at least one terrain-legal Dock site; the land
flood seals on deep water alone. Ships themselves (CLS-07) and
fishing (ECO-15) are W2 — the domain they will move in is this one.
Arabia v1 still carries water sparingly (0–2 small ponds, some seeds
have none). · *Status:* **MATCHES**.

**MAP-09 — Generated maps guarantee fair starts.** A random-map script
places, per player: a Town Center start, a nearby woodline, a berry patch,
main and secondary gold and stone, herdables and huntables in standard
counts/distances, straggler trees, and relics distributed across the map —
roughly symmetric between players. The exact start package is specified in
[`OPENING-SPEC.md`](OPENING-SPEC.md).
*Source:* GAP 7.1; wiki map pages. · *Impl:* shipped (M7) — the Arabia
generator runs *inside* match creation from the match seed
(deterministic sub-seed stream; its output is ordinary state, hashed
like everything else). Start B's package is start A's mirrored through
the map center, so counts and distances are exactly equal. Generation
validates (resources reachable, a land path between the starts, no
start enclosed, shoreline clearance) and regenerates with the next
sub-seed on failure — bounded at 64 attempts, then a fixed fallback
template that validates by construction. Relics are not distributed
yet (they land with §12). Gold layout corrected 2026-10-21 to the
spec's own text (§2.3 "Back golds: 2 × 4"; study 2, NEW 4):
**7 main + two 4-tile secondaries farther out** per start (one
behind the main, one at a split anchor) — the generator previously
placed only one secondary. · *Status:* **MATCHES** (the start package
and fairness guarantee; relics pending §12).

**MAP-10 — Straggler trees are ordinary trees.** The single trees scattered
near starts follow MAP-04 exactly; their only special property is
positional (players save them for future farmers — a strategy fact, not a
rule).
*Source:* community build-order literature (see OPENING-SPEC). · *Impl:*
nothing special; node kind Tree — and since M7 their placement is the
generator's (MAP-09): 3 stragglers per start in the §2.3 band. ·
*Status:* **MATCHES**.

**MAP-11 — The world edge is a wall.** Out-of-bounds is impassable for
every domain.
*Impl:* `Grid::is_blocked` returns true out of bounds; positions clamp
(SIM-10). · *Status:* **MATCHES**.

**MAP-12 — Gaia owns the wild.** Resource nodes, animals, and relics belong
to player 0 (Gaia) until a rule transfers them (herdable capture AI-06,
relic pickup MNK-09). Gaia never acts except through the animal rules
(§15).
*Source:* wiki (Gaia/Mother Nature); Conversion wiki (Gaia objects). ·
*Impl:* shipped — an `owner` field per entity (and per building):
Gaia owns every node and wild animal until capture/harvest rules
transfer them; the two player seats own the rest (M3/M5 entity model).
· *Status:* **MATCHES**.

**MAP-13 — Five relics on every generated map.** The map generator
places 5 relics as Gaia objects, spread over contested ground: no
relic inside a start's immediate base area (at least 20 tiles from
either Town Center), and the placement is exactly fair — the sorted
multiset of Chebyshev distances from the relics to start A equals
the one to start B (the same fairness standard as the mirrored
starts, MAP-09). Relics are entities with their own lifecycle
(MNK-09); this rule covers only their placement.
*Source:* wiki, Relic (a standard map's relic count is five);
Castle P5 execution plan §1.4 (placement + fairness predicate,
created with this rule). · *Impl:* shipped (Castle P5d, 2026-11-02):
`mapgen::place_relics` runs last on each candidate — two mirrored
pairs drawn from a dedicated stream (the base generation stream is
untouched, so existing maps are bit-identical apart from the
relics) plus one center relic at exactly equal Chebyshev distance
from both Town Centers, found by deterministic scan; `validate`
requires every relic cell on the shared landmass and exactly five
placed; the fallback template carries its own fixed five. `Sim`
spawns the relic entities last, after both starts, in both modes.
· *Status:* **MATCHES**.

---

## 3. Visibility & exploration

**VIS-01 — Three visibility states.** Every tile has, per player, one of
three states: *unexplored* (black), *explored* (terrain shown dimmed,
frozen at last sight), *visible* (live).
*Source:* OPENAGE-RESEARCH §2.5; GAP 7.6. · *Impl:* shipped (M7) — a
per-player byte grid (0 unexplored / 1 explored / 2 visible) for each
player, recomputed in the sim every 15 ticks and at match creation.
**Deviation, recorded deliberately:** the grid lives *inside* `Sim`
and is hash-covered, not client-side as first sketched — VIS-09's own
note sanctions computing visibility deterministically in the sim, and
M7's AI must decide *from* its grid (VIS-09 below), which only replays
bit-identically if the grid is state. The client receives the local
player's grid through the ABI and renders strictly from it. ·
*Status:* **MATCHES**.

**VIS-02 — Visibility is the union of sight circles.** A tile is visible
while it lies within the line-of-sight radius of any of the player's units
or buildings (or a vision-sharing ally's, VIS-08).
*Source:* OPENAGE-RESEARCH §2.5. · *Impl:* shipped (M7) — visibility is
the union of integer sight discs stamped from every living unit and
standing building of the player, rebuilt on a fixed 15-tick interval
(cost: sources × disc area, independent of map area — no per-tick
full-map scans). · *Status:* **MATCHES**.

**VIS-03 — Line of sight is a unit stat.** Every unit and building has a
LoS radius in the data tables (MECHANICS-STUDY §3 lists them per unit; for
ranged units it is typically range + 2). Technologies can raise building
LoS (Town Watch +4, Town Patrol +4).
*Source:* MECHANICS-STUDY §3, §8; Technology wiki. · *Impl:* shipped in
part (M7) — the unit tables carry a `los` column (world units, tiles ×
4) and fog reads the owner's *effective* row, so the Scout's Feudal
LoS rise applies (TEC-06). Building LoS completed 2026-10-30
(Package K): the sight table is per-kind — the Town Center's
documented **8 tiles** (public building tables; shipped 2026-10-21,
replacing the adopted 6), the walls' 2, the Castle's 11, and the
House's 2 (derived from the Town Watch article itself, whose +4
"triples" the House); the ordinary production/economy kinds keep
the **adopted constant 4 as explicit per-kind rows, still flagged
UNVERIFIED** (the project docs do not pin them), and the BLD-18
rows (Watch Tower 10, Outpost 6→8) keep their own adopted flags.
Town Watch (Feudal, TC, 75F, 25 s) and Town Patrol (Castle, TC,
300F/100G, 40 s, chained from Town Watch) are implemented: each
raises every building's sight by 4 — the Town Center entity
included — EXCEPT walls, gates, Farms and Fish Traps (gates and
Fish Traps do not exist as kinds yet; the exclusion is recorded
in the table for when they land). The 20-tile cap (VIS-04) is
enforced at stamp time for every source. · *Status:* **MATCHES**
(the ordinary kinds' base 4 remains an adopted value, flagged
as such in the table — the CLS-03 precedent). *Note
2026-11-16 (BLD-18 completion):* the BLD-18 rows are
documented now, no longer adopted — the tower line reads 10
at every tier and the Outpost 6/8/10/12 by Age (wiki
comparative table, fetched for sk-08).

**VIS-04 — LoS is capped at 20 tiles.** No unit or building sees farther
than 20 tiles, whatever its stats or technologies say.
*Source:* wiki, Line of Sight (via OPENAGE-RESEARCH §2.5, §4 item 3). ·
*Impl:* shipped (M7) — clamped at stamp time in the visibility
recompute; a test pins that no visible cell ever sits beyond 20 tiles
of a sight source. · *Status:* **MATCHES**.

**VIS-05 — Sight is not occluded.** Line of sight is a pure radius: hills,
forests, and buildings do not block or shadow vision. There are no vision
cones.
*Source:* OPENAGE-RESEARCH §2.5 (explicit: "radius-based, not
raycast-occluded, in classic AoE2"). · *Impl:* shipped (M7) — integer
disc test only; no raycasting exists anywhere in the visibility path.
· *Status:* **MATCHES**.

**VIS-06 — Explored areas remember buildings, not units.** In explored
(not currently visible) tiles, terrain and buildings are shown at their
last-seen state — including buildings destroyed since, which keep showing
until the tile is seen again. Units are never shown from memory.
*Source:* OPENAGE-RESEARCH §2.5; GAP 7.6. · *Impl:* shipped (M7) — the
client keeps a last-seen snapshot per enemy building, refreshed only
while its ground is visible and dropped when re-seeing finds the
building gone; the main view and minimap both draw from it, dimmed.
The enemy Town Center (an entity in our model) follows the same rule;
units and projectiles render only in currently-visible cells. ·
*Status:* **MATCHES**.

**VIS-07 — The match starts nearly blind.** At tick 0 a player sees only
the surroundings of their starting units and Town Center; everything else
is unexplored. Scouting is the act of converting unexplored → explored.
*Source:* GAP 7.9. · *Impl:* shipped (M7) — the grids are computed at
match creation from the starting set alone (Town Center, villagers,
Scout), so a match opens with only the start's surroundings known;
tests pin that the enemy start reads unexplored for both players. ·
*Status:* **MATCHES**.

**VIS-08 — Allies share vision.** In DE, teammates' line of sight is
shared automatically (the old Cartography technology that once gated this
was removed from DE). Team visibility is the union over the team.
*Source:* Technology wiki (Cartography listed among removed/cut generic
technologies); GAP 8.7 (older gated model, superseded). · *Impl:* the
union is implemented in the sim (Teams T1 sim core): `TeamSettings`
carries a team id per slot (`NO_TEAM` = unaffiliated — two unaffiliated
players are enemies, not allies), `allied()` / `team_of()` read it, and
`visibility_shared(owner)` is the cell-wise union (max) over the team
members' fog grids — a derived read, never stored: the per-player grids
remain the hashed truth, `recompute_visibility`, the AI's
`cell_visible_to` window (VIS-09) and the score's explored-% term all
keep reading per-player truth. The settings join the hash only while
non-default (marker 0xC4, after the victory block) and ride save v17
the same way, so default (distinct-team) streams are byte-identical to
before. Proven in staged sims (`sim/src/teams_tests.rs`: defaults
identical cell-for-cell, a staged same-team union over separate truth,
NO_TEAM not allied, conditional-hash localization, save round-trip).
The client slice has since landed (T1 client): the WASM `fog_for`
per-seat read serves the shared grid (every consumer of it — main
view, minimap, replay fog — is a presentation consumer, and under
distinct teams the union is the own grid cell for cell, so 1v1
rendering is unchanged), the constructor export
`new_match_victory_teams` carries the packed team word (slot 0 in
bits 0–7, slot 1 in bits 8–15) with the client's `buildMatchSim`
falling back to the older exports on a stale wasm, and the room's
guest seat carries the host's team pick (Opponent default / Ally)
through the hello advertisement, the 'start' handshake, the resync
and the replay header (`teams` meta, junk → defaults). A same-team
two-client room is therefore fieldable — two humans, one team, no
enemy: a co-op sandbox match. Teams T3a (2026-11-05, NET-11)
refines the union's key under *unlocked* diplomacy: the shared
read unions exactly when the two seats' stance rows are
**mutually** Ally (a one-sided Ally shares vision in neither
direction — adopted ruling, TEAMS-SPEC register #11,
UNVERIFIED); locked matches are mutual by construction, so
every configuration above reads unchanged. The live render is
pinned end to end since build-vis08: `myFog()` serves
`sim.fog_for(localOwner)` for a seat-aware live match (the
per-player `fog()` keeps exactly one call site, myFog's
non-seat-aware branch), `draw()` refreshes `FOG` from it every
frame and the minimap plots the same `FOG`
(`web-preview/play/teamsclient.test.mjs`), and the headless
two-client proof `web-preview/play/teamsfog.integration.mjs`
runs two real WasmSims through the room's own constructor and
command stream — after 180 ticks the allied pair hash-agrees
and `fog_for(0)` adds 197 ally-only visible cells over
`fog()` (197 from the guest seat too), while the
distinct-teams control reads `fog_for(0) == fog()` on all
14400 cells. What still does not exist: a fieldable
match with both allies *and* an opposing team — that shape waits on
the multi-seat program, so the union's only fieldable configurations
remain ally-only, and no live two-client proof in a real browser
has been run yet (headless WASM proof + unit pins only). · *Status:*
**DIFFERS** (the union works, is proven in the sim and is now
rendered by the client in a fieldable ally-only room; MATCHES waits
on a fieldable match that has both allies and opponents).

**VIS-09 — Fog hides information, not truth.** In the lockstep model every
client simulates the whole world; fog is a presentation filter. Gameplay
systems (auto-targeting, AI) use simulation truth under their own rules —
fog never feeds back into the sim. (The accepted trade-off, documented
since 2001: a tampered client can reveal the map; checksums cannot catch
that.)
*Source:* OPENAGE-RESEARCH §2.5, §2.6. · *Impl:* architectural law,
kept with one recorded refinement (M7): the visibility grids are sim
state (see VIS-01) — fog still never feeds back into *truth*:
movement, combat resolution and the economy read the world itself,
and auto-acquisition's radius is the unit's own LoS, so nothing can
engage what it could not see. What fog gates is *knowledge*: the
client's rendering (via the ABI grid) and the scripted AI's
targeting decisions. No client state ever flows into the sim. ·
*Status:* **MATCHES** as a design rule.

**VIS-10 — The minimap obeys the same fog.** The minimap renders the
player's three visibility states (black / dim / live colors); enemy dots
appear only on visible tiles (INF-04).
*Source:* GAP 11.1. · *Impl:* shipped (M7) — the minimap's ground is a
per-cell terrain base in the player's three fog states (black /
pre-dimmed / live), and its node, building and entity layers are
filtered by the same grid the main view uses. · *Status:*
**MATCHES**.

---

## 4. Selection & orders

**SEL-01 — Click selects exactly one.** A plain click selects the single
own unit (or own building) under the cursor and nothing else. Clicking
empty ground clears the selection.
*Source:* GAP 1.1 (AoE2 DE behavior). · *Impl:* client selection state;
shipped 2026-10-16 (`app.js` selection Set + separate building selection).
· *Status:* **MATCHES**.

**SEL-02 — Drag-box selects own units in the box.** Dragging a rectangle
and releasing selects every own *unit* whose position falls inside it.
Buildings are not box-selected.
*Source:* GAP 1.2. · *Impl:* screen-space box over unit ground points;
shipped. · *Status:* **MATCHES**.

**SEL-03 — Shift modifies selection.** Shift+click toggles one unit in or
out of the selection; shift+drag adds the boxed units to the existing
selection instead of replacing it.
*Source:* GAP 1.3. · *Impl:* shipped with SEL-01/02. · *Status:* **MATCHES**.

**SEL-04 — Double-click selects same type on screen.** Double-clicking a
unit selects all own units of the same kind currently visible on screen.
*Source:* GAP 1.4. · *Impl:* shipped; kind-agnostic over `entity_kinds()`,
so future military kinds inherit it. · *Status:* **MATCHES**.

**SEL-05 — Selection cap is 60.** One selection holds at most 60 units;
box/double-click selection stops at the cap.
*Source:* GAP 1.11. · *Impl:* shipped (M4) — one constant
(`SELECTION_CAP = 60`) enforced in the client's `selectUnits()`, the
single funnel every selection path uses (click, box, shift, double-click,
control-group recall, idle keys), so all of them stop at the cap. ·
*Status:* **MATCHES**.

**SEL-06 — Orders go only to the selection.** A command is issued to the
currently selected units/building and to nothing else. With an empty
selection, order clicks do nothing (the client may flash a hint).
*Source:* the project's zero-learning rule (an AoE2 player's hands); GAP §1–2.
· *Impl:* shipped — the old "no selection = order everyone" behavior was
removed 2026-10-16. · *Status:* **MATCHES**.

**SEL-07 — Control groups.** Ctrl+number assigns the selection to a group
(replacing its contents); pressing the number recalls the group;
double-pressing (or pressing Space with the group selected) centers the
camera on it; Shift+number adds the selection to the group. The Alt layer
provides groups 11–20 (20 groups total).
*Source:* GAP 1.5; wiki, Hotkey. · *Impl:* shipped (M4) for groups 1–9 —
client-only store (`play/groups.js`: assign / recall / double-tap
tracking, unit-tested); groups store *ids*, dead ids filtered at recall
time (the sim remains the truth); double-tap centers on the group's
centroid. Completed to the reference's full form in the 2026-10-21/22
night run, against the wiki's Hotkey page (fetched that night: "Assign
a control group — Ctrl + <Number (0–9)>" for groups 1–10, Ctrl+Alt for
11–20; "Append selected object to a control group — Shift + <Number>";
Ctrl+Shift+<Number> selects and snaps the view): the store now spans
20 groups, Digit0 is group 10, the Alt layer adds 10, Shift+number
APPENDS the selection to the group (the M4 build had the direction
reversed — it added the group to the selection), Ctrl+Shift+number
recalls and centers, and Space centers on the current selection
(SEL-10). · *Status:* **MATCHES**.

**SEL-08 — Idle villager key.** A dedicated key cycles through idle
villagers one by one (selecting each, camera following); its Shift variant
selects all idle villagers at once. A villager is idle when it has no work
task and no move order.
*Source:* GAP 1.6; wiki, Hotkey. · *Impl:* shipped (M4) — the sim exposes
`idle_villagers()` over the ABI (living player villagers with
`Task::Idle`, no move order, no attack target — the definition above);
`.` cycles with select + camera-follow, Shift+`.` selects all. The
top-bar indicator (INF-03) is the same query as a button. · *Status:*
**MATCHES**.

**SEL-09 — Idle military key.** The mirror key cycles idle military units
(Shift: all idle military). Becomes meaningful when military kinds exist.
*Source:* GAP 1.7. · *Impl:* shipped (M4) — `idle_military()` on the same
ABI; `,` cycles, Shift+`,` selects all. The subject list is
`EntityKind::is_idle_military` in the data table: the fighting kinds
plus the Battering Ram (Castle P4a) and the Monk (Castle P5a), which
the reference key also finds — the two were missing until the bot-loop
fix of 2026-11-01, which kept them out of `is_military`'s combat
semantics (stances, attack-move, AI counts) on purpose. A Monk with a
heal task counts as at work, not idle. · *Status:* **MATCHES**.

**SEL-10 — Go-to keys.** H selects and centers the Town Center; Ctrl+letter
cycles buildings of each production type; Space centers on the current
selection; Backspace jumps the camera to the location of the most recent
alert (INF-01).
*Source:* GAP 1.8; wiki, Hotkey. · *Impl:* H shipped (M4) — it selects
and centers the Town Center through the existing building selection.
Ctrl+letter cycling shipped with the M13 go-to (every shipped kind:
Ctrl+B Barracks, Ctrl+A Archery Range, Ctrl+S Blacksmith, Ctrl+G
Mining Camp, Ctrl+Z Lumber Camp, Ctrl+I Mill, Ctrl+L Stable — the wiki
Hotkey page's table, fetched 2026-10-21); Space centering on the
current selection shipped in the 2026-10-21/22 night run. The alert
jump shipped 2026-10-22 with INF-01: INF-01 now tracks alert
locations client-side (`play/alerts.js`), and because the sources
conflict (GAP says Backspace; the wiki's Return-of-Rome table says
Home) BOTH keys are bound to the same jump to the most recent alert.
The last piece closed 2026-11-16 (sk-15 §(e) plan, approved by
Claudio): `GOTO_KEYS` binds KeyL to the Stable (kind 7), with
Ctrl+Shift+L selecting all Stables through the resolver's `all`
flag, and delivery runs through the Keyboard Lock the game already
takes in fullscreen — `lockEscapeKey` in `web-preview/app.js` locks
`['Escape', 'KeyL']` in the one call (each lock() call replaces the
locked set, so the two keys share the array; pinned by
`hotkeys.test.mjs` and `esclock.test.mjs`). Outside fullscreen the
browser reserves Ctrl+L for its address bar and the event never
reaches the page, so the binding is inert there by design, with the
previous silent fallback unchanged. · *Status:* **MATCHES** in
fullscreen Chromium via Keyboard Lock (same lock as Esc); **DIFFERS**
outside fullscreen and in Firefox/Safari — Ctrl+L is reserved by the
browser for the address bar, a platform deviation, not an
implementation gap.

**SEL-11 — Right-click is a smart order.** Right-clicking with a selection
issues the context order implied by the target: resource node → gather;
enemy unit/building → attack; own garrisonable building → garrison; own
building (villager) → build/repair context; ground → move.
*Source:* GAP 2.2. · *Impl:* the client's `orderAt` resolves the target
class, then pushes the matching sim command: gather, move, attack
(entity, Town Center, building), force drop-off, repair (own complete
damaged building — BLD-17) and, since the 2026-10-21/22 night run,
build-resume — a right-click on an own foundation sends every
selected villager to construct it (the sim's Build order resumes a
standing foundation, never a second charge; the order's cell may be
any cell of its footprint, not only the anchor). The last context
closed 2026-10-29 (Castle P3b): the garrison context — a
right-click on an own Town Center, tower or Castle with eligible
units selected issues the garrison order (a loaded villager
clicking the Town Center still drops off first — the ECO-07
gesture keeps its priority). · *Status:* **MATCHES**.

**SEL-12 — Queued orders (waypoints).** Holding Shift while issuing orders
*appends* them to each unit's order queue instead of replacing it; the
unit executes them in sequence. The client draws a flag per queued order.
This applies to moves, gathers, builds, attacks — and to sheep/task
assignments in the opening (see OPENING-SPEC).
*Source:* GAP 2.11; wiki, Early Economy ("queue up multiple tasks … by
holding down the Shift key" — a DE feature). · *Impl:* shipped (M4) —
each entity carries an `order_queue` (Vec of data-only order records) in
the sim, hash-covered; `Command::Queue` appends, any non-queued command
replaces the current order *and* clears the queue; a queue-advance step
at the end of each tick starts the next order whenever an entity is
fully idle (no work task, no move order, no attack target), and an order
that no longer validates at execution (target died, node depleted,
build spot/funds gone) is dropped rather than wedging the chain. Covers
move, gather, attack and build; a queued build's wood is charged at
*execution*. Client: Shift+right-click on the canvas or minimap,
Shift+click in placement mode (placement stays armed). Per-entity cap:
16 queued orders (an implementation bound; no cap is recorded for the
reference game). Not shipped: the per-queued-order flag rendering (the
queue is not exposed to the renderer) and attack-move (an
engage-en-route order — it rides on this queue when it lands). ·
*Status:* **MATCHES** (behavior; the flag rendering is INF-09's).

**SEL-13 — Rally (gather) points.** Every production building and the Town
Center holds a rally point, set by selecting the building and right-
clicking a target. Newly created units walk to it automatically; a rally
on a resource sends new villagers straight to work there; a rally on a
garrisonable building makes them garrison inside on creation (GAR-09).
*Source:* GAP 2.12; wiki, Gather Point. · *Impl:* shipped (M4) — one
rally record per building in the sim (hashed), plus the Town Center's;
set by selecting the building and right-clicking (main view or
minimap). New units walk to the point on spawn; a point within snap
range (4 units) of a live node records that node, and a new *villager*
goes straight to work on it (re-checked live at spawn; if it died, the
villager walks to the point). Unset rally = the unit stays at its spawn
point just outside the building (the reference default). The client
draws the selected building's flag with a dashed line. Garrison-on-
creation stays open with GAR-09 (M6). · *Status:* **MATCHES**.

**SEL-14 — Stop and Delete.** The Stop command halts the selected units'
current order immediately (they become idle; a villager keeps what it
carries). Delete destroys a selected own unit or building deliberately
(clients may gate it behind a confirmation setting).
*Source:* GAP 2.7, 2.8; wiki, Unit (Safe Delete option); wiki, Hotkey
(fetched 2026-10-21: "Stop selected unit or building — G"; "Delete
one selected unit or building — Delete"; "Delete all selected units
or buildings — Shift + Delete"). · *Impl:* shipped in the 2026-10-21/22
night run — `Command::Stop` (clears the order queue, the task and any
combat state; the carry is kept), `Command::DeleteEntity` (kills
through the ordinary death path: population frees the same tick, a
deleted sheep leaves its carcass, no killer is credited),
`Command::DeleteBuilding` (BLD-02's refund split lives there); WASM
bindings, the lockstep vocabulary (`stop` / `delete` / `deleteb`),
panel buttons, and the Delete key (plain = one selected unit or the
selected own building; Shift = all selected; the panel button is the
all form). One recorded divergence, on the KEY only: the reference
binds Stop to G, which here is the Auto Scout toggle (SEL-17,
Claudio's binding) — Stop is a panel button; the command set itself
matches. Stop is units-only here; in the reference it also halts a
building's queue, which here is the queue cancel (TEC-05). ·
*Status:* **MATCHES**.

**SEL-15 — Building selection is separate from unit selection.** Selecting
a building replaces the unit selection (and vice versa); the command panel
then shows that building's queue, technologies, rally and garrison
controls (INF-06).
*Source:* GAP 11.6. · *Impl:* shipped as client state (`selectedBuilding`
kept apart from the unit Set, TC clickable). Panel content grows with
M6 systems. · *Status:* **MATCHES** (mechanism); content partial.

**SEL-16 — Minimap orders.** On the minimap, left-click moves the camera;
right-click issues the smart order (SEL-11) at the corresponding world
point for the current selection.
*Source:* GAP 11.1. · *Impl:* shipped (M4) — `minimap.js` geometry
converts both directions; left-click/drag moves the camera, right-click
issues the smart order (SEL-11, via the same `smartOrderAt` the main
view uses — including rally-setting with a building selected, and the
Shift-queued form). · *Status:* **MATCHES**.

**SEL-17 — Auto-Explore (Auto Scout).** Any Scout Cavalry can be
toggled into Auto Scout: it then rides the same scouting pattern
the AI uses, exploring on its own, until the player issues it any
manual order (which takes priority and ends the mode) or toggles
the mode off (it stops where it stands). It never initiates
attacks on its own (the Scout's stance is Stand Ground in the Dark
Age, CMB-09). DE added a dedicated panel button on the scout's
command panel and, in current builds, a remappable Autoscout
hotkey (its documented default letter is **UNVERIFIED** from
public sources); Skirmish II binds the toggle to **G** by product
decision, in the units context only, after every existing G
binding (the armed villager eco-page alias and Ctrl+G go-to) has
resolved.
*Source:* Age of Empires official site, Update 35584 spotlight
("Auto Scouting … only available for your starting Scout unit(s),
not for trained Scouts … issuing a manual command will take
priority"); AoE wiki (Scout unit): the feature arrived in update
36202 restricted to the start-spawned scouting unit, and **since
update 111772 every scout unit has the option**; Update 169123
notes ("Normalized the Stop and Autoscout hotkeys behavior on
scouts") confirm a dedicated Autoscout hotkey exists in current
DE. Study nº 2 (video evidence) shows the dedicated panel button
and the scout riding the fog edge alone. · *Impl:* shipped
2026-10-20 — `Command::SetAutoExplore` + `push_auto_explore` ABI.
Eligibility shipped starting-scout-only (derived from spawn
order), matching DE 2020–2023, and was widened the same day on
Claudio's ruling ("tem que ser como no original") to **every
living Scout Cavalry owned by a player** — a kind+owner gate in
`can_auto_explore`, with a per-entity client mirror
(`entity_can_auto_explore`); the old spawn-order accessors
(`is_starting_scout`, `starting_scout_of`, the `starting_scout`
ABI) were removed. Each scout carries its own flag and target
and explores independently. The walker is a pure function of
hashed state: nearest unexplored cell of the owner's fog grid
(squared cell distance, ties to the lowest linear cell index),
existing A*/steering, re-pick on arrival or at the fog cadence
(15 ticks) when the target was explored meanwhile; any
Move/Attack/AttackBuilding/Gather/queued order cancels the mode
in the shared `apply_*` paths. Its state joins the hash only
while the mode is on (the Task::Repair pattern), so untouched
matches hash byte-identically to before. Client: an icon-only
toggle button with the G badge on the Scout Cavalry's command
panel (shown when any selected scout is eligible, pressed state
mirrors the sim flag) + the G key in the units context; the
order flows through the lockstep vocabulary (`auto_explore`).
· *Status:* **MATCHES** (eligibility — all scouts, per current
DE update 111772; frontier exploration; manual-order priority;
toggle-off stop); DE's hotkey default **UNVERIFIED**, G is our
product binding (re-checked 2026-10-22: wiki, Hotkey carries no
Autoscout entry at all, wiki, Auto Scout names no key, and update
169123's official notes confirm the hotkey exists — 'Normalized
the "Stop" and "Autoscout" hotkeys behavior on scouts' — without
naming a default letter; no public source pins one).

---

## 5. Movement, pathfinding & collision

**MOV-01 — Speed is a per-unit stat.** Every unit kind has a base speed in
tiles/sec (MECHANICS-STUDY §4.1: Villager 0.8, Knight line 1.35, Scout line
1.2→1.55, …). Speed modifiers are percentage patches from technologies
(TEC-06), never per-unit code.
*Source:* MECHANICS-STUDY §4.1. · *Impl:* shipped — re-audited against
the code in the 2026-10-21/22 night run: the movement step consumes
`current_speed` = the owner's effective unit row (`units.rs` carries
the per-kind `speed` column; technology patches fold in at lookup —
Loom's +0.1 villager speed, the Scout line's Feudal 1.55), and the old
global survives only as an internal test constant of the steering
module, not on any runtime path. · *Status:* **MATCHES**.

**MOV-02 — Paths are grid A\* with dynamic obstacles.** Movement paths are
computed on the tile grid and recomputed when the destination or the
obstacle set changes (buildings placed/destroyed, trees felled). The
search is fully deterministic: integer costs, fixed neighbor order, total
tie-breaking.
*Source:* OPENAGE-RESEARCH §2.1 (the reference engine: per-unit A*; five
implementations over the project's life). · *Impl:* shipped — `grid.rs`
A* (octile heuristic, no corner cutting, (f, h, cell) heap order) + the
dynamic building layer. Portal/flow-field scaling is a profiling-driven
option, explicitly not adopted preemptively (OPENAGE-RESEARCH §2.1). ·
*Status:* **MATCHES**.

**MOV-03 — No pushing (reference behavior).** Units never displace each
other by force. In the reference engine a unit that bumps into another
stops and repaths around it; crowding is managed behaviorally, not
physically.
*Source:* Pottinger, "Coordinated Unit Movement"; DE pathfinding talk
(2025), both via OPENAGE-RESEARCH §2.2; closed research sk-04
(2026-11-16): Klingers (Engineering Director, Forgotten Empires),
Meeting C++ 2025 — "Units bump into others, stop and repath around. No
pushing allowed"; official Update 153015 (herdables DO displace
villagers, attenuated not removed; a villager trapped by units cannot
escape) and Update 81058 (collision → a correct re-path, never a
displacement). · *Impl:* shipped 2026-11-17 (MOV-03 package, two
phases). Steering no longer adds a displacement term: `contact_project`
(`steer.rs`) removes the component of a unit's own velocity that
points into a neighbour inside the pair's MOV-05 separation distance —
the unit stops at contact and slides on its tangential remainder, and
nobody is displaced; orderless units hold their ground (the M2 `shove`
is deleted). A bump pass (movement phase 2.25) counts an ordered
unit's near-zero-progress ticks against in-front neighbours; a full
window repaths the order around the blockers — first via a
continuous-space detour point beside the widest blocker, then a
cellular A* with the blockers' cells as dynamic obstacles
(`grid::find_path_avoiding_for`) — the detour's legs route with the
blockers' cells avoided too, since a leg through a blocker's cell
hands the traveller a waypoint inside its separation radius,
physically unreachable, and the bump cycle repeats it forever —
a failed repath parks the unit in a retrying wait, and a target
point itself occupied inside the arrival tolerance completes the
order instead. Two carve-outs ride inside: the herdable collision
system, in both its halves — sheep traffic displaces a villager
who is not under way (the press: the old `separation` half-overlap
against herdable neighbours only), and a sheep pressed by a unit
that IS under way yields out of its ground by the full separation
(the yield — herding; contact projection and the bump pass never
treat a sheep as an obstruction, since a sheep that could never
be herded would seal a one-cell chokepoint forever, contradicting
Update 81058's correct-path outcome — DE publishes no magnitude
for either half; the values are the pre-MOV-03 system's), and
units sharing one formation stamp do not collide at all (sk-04 §2;
`finalize_formations` stamps every member). Deer "pushing" stays the
AI-07 flee mechanism and foundation displacement stays the placement
rule — separate mechanisms, untouched. Coincident-pair separation is
a separate package, explicitly out of scope. The bump window (30
ticks) and retry interval (60) are feel values: DE publishes no
numbers for them (the DE team's own thread concedes the choice is
open tuning), recorded as such in `steer.rs`, never as DE facts.
Pinned by `mov03_tests` (standing unit bit-identical while the
traveller repaths and arrives; head-on pair; the Update-153015 trap;
the sheep exception and its herding mirror; the formation pass-through) and
the re-choreographed MOV-05 approach-stop probes. · *Status:*
**MATCHES** (from DIFFERS — the documented divergence is closed;
OPENAGE-RESEARCH §4 flag 1 resolved).

**MOV-04 — Overlap is tolerated in combat and formations.** Perfect
non-overlap is impossible in a crowded RTS and the reference does not
attempt it: engaged melee units and formation members may overlap somewhat
while fighting or holding shape. In particular, a melee unit that is
attacking does not get pushed out of range by collision resolution.
*Source:* Pottinger via OPENAGE-RESEARCH §2.2; OPENAGE-RESEARCH §5.1 (the
M3 takeaway). · *Impl:* separation term is skipped for entities in the
engaged-attack state (M3 attack state machine); formation slots tolerate
overlap by construction. · *Status:* **MATCHES** (from MISSING — the
Status was stale, audited 2026-10-28 by the bot loop: the M3 combat
state machine shipped this rule — a melee attacker in range sets
`suppress_separation` for that tick in both attack steps
(`combat.rs`), the movement phase passes it to `steer::steer` and
exempts the unit from the idle shove (`lib.rs`), and the behaviour is
pinned at both levels (`steer.rs`
`separation_can_be_suppressed_for_an_engaged_attacker`; `sim/tests/
combat.rs` `separation_is_suppressed_while_a_melee_unit_attacks`).
The formation half has no instance yet — formations themselves are
MOV-07 (shipped 2026-11-04, see its note) — the same no-instance
pattern as CMB-15's garrison clause.)

**MOV-05 — Collision radius is unit data.** Units occupy a small circle
for steering purposes; the documented typical radius is ≈0.2 tiles
(Karambit Warrior 0.15 is the famous exception). Per-unit numbers are
documented by class in the Jineapple Infosheet legend and the
update-81058 patch notes (see the Impl note).
*Source:* MECHANICS-STUDY §4.2; the central DE data package
(2026-11-16) and the Jineapple Infosheet legend's collision lines
(extracted 2026-11-16 with Claudio's approval). · *Impl:* the
structure shipped (re-audited 2026-10-21/22): the snapshot carries a
per-kind `radius` and the separation distance in `steer.rs` is
r₁ + r₂. The VALUES converged 2026-11-16 (MOV-05 package): foot
units 0.8 wu = 0.20 tiles (Villager, Militia, Man-at-Arms, Archer,
Spearman, Skirmisher — package + legend foot line; the Monk rides
the same line, which names the Missionary; the King and the Petard
— this table's INFANTRY row — take it too), cavalry and the Trade
Cart 1.0 wu = 0.25 tiles (unchanged, now documented), rams 1.8 wu =
0.45 and the other siege rows 2.0 wu = 0.5 (legend lines), war
ships and the Transport Ship 2.0 wu = 0.5 (package; update 81058's
from-values pin the ship default at 0.5, carving out only the
Fishing Ship, 1.6 wu = 0.4, and the Trade Cog, 1.2 wu = 0.3).
Carried openly as adopted, outside the DE sources' scope: the Gaia
animals (Sheep/Deer/Wolf 1.0, Boar 1.2), the Relic (0.5) and the
Town Center building row (3.6). Recorded for kinds that do not
exist yet: Karambit Warrior 0.15, War Elephant 0.25, Bombard
Cannon / Trebuchet 0.5 (legend siege line), Cannon Galleon 0.5.
Pinned in `sim/src/mov05_tests.rs` (table assertions for every kind
plus pair-settle probes per family — a pair rests at exactly the
sum of its radii: villagers 131 072 → 104 858 bits, rams
157 286 → 235 930, galleys 209 716 → 262 144, knights unchanged
at 131 072). The golden hash does NOT move: the golden scenario
issues no commands, so separation never engages and no reach or
hit test is measured — the stream stays `f89f443f9bd8a7fc`, and
the pair-settle probes carry the before/after attribution
instead. · *Status:* **MATCHES** (values converged on the
documented table; the adopted residue above is named, not
hidden).

**MOV-06 — Groups travel at their slowest member's speed.** Units sharing
a move order form a temporary group: the group advances no faster than
its slowest member, so the army arrives together instead of stringing out
by speed.
*Source:* GAP 1.10; Pottinger (groups have shared state: destination,
arrival). · *Impl:* at order issue, stamp the order with a group id and a
speed cap = min over members; steering clamps to the cap. Requires the
order queue (SEL-12) data model. · *Status:* **MATCHES** (shipped
2026-11-04, MOV-06 package: the client issues a group order as one
command per selected unit in one synchronous click handler (one
lockstep turn online), so the sim reconstructs the group at order
issue from the application batch itself — same owner, same move
kind (plain Move, or an AttackMove's issued leg), destinations
linking within the client's own group-offset spread (offsets are
clamped to 6 world units, so members' destinations are never
more than 12 apart; `GROUP_LINK_DIST`). `apply_move` /
`apply_attack_move` record each issued order into the tick's
grouping session (the command drain, and the queue advance for
Shift-queued groups — the SEL-12 data model this note required);
at session end each group of 2+ earns the next group id and
stamps its members' `MoveOrder`s with the cap = min over
members' speeds at issue, and the movement phase clamps a
stamped order's steering speed to the cap. Scope, deliberately
minimal: Patrol (a standing loop whose legs are re-issued
internally forever), Gather and the other per-target work
orders are not move orders and are not grouped; an attack-move's
resumed legs after a fight are internal walks and are not
grouped either (the group has broken up fighting). The stamp is
fixed at issue — a member dying or leaving does not recompute
the survivors' cap — and it ends with the order: arrival clears
it and every replacement order is built fresh unstamped, so no
unit slows forever. Hash discipline: the stamp is written only
while it stands, behind marker 0xC2, and only on members the
cap actually clamps — the slowest member(s) travel unstamped
and an equal-speed group stamps nobody — so single-unit orders
and every default stream stay byte-identical (the golden hash
does not move; the determinism suite pins it). Save v13 carries
the stamp and the group-id allocator. Pinned by
`sim/src/group_speed_tests.rs` (16 tests: stamp + cruise clamp,
together-arrival with its formation-offset tolerance stated,
solo/equal-speed/separate-batch/other-owner non-groups,
client-offset destinations, queued groups, attack-move legs,
the same-batch reissue leaving the group, death keeping the
issue-time stamp, cap release on replacement and on arrival,
save round-trip, replay twins) and `sim/tests/group_speed.rs`
(4 tests on the standard opening: Scout clamped to the
Villager, solo-vs-grouped distance, release after arrival,
save + twins)).

**MOV-07 — Formations assign slots by class layer.** A group ordered in
formation (Line, Box, Staggered, Flank) receives destination slots:
melee units in the front layers, ranged and siege behind, monks/siege at
the center-back of a box. Units path to their own slot and hold the shape
on arrival.
*Source:* GAP 2.10; wiki, Unit formation / Battle Formations. · *Impl:*
slot assignment is a pure function of (group composition in id order,
formation kind, destination, facing) computed at order time — deterministic
and hash-safe since slots are just per-unit targets. · *Status:*
**MATCHES** (shipped 2026-11-04, MOV-07 package: the pure function is
`formation::assign_slots` (`sim/src/formation.rs`) — integer/fixed-point
math only, no floats, no RNG, facing quantized to the 8 directions of
MOV-09 from a constant table. Layers are keyed on the unit table
(`layer_of`): 0 melee front (range-0 military), 1 civilians, 2 ranged
(any row with range > 0), 3 siege and monks (tested before the range
rule — Mangonels and Scorpions carry ranges). Each layer starts a
fresh row, rows hold up to ⌈√n⌉ members centered on the anchor, row
depths are centered on the destination, spacing 2.0 world units.
Staggered shifts odd rows half a step to the facing's right; Box
reorders the back layer's tail cells center-first, so monks/siege
sit center-back; Flank splits the melee into left/right wings one
spacing ahead of the center block and degenerates to Line with no
melee. A single member's slot is the destination itself in every
formation. Order path, mirroring MOV-06's batch reconstruction: the
client sends one `FormationMove` command per member carrying the
SHARED destination and the formation tag; the sim collects them in
a formation session ending at the same two finalize moments (the
command drain, the queue advance) and re-aims each member's
ordinary `MoveOrder` at its slot. Slots are ordinary move targets,
so the state hash covers them through fields it already covers —
there is no new hashed state, and a match that never orders a
formation hashes byte-identically (the golden hash does not move;
the determinism suite pins it). A member is re-aimed only while
its live order still targets the issued destination (a superseded
order is untouched), and a slot that cannot be pathed falls back
to the shared destination, then to the standing order. Formation
groups also earn the MOV-06 treatment: a shared group id and the
slowest member's speed cap. Scope, deliberately minimal: plain
moves only — attack-move and patrol legs are not formation orders;
the client's formation choice is a standing setting (a minimal
four-button row in the command panel, in the existing style, with
en/pt-BR/es labels), and the client names a formation only on
orders for 2+ units, so a lone unit's order stays a plain move
byte-for-byte. Save v15 carries the two new codec tags (Command
48, QueuedOrder 11); no record layout changes. Pinned by
`sim/src/formation_tests.rs` (15 tests: layer classification,
line layering and centering, purity in id order, facing rotation,
box center-back monk, staggered half-step, flank wings, the
single-member destination, batch slot targets, arrival holding
shape, the lone-move identity, queued formation execution, plain
batches untouched, replay twins, save round-trip),
`sim/tests/formation.rs` (3 tests on the standard opening: the
group forms up with the Scout ahead, a lone formation move targets
the destination, the formed opening travel replays bit-
identically) and `web-preview/play/formation.test.mjs` (3 tests:
the four-formation vocabulary, the toggle discipline, formations
naming orders only for groups of 2+)).

**MOV-08 — Long moves collapse into column.** On moves longer than ~30
tiles, a formed group narrows into a file/column for travel and re-forms
near the destination.
*Source:* GAP 2.10. · *Impl:* a slot-layout switch keyed on order distance
in the same assignment function as MOV-07. · *Status:* **MATCHES**
(shipped 2026-11-04, MOV-08 package: the switch lives in
`formation` (`sim/src/formation.rs`) beside MOV-07's assignment —
`is_long_move` keys on the group's centroid-to-destination distance
against the documented ~30 tiles (120 world units at 4 per tile;
"longer than" is strict, so exactly 30 tiles stays formed), and
`assign_column_slots` lays the same (layer, id) placement order out
one-wide: a file along the facing, one spacing apart, melee at the
head, siege/monks at the tail. In `Sim::finalize_formations` a long
group's orders are routed through their column slots at two travel
anchors (`column_anchor_points`): the file assembles a geometry
margin ahead of the centroid and re-forms the same margin short of
the destination, and because both anchors' slots carry identical
offsets the long leg between them translates the file unchanged,
while the final leg spreads it back into the chosen formation —
each member's order target stays its MOV-07 formation slot, and
the column exists only in the order's waypoint trail
(`set_move_order_via` concatenates the A* legs), so there is no
new hashed state and no codec change (save stays v15). A member
whose column route cannot be pathed falls back to the direct slot
order, then to the shared destination, exactly as a short move
does; the MOV-06 group cap stamps the routed order as before.
The margin is 16 world units (4 tiles) at each end — no DE source
pins the re-form distance, so this is a flagged GEOMETRY constant
(the smallest margin giving the file a full formation-depth of
travel to spread back into shape), not a game value; no cost,
stat or balance number was touched. Scope, deliberately minimal:
formation moves only, like MOV-07 — plain MOV-06 group moves and
attack-move/patrol legs do not collapse. A stream that never
orders a long formation move hashes byte-identically to before
this package (the golden hash does not move; the determinism
suite pins it). Pinned by `sim/src/formation_tests.rs` (7 new
tests: the strict 30-tile threshold, the single file in layer
order at 2.0 spacing, the anchor geometry in two facings, the
routed waypoint trails through both column slots, travel that
arrives re-formed at the destination, replay twins, save
round-trip) and `sim/tests/formation.rs` (1 new test on the
standard opening: a 40+-cell group move routes the Scout and
villagers through their column slots while their targets stay
formation slots)).

**MOV-09 — Facing is one of 16 directions.** A unit has a facing
(16-way, 22.5° sectors); it attacks and is rendered in its facing —
the nearest of the 16 angles to its continuous heading; melee
engagement turns the unit toward its target. (The classic engine
stored 5 of 8 directions and mirrored 3 — the 1999 original's
economy, not DE's model; storage facts live in SPRITE-PIPELINE.md,
not a sim rule.)
*Source:* the AoE2 DE modding documentation (DE unit graphics
carry 16 directions — the graphic's declared angle count, Genie
Editor "Angle Count"; official-forum modding guidebook) and
SPRITE-PIPELINE §10.5 (DE itself uses 16 facings; the classic 8 is
OPENAGE-RESEARCH §2.4). · *Impl:* facing is *derived* from
velocity/target for rendering — presentation only: the WASM ABI
exposes no unit state to the client and no rule consumes facing (if
one ever does, store it as a hashed byte then). The sim's formation
OCTANTS table (`sim/src/formation.rs`) stays 8 — that is formation
slot *layout geometry*, a separate matter from sprite facing. The
derivation is ONE model, `web-preview/play/facing.js`: a per-unit
16-way facing (dir 0 = +X, increasing toward +Y, 22.5° sectors)
taken from the movement vector while the unit moves, from the work
target while it works (the gatherer faces its node), from the shot
while it shoots, and turned toward the melee target while it
fights (`foeTargetFor` in app.js, the nearest-foe twin of the
attack-pose inference, applied in the shared unit-action path and
the villager sheet path, and to the wolf's lunge and the standing
boar's bite); an idle unit keeps its last facing, and its corpse
inherits it (`corpseDir16`). Every facing consumer reads the
model: the directional sheets (re-rendered at 16 rows from the
same pipeline models), the villager sheets (the facing mapped
onto the loaded tier's rows by `sheetRowForDir16` — exact at the
16-row tier, paired at 8, doubled at 32; sheet rows are storage,
SPRITE-PIPELINE §10.5, not the facing model), the side-view
fallback's flip (`faceForDir16`), and the animals. Kinds drawn as
static vector figures (cavalry, siege, monk, king, ships, trade
units) have no facing-dependent rendering at all — that is art
state, not a facing model. Sim untouched; the golden hash does
not move. · *Status:* **MATCHES** (shipped 2026-11-16, MOV-09
package as adjusted by the sk-06 adjudication: `play/facing.js`
dir16 model + the melee turn in `unitActionFor`, `updateVilAnim`,
`dirWolfAct` and `dirAnimalAct` + the 16-row sheet re-render;
pinned by `web-preview/play/facing.test.mjs` — the 16 sector
centres and 11.25° boundaries, the 16-vector round-trip, the flip
table, the row mapping (16→16 identity, 16→8 pairs, 16→32
doubling) with its back-conversion, and the app.js wiring — and
by the sheet geometry in `web-preview/play/directional.test.mjs`).

**MOV-10 — Work and attack trigger on range, not exact arrival.** A unit
begins its task when it comes within the task's range of the target, even
if steering holds it slightly off the exact point (crowding). Movement
orders complete within a small reach tolerance.
*Source:* Skirmish II M2 lesson (distance-triggered transitions prevent
separation deadlocks — `lib.rs` work_tick comments). · *Impl:* shipped
pattern: GATHER_RANGE / DEPOSIT_RANGE / BUILD_RANGE distance checks +
WAYPOINT_REACH tolerance. The reference behaves equivalently (units work
from adjacent positions). · *Status:* **MATCHES**.

**MOV-11 — Movement domains are separate grids.** Land, water (and air,
unused here) path on separate passability grids; a unit only ever paths
inside its own domain. Crossing domains happens only by transport (GAR-10)
or at a Dock.
*Source:* OPENAGE-RESEARCH §2.1 (one grid per movement type); GAP 6.10. ·
*Impl:* shipped (Water W1, 2026-11-05) — the domain is a parameter, not
a fork: `Grid::is_blocked_for(Domain, …)` with one shared A*
(`find_path_for` / `find_path_through_for` / `nearest_free_cell_for`);
Land is blocked by deep water, Water by land, and shallows are admitted
by both (MAP-08 as amended). The A*'s gate/corner/cliff special cases
are land-domain only. The grid half landed bit-identical on the golden
hash; every existing mover is a land kind, so the water domain's first
movers are W2's ships, and the transport crossing (GAR-09/GAR-10) is
W4. · *Status:* **MATCHES**.

**MOV-12 — Pathing failure means hold position.** If no path exists to an
order's target, the unit stays where it is (its work state retries on later
ticks where the task model defines a retry, e.g. returning to deposit).
A failed path never teleports, never partially applies.
*Source:* Skirmish II M1/M2 behavior, matching the reference's observable
behavior. · *Impl:* shipped — `set_move_order` clears the order on A*
failure; work states re-issue. · *Status:* **MATCHES**.

---

## 6. Economy & drop-off

**ECO-01 — Four resources, one stockpile per player.** Food, wood, gold,
and stone are integer stockpiles. A cost is deducted atomically when the
order is accepted; an unaffordable order is rejected whole — never
partially paid.
*Source:* GAP 3.1. · *Impl:* `stockpile` in `Sim`, hashed; costs checked in
command application and in `validate_build`. Today single-player: the
stockpile becomes per-player with MAP-12 ownership. · *Status:* **MATCHES**.

**ECO-02 — Gather rates are data per source.** Each resource source has a
base gather rate (MECHANICS-STUDY §6.1: wood 0.388, forage 0.310, gold
0.380, stone 0.359, farming 0.316–0.320 — exactly 0.4/s for 7+ farmers on
one farm line, see ECO-14 — shore fish 0.426, hunt 0.408, herdable 0.330,
fishing ship 0.280/0.487 per second). Technology patches scale rates
(TEC-06); nothing about rates lives in code.
*Source:* MECHANICS-STUDY §6.1 (aoe2.net overlay rates, cross-checked). ·
*Impl:* shipped — `econ.rs` stores the rates as pre-rounded fixed-point
per-tick constants; the sim *is* the cross-check (59/59 tests). The
first rate patches shipped 2026-10-22 (TEC-06): Double-Bit Axe scales
the wood rate ×120/100, Gold Mining the gold rate ×115/100 and Stone
Mining the stone rate ×115/100 (wiki pages, fetched that run),
applied at the gather lookup from the gatherer's owner's researched
set (`tech::patched_gather_rate`); the integration tests measure the
exact node drain before and after (426→511, 415→477, 393→451
bits/tick). ·
*Status:* **MATCHES** (land rates; fishing/hunt rates land with their
systems).

**ECO-03 — Carry capacity 10 (hunted meat 35).** A villager carries at
most 10 resources at once before returning to deposit — except food from
hunted animals, of which they carry 35. Carry technologies raise the cap
(Wheelbarrow → 13, Hand Cart → 20) alongside their speed effects.
*Source:* MECHANICS-STUDY §2.4, §6.2 (hunt exception + Wheelbarrow +25% /
Hand Cart +50% capacity figures); wiki, Technology (Age of Empires II)
and Wheelbarrow (Age of Empires II) (fetched 2026-10-22: Wheelbarrow —
Feudal Age, Town Center, 175 food / 50 wood, 75 s; carry table 10 → 13
ordinary, 35 → 44 hunted meat; speed +10%; Hand Cart is a Castle Age
technology, 300 food / 200 wood, 55 s). Verification sweep
2026-10-22: wiki, Villager (Age of Empires II) — the gathering-rates
table pins the base carry **per source**: 10 for fish, herdables,
farms, forage, trees (wood), gold mines, oysters and stone mines;
**35 for huntables** — no other base exception exists. The same
sweep pins Hand Cart's exact outcome from the carry-capacity
comparison tables in wiki, Wheelbarrow and Hand Cart: generic
villager 10 → 13 → **20**, hunter 35 → 44 → **66**. The documented
integer is 20, not 13 × 1.5 = 19.5 — "+50%" is the technology's
label; the tables give the result. · *Impl:* `CARRY_CAPACITY` per
task source; the 35 case keys off the node kind (hunt carcass), not a
villager state. Wheelbarrow shipped in the 2026-10-21/22 night run —
carry 10 → 13 / hunt 35 → 44 via `NodeKind::carry_cap_for`, and the
speed +10% as TEC-06's first *percentage* patch (the layered row ×
11/10 in `stats_for`). Hand Cart shipped 2026-10-22 (Castle P1):
`NodeKind::carry_cap_tiered(wheelbarrow, hand_cart)` — the Hand Cart
tier wins over Wheelbarrow's — at the pinned integers 20 / 66
above, plus the second +10% speed layer in `stats_for`, the
× 11/10 patch applied again over the Wheelbarrow layer. Both the
chain (Hand Cart Locked until Wheelbarrow stands) and a working
villager filling past 13 are pinned in `sim/tests/castle_age.rs`.
· *Status:* **MATCHES**.)

**ECO-04 — The gather loop.** Gather until the carry is full or the node
empties, travel to a drop-off, deposit instantly, return to the node, and
repeat — forever, until re-tasked. If the node empties mid-work, the
villager first hauls what it carries home, then applies ECO-09.
*Source:* GAP 3.2. · *Impl:* shipped — the ToNode → Gathering → Returning
phase machine in `lib.rs`. · *Status:* **MATCHES** (single-node version;
see ECO-09).

**ECO-05 — Deposit is instant on arrival.** Resources are credited the
tick the villager comes within deposit range of a valid drop-off building
(ECO-06). There is no deposit duration and no partial deposit.
*Source:* GAP 3.2. · *Impl:* shipped (`DEPOSIT_RANGE` check in the
Returning phase; since M6 measured to the Town Center's center or to a
camp's footprint edge — a camp's center is unreachable inside its own
solid footprint). · *Status:* **MATCHES**.

**ECO-06 — Drop-off buildings are resource-specific.** The Town Center
accepts all four resources. The Mill accepts food; the Lumber Camp wood;
the Mining Camp gold and stone; the Dock accepts a Fishing Ship's food. A
gatherer returns to the nearest valid drop-off *for the resource it is
carrying* (nearest by travel distance). Building a closer camp is the
core economy optimization of the game.
*Source:* GAP 3.2; MECHANICS-STUDY §5. · *Impl:* shipped (M6) — the
accepts relation is per-kind data on the building table; the Returning
phase re-resolves the nearest valid drop-off for the carried resource
every tick (the Town Center included in the same comparison), so a
camp completing mid-haul reroutes the trip. "Nearest" is straight-line
distance, not path distance — a recorded simplification. The Dock
clause awaits water (MAP-08). · *Status:* **MATCHES**.

**ECO-07 — Force drop-off.** The player can order carrying villagers to
deposit immediately (at their nearest valid drop-off); afterwards they
resume the task they were on.
*Source:* GAP 3.13. · *Impl:* shipped (M6) — the `ForceDeposit`
command flips a carrying worker's phase to Returning; the resume
marker is the kept gather assignment (or construction site), which
the deposit step resumes on its own. A builder who finishes a camp
also deposits its carried load there on the spot when the camp
accepts it (OPENING-SPEC §2.4). · *Status:* **MATCHES**.

**ECO-08 — Depletion frees the world.** A node at zero is removed: trees
stop blocking (MAP-04), berry bushes/mines/farms disappear, carcasses
vanish. A farm building's record retires with its node, freeing the plot.
*Source:* GAP 3.3. · *Impl:* shipped for nodes and farms (`source_node`
cleanup in `lib.rs`); tree un-blocking joins MAP-04. · *Status:*
**MATCHES** (land nodes).

**ECO-09 — Gatherers retarget to a same-type neighbor.** When a
gatherer's node depletes and it carries nothing (or after depositing,
ECO-04), it seeks the nearest node of the *same resource* within a short
search radius instead of going idle. (The exact radius is UNVERIFIED in
public sources; it is a tuned constant, documented in the data table.)
*Source:* GAP 3.2 end; DE Villager behavior. · *Impl:* shipped (M4) — a
bounded radial search over the node set in id order at depletion time
(deterministic; nearest wins, ties to the lowest id). The search is
centered on the *depleted node* and matches on the node's **resource**
(carcasses included — they are Food nodes like any other; the retarget
only ever happens empty-handed or right after a deposit, so the hunt
carry cap can never leak into a half-filled load). Radius:
`econ::RETARGET_RADIUS` = 12 world units (3 cells) — the tuned constant,
UNVERIFIED as above. Discovery points: the gather step noticing the
depletion, the trip home (deposit resolves it — ECO-04's case), and the
walk to a node that died en route. · *Status:* **MATCHES**.

**ECO-10 — Node amounts.** Tree 100, Berry Bush 125, Gold Mine 800, Stone
Mine 350 (MECHANICS-STUDY §6.3, full table there).
*Source:* MECHANICS-STUDY §6.3. · *Impl:* shipped — `econ::node_amount`;
the initial layout uses the same table. · *Status:* **MATCHES**.

**ECO-11 — Hunting turns animals into carcass nodes.** Killing a huntable
animal converts it into a carcass holding its food value (Sheep 100,
Cow 150, Deer 140, Boar 340, and the full animal table in MECHANICS-STUDY
§3.10/§6.3). Villagers gather from the carcass at the hunt rate and carry
35 per trip (ECO-03). Animal combat behavior is AI-07.
*Source:* GAP 3.4; wiki, Hunt / Early Economy. · *Impl:* shipped (M3) —
animals are entities with an HP field; on death a land animal spawns a
carcass node keyed to its position (Sheep 100, Deer 140, Boar 340 from
the study table; the Cow has no instance — no cow exists). · *Status:*
**MATCHES**.

**ECO-12 — Carcasses decay.** Food in an unworked carcass is lost
continuously — approximately 0.25 food per second (e.g. a Sheep worked
slowly loses ≈17 food over one villager's two round trips). This is why
the reference play pattern kills and works one animal at a time.
(Exact rate UNVERIFIED from a primary source; the figure is implied by
published worked examples — treat as a tuned constant pending a better
source.)
*Source:* wiki, Early Economy (decay stated explicitly); StrategyWiki
tactics (worked examples implying ≈0.25/s). · *Impl:* shipped (M3) —
carcasses are the only nodes with a per-tick amount decrease
(fixed-point decrement in the node phase); the rates are pinned per
carcass family by tests: herdable carcasses exactly 0.25/s (273
bits/tick), hunt carcasses 0.40/s (437 bits/tick, MECHANICS-STUDY
§6.3). · *Status:* **MATCHES**.

**ECO-13 — Herdables are captured, not gathered alive.** Sheep and similar
animals become units of the player whose unit comes near them (AI-06);
the owner moves them like units and kills them with villagers to create
carcasses (ECO-11), worked at the shepherd rate 0.330/s.
*Source:* wiki, Sheep / Herdable animal; MECHANICS-STUDY §6.1. · *Impl:*
shipped (M3) — ownership transfers by proximity in the combat phase's
capture step; killing is an ordinary attack order against an own
animal, and the killer auto-harvests the carcass (worked at the
0.330/s shepherd rate for herd carcasses). Extended 2026-10-20 to the
full AI-06 rule (majority conversion for wild sheep, steal of an
unguarded owned sheep, Gaia wander; client owner-colour band and
information selection for animals that are not yours). · *Status:*
**MATCHES**.

**ECO-14 — Farms.** A Farm is a 3×3 building holding 175 food. Only one
villager works a farm; the farm's own inherent work rate (0.4 food/s)
caps how fast it can be harvested no matter who works it. Farm-food
technologies (Horse Collar +75, Heavy Plow +125, Crop Rotation +175)
raise the amount in full for farms built after the research completes,
and — since DE update 169123 — **proportionally for farms already
standing**: a standing farm gains the bonus × (proportion of its food
remaining)² (an untouched farm gains the whole bonus; a half-eaten
farm gains 25% of it — Horse Collar +19, Heavy Plow +32, Crop
Rotation +44 at 50% remaining; the articles' examples all round the
result up, but no rounding rule is stated). A depleted
farm's plot is reusable immediately. The Mill keeps a paid reseed queue
and (DE) an auto-reseed toggle.
*Source:* MECHANICS-STUDY §6.4 (amounts/timing pinned); GAP 3.9.
Amended 2026-10-22 (verification sweep; the never-retroactive rule
this entry previously stated was correct only before update 169123):
official patch notes, Update 169123 (2026-02-17), Balance Changes →
General — "Existing Farms (and Pastures) are now proportionally
affected by Farm upgrades."; wiki, Horse Collar / Heavy Plow /
Crop Rotation (Age of Empires II), each stating verbatim that "Farms
built before [the technology] are affected proportionally when the
technology is researched, calculated using the square of the
proportion of remaining food", with a per-article changelog line
crediting update 169123. Costs/times (wiki, Technology): Horse
Collar 75 food / 75 wood, 20 s, Mill, Feudal Age; Heavy Plow
125 / 125, 40 s; Crop Rotation 250 / 250, 70 s. The
under-construction case is not addressed by the current articles
(the pre-169123 wording covered it; it is not carried forward here).
· *Impl:*
amount is stamped onto the node at farm creation from the owner's current
tech state (a stored value, not a live lookup); when a farm technology
completes, the proportional top-up above must be applied to the
owner's standing farms from their stored amounts. Work-rate cap
clamps the gather rate in the
farm case. Today: farm exists with 175 food and the retire-on-deplete
flow; footprint is 3×3 cells (BLD-12 note) — Claudio's decision of
2026-10-22, adopting the DE-documented 3×3 over the earlier 2×2
specification. Horse Collar shipped
2026-10-22: farms raised by an owner holding the tech are stamped
250 at creation, and the completion sweep tops up the owner's
standing farms by 75 × (remaining ⁄ 175)², rounded up to whole
food — the articles' examples all round the result up (+19 at
half) though no rounding rule is stated; the inference flagged
above is followed in the sim. Completed 2026-10-31 (wave-1
leftovers, Package F): the work-rate cap now clamps the farm
gather case (437 bits/tick ≈ 0.4 food/s; the base farm rate
sits below it today, so the clamp binds only a future raise);
Heavy Plow (tag 29, Mill, Castle Age, 125/125, 40 s, chained
from Horse Collar) and Crop Rotation (tag 30, Mill, Imperial
Age, 250/250, 70 s, from Heavy Plow) ship, with the top-up
generalized: every farm node stores its own stamped full
(175 + the chain bonuses its owner held at completion, grown
by each top-up it gains) and each farm tech tops standing
farms up by bonus × (remaining ⁄ own full)² rounded up —
reproducing the articles' totals end to end (250 ⁄ 375 ⁄ 550)
and the half-farm examples at every rung (+19 ⁄ +32 ⁄ +44);
Heavy Plow also gives +1 farm-food carry (the Heavy Plow
article's "Villagers carry +1 food", read as the farm
harvest). The Mill reseed desk ships: a paid queue at 60 wood
per reseed, paid in advance (no queue cap — none is stated in
the pinned sources), right-click refunds one, and an
auto-reseed toggle that charges the 60 wood at depletion; a
depleted farm with a reseed to spend returns to a foundation
on the same plot instead of retiring, its farmer reassigned
to build it, and the fresh node is stamped on completion as
any new farm's. · *Status:* **MATCHES**.

**ECO-15 — Fishing.** Villagers gather shore fish at 0.43/s. Fishing
Ships gather from fish spots (0.24/s shore, 0.42/s deep-sea, carry 15)
and deposit at a Dock only (ECO-06). Fish Traps are floating
farm-analogs built by Fishing Ships on water (715 food).
*Source:* MECHANICS-STUDY §6.1; GAP 3.8. · *Impl:* shipped (Water
W2a, 2026-11-05) — the rates above are the post-update-169123
values (wiki, Fishing Ship, Collection rate, fetched 2026-11-05);
the study's 0.280/0.487 ship rates and the 0.426 villager figure
are superseded (0.426 rounds to the wiki Villager table's 0.43).
The Fishing Ship (EntityKind tag 23) trains at the Dock for
75 wood / 40 s, works fish nodes through the standing gather
phase machine on the water domain (rates keyed per (node,
gatherer) — `NodeKind::gather_rate_for`), deposits at a Dock
only, and shelters in the Dock (capacity 5, age-keyed arrows
0/3/4/5 with +0/2/3/4 vs Ships). Mapgen stocks each pond with
shore fish (200 food, on shallows) and deep fish (250 food),
mirror-symmetrically, up to 4 + 4 per pond — the per-pond counts
are a named implementation constant (no DE Arabia fish layout
exists in the sources). Fishing Lines (50 F / 100 W, Feudal) and
Gillnets (150 F / 200 W, Castle) each give ships +10% gather
rate and +5 carry, stacking multiplicatively. The Fish Trap
clause landed as W2b's extension (2026-11-05): the Fish Trap
(BuildingKind tag 24) is built by a Fishing Ship — the first
non-villager builder — for 100 wood / 40 s on a single
water-side cell (Feudal Age), completes into a 715-food node
(NodeKind tag 9) its builder starts working at 0.35/s (the
fishing pair patching the trap's rate too: 383 → 421 → 463
bits), takes exactly one own ship as its worker (the Farm's
one-worker rule on water), and replants through the Dock's
trap-reseed desk — the ECO-14 desk's mirror at 100 wood (paid
queue at a completed Dock, then the auto toggle's on-the-spot
charge; a depleted trap with neither retires). The ship-only
build path is the plan's pin: DE's villager assist beside a
reachable shore is a recorded follow-up, not this slice. The
trap's HP/armor (480, 0/0) are ADOPTED at the Farm's row —
UNVERIFIED in the dossier's sources, recorded as such in
`build::FISH_TRAP_HP`. Pinned by `sim/src/water_w2a_tests.rs`
and `sim/src/water_w2b_tests.rs`. · *Status:* **MATCHES**.

**ECO-16 — Relics trickle gold.** A relic garrisoned in a Monastery
generates 0.5 gold per second (30/min) for its owner, continuously, until
removed. (At that rate a monk bought for one relic pays back its 100 gold
in 200 s.)
*Source:* wiki, Relic (Age of Empires II). · *Impl:* shipped (Castle
P5d, 2026-11-02): a per-tick fixed-point accumulator on the Monastery
building record — each tick adds count × 30 gold × 65536 ÷ 3600 to the
owner's stockpile with the remainder kept on the record
(`Building::relic_gold_remainder`, the GAR-04 pattern), so any whole
minute pays exactly 30 gold per relic with no drift, and a Monastery
holding no relics accrues and writes nothing (`Sim::relic_tick`, step
4.7). Removing the relic (MNK-09 retrieve, or the Monastery's
destruction) stops the trickle with the record. · *Status:*
**MATCHES**.

**ECO-17 — Starting stockpile.** A standard match starts at 200 food /
200 wood / 100 gold / 200 stone, with the starting unit package specified
in [`OPENING-SPEC.md`](OPENING-SPEC.md).
*Source:* MECHANICS-STUDY §9.5; GAP 3.1. · *Impl:* shipped constants in
`Sim::new`. · *Status:* **MATCHES**.

---

## 7. Buildings & placement

**BLD-01 — Placement is validated atomically.** A build order is accepted
only if the whole footprint is inside the map, on allowed terrain,
unobstructed (no building overlap, no live node, no static wall), and at
least one adjacent ring cell is reachable by a builder. A rejected order
changes nothing and charges nothing.
*Amendment 2026-11-15 (Claudio's authorization — the documented DE
rule):* every footprint cell must also be **explored by the placing
player** — buildings cannot be placed on unexplored terrain, while
explored-but-currently-fogged cells stay legal. The check is per-cell,
so a dragged wall line founds its explored segments and skips the
unexplored ones (the occupied-tile skip's behaviour), charging only
for the segments that stand.
*Source:* GAP 4.1; Skirmish II M2.5 spec (the reference validates the same
way observably). · *Impl:* shipped — `validate_build` in `build.rs`,
called from `push_build` (the ABI returns its verdict) and re-checked in
`apply_command`; ordering onto an incomplete same-kind building resumes
it instead of double-charging. Since M6 the same function also
evaluates the availability gates (BLD-15). The 2026-11-15 amendment is
enforced in `validate_build`'s footprint loop (and in the gate span
and Fish Trap branches) via `cell_explored_by`; pinned by
`sim/tests/unexplored_placement.rs`. · *Status:* **MATCHES**.

**BLD-02 — Cost is paid at placement; foundation cancel refunds fully.**
Laying a foundation deducts the full cost immediately. Cancelling a
foundation before completion refunds 100%; a completed building deleted
later refunds nothing (SEL-14).
*Source:* GAP 4.1. · *Impl:* payment shipped (M5/M6); the removal path
landed with SEL-14 in the 2026-10-21/22 night run —
`Command::DeleteBuilding` on a foundation refunds the full wood cost
to its owner's stockpile before removal; on a completed building it
refunds nothing, and the building's live effects (House population
support) end with it. · *Status:* **MATCHES**.

**BLD-03 — Construction needs a builder present.** A foundation makes
progress only while at least one assigned villager is in work range of
the site. The building is completely non-functional (no production, no
garrison, no support, no LoS, no attack) until progress reaches 100%.
*Source:* GAP 4.18. · *Impl:* shipped — builders in the Building phase
advance `progress_ticks`; completion flips `complete` and applies the
building's live effects (houses raise the cap the tick they finish). ·
*Status:* **MATCHES**.

**BLD-04 — Multiple builders: diminishing returns.** With *n* builders,
total construction time is 3T/(n+2) of the solo time T — i.e. the combined
build rate scales as (n+2)/3, not n. (2 builders: 0.75×T — the 25 s House
takes ≈19 s; 4 builders: 0.5×T.)
*Source:* AoK Heaven, "Benefits of Multiple Builders" (worked derivation
and measurements); consistent with published opening timings. · *Impl:*
the Building phase computes the tick increment from the count of builders
in range as an (n+2)/3-scaled fixed-point rate. **Implemented
2026-10-16 (main `599132f`)**: progress accrues in thirds of a tick —
n builders add exactly (n+2) thirds per tick (`build::build_rate_thirds`),
so 2 builders finish the 25 s House in 1125 work-ticks (18.75 s) and solo
timing is unchanged. · *Status:* **MATCHES**.

**BLD-05 — A building's HP grows with construction.** A building under
construction has HP proportional to its progress; it reaches full HP
exactly at completion. Foundations can be attacked and destroyed (CMB-15)
and can never be converted (MNK-08). (The exact starting fraction is
UNVERIFIED; proportional growth is the documented behavior.)
*Source:* GAP 4.19. · *Impl:* shipped in the 2026-10-21/22 night
run — `build::construction_hp_ceiling` puts standing HP on the
proportional line, from 1 HP at placement to the building's
current-age max HP exactly at completion (integer bits: 1 +
(max − 1) × progress / total); a construction tick lifts HP by
the ceiling's delta only, so damage taken mid-build persists
through completion, and repair still cannot pass the ceiling.
The line's intercept is this entry's own open point — the exact
starting fraction stays UNVERIFIED (above); 1 HP is the
proportional line's floor. Tests:
`construction::foundation_hp_grows_with_construction_bld05`,
`melee_building::foundation_damage_persists_through_completion_bld05`.
· *Status:* **MATCHES**.

**BLD-06 — Footprints are data.** Every building kind has a footprint in
tiles (TC 4×4, House 2×2, Farm 3×3, Tower 1×1, Castle 4×4,
MECHANICS-STUDY §5). The footprint blocks pathing (except farms, BLD-12)
and defines placement validity (BLD-01).
*Source:* MECHANICS-STUDY §5; the Age of Empires wiki's *Building*
comparative table ("Sz" column) and the AoE2DE UGC Guide's data
attributes (Unit Size X/Y, Obstruction Type 78, Blockage Class 79)
— sk-07 (2026-11-17). · *Impl:* ONE rectangular table:
`BuildingKind::footprint()` returns `{ w, h, blocks, placement }`
per kind, and every footprint reader — placement validity, the
blocking grid, combat/garrison/monk geometry, build ranges, the
client — reads it (landed 2026-11-17). All 27 values already
matched DE (the study verified 25/25 square kinds; the tower
line's Guard Tower/Keep rows are 1×1, BLD-18); the change is the
form: the gates are a 4×1 row of the table instead of a scalar
that read 1 plus hand-written span code, the rectangle geometry
(`rect_cells` / `rect_ring_cells` / per-axis half extents) is
generic, and the client deleted its own BUILD_SIZE copy — it
reads the same table through the `kind_footprints()` export and
the (w, h) pair `buildings()` now carries. The Farm moved from
2×2 to the reference's 3×3 on 2026-10-22 (Claudio's decision,
ECO-14); the Castle-Age set's footprints completed on 2026-10-30
(Castle P4a): the Siege Workshop takes its documented 4×4 (the
study §5 row is explicit — not the 3×3 a first pass might
guess), the Castle set's last 4×4. The build ranges ride the
table too (a row column where a kind departs from its footprint
class: the Market's documented 15.5 against the 4×4 class's
15.0; the Monument's 10.0 fall-through kept, its 4×4 ADOPTED —
no DE source, sk-07 §d.2, Claudio's call pending). One
divergence remains, recorded as Claudio's decision in
sk-07 §d: the TC is an entity rather than a placed building
— its 4×4 is now declared ONCE (`TC_FOOTPRINT`, from which the
kind row, both placement reserves and every TC geometry reader
derive) and is placement-reserved, but per BLD-16 it stays
passable to units instead of blocking pathing; whether that is
a declared exception or a divergence is decision §d.1, still
open. (The former second divergence is closed: sk-07's step 4
landed 2026-11-20 — `validate_build`'s standing-overlap check
now reads the standing building's true footprint rectangle
(`footprint_dims()`, orientation-aware for gates) instead of
its across edge on both axes, so a foundation can no longer be
placed over an open gate's span; §d.3 resolved by the standing
DE-fidelity rule. Pinned by
`gates::open_gate_span_is_reserved_against_new_placement`.) ·
*Status:* **DIFFERS**.

**BLD-07 — Repair.** Villagers repair damaged buildings, ships, and siege.
Restoring a building from 1 HP to full costs 50% of its original build
cost, charged continuously in proportion to HP restored (half the HP =
25% of build cost); if the stockpile runs dry, repairers stop and stand
idle. Repair rate (buildings): the first villager restores 750 HP/min;
each additional villager adds 375 HP/min. Ships and siege repair at 25%
of those rates. Town Center exception: a full TC repair costs 550 wood
and no stone, whatever the formula says. Treadmill Crane does not speed
repair.
*Source:* wiki, Villager (Age of Empires II) — repair section (rates,
cost model, TC exception; re-read 2026-10-22: the TC exception is
stated verbatim — "The Town Center is an exception to the cost and
discount rules: It costs 550 wood and no stone to repair fully" —
and wiki, Town Center (Age of Empires II), "Repairing", corroborates:
no stone, twice the wood of building a new one, 550 wood against
275 wood / 100 stone new. No TC-specific repair *time* is documented
anywhere: a Town Center repairs at the general building rate —
750 HP/min for the first villager, +375 HP/min each additional — so
its repair time is its missing HP divided by that rate). · *Impl:* shipped 2026-10-19 for placed
buildings (see BLD-17 for the implementation rule): a villager task
phase (`Task::Repair`) mirroring construction's assignment and
approach; per-tick HP restore at 750 HP/min for the first repairer
plus 375 HP/min per additional one (`REPAIR_HP_PER_MIN_FIRST` /
`REPAIR_HP_PER_MIN_EXTRA` in `build.rs`), with a proportional wood
drip (`REPAIR_COST_FRACTION` = 50% of the build cost over a full
repair; our buildings cost wood only) — both accumulated in
fixed point on the building record so the totals hold exactly;
repairers stop and stand idle when a tick's drip is unaffordable.
Ships and siege do not exist yet. The Town Center exception
shipped 2026-10-30 (Package J, wave-2 audit): the Town Center is
an entity in our architecture, not a placed building, so TC
repair runs on a sibling path — `Command::RepairTc` /
`Task::RepairTc` (tag 7) / `QueuedOrder::RepairTc` (tag 7) —
that mirrors the placed-building model exactly: the same ring
approach, the same rate (750 HP/min first repairer, +375/min
each additional; no TC-specific rate is documented anywhere),
the same stop-and-stand-idle rule when a tick's drip is
unaffordable, and fixed-point HP/cost accumulators kept on the
`TcState` record (hashed only while nonzero, so states with no
TC repair in flight hash byte-identically). The one documented
difference is the price: the drip is `TC_REPAIR_FULL_WOOD` =
550 wood over a full repair and no stone, ever. Pinned by
`sim/tests/tc_repair.rs` (validation matrix, solo and stacked
rates, exact 550-wood/0-stone full-repair cost, wood-exhaustion
stop, queued form, AI parity soak). Ships and siege still do
not exist; their quarter-rate clause is vacuous until they
arrive (Castle P4), at which point it enters this rule's scope.
· *Status:* **MATCHES**.

**BLD-08 — Population support.** Completed buildings add population room:
House +5, Town Center +5, Castle +20. Losing the building removes the
room; units already alive are never killed by losing support (BLD-10).
*Source:* MECHANICS-STUDY §5, §9.4; GAP 4.17. · *Impl:* shipped —
`population` derived from entities vs. `population_cap` derived from
completed buildings each time it changes. · *Status:* **MATCHES**.

**BLD-09 — Production queues are per building.** Each production building
(including the TC) holds its own queue of units/technologies in one
shared FIFO (TEC-05), capped at 15 entries. Cost is paid on enqueue;
cancelling an entry refunds 100% (TEC-05).
*Source:* GAP 4.10; Skirmish II TC behavior (queue cap 15 shipped). · *Impl:*
shipped — every production building (TC, Barracks, Archery Range,
Stable) and research host (Blacksmith, Barracks) holds the same typed
queue record (`ProdEntry`: unit | technology), cap 15, since M6. The
cancel/refund half lives in TEC-05 and is still open. · *Status:*
**MATCHES**.

**BLD-10 — The housed rule.** *Amended 2026-10-27 (Claudio's decision,
bot-loop HOUSED front):* training is **refused at enqueue** when the
effective population (living + already queued) is at the cap — the
train button is blocked, the "Housed" warning shows, and no cost is
charged. A player may queue exactly up to the cap, never beyond it, so
no unit ever sits in a queue stalled at 0% for lack of a House. The
progress stall survives only as the cap-drop guard: if support is
razed while units are queued, a unit head stalls while living
population ≥ cap and resumes automatically when room frees (a death,
or new support completing). Research is never gated by population.
*Source:* MECHANICS-STUDY §9.4 (the pre-amendment queue-and-stall
reading) + Claudio's live report of 2026-10-24 and his decision of
2026-10-27. · *Impl:* shipped — `can_train_at` /
`can_train_villager_at` gate on `population_of < population_cap_of`;
the economy phase keeps the living-population stall guard. ·
*Status:* **MATCHES** (as amended).

**BLD-11 — Building stats rise with Age automatically.** A building's HP
(and, for later ages, armor) follows its owner's Age column in the data
table with no research and no player action: e.g. House 550 HP (Dark) →
750 (Feudal) → 900 (Castle/Imperial).
*Source:* MECHANICS-STUDY §5 preamble; wiki, House (fetched
2026-10-21: "House HP staggered: 550/750/900/900 in the Dark/Feudal/
Castle/Imperial Age"; update 56005 gives Houses −2/−1/1 melee armor
in Dark/Feudal/Castle). · *Impl:* shipped for the ages in scope in
the 2026-10-21/22 night run — `build.rs` carries the age columns
(`max_hp_at` / `armor_melee_at` / `armor_pierce_at`: House 550→750 HP,
−2→−1 melee, 7→8 pierce; Barracks 1200→1500 HP, 0→1 melee, 7→8
pierce), and every consumer (placement, combat damage, repair, the
ABI HP fraction) reads the owner's CURRENT age, TEC-04's lookup
semantics: a standing building keeps its current HP when the age
turns — its maximum rises, and Repair (BLD-17) can heal it the rest
of the way; a building placed in Feudal starts at the Feudal value.
The Castle columns landed 2026-10-22 (Castle P1) from the study §5
table: House 900 HP, melee 1, pierce 9; Barracks 1800 HP, 2 / 9;
Archery Range and Stable 1800 HP, 2 / 9 — pinned by test, including
the read side (a Feudal-raised undamaged House at 750 HP reads
54613/65536 against the Castle ceiling). The camps' and
Blacksmith's per-age armor columns are not pinned by any source in
hand (their study rows give single values) — they stay flat rather
than invented, UNVERIFIED. The Town Center is an entity with a
single 2400 HP row in the study, not a placed building in this
rule's table — but its armor follows the same per-age lookup
through `stats_for`: melee 3/4/5, pierce 5/6/7 across
Dark/Feudal/Castle, pinned by the same test. The Imperial columns
landed 2026-10-29 with the Imperial Age (bot-loop TEC-01 package):
the Town Center reads 6/8, the Market its BLD-19 step of 3/10, and
every other kind carries its Castle column into Imperial (the
fetched rows that name both ages read them equal — House HP
550/750/900/900, Stone Wall 1800 Castle / 1800 Imperial); no
Imperial-specific value was invented for any other kind.
· *Status:* **MATCHES**.

**BLD-12 — Farms do not block; other buildings do.** A placed farm never
enters the obstacle grid (its farmer walks and stands on it). Every other
completed *or* in-progress building blocks its footprint from placement
(the foundation reserves the ground) — in our implementation houses
already reserve from placement, which is the reference behavior.
*Source:* GAP 4.1; Skirmish II M2.5. · *Impl:* shipped — houses write the
dynamic grid layer, farms never do. · *Status:* **MATCHES**.

**BLD-13 — Walls and gates.** Wall segments are solid to everyone —
owner and enemies alike; there is no friendly pass-through (that is
the gate's job). A gate opens automatically for its owner and their
allies and never for enemies; units pass only while it is open.
Walls are placed by dragging a line of segments.
*The Palisade Wall row (current DE, Age of Empires II wiki,
"Palisade Wall" + the "Building" master table, retrieved
2026-10-22):* Dark Age; **3 wood per segment** (2 before DE update
56005); **build 7 s** (5 s in The Age of Kings, 6 s from The
Forgotten, 7 s since update 42848 — the Building table's stale
"CT 6" loses to the infobox + changelog); **HP 150 Dark / 250
Feudal / 250 Castle / 250 Imperial** (the Dark 150 came with
update 44725; before it, 250 in all ages); **armor 2 melee /
5 pierce** (pierce 2 in AoK, 5 since The Conquerors 1.0b);
foundation armor in DE is 0/5 (update 42848); 1×1; LoS 2;
classes All Buildings, Standard Buildings, Walls and Gates.
Segments are individually selectable and deletable (generic
building behavior, BLD-02 delete/refund applies). Walls do NOT
count toward age-up building requirements (DE's requirement
counts production/economic buildings; the Castle Age dossier
records the same exclusion). Names: EN "Palisade Wall", ES
"Empalizada" (wiki ES langlink), PT "Paliçada".
*Impl:* shipped for walls (2026-10-22). A segment is a 1×1
blocking building kind (tag 9) on the generic construction /
repair / delete / refund systems — BLD-17 repair already
iterates every building, so segments repair at the standard
rate; the destroy path frees the cell; entombment displacement
(BLD-05) applies on completion; VIC-04 scores its wood cost.
Placement is one semantic command carrying the drag's two
endpoints (`Command::BuildLine`); the sim expands the line and
runs each segment through the ordinary `validate_build`: an
invalid cell is skipped (a gap, never a partial charge), an
unaffordable tail truncates the line, a cell holding our own
unfinished segment resumes it, and the BLD-16 Town Center
reserve rejects segments exactly like any placement. One
builder is assigned to the first effective segment and walks
the rest as queued Build orders in drag order. The client's
ghost preview runs the identical expansion
(`web-preview/play/walls.js`, pinned to the sim's by shared
golden vectors in both test suites) with the same per-segment
budget walk, and shows the placeable segment count + total
cost, so preview and committed line are cell-identical.
*The line rule (studied 2026-10-22, Claudio's live report —
dragged segments landed scattered across different rows
instead of following one line):* DE walls are 1×1 grid
segments laid by dragging (wiki, "Building (Age of Empires
II)" master table, retrieved 2026-10-22), and DE's pieces
visually join into one fence when connected in line — a
piece's appearance "changes to a middle section wall piece if
that piece is joined by another Palisade Wall piece/Palisade
Gate on the opposite sides" (wiki, "Palisade Wall (Age of
Empires II)", Trivia, retrieved 2026-10-22). Completed
diagonal connections block passage: the Siege Engineers'
Aoe2Sheet knowledge base (community documentation, retrieved
2026-10-22) records that units can pass through a diagonal
gate's corners only "while they are being constructed" —
the exception is the construction phase, not the finished
line. DE's drag rasterization is documented in its
observable form by the official forum ("Get rid of 'L' shape
when creating walls now!", retrieved 2026-10-24): a drag
between two points on the same row, column or diagonal is
drawn as a straight line; every other drag is an L of a
diagonal leg plus a straight leg, at max(|dx|, |dy|) + 1
tiles. The expansion shipped first (integer Bresenham, one
cell per major-axis step) failed the observable properties
above: on a shallow drag its segments formed disjoint
horizontal runs on different rows joined only at corner
points (a 13×13 endpoint scan also found 9,096 of 28,392
drags producing a different set when reversed). The second
expansion (2026-10-22, the Amanatides–Woo SUPERCOVER: every
cell the segment touches, 1 + |dx| + |dy| cells, an
edge-connected staircase) was rejected by Claudio live on
2026-10-24 — a diagonal drag rendered as a zigzag of
alternating straight runs; "não existe este tipo de
muralha… ele pega uma ponta a outra para fazer em uma linha
reta; o diagonal como vc sugere nunca vi no jogo". The
expansion is now the STRAIGHT-LINE raster: at each of the
n + 1 steps of the major axis (n = max(|dx|, |dy|)), the cell
nearest the ideal point of the segment between the two
anchor cells' centers, each coordinate rounded (halves up) by
a pure function of its absolute position in exact integer
math — so a reversed drag commits the identical cells in
exactly reversed order, consecutive segments are king-adjacent
(Chebyshev step exactly 1), and the line has max(|dx|, |dy|)
+ 1 segments. For row/column/45° drags this is cell-for-cell
DE's straight line; for shallow/steep drags it spreads the
diagonal steps along the ideal segment where DE bunches
them into the L's diagonal leg — the same endpoints and the
same optimal tile count, by Claudio's explicit ruling (the
full evidence and cell tables are in the study dossier,
walls-de/DE-WALL-LINE-CORRECTION.md). A diagonal chain's
corner joints are sealed for movement by the A* corner rule
(a diagonal step is barred when an orthogonal neighbour is a
building cell) plus the grid-integrity displacement, pinned
by the sealing test in sim/tests/walls.rs; diagonal movement
between two corner-touching blockers placed as separate
clicks remains governed by the same corner rules, as with
any buildings.
Panel: the villager military page's last slot (S) — DE keeps
walls on the military page's defensive row after the production
buildings; no authoritative text source fixes DE's exact
five-wide slot, so the position follows that documented grouping
in our three-wide compression.
*The wall-flow correction (BLD-20, 2026-10-23, Claudio's live
report — "o de madeira é muito estranho, ele não segue a
linha"):* the expansion was never the divergence — ghost and
sim run the identical expansion, pinned on both sides. The
founded line diverged from the dragged ghost in three places
downstream. (1) **Units deleted segments:** `validate_build`
rejected any cell a living unit stood on, so a line dragged
beside the TC — through milling villagers and sheep — founded
with silent holes, while DE placement never checks units at
all. Wall kinds are now exempt from the unit check (the
completion displacement above keeps entombment impossible),
and a regression test founds a line through a standing
villager. (2) **The ghost lied about the TC reserve:** the
client mirror blocked only the TC's anchor cell where the sim
reserves the whole 4×4 (BLD-16); the mirror now reserves the
same 4×4, so red cells in the preview are exactly the cells
the release skips. (3) **One builder only:** DE tasks every
selected villager to the line; the client now issues the line
to all selected villagers and `issue_build_line` distributes
them — each builder's primary target is the first segment no
other villager is building yet, the rest queued behind in drag
order. Foundations also follow DE's blocking rule now (shared
with BLD-20): an untouched wall foundation does NOT block its
cell — it joins the blocking grid when construction first
advances on it (why DE quickwalling needs segments "built up
slightly"), and is guaranteed blocked at completion; other
buildings keep reserving from placement (above). Wall LoS is
the DE 2 for both wall kinds (the palisade previously stamped
the generic building 4). The client also stopped drawing the
world HP bar on incomplete buildings (a foundation's HP rides
the construction line, so every rising segment wore a "damaged"
bar stacked on its progress bar — the giant black bars of
Claudio's screenshot) and the progress bar now follows the
footprint, segment-scale on 1×1 kinds. Dossier + gap audit:
`~/workspace/skirmish-study/walls-de/`.
*Divergence:* DE gives palisade foundations 0 melee armor; the
sim applies the standing armor (2/5) during construction for
every kind (BLD-05 models only the foundation HP line), so
palisade foundations fight at 2/5 here.
*Gates (shipped 2026-10-30, Package J, wave-2 audit):* the
follow-on above landed. Two gate kinds join the wall family as
placed buildings — **Palisade Gate** (tag 18: 20 wood, 30 s,
4×1, HP 240 Dark / 400 Feudal+, armor 2 melee / 4 pierce, Dark
Age) and **Stone Gate** (tag 19: 30 stone, 70 s, 4×1, HP 1,650
Feudal / 2,700 Castle+, armor 6/6, Feudal Age), rows per the
same Building table (walls dossier §5). A gate is placed as a
4-cell span (along-x, or along-y when the x span cannot stand),
its anchor resolved deterministically at placement; the span
may cover the placer's OWN same-family wall segments (complete
or foundation), which it replaces without refund — enemy
segments, other buildings, TC-reserved cells, nodes and water
refuse. Gate state is DERIVED, never stored, exactly as the
follow-on sketched: a complete gate stands **open** while a
living mobile unit of its owner is within 5.0 world units of
the span center and no unit of any other player is (an enemy
inside the radius holds it shut; an enemy alone never opens
it; the 5.0 radius is an adopted constant — DE documents the
behavior, not a number). The grid's dynamic block on the span
cells follows the derived state — blocked exactly while
closed, lifted while open — re-derived at the head of every
tick and after the combat and economy phases; an open gate is
physically passable by anyone, as in DE. Gate foundations
follow the wall family's BLD-20 rule: walkable until
construction first advances, then blocked while closed.
Owners path through their own gates from anywhere
(`Grid::find_path_through` admits the mover-owner's gate cells
as passable; every other path consumer keeps the plain
search). The client renders gates from the family's segment
art (open gates translucent), offers each gate on its wall
button's second press (the build pages are full 3×3 grids),
and the sim exports `gate_states()` for the derived state.
Pinned by `sim/tests/gates.rs` (table rows, segment
replacement, orientation, enemy rejection, derived open/close
+ owner passage + enemy exclusion, foundation blocking, combat
damage, determinism). Since Teams T3a (2026-11-05, NET-11) the
derived state reads the gate owner's diplomacy row, so this
rule's own "owner and their allies" clause is implemented: an
Ally-row unit at the span opens the gate like the owner's, an
Enemy-row unit holds it shut, and a Neutral-row unit neither
opens it nor holds it shut (adopted reading — TEAMS-SPEC
register #9, UNVERIFIED in DE; two cases in `gates.rs` pin the
ally and neutral arms). *Remaining follow-on:* the Fortified
Gate (the Fortified Wall University upgrade's gate form) is
still out of scope — it rides the University tech line.
*Source:* GAP 4.12, 4.13; wiki pages above. · *Status:*
**MATCHES** — walls and both gates ship with the semantics
above.

**BLD-14 — Docks straddle the shoreline.** A Dock's footprint must cover
both land and water tiles. It is the production building for ships and
the drop-off for fishing (ECO-15).
*Source:* GAP 4.14, 6.10; wiki Dock article (placement line: built "in
shallow water or on shallows, next to the coast"). · *Impl:* shipped
(Water W1, 2026-11-05) — `BuildingKind::Dock` (tag 23): Dark Age, no
prerequisite, 150 wood, 35 s build, 3×3, 1 800 HP, armor melee
0/1/2/3 and pierce 7/8/9/10 by Age, LoS 8 (the Dock article's
update-169123 changelog value; the comparative table's 6 is stale),
population support 0. Placement is the building table's first terrain
predicate kind (`Placement::Shoreline`, evaluated by `validate_build`
against the terrain layer, one implementation read by the client
ghost mirror and mapgen validation): a 3×3 placement is legal iff
≥1 footprint cell is water-side (deep water or shallows) AND ≥1
footprint cell is land or land-adjacent shallows AND every footprint
cell is unobstructed (BLD-01's standing checks on top). The predicate
is the contract: an all-water 3×3 in open sea refuses, all-land
refuses, a single corner land cell accepts. One obstruction
exception (2026-11-16, Claudio's DE rule): a live FISH node does
not obstruct the Dock — a shoal may sit under the footprint. The
node is never swallowed: placement and completion leave it in
place at its amount (workable again if the Dock falls), and the
shoal's remaining tiles stay fishable beside the Dock, as in DE;
every other live node (trees, gold, stone, berries, carcasses, the
Fish Trap's stamped node) still refuses the Dock as it refuses
every footprint. Drop-off: food-only in
ECO-06's mask, as data — it goes live with fishing (W2). Production
host with an empty train table in W1 (ships are W2); production
garrison 10 and Fishing-Ship shelter 5 recorded as data constants,
neither list wired until W2; no weapon in W1 (the Dock fires only
while shelter-garrisoned, W2). · *Status:* **MATCHES**.

**BLD-15 — Buildings are gated by age and prerequisites.** Each building
kind has an available Age and, where applicable, a prerequisite building
(Mill → Market; Barracks → Blacksmith/Stable chain…, full data in
MECHANICS-STUDY §5 notes). The command panel offers only what is
available (INF-06).
*Source:* GAP 4.2–4.9; MECHANICS-STUDY §5. · *Impl:* shipped for the
in-game building set (M6) — availability = (age, built-set) evaluated
in `validate_build`, the same function the client's ghost and build
menu mirror: Farms require a completed Mill; the Archery Range,
Stable and Blacksmith require the Feudal Age; the Range and Stable
also require a completed Barracks. Extended 2026-10-22 (Castle P1):
the Town Center is a buildable kind from the Castle Age (275 wood +
100 stone — the game's first stone spend and first two-resource
building cost; before Castle the only Town Center is the starting
one, the dossier's limit of 1). A TC foundation is a construction
record like any other; on completion it converts into the TC entity
(the entity-spawn path BLD-16's reserve already assumed), standing
on the footprint's (1,1) cell so its BLD-16 reserve is exactly the
placed 4×4. Buildings not yet in the game
(Market, Monastery, …) arrive with their milestones. Extended
2026-10-30 (Castle P4a): the Siege Workshop joins the chain — Castle
Age, requiring a completed Blacksmith, the same (age, built-set)
evaluation in `validate_build`, mirrored by the client's ghost and
build menu (age gate, then the Blacksmith gate). · *Status:*
**MATCHES**.

**BLD-16 — The Town Center's footprint is passable but reserved.**
The Town Center occupies a 4×4 footprint (Fandom building table:
Town Center size 4×4). Unlike every other building's footprint it
does NOT obstruct movement: units path and walk through it on all
sides, under its canopy roofs — passability is a documented
special property of the Town Center, and the reason its
architecture is a compound around open ground rather than a solid
block. Its ground is nevertheless reserved: no building footprint
may overlap any of a living Town Center's 16 cells, either
player's, so the TC's tiles stay free of construction. Town
Centers require flat terrain (the map generator flattens and dries
both start areas). Other buildings block and reserve normally
(BLD-06, BLD-12).
*Source:* Fandom building table (Town Center 4×4); GAP 4.1. ·
*Impl:* shipped 2026-10-19 — the TC stays an entity that never
enters the nav blocking grid (movement, center-distance deposit
and training spawn unchanged); `validate_build` reserves each
living TC's 4×4 cells (anchor = the TC's cell − 1 on each axis)
against placement, both players'; pinned by
`sim/tests/tc_footprint.rs` (crossing, deposit, rejection,
adjacency). The client's selection/hit-test box matches the 4×4
(TC_HALF = 8 world units). · *Status:* **MATCHES**.

**BLD-17 — Repair as implemented (the BLD-07 mechanics in the
sim).** A villager ordered to repair travels to the building's
ring exactly like a builder (same approach, same in-range test)
and then restores HP at the flat documented rate: 750 HP/min for
the first repairer, +375 HP/min for each additional one —
375·(n + 1) HP/min in total, independent of the building's build
time and max HP (repair is NOT construction run in reverse, and
does not use the multi-builder formula of BLD-04). The cost is
`REPAIR_COST_FRACTION` = 50% of the building's build cost for a
full 0→100% repair, charged to the owner's stockpile as a
continuous drip proportional to the HP restored each tick, for
HP actually restored only (restoration caps exactly at max HP;
completion releases every repairer). Valid targets are only the
repairer's own player's *complete, damaged* placed buildings:
enemy and Gaia buildings, undamaged/full buildings, and
foundations under construction are ignored (a foundation is
resumed via Build). If the
owner cannot cover a tick's drip, that tick restores nothing and
the building's repairers stop and stand idle. A repairer pulled
away (new order, death) or whose building is destroyed leaves
the task cleanly, as builders do; the queued (Shift+click) form
exists and re-validates at execution.
*Source:* BLD-07 (Fandom Villager page — rates, cost model,
stop-on-empty behavior). · *Impl:* shipped 2026-10-19 —
`Command::Repair` + `QueuedOrder::Repair`, the `Task::Repair`
phase carrying its building (hashed like the construction
assignment), `repair_tick` immediately after `construction_tick`,
fixed-point HP and cost accumulators on the building record
(`repair_hp_remainder` / `repair_cost_remainder`, both hashed);
pinned by `sim/tests/repair.rs` (rate, stacking, drip total,
rejections, wood-exhaustion stop, queued form). **AI repair
(2026-10-22 — the recorded "the AI does not repair" gap is
closed):** the scripted opponent issues `Command::Repair`
through the same path, under this behavior contract — targets
are its own complete, damaged placed buildings (Farms excluded,
as for a player), in priority order: production buildings
first, then buildings under attack (an enemy soldier the AI can
currently see within the 10-tile defense ring), then the most
damaged, ties by id. **Town Center parity (2026-10-30, Package
J):** the Town Center *is* a target for both sides through the
sibling path of BLD-07 — the human orders it with
`Command::RepairTc`, and the AI fills its own damaged Town
Center FIRST (ahead of the production-first order above) with
the same command, under the same repairer caps, 10-wood floor
and decision cadence, so the AI gains nothing a player lacks.
Pinned by the AI parity soak in `sim/tests/tc_repair.rs` (a
human Scout dents the AI's Town Center; its villagers take up
`Task::RepairTc` and mend it back to full). Repairers are the nearest
idle villagers, gatherers pulled off the line only when nobody
is idle (the construction step's own fallback); concurrent
repairers are capped per profile (2 Easy / 3 Normal — about a
fifth of the village, the two-hunter discipline) so the economy
is never stripped bare; a villager on repair duty keeps the
assignment (the generic allocator never sees it). No assignment
starts while the wood stockpile is under a 10-wood floor (below
which no meaningful drip can be paid; the floor is also the
hysteresis against the broke-stop's release). Release is the
sim's own: full HP or an unaffordable tick stands the repairers
down, and the script re-assigns only once wood is back over the
floor. Reaction speed is the persona's decision cadence — 120
ticks on Easy against 30 on Normal — so Easy answers damage
later, never never (AI-03: behavior only). Pinned by
`sim/tests/ai_repair.rs` (a live-match soak: a human Militia
squad dents the AI's Barracks, the AI mends it under fire and
finishes the job after the withdrawal, repairers released) and
the in-crate gate tests in `sim/src/ai.rs` (funded repair with
the profile cap observed and the drip visible in the stockpile;
the bank held at zero — no assignment, no stuck villagers, HP
frozen; repair resumes when wood returns; both personas).
Scope note
(2026-10-30, Package J): the Town Center slice of BLD-07 is now
implemented on the sibling entity path — `Command::RepairTc`,
`repair_tc_tick` immediately after `repair_tick`, accumulators
on the `TcState` record hashed only while nonzero — at the
documented 550-wood / no-stone exception price (see BLD-07);
the Town Bell snapshot restores a `Task::RepairTc` like any
other task. Ships and siege still do not exist, so their
quarter-rate clause remains vacuous until Castle P4. The
golden hash is unchanged: no field is hashed for a state with
no repair in flight and no buildings standing. · *Status:*
**MATCHES** (placed buildings and the Town Center, human and
AI paths alike).

**BLD-18 — Defensive buildings & building weapons (the Watch
Tower and the Outpost).** Buildings that see farther and, for the
first time, buildings that shoot. **Watch Tower** (Feudal Age):
35 W / 125 S, 80 s build, 1×1, 850 HP (the pre-Castle value of
update 61321; the Castle step to 1020 landed with the Castle
Age P1 merge), armor 1 melee / 7 pierce. **Outpost** (Dark Age): 25 W /
5 S, 15 s, 1×1, 500 HP, no weapon — line of sight is its whole
purpose. A completed armed building auto-acquires targets with
the CMB-08 chain (closest enemy unit → enemy Town Center →
closest other enemy building, Farms excluded), with one
deviation: herdables and huntables are never auto-targeted
(predators are); range is measured **from the footprint's edge**
(PRJ-08's building band — the tower's band is 1–8 tiles, the
1-tile minimum leaving a dead zone a hugging attacker is safe
in); strikes follow CMB-04/05 (first shot after the attack
delay, then every reload — the tower's reload is 2.0 s); shots
are ordinary projectiles through the PRJ rules (travel time,
release-time aim, elevation at release), so friendly fire
follows the corrected PRJ-09 family behavior and kill credit
(VIC-04) resolves to the tower's owner. Targeting is
visibility-independent, exactly like unit acquisition — the sim
invents no fog check for buildings that units do not have.
**Tower weapon**: 5 pierce (+7 vs Ships, +2 vs Spearmen);
Fletching applies to it (TEC-06's tower line: +1 attack, +1
range). **Sight**: the generic placed building keeps its adopted
4 tiles; the Watch Tower reads 10 and the Outpost 6 (Dark) → 8
(Feudal) — ADOPTED, UNVERIFIED: the fetched tower article pins
range 8 but no sight figure (10 follows the defensive pattern
sight = range + 2), and the Outpost article states its sight
"increases with each Age" without numbers. Neither structure
counts toward any age-up building requirement (the Feudal rule
already excluded the Outpost's family; the dossier's Castle rule
excludes towers). Both are repairable and deletable through the
generic systems — repair of a stone-cost building drips wood
AND stone at BLD-07's fractions, charged atomically; a deleted
foundation refunds wood and stone in full (BLD-02). Panel: both
sit on the villager Military page (positional grid — on the
merged tree the Watch Tower takes slot D and the Outpost slot
Z, the Palisade Wall having taken S first); PT Torre de Vigia / Posto Avançado,
ES Torre de Vigilancia / Puesto de Avanzada. The scripted AI
does not build towers in this package — recorded gap.
*Source:* AoE wiki "Watch Tower" (statistics + changelog:
35 W/125 S since update 111772; HP 850 pre-Castle per update
61321; Fletching benefit), "Outpost" (cost, HP, build time,
age-scaling sight), "Building" availability matrix;
MECHANICS-STUDY §2 (building band table: tower minimum range 1;
the generic article's "5–8" describes garrisoned Castle volleys
and does not govern a 1×1 tower) and §5. Attack delay (21 ticks)
adopts the Archer's arrow profile — UNVERIFIED for buildings;
projectile speed/scatter are the PRJ-02/PRJ-04 design constants;
accuracy 100 (a moving target dodges by travel time, PRJ-06).
· *Impl:* shipped 2026-10-22 — `BuildingKind::WatchTower` /
`Outpost` (tags 10/11 on the merged tree — the Palisade Wall
took 9 first), `BuildingWeapon` + the combat phase's
building-weapon step (after every entity attacker, building-id
order; RNG draws only there), `Projectile::attacker_building`
+ `Entity::last_hit_owner` for attribution (all hashed only
while set, behind marker bytes; the golden hash is unchanged
— verified on the landing tree: the golden scenario lands no
hits, so the attribution marker never enters its stream, and
no tower stands in it); per-kind sight in
`recompute_visibility`; client panel/art/i18n in the same
landing; towers register as occluders through the shared
building draw path (INF-12). · *Status:* **MATCHES** (flipped
by the completion landing of 2026-11-16, final note below; at
first landing: DIFFERS — base fire, band, costs, HP/armor,
repair/delete and the panel matched; the remainders were the
garrison arrows, Murder Holes, the Guard Tower upgrade, the
Castle-Age HP step, and the two UNVERIFIED sight figures —
each closed by the narrowings and the completion below). *Narrowed 2026-10-29 (Castle P3a):*
the Castle — this rule's designed second user — now fires on
the same machinery: 11 pierce (+2 vs Spearmen on the main
projectile), range 8 (min 1), RoF 2.0 s, accuracy 100%, and a
**base volley of 5 projectiles**, via the profile's new
`volley` field (the Watch Tower's stays 1, so its fire is
unchanged). The Castle building itself: 650 stone, 200 s,
4×4, 4800 HP, armor 8/11, LoS 11, +20 population support,
Castle Age with no building prerequisite. Remaining for this
rule: Murder Holes for both armed kinds, and the items above.
*Narrowed again 2026-10-29 (Castle P3b):* the GAR-05 garrison
arrows landed — a garrisoned tower fires up to +4 extra arrows and
the Castle up to +16 extra over its base volley of 5, from the
arrow count stored on the building record; the Town Center gained
its own garrison-only weapon under GAR-06.
*Narrowed again 2026-10-30 (Castle P3c):* Murder Holes lands at
the University (TechId 21; 200 F / 100 S, 35 s) — the owner's
armed placed buildings lose their minimum range entirely
(`Sim::building_weapon` zeroes the band; the release's PRJ-08
gate then never blocks a hugging attacker), for the Watch Tower
and the Castle alike; pinned in `university_p3c_tests` (weapon
rows for both kinds, and a tower shooting a militia standing
half a tile from its edge, where before it never fired).
Remaining for this rule: the Guard Tower upgrade (100 F / 250 W
→ 1500 HP, 7 attack — deferred by P3c: the fetched sources pin
no armor row for the upgraded tower, and this package does not
invent one) and the two UNVERIFIED sight figures. Status
unchanged.
*Completed 2026-11-16 (sk-08 resolution, approved by
Claudio):* the tower line is whole, and the status flips to
**MATCHES**. **Guard Tower / Keep** are their own kinds (tags
25/26): the University researches **Guard Tower** (Castle Age,
100 F / 250 W, 30 s; TechId 53) and **Keep** (Imperial, 500 F /
350 W, 75 s; TechId 54, requires Guard Tower); on completion
every standing tower of the owner converts in place (position,
current HP, garrison and progress kept exactly — the maximum
rises, no heal), and a tower placed afterwards is born at the
owner's tier. Rows (wiki "Building" comparative table, fetched
for sk-08): Guard 1500 HP, armor 2/8, attack 7 (+7 vs Ship —
the current-DE value; the comparative table's +9 is stale —
+2 vs Spearman); Keep 2250 HP, armor 3/9, attack 8 (+10 vs
Ship, +2 vs Spearman); the build row (35 W / 125 S, 80 s,
1×1), the 1–8 band, RoF 2.0 s and garrison 5 are unchanged at
every tier. **Outpost corrections**: sight is now the
documented 6/8/10/12 by Age (was the adopted 6/8, Dark/Feudal
only), pierce armor an explicit 0 (was the generic 7), and
garrison capacity **0** — the Outpost shelters nobody and
leaves the Town Bell's shelter scan (GAR-01 narrows
accordingly, same date). **Arrowslits** (University, Imperial,
250 F / 250 W, 25 s; TechId 55) layers +1/+2/+3 pierce by tier
over the Fletching-patched tables, additively. **Garrison
arrows** past the base volley fly the secondary table — the
tower's own layered table + **+5 vs Stone Defense** (new armor
class 24: the tower line, the Castle, stone walls and gates,
and the Town Center) — while the tower's own arrow keeps the
main table. The two formerly UNVERIFIED sight figures are
documented now (the tower line reads 10 at every tier; the
Outpost row above). Golden hash unchanged: every new row sits
behind research bits no existing scenario sets. Client:
University buttons (hotkeys N/M; Arrowslits rides unlettered
past the 4×3 grid, click-only like the Monastery's Imperial
researches), tech-tree mirror, names EN/PT/ES, the netplay
research ceiling raised to 55, original icons; the two kinds
draw the line's Watch Tower art until a per-tier art front
gives them their own. Heated Shot stays
deferred under TEC-06 — it was never this rule's remainder.

---

**BLD-19 — The Market building.** The Market is a Feudal Age
building requiring a completed Mill (BLD-15's chain): 175 wood,
4×4 footprint, 60 s build time, 1800 HP and 1 melee / 8 pierce
armor in its Feudal column. It hosts the commodity exchange
(TRD-01..03) — no production queue, no research in the generic
game. The Castle table step (2100 HP, 2/9 armor) landed with
the Castle Age P1 merge; the Imperial step (3/10) landed
2026-10-29 with the Imperial Age (bot-loop TEC-01 package).
(BLD-18 is reserved for
the Castle dossier's building-weapons rule.)
*Source:* AoE wiki, Market infobox (fetched 2026-10-22). ·
*Impl:* shipped 2026-10-22 — `BuildingKind::Market` (tag 9) in
`sim/src/build.rs`, placed/repaired/deleted through the generic
building flows; its razed value scores via the generic
`wood_cost()` path (VIC-04). · *Status:* **MATCHES**.

**BLD-20 — The Stone Wall.** The Palisade Wall's Feudal sibling:
a 1×1 wall segment placed by the same dragged lines (BLD-13's
flow, corrections included), on the stone economy instead of
wood. *The Stone Wall row (current DE, Age of Empires II wiki,
"Stone Wall" + the "Wall" master table, retrieved 2026-10-23):*
Feudal Age; **5 stone per segment**; **build 10 s**; **HP 1080
Feudal / 1800 Castle / 1800 Imperial** (the Feudal 1080 came
with update 66692); **armor 8 melee / 10 pierce**; foundation
melee armor 0 in DE (update 42848); 1×1; LoS 2; cannot be
converted by Monks. Segments are individually selectable,
deletable (a foundation refunds its 5 stone, BLD-02) and
repairable like every building; walls do not count toward
age-up building requirements (BLD-13). Names: EN "Stone Wall",
PT "Muralha de Pedra", ES "Muralla de Piedra".
*Impl:* shipped 2026-10-23 — `BuildingKind::StoneWall`
(tag 14, append-only) in `sim/src/build.rs`, `is_wall()`
alongside the palisade: same `Command::BuildLine` expansion and
per-segment validation/charging (stone stockpile truncates the
line in drag order), same distribution of tasked villagers,
same foundation blocking rule; villager military page, slot X,
beside the Palisade (S) on the defensive row; original stone
panel art + three construction stages, connectivity-mirrored
like the palisade (BLD-13's presentation rule). Tests:
`sim/tests/walls.rs` (age gating, per-segment stone charge,
truncation, the DE value row).
*Follow-on (landed 2026-10-30, Castle P3c):* the **Fortified
Wall** upgrade — University, Castle Age, 200 food / 100 wood,
50 s research (TechId 24); converts every standing Stone Wall
in place to HP 3000, armor 12/12, +8 building armor (wiki
"Fortified Wall" + "Upgrade", retrieved 2026-10-23). In code:
`Sim::building_max_hp` / `building_armor` return the Fortified
row for the owner's Stone Walls once the tech lands (foundations
and later segments read it through the same lookup), and the
research-completion sweep scales each standing wall's current
HP by 3000/old-max, keeping its damage fraction. The Fortified
segment build time stays the master table's 10 s — the AoK
changelog's 8 s remains **UNVERIFIED** and is not adopted. The
foundation half lands with it: an incomplete wall segment —
palisade or stone — now takes melee armor 0 through
`damage_building` (update 42848), closing the divergence
BLD-13's note shares. Pinned in `university_p3c_tests`
(conversion + proportional HP, the armor row, foundation hits
through the real damage path).
*Source:* wiki pages above; dossier in
`~/workspace/skirmish-study/walls-de/`. · *Status:*
**MATCHES** — the segment ships exactly to its DE row, and
with P3c the Fortified Wall upgrade and the foundation-armor
rule match as well.

## 8. Combat & damage

**CMB-01 — The damage formula.** When an attack lands, damage is computed
per armor class and summed, then multiplied by every applicable attack
multiplier — the elevation factor and, for a mishit, the ½ of CMB-13 —
and only then clamped to a minimum of 1:

> damage = max(1, k_elev × k_miss × Σ_classes max(0, attack_class − armor_class))

where k_miss = 0.5 for a mishit and 1 otherwise. The minimum-damage rule
applies **after all the attack multipliers** (wiki, *Armor class*,
"Damage calculation" steps 5–6, fetched 2026-10-22; the same composition
is the exact AoE2 formula on wiki, *Attack*, fetched 2026-10-22), so no
multiplier can push a landed hit below 1.
Only classes the attacker actually has an attack value in participate
(CLS-02, CMB-03). Bonus attacks against classes the target belongs to are
just more terms in the sum.
*Source:* MECHANICS-STUDY §1.1, §1.2 (formula pinned, with worked
examples); wiki, *Attack* and *Armor class* (2026-10-22) for the
multiplier order. · *Impl:* shipped (M3) — `compute_damage` in `combat.rs` over
(class → value) slices from the unit tables, exactly this shape; the
elevation factor landed with M7 (`compute_damage_elev`): k = 1.25 /
0.75 / 1 by the sign of the height difference, applied to the
armor-subtracted sum before the minimum-1 clamp; a projectile carries
its shooter's elevation from release (PRJ-10). The full composition —
elevation × mishit inside the one clamp — is `compute_damage_hit`
(2026-10-22: before it, `apply_hit` halved *after* the clamp, so a
mishit whose full hit was 1 dealt 0.5; regression tests in `combat.rs`
pin the documented order, incl. the Σ = 0 and fractional-HP boundary
cases). · *Status:*
**MATCHES**.

**CMB-02 — HP is fractional; death at HP < 1.** Entities carry fractional
hit points (fixed-point). A unit dies the tick its HP drops below 1 — not
at 0 — and displayed HP is the floored value.
*Source:* MECHANICS-STUDY §1.1. · *Impl:* shipped (M3) — `hp: Fx` on
the entity model; death processed in a single sweep at the end of the
combat phase (ascending id order) so simultaneous kills are
deterministic. · *Status:* **MATCHES**.

**CMB-03 — Non-member classes contribute exactly zero.** If a target does
not belong to an armor class, that class's bonus deals 0 — implemented as
a membership test, never as a sentinel armor value (a sentinel would let
negative-armor cases leak damage).
*Source:* MECHANICS-STUDY §1.2, §10.4 (ambiguity #1, resolved). · *Impl:*
shipped (M3) — class membership is a bitset per entity (CLS-01); the
formula iterates the attacker's attack list and tests membership, so
non-member classes contribute exactly zero by construction.
· *Status:* **MATCHES**.

**CMB-04 — Attack delay (frame delay).** The first attack of an
engagement lands only after the attacker's attack-delay ticks (Archer
≈0.35 s, melee cavalry ≈0.68 s, Militia/Spearman ≈0.50 s, full table in
MECHANICS-STUDY §2.2). If the unit is re-tasked during the delay, the
pending attack is aborted, not stored. Later attacks in the same
engagement are governed by reload alone (CMB-05).
*Source:* MECHANICS-STUDY §2.2. · *Impl:* shipped (M3) — the delay is a
column in the unit table; a re-task clears the combat state, aborting
the pending strike. · *Status:* **MATCHES**.

**CMB-05 — Reload (rate of fire).** After an attack lands, the next
attack is available after the unit's reload time (modal value 2.0 s;
Spearman/Skirmisher 3.0 s; Knight 1.8 s; Ram 5.0 s; Mangonel 6.0 s;
Trebuchet 10.0 s — MECHANICS-STUDY §2.1). Reload starts at the landing
tick.
*Source:* MECHANICS-STUDY §2.1. · *Impl:* shipped (M3) — per-entity
attack clock in the combat state; all times authored in ticks (1.8 s =
108 ticks exactly). · *Status:* **MATCHES**.

**CMB-06 — Melee lands at range at the landing tick.** A melee attack
deals its damage only if the target is still within the attacker's melee
range (0 + unit radii) when the delay completes; otherwise the attack
whiffs and the reload still applies. Melee units therefore chase: the
attack state machine keeps them moving into range between attacks.
*Source:* MECHANICS-STUDY §2.2 (abort semantics); observed reference
behavior. · *Impl:* shipped (M3) — range check at the landing tick in
`combat.rs`; the chase is the attack state machine's move-toward-target
step (an internal order, not a player order, not queued). · *Status:*
**MATCHES**.

**CMB-07 — Kiting asymmetry is emergent, not coded.** Fast-reload,
fast-move ranged units beat slow melee by repositioning between shots
purely from CMB-04/05 + MOV-01. No rule may special-case "kiting".
*Source:* MECHANICS-STUDY §2 (analysis). · *Impl:* nothing is built —
no code path special-cases kiting; ranged/melee outcomes emerge from
CMB-04/05 + MOV-01 and the tables. · *Status:* **MATCHES**.

**CMB-08 — Auto-targeting priority.** A military unit with no explicit
target acquires, in order: (1) the closest attackable enemy *unit*;
(2) if none, an enemy Town Center in line of sight; (3) if none, other
enemy buildings. Rams violate (1): they target buildings only, even when
attacked by units. Trebuchets target buildings and other Trebuchets.
Farms, walls, gates, and herdables are never auto-targeted; killing sheep
is always an explicit order (ECO-13).
*Source:* MECHANICS-STUDY §9.2 (priority chain pinned); wiki, Siege
unit (Age of Empires II), "Attack priority" (fetched 2026-10-22:
units prioritize enemy units over buildings; no unit auto-attacks
walls and gates unless manually targeted). · *Impl:* a single
acquisition function in `combat.rs`; ties by squared distance then
lowest entity id — never sqrt, never float. Shipped in full for
the roster in scope in the 2026-10-21/22 night run: the idle
unit resolves the chain in order — closest enemy *unit* (a boar,
or an enemy player's unit), then the enemy Town Center entities
in line of sight, then other enemy buildings there, Farms
expressly excluded (this rule's never-auto-targeted clause).
Walls, gates, rams and trebuchets do not exist in this roster.
Acquisition is idle-only: an explicit order always wins, and
villagers never auto-acquire. Since the orders & stances package
(2026-10-22, CMB-09/10/11) acquisition is stance-gated and also
runs under attack-move and patrol orders — a Stand Ground unit
(the starting Scout's default) acquires only inside its attack
range, a No Attack unit never acquires, and Scouts acquire like
any military unit within their stance. Since Teams T3a
(2026-11-05, NET-11) the chain's "enemy" is the diplomacy
table's one hostile predicate, consulted at all three
acquisition sites (this unit chain, the building weapons and
the Town Center weapon): under an Enemy row the chain is
exactly the one above; under a Neutral row only the target
side's *military units* qualify (villagers, the Town Center
and buildings are never auto-acquired); under an Ally row
nothing qualifies. Tests: `combat::cmb08_*`,
`orders_stances::*`, `diplomacy_tests::*`. · *Status:* **MATCHES**.

**CMB-09 — Stances govern pursuit, not damage.** Four stances:
*Aggressive* — pursue targets indefinitely. *Defensive* — engage nearby
enemies, chase only within a leash radius of the unit's post, then return
to post and heal nothing. *Stand Ground* — attack only targets already in
range; never move to engage. *No Attack* — never attack (still flees
nothing; just stands). Defaults: military units Aggressive; the starting
Scout is Stand Ground. (Exact leash distances are UNVERIFIED anywhere
public — they are adopted tuning constants, recorded in the data table as
design decisions, not reference facts.)
*Source:* MECHANICS-STUDY §9.1; GAP 2.6; wiki, "Unit stance" (Age of
Empires II), fetched 2026-10-22 — Aggressive: "units move without
limitation and will follow enemy targets in LOS and range until they
are killed"; Defensive: "units attack any unit in their range, and
will follow for a certain number of tiles before returning to their
original position"; Stand Ground: "units do not move to attack but
will attack any enemy in their range"; No Attack: "units do not
automatically attack unless ordered" — and the same page's default:
military units are created Aggressive. · *Impl:* shipped 2026-10-22
(the orders & stances package). Per-unit stance state
(`entity::Stance`, set by the `SetStance` command — military kinds
only, either seat; a setting, never an order: it cancels nothing).
Both starting Scouts spawn at Stand Ground; every other military
unit defaults to Aggressive. The stance gates *automatic*
engagement only: the acquisition chain (CMB-08) skips No Attack
units outright and shrinks a Stand Ground unit's acquisition radius
from LoS to its attack range; acquisition under attack-move/patrol
orders runs through the same gates. Every auto-acquired or
retaliation target is marked with its provenance (`attack_auto`),
and the chase steps apply the stance to marked targets only —
Stand Ground drops an out-of-range target instead of chasing,
Defensive breaks off at the leash and walks back to its post,
Aggressive chases without limit; an explicit order's target is
followed to the death in every stance. Retaliation is gated the
same way (No Attack never answers; Stand Ground answers only an
in-range attacker). The Defensive post is set when the stance is
issued and moves to the destination of each explicit move order;
when a fight ends (target dead, gone, or leash-dropped) the
standing-order step walks the unit back to its post. The leash is `combat::DEFENSIVE_LEASH` = 12 world units
(3 tiles) — **tuned, UNVERIFIED**, per this rule's own note above:
no public source pins the number, and it is recorded here as a
design decision, not a reference fact (the same disclosure as the
sheep capture radius, AI-06). One wiki clause is NOT modelled: a
Defensive unit "will retreat a few tiles if a ranged unit outside
their LOS attacks them" — no stance in this game flees an attacker
(retaliation answers it instead); recorded as the entry's one
unmodelled remainder. Tests: `orders_stances::*` (the stance
matrix against a lured boar, the leash-and-return pair against an
Aggressive control, the starting Scouts' point-blank fight).
· *Status:* **MATCHES** (from DIFFERS).

**CMB-10 — Attack-move.** Ordered to a point, units move there engaging
every enemy encountered on the way (per stance acquisition, CMB-08),
then hold at the destination.
*Source:* GAP 2.4; the semantics are now evidenced — the official Age
of Empires forums ("Wonky Attack Move", fetched 2026-10-22) state the
expected behaviour: an enemy unit and/or building entering the unit's
LoS is attacked, then the unit resumes toward its destination; the
wiki's "Hotkey" page (fetched 2026-10-22) gives DE's dedicated
attack-move key as R. The conventional definition this rule stated
is the documented one. · *Impl:* shipped 2026-10-22. A standing
order on the entity (`Command::AttackMove`, military units with an
attack row only): the destination resolves exactly like a move
(clamp + blocked-cell snap), the unit walks it while the CMB-08
chain — stance-gated per CMB-09 — acquires en route; after each
fight the standing-order step re-aims the walk, and on arrival the
order completes and the unit holds. Any other order (Move, Attack,
Gather, Stop, AutoExplore, patrol) ends it, and it ends any of
theirs; it cancels AutoExplore like every manual order (SEL-17).
Shift-queueable (SEL-12); a queued chain waits behind an active
attack-move until it completes. Client: panel button + the R key
(DE's binding) arm targeting; the destination click drops the
ground click marker (INF-09a). Tests: `orders_stances::*`,
`orders.smoke.mjs`. · *Status:* **MATCHES** (from MISSING).

**CMB-11 — Patrol.** A patrol order loops the unit between two (or a
chain of) points indefinitely, engaging enemies it encounters like
attack-move, and returns to the patrol path after each engagement.
*Source:* MECHANICS-STUDY §9.1; GAP 2.5; GameFAQs, Age of Kings
strategy guide (fetched 2026-10-22): the unit "moves back and
forth between its current position and the designated point",
attacking hostiles it detects, and "way points also work with
patrols — hold down shift and designate few points". · *Impl:*
shipped 2026-10-22. `Command::Patrol` installs the loop
[current position, resolved destination] on the entity; the
standing-order step advances legs (an unreachable leg is skipped,
one A* attempt per tick — the combat chase's failure discipline),
and the CMB-08 chain engages en route exactly as attack-move.
A further patrol order on a patrolling unit APPENDS its point to
the loop — directly, or through the queue (a patrol point queued
behind an endless loop could never execute, so queueing one
appends at once instead). The loop's legs render as waypoint
pennants (INF-09) and a patrolling unit is never idle (SEL-09).
Any other order ends the patrol; Stop ends it too. Client: panel
button arms targeting; Shift keeps the arm so legs chain click by
click. Tests: `orders_stances::*`, `orders.smoke.mjs`.
· *Status:* **MATCHES** (from MISSING).

**CMB-12 — Friendly fire only where flagged.** Ordinary attacks never
damage friendly units. Attacks flagged as blast in the data (Mangonel
line, Bombard Cannons, Cannon Galleons, Warwolf Trebuchets) damage
*everyone* in the blast, friend or foe — Scorpions are notably not
flagged.
*Source:* MECHANICS-STUDY §2.3. · *Impl:* shipped for the ordinary half
(M3) — no attack damages a friendly unit, mishits included (PRJ
resolution only ever selects non-friendly bystanders). No blast-flagged
weapon exists yet. · *Status:* **MATCHES** (for the shipped weapon set).

**CMB-13 — Mishits deal half.** A projectile that strikes a unit other
than its intended target deals 50% damage to that unit (certain units are
exempt by data flag — e.g. rams take structured reduced projectile damage
via their armor row instead; see MECHANICS-STUDY §1.3 ram armor). The 50%
is the k_miss multiplier of CMB-01: it composes with elevation **before**
the minimum-1 clamp (wiki, *Attack* — `Damage = max(1, k_ele × k_miss ×
…)`; wiki, *Armor class* steps 5–6 — both fetched 2026-10-22), so a
mishit whose pre-clamp value is 0.5 deals 1, never 0.5.
*Source:* MECHANICS-STUDY §2.3; wiki, *Attack* and *Armor class*
(2026-10-22) for the composition order. · *Impl:* shipped (M3) —
projectile impact resolution (PRJ-01) flags non-intended targets;
`apply_hit` composes the full hit in `compute_damage_hit` (elevation ×
mishit × Σ, one clamp at the end). Before 2026-10-22 the halving was
applied after `compute_damage_elev`'s clamp, so a mishit of a full-1 hit
dealt 0.5 — fixed and pinned by regression tests in `combat.rs` (the
mishit-at-full-1 case, the full-armor Σ = 0 case, elevation × mishit
composition, and the fractional-HP death boundaries of CMB-02); the
exemption is a data flag. · *Status:*
**MATCHES**.

**CMB-14 — Death frees everything.** On death, a unit's population is
freed the same tick, its orders and carried resources vanish with it (a
killed villager's load is lost, not dropped), and any garrison inside it
(transport, ram) is handled by the container rules (GAR-03 analog: ram
passengers eject; transport cargo dies with the ship — GAR-10). The
corpse is a client-side cosmetic with a decay timer, not sim state.
*Source:* MECHANICS-STUDY §9.4 (population timing); GAP 6.1. · *Impl:*
the death sweep (CMB-02) frees population, orders and carry the same
tick — but the entity record stays as a *tombstone* (ids are never
reused; the record is hashed state) instead of being removed from the
Vec, recorded in ARCHITECTURE.md. Garrison effects have no instance
(no garrison). · *Status:* **MATCHES** (from DIFFERS — audited
2026-10-29 by the bot loop, fidelity-audit Package A, on the MOV-04
precedent: every observable clause of this rule holds — population
is freed the same tick, orders and carry vanish with the unit, and
the tombstone is out of play in every observable way (no motion,
work, targeting, population or rendering; ARCHITECTURE.md). The
tombstone is an internal representation (stable ids / hashed state),
not a behavioural difference: it is pinned by
`sim/tests/combat.rs::villager_dies_to_boar_population_drops_tombstone_stays`
("death must free the pop slot the same tick"). The garrison clause
has no instance yet — the same no-instance pattern as CMB-15.)

**CMB-15 — Buildings burn, then free their ground.** A destroyed building
is removed, its footprint freed for pathing and placement, its queue
cancelled (no refund — the buildings are gone), its garrison ejected
alive (GAR-03), and its support (BLD-08) withdrawn. Technologies it
already researched persist for the owner.
*Source:* GAP 4.19–4.20; GAR-03. · *Impl:* shipped (M5) — destruction
removes the record, frees the footprint cells, drops the queue without
refund, withdraws support, and leaves the owner's researched
technologies untouched. Garrison ejection has no instance (no
garrison exists). · *Status:* **MATCHES**.

**CMB-16 — Attack ground.** Certain siege units can be ordered to attack
a *point*: projectiles land there with their blast (PRJ-07) whether or
not a unit stands there. This is also how Onager-line units fell trees
(MAP-04).
*Source:* GAP 2.3; wiki, Attack (Mangonel-line behavior). · *Impl:*
shipped 2026-10-31 (Castle P4b) — `Command::AttackGround { entity, x, y }`
(lockstep tag 38) stores the point in `Entity::attack_point`, mutually
exclusive with entity/building attack orders; `attack_ground_step` in
`combat.rs` mirrors `attack_step` with the point as target — the
[range_min, range_max] band is enforced, a dead-zoned Mangonel backs off
to a stand point near max range, path failure clears the order — and the
bombardment is standing: it fires on the point until the order is
replaced. `QueuedOrder::AttackGround` (tag 7) queues it under SEL-12.
The Mangonel (`EntityKind::Mangonel`, tag 18) is the first attack-ground
weapon; its stones fell trees through the shared blast helper (MAP-04).
Tests: `siege_p4b_tests` (standing bombardment on bare ground, both
seats, queued execution and replacement, min-range refusal). ·
*Status:* **MATCHES**.

**CMB-17 — The Petard.** The Castle's demolition unit: a suicide
infantry whose only attack is its own detonation. *The Petard row
(current DE, Age of Empires II wiki, "Petard", via the Castle Age
dossier, fetched 2026-10-22):* trained **only at the Castle**,
65 food / 20 gold, 25 s train, Castle Age; HP 50, speed 0.8,
LoS 4, armor 0 melee / 2 pierce; attack 25 melee with **+900 vs
Walls & Gates, +500 vs Buildings (standard), +100 vs Castles,
+60 vs Siege** (the siege row is inert until a siege kind exists
— Castle P4); **blast radius 0.5 tiles**. Reaching and striking
its target is its death: the strike lands on the primary target,
then the detonation applies the same attack table to everyone
else within the blast radius — the Petard is a blast-flagged
weapon under CMB-12, so friend and foe alike are hit — and the
Petard is removed. A strike that whiffs (target out of reach at
the landing tick, CMB-06) does not detonate it.
*Impl:* shipped 2026-10-29 (Castle P3a) — `EntityKind::Petard`
(tag 15, append-only) with its row in `units.rs`;
`BuildingKind::Castle` (tag 15) is its only trainer
(`BuildingKind::trains` + the Castle `train_age`);
`Sim::petard_detonate` in `combat.rs`, called from both melee
strike resolutions (unit and building targets), applying
`apply_hit` / `damage_building` in ascending-id order inside
`PETARD_BLAST_RADIUS` and consuming the Petard (HP 0 — the
death sweep removes it the same tick). The Castle class
(`classes::CASTLE`) is the Castle building's membership in
`building_spec`, beside All/Standard Buildings; `classes::SIEGE`
ships with no member, as data for P4. Tests:
`sim/src/castle_p3_tests.rs` (the row, the Castle-only training
route with exact charges, the bonus table measured through the
damage formula, the wall kill, the blast's friendly fire).
· *Status:* **MATCHES**.

---

## 9. Projectiles & ballistics

**PRJ-01 — Projectiles are simulated entities with fixed trajectories.**
An arrow/bolt/stone is spawned at release with a fixed target point and a
precomputed flight time; it travels ballistically and resolves on arrival.
There is no homing and no mid-flight retargeting.
*Source:* MECHANICS-STUDY §2.3, §10.3 (flight time precomputed in ticks at
spawn). · *Impl:* shipped (M3) — a projectile list in sim state (hashed),
each record (spawn tick, impact tick, origin, target point, weapon row,
intended target id); iteration in spawn order after entity-id order
(MECHANICS-STUDY §10.3). · *Status:* **MATCHES**.

**PRJ-02 — Flight time comes from distance ÷ projectile speed at spawn.**
Each weapon has a projectile-speed stat. The generic arrow speed is
DOCUMENTED at 7 tiles/s — the speed of archers', arrow towers' and
Spanish cannon galleons' projectiles (AoE wiki projectile data, via the
Age of Empires forum's projectile-speed discussion; the Krepost
article likewise lists "Projectile Speed: 7"). Individual weapons
carry their own documented figures where they differ: Mangonel stone
3.5 tiles/s, Scorpion bolt 6 (NamuWiki, Cannon Galleon — "6 for
Scorpion projectiles"; official forum, "The state of Scorpions"), the
fire ships' flame 3 (Fire Ship stat blocks copied from the .dat in
official-forum discussion, cross-checked field-by-field; the wiki's
Siphons charge is likewise 3), Janissary bullet 7.5, and Town Center
arrows 8 tiles/s since update 153015 (raised from 7; the same update
raised the TC projectile SIZE to 0.15 — recorded here, not modelled:
the sim has no projectile-size field). Elevation difference does not
change flight time in the documented model.
*Source:* MECHANICS-STUDY §10.4 (#12); AoE wiki (Update 153015
changelog; Krepost article; Siphons article); Age of Empires forum,
"Gunpowder Projectile Speed" and "The state of Scorpions"; NamuWiki,
Cannon Galleon. · *Impl:* shipped (M3) — ceiling division at spawn;
the value lives in the weapon row. *Closed 2026-11-16 (PRJ-02/PRJ-04
package, with the sk-09 correction of the same day):* the adopted
7.5 tiles/s generic constant is replaced by the documented values —
30_583 bits (floor(7 × 4 × 65536 / 60)) on every arrow row and arrow
building weapon, 34_952 bits (8 tiles/s) on the Town Center weapon,
26_214 bits (6 tiles/s) on the Scorpion, 13_107 bits (3 tiles/s) on
the fire line; rows that record adopting the Archer's / generic
constants (Skirmisher, Cavalry Archer, Galley line) follow the
generic, as their row docs state; the Mangonel's documented 3.5 was
already exact. The Dock keeps the generic 7: update 153015 names
Town Center arrows specifically. The flame is never led by
Ballistics (PRJ-05 interaction): in the reference the flame
projectile tracks its target, so the tech neither applies nor is
needed — `resolve_strike` exempts the fire line from the led aim.
Pinned by `projectile_tests` (row constants; exact flights — 35 ticks
at 4 tiles on the unit and building release paths, 71 ticks for a
Scorpion at 7 tiles, 51 ticks for the flame at 2.5 tiles; the flame's
no-lead pin under Ballistics). · *Status:* **MATCHES**.

**PRJ-03 — Accuracy is one roll per shot, at release.** A ranged attack
rolls once against the attacker's accuracy (Archer 80/85/90% by tier,
Skirmisher 90%, Cavalry Archer 50%, Hand Cannoneer 75%, Thumb Ring →
100% for archers — MECHANICS-STUDY §2.3) to decide whether the projectile
flies true to its aim point or scatters (PRJ-04). The roll is drawn from
the sim RNG in fixed iteration order (ascending attacker id, then
projectile spawn order) — this is the first gameplay RNG consumer and the
reason SIM-04 exists.
*Source:* MECHANICS-STUDY §2.3, §10.3. · *Impl:* shipped (M3) — the draw
happens in the combat phase inside `tick()`, never at command time
(commands may arrive in any real-time order across clients; the draw
must not). · *Status:* **MATCHES**.

**PRJ-04 — Misses scatter around the aim point.** A failed accuracy roll
(or a target that moved away, PRJ-06) puts the impact at a scattered
point around the aim point. The scatter geometry is DOCUMENTED (the
AoE2 info sheet's accuracy model): a miss lands uniformly in the
SQUARE centred on the aim point whose side is the weapon's dispersion
("accuracy error width") × the shot's range — e.g. dispersion 0.1 at
10 tiles lands up to 0.5 tiles away per axis. Dispersion is per-weapon
data: 0.33 for any archer type, 0.75 for gunpowder units and camel
archers, 0.5 for the Arambai, 0.2 for Trebuchets, 0.1 for cannon
galleons / turtle ships. (The wiki's Accuracy article names the
per-unit "dispersion attribute"; its Hand Cannoneer changelog shows
that attribute carrying per-unit values — 0.75 → 0.5 in update 50292.)
*Source:* MECHANICS-STUDY §2.3, §10.4; AoE2 info sheet (aoe2sheet),
accuracy error width; AoE wiki, Accuracy. · *Impl:* shipped (M3) —
scatter from two further RNG draws in the same fixed order (PRJ-03);
fixed-point integer math — never float sin/cos in the sim. *Closed
2026-11-16 (PRJ-02/PRJ-04 package):* the adopted fixed 0.5-tile radius
is replaced by the documented model — half-side = dispersion ×
distance / 2 per axis, uniform per axis (the square the sheet
describes), computed at all three release paths from the shot's
distance to the aim point via `Sim::scattered_impact`; archer-type
rows and the arrow building weapons carry dispersion 0.33 (21_626
bits); zero-dispersion rows (the fire ships' spray) are unchanged in
behaviour, and the draw count per miss is unchanged (two), so SIM-04's
discipline is untouched. Pinned by `projectile_tests` (the half-side
law including the sheet's own worked example; behavioural bounds at
4 tiles on the unit and building release paths). · *Status:*
**MATCHES**.

**PRJ-05 — Ballistics leads the target; without it, aim is at the
release-time position.** Aiming is decided once, at release: with the
Ballistics technology, the aim point is the target's position led by its
current velocity over the flight time; without it, the aim point is where
the target stood at release. There is no other target leading.
*Source:* MECHANICS-STUDY §2.3. · *Impl:* the no-Ballistics half ships
(M3) — aim is fixed at the target's release-time position, always.
*Closed 2026-10-30 (Castle P3c):* Ballistics lands at the University
(TechId 20; 300 W / 175 G, 60 s) — `Sim::ballistics_aim` computes the
led aim point from the target's current velocity over the flight time
(the release's own distance ÷ projectile speed, ceiling), in fixed
point, and all three ranged release paths use it when the shooter's
owner has the tech: entity ranged strikes (`resolve_strike`), placed
building weapons, and the Town Center's garrison arrows
(`tc_weapon_release`). A miss scatters around the led aim; building
targets are never led (they do not move). Without the tech every path
is byte-identical to before. Pinned by `university_p3c_tests`
(exact aim math; a Watch Tower's first shot at a crossing scout —
release-point aim without the tech, a multi-tile eastward lead with
it). · *Status:* **MATCHES**.

**PRJ-06 — Moving targets dodge geometrically.** A hit on a moving target
is never re-rolled: if the target has left the impact point (true or
scattered) when the projectile arrives, the projectile hits ground (or a
bystander, CMB-13) instead. This is what makes staggered formations and
zig-zag micro work, and it applies even to 100%-accuracy Thumb Ring
archers.
*Source:* MECHANICS-STUDY §2.3 (explicit: accuracy % is measured against a
stationary target). · *Impl:* shipped (M3) — impact resolution tests
"intended target within its radius of the impact point" — nothing else.
· *Status:* **MATCHES**.

**PRJ-07 — Blast damage falls off and rolls per unit.** Weapons with a
blast radius damage every unit in the radius at impact, at the weapon's
blast fraction of full damage (Mangonel-line: distance-tapered from 100%
at center; War Elephant 50%; Armored Elephant 33%; Battle Elephant 25% —
MECHANICS-STUDY §2.3). For blast weapons, accuracy is rolled per unit in
the blast rather than per shot; the primary target takes the full
computed damage.
*Source:* MECHANICS-STUDY §2.3 (radii: Mangonel 1.0, Onager 1.25, Siege
Onager 1.5 tiles; fractions as above). · *Impl:* shipped 2026-10-31
(Castle P4b) — `apply_blast` / `resolve_blast` in `combat.rs` resolve a
blast impact in ascending id order (entities, then buildings, then tree
nodes), so the per-unit accuracy-roll draw order is id order, fixed by
construction; every unit in the radius rolls, the primary included —
its distinction is the taper factor, not a roll exemption. The
Mangonel-line taper is linear, factor 1 − distance/radius (buildings
measure to the footprint edge; a building primary takes factor 1),
composed inside the CMB-13 clamp by `apply_hit_tapered` /
`damage_building_tapered` (a participating attack still deals its
minimum 1). The Mangonel row carries blast radius 1.0 tile and 5
secondary projectiles dealing a flat 1 damage to everything in the
radius after the main application (wiki, Mangonel, update 153015
changelog). The Petard keeps its pre-P4b untapered, roll-free mode
through the same helper — its numbers are unchanged. The DE "delete
trick" (full damage out to half radius) is a reference bug and is not
reproduced; the taper above is the documented model. Tests:
`siege_p4b_tests` (center full damage, half-radius taper, friendly
fire, outside-radius spare, building pair, tree felling). ·
*Status:* **MATCHES**.

**PRJ-08 — Minimum range is a dead zone.** A ranged unit or building
cannot fire at targets closer than its minimum range (Mangonel 3,
Skirmisher 1, Scorpion 2, towers/Castle 1, archers 0 — MECHANICS-STUDY
§2.3). The Murder Holes technology removes building minimum range.
Targets inside the dead zone must be engaged by moving away (ranged
units do so automatically when able) or not at all.
*Source:* MECHANICS-STUDY §2.3. · *Impl:* shipped for the first
minimum-range weapon (2026-10-22, the Spearman/Skirmisher package):
the range band is data (`range_min` in the unit row — the
Skirmisher's 1 tile; every other shipped row keeps 0, the Archer's
included) and the band is enforced at all three gates — attack_step
fires only inside [range_min, range_max] and repositions a
dead-zoned attacker to a stand point in its band (or clears the
engagement when none paths), a pending shot whose target has
closed inside the dead zone by its landing tick is never released
(no projectile, no RNG draw), and building attacks measure the
band from the footprint's edge, with the approach stand-off at
range_min + margin. No ranged *building* ships yet, so building
minimum range and Murder Holes remain unobservable rather than
wrong. · *Status:* **MATCHES**.

**PRJ-09 — Some projectiles pass through.** Scorpion bolts damage every
**enemy** unit along their path: the targeted unit takes full damage,
every other enemy unit the bolt touches takes half. **Friendly units
take nothing** — pass-through damage never causes friendly fire, for
the owner's own units or allies'. That is the whole distinction from
blast (CMB-12): Mangonel-line, Bombard Cannon and the other
blast-flagged weapons hurt everyone in the area; the Scorpion's line
hurts only enemies. The bolt's line is 0.1 tiles wide (projectile
size) and the bolt keeps travelling up to 3 tiles past its maximum
range. Ordinary arrows stop at the first unit at the impact point.
*Source:* corrected 2026-10-22 (verification sweep) — this entry
previously claimed friend and foe alike take pass-through damage,
following MECHANICS-STUDY §2.3; that claim is false for current DE
and is superseded. wiki, Pass-through damage: "Unlike Area of
Effect attacks, pass-through damages do not cause friendly fire",
and "The unit being targeted receives full damage as usual, whereas
the units not being the targeted receives 50% damage"; wiki,
Scorpion (Age of Empires II): bolts "cause damage to multiple units
in a straight line, although only the targeted unit gets full
damage; all other units hit only get half damage. Unlike Mangonels,
they do not damage friendly units"; wiki, Heavy Scorpion states the
same exemption; wiki, Area of Effect's friendly-fire list (Mangonels,
Bombard Cannons, Cannon Galleons, Dromons, Turtle Ships, Warwolf
Trebuchets) omits Scorpions. Projectile size 0.1 tile per the
Scorpion article's changelog ("Scorpion projectile size increased:
0.025 → 0.1 tile"); the 3-tiles-past-range travel is the Scorpion
article's figure — the generic Pass-through damage article says 2
tiles for projectiles in general, a recorded discrepancy; the
Scorpion-specific value governs this entry. No DE patch note
changes Scorpion friendly fire (the article's changelog through
update 153015 lists none). · *Impl:* shipped 2026-11-03
(Castle P4c) — the `pass_through` flag in the weapon row (the
Scorpion's, `units.rs`); `resolve_pass_through` in `combat.rs`
resolves a bolt impact as the segment from its spawn point
through the impact point, extended to the weapon's maximum
range + 3 tiles of travel, walking candidates in ascending id
order: friendly-owned units are skipped entirely (CMB-12's
exclusion — no damage, no roll, and they do not stop the
bolt), the intended target takes the full table through
`apply_hit`, and every other enemy takes the half application
(the mishit composition inside the CMB-13 clamp). A candidate
is hit when its collision circle meets the segment — its own
radius plus the bolt's 0.1-tile projectile size. Placed
buildings are never pierced: a bolt aimed at one resolves as
an ordinary building shot, and the Town Center (an entity in
this architecture) is passed over unless it is the bolt's own
target. No RNG draws happen in the walk — the shooter's
accuracy roll was the release's (PRJ-03). The Scorpion's
documented (MELEE, 0) pair and +1 vs Rams row ride its attack
table; the Ram armor class (cls::RAM) ships in the same slice
on the Battering Ram's row, whose SIEGE membership is
unchanged. Tests: `siege_p4c_tests` (row and damage-table
pins — 4 a bolt vs a Battering Ram —, line primary full /
secondary half, friendly untouched mid-line, overtravel to
+3 tiles and not beyond, building shot not pierced, dead-zone
reposition, bit-identical replay). · *Status:* **MATCHES**.

**PRJ-10 — Projectiles ignore terrain height for targeting.** Height
enters projectile combat only through the damage multiplier (CMB-01)
comparing attacker and target elevation. There is no line-of-sight ray
blocking by hills (VIS-05) and no plunging-fire bonus.
*Source:* MECHANICS-STUDY §1.4; OPENAGE-RESEARCH §2.3. · *Impl:* nothing
is built — the impact test (PRJ-06) is purely positional, and no
elevation exists to compare. · *Status:* **MATCHES** (recorded to
prevent an occlusion implementation).

---

## 10. Unit classes & counters

**CLS-01 — The class taxonomy is data.** Every unit and building belongs
to a set of armor/attack classes (base classes: Melee, Pierce, All
Buildings, Standard Buildings, …; unit classes: Infantry, Archery, Cavalry,
Siege, Ships, Monks, Villagers, …; building classes: Towers, Castles,
Walls & Gates, …; Gaia classes: Huntable and Predator animals — the full
ID table is MECHANICS-STUDY §1.3). Membership drives the damage formula
(CMB-01/03), acquisition rules (CMB-08), and tech patching (TEC-06).
*Source:* MECHANICS-STUDY §1.3. · *Impl:* shipped (M3) — membership as a
bitset on the unit table row in `classes.rs` (13 classes); buildings
carry their classes in the building table. The Spearman/Skirmisher
package (2026-10-22) adds three classes for the new units'
documented rows — Elephant and Ship (data ahead of any member
kind, the same posture Camel held before it) and Skirmisher (the
unit's own membership beside Archery) — 16 classes in all. ·
*Status:* **MATCHES**.

**CLS-02 — Counters are emergent from bonus rows.** There is no
"Pikeman beats Knight" code anywhere: a counter exists exactly where a
unit's attack table carries a bonus against a class the victim belongs
to (Spearman-line +22 vs Cavalry being the canonical case). Balance work
edits tables; the engine never branches on unit *identity* for damage.
*Source:* MECHANICS-STUDY §1.2, §3 (line tables carry the bonuses). ·
*Impl:* shipped (M3) — CMB-01's shape enforces it: attack data is
(class, value) pairs (the Archer's anti-spearman row, the Boar's
anti-cavalry rows), so there is nothing else to branch on. The
canonical counter itself shipped 2026-10-22: the Spearman's full
documented table (+15 vs Cavalry, +15 vs Elephant, +12 vs Camel —
the current-DE value; the study's +9 is the superseded pre-5.6
one — +9 vs Ships, +1 vs Shock Infantry, +1 vs Standard
Buildings) and the Skirmisher's (+3 vs Archers, +3 vs Spearmen,
behind 0/3 armor) are rows in `units.rs`, measured in-sim by the
`new_units_tests` suite. · *Status:* **MATCHES**.

**CLS-03 — Line upgrades transform existing units in place.** When a unit-
line upgrade research completes (Militia → Man-at-Arms, Archer →
Crossbowman, …), every owned unit of the old tier instantly becomes the
new tier, keeping its position, HP *fraction* behavior per the new max
(the standard: current HP is kept, max rises — units do not heal from
upgrading), orders, and stance. New production uses the new tier.
*Source:* GAP 5.2 (unit upgrade lines); standard reference behavior. ·
*Impl:* shipped for the first line (M6, Man-at-Arms at the Barracks) —
on completion the sim sweeps the owner's Militia in id order and swaps
their kind; kind is hashed state, the sweep order is fixed, current HP
is kept while the max rises, and new production spawns the new tier.
· *Status:* **MATCHES**.

**CLS-04 — Some bonuses arrive free with the Age.** A few units change
stats automatically when their owner advances an Age, with no research:
Scout Cavalry gains attack, speed (1.2 → 1.55), and LoS on reaching
Feudal. These are age-keyed patches in the unit's data row, applied by
the same mechanism as BLD-11.
*Source:* MECHANICS-STUDY §3.6, §4.1 (Scout line note). · *Impl:*
shipped (M6) — the Scout's Feudal layer (attack 3→5, speed 1.20→1.55
tiles/s, LoS 4→6 tiles) is applied in `Sim::stats_for`, the same lookup
the tech patches use; no special code. · *Status:* **MATCHES**.

**CLS-05 — Villagers are civilians with a weak attack.** Villagers carry
a small melee attack (3, plus bonuses vs a few classes — MECHANICS-STUDY
§3.1) and use it when ordered to attack or set on an animal; they are
never treated as military by stance defaults (CMB-09) or the idle-
military key (SEL-09). Their attack upgrades come from their own data
row and Loom (villager HP/armor/speed tech), not from the infantry lines.
*Source:* MECHANICS-STUDY §3.1; GAP 2.15. · *Impl:* shipped — the
villager row carries its 3 melee attack and fights as an ordinary melee
attacker when ordered; it is excluded from the idle-military key and
from military acquisition; Loom patches its row through TEC-06. (The
study's minor villager bonus rows are not in the table.) · *Status:*
**MATCHES**.

**CLS-06 — Kings and heroes are special entities.** A King is a unit
whose death eliminates its owner in Regicide (VIC-06); heroes (scenario
units) regenerate HP and are conversion-immune (MNK-08). Both are data
flags, not kinds with special code paths beyond those two rules.
*Source:* GAP 5.4; wiki, Conversion (hero immunity); wiki, Hero
(hero-mode bits 2 + 4); wiki, King; wiki, Garrison. · *Impl:* flags in
the unit row: `regicide_unit`, `immune_conversion`, `regenerates`
(HP-per-minute column — re-dimensioned from HP/s, since the
documented hero rate 30 HP/min = 0.5 HP/s is not representable as an
HP/s integer). The columns and the King's row shipped with Package C
(the VIC-06 slice, 2026-10-29); `immune_conversion` has been read by
the conversion eligibility gate (`Sim::eligible_target`, MNK-08)
since Castle P5b. The CLS-06 landing completes the rule: the
regeneration phase (`Sim::regen_tick`, GAR-04-pattern remainder
accumulator, hashed behind marker 0xCB only while nonzero) reads
`regenerates` — a rate-30 hero gains exactly 30 HP in exactly
3 600 ticks, capped at max HP, dead/contained skipped, stacking
with monk and shelter healing; one documented hero subject exists,
**Liu Bei** (kind 34; HP 425, armor 3/3, attack 15 melee +3 vs Shock
Infantry, RoF 2.0 s, speed 0.9, LoS 5; classes Infantry + Heroes &
Kings + Unique Units; wiki, Hero + Liu Bei, and the Counterforge
unit page, fetched 2026-11-22) — test/scenario-spawn only, never
trainable, no panel button, client reuses the Man-at-Arms sprite;
the King (75 HP, no attack, 0/0, 1.32 tiles/s, LoS 6, no
regeneration) now garrisons as a foot unit in the Town Center,
towers and the Castle, with the documented Ram exclusion on the
`GarrisonRef::Unit` arm of `can_garrison`. Out of this rule's text
and not blocking it: hero-mode bits 8/16/32/64, Liu Bei's healing
aura (trainable-hero content), Regicide's starting Castle / Treason
(VIC-06's own delta). · *Status:* **MATCHES**.

**CLS-07 — Ships are a separate combat ecology.** Ship classes (Ships,
Fire Ship, Turtle Ship, …) interact through their own bonus rows; ship
armor values and the Fire Ship's short-range spray follow the same
CMB-01 math on water (MOV-11). Demolition Ships are blast units whose
attack is their own destruction. *Amended (Water W3, 2026-11-06) to
the current DE ecology:* the Update 169123 naval overhaul abolished
almost all inter-ship bonus rows — ship combat is now the base attack
(pierce for the Galley line, melee for the Fire, Demolition and Hulk
lines) plus a single surviving bonus family, the **Long-Ranged
Warship** class (genie class 60: +4 to Galleys, +1 to Fire Galleys),
and one armor class, **Fire Ship** (genie class 41, carried by the
Fire Galley line; the anti-fire bonus is +1 — e.g. the Hulk's). The
Fire Galley's spray is an ordinary fast melee strike (2 melee, 0.25 s
reload, range 2.5), not a per-tick damage model. Demolition blasts
take the inverse friendly-fire profile of CMB-12: they hurt enemies
only. The dossier is `skirmish-study/water/WATER-SPEC.md` §3.
*Source:* MECHANICS-STUDY §1.3 (ship classes), §3 (naval lines via GAP
6.10); Update 169123 (official preview + wiki) for the amended
ecology. · *Impl:* nothing structural — classes + domain data. Water
W2a (2026-11-05) lands the first member: the Fishing Ship carries
the SHIP class (the §0.5 membership pin in
`sim/src/entity.rs` — post-169123 the Fire Galley exception no
longer exists, so the class applies uniformly), and the Dock's
shelter arrows and the Watch Tower's anti-ship row now have a
target. Water W3a (2026-11-06) lands the Feudal combat set at the
Dock: **Galley** (kind 24; 6 pierce, +4 vs Long-Ranged Warships —
the Galley line carries that class itself — +6 vs buildings / +3
vs rams ADOPTED from the War Galley's pinned comparison row),
**Fire Galley** (25; 2 melee spray at RoF 0.25 / range 2.5, +1 vs
Long-Ranged Warships, classes SHIP + FIRE_SHIP), **Demolition
Raft** (26; 65 melee blast, radius 2.5 tapered, enemies-only —
detonates on a landed strike or, attribution allowing, when an
enemy kills it; the deleted-raft case is deliberately not
reproduced, see the W3a handoff) and **Hulk** (27; 4 melee, +1 vs
the FIRE_SHIP class). Two new armor classes ride along:
LONG_RANGE_WARSHIP 22 and FIRE_SHIP 23 in `classes.rs`. The
Feudal Blacksmith/Ballistics patch rows land with them: Fletching
swaps the Galley's attack table (+1 pierce, +1 range) and Forging
the Hulk's (+1 melee), and Ballistics reaches the Galley line
through the generic PRJ-05 lead. Water W3b (2026-11-06) lands
the Castle Age set and completes the rule as documented for
the generic roster: **Medium Warships** (TechId 47, Dock,
Castle Age, 150 W / 100 G, 50 s — re-pinned at W3b Passo 0)
converts standing hulls in place and later production spawns
at the Castle tier (the CLS-03 pattern) — the Galley, Fire
Galley and Hulk lines; the Demolition line converts under its
own research (the split below): **War Galley** (28;
125 HP, 0/4, 7 pierce, +5 vs Long-Ranged Warships ADOPTED —
the Galley's +4 plus the article's +1 anti-ship delta — +6
vs buildings / +3 vs rams pinned for this tier, range 6,
LoS 8), **Fire Ship** (29; 120 HP, 2/4 — the pierce cell is
blank in the fresh Ship list, 4 ADOPTED from the preview data
and the Fire Galley's own — 3 melee spray-as-data at range
2.5 / RoF 0.25, +2 vs Long-Ranged Warships ADOPTED on line
continuity, speed 1.47), **Demolition Ship** (30; 50 HP, 1/0,
80 melee as its blast — radius 3.0 tiles at 100% across, NO
taper, enemies only, on the shared blast helper beside the
Raft's tapered profile; the fresh Ship list's 95 for this row
conflicts with the SPEC's 80 from the Update 169123 article
and is recorded in the W3b handoff, not averaged) and **War
Hulk** (31; 110 HP, 4/1 per the article's update-185872
changelog, 4 melee +1 vs the FIRE_SHIP class, RoF 1.5). The
tier patch rows ride the same swaps (Fletching → War Galley,
Forging → War Hulk). Two divergences were recorded at W3b,
not hidden: current DE upgrades the Demolition Raft through
a SEPARATE Dock technology of the same cost, where the
dossier folded all four lines into Medium Warships, and the
Ballistics lead on the Fire line still rides the generic
PRJ-05 release — its post-overhaul applicability remains
UNVERIFIED, as W3a left it. **The first divergence is CLOSED
(2026-11-16, Claudio's DE rule):** Medium Warships no longer
touches the Demolition line; the line converts under its own
Dock technology, **Demolition Ship** (TechId 57, Dock,
Castle Age, 150 W / 100 G, 50 s — the official update-169123
preview's row, its research time mirroring Medium Warships),
converting standing Rafts in place and later production at
spawn, exactly the CLS-03 pattern restricted to this line. The Imperial tiers (§3.4 of the
SPEC) are a later slice, outside this rule's documented
generic-roster scope as landed. **Water W5 extension (2026-11-06): the class's technology half lands** — Careening (University, Castle, 100 F / 200 G: ships +1 pierce armor) and Clinker Construction (University, Castle, 150 F / 100 W: ships +10% speed) as TEC-06 lookup patches keyed on the SHIP class mask in `stats_for`, so every hull — the Trade Cog included — inherits both from its table row alone. Costs pin to the official update-169123 preview (fetched 2026-11-06; Careening's "changed from 250f 150g → 100f 200g" is explicit there); the two RESEARCH TIMES are UNVERIFIED in every fetched source and ship as a named 40 s placeholder in `tech.rs`, never presented as DE data. Carvel Hull (the Imperial third ship tech) stays out — a W5 non-goal in the execution plan §1.1. **Water W6 extension (2026-11-06): the Imperial University ship trio lands** — Dry Dock (University, Imperial, 200 F / 400 G, 60 s: ships +1 pierce armor only, the further upgrade of Careening — current-DE form; see the correction note below), Carvel Hull (University, Imperial, 350 F / 200 W, 60 s: ships +10% speed, the further upgrade of Clinker Construction) and Shipwright (University, Imperial, 1 000 F / 300 G, 60 s: ship wood cost −20% and ship creation +54% faster at the Dock, unit heads only — research heads never scale, per the Shipwright article's explicit clause). The stat halves are TEC-06 lookup patches keyed on the SHIP class mask in `stats_for`, layered after the W5 pair in tag order (speeds stack multiplicatively, each step truncating); Shipwright's halves live in `tech.rs` (`train_wood_cost`, read by the afford/spend/refund paths; `shipwright_scales`, read by the Dock's queue-progress step on the Conscription remainder mechanism). Costs/times are VERIFIED at W6 Passo 0 from the wiki Technology table (fetched 2026-11-06) — unlike the W5 pair, no placeholder times. Correction (W6fix, 2026-11-06): Dry Dock is armor-only in current DE — the live wiki's current Dry Dock article reads +1 pierce armor only, its changelog recording that update 169123 removed the speed increase. The W6 build originally shipped the WATER-SPEC §5 dossier form (armor AND +15% speed); that dossier form is superseded by verified current DE, and W6fix removes the speed leg (armor only). Pinned by `sim/src/water_w6_tests.rs` (the trio's rows/chains, the Dry Dock flow, the multiplicative speed stack to the Cog's 10 466 bits with Caravan layered — Caravan → Clinker → Carvel, Dry Dock contributing no speed — Shipwright's exact 72-wood Galley charge, its tick-1403 birth against the 2160 control, and the unscaled 3000-tick research head). · *Status:* **MATCHES**.

**CLS-08 — The Monk class has no attack.** Monks belong to their own
class (which other monks' Atonement and various bonuses key off); their
offense is conversion and their support is healing (§12). A monk never
appears in CMB-08 acquisition as an *attacker*; as a *target* it is an
ordinary unit (and can be killed normally — conversion immunity is about
being converted, MNK-08, not about being attacked).
*Source:* MECHANICS-STUDY §3.8 (monk row: no attack fields); wiki, Monk.
· *Impl:* monk rows carry no attack table; the combat system skips
attack-less kinds in the attacker role automatically. Shipped in
Castle P5a (2026-10-31): the Monk row (kind tag 20) carries the empty
attack table itself, `can_attack` refuses it, CMB-08 acquisition never
picks it as an attacker, and as a target it is ordinary — Light
Cavalry's +10 vs the MONK class lands on it exactly. Pinned by
`monk_never_attacks_but_is_a_normal_target` and
`light_cavalry_bonus_damage_vs_monk` in
`sim/src/monastery_p5a_tests.rs`. · *Status:* **MATCHES**.

---

## 11. Technologies & age advancement

**TEC-01 — Ages advance in a fixed ladder with set costs.** Dark →
Feudal: 500 food, 130 s. Feudal → Castle: 800 food + 200 gold, 160 s.
Castle → Imperial: 1000 food + 800 gold, 190 s. Age research happens at
the Town Center.
*Source:* MECHANICS-STUDY §7. · *Impl:* the age ladder is a tiny data
table keyed by (from-age); the TC queue holds an "age research" entry
like any other (TEC-03). · *Status:* **MATCHES** (the Dark → Feudal
rung ships with M6 at exactly these numbers — 500 food, 130 s; the
Feudal → Castle rung shipped 2026-10-22 in the Castle Age P1 package
at exactly these numbers — 800 food + 200 gold, 160 s, pinned by
`sim/tests/castle_age.rs`; the Castle → Imperial rung shipped
2026-10-29 in the bot-loop TEC-01 package at exactly these numbers —
1000 food + 800 gold, 190 s, TechId tag 18 appended, pinned by
`imperial_age_gates_cost_timing_and_steps` in `sim/src/imperial_tests.rs`: gate
Locked without the TEC-02 Imperial qualification, exact charge,
exact 11400-tick timing, age flip at completion).

**TEC-02 — Age-up requires two qualifying buildings.** Advancing requires
owning any two buildings of the *current* age's tier, with exclusions:
for Feudal, Houses, Farms, walls, and Outposts don't count; for Castle,
walls and towers don't count; for Imperial, a Castle alone suffices, or
any two Castle-Age buildings.
*Source:* MECHANICS-STUDY §7 (requirements pinned, incl. exclusions). ·
*Impl:* shipped for the Feudal rung (M6) — a predicate over the owner's
completed-building set (`BuildingKind::counts_toward_feudal`: the
Barracks and the three camps count; Houses and Farms do not),
evaluated at enqueue time; the client disables the button from the
same rule. The Castle rung shipped 2026-10-22 (Castle P1) on the
same model: `BuildingKind::counts_toward_castle` counts only the
Feudal-born kinds (Archery Range, Stable, Blacksmith) — the study's
"any two Feudal Age buildings" read against its exclusion data
(walls/towers are not in the game; Dark-born kinds no more qualify
a player for Castle than Houses qualify one for Feudal) — with the
staged gate pinned by test (0 after Mill + Lumber Camp, still 0
after a Barracks, 1 after a Blacksmith, 2 after an Archery Range).
The Imperial rung arrived 2026-10-29 with its age (bot-loop
TEC-01 package): `BuildingKind::counts_toward_imperial` holds the
Castle-born kinds (the Castle alone today; the University, Siege
Workshop and Monastery join the set when they land) and
`Sim::imperial_gate_met` applies this rule's clause verbatim — a
completed Castle suffices, or any two Castle-Age buildings.
· *Status:* **MATCHES**.

**TEC-03 — Age research occupies the Town Center.** While an Age is
researching, the TC's queue is busy: villager production queued behind it
waits, and nothing else can be inserted ahead. On completion, the owner's
age flips for the whole empire at once (TEC-04).
*Source:* GAP 5.1; standard reference behavior. · *Impl:* shipped (M6) —
the train queue is a queue of typed entries (unit | technology) per
building, one record type, so stalls (BLD-10) behave identically for
units and research (a technology head is never population-stalled).
· *Status:* **MATCHES**.

**TEC-04 — Age-up applies empire-wide at the completion tick.** At the
tick research completes: building HP/armor columns step up (BLD-11),
automatic unit bonuses apply (CLS-04), and the new age's buildings,
units, and techs unlock (BLD-15) — all as lookups against the owner's new
age, so there is no empire-wide state sweep to get wrong.
*Source:* MECHANICS-STUDY §5 preamble, §7. · *Impl:* shipped (M6) —
age is one field per player; the automatic unit bonuses (CLS-04) and
the unlocks (BLD-15) apply as lookups against the new age at the
completion tick, with no empire-wide sweep to get wrong. The last
piece, the building HP/armor step-up (BLD-11), landed in the
2026-10-21/22 night run on the same lookup model. · *Status:*
**MATCHES**.

**TEC-05 — Research is queued, paid up front, refunded on cancel.** A
technology is researched by one building, one item at a time in its
queue (shared with unit production). Cost is deducted at enqueue;
cancelling any queued item — unit or tech — refunds 100%. Research in
progress when its building is destroyed is lost with the building
(cancelled without refund only in the destruction case — the queue dies
with the building, CMB-15).
*Source:* GAP 5.1; standard reference behavior (queue/cancel model). ·
*Impl:* one queue implementation reused by all production buildings —
units and technologies, Town Center included — since M6; costs flow
through the same atomic stockpile API as everything else (ECO-01).
Cancelling landed in the 2026-10-21/22 night run:
`Command::CancelQueueTc` / `Command::CancelQueueBuilding` remove one
entry by index and refund its exact cost (the precise inverse of the
enqueue spend, for units and technologies alike; cancelling the head
also zeroes its progress); the client renders one cancel chip per
queue entry in the selection panel. Destruction still loses the
queue without refund (CMB-15). · *Status:* **MATCHES**.

**TEC-06 — Tech effects are data patches applied at completion.** A
technology's effect is a named patch: flat additions to attack/armor
values, percentage scalars on rates/speeds/capacities, new ability flags
(Ballistics PRJ-05, Murder Holes PRJ-08), or stat additions (Loom:
villager +15 HP, +1/+2 armor, +0.1 speed). Patches apply to all owned
*and future* entities of the affected rows, and are computed by layering
(base row + line-upgrade row + patch objects) at lookup time.
*Source:* MECHANICS-STUDY §8 (the generic tech list with costs/times/
effects); OPENAGE-RESEARCH §2.7 (patch-object data shape). · *Impl:* the
owner's researched-tech set is hashed per-player state; `Sim::stats_for`
folds the owner's age layer and researched patches into the base row at
lookup time, so no tech is a code branch in the consumers. Shipped
patches (M6) are all flat: Loom (exactly the example above, +0.1 speed
included), Fletching, Scale Mail Armor, Padded Archer Armor, and the
Man-at-Arms line upgrade (CLS-03). The first percentage patch shipped
in the 2026-10-21/22 night run: Wheelbarrow's villager speed × 11/10,
multiplying the layered row in `stats_for` (ECO-03). The Feudal
completion set shipped 2026-10-22 (every value fetched from the Age
of Empires wiki that run, per-tech pages): Forging (Blacksmith,
150 F, 50 s — infantry and cavalry melee attack +1, applied as
attack-table swaps in `stats_for`; bonus pairs unchanged), Scale
Barding Armor (Blacksmith, 150 F, 45 s — cavalry +1/+1 armor),
Bloodlines (Stable, 150 F / 100 G, 50 s — mounted units +20 max HP,
with the completion sweep granting standing units the +20 current
HP, Loom's rule), Double-Bit Axe (Lumber Camp, 100 F / 50 W, 25 s —
wood gather ×120/100), Gold Mining (Mining Camp, 100 F / 75 W,
30 s — gold gather ×115/100), Stone Mining (Mining Camp, 100 F /
75 W, 30 s — stone gather ×115/100) and Horse Collar (Mill, 75 F /
75 W, 20 s — ECO-14). The gather percentages are patches at the
gather lookup (`tech::patched_gather_rate`); cavalry membership
for Forging / Scale Barding / Bloodlines is read off each row's
own class mask, so the patches stay row data, never kind lists.
The University set landed 2026-10-30 (Castle P3c), all as
lookup-time layers of this same shape: Ballistics and Murder
Holes (the two ability flags this rule's text already names —
PRJ-05 / PRJ-08), Masonry (buildings +10% HP, +1/+1 armor,
+3 building armor, walls and farms excluded — layered in
`Sim::building_max_hp` / `building_armor` and the Town Center's
`stats_for` row, with a proportional-HP completion sweep for
standing buildings), Treadmill Crane's construction scalar
(TEC-09) and Fortified Wall's row replacement (BLD-20).
Heated Shot is deliberately absent: its only documented
effect is anti-ship, and this game has no water domain yet —
no button, no patch, no fake effect.
· *Status:* **MATCHES**.

**TEC-07 — Techs chain by prerequisites.** Technologies require an age, a
building, and often a prior tech (Wheelbarrow → Hand Cart; Devotion →
Faith; Double-Bit Axe → Bow Saw → Two-Man Saw). The tech tree UI shows
the whole graph with met/unmet prerequisites (INF-06).
*Source:* MECHANICS-STUDY §8; Technology wiki (full generic list). ·
*Impl:* prerequisite fields in the tech table, evaluated by the same
availability function as BLD-15. Shipped prerequisites are (age,
host building) pairs — the first two links of every chain. The first
tech-to-tech link shipped 2026-10-22 (Castle P1): Hand Cart requires
Wheelbarrow (`TechId::requires_tech`), enforced in the same
`check_research` gate — in Castle Age without Wheelbarrow the tech
reads Locked, distinct from its Age block in Feudal. The Devotion →
Faith link named in this rule's own text shipped in Castle P5f
(2026-11-03): Faith (TechId 42, Monastery, Imperial) requires
Devotion (`TechId::requires_tech`), enforced in the same
`check_research` gate and pinned by `imperial_monastery_gates` in
`sim/src/monastery_p5f_tests.rs`. The last chain this rule's own
text names — Double-Bit Axe → Bow Saw → Two-Man Saw — shipped in
the TEC-07 wood-chain package (bot-loop builder, 2026-11-03):
Bow Saw (TechId 43, Lumber Camp, Castle Age, 150 food /
100 wood, 50 s, requires Double-Bit Axe) and Two-Man Saw
(TechId 44, Lumber Camp, Imperial Age, 300 food / 200 wood,
100 s, requires Bow Saw), both enforced in the same
`check_research` gate and pinned by `sim/src/bowsaw_tests.rs`
(the gates and the research queue flow), with the rows and the
sequential gather-rate stacking (426 → 511 → 613 → 674 bits)
pinned in `tech::tests`. The tree UI (INF-06) exists — it
shipped 2026-10-31 and is MATCHES — and the whole graph, these
two links included, shows there with met/unmet prerequisites.
With every chain named in this rule's text now shipped, the
rule is whole. · *Status:* **MATCHES**.

**TEC-08 — Percent effects apply before armor subtraction; flat effects
are part of the stat.** Where a tech grants "attack +X%", it scales the
attack value before CMB-01's per-class subtraction (e.g. Siege Engineers
+20% vs buildings). Flat blacksmith bonuses (+1 attack etc.) simply add
to the attack/armor stat — both are just patch arithmetic (TEC-06), but
the *order* matters and is fixed here: percentages act on the pre-armor
attack value, per class.
*Source:* MECHANICS-STUDY §1.1 (post/pre-armor clarifications). · *Impl:*
the layered lookup applies flat adds into the stat row before CMB-01
ever sees it — true for every shipped technology (M6). Percentage
patches exist since Wheelbarrow (speed, 2026-10-21/22) and the
gather-rate set (Double-Bit Axe, Gold Mining, Stone Mining,
2026-10-22). The attack half's first consumer landed 2026-11-16:
Siege Engineers (University, Imperial; TechId 53; 500 F / 600 W,
45 s — wiki, Technology table + Siege Engineers article, fetched
2026-11-16) scales the building-class attack pairs ×6/5 (the
Petard, a suicide unit, ×7/5), per class, rounded to the nearest
integer and stored — the reference's damage Step 1 (wiki, "Armor
class": attack multipliers are applied and stored before the
per-class subtraction; the article's worked examples run 7 → 8
and 2 → 2, and the Scorpion article's 3 → 3.6 → 4) — as
precomputed table swaps in the layered lookup (the Forging
pattern), so CMB-01 only ever sees the scaled value: Ram
150 → 180, Mangonel 35 → 42, Scorpion 3 → 4, Petard 500/900/100
→ 700/1260/140. The tech's other legs ride the same lookup:
ranged siege +1 range, rams +1 LoS. GAR-10's passenger bonus
derives over the layered table (a full ram reads 180 + 10 per
passenger). One honest residue: the Demolition line's rows carry
no building-class bonus pair (their damage is the melee base
through the blast — Water W3's model), so the +40% demolition
leg has no bonus pair to scale and is not faked onto the base
pair.
· *Status:* **MATCHES**.

**TEC-09 — Production-speed techs scale work rates.** Technologies like
Conscription (+33% work rate at military production buildings, Siege
Workshop excluded) multiply the *progress rate* of queues in the affected
buildings — units and techs alike in that building. Treadmill Crane
(+20% construction speed) likewise scales BLD-04's rate — and explicitly
not repair (BLD-07).
*Source:* Technology wiki (Conscription, Treadmill Crane entries);
MECHANICS-STUDY §8. · *Impl:* a per-building progress-rate scalar from the
owner's patch set, multiplied into queue progress and build progress —
shipped in the two halves below. ·
*Status:* **MATCHES**.
*Narrowed 2026-10-30 (Castle P3c):* the Treadmill Crane half lands
at the University (TechId 22; 200 W / 50 S, 20 s) — construction
progress accrues at ×6/5 for the owner's builders, carried exactly
by a per-building rate remainder (fifths of a third, hashed only
while nonzero), so five ticks accrue exactly six times the base
thirds; repair never reads the scaled rate (BLD-07's flat rate is
untouched — pinned side by side in `university_p3c_tests`). The
Conscription half (queue progress at military production
buildings) does not exist yet, so the rule stays MISSING.
*Landed 2026-10-30 (Package M):* the Conscription half — Castle,
Imperial, 150 F / 150 G, 60 s, TechId 29, researched at the
Castle itself. The affected set is read from the owner's mask at
progress time (`tech::conscription_scales`): Barracks, Archery
Range, Stable and Castle queues accrue ×4/3, for unit and
research heads alike, carried exactly by a per-building rate
remainder in thirds of a tick (three ticks accrue exactly four;
the remainder rides the building record through save/restore and
is hashed only while nonzero, so a stream that never researches
Conscription stays byte-identical — the golden hash does not
move). The Siege Workshop is excluded by name; the Market and
the Town Center are not military production buildings and never
scale. `conscription_tests` pin the row, the gates and flow,
the exact 3/4 drains, the exclusions at full rate and the
remainder's save round-trip. With both halves in, the rule is
whole.

**TEC-10 — Monastery line (rule-relevant subset).** The Monk technologies
modify §12's rules directly: Redemption (475G, 50 s) unlocks siege/
building conversion; Atonement (325G, 40 s) monk-vs-monk conversion;
Heresy (1000G, 60 s) converted units die (MNK-11); Sanctity (+15 monk
HP); Fervor (monks +15% speed); Block Printing (+3 conversion range,
+3 monk Line of Sight);
Theocracy (group conversion rest rule, MNK-06); Devotion/Faith
(resistance-time modifiers, MNK-05); Illumination (faith recharge 62 s →
33 s, MNK-02); Herbal Medicine (garrison healing ×6, GAR-04).
*Source:* Technology wiki (Monastery table). · *Impl:* all are ordinary
TEC-06 patches/flags — this rule exists so §12's implementation notes can
reference one list. *Progress (Castle P5e, 2026-11-01):* Herbal Medicine —
the Castle row's garrison entry — ships with P5e (TechId 34, 200G, 35 s;
GAR-04 is now MATCHES), joining Sanctity and Fervor (Castle P5a) as the
Castle-row entries in the tree; the remaining Castle-row entries
(Redemption, Atonement, Heresy, Devotion) ride their own P5b/P5c slices,
and the Imperial row (Block Printing, Theocracy, Faith, Illumination)
is outstanding — so the rule stays MISSING until the whole list lands.
*Progress (Castle P5b, 2026-11-02):* Atonement (TechId 35, 325G, 40 s)
and Devotion (TechId 36, 100F/200G, 40 s) land with the conversion
core — five of the seven Castle-row entries now stand; Redemption and
Heresy ride P5c, and the Imperial row keeps the rule MISSING.
*Progress (Castle P5c, 2026-11-02):* Redemption (TechId 37, 475G, 50 s)
and Heresy (TechId 38, 1000G, 60 s) land with the building/contact
conversion unlocks — the Castle row is now COMPLETE (7 of 7: Sanctity,
Fervor, Herbal Medicine, Atonement, Devotion, Redemption, Heresy);
the Imperial row (Block Printing, Theocracy, Faith, Illumination)
keeps the rule MISSING.
*Progress (Castle P5f, 2026-11-03):* the Imperial row lands — Block
Printing (TechId 39, 200G, 55 s; monks +3 conversion range, read at
the one conversion-range check in `monks`), Illumination (TechId 40,
120G, 65 s; the MNK-02 regen span flag now reads the real tech),
Theocracy (TechId 41, 200G, 75 s; the MNK-06 group-drain branch now
reads the real tech) and Faith (TechId 42, 550F/750G, 60 s, requires
Devotion per TEC-07; the MNK-05 +4/+4 stamps now read the real tech
against the target's owner) — costs/times verified 2026-11-03 against
the wiki Technology table + Faith article (update 99311 values for
Faith). TEC-10 is now COMPLETE (11 of 11: the seven Castle-row entries
plus the four Imperial-row entries), pinned by
`sim/src/monastery_p5f_tests.rs`.
*Progress (Block Printing LoS leg, 2026-11-15):* Block Printing's
second documented effect lands — the wiki's Block Printing article,
from the game data, grants Monks +3 conversion range AND +3 Line of
Sight (the in-game tooltip names only the range, which is why P5f
shipped the range leg alone). The LoS leg is a MONK-class patch in
`stats_for_masked` beside Sanctity/Fervor (monk 11 → 14 tiles; no
Missionary kind exists here), and MNK-09's carrying reduction now
composes over the layered row instead of reading an absolute 9, so a
Block Printing carrier reads 12 — DE's Monks with Relic are
themselves affected by Block Printing (wiki, Block Printing,
changelog). Claudio authorized resolving this decision (D1) by the
documented DE behaviour on 2026-11-15. The rule stays MATCHES — its
text above now names both legs.
· *Status:* **MATCHES**.

**TEC-11 — Unique technologies are an extension point.** Each empire has
one Castle-Age and one Imperial-Age unique technology, researched at the
Castle. Mechanically they are ordinary techs (TEC-05/06/07); their
*content* is empire design and out of scope for this rulebook (§C).
*Source:* GAP 5.5. · *Impl:* two reserved per-empire rows in the tech
table with the standard prerequisite shape (Castle, age). Shipped
2026-11-22 for the roster's one generic empire (tags 58/59): Drilled
March (Castle, Castle Age, 400 F / 300 G, 45 s — infantry +10% speed)
and Siege Carpentry (Castle, Imperial Age, 600 F / 500 G, 50 s —
siege weapons +25% HP), ordinary TEC-05/06/07 research in the
Castle's queue with original content inside the documented
cost/time envelope (AoE2 wiki, Unique technology; research-de
tec11-net02 §A). Per-civilization content for future real empires
remains the §C design work this rule scopes out. · *Status:*
**MATCHES**.

---

## 12. Monks, conversion & relics

**MNK-01 — The monk's three actions.** A monk can *convert* (range 9),
*heal* (range 4), or *carry a relic*. Monk base numbers: 30 HP, speed 0.7,
LoS 11, cost 100 gold, train time 51 s (MECHANICS-STUDY §3.8).
*Source:* MECHANICS-STUDY §3.8. · *Impl:* conversion and healing are task
states in the monk's entity record (target id + progress counters), ticked
in a dedicated phase after combat. Shipped so far (Castle P5a,
2026-10-31): the monk's base numbers (30 HP, 0.7 speed, LoS 11, 100 gold,
51 s at the Monastery) and the HEAL arm of the three actions — the monk
phase runs after combat (`monk_tick`, step 4.6) and healing rides the
entity record's heal fields (`sim/src/monks.rs`; MNK-10 is MATCHES).
Conversion shipped in Castle P5b (2026-11-02, `sim/src/monks.rs`:
faith, the CI model, the eligibility function and the transfer in
`sim/src/lib.rs`). Relic-carrying shipped in Castle P5d (2026-11-02):
the monk phase's busy ladder gains its relic rung between conversion
and heal (`relic_step` — pickup, deposit, retrieve; MNK-09), so all
three actions now stand in the one phase, and this rule flips. ·
*Status:* **MATCHES**.

**MNK-02 — Faith gates conversion.** A monk must be at 100% faith to
begin converting. A successful conversion drains faith to 0; faith then
regenerates, reaching full after 62 s (Illumination: 33 s). A monk with
partial faith cannot start a conversion, but healing (MNK-10) is always
available.
*Source:* wiki, Conversion / Faith / Illumination (current DE model). ·
*Impl:* faith is a fixed-point 0..100 value per monk, regenerated in the
monk phase; the conversion state refuses to start below full. Shipped in
Castle P5b (2026-11-02): milli-percent faith on the entity record, exact
62 s regen through a remainder accumulator (the 33 s Illumination span is
a data constant read through a flag), drain-to-0 on success. The
Illumination flag now reads the real tech (Castle P5f, 2026-11-03:
TechId 40, Monastery, Imperial, 120G, 65 s), pinned there by
`illumination_regenerates_faith_in_exactly_33s` in
`sim/src/monastery_p5f_tests.rs`. Pinned by
`faith_gates_conversion_and_regenerates_in_exactly_62s` and
`success_drains_faith_to_zero` in `sim/src/monastery_p5b_tests.rs`. ·
*Status:* **MATCHES**.

**MNK-03 — Conversion works in intervals (units).** While a target stays
in range, the converting monk advances one conversion interval (CI) of
≈1.25 s each. The first 4 CIs are warm-up with no conversion chance. From
the 5th CI on, each completed CI rolls a 38% chance to convert; if all
rolls fail, conversion is guaranteed at the end of the 9th CI. A unit
therefore converts somewhere in the 5th–9th CI (≈6.25–11.25 s) or not at
all (target escaped/died). *(This is the current DE model after the
update-99311 overhaul; the pre-overhaul model — a flat per-second chance
between fixed min/max times — is superseded.)*
*Source:* wiki, Conversion (interval model, chances, guarantee points). ·
*Impl:* the monk's conversion record holds (target id, CI count); each CI
boundary draws one RNG roll in monk-phase id order (SIM-04 discipline);
the guarantee is a counter check, not a roll. Shipped in Castle P5b
(2026-11-02): CI = 75 ticks, one RNG draw per rolled CI boundary in
monk-phase id order, no draws in warm-up or at the guarantee. Pinned by
`conversion_lands_only_in_ci_5_to_9`,
`warmup_draws_no_rng_and_guarantee_is_a_counter` and the MNK-13
distribution test in `sim/src/monastery_p5b_tests.rs`. ·
*Status:* **MATCHES**.

**MNK-04 — Buildings convert slower and at contact range.** Converting a
building requires Redemption and a monk standing *adjacent* to it (not at
range 9). Building conversion starts its first attempt at the 15th CI,
rolls 13% per CI, and is guaranteed at the 25th CI. Rams, Armored
Elephants, and Trebuchets likewise require an adjacent monk even for unit
conversion attempts.
*Source:* wiki, Conversion (building timings, contact-conversion units);
wiki, Redemption (contact-only list: buildings, Trebuchets, Siege Towers
and Battering Rams — every other siege weapon converts at range).
· *Impl:* the conversion record distinguishes (building | contact-unit |
ranged-unit) timing rows in the monk data table; adjacency uses the same
range check as melee (CMB-06). Shipped in Castle P5c (2026-11-02):
buildings convert through `Command::ConvertBuilding` — the monk walks
adjacent to the footprint (footprint distance within melee reach; no
progress at range 9), first roll at CI 15 at 13% (the level-3 row of
MNK-05's one formula), guaranteed at CI 25; the Battering Ram converts
at contact on the unit timing row while the Mangonel converts at range
9; success routes through `transfer_building_ownership` (queue and
rally persist; garrisoned passengers eject at the ring with their
ownership unchanged — Passo 0.2, Aoe2Sheet, Garrisoning). Pinned by
`building_conversion_lands_only_in_ci_15_to_25`,
`building_conversion_makes_no_progress_from_range`,
`ram_converts_at_contact_only_mangonel_at_range` and
`converted_building_keeps_queue_and_rally_and_ejects_passengers` in
`sim/src/monastery_p5c_tests.rs`. · *Status:* **MATCHES**.

**MNK-05 — Resistance divides the chance, shifts the clock.** Each target
type has a resistance *level* n: the per-CI chance is 38/max(1, n) %.
Scouts are level 2 (→19%/CI) and start attempts +3 CIs later / guarantee
+1 CI later; buildings are level 3; ships start +2 / guarantee +2.
Technologies and bonuses shift the same counters: Devotion +1/+1, Faith
+4/+4 (all own units and buildings — Faith is a player-wide modifier:
the wiki's conversion-resistance table lists its subject as "All" under
a Unit/Building column, and building stat tables list Faith as a
conversion-resistance source), Teutons team bonus +3/+1. (The wiki
displays these as min/max *time* modifiers; the counters here are the
same facts in CI units, 1 CI ≈ 1.25 s.)
*Source:* wiki, Conversion (resistance levels and modifier list); wiki,
Faith; wiki, Ability (conversion-resistance table). ·
*Impl:* resistance rows keyed by target class in the monk table; shifts
are integer CI adds applied when a conversion starts. Empire-specific
rows (Teutons) are extension content (§C). Shipped for unit targets in
Castle P5b (2026-11-02): Scout-line level 2 (19%/CI, +3/+1), Devotion
+1/+1 read against the target's owner at conversion start; the building row
(level 3 → 13%/CI, CI 15–25) is consumed by P5c's building arm
(2026-11-02) and the ship row stays data for the naval program. The Faith +4/+4 row now reads the real Imperial tech
against the target's owner (Castle P5f, 2026-11-03: TechId 42,
550F/750G, 60 s, requires Devotion), pinned there by
`faith_shifts_the_victims_window_by_four_ci` in
`sim/src/monastery_p5f_tests.rs`. The building arm took only Devotion
until the Faith-buildings fix (2026-11-15, decision D2 resolved by the
documented DE behaviour above): `apply_convert_building` now adds
Faith's +4/+4 on top of the +10/+16 row deltas exactly like the unit
row (building window CI 19–29 under Faith; Devotion and Faith stack),
pinned by `faith_shifts_the_building_window_by_four_ci` in
`sim/src/monastery_p5c_tests.rs`. Pinned by `scout_resistance_window_is_ci_8_to_10` and
`devotion_shifts_the_victims_window_by_one_ci`. ·
*Status:* **MATCHES**.

**MNK-06 — Group conversion: independent rolls, shared rest.** Several
monks converting one target do not add their chances — each monk runs its
own CI counter and rolls independently; the first success converts the
target, and then *every* monk that participated loses its faith (MNK-02)…
unless the owner has Theocracy, in which case only one monk rests.
*Source:* wiki, Conversion ("chance is not added up"; Theocracy rest
rule). · *Impl:* on a conversion success, sweep the participant set
(monks whose conversion record names this target) in id order: drain all,
or the lowest-id one under Theocracy. Shipped in Castle P5b
(2026-11-02): independent records and rolls per monk; on the first
success every participating monk of the converting owner drains (the
Theocracy branch read an Imperial flag that stayed false, so all drained
until that tech existed). The branch now reads the real tech (Castle
P5f, 2026-11-03: TechId 41, Monastery, Imperial, 200G, 75 s), pinned
there by `theocracy_drains_only_the_lowest_id_participant` in
`sim/src/monastery_p5f_tests.rs`. Pinned by
`group_conversion_drains_every_participant`. · *Status:* **MATCHES**.

**MNK-07 — CI progress is sticky across targets.** Switching a monk to a
new target does *not* reset its CI progress — with one exception: after
attempting a *building*, switching to a unit resets the counter. The
player manually ordering the monk to move resets progress; the monk's own
automatic chase (target walks out of range) does not, and stored progress
resumes when the monk re-engages.
*Source:* wiki, Conversion (persistence rules, incl. the update-95810
building→unit reset). · *Impl:* the CI counter lives on the *monk*, not
the pairing; only (manual-move command | building→unit switch) zeroes it.
Shipped for the unit arms in Castle P5b (2026-11-02): the counter
lives on the monk; unit→unit switches and the automatic chase keep it,
a manual move order zeroes it. The building→unit reset arm landed with
building conversion in Castle P5c (2026-11-02), pinned there by
`building_to_unit_switch_resets_ci_unit_switches_do_not` (which also
pins that the unit→building switch keeps the counter). Pinned by
`ci_progress_is_sticky_across_targets_and_chase_but_not_manual_move`.
· *Status:* **MATCHES**.

**MNK-08 — Conversion immunity list.** Never convertible: heroes, Kings.
Convertible only with Redemption: siege units and buildings — and even
then never: Town Centers, Castles, Kreposts, Monasteries, Fortified
Churches, walls, gates, Wonders, Farms, Fish Traps, and any foundation.
Monks are convertible only if the owner has Atonement. Villagers and
ordinary military are always convertible.
*Source:* wiki, Conversion (eligibility rules). · *Impl:* an eligibility
function over (target class flags × owner's tech set) in the monk table —
flags per CLS-01, gates per TEC-10. Shipped complete for units in
Castle P5b (2026-11-02) as the one eligibility function
(`Sim::eligible_target` / `can_convert_target`): villagers and ordinary
military always; enemy monks only with Atonement (landed in this
slice); siege units gated on Redemption (the tech landed in Castle P5c,
2026-11-02, TechId 37), which also opens the function's BUILDING arm
(`eligible_building`): complete, enemy, non-never-list buildings
convert with Redemption, and Town Centers/Castles/Monasteries/walls/
gates/Farms/foundations refuse even with it — pinned by
`building_eligibility_matrix_with_redemption` in
`sim/src/monastery_p5c_tests.rs`; heroes/Kings/foundations/walls/
Farms/Fish Traps name kinds or flags that do not exist in this roster
yet and are refused by construction when they land on the same
function. Garrisoned units are never offered (GAR-02). Pinned by
`eligibility_matrix`. · *Status:* **MATCHES**.

**MNK-09 — Relics: carried by monks, garrisoned in Monasteries.** A monk
ordered onto a relic picks it up (carrying one reduces his LoS by 2 and
he cannot convert while carrying — he delivers it instead). Depositing it
in a Monastery starts its gold trickle (ECO-16) and counts it toward
relic victory (VIC-03). A carrying monk who dies drops the relic where he
fell, for anyone's monk to take. *(Monastery relic capacity: UNVERIFIED —
no cap is documented in the sources consulted; treat as uncapped until a
source says otherwise.)*
*Source:* wiki, Relic; MECHANICS-STUDY §3.8 (LoS −2 while carrying). ·
*Impl:* shipped (Castle P5d, 2026-11-02): the relic is an entity (kind
tag 21, Gaia-owned, indestructible — `can_attack`, the mishit scan and
blast victims all exclude it; it has no attack table and no damage path
names it) whose state (ground | carried-by | garrisoned-in) lives in
two pointers on its own record, mirrored by the monk's `carrying_relic`
and the Monastery's `relics` list — the uncapped store the note above
prescribes (the Monastery's "garrison 10" is its production shelter,
not a relic cap). `PickupRelic`/`DepositRelic` (direct orders only, no
queued forms) ride the monk phase: carrying reduces the monk's LoS
by 2 at the `unit_stats` lookup (base 11 → 9; over the layered row,
so a Block Printing carrier reads 12 — the TEC-10 LoS leg,
2026-11-15), conversion orders are refused while carrying (the
eligibility reads stay pure; `can_convert`/`can_convert_building`
carry the gate), and healing is NOT excluded — the sources name no
heal ban, so a carrying monk still heals. The death sweep drops a
carrier's relic at the death position; a converted carrier keeps
carrying (the pointer names the monk, who changes owner); a destroyed
Monastery drops its store on the ground at its position. The garrison
count this rule maintains is the count VIC-03 reads (the relic
countdown landed 2026-11-03 as an opt-in victory setting;
VIC-02's Wonder countdown landed 2026-11-04 the same way). ·
*Status:* **MATCHES**.

**MNK-10 — Healing.** A monk heals one allied unit at a time within
range 4 at 150 HP/min (2.5 HP/s), automatically choosing nearby wounded
allies when idle. Healing never heals buildings, siege weapons, or ships
(villagers repair those — BLD-07), never drains faith, and never
overheals past max HP.
*Source:* MECHANICS-STUDY §3.8; wiki, Monk (healing behavior). · *Impl:*
the monk phase's auto-task: nearest wounded healable ally in range —
same tie-break discipline as CMB-08 (squared distance, then id).
Shipped in Castle P5a (2026-10-31, `sim/src/monks.rs`): range 4,
150 HP/min through a per-monk remainder accumulator (no drift, never
past max); the idle auto-task scans the monk's own sight, picks the
nearest wounded healable ally (CMB-08 tie-break) and closes to range;
a direct Heal order chases an out-of-range target; buildings, siege,
ships, enemies and full-HP allies are refused, and healing never
touches the target's orders or any faith state. Pinned by
`heal_rate_is_exact_and_never_overheals`,
`heal_order_chases_an_out_of_range_target`, `heal_exclusions_hold`,
`heal_auto_task_picks_nearest_then_lowest_id` and
`healing_never_touches_the_targets_orders` in
`sim/src/monastery_p5a_tests.rs`. Since Teams T3a (2026-11-05,
NET-11) "allied unit" names a second owner: a unit whose owner
the monk's owner holds an **Ally** diplomacy stance toward is
healable on the same terms (the auto-task's scan and the Heal
order share the one eligibility function); Neutral- and
Enemy-row owners are never healable. Pinned by
`diplomacy_tests::heal_and_conversion_follow_the_stance_row`.
· *Status:* **MATCHES**.

**MNK-11 — Heresy turns conversion into death.** If a player with Heresy
would lose a unit to conversion, the unit dies instead of changing sides.
Buildings are NOT exempt: a building that would be converted is
destroyed instead. *(Text corrected in Castle P5c, 2026-11-02, under
the P5 plan's Passo 0.1: this rule previously read "Buildings are
exempt (they convert normally)", which the wiki Heresy article
contradicts — "Converted buildings are destroyed" — siding with the
Castle Age dossier §5.6; the Building article agrees: "Buildings
converted by enemy Monks collapse instead of changing color.")*
*Source:* wiki, Heresy; wiki, Conversion (Heresy note); Technology wiki.
· *Impl:* at the conversion-success moment, check the *victim owner's*
tech set: if Heresy and target is a unit → route to the death sweep
(CMB-14) instead of the ownership transfer; if Heresy and the target is
a building → destroy it (`destroy_building`, GAR-03 ejection included)
instead of `transfer_building_ownership`. The participants still rest
(MNK-06) — the conversion succeeded. Shipped in Castle P5c (2026-11-02,
Heresy = TechId 38, 1000G, 60 s, Monastery). Pinned by
`heresy_unit_dies_instead_of_converting` and
`heresy_building_is_destroyed_instead_of_converting` in
`sim/src/monastery_p5c_tests.rs`. · *Status:* **MATCHES**.

**MNK-12 — Converted units keep their attributes.** A converted unit
keeps exactly the stats and upgrades it had at the moment of conversion:
the new owner's later technologies do not affect it, and the old owner's
did until conversion. A converted villager thereafter builds using the
*new* owner's available building set (per standard reference behavior).
*Source:* wiki, Conversion (attribute locking). · *Impl:* the layered
stat lookup (TEC-06) normally reads the *owner's* patch set — conversion
breaks that: on transfer, stamp the unit with a frozen patch snapshot
(the attack/armor/stat-relevant patch ids it carried). This is the one
place per-unit patch state exists; document it in the entity record.
Shipped for units in Castle P5b (2026-11-02): `transfer_ownership` in
`sim/src/lib.rs` stamps `frozen_patches` from the old owner's mask
before ownership moves, and the one stat lookup (`unit_stats` →
`stats_for_masked`) resolves patches from the snapshot; orders clear,
current HP is preserved, population (derived from ownership) moves
seats the same tick, and VIC-04 credits the converted value like a
kill. A converted villager builds with the new owner's set because
build gates read the owner. The building arm joined the same success
path in Castle P5c (2026-11-02) as `transfer_building_ownership`
(§3.4's building arm: queue/rally persist, passengers eject; buildings
carry no frozen snapshot — MNK-12's snapshot is a unit rule). Pinned by
`converted_knight_keeps_its_snapshot_against_both_owners_later_techs`
and `converted_monk_loses_its_own_in_flight_conversion`. ·
*Status:* **MATCHES**.

**MNK-13 — The monk is fragile by design.** Monks have 0/0 armor and
30 HP (45 with Sanctity) and no attack: any military unit that reaches a
monk kills it quickly, which is the intended counter to conversion —
conversions are strong because monks are easy to kill during the
6–11 s window (MNK-03). No separate rule is needed; this records that
the timing window *is* the balance mechanism, so MNK-03's numbers must
not be "rounded for feel". Acceptance shipped in Castle P5b
(2026-11-02): `mnk13_lone_monk_vs_knight_distribution` — 60 seeded
lone-monk-vs-Knight runs, every conversion inside CIs 5–9, rolled
successes before the guarantee occurring at the model's rate.
*Source:* MECHANICS-STUDY §3.8; wiki, Conversion. · *Impl:* acceptance
test for §12: a lone monk vs. one Knight reproduces the documented
outcome distribution from the CI model. · *Status:* **MATCHES**.

---

## 13. Trade, market & tribute

**TRD-01 — The Market exchanges in lots of 100.** Buying converts gold
into 100 units of a commodity; selling converts 100 units into gold.
Prices come from the shared exchange rate (TRD-02), not from a per-player
book.
*Source:* wiki, Market (Age of Empires II); GAP 3.11. · *Impl:*
shipped 2026-10-22 — `Command::MarketBuy` / `MarketSell` carrying
(building, commodity), applied atomically in the command phase by
`issue_market_buy` / `issue_market_sell` (`sim/src/market.rs`,
`sim/src/lib.rs`): gold/lot exchange and the rate step land in the
same step or not at all, gated by the `can_market_buy` /
`can_market_sell` queries the WASM boundary prechecks with. ·
*Status:* **MATCHES**.

**TRD-02 — One global price per commodity, with a fee spread.** Each
commodity has a single exchange rate in gold per 100 units, shared by
all players: starting rates are wood 100, food 115, stone 130. The sell
price is rate × (1 − fee) and the buy price is rate × (1 + fee); the
default fee is 30% (Guilds reduces it to 15% for that player — the
*rate* is still shared, the *spread* is personal).
*Source:* wiki, Market (starting prices, fee structure, worked numbers:
wood starts 70 to sell / 130 to buy). · *Impl:* shipped 2026-10-22 —
rates are per-match global state in `sim/src/market.rs`, written
into the state hash once any rate has moved off its start value
(the VIC-04 conditional-write precedent), so a trade-free stream
stays byte-identical to the pre-Market stream. Prices are integer
math — sell = (rate × 70 + 50) / 100, buy = (rate × 130 + 50) / 100
— reproducing every wiki anchor (70/130 wood, 81/150 food,
91/169 stone at the start; 14/26 at the floor; 6999/12999 at the
ceiling). The generic 30% fee is flat for now; per-player fee
patches (Guilds, civilization fees) arrive with their content. ·
*Status:* **MATCHES**.

**TRD-03 — Every transaction moves the world price.** Each buy raises
that commodity's rate by 2; each sell lowers it by 2 — for everyone,
immediately. Rates are clamped to [20, 9999]. The floor (sell 14 / buy 26
at default fee) is the intended "doomsday economy" backstop.
*Source:* wiki, Market (rate movement and clamps). · *Impl:* shipped
2026-10-22 — integer rate updates in the same atomic step as
TRD-01 (`Market::apply_buy` / `apply_sell`, clamped to [20, 9999]);
nothing else in the game reads or writes rates, and rates move
only when a trade command executes — never on a timer. ·
*Status:* **MATCHES**.

**TRD-04 — Tribute costs the sender a fee.** A player may tribute any
amount of any resource to any player (allies, and in DE even enemies).
The sender pays the amount plus the tribute fee: 30% by default, 20%
with Coinage, 0% with Banking; the recipient receives the full amount.
*Source:* wiki, Tribute; Technology wiki (Coinage/Banking entries);
GAP 3.12. · *Impl:* shipped 2026-10-30 (Package K) — `Command::Tribute`
(names both seats; no target implies the actor), validated whole
against the sender's stockpile for amount + fee before anything moves:
integer math, the fee rounded UP to whole resources (the adopted
reading above, now the implemented one), and the sender must hold at
least 30 of the resource (the wave-2 audit's adopted gate). The fee
ladder is read from the sender's researched set at apply time:
Coinage (Castle, Market, 200F/100G, 70 s) drops it to 20%, Banking
(Imperial, Market, 300F/200G, 70 s, chained from Coinage) to 0%. The
diplomacy screen (top bar) hosts the sending — click a resource for
100, Shift+click for 500 — and the wire form rides the lockstep
bundles like every order (NET-07's validation covers it). ·
*Status:* **MATCHES**.

**TRD-05 — Trade units run a perpetual two-leg route.** A Trade Cart
(Market↔Market) or Trade Cog (Dock↔Dock) tasked to a foreign depot
travels there empty, then returns to its home depot loaded; the gold is
credited on arrival home, and the cycle repeats forever until re-tasked
or killed. A trade unit generates nothing one-way.
*Source:* wiki, Market / Gold; GAP 3.10. · *Impl:* the route is a task
state machine like the gather loop (ECO-04) with two waypoints and a
gold-credit event at the home-deposit moment; gold per trip computed by
TRD-06 at credit time from the depot positions. · *Impl (2026-10-29,
Package D):* shipped for the Trade Cart — `Command::Trade`,
`Sim::trade_step` in the economy phase beside the work machine,
arrival measured at the depot footprint's apron; the home depot is the
producing Market, stamped at spawn, re-resolved to the owner's
farthest standing Market when it falls (the reference's longest-route
preference, update 34699); a loaded cart whose owner has no Market
standing waits at the foreign depot. The Trade Cog is the same machine
on the Dock depot kind and lands with BLD-14 (the Dock/water domain is
not in the game yet). Pinned by `sim/src/trade_tests.rs` (loop credit,
one-way silence, stop/move re-task, home re-resolution). **Water W5 extension (2026-11-06): the Cog half is live** — the shipped machine generalized by depot kind rather than forked: `trade_depot_kind` pairs Cart↔Market and Cog↔Dock, and `can_trade` / `trade_home_of` / `trade_step` / the economy-tick loop / the spawn home stamp all read the pair, so the Cog runs the identical two-leg loop on the water domain (its `trade_approach` searches the Dock's ring on the Water domain — the Fish Trap stand point's discipline — where the land `approach_point` would beach it). The Cog's row (WATER-SPEC §3.2, post-update-169123): 100 W / 50 G, 36 s, Feudal at the Dock, HP 80, armor 0/6, no attack, speed 1.65, LoS 6, SHIP class; route gold is this rule's TRD-06 formula over the Dock depot centers. Pinned by `sim/src/water_w5_tests.rs` (the row, Dock training + home stamp, the loop crediting ≈9.94 only on arrival home over a staged 41-tile sea route, twice, and Stop ending the route). · *Status:*
**MATCHES**.

**TRD-06 — Trade gold scales ~quadratically with distance.** Gold per
trip = 0.46 × d × (d / map_size + 0.3), where map_size is the map's edge
in tiles and d is the depot-to-depot distance measured center-to-center
with a 5-tile inset subtracted per axis (and floored at 0.1). The formula
embeds cart speed and a Spanish-ally factor in its constant; the best
corner-to-corner routes yield ≈0.58 gold/s averaged over the round trip.
*Source:* wiki, Gold (formula and constants pinned). · *Impl:* computed
in fixed-point at credit time from the two depot anchor positions; since
depots are static, the per-route value can be cached in the task record
and recomputed only on re-tasking. · *Impl (2026-10-29, Package D):*
shipped as written — `econ::trade_gold_per_trip`, evaluated at the
credit tick from the two depots' center positions (per-axis deltas
reduced by the 5-tile inset, floored per axis at 0, distance floored
at 0.1); fractional gold accumulates in the stockpile, never rounded.
Pinned by the formula unit test (45-tile route = 11.6533, inset floor,
corner route, map-size term) and the loop integration test. · *Status:*
**MATCHES**.

**TRD-07 — Anyone's depot is a valid trade target.** Trade works with
any player's Market/Dock regardless of diplomacy state — ally, neutral,
or enemy — and even with a resigned player's depots. The depot's owner
gains and loses nothing; their units may still kill your carts per
stance rules.
*Source:* wiki, Gold (trade target rules). · *Impl:* trade tasking never
consults the diplomacy table for validity, only for the combat exposure
that follows from it. · *Impl (2026-10-29, Package D):* shipped —
`Sim::can_trade` validates only kind/liveness on the cart and
kind/completeness/foreign ownership on the depot (another player's
Market; one's own Market is refused — gold comes from *another*
player's Market, wiki "Trade Cart"). With no Dock in the game the
depot set is Markets. Pinned by `trade_tests` (enemy depot valid in a
1v1 staging, own depot refused, depot owner's stockpile untouched
across a full round trip) **Water W5 extension (2026-11-06):** the depot set is now Markets *and* Docks, paired by unit kind — a Cog tasks to ANY other player's completed Dock (the 1v1 enemy's included), its own Dock is refused, and the cross-kind pairings are refused both ways (a Cog offered a Market, a Cart offered a Dock). A foreign Dock falling mid-route ends the Cog's route exactly as a fallen Market ends the Cart's. Pinned by `water_w5_tests` (tasking validity + the fallen-Dock route end).. · *Status:* **MATCHES**.

**TRD-08 — Caravan speeds trade units.** The Caravan technology (Castle,
Market) raises Trade Cart and Trade Cog speed by 20% (an ordinary MOV-01
percentage patch — which, via the round-trip time, also raises gold/s:
TRD-06's constant absorbs the *base* speed only).
*Source:* Technology wiki (Caravan). · *Impl:* TEC-06 patch on the two
trade kinds. · *Impl (2026-10-29, Package D):* shipped — TechId 18,
Market host, 200 food / 200 gold, 40 s, and a ×6/5 speed patch on the
Trade Cart in `Sim::stats_for`; the Trade Cog joins the same patch when
BLD-14 lands. Two corrections against this note's earlier draft, per
the wiki Caravan article (fetched 2026-10-29): the generic technology
is a **Castle Age** research (only the Burgundians hold it an Age
early, as a civilization bonus), so the parenthetical above now reads
Castle; and the +20% is the current value — update 141935 cut it from
+50% while raising the trade units' base speed 1 → 1.25, which the
Trade Cart's table row also adopts. **Water W5 (2026-11-06): the Cog joins the patch, as this note always provided** — the `stats_for` Caravan patch keys on both trade kinds; `water_w5_tests::clinker_and_caravan_speed_the_ships` pins the Cog's layered row (7209 → 8650 bits under Caravan) beside the Cart's unchanged 6553. · *Status:* **MATCHES**.

---

## 14. Garrison, transport & repair

**GAR-01 — Garrison capacities and eligibility.** Town Center 15
(foot units only), towers 5 (foot units only), Castle 20 (foot AND
mounted units), other production buildings 10. Foot units: villagers,
infantry, foot archers. Mounted units garrison only in the Castle.
Siege never garrisons in buildings (their containers are GAR-10/11),
and the Petard is not garrisonable. Production buildings garrison
ONLY their own newly trained units, arriving via the rally point
(GAR-08) — entry after that is eject-only, with no re-entry.
(Eligibility RESOLVED 2026-10-29 against the Castle Age dossier's
per-building data column in `castle-age/P3-EXECUTION-PLAN.md` §1.3 —
this supersedes the earlier blanket "only foot units / cavalry
never" reading, which the Castle's own row contradicts.)
*Source:* MECHANICS-STUDY §9.3; GAP 4.16; Castle Age dossier §1.3.
· *Impl:* shipped 2026-10-29 (Castle P3b) — capacity + eligibility
columns on `BuildingKind` and the Town Center record
(`sim/src/garrison.rs`); the garrisoned list lives on the host
record (hashed) and the garrisoned flag on the entity removes it
from the field and from pathing. · *Status:* **MATCHES**.
*Narrowed 2026-11-16 (BLD-18 completion):* the "towers 5" above
is the Watch Tower line (Watch / Guard / Keep, 5 each); the
**Outpost garrisons nothing (capacity 0)** — the DE column the
P3b landing read as a shelter is explicit in the wiki's Outpost
row ("Outposts cannot garrison units"). The Outpost leaves the
capacity, defensive-garrison, admission and heal columns, and
with them the Town Bell's shelter scan. The DE column is now
implemented exactly; status stays **MATCHES**.

**GAR-02 — Garrisoned units are untouchable.** While inside, a unit
cannot be damaged, converted, or healed by monks (it heals by GAR-04
instead), and does not count as idle for SEL-08/09.
*Source:* MECHANICS-STUDY §9.3. · *Impl:* garrisoned entities are skipped
by every field system (targeting, blast, conversion) by construction —
they are not in the spatial iteration at all. · *Impl (shipped
2026-10-29, Castle P3b):* the `garrisoned_in` flag excludes the
entity from the movement snapshot, work tick, visibility stamps,
idle lists, orderability, acquisition (as attacker and as target)
and every damage path (hits, projectiles, Petard blast), by
construction plus per-site guards pinned by tests. · *Status:*
**MATCHES**.

**GAR-03 — Ejection keeps the garrison alive.** If a building is
destroyed, converted, or drops to ≤20% HP, its garrison is ejected
unharmed beside it. Voluntary ungarrisoning places units at the
building's ungarrison point, idle.
*Source:* MECHANICS-STUDY §9.3. · *Impl:* ejection runs in the building-
removal path (CMB-15) and the HP-threshold check in the combat phase;
spawn positions use the building's ring cells (the same helper as trained-
unit spawn). · *Impl (shipped 2026-10-29, Castle P3b):* ejection
runs in `destroy_building`, in the Town Center death path, and in
the garrison tick's ≤20% HP check; re-garrison is refused while
the host is at ≤20% HP; the panel Ungarrison button ejects at the
same ring exit points, idle. · *Status:* **MATCHES**.

**GAR-04 — Shelter heals.** Units garrisoned in a Town Center or tower
heal at 0.1 HP/s; in a Castle, 0.2 HP/s. Herbal Medicine multiplies
garrison healing ×6. Healing inside other buildings/docks: none.
*Source:* MECHANICS-STUDY §9.3; Technology wiki (Herbal Medicine: "6×
faster" garrison healing). · *Impl:* a per-building heal-rate column
folded into the garrison record tick. *Narrowed 2026-10-29 (Castle
P3b):* the base shelter healing SHIPPED — 0.1 HP/s in the Town
Center and towers, 0.2 HP/s in the Castle, none in production
buildings, via a per-entity remainder accumulator in the garrison
tick. *Completed 2026-11-01 (Castle P5e):* the Herbal Medicine ×6
multiplier SHIPPED — Herbal Medicine (TechId 34, Monastery, Castle
Age, 200 gold, 35 s) is read live in the garrison tick's heal-rate
path (`host_heal_rate`): when the host's owner has researched it,
the Town Center / tower rate is 0.6 HP/s and the Castle's is
1.2 HP/s, exact over a whole minute through the same remainder
accumulator, never overhealing; a zero base rate (production
buildings, the Ram) stays zero. `monastery_p5e_tests` pin the
row, the gates, the ×6 rates, the unchanged base rates and the
real research flow. · *Status:* **MATCHES**.

**GAR-05 — Garrison adds arrows by DPS, with caps.** Only villagers and
archer-type units add firepower to a defensive building. Each contributes
its ranged DPS; the building gains floor(total contributed DPS ÷ the
building's own DPS) extra arrows per volley. A villager counts as 2.5
DPS. Caps: towers at most +4 arrows, a Town Center at most 10 arrows in
total, a Castle at most +16 extra arrows.
*Source:* MECHANICS-STUDY §9.3 (formula and caps pinned). · *Impl:*
recomputed when the garrison changes (event, not per tick): store the
arrow count on the building record; each arrow is an ordinary projectile
(PRJ-01) from the building's weapon row. · *Impl (shipped 2026-10-29,
Castle P3b):* `recompute_garrison_arrows` runs on every garrison
change; foot archers contribute their effective ranged DPS through
the shared stats path, mounted units contribute 0; the stored
total volley feeds the building-weapon release (and the Town
Center weapon, GAR-06). · *Status:* **MATCHES**.

**GAR-06 — The Town Center fires only when garrisoned.** Towers and
Castles shoot on their own (their base volley, GAR-05 adds to it). A Town
Center has a weapon (5 pierce, range 6, RoF 2.0) but fires *only* while it
holds a garrison, with the arrow count from GAR-05 (minimum one arrow
while garrisoned).
*Source:* MECHANICS-STUDY §5 (TC row note), §9.3. · *Impl:* the building
attack state machine checks (has-weapon × garrison-present) for the TC
kind; towers/castles check has-weapon alone. *Shipped 2026-10-29
(Castle P3b):* the Town Center weapon state lives on the TC record
(`TOWN_CENTER_WEAPON`: 5 pierce, range 6, RoF 2.0, the adopted
21-tick delay of BLD-18) and its step runs in the combat phase
under the CMB-08 chain, gated on a non-empty garrison; the volley
is the GAR-05 count (minimum 1 while garrisoned). · *Status:*
**MATCHES**.

**GAR-07 — Town Bell.** Ringing a Town Center's bell sends every villager
within 23 tiles to garrison in the nearest shelter; their current tasks
and positions are snapshotted. Ringing again ("back to work") ungarrisons
them and restores each villager to its snapshot task and location.
*Source:* MECHANICS-STUDY §9.3; wiki, Town Bell; GAP 2.13. · *Impl:* the
bell is a TC command that sweeps own villagers in radius (id order) into
a bell-snapshot record per villager; the second press replays it. The
snapshot record is exactly what makes this implementable in our task
model. *Shipped 2026-10-29 (Castle P3b):* the snapshot rides the
villager (`BellSnapshot`: position + task + node/building ids);
the second ring ejects the bell's own villagers and restores the
gather/build/repair task when its target still stands, else walks
the villager back to the snapshot position. *Correction
2026-10-30 (live defect report):* the snapshot now names the TC
whose ring took it (`bell_tc`) — with several Town Centers, one
TC's ring cycle previously released another TC's bell villagers
(the restore sweep was owner-wide while the rung flag is per-TC)
and a second TC's ring could overwrite a walking villager's
snapshot with its zeroed walk state, losing the real task. A
ring now skips villagers already holding a snapshot, and a
second ring restores only its own bell's villagers. · *Status:*
**MATCHES**.

**GAR-08 — Rally-garrison on creation.** If a production building's rally
point is set on a garrisonable building (SEL-13), newly trained units
walk there and garrison inside automatically on arrival.
*Source:* wiki, Gather Point (rally behavior); GAP 4.16. · *Impl:* the
spawn logic (SEL-13) issues a garrison task instead of a move task when
the rally target is a garrisonable building. *Shipped 2026-10-29
(Castle P3b):* `apply_spawn_rally` resolves a rally point inside a
garrisonable host's footprint to a garrison order (production
hosts accept entry ONLY on this path — GAR-01). · *Status:*
**MATCHES**.

**GAR-09 — Transports carry anyone, and cargo dies with the ship.** A
Transport Ship loads land units up to its capacity (5) at a shoreline and
unloads at another; while loaded, units are immune and inert (not
healed), and if the ship sinks, everything aboard dies with it. (The
"5 → 20" capacity progression in GAP-ANALYSIS 6.10 is **not verified**
for AoE2 DE — the transport ship's documented capacity is 5; treat the 20
figure as an error until a source supports it.)
*Source:* GAP 6.10 (existence); capacity corrected against the DE unit
data as consulted for MECHANICS-STUDY — flagged here rather than silently
changed. · *Impl:* transport contents are a list on the ship record like
a building garrison (GAR-01), with the death routing inverted (CMB-14).
Shipped 2026-11-06 (Water W4): `EntityKind::TransportShip` (tag 32) —
125 W, 46 s train at the Dock from the Dark Age, HP 70, armor 0/2,
speed 1.45 tiles/s, LoS 5 (WATER-SPEC §3.1/§6, post-update-169123
values; the pre-overhaul 100 HP / 4/8 armor figures are superseded).
The cargo list rides the ship entity itself (`transport_cargo`,
hashed under marker 0xBF, SAVE_VERSION 20) — deliberately NOT a
`GarrisonRef` host, so no garrison machinery (ejection, healing,
arrow fire) can ever apply to it. `Command::LoadTransport` walks a
land unit to the shore and boards it (capacity 5, own mobile land
units only); `Command::UnloadTransport` sails the ship to the
nearest shore water cell when it is not beside land, then
discharges the cargo onto standable shore cells (radius ≤ 3,
dynamic occupancy honored — no free cell, the cargo stays aboard).
Aboard, units are hidden, untargetable, unhealable and inert (the
contained predicate covers `transported_in` everywhere
`garrisoned_in` was consulted). The death sweep zeroes the cargo's
HP in list order before the ship tombstones — combat, Delete and
Resign all sink the cargo with the ship; a loaded Ram aboard does
NOT eject (its passengers die too). Client parity: Dock train
button (hotkey C, the positional grid's last cell), right-click
load gestures both directions, the panel Unload button, cargo
count in the selection info, i18n en/pt-BR/es, original vector
draw + icon. Judgment calls recorded in the W4 handoff: Delete of
a loaded ship kills the cargo (uniform GAR-09 routing); the King
boards (a mobile land unit — no DE source singles him out;
UNVERIFIED edge); boarding order is arrival order. Pinned by
`sim/src/water_w4_tests.rs` (7 tests) and
`web-preview/play/waterw4client.test.mjs` (7 tests).
· *Status:* **MATCHES**.

**GAR-10 — Rams are armored containers.** A battering ram carries up to
6 foot units inside. Each passenger adds +0.05 tiles/s speed (to a 0.9
maximum) and +10 attack against buildings. Passengers are protected like
any garrison (GAR-02) and eject alive if the ram is destroyed.
*Source:* MECHANICS-STUDY §3.9 (garrison effects pinned). · *Impl:* the
ram's effective speed/anti-building attack are derived from its passenger
count at lookup time (like GAR-05) — no per-passenger state beyond the
list. Shipped 2026-10-30 (Castle P4a): the Battering Ram is the garrison
core's first mobile host — `GarrisonRef` gains a `Unit` variant, the
passenger list rides the host entity, and the static-footprint host
helpers re-read against the live position (circle edge distance,
compass approach points, re-approach as the host moves); the death
sweep ejects the passengers before tombstoning. The ≤20%-HP re-entry
block (GAR-01's building rule) does not apply to the Ram — DE garrisons
into rams freely — and the Ram heals nobody; the negative melee armor
(−3) is data the CMB-01 formula amplifies through, audited and pinned
in P4a (no clamp defect found). · *Status:* **MATCHES**.

*(Repair is a building-system rule: see BLD-07.)*

---

## 15. AI behavior & difficulty

**AI-01 — The AI is a player, not a cheat layer.** The computer opponent
plays by issuing ordinary commands through the same command path as a
human. The simulation neither knows nor cares which seat is human.
*Source:* GAP §9 (skirmish AI structure); Bettner & Terrano (command
model). · *Impl:* the AI is a separate crate/process producing `Command`
lists per tick; the sim has no AI hooks. This also makes AI-vs-AI test
games and replay verification free. · *Status:* **MATCHES** (from
DIFFERS — audited 2026-10-29 by the bot loop, fidelity-audit
Package A, on the MOV-04 precedent. The M5 note stands as history:
the opponent ships as a deterministic module inside the sim crate
(`sim/src/ai.rs`), not the separate crate/process the sketch above
envisions — but the discipline the rule protects holds exactly:
it issues only ordinary Commands through the same queue
(`sim/src/ai.rs` pushes only `Command` values via
`sim.push_command`), on a fixed decision cadence, derived from sim
state alone, so AI matches replay bit-identically and the sim treats
both seats alike. The crate/process packaging is internal and
invisible to behaviour, determinism and players.)

**AI-02 — DE-class AI does not cheat resources.** On every difficulty,
the AI gathers, pays, and trains under the same costs and rules as a
human (the historical exception is the legacy HD-era AI on its hardest
setting, which received hidden resource grants — a model DE's AI dropped
and Skirmish II does not adopt).
*Source:* wiki, Artificial intelligence (DE AI behavior). · *Impl:*
verification rule: AI command streams are replayable headless
(SIM-12) — any resource anomaly would surface as an impossible command
stream. · *Status:* **MATCHES** (M5, 2026-10-16: the scripted AI gathers,
pays full costs and trains under the human's rules at both
difficulties; no resource grants exist anywhere in the sim. Verified
by replay: an AI match's hash stream reproduces bit-for-bit.)

**AI-03 — Difficulty changes behavior, not physics.** The difficulty
ladder (Easiest → Extreme in DE) varies: time of first attack, army
sizes and composition quality, defensive building use (walls, towers),
ally cooperation, and whether the AI attempts a Wonder in standard
games. Unit stats, costs, and the damage formula are identical at every
difficulty.
*Source:* wiki, Artificial intelligence (difficulty table). · *Impl:*
AI parameters live in a per-difficulty profile table consumed by the AI
crate only; the sim crate contains no difficulty concept. · *Status:*
**MATCHES** (M5, 2026-10-16: two rungs of the ladder ship — Easy and
Normal — as pure behavior parameters in the AI's own config (decision
cadence, economy and army targets, wave size and cooldown). Unit
stats, costs and the damage formula are identical at both; the sim's
only difficulty-shaped state is the match mode tag that selects the
profile.)

**AI-04 — The AI follows an economy script.** AI economy behavior mirrors
a build order: continuous villager production, age-up timings, expansion
to new resource camps, and army production from a composition plan —
parameterized by AI-03's profile.
*Source:* wiki, Artificial intelligence; GAP 9.1–9.3. · *Impl:* Skirmish II's
M5 AI is a scripted build-order player (GAP roadmap), issuing commands on
a tick schedule with state checks; open-ended strategic AI is future
work, not a rule change. · *Status:* **MATCHES** (M5, 2026-10-16, at v1
depth: continuous villager production to a profile target,
deficit-balanced resource assignment with food first, houses built
ahead of the population cap, a Barracks, alternating Militia/Archer
production, and a rally staged toward the enemy. M6, 2026-10-16: the
script also raises a Mill by its berries and a Lumber Camp by its
woodline — its Feudal pair — researches Loom once the economy rolls,
advances to the Feudal Age when the food allows, and fields its
Archers from an Archery Range; it does not use Farms, the Mining
Camp, the Stable, the Blacksmith or Man-at-Arms yet. 2026-10-22:
the hardcoded Militia/Archer alternation is replaced by a
composition plan over all four trainable kinds — the gap the
Spearman/Skirmisher package recorded is closed. Production now
trains the kind furthest behind its weighted share of the army
so far (living + queued counts; an apportionment walk in
`plan_train_military`): Normal's weights are 3:2:3:2 over
Militia / Spearman / Archer / Skirmisher, Easy's an even
1:1:1:1. The mix is the counter table read as a standing army:
the Militia/Archer core stays the largest share; the Spearman
is the cheap gold-free front line and the answer-in-advance
to cavalry (its +15 already tells against the enemy Scout);
the Skirmisher is the gold-free anti-archer screen. Army size
profile is unchanged — composition changed, not volume. On
Normal the plan also adapts: an enemy archer mass the AI can
currently *see* (≥3 visible Archers, the majority of the
visible enemy military — the same fog-honest `cell_visible_to`
reading the defense and wave steps aim with, VIS-01; no
information access widened) promotes the Skirmisher to the
head of the ranking while the mass stays visible; Easy does
not adapt. Waves now march every trained kind, Spearmen and
Skirmishers included. Pinned by staged live-sim decision
tests (the exact 3:2:3:2 walk, Easy's even rotation, the
archer-mass answer, Easy's non-adaptation — decisions taken
on the natural cadence through the ordinary command path).
Still owed: a full-match soak asserting both new kinds in
unscripted games — on slow seeds the script's finite-food
economy (the v1 limits above) delays the Archery Range so
late that per-seed Range-kind assertions do not hold inside
a 25-minute window (seed 3 fields Spearmen but no
Skirmisher by then); that is an economy-pacing property of
the shipped script, not a composition gate.)

**AI-05 — The AI resigns when hopeless.** An AI with no Town Center, no
villagers, and no path to rebuild resigns rather than playing to the
last unit; human players resign manually (VIC-11).
*Source:* wiki, Artificial intelligence (resignation behavior). · *Impl:*
an AI-side predicate evaluated on a slow cadence (every ~30 s of game
time); resignation is a command like any other. · *Status:* **MATCHES**
(M5, 2026-10-16: the predicate is evaluated on the AI's decision
cadence — no Town Center and no villagers left means resigned, and the
match checker reads it as the opponent's win even if a stray building
or soldier remains. Manual human resignation (VIC-11) is not shipped.)

**AI-06 — Herdable capture by proximity.** An unowned herdable animal
becomes the property of the player whose unit comes within capture
proximity of it. It stays owned while any friendly unit remains nearby;
if it is left without friendly units nearby and another player's unit
passes, ownership transfers to them (sheep can be stolen this way).
*Source:* wiki, Sheep ("Nearing a neutral Sheep will cause it to become
aligned to that player's faction… the Sheep will stay under the control
of the player that first discovers it, as long as friendly units are in
close proximity… if no friendly units are nearby and another team's
unit happens to pass by, the Sheep will fall under the control of that
player"; the article's Celts exception does not arise — Skirmish II has
no civilizations) and Herdable animal ("Capturing an animal is
accomplished simply by moving any of their units next to it. If
multiple civilizations have units near an animal, the animal will be
owned by the player who has the most units nearby"; "Cows, Sheep, and
Turkeys have 2 Line of Sight, while the rest have 3"); Gaia ("all
predator, huntable, and herdable animals can wander in a specific
area"). · *Impl:* a per-tick presence sweep in the combat phase over
herdable entities: only living mobile non-herdable units of a player
count (buildings and other herdables never hold a herd). A wild sheep
converts to the player with the most units in range (an exact tie
holds — the sources name no tie-break, so holding is the adopted
deterministic choice); an owned sheep transfers only when its owner
has no unit in range and an enemy does. Since Teams T3a
(2026-11-05, NET-11) "enemy" here is literal about teams: the
stealing side must be *not allied* to the owner — read off the
stealer's diplomacy stance row toward the owner, whose
initial value is Ally exactly for teammates — so an ally's
passing unit never steals (pinned by
`diplomacy_tests::sheep_stealing_requires_a_non_ally`).
Conversion clears the sheep's
orders — it stops and waits for its new owner. The capture radius is
UNVERIFIED as a number in the sources (the rule is stated as proximity
/ "next to it") — re-checked in the 2026-10-22 verification sweep
across wiki, Sheep, Herdable animal, Turkey, Goat and Cow: no public
source publishes a number anywhere in the herdable coverage — adopt
**1 tile** as the tuned constant. A sheep's hit points are **7** —
verified in the same sweep: wiki, Turkey and Goat state their
statistics are the Sheep's and give "7 hit points, 100 food", and
wiki, Cow contrasts its own 14 with "the other herdable animals have
7 hit points". A sheep's
Line of Sight is 2 tiles: the Herdable animal per-animal breakdown is
adopted over the Sheep article's prose value of 3, and the conflict is
recorded here. Wild sheep also wander: the animal AI gives Gaia sheep
short seeded-RNG steps (≤1 tile) around their spawn post (leash
~2 tiles) on a lazy 12–30 s decision cadence that mostly grazes
(three rounds in four) — reference sheep shuffle a little, they do
not march; owned sheep never wander. Client
side, an owned sheep wears its owner's colour as a band on the animal
and rings in that colour when selected; a wild sheep (and the enemy's)
can be clicked for an information selection, portrait and hit points
only. · *Status:* **MATCHES** (reworked 2026-10-20 after a live
play-test found the gaps: M3 shipped the first half only — first
in-range unit won, ownership was permanent, and Gaia sheep had no
wander behavior at all, so they stood at spawn and herds could not be
stolen. The full rule above now ships, with sim tests for wander
determinism, the unguarded steal, owned-sheep stillness, and the
2-tile sheep sight.)

**AI-07 — Huntable behavior: deer flee, boars fight.** Deer and similar
prey graze idly and flee from an attacker that wounds or approaches them.
A boar is passive until damaged; once attacked it charges its attacker
and keeps fighting it (which is exactly what makes the two-shot lure to
the Town Center work: one villager shoots twice, runs, and the boar
follows into the TC's garrison fire). If the attacker garrisons or dies,
the boar disengages. (Whether a disengaged boar returns to its exact
start point is UNVERIFIED; wandering near the disengage point is the
adopted default.)
*Source:* wiki, Early Economy (boar lure described step by step); Hunt
(animal behavior classes — regular huntables "flee when approached by
any non-Gaia unit and continue to do so if pursued", and Scout Cavalry
herds them "in the direction of Town Centers and Mills"). · *Impl:*
animals get a minimal state machine in the combat phase (idle / flee /
chase-attacker) driven by the same damage events as CMB-01; no separate
animal engine. Deer flight is triggered by damage AND by proximity
(2026-10-22, Study #3 §c.1 — Hera pushes deer with his scout for
minutes without firing a shot): the nearest mobile non-Gaia unit
within ~2 tiles restarts the flee window from its current position,
using the existing flee state only. The radius (8 wu) is a tuning
constant — the wiki documents the behaviour but gives no number
(UNVERIFIED numerically). Buildings never trigger it (the Town Center
is an entity, excluded by kind — deer are pushed TOWARD it), and the
boar half is unchanged: proximity neither scares nor aggros a boar. ·
*Status:* **MATCHES** (2026-10-22: the "or approaches" half landed —
deer flee approaches as well as wounds, pinned by
sim/tests/deer_push.rs incl. the settles-beside-an-idle-unit and
boar-ignores-proximity cases. One deliberate divergence remains on
the boar half, against the UNVERIFIED adopted default above: a
disengaged boar returns to its original post and heals there,
instead of wandering near the disengage point.)

**AI-08 — Predators hunt villagers.** Wolves and similar predators are
Gaia combat units: idle until a unit (typically a villager) enters their
aggression radius, then they attack it, without chasing across the map.
They are never auto-targeted by passing military under CMB-08 until they
engage (they are Gaia, not enemies, until combat starts — and military
defends itself when attacked).
*Source:* wiki, Hunt (predator class); MECHANICS-STUDY §1.3 (Predator
Animals class); wiki, Wolf (Grey Wolf) and Predator (both fetched
2026-10-22): 25 HP, 3 melee attack, armour 0/0, **no food** (a kill
leaves no carcass); line of sight 12 on Standard difficulty and above
(4 on Easiest, 6 on Easy); "attacks Villagers and sometimes other
units on sight", except Scout Cavalry, Monks, Trade Carts and siege
weapons; "automatically attempts to attack the nearest unit";
predators are "often found in groups". · *Impl:* shipped 2026-10-22 —
`EntityKind::Wolf` (Gaia), `wolf_ai` in `sim/src/combat.rs`: holds its
post, acquires the nearest eligible prey inside its line of sight
(12 tiles; player-owned mobile units except Scout Cavalry and
herdables), chases and attacks with the table stats, and gives up
when the prey runs 18 tiles from the wolf or 24 tiles from the post,
then walks home and holds (no healing at the post — unlike the boar).
Being attacked overrides the on-sight exemptions: any non-Gaia
attacker becomes the target (retaliation, as the boar). Wolves are
deliberately NOT in the CMB-08 acquisition list — passing military
ignores them until combat starts, per this rule. Mapgen: one pack of
3 per start in the 26–34 tile band (adopted constant — the wiki
publishes no per-player wolf count for Arabia; DE wolves are neutral
dressing, so the count is mirrored per start for generator symmetry,
and never within 24 tiles of a starting Town Center). UNVERIFIED
(adopted, marked in code): speed 1.0 tiles/s (the boar's documented
chase speed — faster than a villager, slower than a Scout), reload
2.0 s and attack delay 0.5 s (the house melee rows); the give-up
distances are adopted constants — the wiki documents luring
qualitatively only. Behaviour suite: `sim/tests/wolf.rs` (placement,
post-holding, hunt/kill with no carcass, scout exemption, villager
kill, leash/return, determinism). · *Status:* **MATCHES**.

**AI-09 — Gaia structures capture by presence (King of the Hill).** The
KotH Monument is a Gaia building that belongs to the team with the most
units close to it — ownership flips automatically by presence, with no
attack or conversion involved (VIC-08).
*Source:* wiki, Conversion (Gaia structures auto-conversion note). ·
*Impl:* shipped (Package I, 2026-10-30) — `Sim::koth_tick` runs a
presence sweep after combat each tick, on the AI-06 pattern: mobile
player-owned units (herdables never hold ground) within
`KOTH_CAPTURE_RANGE` = 24.0 world units = 6 tiles of the Monument's
center (ADOPTED constant — the wiki names no number; this note leaves
the radius to the implementation). The owner keeps the Monument while
any of its units remain in range; an emptied Monument falls to the
foe's presence; from Gaia the strictly greater presence takes it and
an exact tie leaves it wild. The Monument cannot be attacked, deleted
or player-built (wiki, Monument: it cannot be attacked or destroyed).
· *Status:* **MATCHES**.

---

## 16. Victory, scoring & game modes

**VIC-01 — Conquest elimination.** In Conquest, a player is eliminated
when they have no units left and no building capable of producing units
(in practice: all units dead and all production buildings destroyed or
converted). The last surviving player — or team, under allied victory
(VIC-12) — wins.
*Source:* GAP 8.1; wiki, Victory (fetched 2026-10-21: under Conquest,
victory comes only by military conquest — one player, or one allied
team, remaining). · *Impl:* an elimination predicate evaluated on
the slow cadence after death sweeps; eliminated players' state
follows VIC-11. M5 (2026-10-16) shipped a stricter predicate than
the rule's letter (any building of any kind kept a unit-less player
alive); the 2026-10-21/22 night run converged it to the letter: a
player is eliminated when they have no living population-counting
units AND no living Town Center AND no placed production building
(Barracks / Archery Range / Stable — a production *foundation*
counts, the same convention M5 applied to buildings generally);
Houses, camps and Mills no longer keep a unit-less player alive.
Two match-ending details stand: if both players fall on the same
tick the human loses (defeat is checked first), and AI resignation
(AI-05) ends the match as a win. The match state is hash-covered and
exposed as ongoing / victory / defeat; the sim keeps ticking
harmlessly after the decision. The team clause in this
rule's text landed with VIC-12 (Teams T2, 2026-11-05): under
allied victory the predicate folds to *team* elimination —
a team is out when every member is out by any combination
of elimination, a mode event (VIC-06/07) or resignation
(VIC-11) — and the per-player form above is unchanged while
the setting is off. · *Status:* **MATCHES**.

**VIC-02 — Wonder victory (standard games).** In Standard victory mode,
holding a completed Wonder starts a countdown; if the Wonder still stands
when it expires, its owner wins. The countdown length scales with map
size: 100 years (Miniature) to 500 years (Monstrous) — Tiny is
200 years — one game year = 5 s — i.e. 8:20 to 41:40 of game time
(the full table is in the Relic wiki article and shared with
VIC-03; the size row was expanded by update 107882's
MORE_MAP_SIZES, re-fetched 2026-11-03 — the pre-expansion reading
of this note, 100 years (Tiny), is superseded). Destroying the
Wonder cancels the countdown.
*Source:* wiki, Relic (duration table by map size); GAP 8.2. · *Impl:*
shipped (VIC-02 package, 2026-11-04) — an opt-in `VictorySettings`
condition (`wonder_victory`, WASM flags bit 6; a per-condition
opt-in on VIC-03's precedent, no combined "Standard" flag), off in
plain Conquest, whose streams stay byte-identical: the settings
join the hash only off-default and the countdown state only while
a hold stands (marker 0xC3). The Wonder itself is a buildable
building (kind tag 22) on the pinned wiki row (WONDER-DOSSIER,
fetched 2026-11-04): 1000 wood / 1000 stone / 1000 gold, 3500 s
build, 5×5, 4800 HP flat, 3 melee / 10 pierce armor, LoS 8,
Imperial Age with no prerequisite building, unconvertible
(MNK-08's never-list), no Standard Buildings armor class. Its
gold leg extends the cost model exactly as BLD-18's stone leg
did — a `gold_cost()` that reads 0 for every pre-existing kind —
threaded through placement (atomic three-resource spend and
refund), the foundation delete-refund and the repair drip (a
`repair_gold_remainder` beside its stone twin), and
`total_cost()` now returns the Wonder's full 3000 toward VIC-04
Society. Every tick (after the relic census) the sim censuses
COMPLETED Wonders standing: the player with one accrues the
countdown from `WONDER_VICTORY_DURATION_TICKS` — Tiny's 200
years from this rule's own table at 1 year = 5 s (60,000 ticks,
the row VIC-03 shares); a foundation never counts, and the tick
the last Wonder falls or is deleted the countdown resets
outright, never pauses. At expiry `match_state` decides for the
holder through the same path as the other modes (after
Conquest/mode elimination and the relic outcome, before VIC-05's
score endings); Sandbox never counts down. The countdown
round-trips through saves (format v16; the block rides only
while the flag is on, and the building record gains the gold
repair accumulator) and the client surfaces a build-menu entry
(the economic page's fourth row, key V) plus a top-bar countdown
readout mirroring VIC-03's chip. Recorded readings: (1) the
allied-victory clause landed with VIC-12 (Teams T2,
2026-11-05), as VIC-03 recorded it would: under allied
victory any member's completed Wonder holds for the team
and the tracked holder re-keys to the team — the census is
per-player while the setting is off; the tracked hold is a single
(holder, ticks) pair on the relic state's shape, so if both
players stand completed Wonders the human's hold is tracked
and the foe's accrues only once it breaks — DE runs the two
countdowns simultaneously, a difference the one-pair state
forces and a teams-era revisit can lift; (2) the announcement
and reveal-on-construction behaviour DE shows when a Wonder
rises is presentation this package defers (the dossier's
scoping call); (3) VIC-04's Society term can now price the
Wonder at its full 3000 through `total_cost()`, but
`score_for`'s Society computation itself is untouched here —
it still reads structurally 0, and wiring it is VIC-04
follow-up, not this rule's. · *Status:* **MATCHES**.

**VIC-03 — Relic victory (standard games).** Holding *all* of the map's
relics garrisoned in Monasteries starts the same map-size countdown
(VIC-02's table); losing any relic from a monastery cancels it. Under
allied victory, a team's relics pool together.
*Source:* wiki, Relic (victory rule + pooled team relics). · *Impl:*
shipped (VIC-03 package, 2026-11-03) — an opt-in `VictorySettings`
condition (`relic_victory`, WASM flags bit 2; off in plain Conquest,
whose streams stay byte-identical: the settings join the hash only
off-default and the countdown state only while a hold stands). Every
tick (after the relic phase) the sim censuses the map's live relic
entities against each player's Monastery relic stores (the P5d
building lists): the player whose stores hold *every* relic accrues
the countdown, from the size's row of VIC-02's table — 200 years
at 1 year = 5 s (60,000 ticks on Tiny, Small, Medium, Large and Huge alike, MAP-02); any tick without the full hold — a relic retrieved,
a Monastery razed and its store dropped, a relic still on the ground
or in a monk's hands — resets it outright, and a map with zero
relics never starts ("all of zero" is not a hold). At expiry
`match_state` decides for the holder through the same path as the
other modes (after Conquest/mode elimination, before VIC-05's score
endings); Sandbox never counts down. The countdown round-trips
through saves (format v12) and the client surfaces the toggle in
both prematch panels plus a top-bar countdown readout. Two
recorded readings: (1) the allied-pooling clause landed with
VIC-12 (Teams T2, 2026-11-05): under allied victory the
census pools the team's Monastery stores (a team's stores
together holding every relic is the hold) and the tracked
holder re-keys to the team — per-player while the setting
is off; (2) the duration follows VIC-02's
table in its current form — the package was built at 30,000
ticks under the pre-expansion reading (100 years (Tiny)); at
landing the loop re-fetched the Relic article and ruled for
the current table (200 years (Tiny), 60,000 ticks), updating
VIC-02's note in the same commit; VIC-02 stays MISSING either
way. · *Status:* **MATCHES**.

**VIC-04 — The score formula.** Score is shown live and decides score
victories (VIC-05). Total = Military + Economy + Technology + Society,
where: **Military** = 20% of the resource cost of all enemy units and
buildings the player destroyed or converted. **Economy** = 10% of
(resources currently held + total resources paid in tribute) + 20% of the
resource cost of surviving units and standard buildings (Castles and
Wonders excluded — they count in Society). **Technology** = 20% of the
resource cost of every researched technology (free/auto-granted techs
don't count) + 10 points per 1% of the map explored. **Society** = 20%
of the cost of Castles and Wonders constructed. Team score = the
arithmetic mean of members' scores.
*Source:* wiki, Score (all four components pinned; re-fetched
2026-10-22 — the AoE II section states the four formulas verbatim,
plus "Each team has a shared team score, which is the arithmetic
mean of the individual scores"). · *Impl (shipped 2026-10-22):*
`Sim::score_for(owner)` computes the four categories from live
state; the WASM `score_for` export feeds the end-of-match table
(the DE statistics screen's shape: the four categories + total
per player). Military's input is the one true run counter —
`PlayerState::destroyed_value`, per-player hashed state (written
only while nonzero, so kill-free streams hash byte-identically;
the golden hash did not move), credited at event time: entity
kills through the death sweep's `last_hit_by` attribution (the
same crediting the carcass rule uses), building razings through
`damage_building`'s lethal hit. Everything else derives from
current state, not history: stockpile and the surviving-value
scan (units at their `units::spec` cost sums; buildings at
their wood cost, complete or under construction), researched-
tech cost from the progression state via `has_tech` (the Feudal
Age advancement counts — it is a researched technology; no
auto-granted techs exist here), explored % counted off VIS-01's
per-player fog grid. Recorded readings where the wiki is
silent or the game's data is thinner than DE's: (1) each
category is floored by integer division on its aggregate — the
wiki pins the percentages, not a rounding rule; (2) the tribute
term is 0 — no tribute system exists (see §13); (3) the
conversion term rides the destruction counter in the formula,
but the only conversion in this game is herdable capture
(AI-06) and herdables carry no resource cost in the unit
table, so it contributes 0 by data; (4) Society is 20% of
Castles/Wonders constructed — no such kind exists yet, so the
term is structurally 0; (5) the Town Center contributes 0 to
surviving value — its table cost is 0 (it is never built here);
(6) team score (the mean) gained its surface with VIC-12
(Teams T2, 2026-11-05): `team_score_for(team)` returns the
mean of the members' scores (each category the floored mean
of the members' categories, the total the floored mean of
their totals), and VIC-05's endings compare team means
while allied victory is on; the live
in-game score display DE shows has no surface here either —
the breakdown ships on the end-of-match screen only. ·
*Status:* **MATCHES** (the formula as pinned; the six readings
above are recorded, none changes a number the wiki's formula
produces from this game's data).

**VIC-05 — Time-limit and score-target victories.** If a match has a
time limit, the highest score at expiry wins. In score-target mode, the
first player to reach the target score wins immediately.
*Source:* wiki, Score (the two modes where score is decisive); GAP 8.6.
· *Impl:* shipped (Package C, 2026-10-29) — the match carries
`VictorySettings` (`time_limit_ticks`, `score_target`) from
construction, and `match_state` reads both players' live VIC-04 totals
when a score setting is on (and only then, so a plain Conquest read
never pays for the scan): the target ends the match the moment it is
reached, the clock at expiry. Two readings recorded (the sources pin
neither): the winner is the higher total in both modes — a target both
players have reached on the same read goes to the higher total — and
on an exact tie there is no winner yet, so a tied match plays on, past
its limit if need be, until the tie breaks. Under allied victory
(VIC-12, Teams T2, 2026-11-05) both endings compare *team* means
(VIC-04's team score) instead of the two totals: the target is
reached by a team mean reaching it, and an all-allied match's sole
team wins by reaching the target or by standing (trivially highest)
at expiry. · *Status:* **MATCHES**.

**VIC-06 — Regicide.** Each player starts with a King unit (CLS-06). A
player whose King dies is eliminated immediately, whatever else they
own.
*Source:* GAP 8.4. · *Impl:* shipped (Package C, 2026-10-29) — the King
is a unit row (wiki, King: 75 HP, no attack, armor 0/0, speed 1.32
tiles/s, Line of Sight 6, occupies 1 population slot; the CLS-06 flags
`regicide_unit` and `immune_conversion` set, `regenerates` 0 — kings
do not regenerate, unlike heroes); one King spawns beside each Town
Center when a match opens with the Regicide setting, and the death
sweep checks the row's flag and routes to elimination, as this note
prescribes. Kings are also excluded from wolf prey (wiki, King: not
attacked by predators). Recorded gap, outside this note's text: DE's
Regicide opening also grants each player a Castle — a start-package
delta (cf. VIC-10), not implemented here; it awaits its own ruling.
· *Status:* **MATCHES**.

**VIC-07 — Sudden Death.** Losing your (last) Town Center eliminates
you. No rebuild window.
*Source:* GAP 8.5. · *Impl:* shipped (Package C, 2026-10-29) —
evaluated on Town Center destruction events in the death sweep (the
shipped form of this note's predicate variant): in a Sudden Death
match, a Town Center entity's death flags its owner out when no other
living Town Center entity of theirs stands. A Town Center under
construction is a building record, not the entity, and does not save
the player (the note's "no rebuild window"); deleting your own last
Town Center (SEL-14's path) is the same event and eliminates the same
way. · *Status:* **MATCHES**.

**VIC-08 — King of the Hill.** Hold the central Monument (AI-09) for
the map-size countdown to win; losing majority presence at the Monument
loses the hold and the countdown.
*Source:* GAP 8.6; wiki, Conversion (Monument capture note). · *Impl:*
shipped (Package I, 2026-10-30) — a Gaia Monument
(`BuildingKind::Monument`, tag 21, 4×4 — renumbered at the landing:
the builder tree's 16 was already the University on current main;
the wiki gives the Monument
the Wonder's appearance and no separate footprint; HP 4800 nominal,
never damaged; sight 8 per wiki, Monument, DE update 141935) is
placed at the map center at construction, and ownership follows
AI-09's presence rule. The countdown is VIC-02's size table at this
game's 120×120 = Tiny map: 100 years × 5 s = 30,000 ticks, running
only while a player owns the Monument; on capture with under the
100-year floor remaining it resets to the floor (wiki, Monument — on
Tiny the floor equals the full countdown, so every capture restarts
it). The wiki King of the Hill article's 550 years is its classic
default-map figure; this note keys the countdown to VIC-02's table
and the table governs. Expiry sets a sticky winner folded into the
match state's elimination checks. Recorded remainders, outside this
note's text: the Monument's resource trickle (wiki, Monument:
0.8/s = 48/min per resource, against the KotH article's 50/min —
the sources conflict and neither rule note carries it) and DE's
no-building zone around the Monument. · *Status:* **MATCHES**.

**VIC-09 — Death Match is a settings delta.** Same rules as Conquest/
Standard, but players start with very large stockpiles and the economy
begins effectively post-Dark-Age. No rule in this book changes.
*Source:* GAP 8.6. · *Impl:* shipped (Package I, 2026-10-30) — the
`death_match` flag on `VictorySettings` (bit 3 of the
`new_match_victory` flags word — the builder tree's bit 2 was taken
by VIC-03's relic victory on current main; shifted at the landing)
replaces both players' opening
stockpiles with the mode's documented DE figures: 20,000 food /
20,000 wood / 10,000 gold / 5,000 stone, applied last in construction
so it wins over the Empire Wars start if the flags combine. The
opening is otherwise standard (Dark Age, 3 villagers, Scout).
Recorded: DE's Post-Imperial starting-age default is NOT assumed —
the wave-2 audit flagged it for the cycle rather than the package,
and it awaits its own ruling. · *Status:* **MATCHES**.

**VIC-10 — Empire Wars is a start delta.** Players start in the Feudal
Age with a pre-built working economy (villagers already distributed on
resources, basic buildings placed) instead of the standard opening.
*Source:* GAP 8.6. · *Impl:* shipped (Package I, 2026-10-30) — the
`empire_wars` flag on `VictorySettings` (bit 4, shifted at the
landing like VIC-09's) runs an alternative
start package for both players at construction: Feudal Age with Loom
researched (the mode's documented starting conditions — official DE
announcement and starting-conditions list), resources stay ECO-17
standard 200/200/100/200, and a completed town is placed by a
deterministic anchor search on the placement rules: Mill beside the
berry patch, Mining Camp beside the main gold cluster, 3 Lumber
Camps spread along the woodline, Barracks, 6 Houses, 5 Farms around
the Mill; 27 villagers tasked in id order (population 28/35).
**27-vs-28 resolution:** the wiki Empire Wars article declares 27
villagers and lists 4+12+6+6 = 28; the declared total governs (two
further sources state "27 Villagers + 1 Scout" outright). Within the
list, gold 4 is corroborated by the article's update-42848 changelog
(one additional villager on gold, from 3), wood 12 by the three-camp
structure, and the idle 6 by an independent build guide ("the 6
Villagers that spawn there"); the food line is the only figure no
second source reaches, so it carries the slip: 5 on food = 2 on
Farms (kept) + 3 on Berry Bushes (4 → 3). No neutral herdables are
placed (holds by construction — this generator places herdables only
inside start packages); the boar/sheep layout is untouched (the
current article pins no boar removal; the 2019 announcement's "no
wild boars" is stale against the current article).
· *Status:* **MATCHES**.

**VIC-11 — Resignation leaves ruins.** When a player resigns (or is
eliminated), their units are removed, but their buildings remain
standing on the map (inert, owner = resigned player). Their Markets and
Docks remain valid trade targets (TRD-07).
*Source:* GAP 8.10; wiki, Gold (trade with resigned players). · *Impl:*
resignation is a command that sweeps own units to the death path
(without score credit to anyone) and flags the player inactive. ·
*Impl (VIC-11 package):* shipped — `Command::Resign { player }`
(owner byte, named explicitly like Tribute's seats) applies at the
tick boundary: it flags the player `resigned` (hashed only while
set, marker 0xD1 after `mode_out`'s byte, so a resignation-free
stream — the golden scenario included — stays byte-identical;
save v15 carries the flag and command tag 48), drops the player's
production queues, lifts their garrisoned units out of every host,
and zeroes every owned unit's HP with `last_hit_by` cleared — the
Delete discipline — so the same tick's death sweep removes them
with no VIC-04 credit and no INF-11 kill credited (losses still
count). The Town Center entity and every placed building are NOT
swept: they remain standing, owner unchanged, and inert — the
economy phase and the weapon steps skip a resigned owner's
queues and weapons, no new training or research is accepted
there, the relic trickle skips their Monasteries, and the AI step
no longer drives a resigned opponent. `match_state` reads the
flag as the resigning player's loss (human Defeat checked first,
as with every ending). Elimination (VIC-01) already left
buildings standing; pinned here too. Trade is untouched:
`can_trade` never consults the flag, so a resigned player's
Markets remain valid depots and a full round trip against one is
pinned by `vic11_tests` (TRD-07's resigned clause). Client: the
pause menu's existing Resign button now also serves local
matches — locally it issues `{t:'resign'}` through the ordinary
order path (`push_resign(localOwner)`, replay-recorded); online
it keeps its relay flow, and the same semantic command is valid
in lockstep bundles (netplay validate/apply name the resigning
seat from the bundle owner). Pinned by `vic11_tests` (10 tests:
sweep + outcome both seats, no-credit, garrison sweep, ruins
standing/owned/inert incl. a resigned tower never firing,
elimination ruins, resigned-Market round trip, ignored/invalid
resignations, conditional hash, save round-trip incl. a pending
command). · *Status:* **MATCHES**.

**VIC-12 — Allied Victory pools team outcomes.** With Allied Victory
enabled, a team wins or loses together: conquest requires eliminating
every opposing player, relic/Wonder countdowns read team state (VIC-03),
and team score is the mean (VIC-04).
*Source:* GAP 8.7; wiki, Diplomacy (the "Allied Victory" box, in the
AoE II section; the shared-condition paragraph with the Wonder
example, re-fetched 2026-11-05); wiki, Victory (conquest = one
player, or every remaining player allied with allied victory,
remaining; time-limit/score go to "the player or team"); wiki,
Score (the team mean, at VIC-04). · *Impl:* shipped (Teams T2,
2026-11-05) — an opt-in `VictorySettings` condition
(`allied_victory`, WASM flags bit 7, the flags byte's last free
bit), off in plain Conquest, whose streams stay byte-identical:
the settings join the hash only off-default inside the existing
victory block (no new hash bytes) and ride the existing save
flags byte (no new save version — the relic/Wonder holder pairs
below carry the re-keyed byte as-is). With the setting on,
`match_state` folds every predicate from player to victory
scope (the seat plus its allies, per T1's `allied()`; a
`NO_TEAM` seat's scope is itself alone): conquest, mode-out
and resignation fold to team elimination (every member out,
by any mix of the three per-player outs; AI resignation stays
a per-seat out feeding the fold, read after seat 0's team as
before); the relic census sums the team's Monastery stores
and the Wonder census reads any member's completed Wonder,
both tracked holders re-keying to the team while the setting
is on (owner tags while off — the field's meaning follows
the settings); score endings compare team means through
`team_score_for` (VIC-04's mean); the King of the Hill
outcome reads the team of `koth_winner`. Every per-player
predicate underneath is unchanged, so with the setting off —
or with distinct teams, where every scope is a singleton —
each outcome is today's, pinned outcome-for-outcome by the
T2 suite against the off path. The client surfaces the
checkbox in both prematch panels beside the relic opt-in
(Package C's pattern), the label in EN/PT/ES. Recorded
readings: (1) pooling is proven on staged two-seat sims in
both configurations (same-team pooling and distinct-team
equivalence) and is selectable in the shipped prematch
panel; (2) no shipped match can field a team of 2+ *against*
another team, so pooled outcomes are exercised in the
allied-vs-nobody and 1v1-equivalence shapes until the
multi-seat program exists; (3) the single-pair countdown
limitation stands as recorded under VIC-02 (pooling does
not lift it), and the Regicide/resignation team scope is
the per-player reading the dossier adopted (its registers
#6/#7: DE's team form is UNVERIFIED, the per-player out
feeding the team fold is the conservative reading). ·
*Status:* **MATCHES**.

---

## 17. Multiplayer determinism rules

**NET-01 — Lockstep: only commands cross the wire.** In multiplayer, no
client sends state. Every client receives every player's commands and
simulates the identical game locally (SIM-02/12). Bandwidth is therefore
trivial (≈1 command per player per 1.5–2 s in typical play); latency is
absorbed by scheduling, not by prediction.
*Source:* Bettner & Terrano (whole paper); OPENAGE-RESEARCH §2.6; GAP
10.1. · *Impl:* the M8 net layer (play/netplay.js) transports only the
semantic command vocabulary, applied on both clients in slot order;
state never crosses the wire. · *Status:* **MATCHES** (shipped M8,
2026-10-18).

**NET-02 — Commands execute two turns ahead.** Commands are stamped for
execution at tick N+2 communication turns (≈200 ms turns in the reference
design), giving every packet a full turn to arrive. The delay is fixed
per match settings, never adaptive mid-match.
*Source:* Bettner & Terrano (the N+2 rule); DE confirmation and the
turn-length refinement (the ≈200 ms is an adaptive default — the
slowest participant sets the pace — while the +2 offset is fixed):
2026-11-22 research (skirmish-study/research-de/tec11-net02.md §B).
· *Impl:* converged 2026-11-22 (NET-02 package): the transport's
communication turn is 20 ticks — ≈196 ms wall at the standard 1.7×
speed (the wall length scales with the match speed setting, the
client's standing SIM-11 convention) — and every bundle is stamped
for execution exactly 2 turns after the turn in progress when it
was issued (N+2 ≈ 392 ms at standard speed), the offset fixed for
the whole match: the lag-adaptation machinery (host delay
proposals) is removed, and a stray proposal is decodable but never
consumed. Execution inside a turn is incremental — a turn's
bundles apply before its first tick, then its ticks run one by
one on the anchor schedule (catch-up after a stall is bounded per
pump) — so motion stays smooth and only command application is
quantized to turn boundaries; a turn's ticks still begin only
when both bundles are in hand (NET-03's pace adaptation). Local
single-player input does not take the bundle path (it applies
immediately, delay 0) — unchanged, and outside this rule's
multiplayer scope. Pinned by `play/netplay.test.mjs` (the N+2
application at the stamped turn in a two-session harness, the
fixed delay under a 400 ms-lagging link, mid-turn rebase
completion, settle-to-boundary before a resync snapshot) and
verified against the production relay with the
real WASM sim by `play/netplay.integration.mjs` (90 turns,
per-turn hashes equal, replay re-executes identically) and
`play/rejoin.integration.mjs` (two drop/rejoin cycles, 150
compared turns each, 0 desyncs). · *Status:* **MATCHES**.

**NET-03 — The slowest machine sets the pace.** If any client cannot keep
up, the whole match slows (never drops sim time): the design deliberately
prefers a steady slower game to a jittery one. A client ahead simply
waits at the turn boundary.
*Source:* Bettner & Terrano ("slower-but-steady beats jitter"). ·
*Impl:* turn gating in the M8 session: a turn executes only when
both bundles have arrived; a client ahead waits at the turn boundary
and sim time is never dropped — a slow peer slows the match's wall
clock, not its logic. · *Status:* **MATCHES** (shipped M8).

**NET-04 — Per-tick hash comparison catches desyncs.** Clients exchange
the per-tick checksum (SIM-05); a mismatch means the match has diverged
and stops with diagnostics (tick, and per SIM-06 the subsystem) rather
than playing on in two different worlds.
*Source:* Bettner & Terrano; OPENAGE-RESEARCH §2.6. · *Impl:* the state
hash is exchanged and compared after every TURN (every 20 ticks); a
mismatch stops both clients with the turn number and the recorded
replay as diagnostics. · *Status:* **MATCHES** (from DIFFERS —
bot-loop 2026-10-29, fidelity-audit Package B slice: the hash
message now carries the hash after EVERY tick of the turn plus,
per tick, the SIM-06 subsystem parts (exposed to the client by a
new pure-read `state_hash_parts` WASM export, "rng,world,economy,
targeting,full"); comparison is per tick and a mismatch stops
both clients with the turn, the exact tick, and the first
diverging subsystem named (rng / world / economy / targeting /
tail), shown on the desync card next to the recorded replay.
Legacy single-hash messages from a cached older client are still
accepted and compared against the turn's last tick. Pinned by
`play/netplay.test.mjs` (per-tick catch, subsystem naming, legacy
comparison, strict codec).)

**NET-05 — No local factor may influence the sim.** Graphics settings,
adaptive quality tier, hardware speed, frame rate, spare CPU — none may
alter any sim input, iteration order, or RNG draw. Visual fidelity scales
freely; the simulation is identical for a phone and a desktop.
*Source:* Bettner & Terrano ("simulate identically regardless of spare
time"); OPENAGE-RESEARCH §2.6. · *Impl:* enforced structurally — the sim
crate has no quality/settings parameters; the adaptive-quality system
lives entirely in the renderer. · *Status:* **MATCHES** (as an
architecture rule — the renderer already scales independently, and
the M8 session's wall clock paces execution without ever entering
the sim).

**NET-06 — RNG discipline is a networking rule.** Because all machines
must draw identically (SIM-04), any system that consumes RNG must do so
inside the sim's fixed iteration, in an order defined by entity ids —
never from rendering, never from unordered containers, never from
real-time events. (First application: PRJ-03.)
*Source:* OPENAGE-RESEARCH §2.6. · *Impl:* code-review rule for the sim
crate; the RNG is unreachable from `wasm.rs` exports. · *Status:*
**MATCHES** (discipline in place; the first consumer, PRJ-03,
landed with M3, and the M8 transport consumes no RNG either).

**NET-07 — Spam commands are filtered.** Issuing the identical command
to the identical location repeatedly (a common accidental double-issue)
is deduplicated by the command layer; command volume per player is
bounded by the transport.
*Source:* Bettner & Terrano (duplicate-command filtering; players average
an order every 1.5–2 s). · *Impl:* shipped in M8's bundle assembly:
exact duplicates within one bundle collapse, bundle size is capped
(256), and every inbound command is structurally validated before it
can reach the sim — the sim still executes what it is given.
Completed 2026-10-30 (Package K, the wave-2 audit's minimal build):
the per-player command budget is documented at the cap itself
(BUNDLE_CAP per player per turn; the sender drops the excess,
counted, and the codec rejects an oversized inbound bundle whole),
and network REDELIVERY is idempotent by construction — bundles
live in a Map keyed by turn, a redelivered bundle finds its slot
already filled (or its turn below the rebase floor) and is
discarded, never applied twice; those discards are now counted
explicitly (`droppedRedelivered`, beside the in-bundle
`droppedDupes` / `droppedOverflow`). Each turn executes exactly
once (monotone `nextExec`). The stricter reading — deduplicating
a player's repeated orders across turns — is rejected on the
audit's evidence: in DE, issuing the same order twice is
legitimate play; what the source protects against is transport
redelivery, which is idempotent here. · *Status:* **MATCHES**.

**NET-08 — A replay is the match.** (Seed, settings, command stream) is
a complete recording (SIM-12); playing it back re-simulates the match,
with observer controls (free camera, per-player fog choice — VIS states
are derived, never stored) layered on top.
*Source:* GAP 8.9, 10.5. · *Impl:* M8 shipped the file format and the
viewer: every match (online or local) records (seed, mode, command
stream) client-side; the play page downloads it and re-executes it
under Watch replay with play/pause and speed controls and a free
camera. The per-player fog choice shipped 2026-10-28 (bot-loop front
7): the playback bar's Fog button cycles the viewer's fog through
each seat in the recording, then the fully revealed map, then back —
`myFog` derives the chosen seat's fog from the sim on every frame
(VIS states are derived, never stored, exactly as this rule
requires), and switching views clears the previous view's
explored-memory. · *Status:* **MATCHES** (from DIFFERS).

**NET-09 — Save/restore snapshots the sim.** A saved game is a full
serialization of sim state; its hash (SIM-05) verifies the snapshot, and
restoring re-enters lockstep from that tick as if the match had never
paused.
*Source:* GAP 10.6. · *Impl:* built (Package L, 2026-10-30) —
`Sim::save_game` / `Sim::load_game` (`sim/src/save.rs`): a
versioned full-state serialization whose body follows the hash's
own field order, extended with the behavioral fields the hash
omits (`next_building_id`, the AutoExplore pair, the pending
command queue); the state's SIM-05 hash trailers the file and
`load_game` verifies the restored state against it before
accepting — corrupt, truncated, foreign or wrong-version bytes
are refused whole. No renderer state is saved (fog visibility
lists are rebuilt from the fog grids). WASM exposes
`save_game`/`load_game`, and the client's pause menu carries
Save game / Load game (a `.sk2save` download / file pick) for
local matches; online matches keep M8's rejoin (re-simulation)
as their restore path. Tests (`sim/tests/save_restore.rs`):
round-trip with hash equality mid-match, byte-identical
re-save, and a restored match continuing bit-identically under
the same commands for 1200 ticks; corruption cases refused. ·
*Status:* **MATCHES**.

**NET-10 — Chat and taunts never enter hashed state.** In-game chat,
taunts, and flares-as-messages travel beside the command stream; they
must not consume RNG, alter iteration, or be required to reproduce a
match (a replay need not contain them, though it may record them for
display).
*Source:* Bettner & Terrano (command channel discipline); GAP 10.2. ·
*Impl:* the transport's
non-command messages (presence, handshake, telemetry) travel beside
the bundle stream and never enter hashed state; the sim never sees
them. In-game *effects* of chat-adjacent features (flare position
INF-04) are client-side rendering. Chat and taunts themselves
shipped 2026-10-25 (commit 071eeb9): in-game chat rides its own
WebRTC data channel beside the command stream (`play/chat.js`) —
content never touches the relay, storage, telemetry or a replay,
and the sim never sees it; a bare mapped number sends only the
taunt code and both clients play their LOCAL generated sound, so
no chat or taunt ever consumes RNG, alters iteration, or is
required to reproduce a match (pinned by `play/chat.test.mjs`,
which proves chat content never appears in a signaling frame, and
`play/netplay.test.mjs`'s rtc-envelope cases). Teams T3b
(2026-11-05) adds one more non-command message kind under the
same discipline: the Signal Allies flare (`{type:'flare', x,
y}`, INF-04) rides the room socket beside the bundle stream —
the codec bounds its coordinates, the lockstep session never
consumes it, a flare inside a bundle rejects the bundle whole,
and its only effect is client-side rendering (pinned by
`play/teams-t3b.test.mjs`). · *Status:*
**MATCHES**.

**NET-11 — Diplomacy is match state, not sim physics.** Player stances
(ally/neutral/enemy) live in a diplomacy table consulted by targeting
(CMB-08), gates (BLD-13), and trade (TRD-07 — mostly by ignoring it).
Changing stance is a command; the table is hashed state. In locked-team
matches it cannot change.
*Source:* GAP 10.3; wiki, Diplomacy (fetched 2026-11-05 for the
Teams dossier: the directed table — "player 1 is set to ally
towards player 2, however, player 2's stance is enemy towards
player 1" is a legal state — the three stances, Neutral's
military-only auto-attack scope + its trivia confirmation,
Locked Teams, and the diplomacy tab showing the other players'
stance towards you). · *Impl:* shipped in Teams T3a (2026-11-05).
The table is a directed `[[u8; 2]; 2]` on `Sim` (tags 0 Ally /
1 Neutral / 2 Enemy), initialized from T1's team assignment at
construction (same team → Ally, anything else — distinct teams
or `NO_TEAM` — → Enemy) and read through `stance_for(viewer,
other)`. `TeamSettings` gains `locked_teams` (default true, DE's
standard-games posture): while locked the table is frozen and
stance changes are refused. Changing stance is a command —
`Command::SetDiplomacy { player, target, stance }` (pending-
command codec tag 50, append-only; the sender is named in the
command exactly like `Resign`'s seat, because the lockstep wire
form names no sender — the bundle's owner supplies it at the
WASM boundary, the `push_resign`/`push_tribute` discipline; the
plan's literal variant name `SetStance` was already CMB-09's
per-unit stance command in this tree, so the diplomacy variant
carries its own name). A change alters only the sender's row;
it is refused whole when locked, when either seat is
self/Gaia/unknown, or when the stance tag is invalid.
Consumers consult ONE predicate, `can_auto_acquire(viewer,
target_owner, target_is_military_unit)`: Enemy → the full
CMB-08 chain as always; Neutral → military units only (no
villagers, no Town Center, no buildings auto-acquired);
Ally → never acquired. It is consulted at all three CMB-08
acquisition sites in `combat.rs` (the unit chain, the building
weapons, the Town Center weapon), and the same row drives:
explicit attack validation (Ally-owned units and buildings are
refused — DE's "cannot attack an ally" clause, stated verbatim
in the wiki's AoE section and adopted for AoE II, spec register
#2; Neutral-owned targets stay orderable — manual tasking is
the documented neutral behavior); gates (BLD-13's derived open
state: an Ally-row unit opens like the owner's, an Enemy-row
unit holds shut, a Neutral-row unit **neither opens nor holds
shut** — adopted reading, register #9, UNVERIFIED in DE);
monk healing (MNK-10: Ally-row owners' units are healable,
Neutral/Enemy are not); conversion (Enemy- and Neutral-row
targets convertible — Neutral adopted, register #10,
UNVERIFIED; Ally-row never); and herdable stealing (AI-06: the
stealing side must be not-allied to the owner, read off the
stealer's stance row, whose initial value is Ally exactly for
teammates). Trade (TRD-07) and tribute (TRD-04) are untouched —
stance-independent in DE, as this rule's own text says of
trade. Under unlocked diplomacy the shared-vision read
(VIS-08) keys on the **mutual** Ally pair — both rows Ally —
so a one-sided Ally shares vision in neither direction
(adopted ruling, register #11, UNVERIFIED); locked matches are
mutual by construction and read exactly T1's team union.
*Hash/save:* the stance table joins the hash only while a cell
differs from its construction-derived initial value, behind
marker 0xC5 (the two off-diagonal cells in slot order), and
`locked_teams = false` extends the T1 settings block (marker
0xC4 gains the lock byte) — so every default stream (locked,
distinct teams, Enemy/Enemy) is byte-identical to before and
the golden hash does not move; a stance changed back to its
initial value leaves no trace. Save v18: the team block gains
the lock byte, the stance cells ride while the settings are
unlocked or any cell differs (explicit presence byte — the
condition is stated verbatim in the v18 header comment), and
tag 50 restores a stance change queued across a save. The
table's reachable non-default states in shipped matches are
the unlocked 1v1 shapes (Neutral, one-sided Ally) and the
same-team locked default; multi-party tables await the
multi-seat program. The client half landed in Teams T3b
(2026-11-05): the diplomacy panel paints both rows from
`stance_for` (my row toward the foe and the incoming row —
the foe's stance toward me, which DE's tab also shows), the
foe row carries a stance selector in unlocked matches
issuing `{t:'diplomacy', to, s}` through both dispatch paths
(the wire form is deliberately not `{t:'stance'}` — that is
CMB-09's per-unit stance), and the prematch surfaces (pause
menu, create panel, room screen) carry the host's
unlocked-teams toggle as bit 16 of the packed teams word
through the handshake, resync and replay meta; in locked
matches the selector renders disabled and the panel states
the lock. A loaded save renders the selector disabled (the
ABI exposes no lock read — the client never offers a control
whose acceptance it cannot know). Pinned client-side by
`play/teams-t3b.test.mjs`. Sim-side pinned by `sim/src/diplomacy_tests.rs`
(12 tests: construction derivations, locked refusal with
stream-identical hashes, invalid-order refusals, neutral
military-only acquisition with explicit tasking preserved,
one-sided Ally directionality, heal/conversion per row, sheep
non-stealing by allies, mutual-Ally vision, hash-trace and
save/queued-command round-trips) plus two gate cases in
`sim/tests/gates.rs` (ally opens; neutral neither opens nor
holds shut). The diplomacy panel's stance controls and the
prematch unlocked-teams toggle are the T3b client package —
this rule is about match state, and the state, command,
consumers, hash and save are what land here; the panel already
paints the table's data through the `stance_for` WASM export
this package adds (with `push_set_diplomacy`). · *Status:*
**MATCHES**.

---

## 18. Information rules — what the player sees

**INF-01 — Attack alerts are throttled and located.** When your units or
buildings come under attack, you get an audible warning and a flashing
marker at the location (minimap + Backspace jumps there, SEL-10).
Alerts are rate-limited so a raid cannot spam the channel into useless-
ness.
*Source:* GAP 11.2; wiki, Mini map (signal conventions). · *Impl:*
client-side, as this entry's own note prescribed — the client diffs
HP arrays. Clause-by-clause audit (2026-10-22 night run, against
the shipped client): (1) *audible warning* — the own-seat HP diff
(entities + buildings, in `updateAudioWorldState`) plays the
underAttack horn; shipped with the audio layer 2026-10-20.
(2) *flashing marker at the location* — shipped 2026-10-22:
`play/alerts.js` turns the same diff into a located alert (the
first own thing that lost HP, at its position); the minimap
paints a flashing X there (6 s lifetime, 500 ms blink cadence,
the click-marker red), drawn by `renderMinimap` from state the
caller computes — the renderer stays a dumb painter.
(3) *Backspace jumps there* — shipped 2026-10-22 under SEL-10:
the jump is bound to BOTH keys the sources name (GAP's Backspace,
the wiki Return-of-Rome table's Home), centering the camera on
the most recent alert. (4) *rate-limited* — one located alert
per 9 s, the horn's own clock (`ALERT_MIN_INTERVAL_MS` ===
`CUE_INTERVALS_MS.underAttack`, pinned equal by
`alerts.test.mjs`), so horn and marker can never disagree about
whether an attack was announced. · *Status:* **MATCHES**.

**INF-02 — Milestones are announced.** Your own completions (research
finished, building finished, wonder progress) and global events (any
player advances an Age, a Wonder is completed anywhere, a relic/wonder
countdown starts — VIC-02/03) appear as messages/sounds. Countdowns are
visible to all players while active.
*Source:* GAP 11.2; standard reference UI behavior. · *Impl:* the
event feed (play/feed.js diffs + app.js's snapshot layer), with
the audience resolved exactly as this entry requires. Clause-by-
clause audit (2026-10-22 night run): (1) *your own completions* —
research finished and building finished post feed lines and play
their stingers (shipped 2026-10-19/20 with the feed and audio
packages). (2) *global events: any player advances an Age* —
shipped 2026-10-22: the feed layer also tracks the opponent's
age through `age_for` — a player's current Age is always public
(INF-07), so this observes no private state — and posts the
announcement with the age stinger. (3) *wonder progress, a
Wonder completed anywhere, a relic/wonder countdown* — no
Wonders or Relics exist in the game's scope yet (VIC-02/03 are
themselves unbuilt features); those clauses attach when those
features land, and the "countdowns visible to all players"
clause with them. Every clause that has an instance in the
current scope is satisfied. · *Status:* **MATCHES**.

**INF-03 — Idle and housed indicators are always visible.** The UI shows
a live idle-villager indicator (with the SEL-08 key behind it), an idle-
military indicator, and a housed warning when production is stalled by
BLD-10.
*Source:* GAP 11.3, 11.9. · *Impl:* shipped (M4) — the top bar carries
both idle indicators (icon + live count, lit while anyone stands free),
each a button running the SEL-08/09 cycle; the housed warning ships as
before (the top bar tints population at cap; the Train button explains
itself). · *Status:* **MATCHES**.

**INF-04 — Minimap signals.** The minimap shows terrain, resources,
player-colored units/buildings through fog states (VIS-10), flashes at
attack alerts (INF-01), and displays ally flares: a flare is a visible
X marker + sound placed for allies only (Signal Allies).
*Source:* wiki, Mini map / Signal Allies; GAP 11.1. · *Impl:* minimap
rendering shipped (terrain, nodes, buildings, entities, viewport rect);
fog shading shipped with M7 (VIS-10); the attack-alert flash shipped
2026-10-22 with INF-01 (a flashing X at the alert location);
flares are a client command + net message (NET-10) and wait for
team games — there are no allies to signal yet. Teams T3b
(2026-11-05, client package on the T3a sim) ships the flare
surface: a Signal Allies button beside the minimap arms a
one-shot click (minimap or world); the flare travels as the
non-command net message `{type:'flare', x, y}` over the room
socket (NET-10 — never a bundle, never hashed, never in a
replay); receivers paint a flashing X reusing the INF-01
alert painter (the adopted 6 s lifetime / 500 ms blink — DE's
"a few seconds" is not pinned to a number in the fetched
source, Teams spec register #3) in the sender's player color
(an adopted presentation choice, not a DE claim) and play a
cue through the audio layer (the existing 'select' synth
cue; DE's flare sound is likewise unpinned). Solo/AI matches
have no human recipient: the button still arms and the sender
sees their own marker — presentation only, no DE parity
claimed for self-display. The shipped surface is unit-pinned
by `play/teams-t3b.test.mjs` (codec, bundle exclusion, painter,
panel). **The Status does NOT flip in this package**: INF-04's
content is what another player sees, and its MATCHES flip is
gated on the bot-loop's live two-client proof (host sets the
guest seat Ally + unlocked; the guest flares a point; the
host's minimap shows the flashing X and plays the cue within
the marker's life) — proof pending at this commit. **Live
two-client proof landed 2026-11-18 (bot-loop run #422)**: a
host created a 1v1 Arabia room with the guest seat set to
Ally + Unlocked teams (+ Allied victory); the guest joined,
readied, and placed 6 flares beside the minimap (game times
01:28, 03:05, 04:34, 05:47, 06:58, 08:06), each showing the
sender's own red X; the host independently observed the
guest's red X on its minimap at game ~03:03–03:05,
~04:35–04:37 (probable) and ~05:52–05:53 — matching the
guest's 03:05, 04:34 and 05:47 placements within sampling —
in the sender's player colour, at the guest's base area,
short-lived within the adopted 6 s marker life. The blink
cycle itself and the audio cue are not directly witnessable
by the automated sessions (single-frame catches; no audio
channel) — both remain covered by the unit pins on the
painter/codec above. The same session incidentally proved
the disconnect path live (88 s rejoin window, Claim victory
enabling only after expiry). ·
*Status:* **MATCHES** (map, fog and alert flashes yes; ally
flares proven live between two clients — host saw the
guest's X in the sender's colour within the marker's life).

**INF-05 — Selection panel shows identity and health.** A single selected
unit/building shows its portrait, HP bar, attack/armor stats, and (for
your production buildings) queue and rally (INF-06). A group selection
shows a grid of portraits with per-unit HP tinting. Enemy entities show
HP when visible; their orders, queues, and cargo never.
*Source:* GAP 11.5, 11.6. · *Impl:* the selection panel ships with kind
name + HP (M3's HP model + ABI) and, for production buildings, the
queue contents — units and research alike (M6). Rally points DO
have their visual marker — the selected building's/TC's rally flag
(`drawRallyFlag`, shipped with SEL-13; this entry's earlier text
was stale, corrected 2026-10-22). The attack/armor stats landed
2026-10-28 (bot-loop): the panel appends the selected unit's /
building's attack and melee/pierce armor to its info line, read
from the sim's effective rows through the read-only
`entity_display_stats` / `building_display_stats` getters
(`Sim::stats_for` / `unit_stats` for entities — the Town Center
included, as an entity — and `Sim::building_weapon` + the
per-Age armor rows for placed buildings), so the displayed
numbers are the very numbers combat uses, tech patches included;
the stats join the panel's render signature, so a completed
research refreshes them the tick it lands. Unarmed selections
show armor only. The group grid's portraits are clickable, as in
DE: clicking one narrows the selection to just that unit
(bot-loop fix 2026-10-30 — the cells were inert spans; two live
sessions on the 726e8ed build reported the dead click). ·
*Status:* **MATCHES**.

**INF-06 — The command panel is the tech tree's front door.** A selected
unit/building's panel shows exactly its available actions (build menu,
train buttons with cost tooltips, research buttons, stance buttons,
special commands like Town Bell / Set Rally), greyed with reasons when
unavailable (prerequisites TEC-07, housed BLD-10, unaffordable ECO-01).
A full-screen tech-tree view shows the whole graph.
*Source:* GAP 11.4. · *Impl:* the command panel ships in basic form
(villager → House/Farm with placement flow; TC → Train with the
queue count + progress in the selection info line, no badge on the
button face (2026-10-19), and housed explanations) — buttons are data-driven from the same
availability functions the sim validates with (BLD-15), so panel and sim
can never disagree. The full-screen tech-tree view shipped
2026-10-31 (wave-1 leftovers): `play/techtree.js` carries the
whole graph — every technology's tag, host building, required
Age, cost, research time and prerequisite — as a mirror of
`sim/src/tech.rs`, pinned against the Rust source by
`play/techtree.test.mjs`; the view (top-bar Tech Tree button)
paints each node researched / available / locked from the
local player's researched mask and Age (the advancements read
off the Age itself, never a mask bit), and never pauses.
· *Status:* **MATCHES**.

**INF-07 — Public vs. private information.** Always public in-match:
every player's score (VIC-04), current Age, and population. Always
private: stockpiles, exact army composition (beyond what scouting sees),
research in progress, and queue contents. The diplomacy screen shows
stances and hosts tribute (TRD-04).
*Source:* GAP 11.7; wiki, Score (live visibility). · *Impl:* the ABI
exposes per-player public fields only; even in single-player the client
should read through that lens so multiplayer needs no information rework
(VIS-09's discipline applied to stats). Completed 2026-10-30
(Package K, as the wave-2 audit recommended — a documented
consequence of TRD-04): the diplomacy screen now ships (top-bar
door, never pausing) showing every player's stance, current Age,
score (VIC-04) and population, and it hosts tribute. The private
half holds by construction: no surface reads the other player's
stockpile, queue contents or research in progress — foe
selections have carried info-only contexts since M5/M6, and the
diplomacy screen reads only the public per-player fields
(`score_for`, `age_for`, `population_for`). · *Status:*
**MATCHES**.

**INF-08 — The game clock counts game time.** The displayed clock is
elapsed *game* time (ticks ÷ 60), formatted mm:ss (h:mm:ss past an hour),
so speed settings (SIM-11) stretch it exactly as they stretch the game.
*Source:* GAP 11.9. · *Impl:* shipped, removed, restored — the clock
originally shipped in the top bar, was removed on 2026-10-17
(`1432660`, "space for nothing"; this entry's MATCHES went stale for
the whole interval — the time showed only on the end screen), and was
restored on 2026-11-16 (client batch, under Claudio's standing rule
that basic fidelity decisions resolve by documented DE): the
`#game-clock` element is a permanent top-bar child again and
`updateTopBar` derives its text from `tick_count()` on every frame in
every state — playing, paused (the frozen game time, as the tick
count itself stands still), the end screen and playback — so it
persists through Pause/Resume instead of disappearing. · *Status:* **MATCHES**.

**INF-09 — Order feedback is drawn, not simulated.** Move markers,
attack pings, queued-order flags (SEL-12), and the placement ghost are
pure client renderings of commands the player just gave; they appear in
no hash and no replay data beyond the commands themselves.
*Source:* GAP 11.8; NET-08/10 (what replays contain). · *Impl:* the
placement ghost ships (invalid = red); the order queue shipped with M4
(SEL-12); the transient move marker ships as INF-09a (2026-10-20);
attack orders draw nothing, per the same evidence (an object
right-click shows no marker and no pulse). The queued-order flags —
the last unrendered half — shipped 2026-10-21: the sim exposes each
entity's order route read-only (`order_route` / the
`entity_order_route` ABI: the current order's target while it
belongs to a chain — orders queued behind it, or the order itself
popped from the queue, tracked by the conditionally-hashed
`order_from_queue` provenance bit — then every queued order's
target, object orders resolved to their target's current
position), and the client plants a small player-colour pennant at
each point for the selected own units (group selections draw only
the leader's chain, per the "Waypoint Markers" article cited in
INF-09a), drawn after the fog dim like DE, whose flags sit in the
black (study 2, `frames/f_006.jpg`). A flag exists exactly while
its order does: completion, replacement and death remove it by
construction. · *Status:* **MATCHES**.

**INF-09a — The click marker (transient order confirmation).** A
right-click whose order resolves to a GROUND target (plain move from
the main view or the minimap, a queued ground move, a rally-point set)
plays a brief marker at the exact clicked point: four red arrowheads
start apart on the diagonals, converge until they meet, then fade —
~0.45 s total. A right-click on an OBJECT (resource node, unit,
building — gather / attack / repair / drop-off) shows NO ground
marker, and no target pulse is drawn either: none is visible in the
evidence. Build placement shows no marker (its ghost is the feedback).
*Evidence:* Study 1 DE footage (`~/workspace/skirmish-study/video1/`,
Spanish beginner tutorial), frame-analysed 2026-10-20 — the marker is
visible mid-animation in `frames/f_011.jpg` (red X in the fog at the
scout's destination) and its full life was measured from the raw
video at 29.97 fps: heads start separated, converge to an X over
~0.3 s, collapse and vanish by ~0.45 s; red throughout (sampled
pixels in the #d2342c–#e23b2e family). The same marker fires on
repeated ground clicks throughout the video (e.g. the scout's
re-tasking clicks at ~80.7–83 s), including clicks into unexplored
fog — it is the player's own order echo, not world information. The
original Age of Kings manual separately documents the QUEUED form:
"A waypoint marker appears at each point" (Shift + right-click) —
in current DE those queued markers are persistent flags (Study 2,
flag grounded in `frames/f_006.jpg`); the persistent-flag half
remains open below. The official support article "Waypoint Markers"
adds that, for queued group orders, only the group leader's markers
display. Attack-move does not exist as an order in Skirmish II's
current scope, so no red-variant is invented for it. *Impl
(2026-10-20):* `play/clickmarker.js` — pure mapping (resolved order
kind -> marker) + animation math, unit-tested; `app.js` spawns the
marker from `smartOrderAt`/`orderAt` (rally sets and pure ground
moves only; any object resolution returns earlier and spawns
nothing) and draws it after the fog dim, like DE. LOW tier shortens
it to 300 ms, never removes it. Client-only: no sim, command or
hash impact. · *Status:* **MATCHES** for the transient marker;
the queued-order persistent flags shipped 2026-10-21 under
INF-09 (which is now MATCHES in full).

**INF-10 — Sound is an information channel.** Unit acknowledgements,
work sounds, combat noise scaled by distance to the camera, alert horns
(INF-01), and milestone stingers carry game state to the player's ears.
All audio is original (clean-room), generated/synthesized in-house; no
reference audio asset may be used.
*Source:* GAP §12 (audio system); clean-room doctrine (see the clean-room section of the project README). ·
*Impl:* renderer-side only (play/audio.js), driven by UI actions
and client-side state diffs; zero sim, command or hash contact.
Clause-by-clause audit (2026-10-22 night run): (1) *unit
acknowledgements* — order cues per actor kind (villager /
military / building), selection and UI cues; shipped 2026-10-20.
(2) *alert horns* — the INF-01 underAttack horn, same package.
(3) *milestone stingers* — age fanfare, research, construction,
victory/defeat; same package. (4) *work sounds* — shipped
2026-10-22: a villager's gather/build animation impact frame
(the same frame that drives the tree-hit feedback) earns one
tool-strike tick, gain-scaled by the worker's distance to the
camera center. (5) *combat noise scaled by distance to the
camera* — shipped 2026-10-22: an all-owners HP diff (the
combat happening anywhere is world state the client already
renders) takes the drop nearest the camera center and plays
the combat cue through `distanceGain` (full at ≤4 wu, silent
at ≥38 wu; the engine's gate keeps it to one hit per 450 ms).
(6) *all audio original* — every cue is synthesized at runtime
with the Web Audio API (oscillators + filtered noise); there
are no samples and no audio files. · *Status:* **MATCHES**.

**INF-11 — Scores and statistics close the loop.** During the match, a
scoreboard shows live scores/ages/populations (INF-07). After the match,
the statistics screen presents the full timeline: scores over time,
military/economy breakdowns (VIC-04), units killed/lost, resources
gathered, technologies, and the map revealed.
*Source:* GAP 11.10. · *Impl:* shipped 2026-10-31 (wave-1
leftovers), in the Impl note's own shape: the sim keeps the
run counters beside VIC-04's credit points — units and
buildings killed/lost (kills cross-player only, losses every
death through the sweep; the Town Center counts as a
building) and resources gathered, credited only when a
villager's load reaches a stockpile (trade, tribute and
market exchange are not gathering) — and the client samples
both players' public totals once per game minute into a
score history. In-match, the top-bar Score board shows Age,
population and total per player (totals only — the VIC-04
categories stay post-game, DE's own split); the end card
draws the sampled timeline, lists the counters and each
player's researched technologies, and offers View map (the
revealed post-game map, with a Results chip back).
· *Status:* **MATCHES**.

**INF-12 — Occluded units are outlined in their owner's colour.** When a
unit is partially or completely hidden behind a taller object drawn
in front of it — a building, the Town Center, a tree — the unit's
silhouette shows through the occluder in the unit owner's colour, so
the hidden part stays readable and the unit stays selectable. It
applies to every unit the local seat can currently see — its own
units and enemy units alike (an enemy scout parked behind the
player's Town Center is the canonical case; Claudio's live report,
2026-10-22) — and to animals, whose owner's colour shows through
the outline even though the sprite carries none. It is a
pixel-occlusion aid only: a unit outside the seat's current fog
visibility shows nothing — explored memory is not visibility.
*Source:* AoE wiki, "Player" (§ Colors): "If the unit is obscured
or behind something, a player-colored outline of the unit will be
visible"; of animals, the colour "can still be seen through its
outline (if behind a building) or its health bar"; the same page's
gallery captions an image "Outlines of units behind a Stone Wall
in Age of Empires II: Definitive Edition". The Age of Kings manual
lists among its interface improvements "Units behind buildings and
trees are visible" — trees occlude too, not only buildings.
Ensemble's Age of Empires II design document ("Unit Visibility"):
the outline shows through the obscuring object for a unit
"partially or completely hidden by a taller object in the
foreground", through up to two levels of obscuring objects, the
obscured unit remains selectable inside its outline area, and "All
player controlled units will be visible, including owned units,
allied units, and enemy units". A DE-forum report
(forums.ageofempires.com, "Unit borders can't be seen behind
palisade walls", 2019) shows players expecting "a blue silhouette
(or whatever colour you are)" behind the Town Center, House, Mill,
Barracks, Watch Tower, Stone Walls/Gates, Stable, Archery Range,
Market, Blacksmith, Siege Workshop, Monastery, University and
Castle, and reports its absence behind palisade walls/gates,
Lumber Camps, Mining Camps, Docks and packed Trebuchets as a bug —
the intended rule is every building; ours follows the intent (no
walls in our roster; camps are full buildings). DE exposes no
setting for this — it is always on (the adjustable "Obscured Unit
Alpha" belongs to Age of Empires III/IV) — so ours has none either,
and it is never shed at any quality level (information, not
cosmetics; LOW only clips the silhouette to the occluders' rects
instead of their pixel alpha). · *Impl:* client only (2026-10-22) —
`web-preview/play/occlusion.js` holds the pure decision
(alpha-tight screen rects; painter depth — an occluder must be
drawn in front; the union covered-fraction, materially covered =
≥ 15% of the unit's alpha-tight rect; and the hard fog gate:
`fogVisible` must be literal current visibility) and is
unit-tested, incl. the enemy-scout-behind-own-TC case; `app.js`
records each draw item's sprite calls during the painter's pass
and paints an occluded unit's own sprite alpha, flattened to its
owner's colour, over the occluders, clipped to the occluders'
alpha — reduced to the silhouette's border (the clipped shape
minus its eroded interior, ~2 device px), so only the OUTLINE
shows through, as in DE; the earlier filled-silhouette rendering
was aligned to this rule's own text on 2026-11-16 (client batch,
Claudio's standing DE-fidelity rule). The Town Center occludes as the entity it is; trees
occlude as nodes; a foundation occludes at its full drawn height
(the construction clip is not replayed into the mask — a transient
of seconds). No sim, command or hash contact. · *Status:* **MATCHES**.

---

## A. Rule counts

219 rules total. Counts verified mechanically against the status tags in
this document (2026-10-18, M8 audit; re-verified for M9 the same day —
the open-games lobby changed no status, see the M9 note in section B;
updated 2026-10-19 for BLD-16, the Town Center footprint rule —
§7 gains one rule, one MATCHES; updated 2026-10-19 for BLD-17,
repair — §7 gains one rule, one DIFFERS, and BLD-07 moves
MISSING → DIFFERS; updated 2026-10-20 for INF-09a, the click
marker — §18 gains one rule, one MATCHES; SEL-17's status was
clarified the same day — its eligibility widened to all scouts,
so the entry is now a full MATCHES against current DE, with no
change to the totals: the entry's lead tag was already MATCHES;
updated 2026-10-21 for INF-09, the waypoint pennants — INF-09
moves DIFFERS → MATCHES, so §18 trades one DIFFERS for one
MATCHES with the rule count unchanged. The same run corrected
VIS-03's Town Center sight to the documented 8 tiles (status
unchanged) and MAP-09's gold layout to 7+4+4 (status
unchanged), and corrected the Militia cost to the current-DE
50 F / 20 G (update 141935) — recorded at the unit table in
`sim/src/units.rs`; the rulebook carries no per-unit cost
entry; updated 2026-10-21/22 for the rulebook gap batch —
eight status moves to MATCHES (SEL-07, SEL-14, MOV-01, BLD-02,
BLD-11, TEC-04, TEC-05, VIC-01), recounted mechanically below.
The same recount corrected two pre-existing table drifts the
per-entry tags expose: §4 counts 17 rules (SEL-17's entry was
never added to the row) and §15's AI-06 has been MATCHES since
its 2026-10-20 rework — the document holds 217 rules, not 216;
updated 2026-10-22 for the second gap batch: three status moves
to MATCHES (SIM-06 subsystem checksums, BLD-05 proportional
construction HP, CMB-08 the full auto-targeting chain) and two
narrowings with no status change (ECO-03 — Wheelbarrow shipped,
Hand Cart waits for the Castle Age; SEL-11 — build-resume
routed, the garrison context stays open), recounted mechanically
below; updated again 2026-10-22 (night run, final package) for
the stale-entry verification sweep of §18: INF-01, INF-02 and
INF-10 were audited clause-by-clause against the shipped client
— the audio layer and event feed (2026-10-19/20) already
satisfied most clauses, and the genuine gaps were closed the
same night (INF-01's located alert: minimap flash + the
Backspace/Home jump; INF-02's opponent age announcement;
INF-10's work sounds and distance-scaled combat noise) — so
all three move MISSING → MATCHES, and three entries narrow
with no status change (INF-04 — alert flashes now yes, ally
flares still no; SEL-10 — the alert jump shipped, only the
platform-reserved Ctrl+L remains; INF-05 — the rally marker
was already shipped, only attack/armor stats remain),
recounted mechanically below; updated 2026-10-22 for VIC-04,
the score formula — VIC-04 moves MISSING → MATCHES, so §16
trades one MISSING for one MATCHES with the rule count
unchanged, recounted mechanically below; updated 2026-10-22 for
INF-12, the occluded-unit outline — §18 gains one rule, one
MATCHES (Claudio's live report: the enemy scout parked behind his
Town Center), recounted mechanically below; updated 2026-10-22
for the Spearman/Skirmisher package — the two missing Feudal
base units ship with their documented tables (the
Skirmisher's train time is the current-DE 26 s of update
153015, not the study §3.5's resolved 22 s; the Spearman's
anti-camel row is the current +12, not the study's
superseded +9; the Spearman line's per-age LoS display on
the wiki is recorded at the unit row — the study's flat 4
stands, the Scout's CLS-04 patch remaining the only
age-keyed LoS) and PRJ-08's minimum range becomes
observable and enforced, so §9 trades one DIFFERS for one
MATCHES; CLS-01/CLS-02 and AI-04 record the new classes,
the shipped counter tables and the AI gap with no status
change, recounted mechanically below; updated 2026-10-22
for the Feudal technology completion — the seven missing Feudal
researches (Forging, Scale Barding Armor, Bloodlines, Double-Bit
Axe, Gold Mining, Stone Mining, Horse Collar) shipped through
the TEC-06 patch machinery, with the TEC-06 / ECO-02 / TEC-08
entries extended and ECO-14's Horse Collar clause corrected to
update 169123's proportional top-up (independently amended the
same day by the verification sweep above). No status moves:
the totals stand.; updated 2026-10-22 (day run)
for the orders & stances package: CMB-09 moves DIFFERS →
MATCHES (the four stances shipped, stance-gated acquisition
and chase; the Defensive leash stays recorded as a tuned
constant, and the wiki's defensive-retreat clause is recorded
in the entry as unmodelled) and CMB-10/CMB-11 move MISSING →
MATCHES (attack-move and patrol shipped as standing orders;
their semantics are now evidenced — the official forums'
attack-move thread, the wiki's Hotkey page, the GameFAQs
patrol guide, all fetched 2026-10-22 — superseding CMB-10's
earlier UNVERIFIED note), recounted mechanically below;
updated 2026-10-22 for AI-07, deer pushing — proximity now
triggers deer flight (Study #3 §c.1, the study's top finding;
wiki, Hunt, documents the approach-flee, the ~2-tile radius
stays an UNVERIFIED tuning constant), so §15 trades one
DIFFERS for one MATCHES with the rule count unchanged,
recounted mechanically below; updated 2026-10-22 for the
ECO-14 round-up follow-up — the shipped Horse Collar sweep
now rounds its proportional top-up up to whole food, per the
inference flagged in the entry (a half farm gains 19, not
18.75), with no status move; updated 2026-10-22 for the
BLD-13 wall-line correction — the drag expansion moved from
integer Bresenham to the supercover line (Claudio's live
report: segments scattered across rows instead of following
one line; the studied rule and sources are recorded in the
entry, DE's exact rasterization marked UNVERIFIED). No
status change: BLD-13 stays DIFFERS on the missing gates,
and the totals stand); updated 2026-10-24 for the BLD-13/20
wall-LINE correction — the drag expansion moved from the
supercover staircase to the straight-line raster (Claudio's
live report: a diagonal drag rendered as a zigzag of
alternating straight runs, a wall type he has never seen in
DE; DE's rasterization is now documented from the official
forum — straight lines for row/column/diagonal drags, an
L of diagonal + straight legs otherwise, at the same
max-axis tile count the new raster commits — and the
diagonal joints are sealed by the A* corner rule, pinned by
a new regression test; evidence, cell tables and the
corner-pair art approval are in the study dossier,
walls-de/DE-WALL-LINE-CORRECTION.md). No status change:
BLD-13 stays DIFFERS on the missing gates, BLD-20 stays
DIFFERS, and the totals stand); updated 2026-10-22 for the Farm
footprint — the Farm is 3×3 (Claudio's decision, adopting
the DE-documented footprint over his earlier 2×2
specification), closing ECO-14's footprint clause and
BLD-06's Farm divergence. No status moves: ECO-14 stays
DIFFERS on the work-rate cap and reseed queue, BLD-06 stays
DIFFERS on the Town Center divergence, and the totals stand;
counts corrected 2026-10-22 (Codex review follow-up) — a
fresh mechanical recount of the per-entry status tags found
§7's row stale by one: the four BLD DIFFERS are BLD-06,
BLD-07, BLD-13 and BLD-17 and the only BLD MISSING is
BLD-14, so §7 reads 12 MATCHES / 4 DIFFERS / 1 MISSING and
the totals on that tree are 119 MATCHES / 33 DIFFERS / 66 MISSING. No
status changed; the CMB-01 / CMB-13 entries gained the
verified mishit-composition note the same day (statuses
unchanged); updated 2026-10-22 for
AI-08, the predator wolf — AI-08 moves MISSING → MATCHES, so §15
trades one MISSING for one MATCHES with the rule count unchanged,
recounted mechanically below. The same recount corrects one
pre-existing table drift the per-entry tags expose: BLD-07's
2026-10-19 move MISSING → DIFFERS never reached the §7 row —
§7 counts 12 MATCHES / 4 DIFFERS / 1 MISSING, and the true
totals are 120 / 33 / 65); updated 2026-10-22 for BLD-18,
defensive buildings — §7 gains one rule, one DIFFERS (the
Watch Tower's base fire and the Outpost ship; garrison
arrows, Murder Holes, the Guard Tower upgrade and the Castle
HP step are the recorded remainders), recounted mechanically
below. (the recount
also corrects §7's printed DIFFERS/MISSING split, stale by
one since before this package: the entries themselves
recount to 12/4/1 on the pre-BLD-18 file).

updated 2026-10-22 for the Market package — §7 gains BLD-19
(the Market building, MATCHES) and §13's TRD-01/02/03 move
MISSING → MATCHES (the commodity exchange ships; tribute and
trade units stay MISSING as TRD-04..08), recounted mechanically
below. The same recount corrects a pre-existing §7 drift the
table carried in from main: the §7 body holds 4 DIFFERS /
1 MISSING (BLD-06, BLD-07, BLD-13, BLD-17 differ; BLD-14 is
the only missing one), not the 3 / 2 the table said — the
total row moves one count MISSING → DIFFERS accordingly. No
rule's status changed in that correction; the table now
equals the body. Rebased over the BLD-18 landing (the Market
takes tag 12, after the Watch Tower's 10 and the Outpost's
11), the mechanical recount over the combined body gives
§7 = 19 rules, 13 / 5 / 1 and totals of 220 rules,
124 / 34 / 62 — the same recount also repairs the total
row's stale MISSING count (TRD-01..03's move was already
reflected in §13's row but not in the total).
updated 2026-10-22 for Castle Age P1 (the age-up and boom
slice): ECO-03 moves DIFFERS → MATCHES (Hand Cart ships at the
pinned carry 20 / hunt 66, with its Wheelbarrow prerequisite
and second speed layer), so §6 trades one DIFFERS for one
MATCHES; TEC-01 and TEC-07 narrow with no status change (the
Castle rung lands — only Imperial still waits; the first
tech-to-tech prerequisite link lands — the INF-06 tree UI is
still the gap), and TEC-02, BLD-11 and BLD-15 extend to the
Castle step with no status change (the two-Feudal-born-
buildings predicate — the Market joining the qualifying set
now that BLD-19 has landed it; the Castle HP/armor columns —
including the Watch Tower and Market steps BLD-18/19 deferred
to this package; buildable Town Centers). The Town Center
takes tag 13, after the Market's 12 (append-only rule).
Recounted mechanically below: totals 220 rules, 125 / 33 / 62.

updated 2026-10-23 for the Codex follow-up landing — CMB-01,
CMB-02 and CMB-13 move DIFFERS → MATCHES (the mishit
composition: every multiplier applies before the minimum-1
clamp, per the wiki's Attack and Armor class articles), so
§8 counts 14 / 1 / 1; the mechanical recount over the
combined body (this landing rebased over BLD-18 and the
Market) stands at 220 rules, 124 / 34 / 62; with the Castle
Age P1 merge above (ECO-03 DIFFERS → MATCHES) the combined
book stands at 220 rules, 125 / 33 / 62. Updated 2026-10-23
for the walls pass (BLD-20): §7 gains BLD-20 (the Stone Wall,
DIFFERS — the segment ships to its DE row; the Fortified Wall
upgrade and the foundation-armor rule differ), so §7 stands
at 20 rules, 13 / 6 / 1 and the book at 221 rules,
125 / 34 / 62. BLD-13 gains its wall-flow correction with no
status change (gates still missing). The table below equals
the body.

updated 2026-10-28 for INF-05 (bot-loop): the selection panel
now shows the attack/armor stats — its entry's only recorded
remainder — read from the sim's effective stat rows through
read-only display getters, so INF-05 moves DIFFERS → MATCHES,
§18 stands at 13 rules, 9 / 2 / 2 and the book at 221 rules,
126 / 33 / 62. The table below equals the body.

updated 2026-10-28 for SIM-11 (bot-loop): the game-speed setting
ships (Create Lobby settings box for hosted matches, the host's
pick riding the 'start' handshake; the pause menu's speed row
for local matches, applied on Restart), so SIM-11 moves
DIFFERS → MATCHES and §1 stands at 12 rules, 12 / 0 / 0. This
note also repairs the totals table for the NET-08 landing
earlier the same day (its commit flipped the rule's Status but
not the table): §17 stands at 11 rules, 5 / 4 / 2 and the book
at 221 rules, 128 / 31 / 62. The table below equals the body.

updated 2026-10-28 for NET-10 (bot-loop): the P2P in-game chat
with numbered sound taunts shipped 2026-10-25 (071eeb9) already
satisfied this rule — chat and taunts travel beside the command
stream and never enter hashed state — but the entry's Status was
never updated in that commit; audited clause-by-clause against
`play/chat.js` and its tests this run, NET-10 moves
DIFFERS → MATCHES, so §17 stands at 11 rules, 6 / 3 / 2 and the
book at 221 rules, 129 / 30 / 62. The table below equals the
body.

updated 2026-10-28 for MOV-04 (bot-loop): the M3 combat state
machine shipped separation suppression for engaged melee attackers
long ago, but the entry's Status still read MISSING ("no combat
state yet"); audited against `combat.rs`, `lib.rs`, `steer.rs` and
the pinning tests this run, MOV-04 moves MISSING → MATCHES, so
§5 stands at 12 rules, 5 / 3 / 4 and the book at 221 rules,
130 / 30 / 61. The table below equals the body.

updated 2026-10-29 for CMB-14 + AI-01 (bot-loop, fidelity-audit
Package A): both entries' observable behaviour already matched
the DE; their DIFFERS rested only on internal representation /
packaging (the CMB-14 tombstone record; the AI living inside the
sim crate instead of a separate crate/process). Audited
clause-by-clause against `sim/tests/combat.rs`,
`sim/src/ai.rs` and ARCHITECTURE.md this run (MOV-04 precedent),
CMB-14 and AI-01 move DIFFERS → MATCHES, so §8 stands at 16
rules, 15 / 0 / 1, §15 stands at 9 rules, 8 / 0 / 1 and the book
at 221 rules, 132 / 28 / 61. The table below equals the body.

updated 2026-10-29 for NET-04 (bot-loop, fidelity-audit Package B
slice): per-tick hash comparison plus SIM-06 subsystem diagnostics
land in the lockstep client (see the rule's note), so NET-04 moves
DIFFERS → MATCHES, §17 stands at 11 rules, 7 / 2 / 2 and the book
at 221 rules, 133 / 27 / 61. The table below equals the body.

updated 2026-10-29 for Castle P3a (bot-loop): the Castle
building lands (650 stone, 200 s, 4×4, 4800 HP, 8/11 armor,
LoS 11, +20 population support; villager build panel, original
blockout art), the BLD-18 building weapon gains its designed
second user with a base volley of 5 (BLD-18 narrows, status
unchanged), and the Petard arrives as the new rule CMB-17
(MATCHES — Castle-only training, the documented bonus table,
suicide detonation with blast 0.5 under CMB-12), so §8 stands
at 17 rules, 16 / 0 / 1 and the book at 222 rules,
134 / 27 / 61. The table below equals the body.

updated 2026-10-29 for Castle P3b (bot-loop): the GAR core
lands — garrison state and orders (GAR-01, with the eligibility
text amended to the dossier's resolved per-building column),
untouchable garrisons (GAR-02), ejection (GAR-03), the DPS arrow
formula with its caps (GAR-05), the garrison-only Town Center
weapon (GAR-06), the Town Bell with task snapshots (GAR-07) and
rally-garrison on creation (GAR-08) — and SEL-11's last open
context (garrison) closes with them. GAR-04 narrows (the base
shelter rates shipped; the Herbal Medicine ×6 waits for the
Monastery package) and BLD-18 narrows again (its garrison-arrow
remainder is GAR-05's, now shipped), both without status change.
§14 stands at 10 rules, 7 / 0 / 3, §4 at 17 rules, 16 / 1 / 0
and the book at 222 rules, 142 / 26 / 54 (recounted
mechanically over the Status tags). The table below equals the
body.

updated 2026-10-29 for the Imperial Age rung (bot-loop TEC-01
package, landed on top of P3b in the same publish): the
Castle → Imperial advancement lands at the pinned numbers
(1000 food + 800 gold, 190 s, Town Center; TEC-02 gate: a
Castle alone, or any two Castle-Age buildings), so TEC-01
moves DIFFERS → MATCHES and §11 stands at 11 rules, 6 / 2 / 3.
The documented Imperial stat steps land with it: Town Center
armor 6/8 (BLD-11), the Market's 3/10 (BLD-19), the Scout
line's +2 LoS per-advance step to 10 tiles (CLS-04); every
other building carries its Castle column into Imperial — no
Imperial content (units, techs, buildings) ships with the
rung; those remain their own rules. With P3b above, the book
stands at 222 rules, 143 / 25 / 54. The table below equals
the body.

updated 2026-10-30 for Castle P3c (bot-loop): the University
lands (200 W, 60 s, 4×4, 2100 HP, 2/9 armor, LoS 6, Castle Age,
villager build menu) as a research-only building hosting five
techs (TechIds 20–24): Ballistics (PRJ-05 moves DIFFERS →
MATCHES — ranged units, building weapons and the Town Center's
garrison arrows lead moving targets), Murder Holes (BLD-18
narrows — the minimum range of both armed kinds is removed;
the Guard Tower upgrade and the two UNVERIFIED sight figures
remain), Treadmill Crane (TEC-09 narrows — construction +20%,
repair untouched; Conscription's half keeps the rule MISSING),
Masonry (a TEC-06 building patch: +10% HP, +1/+1, +3 building
armor, walls/farms excluded) and Fortified Wall with the
foundation melee-armor-0 rule (BLD-20 moves DIFFERS → MATCHES).
Heated Shot is deferred (anti-ship only; no water domain). §7
stands at 20 rules, 14 / 5 / 1, §9 at 10 rules, 6 / 2 / 2 and
the book at 222 rules, 145 / 23 / 54. The table below equals
the body.

updated 2026-10-30 for Castle P4a: the Siege Workshop lands
(200 W, 40 s, 4×4, 1800/2100 HP, 2/9 armor, LoS 6, Castle Age,
requires a completed Blacksmith — BLD-15's chain extended,
BLD-06's note extended: the Castle set's last 4×4) and the
Battering Ram (175 HP, −3/180 armor, 2/+150 buildings/+40
siege, 5.0 s reload, 160 W 75 G, 36 s at the workshop) as the
garrison core's first mobile host: GAR-10 moves MISSING →
MATCHES (6 foot passengers, +0.05 tiles/s and +10 vs buildings
per passenger derived at lookup, destruction ejection, no
healing, no ≤20%-HP re-entry block); the negative-armor audit
found no clamp defect in CMB-01's three damage paths and pins
the amplification in tests. §14 stands at 10 rules, 8 / 0 / 2
and the book at 222 rules, 146 / 23 / 53. The table below
equals the body.

updated 2026-10-30 for Packages K + L (bot-loop combo landing,
on top of P4a above): Package K lands tribute with the
Coinage/Banking fee ladder (TRD-04 moves to MATCHES), Town
Watch / Town Patrol with the per-kind sight table (VIS-03
moves to MATCHES), the counted redelivery drop (NET-07 moves
to MATCHES) and the public-only diplomacy screen (INF-07
moves to MATCHES). Package L lands authored cliffs (MAP-07
moves to MATCHES — the golden hash re-pins to 3e199a9573417af3
inside that commit, probe-attributed to the authored cliff
heights alone) and save/restore (NET-09 moves to MATCHES).
Together with P4a the book stands at 222 rules, 156 / 21 / 45
(recounted mechanically over the Status tags; the P3c/P4a
paragraphs above kept their packages' own stale tallies and
are superseded by this count). The table below equals the
body.

updated 2026-10-30 for Package M (external builder): Conscription
lands at the Castle (TechId 29) and TEC-09 moves MISSING →
MATCHES — both of the rule's halves (Treadmill Crane's
construction scalar from P3c, Conscription's queue scalar here)
are now in. The book stands at 222 rules, 157 / 21 / 44. The
table below equals the body.

updated 2026-11-02 for Castle P5d (external builder): relics
land — the book GROWS to 223 rules with MAP-13 (the generator's
five relics) entering as MATCHES, and MNK-09, ECO-16 and MNK-01
(the monk's third action completes it) move MISSING → MATCHES.
The table below is recounted mechanically over the Status tags
and resynced in full (several rows had drifted since Package M
as P3–P5 slices flipped rules in the body without a recount):
the book stands at 223 rules, 183 / 16 / 24. The table below
equals the body.

updated 2026-11-03 for Package C (bot-loop landing): the
victory modes land — VIC-05 (time-limit and score-target
victories), VIC-06 (Regicide, with the King unit) and VIC-07
(Sudden Death) move MISSING → MATCHES. The book stands at
223 rules, 186 / 16 / 21. The table below equals the body.

updated 2026-11-03 for Castle P5f (bot-loop builder): the
Imperial Monastery row lands — TEC-10 (the Monastery line,
11 of 11) moves MISSING → MATCHES. The book stands at
223 rules, 187 / 16 / 20. The table below equals the body.

updated 2026-11-03 for the TEC-07 wood chain (bot-loop
builder): Bow Saw + Two-Man Saw land — TEC-07 (techs chain
by prerequisites) moves DIFFERS → MATCHES. The book stands
at 223 rules, 188 / 15 / 20. The table below equals the body.

updated 2026-11-03 for VIC-03 (bot-loop builder): relic
victory lands — the opt-in all-relics countdown (Tiny's
60,000 ticks from VIC-02's table, as re-fetched at landing)
moves VIC-03 MISSING → MATCHES; the allied-pooling clause
awaits teams (VIC-12).
The book stands at 223 rules, 189 / 15 / 19. The table
below equals the body.

updated 2026-11-04 for MOV-06 (bot-loop builder): group
moves travel at their slowest member's speed — the order
batch is stamped with a group id and a speed cap at issue
(see the rule's Impl note) — MOV-06 moves MISSING →
MATCHES. The book stands at 223 rules, 190 / 15 / 18.
The table below equals the body.

updated 2026-11-04 for VIC-11 + MOV-07 (landed together
by the bot loop; MOV-07's command codec renumbered
48 -> 49 at landing, both packages having taken tag 48):
resignation leaves ruins — `Command::Resign` sweeps the
resigning player's units to the death path with no score
credit and flags them inactive; their buildings remain
standing, inert and owned, and their Markets remain valid
trade targets (see the rule's Impl note) — VIC-11 moves
MISSING → MATCHES; and formed groups receive destination
slots by class layer — melee front, ranged/siege behind,
monks/siege center-back of a box — from the pure
`formation::assign_slots` function at order time (see the
rule's Impl note) — MOV-07 moves MISSING → MATCHES. The
book stands at 223 rules, 192 / 15 / 16. The table below
equals the body.

updated 2026-11-04 for MOV-08 (bot-loop builder, landed
2026-11-04) and VIC-02 (bot-loop builder, landed by the
hourly loop on top of MOV-08): MOV-08 — long formed moves
collapse into column past ~30 tiles (see the rule's Impl
note) — moves MISSING -> MATCHES; VIC-02 — wonder victory
lands: the Wonder building (kind tag 22: 1000 wood / 1000
stone / 1000 gold, 3500 s, 5x5, 4800 HP flat, Imperial Age)
and its opt-in countdown (Tiny's 60,000 ticks from the
rule's own table, the row VIC-03 shares) move VIC-02
MISSING -> MATCHES; the gold cost leg extends the cost
model (a `gold_cost()` reading 0 for every pre-existing
kind), and the announcement/reveal presentation is
deferred (see the rule's Impl note). The book's Appendix table stands at 223 rules,
194 / 15 / 14 (both flips applied to their section rows);
the mechanical Status count over the rule bodies is
198 / 15 / 10. The
table below
equals the body.

updated 2026-11-05 for Teams T1 sim core (bot-loop
builder): team settings land in the sim — `TeamSettings`
carries a team id per player slot (`NO_TEAM` = unaffiliated;
two unaffiliated players are enemies, not allies),
`allied()` / `team_of()` read it, and
`visibility_shared(owner)` is the cell-wise union (max) over
the team members' per-player fog grids — a derived read,
never stored: the per-player grids remain the hashed truth,
and `recompute_visibility`, the AI's `cell_visible_to`
window and the score's explored-% term keep reading
per-player truth. VIS-08 moves MISSING → DIFFERS: the union
works and is proven in staged sims, but the client does not
render the shared read yet (the WASM `fog_for` / room
team-pick plumbing is the next T1 slice) and no fieldable
match has both allies *and* an opposing team — that shape
waits on the multi-seat program. The settings join the hash
only while non-default (marker 0xC4, after the victory
block) and ride save v17 the same way, so default
(distinct-team) streams are byte-identical to before. The
book's Appendix table stands at 223 rules, 194 / 16 / 13
(the VIS-08 flip applied to its section row); the
mechanical Status count over the rule bodies is
198 / 16 / 9.

Update, 2026-11-05 for Teams T2 (bot-loop builder): allied
victory pooling lands (VIC-12) — the `VictorySettings` flag
at bit 7, `match_state`'s team-scope fold over the unchanged
per-player predicates, pooled relic/Wonder censuses with
team-keyed holders, `team_score_for` (VIC-04's mean) feeding
VIC-05's pooled endings, the KotH team-of-winner read, and
the prematch checkbox in both panels. VIC-12 moves
MISSING → MATCHES; the VIC-01/02/03/04/05 notes are amended
in place to discharge their recorded pooling deferrals (no
status moves there). No new hash bytes and no save version:
the flags byte the victory block already carries takes
bit 7, and the (holder, ticks) pairs carry the re-keyed
byte. The book's Appendix table stands at 223 rules,
195 / 16 / 12 (the VIC-12 flip applied to its section row);
the mechanical Status count over the rule bodies is
202 / 15 / 6.

Client-slice update, 2026-11-05 (Teams T1 client, bot-loop
builder): the deferred client half of T1 lands — the WASM
`fog_for` read serves `visibility_shared`, the new
constructor export `new_match_victory_teams` carries the
packed team word with the stale-wasm fallback in the
client's `buildMatchSim`, and the room's guest-seat team
pick (Opponent / Ally) rides the hello, the 'start'
handshake, the resync and the replay header. VIS-08's
Status does not move: it stays DIFFERS, its note rewritten
in place — a same-team two-client room is now fieldable,
but no fieldable match has both allies *and* an opposing
team, and the shared render has no live two-client proof
yet. The counts stand: 198 / 16 / 9.

updated 2026-11-05 for the Militia cost reversal — Claudio's
decision the same day (voice call, main chat): "o custo da
Militia fica 60F/20G — fiel ao AoE2 DE, sem exceção". The
Militia line cost returns to 60 F / 20 G, reversing the
2026-10-21 correction (commit 9471419) to update 141935's
50 F / 20 G recorded earlier in this appendix. The change is
recorded at the unit table in `sim/src/units.rs` — the
Man-at-Arms row carries the same line cost, as the Light
Cavalry row mirrors the Scout Cavalry's — and in the client
(the Barracks button badge and tooltip, and the help text in
EN/PT/ES). The rulebook carries no per-unit cost entry, so
no rule's status changes and the counts do not move.

updated 2026-11-05 for Teams T3a (bot-loop builder):
diplomacy lands in the sim — the directed stance table
(Ally / Neutral / Enemy, initialized from the team
assignment), `locked_teams` on `TeamSettings` (default
locked), the `SetDiplomacy` command (codec tag 50; the
plan's `SetStance` name was CMB-09's in this tree), and the
one hostile predicate consulted by CMB-08's three
acquisition sites, explicit attack validation, gates
(BLD-13), monk heal/conversion and sheep stealing (AI-06),
with trade and tribute untouched; under unlocked diplomacy
the VIS-08 union keys on the mutual Ally pair. NET-11
moves MISSING → MATCHES: every clause of its text — table,
command, hashed state, locked-immutable, consulted by
targeting and gates, ignored by trade — has a shipped
instance, with two adopted readings recorded in its note
(neutral units and gates; neutral conversion). The table
joins the hash only while a cell differs from its initial
value (marker 0xC5) and the settings block gains the lock
byte, so default streams are byte-identical and the golden
hash does not move; save v18 carries the lock and the
stance cells (presence-flagged, condition in the version
comment) plus the tag-50 queued command. The book's
Appendix table stands at 223 rules, 196 / 16 / 11 (the
NET-11 flip applied to its section row on the landing
tree); the mechanical Status count over the rule bodies
on the landing tree (bot-loop, 2026-11-05) is 204 / 15 / 4
(NET-11 composing over the T2/W2a convoy's 203 / 15 / 5).

updated 2026-11-16 for TEC-08 (bot-loop builder): Siege
Engineers lands (University, Imperial; TechId 53; 500 F /
600 W, 45 s) — the game's first attack percentage — as
per-class, pre-rounded table swaps in the layered lookup, so
the percentage acts on the attack value before CMB-01's
per-class armor subtraction, with the +1 ranged-siege range
and +1 ram LoS legs on the same lookup (see the rule's Impl
note; the Demolition line's missing bonus pair is recorded
there as the one residue). TEC-08 moves DIFFERS → MATCHES.
The book's Appendix table stands at 223 rules, 197 / 15 / 11
(the TEC-08 flip applied to its section row); the mechanical
Status count over the rule bodies (bot-loop recount,
2026-11-16) is 207 / 14 / 2.

2026-11-17 (BLD-18 completion, convoy landing with
MOV-09): BLD-18 moves DIFFERS → MATCHES — the §7 row below
moves 17/2/1 → 18/1/1 and the table's total row 197/15/11 →
198/14/11, on the table's own arithmetic only. The tower
trio's TechIds renumbered at integration: Guard Tower 54,
Keep 55, Arrowslits 56 (Siege Engineers holds 53); the
University panel appends after Siege Engineers (Guard Tower
index 11, hotkey M; Keep 12 and Arrowslits 13 unlettered).
The mechanical Status count over the rule bodies on this
tree is 212 / 9 / 2 raw — 211 / 10 / 2 with SEL-10 held on
the DIFFERS side pending its live proofs, the standing
treatment; the appendix table's printed totals remain stale
against the bodies, as recorded at the NET-11 entry above.

2026-11-17 (Water batch + MOV-05, convoy landing):
MOV-05 moves DIFFERS → MATCHES — the §5 row below moves
8/3/1 → 9/2/1 and the table's total row 198/14/11 →
199/13/11, on the table's own arithmetic only. The Water
batch flips no Status: BLD-14 stays MATCHES (the Dock's
fish-shoal exception is recorded in its Impl) and CLS-07
stays MATCHES (its recorded divergence — the Demolition
line folded into Medium Warships — is CLOSED by the split
into the line's own Dock technology). The Demolition Ship
TechId renumbered at integration: 57 (drafted 53 on the
water base; Siege Engineers holds 53 and the BLD-18 tower
trio holds 54–56); the netplay research ceiling rises to
57. The mechanical Status count over the rule bodies on
this tree is 213 / 8 / 2 raw — 212 / 9 / 2 with SEL-10
held on the DIFFERS side pending its live proofs, the
standing treatment.

2026-11-30 (bot-loop #631, table recount): the table below is
recounted mechanically over the rule bodies on this tree — 223
rules, 219 MATCHES / 4 DIFFERS / 0 MISSING (it last read
199/13/11, recounted 2026-11-17; twenty statuses flipped to
MATCHES since, none recorded in the rows). The four DIFFERS
are MAP-02, MAP-03, VIS-08, BLD-06.

| § | System | Rules | MATCHES | DIFFERS | MISSING |
|---|--------|------:|--------:|--------:|--------:|
| 1 | Simulation & time (SIM) | 12 | 12 | 0 | 0 |
| 2 | Map, terrain & elevation (MAP) | 13 | 11 | 2 | 0 |
| 3 | Visibility & exploration (VIS) | 10 | 9 | 1 | 0 |
| 4 | Selection & orders (SEL) | 17 | 17 | 0 | 0 |
| 5 | Movement, pathfinding & collision (MOV) | 12 | 12 | 0 | 0 |
| 6 | Economy & drop-off (ECO) | 17 | 17 | 0 | 0 |
| 7 | Buildings & placement (BLD) | 20 | 19 | 1 | 0 |
| 8 | Combat & damage (CMB) | 17 | 17 | 0 | 0 |
| 9 | Projectiles & ballistics (PRJ) | 10 | 10 | 0 | 0 |
| 10 | Unit classes & counters (CLS) | 8 | 8 | 0 | 0 |
| 11 | Technologies & age advancement (TEC) | 11 | 11 | 0 | 0 |
| 12 | Monks, conversion & relics (MNK) | 13 | 13 | 0 | 0 |
| 13 | Trade, market & tribute (TRD) | 8 | 8 | 0 | 0 |
| 14 | Garrison, transport & repair (GAR) | 10 | 10 | 0 | 0 |
| 15 | AI behavior & difficulty (AI) | 9 | 9 | 0 | 0 |
| 16 | Victory, scoring & game modes (VIC) | 12 | 12 | 0 | 0 |
| 17 | Multiplayer determinism (NET) | 11 | 11 | 0 | 0 |
| 18 | Information rules (INF) | 13 | 13 | 0 | 0 |
| | **Total** | **223** | **219** | **4** | **0** |

Reading: the foundation systems (§1, §4–§7) are largely in place; the
combat stack (§8–§10) landed with M3, the age/technology layer
(§11) with M6, and the world itself (§2/§3: generated maps, terrain,
elevation, fog) with M7, so the remaining greenfield is concentrated
in the systems whose content has not been built yet — monks (§12),
trade (§13), garrison's transports (§14 remainder), the water domain (ships, docks,
fishing), and cliffs. Multiplayer's transport (§17) landed with M8;
its remaining gap is snapshots (NET-09) — diplomacy (NET-11)
landed with Teams T3a.

---

## B. Implementation order — the dependency chain

Rules unlock in dependency order; each milestone below closes the rules
listed (the roadmap in GAP-ANALYSIS §"Recommended sequencing" owns the
milestones — this section maps rules onto them).

**M3 — Combat core + first empire.** The big one: CMB-01…16 (the damage
formula, HP model, attack cycle, acquisition, stances), PRJ-01…10
(projectiles, RNG-accuracy discipline per SIM-04/NET-06), CLS-01…05, 08
(class tables), MOV-01 (per-unit speeds), MOV-04 (separation suppression
while engaged), MOV-05 (collision radius data), SIM-06 (subsystem
hashes). Prerequisite refactor: HP/owner fields on entities (MAP-12's
owner lands here), an event feed for INF-01/02/10. Acceptance: CMB-07's
duel test; golden-hash determinism tests for the first RNG consumer
(PRJ-03).

**M4 — Input & HUD completion.** SEL-05, SEL-07, SEL-08, SEL-09, SEL-10,
SEL-12 (order queues — sim change), SEL-13 (rally points), SEL-16;
INF-03, INF-05, INF-06 completed forms; MOV-06, MOV-07, MOV-08
(groups/formations ride on the order queue). Also the known
*behavioral divergences* worth fixing while touching economy code:
ECO-09 (gatherer retargeting). (BLD-04, the multi-builder formula, was
fixed ahead of schedule on 2026-10-16 — see §7.) *(Shipped
2026-10-16: SEL-05/08/09/12/13/16, ECO-09 and INF-03 complete;
SEL-07 core (groups 1–9; the Alt layer and the reference Shift
semantics stay open); SEL-10 partial — H only; MOV-06/07/08
formation groundwork landed as formation-keeping group moves in
the client, the rules themselves stay open; INF-05/INF-06
completed forms still open.)*

**M5 — Feel, AI, animals, win/lose.** AI-01…05 (scripted AI), AI-06…08
(herdables/huntables/predators), ECO-11, ECO-12, ECO-13 (animals complete
the economy), VIC-01 (conquest win/lose — the first victory rule; the
rest of §16 waits for its systems), SEL-14 (stop/delete), BLD-02
(cancel/refund). *(Shipped 2026-10-16: AI-01…05 — a deterministic
scripted opponent (Easy/Normal profiles) inside the sim, playing only
through the Command queue against per-player state (stockpiles,
population, building ownership); AI-06/AI-07 confirmed in their M3
forms and exercised by the AI; VIC-01 Conquest with the stricter
all-buildings-and-units predicate (see §16). ECO-11…13, SEL-14, BLD-02
and AI-08 stay open.)*

**M6 — Ages, techs, full building set.** TEC-01…11 (age ladder, patch
engine), BLD-06 (real footprints), BLD-07 (repair), BLD-11, BLD-15,
ECO-06 (Mill/Lumber/Mining camps — zero-learning-critical), ECO-07
(force drop-off), ECO-14 completed (farm techs, reseed), GAR-01…08
(garrison, arrows, Town Bell), MNK-01…13 (monks, conversion, relics),
TRD-01…08 (market, trade), VIC-02…05 (standard victory, score), INF-07,
INF-11. *(Shipped 2026-10-16, scoped to the first age rung: the
Dark → Feudal ladder with TEC-02/03 and the shared TC queue; Loom and
the first Blacksmith line (Fletching, Scale Mail, Padded Archer
Armor) plus the Man-at-Arms line upgrade through the TEC-06 patch
engine; ECO-06/07 complete (nearest-valid drop-off routing, force
drop-off, the Farm-needs-Mill gate); the Feudal buildings (Archery
Range — Archers move there from the Barracks — Stable, Blacksmith)
with BLD-15 gating; CLS-03/04. Carried to later milestones: the
Castle/Imperial rungs, BLD-07 repair, BLD-11's automatic building
step-up, ECO-14's farm techs/reseed, GAR-01…08 garrison + Town Bell,
MNK-01…13 monks, TRD-01…08 market/trade, VIC-02…05, and queue
cancel/refund (TEC-05). §8–§10 were also re-audited against the
shipped M3 code in this pass — their MISSING tags were stale.)*

**M7 — World: maps, terrain, fog, water.** *(Shipped 2026-10-17:
the seeded Arabia generator (MAP-09) at Tiny size (MAP-02 in part)
with mirrored fair starts; terrain + water layers (MAP-03/08 in
part — water as terrain only); a 5-level height field (MAP-05) and
the binary hill bonus through CMB-01 (MAP-06); MAP-04 completed
(trees as blocking nodes); fog of war end-to-end (VIS-01…07,
VIS-10, INF-04's fog half) with the AI's targeting bound by its own
grid. Trimmed, deliberately: MAP-07 cliffs, the water domain —
BLD-14 docks, ECO-15 fishing, ships, MOV-11's water domain — and
the larger map sizes; VIS-08 waits on teams (M8).)*

**M8 — Multiplayer & match framework.** NET-01…11 (lockstep transport,
N+2 scheduling, hash comparison, replay/save formats, diplomacy),
VIC-06…10, VIC-12 (mode deltas), SIM-11 (speed settings), AI-09 +
VIC-08 (KotH), SEL-15/INF-06 completed forms for team play.
*Status: shipped 2026-10-18 for the lockstep core (NET-01…08 and
NET-10 re-audited above); the VIC/SIM-11/AI-09 items and NET-09/11
remain future work.*

**M9 — Open-games lobby.** A public directory of waiting games on
the relay (rooms report their own socket counts; `GET /lobbies`
lists them) and the Lobby Browser the play page opens on.
*Status: shipped 2026-10-18. Re-audit: no NET or INF status
changes — no rule in §17 or §18 describes a lobby browser, and the
directory is pre-match transport metadata (room id, region, socket
count) that never enters hashed state, so NET-01's letter is
untouched and INF-07's in-match information split is unaffected.
The counts in section A are unchanged.*

**TC footprint rule (2026-10-19).** BLD-16 shipped: the Town
Center's 4×4 is passable to units (it never enters the nav
blocking grid) and reserved against building placement, both
players'. No other rule's status changed; section A's counts are
updated for the one new rule (214 total, 94 MATCHES). The golden
hash is unchanged — the reservation runs only inside build
validation.

**Repair (2026-10-19).** BLD-17 shipped, and BLD-07 re-audited
from MISSING to DIFFERS: villagers repair their own complete,
damaged placed buildings at the documented flat rate (750 HP/min
first repairer, +375 HP/min each additional) for a drip totaling
50% of the build cost over a full repair, stopping idle when the
owner cannot pay; the queued form and the lockstep wire case
landed with it, and the scripted AI never repairs. Section A's
counts are updated for the one new rule and the one status move
(215 total, 94 MATCHES, 46 DIFFERS, 75 MISSING). The golden hash
is unchanged — repair state is hashed only when a repair is in
flight or a building stands. Town Center repair stays out of
scope (the TC is an entity, not a placed building).

**Rulebook gap batch (2026-10-21/22, night run).** Eight entries
converged to documented current-DE behavior, each against public
evidence fetched that night (the wiki's Hotkey, House and Victory
pages, on top of the GAP analysis and the mechanics study):
SEL-14 (Stop / Delete commands, MISSING → MATCHES), BLD-02
(foundation cancel refunds fully, DIFFERS → MATCHES), TEC-05
(queue cancelling with full refunds, DIFFERS → MATCHES), BLD-11 +
TEC-04 (building HP/armor step up with the owner's Age as a
lookup, DIFFERS → MATCHES), VIC-01 (the elimination predicate
converged to the rule's letter — production buildings, the TC and
units are what keep a player alive, DIFFERS → MATCHES), SEL-07
(control groups completed: 20 groups, append-on-Shift,
Ctrl+Shift snap, DIFFERS → MATCHES), MOV-01 (re-audited against
the code: per-kind speeds with tech patches, DIFFERS → MATCHES).
Two entries were narrowed without closing: SEL-10 (Space
centering shipped; the alert jump stays open — conflicting
sources and no alert-location substrate) and MOV-05 (the per-kind
radius structure shipped; the adopted 0.25-tile standard radius
vs the documented ≈0.2 typical stays, the per-unit values being
UNVERIFIED publicly). Section A's counts are updated for the
eight status moves, and the mechanical recount behind them also
corrected two pre-existing table drifts (SEL-17's entry missing
from §4's row; AI-06's MATCHES missing from §15's) — the document
holds 217 rules.

Cross-cutting at every milestone: NET-05/06 discipline (no local factor
in the sim; RNG only in fixed iteration) and VIS-09 (fog hides
information, never truth — it gates knowledge consumers only) are
invariants, not milestones.

---

## C. Out of scope for this rulebook

The following hook into the rules above but are **empire/content design**,
not mechanics law; they will be specified per-empire when Skirmish II's
original empires are designed:

- **Per-civilization bonuses** (e.g. cheaper buildings, faster-working
  villagers, free technologies on age-up) and **team bonuses** (e.g. the
  Teutons' conversion-resistance bonus that appears in MNK-05 as a table
  row). They are TEC-06 patches / MNK-05 rows — the hooks are documented;
  their values are content.
- **Unique units** (one–two per empire, Castle/Dock-trained) and
  **unique technologies** (TEC-11 reserves their slots; their effects
  are content).
- **Civilization availability deltas** (which generic techs/units an
  empire lacks) — data-table presence flags, not rules.
- **Regional/architecture sets and unit skins** — presentation (see
  SPRITE-PIPELINE.md).
- **Campaigns, scenarios, and the scenario editor** — GAP-ANALYSIS
  excludes them from the target as well; the rules here describe
  skirmish/multiplayer matches. (Scenario-only mechanics noted where a
  source forced the issue: hero regeneration CLS-06, Gaia object
  behavior AI-06 note.)
- **Cheat codes** — inputs outside the command discipline (NET-01);
  if ever added, they must enter as commands like everything else.
- **Exact per-unit/per-building stat values** — MECHANICS-STUDY.md owns
  the tables; this book owns behavior.
- **The starting package** (units, scouting, first-minutes tasks) —
  OPENING-SPEC.md owns it; ECO-17/MAP-09/VIS-07 reference it.
