//! Construction model (M2.5, M3, M6): buildings a villager raises on a
//! chosen patch of ground — Houses and Farms, the Barracks (M3), and
//! (M6) the economy and Feudal buildings: Lumber Camp, Mill, Mining
//! Camp, Archery Range, Stable, Blacksmith — plus the population
//! they support. BLD-13 adds the Palisade Wall: a 1×1 wall segment
//! (3 wood, 7 s, 150/250 HP by Age, 2/5 armor — the current DE row,
//! see `PALISADE_WALL_*`), placed in dragged lines.
//!
//! Numbers come from the public mechanics study
//! (`MECHANICS-STUDY.md` §5 and §9.4) and the OPENING-SPEC camps
//! table (§2.4), converted once, by hand, at authoring time:
//!
//! - House: 25 wood, 25 s build time (1500 ticks), +5 population room.
//! - Stone Wall (BLD-20): 5 stone per segment, 10 s build time
//!   (600 ticks), 1080/1800 HP by Age, 8/10 armor — the DE row in
//!   `~/workspace/skirmish-study/walls-de/DE-WALLS-DOSSIER.md` §2.
//! - Farm: 60 wood, 15 s build time (900 ticks), holds 175 food
//!   (§6.3 — the base amount; 250 is post-Horse-Collar), 3×3
//!   footprint (study §5; Claudio's decision 2026-10-22). M6 gates
//!   Farms on owning a completed Mill (OPENING-SPEC §2.4).
//! - Barracks (M3): 175 wood, 50 s build time (3000 ticks), 3×3
//!   footprint — the study's footprint, honored for this kind.
//! - Drop-off camps (M6): Lumber Camp / Mill / Mining Camp —
//!   100 wood, 35 s (2100 ticks), 2×2 each (OPENING-SPEC §2.4).
//!   Each accepts only its resources as a drop-off (ECO-06).
//! - Archery Range / Stable (M6): 175 wood, 50 s, 3×3, Feudal Age,
//!   require a standing Barracks (study §5). HP 1500, armor 1/8 —
//!   the study's Feudal row (the first of its age-keyed values).
//! - Blacksmith (M6): 150 wood (brief-pinned), Feudal Age, the
//!   generic tech host. Its build time (40 s), 3×3 footprint and
//!   1200 HP / 0/7 armor are NOT in the project docs — adopted
//!   values, flagged UNVERIFIED in the M6 report. The camps' HP
//!   (550) and armor (0/7) are likewise adopted (UNVERIFIED): the
//!   study's §5 table does not list the camps; the values follow
//!   its Dark-Age pattern for comparable economic buildings.
//! - Town Center: +5 population room (§5 function notes, §9.4).
//! - Multi-builder speed (GAP 4.18): total build time is
//!   T × 3/(n+2) for n builders — 1 builder takes T, 2 builders
//!   ≈ 0.75 T (the 25 s house in ≈19 s), 3 builders 0.6 T. Progress
//!   is therefore tracked in **thirds of a tick**, in which the rate
//!   is exact integer math: n builders add (n+2) thirds per tick.
//!
//! Placement is defined on the coarse grid: a building occupies a
//! square footprint anchored at its minimum cell — 2×2 cells for the
//! House and 3×3 for the Farm and the Barracks. (The Farm shipped
//! 2×2 through M6, a recorded divergence from the study's 3×3;
//! Claudio's decision of 2026-10-22 adopts the documented 3×3,
//! superseding the earlier 2×2 specification.) Houses and Barracks block their footprint
//! cells in the grid's dynamic layer (they are solid); farms do not
//! block — a farmer must be able to stand on the field to work it,
//! exactly as in the reference game.

use fixed::types::I16F16;

use crate::econ::ResourceKind;
use crate::entity::EntityKind;
use crate::grid::CELL_SIZE;
use crate::tech::{Age, ProdEntry};

/// House construction cost: 25 wood (study §5).
pub const HOUSE_WOOD_COST: I16F16 = I16F16::from_bits(1_638_400); // 25
/// House build time: 25 s at 60 Hz (study §5).
pub const HOUSE_BUILD_TICKS: u64 = 1500;
/// Farm construction cost: 60 wood (study §5).
pub const FARM_WOOD_COST: I16F16 = I16F16::from_bits(3_932_160); // 60
/// Farm build time: 15 s at 60 Hz (study §5).
pub const FARM_BUILD_TICKS: u64 = 900;
/// Barracks construction cost: 175 wood (study §5).
pub const BARRACKS_WOOD_COST: I16F16 = I16F16::from_bits(11_468_800); // 175
/// Barracks build time: 50 s at 60 Hz (study §5).
pub const BARRACKS_BUILD_TICKS: u64 = 3000;
/// Drop-off camp construction cost: 100 wood each — Lumber Camp,
/// Mill, Mining Camp (OPENING-SPEC §2.4).
pub const CAMP_WOOD_COST: I16F16 = I16F16::from_bits(6_553_600); // 100
/// Drop-off camp build time: 35 s at 60 Hz (OPENING-SPEC §2.4).
pub const CAMP_BUILD_TICKS: u64 = 2100;
/// Archery Range construction cost: 175 wood (study §5).
pub const ARCHERY_RANGE_WOOD_COST: I16F16 = I16F16::from_bits(11_468_800); // 175
/// Archery Range build time: 50 s at 60 Hz (study §5).
pub const ARCHERY_RANGE_BUILD_TICKS: u64 = 3000;
/// Stable construction cost: 175 wood (study §5).
pub const STABLE_WOOD_COST: I16F16 = I16F16::from_bits(11_468_800); // 175
/// Stable build time: 50 s at 60 Hz (study §5).
pub const STABLE_BUILD_TICKS: u64 = 3000;
/// Blacksmith construction cost: 150 wood (M6 brief).
pub const BLACKSMITH_WOOD_COST: I16F16 = I16F16::from_bits(9_830_400); // 150
/// Palisade Wall construction cost: 3 wood per segment (BLD-13;
/// AoE wiki, Palisade Wall infobox — 2 wood before DE update
/// 56005, 3 since; pinned CURRENT, 2026-10-22).
pub const PALISADE_WALL_WOOD_COST: I16F16 = I16F16::from_bits(196_608); // 3
/// Palisade Wall build time: 7 s per segment at 60 Hz (BLD-13;
/// wiki infobox — 5 s in The Age of Kings, 6 s from The
/// Forgotten, 7 s since DE update 42848).
pub const PALISADE_WALL_BUILD_TICKS: u64 = 420;
/// Stone Wall construction cost: 5 stone per segment (BLD-20;
/// AoE wiki, Stone Wall article — the current DE row).
pub const STONE_WALL_STONE_COST: I16F16 = I16F16::from_bits(327_680); // 5
/// Stone Wall build time: 10 s per segment at 60 Hz (BLD-20;
/// AoE wiki, Wall article's Building table).
pub const STONE_WALL_BUILD_TICKS: u64 = 600;
/// Blacksmith build time: 40 s at 60 Hz. UNVERIFIED — not in the
/// project docs (see the module docs).
pub const BLACKSMITH_BUILD_TICKS: u64 = 2400;
/// Watch Tower wood cost: 35 (BLD-18; the tower article's current
/// DE line — 125 stone / 35 wood since update 111772).
pub const WATCH_TOWER_WOOD_COST: I16F16 = I16F16::from_bits(2_293_760); // 35
/// Watch Tower stone cost: 125 (BLD-18; same source).
pub const WATCH_TOWER_STONE_COST: I16F16 = I16F16::from_bits(8_192_000); // 125
/// Watch Tower build time: 80 s at 60 Hz (BLD-18; tower article).
pub const WATCH_TOWER_BUILD_TICKS: u64 = 4800;
/// Outpost wood cost: 25 (BLD-18; Outpost article).
pub const OUTPOST_WOOD_COST: I16F16 = I16F16::from_bits(1_638_400); // 25
/// Outpost stone cost: 5 (BLD-18; Outpost article).
pub const OUTPOST_STONE_COST: I16F16 = I16F16::from_bits(327_680); // 5
/// Outpost build time: 15 s at 60 Hz (BLD-18; Outpost article).
pub const OUTPOST_BUILD_TICKS: u64 = 900;
/// Market construction cost: 175 wood (AoE wiki, Market infobox,
/// fetched 2026-10-22).
pub const MARKET_WOOD_COST: I16F16 = I16F16::from_bits(11_468_800); // 175
/// Market build time: 60 s at 60 Hz (AoE wiki, Market infobox).
pub const MARKET_BUILD_TICKS: u64 = 3600;
/// The Market's build range: its 4×4 footprint is 16 units wide, so
/// a builder on a ring cell can stand ~14.14 units from the center
/// (corner ring cell) — 15.5 covers the whole ring, in the geometry
/// of the two ranges below.
pub const MARKET_BUILD_RANGE: I16F16 = I16F16::from_bits(1_015_808); // 15.5
/// Population room from one completed House: +5 (study §5, §9.4).
pub const HOUSE_POP_SUPPORT: u32 = 5;
/// Population room from the Town Center: +5 (study §5, §9.4).
pub const TOWN_CENTER_POP_SUPPORT: u32 = 5;
/// A builder this close to the building's center is actively building:
/// 10.0 world units. Derived from the grid (not the study): a 2×2-cell
/// footprint is 8 units wide, so a builder standing on any cell of the
/// ring around it is at most ~8.5 units from the center — plus up to
/// 1.0 of steering arrival shortfall (a move order completes up to
/// WAYPOINT_REACH short of the ring cell's center). 9.0 did not cover
/// the corner ring cell plus that shortfall and could stall a builder
/// forever in an arrive/re-approach loop (found by M4's queued-build
/// test); 10.0 covers the whole ring with margin, like the Barracks
/// range below.
pub const BUILD_RANGE: I16F16 = I16F16::from_bits(655_360); // 10.0
/// The Barracks' build range: its 3×3 footprint is 12 units wide, so a
/// builder on a ring cell can stand ~11.3 units from the center
/// (corner ring cell) — 12.5 covers the whole ring.
pub const BARRACKS_BUILD_RANGE: I16F16 = I16F16::from_bits(819_200); // 12.5
/// The 1×1 kinds' build range (wall segments, Watch Tower,
/// Outpost): the builder's stand point sits 4.6 units from the
/// segment's center (see `Sim::approach_point` — the ring cell's
/// center itself livelocks a diagonal approach: steering
/// completes the order up to 1.0 short of it, stranding him up to
/// ≈6.66 out in an arrive/re-approach loop, the same stall the
/// BUILD_RANGE note records for 9.0). 5.8 covers the stand plus
/// the full 1.0 arrival shortfall with margin — and nothing
/// beyond the ring: the nearest point of any non-ring cell is
/// 6.0 units out, so a builder counted as building is provably
/// standing beside his segment. The generic 10.0 governed walls
/// until 2026-10-24, when Claudio's live play caught the defect:
/// a wall builder's walk order was cancelled up to 2.5 tiles from
/// his segment and he hammered from there, motionless — and a
/// lone villager could chain a whole line from one spot, the next
/// segment's center being only 4.0 away ("ele está muito longe e
/// não caminha").
pub const SMALL_BUILD_RANGE: I16F16 = I16F16::from_bits(380_109); // 5.8
/// Town Center construction cost: 275 wood + 100 stone (study §5;
/// wiki, Town Center (Age of Empires II)) — the first building
/// whose cost is not wood alone (see `BuildingKind::stone_cost`).
pub const TOWN_CENTER_WOOD_COST: I16F16 = I16F16::from_bits(18_022_400); // 275
/// Town Center construction stone cost: 100 (study §5).
pub const TOWN_CENTER_STONE_COST: I16F16 = I16F16::from_bits(6_553_600); // 100
/// Castle stone cost: 650 (Castle P3a; AoE wiki, Castle infobox
/// via the Castle Age dossier, fetched 2026-10-22) — the first
/// stone-priced building of the Castle Age, and the largest
/// single stone spend in the game.
pub const CASTLE_STONE_COST: I16F16 = I16F16::from_bits(42_598_400); // 650
/// Castle build time: 200 s at 60 Hz (Castle P3a; same source).
pub const CASTLE_BUILD_TICKS: u64 = 12000;
/// University wood cost: 200 (Castle P3c; AoE wiki, University
/// infobox via the Castle Age dossier, CASTLE-AGE-SPEC §5.5).
pub const UNIVERSITY_WOOD_COST: I16F16 = I16F16::from_bits(13_107_200); // 200
/// University build time: 60 s at 60 Hz (Castle P3c; same source).
pub const UNIVERSITY_BUILD_TICKS: u64 = 3600;
/// Siege Workshop wood cost: 200 (Castle P4a; AoE wiki, Siege
/// Workshop infobox via the Castle Age dossier, fetched
/// 2026-10-22).
pub const SIEGE_WORKSHOP_WOOD_COST: I16F16 = I16F16::from_bits(13_107_200); // 200
/// Siege Workshop build time: 40 s at 60 Hz (Castle P4a; same
/// source).
pub const SIEGE_WORKSHOP_BUILD_TICKS: u64 = 2400;
/// Monastery wood cost: 175 (Castle P5a; AoE wiki, Monastery
/// infobox via the Castle Age dossier §5.6, fetched 2026-10-30).
pub const MONASTERY_WOOD_COST: I16F16 = I16F16::from_bits(11_468_800); // 175
/// Monastery build time: 40 s at 60 Hz (Castle P5a; same source).
pub const MONASTERY_BUILD_TICKS: u64 = 2400;
/// Wonder wood cost: 1000 (VIC-02; AoE wiki, Building comparative
/// table via the Wonder dossier, fetched 2026-11-04).
pub const WONDER_WOOD_COST: I16F16 = I16F16::from_bits(65_536_000); // 1000
/// Wonder stone cost: 1000 (VIC-02; same source).
pub const WONDER_STONE_COST: I16F16 = I16F16::from_bits(65_536_000); // 1000
/// Wonder gold cost: 1000 (VIC-02; same source) — the first
/// building priced in gold at placement; `gold_cost` is the cost
/// model's third leg, on BLD-18's stone pattern.
pub const WONDER_GOLD_COST: I16F16 = I16F16::from_bits(65_536_000); // 1000
/// Wonder build time: 3500 s at 60 Hz (VIC-02; same source).
pub const WONDER_BUILD_TICKS: u64 = 210_000;
/// Dock construction cost: 150 wood (Water W1, BLD-14; AoE wiki,
/// Building comparative table via WATER-SPEC §2, fetched
/// 2026-11-05).
pub const DOCK_WOOD_COST: I16F16 = I16F16::from_bits(9_830_400); // 150
/// Dock build time: 35 s at 60 Hz (Water W1, BLD-14; same source).
pub const DOCK_BUILD_TICKS: u64 = 2100;
/// Fish Trap construction cost: 100 wood (Water W2b, ECO-15;
/// AoE wiki, Fish Trap article via WATER-SPEC §4, fetched
/// 2026-11-05).
pub const FISH_TRAP_WOOD_COST: I16F16 = I16F16::from_bits(6_553_600); // 100
/// Fish Trap build time: 40 s at 60 Hz (Water W2b, ECO-15; same
/// source). Gillnets' documented build-speed interaction (the
/// trap article's note that the +10% work rate cuts the build
/// 40 s → 32 s) is NOT modelled: construction in this sim runs
/// on the standing multi-builder thirds rate for every kind,
/// and no builder-speed patch exists for villagers either —
/// recorded as an open fidelity question in the W2b handoff.
pub const FISH_TRAP_BUILD_TICKS: u64 = 2400;
/// Fish Trap hit points: 480 — ADOPTED, UNVERIFIED. No fetched
/// source pins the trap's HP or armor; the row adopts the
/// Farm's (480 HP, 0/0 armor) — the trap is the Farm's water
/// analog in every documented respect (ECO-15's own framing),
/// and the value is recorded here as an implementation
/// constant in the Castle P4 named-constant tradition, never
/// dressed as DE data.
pub const FISH_TRAP_HP: i32 = 480;
/// The Dock's production garrison capacity (Water W1, BLD-14):
/// 10 ships, entered only via the rally point on creation — the
/// GAR-08 pattern every production building carries (AoE2 manual,
/// Dock capacity line, via WATER-SPEC §2). Recorded as data in
/// W1 (`garrison_capacity` reads it); the Dock trains nothing
/// until W2, so no entry path exists yet.
pub const DOCK_PRODUCTION_GARRISON_CAPACITY: u32 = 10;
/// The Dock's shelter garrison capacity (Water W1, BLD-14): up
/// to 5 Fishing Ships may shelter in a Dock since DE update
/// 169123, and the Dock then fires like a garrisoned Town Center
/// (WATER-SPEC §2). Recorded as data in W1; wired in W2a —
/// `garrison_capacity` reads it as the Dock's one garrison list
/// (see that column's W2a note on the production figure above).
pub const DOCK_SHELTER_GARRISON_CAPACITY: u32 = 5;
/// The Wonder's build range: its 5×5 footprint is 20 units wide,
/// so a builder on a corner ring cell stands ≈17.0 units from
/// the center ((10+2)·√2) — 18.0 covers the whole ring plus
/// steering's arrival shortfall, in the geometry of the ranges
/// above.
pub const WONDER_BUILD_RANGE: I16F16 = I16F16::from_bits(1_179_648); // 18.0
/// Population room from one completed Castle: +20 (Castle P3a;
/// same source).
pub const CASTLE_POP_SUPPORT: u32 = 20;
/// Palisade Gate construction cost: 20 wood (Package J, BLD-13;
/// AoE wiki, Wall article's Building table via the walls dossier
/// §5 — the follow-on row BLD-13's note records).
pub const PALISADE_GATE_WOOD_COST: I16F16 = I16F16::from_bits(1_310_720); // 20
/// Palisade Gate build time: 30 s at 60 Hz (same source).
pub const PALISADE_GATE_BUILD_TICKS: u64 = 1800;
/// Palisade Gate hit points, Dark Age column: 240 (same source;
/// 400 from Feudal on — the step lives in `max_hp_at`).
pub const PALISADE_GATE_HP_DARK: i32 = 240;
/// Stone Gate construction cost: 30 stone (Package J, BLD-13;
/// same Building table, walls dossier §5).
pub const STONE_GATE_STONE_COST: I16F16 = I16F16::from_bits(1_966_080); // 30
/// Stone Gate build time: 70 s at 60 Hz (same source).
pub const STONE_GATE_BUILD_TICKS: u64 = 4200;
/// Stone Gate hit points, Feudal column: 1650 (same source; 2700
/// from Castle on — the step lives in `max_hp_at`).
pub const STONE_GATE_HP_FEUDAL: i32 = 1650;
/// A gate's long edge, in cells (Package J, BLD-13): the DE gate
/// footprint is 4×1 — four cells along the wall line, one across.
pub const GATE_SPAN_CELLS: u32 = 4;
/// The build/repair range of a gate (Package J): a builder on the
/// far corner ring cell of the 4×1 span stands ≈8.9 units from
/// the span's center; 10.5 covers the whole ring plus steering's
/// arrival shortfall, in the geometry of the ranges above.
pub const GATE_BUILD_RANGE: I16F16 = I16F16::from_bits(688_128); // 10.5
/// The radius around a gate's span center in which a standing
/// unit counts for the gate's DERIVED open state (Package J,
/// BLD-13): an owner's unit inside it holds the gate open; a
/// foreign unit inside it holds it shut. 5.0 world units (1.25
/// tiles) — the gate's own cell ring: a unit must be AT the
/// gate, not merely in its neighborhood. An ADOPTED constant:
/// DE documents no numeric radius (its gates key on units
/// passing through / standing at the gate), so this is the
/// smallest radius covering a unit standing on or beside the
/// span — flagged in the handoff for the loop's adjudication,
/// like the gates' sight value.
pub const GATE_OPEN_RADIUS: I16F16 = I16F16::from_bits(327_680); // 5.0
/// The Town Center's repair range (Package J, BLD-07's TC slice):
/// its 4×4 footprint is 16 units wide, so a repairer on a corner
/// ring cell stands ≈14.1 units from the center — 15.0 covers
/// the whole ring, the Town Center's own build-range geometry.
pub const TC_REPAIR_RANGE: I16F16 = I16F16::from_bits(983_040); // 15.0
/// The Town Center repair exception (BLD-07): restoring a Town
/// Center from 0 to full HP costs exactly this much wood — and
/// no stone — whatever the generic 50%-of-build-cost formula
/// would say (wiki, Villager, repair section; corroborated by
/// wiki, Town Center, "Repairing": twice the 275 wood of a new
/// one, against its 100 stone waived).
pub const TC_REPAIR_FULL_WOOD: I16F16 = I16F16::from_bits(36_044_800); // 550

/// Town Center build time: 150 s at 60 Hz (study §5 — the
/// player-built figure; the 100 s techtree number is the
/// non-buildable Dark Age "stack" variant, per the study note).
pub const TOWN_CENTER_BUILD_TICKS: u64 = 9000;
/// The Town Center's build range: its 4×4 footprint is 16 units
/// wide, so a builder on a corner ring cell can stand ~14.1 units
/// from the center — 15.0 covers the whole ring.
pub const TOWN_CENTER_BUILD_RANGE: I16F16 = I16F16::from_bits(983_040); // 15.0

