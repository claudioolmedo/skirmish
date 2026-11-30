//! MAP-02 tests (map sizes): Tiny stays byte-identical, Small
//! (144×144), Medium (168×168), Large (200×200) and Huge
//! (240×240) generate, validate and play — the first four slices
//! of the larger-sizes front. The per-start package is the same on
//! every size (DE deals the same start package); what scales is
//! the canvas (dimensions, start separation, elevation budget,
//! neutral-forest count by area) and the victory countdown,
//! which reads the size's row of VIC-02's table (200 years on
//! Tiny, Small, Medium, Large and Huge alike — 60,000 ticks).

use crate::build::{Building, BuildingKind};
use crate::econ::NodeKind;
use crate::entity::{EntityKind, OWNER_PLAYER};
use crate::mapgen::{generate, generate_for_sized, validate, MapKind};
use crate::{
    MapSize, MatchMode, MatchState, Sim, TeamSettings, VictorySettings,
    RELIC_VICTORY_DURATION_TICKS,
};
use fixed::types::I16F16;

fn count_kind(nodes: &[(NodeKind, u32, u32)], kind: NodeKind) -> usize {
    nodes.iter().filter(|&&(k, _, _)| k == kind).count()
}

fn count_animal(animals: &[(EntityKind, u32, u32)], kind: EntityKind) -> usize {
    animals.iter().filter(|&&(k, _, _)| k == kind).count()
}

fn cheb(ax: u32, ay: u32, bx: u32, by: u32) -> u32 {
    ax.abs_diff(bx).max(ay.abs_diff(by))
}

#[test]
fn tiny_generation_unchanged() {
    // The sized entry point at Tiny is exactly the historical
    // generator: same seed, byte-identical map (grid included).
    for seed in [42u64, 1, 7, 12345] {
        let sized = generate_for_sized(MapKind::Arabia, MapSize::Tiny, seed);
        let plain = generate(seed);
        assert_eq!(sized, plain, "Tiny must stay byte-identical (seed {seed})");
        assert_eq!((sized.grid.width(), sized.grid.height()), (120, 120));
    }
}

#[test]
fn small_world_is_144_and_validates() {
    for seed in [42u64, 1, 7] {
        let m = generate_for_sized(MapKind::Arabia, MapSize::Small, seed);
        assert_eq!((m.grid.width(), m.grid.height()), (144, 144));
        assert!(validate(&m), "Small map must validate (seed {seed})");
        assert_eq!(m.relics.len(), 5, "five relics on every 2-player size");
        // The per-start package is identical on every size.
        for pkg in &m.starts {
            assert_eq!(count_kind(&pkg.nodes, NodeKind::BerryBush), 6);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::GoldMine), 15);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::StoneMine), 9);
            // Trees: 3 stragglers + main woodline (≥22 by the
            // generator's own floor) + second woodline (≥9).
            assert!(count_kind(&pkg.nodes, NodeKind::Tree) >= 34);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Sheep), 8);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Boar), 2);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Deer), 6);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Wolf), 3);
        }
        // Start B is start A's exact 180° mirror (counts and
        // distances), and the relic race is exactly fair.
        let (a, b) = (&m.starts[0], &m.starts[1]);
        let mirror = |x: u32, y: u32| (143 - x, 143 - y);
        for &(kind, x, y) in &a.nodes {
            assert!(b.nodes.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        for &(kind, x, y) in &a.animals {
            assert!(b.animals.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        let mut da: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, a.tc_cell.0, a.tc_cell.1))
            .collect();
        let mut db: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, b.tc_cell.0, b.tc_cell.1))
            .collect();
        da.sort_unstable();
        db.sort_unstable();
        assert_eq!(da, db, "relic distance multisets must match");
        // Start separation grows with the map: the Town Centers
        // sit in the scaled west-half band, not the Tiny one.
        let (tx, ty) = a.tc_cell;
        assert!((21..45).contains(&tx), "TC x in the scaled band, got {tx}");
        assert!((36..108).contains(&ty), "TC y in the scaled band, got {ty}");
        // One neutral forest, as on Tiny (144²/120² = 1.44 → 1).
        assert!(!m.neutral_nodes.is_empty());
        assert!(m
            .neutral_nodes
            .iter()
            .all(|&(k, _, _)| k == NodeKind::Tree || k.is_fish()));
    }
}

