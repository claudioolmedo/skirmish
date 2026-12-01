//! Thin WebAssembly ABI (M1–M2).
//!
//! Compiled only for `wasm32-unknown-unknown`. This is the narrow boundary
//! between the headless sim and the outside world: commands in, state out.
//! The renderer (M4) — and the debug preview — talk *only* through this
//! surface. The renderer must never compute game rules.
//!
//! M1 exposes: create, tick, state hash, move orders, and read-only state
//! accessors (entity positions, active paths, grid layout) for rendering.
//! M2 adds: gather/train commands, stockpile, node list, entity kinds,
//! villager and training-queue counts.
//! M2.5 adds: build commands (House/Farm), the building list, and
//! population / training-block accessors.
//! M3 adds: attack orders, the Barracks build command, Barracks
//! training (Militia/Archer) with its block-reason query, entity
//! HP/owner arrays, and the projectile list.
//! M4 adds: queued orders (SEL-12 — the `*_queued` variants of the
//! move/gather/attack/build commands), rally points (SEL-13 —
//! set/get for the Town Center and production buildings), and the
//! idle lists behind the idle keys and indicators (SEL-08/09,
//! INF-03).
//! M5 adds: match construction (`new_match` — Sandbox stays the
//! plain constructor), the match-state getter (Conquest), the
//! per-player stockpile getter, building attack orders, and owner +
//! HP columns on the building list (buildings take damage now).
//! M6 adds: the six new build commands (camps, Archery Range,
//! Stable, Blacksmith) with their queued variants, Scout training
//! (the Stable), research commands and block-reason queries for
//! the Town Center and placed buildings, the age/tech getters, the
//! typed queue arrays (units and research share the queues), the
//! Town Center's head-progress getter, and force drop-off. Entity
//! HP maximums are now the owner's *effective* maxima (Loom).
//! M7: the world channels — `terrain()` and `heights()` flatten
//! the generated map's layers (row-major, one byte per cell,
//! matching `obstacles()`' indexing), and `fog()` serves the LOCAL
//! player's visibility grid (0 unexplored / 1 explored / 2 visible)
//! — the only knowledge the client may render from. `obstacles()`
//! now means water ∪ standing trees ∪ placed buildings
//! (MAP-03/04), so its existing consumers follow the world.
//! Repair (BLD-07) adds: `push_repair` and its queued form
//! `push_repair_queued` — a villager order against a placed
//! building id, like `push_attack_building`'s shape.

use wasm_bindgen::prelude::*;

use fixed::types::I16F16;

use crate::build::BuildingKind;
use crate::econ::ResourceKind;
use crate::entity::EntityKind;
use crate::grid;
use crate::tech::TechId;
use crate::formation::FormationKind;
use crate::{Command, MapKind, MapSize, MatchMode, QueuedOrder, Sim, Stance, TeamSettings, VictorySettings};

/// Unpack the victory flags word shared by the `new_match_victory`
/// family (see that export's comment for the bit meanings).
fn victory_from_flags(time_limit_ticks: u32, score_target: i32, flags: u32) -> VictorySettings {
    VictorySettings {
        time_limit_ticks: time_limit_ticks as u64,
        score_target: score_target as i64,
        regicide: flags & 1 != 0,
        sudden_death: flags & 2 != 0,
        relic_victory: flags & 4 != 0,
        death_match: flags & 8 != 0,
        empire_wars: flags & 16 != 0,
        king_of_the_hill: flags & 32 != 0,
        wonder_victory: flags & 64 != 0,
        allied_victory: flags & 128 != 0,
    }
}

/// Unpack the Teams T1 team word: slot 0's team id in bits 0–7,
/// slot 1's in bits 8–15 (`0xFF` = `NO_TEAM`, unaffiliated — DE's
/// "–" pick). The default configuration (distinct teams, slot 0
/// on team 1 and slot 1 on team 2) packs as `1 | (2 << 8)` = 513.
/// Teams T3a grows the word by one bit: **bit 16 = unlocked
/// teams** (NET-11) — set means `locked_teams = false`. Every
/// pre-T3a packed word has bit 16 clear and therefore reads
/// locked, the default posture, so existing clients keep their
/// exact behavior against this wasm.
fn teams_from_packed(packed: u32) -> TeamSettings {
    TeamSettings {
        teams: [(packed & 0xFF) as u8, ((packed >> 8) & 0xFF) as u8],
        locked_teams: packed & (1 << 16) == 0,
    }
}

/// A `Sim` owned by JavaScript. One instance per match.
#[wasm_bindgen]
pub struct WasmSim {
    inner: Sim,
}

#[wasm_bindgen]
impl WasmSim {
    /// Create a simulation from a seed.
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> WasmSim {
        WasmSim {
            inner: Sim::new(seed as u64),
        }
    }

    /// Create a match against the scripted AI opponent (M5):
    /// `mode_tag` 1 = AI Easy, 2 = AI Normal, 3 = Two-player (M8)
    /// (the `MatchMode` tags;
    /// 0 or anything unknown falls back to the plain sandbox
    /// constructor's game). The opponent spawns mirrored across the
    /// map and plays through the ordinary command queue from the
    /// first tick.
    #[wasm_bindgen]
    pub fn new_match(seed: u32, mode_tag: u32) -> WasmSim {
        let mode = MatchMode::from_tag(mode_tag as u8).unwrap_or(MatchMode::Sandbox);
        WasmSim {
            inner: Sim::with_mode(seed as u64, mode),
        }
    }

    /// NET-09: serialize the full sim state as a save file
    /// (magic + version + body + the state's SIM-05 hash — see
    /// `Sim::save_game`). The client offers this in the pause
    /// menu as a download; no renderer state is included.
    pub fn save_game(&self) -> Vec<u8> {
        self.inner.save_game()
    }

    /// NET-09: rebuild a sim from `save_game`'s bytes. Returns
    /// `None` (JS `undefined`) for anything that is not an intact
    /// save of a known version — the sim verifies the restored
    /// state's hash against the file's trailer before accepting
    /// it. The restored sim re-enters lockstep from the saved
    /// tick, exactly as if the match had never paused.
    #[wasm_bindgen]
    pub fn load_game(bytes: &[u8]) -> Option<WasmSim> {
        Sim::load_game(bytes).map(|inner| WasmSim { inner })
    }

    /// Create a match under explicit victory settings (Package C:
    /// VIC-05/06/07; VIC-03 and Package I add the rest): `new_match`
    /// plus the conditions chosen at setup. `time_limit_ticks` is
    /// the match clock in 60 Hz ticks (0 = none), `score_target`
    /// the VIC-04 total that wins on reaching it (0 = none), and
    /// `flags` packs the mode switches — bit 0 = Regicide
    /// (VIC-06), bit 1 = Sudden Death (VIC-07), bit 2 = Relic
    /// victory (VIC-03), bit 3 = Death Match (VIC-09), bit 4 =
    /// Empire Wars (VIC-10), bit 5 = King of the Hill (VIC-08),
    /// bit 6 = Wonder victory (VIC-02), bit 7 = Allied Victory
    /// (VIC-12, Teams T2).
    /// (Package I's builder tree packed its three modes at bits
    /// 2/3/4; bit 2 was taken by VIC-03 on current main, so the
    /// landing shifts them to 3/4/5 — bits 0/1/2 keep their
    /// meanings.) All-zeros settings are exactly `new_match`
    /// (plain Conquest). In Sandbox mode the settings are inert,
    /// like the mode's other match machinery.
    #[wasm_bindgen]
    pub fn new_match_victory(
        seed: u32,
        mode_tag: u32,
        time_limit_ticks: u32,
        score_target: i32,
        flags: u32,
    ) -> WasmSim {
        let mode = MatchMode::from_tag(mode_tag as u8).unwrap_or(MatchMode::Sandbox);
        let victory = victory_from_flags(time_limit_ticks, score_target, flags);
        WasmSim {
            inner: Sim::with_settings(seed as u64, mode, victory),
        }
    }

    /// Create a match under explicit victory settings AND team
    /// settings (Teams T1, VIS-08): `new_match_victory` plus the
    /// per-slot team ids packed in `teams` — slot 0's team in
    /// bits 0–7, slot 1's in bits 8–15, `0xFF` per byte =
    /// `NO_TEAM` (unaffiliated; two unaffiliated players are
    /// enemies, not allies). This is a NEW export rather than a
    /// widened `new_match_victory`: a caller built against the
    /// old signature would pass no sixth argument, and a packed
    /// 0 read as teams `[0, 0]` would silently ally the seats —
    /// the old export keeps its exact meaning, and the client
    /// falls back to it when this one is absent (a stale wasm),
    /// losing the team pick exactly the way a stale wasm loses
    /// the victory settings, with netplay's construction-hash
    /// check refusing a mixed pair. The packed default
    /// (distinct teams, `1 | (2 << 8)` = 513) builds a sim
    /// identical to `new_match_victory`'s: the settings join the
    /// hash only while non-default, so default streams — the
    /// golden included — do not move.
    #[wasm_bindgen]
    pub fn new_match_victory_teams(
        seed: u32,
        mode_tag: u32,
        time_limit_ticks: u32,
        score_target: i32,
        flags: u32,
        teams: u32,
    ) -> WasmSim {
        let mode = MatchMode::from_tag(mode_tag as u8).unwrap_or(MatchMode::Sandbox);
        let victory = victory_from_flags(time_limit_ticks, score_target, flags);
        WasmSim {
            inner: Sim::with_settings_teams(seed as u64, mode, victory, teams_from_packed(teams)),
        }
    }

    /// Create a match under explicit victory settings, team
    /// settings AND a map kind (MAP03-C0): `new_match_victory_teams`
    /// plus the kind tag — 0 = Arabia, the only kind today. An
    /// unknown tag falls back to Arabia (the `new_match` mode-tag
    /// discipline: a kind this build does not carry cannot be
    /// generated). This is a NEW export rather than a widened
    /// `new_match_victory_teams`, for the T1 reason: the old
    /// export keeps its exact meaning, and the client falls back
    /// to it when this one is absent (a stale wasm), losing the
    /// kind pick exactly the way a stale wasm loses the team
    /// pick, with netplay's construction-hash check refusing a
    /// mixed pair once a non-default kind exists. Tag 0 builds a
    /// sim identical to `new_match_victory_teams`'s: the kind
    /// joins the hash only while non-default, so default streams
    /// — the golden included — do not move. No client calls this
    /// yet: the lobby still offers Arabia alone, and the kind
    /// selector ships with the first real second kind (C1).
    #[wasm_bindgen]
    pub fn new_match_victory_teams_kind(
        seed: u32,
        mode_tag: u32,
        time_limit_ticks: u32,
        score_target: i32,
        flags: u32,
        teams: u32,
        kind_tag: u32,
    ) -> WasmSim {
        let mode = MatchMode::from_tag(mode_tag as u8).unwrap_or(MatchMode::Sandbox);
        let victory = victory_from_flags(time_limit_ticks, score_target, flags);
        let kind = MapKind::from_tag(kind_tag as u8).unwrap_or(MapKind::Arabia);
        WasmSim {
            inner: Sim::with_settings_teams_kind(
                seed as u64,
                mode,
                victory,
                teams_from_packed(teams),
                kind,
            ),
        }
    }

    /// The map kind tag this match runs under (MAP03-C0):
    /// 0 = Arabia (the only kind today).
    pub fn map_kind_tag(&self) -> u32 {
        self.inner.map_kind().tag() as u32
    }

    /// Create a match under explicit victory settings, team
    /// settings, a map kind AND a map size (MAP-02):
    /// `new_match_victory_teams_kind` plus the size tag — 0 =
    /// Tiny, 1 = Small, 2 = Medium, 3 = Large, 4 = Huge. An unknown tag falls back to
    /// Tiny (the `new_match` mode-tag discipline: a size this
    /// build does not carry cannot be generated). This is a NEW
    /// export rather than a widened
    /// `new_match_victory_teams_kind`, for the T1 reason: the
    /// old export keeps its exact meaning, and the client falls
    /// back to it when this one is absent (a stale wasm), losing
    /// the size pick exactly the way a stale wasm loses the kind
    /// pick, with netplay's construction-hash check refusing a
    /// mixed pair once a non-default size exists. Tag 0 builds a
    /// sim identical to `new_match_victory_teams_kind`'s: the
    /// size joins the hash only while non-default, so default
    /// streams — the golden included — do not move. The lobby's
    /// map-size picker (MAP-02 second slice) calls this with the
    /// host's pick; Tiny (tag 0) is the default.
    #[wasm_bindgen]
    pub fn new_match_victory_teams_kind_size(
        seed: u32,
        mode_tag: u32,
        time_limit_ticks: u32,
        score_target: i32,
        flags: u32,
        teams: u32,
        kind_tag: u32,
        size_tag: u32,
    ) -> WasmSim {
        let mode = MatchMode::from_tag(mode_tag as u8).unwrap_or(MatchMode::Sandbox);
        let victory = victory_from_flags(time_limit_ticks, score_target, flags);
        let kind = MapKind::from_tag(kind_tag as u8).unwrap_or(MapKind::Arabia);
        let size = MapSize::from_tag(size_tag as u8).unwrap_or(MapSize::Tiny);
        WasmSim {
            inner: Sim::with_settings_teams_kind_size(
                seed as u64, mode, victory, teams_from_packed(teams), kind, size,
            ),
        }
    }