/// A building kind's placement-terrain classification (Water
/// W1, BLD-14): how `Sim::validate_build` reads the terrain
/// layer for the kind's footprint. See `BuildingKind::placement`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Placement {
    /// Dry land only: no deep water, no shallows.
    Normal,
    /// Must straddle a shoreline (the Dock predicate).
    Shoreline,
    /// On the water itself (Water W2b): the footprint cell must
    /// be water-side — deep water or shallows — and
    /// unobstructed (the Fish Trap predicate,
    /// `Grid::fish_trap_placement_ok`).
    Water,
    /// WallsDocks terrain class (MAP03-B, DE beach class 2): not
    /// a footprint placement of any kind — the TERRAIN-side
    /// class (`grid::BuildClass::WallsDocks`) under which a
    /// `Normal` wall kind is admitted on beach by
    /// `Sim::validate_build` and the Dock is admitted through
    /// its `Shoreline` straddle, while every other kind is
    /// refused on that terrain. Named here so the two halves of
    /// the placement vocabulary stay in one documented place.
    WallsDocks,
}

/// One row of the footprint table (BLD-06): in the reference
/// game's data model a building's footprint is DATA, not code —
/// Unit Size X and Unit Size Y are separate columns of the
/// object's row, and whether the object obstructs is another
/// column of the same row (AoE2DE UGC Guide, *Attributes*:
/// Unit Size X/Y, Obstruction Type 78, Blockage Class 79).
/// Skirmish keeps the same shape since the BLD-06 refactor
/// (2026-11-17): every kind's footprint lives in exactly one
/// row of `BuildingKind::footprint`, and placement, pathing,
/// combat geometry, the ABI and the client all read that row —
/// no second copy of a size exists anywhere.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Footprint {
    /// Footprint width in grid cells, along the anchor's x axis.
    /// A gate's row reads 4×1: the span along the wall line; the
    /// instance resolves the orientation (`Building::footprint_dims`).
    pub w: u32,
    /// Footprint height in grid cells, along the anchor's y axis.
    pub h: u32,
    /// Whether a standing building of this kind blocks its
    /// footprint cells for pathing (the row's obstruction
    /// column). Farms never block (BLD-12), a gate's block is
    /// conditional on its derived open state and owned by
    /// `Sim::refresh_gate_blocking`, and a Fish Trap never
    /// blocks its water cell.
    pub blocks: bool,
    /// The placement-terrain classification of the row.
    pub placement: Placement,
    /// The row's explicit build range, where the (w, h) class
    /// formula in `build_range` cannot reproduce the adopted
    /// value: the Market's 15.5 against the 4×4 class's 15.0
    /// (the pair is one footprint with two adopted margins —
    /// probe P1 of the BLD-06 study decides whether 15.0 is a
    /// stall bug; until then the difference is a column, never
    /// an `if`), and the Monument's generic 10.0 (the
    /// unconstructible kind never joined the 4×4 class's range;
    /// its adopted value is the generic fall-through). `None`
    /// derives the range from (w, h).
    pub build_range: Option<I16F16>,
}

/// The Town Center's footprint in cells, declared ONCE
/// (BLD-06): the standing Town Center is an entity, not a
/// placed building (BLD-16), so it has no instance row for
/// consumers to read — its 4×4 lives here, as the TownCenter
/// kind row's own source, and the placement reserve in
/// `Sim::validate_build`, combat's TC geometry and the client
/// (through the kind-table ABI export) all read this one
/// declaration. DE: 4×4 (wiki, Building comparative table).
pub const TC_FOOTPRINT: (u32, u32) = (4, 4);

/// A buildable building kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuildingKind {
    House,
    Farm,
    /// M3: trains Militia; solid 3×3 footprint. (Archers trained
    /// here in M3 by brief; M6 moves them to the Archery Range,
    /// where the reference trains them.)
    Barracks,
    /// M6: wood drop-off (ECO-06), Dark Age, 2×2.
    LumberCamp,
    /// M6: food drop-off and the Farm prerequisite (OPENING-SPEC
    /// §2.4), Dark Age, 2×2.
    Mill,
    /// M6: gold + stone drop-off, Dark Age, 2×2.
    MiningCamp,
    /// M6: trains Archers; Feudal Age, 3×3, requires a Barracks.
    ArcheryRange,
    /// M6: trains Scout Cavalry; Feudal Age, 3×3, requires a
    /// Barracks.
    Stable,
    /// M6: the generic technology host (Fletching and the armor
    /// lines); Feudal Age, 3×3.
    Blacksmith,
    /// BLD-13: one Palisade Wall segment — a 1×1 solid timber
    /// fence, Dark Age, placed in dragged lines (see
    /// `wall_line_cells` and `Command::BuildLine`). Blocks every
    /// player including its owner (only a gate passes, and gates
    /// do not exist yet).
    PalisadeWall,
    /// BLD-18: the first building that fights — Feudal Age, 1×1,
    /// stone-heavy, base arrow fire (garrison arrows are a recorded
    /// remainder; see `BuildingWeapon`).
    WatchTower,
    /// BLD-18: a pure line-of-sight structure — Dark Age, 1×1, no
    /// weapon; its sight radius is its whole reason to exist.
    Outpost,
    /// The Market: the commodity exchange (TRD-01..03). Feudal Age,
    /// requires a completed Mill, 4×4 footprint, 175 wood, 60 s
    /// build, 1800 HP and 1/8 armor in the Feudal column (AoE wiki,
    /// Market infobox, fetched 2026-10-22). The Castle/Imperial
    /// steps (2100 HP, 2/9 then 3/10 armor) land with the Castle
    /// Age package — the `Age` enum does not reach them yet, and
    /// the flat Feudal row is the only one this table can hold.
    Market,
    /// Castle Age P1: an additional Town Center. The kind exists
    /// only as a *construction record*: the Town Center is an
    /// entity in this architecture (BLD-16), so the tick the
    /// foundation completes, `Sim::complete_building` converts the
    /// record into a Town Center entity with its own production
    /// state and frees the footprint (a standing TC never blocks
    /// its ground). Castle Age only; 275 wood + 100 stone, 150 s,
    /// 4×4 (study §5; BLD-15's Castle extension).
    TownCenter,
    /// BLD-20: one Stone Wall segment — a 1×1 solid stone fence,
    /// Feudal Age, placed in dragged lines like the Palisade Wall
    /// (see `wall_line_cells` and `Command::BuildLine`). The DE
    /// row (walls dossier, 2026-10-23): 5 stone per segment,
    /// 10 s build, 1080 HP in Feudal / 1800 from Castle, 8/10
    /// armor. The Fortified Wall upgrade (University, Castle
    /// Age) is a recorded follow-up — there is no University to
    /// host the research yet (dossier §6).
    StoneWall,
    /// Castle P3a: the Castle — the Castle Age's namesake
    /// building. 650 stone (the game's first stone-priced
    /// building), 200 s build, 4×4, 4800 HP, armor 8/11, LoS 11,
    /// +20 population support; Castle Age, no building
    /// prerequisite. It trains the Petard (its only production)
    /// and fires on its own — the designed second user of the
    /// BLD-18 building-weapon machinery, with a base volley of
    /// 5 projectiles (`CASTLE_WEAPON`). Garrison (capacity 20,
    /// GAR-05 arrow scaling on top of the base volley) is the
    /// P3c slice, not this one.
    Castle,
    /// Castle P3c: the University — the Castle Age research
    /// building. 200 wood, 60 s build, 4×4, 2100 HP, armor 2/9,
    /// LoS 6; Castle Age, no building prerequisite (the Castle
    /// P3 dossier: CASTLE-AGE-SPEC §5.5 + the building table;
    /// AoE wiki, University infobox). Research only: it trains
    /// nothing and fires nothing. It hosts Ballistics, Murder
    /// Holes, Treadmill Crane, Masonry and the Fortified Wall
    /// upgrade (TechIds 20–24, `crate::tech`).
    University,
    /// Castle P4a: the Siege Workshop — the Castle Age's siege
    /// production building. 200 wood, 40 s build, **4×4** (the
    /// DE footprint is 4×4, not 3×3 — RISKS R8), 1800 HP in the
    /// Castle column (2100 Imperial), armor 2/9, LoS 6; Castle
    /// Age, and it requires a completed Blacksmith (BLD-15's
    /// chain). It trains the Battering Ram, the Mangonel and
    /// the Scorpion (the full roster since the P4c slice) and,
    /// like every production building, holds a production
    /// garrison of 10 (GAR-08). It does not fire — no
    /// `BuildingWeapon`.
    SiegeWorkshop,
    /// Package J (BLD-13): the Palisade Gate — the palisade
    /// line's door. 20 wood, 30 s build, 4×1 footprint laid along
    /// the wall line (its span replaces up to four own Palisade
    /// Wall segments), HP 240 Dark / 400 from Feudal, armor 2/4
    /// (AoE wiki, Wall article's Building table — walls dossier
    /// §5). Dark Age. Its open/closed state is DERIVED, never
    /// stored: it stands open while one of its owner's units is
    /// near and no enemy player unit is near, and its cells block
    /// the grid exactly while it is closed (see
    /// `Sim::refresh_gate_blocking`).
    PalisadeGate,
    /// Package J (BLD-13): the Stone Gate — the stone line's
    /// door, the Palisade Gate's Feudal sibling. 30 stone, 70 s
    /// build, 4×1, HP 1650 Feudal / 2700 from Castle, armor 6/6
    /// (same Building table). Feudal Age.
    StoneGate,
    /// Castle P5a: the Monastery — the Castle Age's faith
    /// building. 175 wood, 40 s build, **3×3** (the DE
    /// footprint), 2100 HP (flat — the wiki infobox carries a
    /// single HP figure, no per-Age split; passo 0.3 of the P5
    /// execution plan), armor 2/9, LoS 6; Castle Age, no
    /// building prerequisite (dossier §5.6: "Prerequisite:
    /// none"). It trains the Monk (its only production) and
    /// researches the Monastery technology row (TEC-10: in
    /// P5a, Sanctity and Fervor). Like every production
    /// building it holds a production garrison of 10 (GAR-08).
    /// It does not fire — no `BuildingWeapon`. It is the one
    /// building that can never be converted (MNK-08).
    Monastery,
    /// Package I (AI-09 / VIC-08): the King of the Hill Monument —
    /// an unconstructible Gaia building placed at the map center
    /// when a match opens under the King of the Hill setting. It
    /// cannot be attacked or destroyed (wiki, Monument: "cannot
    /// be attacked or destroyed" — `damage_building` refuses it
    /// and `validate_build` refuses to place one), holds no
    /// production, no drop-off and no population support, and its
    /// `owner` field is the capture state AI-09's presence sweep
    /// flips between Gaia and the players. Its HP row is nominal
    /// (adopted at the Castle's 4800): the value is never reached,
    /// because no damage path lands on the kind. Cost rows read 0
    /// — it is never bought, so VIC-04's surviving-value and
    /// razing terms stay 0 for it, as its table presence requires.
    Monument,
    /// VIC-02: the Wonder — the Imperial Age's victory building.
    /// 1000 wood / 1000 stone / 1000 gold, 3500 s build, 5×5,
    /// 4800 HP (flat), armor 3/10, LoS 8; Imperial Age, no
    /// building prerequisite (AoE wiki, Building comparative
    /// table via the Wonder dossier, fetched 2026-11-04). It
    /// trains nothing, fires nothing and holds no garrison; its
    /// whole function is the VIC-02 countdown — under the
    /// wonder-victory setting, a completed Wonder starts its
    /// owner's countdown (see `Sim::wonder_victory_tick`). Like
    /// the Monastery it can never be converted (MNK-08's list
    /// names Wonders). Multiple Wonders are allowed; the
    /// countdown is an existence census, so extras change
    /// nothing.
    Wonder,
    /// Water W1 (BLD-14): the Dock — the water domain's building.
    /// Dark Age, no prerequisite building; 150 wood, 35 s build,
    /// 3×3, 1800 HP (flat), armor melee 0/1/2/3 and pierce
    /// 7/8/9/10 by Age, LoS 8 (the Dock article's update-169123
    /// changelog value — the Building comparative table's 6 is
    /// stale, WATER-SPEC §8.4). Its footprint must straddle a
    /// shoreline (the grid's Dock predicate, `Grid::dock_placement_ok`)
    /// — the one placement-predicate kind beside the gates. It is
    /// the ships' production host (trains nothing until W2 adds
    /// the Fishing Ship), a food-only drop-off (ECO-06 mask —
    /// live when fishermen/fishing exist, W2), and holds a
    /// production garrison of 10 (GAR-08 data); the 5-ship
    /// shelter garrison and its conditional arrows are W2's
    /// wire-up (see `DOCK_SHELTER_GARRISON_CAPACITY`). Population
    /// support 0 (WATER-SPEC §2: the comparative table's 10 is
    /// its garrison column, not population).
    Dock,
    /// Water W2b (ECO-15): the Fish Trap — the floating
    /// farm-analog. Feudal Age; 100 wood, 40 s build, 1×1 on a
    /// single water cell; on completion it stamps a 715-food
    /// node (`NodeKind::FishTrap`) that exactly one Fishing
    /// Ship of its owner works at 0.35/s (the Farm's
    /// building→node stamp, ECO-14 pattern). Its builder is the
    /// Fishing Ship — the game's first non-villager builder
    /// (WATER-SPEC §4: the foundation is laid "only by a
    /// Fishing Ship"; a villager may help in DE if it can reach
    /// the shore beside the trap — that assist path is a
    /// recorded follow-up, not this slice: the construction
    /// machine here admits the ship alone). It never blocks
    /// its cell (ships sail over the ground it stands on, like
    /// a farmer stands on his Farm), holds no garrison, fires
    /// nothing and accepts no drop-off. HP/armor are ADOPTED
    /// at the Farm's row (see `FISH_TRAP_HP`).
    FishTrap,
    /// BLD-18 completion (2026-11-16): the Guard Tower — the
    /// Watch Tower's Castle Age upgrade form. It is never placed
    /// directly: the University's Guard Tower research converts
    /// every standing Watch Tower of the owner in place (the
    /// CLS-03 sweep shape), and a tower placed afterwards is
    /// born at the owner's researched tier (see
    /// `Sim::place_building`). Same placement rows as the Watch
    /// Tower (35 W / 125 S, 80 s, 1×1 — the wiki Building
    /// comparative table carries the base tower's cost on the
    /// whole line); its own stat row: 1500 HP, armor 2/8, weapon
    /// 7 pierce (+7 vs Ship, +2 vs Spearman), LoS 10, garrison 5.
    GuardTower,
    /// BLD-18 completion (2026-11-16): the Keep — the tower
    /// line's Imperial form, reached by the University's Keep
    /// research (which requires Guard Tower) converting every
    /// standing Guard Tower of the owner, exactly as Guard
    /// Tower converts the Watch. Stat row: 2250 HP, armor 3/9,
    /// weapon 8 pierce (+10 vs Ship, +2 vs Spearman), LoS 10,
    /// garrison 5; placement rows are the line's (35 W / 125 S,
    /// 80 s, 1×1).
    Keep,
}

impl BuildingKind {
    /// Stable tag for the state hash and the WASM building array:
    /// 0 = house, 1 = farm, 2 = barracks, 3 = lumber camp, 4 = mill,
    /// 5 = mining camp, 6 = archery range, 7 = stable, 8 = blacksmith,
    /// 9 = palisade wall, 10 = watch tower, 11 = outpost,
    /// 12 = market, 13 = town center (construction record only —
    /// see the variant), 14 = stone wall (BLD-20), 15 = castle
    /// (Castle P3a), 16 = university (Castle P3c), 17 = siege
    /// workshop (Castle P4a), 18 = palisade gate, 19 = stone
    /// gate (Package J, BLD-13), 20 = monastery (Castle P5a —
    /// renumbered at the bot-loop landing: the builder's 18 was
    /// already the Palisade Gate here), 21 = monument (Package I —
    /// renumbered at this landing: the builder's 16 was already
    /// the University here), 22 = wonder (VIC-02), 23 = dock
    /// (Water W1, BLD-14 — the plan's allocation, verified free
    /// on the W1 base), 24 = fish trap (Water W2b, ECO-15 — the
    /// plan's allocation, verified free on the W2b base
    /// `e794788`, where 0–23 were taken), 25 = guard tower,
    /// 26 = keep (BLD-18 completion, 2026-11-16 — the Watch
    /// Tower line's upgrade forms, appended after the fish
    /// trap, verified free on the BLD-18 base `a9edef6`, where
    /// 0–24 were taken). Tags are an ABI
    /// contract — append only, never renumber.
    pub fn tag(self) -> u8 {
        match self {
            BuildingKind::House => 0,
            BuildingKind::Farm => 1,
            BuildingKind::Barracks => 2,
            BuildingKind::LumberCamp => 3,
            BuildingKind::Mill => 4,
            BuildingKind::MiningCamp => 5,
            BuildingKind::ArcheryRange => 6,
            BuildingKind::Stable => 7,
            BuildingKind::Blacksmith => 8,
            BuildingKind::PalisadeWall => 9,
            BuildingKind::WatchTower => 10,
            BuildingKind::Outpost => 11,
            BuildingKind::Market => 12,
            BuildingKind::TownCenter => 13,
            BuildingKind::StoneWall => 14,
            BuildingKind::Castle => 15,
            BuildingKind::University => 16,
            BuildingKind::SiegeWorkshop => 17,
            BuildingKind::PalisadeGate => 18,
            BuildingKind::StoneGate => 19,
            BuildingKind::Monastery => 20,
            BuildingKind::Monument => 21,
            BuildingKind::Wonder => 22,
            BuildingKind::Dock => 23,
            BuildingKind::FishTrap => 24,
            BuildingKind::GuardTower => 25,
            BuildingKind::Keep => 26,
        }
    }

    /// Inverse of `tag` (the AI and tests name kinds by tag).
    pub fn from_tag(tag: u8) -> Option<BuildingKind> {
        match tag {
            0 => Some(BuildingKind::House),
            1 => Some(BuildingKind::Farm),
            2 => Some(BuildingKind::Barracks),
            3 => Some(BuildingKind::LumberCamp),
            4 => Some(BuildingKind::Mill),
            5 => Some(BuildingKind::MiningCamp),
            6 => Some(BuildingKind::ArcheryRange),
            7 => Some(BuildingKind::Stable),
            8 => Some(BuildingKind::Blacksmith),
            9 => Some(BuildingKind::PalisadeWall),
            10 => Some(BuildingKind::WatchTower),
            11 => Some(BuildingKind::Outpost),
            12 => Some(BuildingKind::Market),
            13 => Some(BuildingKind::TownCenter),
            14 => Some(BuildingKind::StoneWall),
            15 => Some(BuildingKind::Castle),
            16 => Some(BuildingKind::University),
            17 => Some(BuildingKind::SiegeWorkshop),
            18 => Some(BuildingKind::PalisadeGate),
            19 => Some(BuildingKind::StoneGate),
            20 => Some(BuildingKind::Monastery),
            21 => Some(BuildingKind::Monument),
            22 => Some(BuildingKind::Wonder),
            23 => Some(BuildingKind::Dock),
            24 => Some(BuildingKind::FishTrap),
            25 => Some(BuildingKind::GuardTower),
            26 => Some(BuildingKind::Keep),
            _ => None,
        }
    }

    /// Whether this kind is a wall segment (BLD-13, BLD-20): 1×1,
    /// solid to everyone, placed by dragged lines. The Palisade
    /// Wall (Dark Age, wood) and the Stone Wall (Feudal Age,
    /// stone).
    pub fn is_wall(self) -> bool {
        matches!(self, BuildingKind::PalisadeWall | BuildingKind::StoneWall)
    }

    /// Whether this kind is a gate (Package J, BLD-13): a 4×1
    /// span laid along a wall line, solid to everyone while
    /// closed and passable while open — the open state is derived
    /// from unit proximity, never stored (see the variants).
    pub fn is_gate(self) -> bool {
        matches!(self, BuildingKind::PalisadeGate | BuildingKind::StoneGate)
    }

    /// Whether this kind is a tower of the Watch Tower line
    /// (BLD-18 completion, 2026-11-16): the Watch Tower and its
    /// two upgrade forms. The line shares its placement rows,
    /// garrison column, Fletching/Arrowslits/Murder Holes
    /// layering and garrison-arrow discipline; the kinds differ
    /// in HP, armor and weapon rows only.
    pub fn is_tower(self) -> bool {
        matches!(
            self,
            BuildingKind::WatchTower | BuildingKind::GuardTower | BuildingKind::Keep
        )
    }

    /// The placement-terrain classification of this kind (Water
    /// W1, BLD-14 — `validate_build`'s first terrain-predicate
    /// kind): `Normal` kinds stand on dry land only (no deep
    /// water and no shallows in the footprint — buildings are
    /// not constructed on shallows, the one Dock excepted);
    /// `Shoreline` (the Dock alone) must straddle a shoreline
    /// under the grid's Dock predicate; `Water` (Water W2b —
    /// the Fish Trap alone) floats on a water-side cell under
    /// the grid's trap predicate. Since the BLD-06 refactor
    /// this reads the footprint row's placement column
    /// (`footprint`), like every other footprint fact.
    pub fn placement(self) -> Placement {
        self.footprint().placement
    }