#[test]
fn small_world_deterministic() {
    let a = generate_for_sized(MapKind::Arabia, MapSize::Small, 42);
    let b = generate_for_sized(MapKind::Arabia, MapSize::Small, 42);
    assert_eq!(a, b, "same seed must produce a byte-identical Small map");
    let c = generate_for_sized(MapKind::Arabia, MapSize::Small, 43);
    assert_ne!(a, c, "different seeds must produce different Small maps");
}

#[test]
fn medium_world_is_168_and_validates() {
    for seed in [42u64, 1, 7] {
        let m = generate_for_sized(MapKind::Arabia, MapSize::Medium, seed);
        assert_eq!((m.grid.width(), m.grid.height()), (168, 168));
        assert!(validate(&m), "Medium map must validate (seed {seed})");
        assert_eq!(m.relics.len(), 5, "five relics on every 2-player size");
        // The per-start package is identical on every size.
        for pkg in &m.starts {
            assert_eq!(count_kind(&pkg.nodes, NodeKind::BerryBush), 6);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::GoldMine), 15);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::StoneMine), 9);
            // Trees: 3 stragglers + main woodline (≥22 by the
            // generator's own floor) + second woodline (≥9).
            assert!(count_kind(&pkg.nodes, NodeKind::Tree) >= 34);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Sheep), 8);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Boar), 2);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Deer), 6);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Wolf), 3);
        }
        // Start B is start A's exact 180° mirror (counts and
        // distances), and the relic race is exactly fair.
        let (a, b) = (&m.starts[0], &m.starts[1]);
        let mirror = |x: u32, y: u32| (167 - x, 167 - y);
        for &(kind, x, y) in &a.nodes {
            assert!(b.nodes.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        for &(kind, x, y) in &a.animals {
            assert!(b.animals.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        let mut da: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, a.tc_cell.0, a.tc_cell.1))
            .collect();
        let mut db: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, b.tc_cell.0, b.tc_cell.1))
            .collect();
        da.sort_unstable();
        db.sort_unstable();
        assert_eq!(da, db, "relic distance multisets must match");
        // Start separation grows with the map: the Town Centers
        // sit in the scaled west-half band, not the Tiny one.
        // Medium: (25 + below(28), 42 + below(84)).
        let (tx, ty) = a.tc_cell;
        assert!((25..53).contains(&tx), "TC x in the scaled band, got {tx}");
        assert!((42..126).contains(&ty), "TC y in the scaled band, got {ty}");
        // Two neutral forests on Medium (168²/120² = 1.96 → 2);
        // the count itself is pinned by `neutral_forest_count`
        // in mapgen's own tests — here the dressing must exist
        // and be trees (or pond fish) only.
        assert!(!m.neutral_nodes.is_empty());
        assert!(m
            .neutral_nodes
            .iter()
            .all(|&(k, _, _)| k == NodeKind::Tree || k.is_fish()));
    }
}

#[test]
fn medium_world_deterministic() {
    let a = generate_for_sized(MapKind::Arabia, MapSize::Medium, 42);
    let b = generate_for_sized(MapKind::Arabia, MapSize::Medium, 42);
    assert_eq!(a, b, "same seed must produce a byte-identical Medium map");
    let c = generate_for_sized(MapKind::Arabia, MapSize::Medium, 43);
    assert_ne!(a, c, "different seeds must produce different Medium maps");
}

