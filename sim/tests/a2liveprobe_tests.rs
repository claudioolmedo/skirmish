//! A2 live-path probe (bot-loop run #634, DIAGNOSTIC ONLY — no
//! behavior change, no publish).
//!
//! Live observation (run #633-C, session C): killing a sheep with
//! the starting Scout took 6–7 minutes of game time, versus ~5 s in
//! the sim probe (attackreemit: kill @282 loop ticks with re-emission
//! every 30 ticks). After a batch of 8 rapid re-clicks the sheep's HP
//! bar appeared frozen for ~1 min. A single-order sheep also took
//! ~12 min. Sheep are not selectable (only HP bar). The tester could
//! not distinguish Scout strikes from the slow drain of a downed
//! sheep.
//!
//! Open question: does the LIVE client path behave differently from
//! the internal sim probe path? The live path is, verbatim:
//!   JS `orderAt` (right-click pick) -> `issue({t:'attack', e, tg})`
//!   -> `applyLocalOrder` -> `WasmSim::push_attack(e, tg)`
//!   -> `can_attack` pre-check -> `push_command(Command::Attack)`
//!   -> `issue_attack` -> `apply_attack`.
//! The earlier sim probe pushed `Command::Attack` directly, skipping
//! the `can_attack` gate, and — critically — it PRE-WALKED the Scout
//! adjacent to the sheep (235 ticks) before issuing the order, so no
//! chase, no Gaia wander and no mid-chase sheep capture ever ran.
//! This probe drives the attack through the exact live-path emulation
//! (`live_push_attack` below = `WasmSim::push_attack` line for line,
//! minus the wasm boundary) from the LIVE staging: the order is
//! issued at tick 0 with the Scout at its spawn, far from the sheep,
//! so the chase, the wander and the capture all happen under the
//! order, exactly as in the browser.
//!
//! The probe also inspects the sheep's states around the fight:
//! capture flip (Gaia -> player, "turned"), wander while Gaia,
//! movement after a hit (no flee arm exists for sheep in
//! `apply_hit` — only deer flee), and any HP change that is NOT a
//! 3-damage Scout strike (the "slow drain" the tester saw: a sheep
//! carcass decays at 0.25 food/s, i.e. 100 food over ~6.7 min — the
//! same order of magnitude as the observed 6–7 min, so the probe
//! records whether the bar the tester watched could have been a
//! carcass draining after a fast kill, or a living sheep stalled).
//!
//! Run with `-- --nocapture` to see the measurements.

use fixed::types::I16F16;
use skirmish_sim::{
    Command, Entity, EntityKind, MatchMode, Sim, OWNER_GAIA, OWNER_PLAYER,
};

fn f(v: I16F16) -> f64 {
    v.to_num::<f64>()
}

fn ent<'a>(sim: &'a Sim, id: u32) -> &'a Entity {
    sim.entities().iter().find(|e| e.id == id).unwrap()
}

fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt()
}

fn pos(sim: &Sim, id: u32) -> (f64, f64) {
    let e = ent(sim, id);
    (f(e.pos_x), f(e.pos_y))
}

/// The live client path, verbatim: `WasmSim::push_attack`
/// (`sim/src/wasm.rs`) — the `can_attack` pre-check, then the same
/// `push_command(Command::Attack)` the sim probe used directly.
/// `issue()`/`applyLocalOrder` add nothing else for a local
/// right-click attack (logging and replay recording only).
fn live_push_attack(sim: &mut Sim, entity: u32, target: u32) -> bool {
    if sim.can_attack(entity, target) {
        sim.push_command(Command::Attack { entity, target });
        true
    } else {
        false
    }
}

/// The starting Scout and the Gaia sheep nearest to it — the pair a
/// player right-clicks at the start of a fresh match.
fn scout_and_nearest_sheep(sim: &Sim) -> (u32, u32) {
    let scout = sim
        .entities()
        .iter()
        .find(|e| e.owner == OWNER_PLAYER && e.kind == EntityKind::ScoutCavalry && !e.dead)
        .unwrap()
        .id;
    let sp = pos(sim, scout);
    let sheep = sim
        .entities()
        .iter()
        .filter(|e| e.owner == OWNER_GAIA && e.kind == EntityKind::Sheep && !e.dead)
        .min_by_key(|e| {
            let p = pos(sim, e.id);
            (((p.0 - sp.0).powi(2) + (p.1 - sp.1).powi(2)) * 1_000_000.0) as i64
        })
        .unwrap()
        .id;
    (scout, sheep)
}

