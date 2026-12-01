/* @ts-self-types="./skirmish_sim.d.ts" */

/**
 * A `Sim` owned by JavaScript. One instance per match.
 */
export class WasmSim {
    static __wrap(ptr) {
        const obj = Object.create(WasmSim.prototype);
        obj.__wbg_ptr = ptr;
        WasmSimFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmSimFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmsim_free(ptr, 0);
    }
    /**
     * The human player's current age (M6): 0 Dark Age, 1 Feudal.
     * @returns {number}
     */
    age() {
        const ret = wasm.wasmsim_age(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Current age tag of a specific player (0 Dark, 1 Feudal).
     * @param {number} owner
     * @returns {number}
     */
    age_for(owner) {
        const ret = wasm.wasmsim_age_for(this.__wbg_ptr, owner);
        return ret >>> 0;
    }
    /**
     * INF-05: [attack, armor_melee, armor_pierce] for one placed
     * building, from its effective weapon/armor rows (empty when
     * the id is unknown). Attack is -1 for unarmed kinds.
     * @param {number} building
     * @returns {Int32Array}
     */
    building_display_stats(building) {
        const ret = wasm.wasmsim_building_display_stats(this.__wbg_ptr, building);
        var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A placed building's current total arrows per volley (GAR-05).
     * @param {number} building
     * @returns {number}
     */
    building_garrison_arrows(building) {
        const ret = wasm.wasmsim_building_garrison_arrows(this.__wbg_ptr, building);
        return ret >>> 0;
    }
    /**
     * Entities garrisoned in a placed building (GAR-01).
     * @param {number} building
     * @returns {number}
     */
    building_garrison_count(building) {
        const ret = wasm.wasmsim_building_garrison_count(this.__wbg_ptr, building);
        return ret >>> 0;
    }
    /**
     * A placed building's queue as flat entry codes (M6) — see
     * `tc_queue`.
     * @param {number} building
     * @returns {Uint32Array}
     */
    building_queue(building) {
        const ret = wasm.wasmsim_building_queue(this.__wbg_ptr, building);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Why training `kind_tag` (3 militia, 4 archer, 2 scout) at
     * `building` cannot currently proceed: same tags as
     * `train_block_reason` (0 ok, 1 cannot afford, 2 queue full /
     * not trainable here, 3 housed). UI affordance only.
     * @param {number} building
     * @param {number} kind_tag
     * @returns {number}
     */
    building_train_block(building, kind_tag) {
        const ret = wasm.wasmsim_building_train_block(this.__wbg_ptr, building, kind_tag);
        return ret >>> 0;
    }
    /**
     * Placed buildings as a flat array: fourteen values per
     * building — `[id, kind, x, y, progress, complete, cell_x,
     * cell_y, w, h, queue_len, train_progress, owner, hp]` — in
     * building id order. `kind` tags: 0 house, 1 farm, 2 barracks
     * (M3); 3 lumber camp, 4 mill, 5 mining camp, 6 archery range,
     * 7 stable, 8 blacksmith (M6); 9 palisade wall (BLD-13);
     * 16 university (Castle P3c), 17 siege workshop (Castle
     * P4a); 18 palisade gate, 19 stone gate (Package J, BLD-13).
     * `progress` is the construction fraction 0..1 (1 when
     * complete); `complete` is 0/1; `w`/`h` are the footprint
     * rectangle in cells, AS STANDING (BLD-06: a gate along y
     * reads w 1, h 4 — the span itself is also in `gate_states`);
     * `queue_len` and `train_progress` (0..1 on the queue's
     * head) describe a production building's queue. M5 adds `owner`
     * (0 human, 2 opponent — the entity owner tags) and `hp`, the
     * remaining-HP fraction 0..1 (buildings take damage now; a
     * destroyed building leaves the list entirely). A completed
     * farm is listed here (its food shows up as a node in
     * `nodes()`); an under-construction farm appears only here.
     * @returns {Float64Array}
     */
    buildings() {
        const ret = wasm.wasmsim_buildings(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Whether `building` is conversion-eligible for the monk
     * `entity` (Castle P5c, MNK-08 — eligibility only, no faith
     * gate): the client's cursor feedback read.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    can_convert_building_target(entity, building) {
        const ret = wasm.wasmsim_can_convert_building_target(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Whether `target` is conversion-eligible for the monk
     * `entity` (Castle P5b, MNK-08 — eligibility only, no faith
     * gate): the client's cursor feedback read.
     * @param {number} entity
     * @param {number} target
     * @returns {boolean}
     */
    can_convert_target(entity, target) {
        const ret = wasm.wasmsim_can_convert_target(this.__wbg_ptr, entity, target);
        return ret !== 0;
    }
    /**
     * The relic a monk is carrying, as an entity id, or -1
     * (Castle P5d, MNK-09): the client's "show it being
     * carried" read — the selection line, the draw pass's
     * carried prop, and the conversion cursor's refusal mirror
     * (a carrying monk's convert orders are refused sim-side;
     * the client greys them on this read).
     * @param {number} entity
     * @returns {number}
     */
    carrying_relic(entity) {
        const ret = wasm.wasmsim_carrying_relic(this.__wbg_ptr, entity);
        return ret;
    }
    /**
     * Cell edge length in world units.
     * @returns {number}
     */
    cell_size() {
        const ret = wasm.wasmsim_cell_size(this.__wbg_ptr);
        return ret;
    }
    /**
     * Per-entity AutoExplore flags (0/1) in entity-id order — the
     * command panel's pressed state for the toggle button.
     * @returns {Uint8Array}
     */
    entity_auto_explore() {
        const ret = wasm.wasmsim_entity_auto_explore(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Whether the entity could accept an Attack Ground order
     * right now (CMB-16): a living player unit with a blast
     * weapon. The client's Attack Ground button/cursor reads
     * this; the sim re-validates on the command itself.
     * @param {number} entity
     * @returns {boolean}
     */
    entity_can_attack_ground(entity) {
        const ret = wasm.wasmsim_entity_can_attack_ground(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Could AutoExplore (SEL-17) be toggled on this entity right
     * now — a living Scout Cavalry owned by a player? The client
     * mirrors its button placement and the G key from this query
     * (it replaces the old starting-scout id lookup: eligibility
     * is a per-entity rule now, not a spawn-order identity).
     * @param {number} entity
     * @returns {boolean}
     */
    entity_can_auto_explore(entity) {
        const ret = wasm.wasmsim_entity_can_auto_explore(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Whether the entity could accept a formation move right
     * now (MOV-07): the move family's orderable rule. The
     * client's formation path reads the sim's answer through
     * the queued form's acceptance; this getter exists for
     * tests and tooling.
     * @param {number} entity
     * @returns {boolean}
     */
    entity_can_formation_move(entity) {
        const ret = wasm.wasmsim_entity_can_formation_move(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Per-entity carried-resource tags in entity-id order:
     * 255 = hands empty; otherwise the `ResourceKind` index
     * (0 Food, 1 Wood, 2 Gold, 3 Stone). `carry_kind` is `None`
     * iff the carry is zero, so a tag here means the villager is
     * hauling that resource right now. Read-only presentation
     * glue — the renderer hangs the matching visible load on the
     * hauler and shows empty hands again the moment the deposit
     * lands, on the sim's own word rather than a client guess.
     * @returns {Uint8Array}
     */
    entity_carry() {
        const ret = wasm.wasmsim_entity_carry(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Number of entities (Town Center + villagers).
     * @returns {number}
     */
    entity_count() {
        const ret = wasm.wasmsim_entity_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * INF-05: [attack, armor_melee, armor_pierce] for one entity,
     * from its effective stat row (empty when the id is unknown).
     * Attack is -1 for kinds with no attack.
     * @param {number} entity
     * @returns {Int32Array}
     */
    entity_display_stats(entity) {
        const ret = wasm.wasmsim_entity_display_stats(this.__wbg_ptr, entity);
        var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Per-entity containment flags (GAR-02, generalized in
     * Water W4): 1 while the entity is garrisoned inside a
     * building or Town Center OR aboard a Transport Ship (the
     * renderer hides those entities — they are out of the
     * field, GAR-09's cargo included).
     * @returns {Uint8Array}
     */
    entity_garrisoned() {
        const ret = wasm.wasmsim_entity_garrisoned(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Per-entity hit points as flat `[hp, max_hp, …]` pairs in id
     * order (M3). An entity with hp < 1 is dead (the CMB-02 rule) —
     * the renderer skips it. The Town Center reports its full table
     * HP; buildings take no damage in M3. M6: `max_hp` is the
     * owner's *effective* maximum (a Loomed villager reads 40).
     * @returns {Float64Array}
     */
    entity_hp() {
        const ret = wasm.wasmsim_entity_hp(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Per-entity kind tags in id order: 0 = villager, 1 = town center,
     * 2 = scout cavalry, 3 = militia, 4 = archer, 5 = sheep, 6 = boar,
     * 7 = deer (M3), 8 = man-at-arms (M6).
     * @returns {Uint8Array}
     */
    entity_kinds() {
        const ret = wasm.wasmsim_entity_kinds(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * One entity's order route as flat world-point pairs
     * `[x0, y0, x1, y1, ...]` (INF-09): the current order's
     * target (only while orders are queued behind it) followed
     * by each queued order's target. Behind the client's
     * waypoint-pennant render. Render-only, like `rally_points`.
     * @param {number} entity
     * @returns {Float64Array}
     */
    entity_order_route(entity) {
        const ret = wasm.wasmsim_entity_order_route(this.__wbg_ptr, entity);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Per-entity owner tags in id order (M3): 0 = the human player,
     * 1 = Gaia, 2 = the AI opponent (M5). A sheep flips 1 → its
     * capturer's tag when captured.
     * @returns {Uint8Array}
     */
    entity_owners() {
        const ret = wasm.wasmsim_entity_owners(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Remaining waypoints of an entity's active move order, flat
     * `[x0, y0, …]`. Empty when the entity has no order.
     * @param {number} entity
     * @returns {Float64Array}
     */
    entity_path(entity) {
        const ret = wasm.wasmsim_entity_path(this.__wbg_ptr, entity);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Per-entity stance tags in entity-id order (CMB-09:
     * 0 Aggressive, 1 Defensive, 2 Stand Ground, 3 No Attack) —
     * the command panel's pressed state for the stance row.
     * @returns {Uint8Array}
     */
    entity_stance() {
        const ret = wasm.wasmsim_entity_stance(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Per-entity trade state in entity-id order (Package D,
     * TRD-05): 0 = not trading, 1 = tasked and travelling empty
     * (or waiting loaded for a home Market to stand), 2 = loaded
     * and returning home. Read-only presentation glue — the
     * renderer draws the gold load on a loaded cart on the sim's
     * own word, exactly like `entity_carry`.
     * @returns {Uint8Array}
     */
    entity_trade() {
        const ret = wasm.wasmsim_entity_trade(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * The LOCAL player's fog-of-war grid (M7, VIS-01): flat
     * row-major bytes, one per cell — 0 unexplored, 1 explored,
     * 2 currently visible. The client renders strictly from this:
     * enemy/Gaia units and projectiles only where it reads 2,
     * enemy buildings as last-known where it reads 1.
     * @returns {Uint8Array}
     */
    fog() {
        const ret = wasm.wasmsim_fog(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * The fog-of-war grid of a specific player — `fog` for an
     * explicit seat. Teams T1 (VIS-08): this serves the seat's
     * SHARED grid (`visibility_shared` — the cell-wise union
     * over its team), because every consumer of the per-seat
     * read is a presentation consumer (the main view, the
     * minimap, replay fog) and DE renders teammates' line of
     * sight as one shared picture. Under the default distinct
     * teams the union is the seat's own grid cell for cell, so
     * 1v1 rendering is unchanged; the per-player grids stay the
     * hashed truth underneath. The seat-0 `fog()` above keeps
     * serving the own grid: its only caller is the non-seat-aware
     * local path, which never runs under team settings (local
     * matches build with default teams).
     * @param {number} owner
     * @returns {Uint8Array}
     */
    fog_for(owner) {
        const ret = wasm.wasmsim_fog_for(this.__wbg_ptr, owner);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * One stockpile resource by name: convenience getters for the HUD.
     * @returns {number}
     */
    food() {
        const ret = wasm.wasmsim_food(this.__wbg_ptr);
        return ret;
    }
    /**
     * Gate spans and derived open state (Package J, BLD-13) as
     * a flat array: three values per gate building, in building
     * id order — `[id, along_x, open]` — where `along_x` is 1
     * when the 4×1 span runs along +x from the anchor cell (0 =
     * along +y) and `open` is the gate's derived open state
     * right now (1 while an owner's unit stands at the gate and
     * no foreign unit does; foundations read 0). The 14-value
     * `buildings()` stride stays untouched; this side channel
     * carries what a rectangle needs that a square never did.
     * @returns {Float64Array}
     */
    gate_states() {
        const ret = wasm.wasmsim_gate_states(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {number}
     */
    gold() {
        const ret = wasm.wasmsim_gold(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    grid_height() {
        const ret = wasm.wasmsim_grid_height(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Navigation grid dimensions, in cells.
     * @returns {number}
     */
    grid_width() {
        const ret = wasm.wasmsim_grid_width(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * The generated map's height layer (M7, MAP-05): flat
     * row-major bytes, one elevation level per cell (0..=4).
     * @returns {Uint8Array}
     */
    heights() {
        const ret = wasm.wasmsim_heights(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Ids of the idle military units (Scout, Militia, Archer), in
     * id order. The mirror of `idle_villagers`.
     * @returns {Uint32Array}
     */
    idle_military() {
        const ret = wasm.wasmsim_idle_military(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Ids of a specific player's idle military.
     * @param {number} owner
     * @returns {Uint32Array}
     */
    idle_military_for(owner) {
        const ret = wasm.wasmsim_idle_military_for(this.__wbg_ptr, owner);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Ids of the idle villagers (no work task, no move order, no
     * attack target), in id order. Behind the client's idle-villager
     * key and the top-bar idle indicator.
     * @returns {Uint32Array}
     */
    idle_villagers() {
        const ret = wasm.wasmsim_idle_villagers(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Ids of a specific player's idle villagers.
     * @param {number} owner
     * @returns {Uint32Array}
     */
    idle_villagers_for(owner) {
        const ret = wasm.wasmsim_idle_villagers_for(this.__wbg_ptr, owner);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The footprint table itself (BLD-06): two values per
     * building kind, in kind-tag order 0..=26 — `[w, h]` in
     * cells, from the sim's one `BuildingKind::footprint` table
     * (a gate reads its canonical 4×1; the Town Center kind
     * reads its declared 4×4). The client reads its placement
     * ghost, mirrors and Town Center art metrics from here
     * instead of keeping a second table of its own.
     * @returns {Float64Array}
     */
    kind_footprints() {
        const ret = wasm.wasmsim_kind_footprints(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Package I's Monument holder for the client's readout: the
     * owner byte of the player currently holding the Monument
     * (0 = first player, 2 = opponent), the Gaia tag while it
     * stands wild, or -1 while no Monument exists (setting off,
     * Sandbox). Landing addition, mirroring the VIC-03 pair
     * above — the builder tree shipped the sim accessors only.
     * @returns {number}
     */
    koth_owner() {
        const ret = wasm.wasmsim_koth_owner(this.__wbg_ptr);
        return ret;
    }
    /**
     * Package I's KotH clock for the client's readout: ticks
     * left on the Monument countdown (the full countdown while
     * nobody holds it; it only runs while a player holds).
     * @returns {number}
     */
    koth_ticks_left() {
        const ret = wasm.wasmsim_koth_ticks_left(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * NET-09: rebuild a sim from `save_game`'s bytes. Returns
     * `None` (JS `undefined`) for anything that is not an intact
     * save of a known version — the sim verifies the restored
     * state's hash against the file's trailer before accepting
     * it. The restored sim re-enters lockstep from the saved
     * tick, exactly as if the match had never paused.
     * @param {Uint8Array} bytes
     * @returns {WasmSim | undefined}
     */
    static load_game(bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsim_load_game(ptr0, len0);
        return ret === 0 ? undefined : WasmSim.__wrap(ret);
    }
    /**
     * The map kind tag this match runs under (MAP03-C0):
     * 0 = Arabia (the only kind today).
     * @returns {number}
     */
    map_kind_tag() {
        const ret = wasm.wasmsim_map_kind_tag(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * The map size tag this match runs under (MAP-02):
     * 0 = Tiny (120×120), 1 = Small (144×144),
     * 2 = Medium (168×168), 3 = Large (200×200),
     * 4 = Huge (240×240).
     * @returns {number}
     */
    map_size_tag() {
        const ret = wasm.wasmsim_map_size_tag(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * The live trade prices as a flat array in canonical
     * commodity order, sell then buy per commodity:
     * [sell_food, buy_food, sell_wood, buy_wood, sell_stone,
     * buy_stone]. The client displays these verbatim — the fee
     * math lives only in the sim (TRD-02).
     * @returns {Int32Array}
     */
    market_prices() {
        const ret = wasm.wasmsim_market_prices(this.__wbg_ptr);
        var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The match's global exchange rates (gold per 100) in
     * canonical commodity order: [food, wood, stone] (TRD-02).
     * @returns {Int32Array}
     */
    market_rates() {
        const ret = wasm.wasmsim_market_rates(this.__wbg_ptr);
        var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The match outcome (M5, Conquest): 0 ongoing, 1 victory,
     * 2 defeat — from the human player's seat. Always 0 in
     * Sandbox. The client polls this; the sim keeps ticking
     * harmlessly after a decision.
     * @returns {number}
     */
    match_state() {
        const ret = wasm.wasmsim_match_state(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * A player's match statistics (INF-11), flat:
     * [units killed, units lost, buildings razed, buildings
     * lost, food gathered, wood gathered, gold gathered, stone
     * gathered] — the post-game statistics screen's numbers.
     * @param {number} owner
     * @returns {Float64Array}
     */
    match_stats_for(owner) {
        const ret = wasm.wasmsim_match_stats_for(this.__wbg_ptr, owner);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The match mode this sim was created with (M5): 0 sandbox,
     * 1 AI Easy, 2 AI Normal.
     * @returns {number}
     */
    mode() {
        const ret = wasm.wasmsim_mode(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * How many relics a Monastery holds (Castle P5d, MNK-09):
     * the building panel's count.
     * @param {number} building
     * @returns {number}
     */
    monastery_relic_count(building) {
        const ret = wasm.wasmsim_monastery_relic_count(this.__wbg_ptr, building);
        return ret >>> 0;
    }
    /**
     * A Monk's faith as a whole percent 0..100 (Castle P5b,
     * MNK-02): the selection-line read.
     * @param {number} entity
     * @returns {number}
     */
    monk_faith(entity) {
        const ret = wasm.wasmsim_monk_faith(this.__wbg_ptr, entity);
        return ret;
    }
    /**
     * Create a simulation from a seed.
     * @param {number} seed
     */
    constructor(seed) {
        const ret = wasm.wasmsim_new(seed);
        this.__wbg_ptr = ret;
        WasmSimFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Create a match against the scripted AI opponent (M5):
     * `mode_tag` 1 = AI Easy, 2 = AI Normal, 3 = Two-player (M8)
     * (the `MatchMode` tags;
     * 0 or anything unknown falls back to the plain sandbox
     * constructor's game). The opponent spawns mirrored across the
     * map and plays through the ordinary command queue from the
     * first tick.
     * @param {number} seed
     * @param {number} mode_tag
     * @returns {WasmSim}
     */
    static new_match(seed, mode_tag) {
        const ret = wasm.wasmsim_new_match(seed, mode_tag);
        return WasmSim.__wrap(ret);
    }
    /**
     * Create a match under explicit victory settings (Package C:
     * VIC-05/06/07; VIC-03 and Package I add the rest): `new_match`
     * plus the conditions chosen at setup. `time_limit_ticks` is
     * the match clock in 60 Hz ticks (0 = none), `score_target`
     * the VIC-04 total that wins on reaching it (0 = none), and
     * `flags` packs the mode switches — bit 0 = Regicide
     * (VIC-06), bit 1 = Sudden Death (VIC-07), bit 2 = Relic
     * victory (VIC-03), bit 3 = Death Match (VIC-09), bit 4 =
     * Empire Wars (VIC-10), bit 5 = King of the Hill (VIC-08),
     * bit 6 = Wonder victory (VIC-02), bit 7 = Allied Victory
     * (VIC-12, Teams T2).
     * (Package I's builder tree packed its three modes at bits
     * 2/3/4; bit 2 was taken by VIC-03 on current main, so the
     * landing shifts them to 3/4/5 — bits 0/1/2 keep their
     * meanings.) All-zeros settings are exactly `new_match`
     * (plain Conquest). In Sandbox mode the settings are inert,
     * like the mode's other match machinery.
     * @param {number} seed
     * @param {number} mode_tag
     * @param {number} time_limit_ticks
     * @param {number} score_target
     * @param {number} flags
     * @returns {WasmSim}
     */
    static new_match_victory(seed, mode_tag, time_limit_ticks, score_target, flags) {
        const ret = wasm.wasmsim_new_match_victory(seed, mode_tag, time_limit_ticks, score_target, flags);
        return WasmSim.__wrap(ret);
    }
    /**
     * Create a match under explicit victory settings AND team
     * settings (Teams T1, VIS-08): `new_match_victory` plus the
     * per-slot team ids packed in `teams` — slot 0's team in
     * bits 0–7, slot 1's in bits 8–15, `0xFF` per byte =
     * `NO_TEAM` (unaffiliated; two unaffiliated players are
     * enemies, not allies). This is a NEW export rather than a
     * widened `new_match_victory`: a caller built against the
     * old signature would pass no sixth argument, and a packed
     * 0 read as teams `[0, 0]` would silently ally the seats —
     * the old export keeps its exact meaning, and the client
     * falls back to it when this one is absent (a stale wasm),
     * losing the team pick exactly the way a stale wasm loses
     * the victory settings, with netplay's construction-hash
     * check refusing a mixed pair. The packed default
     * (distinct teams, `1 | (2 << 8)` = 513) builds a sim
     * identical to `new_match_victory`'s: the settings join the
     * hash only while non-default, so default streams — the
     * golden included — do not move.
     * @param {number} seed
     * @param {number} mode_tag
     * @param {number} time_limit_ticks
     * @param {number} score_target
     * @param {number} flags
     * @param {number} teams
     * @returns {WasmSim}
     */
    static new_match_victory_teams(seed, mode_tag, time_limit_ticks, score_target, flags, teams) {
        const ret = wasm.wasmsim_new_match_victory_teams(seed, mode_tag, time_limit_ticks, score_target, flags, teams);
        return WasmSim.__wrap(ret);
    }
    /**
     * Create a match under explicit victory settings, team
     * settings AND a map kind (MAP03-C0): `new_match_victory_teams`
     * plus the kind tag — 0 = Arabia, the only kind today. An
     * unknown tag falls back to Arabia (the `new_match` mode-tag
     * discipline: a kind this build does not carry cannot be
     * generated). This is a NEW export rather than a widened
     * `new_match_victory_teams`, for the T1 reason: the old
     * export keeps its exact meaning, and the client falls back
     * to it when this one is absent (a stale wasm), losing the
     * kind pick exactly the way a stale wasm loses the team
     * pick, with netplay's construction-hash check refusing a
     * mixed pair once a non-default kind exists. Tag 0 builds a
     * sim identical to `new_match_victory_teams`'s: the kind
     * joins the hash only while non-default, so default streams
     * — the golden included — do not move. No client calls this
     * yet: the lobby still offers Arabia alone, and the kind
     * selector ships with the first real second kind (C1).
     * @param {number} seed
     * @param {number} mode_tag
     * @param {number} time_limit_ticks
     * @param {number} score_target
     * @param {number} flags
     * @param {number} teams
     * @param {number} kind_tag
     * @returns {WasmSim}
     */
    static new_match_victory_teams_kind(seed, mode_tag, time_limit_ticks, score_target, flags, teams, kind_tag) {
        const ret = wasm.wasmsim_new_match_victory_teams_kind(seed, mode_tag, time_limit_ticks, score_target, flags, teams, kind_tag);
        return WasmSim.__wrap(ret);
    }
    /**
     * Create a match under explicit victory settings, team
     * settings, a map kind AND a map size (MAP-02):
     * `new_match_victory_teams_kind` plus the size tag — 0 =
     * Tiny, 1 = Small, 2 = Medium, 3 = Large, 4 = Huge. An unknown tag falls back to
     * Tiny (the `new_match` mode-tag discipline: a size this
     * build does not carry cannot be generated). This is a NEW
     * export rather than a widened
     * `new_match_victory_teams_kind`, for the T1 reason: the
     * old export keeps its exact meaning, and the client falls
     * back to it when this one is absent (a stale wasm), losing
     * the size pick exactly the way a stale wasm loses the kind
     * pick, with netplay's construction-hash check refusing a
     * mixed pair once a non-default size exists. Tag 0 builds a
     * sim identical to `new_match_victory_teams_kind`'s: the
     * size joins the hash only while non-default, so default
     * streams — the golden included — do not move. The lobby's
     * map-size picker (MAP-02 second slice) calls this with the
     * host's pick; Tiny (tag 0) is the default.
     * @param {number} seed
     * @param {number} mode_tag
     * @param {number} time_limit_ticks
     * @param {number} score_target
     * @param {number} flags
     * @param {number} teams
     * @param {number} kind_tag
     * @param {number} size_tag
     * @returns {WasmSim}
     */
    static new_match_victory_teams_kind_size(seed, mode_tag, time_limit_ticks, score_target, flags, teams, kind_tag, size_tag) {
        const ret = wasm.wasmsim_new_match_victory_teams_kind_size(seed, mode_tag, time_limit_ticks, score_target, flags, teams, kind_tag, size_tag);
        return WasmSim.__wrap(ret);
    }
    /**
     * Resource nodes as a flat array: five values per node —
     * `[id, x, y, kind, amount_left]` — in node id order. `kind` tags:
     * 0 tree, 1 berry bush, 2 gold mine, 3 stone mine, 4 farm (M2.5 —
     * a completed farm), 5 hunt carcass, 6 herd carcass (M3).
     * Depleted nodes are included with `amount_left` 0 (the preview
     * hides them).
     * @returns {Float64Array}
     */
    nodes() {
        const ret = wasm.wasmsim_nodes(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Obstacle cells as row-major bytes (0 = open, 1 = blocked:
     * water and standing-tree cells — terrain ∪ node block — plus
     * placed-building cells). (Before M7 this was the arena's
     * fixed wall layout; the meaning for consumers — "a land unit
     * cannot stand here" — is unchanged.)
     * @returns {Uint8Array}
     */
    obstacles() {
        const ret = wasm.wasmsim_obstacles(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Population capacity (Town Center +5, each completed House +5).
     * @returns {number}
     */
    population_cap() {
        const ret = wasm.wasmsim_population_cap(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Population cap of a specific player.
     * @param {number} owner
     * @returns {number}
     */
    population_cap_for(owner) {
        const ret = wasm.wasmsim_population_cap_for(this.__wbg_ptr, owner);
        return ret >>> 0;
    }
    /**
     * Current population: living villagers plus the training queue.
     * @returns {number}
     */
    population() {
        const ret = wasm.wasmsim_population(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Population (units + queued) of a specific player.
     * @param {number} owner
     * @returns {number}
     */
    population_for(owner) {
        const ret = wasm.wasmsim_population_for(this.__wbg_ptr, owner);
        return ret >>> 0;
    }
    /**
     * Flat `[x0, y0, x1, y1, …]` entity positions as f64. Rendering only —
     * the sim itself never sees these floats.
     * @returns {Float64Array}
     */
    positions() {
        const ret = wasm.wasmsim_positions(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Projectiles in flight (M3), flat: six values per projectile —
     * `[spawn_x, spawn_y, impact_x, impact_y, spawn_tick,
     * impact_tick]` — in spawn order. The renderer interpolates the
     * current position from `tick_count()`; the sim owns the truth.
     * @returns {Float64Array}
     */
    projectiles() {
        const ret = wasm.wasmsim_projectiles(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Order a unit to attack a placed building (M5): chase its
     * footprint and strike until it is destroyed or a new order
     * lands. Only another player's building is a valid target.
     * Returns whether the order *would* be accepted.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_attack_building(entity, building) {
        const ret = wasm.wasmsim_push_attack_building(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Order a unit to attack a target entity (M3): chase and strike
     * until the target dies or a new order lands. Returns whether
     * the order *would* be accepted against the current state (the
     * sim re-validates when the command is applied).
     * @param {number} entity
     * @param {number} target
     * @returns {boolean}
     */
    push_attack(entity, target) {
        const ret = wasm.wasmsim_push_attack(this.__wbg_ptr, entity, target);
        return ret !== 0;
    }
    /**
     * Attack ground (CMB-16, Castle P4b): the blast weapon
     * walks until the point is inside its firing band and
     * bombards it on its reload until re-tasked. Returns
     * whether the order *would* be accepted (a living player
     * unit carrying a blast weapon); the sim re-validates
     * when the command is applied.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_attack_ground(entity, x, y) {
        const ret = wasm.wasmsim_push_attack_ground(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue an attack-ground order behind the unit's current
     * order (CMB-16 / SEL-12).
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_attack_ground_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_attack_ground_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Attack-move (CMB-10): the unit walks to the point,
     * engaging whatever enters its sight en route, then resumes
     * and holds at the destination. Returns whether the order
     * *would* be accepted (a living military unit owned by a
     * player, with an attack row); the sim re-validates when the
     * command is applied.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_attack_move(entity, x, y) {
        const ret = wasm.wasmsim_push_attack_move(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue an attack-move behind the unit's current order
     * (CMB-10): it executes when the unit goes idle.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_attack_move_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_attack_move_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue an attack order behind the unit's current order.
     * @param {number} entity
     * @param {number} target
     * @returns {boolean}
     */
    push_attack_queued(entity, target) {
        const ret = wasm.wasmsim_push_attack_queued(this.__wbg_ptr, entity, target);
        return ret !== 0;
    }
    /**
     * Toggle AutoExplore (SEL-17) on a player's Scout Cavalry:
     * with `enabled` the scout explores its owner's fog frontier
     * on its own; disabling stops it where it stands. Returns
     * whether the order *would* be accepted (a living Scout
     * Cavalry owned by a player — every scout is eligible,
     * starting and trained alike); the sim re-validates when the
     * command is applied.
     * @param {number} entity
     * @param {boolean} enabled
     * @returns {boolean}
     */
    push_auto_explore(entity, enabled) {
        const ret = wasm.wasmsim_push_auto_explore(this.__wbg_ptr, entity, enabled);
        return ret !== 0;
    }
    /**
     * Order a villager to build an Archery Range (175 wood, 3×3 —
     * M6; Feudal Age, requires a Barracks) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_archery_range(entity, x, y) {
        const ret = wasm.wasmsim_push_build_archery_range(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue an Archery Range build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_archery_range_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_archery_range_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Barracks (175 wood, 3×3-cell
     * footprint) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_barracks(entity, x, y) {
        const ret = wasm.wasmsim_push_build_barracks(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Barracks build — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_barracks_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_barracks_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Blacksmith (150 wood, 3×3 — M6;
     * Feudal Age; the technology host) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_blacksmith(entity, x, y) {
        const ret = wasm.wasmsim_push_build_blacksmith(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Blacksmith build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_blacksmith_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_blacksmith_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Castle (650 stone, 4×4;
     * Castle Age, no building prerequisite — Castle P3a) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_castle(entity, x, y) {
        const ret = wasm.wasmsim_push_build_castle(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Castle build (Castle Age — Castle P3a) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_castle_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_castle_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Dock (150 wood, 3×3; Dark Age,
     * no prerequisite building — Water W1, BLD-14): the point
     * names the footprint's anchor cell, and the sim accepts
     * only a shoreline straddle (the grid's Dock predicate) —
     * see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_dock(entity, x, y) {
        const ret = wasm.wasmsim_push_build_dock(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Dock build (Dark Age — Water W1, BLD-14) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_dock_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_dock_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Farm (60 wood) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_farm(entity, x, y) {
        const ret = wasm.wasmsim_push_build_farm(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Farm build — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_farm_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_farm_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a Fishing Ship to build a Fish Trap (100 wood, 1×1
     * on one water cell; Feudal Age — Water W2b, ECO-15): the
     * point names the trap's cell, and the sim accepts only a
     * ship ordering onto water-side, unobstructed ground it
     * can reach — the game's first non-villager build order;
     * see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_fish_trap(entity, x, y) {
        const ret = wasm.wasmsim_push_build_fish_trap(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Fish Trap build (Feudal Age — Water W2b,
     * ECO-15) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_fish_trap_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_fish_trap_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * BLD-18 completion (2026-11-16): the Guard Tower kind's
     * direct form. Towers are normally ordered as Watch Towers
     * and born at the owner's researched tier (the placement
     * conversion in `Sim::place_building`); the direct form
     * exists so the kind set's ABI stays complete, on the
     * Watch Tower's terms.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_guard_tower(entity, x, y) {
        const ret = wasm.wasmsim_push_build_guard_tower(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Guard Tower build (BLD-18 completion) — see
     * `push_build_guard_tower`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_guard_tower_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_guard_tower_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a House with its 2×2-cell footprint
     * anchored at the cell containing the world point `(x, y)`. The
     * 25-wood cost is deducted at placement (next tick). Returns
     * whether the order *would* be accepted against the current state
     * (same pattern as `push_train_villager`); the sim re-validates
     * when the command is applied.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_house(entity, x, y) {
        const ret = wasm.wasmsim_push_build_house(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a House build behind the villager's current order. The
     * wood is charged when the order *executes*, not when queued —
     * see `Sim::can_queue`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_house_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_house_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * BLD-18 completion (2026-11-16): the Keep kind's direct
     * form, on the Guard Tower's terms.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_keep(entity, x, y) {
        const ret = wasm.wasmsim_push_build_keep(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Keep build (BLD-18 completion) — see
     * `push_build_keep`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_keep_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_keep_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Lumber Camp (100 wood, 2×2 —
     * M6; the wood drop-off) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_lumber_camp(entity, x, y) {
        const ret = wasm.wasmsim_push_build_lumber_camp(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Lumber Camp build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_lumber_camp_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_lumber_camp_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Market (175 wood, 4×4; Feudal
     * Age, requires a completed Mill — TRD-01) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_market(entity, x, y) {
        const ret = wasm.wasmsim_push_build_market(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Market build — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_market_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_market_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Mill (100 wood, 2×2 — M6; the
     * food drop-off, and the Farm prerequisite) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_mill(entity, x, y) {
        const ret = wasm.wasmsim_push_build_mill(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Mill build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_mill_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_mill_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Mining Camp (100 wood, 2×2 —
     * M6; the gold + stone drop-off) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_mining_camp(entity, x, y) {
        const ret = wasm.wasmsim_push_build_mining_camp(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Mining Camp build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_mining_camp_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_mining_camp_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Monastery (175 wood, 3×3;
     * Castle Age, no prerequisite building — Castle P5a) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_monastery(entity, x, y) {
        const ret = wasm.wasmsim_push_build_monastery(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Monastery build (Castle Age — Castle P5a) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_monastery_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_monastery_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * BLD-18: the Outpost (Dark Age, line-of-sight only).
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_outpost(entity, x, y) {
        const ret = wasm.wasmsim_push_build_outpost(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue an Outpost build (BLD-18) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_outpost_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_outpost_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Palisade Gate (20 wood, 4×1
     * span — Package J, BLD-13): the point names the span's
     * anchor cell; the sim resolves the span's orientation
     * (along-x first) and replaces the villager's own palisade
     * segments under the span — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_palisade_gate(entity, x, y) {
        const ret = wasm.wasmsim_push_build_palisade_gate(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Palisade Gate build (Package J, BLD-13) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_palisade_gate_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_palisade_gate_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build one Palisade Wall segment
     * (3 wood, 1×1 — BLD-13) — see `push_build_house`. A dragged
     * line of segments goes through `push_build_wall_line`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_palisade_wall(entity, x, y) {
        const ret = wasm.wasmsim_push_build_palisade_wall(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a single Palisade Wall segment (BLD-13) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_palisade_wall_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_palisade_wall_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Siege Workshop (200 wood, 4×4;
     * Castle Age, requires a completed Blacksmith — Castle
     * P4a) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_siege_workshop(entity, x, y) {
        const ret = wasm.wasmsim_push_build_siege_workshop(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Siege Workshop build (Castle Age — Castle P4a) —
     * see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_siege_workshop_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_siege_workshop_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Stable (175 wood, 3×3 — M6;
     * Feudal Age, requires a Barracks) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stable(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stable(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Stable build (M6) — see `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stable_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stable_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Stone Gate (30 stone, 4×1
     * span, Feudal Age — Package J, BLD-13): the Stone Gate form
     * of `push_build_palisade_gate`, replacing own stone
     * segments.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stone_gate(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stone_gate(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Stone Gate build (Package J, BLD-13) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stone_gate_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stone_gate_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build one Stone Wall segment
     * (5 stone, 1×1, Feudal Age — BLD-20) — see
     * `push_build_house`. A dragged line of segments goes
     * through `push_build_stone_wall_line`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stone_wall(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stone_wall(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to raise a dragged line of Stone Wall
     * segments (BLD-20) from the cell containing `(x0, y0)` to
     * the cell containing `(x1, y1)`: the same dragged-line
     * contract as `push_build_wall_line`, with the Stone Wall's
     * own row — Feudal Age, 5 stone charged per segment,
     * obstructed cells and segments past the stone stockpile
     * skipped. Returns whether at least one segment would take
     * effect; the sim re-validates when the command is applied.
     * @param {number} entity
     * @param {number} x0
     * @param {number} y0
     * @param {number} x1
     * @param {number} y1
     * @returns {boolean}
     */
    push_build_stone_wall_line(entity, x0, y0, x1, y1) {
        const ret = wasm.wasmsim_push_build_stone_wall_line(this.__wbg_ptr, entity, x0, y0, x1, y1);
        return ret !== 0;
    }
    /**
     * Queue a single Stone Wall segment (BLD-20) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_stone_wall_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_stone_wall_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build an additional Town Center
     * (275 wood + 100 stone, 4×4 — Castle Age; the foundation
     * converts into a Town Center entity on completion) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_town_center(entity, x, y) {
        const ret = wasm.wasmsim_push_build_town_center(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Town Center build (Castle Age) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_town_center_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_town_center_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a University (200 wood, 4×4;
     * Castle Age, no building prerequisite — Castle P3c) — see
     * `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_university(entity, x, y) {
        const ret = wasm.wasmsim_push_build_university(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a University build (Castle Age — Castle P3c) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_university_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_university_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to raise a dragged line of Palisade Wall
     * segments (BLD-13) from the cell containing `(x0, y0)` to
     * the cell containing `(x1, y1)`: the sim expands the line
     * deterministically, validates and charges each segment
     * (3 wood) individually — obstructed cells and segments past
     * the stockpile are skipped — and walks the villager along
     * the line building segment after segment. Returns whether
     * at least one segment would take effect; the sim
     * re-validates when the command is applied.
     * @param {number} entity
     * @param {number} x0
     * @param {number} y0
     * @param {number} x1
     * @param {number} y1
     * @returns {boolean}
     */
    push_build_wall_line(entity, x0, y0, x1, y1) {
        const ret = wasm.wasmsim_push_build_wall_line(this.__wbg_ptr, entity, x0, y0, x1, y1);
        return ret !== 0;
    }
    /**
     * BLD-18: the Watch Tower (Feudal, stone-cost, armed).
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_watch_tower(entity, x, y) {
        const ret = wasm.wasmsim_push_build_watch_tower(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Watch Tower build (BLD-18) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_watch_tower_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_watch_tower_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a villager to build a Wonder (1000 wood + 1000
     * stone + 1000 gold, 5×5; Imperial Age, no prerequisite
     * building — VIC-02) — see `push_build_house`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_wonder(entity, x, y) {
        const ret = wasm.wasmsim_push_build_wonder(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a Wonder build (Imperial Age — VIC-02) — see
     * `push_build_house_queued`.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_build_wonder_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_build_wonder_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Cancel one entry of a placed building's production queue
     * (TEC-05), refunding its full cost to the building's owner.
     * Returns whether the order *would* be accepted; the sim
     * re-validates at apply time.
     * @param {number} building
     * @param {number} index
     * @returns {boolean}
     */
    push_cancel_queue_building(building, index) {
        const ret = wasm.wasmsim_push_cancel_queue_building(this.__wbg_ptr, building, index);
        return ret !== 0;
    }
    /**
     * Cancel one entry of a Town Center's production queue
     * (TEC-05), refunding its full cost to the TC's owner.
     * Returns whether the order *would* be accepted; the sim
     * re-validates at apply time.
     * @param {number} tc
     * @param {number} index
     * @returns {boolean}
     */
    push_cancel_queue_tc(tc, index) {
        const ret = wasm.wasmsim_push_cancel_queue_tc(this.__wbg_ptr, tc, index);
        return ret !== 0;
    }
    /**
     * Order a Monk to convert an enemy building (Castle P5c,
     * MNK-04): the monk walks adjacent to the footprint and
     * works the building CI row. Returns whether the order
     * *would* be accepted (Redemption + eligible building,
     * MNK-08, at full faith, MNK-02); the sim re-validates when
     * the command is applied.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_convert_building(entity, building) {
        const ret = wasm.wasmsim_push_convert_building(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Order a Monk to convert an enemy unit (Castle P5b,
     * MNK-03): the monk walks into range 9 and works the CI
     * model. Returns whether the order *would* be accepted
     * (eligible target, MNK-08, at full faith, MNK-02); the sim
     * re-validates when the command is applied.
     * @param {number} entity
     * @param {number} target
     * @returns {boolean}
     */
    push_convert(entity, target) {
        const ret = wasm.wasmsim_push_convert(this.__wbg_ptr, entity, target);
        return ret !== 0;
    }
    /**
     * Delete a placed building deliberately (SEL-14): a
     * foundation is a cancellation and refunds its full wood
     * cost (BLD-02); a completed building refunds nothing.
     * Returns whether the order *would* be accepted; the sim
     * re-validates at apply time.
     * @param {number} building
     * @returns {boolean}
     */
    push_delete_building(building) {
        const ret = wasm.wasmsim_push_delete_building(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Delete a unit deliberately (SEL-14): any living entity
     * owned by a player, the Town Center included. It dies this
     * tick through the ordinary death sweep; an animal leaves
     * its carcass. Returns whether the order *would* be
     * accepted; the sim re-validates at apply time.
     * @param {number} entity
     * @returns {boolean}
     */
    push_delete(entity) {
        const ret = wasm.wasmsim_push_delete(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Order a carrying Monk to deposit its relic in an own
     * Monastery (Castle P5d, MNK-09/ECO-16). Same acceptance
     * contract as `push_pickup_relic`.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_deposit_relic(entity, building) {
        const ret = wasm.wasmsim_push_deposit_relic(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Remove one paid reseed from the queue of the named Mill's
     * owner, refunding its 60 wood (ECO-14). False when the
     * queue is empty or the building is not a completed Mill.
     * @param {number} building
     * @returns {boolean}
     */
    push_dequeue_reseed(building) {
        const ret = wasm.wasmsim_push_dequeue_reseed(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Remove one paid trap reseed from the queue of the named
     * Dock's owner, refunding its 100 wood (Water W2b). False
     * when the queue is empty or the building is not a
     * completed Dock.
     * @param {number} building
     * @returns {boolean}
     */
    push_dequeue_trap_reseed(building) {
        const ret = wasm.wasmsim_push_dequeue_trap_reseed(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Force drop-off (M6, ECO-07): order a loaded villager to haul
     * its carry to the nearest valid drop-off now, then return to
     * its previous work on its own. Returns whether the order
     * *would* be accepted (carrying something, somewhere to go).
     * @param {number} entity
     * @returns {boolean}
     */
    push_force_deposit(entity) {
        const ret = wasm.wasmsim_push_force_deposit(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Order one entity to move to a world point IN FORMATION
     * (MOV-07): `formation` is the FormationKind tag (0 line,
     * 1 box, 2 staggered, 3 flank). Issued for every member of
     * the group in one batch, the orders form a formation
     * group in the sim, which assigns destination slots by
     * class layer at order time. An unknown tag drops the
     * order (the client validates 0..=3 before it sends).
     * Like `push_move`, acceptance is the sim's business when
     * the command applies.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @param {number} formation
     */
    push_formation_move(entity, x, y, formation) {
        wasm.wasmsim_push_formation_move(this.__wbg_ptr, entity, x, y, formation);
    }
    /**
     * Queue a formation move behind the entity's current
     * order (MOV-07 / SEL-12): it executes — and takes its
     * slot — when the entity goes idle, alongside the group
     * that executes with it.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @param {number} formation
     * @returns {boolean}
     */
    push_formation_move_queued(entity, x, y, formation) {
        const ret = wasm.wasmsim_push_formation_move_queued(this.__wbg_ptr, entity, x, y, formation);
        return ret !== 0;
    }
    /**
     * Order a unit to garrison in an own placed defensive
     * building (Castle P3b, GAR-01/SEL-11): it walks there and
     * enters on arrival. Returns whether the order *would* be
     * accepted against the current state.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_garrison_building(entity, building) {
        const ret = wasm.wasmsim_push_garrison_building(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Order a unit to garrison in an own Town Center (Castle P3b,
     * GAR-01/SEL-11). See `push_garrison_building`.
     * @param {number} entity
     * @param {number} tc
     * @returns {boolean}
     */
    push_garrison_tc(entity, tc) {
        const ret = wasm.wasmsim_push_garrison_tc(this.__wbg_ptr, entity, tc);
        return ret !== 0;
    }
    /**
     * Order a unit to garrison inside an own Battering Ram
     * (Castle P4a, GAR-10/SEL-11): it walks to the Ram's current
     * position and enters on arrival. Returns whether the order
     * *would* be accepted against the current state.
     * @param {number} entity
     * @param {number} host
     * @returns {boolean}
     */
    push_garrison_unit(entity, host) {
        const ret = wasm.wasmsim_push_garrison_unit(this.__wbg_ptr, entity, host);
        return ret !== 0;
    }
    /**
     * Order a villager to work a resource node (gather → haul → deposit
     * → repeat). Ids only — no floats cross this boundary here.
     * @param {number} entity
     * @param {number} node
     */
    push_gather(entity, node) {
        wasm.wasmsim_push_gather(this.__wbg_ptr, entity, node);
    }
    /**
     * Queue a gather order behind the villager's current order.
     * @param {number} entity
     * @param {number} node
     * @returns {boolean}
     */
    push_gather_queued(entity, node) {
        const ret = wasm.wasmsim_push_gather_queued(this.__wbg_ptr, entity, node);
        return ret !== 0;
    }
    /**
     * Order a Monk to heal an allied unit (Castle P5a, MNK-10):
     * the monk walks into heal range and restores 150 HP/min
     * until the target is whole. Returns whether the order
     * *would* be accepted against the current state (the sim
     * re-validates when the command is applied).
     * @param {number} entity
     * @param {number} target
     * @returns {boolean}
     */
    push_heal(entity, target) {
        const ret = wasm.wasmsim_push_heal(this.__wbg_ptr, entity, target);
        return ret !== 0;
    }
    /**
     * Order a land unit to load onto an own Transport Ship
     * (Water W4, GAR-09): it walks to the shoreline beside the
     * ship and boards on arrival. Returns whether the order
     * *would* be accepted against the current state.
     * @param {number} entity
     * @param {number} ship
     * @returns {boolean}
     */
    push_load_transport(entity, ship) {
        const ret = wasm.wasmsim_push_load_transport(this.__wbg_ptr, entity, ship);
        return ret !== 0;
    }
    /**
     * Buy one lot (100) of a commodity at a completed Market
     * (TRD-01..03): `resource_tag` is the `ResourceKind` tag
     * (food 1, wood 2, stone 4 — gold is never a commodity).
     * Returns false (and queues nothing) when the sim would
     * reject the trade: wrong building, unfinished, or the
     * owner's gold short of the current buy price.
     * @param {number} building
     * @param {number} resource_tag
     * @returns {boolean}
     */
    push_market_buy(building, resource_tag) {
        const ret = wasm.wasmsim_push_market_buy(this.__wbg_ptr, building, resource_tag);
        return ret !== 0;
    }
    /**
     * Sell one lot (100) of a commodity at a completed Market
     * (TRD-01..03) — the mirror of `push_market_buy`; false when
     * the owner holds less than a full lot.
     * @param {number} building
     * @param {number} resource_tag
     * @returns {boolean}
     */
    push_market_sell(building, resource_tag) {
        const ret = wasm.wasmsim_push_market_sell(this.__wbg_ptr, building, resource_tag);
        return ret !== 0;
    }
    /**
     * Order one entity to move to a world point.
     *
     * Floats are accepted ONLY here at the JS boundary and converted to
     * fixed-point immediately — they never enter the sim.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     */
    push_move(entity, x, y) {
        wasm.wasmsim_push_move(this.__wbg_ptr, entity, x, y);
    }
    /**
     * Queue a move order behind the entity's current order.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_move_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_move_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Placeholder command input.
     */
    push_noop() {
        wasm.wasmsim_push_noop(this.__wbg_ptr);
    }
    /**
     * Patrol (CMB-11): the unit loops between where it stands and
     * the point, engaging en route like an attack-move; on a unit
     * that already patrols, the point is appended to its loop.
     * Returns whether the order *would* be accepted (same rule as
     * `push_attack_move`); the sim re-validates at apply time.
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_patrol(entity, x, y) {
        const ret = wasm.wasmsim_push_patrol(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Queue a patrol order behind the unit's current order
     * (CMB-11). On a unit that already patrols, the point appends
     * to its loop immediately instead (see `Sim::issue_queue`).
     * @param {number} entity
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_patrol_queued(entity, x, y) {
        const ret = wasm.wasmsim_push_patrol_queued(this.__wbg_ptr, entity, x, y);
        return ret !== 0;
    }
    /**
     * Order a Monk to pick up a relic (Castle P5d, MNK-09):
     * from the ground, or out of an own Monastery (the
     * retrieve order). Returns whether the order *would* be
     * accepted; the sim re-validates when the command is
     * applied.
     * @param {number} entity
     * @param {number} relic
     * @returns {boolean}
     */
    push_pickup_relic(entity, relic) {
        const ret = wasm.wasmsim_push_pickup_relic(this.__wbg_ptr, entity, relic);
        return ret !== 0;
    }
    /**
     * Buy one farm reseed ahead at the named Mill (ECO-14):
     * 60 wood, paid now, into the Mill owner's paid reseed
     * queue. Returns false (and queues nothing) when the sim
     * would reject it: not a completed Mill, or the owner short
     * of the wood.
     * @param {number} building
     * @returns {boolean}
     */
    push_queue_reseed(building) {
        const ret = wasm.wasmsim_push_queue_reseed(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Buy one Fish Trap reseed ahead at the named Dock (Water
     * W2b, ECO-15): 100 wood, paid now, into the Dock owner's
     * paid trap-reseed queue. Returns false (and queues
     * nothing) when the sim would reject it: not a completed
     * Dock, or the owner short of the wood.
     * @param {number} building
     * @returns {boolean}
     */
    push_queue_trap_reseed(building) {
        const ret = wasm.wasmsim_push_queue_trap_reseed(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Order a villager to repair one of its own player's placed
     * buildings (BLD-07): travel to the building's ring and
     * restore its HP at the documented flat rate (750 HP/min for
     * the first repairer, +375 per additional), charged as a wood
     * drip totaling 50% of the build cost over a full repair.
     * Only complete, damaged buildings of the villager's own
     * player are valid targets. Returns whether the order *would*
     * be accepted against the current state (the sim re-validates
     * when the command is applied).
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_repair(entity, building) {
        const ret = wasm.wasmsim_push_repair(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Queue a repair order behind the villager's current order
     * (BLD-07): the repair starts when the villager goes idle,
     * and re-validates fully at execution — see `push_repair`.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_repair_queued(entity, building) {
        const ret = wasm.wasmsim_push_repair_queued(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Order a villager to repair one of its own player's Town
     * Centers (Package J, BLD-07's TC slice): travel to the Town
     * Center's ring and restore the ENTITY's HP at the same flat
     * rate as buildings, charged as a wood drip totaling exactly
     * 550 wood (and no stone) over a full repair — the documented
     * TC exception. Only living, damaged Town Centers of the
     * villager's own player are valid targets. Returns whether
     * the order *would* be accepted against the current state.
     * @param {number} entity
     * @param {number} tc
     * @returns {boolean}
     */
    push_repair_tc(entity, tc) {
        const ret = wasm.wasmsim_push_repair_tc(this.__wbg_ptr, entity, tc);
        return ret !== 0;
    }
    /**
     * Queue a Town Center repair order behind the villager's
     * current order (Package J, BLD-07): the repair starts when
     * the villager goes idle, and re-validates fully at
     * execution — see `push_repair_tc`.
     * @param {number} entity
     * @param {number} tc
     * @returns {boolean}
     */
    push_repair_tc_queued(entity, tc) {
        const ret = wasm.wasmsim_push_repair_tc_queued(this.__wbg_ptr, entity, tc);
        return ret !== 0;
    }
    /**
     * Enqueue a technology at a placed building by tech tag
     * (2 fletching, 3 scale mail, 4 padded archer armor at the
     * Blacksmith; 5 man-at-arms at the Barracks). Returns whether
     * the order *would* be accepted.
     * @param {number} building
     * @param {number} tech_tag
     * @returns {boolean}
     */
    push_research_at(building, tech_tag) {
        const ret = wasm.wasmsim_push_research_at(this.__wbg_ptr, building, tech_tag);
        return ret !== 0;
    }
    /**
     * Enqueue the Castle Age advancement at the Town Center
     * (800 food, 200 gold, 160 s; needs 2 completed Feudal-Age
     * buildings — TEC-01 Castle rung).
     * @returns {boolean}
     */
    push_research_castle_age() {
        const ret = wasm.wasmsim_push_research_castle_age(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Enqueue the Feudal Age advancement at the Town Center
     * (500 food, 130 s; needs 2 completed Dark-Age buildings).
     * @returns {boolean}
     */
    push_research_feudal() {
        const ret = wasm.wasmsim_push_research_feudal(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Enqueue Hand Cart at the Town Center (300 food, 200 wood,
     * 55 s; Castle Age, requires Wheelbarrow — ECO-03).
     * @returns {boolean}
     */
    push_research_hand_cart() {
        const ret = wasm.wasmsim_push_research_hand_cart(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Enqueue the Imperial Age advancement at the Town Center
     * (1000 food, 800 gold, 190 s; needs a Castle or two
     * completed Castle-Age buildings — TEC-01 Imperial rung).
     * @returns {boolean}
     */
    push_research_imperial_age() {
        const ret = wasm.wasmsim_push_research_imperial_age(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Enqueue Loom at the Town Center (50 gold, 25 s). Returns
     * whether the order *would* be accepted against current state.
     * @returns {boolean}
     */
    push_research_loom() {
        const ret = wasm.wasmsim_push_research_loom(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Enqueue a Town Center technology (Loom 0, Feudal Age 1) at a
     * SPECIFIC Town Center: `push_research_tc` for an explicit
     * Town Center.
     * @param {number} tc
     * @param {number} tech_tag
     * @returns {boolean}
     */
    push_research_tc_at(tc, tech_tag) {
        const ret = wasm.wasmsim_push_research_tc_at(this.__wbg_ptr, tc, tech_tag);
        return ret !== 0;
    }
    /**
     * Enqueue Wheelbarrow at the Town Center (175 food, 50 wood,
     * 75 s; Feudal Age — ECO-03).
     * @returns {boolean}
     */
    push_research_wheelbarrow() {
        const ret = wasm.wasmsim_push_research_wheelbarrow(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Resign the match for a player seat (VIC-11): the seat's
     * owner byte (0 = first player, 2 = opponent). The command
     * is queued like every other and applies at the next tick
     * boundary — the seat's units are swept to the death path
     * with no score credit, and their buildings remain standing
     * inert. Returns whether the order *would* be accepted
     * against the current state (a UI affordance; the sim
     * re-validates when the command is applied).
     * @param {number} owner
     * @returns {boolean}
     */
    push_resign(owner) {
        const ret = wasm.wasmsim_push_resign(this.__wbg_ptr, owner);
        return ret !== 0;
    }
    /**
     * Set the auto-reseed toggle of the named Mill's owner
     * (ECO-14). False when the building is not a completed Mill.
     * @param {number} building
     * @param {boolean} on
     * @returns {boolean}
     */
    push_set_auto_reseed(building, on) {
        const ret = wasm.wasmsim_push_set_auto_reseed(this.__wbg_ptr, building, on);
        return ret !== 0;
    }
    /**
     * Set the auto trap-reseed toggle of the named Dock's
     * owner (Water W2b). False when the building is not a
     * completed Dock.
     * @param {number} building
     * @param {boolean} on
     * @returns {boolean}
     */
    push_set_auto_trap_reseed(building, on) {
        const ret = wasm.wasmsim_push_set_auto_trap_reseed(this.__wbg_ptr, building, on);
        return ret !== 0;
    }
    /**
     * Set a diplomacy stance (Teams T3a, NET-11): the sender
     * seat (`player`, an owner byte — in lockstep this is the
     * bundle's owner, supplied by the transport exactly like
     * `push_tribute`'s sender) sets its own row toward
     * `target` to `stance` (0 Ally / 1 Neutral / 2 Enemy).
     * Queued like every command and re-validated at apply
     * time; refused whole while teams are locked. Returns
     * whether the order *would* be accepted now (the
     * `push_resign` affordance discipline). Named
     * `push_set_diplomacy`, not the plan's `push_set_stance`:
     * that export is CMB-09's per-unit stance in this tree.
     * @param {number} player
     * @param {number} target
     * @param {number} stance
     * @returns {boolean}
     */
    push_set_diplomacy(player, target, stance) {
        const ret = wasm.wasmsim_push_set_diplomacy(this.__wbg_ptr, player, target, stance);
        return ret !== 0;
    }
    /**
     * Set a production building's rally point (M4: the Barracks).
     * Returns whether the building accepts a rally point.
     * @param {number} building
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_set_rally_building(building, x, y) {
        const ret = wasm.wasmsim_push_set_rally_building(this.__wbg_ptr, building, x, y);
        return ret !== 0;
    }
    /**
     * Set the Town Center's rally point: new villagers walk there on
     * spawn — or straight to work, when the point snaps to a live
     * resource node (within snap range). Returns whether the order
     * would be accepted (the Town Center always accepts).
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_set_rally_tc(x, y) {
        const ret = wasm.wasmsim_push_set_rally_tc(this.__wbg_ptr, x, y);
        return ret !== 0;
    }
    /**
     * Set a SPECIFIC Town Center's rally point (any seat):
     * `push_set_rally_tc` for an explicit Town Center.
     * @param {number} tc
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    push_set_rally_tc_of(tc, x, y) {
        const ret = wasm.wasmsim_push_set_rally_tc_of(this.__wbg_ptr, tc, x, y);
        return ret !== 0;
    }
    /**
     * Set a military unit's stance (CMB-09) by tag (0 Aggressive,
     * 1 Defensive, 2 Stand Ground, 3 No Attack). A stance is a
     * setting, not an order — nothing else about the unit
     * changes. Returns whether the order *would* be accepted (a
     * living military unit owned by a player, and a valid tag);
     * the sim re-validates when the command is applied.
     * @param {number} entity
     * @param {number} stance
     * @returns {boolean}
     */
    push_set_stance(entity, stance) {
        const ret = wasm.wasmsim_push_set_stance(this.__wbg_ptr, entity, stance);
        return ret !== 0;
    }
    /**
     * Stop a unit's current order immediately (SEL-14): it
     * stands idle where it is; a villager keeps its carry.
     * Returns whether the order *would* be accepted (any living,
     * player-owned, mobile entity); the sim re-validates when
     * the command is applied.
     * @param {number} entity
     * @returns {boolean}
     */
    push_stop(entity) {
        const ret = wasm.wasmsim_push_stop(this.__wbg_ptr, entity);
        return ret !== 0;
    }
    /**
     * Ring a Town Center's Town Bell (Castle P3b, GAR-07): the
     * first ring shelters nearby villagers; the second sends them
     * back to their snapshotted work. Returns whether the TC can
     * ring.
     * @param {number} tc
     * @returns {boolean}
     */
    push_town_bell(tc) {
        const ret = wasm.wasmsim_push_town_bell(this.__wbg_ptr, tc);
        return ret !== 0;
    }
    /**
     * Task a Trade Cart to a foreign Market (Package D, TRD-05):
     * the cart runs the empty/loaded round trip until re-tasked,
     * stopped or killed, crediting its owner the TRD-06 gold on
     * each arrival home. Returns whether the order *would* be
     * accepted (a living player Trade Cart; a completed Market of
     * another player — TRD-07); the sim re-validates when the
     * command applies next tick.
     * @param {number} entity
     * @param {number} building
     * @returns {boolean}
     */
    push_trade(entity, building) {
        const ret = wasm.wasmsim_push_trade(this.__wbg_ptr, entity, building);
        return ret !== 0;
    }
    /**
     * Enqueue an Archer at a completed Archery Range (M6 — the
     * Range is the Archer's home since M6; in M3 the Barracks
     * trained them by brief). See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_archer(building) {
        const ret = wasm.wasmsim_push_train_archer(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Battering Ram at a completed Siege Workshop
     * (Castle P4a — the workshop is the Ram's only home;
     * `can_train_at` carries the Castle Age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_battering_ram(building) {
        const ret = wasm.wasmsim_push_train_battering_ram(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Cavalry Archer at a completed Archery Range
     * (Castle P2). See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_cavalry_archer(building) {
        const ret = wasm.wasmsim_push_train_cavalry_archer(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Demolition Raft at a Dock (Water W3a, CLS-07).
     * See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_demolition_raft(building) {
        const ret = wasm.wasmsim_push_train_demolition_raft(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Fire Galley at a Dock (Water W3a, CLS-07). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_fire_galley(building) {
        const ret = wasm.wasmsim_push_train_fire_galley(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Fishing Ship at a completed Dock (Water W2
     * client slice, ECO-15 — the Dock is the Fishing Ship's only
     * home; 75 wood, 40 s, Dark Age — the row lives in
     * `units::FISHING_SHIP` and `BuildingKind::trains`). The
     * Dock's two researches (Fishing Lines 45, Gillnets 46) need
     * no dedicated export: they ride the generic
     * `push_research_at` by tech tag, exactly like every other
     * placed-building research. See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_fishing_ship(building) {
        const ret = wasm.wasmsim_push_train_fishing_ship(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Galley at a Dock (Water W3a, CLS-07). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_galley(building) {
        const ret = wasm.wasmsim_push_train_galley(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Hulk at a Dock (Water W3a, CLS-07). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_hulk(building) {
        const ret = wasm.wasmsim_push_train_hulk(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Knight at a completed Stable (Castle P2 —
     * `can_train_at` carries the Castle Age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_knight(building) {
        const ret = wasm.wasmsim_push_train_knight(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Mangonel at a completed Siege Workshop
     * (Castle P4b — the workshop is the Mangonel's only home;
     * `can_train_at` carries the Castle Age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_mangonel(building) {
        const ret = wasm.wasmsim_push_train_mangonel(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Militia at a completed Barracks (M3). Returns
     * whether the order *would* be accepted (queue room + funds);
     * the cost is deducted when the command is applied next tick.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_militia(building) {
        const ret = wasm.wasmsim_push_train_militia(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Monk at a completed Monastery (Castle P5a,
     * MNK-01 — the Monastery is the Monk's only home;
     * `can_train_at` carries the Castle Age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_monk(building) {
        const ret = wasm.wasmsim_push_train_monk(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Petard at a completed Castle (Castle P3a — the
     * Castle is the Petard's only home; `can_train_at` carries
     * the Castle Age gate). See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_petard(building) {
        const ret = wasm.wasmsim_push_train_petard(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Scorpion at a completed Siege Workshop
     * (Castle P4c — the workshop is the Scorpion's only home;
     * `can_train_at` carries the Castle Age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_scorpion(building) {
        const ret = wasm.wasmsim_push_train_scorpion(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Scout Cavalry at a completed Stable (M6). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_scout(building) {
        const ret = wasm.wasmsim_push_train_scout(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Skirmisher at a completed Archery Range. See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_skirmisher(building) {
        const ret = wasm.wasmsim_push_train_skirmisher(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Spearman at a completed Barracks (Feudal Age —
     * `can_train_at` carries the unit-level age gate). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_spearman(building) {
        const ret = wasm.wasmsim_push_train_spearman(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a Trade Cart at a completed Market (Package D,
     * TRD-05 — the Market is the cart's only home; `can_train_at`
     * carries the Feudal Age gate). See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_trade_cart(building) {
        const ret = wasm.wasmsim_push_train_trade_cart(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Trade Cog at a Dock (Water W5, TRD-05). The
     * Cog's trade tasking needs no dedicated export: it rides
     * the generic `push_trade` by entity/building id, exactly
     * like the Trade Cart's — one command, two depot kinds.
     * The University ship pair (Careening 48, Clinker
     * Construction 49) likewise rides `push_research_at`.
     * See `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_trade_cog(building) {
        const ret = wasm.wasmsim_push_train_trade_cog(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Train a Transport Ship at a Dock (Water W4, GAR-09). See
     * `push_train_militia`.
     * @param {number} building
     * @returns {boolean}
     */
    push_train_transport_ship(building) {
        const ret = wasm.wasmsim_push_train_transport_ship(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Enqueue a villager at a SPECIFIC Town Center (any seat):
     * `push_train_villager` for an explicit Town Center.
     * @param {number} tc
     * @returns {boolean}
     */
    push_train_villager_at(tc) {
        const ret = wasm.wasmsim_push_train_villager_at(this.__wbg_ptr, tc);
        return ret !== 0;
    }
    /**
     * Enqueue a villager at the Town Center (50 food, deducted when the
     * command is applied next tick). Returns whether the order *would*
     * be accepted against the current state — a UI affordance; the sim
     * re-validates when the command is applied.
     * @returns {boolean}
     */
    push_train_villager() {
        const ret = wasm.wasmsim_push_train_villager(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Tribute resources to another player (Package K, TRD-04):
     * the sender pays `amount` plus its tribute fee (30%, 20%
     * with Coinage, 0% with Banking — fee rounded up) and the
     * recipient receives the full amount. `resource_tag` is the
     * `ResourceKind` tag (food 1, wood 2, gold 3, stone 4).
     * Returns false (and queues nothing) when the sim would
     * reject the tribute: same or unknown seat, nothing sent,
     * the sender holding under 30 of the resource or short of
     * amount + fee.
     * @param {number} sender
     * @param {number} recipient
     * @param {number} resource_tag
     * @param {number} amount
     * @returns {boolean}
     */
    push_tribute(sender, recipient, resource_tag, amount) {
        const ret = wasm.wasmsim_push_tribute(this.__wbg_ptr, sender, recipient, resource_tag, amount);
        return ret !== 0;
    }
    /**
     * Voluntarily ungarrison a placed building (Castle P3b,
     * GAR-03): every unit inside is placed at the exit point,
     * idle. Returns whether anyone was inside.
     * @param {number} building
     * @returns {boolean}
     */
    push_ungarrison_building(building) {
        const ret = wasm.wasmsim_push_ungarrison_building(this.__wbg_ptr, building);
        return ret !== 0;
    }
    /**
     * Voluntarily ungarrison a Town Center (Castle P3b, GAR-03).
     * @param {number} tc
     * @returns {boolean}
     */
    push_ungarrison_tc(tc) {
        const ret = wasm.wasmsim_push_ungarrison_tc(this.__wbg_ptr, tc);
        return ret !== 0;
    }
    /**
     * Voluntarily ungarrison a Battering Ram (Castle P4a,
     * GAR-10): every passenger steps out at the ring around the
     * Ram's current position, idle. Returns whether anyone was
     * inside.
     * @param {number} host
     * @returns {boolean}
     */
    push_ungarrison_unit(host) {
        const ret = wasm.wasmsim_push_ungarrison_unit(this.__wbg_ptr, host);
        return ret !== 0;
    }
    /**
     * Order a Transport Ship to unload at a shoreline (Water
     * W4, GAR-09): the ship sails to the nearest shore if it is
     * not beside one, then discharges its whole cargo there.
     * Returns whether anyone is aboard.
     * @param {number} ship
     * @returns {boolean}
     */
    push_unload_transport(ship) {
        const ret = wasm.wasmsim_push_unload_transport(this.__wbg_ptr, ship);
        return ret !== 0;
    }
    /**
     * All rally points as a flat array, four values per entry —
     * `[x, y, node, has]` — entry 0 is the Town Center, entries
     * 1.. follow `buildings()` order. `node` is the snapped resource
     * node id, or -1; `has` is 0 when no rally is set there (the
     * x/y are then 0 and meaningless).
     * @returns {Float64Array}
     */
    rally_points() {
        const ret = wasm.wasmsim_rally_points(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * VIC-03's countdown holder for the client's readout: the
     * owner byte of the player whose all-relics countdown is
     * running (0 = first player, 2 = opponent), or -1 while no
     * countdown runs (setting off, no complete hold, Sandbox).
     * @returns {number}
     */
    relic_countdown_holder() {
        const ret = wasm.wasmsim_relic_countdown_holder(this.__wbg_ptr);
        return ret;
    }
    /**
     * VIC-03's countdown clock for the client's readout: ticks
     * left until the holder's relic victory while a countdown
     * runs (0 at expiry, when `match_state` has decided), or 0
     * while no countdown runs — read it together with
     * `relic_countdown_holder`.
     * @returns {number}
     */
    relic_countdown_ticks_left() {
        const ret = wasm.wasmsim_relic_countdown_ticks_left(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Flat relic census (Castle P5d, MNK-09): per relic,
     * [id, state, holder] — state 0 on the ground (holder 0),
     * 1 carried (holder = the monk's id), 2 garrisoned
     * (holder = the Monastery's building id). The 8-value
     * `entities()` stride stays untouched (a relic's position
     * rides it like any entity's; a carried relic's position IS
     * its monk's, a garrisoned one's its Monastery's); this
     * side channel carries the lifecycle, like `gate_states`.
     * @returns {Float64Array}
     */
    relic_states() {
        const ret = wasm.wasmsim_relic_states(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Why research `tech_tag` at `building` cannot currently
     * proceed: same tags as `research_block_tc`. UI affordance.
     * @param {number} building
     * @param {number} tech_tag
     * @returns {number}
     */
    research_block_at(building, tech_tag) {
        const ret = wasm.wasmsim_research_block_at(this.__wbg_ptr, building, tech_tag);
        return ret >>> 0;
    }
    /**
     * `research_block_tc` for a specific Town Center (same tags).
     * @param {number} tc
     * @param {number} tech_tag
     * @returns {number}
     */
    research_block_tc_at(tc, tech_tag) {
        const ret = wasm.wasmsim_research_block_tc_at(this.__wbg_ptr, tc, tech_tag);
        return ret >>> 0;
    }
    /**
     * Why research `tech_tag` at the Town Center cannot currently
     * proceed: 0 ok, 1 cannot afford, 2 queue full / not a Town
     * Center technology, 3 already researched or queued,
     * 4 requirements not met. UI affordance only.
     * @param {number} tech_tag
     * @returns {number}
     */
    research_block_tc(tech_tag) {
        const ret = wasm.wasmsim_research_block_tc(this.__wbg_ptr, tech_tag);
        return ret >>> 0;
    }
    /**
     * A player's researched technology tags (INF-11's
     * technologies-researched line / INF-06's tree states): the
     * researched-mask tags in ascending order, plus the age
     * advancements the player's current age implies (Feudal 1,
     * Castle 14, Imperial 18 — advancements are recorded by the
     * age itself, not by a mask bit).
     * @param {number} owner
     * @returns {Uint32Array}
     */
    researched_techs_for(owner) {
        const ret = wasm.wasmsim_researched_techs_for(this.__wbg_ptr, owner);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A player's Mill reseed state (ECO-14), flat: [paid reseed
     * queue, auto-reseed on as 0/1] — the Mill panel's faces.
     * @param {number} owner
     * @returns {Uint32Array}
     */
    reseed_for(owner) {
        const ret = wasm.wasmsim_reseed_for(this.__wbg_ptr, owner);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Whether a player seat has resigned (VIC-11).
     * @param {number} owner
     * @returns {boolean}
     */
    resigned_for(owner) {
        const ret = wasm.wasmsim_resigned_for(this.__wbg_ptr, owner);
        return ret !== 0;
    }
    /**
     * NET-09: serialize the full sim state as a save file
     * (magic + version + body + the state's SIM-05 hash — see
     * `Sim::save_game`). The client offers this in the pause
     * menu as a download; no renderer state is included.
     * @returns {Uint8Array}
     */
    save_game() {
        const ret = wasm.wasmsim_save_game(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Any player's score by owner tag (VIC-04):
     * `[military, economy, technology, society, total]` for owner
     * 0 (human) or 2 (opponent); Gaia and unknown tags read the
     * zero breakdown. Behind the end-of-match score table.
     * @param {number} owner
     * @returns {Float64Array}
     */
    score_for(owner) {
        const ret = wasm.wasmsim_score_for(this.__wbg_ptr, owner);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The diplomacy stance one seat holds toward another
     * (Teams T3a, NET-11): 0 = Ally, 1 = Neutral, 2 = Enemy —
     * the directed table's cell for (viewer, other), so the
     * diplomacy panel can paint both my row and the incoming
     * row (DE shows others' stance towards you). -1 for a
     * non-player seat. (This is the diplomacy table, NOT
     * CMB-09's per-unit stance.)
     * @param {number} viewer
     * @param {number} other
     * @returns {number}
     */
    stance_for(viewer, other) {
        const ret = wasm.wasmsim_stance_for(this.__wbg_ptr, viewer, other);
        return ret;
    }
    /**
     * Current state hash as hex, without advancing the sim.
     * @returns {string}
     */
    state_hash() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.wasmsim_state_hash(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * SIM-06 subsystem hash parts as one comma-separated string
     * of 16-char hex values: rng, world, economy, targeting,
     * full. Pure read, without advancing the sim — NET-04's
     * per-tick desync diagnostics consume the first four.
     * @returns {string}
     */
    state_hash_parts() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.wasmsim_state_hash_parts(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Stockpile as `[food, wood, gold, stone]` (f64 at the boundary).
     * The human player's — unchanged since M2; use `stockpile_for`
     * for another seat (M5).
     * @returns {Float64Array}
     */
    stockpile() {
        const ret = wasm.wasmsim_stockpile(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Any player's stockpile by owner tag (M5): `[food, wood, gold,
     * stone]` for owner 0 (human) or 2 (opponent).
     * @param {number} owner
     * @returns {Float64Array}
     */
    stockpile_for(owner) {
        const ret = wasm.wasmsim_stockpile_for(this.__wbg_ptr, owner);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {number}
     */
    stone() {
        const ret = wasm.wasmsim_stone(this.__wbg_ptr);
        return ret;
    }
    /**
     * Whether a Town Center's bell is currently rung (GAR-07).
     * @param {number} tc
     * @returns {boolean}
     */
    tc_bell_active(tc) {
        const ret = wasm.wasmsim_tc_bell_active(this.__wbg_ptr, tc);
        return ret !== 0;
    }
    /**
     * A Town Center's current arrow total (GAR-05/06).
     * @param {number} tc
     * @returns {number}
     */
    tc_garrison_arrows(tc) {
        const ret = wasm.wasmsim_tc_garrison_arrows(this.__wbg_ptr, tc);
        return ret >>> 0;
    }
    /**
     * Entities garrisoned in a Town Center (GAR-01).
     * @param {number} tc
     * @returns {number}
     */
    tc_garrison_count(tc) {
        const ret = wasm.wasmsim_tc_garrison_count(this.__wbg_ptr, tc);
        return ret >>> 0;
    }
    /**
     * Progress on the Town Center queue's head entry, 0..1 (M6).
     * @returns {number}
     */
    tc_progress() {
        const ret = wasm.wasmsim_tc_progress(this.__wbg_ptr);
        return ret;
    }
    /**
     * Progress on a specific Town Center queue's head entry, 0..1.
     * @param {number} tc
     * @returns {number}
     */
    tc_progress_for(tc) {
        const ret = wasm.wasmsim_tc_progress_for(this.__wbg_ptr, tc);
        return ret;
    }
    /**
     * The Town Center's queue as flat entry codes, head first
     * (M6): unit kinds keep their entity tag; technologies are
     * `100 + tech tag`. Behind the panel's queue display.
     * @returns {Uint32Array}
     */
    tc_queue() {
        const ret = wasm.wasmsim_tc_queue(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A specific Town Center's queue as flat entry codes — see
     * `tc_queue`.
     * @param {number} tc
     * @returns {Uint32Array}
     */
    tc_queue_for(tc) {
        const ret = wasm.wasmsim_tc_queue_for(this.__wbg_ptr, tc);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A specific Town Center's rally point as `[x, y, node, has]` —
     * the single-entry form of one `rally_points` entry.
     * @param {number} tc
     * @returns {Float64Array}
     */
    tc_rally_of(tc) {
        const ret = wasm.wasmsim_tc_rally_of(this.__wbg_ptr, tc);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The human player's researched-technology bitmask (M6): bit
     * per tech tag (`TechId::tag`); the Feudal bit reads set while
     * the player stands in the Feudal Age. Returned as f64, NOT
     * u32 (bot-loop, 2026-11-01): tags reached 32 (Sanctity) with
     * Castle P5a and 34 (Herbal Medicine) with P5e, and the u32
     * cast silently dropped every bit >= 32 — the Monastery techs
     * could never read as researched in the client, and the JS
     * `1 << tag` checks aliased them onto Loom/Feudal/Fletching.
     * A u64 mask is exact in an f64 (tags stay far below 2^53);
     * JS readers must test bits arithmetically, not with `<<`.
     * @returns {number}
     */
    tech_mask() {
        const ret = wasm.wasmsim_tech_mask(this.__wbg_ptr);
        return ret;
    }
    /**
     * Researched-technology bitmask of a specific player.
     * f64 for the full u64 mask — see `tech_mask` (tags >= 32
     * were truncated away by the old u32 cast, bot-loop
     * 2026-11-01).
     * @param {number} owner
     * @returns {number}
     */
    tech_mask_for(owner) {
        const ret = wasm.wasmsim_tech_mask_for(this.__wbg_ptr, owner);
        return ret;
    }
    /**
     * The generated map's terrain layer (M7, MAP-03): flat
     * row-major bytes, one per cell — terrain tags (MAP03-B):
     * 0 land, 1 deep water, 2 shallows, 3 dirt, 4 sand, 5 snow,
     * 6 ice, 7 ice navigable, 8 beach, 9 mangrove shallows.
     * @returns {Uint8Array}
     */
    terrain() {
        const ret = wasm.wasmsim_terrain(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Ticks elapsed. Returned as u32 (wraps after ~2.26 years at 60 Hz —
     * fine for the prototype; widen if a match ever needs more).
     * @returns {number}
     */
    tick_count() {
        const ret = wasm.wasmsim_tick_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Advance exactly one 60 Hz tick. Returns the per-tick state hash
     * as a 16-character hex string.
     * @returns {string}
     */
    tick() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.wasmsim_tick(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * `train_block_reason` for a specific Town Center (same tags).
     * @param {number} tc
     * @returns {number}
     */
    train_block_reason_at(tc) {
        const ret = wasm.wasmsim_train_block_reason_at(this.__wbg_ptr, tc);
        return ret >>> 0;
    }
    /**
     * Why Town Center training cannot currently proceed:
     * 0 ok, 1 no food, 2 queue full, 3 housed (at population cap).
     * @returns {number}
     */
    train_block_reason() {
        const ret = wasm.wasmsim_train_block_reason(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Entries waiting in the Town Center queue (villagers and,
     * since M6, research — the queue is shared).
     * @returns {number}
     */
    train_queue_len() {
        const ret = wasm.wasmsim_train_queue_len(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * The number of units aboard a Transport Ship (Water W4,
     * GAR-09) — the transport panel's cargo count.
     * @param {number} ship
     * @returns {number}
     */
    transport_cargo_count(ship) {
        const ret = wasm.wasmsim_transport_cargo_count(this.__wbg_ptr, ship);
        return ret >>> 0;
    }
    /**
     * A player's Dock trap-reseed desk, for the Dock panel
     * (Water W2b, ECO-15): `[paid trap reseeds queued,
     * auto trap-reseed on (0/1)]` — the `reseed_for` twin.
     * @param {number} owner
     * @returns {Uint32Array}
     */
    trap_reseed_for(owner) {
        const ret = wasm.wasmsim_trap_reseed_for(this.__wbg_ptr, owner);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A player's current tribute fee, in percent (TRD-04):
     * 30 by default, 20 with Coinage, 0 with Banking. Behind the
     * diplomacy screen's fee line.
     * @param {number} owner
     * @returns {number}
     */
    tribute_fee_pct_for(owner) {
        const ret = wasm.wasmsim_tribute_fee_pct_for(this.__wbg_ptr, owner);
        return ret;
    }
    /**
     * Entities garrisoned in a Battering Ram (Castle P4a,
     * GAR-10).
     * @param {number} host
     * @returns {number}
     */
    unit_garrison_count(host) {
        const ret = wasm.wasmsim_unit_garrison_count(this.__wbg_ptr, host);
        return ret >>> 0;
    }
    /**
     * Number of villagers (Town Center not counted).
     * @returns {number}
     */
    villager_count() {
        const ret = wasm.wasmsim_villager_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * VIC-02's countdown holder for the client's readout: the
     * owner byte of the player whose completed Wonder's
     * countdown is running (0 = first player, 2 = opponent), or
     * -1 while no countdown runs (setting off, no completed
     * Wonder standing, Sandbox). Mirrors the VIC-03 pair above.
     * @returns {number}
     */
    wonder_countdown_holder() {
        const ret = wasm.wasmsim_wonder_countdown_holder(this.__wbg_ptr);
        return ret;
    }
    /**
     * VIC-02's countdown clock for the client's readout: ticks
     * left until the holder's wonder victory while a countdown
     * runs (0 at expiry, when `match_state` has decided), or 0
     * while no countdown runs — read it together with
     * `wonder_countdown_holder`.
     * @returns {number}
     */
    wonder_countdown_ticks_left() {
        const ret = wasm.wasmsim_wonder_countdown_ticks_left(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    wood() {
        const ret = wasm.wasmsim_wood(this.__wbg_ptr);
        return ret;
    }
    /**
     * World half-extent in world units: the world spans [-half, half).
     * MAP-02: derived from the grid's own size (240 on Tiny, 288 on
     * Small) — the client reads this from the ABI together with
     * `grid_width`/`grid_height`, so a larger map renders
     * end-to-end with no client change.
     * @returns {number}
     */
    world_half() {
        const ret = wasm.wasmsim_world_half(this.__wbg_ptr);
        return ret;
    }
}
if (Symbol.dispose) WasmSim.prototype[Symbol.dispose] = WasmSim.prototype.free;
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_41e9ee4f547fc59a: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            const offset = table.grow(4);
            table.set(0, undefined);
            table.set(offset + 0, undefined);
            table.set(offset + 1, null);
            table.set(offset + 2, true);
            table.set(offset + 3, false);
        },
    };
    return {
        __proto__: null,
        "./skirmish_sim_bg.js": import0,
    };
}

const WasmSimFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmsim_free(ptr, 1));

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayI32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getInt32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

let cachedInt32ArrayMemory0 = null;
function getInt32ArrayMemory0() {
    if (cachedInt32ArrayMemory0 === null || cachedInt32ArrayMemory0.byteLength === 0) {
        cachedInt32ArrayMemory0 = new Int32Array(wasm.memory.buffer);
    }
    return cachedInt32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    return decodeText(ptr >>> 0, len);
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedFloat64ArrayMemory0 = null;
    cachedInt32ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('skirmish_sim_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