    /// THE footprint table (BLD-06): one row per kind — size
    /// per axis, the obstruction column and the placement
    /// column, the DE data model's shape (see `Footprint`).
    /// Every value is the value the pre-refactor matches
    /// carried (the study's footprints where it gives them;
    /// MECHANICS-STUDY §5 and the wiki Building comparative
    /// table's Sz column agree on every row — sk-07's closing
    /// check found zero value divergences). The Farm's 3×3 is
    /// Claudio's decision of 2026-10-22 (ECO-14); the
    /// Blacksmith's 3×3 is adopted (see the module docs); the
    /// Monument's 4×4 is ADOPTED with no DE source (the wiki
    /// gives the Monument the Wonder's appearance and no
    /// separate footprint — recorded as Claudio's open
    /// decision in the BLD-06 study, §d.2). A gate's row is
    /// the true rectangle, 4×1: the span along the wall line,
    /// with the instance's orientation resolved by
    /// `Building::footprint_dims`.
    pub fn footprint(self) -> Footprint {
        const fn fp(
            w: u32,
            h: u32,
            blocks: bool,
            placement: Placement,
        ) -> Footprint {
            Footprint { w, h, blocks, placement, build_range: None }
        }
        match self {
            BuildingKind::House => fp(2, 2, true, Placement::Normal),
            BuildingKind::Farm => fp(3, 3, false, Placement::Normal),
            BuildingKind::Barracks => fp(3, 3, true, Placement::Normal),
            BuildingKind::LumberCamp => fp(2, 2, true, Placement::Normal),
            BuildingKind::Mill => fp(2, 2, true, Placement::Normal),
            BuildingKind::MiningCamp => fp(2, 2, true, Placement::Normal),
            BuildingKind::ArcheryRange => fp(3, 3, true, Placement::Normal),
            BuildingKind::Stable => fp(3, 3, true, Placement::Normal),
            BuildingKind::Blacksmith => fp(3, 3, true, Placement::Normal),
            BuildingKind::PalisadeWall => fp(1, 1, true, Placement::Normal),
            BuildingKind::WatchTower => fp(1, 1, true, Placement::Normal),
            BuildingKind::Outpost => fp(1, 1, true, Placement::Normal),
            BuildingKind::Market => Footprint {
                w: 4,
                h: 4,
                blocks: true,
                placement: Placement::Normal,
                // The Market's adopted 15.5 against the 4×4
                // class's 15.0 (see `Footprint::build_range`).
                build_range: Some(MARKET_BUILD_RANGE),
            },
            BuildingKind::TownCenter => fp(
                TC_FOOTPRINT.0,
                TC_FOOTPRINT.1,
                true,
                Placement::Normal,
            ),
            BuildingKind::StoneWall => fp(1, 1, true, Placement::Normal),
            BuildingKind::Castle => fp(4, 4, true, Placement::Normal),
            BuildingKind::University => fp(4, 4, true, Placement::Normal),
            BuildingKind::SiegeWorkshop => fp(4, 4, true, Placement::Normal),
            // Package J: the gates' rows are 4×1 and do not
            // block through the generic writes — a gate's grid
            // block is conditional (it lifts while the gate
            // stands open) and owned outright by
            // `Sim::refresh_gate_blocking`.
            BuildingKind::PalisadeGate => fp(4, 1, false, Placement::Normal),
            BuildingKind::StoneGate => fp(4, 1, false, Placement::Normal),
            BuildingKind::Monastery => fp(3, 3, true, Placement::Normal),
            BuildingKind::Monument => Footprint {
                w: 4,
                h: 4,
                blocks: true,
                placement: Placement::Normal,
                // The unconstructible kind's adopted range is
                // the generic one (see `Footprint::build_range`).
                build_range: Some(BUILD_RANGE),
            },
            BuildingKind::Wonder => fp(5, 5, true, Placement::Normal),
            BuildingKind::Dock => fp(3, 3, true, Placement::Shoreline),
            // Water W2b: the Fish Trap floats on ONE water cell
            // and never blocks it — the working ship must stand
            // on the trap cell to gather (the Farm's exemption,
            // on water).
            BuildingKind::FishTrap => fp(1, 1, false, Placement::Water),
            // BLD-18 completion: the tower line is 1×1
            // throughout (the DE comparative table carries the
            // line on the Watch Tower's row).
            BuildingKind::GuardTower => fp(1, 1, true, Placement::Normal),
            BuildingKind::Keep => fp(1, 1, true, Placement::Normal),
        }
    }

    /// The wall segment kind of this gate's family (Package J):
    /// a gate's span may replace standing segments of its own
    /// family (the dossier's "placed over a wall line's span,
    /// replacing segments"). `None` for non-gates.
    pub fn wall_family(self) -> Option<BuildingKind> {
        match self {
            BuildingKind::PalisadeGate => Some(BuildingKind::PalisadeWall),
            BuildingKind::StoneGate => Some(BuildingKind::StoneWall),
            _ => None,
        }
    }

    /// Wood paid at placement time.
    pub fn wood_cost(self) -> I16F16 {
        match self {
            BuildingKind::House => HOUSE_WOOD_COST,
            BuildingKind::Farm => FARM_WOOD_COST,
            BuildingKind::Barracks => BARRACKS_WOOD_COST,
            BuildingKind::LumberCamp | BuildingKind::Mill | BuildingKind::MiningCamp => {
                CAMP_WOOD_COST
            }
            BuildingKind::ArcheryRange => ARCHERY_RANGE_WOOD_COST,
            BuildingKind::Stable => STABLE_WOOD_COST,
            BuildingKind::Blacksmith => BLACKSMITH_WOOD_COST,
            BuildingKind::PalisadeWall => PALISADE_WALL_WOOD_COST,
            BuildingKind::WatchTower => WATCH_TOWER_WOOD_COST,
            // BLD-18 completion: the upgrade forms carry the
            // line's placement rows (the comparative table's
            // single cost row for the tower line).
            BuildingKind::GuardTower | BuildingKind::Keep => WATCH_TOWER_WOOD_COST,
            BuildingKind::Outpost => OUTPOST_WOOD_COST,
            BuildingKind::Market => MARKET_WOOD_COST,
            BuildingKind::TownCenter => TOWN_CENTER_WOOD_COST,
            // BLD-20: the Stone Wall's price is all stone.
            BuildingKind::StoneWall => I16F16::ZERO,
            // Castle P3a: the Castle's price is all stone too.
            BuildingKind::Castle => I16F16::ZERO,
            // Castle P3c: the University's 200 wood.
            BuildingKind::University => UNIVERSITY_WOOD_COST,
            // Castle P4a: the Siege Workshop's 200 wood.
            BuildingKind::SiegeWorkshop => SIEGE_WORKSHOP_WOOD_COST,
            // Package J: the Palisade Gate's 20 wood (BLD-13).
            BuildingKind::PalisadeGate => PALISADE_GATE_WOOD_COST,
            // Package J: the Stone Gate's price is all stone.
            BuildingKind::StoneGate => I16F16::ZERO,
            // Castle P5a: the Monastery's 175 wood.
            BuildingKind::Monastery => MONASTERY_WOOD_COST,
            // Package I: the Monument is unconstructible — no
            // price exists; the row reads 0 so cost sums (repair,
            // VIC-04 value) never invent one.
            BuildingKind::Monument => I16F16::ZERO,
            // VIC-02: the Wonder's 1000 wood.
            BuildingKind::Wonder => WONDER_WOOD_COST,
            // Water W1 (BLD-14): the Dock's 150 wood.
            BuildingKind::Dock => DOCK_WOOD_COST,
            // Water W2b (ECO-15): the Fish Trap's 100 wood.
            BuildingKind::FishTrap => FISH_TRAP_WOOD_COST,
        }
    }

    /// Stone paid at placement time (BLD-18: the first kinds that
    /// cost stone at all — the Watch Tower's 125 is the reason stone
    /// exists in the Feudal economy; the Town Center's 100 (Castle
    /// P1) joins them as the third stone-cost kind; every other
    /// kind reads 0, so the placement/repair/refund paths that sum
    /// both resources are behavior-identical for them).
    pub fn stone_cost(self) -> I16F16 {
        match self {
            BuildingKind::WatchTower => WATCH_TOWER_STONE_COST,
            // BLD-18 completion: the line's stone row, as above.
            BuildingKind::GuardTower | BuildingKind::Keep => WATCH_TOWER_STONE_COST,
            BuildingKind::Outpost => OUTPOST_STONE_COST,
            BuildingKind::TownCenter => TOWN_CENTER_STONE_COST,
            // BLD-20: 5 stone per segment (dossier §2).
            BuildingKind::StoneWall => STONE_WALL_STONE_COST,
            // Castle P3a: 650 stone (dossier §2).
            BuildingKind::Castle => CASTLE_STONE_COST,
            // Package J: 30 stone (walls dossier §5).
            BuildingKind::StoneGate => STONE_GATE_STONE_COST,
            // VIC-02: the Wonder's 1000 stone.
            BuildingKind::Wonder => WONDER_STONE_COST,
            _ => I16F16::ZERO,
        }
    }

    /// Gold paid at placement time (VIC-02: the Wonder is the
    /// first kind priced in gold at all — 1000; every other kind
    /// reads 0, so the placement/repair/refund paths that sum all
    /// three resources are behavior-identical for them, exactly
    /// as BLD-18's stone leg was for the wood-only kinds).
    pub fn gold_cost(self) -> I16F16 {
        match self {
            BuildingKind::Wonder => WONDER_GOLD_COST,
            _ => I16F16::ZERO,
        }
    }

    /// Total placement cost across resources (VIC-04's razing
    /// credit unit: resources, summed — wood + stone + gold, so
    /// the Wonder's full 3000 counts toward Society).
    pub fn total_cost(self) -> I16F16 {
        self.wood_cost() + self.stone_cost() + self.gold_cost()
    }

    /// Ticks of active building needed to complete.
    pub fn build_ticks(self) -> u64 {
        match self {
            BuildingKind::House => HOUSE_BUILD_TICKS,
            BuildingKind::Farm => FARM_BUILD_TICKS,
            BuildingKind::Barracks => BARRACKS_BUILD_TICKS,
            BuildingKind::LumberCamp | BuildingKind::Mill | BuildingKind::MiningCamp => {
                CAMP_BUILD_TICKS
            }
            BuildingKind::ArcheryRange => ARCHERY_RANGE_BUILD_TICKS,
            BuildingKind::Stable => STABLE_BUILD_TICKS,
            BuildingKind::Blacksmith => BLACKSMITH_BUILD_TICKS,
            BuildingKind::PalisadeWall => PALISADE_WALL_BUILD_TICKS,
            BuildingKind::WatchTower => WATCH_TOWER_BUILD_TICKS,
            // BLD-18 completion: the line's 80 s build row.
            BuildingKind::GuardTower | BuildingKind::Keep => WATCH_TOWER_BUILD_TICKS,
            BuildingKind::Outpost => OUTPOST_BUILD_TICKS,
            BuildingKind::Market => MARKET_BUILD_TICKS,
            BuildingKind::TownCenter => TOWN_CENTER_BUILD_TICKS,
            BuildingKind::StoneWall => STONE_WALL_BUILD_TICKS,
            BuildingKind::Castle => CASTLE_BUILD_TICKS,
            BuildingKind::University => UNIVERSITY_BUILD_TICKS,
            BuildingKind::SiegeWorkshop => SIEGE_WORKSHOP_BUILD_TICKS,
            BuildingKind::PalisadeGate => PALISADE_GATE_BUILD_TICKS,
            BuildingKind::StoneGate => STONE_GATE_BUILD_TICKS,
            BuildingKind::Monastery => MONASTERY_BUILD_TICKS,
            // Package I: never built — the record is placed
            // complete at match creation. The row exists only so
            // the placed record's full-progress value is defined.
            BuildingKind::Monument => 1,
            // VIC-02: 3500 s (Wonder dossier).
            BuildingKind::Wonder => WONDER_BUILD_TICKS,
            // Water W1 (BLD-14): 35 s (WATER-SPEC §2).
            BuildingKind::Dock => DOCK_BUILD_TICKS,
            // Water W2b (ECO-15): 40 s (WATER-SPEC §4).
            BuildingKind::FishTrap => FISH_TRAP_BUILD_TICKS,
        }
    }

    /// Total construction progress needed to complete, in thirds of
    /// a tick (`build_ticks() * 3`) — the unit `Building` progress is
    /// accumulated in, so the multi-builder rate below stays exact.
    pub fn build_thirds(self) -> u64 {
        self.build_ticks() * 3
    }

    /// Whether a completed (and under-construction) building of this
    /// kind blocks its footprint cells for pathing. Houses and the
    /// Barracks are solid; farms are ground a villager walks and
    /// works on. A Town Center *construction record* blocks like
    /// any foundation; the standing Town Center it converts into
    /// never does (BLD-16 pass-through) — the conversion frees the
    /// cells. Since the BLD-06 refactor this reads the footprint
    /// row's obstruction column (`footprint`): the Farm's, the
    /// gates' (conditional block, owned by
    /// `Sim::refresh_gate_blocking`) and the Fish Trap's
    /// exemptions are the row's `false` entries.
    pub fn blocks_footprint(self) -> bool {
        self.footprint().blocks
    }

    /// Population room granted on completion.
    pub fn pop_support(self) -> u32 {
        match self {
            BuildingKind::House => HOUSE_POP_SUPPORT,
            // Castle P3a: the Castle supports +20 (dossier §2).
            BuildingKind::Castle => CASTLE_POP_SUPPORT,
            _ => 0,
        }
    }

    /// A builder this close to the building's center is actively
    /// building (see the range constants for the geometry).
    /// Since the BLD-06 refactor the range DERIVES from the
    /// footprint row: the (w, h) class formula below reproduces
    /// every adopted constant exactly (each constant's own
    /// geometry note stands — corner ring cell distance plus
    /// margin), and the two rows the formula cannot speak for
    /// carry their value as the row's explicit `build_range`
    /// column (the Market's 15.5 and the Monument's generic
    /// 10.0 — see `Footprint::build_range`). The equivalence is
    /// pinned kind by kind in `footprint_build_ranges_match_the_pre_table_values`.
    pub fn build_range(self) -> I16F16 {
        let fp = self.footprint();
        if let Some(range) = fp.build_range {
            return range;
        }
        match (fp.w, fp.h) {
            // Walls, the tower line, the Outpost, the Fish
            // Trap: the builder must stand beside the segment
            // (see SMALL_BUILD_RANGE).
            (1, 1) => SMALL_BUILD_RANGE,
            (2, 2) => BUILD_RANGE,
            (3, 3) => BARRACKS_BUILD_RANGE,
            // The 4×4 class: the Town Center's 15.0 covers the
            // ring by the corner geometry (≈14.1 from the
            // center) — the Castle, the University and the
            // Siege Workshop share it.
            (4, 4) => TOWN_CENTER_BUILD_RANGE,
            // VIC-02: the 5×5 kind's own range.
            (5, 5) => WONDER_BUILD_RANGE,
            // Package J: the 4×1 span's own range.
            (4, 1) | (1, 4) => GATE_BUILD_RANGE,
            // No current row lands here; a future class takes
            // the generic range until its constant is calibrated.
            _ => BUILD_RANGE,
        }
    }

    /// Whether this building trains units (a production building —
    /// it also holds a rally point, SEL-13). The Market joins with
    /// Package D: it trains the Trade Cart (TRD-05), and the
    /// reference game's Markets hold rally points like every other
    /// producing building.
    pub fn is_production(self) -> bool {
        matches!(
            self,
            BuildingKind::Barracks
                | BuildingKind::ArcheryRange
                | BuildingKind::Stable
                | BuildingKind::Castle
                | BuildingKind::Market
                | BuildingKind::SiegeWorkshop
                | BuildingKind::Monastery
                // Water W1 (BLD-14): the Dock is the ships'
                // production host — it holds a rally point like
                // every producing building; its train table is
                // empty until W2 lands the Fishing Ship.
                | BuildingKind::Dock
        )
    }

    /// The unit kind this building trains, if any (M6): the
    /// per-building half of the trainable relation — the Barracks
    /// trains Militia, the Archery Range trains Archers, the
    /// Stable trains Scout Cavalry. The Spearman (Barracks) and
    /// Skirmisher (Archery Range) join their buildings' rosters;
    /// their Feudal availability is the unit-level half of the
    /// rule (`EntityKind::train_age`) — the Barracks itself
    /// stands from the Dark Age. Castle P2 adds the Knight
    /// (Stable) and the Cavalry Archer (Archery Range) the same
    /// way, gated by their Castle `train_age`.
    pub fn trains(self, kind: EntityKind) -> bool {
        matches!(
            (self, kind),
            (BuildingKind::Barracks, EntityKind::Militia)
                | (BuildingKind::Barracks, EntityKind::Spearman)
                | (BuildingKind::ArcheryRange, EntityKind::Archer)
                | (BuildingKind::ArcheryRange, EntityKind::Skirmisher)
                | (BuildingKind::ArcheryRange, EntityKind::CavalryArcher)
                | (BuildingKind::Stable, EntityKind::ScoutCavalry)
                | (BuildingKind::Stable, EntityKind::Knight)
                // Castle P3a: the Petard trains at the Castle
                // only (the Castle's whole generic roster).
                | (BuildingKind::Castle, EntityKind::Petard)
                // Package D: the Trade Cart trains at the Market
                // only (TRD-05; wiki, "Trade Cart").
                | (BuildingKind::Market, EntityKind::TradeCart)
                // Castle P4a: the Battering Ram trains at the
                // Siege Workshop only.
                | (BuildingKind::SiegeWorkshop, EntityKind::BatteringRam)
                // Castle P4b: the Mangonel trains at the Siege
                // Workshop only, beside the Ram.
                | (BuildingKind::SiegeWorkshop, EntityKind::Mangonel)
                // Castle P4c: the Scorpion trains at the Siege
                // Workshop only, completing the workshop's
                // Castle Age roster.
                | (BuildingKind::SiegeWorkshop, EntityKind::Scorpion)
                // Castle P5a: the Monk trains at the Monastery
                // only (MNK-01).
                | (BuildingKind::Monastery, EntityKind::Monk)
                // Water W2a (ECO-15): the Fishing Ship trains at
                // the Dock only — the Dock's first roster entry
                // (its table stood empty through W1).
                | (BuildingKind::Dock, EntityKind::FishingShip)
                // Water W3a (CLS-07): the Feudal combat set
                // trains at the Dock only (WATER-SPEC §3.2).
                | (BuildingKind::Dock, EntityKind::Galley)
                | (BuildingKind::Dock, EntityKind::FireGalley)
                | (BuildingKind::Dock, EntityKind::DemolitionRaft)
                | (BuildingKind::Dock, EntityKind::Hulk)
                // Water W4 (GAR-09): the Transport Ship trains at
                // the Dock only — a Dark Age roster entry beside
                // the Fishing Ship (WATER-SPEC §3.1).
                | (BuildingKind::Dock, EntityKind::TransportShip)
                // Water W5 (TRD-05): the Trade Cog trains at
                // the Dock only — the Dock depot kind's trade
                // unit, as the Trade Cart is the Market's.
                | (BuildingKind::Dock, EntityKind::TradeCog)
        )
    }

    /// The age a player must stand in to place this building
    /// (BLD-15: availability keys on the owner's age and built set).
    pub fn age_required(self) -> Age {
        match self {
            BuildingKind::ArcheryRange
            | BuildingKind::Stable
            | BuildingKind::Blacksmith
            | BuildingKind::WatchTower
            | BuildingKind::Market
            | BuildingKind::StoneWall
            // Package J: the Stone Gate is Feudal-born, like its
            // wall (walls dossier §5: HP keyed Feudal/Castle).
            | BuildingKind::StoneGate
            // Water W2b (ECO-15): the Fish Trap is Feudal-born
            // (the SPEC's pin — "the Age requirement moves the
            // Fishing Ship panel flow": Dark Age shows the ship
            // no build button).
            | BuildingKind::FishTrap => Age::Feudal,
            BuildingKind::TownCenter
            | BuildingKind::Castle
            | BuildingKind::University
            | BuildingKind::SiegeWorkshop
            // BLD-18 completion: the Guard Tower is the line's
            // Castle Age form (reached by research, never placed
            // before its Age).
            | BuildingKind::GuardTower
            | BuildingKind::Monastery => Age::Castle,
            // VIC-02 (BLD-15): the Wonder is Imperial-born, with
            // no prerequisite building (`requires_building` reads
            // None for it, like the Castle's row).
            // BLD-18 completion: the Keep is the line's Imperial
            // form, on the same terms.
            BuildingKind::Wonder | BuildingKind::Keep => Age::Imperial,
            _ => Age::Dark,
        }
    }