#[test]
fn large_world_is_200_and_validates() {
    for seed in [42u64, 1, 7] {
        let m = generate_for_sized(MapKind::Arabia, MapSize::Large, seed);
        assert_eq!((m.grid.width(), m.grid.height()), (200, 200));
        assert!(validate(&m), "Large map must validate (seed {seed})");
        assert_eq!(m.relics.len(), 5, "five relics on every 2-player size");
        // The per-start package is identical on every size.
        for pkg in &m.starts {
            assert_eq!(count_kind(&pkg.nodes, NodeKind::BerryBush), 6);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::GoldMine), 15);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::StoneMine), 9);
            // Trees: 3 stragglers + main woodline (≥22 by the
            // generator's own floor) + second woodline (≥9).
            assert!(count_kind(&pkg.nodes, NodeKind::Tree) >= 34);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Sheep), 8);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Boar), 2);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Deer), 6);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Wolf), 3);
        }
        // Start B is start A's exact 180° mirror (counts and
        // distances), and the relic race is exactly fair.
        let (a, b) = (&m.starts[0], &m.starts[1]);
        let mirror = |x: u32, y: u32| (199 - x, 199 - y);
        for &(kind, x, y) in &a.nodes {
            assert!(b.nodes.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        for &(kind, x, y) in &a.animals {
            assert!(b.animals.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        let mut da: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, a.tc_cell.0, a.tc_cell.1))
            .collect();
        let mut db: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, b.tc_cell.0, b.tc_cell.1))
            .collect();
        da.sort_unstable();
        db.sort_unstable();
        assert_eq!(da, db, "relic distance multisets must match");
        // Start separation grows with the map: the Town Centers
        // sit in the scaled west-half band, not the Tiny one.
        // Large: (30 + below(33), 50 + below(100)).
        let (tx, ty) = a.tc_cell;
        assert!((30..63).contains(&tx), "TC x in the scaled band, got {tx}");
        assert!((50..150).contains(&ty), "TC y in the scaled band, got {ty}");
        // Three neutral forests on Large (200²/120² = 2.78 → 3);
        // the count itself is pinned by `neutral_forest_count`
        // in mapgen's own tests — here the dressing must exist
        // and be trees (or pond fish) only.
        assert!(!m.neutral_nodes.is_empty());
        assert!(m
            .neutral_nodes
            .iter()
            .all(|&(k, _, _)| k == NodeKind::Tree || k.is_fish()));
    }
}

#[test]
fn large_world_deterministic() {
    let a = generate_for_sized(MapKind::Arabia, MapSize::Large, 42);
    let b = generate_for_sized(MapKind::Arabia, MapSize::Large, 42);
    assert_eq!(a, b, "same seed must produce a byte-identical Large map");
    let c = generate_for_sized(MapKind::Arabia, MapSize::Large, 43);
    assert_ne!(a, c, "different seeds must produce different Large maps");
}

#[test]
fn huge_world_is_240_and_validates() {
    for seed in [42u64, 1, 7] {
        let m = generate_for_sized(MapKind::Arabia, MapSize::Huge, seed);
        assert_eq!((m.grid.width(), m.grid.height()), (240, 240));
        assert!(validate(&m), "Huge map must validate (seed {seed})");
        assert_eq!(m.relics.len(), 5, "five relics on every 2-player size");
        // The per-start package is identical on every size.
        for pkg in &m.starts {
            assert_eq!(count_kind(&pkg.nodes, NodeKind::BerryBush), 6);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::GoldMine), 15);
            assert_eq!(count_kind(&pkg.nodes, NodeKind::StoneMine), 9);
            // Trees: 3 stragglers + main woodline (≥22 by the
            // generator's own floor) + second woodline (≥9).
            assert!(count_kind(&pkg.nodes, NodeKind::Tree) >= 34);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Sheep), 8);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Boar), 2);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Deer), 6);
            assert_eq!(count_animal(&pkg.animals, EntityKind::Wolf), 3);
        }
        // Start B is start A's exact 180° mirror (counts and
        // distances), and the relic race is exactly fair.
        let (a, b) = (&m.starts[0], &m.starts[1]);
        let mirror = |x: u32, y: u32| (239 - x, 239 - y);
        for &(kind, x, y) in &a.nodes {
            assert!(b.nodes.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        for &(kind, x, y) in &a.animals {
            assert!(b.animals.contains(&(kind, mirror(x, y).0, mirror(x, y).1)));
        }
        let mut da: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, a.tc_cell.0, a.tc_cell.1))
            .collect();
        let mut db: Vec<u32> = m
            .relics
            .iter()
            .map(|&(x, y)| cheb(x, y, b.tc_cell.0, b.tc_cell.1))
            .collect();
        da.sort_unstable();
        db.sort_unstable();
        assert_eq!(da, db, "relic distance multisets must match");
        // Start separation grows with the map: the Town Centers
        // sit in the scaled west-half band, not the Tiny one.
        // Huge: (36 + below(40), 60 + below(120)).
        let (tx, ty) = a.tc_cell;
        assert!((36..76).contains(&tx), "TC x in the scaled band, got {tx}");
        assert!((60..180).contains(&ty), "TC y in the scaled band, got {ty}");
        // Four neutral forests on Huge (240²/120² = 4.0 → 4);
        // the count itself is pinned by `neutral_forest_count`
        // in mapgen's own tests — here the dressing must exist
        // and be trees (or pond fish) only.
        assert!(!m.neutral_nodes.is_empty());
        assert!(m
            .neutral_nodes
            .iter()
            .all(|&(k, _, _)| k == NodeKind::Tree || k.is_fish()));
    }
}