    /// The map size tag this match runs under (MAP-02):
    /// 0 = Tiny (120×120), 1 = Small (144×144),
    /// 2 = Medium (168×168), 3 = Large (200×200),
    /// 4 = Huge (240×240).
    pub fn map_size_tag(&self) -> u32 {
        self.inner.map_size().tag() as u32
    }

    /// VIC-03's countdown holder for the client's readout: the
    /// owner byte of the player whose all-relics countdown is
    /// running (0 = first player, 2 = opponent), or -1 while no
    /// countdown runs (setting off, no complete hold, Sandbox).
    pub fn relic_countdown_holder(&self) -> i32 {
        match self.inner.relic_countdown() {
            Some((holder, _)) => holder as i32,
            None => -1,
        }
    }

    /// VIC-03's countdown clock for the client's readout: ticks
    /// left until the holder's relic victory while a countdown
    /// runs (0 at expiry, when `match_state` has decided), or 0
    /// while no countdown runs — read it together with
    /// `relic_countdown_holder`.
    pub fn relic_countdown_ticks_left(&self) -> u32 {
        match self.inner.relic_countdown() {
            Some((_, left)) => left as u32,
            None => 0,
        }
    }

    /// VIC-02's countdown holder for the client's readout: the
    /// owner byte of the player whose completed Wonder's
    /// countdown is running (0 = first player, 2 = opponent), or
    /// -1 while no countdown runs (setting off, no completed
    /// Wonder standing, Sandbox). Mirrors the VIC-03 pair above.
    pub fn wonder_countdown_holder(&self) -> i32 {
        match self.inner.wonder_countdown() {
            Some((holder, _)) => holder as i32,
            None => -1,
        }
    }

    /// VIC-02's countdown clock for the client's readout: ticks
    /// left until the holder's wonder victory while a countdown
    /// runs (0 at expiry, when `match_state` has decided), or 0
    /// while no countdown runs — read it together with
    /// `wonder_countdown_holder`.
    pub fn wonder_countdown_ticks_left(&self) -> u32 {
        match self.inner.wonder_countdown() {
            Some((_, left)) => left as u32,
            None => 0,
        }
    }

    /// Package I's Monument holder for the client's readout: the
    /// owner byte of the player currently holding the Monument
    /// (0 = first player, 2 = opponent), the Gaia tag while it
    /// stands wild, or -1 while no Monument exists (setting off,
    /// Sandbox). Landing addition, mirroring the VIC-03 pair
    /// above — the builder tree shipped the sim accessors only.
    pub fn koth_owner(&self) -> i32 {
        match self.inner.monument_owner() {
            Some(owner) => owner as i32,
            None => -1,
        }
    }

    /// Package I's KotH clock for the client's readout: ticks
    /// left on the Monument countdown (the full countdown while
    /// nobody holds it; it only runs while a player holds).
    pub fn koth_ticks_left(&self) -> u32 {
        self.inner.koth_ticks_left() as u32
    }

    /// The match mode this sim was created with (M5): 0 sandbox,
    /// 1 AI Easy, 2 AI Normal.
    pub fn mode(&self) -> u32 {
        self.inner.mode().tag() as u32
    }

    /// The match outcome (M5, Conquest): 0 ongoing, 1 victory,
    /// 2 defeat — from the human player's seat. Always 0 in
    /// Sandbox. The client polls this; the sim keeps ticking
    /// harmlessly after a decision.
    pub fn match_state(&self) -> u32 {
        self.inner.match_state().tag() as u32
    }

    /// Resign the match for a player seat (VIC-11): the seat's
    /// owner byte (0 = first player, 2 = opponent). The command
    /// is queued like every other and applies at the next tick
    /// boundary — the seat's units are swept to the death path
    /// with no score credit, and their buildings remain standing
    /// inert. Returns whether the order *would* be accepted
    /// against the current state (a UI affordance; the sim
    /// re-validates when the command is applied).
    pub fn push_resign(&mut self, owner: u32) -> bool {
        let ok = self.inner.can_resign(owner as u8);
        if ok {
            self.inner.push_command(Command::Resign {
                player: owner as u8,
            });
        }
        ok
    }

    /// Whether a player seat has resigned (VIC-11).
    pub fn resigned_for(&self, owner: u32) -> bool {
        self.inner.is_resigned(owner as u8)
    }

    /// The diplomacy stance one seat holds toward another
    /// (Teams T3a, NET-11): 0 = Ally, 1 = Neutral, 2 = Enemy —
    /// the directed table's cell for (viewer, other), so the
    /// diplomacy panel can paint both my row and the incoming
    /// row (DE shows others' stance towards you). -1 for a
    /// non-player seat. (This is the diplomacy table, NOT
    /// CMB-09's per-unit stance.)
    pub fn stance_for(&self, viewer: u32, other: u32) -> i32 {
        match self.inner.stance_for(viewer as u8, other as u8) {
            Some(tag) => tag as i32,
            None => -1,
        }
    }

    /// Set a diplomacy stance (Teams T3a, NET-11): the sender
    /// seat (`player`, an owner byte — in lockstep this is the
    /// bundle's owner, supplied by the transport exactly like
    /// `push_tribute`'s sender) sets its own row toward
    /// `target` to `stance` (0 Ally / 1 Neutral / 2 Enemy).
    /// Queued like every command and re-validated at apply
    /// time; refused whole while teams are locked. Returns
    /// whether the order *would* be accepted now (the
    /// `push_resign` affordance discipline). Named
    /// `push_set_diplomacy`, not the plan's `push_set_stance`:
    /// that export is CMB-09's per-unit stance in this tree.
    pub fn push_set_diplomacy(&mut self, player: u32, target: u32, stance: u32) -> bool {
        let ok = self
            .inner
            .can_set_diplomacy(player as u8, target as u8, stance as u8);
        if ok {
            self.inner.push_command(Command::SetDiplomacy {
                player: player as u8,
                target: target as u8,
                stance: stance as u8,
            });
        }
        ok
    }

    /// Advance exactly one 60 Hz tick. Returns the per-tick state hash
    /// as a 16-character hex string.
    pub fn tick(&mut self) -> String {
        let hash = self.inner.tick();
        format!("{:016x}", hash)
    }

    /// Ticks elapsed. Returned as u32 (wraps after ~2.26 years at 60 Hz —
    /// fine for the prototype; widen if a match ever needs more).
    pub fn tick_count(&self) -> u32 {
        self.inner.tick_count() as u32
    }

    /// Placeholder command input.
    pub fn push_noop(&mut self) {
        self.inner.push_command(Command::Noop);
    }

    /// Order one entity to move to a world point.
    ///
    /// Floats are accepted ONLY here at the JS boundary and converted to
    /// fixed-point immediately — they never enter the sim.
    pub fn push_move(&mut self, entity: u32, x: f64, y: f64) {
        self.inner.push_command(Command::Move {
            entity,
            x: I16F16::from_num(x),
            y: I16F16::from_num(y),
        });
    }

    /// Order one entity to move to a world point IN FORMATION
    /// (MOV-07): `formation` is the FormationKind tag (0 line,
    /// 1 box, 2 staggered, 3 flank). Issued for every member of
    /// the group in one batch, the orders form a formation
    /// group in the sim, which assigns destination slots by
    /// class layer at order time. An unknown tag drops the
    /// order (the client validates 0..=3 before it sends).
    /// Like `push_move`, acceptance is the sim's business when
    /// the command applies.
    pub fn push_formation_move(&mut self, entity: u32, x: f64, y: f64, formation: u8) {
        let Some(formation) = FormationKind::from_tag(formation) else {
            return;
        };
        self.inner.push_command(Command::FormationMove {
            entity,
            x: I16F16::from_num(x),
            y: I16F16::from_num(y),
            formation,
        });
    }

    /// Whether the entity could accept a formation move right
    /// now (MOV-07): the move family's orderable rule. The
    /// client's formation path reads the sim's answer through
    /// the queued form's acceptance; this getter exists for
    /// tests and tooling.
    pub fn entity_can_formation_move(&self, entity: u32) -> bool {
        self.inner.can_formation_move(entity)
    }

    /// Order a villager to work a resource node (gather → haul → deposit
    /// → repeat). Ids only — no floats cross this boundary here.
    pub fn push_gather(&mut self, entity: u32, node: u32) {
        self.inner.push_command(Command::Gather { entity, node });
    }

    /// Enqueue a villager at the Town Center (50 food, deducted when the
    /// command is applied next tick). Returns whether the order *would*
    /// be accepted against the current state — a UI affordance; the sim
    /// re-validates when the command is applied.
    pub fn push_train_villager(&mut self) -> bool {
        let ok = self.inner.can_train_villager();
        if ok {
            self.inner.push_command(Command::TrainVillager);
        }
        ok
    }

    /// Order a unit to attack a target entity (M3): chase and strike
    /// until the target dies or a new order lands. Returns whether
    /// the order *would* be accepted against the current state (the
    /// sim re-validates when the command is applied).
    pub fn push_attack(&mut self, entity: u32, target: u32) -> bool {
        let ok = self.inner.can_attack(entity, target);
        if ok {
            self.inner.push_command(Command::Attack { entity, target });
        }
        ok
    }

    /// Order a unit to attack a placed building (M5): chase its
    /// footprint and strike until it is destroyed or a new order
    /// lands. Only another player's building is a valid target.
    /// Returns whether the order *would* be accepted.
    pub fn push_attack_building(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_attack_building(entity, building);
        if ok {
            self.inner
                .push_command(Command::AttackBuilding { entity, building });
        }
        ok
    }

    /// Order a villager to repair one of its own player's placed
    /// buildings (BLD-07): travel to the building's ring and
    /// restore its HP at the documented flat rate (750 HP/min for
    /// the first repairer, +375 per additional), charged as a wood
    /// drip totaling 50% of the build cost over a full repair.
    /// Only complete, damaged buildings of the villager's own
    /// player are valid targets. Returns whether the order *would*
    /// be accepted against the current state (the sim re-validates
    /// when the command is applied).
    pub fn push_repair(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_repair(entity, building);
        if ok {
            self.inner
                .push_command(Command::Repair { entity, building });
        }
        ok
    }

    /// Order a villager to repair one of its own player's Town
    /// Centers (Package J, BLD-07's TC slice): travel to the Town
    /// Center's ring and restore the ENTITY's HP at the same flat
    /// rate as buildings, charged as a wood drip totaling exactly
    /// 550 wood (and no stone) over a full repair — the documented
    /// TC exception. Only living, damaged Town Centers of the
    /// villager's own player are valid targets. Returns whether
    /// the order *would* be accepted against the current state.
    pub fn push_repair_tc(&mut self, entity: u32, tc: u32) -> bool {
        let ok = self.inner.can_repair_tc(entity, tc);
        if ok {
            self.inner.push_command(Command::RepairTc { entity, tc });
        }
        ok
    }

    /// Order a unit to garrison in an own placed defensive
    /// building (Castle P3b, GAR-01/SEL-11): it walks there and
    /// enters on arrival. Returns whether the order *would* be
    /// accepted against the current state.
    pub fn push_garrison_building(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_garrison_building(entity, building);
        if ok {
            self.inner
                .push_command(Command::GarrisonBuilding { entity, building });
        }
        ok
    }

    /// Order a unit to garrison in an own Town Center (Castle P3b,
    /// GAR-01/SEL-11). See `push_garrison_building`.
    pub fn push_garrison_tc(&mut self, entity: u32, tc: u32) -> bool {
        let ok = self.inner.can_garrison_tc(entity, tc);
        if ok {
            self.inner.push_command(Command::GarrisonTc { entity, tc });
        }
        ok
    }

    /// Voluntarily ungarrison a placed building (Castle P3b,
    /// GAR-03): every unit inside is placed at the exit point,
    /// idle. Returns whether anyone was inside.
    pub fn push_ungarrison_building(&mut self, building: u32) -> bool {
        let ok = self.inner.garrison_count_building(building) > 0;
        if ok {
            self.inner
                .push_command(Command::UngarrisonBuilding { building });
        }
        ok
    }

    /// Voluntarily ungarrison a Town Center (Castle P3b, GAR-03).
    pub fn push_ungarrison_tc(&mut self, tc: u32) -> bool {
        let ok = self.inner.garrison_count_tc(tc) > 0;
        if ok {
            self.inner.push_command(Command::UngarrisonTc { tc });
        }
        ok
    }

    /// Order a unit to garrison inside an own Battering Ram
    /// (Castle P4a, GAR-10/SEL-11): it walks to the Ram's current
    /// position and enters on arrival. Returns whether the order
    /// *would* be accepted against the current state.
    pub fn push_garrison_unit(&mut self, entity: u32, host: u32) -> bool {
        let ok = self.inner.can_garrison_unit(entity, host);
        if ok {
            self.inner
                .push_command(Command::GarrisonUnit { entity, host });
        }
        ok
    }