    /// Line of sight in tiles, keyed on the OWNER's age (VIS-01's
    /// building stamp): the per-kind table (VIS-03's data pass,
    /// Package K). Documented rows: the Town Center's 8 (public
    /// building tables — the entity stamps the same figure via
    /// `TC_SIGHT_TILES`), the walls' 2 (BLD-20), the Castle's 11
    /// (P3a), and the House's 2 — derived from the Town Watch
    /// article itself, whose +4 "triples" the House's sight
    /// (2 → 6). The two BLD-18 structures keep their adopted rows:
    ///
    /// - Watch Tower 10: CONFIRMED 2026-11-16 (BLD-18
    ///   completion) — the wiki Building comparative table's
    ///   tower rows pin LoS 10 for the whole line (Watch, Guard,
    ///   Keep alike), discharging the earlier ADOPTED flag.
    /// - Outpost 6 / 8 / 10 / 12 by Age (Dark/Feudal/Castle/
    ///   Imperial): the same comparative table's Outpost row,
    ///   corroborated by the Tower article ("grows from 6 to 12
    ///   tiles as one advances through the Ages", +2 per Age) —
    ///   the earlier adopted row held Castle/Imperial at the
    ///   Feudal 8; the documented steps land with BLD-18's
    ///   completion (sk-08 research, fetched 2026-11-16).
    ///
    /// The ordinary production/economy kinds keep the adopted
    /// constant 4 — now as explicit per-kind rows, still flagged
    /// ADOPTED — UNVERIFIED: the project docs do not pin them.
    pub fn sight_tiles_at(self, age: Age) -> u32 {
        match self {
            // BLD-20: walls see 2 tiles in DE (the wiki Wall
            // article's Building table, both wall rows) — the
            // palisade shipped with the generic building sight 4;
            // this arm gives both wall kinds their DE row.
            // Package J: gates take the wall family's 2 as well —
            // ADOPTED (the Building table's gate rows in hand do
            // not pin a separate sight figure; nothing invented
            // beyond the family's documented value).
            BuildingKind::PalisadeWall
            | BuildingKind::StoneWall
            | BuildingKind::PalisadeGate
            | BuildingKind::StoneGate => 2,
            // Castle P3a: the Castle's documented sight is 11
            // (dossier §2, wiki Castle infobox).
            BuildingKind::Castle => 11,
            // Castle P3c: the University's documented sight is 6
            // (dossier §5.5 building row, wiki University infobox).
            BuildingKind::University => 6,
            // Castle P4a: the Siege Workshop's documented sight
            // is 6 (dossier §2, wiki Siege Workshop infobox).
            BuildingKind::SiegeWorkshop => 6,
            // Castle P5a: the Monastery's documented sight is 6
            // (dossier §5.6, wiki Monastery infobox).
            BuildingKind::Monastery => 6,
            // Package I: the Monument's line of sight is 8
            // (wiki, Monument — DE update 141935 raised it from
            // the original 4).
            BuildingKind::Monument => 8,
            // VIC-02: the Wonder's line of sight is 8 (Wonder
            // dossier, Building comparative table).
            BuildingKind::Wonder => 8,
            // Water W1 (BLD-14): the Dock's line of sight is 8 —
            // the Dock article's update-169123 changelog value;
            // the Building comparative table's 6 is stale
            // (WATER-SPEC §8.4; plan Passo 0.4 takes 8).
            BuildingKind::Dock => 8,
            // BLD-18: the tower line's documented LoS is 10 at
            // every tier (comparative table, confirmed
            // 2026-11-16 — see the doc comment).
            BuildingKind::WatchTower | BuildingKind::GuardTower | BuildingKind::Keep => 10,
            BuildingKind::Outpost => match age {
                Age::Dark => 6,
                Age::Feudal => 8,
                // BLD-18 completion (2026-11-16): the documented
                // Castle/Imperial steps (comparative table;
                // Tower article: +2 per Age from 6 to 12).
                Age::Castle => 10,
                Age::Imperial => 12,
            },
            // VIS-03: the Town Watch article's +4 "triples" the
            // House — its base sight is 2.
            BuildingKind::House => 2,
            // The Town Center's documented 8 (the standing TC is
            // an entity and stamps `TC_SIGHT_TILES`; this row
            // covers the construction record of an additional TC).
            BuildingKind::TownCenter => 8,
            // ADOPTED — UNVERIFIED (see the doc comment): the
            // ordinary kinds' explicit rows.
            BuildingKind::Mill
            | BuildingKind::LumberCamp
            | BuildingKind::MiningCamp
            | BuildingKind::Barracks
            | BuildingKind::ArcheryRange
            | BuildingKind::Stable
            | BuildingKind::Blacksmith
            | BuildingKind::Market
            | BuildingKind::Farm => crate::BUILDING_SIGHT_TILES,
            // Water W2b: the Fish Trap's own sight is likewise
            // ADOPTED at the generic building value — no source
            // in hand pins it; it joins the farm row's class.
            BuildingKind::FishTrap => crate::BUILDING_SIGHT_TILES,
        }
    }

    /// The effective sight of a standing building whose owner
    /// holds the researched set `techs` (VIS-03): the base row
    /// plus +4 per LoS technology (Town Watch, Town Patrol) —
    /// EXCEPT walls, gates, Farms and Fish Traps, which those
    /// technologies never raise (wiki, Town Watch; Town Patrol).
    /// Gates and Fish Traps do not exist as building kinds yet;
    /// the exclusion is named here so the rule lands whole when
    /// they do. The 20-tile cap (VIS-04) applies at stamp time.
    /// (Water W2b: the Fish Trap now exists and takes its named
    /// exclusion below; the gates' own arm is a pre-existing
    /// wording/code gap this package does not touch.)
    pub fn sight_tiles_with_techs(self, age: Age, techs: u64) -> u32 {
        let base = self.sight_tiles_at(age);
        match self {
            BuildingKind::PalisadeWall
            | BuildingKind::StoneWall
            | BuildingKind::Farm
            | BuildingKind::FishTrap => base,
            _ => base + crate::tech::building_los_bonus(techs),
        }
    }

    /// The building weapon this kind carries, if any (BLD-18):
    /// only the Watch Tower fires. The returned spec is the BASE
    /// profile; researched patches (Fletching, TEC-06-style) layer
    /// on top in `Sim::building_weapon`.
    pub fn weapon(self) -> Option<BuildingWeapon> {
        match self {
            BuildingKind::WatchTower => Some(WATCH_TOWER_WEAPON),
            // BLD-18 completion (2026-11-16): the upgrade forms
            // carry their own profiles (7 / 8 pierce — see the
            // constants below).
            BuildingKind::GuardTower => Some(GUARD_TOWER_WEAPON),
            BuildingKind::Keep => Some(KEEP_WEAPON),
            // Castle P3a: the designed second user ships — the
            // Castle fires its base volley of 5 (GAR-05's extra
            // garrison arrows layer on in P3c, not here).
            BuildingKind::Castle => Some(CASTLE_WEAPON),
            // Water W2a: the Dock's CONDITIONAL weapon — the row
            // exists, but the firing step in `combat.rs` returns
            // early while the Dock's shelter garrison is empty
            // (the GAR-06 pattern: the weapon exists only while
            // shelter-garrisoned; the age-keyed attack table and
            // arrow cap layer on in `Sim::building_weapon` and
            // the garrison arrow recompute).
            BuildingKind::Dock => Some(DOCK_WEAPON),
            _ => None,
        }
    }

    /// Garrison capacity (Castle P3b, GAR-01 — the resolved
    /// per-building data column, scope 2026-10-29): Town Centers
    /// hold 15 (the TC is an entity — its capacity lives in
    /// `crate::TC_GARRISON_CAPACITY`); towers 5; the Castle 20;
    /// production buildings 10 (production garrison only — entry
    /// solely as the rally/newly-trained case, GAR-08). `None` =
    /// not garrisonable at all. BLD-18 completion (2026-11-16):
    /// the Outpost's capacity is **0 — it never garrisons** (the
    /// wiki Outpost article, Trivia: "Outposts cannot garrison
    /// units"; the sk-08 research) — it leaves this column, the
    /// defensive-garrison set and the Town Bell's shelter scan
    /// together, and GAR-01's note is amended in the same
    /// landing. The whole Watch Tower line holds 5.
    pub fn garrison_capacity(self) -> Option<u32> {
        match self {
            BuildingKind::WatchTower | BuildingKind::GuardTower | BuildingKind::Keep => {
                Some(5)
            }
            BuildingKind::Castle => Some(20),
            BuildingKind::Barracks
            | BuildingKind::ArcheryRange
            | BuildingKind::Stable
            | BuildingKind::SiegeWorkshop
            | BuildingKind::Monastery => Some(10),
            // Water W2a (BLD-14/ECO-15): the Dock's ONE garrison
            // list is its SHELTER garrison — 5 Fishing Ships
            // (`DOCK_SHELTER_GARRISON_CAPACITY`), entered by
            // direct order or by a rally set on the Dock itself.
            // W1 recorded the production capacity (10, the
            // manual's rally-entry figure) as data beside it;
            // the water plan's R4 discipline — one list, kind-
            // scoped eligibility/capacity, or it does not ship —
            // resolves the pair onto the shelter row now that a
            // ship exists to shelter: `DOCK_PRODUCTION_GARRISON_
            // CAPACITY` stays as the recorded DE figure, and the
            // 10-deep rally entry for combat ships is W3 scope.
            BuildingKind::Dock => Some(DOCK_SHELTER_GARRISON_CAPACITY),
            _ => None,
        }
    }

    /// Whether this kind's garrison is a DEFENSIVE garrison
    /// (Castle P3b, GAR-01): units may be ordered inside and may
    /// re-enter. Production buildings are the other type: eject
    /// freely, never re-enter (GAR-08).
    pub fn is_defensive_garrison(self) -> bool {
        // BLD-18 completion (2026-11-16): the Outpost leaves the
        // set (capacity 0 — see `garrison_capacity`); the tower
        // line and the Castle remain.
        matches!(
            self,
            BuildingKind::WatchTower
                | BuildingKind::GuardTower
                | BuildingKind::Keep
                | BuildingKind::Castle
        )
    }

    /// Whether this kind's garrison is production-only (GAR-08).
    pub fn is_production_garrison(self) -> bool {
        matches!(
            self,
            BuildingKind::Barracks
                | BuildingKind::ArcheryRange
                | BuildingKind::Stable
                | BuildingKind::SiegeWorkshop
                | BuildingKind::Monastery
        )
    }

    /// Whether a unit kind may garrison in this building as a
    /// DEFENSIVE garrison (Castle P3b, GAR-01): foot units in
    /// towers; foot + mounted in the Castle. Production buildings
    /// answer false here — their entry is the rally case, checked
    /// separately (`garrison_capacity` + the spawn path).
    pub fn admits_defensive(self, kind: crate::entity::EntityKind) -> bool {
        match self {
            BuildingKind::WatchTower | BuildingKind::GuardTower | BuildingKind::Keep => {
                kind.is_foot_garrisonable()
            }
            BuildingKind::Castle => {
                kind.is_foot_garrisonable() || kind.is_mounted_garrisonable()
            }
            // Water W2a: the Dock's shelter garrison admits the
            // Fishing Ship only (the GAR-01 data column for the
            // shelter row — eligibility-as-data, read by the
            // generic `can_garrison` path like every other
            // host's). It is not a *defensive* garrison for the
            // Town Bell's shelter scan (`is_defensive_garrison`
            // stays false for the Dock): the bell shelters
            // villagers, and no villager can enter a Dock.
            BuildingKind::Dock => kind == crate::entity::EntityKind::FishingShip,
            _ => false,
        }
    }

    /// Shelter healing rate inside this building, HP per minute
    /// (Castle P3b, GAR-04 base): towers 0.1 HP/s = 6/min; the
    /// Castle 0.2 HP/s = 12/min; production garrisons heal nothing
    /// ("healing inside other buildings: none" — GAR-04). The Town
    /// Center's 6/min lives with its weapon/capacity constants in
    /// lib.rs. Herbal Medicine's ×6 (Castle P5e) layers on this
    /// base column in the garrison tick's `host_heal_rate`.
    pub fn garrison_heal_hp_per_min(self) -> i64 {
        match self {
            // BLD-18 completion: the tower line heals its
            // garrison at the tower rate; the Outpost (no
            // garrison since this landing) falls to the 0 row.
            BuildingKind::WatchTower | BuildingKind::GuardTower | BuildingKind::Keep => 6,
            BuildingKind::Castle => 12,
            _ => 0,
        }
    }

    /// A building that must already stand *completed* before this
    /// kind can be placed (BLD-15's chain; study §5): the Archery
    /// Range and the Stable both require a Barracks.
    pub fn requires_building(self) -> Option<BuildingKind> {
        match self {
            BuildingKind::ArcheryRange | BuildingKind::Stable => Some(BuildingKind::Barracks),
            // BLD-15's chain: the Mill gates the Market.
            BuildingKind::Market => Some(BuildingKind::Mill),
            // Castle P4a (BLD-15 extension): the Siege Workshop
            // requires a completed Blacksmith (dossier §2).
            BuildingKind::SiegeWorkshop => Some(BuildingKind::Blacksmith),
            _ => None,
        }
    }

    /// Whether this building is a resource drop-off point (M6,
    /// ECO-06): the three camps. The Town Center is the other
    /// drop-off — it is an entity, not a placed building, and
    /// accepts everything.
    pub fn is_dropoff(self) -> bool {
        matches!(
            self,
            BuildingKind::LumberCamp
                | BuildingKind::Mill
                | BuildingKind::MiningCamp
                // Water W1 (BLD-14): the Dock is a drop-off —
                // food only (see `accepts`).
                | BuildingKind::Dock
        )
    }

    /// Whether a completed building of this kind accepts `resource`
    /// as a deposit (ECO-06's per-resource validity): Lumber Camp
    /// wood, Mill food, Mining Camp gold + stone; every other kind
    /// accepts nothing.
    pub fn accepts(self, resource: ResourceKind) -> bool {
        match self {
            BuildingKind::LumberCamp => resource == ResourceKind::Wood,
            BuildingKind::Mill => resource == ResourceKind::Food,
            BuildingKind::MiningCamp => {
                resource == ResourceKind::Gold || resource == ResourceKind::Stone
            }
            // Water W1 (BLD-14): the Dock accepts FOOD only —
            // the ECO-06 mask extension the fishing economy
            // deposits through (Fishing Ships and shore-fish
            // fishermen, WATER-SPEC §2/§4). The row is data in
            // W1; it goes live when fishing exists (W2).
            BuildingKind::Dock => resource == ResourceKind::Food,
            _ => false,
        }
    }

    /// Whether this kind can produce units (VIC-01's "building
    /// capable of producing units"): the Barracks, Archery Range
    /// and Stable. The Town Center also produces, but it is an
    /// entity in this architecture, not a placed building — the
    /// elimination predicate checks it separately. A Town Center
    /// *foundation* counts here on the same footing as the other
    /// production foundations (VIC-01 counts placed production
    /// buildings at any construction stage): a player raising a
    /// new Town Center has not been eliminated.
    pub fn produces_units(self) -> bool {
        matches!(
            self,
            BuildingKind::Barracks
                | BuildingKind::ArcheryRange
                | BuildingKind::Stable
                | BuildingKind::TownCenter
                | BuildingKind::Castle
                | BuildingKind::SiegeWorkshop
                | BuildingKind::Monastery
                // Water W1 (BLD-14): the Dock is the ships'
                // production building (its roster lands in W2) —
                // VIC-01 counts the capability, as it does the
                // Town Center foundation's.
                | BuildingKind::Dock
        )
    }

    /// Whether this kind counts toward the Feudal Age research
    /// requirement (TEC-01): any completed Dark-Age building other
    /// than Houses and Farms. Walls never count (BLD-13 — the
    /// reference excludes walls and towers from age-up building
    /// requirements, the same exclusion the Castle-Age dossier
    /// records for the next rung), and neither do the Watch Tower
    /// or the Outpost (BLD-18 — defensive structures are not
    /// age-up buildings).
    pub fn counts_toward_feudal(self) -> bool {
        matches!(
            self,
            BuildingKind::Barracks
                | BuildingKind::LumberCamp
                | BuildingKind::Mill
                | BuildingKind::MiningCamp
        )
    }

    /// Whether this kind counts toward the Castle Age research
    /// requirement (TEC-01 Castle rung; study §7): any completed
    /// building *of the Feudal Age* — the kinds whose availability
    /// begins in Feudal (walls and towers excluded, the same
    /// exclusion `counts_toward_feudal` records). The reading
    /// mirrors `counts_toward_feudal` one rung up: the Barracks
    /// counted toward Feudal because it is a Dark-Age building;
    /// being Dark-Age-born, it does NOT count toward Castle — the
    /// qualifying set is the Feudal-born kinds (Range, Stable,
    /// Blacksmith, and the Market since BLD-19 landed it; the
    /// Dock is Feudal-born too but does not exist in this roster).
    pub fn counts_toward_castle(self) -> bool {
        matches!(
            self,
            BuildingKind::ArcheryRange
                | BuildingKind::Stable
                | BuildingKind::Blacksmith
                | BuildingKind::Market
        )
    }

    /// Whether this kind counts toward the Imperial Age research
    /// requirement (TEC-02's Imperial clause): the Castle-born
    /// kinds. TEC-02's gate itself is "a Castle alone suffices,
    /// or any two Castle-Age buildings" — the Castle is the only
    /// Castle-born kind in the current roster; the University,
    /// Siege Workshop and Monastery join this set when they land.
    pub fn counts_toward_imperial(self) -> bool {
        // Castle P3c: the University joins the set, exactly as
        // this column's doc above anticipated ("the University,
        // Siege Workshop and Monastery join this set when they
        // land"). Castle P4a: the Siege Workshop joins it the
        // same way. Castle P5a: the Monastery joins it too —
        // the doc sentence above is now fully discharged.
        matches!(
            self,
            BuildingKind::Castle
                | BuildingKind::University
                | BuildingKind::SiegeWorkshop
                | BuildingKind::Monastery
        )
    }

    /// Hit points of a fresh building of this kind (M5 — buildings
    /// take damage now; study §5, Dark Age row where the value is
    /// age-keyed). Death is HP < 1, the entity rule (CMB-02).
    /// M6 kinds: Range/Stable 1500 (study §5, Feudal row); the
    /// camps' 550 and the Blacksmith's 1200 are adopted values —
    /// UNVERIFIED (see the module docs).
    pub fn max_hp(self) -> i32 {
        match self {
            BuildingKind::House => 550,
            BuildingKind::Farm => 480,
            BuildingKind::Barracks => 1200,
            BuildingKind::LumberCamp | BuildingKind::Mill | BuildingKind::MiningCamp => 550,
            BuildingKind::ArcheryRange | BuildingKind::Stable => 1500,
            BuildingKind::Blacksmith => 1200,
            // BLD-13: the Dark-Age column of the wiki row
            // (150/250/250/250); the Feudal step lives in
            // `max_hp_at`.
            BuildingKind::PalisadeWall => 150,
            // BLD-20: the Feudal column of the wiki Stone Wall
            // row (1080/1800 — the Feudal step is DE update
            // 66692); the Castle step lives in `max_hp_at`. The
            // kind is Feudal-born, so this base row is the
            // Feudal one.
            BuildingKind::StoneWall => 1080,
            // BLD-18: the Watch Tower's Feudal row — 850 HP before
            // the Castle Age (update 61321 raised the pre-Castle
            // value to 850; the Castle step to 1020 lands with the
            // Castle Age column, when the `Age` enum reaches it).
            BuildingKind::WatchTower => 850,
            // BLD-18 completion (2026-11-16): the upgrade forms'
            // flat rows (wiki Building comparative table) — the
            // kind IS the tier, so no Age step exists here; the
            // Watch Tower's own Castle step in `max_hp_at` never
            // applies to them.
            BuildingKind::GuardTower => 1500,
            BuildingKind::Keep => 2250,
            // BLD-18: the Outpost's flat 500 (Outpost article).
            BuildingKind::Outpost => 500,
            // Feudal column of the wiki's Market table (Castle and
            // Imperial both read 2100 — see the kind's doc).
            BuildingKind::Market => 1800,
            // The Town Center entity's own row (study §5): 2400 at
            // every Age — the construction record shares it.
            BuildingKind::TownCenter => 2400,
            // Castle P3a: 4800 HP (dossier §2, wiki Castle
            // infobox) — flat; the kind is Castle-born.
            BuildingKind::Castle => 4800,
            // Castle P3c: 2100 HP (dossier §5.5, wiki University
            // infobox) — flat; the kind is Castle-born.
            BuildingKind::University => 2100,
            // Castle P4a: the Castle column, 1800 HP (dossier
            // §2, wiki Siege Workshop infobox); the Imperial
            // step to 2100 lives in `max_hp_at`.
            BuildingKind::SiegeWorkshop => 1800,
            // Package J (BLD-13): the Palisade Gate's Dark-Age
            // column, 240 (Building table, walls dossier §5);
            // the Feudal step to 400 lives in `max_hp_at`.
            BuildingKind::PalisadeGate => PALISADE_GATE_HP_DARK,
            // Package J (BLD-13): the Stone Gate's Feudal
            // column, 1650 (same table); the Castle step to
            // 2700 lives in `max_hp_at`. The kind is Feudal-born,
            // so this base row is the Feudal one.
            BuildingKind::StoneGate => STONE_GATE_HP_FEUDAL,
            // Castle P5a: 2100 HP, flat (dossier §5.6, wiki
            // Monastery infobox — a single HP figure, no
            // per-Age split; `max_hp_at` falls through to this
            // row at every Age).
            BuildingKind::Monastery => 2100,
            // Package I: nominal — the Monument cannot be
            // damaged (see the variant), so no source value is
            // ever consulted in play; adopted at the Castle's
            // row rather than invented at another number.
            BuildingKind::Monument => 4800,
            // VIC-02: 4800 HP, flat (Wonder dossier — the wiki
            // row carries a single HP figure, no per-Age split;
            // `max_hp_at` falls through to this row at every Age).
            BuildingKind::Wonder => 4800,
            // Water W1 (BLD-14): 1800 HP, flat (WATER-SPEC §2 —
            // the comparative table lists no age scaling for the
            // Dock's HP; `max_hp_at` falls through at every Age).
            BuildingKind::Dock => 1800,
            // Water W2b: ADOPTED at the Farm's 480 (see
            // `FISH_TRAP_HP` — UNVERIFIED in the dossier); flat.
            BuildingKind::FishTrap => FISH_TRAP_HP,
        }
    }