#[test]
fn huge_world_deterministic() {
    let a = generate_for_sized(MapKind::Arabia, MapSize::Huge, 42);
    let b = generate_for_sized(MapKind::Arabia, MapSize::Huge, 42);
    assert_eq!(a, b, "same seed must produce a byte-identical Huge map");
    let c = generate_for_sized(MapKind::Arabia, MapSize::Huge, 43);
    assert_ne!(a, c, "different seeds must produce different Huge maps");
}

#[test]
fn victory_duration_lookup() {
    // VIC-02's table: Tiny 200 years, Small 200 years, Medium
    // 200 years, Large 200 years, Huge 200 years (the
    // pre-107882 prose rule for the first three; Large and Huge
    // kept at the same value, no value invented — see
    // `MapSize::victory_years`); 1 year = 300 ticks.
    assert_eq!(MapSize::Tiny.victory_years(), 200);
    assert_eq!(MapSize::Small.victory_years(), 200);
    assert_eq!(MapSize::Medium.victory_years(), 200);
    assert_eq!(MapSize::Large.victory_years(), 200);
    assert_eq!(MapSize::Huge.victory_years(), 200);
    assert_eq!(MapSize::Tiny.victory_duration_ticks(), 60_000);
    assert_eq!(MapSize::Small.victory_duration_ticks(), 60_000);
    assert_eq!(MapSize::Medium.victory_duration_ticks(), 60_000);
    assert_eq!(MapSize::Large.victory_duration_ticks(), 60_000);
    assert_eq!(MapSize::Huge.victory_duration_ticks(), 60_000);
    assert_eq!(MapSize::Tiny.tag(), 0);
    assert_eq!(MapSize::Small.tag(), 1);
    assert_eq!(MapSize::Medium.tag(), 2);
    assert_eq!(MapSize::Large.tag(), 3);
    assert_eq!(MapSize::Huge.tag(), 4);
    assert_eq!(MapSize::from_tag(0), Some(MapSize::Tiny));
    assert_eq!(MapSize::from_tag(1), Some(MapSize::Small));
    assert_eq!(MapSize::from_tag(2), Some(MapSize::Medium));
    assert_eq!(MapSize::from_tag(3), Some(MapSize::Large));
    assert_eq!(MapSize::from_tag(4), Some(MapSize::Huge));
    assert_eq!(MapSize::from_tag(5), None);
    assert_eq!(MapSize::from_tiles(120), Some(MapSize::Tiny));
    assert_eq!(MapSize::from_tiles(144), Some(MapSize::Small));
    assert_eq!(MapSize::from_tiles(168), Some(MapSize::Medium));
    assert_eq!(MapSize::from_tiles(200), Some(MapSize::Large));
    assert_eq!(MapSize::from_tiles(240), Some(MapSize::Huge));
    assert!(MapSize::Tiny.is_default());
    assert!(!MapSize::Small.is_default());
    assert!(!MapSize::Medium.is_default());
    assert!(!MapSize::Large.is_default());
    assert!(!MapSize::Huge.is_default());
}