/// One measured fight.
struct Fight {
    /// (tick, hp_before, hp_after) for every HP change of the sheep.
    hp_events: Vec<(u64, f64, f64)>,
    /// Tick the sheep's owner flipped Gaia -> player (capture).
    capture_tick: Option<u64>,
    /// Tick the sheep died (None if it survived the window).
    kill_tick: Option<u64>,
    /// Tick of the first 3-damage strike.
    first_strike_tick: Option<u64>,
    /// Times a re-issued live_push_attack was REFUSED by can_attack.
    refusals: u32,
    /// Times the Scout's attack_target cleared while the sheep lived.
    target_clears: u32,
    /// HP changes that are NOT a 3-damage strike (the "slow drain").
    other_drain: Vec<(u64, f64, f64)>,
    /// (tick, scout<->sheep distance, scout attack_target?, engaged,
    /// next_attack_tick, sheep owner) sampled through the fight.
    samples: Vec<(u64, f64, bool, bool, u64, u8)>,
    /// Sheep displacement in the 600 ticks after each strike (flee check).
    post_hit_moves: Vec<(u64, f64)>,
    /// Owner of the last hit on the sheep at death (attribution).
    last_hit_owner: Option<u8>,
}

fn run_fight(
    sim: &mut Sim,
    scout: u32,
    sheep: u32,
    max_ticks: u64,
    mut reissue: impl FnMut(u64) -> bool,
) -> Fight {
    let mut fight = Fight {
        hp_events: Vec::new(),
        capture_tick: None,
        kill_tick: None,
        first_strike_tick: None,
        refusals: 0,
        target_clears: 0,
        other_drain: Vec::new(),
        samples: Vec::new(),
        post_hit_moves: Vec::new(),
        last_hit_owner: None,
    };
    let mut prev_hp = f(ent(sim, sheep).hp);
    let mut prev_owner = ent(sim, sheep).owner;
    let mut prev_target = ent(sim, scout).attack_target;
    let mut hit_positions: Vec<(u64, (f64, f64))> = Vec::new();
    for t in 0..max_ticks {
        if reissue(t) && !live_push_attack(sim, scout, sheep) {
            fight.refusals += 1;
        }
        sim.tick();
        let s = ent(sim, sheep);
        if fight.capture_tick.is_none() && prev_owner == OWNER_GAIA && s.owner != OWNER_GAIA {
            fight.capture_tick = Some(sim.tick_count());
        }
        prev_owner = s.owner;
        let hp = f(s.hp);
        if (hp - prev_hp).abs() > 1e-9 {
            fight.hp_events.push((sim.tick_count(), prev_hp, hp));
            let delta = prev_hp - hp;
            if (delta - 3.0).abs() < 1e-9 {
                if fight.first_strike_tick.is_none() {
                    fight.first_strike_tick = Some(sim.tick_count());
                }
                hit_positions.push((sim.tick_count(), pos(sim, sheep)));
            } else {
                fight.other_drain.push((sim.tick_count(), prev_hp, hp));
            }
            prev_hp = hp;
        }
        let a = ent(sim, scout);
        if prev_target.is_some() && a.attack_target.is_none() && !s.dead {
            fight.target_clears += 1;
        }
        prev_target = a.attack_target;
        if t % 1200 == 0 || s.dead {
            let a = ent(sim, scout);
            fight.samples.push((
                sim.tick_count(),
                dist(pos(sim, scout), pos(sim, sheep)),
                a.attack_target.is_some(),
                a.attack_engaged,
                a.next_attack_tick,
                s.owner,
            ));
        }
        if s.dead {
            fight.kill_tick = Some(sim.tick_count());
            fight.last_hit_owner = s.last_hit_owner;
            break;
        }
    }
    // Post-hit movement: displacement from each strike's position
    // to the sheep's final position. A dead sheep never moves, so a
    // ~0 displacement means it stood still after the hit (no flee);
    // a large one means it walked away after being struck.
    let end_pos = pos(sim, sheep);
    for (tick, p) in &hit_positions {
        fight
            .post_hit_moves
            .push((*tick, dist(*p, end_pos)));
    }
    fight
}