    /// Voluntarily ungarrison a Battering Ram (Castle P4a,
    /// GAR-10): every passenger steps out at the ring around the
    /// Ram's current position, idle. Returns whether anyone was
    /// inside.
    pub fn push_ungarrison_unit(&mut self, host: u32) -> bool {
        let ok = self.inner.garrison_count_unit(host) > 0;
        if ok {
            self.inner.push_command(Command::UngarrisonUnit { host });
        }
        ok
    }

    /// Ring a Town Center's Town Bell (Castle P3b, GAR-07): the
    /// first ring shelters nearby villagers; the second sends them
    /// back to their snapshotted work. Returns whether the TC can
    /// ring.
    pub fn push_town_bell(&mut self, tc: u32) -> bool {
        let ok = self.inner.can_town_bell(tc);
        if ok {
            self.inner.push_command(Command::TownBell { tc });
        }
        ok
    }

    /// Entities garrisoned in a placed building (GAR-01).
    pub fn building_garrison_count(&self, building: u32) -> u32 {
        self.inner.garrison_count_building(building)
    }

    /// A placed building's current total arrows per volley (GAR-05).
    pub fn building_garrison_arrows(&self, building: u32) -> u32 {
        self.inner.garrison_arrows_building(building)
    }

    /// Entities garrisoned in a Town Center (GAR-01).
    pub fn tc_garrison_count(&self, tc: u32) -> u32 {
        self.inner.garrison_count_tc(tc)
    }

    /// Entities garrisoned in a Battering Ram (Castle P4a,
    /// GAR-10).
    pub fn unit_garrison_count(&self, host: u32) -> u32 {
        self.inner.garrison_count_unit(host)
    }

    /// A Town Center's current arrow total (GAR-05/06).
    pub fn tc_garrison_arrows(&self, tc: u32) -> u32 {
        self.inner.garrison_arrows_tc(tc)
    }

    /// Whether a Town Center's bell is currently rung (GAR-07).
    pub fn tc_bell_active(&self, tc: u32) -> bool {
        self.inner.tc_bell_active(tc)
    }

    /// Per-entity containment flags (GAR-02, generalized in
    /// Water W4): 1 while the entity is garrisoned inside a
    /// building or Town Center OR aboard a Transport Ship (the
    /// renderer hides those entities — they are out of the
    /// field, GAR-09's cargo included).
    pub fn entity_garrisoned(&self) -> Vec<u8> {
        self.inner
            .entities()
            .iter()
            .map(|e| u8::from(e.is_contained()))
            .collect()
    }