#[test]
fn small_match_reports_its_size_and_grid() {
    let small = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Small);
    assert_eq!(small.map_size(), MapSize::Small);
    assert_eq!((small.grid().width(), small.grid().height()), (144, 144));
    assert_eq!(small.grid().world_half(), I16F16::from_num(288));
    let tiny = Sim::new_match(42, MatchMode::TwoPlayer);
    assert_eq!(tiny.map_size(), MapSize::Tiny);
    assert_eq!((tiny.grid().width(), tiny.grid().height()), (120, 120));
    assert_eq!(tiny.grid().world_half(), I16F16::from_num(240));
}

#[test]
fn medium_match_reports_its_size_and_grid() {
    let medium = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Medium);
    assert_eq!(medium.map_size(), MapSize::Medium);
    assert_eq!((medium.grid().width(), medium.grid().height()), (168, 168));
    assert_eq!(medium.grid().world_half(), I16F16::from_num(336));
}

#[test]
fn large_match_reports_its_size_and_grid() {
    let large = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Large);
    assert_eq!(large.map_size(), MapSize::Large);
    assert_eq!((large.grid().width(), large.grid().height()), (200, 200));
    assert_eq!(large.grid().world_half(), I16F16::from_num(400));
}

#[test]
fn huge_match_reports_its_size_and_grid() {
    let huge = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Huge);
    assert_eq!(huge.map_size(), MapSize::Huge);
    assert_eq!((huge.grid().width(), huge.grid().height()), (240, 240));
    assert_eq!(huge.grid().world_half(), I16F16::from_num(480));
}

#[test]
fn small_save_round_trips() {
    let mut sim = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Small);
    for _ in 0..120 {
        sim.tick();
    }
    let hash = sim.state_hash();
    let bytes = sim.save_game();
    let restored = Sim::load_game(&bytes).expect("a Small save must load");
    assert_eq!(restored.map_size(), MapSize::Small);
    assert_eq!((restored.grid().width(), restored.grid().height()), (144, 144));
    assert_eq!(restored.state_hash(), hash, "hash must survive the round trip");
    // And a Tiny save still loads exactly as before.
    let mut tiny = Sim::new(42);
    for _ in 0..120 {
        tiny.tick();
    }
    let tiny_hash = tiny.state_hash();
    let tiny_bytes = tiny.save_game();
    let tiny_restored = Sim::load_game(&tiny_bytes).expect("a Tiny save must load");
    assert_eq!(tiny_restored.map_size(), MapSize::Tiny);
    assert_eq!(tiny_restored.state_hash(), tiny_hash);
}

#[test]
fn medium_save_round_trips() {
    let mut sim = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Medium);
    for _ in 0..120 {
        sim.tick();
    }
    let hash = sim.state_hash();
    let bytes = sim.save_game();
    let restored = Sim::load_game(&bytes).expect("a Medium save must load");
    assert_eq!(restored.map_size(), MapSize::Medium);
    assert_eq!((restored.grid().width(), restored.grid().height()), (168, 168));
    assert_eq!(restored.state_hash(), hash, "hash must survive the round trip");
}

#[test]
fn large_save_round_trips() {
    let mut sim = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Large);
    for _ in 0..120 {
        sim.tick();
    }
    let hash = sim.state_hash();
    let bytes = sim.save_game();
    let restored = Sim::load_game(&bytes).expect("a Large save must load");
    assert_eq!(restored.map_size(), MapSize::Large);
    assert_eq!((restored.grid().width(), restored.grid().height()), (200, 200));
    assert_eq!(restored.state_hash(), hash, "hash must survive the round trip");
}

#[test]
fn huge_save_round_trips() {
    let mut sim = Sim::new_match_sized(42, MatchMode::TwoPlayer, MapSize::Huge);
    for _ in 0..120 {
        sim.tick();
    }
    let hash = sim.state_hash();
    let bytes = sim.save_game();
    let restored = Sim::load_game(&bytes).expect("a Huge save must load");
    assert_eq!(restored.map_size(), MapSize::Huge);
    assert_eq!((restored.grid().width(), restored.grid().height()), (240, 240));
    assert_eq!(restored.state_hash(), hash, "hash must survive the round trip");
}

