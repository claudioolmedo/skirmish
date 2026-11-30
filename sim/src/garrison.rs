//! Garrison core (Castle P3b, GAR-01..08): garrison state and
//! orders for defensive buildings (Town Center, towers, Castle),
//! production garrison (GAR-08), ejection (GAR-03), shelter
//! healing (GAR-04 base), arrow scaling (GAR-05), the Town
//! Center's garrison-only weapon (GAR-06 — its firing step lives
//! in `combat.rs` beside the placed buildings'), and the Town
//! Bell (GAR-07).
//!
//! Eligibility is the resolved per-building data column (scope
//! note 2026-10-29): Town Center 15 foot-only; towers 5 foot-only;
//! Castle 20 foot + mounted; production buildings 10, entered ONLY
//! as the rally/newly-trained case and never re-entered; siege
//! never; the Petard (a siege/suicide unit) never.
//!
//! Castle P4a adds the third host kind (GAR-10): the Battering
//! Ram — a MOBILE host. Every host helper below carries a `Unit`
//! arm, and the moving case is handled by reading the host's
//! position LIVE at every call (geometry, exit ring, arrival
//! distance), never caching it. The differences from a building
//! host are GAR-10's own text: capacity 6 foot-only, NO ≤20%-HP
//! forced ejection or re-entry block (destruction ejection only),
//! NO shelter healing (rate 0), and no arrow scaling (the Ram has
//! no weapon — its garrison instead feeds its derived speed and
//! anti-building attack, read at lookup in `ram_speed` and in
//! `combat.rs`'s building-strike path).

use fixed::types::I16F16;

use crate::build::BuildingKind;
use crate::entity::{EntityKind, GarrisonRef, Task};
use crate::tech::TechId;
use crate::{Sim, TC_GARRISON_CAPACITY, TC_GARRISON_HEAL_HP_PER_MIN, TOWN_BELL_RADIUS};

/// GAR-10: a Battering Ram carries at most 6 foot units.
pub const RAM_GARRISON_CAPACITY: u32 = 6;

/// GAR-10's derived speed: an empty Ram moves at 0.6 tiles/s and
/// each passenger adds +0.05 tiles/s, to a 0.9 tiles/s maximum —
/// reached exactly at the 6-passenger capacity. Computed in
/// milli-tiles/s through the unit table's conversion
/// (tiles/s × 4 × 65536 / 60 bits), so the empty value is the
/// spec row's own 2621 bits and the cap is 3932 bits; derived
/// from the passenger count at lookup time (GAR-10's Impl
/// prescription, the GAR-05 pattern), never cached.
pub fn ram_speed(passengers: u32) -> I16F16 {
    let n = passengers.min(RAM_GARRISON_CAPACITY) as i64;
    let milli_tiles = 600 + 50 * n;
    I16F16::from_bits(((milli_tiles * 262_144) / 60_000) as i32)
}

/// Distance from a host's footprint edge at which a walking unit
/// is counted as arrived and enters (world units): a unit steered
/// to a ring standing point stands ~2 units off the edge, so 3.0
/// certifies arrival without letting a passer-by slip inside.
const GARRISON_ARRIVE: I16F16 = I16F16::from_bits(196_608); // 3.0

impl Sim {
    // ---- host bookkeeping -------------------------------------

    fn tc_state_index(&self, tc: u32) -> Option<usize> {
        self.tc_states.iter().position(|s| s.tc_id == tc)
    }

    /// (owner, center x, center y, footprint (w, h) in cells) of
    /// a host, if it still stands: a placed building must exist;
    /// a Town Center entity must be alive. The Town Center's
    /// dims are its one declaration (BLD-06: `TC_FOOTPRINT`).
    fn host_geometry(&self, host: GarrisonRef) -> Option<(u8, I16F16, I16F16, (u32, u32))> {
        match host {
            GarrisonRef::Building(bid) => {
                let bi = self.building_index(bid)?;
                let b = &self.buildings[bi];
                Some((b.owner, b.pos_x, b.pos_y, b.footprint_dims()))
            }
            GarrisonRef::TownCenter(tc) => {
                let ei = self.entity_index(tc)?;
                let e = &self.entities[ei];
                if e.dead || e.kind != EntityKind::TownCenter {
                    return None;
                }
                Some((e.owner, e.pos_x, e.pos_y, crate::build::TC_FOOTPRINT))
            }
            GarrisonRef::Unit(uid) => {
                // GAR-10: the Ram's geometry is its LIVE position
                // — the host moves, so every caller re-reads it.
                // The size reads 1 (a single-cell presence); the
                // precise arrival distance is the circle test in
                // `host_edge_dist`, not this footprint.
                let ei = self.entity_index(uid)?;
                let e = &self.entities[ei];
                if e.dead || e.kind != EntityKind::BatteringRam {
                    return None;
                }
                Some((e.owner, e.pos_x, e.pos_y, (1, 1)))
            }
        }
    }