fn report(name: &str, sim: &Sim, scout: u32, sheep: u32, fight: &Fight, loop0: u64) {
    let kill = fight.kill_tick.map(|k| k - loop0);
    println!("=== {name} ===");
    println!(
        "scout={} sheep={} start_dist={:.2} sheep_hp0={:.0} sheep_owner0={}",
        scout,
        sheep,
        dist(pos(sim, scout), pos(sim, sheep)),
        f(ent(sim, sheep).hp),
        ent(sim, sheep).owner,
    );
    println!(
        "capture_tick={:?} first_strike_tick={:?} kill_loop_tick={:?} kill_total_tick={:?} hits={} refusals={} target_clears={} other_drain_events={}",
        fight.capture_tick.map(|c| c - loop0),
        fight.first_strike_tick.map(|c| c - loop0),
        kill,
        fight.kill_tick,
        fight.hp_events.iter().filter(|(_, a, b)| (a - b - 3.0).abs() < 1e-9).count(),
        fight.refusals,
        fight.target_clears,
        fight.other_drain.len(),
    );
    println!("hp_events (tick, before -> after): {:?}", fight.hp_events);
    if !fight.other_drain.is_empty() {
        println!("OTHER_DRAIN (not a 3-dmg strike): {:?}", fight.other_drain);
    }
    println!(
        "post_hit_displacement_to_end (tick, tiles): {:?}",
        fight.post_hit_moves
    );
    println!(
        "last_hit_owner at death: {:?} (0=player, 2=opponent, 1=gaia)",
        fight.last_hit_owner
    );
    println!("samples (tick, dist, has_target, engaged, next_atk, sheep_owner):");
    for s in &fight.samples {
        println!("  {:?}", s);
    }
}

/// Control: the attackreemit staging, but through the LIVE path —
/// pre-walk adjacent, then ONE live_push_attack, never re-issued.
/// Must reproduce the sim probe's fast kill (~282 loop ticks).
#[test]
fn control_prewalked_live_path_kills_fast() {
    let mut sim = Sim::new(7);
    let (scout, sheep) = (4u32, 5u32);
    assert_eq!(ent(&sim, scout).kind, EntityKind::ScoutCavalry);
    assert_eq!(ent(&sim, sheep).kind, EntityKind::Sheep);
    // Pre-walk adjacent (the attackreemit staging).
    let sp = pos(&sim, sheep);
    sim.push_command(Command::Move {
        entity: scout,
        x: I16F16::from_num(sp.0),
        y: I16F16::from_num(sp.1),
    });
    for _ in 0..6000 {
        sim.tick();
        if ent(&sim, scout).order.is_none() {
            break;
        }
    }
    let loop0 = sim.tick_count();
    assert!(live_push_attack(&mut sim, scout, sheep), "can_attack refused the control order");
    let fight = run_fight(&mut sim, scout, sheep, 18000, |_| false);
    report("CONTROL pre-walked, single live order", &sim, scout, sheep, &fight, loop0);
    let kill = fight.kill_tick.expect("control: sheep survived 18,000 ticks");
    assert!(
        kill - loop0 < 1200,
        "control: kill took {} loop ticks, expected the ~282-tick sim-probe cadence",
        kill - loop0
    );
    assert!(fight.other_drain.is_empty(), "control: non-strike HP drain seen: {:?}", fight.other_drain);
}

/// Live staging, single order: fresh sim, ONE live_push_attack at
/// tick 0 with the Scout at spawn — the exact run #633-C shape for
/// the "single-order sheep" (12 min observed live).
#[test]
fn live_single_order_from_spawn() {
    let mut sim = Sim::new(7);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    assert!(live_push_attack(&mut sim, scout, sheep), "can_attack refused the live order at tick 0");
    let fight = run_fight(&mut sim, scout, sheep, 60000, |_| false);
    report("LIVE single order from spawn (seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE single order: sheep survived 60,000 ticks (16.7 game-min) — anomaly reproduced"
    );
}

/// Live staging, re-issue every 30 ticks (the attackreemit cadence).
#[test]
fn live_reissue_30_from_spawn() {
    let mut sim = Sim::new(7);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    let fight = run_fight(&mut sim, scout, sheep, 60000, |t| t % 30 == 0);
    report("LIVE re-issue every 30 ticks from spawn (seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE re-30: sheep survived 60,000 ticks (16.7 game-min) — anomaly reproduced"
    );
}

/// Live staging, burst of 8 rapid re-clicks (ticks 0..8), then never
/// again — the run #633-C batch that froze the HP bar for ~1 min.
#[test]
fn live_burst_8_from_spawn() {
    let mut sim = Sim::new(7);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    let fight = run_fight(&mut sim, scout, sheep, 60000, |t| t < 8);
    report("LIVE burst of 8 rapid re-clicks from spawn (seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE burst-8: sheep survived 60,000 ticks (16.7 game-min) — anomaly reproduced"
    );
}

/// Live staging, sustained re-issue EVERY tick (the most aggressive
/// re-clicking a player can do). Regression pin for the
/// chase-freeze defect (chasefreeze build, run #634): before the
/// fix `apply_attack` wiped the chase move order on every issue,
/// so the Scout never moved in 60,000 ticks; the fix preserves
/// the combat-installed chase on a same-target re-issue, so the
/// fight now runs the single-order cadence.
#[test]
fn live_reissue_every_tick_from_spawn() {
    let mut sim = Sim::new(7);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    let fight = run_fight(&mut sim, scout, sheep, 60000, |_| true);
    report("LIVE re-issue every tick from spawn (seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE re-every-tick: sheep survived 60,000 ticks (16.7 game-min) — anomaly reproduced"
    );
}