// --- Small relic-countdown fixture (VIC-03 on a Small map) ---
// Fixture style follows `victory_relic_tests` (direct records);
// the helpers are copied, not shared, so this module stands alone.

fn relic_settings() -> VictorySettings {
    VictorySettings {
        relic_victory: true,
        ..VictorySettings::conquest()
    }
}

fn placed(sim: &Sim, id: u32, kind: BuildingKind, owner: u8, cell: (u32, u32)) -> Building {
    let size = kind.footprint().w;
    let (x0, y0) = sim.grid().cell_center(cell.0, cell.1);
    let half = I16F16::from_num(size as i32 * 2);
    Building {
        id,
        kind,
        owner,
        hp: I16F16::from_num(kind.max_hp()),
        cell_x: cell.0,
        cell_y: cell.1,
        pos_x: x0 + half - I16F16::from_num(2),
        pos_y: y0 + half - I16F16::from_num(2),
        progress_thirds: kind.build_thirds(),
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
    }
}

fn tc_cell(sim: &Sim, owner: u8) -> (u32, u32) {
    let tc = sim
        .entities()
        .iter()
        .find(|e| e.owner == owner && e.kind == EntityKind::TownCenter)
        .unwrap();
    sim.grid().world_to_cell(tc.pos_x, tc.pos_y)
}

fn add_monastery(sim: &mut Sim, owner: u8, id: u32) -> u32 {
    let (cx, cy) = tc_cell(sim, owner);
    let b = placed(sim, id, BuildingKind::Monastery, owner, (cx + 6, cy + 6));
    sim.buildings.push(b);
    if sim.next_building_id <= id {
        sim.next_building_id = id + 1;
    }
    id
}

fn relic_ids(sim: &Sim) -> Vec<u32> {
    sim.entities()
        .iter()
        .filter(|e| e.kind == EntityKind::Relic && !e.dead)
        .map(|e| e.id)
        .collect()
}

fn give_garrison(sim: &mut Sim, building: u32, relic: u32) {
    let (bx, by) = {
        let b = sim.buildings().iter().find(|b| b.id == building).unwrap();
        (b.pos_x, b.pos_y)
    };
    let b = sim
        .buildings
        .iter_mut()
        .find(|b| b.id == building)
        .unwrap();
    b.relics.push(relic);
    let r = sim.entities.iter_mut().find(|e| e.id == relic).unwrap();
    r.relic_garrisoned_in = Some(building);
    r.pos_x = bx;
    r.pos_y = by;
}

fn settle(sim: &mut Sim, ticks: u64) {
    for _ in 0..ticks {
        sim.tick();
    }
}

fn small_relic_match(seed: u64) -> Sim {
    Sim::with_settings_teams_kind_size(
        seed,
        MatchMode::TwoPlayer,
        relic_settings(),
        TeamSettings::default(),
        MapKind::Arabia,
        MapSize::Small,
    )
}

#[test]
fn small_relic_countdown_runs_the_size_duration() {
    // On a Small map the all-relics hold counts down from the
    // size's 200 years (60,000 ticks) through the size lookup —
    // the live path, not the Tiny constant — and expires into
    // the holder's win.
    let mut sim = small_relic_match(42);
    assert_eq!(sim.map_size(), MapSize::Small);
    let monastery = add_monastery(&mut sim, OWNER_PLAYER, 500);
    for relic in relic_ids(&sim) {
        give_garrison(&mut sim, monastery, relic);
    }
    assert_eq!(sim.relic_countdown(), None);
    settle(&mut sim, 1);
    assert_eq!(
        sim.relic_countdown(),
        Some((OWNER_PLAYER, RELIC_VICTORY_DURATION_TICKS - 1)),
        "one tick of hold leaves duration-1 on Small"
    );
    settle(&mut sim, RELIC_VICTORY_DURATION_TICKS - 1);
    assert_eq!(sim.match_state(), MatchState::Victory);
}