    fn host_complete(&self, host: GarrisonRef) -> bool {
        match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => self.buildings[bi].complete,
                None => false,
            },
            // An entity host is "complete" while it stands (alive).
            GarrisonRef::TownCenter(_) | GarrisonRef::Unit(_) => {
                self.host_geometry(host).is_some()
            }
        }
    }

    /// Current and maximum HP of a host, in raw fixed-point bits.
    fn host_hp(&self, host: GarrisonRef) -> Option<(i64, i64)> {
        match host {
            GarrisonRef::Building(bid) => {
                let bi = self.building_index(bid)?;
                let b = &self.buildings[bi];
                let max = self.building_max_hp(b.kind, b.owner) as i64;
                Some((b.hp.to_bits() as i64, max << 16))
            }
            GarrisonRef::TownCenter(tc) => {
                let ei = self.entity_index(tc)?;
                let e = &self.entities[ei];
                let max = self.stats_for(e.owner, EntityKind::TownCenter).max_hp as i64;
                Some((e.hp.to_bits() as i64, max << 16))
            }
            GarrisonRef::Unit(uid) => {
                // Queries/display only — GAR-10 applies no
                // ≤20%-HP rule to the Ram (§1.3 of the P4 plan).
                let ei = self.entity_index(uid)?;
                let e = &self.entities[ei];
                if e.dead || e.kind != EntityKind::BatteringRam {
                    return None;
                }
                let max = self.stats_for(e.owner, e.kind).max_hp as i64;
                Some((e.hp.to_bits() as i64, max << 16))
            }
        }
    }

    /// GAR-03's threshold: a host at ≤20% HP ejects its garrison
    /// and refuses (re-)entry until it is above the threshold.
    fn host_at_or_below_fifth(&self, host: GarrisonRef) -> bool {
        match self.host_hp(host) {
            Some((hp, max)) => hp * 5 <= max,
            None => true,
        }
    }

    pub(crate) fn host_capacity(&self, host: GarrisonRef) -> Option<u32> {
        match host {
            GarrisonRef::Building(bid) => {
                let bi = self.building_index(bid)?;
                self.buildings[bi].kind.garrison_capacity()
            }
            GarrisonRef::TownCenter(_) => Some(TC_GARRISON_CAPACITY),
            GarrisonRef::Unit(uid) => match self.entity_index(uid) {
                Some(ei)
                    if !self.entities[ei].dead
                        && self.entities[ei].kind == EntityKind::BatteringRam =>
                {
                    Some(RAM_GARRISON_CAPACITY)
                }
                _ => None,
            },
        }
    }

    pub(crate) fn host_is_production(&self, host: GarrisonRef) -> bool {
        match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => self.buildings[bi].kind.is_production_garrison(),
                None => false,
            },
            GarrisonRef::TownCenter(_) | GarrisonRef::Unit(_) => false,
        }
    }

    fn host_garrison(&self, host: GarrisonRef) -> Vec<u32> {
        match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => self.buildings[bi].garrison.clone(),
                None => Vec::new(),
            },
            GarrisonRef::TownCenter(tc) => match self.tc_state_index(tc) {
                Some(si) => self.tc_states[si].garrison.clone(),
                None => Vec::new(),
            },
            GarrisonRef::Unit(uid) => match self.entity_index(uid) {
                Some(ei) => self.entities[ei].garrison.clone(),
                None => Vec::new(),
            },
        }
    }

    fn host_heal_rate(&self, host: GarrisonRef) -> i64 {
        let base = match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => self.buildings[bi].kind.garrison_heal_hp_per_min(),
                None => 0,
            },
            GarrisonRef::TownCenter(_) => TC_GARRISON_HEAL_HP_PER_MIN,
            // GAR-10: no shelter healing inside a Ram — GAR-04's
            // rates name the TC, towers and the Castle only.
            GarrisonRef::Unit(_) => 0,
        };
        if base <= 0 {
            return base;
        }
        // Castle P5e (GAR-04 completion): Herbal Medicine
        // multiplies the host's shelter rate ×6 when the HOST's
        // owner has researched it (TEC-06 lookup discipline —
        // read live from the owner's mask, never stored). A
        // zero base stays zero, so production garrisons and the
        // Ram still heal nobody. A match where nobody holds the
        // tech reads the base rate exactly as before — no state
        // changes, the golden hash does not move.
        match self.host_geometry(host) {
            Some((owner, _, _, _)) if self.has_tech(owner, TechId::HerbalMedicine) => base * 6,
            _ => base,
        }
    }

    /// Distance from a point to the host's footprint edge (0 when
    /// beside or inside it) — PRJ-08's building geometry.
    fn host_edge_dist(&self, host: GarrisonRef, px: I16F16, py: I16F16) -> Option<I16F16> {
        if let GarrisonRef::Unit(uid) = host {
            // GAR-10: a unit host has no footprint — the distance
            // is to its collision CIRCLE around its live position.
            let ei = self.entity_index(uid)?;
            let e = &self.entities[ei];
            if e.dead || e.kind != EntityKind::BatteringRam {
                return None;
            }
            let d = crate::steer::vec_len(px - e.pos_x, py - e.pos_y);
            let r = crate::units::spec(e.kind).radius;
            return Some(if d > r { d - r } else { I16F16::ZERO });
        }
        let (_, bx, by, (w, h)) = self.host_geometry(host)?;
        let hx = I16F16::from_num(w as i32 * 2);
        let hy = I16F16::from_num(h as i32 * 2);
        let qx = (px - bx).clamp(-hx, hx) + bx;
        let qy = (py - by).clamp(-hy, hy) + by;
        Some(crate::steer::vec_len(px - qx, py - qy))
    }

    /// Standing points around a host (ring cells, fixed order,
    /// in-bounds and unblocked), then edge offsets as a fallback —
    /// the exit/spawn placement discipline of `spawn_trained_unit`.
    fn host_exit_points(&self, host: GarrisonRef) -> Vec<(I16F16, I16F16)> {
        let (anchor, (w, h), cx0, cy0) = match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => {
                    let b = &self.buildings[bi];
                    (
                        (b.cell_x, b.cell_y),
                        b.footprint_dims(),
                        b.pos_x,
                        b.pos_y,
                    )
                }
                None => return Vec::new(),
            },
            GarrisonRef::TownCenter(tc) => match self.entity_index(tc) {
                Some(ei) => {
                    let e = &self.entities[ei];
                    let (tx, ty) = self.grid.world_to_cell(e.pos_x, e.pos_y);
                    let (tw, th) = crate::build::TC_FOOTPRINT;
                    (
                        (
                            tx.saturating_sub(tw / 2 - 1),
                            ty.saturating_sub(th / 2 - 1),
                        ),
                        (tw, th),
                        e.pos_x,
                        e.pos_y,
                    )
                }
                None => return Vec::new(),
            },
            GarrisonRef::Unit(uid) => match self.entity_index(uid) {
                Some(ei) => {
                    // GAR-10: the exit ring is parameterized on
                    // the Ram's CURRENT cell — the ring logic
                    // below is shared; only the anchor moves.
                    let e = &self.entities[ei];
                    if e.dead || e.kind != EntityKind::BatteringRam {
                        return Vec::new();
                    }
                    let (ux, uy) = self.grid.world_to_cell(e.pos_x, e.pos_y);
                    ((ux, uy), (1, 1), e.pos_x, e.pos_y)
                }
                None => return Vec::new(),
            },
        };
        // Water W2a: a Dock host's exits are WATER cells — the
        // only units inside a Dock are Fishing Ships, and a ship
        // placed on a land ring cell would be beached. Every
        // other host keeps the land reading.
        let dock_host = matches!(host, GarrisonRef::Building(bid)
            if self.building_index(bid)
                .map(|bi| self.buildings[bi].kind == BuildingKind::Dock)
                .unwrap_or(false));
        let cell_free = |cx: u32, cy: u32| {
            if dock_host {
                !self
                    .grid
                    .is_blocked_for(crate::grid::Domain::Water, cx, cy)
            } else {
                !self.grid.is_blocked(cx, cy)
            }
        };
        let mut out = Vec::new();
        for (cx, cy) in crate::build::rect_ring_cells(anchor.0, anchor.1, w, h) {
            if cx >= self.grid.width() || cy >= self.grid.width() {
                continue;
            }
            if cell_free(cx, cy) {
                out.push(self.grid.cell_center(cx, cy));
            }
        }
        if out.is_empty() {
            let half_x = I16F16::from_num(w as i32 * 2) + I16F16::from_num(2);
            let half_y = I16F16::from_num(h as i32 * 2) + I16F16::from_num(2);
            for (ox, oy) in [
                (half_x, I16F16::ZERO),
                (-half_x, I16F16::ZERO),
                (I16F16::ZERO, half_y),
                (I16F16::ZERO, -half_y),
            ] {
                let p = (cx0 + ox, cy0 + oy);
                if dock_host {
                    let (ccx, ccy) = self.grid.world_to_cell(p.0, p.1);
                    if ccx >= self.grid.width() || ccy >= self.grid.width() || !cell_free(ccx, ccy) {
                        continue;
                    }
                }
                out.push(p);
            }
        }
        out
    }

    // ---- arrow scaling (GAR-05) --------------------------------

    /// One garrisoned unit's contributed ranged DPS, in raw
    /// fixed-point bits: a villager counts 2.5 DPS; a foot archer
    /// contributes its effective ranged DPS (pierce attack ÷
    /// reload); everything else — infantry, monks, and ALL mounted
    /// units (GAR-05: mounted grant no arrow boost) — contributes 0.
    fn contributed_dps_bits(&self, owner: u8, kind: EntityKind) -> i64 {
        if kind == EntityKind::Villager {
            return 163_840; // 2.5 × 65536
        }
        if !matches!(kind, EntityKind::Archer | EntityKind::Skirmisher) {
            return 0;
        }
        let spec = self.stats_for(owner, kind);
        let pierce = spec
            .attacks
            .iter()
            .find(|(c, _)| *c == crate::classes::PIERCE)
            .map(|(_, v)| *v)
            .unwrap_or(0);
        if pierce <= 0 || spec.reload_ticks == 0 {
            return 0;
        }
        (pierce as i64 * 65_536 * 60) / spec.reload_ticks as i64
    }

    /// Recompute a host's stored arrow count (GAR-05): event-driven
    /// (on every garrison change), never per tick. Extra arrows =
    /// floor(contributed DPS ÷ the building's own DPS). Caps:
    /// tower +4 over its base 1; Castle +16 over its base volley 5;
    /// Town Center 10 arrows TOTAL, minimum 1 while garrisoned
    /// (GAR-06). Unarmed and production hosts store 0.
    pub(crate) fn recompute_garrison_arrows(&mut self, host: GarrisonRef) {
        // GAR-10: a Ram stores no arrow count — it has no weapon;
        // its garrison feeds speed and anti-building attack
        // instead, both derived at lookup. Nothing to recompute.
        if let GarrisonRef::Unit(_) = host {
            return;
        }
        let (owner, kind_tag) = match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => (self.buildings[bi].owner, Some(self.buildings[bi].kind)),
                None => return,
            },
            GarrisonRef::TownCenter(tc) => match self.entity_index(tc) {
                Some(ei) => (self.entities[ei].owner, None),
                None => return,
            },
            GarrisonRef::Unit(_) => unreachable!("returned above"),
        };
        let ids = self.host_garrison(host);
        let mut contributed: i64 = 0;
        for id in &ids {
            if let Some(ei) = self.entity_index(*id) {
                let k = self.entities[ei].kind;
                contributed += self.contributed_dps_bits(owner, k);
            }
        }
        // Water W2a: the Dock's arrows are AGE-KEYED, not
        // DPS-derived — min(sheltered Fishing Ships, the age
        // cap 0/3/4/5) — so its recompute short-circuits the
        // DPS path below (a Fishing Ship contributes no ranged
        // DPS row; the cap discipline is the documented one).
        if kind_tag == Some(BuildingKind::Dock) {
            let cap = crate::build::dock_arrow_cap(self.age_of(owner));
            let total = (ids.len() as u32).min(cap);
            if let GarrisonRef::Building(bid) = host {
                if let Some(bi) = self.building_index(bid) {
                    self.buildings[bi].garrison_arrows = total;
                }
            }
            return;
        }
        let weapon = match kind_tag {
            Some(k) => k.weapon(),
            None => Some(crate::TOWN_CENTER_WEAPON),
        };
        let total: u32 = match weapon {
            None => 0,
            Some(w) => {
                let pierce = w
                    .attacks
                    .iter()
                    .find(|(c, _)| *c == crate::classes::PIERCE)
                    .map(|(_, v)| *v)
                    .unwrap_or(0);
                if pierce <= 0 || w.reload_ticks == 0 {
                    0
                } else {
                    let own_dps = (pierce as i64 * 65_536 * 60) / w.reload_ticks as i64;
                    let extra = if own_dps > 0 {
                        (contributed / own_dps).max(0) as u32
                    } else {
                        0
                    };
                    match kind_tag {
                        // Town Center: total count, min 1 while held.
                        None => {
                            if ids.is_empty() {
                                0
                            } else {
                                extra.max(1).min(10)
                            }
                        }
                        // BLD-18 completion (2026-11-16): the
                        // whole tower line caps at +4 over its
                        // base 1 (the divisor above already read
                        // the tier's own weapon row).
                        Some(k) if k.is_tower() => 1 + extra.min(4),
                        Some(BuildingKind::Castle) => 5 + extra.min(16),
                        _ => 0,
                    }
                }
            }
        };
        match host {
            GarrisonRef::Building(bid) => {
                if let Some(bi) = self.building_index(bid) {
                    self.buildings[bi].garrison_arrows = total;
                }
            }
            GarrisonRef::TownCenter(tc) => {
                if let Some(si) = self.tc_state_index(tc) {
                    self.tc_states[si].garrison_arrows = total;
                }
            }
            GarrisonRef::Unit(_) => unreachable!("returned above"),
        }
    }

    /// Water W2a: recompute every Dock shelter arrow count of
    /// `owner` — called when the owner's Age advances, since the
    /// Dock cap is age-keyed and an age-up is a garrison-relevant
    /// event the per-change recompute cannot see.
    pub(crate) fn recompute_dock_arrows_for(&mut self, owner: u8) {
        let docks: Vec<u32> = self
            .buildings
            .iter()
            .filter(|b| b.owner == owner && b.kind == BuildingKind::Dock)
            .map(|b| b.id)
            .collect();
        for bid in docks {
            self.recompute_garrison_arrows(GarrisonRef::Building(bid));
        }
    }

    // ---- validation & orders -----------------------------------

    /// Whether `entity` may garrison in `host` right now.
    /// `prod_entry` is the GAR-08 rally/newly-trained case — the
    /// only entry a production building ever accepts.
    pub(crate) fn can_garrison(
        &self,
        entity: u32,
        host: GarrisonRef,
        prod_entry: bool,
    ) -> bool {
        let idx = match self.entity_index(entity) {
            Some(i) => i,
            None => return false,
        };
        let e = &self.entities[idx];
        if e.dead || e.garrisoned_in.is_some() || !crate::entity::is_player_owner(e.owner) {
            return false;
        }
        if !e.kind.is_mobile() {
            return false;
        }
        // Eligibility (GAR-01's data column).
        if prod_entry {
            // Production garrison: the units a production building
            // trains — foot and mounted alike; never the Petard
            // (siege/suicide family), never animals or villagers.
            if !self.host_is_production(host) && !self.host_is_defensive(host) {
                return false;
            }
            if !(e.kind.is_foot_garrisonable() || e.kind.is_mounted_garrisonable())
                || e.kind == EntityKind::Villager
            {
                return false;
            }
        } else {
            if self.host_is_production(host) {
                return false; // production garrison: no manual entry, no re-entry
            }
            let admits = match host {
                GarrisonRef::Building(bid) => match self.building_index(bid) {
                    Some(bi) => self.buildings[bi].kind.admits_defensive(e.kind),
                    None => return false,
                },
                GarrisonRef::TownCenter(_) => e.kind.is_foot_garrisonable(),
                // GAR-10: a Ram takes foot units only — the same
                // eligibility column as a tower's (villagers,
                // infantry, foot archers; mounted and siege are
                // refused by the data, not by a branch).
                // CLS-06 exception (sk-17 §c step 4): the King is
                // foot-garrisonable for the Town Center, towers
                // and the Castle, but the reference explicitly
                // excludes Kings from Rams (wiki, Garrison) — the
                // exclusion lives here, on the Ram arm only.
                GarrisonRef::Unit(_) => {
                    e.kind.is_foot_garrisonable() && e.kind != EntityKind::King
                }
            };
            if !admits {
                return false;
            }
        }
        // Host side: standing, complete, own, above the ≤20% HP
        // re-garrison block (GAR-03), and with room inside.
        let (howner, _, _, _) = match self.host_geometry(host) {
            Some(g) => g,
            None => return false,
        };
        if howner != e.owner || !self.host_complete(host) {
            return false;
        }
        // GAR-03's ≤20% block is building-scoped text: a Ram
        // accepts passengers at any HP (GAR-10 promises only
        // destruction ejection), so the check skips unit hosts.
        if !matches!(host, GarrisonRef::Unit(_)) && self.host_at_or_below_fifth(host) {
            return false;
        }
        match self.host_capacity(host) {
            Some(cap) => (self.host_garrison(host).len() as u32) < cap,
            None => false,
        }
    }

    fn host_is_defensive(&self, host: GarrisonRef) -> bool {
        match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => self.buildings[bi].kind.is_defensive_garrison(),
                None => false,
            },
            GarrisonRef::TownCenter(_) => true,
            // A Ram is not a defensive building (it matters only
            // for the production-entry path, which must refuse
            // unit hosts: a Ram is entered by direct order only).
            GarrisonRef::Unit(_) => false,
        }
    }

    /// The mechanics of a garrison order, shared by the commands,
    /// the Town Bell and the rally spawn path: cancel the unit's
    /// current work and walk it to the host's standing point; the
    /// garrison tick enters it on arrival.
    pub(crate) fn apply_garrison_order(
        &mut self,
        idx: usize,
        host: GarrisonRef,
        prod_entry: bool,
    ) -> bool {
        let entity = self.entities[idx].id;
        if !self.can_garrison(entity, host, prod_entry) {
            return false;
        }
        {
            let e = &mut self.entities[idx];
            e.order_queue.clear();
            e.order_from_queue = false;
            e.task = Task::Idle;
            e.task_node = None;
            e.task_building = None;
            e.task_dropoff = None;
            e.clear_combat();
            e.auto_explore = false;
            e.auto_target = None;
            e.attack_move = None;
            e.patrol.clear();
            e.patrol_next = 0;
            e.garrison_target = Some(host);
            e.garrison_prod_entry = prod_entry;
        }
        // Water W2a: a water-domain unit (a Fishing Ship
        // sheltering in a Dock) approaches over water — the
        // host's exit points ARE its water standing points, and
        // the first one reachable on the water domain is the
        // approach (the Ram's live-geometry discipline, on the
        // domain axis). Land walkers keep the paths below.
        if self.entities[idx].kind.domain() == crate::grid::Domain::Water {
            let (px, py) = (self.entities[idx].pos_x, self.entities[idx].pos_y);
            let approach = self
                .host_exit_points(host)
                .into_iter()
                .find(|p| {
                    self.grid
                        .find_path_for(crate::grid::Domain::Water, (px, py), *p)
                        .is_some()
                });
            match approach {
                Some((gx, gy)) => {
                    self.set_move_order(idx, gx, gy);
                }
                None => {
                    // No reachable water standing point: aim at
                    // the host center's water edge — the arrival
                    // test in the garrison tick reads the live
                    // footprint distance, not the order's end.
                    if let Some((_, bx, by, _)) = self.host_geometry(host) {
                        self.set_move_order(idx, bx, by);
                    }
                }
            }
            return true;
        }
        // Walk to a standing point beside the host.
        let approach = match host {
            GarrisonRef::Building(bid) => match self.building_index(bid) {
                Some(bi) => {
                    let b = &self.buildings[bi];
                    let (w, h) = b.footprint_dims();
                    self.approach_point(idx, b.cell_x, b.cell_y, w, h)
                }
                None => None,
            },
            // The Town Center: walk to a ring point around it.
            // The points are recomputed every call, so the walker
            // meets the host where it stands.
            GarrisonRef::TownCenter(_) => self
                .host_exit_points(host)
                .into_iter()
                .find(|p| {
                    let (px, py) = (self.entities[idx].pos_x, self.entities[idx].pos_y);
                    self.grid.find_path((px, py), *p).is_some()
                }),
            // GAR-10: the Ram is met at a point beside its LIVE
            // position (see `ram_approach_point`) — ring cells
            // around its cell would leave the walker up to a
            // diagonal cell away, outside the arrival radius.
            GarrisonRef::Unit(_) => self.ram_approach_point(idx, host),
        };
        match approach {
            Some((px, py)) => {
                self.set_move_order(idx, px, py);
            }
            None => {
                // Crowded site: aim at the host's east edge point;
                // the arrival check in the garrison tick certifies
                // entry from beside the footprint.
                if let Some((_, bx, by, (w, _))) = self.host_geometry(host) {
                    let half = I16F16::from_num(w as i32 * 2) + I16F16::from_num(2);
                    self.set_move_order(idx, bx + half, by);
                }
            }
        }
        true
    }

    /// A standing point beside a Battering Ram's LIVE position
    /// for the walker at entity-index `idx` (GAR-10): the four
    /// compass points at (radius + 1.0) from the Ram's center, in
    /// fixed order (east, west, south, north), the first whose
    /// cell is unblocked and reachable; failing all four, the
    /// point on the walker's own approach line at the same
    /// distance. Standing there, the walker's distance to the
    /// Ram's collision circle is ~1.0 — inside the arrival
    /// radius by construction, wherever the Ram has driven to.
    fn ram_approach_point(
        &self,
        idx: usize,
        host: GarrisonRef,
    ) -> Option<(I16F16, I16F16)> {
        let uid = match host {
            GarrisonRef::Unit(uid) => uid,
            _ => return None,
        };
        let ei = self.entity_index(uid)?;
        let ram = &self.entities[ei];
        if ram.dead || ram.kind != EntityKind::BatteringRam {
            return None;
        }
        let (rx, ry) = (ram.pos_x, ram.pos_y);
        let reach = crate::units::spec(EntityKind::BatteringRam).radius + I16F16::from_num(1);
        let (px, py) = (self.entities[idx].pos_x, self.entities[idx].pos_y);
        for (ox, oy) in [
            (reach, I16F16::ZERO),
            (-reach, I16F16::ZERO),
            (I16F16::ZERO, reach),
            (I16F16::ZERO, -reach),
        ] {
            let p = (rx + ox, ry + oy);
            let (cx, cy) = self.grid.world_to_cell(p.0, p.1);
            if cx < self.grid.width()
                && cy < self.grid.width()
                && !self.grid.is_blocked(cx, cy)
                && self.grid.find_path((px, py), p).is_some()
            {
                return Some(p);
            }
        }
        // Fallback: the point on the walker's own line at the
        // same reach (the move-order machinery snaps or fails
        // it, and the garrison tick re-approaches next tick).
        let (dx, dy) = (px - rx, py - ry);
        let len = crate::steer::vec_len(dx, dy);
        if len == I16F16::ZERO {
            return Some((rx + reach, ry));
        }
        let k = reach / len;
        Some((rx + dx * k, ry + dy * k))
    }

    pub(crate) fn issue_garrison_building(&mut self, entity: u32, building: u32) {
        if let Some(idx) = self.entity_index(entity) {
            self.apply_garrison_order(idx, GarrisonRef::Building(building), false);
        }
    }

    pub(crate) fn issue_garrison_tc(&mut self, entity: u32, tc: u32) {
        if let Some(idx) = self.entity_index(entity) {
            self.apply_garrison_order(idx, GarrisonRef::TownCenter(tc), false);
        }
    }

    /// GAR-10: order a foot unit to garrison inside an own
    /// Battering Ram. Direct orders only — production-style
    /// (rally) entry does not exist for Rams.
    pub(crate) fn issue_garrison_unit(&mut self, entity: u32, host: u32) {
        if let Some(idx) = self.entity_index(entity) {
            self.apply_garrison_order(idx, GarrisonRef::Unit(host), false);
        }
    }

    // ---- ejection (GAR-03) --------------------------------------

    /// Place one garrisoned unit of `host` at an exit point, idle
    /// and unharmed. `slot` spreads simultaneous ejections over the
    /// exit points in order.
    fn place_at_exit(&mut self, idx: usize, host: GarrisonRef, slot: usize) {
        let points = self.host_exit_points(host);
        if !points.is_empty() {
            let (px, py) = points[slot % points.len()];
            let e = &mut self.entities[idx];
            e.pos_x = px;
            e.pos_y = py;
        }
        let e = &mut self.entities[idx];
        e.garrisoned_in = None;
        e.garrison_target = None;
        e.garrison_prod_entry = false;
        e.garrison_heal_remainder = 0;
        e.order = None;
        e.vel_x = I16F16::ZERO;
        e.vel_y = I16F16::ZERO;
        e.task = Task::Idle;
        e.task_node = None;
        e.task_building = None;
        e.task_dropoff = None;
        e.clear_combat();
    }

    /// Eject a host's whole garrison, unharmed, beside it (GAR-03):
    /// used by destruction, by the ≤20% HP rule, and by voluntary
    /// ungarrisoning alike.
    pub(crate) fn eject_host(&mut self, host: GarrisonRef) {
        let ids = self.host_garrison(host);
        if ids.is_empty() {
            return;
        }
        match host {
            GarrisonRef::Building(bid) => {
                if let Some(bi) = self.building_index(bid) {
                    self.buildings[bi].garrison.clear();
                }
            }
            GarrisonRef::TownCenter(tc) => {
                if let Some(si) = self.tc_state_index(tc) {
                    self.tc_states[si].garrison.clear();
                }
            }
            GarrisonRef::Unit(uid) => {
                if let Some(ei) = self.entity_index(uid) {
                    self.entities[ei].garrison.clear();
                }
            }
        }
        for (slot, id) in ids.iter().enumerate() {
            if let Some(idx) = self.entity_index(*id) {
                if !self.entities[idx].dead {
                    self.place_at_exit(idx, host, slot);
                } else {
                    self.entities[idx].garrisoned_in = None;
                }
            }
        }
        self.recompute_garrison_arrows(host);
    }

    /// Remove ONE unit from its host (the Town Bell's restore path
    /// ejects bell villagers individually), placing it at the exit.
    /// `slot` spreads simultaneous ejections over the host's exit
    /// points in order, exactly as `eject_host` does — the bell
    /// path used to pass slot 0 for every villager, so a whole
    /// shelter emptied onto ONE point (live report 2026-10-31:
    /// villagers occupying the same space after the bell).
    fn eject_one(&mut self, idx: usize, slot: usize) {
        let host = match self.entities[idx].garrisoned_in {
            Some(h) => h,
            None => return,
        };
        let id = self.entities[idx].id;
        match host {
            GarrisonRef::Building(bid) => {
                if let Some(bi) = self.building_index(bid) {
                    self.buildings[bi].garrison.retain(|&g| g != id);
                }
            }
            GarrisonRef::TownCenter(tc) => {
                if let Some(si) = self.tc_state_index(tc) {
                    self.tc_states[si].garrison.retain(|&g| g != id);
                }
            }
            GarrisonRef::Unit(uid) => {
                if let Some(ei) = self.entity_index(uid) {
                    self.entities[ei].garrison.retain(|&g| g != id);
                }
            }
        }
        self.place_at_exit(idx, host, slot);
        self.recompute_garrison_arrows(host);
    }

    pub(crate) fn issue_ungarrison_building(&mut self, building: u32) {
        self.eject_host(GarrisonRef::Building(building));
    }

    pub(crate) fn issue_ungarrison_tc(&mut self, tc: u32) {
        self.eject_host(GarrisonRef::TownCenter(tc));
    }

    /// GAR-10: voluntarily ungarrison a Battering Ram — every
    /// passenger steps out at the ring around its current
    /// position, idle and unharmed.
    pub(crate) fn issue_ungarrison_unit(&mut self, host: u32) {
        self.eject_host(GarrisonRef::Unit(host));
    }

    // ---- the garrison tick ---------------------------------------

    /// Per-tick garrison work, in fixed order: arrivals enter,
    /// the ≤20% HP rule ejects (GAR-03), shelter healing accrues
    /// (GAR-04). Deterministic by construction (entity-id and
    /// building-id sweeps only).
    pub(crate) fn garrison_tick(&mut self) {
        // Arrivals.
        for idx in 0..self.entities.len() {
            let host = match self.entities[idx].garrison_target {
                Some(h) => h,
                None => continue,
            };
            if self.entities[idx].dead || self.entities[idx].garrisoned_in.is_some() {
                self.entities[idx].garrison_target = None;
                continue;
            }
            let entity = self.entities[idx].id;
            let prod = self.entities[idx].garrison_prod_entry;
            if !self.can_garrison(entity, host, prod) {
                // Host fell, filled, or dropped to ≤20% HP on the
                // way: the order ends and the unit stands idle.
                let e = &mut self.entities[idx];
                e.garrison_target = None;
                e.garrison_prod_entry = false;
                e.order = None;
                e.vel_x = I16F16::ZERO;
                e.vel_y = I16F16::ZERO;
                continue;
            }
            let (px, py) = (self.entities[idx].pos_x, self.entities[idx].pos_y);
            let arrived = self
                .host_edge_dist(host, px, py)
                .map(|d| d <= GARRISON_ARRIVE)
                .unwrap_or(false);
            if arrived {
                self.enter_garrison(idx, host);
            } else if matches!(host, GarrisonRef::Unit(_))
                && self.entities[idx].order.is_none()
            {
                // GAR-10: the Ram moved while the walker walked
                // (or its path failed) — re-approach from the
                // Ram's CURRENT position instead of standing
                // forever beside where it used to be. The walk
                // re-issues only once the previous one finished,
                // so a walker still en route is left alone.
                if let Some((gx, gy)) = self.ram_approach_point(idx, host) {
                    self.set_move_order(idx, gx, gy);
                }
            }
        }
        // ≤20% HP ejection (GAR-03). Building and Town Center
        // hosts only, deliberately: GAR-10 gives the Ram NO
        // ≤20% rule — its passengers eject only on destruction
        // (the death sweep in `combat.rs`) or on a voluntary
        // ungarrison order.
        let mut hosts: Vec<GarrisonRef> = Vec::new();
        for b in &self.buildings {
            if !b.garrison.is_empty() {
                hosts.push(GarrisonRef::Building(b.id));
            }
        }
        for s in &self.tc_states {
            if !s.garrison.is_empty() {
                hosts.push(GarrisonRef::TownCenter(s.tc_id));
            }
        }
        for host in hosts {
            if self.host_at_or_below_fifth(host) {
                self.eject_host(host);
            }
        }
        // Shelter healing (GAR-04: base rates, ×6 with the
        // host owner's Herbal Medicine — see `host_heal_rate`).
        for idx in 0..self.entities.len() {
            let host = match self.entities[idx].garrisoned_in {
                Some(h) => h,
                None => continue,
            };
            if self.entities[idx].dead {
                continue;
            }
            let rate = self.host_heal_rate(host);
            if rate <= 0 {
                continue;
            }
            let max_hp = I16F16::from_num(self.unit_stats(idx).max_hp);
            let e = &mut self.entities[idx];
            if e.hp >= max_hp {
                e.garrison_heal_remainder = 0;
                continue;
            }
            let total = e.garrison_heal_remainder + rate * 65_536;
            let heal_bits = total / 3600;
            e.garrison_heal_remainder = total % 3600;
            e.hp += I16F16::from_bits(heal_bits as i32);
            if e.hp > max_hp {
                e.hp = max_hp;
            }
        }
    }

    fn enter_garrison(&mut self, idx: usize, host: GarrisonRef) {
        let id = self.entities[idx].id;
        match host {
            GarrisonRef::Building(bid) => {
                if let Some(bi) = self.building_index(bid) {
                    self.buildings[bi].garrison.push(id);
                }
            }
            GarrisonRef::TownCenter(tc) => {
                if let Some(si) = self.tc_state_index(tc) {
                    self.tc_states[si].garrison.push(id);
                }
            }
            GarrisonRef::Unit(uid) => {
                if let Some(ei) = self.entity_index(uid) {
                    self.entities[ei].garrison.push(id);
                }
            }
        }
        {
            let e = &mut self.entities[idx];
            e.garrisoned_in = Some(host);
            e.garrison_target = None;
            e.garrison_prod_entry = false;
            e.garrison_heal_remainder = 0;
            e.order = None;
            e.vel_x = I16F16::ZERO;
            e.vel_y = I16F16::ZERO;
            e.task = Task::Idle;
            e.task_node = None;
            e.task_building = None;
            e.task_dropoff = None;
            e.clear_combat();
        }
        self.recompute_garrison_arrows(host);
    }

    // ---- Town Bell (GAR-07) --------------------------------------

    pub(crate) fn issue_town_bell(&mut self, tc: u32) {
        let si = match self.tc_state_index(tc) {
            Some(si) => si,
            None => return,
        };
        let owner = match self.entity_index(tc) {
            Some(ei) if !self.entities[ei].dead => self.entities[ei].owner,
            _ => return,
        };
        if !self.tc_states[si].bell_active {
            // Ring: send every own villager within 23 tiles to the
            // nearest shelter, snapshotting task + position. The
            // sweep runs in entity-id order (determinism).
            let (tcx, tcy) = match self.entity_index(tc) {
                Some(ei) => (self.entities[ei].pos_x, self.entities[ei].pos_y),
                None => return,
            };
            self.tc_states[si].bell_active = true;
            let mut assigned: Vec<(GarrisonRef, u32)> = Vec::new();
            let villagers: Vec<usize> = (0..self.entities.len())
                .filter(|&idx| {
                    let e = &self.entities[idx];
                    e.kind == EntityKind::Villager
                        && e.owner == owner
                        && !e.dead
                        && e.garrisoned_in.is_none()
                        // Already holding a snapshot: this villager
                        // answers to the bell that took it (possibly
                        // still walking to that bell's shelter). A
                        // second TC's ring must not steal it and
                        // overwrite the snapshot with its zeroed
                        // walk state (GAR-07).
                        && e.bell_snapshot.is_none()
                        && crate::steer::vec_len(e.pos_x - tcx, e.pos_y - tcy)
                            <= TOWN_BELL_RADIUS
                })
                .collect();
            for idx in villagers {
                // Nearest shelter with room: own Town Centers
                // (tc-state order), then own defensive buildings
                // (id order); strictly-nearer replaces.
                let (px, py) = (self.entities[idx].pos_x, self.entities[idx].pos_y);
                let mut best: Option<(i64, GarrisonRef)> = None;
                let mut shelters: Vec<GarrisonRef> = Vec::new();
                for s in &self.tc_states {
                    shelters.push(GarrisonRef::TownCenter(s.tc_id));
                }
                for b in &self.buildings {
                    if b.kind.is_defensive_garrison() {
                        shelters.push(GarrisonRef::Building(b.id));
                    }
                }
                for host in shelters {
                    let (howner, _, _, _) = match self.host_geometry(host) {
                        Some(g) => g,
                        None => continue,
                    };
                    if howner != owner || !self.host_complete(host) {
                        continue;
                    }
                    if self.host_at_or_below_fifth(host) {
                        continue;
                    }
                    let cap = match self.host_capacity(host) {
                        Some(c) => c,
                        None => continue,
                    };
                    let used = self.host_garrison(host).len() as u32
                        + assigned
                            .iter()
                            .find(|(h, _)| *h == host)
                            .map(|(_, n)| *n)
                            .unwrap_or(0);
                    if used >= cap {
                        continue;
                    }
                    let d = match self.host_edge_dist(host, px, py) {
                        Some(d) => d,
                        None => continue,
                    };
                    let db = d.to_bits() as i64;
                    let key = db * db;
                    if best.map(|(bk, _)| key < bk).unwrap_or(true) {
                        best = Some((key, host));
                    }
                }
                let host = match best {
                    Some((_, h)) => h,
                    None => continue, // no shelter with room: stays at work
                };
                {
                    let e = &mut self.entities[idx];
                    e.bell_snapshot = Some(crate::entity::BellSnapshot {
                        pos_x: e.pos_x,
                        pos_y: e.pos_y,
                        task: e.task,
                        task_node: e.task_node,
                        task_building: e.task_building,
                        bell_tc: tc,
                    });
                }
                if self.apply_garrison_order(idx, host, false) {
                    match assigned.iter_mut().find(|(h, _)| *h == host) {
                        Some((_, n)) => *n += 1,
                        None => assigned.push((host, 1)),
                    }
                } else {
                    self.entities[idx].bell_snapshot = None;
                }
            }
        } else {
            // Ring again — "back to work": ungarrison the bell
            // villagers and restore each snapshot (id order).
            self.tc_states[si].bell_active = false;
            // Only THIS bell's own villagers: a snapshot names the
            // TC whose ring took it, and another TC's ring cycle
            // must leave both the snapshot and that TC's bell
            // state untouched (GAR-07).
            let held: Vec<usize> = (0..self.entities.len())
                .filter(|&idx| {
                    self.entities[idx].owner == owner
                        && matches!(
                            self.entities[idx].bell_snapshot,
                            Some(s) if s.bell_tc == tc
                        )
                        && !self.entities[idx].dead
                })
                .collect();
            for (slot, idx) in held.into_iter().enumerate() {
                let snap = self.entities[idx].bell_snapshot.take().expect("filtered");
                if self.entities[idx].garrisoned_in.is_some() {
                    self.eject_one(idx, slot);
                } else {
                    // Still walking to shelter when the second ring
                    // landed: cancel the walk.
                    let e = &mut self.entities[idx];
                    e.garrison_target = None;
                    e.garrison_prod_entry = false;
                    e.order = None;
                    e.vel_x = I16F16::ZERO;
                    e.vel_y = I16F16::ZERO;
                }
                // Restore the snapshot task where it still stands;
                // otherwise walk back to the snapshot position.
                let restored = match snap.task {
                    Task::ToNode | Task::Gathering | Task::Returning => match snap.task_node {
                        Some(nid) if self.live_node_pos(nid).is_some() => {
                            self.begin_gather(idx, nid);
                            true
                        }
                        _ => false,
                    },
                    Task::ToBuild | Task::Building => match snap.task_building {
                        Some(bid) => match self.building_index(bid) {
                            Some(bi) if !self.buildings[bi].complete => {
                                self.assign_builder(idx, bid);
                                true
                            }
                            _ => false,
                        },
                        None => false,
                    },
                    Task::Repair { building } => self.apply_repair(idx, building),
                    // Package J: a villager sheltered mid-TC-repair
                    // resumes it on the second ring, through the
                    // same apply path as its snapshot.
                    Task::RepairTc { tc } => self.apply_repair_tc(idx, tc),
                    Task::Idle => false,
                };
                if !restored {
                    self.set_move_order(idx, snap.pos_x, snap.pos_y);
                }
            }
        }
    }

    // ---- rally-garrison (GAR-08) ---------------------------------

    /// The garrison host a rally point at `(rx, ry)` sits on, for a
    /// unit owned by the rallying player: the first standing,
    /// complete building (id order) whose footprint contains the
    /// point and that would take this unit, then Town Centers the
    /// same way. `None` when the point is on open ground, on a
    /// non-garrisonable building, or on a full/damaged host.
    pub(crate) fn rally_garrison_host(
        &self,
        idx: usize,
        rx: I16F16,
        ry: I16F16,
    ) -> Option<GarrisonRef> {
        let (owner, kind) = (self.entities[idx].owner, self.entities[idx].kind);
        let id = self.entities[idx].id;
        for b in &self.buildings {
            if b.owner != owner || !b.complete || b.kind.garrison_capacity().is_none() {
                continue;
            }
            let (hx, hy) = b.half_extents();
            // Boundary is NOT inside: a rally point exactly on the
            // footprint edge is open ground (a walk, SEL-13) — the
            // pre-P3b TC rally test rallies exactly 8 units east of
            // the TC, on its footprint edge, and must keep walking.
            if (rx - b.pos_x).abs() >= hx || (ry - b.pos_y).abs() >= hy {
                continue;
            }
            let host = GarrisonRef::Building(b.id);
            let prod = b.kind.is_production_garrison();
            if self.can_garrison(id, host, prod) {
                return Some(host);
            }
        }
        for s in &self.tc_states {
            let host = GarrisonRef::TownCenter(s.tc_id);
            let (_, bx, by, _) = match self.host_geometry(host) {
                Some(g) => g,
                None => continue,
            };
            let half = I16F16::from_num(8);
            if (rx - bx).abs() >= half || (ry - by).abs() >= half {
                continue;
            }
            if self.can_garrison(id, host, false) {
                return Some(host);
            }
        }
        let _ = kind;
        None
    }

    // ---- client queries ------------------------------------------

    /// Entities garrisoned in a placed building (0 if unknown).
    pub fn garrison_count_building(&self, building: u32) -> u32 {
        self.host_garrison(GarrisonRef::Building(building)).len() as u32
    }

    /// Entities garrisoned in a Town Center (0 if unknown).
    pub fn garrison_count_tc(&self, tc: u32) -> u32 {
        self.host_garrison(GarrisonRef::TownCenter(tc)).len() as u32
    }

    /// Entities garrisoned in a Battering Ram (0 if unknown)
    /// (Castle P4a, GAR-10).
    pub fn garrison_count_unit(&self, host: u32) -> u32 {
        self.host_garrison(GarrisonRef::Unit(host)).len() as u32
    }

    /// A placed building's stored GAR-05 arrow total.
    pub fn garrison_arrows_building(&self, building: u32) -> u32 {
        match self.building_index(building) {
            Some(bi) => self.buildings[bi].garrison_arrows,
            None => 0,
        }
    }

    /// A Town Center's stored GAR-05/06 arrow total.
    pub fn garrison_arrows_tc(&self, tc: u32) -> u32 {
        match self.tc_state_index(tc) {
            Some(si) => self.tc_states[si].garrison_arrows,
            None => 0,
        }
    }

    /// Whether a Town Center's bell is currently rung (GAR-07).
    pub fn tc_bell_active(&self, tc: u32) -> bool {
        match self.tc_state_index(tc) {
            Some(si) => self.tc_states[si].bell_active,
            None => false,
        }
    }

    /// Whether the unit may be ordered to garrison in the building
    /// (the client's garrison-order gate, SEL-11).
    pub fn can_garrison_building(&self, entity: u32, building: u32) -> bool {
        self.can_garrison(entity, GarrisonRef::Building(building), false)
    }

    /// Whether the unit may be ordered to garrison in the Town
    /// Center (the client's garrison-order gate, SEL-11).
    pub fn can_garrison_tc(&self, entity: u32, tc: u32) -> bool {
        self.can_garrison(entity, GarrisonRef::TownCenter(tc), false)
    }

    /// Whether the unit may be ordered to garrison in the
    /// Battering Ram `host` (Castle P4a, GAR-10 — the client's
    /// garrison-order gate, SEL-11).
    pub fn can_garrison_unit(&self, entity: u32, host: u32) -> bool {
        self.can_garrison(entity, GarrisonRef::Unit(host), false)
    }

    /// Whether a Town Bell ring would take effect at this TC.
    pub fn can_town_bell(&self, tc: u32) -> bool {
        self.tc_state_index(tc).is_some()
            && matches!(self.entity_index(tc), Some(ei) if !self.entities[ei].dead)
    }
}