    /// Hit points at the owner's current Age (BLD-11): a building's
    /// HP follows its owner's Age column in the data table with no
    /// research and no player action. The study (§5) pins the
    /// per-age rows: House 550/750/**900** (Dark/Feudal/Castle),
    /// Barracks 1200/1500/**1800**, Archery Range and Stable
    /// 1500 (Feudal-born) → **1800** in Castle. The Town Center is
    /// 2400 at every Age; the camps and the Blacksmith keep their
    /// flat adopted rows at every age (no per-age data is pinned
    /// for them; nothing is invented — their Castle columns stay
    /// UNVERIFIED). The maximum is a *lookup* (TEC-04): a standing
    /// building's current HP is never rewritten by an age advance —
    /// the max rises around the damage already taken.
    pub fn max_hp_at(self, age: Age) -> i32 {
        match (self, age) {
            (BuildingKind::House, Age::Feudal) => 750,
            (BuildingKind::House, Age::Castle | Age::Imperial) => 900,
            (BuildingKind::Barracks, Age::Feudal) => 1500,
            // BLD-13: 150 HP in the Dark Age, 250 from Feudal on
            // (wiki Palisade Wall row 150/250/250/250 — the step
            // is DE update 44725; BLD-11's lookup semantics apply:
            // a standing segment's max rises with the age, its
            // current HP is untouched). Written as "not Dark"
            // rather than naming Feudal so the row stays right
            // when the Castle Age lands (250 there too).
            (BuildingKind::PalisadeWall, age) if age != Age::Dark => 250,
            // BLD-20: the Stone Wall's Castle step (wiki row
            // 1080 Feudal / 1800 Castle+).
            (BuildingKind::StoneWall, Age::Castle | Age::Imperial) => 1800,
            // Package J (BLD-13): the Palisade Gate's step —
            // 240 Dark / 400 Feudal / 400 Castle / 400 Imperial
            // (Building table, walls dossier §5), written as
            // "not Dark" like the palisade segment's own step.
            (BuildingKind::PalisadeGate, age) if age != Age::Dark => 400,
            // Package J (BLD-13): the Stone Gate's Castle step
            // (1650 Feudal / 2700 Castle+, same table).
            (BuildingKind::StoneGate, Age::Castle | Age::Imperial) => 2700,
            (BuildingKind::Barracks, Age::Castle | Age::Imperial) => 1800,
            (BuildingKind::ArcheryRange, Age::Castle | Age::Imperial) => 1800,
            (BuildingKind::Stable, Age::Castle | Age::Imperial) => 1800,
            // The Castle steps BLD-18/BLD-19 deferred to this
            // package: Watch Tower 850 → 1020 (tower article,
            // update 61321), Market 1800 → 2100 (Market infobox).
            (BuildingKind::WatchTower, Age::Castle | Age::Imperial) => 1020,
            (BuildingKind::Market, Age::Castle | Age::Imperial) => 2100,
            // Castle P4a: the Siege Workshop's Imperial step
            // (dossier §2: 1800 Castle / 2100 Imperial).
            (BuildingKind::SiegeWorkshop, Age::Imperial) => 2100,
            _ => self.max_hp(),
        }
    }

    /// Melee armor (study §5, Dark Age row; Feudal row for the
    /// M6 Feudal buildings). The House's is *negative* in the Dark
    /// Age — early houses are soft to melee, exactly as the
    /// study's table records. The camps' and Blacksmith's values
    /// are adopted — UNVERIFIED (see the module docs). The Town
    /// Center construction record carries the entity's Dark row
    /// (3); its per-Age steps live in `armor_melee_at`.
    pub fn armor_melee(self) -> i32 {
        match self {
            BuildingKind::House => -2,
            // The Watch Tower's 1 melee is its documented row
            // (BLD-18; tower article statistics).
            BuildingKind::ArcheryRange
            | BuildingKind::Stable
            | BuildingKind::WatchTower
            | BuildingKind::Market => 1,
            // BLD-18 completion (2026-11-16): the Guard Tower's
            // melee armor 2 (comparative table).
            BuildingKind::GuardTower => 2,
            // BLD-18 completion (2026-11-16): the Keep's melee
            // armor 3 (comparative table).
            BuildingKind::Keep => 3,
            // BLD-13: palisade melee armor 2 (wiki infobox; flat
            // across ages).
            BuildingKind::PalisadeWall => 2,
            // BLD-20: stone wall melee armor 8 (wiki Building
            // table; flat across ages).
            BuildingKind::StoneWall => 8,
            // Castle P3a: the Castle's melee armor is 8
            // (dossier §2, wiki Castle infobox).
            BuildingKind::Castle => 8,
            // Castle P3c: the University's melee armor is 2
            // (dossier §5.5, wiki University infobox).
            BuildingKind::University => 2,
            // Castle P4a: the Siege Workshop's melee armor is 2
            // (dossier §2, wiki Siege Workshop infobox).
            BuildingKind::SiegeWorkshop => 2,
            // Package J (BLD-13): the Palisade Gate's melee
            // armor 2 (Building table, walls dossier §5).
            BuildingKind::PalisadeGate => 2,
            // Package J (BLD-13): the Stone Gate's melee armor
            // 6 (same table).
            BuildingKind::StoneGate => 6,
            // Castle P5a: the Monastery's melee armor is 2
            // (dossier §5.6, wiki Monastery infobox).
            BuildingKind::Monastery => 2,
            // VIC-02: the Wonder's melee armor is 3 (Wonder
            // dossier) — flat; no per-Age step is documented.
            BuildingKind::Wonder => 3,
            BuildingKind::TownCenter => 3,
            _ => 0,
        }
    }

    /// Melee armor at the owner's current Age (BLD-11, study §5):
    /// House −2 Dark → −1 Feudal → **1 Castle** (the wiki House
    /// changelog, update 56005: "−2/−1/1 melee armor in the
    /// Dark/Feudal/Castle Age"); Barracks 0 → 1 → **2**; Range
    /// and Stable 1 → **2**; Town Center 3 → 4 → **5** (study §5's
    /// 3/4/5/6 progression). Other kinds keep their flat row.
    pub fn armor_melee_at(self, age: Age) -> i32 {
        match (self, age) {
            (BuildingKind::House, Age::Feudal) => -1,
            (BuildingKind::House, Age::Castle | Age::Imperial) => 1,
            (BuildingKind::Barracks, Age::Feudal) => 1,
            (BuildingKind::Barracks, Age::Castle | Age::Imperial) => 2,
            (BuildingKind::ArcheryRange, Age::Castle | Age::Imperial) => 2,
            (BuildingKind::Stable, Age::Castle | Age::Imperial) => 2,
            // Market Castle step (BLD-19's deferred column: 2/9).
            (BuildingKind::Market, Age::Castle) => 2,
            (BuildingKind::TownCenter, Age::Feudal) => 4,
            (BuildingKind::TownCenter, Age::Castle) => 5,
            // BLD-19: the Market's Imperial step (3 melee).
            (BuildingKind::Market, Age::Imperial) => 3,
            (BuildingKind::TownCenter, Age::Imperial) => 6,
            // Water W1 (BLD-14): the Dock's melee steps —
            // 0/1/2/3 by Age (WATER-SPEC §2, Building comparative
            // table); the Dark 0 is `armor_melee`'s fall-through.
            (BuildingKind::Dock, Age::Feudal) => 1,
            (BuildingKind::Dock, Age::Castle) => 2,
            (BuildingKind::Dock, Age::Imperial) => 3,
            _ => self.armor_melee(),
        }
    }

    /// Pierce armor (study §5, Dark/Feudal rows as above). The
    /// Town Center construction record carries the entity's Dark
    /// row (5); its per-Age steps live in `armor_pierce_at`.
    pub fn armor_pierce(self) -> i32 {
        match self {
            BuildingKind::House => 7,
            // Water W2b: the Fish Trap joins the Farm at 0 —
            // the adopted row (see `FISH_TRAP_HP`, UNVERIFIED);
            // every unlisted kind otherwise reads the generic 7.
            BuildingKind::Farm | BuildingKind::FishTrap => 0,
            // BLD-18 completion (2026-11-16): the Outpost's
            // pierce armor is **0** — its documented row is 0/0
            // (comparative table); until this landing it read
            // the generic fall-through 7 by accident. An explicit
            // row, never the fall-through.
            BuildingKind::Outpost => 0,
            BuildingKind::ArcheryRange | BuildingKind::Stable | BuildingKind::Market => 8,
            // BLD-18 completion (2026-11-16): the Guard Tower's
            // pierce armor 8 (comparative table).
            BuildingKind::GuardTower => 8,
            // BLD-18 completion (2026-11-16): the Keep's pierce
            // armor 9 (comparative table).
            BuildingKind::Keep => 9,
            // BLD-13: palisade pierce armor 5 (wiki infobox; 2 in
            // The Age of Kings, 5 since The Conquerors patch 1.0b).
            BuildingKind::PalisadeWall => 5,
            // BLD-20: stone wall pierce armor 10 (wiki Building
            // table; flat across ages).
            BuildingKind::StoneWall => 10,
            // Castle P3a: the Castle's pierce armor is 11
            // (dossier §2, wiki Castle infobox).
            BuildingKind::Castle => 11,
            // Castle P3c: the University's pierce armor is 9
            // (dossier §5.5, wiki University infobox).
            BuildingKind::University => 9,
            // Castle P4a: the Siege Workshop's pierce armor is
            // 9 (dossier §2, wiki Siege Workshop infobox).
            BuildingKind::SiegeWorkshop => 9,
            // Package J (BLD-13): the Palisade Gate's pierce
            // armor 4 (Building table, walls dossier §5) — the
            // gate is softer to arrows than its wall (5).
            BuildingKind::PalisadeGate => 4,
            // Package J (BLD-13): the Stone Gate's pierce armor
            // 6 (same table).
            BuildingKind::StoneGate => 6,
            // Castle P5a: the Monastery's pierce armor is 9
            // (dossier §5.6, wiki Monastery infobox).
            BuildingKind::Monastery => 9,
            // VIC-02: the Wonder's pierce armor is 10 (Wonder
            // dossier) — flat, like its melee row.
            BuildingKind::Wonder => 10,
            BuildingKind::TownCenter => 5,
            _ => 7,
        }
    }

    /// Pierce armor at the owner's current Age (BLD-11, study §5):
    /// House 7 → 8 → **9**, Barracks 7 → 8 → **9**, Range and
    /// Stable 8 → **9**, Town Center 5 → 6 → **7** (study §5's
    /// progressions). Other kinds keep their flat row.
    pub fn armor_pierce_at(self, age: Age) -> i32 {
        match (self, age) {
            (BuildingKind::House, Age::Feudal) => 8,
            (BuildingKind::House, Age::Castle | Age::Imperial) => 9,
            (BuildingKind::Barracks, Age::Feudal) => 8,
            (BuildingKind::Barracks, Age::Castle | Age::Imperial) => 9,
            (BuildingKind::ArcheryRange, Age::Castle | Age::Imperial) => 9,
            (BuildingKind::Stable, Age::Castle | Age::Imperial) => 9,
            // Market Castle step (BLD-19's deferred column: 2/9).
            (BuildingKind::Market, Age::Castle) => 9,
            (BuildingKind::TownCenter, Age::Feudal) => 6,
            (BuildingKind::TownCenter, Age::Castle) => 7,
            // BLD-19: the Market's Imperial step (10 pierce).
            (BuildingKind::Market, Age::Imperial) => 10,
            (BuildingKind::TownCenter, Age::Imperial) => 8,
            // Water W1 (BLD-14): the Dock's pierce steps —
            // 7/8/9/10 by Age (WATER-SPEC §2, Building comparative
            // table); the Dark 7 is `armor_pierce`'s fall-through.
            (BuildingKind::Dock, Age::Feudal) => 8,
            (BuildingKind::Dock, Age::Castle) => 9,
            (BuildingKind::Dock, Age::Imperial) => 10,
            _ => self.armor_pierce(),
        }
    }
}

/// Progress a building gains per tick, in thirds of a tick, while
/// `builders` villagers are actively building it (≥ 1): the AoE2
/// multi-builder rule — total build time T × 3/(n+2) — expressed as
/// a rate. One builder works at exactly 1 tick/tick (3 thirds);
/// every extra builder adds a further third of a tick per tick, so
/// 2 builders accrue 4 thirds/tick (a 1500-tick house in 1125
/// ticks), 3 builders 5 thirds/tick, and so on.
pub fn build_rate_thirds(builders: u32) -> u64 {
    builders as u64 + 2
}

/// Repair rate of the FIRST villager repairing a building
/// (BLD-07): 750 HP per minute = 12.5 HP/s. Documented DE values
/// (Fandom Villager page, Phase 0 study) — repair is a flat HP
/// rate, independent of the building's build time or max HP; it
/// is NOT the construction rate.
pub const REPAIR_HP_PER_MIN_FIRST: i64 = 750;
/// Repair rate added by each ADDITIONAL repairer (BLD-07):
/// 375 HP per minute = 6.25 HP/s.
pub const REPAIR_HP_PER_MIN_EXTRA: i64 = 375;
/// Repair cost (BLD-07): restoring a building from 0 to full HP
/// costs this fraction of its build (wood) cost, charged as a
/// continuous drip proportional to the HP restored each tick.
pub const REPAIR_COST_FRACTION: I16F16 = I16F16::from_bits(32_768); // 0.5

/// BLD-05: the HP ceiling of an under-construction building —
/// the proportional line from 1 HP at zero progress to the full
/// maximum at completion (a building reaches full HP exactly when
/// its construction does). Current HP rides the same distance
/// below the ceiling for its whole construction: damage taken
/// while building persists (the construction phase adds the
/// ceiling's per-tick rise to whatever HP stands, never more).
/// The 1 HP intercept is the proportional line's natural floor —
/// a building dies below 1 HP (CMB-02's threshold, applied to
/// buildings in `combat::damage_building`), so a fresh foundation
/// stands at exactly 1 HP until the first construction tick.
/// (The reference's exact starting fraction is UNVERIFIED in
/// public sources; the proportional growth itself is the
/// documented behavior — RULEBOOK BLD-05.) Integer math over raw
/// fixed-point bits; progress is clamped to the build total (the
/// completing tick overshoots it).
pub fn construction_hp_ceiling(
    max_hp: i32,
    progress_thirds: u64,
    build_thirds: u64,
) -> I16F16 {
    let max_bits = (max_hp as i64) << 16;
    let one_hp = 1i64 << 16;
    let p = progress_thirds.min(build_thirds) as i64;
    let total = build_thirds as i64;
    if total <= 0 {
        return I16F16::from_bits(max_bits as i32);
    }
    I16F16::from_bits((one_hp + (max_bits - one_hp) * p / total) as i32)
}

/// Total repair rate in HP per minute for `repairers` villagers
/// (≥ 1) working the same building: 750 + 375·(n − 1)
/// = 375·(n + 1) HP/min — the first repairer works at the full
/// rate, every additional one at half of it (BLD-07).
pub fn repair_rate_hp_per_min(repairers: u32) -> i64 {
    debug_assert!(repairers >= 1);
    REPAIR_HP_PER_MIN_FIRST + REPAIR_HP_PER_MIN_EXTRA * (repairers as i64 - 1)
}

/// A building weapon (BLD-18): the static firing profile of a
/// completed defensive building. The Watch Tower was the first
/// user; the Castle (Castle P3a) is the second — its base volley
/// of 5 projectiles rides the `volley` field below, and GAR-05's
/// garrison projectiles will add on top of the same base
/// machinery in P3c.
///
/// The Watch Tower's numbers, from the AoE wiki's tower article
/// and the project study (§2's band table, §5): 5 pierce attack
/// (+7 vs Ships, +2 vs Spearmen — the tower article's bonus rows),
/// range 1–8 (the minimum range is the study's documented
/// building band; the generic building-attack article's "5–8"
/// describes garrisoned volleys inside a Castle's own footprint
/// and does not govern a 1×1 tower), one shot every 2.0 s.
///
/// The flight profile reuses the Archer's arrow constants: the
/// projectile speed is the documented generic arrow speed,
/// 7 tiles/s (PRJ-02), and the scattered-landing spread is
/// PRJ-04's dispersion factor, and the attack delay takes the
/// Archer's documented 21 ticks as the arrow-weapon precedent —
/// the delay is ADOPTED for buildings, UNVERIFIED (no fetched
/// source pins a tower frame delay). Accuracy 100: the study's §2.2 profiles
/// foot archers at 80/90, but a defensive building's arrows are
/// the always-on-target case in every account of tower rushes —
/// a moving target still dodges by travel time (PRJ-06), which
/// is where tower "inaccuracy" lives in the reference.
///
/// GARRISON REMAINDER (recorded, not shipped): a tower with
/// villagers or archers inside fires extra arrows in the
/// reference (up to its garrison capacity of 5). Garrisoning
/// itself is the GAR rule family's own package; BLD-18 ships the
/// tower's BASE fire only.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BuildingWeapon {
    /// (class, value) attack pairs, CMB-03 form.
    pub attacks: &'static [(u8, i32)],
    /// Firing band, world units, measured from the footprint's
    /// edge (PRJ-08's building form).
    pub range_max: I16F16,
    pub range_min: I16F16,
    /// Ticks between strikes (CMB-05: counted from the previous
    /// strike's landing).
    pub reload_ticks: u64,
    /// First-strike delay of an engagement (CMB-04).
    pub attack_delay_ticks: u64,
    /// Percent chance the shot flies true; a miss still flies and
    /// lands scattered (PRJ-05).
    pub accuracy: u32,
    /// Arrow speed (PRJ-02: the documented generic 7 tiles/s,
    /// shared with archers; the Town Center's own row carries
    /// its documented 8 tiles/s instead).
    pub projectile_speed: I16F16,
    /// Attack dispersion on a miss (PRJ-04: the miss square's
    /// side is this factor × the shot's distance; 0.33, the
    /// documented archer-type value, for arrow weapons).
    pub scatter: I16F16,
    /// Projectiles loosed per shot (Castle P3a): 1 for the Watch
    /// Tower; the Castle's BASE volley is 5 (dossier §2). The
    /// firing loop in `combat::building_weapon_release` looses
    /// this many projectiles at the standing target on each
    /// release — same aim, same flight time; accuracy is 100 on
    /// both armed kinds today, so a volley draws no extra RNG.
    /// GAR-05's garrison arrows (P3c) raise the count on top of
    /// this base when the garrison system lands.
    pub volley: u32,
}

/// The Watch Tower's base profile (BLD-18; sources in the
/// `BuildingWeapon` docs).
pub const WATCH_TOWER_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 5), (crate::classes::SHIP, 7), (crate::classes::SPEARMAN, 2)],
    range_max: I16F16::from_bits(2_097_152), // 32.0 = 8 tiles
    range_min: I16F16::from_bits(262_144),   // 4.0 = 1 tile
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(30_583), // 7 tiles/s (PRJ-02)
    scatter: I16F16::from_bits(21_626),         // dispersion 0.33
    volley: 1,
};

/// The Castle's base profile (Castle P3a; AoE wiki, Castle
/// infobox via the Castle Age dossier, fetched 2026-10-22):
/// 11 pierce attack with +2 vs Spearmen on the main projectile,
/// range 8 with a 1-tile minimum (the building band, PRJ-08 —
/// Murder Holes, the University tech that removes the minimum,
/// is P3b), one volley every 2.0 s, accuracy 100%, and a base
/// volley of **5 projectiles**. The flight profile reuses the
/// tower's constants (the Archer's 21-tick delay — adopted for
/// buildings, UNVERIFIED — and the documented PRJ-02 speed /
/// PRJ-04 dispersion).
pub const CASTLE_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 11), (crate::classes::SPEARMAN, 2)],
    range_max: I16F16::from_bits(2_097_152), // 32.0 = 8 tiles
    range_min: I16F16::from_bits(262_144),   // 4.0 = 1 tile
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(30_583), // 7 tiles/s (PRJ-02)
    scatter: I16F16::from_bits(21_626),         // dispersion 0.33
    volley: 5,
};

/// The Town Center's weapon (Castle P3b, GAR-06): 5 pierce,
/// range 6 tiles, RoF 2.0 s — it fires ONLY while the Town Center
/// holds a garrison, with the GAR-05 arrow count (minimum one
/// arrow while garrisoned). Its arrow speed is the Town
/// Center's own documented figure — update 153015 raised Town
/// Center arrows from 7 to 8 tiles/s (PRJ-02) — while the
/// attack delay and dispersion reuse the armed buildings'
/// constants (the Archer's 21-tick delay is the same
/// UNVERIFIED-for-buildings adoption BLD-18 records). Range is measured from the TC
/// footprint's edge like every building weapon (PRJ-08's building
/// form); no minimum range is documented for the TC, so none is
/// applied. The `volley` field is the ungarrisoned placeholder 1 —
/// the TC weapon step always looses the stored GAR-05 count.
pub const TOWN_CENTER_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 5)],
    range_max: I16F16::from_bits(1_572_864), // 24.0 = 6 tiles
    range_min: I16F16::ZERO,
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(34_952), // 8 tiles/s (PRJ-02: update 153015)
    scatter: I16F16::from_bits(21_626),         // dispersion 0.33
    volley: 1,
};

/// The Dock's shelter weapon (Water W2a, BLD-14/GAR-05-shaped):
/// the Dock fires like a garrisoned Town Center while Fishing
/// Ships shelter inside (DE update 169123 + the 177723 arrow
/// re-tune, WATER-SPEC §2). The profile reuses the Town Center
/// weapon's constants (5 pierce, RoF 2.0 s) with ONE recorded
/// exception: the arrow speed is the generic documented
/// 7 tiles/s (PRJ-02), not the TC's own 8 — update 153015
/// names Town Center arrows specifically, and no fetched
/// source extends the 8 to the Dock. The RANGE is the TC's
/// 6 tiles by the same analogy — the sources consulted pin
/// the arrow counts and the anti-ship bonus, not the Dock's
/// range, so the range is an adopted constant, recorded
/// here. The age-keyed pieces layer
/// on elsewhere: the attack table's anti-ship bonus (+0/2/3/4
/// vs Ships by Age) is picked per owner age in
/// `Sim::building_weapon` from the `DOCK_ATTACKS_*` tables, and
/// the arrow CAP (0/3/4/5 by Age) is `dock_arrow_cap`, applied
/// by the garrison arrow recompute. The `volley` placeholder is
/// 1 like the TC's — the firing step always looses the stored
/// arrow count for this kind, and never fires it ungarrisoned.
pub const DOCK_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 5)],
    range_max: I16F16::from_bits(1_572_864), // 24.0 = 6 tiles (TC analogy — see docs)
    range_min: I16F16::ZERO,
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(30_583), // 7 tiles/s (PRJ-02)
    scatter: I16F16::from_bits(21_626),         // dispersion 0.33
    volley: 1,
};