    /// Enqueue a Militia at a completed Barracks (M3). Returns
    /// whether the order *would* be accepted (queue room + funds);
    /// the cost is deducted when the command is applied next tick.
    pub fn push_train_militia(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Militia)
    }

    /// Enqueue an Archer at a completed Archery Range (M6 — the
    /// Range is the Archer's home since M6; in M3 the Barracks
    /// trained them by brief). See `push_train_militia`.
    pub fn push_train_archer(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Archer)
    }

    /// Enqueue a Scout Cavalry at a completed Stable (M6). See
    /// `push_train_militia`.
    pub fn push_train_scout(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::ScoutCavalry)
    }

    /// Enqueue a Spearman at a completed Barracks (Feudal Age —
    /// `can_train_at` carries the unit-level age gate). See
    /// `push_train_militia`.
    pub fn push_train_spearman(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Spearman)
    }

    /// Enqueue a Skirmisher at a completed Archery Range. See
    /// `push_train_militia`.
    pub fn push_train_skirmisher(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Skirmisher)
    }

    /// Enqueue a Knight at a completed Stable (Castle P2 —
    /// `can_train_at` carries the Castle Age gate). See
    /// `push_train_militia`.
    pub fn push_train_knight(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Knight)
    }

    /// Enqueue a Cavalry Archer at a completed Archery Range
    /// (Castle P2). See `push_train_militia`.
    pub fn push_train_cavalry_archer(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::CavalryArcher)
    }

    /// Enqueue a Petard at a completed Castle (Castle P3a — the
    /// Castle is the Petard's only home; `can_train_at` carries
    /// the Castle Age gate). See `push_train_militia`.
    pub fn push_train_petard(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Petard)
    }

    /// Enqueue a Battering Ram at a completed Siege Workshop
    /// (Castle P4a — the workshop is the Ram's only home;
    /// `can_train_at` carries the Castle Age gate). See
    /// `push_train_militia`.
    pub fn push_train_battering_ram(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::BatteringRam)
    }

    /// Enqueue a Mangonel at a completed Siege Workshop
    /// (Castle P4b — the workshop is the Mangonel's only home;
    /// `can_train_at` carries the Castle Age gate). See
    /// `push_train_militia`.
    pub fn push_train_mangonel(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Mangonel)
    }

    /// Enqueue a Scorpion at a completed Siege Workshop
    /// (Castle P4c — the workshop is the Scorpion's only home;
    /// `can_train_at` carries the Castle Age gate). See
    /// `push_train_militia`.
    pub fn push_train_scorpion(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Scorpion)
    }

    /// Enqueue a Monk at a completed Monastery (Castle P5a,
    /// MNK-01 — the Monastery is the Monk's only home;
    /// `can_train_at` carries the Castle Age gate). See
    /// `push_train_militia`.
    pub fn push_train_monk(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Monk)
    }

    /// Enqueue a Fishing Ship at a completed Dock (Water W2
    /// client slice, ECO-15 — the Dock is the Fishing Ship's only
    /// home; 75 wood, 40 s, Dark Age — the row lives in
    /// `units::FISHING_SHIP` and `BuildingKind::trains`). The
    /// Dock's two researches (Fishing Lines 45, Gillnets 46) need
    /// no dedicated export: they ride the generic
    /// `push_research_at` by tech tag, exactly like every other
    /// placed-building research. See `push_train_militia`.
    pub fn push_train_fishing_ship(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::FishingShip)
    }

    /// Train a Galley at a Dock (Water W3a, CLS-07). See
    /// `push_train_militia`.
    pub fn push_train_galley(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Galley)
    }

    /// Train a Fire Galley at a Dock (Water W3a, CLS-07). See
    /// `push_train_militia`.
    pub fn push_train_fire_galley(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::FireGalley)
    }

    /// Train a Demolition Raft at a Dock (Water W3a, CLS-07).
    /// See `push_train_militia`.
    pub fn push_train_demolition_raft(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::DemolitionRaft)
    }

    /// Train a Hulk at a Dock (Water W3a, CLS-07). See
    /// `push_train_militia`.
    pub fn push_train_hulk(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::Hulk)
    }

    /// Train a Transport Ship at a Dock (Water W4, GAR-09). See
    /// `push_train_militia`.
    pub fn push_train_transport_ship(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::TransportShip)
    }

    /// Order a land unit to load onto an own Transport Ship
    /// (Water W4, GAR-09): it walks to the shoreline beside the
    /// ship and boards on arrival. Returns whether the order
    /// *would* be accepted against the current state.
    pub fn push_load_transport(&mut self, entity: u32, ship: u32) -> bool {
        let ok = self.inner.can_load_transport(entity, ship);
        if ok {
            self.inner
                .push_command(Command::LoadTransport { entity, ship });
        }
        ok
    }

    /// Order a Transport Ship to unload at a shoreline (Water
    /// W4, GAR-09): the ship sails to the nearest shore if it is
    /// not beside one, then discharges its whole cargo there.
    /// Returns whether anyone is aboard.
    pub fn push_unload_transport(&mut self, ship: u32) -> bool {
        let ok = self.inner.transport_cargo_count(ship) > 0;
        if ok {
            self.inner.push_command(Command::UnloadTransport { ship });
        }
        ok
    }

    /// The number of units aboard a Transport Ship (Water W4,
    /// GAR-09) — the transport panel's cargo count.
    pub fn transport_cargo_count(&self, ship: u32) -> u32 {
        self.inner.transport_cargo_count(ship)
    }

    /// Train a Trade Cog at a Dock (Water W5, TRD-05). The
    /// Cog's trade tasking needs no dedicated export: it rides
    /// the generic `push_trade` by entity/building id, exactly
    /// like the Trade Cart's — one command, two depot kinds.
    /// The University ship pair (Careening 48, Clinker
    /// Construction 49) likewise rides `push_research_at`.
    /// See `push_train_militia`.
    pub fn push_train_trade_cog(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::TradeCog)
    }

    /// Order a Monk to heal an allied unit (Castle P5a, MNK-10):
    /// the monk walks into heal range and restores 150 HP/min
    /// until the target is whole. Returns whether the order
    /// *would* be accepted against the current state (the sim
    /// re-validates when the command is applied).
    pub fn push_heal(&mut self, entity: u32, target: u32) -> bool {
        let ok = self.inner.can_heal(entity, target);
        if ok {
            self.inner.push_command(Command::Heal { entity, target });
        }
        ok
    }

    /// Order a Monk to convert an enemy unit (Castle P5b,
    /// MNK-03): the monk walks into range 9 and works the CI
    /// model. Returns whether the order *would* be accepted
    /// (eligible target, MNK-08, at full faith, MNK-02); the sim
    /// re-validates when the command is applied.
    pub fn push_convert(&mut self, entity: u32, target: u32) -> bool {
        let ok = self.inner.can_convert(entity, target);
        if ok {
            self.inner.push_command(Command::Convert { entity, target });
        }
        ok
    }

    /// Whether `target` is conversion-eligible for the monk
    /// `entity` (Castle P5b, MNK-08 — eligibility only, no faith
    /// gate): the client's cursor feedback read.
    pub fn can_convert_target(&self, entity: u32, target: u32) -> bool {
        self.inner.can_convert_target(entity, target)
    }

    /// Order a Monk to convert an enemy building (Castle P5c,
    /// MNK-04): the monk walks adjacent to the footprint and
    /// works the building CI row. Returns whether the order
    /// *would* be accepted (Redemption + eligible building,
    /// MNK-08, at full faith, MNK-02); the sim re-validates when
    /// the command is applied.
    pub fn push_convert_building(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_convert_building(entity, building);
        if ok {
            self.inner
                .push_command(Command::ConvertBuilding { entity, building });
        }
        ok
    }

    /// Whether `building` is conversion-eligible for the monk
    /// `entity` (Castle P5c, MNK-08 — eligibility only, no faith
    /// gate): the client's cursor feedback read.
    pub fn can_convert_building_target(&self, entity: u32, building: u32) -> bool {
        self.inner.can_convert_building_target(entity, building)
    }

    /// A Monk's faith as a whole percent 0..100 (Castle P5b,
    /// MNK-02): the selection-line read.
    pub fn monk_faith(&self, entity: u32) -> i32 {
        self.inner.monk_faith(entity)
    }

    /// Order a Monk to pick up a relic (Castle P5d, MNK-09):
    /// from the ground, or out of an own Monastery (the
    /// retrieve order). Returns whether the order *would* be
    /// accepted; the sim re-validates when the command is
    /// applied.
    pub fn push_pickup_relic(&mut self, entity: u32, relic: u32) -> bool {
        let ok = self.inner.can_pickup_relic(entity, relic);
        if ok {
            self.inner
                .push_command(Command::PickupRelic { entity, relic });
        }
        ok
    }

    /// Order a carrying Monk to deposit its relic in an own
    /// Monastery (Castle P5d, MNK-09/ECO-16). Same acceptance
    /// contract as `push_pickup_relic`.
    pub fn push_deposit_relic(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_deposit_relic(entity, building);
        if ok {
            self.inner
                .push_command(Command::DepositRelic { entity, building });
        }
        ok
    }

    /// The relic a monk is carrying, as an entity id, or -1
    /// (Castle P5d, MNK-09): the client's "show it being
    /// carried" read — the selection line, the draw pass's
    /// carried prop, and the conversion cursor's refusal mirror
    /// (a carrying monk's convert orders are refused sim-side;
    /// the client greys them on this read).
    pub fn carrying_relic(&self, entity: u32) -> i32 {
        self.inner
            .carrying_relic(entity)
            .map(|r| r as i32)
            .unwrap_or(-1)
    }

    /// How many relics a Monastery holds (Castle P5d, MNK-09):
    /// the building panel's count.
    pub fn monastery_relic_count(&self, building: u32) -> u32 {
        self.inner.monastery_relic_count(building)
    }

    /// Enqueue a Trade Cart at a completed Market (Package D,
    /// TRD-05 — the Market is the cart's only home; `can_train_at`
    /// carries the Feudal Age gate). See `push_train_militia`.
    pub fn push_train_trade_cart(&mut self, building: u32) -> bool {
        self.push_train_at(building, EntityKind::TradeCart)
    }

    /// Task a Trade Cart to a foreign Market (Package D, TRD-05):
    /// the cart runs the empty/loaded round trip until re-tasked,
    /// stopped or killed, crediting its owner the TRD-06 gold on
    /// each arrival home. Returns whether the order *would* be
    /// accepted (a living player Trade Cart; a completed Market of
    /// another player — TRD-07); the sim re-validates when the
    /// command applies next tick.
    pub fn push_trade(&mut self, entity: u32, building: u32) -> bool {
        let ok = self.inner.can_trade(entity, building);
        if ok {
            self.inner.push_command(Command::Trade { entity, building });
        }
        ok
    }

    fn push_train_at(&mut self, building: u32, kind: EntityKind) -> bool {
        let ok = self.inner.can_train_at(building, kind);
        if ok {
            self.inner.push_command(Command::TrainAt { building, kind });
        }
        ok
    }

    /// Why training `kind_tag` (3 militia, 4 archer, 2 scout) at
    /// `building` cannot currently proceed: same tags as
    /// `train_block_reason` (0 ok, 1 cannot afford, 2 queue full /
    /// not trainable here, 3 housed). UI affordance only.
    pub fn building_train_block(&self, building: u32, kind_tag: u32) -> u32 {
        match EntityKind::from_tag(kind_tag as u8) {
            Some(kind) => self.inner.train_at_block(building, kind).tag() as u32,
            None => 2,
        }
    }

    // --- M6: research ---------------------------------------------
    // Research rides the same enqueue pattern as training: the
    // cost is charged when the command applies, the item occupies
    // its host's shared queue (TEC-03/05).

    /// Enqueue Loom at the Town Center (50 gold, 25 s). Returns
    /// whether the order *would* be accepted against current state.
    pub fn push_research_loom(&mut self) -> bool {
        self.push_research_tc(TechId::Loom)
    }

    /// Enqueue the Feudal Age advancement at the Town Center
    /// (500 food, 130 s; needs 2 completed Dark-Age buildings).
    pub fn push_research_feudal(&mut self) -> bool {
        self.push_research_tc(TechId::FeudalAge)
    }

    /// Enqueue Wheelbarrow at the Town Center (175 food, 50 wood,
    /// 75 s; Feudal Age — ECO-03).
    pub fn push_research_wheelbarrow(&mut self) -> bool {
        self.push_research_tc(TechId::Wheelbarrow)
    }

    /// Enqueue the Castle Age advancement at the Town Center
    /// (800 food, 200 gold, 160 s; needs 2 completed Feudal-Age
    /// buildings — TEC-01 Castle rung).
    pub fn push_research_castle_age(&mut self) -> bool {
        self.push_research_tc(TechId::CastleAge)
    }

    /// Enqueue the Imperial Age advancement at the Town Center
    /// (1000 food, 800 gold, 190 s; needs a Castle or two
    /// completed Castle-Age buildings — TEC-01 Imperial rung).
    pub fn push_research_imperial_age(&mut self) -> bool {
        self.push_research_tc(TechId::ImperialAge)
    }

    /// Enqueue Hand Cart at the Town Center (300 food, 200 wood,
    /// 55 s; Castle Age, requires Wheelbarrow — ECO-03).
    pub fn push_research_hand_cart(&mut self) -> bool {
        self.push_research_tc(TechId::HandCart)
    }

    fn push_research_tc(&mut self, tech: TechId) -> bool {
        let ok = self.inner.can_research_tc(tech);
        if ok {
            self.inner.push_command(Command::ResearchTc { tech });
        }
        ok
    }

    /// Enqueue a technology at a placed building by tech tag
    /// (2 fletching, 3 scale mail, 4 padded archer armor at the
    /// Blacksmith; 5 man-at-arms at the Barracks). Returns whether
    /// the order *would* be accepted.
    pub fn push_research_at(&mut self, building: u32, tech_tag: u32) -> bool {
        let Some(tech) = TechId::from_tag(tech_tag as u8) else {
            return false;
        };
        let ok = self.inner.can_research_at(building, tech);
        if ok {
            self.inner
                .push_command(Command::ResearchAt { building, tech });
        }
        ok
    }

    /// Why research `tech_tag` at the Town Center cannot currently
    /// proceed: 0 ok, 1 cannot afford, 2 queue full / not a Town
    /// Center technology, 3 already researched or queued,
    /// 4 requirements not met. UI affordance only.
    pub fn research_block_tc(&self, tech_tag: u32) -> u32 {
        match TechId::from_tag(tech_tag as u8) {
            Some(tech) => self.inner.research_block_tc(tech).tag() as u32,
            None => 2,
        }
    }

    /// Why research `tech_tag` at `building` cannot currently
    /// proceed: same tags as `research_block_tc`. UI affordance.
    pub fn research_block_at(&self, building: u32, tech_tag: u32) -> u32 {
        match TechId::from_tag(tech_tag as u8) {
            Some(tech) => self.inner.research_block_at(building, tech).tag() as u32,
            None => 2,
        }
    }

    /// The human player's current age (M6): 0 Dark Age, 1 Feudal.
    pub fn age(&self) -> u32 {
        self.inner.age_of(crate::entity::OWNER_PLAYER).tag() as u32
    }

    /// The human player's researched-technology bitmask (M6): bit
    /// per tech tag (`TechId::tag`); the Feudal bit reads set while
    /// the player stands in the Feudal Age. Returned as f64, NOT
    /// u32 (bot-loop, 2026-11-01): tags reached 32 (Sanctity) with
    /// Castle P5a and 34 (Herbal Medicine) with P5e, and the u32
    /// cast silently dropped every bit >= 32 — the Monastery techs
    /// could never read as researched in the client, and the JS
    /// `1 << tag` checks aliased them onto Loom/Feudal/Fletching.
    /// A u64 mask is exact in an f64 (tags stay far below 2^53);
    /// JS readers must test bits arithmetically, not with `<<`.
    pub fn tech_mask(&self) -> f64 {
        self.inner.tech_mask_of(crate::entity::OWNER_PLAYER) as f64
    }

    /// The Town Center's queue as flat entry codes, head first
    /// (M6): unit kinds keep their entity tag; technologies are
    /// `100 + tech tag`. Behind the panel's queue display.
    pub fn tc_queue(&self) -> Vec<u32> {
        self.inner.tc_queue().iter().map(|e| e.code()).collect()
    }

    /// A placed building's queue as flat entry codes (M6) — see
    /// `tc_queue`.
    pub fn building_queue(&self, building: u32) -> Vec<u32> {
        self.inner
            .building_queue(building)
            .iter()
            .map(|e| e.code())
            .collect()
    }

    /// Progress on the Town Center queue's head entry, 0..1 (M6).
    pub fn tc_progress(&self) -> f64 {
        I16F16::from_bits(self.inner.tc_progress_bits()).to_num::<f64>()
    }

    /// Force drop-off (M6, ECO-07): order a loaded villager to haul
    /// its carry to the nearest valid drop-off now, then return to
    /// its previous work on its own. Returns whether the order
    /// *would* be accepted (carrying something, somewhere to go).
    pub fn push_force_deposit(&mut self, entity: u32) -> bool {
        let ok = self.inner.can_force_deposit(entity);
        if ok {
            self.inner.push_command(Command::ForceDeposit { entity });
        }
        ok
    }

    /// Toggle AutoExplore (SEL-17) on a player's Scout Cavalry:
    /// with `enabled` the scout explores its owner's fog frontier
    /// on its own; disabling stops it where it stands. Returns
    /// whether the order *would* be accepted (a living Scout
    /// Cavalry owned by a player — every scout is eligible,
    /// starting and trained alike); the sim re-validates when the
    /// command is applied.
    pub fn push_auto_explore(&mut self, entity: u32, enabled: bool) -> bool {
        let ok = self.inner.can_auto_explore(entity);
        if ok {
            self.inner.push_command(Command::SetAutoExplore { entity, enabled });
        }
        ok
    }

    /// Attack-move (CMB-10): the unit walks to the point,
    /// engaging whatever enters its sight en route, then resumes
    /// and holds at the destination. Returns whether the order
    /// *would* be accepted (a living military unit owned by a
    /// player, with an attack row); the sim re-validates when the
    /// command is applied.
    pub fn push_attack_move(&mut self, entity: u32, x: f64, y: f64) -> bool {
        let ok = self.inner.can_attack_move(entity);
        if ok {
            self.inner.push_command(Command::AttackMove {
                entity,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// Patrol (CMB-11): the unit loops between where it stands and
    /// the point, engaging en route like an attack-move; on a unit
    /// that already patrols, the point is appended to its loop.
    /// Returns whether the order *would* be accepted (same rule as
    /// `push_attack_move`); the sim re-validates at apply time.
    pub fn push_patrol(&mut self, entity: u32, x: f64, y: f64) -> bool {
        let ok = self.inner.can_attack_move(entity);
        if ok {
            self.inner.push_command(Command::Patrol {
                entity,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// Set a military unit's stance (CMB-09) by tag (0 Aggressive,
    /// 1 Defensive, 2 Stand Ground, 3 No Attack). A stance is a
    /// setting, not an order — nothing else about the unit
    /// changes. Returns whether the order *would* be accepted (a
    /// living military unit owned by a player, and a valid tag);
    /// the sim re-validates when the command is applied.
    pub fn push_set_stance(&mut self, entity: u32, stance: u8) -> bool {
        let Some(stance) = Stance::from_tag(stance) else {
            return false;
        };
        let ok = self.inner.can_set_stance(entity);
        if ok {
            self.inner
                .push_command(Command::SetStance { entity, stance });
        }
        ok
    }

    /// Stop a unit's current order immediately (SEL-14): it
    /// stands idle where it is; a villager keeps its carry.
    /// Returns whether the order *would* be accepted (any living,
    /// player-owned, mobile entity); the sim re-validates when
    /// the command is applied.
    pub fn push_stop(&mut self, entity: u32) -> bool {
        let ok = self.inner.can_stop(entity);
        if ok {
            self.inner.push_command(Command::Stop { entity });
        }
        ok
    }

    /// Delete a unit deliberately (SEL-14): any living entity
    /// owned by a player, the Town Center included. It dies this
    /// tick through the ordinary death sweep; an animal leaves
    /// its carcass. Returns whether the order *would* be
    /// accepted; the sim re-validates at apply time.
    pub fn push_delete(&mut self, entity: u32) -> bool {
        let ok = self.inner.can_delete_entity(entity);
        if ok {
            self.inner
                .push_command(Command::DeleteEntity { entity });
        }
        ok
    }

    /// Delete a placed building deliberately (SEL-14): a
    /// foundation is a cancellation and refunds its full wood
    /// cost (BLD-02); a completed building refunds nothing.
    /// Returns whether the order *would* be accepted; the sim
    /// re-validates at apply time.
    pub fn push_delete_building(&mut self, building: u32) -> bool {
        let ok = self.inner.can_delete_building(building);
        if ok {
            self.inner
                .push_command(Command::DeleteBuilding { building });
        }
        ok
    }

    /// Cancel one entry of a Town Center's production queue
    /// (TEC-05), refunding its full cost to the TC's owner.
    /// Returns whether the order *would* be accepted; the sim
    /// re-validates at apply time.
    pub fn push_cancel_queue_tc(&mut self, tc: u32, index: u32) -> bool {
        let ok = self.inner.can_cancel_queue_tc(tc, index);
        if ok {
            self.inner
                .push_command(Command::CancelQueueTc { tc, index });
        }
        ok
    }

    /// Cancel one entry of a placed building's production queue
    /// (TEC-05), refunding its full cost to the building's owner.
    /// Returns whether the order *would* be accepted; the sim
    /// re-validates at apply time.
    pub fn push_cancel_queue_building(&mut self, building: u32, index: u32) -> bool {
        let ok = self.inner.can_cancel_queue_building(building, index);
        if ok {
            self.inner.push_command(Command::CancelQueueBuilding {
                building,
                index,
            });
        }
        ok
    }

    /// Per-entity stance tags in entity-id order (CMB-09:
    /// 0 Aggressive, 1 Defensive, 2 Stand Ground, 3 No Attack) —
    /// the command panel's pressed state for the stance row.
    pub fn entity_stance(&self) -> Vec<u8> {
        self.inner
            .entities()
            .iter()
            .map(|e| e.stance.tag())
            .collect()
    }

    /// Per-entity AutoExplore flags (0/1) in entity-id order — the
    /// command panel's pressed state for the toggle button.
    pub fn entity_auto_explore(&self) -> Vec<u8> {
        self.inner
            .entities()
            .iter()
            .map(|e| u8::from(e.auto_explore))
            .collect()
    }

    /// Per-entity carried-resource tags in entity-id order:
    /// 255 = hands empty; otherwise the `ResourceKind` index
    /// (0 Food, 1 Wood, 2 Gold, 3 Stone). `carry_kind` is `None`
    /// iff the carry is zero, so a tag here means the villager is
    /// hauling that resource right now. Read-only presentation
    /// glue — the renderer hangs the matching visible load on the
    /// hauler and shows empty hands again the moment the deposit
    /// lands, on the sim's own word rather than a client guess.
    pub fn entity_carry(&self) -> Vec<u8> {
        self.inner
            .entities()
            .iter()
            .map(|e| match e.carry_kind {
                Some(kind) => kind.index() as u8,
                None => 255,
            })
            .collect()
    }

    /// Per-entity trade state in entity-id order (Package D,
    /// TRD-05): 0 = not trading, 1 = tasked and travelling empty
    /// (or waiting loaded for a home Market to stand), 2 = loaded
    /// and returning home. Read-only presentation glue — the
    /// renderer draws the gold load on a loaded cart on the sim's
    /// own word, exactly like `entity_carry`.
    pub fn entity_trade(&self) -> Vec<u8> {
        self.inner
            .entities()
            .iter()
            .map(|e| {
                if e.trade_target.is_none() {
                    0
                } else if e.trade_loaded {
                    2
                } else {
                    1
                }
            })
            .collect()
    }

    /// Could AutoExplore (SEL-17) be toggled on this entity right
    /// now — a living Scout Cavalry owned by a player? The client
    /// mirrors its button placement and the G key from this query
    /// (it replaces the old starting-scout id lookup: eligibility
    /// is a per-entity rule now, not a spawn-order identity).
    pub fn entity_can_auto_explore(&self, entity: u32) -> bool {
        self.inner.can_auto_explore(entity)
    }

    /// INF-05: [attack, armor_melee, armor_pierce] for one entity,
    /// from its effective stat row (empty when the id is unknown).
    /// Attack is -1 for kinds with no attack.
    pub fn entity_display_stats(&self, entity: u32) -> Vec<i32> {
        match self.inner.entity_display_stats(entity) {
            Some((a, m, p)) => vec![a, m, p],
            None => Vec::new(),
        }
    }

    /// INF-05: [attack, armor_melee, armor_pierce] for one placed
    /// building, from its effective weapon/armor rows (empty when
    /// the id is unknown). Attack is -1 for unarmed kinds.
    pub fn building_display_stats(&self, building: u32) -> Vec<i32> {
        match self.inner.building_display_stats(building) {
            Some((a, m, p)) => vec![a, m, p],
            None => Vec::new(),
        }
    }

    /// Order a villager to build a House with its 2×2-cell footprint
    /// anchored at the cell containing the world point `(x, y)`. The
    /// 25-wood cost is deducted at placement (next tick). Returns
    /// whether the order *would* be accepted against the current state
    /// (same pattern as `push_train_villager`); the sim re-validates
    /// when the command is applied.
    pub fn push_build_house(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::House, x, y)
    }

    /// Order a villager to build a Farm (60 wood) — see
    /// `push_build_house`.
    pub fn push_build_farm(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Farm, x, y)
    }

    /// Order a villager to build a Barracks (175 wood, 3×3-cell
    /// footprint) — see `push_build_house`.
    pub fn push_build_barracks(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Barracks, x, y)
    }

    /// Order a villager to build a Lumber Camp (100 wood, 2×2 —
    /// M6; the wood drop-off) — see `push_build_house`.
    pub fn push_build_lumber_camp(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::LumberCamp, x, y)
    }

    /// Order a villager to build a Mill (100 wood, 2×2 — M6; the
    /// food drop-off, and the Farm prerequisite) — see
    /// `push_build_house`.
    pub fn push_build_mill(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Mill, x, y)
    }

    /// Order a villager to build a Mining Camp (100 wood, 2×2 —
    /// M6; the gold + stone drop-off) — see `push_build_house`.
    pub fn push_build_mining_camp(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::MiningCamp, x, y)
    }

    /// Order a villager to build an Archery Range (175 wood, 3×3 —
    /// M6; Feudal Age, requires a Barracks) — see
    /// `push_build_house`.
    pub fn push_build_archery_range(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::ArcheryRange, x, y)
    }

    /// Order a villager to build a Stable (175 wood, 3×3 — M6;
    /// Feudal Age, requires a Barracks) — see `push_build_house`.
    pub fn push_build_stable(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Stable, x, y)
    }

    /// Order a villager to build a Blacksmith (150 wood, 3×3 — M6;
    /// Feudal Age; the technology host) — see `push_build_house`.
    pub fn push_build_blacksmith(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Blacksmith, x, y)
    }

    /// Order a villager to build one Palisade Wall segment
    /// (3 wood, 1×1 — BLD-13) — see `push_build_house`. A dragged
    /// line of segments goes through `push_build_wall_line`.
    pub fn push_build_palisade_wall(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::PalisadeWall, x, y)
    }

    /// Order a villager to build one Stone Wall segment
    /// (5 stone, 1×1, Feudal Age — BLD-20) — see
    /// `push_build_house`. A dragged line of segments goes
    /// through `push_build_stone_wall_line`.
    pub fn push_build_stone_wall(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::StoneWall, x, y)
    }

    /// Order a villager to raise a dragged line of Palisade Wall
    /// segments (BLD-13) from the cell containing `(x0, y0)` to
    /// the cell containing `(x1, y1)`: the sim expands the line
    /// deterministically, validates and charges each segment
    /// (3 wood) individually — obstructed cells and segments past
    /// the stockpile are skipped — and walks the villager along
    /// the line building segment after segment. Returns whether
    /// at least one segment would take effect; the sim
    /// re-validates when the command is applied.
    pub fn push_build_wall_line(
        &mut self,
        entity: u32,
        x0: f64,
        y0: f64,
        x1: f64,
        y1: f64,
    ) -> bool {
        let (fx0, fy0) = (I16F16::from_num(x0), I16F16::from_num(y0));
        let (fx1, fy1) = (I16F16::from_num(x1), I16F16::from_num(y1));
        let ok = self
            .inner
            .can_build_line(entity, BuildingKind::PalisadeWall, fx0, fy0, fx1, fy1);
        if ok {
            self.inner.push_command(Command::BuildLine {
                entity,
                kind: BuildingKind::PalisadeWall,
                x0: fx0,
                y0: fy0,
                x1: fx1,
                y1: fy1,
            });
        }
        ok
    }

    /// Order a villager to raise a dragged line of Stone Wall
    /// segments (BLD-20) from the cell containing `(x0, y0)` to
    /// the cell containing `(x1, y1)`: the same dragged-line
    /// contract as `push_build_wall_line`, with the Stone Wall's
    /// own row — Feudal Age, 5 stone charged per segment,
    /// obstructed cells and segments past the stone stockpile
    /// skipped. Returns whether at least one segment would take
    /// effect; the sim re-validates when the command is applied.
    pub fn push_build_stone_wall_line(
        &mut self,
        entity: u32,
        x0: f64,
        y0: f64,
        x1: f64,
        y1: f64,
    ) -> bool {
        let (fx0, fy0) = (I16F16::from_num(x0), I16F16::from_num(y0));
        let (fx1, fy1) = (I16F16::from_num(x1), I16F16::from_num(y1));
        let ok = self
            .inner
            .can_build_line(entity, BuildingKind::StoneWall, fx0, fy0, fx1, fy1);
        if ok {
            self.inner.push_command(Command::BuildLine {
                entity,
                kind: BuildingKind::StoneWall,
                x0: fx0,
                y0: fy0,
                x1: fx1,
                y1: fy1,
            });
        }
        ok
    }

    /// Order a villager to build an additional Town Center
    /// (275 wood + 100 stone, 4×4 — Castle Age; the foundation
    /// converts into a Town Center entity on completion) — see
    /// `push_build_house`.
    pub fn push_build_town_center(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::TownCenter, x, y)
    }

    /// Order a villager to build a Market (175 wood, 4×4; Feudal
    /// Age, requires a completed Mill — TRD-01) — see
    /// `push_build_house`.
    pub fn push_build_market(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Market, x, y)
    }

    /// Order a villager to build a Castle (650 stone, 4×4;
    /// Castle Age, no building prerequisite — Castle P3a) — see
    /// `push_build_house`.
    pub fn push_build_castle(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Castle, x, y)
    }

    /// Order a villager to build a University (200 wood, 4×4;
    /// Castle Age, no building prerequisite — Castle P3c) — see
    /// `push_build_house`.
    pub fn push_build_university(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::University, x, y)
    }

    /// Order a villager to build a Siege Workshop (200 wood, 4×4;
    /// Castle Age, requires a completed Blacksmith — Castle
    /// P4a) — see `push_build_house`.
    pub fn push_build_siege_workshop(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::SiegeWorkshop, x, y)
    }

    /// Order a villager to build a Palisade Gate (20 wood, 4×1
    /// span — Package J, BLD-13): the point names the span's
    /// anchor cell; the sim resolves the span's orientation
    /// (along-x first) and replaces the villager's own palisade
    /// segments under the span — see `push_build_house`.
    pub fn push_build_palisade_gate(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::PalisadeGate, x, y)
    }

    /// Order a villager to build a Stone Gate (30 stone, 4×1
    /// span, Feudal Age — Package J, BLD-13): the Stone Gate form
    /// of `push_build_palisade_gate`, replacing own stone
    /// segments.
    pub fn push_build_stone_gate(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::StoneGate, x, y)
    }

    /// Order a villager to build a Monastery (175 wood, 3×3;
    /// Castle Age, no prerequisite building — Castle P5a) — see
    /// `push_build_house`.
    pub fn push_build_monastery(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Monastery, x, y)
    }

    /// Order a villager to build a Wonder (1000 wood + 1000
    /// stone + 1000 gold, 5×5; Imperial Age, no prerequisite
    /// building — VIC-02) — see `push_build_house`.
    pub fn push_build_wonder(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Wonder, x, y)
    }

    /// Order a villager to build a Dock (150 wood, 3×3; Dark Age,
    /// no prerequisite building — Water W1, BLD-14): the point
    /// names the footprint's anchor cell, and the sim accepts
    /// only a shoreline straddle (the grid's Dock predicate) —
    /// see `push_build_house`.
    pub fn push_build_dock(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Dock, x, y)
    }

    /// Order a Fishing Ship to build a Fish Trap (100 wood, 1×1
    /// on one water cell; Feudal Age — Water W2b, ECO-15): the
    /// point names the trap's cell, and the sim accepts only a
    /// ship ordering onto water-side, unobstructed ground it
    /// can reach — the game's first non-villager build order;
    /// see `push_build_house`.
    pub fn push_build_fish_trap(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::FishTrap, x, y)
    }

    /// Buy one lot (100) of a commodity at a completed Market
    /// (TRD-01..03): `resource_tag` is the `ResourceKind` tag
    /// (food 1, wood 2, stone 4 — gold is never a commodity).
    /// Returns false (and queues nothing) when the sim would
    /// reject the trade: wrong building, unfinished, or the
    /// owner's gold short of the current buy price.
    pub fn push_market_buy(&mut self, building: u32, resource_tag: u32) -> bool {
        let Some(resource) = ResourceKind::from_tag(resource_tag as u8) else {
            return false;
        };
        if !self.inner.can_market_buy(building, resource) {
            return false;
        }
        self.inner.push_command(Command::MarketBuy { building, resource });
        true
    }

    /// Sell one lot (100) of a commodity at a completed Market
    /// (TRD-01..03) — the mirror of `push_market_buy`; false when
    /// the owner holds less than a full lot.
    pub fn push_market_sell(&mut self, building: u32, resource_tag: u32) -> bool {
        let Some(resource) = ResourceKind::from_tag(resource_tag as u8) else {
            return false;
        };
        if !self.inner.can_market_sell(building, resource) {
            return false;
        }
        self.inner
            .push_command(Command::MarketSell { building, resource });
        true
    }

    /// Tribute resources to another player (Package K, TRD-04):
    /// the sender pays `amount` plus its tribute fee (30%, 20%
    /// with Coinage, 0% with Banking — fee rounded up) and the
    /// recipient receives the full amount. `resource_tag` is the
    /// `ResourceKind` tag (food 1, wood 2, gold 3, stone 4).
    /// Returns false (and queues nothing) when the sim would
    /// reject the tribute: same or unknown seat, nothing sent,
    /// the sender holding under 30 of the resource or short of
    /// amount + fee.
    pub fn push_tribute(
        &mut self,
        sender: u32,
        recipient: u32,
        resource_tag: u32,
        amount: i32,
    ) -> bool {
        let Some(resource) = ResourceKind::from_tag(resource_tag as u8) else {
            return false;
        };
        if !self
            .inner
            .can_tribute(sender as u8, recipient as u8, resource, amount)
        {
            return false;
        }
        self.inner.push_command(Command::Tribute {
            sender: sender as u8,
            recipient: recipient as u8,
            resource,
            amount,
        });
        true
    }

    /// Buy one farm reseed ahead at the named Mill (ECO-14):
    /// 60 wood, paid now, into the Mill owner's paid reseed
    /// queue. Returns false (and queues nothing) when the sim
    /// would reject it: not a completed Mill, or the owner short
    /// of the wood.
    pub fn push_queue_reseed(&mut self, building: u32) -> bool {
        if !self.inner.can_queue_reseed(building) {
            return false;
        }
        self.inner.push_command(Command::QueueReseed { building });
        true
    }

    /// Remove one paid reseed from the queue of the named Mill's
    /// owner, refunding its 60 wood (ECO-14). False when the
    /// queue is empty or the building is not a completed Mill.
    pub fn push_dequeue_reseed(&mut self, building: u32) -> bool {
        if !self.inner.can_dequeue_reseed(building) {
            return false;
        }
        self.inner.push_command(Command::DequeueReseed { building });
        true
    }

    /// Set the auto-reseed toggle of the named Mill's owner
    /// (ECO-14). False when the building is not a completed Mill.
    pub fn push_set_auto_reseed(&mut self, building: u32, on: bool) -> bool {
        if self.inner.is_completed_mill(building) {
            self.inner
                .push_command(Command::SetAutoReseed { building, on });
            true
        } else {
            false
        }
    }

    /// Buy one Fish Trap reseed ahead at the named Dock (Water
    /// W2b, ECO-15): 100 wood, paid now, into the Dock owner's
    /// paid trap-reseed queue. Returns false (and queues
    /// nothing) when the sim would reject it: not a completed
    /// Dock, or the owner short of the wood.
    pub fn push_queue_trap_reseed(&mut self, building: u32) -> bool {
        if !self.inner.can_queue_trap_reseed(building) {
            return false;
        }
        self.inner.push_command(Command::QueueTrapReseed { building });
        true
    }

    /// Remove one paid trap reseed from the queue of the named
    /// Dock's owner, refunding its 100 wood (Water W2b). False
    /// when the queue is empty or the building is not a
    /// completed Dock.
    pub fn push_dequeue_trap_reseed(&mut self, building: u32) -> bool {
        if !self.inner.can_dequeue_trap_reseed(building) {
            return false;
        }
        self.inner
            .push_command(Command::DequeueTrapReseed { building });
        true
    }

    /// Set the auto trap-reseed toggle of the named Dock's
    /// owner (Water W2b). False when the building is not a
    /// completed Dock.
    pub fn push_set_auto_trap_reseed(&mut self, building: u32, on: bool) -> bool {
        if self.inner.is_completed_dock(building) {
            self.inner
                .push_command(Command::SetAutoTrapReseed { building, on });
            true
        } else {
            false
        }
    }

    /// A player's current tribute fee, in percent (TRD-04):
    /// 30 by default, 20 with Coinage, 0 with Banking. Behind the
    /// diplomacy screen's fee line.
    pub fn tribute_fee_pct_for(&self, owner: u32) -> i32 {
        self.inner.tribute_fee_pct_of(owner as u8)
    }

    /// The match's global exchange rates (gold per 100) in
    /// canonical commodity order: [food, wood, stone] (TRD-02).
    pub fn market_rates(&self) -> Vec<i32> {
        self.inner.market_rates().to_vec()
    }

    /// The live trade prices as a flat array in canonical
    /// commodity order, sell then buy per commodity:
    /// [sell_food, buy_food, sell_wood, buy_wood, sell_stone,
    /// buy_stone]. The client displays these verbatim — the fee
    /// math lives only in the sim (TRD-02).
    pub fn market_prices(&self) -> Vec<i32> {
        let mut out = Vec::with_capacity(6);
        for resource in crate::market::COMMODITIES {
            out.push(self.inner.market_sell_price(resource));
            out.push(self.inner.market_buy_price(resource));
        }
        out
    }

    /// BLD-18: the Watch Tower (Feudal, stone-cost, armed).
    pub fn push_build_watch_tower(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::WatchTower, x, y)
    }

    /// BLD-18: the Outpost (Dark Age, line-of-sight only).
    pub fn push_build_outpost(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Outpost, x, y)
    }

    /// BLD-18 completion (2026-11-16): the Guard Tower kind's
    /// direct form. Towers are normally ordered as Watch Towers
    /// and born at the owner's researched tier (the placement
    /// conversion in `Sim::place_building`); the direct form
    /// exists so the kind set's ABI stays complete, on the
    /// Watch Tower's terms.
    pub fn push_build_guard_tower(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::GuardTower, x, y)
    }

    /// BLD-18 completion (2026-11-16): the Keep kind's direct
    /// form, on the Guard Tower's terms.
    pub fn push_build_keep(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build(entity, BuildingKind::Keep, x, y)
    }

    fn push_build(&mut self, entity: u32, kind: BuildingKind, x: f64, y: f64) -> bool {
        let (fx, fy) = (I16F16::from_num(x), I16F16::from_num(y));
        let ok = self.inner.can_build(entity, kind, fx, fy);
        if ok {
            self.inner.push_command(Command::Build {
                entity,
                kind,
                x: fx,
                y: fy,
            });
        }
        ok
    }

    // --- M4: queued orders (SEL-12) --------------------------------
    // The Shift+click forms: the order is appended behind the
    // entity's current one and executes when the entity goes idle.
    // Acceptance mirrors `Sim::can_queue` (light validation — the
    // order re-validates fully when it executes).

    /// Queue a move order behind the entity's current order.
    pub fn push_move_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_queued(
            entity,
            QueuedOrder::Move {
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            },
        )
    }

    /// Queue a formation move behind the entity's current
    /// order (MOV-07 / SEL-12): it executes — and takes its
    /// slot — when the entity goes idle, alongside the group
    /// that executes with it.
    pub fn push_formation_move_queued(
        &mut self,
        entity: u32,
        x: f64,
        y: f64,
        formation: u8,
    ) -> bool {
        let Some(formation) = FormationKind::from_tag(formation) else {
            return false;
        };
        self.push_queued(
            entity,
            QueuedOrder::FormationMove {
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
                formation,
            },
        )
    }

    /// Queue a gather order behind the villager's current order.
    pub fn push_gather_queued(&mut self, entity: u32, node: u32) -> bool {
        self.push_queued(entity, QueuedOrder::Gather { node })
    }

    /// Queue an attack order behind the unit's current order.
    pub fn push_attack_queued(&mut self, entity: u32, target: u32) -> bool {
        self.push_queued(entity, QueuedOrder::Attack { target })
    }

    /// Queue a repair order behind the villager's current order
    /// (BLD-07): the repair starts when the villager goes idle,
    /// and re-validates fully at execution — see `push_repair`.
    pub fn push_repair_queued(&mut self, entity: u32, building: u32) -> bool {
        self.push_queued(entity, QueuedOrder::Repair { building })
    }

    /// Queue a Town Center repair order behind the villager's
    /// current order (Package J, BLD-07): the repair starts when
    /// the villager goes idle, and re-validates fully at
    /// execution — see `push_repair_tc`.
    pub fn push_repair_tc_queued(&mut self, entity: u32, tc: u32) -> bool {
        self.push_queued(entity, QueuedOrder::RepairTc { tc })
    }

    /// Queue an attack-move behind the unit's current order
    /// (CMB-10): it executes when the unit goes idle.
    pub fn push_attack_move_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_queued(
            entity,
            QueuedOrder::AttackMove {
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            },
        )
    }

    /// Attack ground (CMB-16, Castle P4b): the blast weapon
    /// walks until the point is inside its firing band and
    /// bombards it on its reload until re-tasked. Returns
    /// whether the order *would* be accepted (a living player
    /// unit carrying a blast weapon); the sim re-validates
    /// when the command is applied.
    pub fn push_attack_ground(&mut self, entity: u32, x: f64, y: f64) -> bool {
        let ok = self.inner.can_attack_ground(entity);
        if ok {
            self.inner.push_command(Command::AttackGround {
                entity,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// Queue an attack-ground order behind the unit's current
    /// order (CMB-16 / SEL-12).
    pub fn push_attack_ground_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_queued(
            entity,
            QueuedOrder::AttackGround {
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            },
        )
    }

    /// Whether the entity could accept an Attack Ground order
    /// right now (CMB-16): a living player unit with a blast
    /// weapon. The client's Attack Ground button/cursor reads
    /// this; the sim re-validates on the command itself.
    pub fn entity_can_attack_ground(&self, entity: u32) -> bool {
        self.inner.can_attack_ground(entity)
    }

    /// Queue a patrol order behind the unit's current order
    /// (CMB-11). On a unit that already patrols, the point appends
    /// to its loop immediately instead (see `Sim::issue_queue`).
    pub fn push_patrol_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_queued(
            entity,
            QueuedOrder::Patrol {
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            },
        )
    }

    /// Queue a House build behind the villager's current order. The
    /// wood is charged when the order *executes*, not when queued —
    /// see `Sim::can_queue`.
    pub fn push_build_house_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::House, x, y)
    }

    /// Queue a Farm build — see `push_build_house_queued`.
    pub fn push_build_farm_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Farm, x, y)
    }

    /// Queue a Barracks build — see `push_build_house_queued`.
    pub fn push_build_barracks_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Barracks, x, y)
    }

    /// Queue a Lumber Camp build (M6) — see `push_build_house_queued`.
    pub fn push_build_lumber_camp_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::LumberCamp, x, y)
    }

    /// Queue a Mill build (M6) — see `push_build_house_queued`.
    pub fn push_build_mill_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Mill, x, y)
    }

    /// Queue a Mining Camp build (M6) — see `push_build_house_queued`.
    pub fn push_build_mining_camp_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::MiningCamp, x, y)
    }

    /// Queue an Archery Range build (M6) — see `push_build_house_queued`.
    pub fn push_build_archery_range_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::ArcheryRange, x, y)
    }

    /// Queue a Stable build (M6) — see `push_build_house_queued`.
    pub fn push_build_stable_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Stable, x, y)
    }

    /// Queue a Blacksmith build (M6) — see `push_build_house_queued`.
    pub fn push_build_blacksmith_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Blacksmith, x, y)
    }

    /// Queue a single Palisade Wall segment (BLD-13) — see
    /// `push_build_house_queued`.
    pub fn push_build_palisade_wall_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::PalisadeWall, x, y)
    }

    /// Queue a single Stone Wall segment (BLD-20) — see
    /// `push_build_house_queued`.
    pub fn push_build_stone_wall_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::StoneWall, x, y)
    }

    /// Queue a Town Center build (Castle Age) — see
    /// `push_build_house_queued`.
    pub fn push_build_town_center_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::TownCenter, x, y)
    }

    /// Queue a Castle build (Castle Age — Castle P3a) — see
    /// `push_build_house_queued`.
    pub fn push_build_castle_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Castle, x, y)
    }

    /// Queue a University build (Castle Age — Castle P3c) — see
    /// `push_build_house_queued`.
    pub fn push_build_university_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::University, x, y)
    }

    /// Queue a Siege Workshop build (Castle Age — Castle P4a) —
    /// see `push_build_house_queued`.
    pub fn push_build_siege_workshop_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::SiegeWorkshop, x, y)
    }

    /// Queue a Palisade Gate build (Package J, BLD-13) — see
    /// `push_build_house_queued`.
    pub fn push_build_palisade_gate_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::PalisadeGate, x, y)
    }

    /// Queue a Stone Gate build (Package J, BLD-13) — see
    /// `push_build_house_queued`.
    pub fn push_build_stone_gate_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::StoneGate, x, y)
    }

    /// Queue a Monastery build (Castle Age — Castle P5a) — see
    /// `push_build_house_queued`.
    pub fn push_build_monastery_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Monastery, x, y)
    }

    /// Queue a Wonder build (Imperial Age — VIC-02) — see
    /// `push_build_house_queued`.
    pub fn push_build_wonder_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Wonder, x, y)
    }

    /// Queue a Dock build (Dark Age — Water W1, BLD-14) — see
    /// `push_build_house_queued`.
    pub fn push_build_dock_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Dock, x, y)
    }

    /// Queue a Fish Trap build (Feudal Age — Water W2b,
    /// ECO-15) — see `push_build_house_queued`.
    pub fn push_build_fish_trap_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::FishTrap, x, y)
    }

    /// Queue a Market build — see `push_build_house_queued`.
    pub fn push_build_market_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Market, x, y)
    }

    /// Queue a Watch Tower build (BLD-18) — see
    /// `push_build_house_queued`.
    pub fn push_build_watch_tower_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::WatchTower, x, y)
    }

    /// Queue an Outpost build (BLD-18) — see
    /// `push_build_house_queued`.
    pub fn push_build_outpost_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Outpost, x, y)
    }

    /// Queue a Guard Tower build (BLD-18 completion) — see
    /// `push_build_guard_tower`.
    pub fn push_build_guard_tower_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::GuardTower, x, y)
    }

    /// Queue a Keep build (BLD-18 completion) — see
    /// `push_build_keep`.
    pub fn push_build_keep_queued(&mut self, entity: u32, x: f64, y: f64) -> bool {
        self.push_build_queued(entity, BuildingKind::Keep, x, y)
    }

    fn push_build_queued(&mut self, entity: u32, kind: BuildingKind, x: f64, y: f64) -> bool {
        self.push_queued(
            entity,
            QueuedOrder::Build {
                kind,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            },
        )
    }

    fn push_queued(&mut self, entity: u32, order: QueuedOrder) -> bool {
        let ok = self.inner.can_queue(entity, order);
        if ok {
            self.inner.push_command(Command::Queue { entity, order });
        }
        ok
    }

    // --- M4: rally points (SEL-13) ---------------------------------

    /// Set the Town Center's rally point: new villagers walk there on
    /// spawn — or straight to work, when the point snaps to a live
    /// resource node (within snap range). Returns whether the order
    /// would be accepted (the Town Center always accepts).
    pub fn push_set_rally_tc(&mut self, x: f64, y: f64) -> bool {
        let ok = self.inner.can_set_rally(None);
        if ok {
            self.inner.push_command(Command::SetRally {
                building: None,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// Set a production building's rally point (M4: the Barracks).
    /// Returns whether the building accepts a rally point.
    pub fn push_set_rally_building(&mut self, building: u32, x: f64, y: f64) -> bool {
        let ok = self.inner.can_set_rally(Some(building));
        if ok {
            self.inner.push_command(Command::SetRally {
                building: Some(building),
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// All rally points as a flat array, four values per entry —
    /// `[x, y, node, has]` — entry 0 is the Town Center, entries
    /// 1.. follow `buildings()` order. `node` is the snapped resource
    /// node id, or -1; `has` is 0 when no rally is set there (the
    /// x/y are then 0 and meaningless).
    pub fn rally_points(&self) -> Vec<f64> {
        fn push(out: &mut Vec<f64>, r: Option<(I16F16, I16F16, Option<u32>)>) {
            match r {
                Some((x, y, node)) => {
                    out.push(x.to_num::<f64>());
                    out.push(y.to_num::<f64>());
                    out.push(node.map(|n| n as f64).unwrap_or(-1.0));
                    out.push(1.0);
                }
                None => out.extend_from_slice(&[0.0, 0.0, -1.0, 0.0]),
            }
        }
        let mut out = Vec::with_capacity((self.inner.buildings().len() + 1) * 4);
        push(&mut out, self.inner.tc_rally());
        for b in self.inner.buildings() {
            push(&mut out, self.inner.building_rally(b.id));
        }
        out
    }

    /// One entity's order route as flat world-point pairs
    /// `[x0, y0, x1, y1, ...]` (INF-09): the current order's
    /// target (only while orders are queued behind it) followed
    /// by each queued order's target. Behind the client's
    /// waypoint-pennant render. Render-only, like `rally_points`.
    pub fn entity_order_route(&self, entity: u32) -> Vec<f64> {
        self.inner
            .order_route(entity)
            .iter()
            .flat_map(|(x, y)| [x.to_num::<f64>(), y.to_num::<f64>()])
            .collect()
    }

    // --- M4: idle queries (SEL-08/09, INF-03) -----------------------

    /// Ids of the idle villagers (no work task, no move order, no
    /// attack target), in id order. Behind the client's idle-villager
    /// key and the top-bar idle indicator.
    pub fn idle_villagers(&self) -> Vec<u32> {
        self.inner.idle_villagers()
    }

    /// Ids of the idle military units (Scout, Militia, Archer), in
    /// id order. The mirror of `idle_villagers`.
    pub fn idle_military(&self) -> Vec<u32> {
        self.inner.idle_military()
    }

    /// Placed buildings as a flat array: fourteen values per
    /// building — `[id, kind, x, y, progress, complete, cell_x,
    /// cell_y, w, h, queue_len, train_progress, owner, hp]` — in
    /// building id order. `kind` tags: 0 house, 1 farm, 2 barracks
    /// (M3); 3 lumber camp, 4 mill, 5 mining camp, 6 archery range,
    /// 7 stable, 8 blacksmith (M6); 9 palisade wall (BLD-13);
    /// 16 university (Castle P3c), 17 siege workshop (Castle
    /// P4a); 18 palisade gate, 19 stone gate (Package J, BLD-13).
    /// `progress` is the construction fraction 0..1 (1 when
    /// complete); `complete` is 0/1; `w`/`h` are the footprint
    /// rectangle in cells, AS STANDING (BLD-06: a gate along y
    /// reads w 1, h 4 — the span itself is also in `gate_states`);
    /// `queue_len` and `train_progress` (0..1 on the queue's
    /// head) describe a production building's queue. M5 adds `owner`
    /// (0 human, 2 opponent — the entity owner tags) and `hp`, the
    /// remaining-HP fraction 0..1 (buildings take damage now; a
    /// destroyed building leaves the list entirely). A completed
    /// farm is listed here (its food shows up as a node in
    /// `nodes()`); an under-construction farm appears only here.
    pub fn buildings(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.inner.buildings().len() * 14);
        for b in self.inner.buildings() {
            out.push(b.id as f64);
            out.push(b.kind.tag() as f64);
            out.push(b.pos_x.to_num::<f64>());
            out.push(b.pos_y.to_num::<f64>());
            out.push(I16F16::from_bits(b.progress_frac_bits()).to_num::<f64>());
            out.push(if b.complete { 1.0 } else { 0.0 });
            out.push(b.cell_x as f64);
            out.push(b.cell_y as f64);
            let (fw, fh) = b.footprint_dims();
            out.push(fw as f64);
            out.push(fh as f64);
            out.push(b.queue.len() as f64);
            out.push(I16F16::from_bits(b.train_frac_bits()).to_num::<f64>());
            out.push(b.owner as f64);
            // Castle P3c: the fraction's denominator is the
            // EFFECTIVE maximum (Masonry / Fortified Wall
            // included), computed inline on the same formula as
            // `Building::hp_frac_bits` — a patched building's HP
            // can legitimately exceed its bare Age column.
            {
                let total = self.inner.building_max_hp(b.kind, b.owner) as i64;
                let frac = if total <= 0 {
                    65536
                } else {
                    let left = (b.hp.to_bits() as i64).clamp(0, total << 16);
                    ((left * 65536) / (total << 16)) as i32
                };
                out.push(I16F16::from_bits(frac).to_num::<f64>());
            }
        }
        out
    }

    /// The footprint table itself (BLD-06): two values per
    /// building kind, in kind-tag order 0..=26 — `[w, h]` in
    /// cells, from the sim's one `BuildingKind::footprint` table
    /// (a gate reads its canonical 4×1; the Town Center kind
    /// reads its declared 4×4). The client reads its placement
    /// ghost, mirrors and Town Center art metrics from here
    /// instead of keeping a second table of its own.
    pub fn kind_footprints(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(54);
        for tag in 0..=26u8 {
            let kind = crate::build::BuildingKind::from_tag(tag)
                .expect("every tag in 0..=26 names a building kind");
            let fp = kind.footprint();
            out.push(fp.w as f64);
            out.push(fp.h as f64);
        }
        out
    }

    /// Gate spans and derived open state (Package J, BLD-13) as
    /// a flat array: three values per gate building, in building
    /// id order — `[id, along_x, open]` — where `along_x` is 1
    /// when the 4×1 span runs along +x from the anchor cell (0 =
    /// along +y) and `open` is the gate's derived open state
    /// right now (1 while an owner's unit stands at the gate and
    /// no foreign unit does; foundations read 0). The 14-value
    /// `buildings()` stride stays untouched; this side channel
    /// carries what a rectangle needs that a square never did.
    pub fn gate_states(&self) -> Vec<f64> {
        let mut out = Vec::new();
        for b in self.inner.buildings() {
            if !b.kind.is_gate() {
                continue;
            }
            out.push(b.id as f64);
            out.push(if b.gate_along_x { 1.0 } else { 0.0 });
            out.push(if self.inner.gate_is_open(b) { 1.0 } else { 0.0 });
        }
        out
    }

    /// Flat relic census (Castle P5d, MNK-09): per relic,
    /// [id, state, holder] — state 0 on the ground (holder 0),
    /// 1 carried (holder = the monk's id), 2 garrisoned
    /// (holder = the Monastery's building id). The 8-value
    /// `entities()` stride stays untouched (a relic's position
    /// rides it like any entity's; a carried relic's position IS
    /// its monk's, a garrisoned one's its Monastery's); this
    /// side channel carries the lifecycle, like `gate_states`.
    pub fn relic_states(&self) -> Vec<f64> {
        let mut out = Vec::new();
        for (id, state) in self.inner.relic_states() {
            out.push(id as f64);
            match state {
                crate::monks::RelicState::Ground => {
                    out.push(0.0);
                    out.push(0.0);
                }
                crate::monks::RelicState::CarriedBy(m) => {
                    out.push(1.0);
                    out.push(m as f64);
                }
                crate::monks::RelicState::GarrisonedIn(b) => {
                    out.push(2.0);
                    out.push(b as f64);
                }
            }
        }
        out
    }

    /// Current population: living villagers plus the training queue.
    pub fn population(&self) -> u32 {
        self.inner.population()
    }

    /// Population capacity (Town Center +5, each completed House +5).
    pub fn population_cap(&self) -> u32 {
        self.inner.population_cap()
    }

    /// Why Town Center training cannot currently proceed:
    /// 0 ok, 1 no food, 2 queue full, 3 housed (at population cap).
    pub fn train_block_reason(&self) -> u32 {
        self.inner.train_block_reason().tag() as u32
    }

    /// Current state hash as hex, without advancing the sim.
    pub fn state_hash(&self) -> String {
        self.inner.state_hash_hex()
    }

    /// SIM-06 subsystem hash parts as one comma-separated string
    /// of 16-char hex values: rng, world, economy, targeting,
    /// full. Pure read, without advancing the sim — NET-04's
    /// per-tick desync diagnostics consume the first four.
    pub fn state_hash_parts(&self) -> String {
        let p = self.inner.state_hash_parts();
        format!(
            "{:016x},{:016x},{:016x},{:016x},{:016x}",
            p.rng, p.world, p.economy, p.targeting, p.full
        )
    }

    /// Number of entities (Town Center + villagers).
    pub fn entity_count(&self) -> u32 {
        self.inner.entities().len() as u32
    }

    /// Number of villagers (Town Center not counted).
    pub fn villager_count(&self) -> u32 {
        self.inner.villager_count()
    }

    /// Entries waiting in the Town Center queue (villagers and,
    /// since M6, research — the queue is shared).
    pub fn train_queue_len(&self) -> u32 {
        self.inner.train_queue_len()
    }

    /// Per-entity kind tags in id order: 0 = villager, 1 = town center,
    /// 2 = scout cavalry, 3 = militia, 4 = archer, 5 = sheep, 6 = boar,
    /// 7 = deer (M3), 8 = man-at-arms (M6).
    pub fn entity_kinds(&self) -> Vec<u8> {
        self.inner.entities().iter().map(|e| e.kind.tag()).collect()
    }

    /// Per-entity owner tags in id order (M3): 0 = the human player,
    /// 1 = Gaia, 2 = the AI opponent (M5). A sheep flips 1 → its
    /// capturer's tag when captured.
    pub fn entity_owners(&self) -> Vec<u8> {
        self.inner.entities().iter().map(|e| e.owner).collect()
    }

    /// Per-entity hit points as flat `[hp, max_hp, …]` pairs in id
    /// order (M3). An entity with hp < 1 is dead (the CMB-02 rule) —
    /// the renderer skips it. The Town Center reports its full table
    /// HP; buildings take no damage in M3. M6: `max_hp` is the
    /// owner's *effective* maximum (a Loomed villager reads 40).
    pub fn entity_hp(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.inner.entities().len() * 2);
        for e in self.inner.entities() {
            out.push(e.hp.to_num::<f64>());
            out.push(self.inner.stats_for(e.owner, e.kind).max_hp as f64);
        }
        out
    }

    /// Projectiles in flight (M3), flat: six values per projectile —
    /// `[spawn_x, spawn_y, impact_x, impact_y, spawn_tick,
    /// impact_tick]` — in spawn order. The renderer interpolates the
    /// current position from `tick_count()`; the sim owns the truth.
    pub fn projectiles(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.inner.projectiles().len() * 6);
        for p in self.inner.projectiles() {
            out.push(p.spawn_x.to_num::<f64>());
            out.push(p.spawn_y.to_num::<f64>());
            out.push(p.impact_x.to_num::<f64>());
            out.push(p.impact_y.to_num::<f64>());
            out.push(p.spawn_tick as f64);
            out.push(p.impact_tick as f64);
        }
        out
    }

    /// Flat `[x0, y0, x1, y1, …]` entity positions as f64. Rendering only —
    /// the sim itself never sees these floats.
    pub fn positions(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.inner.entities().len() * 2);
        for e in self.inner.entities() {
            out.push(e.pos_x.to_num::<f64>());
            out.push(e.pos_y.to_num::<f64>());
        }
        out
    }

    /// Remaining waypoints of an entity's active move order, flat
    /// `[x0, y0, …]`. Empty when the entity has no order.
    pub fn entity_path(&self, entity: u32) -> Vec<f64> {
        let mut out = Vec::new();
        if let Some(e) = self.inner.entities().iter().find(|e| e.id == entity) {
            if let Some(o) = &e.order {
                for &(wx, wy) in o.waypoints.iter().skip(o.wp_index) {
                    out.push(wx.to_num::<f64>());
                    out.push(wy.to_num::<f64>());
                }
            }
        }
        out
    }

    /// Stockpile as `[food, wood, gold, stone]` (f64 at the boundary).
    /// The human player's — unchanged since M2; use `stockpile_for`
    /// for another seat (M5).
    pub fn stockpile(&self) -> Vec<f64> {
        self.inner
            .stockpile()
            .amounts()
            .iter()
            .map(|a| a.to_num::<f64>())
            .collect()
    }

    /// Any player's stockpile by owner tag (M5): `[food, wood, gold,
    /// stone]` for owner 0 (human) or 2 (opponent).
    pub fn stockpile_for(&self, owner: u32) -> Vec<f64> {
        self.inner
            .stockpile_of(owner as u8)
            .amounts()
            .iter()
            .map(|a| a.to_num::<f64>())
            .collect()
    }

    /// Any player's score by owner tag (VIC-04):
    /// `[military, economy, technology, society, total]` for owner
    /// 0 (human) or 2 (opponent); Gaia and unknown tags read the
    /// zero breakdown. Behind the end-of-match score table.
    pub fn score_for(&self, owner: u32) -> Vec<f64> {
        let s = self.inner.score_for(owner as u8);
        vec![
            s.military as f64,
            s.economy as f64,
            s.technology as f64,
            s.society as f64,
            s.total as f64,
        ]
    }

    /// One stockpile resource by name: convenience getters for the HUD.
    pub fn food(&self) -> f64 {
        self.inner
            .stockpile()
            .amount(ResourceKind::Food)
            .to_num::<f64>()
    }

    pub fn wood(&self) -> f64 {
        self.inner
            .stockpile()
            .amount(ResourceKind::Wood)
            .to_num::<f64>()
    }

    pub fn gold(&self) -> f64 {
        self.inner
            .stockpile()
            .amount(ResourceKind::Gold)
            .to_num::<f64>()
    }

    pub fn stone(&self) -> f64 {
        self.inner
            .stockpile()
            .amount(ResourceKind::Stone)
            .to_num::<f64>()
    }

    /// Resource nodes as a flat array: five values per node —
    /// `[id, x, y, kind, amount_left]` — in node id order. `kind` tags:
    /// 0 tree, 1 berry bush, 2 gold mine, 3 stone mine, 4 farm (M2.5 —
    /// a completed farm), 5 hunt carcass, 6 herd carcass (M3).
    /// Depleted nodes are included with `amount_left` 0 (the preview
    /// hides them).
    pub fn nodes(&self) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.inner.nodes().len() * 5);
        for n in self.inner.nodes() {
            out.push(n.id as f64);
            out.push(n.pos_x.to_num::<f64>());
            out.push(n.pos_y.to_num::<f64>());
            out.push(n.kind.tag() as f64);
            out.push(n.amount_left.to_num::<f64>());
        }
        out
    }

    /// Navigation grid dimensions, in cells.
    pub fn grid_width(&self) -> u32 {
        self.inner.grid().width()
    }

    pub fn grid_height(&self) -> u32 {
        self.inner.grid().height()
    }

    /// Cell edge length in world units.
    pub fn cell_size(&self) -> f64 {
        grid::CELL_SIZE.to_num::<f64>()
    }

    /// World half-extent in world units: the world spans [-half, half).
    /// MAP-02: derived from the grid's own size (240 on Tiny, 288 on
    /// Small) — the client reads this from the ABI together with
    /// `grid_width`/`grid_height`, so a larger map renders
    /// end-to-end with no client change.
    pub fn world_half(&self) -> f64 {
        self.inner.grid().world_half().to_num::<f64>()
    }

    /// Obstacle cells as row-major bytes (0 = open, 1 = blocked:
    /// water and standing-tree cells — terrain ∪ node block — plus
    /// placed-building cells). (Before M7 this was the arena's
    /// fixed wall layout; the meaning for consumers — "a land unit
    /// cannot stand here" — is unchanged.)
    pub fn obstacles(&self) -> Vec<u8> {
        self.inner.grid().blocked_bytes()
    }

    /// The generated map's terrain layer (M7, MAP-03): flat
    /// row-major bytes, one per cell — terrain tags (MAP03-B):
    /// 0 land, 1 deep water, 2 shallows, 3 dirt, 4 sand, 5 snow,
    /// 6 ice, 7 ice navigable, 8 beach, 9 mangrove shallows.
    pub fn terrain(&self) -> Vec<u8> {
        self.inner.grid().terrain_bytes().to_vec()
    }

    /// The generated map's height layer (M7, MAP-05): flat
    /// row-major bytes, one elevation level per cell (0..=4).
    pub fn heights(&self) -> Vec<u8> {
        self.inner.grid().height_bytes().to_vec()
    }

    /// The LOCAL player's fog-of-war grid (M7, VIS-01): flat
    /// row-major bytes, one per cell — 0 unexplored, 1 explored,
    /// 2 currently visible. The client renders strictly from this:
    /// enemy/Gaia units and projectiles only where it reads 2,
    /// enemy buildings as last-known where it reads 1.
    pub fn fog(&self) -> Vec<u8> {
        self.inner.visibility(crate::entity::OWNER_PLAYER).to_vec()
    }

    // --- M8: per-seat forms for lockstep multiplayer ----------------
    // A networked client plays either seat, so the Town Center
    // orders and the per-player queries it needs must name the seat
    // explicitly. Every function below is a thin additive wrapper
    // over an existing sim operation; the seat-0 forms above are
    // unchanged, and nothing here alters any existing behavior.

    /// Enqueue a villager at a SPECIFIC Town Center (any seat):
    /// `push_train_villager` for an explicit Town Center.
    pub fn push_train_villager_at(&mut self, tc: u32) -> bool {
        let ok = self.inner.can_train_villager_at(tc);
        if ok {
            self.inner.push_command(Command::TrainVillagerAt { tc });
        }
        ok
    }

    /// Enqueue a Town Center technology (Loom 0, Feudal Age 1) at a
    /// SPECIFIC Town Center: `push_research_tc` for an explicit
    /// Town Center.
    pub fn push_research_tc_at(&mut self, tc: u32, tech_tag: u32) -> bool {
        let tech = match TechId::from_tag(tech_tag as u8) {
            Some(t) => t,
            None => return false,
        };
        let ok = self.inner.research_block_at_tc(tc, tech).tag() == 0;
        if ok {
            self.inner.push_command(Command::ResearchTcAt { tc, tech });
        }
        ok
    }

    /// Set a SPECIFIC Town Center's rally point (any seat):
    /// `push_set_rally_tc` for an explicit Town Center.
    pub fn push_set_rally_tc_of(&mut self, tc: u32, x: f64, y: f64) -> bool {
        let ok = self.inner.can_set_rally_tc(tc);
        if ok {
            self.inner.push_command(Command::SetRallyTc {
                tc,
                x: I16F16::from_num(x),
                y: I16F16::from_num(y),
            });
        }
        ok
    }

    /// `train_block_reason` for a specific Town Center (same tags).
    pub fn train_block_reason_at(&self, tc: u32) -> u32 {
        self.inner.train_block_at(tc).tag() as u32
    }

    /// `research_block_tc` for a specific Town Center (same tags).
    pub fn research_block_tc_at(&self, tc: u32, tech_tag: u32) -> u32 {
        match TechId::from_tag(tech_tag as u8) {
            Some(tech) => self.inner.research_block_at_tc(tc, tech).tag() as u32,
            None => 2,
        }
    }

    /// A specific Town Center's queue as flat entry codes — see
    /// `tc_queue`.
    pub fn tc_queue_for(&self, tc: u32) -> Vec<u32> {
        self.inner.tc_queue_of(tc).iter().map(|e| e.code()).collect()
    }

    /// Progress on a specific Town Center queue's head entry, 0..1.
    pub fn tc_progress_for(&self, tc: u32) -> f64 {
        I16F16::from_bits(self.inner.tc_progress_bits_of(tc)).to_num::<f64>()
    }

    /// A specific Town Center's rally point as `[x, y, node, has]` —
    /// the single-entry form of one `rally_points` entry.
    pub fn tc_rally_of(&self, tc: u32) -> Vec<f64> {
        match self.inner.tc_rally_of(tc) {
            Some((x, y, node)) => vec![
                x.to_num::<f64>(),
                y.to_num::<f64>(),
                node.map(|n| n as f64).unwrap_or(-1.0),
                1.0,
            ],
            None => vec![0.0, 0.0, -1.0, 0.0],
        }
    }

    /// Population (units + queued) of a specific player.
    pub fn population_for(&self, owner: u32) -> u32 {
        self.inner.population_of(owner as u8)
    }

    /// Population cap of a specific player.
    pub fn population_cap_for(&self, owner: u32) -> u32 {
        self.inner.population_cap_of(owner as u8)
    }

    /// Current age tag of a specific player (0 Dark, 1 Feudal).
    pub fn age_for(&self, owner: u32) -> u32 {
        self.inner.age_of(owner as u8).tag() as u32
    }

    /// Researched-technology bitmask of a specific player.
    /// f64 for the full u64 mask — see `tech_mask` (tags >= 32
    /// were truncated away by the old u32 cast, bot-loop
    /// 2026-11-01).
    pub fn tech_mask_for(&self, owner: u32) -> f64 {
        self.inner.tech_mask_of(owner as u8) as f64
    }

    /// A player's match statistics (INF-11), flat:
    /// [units killed, units lost, buildings razed, buildings
    /// lost, food gathered, wood gathered, gold gathered, stone
    /// gathered] — the post-game statistics screen's numbers.
    pub fn match_stats_for(&self, owner: u32) -> Vec<f64> {
        let s = self.inner.match_stats_of(owner as u8);
        vec![
            s.units_killed as f64,
            s.units_lost as f64,
            s.buildings_razed as f64,
            s.buildings_lost as f64,
            s.gathered[0] as f64,
            s.gathered[1] as f64,
            s.gathered[2] as f64,
            s.gathered[3] as f64,
        ]
    }

    /// A player's researched technology tags (INF-11's
    /// technologies-researched line / INF-06's tree states): the
    /// researched-mask tags in ascending order, plus the age
    /// advancements the player's current age implies (Feudal 1,
    /// Castle 14, Imperial 18 — advancements are recorded by the
    /// age itself, not by a mask bit).
    pub fn researched_techs_for(&self, owner: u32) -> Vec<u32> {
        let mask = self.inner.tech_mask_of(owner as u8);
        // Full tag range (bot-loop, 2026-11-01): the old 0..31
        // scan dropped Crop Rotation (31) and every Monastery
        // tech (Sanctity 32, Fervor 33, Herbal Medicine 34) from
        // the researched list the score/tech-tree surfaces read.
        let mut out: Vec<u32> = (0..64u32)
            .filter(|&t| mask & (1u64 << t) != 0)
            .collect();
        let age = self.inner.age_of(owner as u8).tag();
        for (need, tag) in [(1u8, 1u32), (2, 14), (3, 18)] {
            if age >= need {
                out.push(tag);
            }
        }
        out.sort_unstable();
        // tech_mask_of already sets the age-advancement bits
        // (Feudal 1 / Castle 14 / Imperial 18) while the player
        // stands in or past that age, so the pushes above repeat
        // tags the mask scan already collected — without this
        // dedup the end screen listed e.g. "Feudal Age, Feudal
        // Age" for every Feudal+ player (bot-loop #646, confirmed
        // live: "Opponent: Loom, Feudal Age, Feudal Age").
        out.dedup();
        out
    }

    /// A player's Mill reseed state (ECO-14), flat: [paid reseed
    /// queue, auto-reseed on as 0/1] — the Mill panel's faces.
    pub fn reseed_for(&self, owner: u32) -> Vec<u32> {
        vec![
            self.inner.reseed_queue_of(owner as u8),
            u32::from(self.inner.auto_reseed_of(owner as u8)),
        ]
    }

    /// A player's Dock trap-reseed desk, for the Dock panel
    /// (Water W2b, ECO-15): `[paid trap reseeds queued,
    /// auto trap-reseed on (0/1)]` — the `reseed_for` twin.
    pub fn trap_reseed_for(&self, owner: u32) -> Vec<u32> {
        vec![
            self.inner.trap_reseed_queue_of(owner as u8),
            u32::from(self.inner.auto_trap_reseed_of(owner as u8)),
        ]
    }

    /// The fog-of-war grid of a specific player — `fog` for an
    /// explicit seat. Teams T1 (VIS-08): this serves the seat's
    /// SHARED grid (`visibility_shared` — the cell-wise union
    /// over its team), because every consumer of the per-seat
    /// read is a presentation consumer (the main view, the
    /// minimap, replay fog) and DE renders teammates' line of
    /// sight as one shared picture. Under the default distinct
    /// teams the union is the seat's own grid cell for cell, so
    /// 1v1 rendering is unchanged; the per-player grids stay the
    /// hashed truth underneath. The seat-0 `fog()` above keeps
    /// serving the own grid: its only caller is the non-seat-aware
    /// local path, which never runs under team settings (local
    /// matches build with default teams).
    pub fn fog_for(&self, owner: u32) -> Vec<u8> {
        self.inner.visibility_shared(owner as u8)
    }

    /// Ids of a specific player's idle villagers.
    pub fn idle_villagers_for(&self, owner: u32) -> Vec<u32> {
        self.inner.idle_villagers_of(owner as u8)
    }

    /// Ids of a specific player's idle military.
    pub fn idle_military_for(&self, owner: u32) -> Vec<u32> {
        self.inner.idle_military_of(owner as u8)
    }
}