fn medium_relic_match(seed: u64) -> Sim {
    Sim::with_settings_teams_kind_size(
        seed,
        MatchMode::TwoPlayer,
        relic_settings(),
        TeamSettings::default(),
        MapKind::Arabia,
        MapSize::Medium,
    )
}

#[test]
fn medium_relic_countdown_runs_the_size_duration() {
    // On a Medium map the all-relics hold counts down from the
    // size's 200 years (60,000 ticks) through the size lookup —
    // the live path, not the Tiny constant — and expires into
    // the holder's win.
    let mut sim = medium_relic_match(42);
    assert_eq!(sim.map_size(), MapSize::Medium);
    let monastery = add_monastery(&mut sim, OWNER_PLAYER, 500);
    for relic in relic_ids(&sim) {
        give_garrison(&mut sim, monastery, relic);
    }
    assert_eq!(sim.relic_countdown(), None);
    settle(&mut sim, 1);
    assert_eq!(
        sim.relic_countdown(),
        Some((OWNER_PLAYER, RELIC_VICTORY_DURATION_TICKS - 1)),
        "one tick of hold leaves duration-1 on Medium"
    );
    settle(&mut sim, RELIC_VICTORY_DURATION_TICKS - 1);
    assert_eq!(sim.match_state(), MatchState::Victory);
}

fn large_relic_match(seed: u64) -> Sim {
    Sim::with_settings_teams_kind_size(
        seed,
        MatchMode::TwoPlayer,
        relic_settings(),
        TeamSettings::default(),
        MapKind::Arabia,
        MapSize::Large,
    )
}

#[test]
fn large_relic_countdown_runs_the_size_duration() {
    // On a Large map the all-relics hold counts down from the
    // size's 200 years (60,000 ticks) through the size lookup —
    // the live path, not the Tiny constant — and expires into
    // the holder's win.
    let mut sim = large_relic_match(42);
    assert_eq!(sim.map_size(), MapSize::Large);
    let monastery = add_monastery(&mut sim, OWNER_PLAYER, 500);
    for relic in relic_ids(&sim) {
        give_garrison(&mut sim, monastery, relic);
    }
    assert_eq!(sim.relic_countdown(), None);
    settle(&mut sim, 1);
    assert_eq!(
        sim.relic_countdown(),
        Some((OWNER_PLAYER, RELIC_VICTORY_DURATION_TICKS - 1)),
        "one tick of hold leaves duration-1 on Large"
    );
    settle(&mut sim, RELIC_VICTORY_DURATION_TICKS - 1);
    assert_eq!(sim.match_state(), MatchState::Victory);
}

fn huge_relic_match(seed: u64) -> Sim {
    Sim::with_settings_teams_kind_size(
        seed,
        MatchMode::TwoPlayer,
        relic_settings(),
        TeamSettings::default(),
        MapKind::Arabia,
        MapSize::Huge,
    )
}

#[test]
fn huge_relic_countdown_runs_the_size_duration() {
    // On a Huge map the all-relics hold counts down from the
    // size's 200 years (60,000 ticks) through the size lookup —
    // the live path, not the Tiny constant — and expires into
    // the holder's win.
    let mut sim = huge_relic_match(42);
    assert_eq!(sim.map_size(), MapSize::Huge);
    let monastery = add_monastery(&mut sim, OWNER_PLAYER, 500);
    for relic in relic_ids(&sim) {
        give_garrison(&mut sim, monastery, relic);
    }
    assert_eq!(sim.relic_countdown(), None);
    settle(&mut sim, 1);
    assert_eq!(
        sim.relic_countdown(),
        Some((OWNER_PLAYER, RELIC_VICTORY_DURATION_TICKS - 1)),
        "one tick of hold leaves duration-1 on Huge"
    );
    settle(&mut sim, RELIC_VICTORY_DURATION_TICKS - 1);
    assert_eq!(sim.match_state(), MatchState::Victory);
}