/// The Dock's attack tables by the owner's Age (Water W2a):
/// 5 pierce at every age; the anti-ship bonus is +0/2/3/4 vs
/// Ships across Dark/Feudal/Castle/Imperial (WATER-SPEC §2 —
/// wiki, Dock article, update 177723 re-tune).
pub const DOCK_ATTACKS_DARK: &[(u8, i32)] = &[(crate::classes::PIERCE, 5)];
pub const DOCK_ATTACKS_FEUDAL: &[(u8, i32)] =
    &[(crate::classes::PIERCE, 5), (crate::classes::SHIP, 2)];
pub const DOCK_ATTACKS_CASTLE: &[(u8, i32)] =
    &[(crate::classes::PIERCE, 5), (crate::classes::SHIP, 3)];
pub const DOCK_ATTACKS_IMPERIAL: &[(u8, i32)] =
    &[(crate::classes::PIERCE, 5), (crate::classes::SHIP, 4)];

/// The Dock's maximum shelter arrows by the owner's Age (Water
/// W2a): 0/3/4/5 across Dark/Feudal/Castle/Imperial (WATER-SPEC
/// §2 — wiki, Dock article, updates 169123 + 177723). The stored
/// arrow count is min(sheltered Fishing Ships, this cap) — one
/// arrow per sheltered ship up to the cap, the Town Center's
/// per-villager reading (its own DPS equality) carried to the
/// one shelter kind the Dock admits; the sources pin the cap,
/// not a per-ship contribution, and that is recorded here.
pub fn dock_arrow_cap(age: crate::tech::Age) -> u32 {
    match age {
        crate::tech::Age::Dark => 0,
        crate::tech::Age::Feudal => 3,
        crate::tech::Age::Castle => 4,
        crate::tech::Age::Imperial => 5,
    }
}

/// The Watch Tower's attack table with Fletching researched
/// (TEC-06's tower line: +1 attack — the pierce component; the
/// +1 range layers in `Sim::building_weapon`).
pub const WATCH_TOWER_FLETCHING_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 6),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];

/// The Guard Tower's base profile (BLD-18 completion,
/// 2026-11-16; wiki Building comparative + attacking-buildings
/// tables via the sk-08 research): 7 pierce attack (+7 vs
/// Ships — the current-DE value of updates 169123/177723; the
/// comparative table's +9 is stale — +2 vs Spearmen), the
/// tower band 1–8, RoF 2.0 s, and the line's shared flight
/// profile (the Archer's adopted constants, as the Watch
/// Tower's row records).
pub const GUARD_TOWER_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 7), (crate::classes::SHIP, 7), (crate::classes::SPEARMAN, 2)],
    range_max: I16F16::from_bits(2_097_152), // 32.0 = 8 tiles
    range_min: I16F16::from_bits(262_144),   // 4.0 = 1 tile
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(32_768), // 0.5
    scatter: I16F16::from_bits(131_072),         // 2.0
    volley: 1,
};

/// The Keep's base profile (BLD-18 completion, 2026-11-16;
/// same sources): 8 pierce attack (+10 vs Ships, +2 vs
/// Spearmen), the tower band and flight profile unchanged.
pub const KEEP_WEAPON: BuildingWeapon = BuildingWeapon {
    attacks: &[(crate::classes::PIERCE, 8), (crate::classes::SHIP, 10), (crate::classes::SPEARMAN, 2)],
    range_max: I16F16::from_bits(2_097_152), // 32.0 = 8 tiles
    range_min: I16F16::from_bits(262_144),   // 4.0 = 1 tile
    reload_ticks: 120,                       // 2.0 s
    attack_delay_ticks: 21,
    accuracy: 100,
    projectile_speed: I16F16::from_bits(32_768), // 0.5
    scatter: I16F16::from_bits(131_072),         // 2.0
    volley: 1,
};

/// The tower line's attack tables under Fletching and
/// Arrowslits (BLD-18 completion, 2026-11-16). Fletching adds
/// +1 pierce to the whole line (TEC-06's tower line, applied
/// to all three tiers since this landing — before it, only
/// the Watch Tower kind could carry the patch). Arrowslits
/// (University, Imperial) adds +1 / +2 / +3 pierce by tier —
/// Watch / Guard / Keep (wiki, Arrowslits; the Donjon's +3
/// special case has no kind here). The two patches compose
/// additively on the pierce component; the anti-ship and
/// anti-spearman pairs never move. Only the pierce component
/// differs between the four rows of each tier, so the tables
/// are written out in full, in the DOCK_ATTACKS_* manner.
pub const WATCH_TOWER_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 6),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];
pub const WATCH_TOWER_FLETCHING_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 7),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];
pub const GUARD_TOWER_FLETCHING_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 8),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];
pub const GUARD_TOWER_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 9),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];
pub const GUARD_TOWER_FLETCHING_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 10),
    (crate::classes::SHIP, 7),
    (crate::classes::SPEARMAN, 2),
];
pub const KEEP_FLETCHING_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 9),
    (crate::classes::SHIP, 10),
    (crate::classes::SPEARMAN, 2),
];
pub const KEEP_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 11),
    (crate::classes::SHIP, 10),
    (crate::classes::SPEARMAN, 2),
];
pub const KEEP_FLETCHING_ARROWSLITS_ATTACKS: &[(u8, i32)] = &[
    (crate::classes::PIERCE, 12),
    (crate::classes::SHIP, 10),
    (crate::classes::SPEARMAN, 2),
];

/// The attack table of a tower-line kind under the owner's
/// Fletching / Arrowslits research state (BLD-18 completion):
/// the one selector `Sim::building_weapon` reads, so the
/// layering lives beside the tables it picks from. Non-tower
/// kinds read their weapon profile's own table (the caller
/// only invokes this for the line).
pub fn tower_attacks(kind: BuildingKind, fletching: bool, arrowslits: bool) -> &'static [(u8, i32)] {
    match (kind, fletching, arrowslits) {
        (BuildingKind::WatchTower, false, false) => WATCH_TOWER_WEAPON.attacks,
        (BuildingKind::WatchTower, true, false) => WATCH_TOWER_FLETCHING_ATTACKS,
        (BuildingKind::WatchTower, false, true) => WATCH_TOWER_ARROWSLITS_ATTACKS,
        (BuildingKind::WatchTower, true, true) => WATCH_TOWER_FLETCHING_ARROWSLITS_ATTACKS,
        (BuildingKind::GuardTower, false, false) => GUARD_TOWER_WEAPON.attacks,
        (BuildingKind::GuardTower, true, false) => GUARD_TOWER_FLETCHING_ATTACKS,
        (BuildingKind::GuardTower, false, true) => GUARD_TOWER_ARROWSLITS_ATTACKS,
        (BuildingKind::GuardTower, true, true) => GUARD_TOWER_FLETCHING_ARROWSLITS_ATTACKS,
        (BuildingKind::Keep, false, false) => KEEP_WEAPON.attacks,
        (BuildingKind::Keep, true, false) => KEEP_FLETCHING_ATTACKS,
        (BuildingKind::Keep, false, true) => KEEP_ARROWSLITS_ATTACKS,
        (BuildingKind::Keep, true, true) => KEEP_FLETCHING_ARROWSLITS_ATTACKS,
        _ => WATCH_TOWER_WEAPON.attacks,
    }
}

/// `Projectile::attacker` value for a shot loosed by a building:
/// no entity bears this id (entity ids are sequential from 1 and
/// the match never fields billions of them), so every consumer
/// that resolves the attacker as an entity finds none — exactly
/// the semantics a building shot needs (no carcass harvester, no
/// retaliation target; the kill credit rides
/// `Projectile::attacker_building` and `Entity::last_hit_owner`).
pub const BUILDING_ATTACKER_ID: u32 = u32::MAX;

/// One placed building, under construction or complete. Position is the
/// footprint's center in world coordinates; `cell_x`/`cell_y` are the
/// anchor (minimum) cell of the footprint.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Building {
    pub id: u32,
    pub kind: BuildingKind,
    /// The player who placed this building (M5): `OWNER_PLAYER` or
    /// `OWNER_OPPONENT`. Placement spends that player's wood, the
    /// population support counts for that player, a production
    /// building trains for that player, and Conquest counts the
    /// building as that player's. Part of the hashed state.
    pub owner: u8,
    /// Current hit points (M5): a placed building can be attacked
    /// and destroyed (see `combat::damage_building`). While under
    /// construction the HP rides below the proportional ceiling of
    /// `construction_hp_ceiling` (BLD-05): placed at 1 HP, rising
    /// with progress, reaching the kind's table maximum exactly at
    /// completion if undamaged. Part of the hashed state.
    pub hp: I16F16,
    pub cell_x: u32,
    pub cell_y: u32,
    pub pos_x: I16F16,
    pub pos_y: I16F16,
    /// Construction progress so far, in thirds of a tick of solo
    /// work (accrues at `build_rate_thirds(n)` while n villagers
    /// build). The building is non-functional until
    /// `progress_thirds >= kind.build_thirds()`.
    pub progress_thirds: u64,
    /// Repair fractional-HP accumulator (BLD-07): repair restores
    /// HP at a flat per-minute rate that does not divide evenly
    /// into per-tick fixed-point bits, so the sub-bit remainder is
    /// carried here — each repair tick adds
    /// `rate_hp_per_min × 65536` to a conceptual accumulator whose
    /// quotient over 3600 (ticks per minute) is the HP bits
    /// restored; this field holds that accumulator's remainder
    /// (0 ≤ r < 3600, in bits-per-minute units). Reset to 0 when
    /// the building reaches full HP. Part of the hashed state.
    pub repair_hp_remainder: i64,
    /// Repair wood-drip accumulator (BLD-07): the per-tick wood
    /// charge is `wood_cost × REPAIR_COST_FRACTION × restored /
    /// max_hp`, accumulated in numerator form over the denominator
    /// `max_hp_bits × 65536` so the drip totals exactly the
    /// fraction of the build cost over a full repair (to < 1 bit);
    /// this field holds the numerator remainder. Reset to 0 when
    /// the building reaches full HP. Part of the hashed state.
    pub repair_cost_remainder: i64,
    /// Repair stone-drip accumulator (BLD-07 × BLD-18): the stone
    /// half of the repair drip for stone-cost buildings, in the
    /// same numerator form as `repair_cost_remainder`. Zero for
    /// every wood-only kind. Reset to 0 at full HP. Part of the
    /// hashed state (written only while nonzero).
    pub repair_stone_remainder: i64,
    /// Repair gold-drip accumulator (BLD-07 × VIC-02): the gold
    /// third of the repair drip for gold-cost buildings (the
    /// Wonder alone today), in the same numerator form as
    /// `repair_cost_remainder`. Zero for every kind without a
    /// gold cost. Reset to 0 at full HP. Part of the hashed
    /// state (written only while nonzero).
    pub repair_gold_remainder: i64,
    /// Treadmill Crane construction-rate remainder (Castle P3c,
    /// TEC-09): the ×6/5 construction scalar does not divide the
    /// thirds rate evenly, so the sub-third remainder carries
    /// here (0 ≤ r < 5, in fifths of a third) — each construction
    /// tick adds `rate × 6 + r`, accrues `(rate × 6 + r) / 5`
    /// thirds and keeps the rest. Always 0 for an owner without
    /// Treadmill Crane. Part of the hashed state (written only
    /// while nonzero).
    pub build_rate_remainder: i64,
    /// Conscription queue-rate remainder (Package M, TEC-09): the
    /// ×4/3 queue scalar does not divide the tick evenly, so the
    /// sub-tick remainder carries here (0 ≤ r < 3, in thirds of a
    /// progress tick) — each production tick at a scaled building
    /// adds `4 + r` thirds, accrues `(4 + r) / 3` whole ticks of
    /// progress and keeps the rest, so three ticks accrue exactly
    /// four. Always 0 at an unscaled building (any owner without
    /// Conscription, the Siege Workshop always). Part of the
    /// hashed state (written only while nonzero).
    pub queue_rate_remainder: i64,
    pub complete: bool,
    /// For a completed Farm: the resource node it became. The building
    /// record stays as the footprint registry until the node depletes,
    /// then both retire together (see `Sim` construction phase).
    pub node_id: Option<u32>,
    /// Production/research queue (M3 as unit kinds; M6 generalized
    /// to `ProdEntry`): units waiting to train and technologies
    /// waiting to research, head first, in one shared FIFO
    /// (TEC-03). Cost is paid on enqueue, like the Town Center's
    /// queue; enqueue is refused at the population cap (the
    /// HOUSED rule, 2026-10-27), and a queued unit's progress
    /// stalls only if the cap later drops below the living
    /// population; research progress never stalls. Any building
    /// can hold research (Blacksmith lines, the
    /// Barracks' Man-at-Arms upgrade); only production buildings
    /// hold units.
    pub queue: Vec<ProdEntry>,
    /// Ticks of progress on the queue's head entry.
    pub train_progress: u64,
    /// Rally point (M4, SEL-13; production buildings only): where a
    /// freshly trained unit walks on spawn. `None` = unset — the unit
    /// simply stays at its spawn point just outside the building
    /// (the reference game's default). Part of the hashed state.
    pub rally: Option<(I16F16, I16F16)>,
    /// The resource node the rally point snapped to, if any (M4,
    /// SEL-13): a new *villager* goes straight to work on it instead
    /// of merely walking to the point. Resolved when the rally is
    /// set; re-checked (still live?) when a unit spawns.
    pub rally_node: Option<u32>,
    // --- BLD-18: building-weapon state (inert unless the kind
    // carries a weapon; only the Watch Tower does today) ---
    /// The entity this building's weapon is engaged with — a unit
    /// or the enemy Town Center entity (the TC is an entity, so it
    /// shares this slot; the building-target slot below is for
    /// placed buildings). Re-validated every tick by the weapon
    /// step, exactly like an entity's `attack_target`.
    pub weapon_target: Option<u32>,
    /// The placed building this building's weapon is engaged with.
    pub weapon_target_building: Option<u32>,
    /// Tick at which a pending first strike is loosed (the attack
    /// delay window — CMB-04's building form).
    pub weapon_strike_tick: Option<u64>,
    /// Earliest tick the next shot may begin (reload — CMB-05).
    pub weapon_next_tick: u64,
    /// Whether the weapon has already loosed a shot at its current
    /// target (the attack delay applies only to an engagement's
    /// first shot).
    pub weapon_engaged: bool,
    // --- Package J: gate orientation (BLD-13; gates only) ---
    /// A gate's span direction: `true` = the 4×1 span runs along
    /// +x from the anchor cell, `false` = along +y. Resolved at
    /// placement (the horizontal span wins when both fit — the
    /// deterministic preference `Sim::validate_build_gate`
    /// applies). Meaningless (and never read) for non-gate kinds.
    /// Part of the hashed state, written only for gates.
    pub gate_along_x: bool,
    // --- Castle P3b: garrison state (GAR-01..05) ---
    /// The entities garrisoned inside this building, in entry order
    /// (hashed list of entity ids — GAR-01's impl note). Empty for
    /// non-garrisonable kinds. The Town Center's garrison lives on
    /// its `TcState` instead (the TC is an entity, BLD-16).
    pub garrison: Vec<u32>,
    // --- Castle P5d: the Monastery's relic store (MNK-09) ---
    /// The relics garrisoned in this Monastery, in deposit
    /// order (Monastery only; empty on every other kind). The
    /// store is uncapped (MNK-09: no cap is documented in the
    /// sources consulted) and is NOT the production garrison
    /// above — the dossier's "garrison 10" is the Monk rally
    /// garrison, not a relic cap. Each stored relic's entity
    /// record carries the inverse pointer
    /// (`relic_garrisoned_in`). Part of the hashed state,
    /// written only while non-default (marker 0xB8 in the
    /// building section).
    pub relics: Vec<u32>,
    /// ECO-16 trickle accumulator (Castle P5d): per tick the
    /// relic step adds `relic_count × 30 × 65536` to a
    /// conceptual accumulator whose quotient over 3600 is the
    /// gold bits paid to the owner's stockpile (30 gold/min
    /// per relic, exact over any whole minute — the GAR-04
    /// remainder pattern); this holds the remainder
    /// (0 ≤ r < 3600). Part of the hashed state, with `relics`.
    pub relic_gold_remainder: i64,
    /// The building's current total arrows per volley (GAR-05):
    /// recomputed on every garrison change (event, not per tick) —
    /// base volley + capped extra arrows for armed kinds; 0 for
    /// unarmed kinds and for an ungarrisoned state on kinds whose
    /// count is purely the base (towers/Castle store their base
    /// volley here once computed; see `Sim::recompute_garrison_arrows`).
    pub garrison_arrows: u32,
}

impl Building {
    /// This instance's footprint rectangle in cells, (w, h):
    /// the kind's table row (`BuildingKind::footprint`) with a
    /// gate's orientation resolved — the row reads 4×1 (the
    /// span along the wall line), and an instance laid along y
    /// occupies (1, 4). Every other kind is square, so the row
    /// reads through unchanged. (BLD-06: geometry is generic
    /// over this rectangle — no kind is a special case.)
    pub fn footprint_dims(&self) -> (u32, u32) {
        let fp = self.kind.footprint();
        if self.kind.is_gate() && !self.gate_along_x {
            (fp.h, fp.w)
        } else {
            (fp.w, fp.h)
        }
    }

    /// The footprint cells, in fixed (row-major) order. A gate's
    /// footprint is its 4×1 span (Package J): four cells from the
    /// anchor along its orientation — the one non-square
    /// footprint in the game.
    pub fn footprint_cells(&self) -> Vec<(u32, u32)> {
        let (w, h) = self.footprint_dims();
        rect_cells(self.cell_x, self.cell_y, w, h)
    }

    /// The cells ringing this building's footprint (the builder /
    /// repairer / attacker standing spots), in fixed row-major
    /// order: the ring of its rectangle — a gate rings its 4×1
    /// span exactly as a square kind rings its square.
    pub fn ring_cells(&self) -> Vec<(u32, u32)> {
        let (w, h) = self.footprint_dims();
        rect_ring_cells(self.cell_x, self.cell_y, w, h)
    }

    /// The footprint rectangle's half extents in world units,
    /// (x, y): the geometry combat and approach math clamp
    /// against. A cell is 4 units, so a w×h footprint reads
    /// (2w, 2h) — a gate's 4×1 span reads (8, 2) along its
    /// orientation, (2, 8) across it.
    pub fn half_extents(&self) -> (I16F16, I16F16) {
        let (w, h) = self.footprint_dims();
        (
            I16F16::from_num(w as i32 * 2),
            I16F16::from_num(h as i32 * 2),
        )
    }

    /// Build progress as a fraction of the kind's build total, in raw
    /// fixed-point bits via integer math (0 … 65536). Presentation aid
    /// for the ABI; the sim compares third counts, never this value.
    pub fn progress_frac_bits(&self) -> i32 {
        let total = self.kind.build_thirds() as i64;
        let done = (self.progress_thirds as i64).min(total);
        ((done * 65536) / total) as i32
    }

    /// Production progress on the queue's head as a fraction of its
    /// train/research time, in raw fixed-point bits (0 … 65536).
    /// Zero when the queue is empty. Presentation aid for the ABI.
    pub fn train_frac_bits(&self) -> i32 {
        match self.queue.first() {
            None => 0,
            Some(&head) => {
                let total = head.ticks() as i64;
                if total <= 0 {
                    return 0;
                }
                let done = (self.train_progress as i64).min(total);
                ((done * 65536) / total) as i32
            }
        }
    }

    /// How many *units* wait in this building's queue (research
    /// entries do not occupy population — M6).
    pub fn queued_units(&self) -> u32 {
        self.queue
            .iter()
            .filter(|e| matches!(e, ProdEntry::Unit(_)))
            .count() as u32
    }

    /// Remaining HP as a fraction of the kind's maximum at the
    /// owner's current Age (BLD-11), in raw fixed-point bits
    /// (0 … 65536). Presentation aid for the ABI (the
    /// damaged-building HP bar).
    pub fn hp_frac_bits(&self, owner_age: Age) -> i32 {
        let total = self.kind.max_hp_at(owner_age) as i64;
        if total <= 0 {
            return 65536;
        }
        let left = (self.hp.to_bits() as i64).clamp(0, total << 16);
        ((left * 65536) / (total << 16)) as i32
    }
}

/// The cells of a rectangular footprint of `w`×`h` cells
/// anchored at `(cell_x, cell_y)`, in fixed (row-major) order
/// (BLD-06: the one cell enumerator — a square footprint is the
/// w = h case, and a gate's 4×1 span is the same enumeration
/// `gate_span_cells` spells out, pinned equal in the tests).
pub fn rect_cells(cell_x: u32, cell_y: u32, w: u32, h: u32) -> Vec<(u32, u32)> {
    let mut out = Vec::with_capacity((w * h) as usize);
    for dy in 0..h {
        for dx in 0..w {
            out.push((cell_x + dx, cell_y + dy));
        }
    }
    out
}