/// Live staging, single order, different map (seed 42) — is the
/// single-order stall seed-specific?
#[test]
fn live_single_order_seed42() {    let mut sim = Sim::new(42);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    assert!(live_push_attack(&mut sim, scout, sheep), "can_attack refused the live order at tick 0");
    let fight = run_fight(&mut sim, scout, sheep, 60000, |_| false);
    report("LIVE single order from spawn (seed 42)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE single order seed 42: sheep survived 60,000 ticks (16.7 game-min)"
    );
}

/// Live staging, single order, AI Normal match (seed 7) — the
/// opponent AI is live too, as in a real browser match.
#[test]
fn live_single_order_ai_normal() {
    let mut sim = Sim::with_mode(7, MatchMode::AiNormal);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let loop0 = sim.tick_count();
    assert!(live_push_attack(&mut sim, scout, sheep), "can_attack refused the live order at tick 0");
    let fight = run_fight(&mut sim, scout, sheep, 60000, |_| false);
    report("LIVE single order from spawn (AI Normal, seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE single order AI Normal: sheep survived 60,000 ticks (16.7 game-min)"
    );
}

/// Cadence sweep for the chase-freeze mechanism (chasefreeze
/// build: FIXED — `apply_attack` now preserves the
/// combat-installed chase on a same-target re-issue, so every
/// cadence runs the single-order shape). Before the fix the wipe
/// cleared the chase move order (`e.order = None`) on EVERY
/// issue, and the tick order is commands (phase 1) -> movement
/// (phase 2) -> combat (phase 3, which re-installs the chase
/// order). A re-issue therefore wiped the chase order installed
/// the previous tick before movement could consume it. At period
/// 1 the Scout never moved at all; at period p it moved on
/// (p-1)/p of the ticks. These tests map the threshold — a human
/// mashing clicks lands around one order per 6–12 ticks at 60 Hz
/// (12–24 at 2x speed).
fn cadence_kill(period: u64, max_ticks: u64) -> Option<u64> {
    let mut sim = Sim::new(7);
    let (scout, sheep) = scout_and_nearest_sheep(&sim);
    let fight = run_fight(&mut sim, scout, sheep, max_ticks, |t| t % period == 0);
    report(
        &format!("LIVE re-issue every {period} ticks from spawn (seed 7)"),
        &sim,
        scout,
        sheep,
        &fight,
        0,
    );
    fight.kill_tick
}

#[test]
fn live_reissue_every_2_ticks() {
    let kill = cadence_kill(2, 30000);
    assert!(kill.is_some(), "re-every-2: sheep survived 30,000 ticks");
}

#[test]
fn live_reissue_every_3_ticks() {
    let kill = cadence_kill(3, 30000);
    assert!(kill.is_some(), "re-every-3: sheep survived 30,000 ticks");
}

#[test]
fn live_reissue_every_5_ticks() {
    let kill = cadence_kill(5, 30000);
    assert!(kill.is_some(), "re-every-5: sheep survived 30,000 ticks");
}

#[test]
fn live_reissue_every_10_ticks() {
    let kill = cadence_kill(10, 30000);
    assert!(kill.is_some(), "re-every-10: sheep survived 30,000 ticks");
}

/// Live staging, single order, the FARTHEST Gaia sheep from the
/// Scout — does distance / a long obstructed chase alone produce a
/// multi-minute kill?
#[test]
fn live_single_order_farthest_sheep() {
    let mut sim = Sim::new(7);
    let scout = sim
        .entities()
        .iter()
        .find(|e| e.owner == OWNER_PLAYER && e.kind == EntityKind::ScoutCavalry && !e.dead)
        .unwrap()
        .id;
    let sp = pos(&sim, scout);
    let sheep = sim
        .entities()
        .iter()
        .filter(|e| e.owner == OWNER_GAIA && e.kind == EntityKind::Sheep && !e.dead)
        .max_by_key(|e| {
            let p = pos(&sim, e.id);
            (((p.0 - sp.0).powi(2) + (p.1 - sp.1).powi(2)) * 1_000_000.0) as i64
        })
        .unwrap()
        .id;
    let loop0 = sim.tick_count();
    assert!(live_push_attack(&mut sim, scout, sheep), "can_attack refused the live order at tick 0");
    let fight = run_fight(&mut sim, scout, sheep, 60000, |_| false);
    report("LIVE single order, farthest sheep (seed 7)", &sim, scout, sheep, &fight, loop0);
    assert!(
        fight.kill_tick.is_some(),
        "LIVE farthest sheep: survived 60,000 ticks (16.7 game-min)"
    );
}