/// The cells of a dragged wall line (BLD-13), from anchor cell
/// `(ax, ay)` to anchor cell `(bx, by)`, both endpoints included,
/// in drag order: the STRAIGHT segment between the two cells'
/// centers rasterized as an 8-direction line — at each of the
/// `n + 1` steps of the major axis (`n = max(|dx|, |dy|)`), the
/// cell nearest the ideal point of the segment at that step,
/// each ideal coordinate rounded to the nearest integer (halves
/// round up) in exact integer math. The rounding is a pure
/// function of the ABSOLUTE ideal position, so the reversed
/// drag yields the identical set in exactly reversed order.
///
/// Consecutive cells are always KING-ADJACENT (Chebyshev step
/// exactly 1, never 0): the major coordinate advances by one
/// cell per step, the minor by at most one, so along a diagonal
/// run the line steps diagonally, cell corner to cell corner,
/// and a 45° drag is a pure chain of diagonal neighbours — one
/// straight slanted line of `n + 1` segments, hugging the ideal
/// segment end to end (no cell center is ever more than half a
/// cell off it, on either axis). A purely horizontal/vertical
/// drag is exactly that row/column. The corner joints of a
/// diagonal chain are sealed for movement — the A* corner rule
/// (`Grid::astar_cells`) bars the diagonal step between the two
/// flanking cells whenever an orthogonal neighbour is a
/// building cell, and grid integrity (tick phase 2.5) displaces
/// any unit that ends a tick inside a blocked cell — pinned by
/// the sealing test in `sim/tests/walls.rs`.
///
/// DE evidence (correction addendum, study dossier
/// `walls-de/DE-WALL-LINE-CORRECTION.md`): DE rasterizes a true
/// straight line exactly for same-row, same-column and
/// same-diagonal drags — the shapes this expansion reproduces
/// cell-for-cell — and lays its other drags as an L of a
/// diagonal leg plus a straight leg at the same `n + 1` tile
/// count (official forum, "Get rid of L shape when creating
/// walls"). Per Claudio's ruling (2026-10-24) Skirmish lays
/// every drag on the ideal end-to-end line instead of the L:
/// same endpoints, same optimal segment count, the diagonal
/// steps spread where the line itself crosses.
///
/// History: this replaced the Amanatides–Woo SUPERCOVER on
/// 2026-10-24 (Claudio's live report: a diagonal drag rendered
/// as a zigzag of alternating straight runs — "não existe este
/// tipo de muralha; normalmente ele pega uma ponta a outra para
/// fazer em uma linha reta; o diagonal como vc sugere nunca vi
/// no jogo"). The supercover laid every cell the ideal segment
/// touched (`1 + |dx| + |dy|` cells, a 4-connected staircase);
/// in the dimetric projection each axis step flips the drawn
/// band's slope, so any diagonal read as a sawtooth. The
/// supercover had itself replaced the classic integer
/// Bresenham on 2026-10-22 (disjoint row runs, direction-
/// dependent tie-breaking: 9,096 of 28,392 drags in a 13×13
/// scan changed set when reversed — this expansion's absolute
/// rounding is reversal-exact by construction). Pure integer
/// math: the expansion of a `Command::BuildLine` is a
/// deterministic function of its two endpoints, and the
/// client's preview (`web-preview/play/walls.js`) runs the
/// identical algorithm so the ghost never promises a
/// different line.
pub fn wall_line_cells(ax: u32, ay: u32, bx: u32, by: u32) -> Vec<(u32, u32)> {
    let dx = bx as i64 - ax as i64;
    let dy = by as i64 - ay as i64;
    let n = dx.abs().max(dy.abs());
    if n == 0 {
        return vec![(ax, ay)];
    }
    // The coordinate of the cell nearest the ideal point at
    // step k along one axis: round(a + d·k/n), halves up,
    // computed exactly as floor((2·(a·n + d·k) + n) / (2·n)).
    // The numerator is never negative on a real drag — ideal
    // positions stay between the two endpoint cells, which are
    // in-grid — so the truncating division floors exactly.
    let coord = |a: u32, d: i64, k: i64| -> u32 {
        ((2 * (a as i64 * n + d * k) + n) / (2 * n)) as u32
    };
    let mut out = Vec::with_capacity((n + 1) as usize);
    for k in 0..=n {
        out.push((coord(ax, dx, k), coord(ay, dy, k)));
    }
    out
}

/// The cells of a gate's 4×1 span (Package J, BLD-13): four
/// cells from the anchor `(cell_x, cell_y)` along the span's
/// orientation — +x when `along_x`, +y otherwise — in fixed
/// order.
pub fn gate_span_cells(cell_x: u32, cell_y: u32, along_x: bool) -> Vec<(u32, u32)> {
    let mut out = Vec::with_capacity(GATE_SPAN_CELLS as usize);
    for k in 0..GATE_SPAN_CELLS {
        out.push(if along_x {
            (cell_x + k, cell_y)
        } else {
            (cell_x, cell_y + k)
        });
    }
    out
}

/// The cells ringing a rectangular footprint of `w`×`h` cells
/// anchored at `(cell_x, cell_y)` (the builder's standing
/// spots), in fixed row-major order: the (w+2)×(h+2) block
/// around it minus the footprint itself. May contain
/// out-of-grid cells; callers check bounds.
pub fn rect_ring_cells(cell_x: u32, cell_y: u32, w: u32, h: u32) -> Vec<(u32, u32)> {
    let mut out = Vec::with_capacity(((w + 2) * (h + 2) - w * h) as usize);
    for dy in 0..(h as i32 + 2) {
        for dx in 0..(w as i32 + 2) {
            let x = cell_x as i32 + dx - 1;
            let y = cell_y as i32 + dy - 1;
            if (1..=w as i32).contains(&dx) && (1..=h as i32).contains(&dy) {
                continue; // the footprint itself
            }
            if x < 0 || y < 0 {
                continue;
            }
            out.push((x as u32, y as u32));
        }
    }
    out
}

/// World coordinates of a footprint's center: `anchor + (w/2, h/2)
/// cells` along each axis from the grid origin — for a 2×2
/// footprint, the corner shared by its four cells; for a gate's
/// 4×1 span, the anchor cell's center shifted 1.5 cells (6
/// units) along the span's axis. `world_half` is the caller's
/// grid half (`Grid::world_half`, MAP-02: 240 on Tiny, 288 on
/// Small) — the conversion is size-relative, never the fixed
/// Tiny value.
pub fn footprint_center(
    world_half: I16F16,
    cell_x: u32,
    cell_y: u32,
    w: u32,
    h: u32,
) -> (I16F16, I16F16) {
    let half_x = I16F16::from_num(w as i32) * CELL_SIZE / I16F16::from_num(2);
    let half_y = I16F16::from_num(h as i32) * CELL_SIZE / I16F16::from_num(2);
    let x = I16F16::from_num(cell_x as i32) * CELL_SIZE + half_x - world_half;
    let y = I16F16::from_num(cell_y as i32) * CELL_SIZE + half_y - world_half;
    (x, y)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::WORLD_HALF;

    #[test]
    fn numbers_match_the_study() {
        assert_eq!(HOUSE_WOOD_COST, I16F16::from_num(25));
        assert_eq!(HOUSE_BUILD_TICKS, 25 * 60);
        assert_eq!(FARM_WOOD_COST, I16F16::from_num(60));
        assert_eq!(FARM_BUILD_TICKS, 15 * 60);
        assert_eq!(BARRACKS_WOOD_COST, I16F16::from_num(175));
        assert_eq!(BARRACKS_BUILD_TICKS, 50 * 60);
        assert_eq!(HOUSE_POP_SUPPORT, 5);
        assert_eq!(TOWN_CENTER_POP_SUPPORT, 5);
        // Build totals in thirds: house 4500, farm 2700.
        assert_eq!(BuildingKind::House.build_thirds(), 4500);
        assert_eq!(BuildingKind::Farm.build_thirds(), 2700);
        // Footprints: 2×2 for the House, 3×3 for the Farm and the
        // Barracks. Farm 3×3: Claudio's decision 2026-10-22 (the
        // DE-documented footprint, superseding the 2×2 spec).
        assert_eq!(BuildingKind::House.footprint().w, 2);
        assert_eq!(BuildingKind::Farm.footprint().w, 3);
        assert_eq!(BuildingKind::Barracks.footprint().w, 3);
        assert!(BuildingKind::Barracks.blocks_footprint());
        assert!(BuildingKind::Barracks.is_production());
        // M5 building combat numbers (study §5, Dark Age rows):
        // House 550 HP, −2/7 armor; Farm 480 HP, 0/0; Barracks
        // 1200 HP, 0/7.
        assert_eq!(BuildingKind::House.max_hp(), 550);
        assert_eq!(BuildingKind::House.armor_melee(), -2);
        assert_eq!(BuildingKind::House.armor_pierce(), 7);
        assert_eq!(BuildingKind::Farm.max_hp(), 480);
        assert_eq!(BuildingKind::Farm.armor_melee(), 0);
        assert_eq!(BuildingKind::Farm.armor_pierce(), 0);
        assert_eq!(BuildingKind::Barracks.max_hp(), 1200);
        assert_eq!(BuildingKind::Barracks.armor_melee(), 0);
        assert_eq!(BuildingKind::Barracks.armor_pierce(), 7);
        // M6 numbers: camps 100 wood / 35 s / 2×2 (OPENING-SPEC
        // §2.4); Range/Stable 175 wood / 50 s / 3×3 with the
        // study's Feudal combat row (1500 HP, 1/8); Blacksmith
        // 150 wood (brief).
        for camp in [
            BuildingKind::LumberCamp,
            BuildingKind::Mill,
            BuildingKind::MiningCamp,
        ] {
            assert_eq!(camp.wood_cost(), I16F16::from_num(100));
            assert_eq!(camp.build_ticks(), 35 * 60);
            assert_eq!(camp.footprint().w, 2);
            assert!(camp.is_dropoff());
            assert!(camp.counts_toward_feudal());
        }
        assert!(BuildingKind::LumberCamp.accepts(ResourceKind::Wood));
        assert!(BuildingKind::Mill.accepts(ResourceKind::Food));
        assert!(BuildingKind::MiningCamp.accepts(ResourceKind::Gold));
        assert!(BuildingKind::MiningCamp.accepts(ResourceKind::Stone));
        assert!(!BuildingKind::Mill.accepts(ResourceKind::Wood));
        for kind in [BuildingKind::ArcheryRange, BuildingKind::Stable] {
            assert_eq!(kind.wood_cost(), I16F16::from_num(175));
            assert_eq!(kind.build_ticks(), 50 * 60);
            assert_eq!(kind.footprint().w, 3);
            assert_eq!(kind.max_hp(), 1500);
            assert_eq!(kind.armor_melee(), 1);
            assert_eq!(kind.armor_pierce(), 8);
            assert_eq!(kind.age_required(), Age::Feudal);
            assert_eq!(kind.requires_building(), Some(BuildingKind::Barracks));
        }
        assert_eq!(BuildingKind::Blacksmith.wood_cost(), I16F16::from_num(150));
        assert_eq!(BuildingKind::Blacksmith.age_required(), Age::Feudal);
        // BLD-18 numbers (tower + Outpost articles, fetched
        // 2026-10-22): Watch Tower 35W/125S, 80 s, 1×1, Feudal,
        // 850 HP, 1/7 armor; Outpost 25W/5S, 15 s, 1×1, Dark,
        // 500 HP. Neither counts toward an age-up requirement.
        let wt = BuildingKind::WatchTower;
        // Tags 10/11 since the merge with BLD-13: the Palisade
        // Wall took 9 on main first (ABI append-only rule).
        assert_eq!(wt.tag(), 10);
        assert_eq!(wt.wood_cost(), I16F16::from_num(35));
        assert_eq!(wt.stone_cost(), I16F16::from_num(125));
        assert_eq!(wt.total_cost(), I16F16::from_num(160));
        assert_eq!(wt.build_ticks(), 80 * 60);
        assert_eq!(wt.footprint().w, 1);
        assert_eq!(wt.age_required(), Age::Feudal);
        assert_eq!(wt.max_hp(), 850);
        assert_eq!(wt.armor_melee(), 1);
        assert_eq!(wt.armor_pierce(), 7);
        assert!(!wt.counts_toward_feudal());
        assert!(!wt.produces_units());
        assert!(wt.weapon().is_some());
        let op = BuildingKind::Outpost;
        assert_eq!(op.tag(), 11);
        assert_eq!(op.wood_cost(), I16F16::from_num(25));
        assert_eq!(op.stone_cost(), I16F16::from_num(5));
        assert_eq!(op.build_ticks(), 15 * 60);
        assert_eq!(op.footprint().w, 1);
        assert_eq!(op.age_required(), Age::Dark);
        assert_eq!(op.max_hp(), 500);
        assert!(!op.counts_toward_feudal());
        assert!(op.weapon().is_none());
        // Sight (VIS-01): the generic building reads 4; the two
        // BLD-18 structures carry their adopted discs.
        assert_eq!(BuildingKind::House.sight_tiles_at(Age::Dark), 2);
        assert_eq!(wt.sight_tiles_at(Age::Feudal), 10);
        assert_eq!(op.sight_tiles_at(Age::Dark), 6);
        assert_eq!(op.sight_tiles_at(Age::Feudal), 8);
        // The weapon profile: 5 pierce +7 Ship +2 Spearman,
        // band 1–8 tiles, 2.0 s reload.
        let w = wt.weapon().unwrap();
        assert_eq!(w.attacks, &[(crate::classes::PIERCE, 5), (crate::classes::SHIP, 7), (crate::classes::SPEARMAN, 2)]);
        assert_eq!(w.range_max, I16F16::from_num(32));
        assert_eq!(w.range_min, I16F16::from_num(4));
        assert_eq!(w.reload_ticks, 120);
        // Town Center (Castle P1; study §5): 275 W + 100 S, 150 s,
        // 4×4, Castle Age, 2400 HP; tag 13 (10–12 went to the
        // BLD-18/19 kinds on main first — append-only rule).
        assert_eq!(BuildingKind::TownCenter.tag(), 13);
        assert_eq!(BuildingKind::TownCenter.wood_cost(), I16F16::from_num(275));
        assert_eq!(BuildingKind::TownCenter.stone_cost(), I16F16::from_num(100));
        assert_eq!(BuildingKind::TownCenter.build_ticks(), 150 * 60);
        assert_eq!(BuildingKind::TownCenter.footprint().w, 4);
        assert_eq!(BuildingKind::TownCenter.age_required(), Age::Castle);
        assert_eq!(BuildingKind::TownCenter.max_hp(), 2400);
        assert_eq!(BuildingKind::House.stone_cost(), I16F16::ZERO);
        // Castle qualifying set (TEC-01): the Feudal-born kinds
        // only — the Dark-born Barracks does not count, and
        // neither do walls or towers (BLD-18's exclusion); the
        // Market counts (Feudal-born, BLD-19).
        assert!(BuildingKind::ArcheryRange.counts_toward_castle());
        assert!(BuildingKind::Stable.counts_toward_castle());
        assert!(BuildingKind::Blacksmith.counts_toward_castle());
        assert!(BuildingKind::Market.counts_toward_castle());
        assert!(!BuildingKind::Barracks.counts_toward_castle());
        assert!(!BuildingKind::Mill.counts_toward_castle());
        assert!(!BuildingKind::WatchTower.counts_toward_castle());
        assert!(!BuildingKind::Outpost.counts_toward_castle());
        // BLD-11 Castle steps (study §5): House 900 HP, −1→1
        // melee, 8→9 pierce; Barracks 1800, 1→2, 8→9; Range and
        // Stable 1800, 1→2, 8→9; Town Center armor 4/6 Feudal →
        // 5/7 Castle at a flat 2400 HP; camps stay flat. Plus the
        // steps BLD-18/19 deferred to this package: Watch Tower
        // 850 → 1020 HP; Market 1800 → 2100 HP, armor 1/8 → 2/9.
        assert_eq!(BuildingKind::House.max_hp_at(Age::Castle), 900);
        assert_eq!(BuildingKind::House.armor_melee_at(Age::Castle), 1);
        assert_eq!(BuildingKind::House.armor_pierce_at(Age::Castle), 9);
        assert_eq!(BuildingKind::Barracks.max_hp_at(Age::Castle), 1800);
        assert_eq!(BuildingKind::Barracks.armor_melee_at(Age::Castle), 2);
        assert_eq!(BuildingKind::Barracks.armor_pierce_at(Age::Castle), 9);
        assert_eq!(BuildingKind::ArcheryRange.max_hp_at(Age::Castle), 1800);
        assert_eq!(BuildingKind::ArcheryRange.armor_melee_at(Age::Castle), 2);
        assert_eq!(BuildingKind::Stable.armor_pierce_at(Age::Castle), 9);
        assert_eq!(BuildingKind::TownCenter.max_hp_at(Age::Castle), 2400);
        // Imperial columns (TEC-01's last rung): the documented
        // Castle/Imperial-equal rows carry over (House 900,
        // Stone Wall 1800), the TC step is 6/8 (BLD-11) and the
        // Market step is 3/10 (BLD-19).
        assert_eq!(BuildingKind::House.max_hp_at(Age::Imperial), 900);
        assert_eq!(BuildingKind::StoneWall.max_hp_at(Age::Imperial), 1800);
        assert_eq!(BuildingKind::Barracks.max_hp_at(Age::Imperial), 1800);
        assert_eq!(BuildingKind::House.armor_melee_at(Age::Imperial), 1);
        assert_eq!(BuildingKind::House.armor_pierce_at(Age::Imperial), 9);
        assert_eq!(BuildingKind::TownCenter.armor_melee_at(Age::Imperial), 6);
        assert_eq!(BuildingKind::TownCenter.armor_pierce_at(Age::Imperial), 8);
        assert_eq!(BuildingKind::Market.armor_melee_at(Age::Imperial), 3);
        assert_eq!(BuildingKind::Market.armor_pierce_at(Age::Imperial), 10);
        assert!(BuildingKind::Castle.counts_toward_imperial());
        assert!(!BuildingKind::ArcheryRange.counts_toward_imperial());
        assert!(!BuildingKind::TownCenter.counts_toward_imperial());
        assert_eq!(BuildingKind::TownCenter.armor_melee_at(Age::Feudal), 4);
        assert_eq!(BuildingKind::TownCenter.armor_pierce_at(Age::Castle), 7);
        assert_eq!(BuildingKind::Mill.max_hp_at(Age::Castle), 550);
        assert_eq!(BuildingKind::WatchTower.max_hp_at(Age::Castle), 1020);
        assert_eq!(BuildingKind::Market.max_hp_at(Age::Castle), 2100);
        assert_eq!(BuildingKind::Market.armor_melee_at(Age::Castle), 2);
        assert_eq!(BuildingKind::Market.armor_pierce_at(Age::Castle), 9);
        // BLD-18 completion (2026-11-16): the Outpost's
        // documented sight row is 6/8/10/12 by Age — Castle is
        // 10 (this pin still read the pre-completion 8; caught
        // at the convoy integration gate, 2026-11-17).
        assert_eq!(BuildingKind::Outpost.sight_tiles_at(Age::Castle), 10);
        // The trainable relation (M6): one home per unit kind.
        assert!(BuildingKind::Barracks.trains(EntityKind::Militia));
        assert!(BuildingKind::Barracks.trains(EntityKind::Spearman));
        assert!(!BuildingKind::Barracks.trains(EntityKind::Archer));
        assert!(BuildingKind::ArcheryRange.trains(EntityKind::Archer));
        assert!(BuildingKind::ArcheryRange.trains(EntityKind::Skirmisher));
        assert!(!BuildingKind::ArcheryRange.trains(EntityKind::Spearman));
        assert!(BuildingKind::Stable.trains(EntityKind::ScoutCavalry));
        // Package D: the Market trains the Trade Cart (TRD-05)
        // and is a production building (queue + rally); it does
        // NOT join `produces_units` in this package — the VIC-01
        // elimination predicate is a separate rule's surface and
        // stays exactly as the Castle P3a front left it.
        assert!(BuildingKind::Market.trains(EntityKind::TradeCart));
        assert!(!BuildingKind::Market.trains(EntityKind::Militia));
        assert!(BuildingKind::Market.is_production());
        assert!(!BuildingKind::Barracks.trains(EntityKind::TradeCart));
    }

    #[test]
    fn multi_builder_rate_is_the_aoe2_formula() {
        // Total time T × 3/(n+2), as a per-tick rate in thirds:
        // n builders add (n+2) thirds per tick. Solo is exactly 1×;
        // 2 builders finish a 1500-tick house in 4500/4 = 1125 ticks
        // (≈19 s — the opening's first timing trick).
        assert_eq!(build_rate_thirds(1), 3);
        assert_eq!(build_rate_thirds(2), 4);
        assert_eq!(build_rate_thirds(3), 5);
        assert_eq!(build_rate_thirds(4), 6);
        assert_eq!(BuildingKind::House.build_thirds() / build_rate_thirds(2), 1125);
    }

    #[test]
    fn repair_numbers_are_the_documented_de_values() {
        // BLD-07 (Fandom Villager page, Phase 0 study): the first
        // repairer restores 750 HP/min, each additional +375 —
        // 375·(n + 1) in total; a full 0→100% repair costs 50% of
        // the build cost.
        assert_eq!(REPAIR_HP_PER_MIN_FIRST, 750);
        assert_eq!(REPAIR_HP_PER_MIN_EXTRA, 375);
        assert_eq!(repair_rate_hp_per_min(1), 750);
        assert_eq!(repair_rate_hp_per_min(2), 1125);
        assert_eq!(repair_rate_hp_per_min(3), 1500);
        assert_eq!(repair_rate_hp_per_min(4), 1875);
        assert_eq!(REPAIR_COST_FRACTION.to_bits(), 32_768); // 0.5
    }

    #[test]
    fn progress_fraction_is_measured_in_thirds() {
        let mut b = Building {
            id: 0,
            kind: BuildingKind::House,
            owner: crate::entity::OWNER_PLAYER,
            hp: I16F16::from_num(BuildingKind::House.max_hp()),
            cell_x: 0,
            cell_y: 0,
            pos_x: I16F16::ZERO,
            pos_y: I16F16::ZERO,
            progress_thirds: 0,
            repair_hp_remainder: 0,
            repair_cost_remainder: 0,
            repair_stone_remainder: 0,
            repair_gold_remainder: 0,
            build_rate_remainder: 0,
            gate_along_x: true,
            queue_rate_remainder: 0,
            complete: false,
            node_id: None,
            queue: Vec::new(),
            train_progress: 0,
            rally: None,
            rally_node: None,
            weapon_target: None,
            weapon_target_building: None,
            weapon_strike_tick: None,
            weapon_next_tick: 0,
            weapon_engaged: false,
            garrison: Vec::new(),
            garrison_arrows: 0,
            relics: Vec::new(),
            relic_gold_remainder: 0,
        };
        assert_eq!(b.progress_frac_bits(), 0);
        b.progress_thirds = 2250; // half of 4500
        assert_eq!(b.progress_frac_bits(), 32768);
        b.progress_thirds = 4500;
        assert_eq!(b.progress_frac_bits(), 65536);
        // Overshoot (the completing tick can pass the total) clamps.
        b.progress_thirds = 4503;
        assert_eq!(b.progress_frac_bits(), 65536);
    }

    #[test]
    fn footprint_and_ring_are_the_right_shape() {
        let cells = rect_cells(10, 10, 2, 2);
        assert_eq!(
            cells,
            vec![(10, 10), (11, 10), (10, 11), (11, 11)]
        );
        let ring = rect_ring_cells(10, 10, 2, 2);
        assert_eq!(ring.len(), 12, "a 2x2 footprint has 12 ring cells");
        for c in ring {
            assert!(!cells.contains(&c), "ring cell inside footprint");
        }
        // Ring at the map corner: out-of-grid cells are dropped.
        assert!(rect_ring_cells(0, 0, 2, 2).len() < 12);
        // The 3×3 Barracks: 9 footprint cells, 16 ring cells.
        let cells3 = rect_cells(10, 10, 3, 3);
        assert_eq!(cells3.len(), 9);
        assert_eq!(cells3[8], (12, 12));
        let ring3 = rect_ring_cells(10, 10, 3, 3);
        assert_eq!(ring3.len(), 16, "a 3x3 footprint has 16 ring cells");
        for c in ring3 {
            assert!(!cells3.contains(&c), "ring cell inside footprint");
        }
    }

    #[test]
    fn footprint_table_matches_de() {
        // BLD-06 (sk-07 §A): the DE data model — per building,
        // a Unit Size X/Y (cells), the obstruction/blockage pair
        // (Attributes 78/79) and a placement class. The values
        // below are the Age of Empires wiki's *Building*
        // comparative table, "Sz" column (fetched 2026-10-28,
        // cross-checked per kind against the infoboxes), read
        // together with the construction behaviour: the gates
        // carry no blockage (their span obstructs through the
        // foundation rule — a gate may be placed over its own
        // wall line), the Farm carries no obstruction either,
        // and the Fish Trap sits on the water class. Rows are
        // (kind, w, h, blocks, placement).
        use BuildingKind::*;
        let rows: [(BuildingKind, u32, u32, bool, Placement); 27] = [
            (House, 2, 2, true, Placement::Normal),
            (Farm, 3, 3, false, Placement::Normal),
            (Barracks, 3, 3, true, Placement::Normal),
            (LumberCamp, 2, 2, true, Placement::Normal),
            (Mill, 2, 2, true, Placement::Normal),
            (MiningCamp, 2, 2, true, Placement::Normal),
            (ArcheryRange, 3, 3, true, Placement::Normal),
            (Stable, 3, 3, true, Placement::Normal),
            (Blacksmith, 3, 3, true, Placement::Normal),
            (PalisadeWall, 1, 1, true, Placement::Normal),
            (WatchTower, 1, 1, true, Placement::Normal),
            (Outpost, 1, 1, true, Placement::Normal),
            // The Town Center: its 4×4 is declared ONCE, in
            // `TC_FOOTPRINT` (the standing TC is an entity,
            // BLD-16); the kind row is built from it.
            (TownCenter, 4, 4, true, Placement::Normal),
            (Market, 4, 4, true, Placement::Normal),
            (StoneWall, 1, 1, true, Placement::Normal),
            (Castle, 4, 4, true, Placement::Normal),
            (University, 4, 4, true, Placement::Normal),
            (SiegeWorkshop, 4, 4, true, Placement::Normal),
            (PalisadeGate, 4, 1, false, Placement::Normal),
            (StoneGate, 4, 1, false, Placement::Normal),
            (Monastery, 3, 3, true, Placement::Normal),
            // Monument 4×4: ADOPTED, no DE source (the King of
            // the Hill monument is scenario property, not a
            // buildable) — sk-07 §d.2, Claudio's call pending.
            (Monument, 4, 4, true, Placement::Normal),
            (Wonder, 5, 5, true, Placement::Normal),
            (Dock, 3, 3, true, Placement::Shoreline),
            (FishTrap, 1, 1, false, Placement::Water),
            // The tower line's upgrades keep the tower's 1×1
            // (BLD-18: the wiki's Guard Tower / Keep rows).
            (GuardTower, 1, 1, true, Placement::Normal),
            (Keep, 1, 1, true, Placement::Normal),
        ];
        for (kind, w, h, blocks, placement) in rows {
            let fp = kind.footprint();
            assert_eq!((fp.w, fp.h), (w, h), "{kind:?} footprint dims");
            assert_eq!(fp.blocks, blocks, "{kind:?} blocks");
            assert_eq!(fp.placement, placement, "{kind:?} placement");
            assert_eq!(kind.blocks_footprint(), blocks, "{kind:?} blocks_footprint");
            assert_eq!(kind.placement(), placement, "{kind:?} placement()");
        }
        assert_eq!(TC_FOOTPRINT, (4, 4));
        assert_eq!(BuildingKind::TownCenter.footprint().w, TC_FOOTPRINT.0);
        assert_eq!(BuildingKind::TownCenter.footprint().h, TC_FOOTPRINT.1);
    }

    #[test]
    fn footprint_cells_rect() {
        // BLD-06 (sk-07 §c.2): the rectangle geometry IS the old
        // square geometry at w == h — same cells, same ring,
        // same center — and a gate's rectangles reproduce the
        // hand-written span (`gate_span_cells`) in both
        // orientations, with the span's center where the old
        // hand-shifted position put it.
        for size in 1..=5u32 {
            let want: Vec<(u32, u32)> = (0..size)
                .flat_map(|dy| (0..size).map(move |dx| (10 + dx, 10 + dy)))
                .collect();
            assert_eq!(rect_cells(10, 10, size, size), want, "square {size} cells");
            assert_eq!(
                rect_ring_cells(10, 10, size, size).len(),
                (4 * size + 4) as usize,
                "square {size} ring"
            );
            assert_eq!(
                footprint_center(WORLD_HALF, 10, 10, size, size),
                (
                    I16F16::from_num(10 * 4 + size as i32 * 2 - 240),
                    I16F16::from_num(10 * 4 + size as i32 * 2 - 240)
                ),
                "square {size} center"
            );
        }
        let mut gate = Building {
            id: 0,
            kind: BuildingKind::PalisadeGate,
            owner: crate::entity::OWNER_PLAYER,
            hp: I16F16::from_num(BuildingKind::PalisadeGate.max_hp()),
            cell_x: 10,
            cell_y: 10,
            pos_x: I16F16::ZERO,
            pos_y: I16F16::ZERO,
            progress_thirds: 0,
            repair_hp_remainder: 0,
            repair_cost_remainder: 0,
            repair_stone_remainder: 0,
            repair_gold_remainder: 0,
            build_rate_remainder: 0,
            gate_along_x: true,
            queue_rate_remainder: 0,
            complete: true,
            node_id: None,
            queue: Vec::new(),
            train_progress: 0,
            rally: None,
            rally_node: None,
            weapon_target: None,
            weapon_target_building: None,
            weapon_strike_tick: None,
            weapon_next_tick: 0,
            weapon_engaged: false,
            garrison: Vec::new(),
            garrison_arrows: 0,
            relics: Vec::new(),
            relic_gold_remainder: 0,
        };
        // Along x: the 4×1 span.
        assert_eq!(gate.footprint_dims(), (4, 1));
        assert_eq!(gate.footprint_cells(), gate_span_cells(10, 10, true));
        assert_eq!(
            gate.footprint_cells(),
            vec![(10, 10), (11, 10), (12, 10), (13, 10)]
        );
        assert_eq!(gate.ring_cells(), rect_ring_cells(10, 10, 4, 1));
        assert_eq!(gate.ring_cells().len(), 14);
        assert_eq!(
            gate.half_extents(),
            (I16F16::from_num(8), I16F16::from_num(2))
        );
        assert_eq!(
            footprint_center(WORLD_HALF, 10, 10, 4, 1),
            (
                I16F16::from_num(10 * 4 + 8 - 240),
                I16F16::from_num(10 * 4 + 2 - 240)
            )
        );
        // Along y: the 1×4 span.
        gate.gate_along_x = false;
        assert_eq!(gate.footprint_dims(), (1, 4));
        assert_eq!(gate.footprint_cells(), gate_span_cells(10, 10, false));
        assert_eq!(
            gate.footprint_cells(),
            vec![(10, 10), (10, 11), (10, 12), (10, 13)]
        );
        assert_eq!(gate.ring_cells(), rect_ring_cells(10, 10, 1, 4));
        assert_eq!(
            gate.half_extents(),
            (I16F16::from_num(2), I16F16::from_num(8))
        );
    }

    #[test]
    fn footprint_build_ranges_match_the_pre_table_values() {
        // BLD-06 (sk-07 §c.1): the ranges the exception chain
        // produced before the table existed, per kind — the
        // table's derivation (the row's own column first, else
        // the footprint class) must reproduce every one. The
        // two documented columns ride the rows: the Market
        // reads 15.5 where its 4×4 class reads 15.0, and the
        // Monument reads the generic 10.0 its fall-through
        // always produced.
        use BuildingKind::*;
        let rows: [(BuildingKind, I16F16); 27] = [
            (House, BUILD_RANGE),
            (Farm, BARRACKS_BUILD_RANGE),
            (Barracks, BARRACKS_BUILD_RANGE),
            (LumberCamp, BUILD_RANGE),
            (Mill, BUILD_RANGE),
            (MiningCamp, BUILD_RANGE),
            (ArcheryRange, BARRACKS_BUILD_RANGE),
            (Stable, BARRACKS_BUILD_RANGE),
            (Blacksmith, BARRACKS_BUILD_RANGE),
            (PalisadeWall, SMALL_BUILD_RANGE),
            (WatchTower, SMALL_BUILD_RANGE),
            (Outpost, SMALL_BUILD_RANGE),
            (TownCenter, TOWN_CENTER_BUILD_RANGE),
            (Market, MARKET_BUILD_RANGE),
            (StoneWall, SMALL_BUILD_RANGE),
            (Castle, TOWN_CENTER_BUILD_RANGE),
            (University, TOWN_CENTER_BUILD_RANGE),
            (SiegeWorkshop, TOWN_CENTER_BUILD_RANGE),
            (PalisadeGate, GATE_BUILD_RANGE),
            (StoneGate, GATE_BUILD_RANGE),
            (Monastery, BARRACKS_BUILD_RANGE),
            (Monument, BUILD_RANGE),
            (Wonder, WONDER_BUILD_RANGE),
            (Dock, BARRACKS_BUILD_RANGE),
            (FishTrap, SMALL_BUILD_RANGE),
            (GuardTower, SMALL_BUILD_RANGE),
            (Keep, SMALL_BUILD_RANGE),
        ];
        for (kind, want) in rows {
            assert_eq!(kind.build_range(), want, "{kind:?} build range");
        }
    }

    #[test]
    fn palisade_wall_numbers_are_the_current_de_row() {
        // BLD-13 (AoE wiki, Palisade Wall infobox + Building
        // table, fetched 2026-10-22): Dark Age, 3 wood (update
        // 56005), 7 s build (update 42848), 1×1, HP 150 Dark /
        // 250 Feudal+ (update 44725), armor 2 melee / 5 pierce.
        let w = BuildingKind::PalisadeWall;
        assert_eq!(w.tag(), 9);
        assert!(w.is_wall());
        assert_eq!(w.wood_cost(), I16F16::from_num(3));
        assert_eq!(w.build_ticks(), 7 * 60);
        assert_eq!(w.footprint().w, 1);
        assert!(w.blocks_footprint());
        assert_eq!(w.age_required(), Age::Dark);
        assert_eq!(w.requires_building(), None);
        assert_eq!(w.max_hp(), 150);
        assert_eq!(w.max_hp_at(Age::Dark), 150);
        assert_eq!(w.max_hp_at(Age::Feudal), 250);
        assert_eq!(w.armor_melee(), 2);
        assert_eq!(w.armor_pierce(), 5);
        assert_eq!(w.armor_melee_at(Age::Feudal), 2);
        assert_eq!(w.armor_pierce_at(Age::Feudal), 5);
        // Walls never count toward age-up requirements, give no
        // population room, train nothing and accept no drop-offs.
        assert!(!w.counts_toward_feudal());
        assert_eq!(w.pop_support(), 0);
        assert!(!w.produces_units());
        assert!(!w.is_dropoff());
    }

    #[test]
    fn wall_line_cells_is_a_straight_eight_direction_line() {
        // The same golden vectors pin the client's expansion in
        // web-preview/play/walls.test.mjs — ghost and sim expand
        // identically, cell for cell.
        // A click (no drag) is one segment.
        assert_eq!(wall_line_cells(5, 5, 5, 5), vec![(5, 5)]);
        // Horizontal and vertical drags are exact rows/columns.
        assert_eq!(
            wall_line_cells(2, 3, 6, 3),
            vec![(2, 3), (3, 3), (4, 3), (5, 3), (6, 3)]
        );
        assert_eq!(
            wall_line_cells(4, 1, 4, 4),
            vec![(4, 1), (4, 2), (4, 3), (4, 4)]
        );
        // A 45° drag is a pure chain of diagonal neighbours —
        // four segments for (1,1)->(4,4), NOT the seven-cell
        // edge-connected staircase the supercover laid
        // (Claudio's 2026-10-24 correction: a diagonal drag is
        // one straight line, end to end).
        assert_eq!(
            wall_line_cells(1, 1, 4, 4),
            vec![(1, 1), (2, 2), (3, 3), (4, 4)]
        );
        assert_eq!(
            wall_line_cells(0, 0, 6, 6),
            vec![(0, 0), (1, 1), (2, 2), (3, 3), (4, 4), (5, 5), (6, 6)]
        );
        // A shallow slope: the diagonal steps land where the
        // ideal segment crosses the half-cell line, so the cells
        // hug the end-to-end line instead of bunching at an end.
        assert_eq!(
            wall_line_cells(0, 0, 7, 2),
            vec![
                (0, 0),
                (1, 0),
                (2, 1),
                (3, 1),
                (4, 1),
                (5, 1),
                (6, 2),
                (7, 2)
            ]
        );
        // A steep slope: the transposed chain.
        assert_eq!(
            wall_line_cells(0, 0, 2, 7),
            vec![
                (0, 0),
                (0, 1),
                (1, 2),
                (1, 3),
                (1, 4),
                (1, 5),
                (2, 6),
                (2, 7)
            ]
        );
        // The long shallow drag the client ghost pins too:
        // max(|dx|,|dy|)+1 = 19 cells (the supercover laid 21),
        // diagonal steps at x=4->5 and x=13->14.
        let line = wall_line_cells(0, 0, 18, 2);
        assert_eq!(line.len(), 19);
        assert!(line.contains(&(4, 0)) && line.contains(&(5, 1)));
        assert!(line.contains(&(13, 1)) && line.contains(&(14, 2)));
        // Properties over every drag in a 13×13 field: exact
        // count max(|dx|, |dy|) + 1, every consecutive pair a
        // king move (Chebyshev step exactly 1 — diagonal steps
        // included, never a repeat, never a jump), no cell
        // repeated, and the REVERSED drag yields the identical
        // cells in exactly reversed order (the absolute-position
        // rounding has no direction bias).
        for ax in 0..=12u32 {
            for ay in 0..=12u32 {
                for bx in 0..=12u32 {
                    for by in 0..=12u32 {
                        let cells = wall_line_cells(ax, ay, bx, by);
                        assert_eq!(
                            cells.len(),
                            1 + (bx as i64 - ax as i64)
                                .unsigned_abs()
                                .max((by as i64 - ay as i64).unsigned_abs())
                                as usize
                        );
                        for w in cells.windows(2) {
                            let step = (w[1].0 as i64 - w[0].0 as i64)
                                .abs()
                                .max((w[1].1 as i64 - w[0].1 as i64).abs());
                            assert_eq!(step, 1, "king-adjacent step");
                        }
                        let mut sorted = cells.clone();
                        sorted.sort();
                        sorted.dedup();
                        assert_eq!(sorted.len(), cells.len(), "no repeated cell");
                        let mut rev = wall_line_cells(bx, by, ax, ay);
                        rev.reverse();
                        assert_eq!(cells, rev, "reversed drag, identical order");
                    }
                }
            }
        }
    }

    #[test]
    fn dock_row_is_the_water_spec_row() {
        // Water W1 (BLD-14; WATER-SPEC §2, AoE wiki Building
        // comparative table + Dock changelog, fetched 2026-11-05).
        let k = BuildingKind::Dock;
        assert_eq!(k.tag(), 23);
        assert_eq!(BuildingKind::from_tag(23), Some(k));
        assert_eq!(k.wood_cost(), DOCK_WOOD_COST);
        assert_eq!(DOCK_WOOD_COST, I16F16::from_num(150));
        assert_eq!(k.stone_cost(), I16F16::ZERO);
        assert_eq!(k.gold_cost(), I16F16::ZERO);
        assert_eq!(k.build_ticks(), 2100); // 35 s
        assert_eq!(k.footprint().w, 3);
        assert_eq!(k.age_required(), Age::Dark);
        assert_eq!(k.requires_building(), None);
        // HP 1800 flat at every Age; armor steps by Age.
        for age in [Age::Dark, Age::Feudal, Age::Castle, Age::Imperial] {
            assert_eq!(k.max_hp_at(age), 1800);
        }
        assert_eq!(k.armor_melee_at(Age::Dark), 0);
        assert_eq!(k.armor_melee_at(Age::Feudal), 1);
        assert_eq!(k.armor_melee_at(Age::Castle), 2);
        assert_eq!(k.armor_melee_at(Age::Imperial), 3);
        assert_eq!(k.armor_pierce_at(Age::Dark), 7);
        assert_eq!(k.armor_pierce_at(Age::Feudal), 8);
        assert_eq!(k.armor_pierce_at(Age::Castle), 9);
        assert_eq!(k.armor_pierce_at(Age::Imperial), 10);
        // LoS 8 (Passo 0.4: the changelog value, not the stale
        // comparative table's 6).
        assert_eq!(k.sight_tiles_at(Age::Dark), 8);
        // Population 0; production host that trains nothing yet;
        // food-only drop-off; production garrison data 10.
        assert_eq!(k.pop_support(), 0);
        assert!(k.is_production());
        assert!(k.produces_units());
        assert!(!k.trains(EntityKind::Villager));
        assert!(k.is_dropoff());
        assert!(k.accepts(ResourceKind::Food));
        assert!(!k.accepts(ResourceKind::Wood));
        assert!(!k.accepts(ResourceKind::Gold));
        assert!(!k.accepts(ResourceKind::Stone));
        // Water W2a: the one garrison list is the SHELTER list
        // (capacity 5); the production figure (10) stays recorded
        // as DE data beside it. The Dock is not a production
        // garrison (manual shelter entry is its path) and not a
        // defensive garrison for the bell scan.
        assert_eq!(k.garrison_capacity(), Some(DOCK_SHELTER_GARRISON_CAPACITY));
        assert_eq!(DOCK_PRODUCTION_GARRISON_CAPACITY, 10);
        assert_eq!(DOCK_SHELTER_GARRISON_CAPACITY, 5);
        assert!(!k.is_production_garrison());
        assert!(!k.is_defensive_garrison());
        assert!(k.admits_defensive(EntityKind::FishingShip));
        assert!(!k.admits_defensive(EntityKind::Villager));
        assert_eq!(k.placement(), Placement::Shoreline);
        assert_eq!(BuildingKind::Barracks.placement(), Placement::Normal);
        // Water W2a: the Dock carries its conditional shelter
        // weapon (it fires only while shelter-garrisoned — the
        // gate lives in the combat step, not in this row).
        assert!(k.weapon().is_some());
        // Water W2a: the Dock trains the Fishing Ship (ECO-15).
        assert!(k.trains(EntityKind::FishingShip));
    }

    #[test]
    fn footprint_center_is_the_shared_corner() {
        // M7 geometry (120×120 cells, world [-240, 240)): cell (0,0)
        // spans [-240,-236); the 2x2 footprint there spans
        // [-240,-232) on both axes, so its center is (-236, -236).
        let (x, y) = footprint_center(WORLD_HALF, 0, 0, 2, 2);
        assert_eq!((x, y), (I16F16::from_num(-236), I16F16::from_num(-236)));
        // World center: footprint (59,59) spans [-4, 4) → center 0.
        let (x, y) = footprint_center(WORLD_HALF, 59, 59, 2, 2);
        assert_eq!((x, y), (I16F16::from_num(0), I16F16::from_num(0)));
        // A 3×3 footprint at (20,20) spans [-160,-148) → center -154.
        let (x, y) = footprint_center(WORLD_HALF, 20, 20, 3, 3);
        assert_eq!((x, y), (I16F16::from_num(-154), I16F16::from_num(-154)));
    }
}
