// Skirmish II play page — dependency-free Canvas 2D view of the sim.
// Loaded by play/index.html (../app.js); it is the game's fullscreen
// page. The landing page no longer embeds the game.
//
// Renders the sim with a 2D isometric camera in the Age of Empires
// style: flat 2D sprites on a fixed 2:1 dimetric projection, painted
// back-to-front. No real 3D, no rotation — the same technique as the
// classic engine. On top of the M2 economy view it adds the M2.5 shell:
// start overlay + pause menu, AoE2-style unit selection (individual,
// box, shift, double-click — orders go only to the selection), a
// placement ghost (client mirror of the sim's placement rules — the
// sim validates every order itself), construction rendering, and the
// AoE2-style interface layout: top resource bar, bottom-left command
// panel, bottom-center selection panel, bottom-right minimap.
// M3 adds the combat view: the starting Scout Cavalry, Gaia animals
// (sheep/boars/deer) with capture and carcasses, the Barracks with
// Militia/Archer training, right-click attack orders, HP bars, and
// arrow rendering — all read from the sim through the ABI (owners,
// HP, projectiles); the client never simulates any of it.
// M4 adds the input & command completion: Shift+right-click queued
// orders (SEL-12), rally points set by right-clicking with the Town
// Center / Barracks selected, with the flag rendered (SEL-13),
// control groups on Ctrl/number keys (SEL-07), the idle villager /
// idle military keys and top-bar indicators (SEL-08/09, INF-03),
// H for the Town Center (SEL-10), the 60-unit selection cap
// (SEL-05), right-click orders on the minimap (SEL-16), and
// formation-keeping group moves.
// M13 adds the classic grid hotkeys (play/hotkeys.js): villager
// build pages on Q / W with the letter on each button placing it
// — the letter IS the button's place in the physical keyboard
// grid (rows Q W E / A S D / Z X C, so Q, Q raises a House) —
// slot letters on a selected building's panel, A for force
// drop-off, Ctrl+letter go-tos — and edge scrolling, the camera
// pan every other method shares the frame with.
//
// The ADAPTIVE QUALITY governor (play/quality.js) sits over all of
// this: it probes the device, picks a level (sprite direction tier,
// canvas resolution cap, cosmetic draw passes), and adapts at
// runtime from measured FPS. It only ever changes how the game is
// DRAWN — the sim, its tick loop and every command are untouched,
// so a Chromebook and a high-end MacBook play the identical game.
//
// Asset URLs are resolved relative to THIS module (import.meta.url),
// so the page works from /play/, from the site root, and from the
// github.io project path alike.

// M10 load order (Claudio's direction): the WASM sim is NOT
// imported statically. The lobby — browser, region pings, rooms —
// must work without ever fetching the .wasm; the heavy module is
// pulled in by ensureGameLoaded() inside the loading phase, when
// a match actually starts. `WasmSim` below is assigned there.
let WasmSim = null;
import {
  createMinimap, renderMinimap, minimapToWorld, cameraCenteredOn,
} from './play/minimap.js';
import {
  collectProbeSignals, scoreProbe, resolveMode, levelForMode,
  settingsFor, createGovernor,
} from './play/quality.js';
import {
  createControlGroups, createTapTracker, nextInCycle,
} from './play/groups.js';
import {
  FORMATIONS, createFormationChoice, formationApplies,
} from './play/formation.js';
import {
  TURN_TICKS as NET_TURN_TICKS, INITIAL_DELAY_TURNS as NET_DELAY_TURNS,
  REJOIN_GRACE_MS, LOAD_TIMEOUT_MS,
  PEER_STALL_TIMEOUT_MS,
  GAME_SPEED, GAME_SPEEDS, isGameSpeed, TICK_MS, advanceTicks,
  applyCommand as netApplyCommand, tcIdOf as netTcIdOf,
  createSession, createRecorder, replayEvents, isReplay,
  createRelayClient, probeRegionPing, makeRoomId, buildShortUrl,
  regionFromRoomId, claimRoomFromParams, buildPlayUrl,
  linkJoinRoom, pickFastestRegion, REGIONS as NET_REGIONS,
  probeAllRegions, sanitizePingTable, bestRegionForPair,
  roomCodeForRegion, makeMigrateNonce,
  normalizeTeams, packTeams, teamsIsDefault,
  packTeamsWithLock, normalizeTeamsUnlocked,
  normalizeMapSize, mapSizeIsDefault, mapSizeLabel,
} from './play/netplay.js';
import {
  cleanDisplayName, readStoredName, writeStoredName, displayName,
} from './play/growth.js';
import {
  createChatLink, TAUNTS, TAUNT_CODES,
} from './play/chat.js';
import {
  LOBBIES_REFRESH_MS, parseLobbies, lobbyRowModel, sortLobbyRows,
  joinTarget, filterLobbyRows, selectionSurvives, pingQuality,
} from './play/lobby.js';
import {
  checkPassword, checkNonce, peerAdmitted, guestAdmitted, canToggleReady,
  startGate, guestSlotOf, slotIsAi, slotSealed, slotAiMode,
  slotLabel, roomConfigText, peerSeatLabel,
  teamPickOf, teamsForPick, teamPickForTeams,
} from './play/room.js';
import {
  PAGE_KINDS, resolveHotkey, badgeForButton, panelCellFor, GRID_CELLS, edgePan,
} from './play/hotkeys.js';
import { diffFeedEvents } from './play/feed.js';
import { TECH_TREE, BUILDING_TREE, buildingState, techState, techTreeColumns } from './play/techtree.js';
import { createAudioEngine, cuesForSnapshotDiff, distanceGain } from './play/audio.js';
import {
  firstHpDrop, nearestHpDrop, alertFresh, alertFlashOn, alertDue,
} from './play/alerts.js';
import { ClickMarkers, markerHeads } from './play/clickmarker.js';
import { ImpactFlashes, MoveDust, flashShape, dustShape, isCavalryKind } from './play/fx.js';
import { pennantsForSelection, pennantShape } from './play/pennants.js';
import { occlusionFor, intersectionRect, occludedPickAt } from './play/occlusion.js';
import { wallLineCells, wallPiece } from './play/walls.js';
import {
  dir16FromVector, turnedDir16, faceForDir16, sheetRowForDir16,
} from './play/facing.js';
import {
  t, getLocale, setLocale, costText, genderOf,
} from './play/i18n.js';

const assetUrl = (rel) => new URL(rel, import.meta.url).href;

// --- Generated audio (2026-10-20, Claudio's request) -------------
// The engine (play/audio.js) synthesizes every cue with the Web
// Audio API — no files, no samples. It is fed ONLY from UI
// actions below and from own-seat state transitions (the event
// feed's snapshots, HP/idle/housed diffs in the top-bar update):
// never from the sim's internals, and it never writes back —
// lockstep determinism is untouched. The context stays locked
// until the first user gesture (see the unlock listeners in
// main()); cues asked for before that are dropped by design.
const gameAudio = createAudioEngine();
function playAudioCue(cue) {
  try { return gameAudio.play(cue); } catch { return false; }
}
/// An ambient cue attenuated by distance to the camera (INF-10:
/// combat and work noise scale with how far the action is).
function playAudioCueScaled(cue, gain) {
  try { return gameAudio.play(cue, { gain }); } catch { return false; }
}

/// The generated sound set (tools/sound-gen): unit-class voice
/// acknowledgments and one-shot effects from the asset bank. The
/// engine falls back to the synth cues above whenever an asset
/// has not loaded, so these wrappers never go accidentally mute.
function playAck(cls, action) {
  try { return gameAudio.playAck({ cls, action }); } catch { return false; }
}
function playSfx(key, gain = 1, delay = 0) {
  try { return gameAudio.playSound(key, { gain, delay }); } catch { return false; }
}
/// The typed under-attack alert: bells when the town is hit
/// (villagers, buildings), the horn when soldiers are.
function playAttackAlert(town) {
  try { return gameAudio.play({ type: 'attack', town: !!town }); } catch { return false; }
}
/// The faint ambient layer's scheduler tick (engine-timed).
function playAmbience() {
  try { return gameAudio.ambience(); } catch { return false; }
}

/// The acknowledgment class of a set of unit kind tags (the sim's
/// kinds): cavalry answers first, then footmen, archers, the
/// villager; a lone sheep answers for itself ('animal').
function ackClassForKinds(kinds) {
  if (kinds.includes(2)) return 'cavalry';
  if (kinds.some((k) => [3, 8, 9].includes(k))) return 'infantry';
  if (kinds.some((k) => [4, 10].includes(k))) return 'archer';
  if (kinds.includes(0)) return 'villager';
  if (kinds.includes(5)) return 'animal';
  return null;
}

/// Selection feedback with a voice: the newly selected group's
/// class acknowledges the click (a selected sheep bleats);
/// building selections and empty groups keep the plain tick.
function playSelectAck() {
  const st = entityState();
  const kinds = [];
  for (const id of selection) {
    const k = st.kinds[id];
    if (k != null) kinds.push(k);
  }
  const cls = ackClassForKinds(kinds);
  if (cls === 'animal') { playSfx('sheep.baa', 0.7); return; }
  if (cls) { playAck(cls, 'select'); return; }
  playAudioCue('select');
}

const params = new URLSearchParams(location.search);
const seed = parseInt(params.get('seed') || '7', 10);

// OCCLOG (bot-loop occorder5, 2026-11-18): opt-in client
// instrumentation for the occluded-outline attack defect (open
// since run #402; still open on the FIX #5 build in run #428's
// directed watch — the Scout walked to the hidden enemy's point
// and idled, and no staging since has reproduced it). With
// ?occlog=1 the client records, into window.__occlog (and the
// console), every canvas right-click's screen pixel + world
// point, orderAt's pick resolution (entityAt result, the
// outline and record-rect picks, the fog gate's verdict, the
// INF-12 record count), and every command issue() emits with
// its verdict — so one live session settles from the client's
// own mouth whether a right-click on an occluded enemy emitted
// {t:'attack', tg:<enemy>} or degraded, and if it degraded,
// which stage dropped it. Inert without the flag: occLog
// returns before touching anything, and no behaviour changes
// either way. Call sites inside the pick/order functions use
// `typeof occLog === 'function'` so the node harnesses that
// slice those functions out of this file (and stub their own
// environment) keep working unchanged.
const OCCLOG_ON = params.get('occlog') === '1';
const occLogEntries = [];
if (typeof window !== 'undefined') window.__occlog = occLogEntries;
function occLog(entry) {
  if (!OCCLOG_ON) return;
  const e = { at: performance.now(), ...entry };
  occLogEntries.push(e);
  console.info('[occlog]', e);
  occPanelUpdate();
}

// OCCLOG PANEL (bot-loop occorder6, 2026-11-19): the reader
// half of the occorder5 instrument. Run #430's directed live
// session proved the capture works — the scenario occurred and
// the right-click failed again — but the log could not be READ:
// the automated browser has no DevTools (Ctrl+Shift+J/I do
// nothing, no Inspect menu), so window.__occlog stayed locked
// behind a reader that does not exist there. This panel is
// that reader, in the page itself: with ?occlog=1 (and only
// then) a small fixed panel shows every entry as plain text as
// it is recorded, readable in an ordinary screenshot by a
// mouse-only agent. Placement: top-right under the resource
// bar — top-left is already the event feed's and chat log's
// column, and the height cap keeps it clear of the bottom
// command panel and the minimap. It is collapsible (Hide) and
// closeable (✕; window.__occlogShow() brings it back), and its
// Copy / Download buttons hand the session the full JSON.
// Without the flag nothing here runs: occPanelEnsure returns
// before touching the DOM and occLog returns before updating,
// so there are zero DOM additions and zero behaviour change.
// All DOM access is typeof-guarded, exactly like the occLog
// call sites, so the node harnesses that slice this block (and
// provide no document) keep working unchanged. The recording
// logic itself is untouched — the panel only READS
// occLogEntries, at the one hook at the end of occLog above.
let occPanelEl = null;
let occPanelBodyEl = null;
let occPanelTitleEl = null;
let occPanelCollapsed = false;
function occPanelText() {
  return occLogEntries.map((e) => {
    try { return JSON.stringify(e); } catch { return String(e); }
  }).join('\n');
}
function occPanelEnsure() {
  if (!OCCLOG_ON) return null;
  if (occPanelEl) return occPanelEl;
  if (typeof document === 'undefined' || !document
      || typeof document.createElement !== 'function'
      || !document.body || typeof document.body.appendChild !== 'function') return null;
  try {
    const panel = document.createElement('div');
    panel.id = 'occlog-panel';
    panel.style.cssText = 'position:fixed;top:calc(var(--beta-h, 30px) + 52px);right:12px;left:auto;z-index:60;width:min(460px,92vw);max-height:38vh;display:flex;flex-direction:column;background:rgba(8,6,2,0.93);border:1px solid rgba(201,162,39,0.8);border-radius:6px;color:#f0e6c8;font:11px/1.45 ui-monospace,Menlo,Consolas,monospace;box-shadow:0 8px 28px rgba(0,0,0,0.55);';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 6px;border-bottom:1px solid rgba(201,162,39,0.35);flex:0 0 auto;';
    const title = document.createElement('span');
    title.id = 'occlog-panel-title';
    title.textContent = 'occlog · 0';
    title.style.cssText = 'font-weight:700;flex:1 1 auto;white-space:nowrap;overflow:hidden;';
    head.appendChild(title);
    const mkBtn = (label, id) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.textContent = label;
      b.style.cssText = 'background:rgba(201,162,39,0.16);color:#f0e6c8;border:1px solid rgba(201,162,39,0.55);border-radius:4px;padding:1px 7px;font:inherit;cursor:pointer;flex:0 0 auto;';
      return b;
    };
    const copyBtn = mkBtn('Copy', 'occlog-copy');
    copyBtn.addEventListener('click', () => {
      try {
        if (typeof navigator !== 'undefined' && navigator && navigator.clipboard
            && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(JSON.stringify(occLogEntries));
        }
      } catch { /* the visible text is the primary channel */ }
    });
    const dlBtn = mkBtn('Download', 'occlog-download');
    dlBtn.addEventListener('click', () => {
      try {
        if (typeof Blob === 'undefined' || typeof URL === 'undefined'
            || typeof URL.createObjectURL !== 'function') return;
        const blob = new Blob([JSON.stringify(occLogEntries)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'occlog.json';
        a.click();
      } catch { /* the visible text is the primary channel */ }
    });
    const collapseBtn = mkBtn('Hide', 'occlog-collapse');
    collapseBtn.addEventListener('click', () => {
      occPanelCollapsed = !occPanelCollapsed;
      if (occPanelBodyEl) occPanelBodyEl.style.display = occPanelCollapsed ? 'none' : '';
      collapseBtn.textContent = occPanelCollapsed ? 'Show' : 'Hide';
    });
    const closeBtn = mkBtn('✕', 'occlog-close');
    closeBtn.addEventListener('click', () => { panel.style.display = 'none'; });
    head.appendChild(copyBtn);
    head.appendChild(dlBtn);
    head.appendChild(collapseBtn);
    head.appendChild(closeBtn);
    const body = document.createElement('pre');
    body.id = 'occlog-panel-body';
    body.style.cssText = 'margin:0;padding:6px 8px;overflow:auto;white-space:pre-wrap;word-break:break-all;flex:1 1 auto;';
    body.textContent = '';
    panel.appendChild(head);
    panel.appendChild(body);
    document.body.appendChild(panel);
    occPanelEl = panel;
    occPanelBodyEl = body;
    occPanelTitleEl = title;
    if (typeof window !== 'undefined') window.__occlogPanel = panel;
    return panel;
  } catch { return null; }
}
function occPanelUpdate() {
  if (!OCCLOG_ON) return;
  const panel = occPanelEnsure();
  if (!panel) return;
  if (occPanelTitleEl) occPanelTitleEl.textContent = `occlog · ${occLogEntries.length}`;
  if (occPanelBodyEl) {
    occPanelBodyEl.textContent = occPanelText();
    try { occPanelBodyEl.scrollTop = occPanelBodyEl.scrollHeight; } catch { /* cosmetic */ }
  }
}
function occPanelShow() {
  const panel = occPanelEnsure();
  if (panel) panel.style.display = '';
}
if (OCCLOG_ON && typeof window !== 'undefined') window.__occlogShow = () => occPanelShow();
if (OCCLOG_ON) occPanelEnsure();

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d');
// Interface chrome (play/index.html + play/ui.css). The command-grid
// buttons (#train / #build-0 / #build-1 / the research buttons) are
// REBUILT per selection context by renderCommands(), so they are
// reached through one delegated listener on #cmd-grid, never through
// stored refs.
const resFood = document.getElementById('res-food');
const resWood = document.getElementById('res-wood');
const resGold = document.getElementById('res-gold');
const resStone = document.getElementById('res-stone');
const resPop = document.getElementById('res-pop');
const resAge = document.getElementById('res-age'); // M6: the player's age
const gameClock = document.getElementById('game-clock'); // INF-08: the match clock (restored 2026-11-16)
const relicCountdownChip = document.getElementById('relic-countdown-chip'); // VIC-03: the relic countdown readout
const relicCountdownVal = document.getElementById('relic-countdown');
const kothCountdownChip = document.getElementById('koth-countdown-chip'); // Package I: the Monument countdown readout
const kothCountdownVal = document.getElementById('koth-countdown');
const wonderCountdownChip = document.getElementById('wonder-countdown-chip'); // VIC-02: the Wonder countdown readout
const wonderCountdownVal = document.getElementById('wonder-countdown');
const pauseBtn = document.getElementById('pause-btn');
// Diplomacy (Package K): the top-bar button and its overlay —
// the overlay is a live panel, never a pause (see refreshDiplo).
const diploBtn = document.getElementById('diplo-btn');
const diploOverlay = document.getElementById('diplo-overlay');
// Score + Technology Tree (INF-11 + INF-06, wave-1 leftovers):
// the top-bar doors and their overlays — live read-only panels
// like diplomacy, never a pause.
const scoreBtn = document.getElementById('score-btn');
const scoreOverlay = document.getElementById('score-overlay');
const techtreeBtn = document.getElementById('techtree-btn');
const techtreeOverlay = document.getElementById('techtree-overlay');
// Fullscreen toggle (Claudio, 2026-10-19): a top-bar button and
// a pause-menu entry, both driving the one toggleFullscreen().
const fullscreenBtn = document.getElementById('fullscreen-btn');
const pauseFullscreenBtn = document.getElementById('pause-fullscreen-btn');
// The floating fullscreen-exit pill + the once-per-session
// fullscreen hint: syncFullscreenUi owns the pill's visibility
// and label; the hint is shown by onFullscreenChange when a
// match start's fullscreen transition settles (see fsHintPending).
const fsExitPill = document.getElementById('fs-exit-pill');
const fsHintEl = document.getElementById('fs-hint');
// Close game (2026-11-26): the persistent "✕ Close game" button
// and its inline Leave/Stay confirm. syncCloseGameUi owns the
// button's visibility and labels; the exit itself is
// closeGameExit, down with the leave machinery. NOT the pill
// above: the pill leaves fullscreen, this closes the game.
const closeGameBtn = document.getElementById('close-game-btn');
const closeGameConfirmEl = document.getElementById('close-game-confirm');
const closeGameConfirmTxt = document.getElementById('close-game-confirm-txt');
const closeGameLeaveBtn = document.getElementById('close-game-leave');
const closeGameStayBtn = document.getElementById('close-game-stay');
// The app-drawn cursor for pointer lock (2026-10-23): shown only
// while the pointer is locked; the lock hides the OS cursor, so
// this arrow is what the player aims with then.
const lockCursorEl = document.getElementById('lock-cursor');
// The click-to-capture pill (2026-10-23 fix): shown whenever a
// live match wants the pointer captured but the lock is not held
// (a refused request, an Esc exit) — the visible, one-click way
// back into capture, instead of a silently windowed match.
const captureOverlayEl = document.getElementById('capture-overlay');
const captureOverlayTxt = document.getElementById('capture-overlay-txt');
// The pan-state line (bot-loop #635): one small readout under
// the pill naming the state that decides whether the arrow keys
// pan (locked / chat-open / replay / paused / ended) —
// syncPanState owns its text and visibility.
const panStateEl = document.getElementById('pan-state');
// Idle indicators (M4, INF-03): always-visible counts in the top bar;
// clicking one does what the '.' / ',' keys do (SEL-08/09).
const idleVilBtn = document.getElementById('idle-vil-btn');
const idleVilCount = document.getElementById('idle-vil-count');
const idleMilBtn = document.getElementById('idle-mil-btn');
const idleMilCount = document.getElementById('idle-mil-count');
const cmdGrid = document.getElementById('cmd-grid');
const selPortrait = document.getElementById('sel-portrait');
const selName = document.getElementById('sel-name');
const selInfo = document.getElementById('sel-info');
const selGrid = document.getElementById('sel-grid');
const feedEl = document.getElementById('event-feed');
const minimapCanvas = document.getElementById('minimap');
const mmCtx = minimapCanvas.getContext('2d');
const toast = document.getElementById('toast');
const pauseMenu = document.getElementById('pause-menu');
// Generated-audio controls (pause menu): the on/off toggle and
// the volume slider; wired in main(), voiced by applyStaticStrings.
const audioEnabledInput = document.getElementById('audio-enabled');
const audioVolumeInput = document.getElementById('audio-volume');
const resumeBtn = document.getElementById('resume-btn');
const restartBtn = document.getElementById('restart-btn');
const helpBtn = document.getElementById('help-btn');
const helpOverlay = document.getElementById('help-overlay');
const helpClose = document.getElementById('help-close');
const menuClose = document.getElementById('menu-close');
const helpCloseX = document.getElementById('help-close-x');
// M5 match-end overlay + start-overlay mode radios.
const endOverlay = document.getElementById('end-overlay');
const endTitle = document.getElementById('end-title');
const endDetail = document.getElementById('end-detail');
const endRestartBtn = document.getElementById('end-restart-btn');
const endMenuBtn = document.getElementById('end-menu-btn');
// The report / contribute overlay (2026-10-24),
// opened from the pause menu. Same relay pipeline as the
// end-of-match card, tagged by kind (see sendReport).
const reportBtn = document.getElementById('btn-report');
const reportOverlay = document.getElementById('report-overlay');
const reportType = document.getElementById('report-type');
const reportText = document.getElementById('report-text');
const reportName = document.getElementById('report-name');
const reportSendBtn = document.getElementById('report-send');
const reportCloseBtn = document.getElementById('report-close');
const reportCloseX = document.getElementById('report-close-x');
const reportThanks = document.getElementById('report-thanks');
const reportError = document.getElementById('report-error');
const modeInputs = document.querySelectorAll('input[name="match-mode"]');
// Package C: the pause menu's victory controls (radios + the two
// VIC-05 number fields). They feed chosenVictory live, the way
// the speed buttons feed chosenSpeed; Restart applies the pick.
const victoryInputs = document.querySelectorAll('input[name="victory-mode"]');
const vicTimeInput = document.getElementById('vic-time');
const vicScoreInput = document.getElementById('vic-score');
const vicRelicInput = document.getElementById('vic-relic'); // VIC-03: the relic-victory checkbox
const vicDeathMatchInput = document.getElementById('vic-deathmatch'); // Package I: the Death Match checkbox
const vicEmpireWarsInput = document.getElementById('vic-empirewars'); // Package I: the Empire Wars checkbox
const vicKothInput = document.getElementById('vic-koth'); // Package I: the King of the Hill checkbox
const vicAlliedInput = document.getElementById('vic-allied'); // Teams T2 (VIC-12): the Allied Victory checkbox
const vicUnlockedInput = document.getElementById('vic-unlocked'); // Teams T3b (NET-11): the Unlocked Teams checkbox (pause menu)
// End-of-match feedback block (2026-10-19): refs + state. The
// send goes to the relay's /feedback; once it succeeds the form
// never shows again (localStorage skirmish2.feedbackDone) — the
// GitHub star line stays. The ✕ hides the block for the rest of
// the page session only.
const feedbackBlock = document.getElementById('end-feedback');
const feedbackForm = document.getElementById('feedback-form');
const feedbackQuestion = document.getElementById('feedback-q');
const feedbackStarsEl = document.getElementById('feedback-stars');
const feedbackText = document.getElementById('feedback-text');
const feedbackError = document.getElementById('feedback-error');
const feedbackThanks = document.getElementById('feedback-thanks');
const feedbackSendBtn = document.getElementById('feedback-send');
const feedbackCloseBtn = document.getElementById('feedback-close');
const feedbackStarBtns = [1, 2, 3, 4, 5]
  .map((n) => document.getElementById(`feedback-star-${n}`));
let feedbackStars = 0; // 0 = no rating chosen
let feedbackCtx = null; // { result, durationTicks } of the ended match
let feedbackDismissed = false; // session-only (the ✕)

const COLORS = [
  '#e74c3c', '#3498db', '#2ecc71', '#f1c40f',
  '#9b59b6', '#1abc9c', '#e67e22', '#ecf0f1',
  '#ff7f50', '#7bed9f', '#70a1ff', '#ffa502',
  '#eccc68', '#ff6b81', '#a4b0be', '#57606f',
];

// Node kind tags (must match the sim's NodeKind::tag): 0 tree, 1 berry,
// 2 gold, 3 stone, 4 farm, 5 hunt carcass (boar/deer), 6 herd carcass
// (sheep), 7 shore fish, 8 deep fish (Water W2, ECO-15 —
// 200 / 250 food per spot, the sim's econ.rs rows), 9 fish trap
// (Water W2b, ECO-15 — 715 food, the completed trap's node).
// NODE_MAX is each kind's nominal full amount in the sim (for
// the remaining-amount bar / farm crop tint) — a carcass starts at what
// the animal was carrying, so its bar starts below full; CARRY_COLORS
// is the load dot shown above a hauling villager.
const NODE_MAX = [100, 125, 800, 350, 175, 340, 100, 200, 250, 715];
const CARRY_COLORS = ['#d9a05b', '#ff5da2', '#ffd700', '#c3c8cd', '#ff5da2', '#ff5da2', '#ff5da2', '#ff5da2', '#ff5da2', '#ff5da2'];
// Entity kind tags (must match the sim's EntityKind::tag).
const KIND_TC = 1;
const KIND_SHEEP = 5;
const KIND_RAM = 17;
const KIND_RELIC = 21; // Castle P5d: the relic (MNK-09)
const KIND_KING = 22; // Package C: the Regicide king (VIC-06) — builder's 21 was the Relic on main; renumbered 21 -> 22 at landing
// i18n: the display-name tables below are rebuilt from
// play/i18n.js on every locale switch (refreshNames) — the
// semantic ids index the string table (unit.<id>, building.<id>).
// Castle P5a: tags 18/19 are the P4 plan's reserved Mangonel /
// Scorpion slots — named here so the positional table keeps the
// Monk at his true tag 20; the two kinds (and their locale
// strings) land with slices P4b/P4c and are never rendered
// before then.
const KIND_I18N = ['villager', 'townCenter', 'scout', 'militia', 'archer',
  'sheep', 'boar', 'deer', 'manAtArms', 'spearman', 'skirmisher', 'wolf',
  'knight', 'lightCavalry', 'cavalryArcher', 'petard', 'tradeCart', 'batteringRam', 'mangonel', 'scorpion', 'monk', 'relic', 'king', 'fishingShip', 'galley',
  'fireGalley', 'demolitionRaft', 'hulk', 'warGalley', 'fireShip', 'demolitionShip', 'warHulk',
  // 32: Transport Ship (Water W4, GAR-09). 33: Trade Cog
  // (Water W5, TRD-05). The W5 tree carried slot 32 as a
  // reserved name while W4 was in flight; both are real here.
  'transportShip', 'tradeCog'];
let KIND_NAME = {
  0: 'Villager', 1: 'Town Center', 2: 'Scout Cavalry', 3: 'Militia',
  4: 'Archer', 5: 'Sheep', 6: 'Boar', 7: 'Deer', 8: 'Man-at-Arms',
  9: 'Spearman', 10: 'Skirmisher', 11: 'Wolf',
  12: 'Knight', 13: 'Light Cavalry', 14: 'Cavalry Archer', 15: 'Petard',
  16: 'Trade Cart', 17: 'Battering Ram', 18: 'Mangonel', 19: 'Scorpion',
  20: 'Monk', 21: 'Relic', 22: 'King', 23: 'Fishing Ship',
  24: 'Galley', 25: 'Fire Galley', 26: 'Demolition Raft', 27: 'Hulk',
  28: 'War Galley', 29: 'Fire Ship', 30: 'Demolition Ship', 31: 'War Hulk',
  32: 'Transport Ship', 33: 'Trade Cog', 34: 'Liu Bei',
};
// Selection-panel portraits per unit kind (SVG symbol ids in
// play/index.html).
const KIND_ICON = {
  0: 'i-villager', 2: 'i-villager', 3: 'i-militia', 4: 'i-archer', 5: 'i-pop',
  8: 'i-militia', 9: 'i-spearman', 10: 'i-skirmisher',
  12: 'i-villager', 13: 'i-villager', 14: 'i-archer', 15: 'i-petard',
  16: 'i-trade-cart', 17: 'i-ram', 18: 'i-mangonel', 19: 'i-scorpion',
  20: 'i-monk', 21: 'i-gold', 22: 'i-king', 23: 'i-fishing-ship',
  24: 'i-galley', 25: 'i-fire-galley', 26: 'i-demolition-raft', 27: 'i-hulk',
  28: 'i-war-galley', 29: 'i-fire-ship', 30: 'i-demolition-ship', 31: 'i-war-hulk',
  32: 'i-transport-ship', 33: 'i-trade-cog', 34: 'i-militia',
};

// Original PNG icon set (2026-10-19, AI generations via Base44 on
// Claudio's account — provenance in play/ui-art/README.md):
// full-bleed 128px squares with their own dark walnut background
// and thin gold frame, drawn in the reference game's icon
// language (a single large, clear pictogram per button) without
// copying any of its icons. Where a command button or selection
// portrait has a PNG below it replaces the older SVG symbol; the
// symbols remain for everything unmapped (resources, animals).
// Kind tags here match KIND_NAME / the sim's entity kinds.
const KIND_PNG = {
  0: 'villager.png', 2: 'scout.png', 3: 'militia.png', 4: 'archer.png',
  8: 'man-at-arms.png', 20: 'monk.png',
};
// An <img> glyph occupying the same slot (and classes) as the
// SVG icons, so every sizing rule applies unchanged.
function pngIcon(png, cls) {
  return `<img class="${cls}" src="ui-art/icons/${png}" alt="">`;
}

// Building kind tags (must match the sim's BuildingKind::tag):
// 0 house, 1 farm, 2 barracks (M2.5/M3); 3 lumber camp, 4 mill,
// 5 mining camp, 6 archery range, 7 stable, 8 blacksmith (M6);
// 9 palisade wall (BLD-13); 10 watch tower, 11 outpost (BLD-18);
// 12 market (BLD-19); 13 town center (Castle P1 — a construction
// record that converts into the TC entity on completion; its cost
// is 275 wood PLUS 100 stone: BUILD_COST holds the wood, the
// stone rides BUILD_COST_STONE); 14 stone wall (BLD-20 — the
// palisade's Feudal sibling: 0 wood, 5 stone per segment);
// 15 castle (Castle P3a — 0 wood, 650 stone, 4×4);
// 16 university (Castle P3c — 200 wood, 4×4);
// 17 siege workshop (Castle P4a — 200 wood, 4×4, requires a
// completed Blacksmith);
// 18 palisade gate, 19 stone gate (Package J, BLD-13 — 4×1 spans:
// 20 wood / 30 stone; the footprint table comes from the sim
// (BLD-06, `kind_footprints()`) — a gate's row reads 4x1 and
// the standing orientation is read back through buildings()
// and gate_states());
// 20 monastery (Castle P5a — 175 wood, 3×3, no prerequisite);
// 21 monument (Package I, AI-09/VIC-08 — the King of the Hill
// Monument: unconstructible, placed by the sim at the map
// center in KotH matches only; cost rows 0, footprint 4×4);
// 22 wonder (VIC-02 — 1000 wood PLUS 1000 stone PLUS 1000 gold:
// BUILD_COST holds the wood, the stone rides BUILD_COST_STONE
// and the gold BUILD_COST_GOLD; 5×5, Imperial Age).
// 23 dock (Water W1, BLD-14 — 150 wood, 3×3, Dark Age; its
// footprint must straddle a shoreline — the ghost mirror's
// shoreline case in mirrorValid; food-only drop-off).
// 24 fish trap (Water W2b, ECO-15 — 100 wood, 1×1, Feudal Age;
// built BY a Fishing Ship on one water cell — the ghost
// mirror's water case in mirrorValid; completes into a
// 715-food node, worked by one own Fishing Ship).
// Costs and footprints mirror the sim (MECHANICS-STUDY §5; the
// palisade row is the current DE wiki row — 3 wood per segment).
const BUILD_COST = [25, 60, 175, 100, 100, 100, 175, 175, 150, 3, 35, 25, 175, 275, 0, 0, 200, 200, 20, 0, 175, 0, 1000, 150, 100, 35, 35];
// Stone paid at placement, by kind tag (BLD-18's two defensive
// structures, the Town Center, the Stone Wall and the Castle
// cost stone; every other entry 0).
const BUILD_COST_STONE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 125, 5, 0, 100, 5, 650, 0, 0, 0, 30, 0, 0, 1000, 0, 0, 125, 125];
// Gold paid at placement, by kind tag (VIC-02: the Wonder is
// the first gold-cost kind; every other entry 0).
const BUILD_COST_GOLD = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1000, 0, 0, 0, 0];
const BUILD_I18N = ['house', 'farm', 'barracks', 'lumber', 'mill',
  'mining', 'range', 'stable', 'blacksmith', 'palisade', 'watchtower',
  'outpost', 'market', 'towncenter', 'stonewall', 'castle', 'university', 'siegeworkshop', 'palisadegate', 'stonegate', 'monastery', 'monument', 'wonder', 'dock', 'fishtrap', 'guardtower', 'keep'];
let BUILD_NAME = ['House', 'Farm', 'Barracks', 'Lumber Camp', 'Mill',
  'Mining Camp', 'Archery Range', 'Stable', 'Blacksmith', 'Palisade Wall',
  'Watch Tower', 'Outpost', 'Market', 'Town Center', 'Stone Wall', 'Castle', 'University', 'Siege Workshop', 'Palisade Gate', 'Stone Gate', 'Monastery', 'Monument', 'Wonder', 'Dock', 'Fish Trap', 'Guard Tower', 'Keep'];
// Footprints come from the sim's one table (BLD-06): a lazy
// cache over `kind_footprints()` — two values per kind tag,
// [w, h] in cells. The Farm reads 3x3 (DE-documented; Claudio's
// decision 2026-10-22, superseding the earlier 2x2
// specification); a gate's row reads its canonical 4x1.
let _kindFootprints = null;
function kindFootprints() {
  if (!_kindFootprints) {
    const flat = typeof sim.kind_footprints === 'function'
      ? sim.kind_footprints() : [];
    _kindFootprints = [];
    for (let t = 0; t + 1 < flat.length; t += 2) {
      _kindFootprints.push([flat[t], flat[t + 1]]);
    }
  }
  return _kindFootprints;
}
// The across edge of a kind's footprint (min(w, h)) — the
// scalar the client's square-shaped readers used to take from
// the client's own BUILD_SIZE table; for a gate it reads 1,
// the span's across edge, exactly as that table did.
function kindSize(kind) {
  const fp = kindFootprints()[kind];
  return fp ? Math.min(fp[0], fp[1]) : 2;
}
// The wall kinds (BLD-13 palisade, BLD-20 stone): 1×1 segments
// placed by dragged lines, not single footprints.
function isWallKind(kind) { return kind === 9 || kind === 14; }
// The gate kinds (Package J, BLD-13): 4×1 spans placed by a
// single click on the span's anchor cell — the sim resolves the
// orientation and replaces our own same-family wall segments
// under the span. A gate's wall family: 18 ↔ 9, 19 ↔ 14.
function isGateKind(kind) { return kind === 18 || kind === 19; }
const GATE_OF_WALL = { 9: 18, 14: 19 };
const WALL_OF_GATE = { 18: 9, 19: 14 };
const BUILD_ICON = ['i-house', 'i-farm', 'i-tc', 'i-lumber', 'i-mill',
  'i-mining', 'i-range', 'i-stable', 'i-blacksmith', 'i-palisade',
  'i-watchtower', 'i-outpost', 'i-market', 'i-tc', 'i-stonewall', 'i-castle', 'i-university', 'i-siegeworkshop', 'i-palisade', 'i-stonewall', 'i-monastery', 'i-monument', 'i-wonder', 'i-dock', 'i-fish-trap', 'i-watchtower', 'i-watchtower'];
// The PNG set above, per building kind tag (same order as
// BUILD_ICON): command buttons and building portraits.
const BUILD_PNG = ['house.png', 'farm.png', 'barracks.png', 'lumber-camp.png',
  'mill.png', 'mining-camp.png', 'archery-range.png', 'stable.png',
  'blacksmith.png', 'palisade-wall.png', 'watchtower.png', 'outpost.png',
  'market.png', 'town-center.png', 'stone-wall.png', 'castle.png', 'university.png',
  'siege-workshop.png', 'palisade-wall.png', 'stone-wall.png', 'monastery.png', 'monument.png', 'wonder.png', 'dock.png', 'fish-trap.png', 'watchtower.png', 'watchtower.png'];
// Building max HP by kind tag (the sim's building table, study
// §5) — for the enemy-building info panel (M5). The palisade
// entry is its Dark-Age value (150; 250 from Feudal, BLD-13 —
// the same base-column convention the House's 550 follows here);
// the Watch Tower's 850 is its pre-Castle value (BLD-18). The
// gates follow the same convention: 240 is the Palisade Gate's
// Dark column (400 from Feudal), 1650 the Stone Gate's Feudal
// column (2700 from Castle). The last entry completes the table
// (client batch, 2026-11-16): the Fish Trap (kind 24) was
// missing, so its panel HP read NaN — the sim's FISH_TRAP_HP
// (480, the Farm row it adopts) is the value. Kinds 25/26
// (BLD-18 completion): Guard Tower 1500, Keep 2250.
const BUILD_MAXHP = [550, 480, 1200, 550, 550, 550, 1500, 1500, 1200, 150, 850, 500, 1800, 2400, 1080, 4800, 2100, 1800, 240, 1650, 2100, 4800, 4800, 1800, 480, 1500, 2250];
// the Watch Tower's 850 is its pre-Castle value (BLD-18).
// WASM build commands by kind tag (M6 completes the set; BLD-13
// adds the palisade's single-segment form — dragged lines go
// through sim.push_build_wall_line, see attemptPlaceWallLine).
const PUSH_BUILD = ['push_build_house', 'push_build_farm', 'push_build_barracks',
  'push_build_lumber_camp', 'push_build_mill', 'push_build_mining_camp',
  'push_build_archery_range', 'push_build_stable', 'push_build_blacksmith',
  'push_build_palisade_wall', 'push_build_watch_tower', 'push_build_outpost',
  'push_build_market', 'push_build_town_center', 'push_build_stone_wall',
  'push_build_castle', 'push_build_university', 'push_build_siege_workshop', 'push_build_palisade_gate', 'push_build_stone_gate', 'push_build_monastery'];
const PUSH_BUILD_QUEUED = PUSH_BUILD.map((n) => `${n}_queued`);
// VIC-02: tag 21 (Monument) has no push form — it is
// unconstructible, so index 21 stays empty exactly as before;
// tag 22 is the Wonder.
PUSH_BUILD[22] = 'push_build_wonder';
PUSH_BUILD_QUEUED[22] = 'push_build_wonder_queued';
// Water W1 (BLD-14): tag 23 is the Dock.
PUSH_BUILD[23] = 'push_build_dock';
PUSH_BUILD_QUEUED[23] = 'push_build_dock_queued';
// Water W2b (ECO-15): tag 24 is the Fish Trap.
PUSH_BUILD[24] = 'push_build_fish_trap';
PUSH_BUILD_QUEUED[24] = 'push_build_fish_trap_queued';
// BLD-18 completion (2026-11-16): tags 25/26 are the Guard
// Tower and the Keep — the upgrade kinds standing Watch
// Towers convert into (and are born as, once researched).
PUSH_BUILD[25] = 'push_build_guard_tower';
PUSH_BUILD_QUEUED[25] = 'push_build_guard_tower_queued';
PUSH_BUILD[26] = 'push_build_keep';
PUSH_BUILD_QUEUED[26] = 'push_build_keep_queued';
// Own-building minimap colors by kind tag (M6); kinds without an
// entry keep the minimap's parchment default, the enemy's
// buildings are always ENEMY_COLOR.
const BUILDING_MINIMAP_COLOR = {
  3: '#8a6b42', 4: '#e5d9a8', 5: '#b9a24a', 6: '#c98f4e', 7: '#9a6a44', 8: '#6f6f76',
  9: '#7a5a34', 10: '#7a7a72', 11: '#a8843f', 12: '#b03a2e',
  13: '#d8cf9f', 14: '#8d8578', 15: '#a9a294', 16: '#7d7466', 17: '#6e5a41',
  18: '#7a5a34', 19: '#8d8578', 20: '#b3a284', 22: '#d4af37', 23: '#4a7a96',
  25: '#7a7a72', 26: '#7a7a72',
};

// Ages and technologies (M6). Age tags match the sim's Age::tag;
// tech tags match TechId::tag. Costs/times mirror the sim's table
// (study §8, OPENING-SPEC §2.6–2.7).
let AGE_NAMES = ['Dark Age', 'Feudal Age', 'Castle Age', 'Imperial Age'];
let TECH_NAME = {
  0: 'Loom', 1: 'Feudal Age', 2: 'Fletching', 3: 'Scale Mail Armor',
  4: 'Padded Archer Armor', 5: 'Man-at-Arms', 6: 'Wheelbarrow',
  7: 'Forging', 8: 'Scale Barding Armor', 9: 'Bloodlines',
  10: 'Double-Bit Axe', 11: 'Gold Mining', 12: 'Stone Mining',
  13: 'Horse Collar', 14: 'Castle Age', 15: 'Hand Cart',
  16: 'Light Cavalry', 17: 'Husbandry', 18: 'Imperial Age',
  19: 'Caravan', 20: 'Ballistics', 21: 'Murder Holes', 22: 'Treadmill Crane',
  23: 'Masonry', 24: 'Fortified Wall', 25: 'Coinage', 26: 'Banking',
  27: 'Town Watch', 28: 'Town Patrol', 29: 'Conscription',
  30: 'Heavy Plow', 31: 'Crop Rotation',
  32: 'Sanctity', 33: 'Fervor', 34: 'Herbal Medicine',
  35: 'Atonement', 36: 'Devotion', 37: 'Redemption', 38: 'Heresy',
  39: 'Block Printing', 40: 'Illumination', 41: 'Theocracy',
  42: 'Faith', 43: 'Bow Saw', 44: 'Two-Man Saw',
  45: 'Fishing Lines', 46: 'Gillnets', 47: 'Medium Warships',
  48: 'Careening', 49: 'Clinker Construction',
  50: 'Dry Dock', 51: 'Carvel Hull', 52: 'Shipwright',
  53: 'Siege Engineers', 54: 'Guard Tower', 55: 'Keep', 56: 'Arrowslits',
  57: 'Demolition Ship',
  58: 'Drilled March', 59: 'Siege Carpentry',
};
// Research-block explanations, indexed by the sim's ResearchBlock
// tag (0 ok — unused, 1 funds, 2 queue full, 3 already done,
// 4 requirements). Panel law (bot-loop, 2026-10-29): the HARD
// blocks (2 queue, 3 done, 4 requirements — age or prerequisite
// unmet) grey the research button, exactly like the train
// buttons' queue / housed blocks; the SOFT block (1 funds)
// stays clickable and flashes its reason on click, again like
// training's no-food block. Before this, block 4 left age-gated
// research (Light Cavalry, Husbandry) looking enabled — a click
// only flashed "Requirements not met yet." and queued nothing.
// ONE deliberate exception: the age-advance buttons stay active
// at block 4 — their lock is a building count the player can
// complete at once, and their refusal explains itself with
// dedicated text (cmd.feudalNeeds / cmd.castleNeeds, titles
// cmd.feudalGate / cmd.castleGate; pinned by the hotkeys smoke,
// case 3: Z's refusal explains itself).
let RESEARCH_BLOCK_TITLES = [
  '',
  'Not enough resources.',
  'The queue is full.',
  'Already researched.',
  'Requirements not met yet.',
];
// i18n: rebuild every display-name table from the string table
// in the active locale. Called once at load and on each switch.
function refreshNames() {
  const kn = {};
  KIND_I18N.forEach((id, tag) => { kn[tag] = t('unit.' + id); });
  KIND_NAME = kn;
  BUILD_NAME = BUILD_I18N.map((id) => t('building.' + id));
  AGE_NAMES = [t('age.dark'), t('age.feudal'), t('age.castle'), t('age.imperial')];
  TECH_NAME = {
    0: t('tech.loom'), 1: t('age.feudal'), 2: t('tech.fletching'),
    3: t('tech.scalemail'), 4: t('tech.padded'), 5: t('tech.maa'),
    6: t('tech.wheelbarrow'), 7: t('tech.forging'), 8: t('tech.barding'),
    9: t('tech.bloodlines'), 10: t('tech.doublebit'),
    11: t('tech.goldmining'), 12: t('tech.stonemining'),
    13: t('tech.horsecollar'), 14: t('age.castle'), 15: t('tech.handcart'),
    16: t('tech.lightcavalry'), 17: t('tech.husbandry'), 18: t('age.imperial'),
    19: t('tech.caravan'),
    20: t('tech.ballistics'), 21: t('tech.murderholes'),
    22: t('tech.treadmill'), 23: t('tech.masonry'),
    24: t('tech.fortifiedwall'),
    19: t('tech.caravan'), 25: t('tech.coinage'), 26: t('tech.banking'),
    27: t('tech.townwatch'), 28: t('tech.townpatrol'),
    29: t('tech.conscription'),
    30: t('tech.heavyplow'), 31: t('tech.croprotation'),
    32: t('tech.sanctity'), 33: t('tech.fervor'),
    34: t('tech.herbalmedicine'),
    35: t('tech.atonement'), 36: t('tech.devotion'),
    37: t('tech.redemption'), 38: t('tech.heresy'),
    39: t('tech.blockprinting'), 40: t('tech.illumination'),
    41: t('tech.theocracy'), 42: t('tech.faith'),
    43: t('tech.bowsaw'), 44: t('tech.twomansaw'),
    45: t('tech.fishinglines'), 46: t('tech.gillnets'),
    47: t('tech.mediumwarships'),
    48: t('tech.careening'), 49: t('tech.clinkerconstruction'),
    50: t('tech.drydock'), 51: t('tech.carvelhull'),
    52: t('tech.shipwright'),
    53: t('tech.siegeengineers'), 54: t('tech.guardtower'), 55: t('tech.keep'),
    56: t('tech.arrowslits'),
    57: t('tech.demolitionship'),
    58: t('tech.drilledmarch'), 59: t('tech.siegecarpentry'),
  };
  RESEARCH_BLOCK_TITLES = [
    '', t('block.noResources'), t('block.queueFullTrain'),
    t('block.alreadyDone'), t('block.requirements'),
  ];
  TRAIN_BLOCK_TITLES = [
    '', t('block.noResources'), t('block.queueFull'), t('block.housedLong'),
  ];
}
// (First refreshNames() runs at the top of main() — the tables'
// later declarations must be initialized first.)
// A queue entry's display name: unit codes are entity kind tags;
// research codes are 100 + tech tag.
const queueEntryName = (code) => (code < 100
  ? (KIND_NAME[code] || t('unit.fallback'))
  : (TECH_NAME[code - 100] || t('research.fallback')));

// --- Game shell state (client-only; never sim input) -------------------
let playing = false; // the match is live: the sim ticks (set at init — no start screen)
let paused = false; // pause menu open: the sim holds
let selection = new Set(); // selected unit ids — orders go ONLY to these (AoE2-style)
// The selected building, if any: { type: 'tc', id } for the Town
// Center (an entity) or { type: 'building', id, kind } for a placed
// building (House/Farm/Barracks). Null when units are selected.
let selectedBuilding = null;
// The info-selected animal, if any: the entity id of a living
// animal that is NOT ours (wild Gaia sheep/boar/deer, or the
// enemy's sheep). Information only — it takes no orders; the
// selection panel shows its portrait and hit points, as the
// reference does for an animal you click but do not own.
// Mutually exclusive with the unit/building selections.
let selectedAnimal = null;

// Selection invariants: the unit selection and the building selection
// are mutually exclusive — selecting one clears the other — and
// buildings never enter the unit Set (selectedUnits() also filters).
// Every selection change goes through these two helpers.
function selectUnits(set) {
  // SEL-05: one selection holds at most 60 units. Every path that
  // builds a selection (click, box, shift, double-click, control
  // groups, idle keys) funnels through here, so the cap lives here.
  selection = new Set([...set].slice(0, SELECTION_CAP));
  selectedBuilding = null;
  selectedAnimal = null;
  buildPage = null; // M13: a selection change closes any build page
  buildingGroup = null;
}
function selectBuilding(descOrNull) {
  occDeselect('building'); // FIX #18 (occorder21): a building selection replaces the unit selection
  selectedBuilding = descOrNull;
  selection = new Set();
  selectedAnimal = null;
  buildPage = null;
  buildingGroup = null;
}
function selectAnimal(id) {
  occDeselect('animal'); // FIX #18 (occorder21): an info selection replaces the unit selection
  selectedAnimal = id;
  selection = new Set();
  selectedBuilding = null;
  buildPage = null;
  buildingGroup = null;
}

// FIX #18 (bot-loop occorder21, 2026-11-20): deselection
// instrumentation, client-only, ?occlog=1 only. Run #446's
// capture was proven (occorder20) to be orderAt's
// empty-selection return: at click time the unit selection
// was already empty, but WHO cleared it was unproven — the
// client emptied the selection at several sites and none of
// them logged. Every site that empties the unit selection
// now calls occDeselect(via) BEFORE clearing, so the next
// live capture names the clearer in the log itself. Only a
// non-empty unit selection is a deselection event worth
// naming (a clear of an already-empty selection clears
// nothing); the size before clearing rides along. No
// behaviour changes: occLog is inert without the flag, and
// nothing here touches selection state.
function occDeselect(via) {
  if (typeof occLog === 'function' && selection.size) {
    occLog({ ev: 'deselect', via, size: selection.size });
  }
}

// QUALITYLOG (bot-loop qualitylog, 2026-11-21): quality/fog
// instrumentation, client-only, ?occlog=1 only — the
// discriminating instrument for the qualitymm defect (runs
// #451/#452: after Medium→Low→Medium the minimap showed NO
// terrain fill except a small patch around the base in every
// state, explored ground revealed by the Scout never appeared
// on it, and the main ground at Medium SOMETIMES rendered flat
// — the Low cosmetic set — including once after a hard reload).
// The qualitymm scoping handoff proved the switch reversible
// through the real modules in a stub DOM, so the defect lives
// in state that harness cannot see: the live session's fog, or
// the governor's live level vs the menu's active button, or the
// real minimap canvas. This instrument records exactly those
// three readings, from the REAL render path: draw() calls
// occQualState(mmTerrainCells) once per rendered frame, AFTER
// that frame's ground pass and renderMinimap, with the census
// renderMinimap itself returned for the terrain fillRects it
// issued and a census of the same FOG snapshot the frame drew
// from — never a parallel computation that could diverge.
// Emission is throttled to one line per 60 rendered frames,
// plus one line on the first frame after qualLogRequest():
// applyQuality (every quality change, manual or governor),
// setPaused opening the pause menu, and the three match-entry
// resets (resetSim / adoptSim / adoptLoadedSim — Restart and
// every match start) each request one, so a live capture holds
// a qualstate line at every discriminating moment. Inert
// without the flag, exactly like occDeselect above: occLog
// returns before recording anything, the request flag and the
// frame counter are invisible client state, and no behaviour
// changes either way — no render, quality, fog or sim logic
// moves; this block only READS live state at draw time.
let qualLogFrameCount = 0;
let qualLogPending = false;
function qualLogRequest() {
  qualLogPending = true;
}
function fogCensus(fog) {
  let fog0 = 0, fog1 = 0, fog2 = 0;
  if (fog) {
    for (let i = 0; i < fog.length; i++) {
      if (fog[i] === 0) fog0++;
      else if (fog[i] === 1) fog1++;
      else if (fog[i] === 2) fog2++;
    }
  }
  return { fog0, fog1, fog2 };
}
function occQualState(mmTerrainCells) {
  qualLogFrameCount += 1;
  const forced = qualLogPending;
  qualLogPending = false;
  if (!forced && qualLogFrameCount % 60 !== 0) return;
  if (typeof occLog !== 'function') return;
  const c = fogCensus(FOG);
  occLog({
    ev: 'qualstate', level: governor.level, groundStrokes: !!Q.groundStrokes,
    fog0: c.fog0, fog1: c.fog1, fog2: c.fog2, mmTerrainCells,
  });
}

// ATTACKWATCH (bot-loop engageclient3, 2026-11-24):
// attack-order follow-up instrumentation, client-only,
// ?occlog=1 only — the discriminating instrument for the
// "hidden attacker" defect (live sessions repeatedly show an
// ordered Militia dealing exactly 1 hit then going idle
// beside the foe, or arriving and idling; every sim-harness
// staging failed to reproduce it, so the suspect is this
// client's order path). The pre-existing instrument stopped
// at issue time: occLog records the rclick, the pick and
// every issue() verdict ({ev:'issue', cmd, ok}), so a live
// capture could prove an attack order was ACCEPTED — and
// then went blind. Nothing recorded what the attacker did
// NEXT, so "order dropped by the client after acceptance",
// "order reached the sim but the unit went idle" and "unit
// kept attacking but no damage landed" were indistinguishable
// from the log. This block closes that gap: when issue()
// accepts an {t:'attack'} command (ok true), a watch is
// registered for that (attacker, target) pair, and
// occAttackWatchSampleAll emits, per watch, one sample every
// ~1 s for up to ~10 s — plus an immediate sample whenever
// the sampled state KEY changes (idle flip, death,
// garrison) — reading exactly what the client itself can
// see: the sim tick, both HP pairs (entityState), both
// positions and their distance, whether the sim lists the
// attacker among idle_military(), the attacker's order-route
// and path lengths, and its garrison flag. Reading the
// samples: target HP falling while idle=false is a working
// attack; idle=true with the target alive and in reach is
// "reached the sim, unit idle"; an accepted issue line with
// NO watch samples at all would be this instrument's own
// failure, and a watch whose first sample already reads
// idle with no route/path is "order gone before the first
// second". Presentation/logging only: no sim call here
// mutates anything (entityState / idle_military /
// entity_order_route / entity_path are all read-only ABI),
// no order semantics change, and without the flag occLog
// returns before recording and no watch is ever registered
// (occAttackWatchStart returns on !OCCLOG_ON before touching
// state), so there is zero behaviour change either way. All
// live-state access is typeof/try-guarded, exactly like the
// occLog call sites, so the node harnesses that slice these
// functions out of this file keep working unchanged.
const OCC_ATTACK_WATCH_MS = 10000;
const OCC_ATTACK_SAMPLE_MS = 1000;
let occAttackWatches = [];
let occAttackTimer = null;
function occAttackNow() {
  try {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') return performance.now();
  } catch { /* fall through to Date */ }
  return Date.now();
}
function occAttackDist(aPos, tPos) {
  if (!aPos || !tPos) return null;
  const d = Math.hypot(aPos[0] - tPos[0], aPos[1] - tPos[1]);
  return Math.round(d * 100) / 100;
}
function occAttackStateOf(snap, dist) {
  if (!snap) return 'no-snapshot';
  if (snap.tHp != null && snap.tHp < 1) return 'target-dead';
  if (snap.aHp != null && snap.aHp < 1) return 'attacker-dead';
  if (snap.garrisoned) return 'garrisoned';
  if (snap.idle === true) return 'idle';
  if (dist != null && dist <= 3.5) return 'in-range';
  if ((snap.pathLen || 0) > 0 || (snap.routeLen || 0) > 0) return 'moving';
  return 'ordered';
}
function occAttackWatchStart(cmd, ok, nowMs) {
  // typeof-guarded: harnesses that slice this block without
  // the occLog block in scope must see an inert instrument.
  if (typeof OCCLOG_ON === 'undefined' || !OCCLOG_ON) return false;
  if (!cmd || cmd.t !== 'attack' || !ok) return false;
  if (cmd.e == null || cmd.tg == null) return false;
  const now = typeof nowMs === 'number' ? nowMs : occAttackNow();
  // One live watch per attacker: a re-issued attack replaces
  // the old watch (the sim order replaces the same way).
  occAttackWatches = occAttackWatches.filter((w) => w.e !== cmd.e);
  const snap = occAttackRead(cmd.e, cmd.tg);
  const dist = snap ? occAttackDist(snap.aPos, snap.tPos) : null;
  occAttackWatches.push({
    e: cmd.e, tg: cmd.tg, startedAt: now, lastSampleAt: null,
    lastKey: null, samples: 0,
  });
  if (typeof occLog === 'function') {
    occLog({
      ev: 'attack-watch', phase: 'issue', e: cmd.e, tg: cmd.tg, ok: true,
      tick: snap ? snap.tick : null,
      aHp: snap ? snap.aHp : null, tHp: snap ? snap.tHp : null,
      dist, state: occAttackStateOf(snap, dist),
    });
  }
  occAttackTimerEnsure();
  return true;
}
function occAttackRead(e, tg) {
  // Live reader: the client's own view of the pair, or null
  // when no sim/state is reachable (node harnesses, lobby).
  try {
    if (typeof entityState !== 'function') return null;
    if (typeof sim === 'undefined' || !sim) return null;
    const st = entityState();
    if (!st || e >= st.count || tg >= st.count) return null;
    let idle = null;
    try {
      if (typeof sim.idle_military === 'function') idle = sim.idle_military().includes(e);
    } catch { idle = null; }
    let routeLen = null;
    try {
      if (typeof sim.entity_order_route === 'function') {
        const r = sim.entity_order_route(e);
        routeLen = r ? Math.floor(r.length / 2) : null;
      }
    } catch { routeLen = null; }
    let pathLen = null;
    try {
      if (typeof sim.entity_path === 'function') {
        const r = sim.entity_path(e);
        pathLen = r ? Math.floor(r.length / 2) : null;
      }
    } catch { pathLen = null; }
    let tick = null;
    try { tick = typeof sim.tick_count === 'function' ? sim.tick_count() : null; } catch { tick = null; }
    return {
      tick,
      aHp: st.hp[e * 2], tHp: st.hp[tg * 2],
      aPos: [st.pos[e * 2], st.pos[e * 2 + 1]],
      tPos: [st.pos[tg * 2], st.pos[tg * 2 + 1]],
      idle,
      garrisoned: !!(st.garrisoned && st.garrisoned[e]),
      routeLen, pathLen,
    };
  } catch { return null; }
}
function occAttackWatchSampleAll(nowMs, readFn) {
  if (typeof OCCLOG_ON === 'undefined' || !OCCLOG_ON) return 0;
  const now = typeof nowMs === 'number' ? nowMs : occAttackNow();
  const read = typeof readFn === 'function' ? readFn : occAttackRead;
  let emitted = 0;
  const keep = [];
  for (const w of occAttackWatches) {
    const elapsed = now - w.startedAt;
    const snap = read(w.e, w.tg);
    const dist = snap ? occAttackDist(snap.aPos, snap.tPos) : null;
    const state = occAttackStateOf(snap, dist);
    const key = [state, snap ? snap.idle : null,
      snap && snap.tHp != null && snap.tHp < 1 ? 'tdead' : '',
      snap && snap.aHp != null && snap.aHp < 1 ? 'adead' : ''].join('|');
    const due = w.lastSampleAt == null || (now - w.lastSampleAt) >= OCC_ATTACK_SAMPLE_MS;
    const changed = w.lastKey != null && key !== w.lastKey;
    const ended = state === 'target-dead' || state === 'attacker-dead' || elapsed >= OCC_ATTACK_WATCH_MS;
    if ((due || changed) && typeof occLog === 'function') {
      occLog({
        ev: 'attack-watch', phase: ended ? 'end' : 'sample',
        e: w.e, tg: w.tg, elapsedMs: Math.round(elapsed),
        tick: snap ? snap.tick : null,
        aHp: snap ? snap.aHp : null, tHp: snap ? snap.tHp : null,
        aPos: snap ? snap.aPos : null, tPos: snap ? snap.tPos : null,
        dist, idle: snap ? snap.idle : null,
        garrisoned: snap ? snap.garrisoned : null,
        routeLen: snap ? snap.routeLen : null,
        pathLen: snap ? snap.pathLen : null,
        state, ...(ended ? { reason: state === 'target-dead' || state === 'attacker-dead' ? state : 'timeout' } : {}),
      });
      emitted += 1;
      w.lastSampleAt = now;
      w.samples += 1;
    }
    w.lastKey = key;
    if (!ended) keep.push(w);
  }
  occAttackWatches = keep;
  if (!occAttackWatches.length) occAttackTimerStop();
  return emitted;
}
function occAttackTimerEnsure() {
  if (occAttackTimer != null) return;
  // Browser only: node harnesses drive SampleAll by hand.
  if (typeof document === 'undefined') return;
  if (typeof setInterval !== 'function') return;
  try {
    occAttackTimer = setInterval(() => {
      try { occAttackWatchSampleAll(occAttackNow(), null); } catch { /* logging never breaks the frame */ }
    }, 250);
  } catch { occAttackTimer = null; }
}
function occAttackTimerStop() {
  if (occAttackTimer == null) return;
  try { if (typeof clearInterval === 'function') clearInterval(occAttackTimer); } catch { /* inert */ }
  occAttackTimer = null;
}

// SEL-05: the selection cap (the rulebook's number).
const SELECTION_CAP = 60;

// Control groups (M4, SEL-07): membership by entity id, client-side
// only — the store (play/groups.js) is pure logic; the sim stays the
// truth about which members are alive. The tap tracker powers the
// double-tap-to-center gesture.
const controlGroups = createControlGroups();
const groupTaps = createTapTracker();
// Battle formations (MOV-07): the standing formation choice
// for move orders — client-side setting only (play/formation.js
// is pure logic); the sim assigns the slots. Null (the default)
// keeps the long-standing keep-your-offset group move.
const formationChoice = createFormationChoice();
// Idle-key cycling memory (SEL-08/09): the last id each key handed
// out, so pressing again moves to the NEXT idle unit.
let idleCycleVil = -1;
let idleCycleMil = -1;

let mmGeom = null; // minimap geometry, created once the grid is known
const OWN_COLOR = '#4da3ff'; // our player blue on the minimap (villager tunic family)
// M5: the opponent's player color — red, the classic counterpart to
// the human's blue. Used on the minimap, the TC pennant, unit cloth
// in the vector draws, and the enemy sheep's brand mark.
const ENEMY_COLOR = '#e0483e';
const ENEMY_CLOTH = '#a02c22'; // scout/militia cloth, enemy
const ENEMY_ARCHER_CLOTH = '#8e3b2f'; // archer cloth, enemy
// Owner of the entity whose draw is running (set by the painter
// loop before each unit draw): how the draw functions pick the
// player color without changing every signature.
let drawOwner = 0;

// --- M5 match mode ------------------------------------------------------
// 'sandbox' (no opponent — the pre-M5 game) | 'easy' | 'normal'
// (the scripted AI at its two behavior profiles). Chosen on the
// start overlay, default AI Normal; ?mode= works like ?seed= and
// ?quality= (a support tool, never stored). MODE_TAG is the sim's
// MatchMode tag for WasmSim.new_match.
const MODE_TAG = { sandbox: 0, easy: 1, normal: 2, online: 3 };
let matchMode = ['sandbox', 'easy', 'normal'].includes(params.get('mode'))
  ? params.get('mode')
  : 'normal';
let builtMode = null; // the mode the current sim instance was built with
// SIM-11 (bot-loop, 2026-10-28): match speed. `matchSpeed` paces the
// LIVE local match (frame-loop accumulator + the replay meta recorded
// at match start); `chosenSpeed` is the pause menu's speed-row
// selection, applied on Restart like the match mode beside it. A
// hosted match instead takes the Create Lobby setting (net.speed),
// which the host's 'start' handshake carries to the guest. The sim
// never sees any of this — only the wall-clock conversion does.
let matchSpeed = GAME_SPEED;
let chosenSpeed = GAME_SPEED;
let matchEnded = false; // the victory/defeat overlay is up; the sim holds

// --- Package C: victory settings (VIC-05/06/07) ---------------------------
// The victory conditions are part of the match definition from
// tick 0, exactly like the mode: they enter through the sim
// constructor (WasmSim.new_match_victory), never change mid-match,
// and — in netplay — ride the 'start' handshake like the speed
// does, so both peers build the identical sim (the construction
// hash check would refuse anything else). Plain Conquest is all
// fields off; a default-settings build is WasmSim.new_match
// itself, byte-identical to the pre-Package-C game.
//   timeLimitTicks: the match clock in 60 Hz ticks (0 = none)
//   scoreTarget:    the VIC-04 total that wins on reaching it (0 = none)
//   regicide:       each player opens with a King; losing it loses
//   suddenDeath:    losing the last Town Center loses
//   relicVictory:   VIC-03 — garrisoning every relic on the map
//                   starts the map-size countdown; holding them
//                   to expiry wins, losing any one cancels it
//   deathMatch:     VIC-09 (Package I) — both players open on
//                   the Death Match stockpiles (20k/20k/10k/5k)
//   empireWars:     VIC-10 (Package I) — Feudal start with the
//                   pre-built town and 27 tasked villagers
//   kingOfTheHill:  VIC-08 (Package I) — hold the central
//                   Monument by presence for the countdown
//   alliedVictory:  VIC-12 (Teams T2) — win/lose predicates
//                   pool over the player's team (flags bit 7);
//                   an independent checkbox, like DE's: being
//                   allied and sharing victory are separate
const VICTORY_DEFAULT = { timeLimitTicks: 0, scoreTarget: 0, regicide: false, suddenDeath: false, relicVictory: false, deathMatch: false, empireWars: false, kingOfTheHill: false, alliedVictory: false };
let chosenVictory = { ...VICTORY_DEFAULT }; // the pause menu's pick (local matches, on Restart)
let matchVictory = { ...VICTORY_DEFAULT }; // the settings the current sim was built with

/// Foreign or stale input → a clean settings object. Ticks and
/// target are clamped to the WASM ABI's u32 / i32 widths.
function normalizeVictory(v) {
  if (!v || typeof v !== 'object') return { ...VICTORY_DEFAULT };
  const ticks = Number(v.timeLimitTicks);
  const target = Number(v.scoreTarget);
  return {
    timeLimitTicks: Number.isFinite(ticks) ? Math.min(Math.max(Math.floor(ticks), 0), 0xffffffff) : 0,
    scoreTarget: Number.isFinite(target) ? Math.min(Math.max(Math.floor(target), 0), 0x7fffffff) : 0,
    regicide: v.regicide === true,
    suddenDeath: v.suddenDeath === true,
    relicVictory: v.relicVictory === true,
    deathMatch: v.deathMatch === true,
    empireWars: v.empireWars === true,
    kingOfTheHill: v.kingOfTheHill === true,
    alliedVictory: v.alliedVictory === true,
  };
}
function victoryIsDefault(v) {
  const n = normalizeVictory(v);
  return n.timeLimitTicks === 0 && n.scoreTarget === 0 && !n.regicide && !n.suddenDeath && !n.relicVictory
    && !n.deathMatch && !n.empireWars && !n.kingOfTheHill && !n.alliedVictory;
}
/// The WASM ABI flags packing (bit 0 Regicide, bit 1 Sudden
/// Death, bit 2 Relic victory, bit 3 Death Match, bit 4 Empire
/// Wars, bit 5 King of the Hill, bit 7 Allied Victory — bits
/// 0/1 keep their Package C meanings, bit 2 VIC-03's; Package
/// I's modes sit at 3/4/5; bit 6 is the sim's Wonder victory,
/// which the prematch surface does not pack; Teams T2 takes
/// the last free bit, 7).
function victoryFlags(v) {
  return (v.regicide ? 1 : 0) | (v.suddenDeath ? 2 : 0) | (v.relicVictory ? 4 : 0)
    | (v.deathMatch ? 8 : 0) | (v.empireWars ? 16 : 0) | (v.kingOfTheHill ? 32 : 0)
    | (v.alliedVictory ? 128 : 0);
}
/// The one construction path for every match sim: default
/// settings build exactly the pre-Package-C sim; anything else
/// goes through the victory export. (A stale wasm build without
/// the export degrades to Conquest locally — and netplay's
/// construction-hash check refuses the mismatch, as designed.)
/// Teams T1: a non-default team assignment rides the teams
/// export when the wasm carries it; a stale wasm without that
/// export falls through to the victory/plain paths below, losing
/// the team pick the same way it loses victory settings — and a
/// mixed pair (one stale, one current) is refused by the same
/// construction-hash check, since non-default teams are hashed.
function buildMatchSim(seed, modeTag, victory, teams, teamsUnlocked = false, mapSize = 0) {
  const v = normalizeVictory(victory);
  const t = normalizeTeams(teams);
  const u = normalizeTeamsUnlocked(teamsUnlocked);
  const s = normalizeMapSize(mapSize);
  // MAP-02: a non-default size rides the sized export (kind 0 =
  // Arabia, the only kind today); a stale wasm without that
  // export falls through to the victory/teams paths below,
  // losing the size pick exactly the way a stale wasm loses
  // the kind pick — and netplay's construction-hash check
  // refuses a mixed pair, as designed. Tag 0 builds a sim
  // identical to new_match_victory_teams_kind's, so the default
  // path below stays the Tiny game exactly as before.
  if (s !== 0 && typeof WasmSim.new_match_victory_teams_kind_size === 'function') {
    return WasmSim.new_match_victory_teams_kind_size(seed, modeTag, v.timeLimitTicks, v.scoreTarget, victoryFlags(v), packTeamsWithLock(t, u), 0, s);
  }
  // Teams T3b: unlocked teams is non-default state even with the
  // default team ids (T3a's is_default includes the lock), so an
  // unlocked match must take the teams export too — its packed
  // word carries bit 16 (packTeamsWithLock). A stale wasm
  // without the export degrades exactly as it does for the team
  // pick: the lock is lost locally and netplay's
  // construction-hash check refuses a mixed pair.
  if ((!teamsIsDefault(t) || u) && typeof WasmSim.new_match_victory_teams === 'function') {
    return WasmSim.new_match_victory_teams(seed, modeTag, v.timeLimitTicks, v.scoreTarget, victoryFlags(v), packTeamsWithLock(t, u));
  }
  if (victoryIsDefault(v) || typeof WasmSim.new_match_victory !== 'function') {
    return WasmSim.new_match(seed, modeTag);
  }
  return WasmSim.new_match_victory(seed, modeTag, v.timeLimitTicks, v.scoreTarget, victoryFlags(v));
}
/// The replay-meta fragment: Conquest recordings stay exactly
/// the pre-Package-C shape; anything else carries its settings.
function victoryMeta(v) {
  return victoryIsDefault(v) ? {} : { victory: { ...normalizeVictory(v) } };
}
/// The prematch pick as a settings object: a condition kind
/// ('conquest' | 'regicide' | 'sudden') plus the VIC-05 numbers
/// as typed (minutes → 60 Hz ticks) plus the VIC-03 relic
/// toggle (a checkbox — it combines with any kind, like the
/// numbers do) plus the Package I mode toggles (checkboxes the
/// same way — Death Match / Empire Wars / King of the Hill
/// combine with any condition kind).
function victoryFromPick(kind, minutes, score, relic, modes) {
  const mins = Number(minutes);
  const pts = Number(score);
  const m = modes && typeof modes === 'object' ? modes : {};
  return normalizeVictory({
    timeLimitTicks: Number.isFinite(mins) && mins > 0 ? Math.floor(mins) * 3600 : 0,
    scoreTarget: Number.isFinite(pts) && pts > 0 ? Math.floor(pts) : 0,
    regicide: kind === 'regicide',
    suddenDeath: kind === 'sudden',
    relicVictory: relic === true,
    deathMatch: m.deathMatch === true,
    empireWars: m.empireWars === true,
    kingOfTheHill: m.kingOfTheHill === true,
    alliedVictory: m.alliedVictory === true,
  });
}
/// The inverse pick, for reflecting a settings object into the
/// prematch controls.
function victoryPickOf(v) {
  const n = normalizeVictory(v);
  return {
    kind: n.regicide ? 'regicide' : n.suddenDeath ? 'sudden' : 'conquest',
    minutes: n.timeLimitTicks ? Math.round(n.timeLimitTicks / 3600) : 0,
    score: n.scoreTarget || 0,
    relicVictory: n.relicVictory,
    deathMatch: n.deathMatch,
    empireWars: n.empireWars,
    kingOfTheHill: n.kingOfTheHill,
    alliedVictory: n.alliedVictory,
  };
}
/// The short localized label for summaries (the room's config
/// line): the condition kind plus any clock / score / relic /
/// Package I mode suffixes.
function victoryLabel(v) {
  const n = normalizeVictory(v);
  let label = t(n.regicide ? 'victory.regicide' : n.suddenDeath ? 'victory.sudden' : 'victory.conquest');
  if (n.timeLimitTicks) label += ' · ' + t('victory.minutes', { n: Math.round(n.timeLimitTicks / 3600) });
  if (n.scoreTarget) label += ' · ' + t('victory.points', { n: n.scoreTarget });
  if (n.relicVictory) label += ' · ' + t('victory.relic');
  if (n.deathMatch) label += ' · ' + t('victory.deathMatch');
  if (n.empireWars) label += ' · ' + t('victory.empireWars');
  if (n.kingOfTheHill) label += ' · ' + t('victory.kingOfTheHill');
  if (n.alliedVictory) label += ' · ' + t('victory.alliedVictory');
  return label;
}

// --- Teams T1: team settings (VIS-08) --------------------------------------
// The team assignment is part of the match definition from tick
// 0, exactly like the victory conditions: one team id per player
// slot, entering through the sim constructor
// (WasmSim.new_match_victory_teams, packed by netplay's
// packTeams), never changing mid-match, and — in netplay —
// riding the 'start' handshake like the victory settings do, so
// both peers build the identical sim (the construction hash
// check would refuse anything else; non-default teams are
// hashed). The default is distinct teams [1, 2] — the
// configuration the game has always shipped — and a
// default-settings build is byte-identical to the pre-T1 game.
// The ONLY surface in T1 is the room's guest-seat team pick
// (play/room.js): the host sets the guest seat Opponent (default)
// or Ally (same team — the two clients then render the shared
// line of sight the sim's fog_for serves). Solo vs-AI gets no
// team surface: an allied AI seat cannot exist, and an AI-room
// match likewise always builds with default teams. Teams T3b
// adds the lock's surface (the prematch/room unlocked toggle)
// and the diplomacy panel's stance controls on top of the same
// plumbing; an AI-room match likewise always builds locked.
const TEAMS_DEFAULT = [1, 2];
let matchTeams = [...TEAMS_DEFAULT]; // the settings the current sim was built with
// Teams T3b (NET-11): the lock half of the team settings —
// false = locked (DE's standard posture, the shipped default),
// true = unlocked (the diplomacy panel's stance selectors issue
// real commands). It rides beside the pair everywhere the pair
// rides (handshake, resync, replay meta) and enters the sim as
// bit 16 of the packed teams word. `chosenTeamsUnlocked` is the
// pause menu's pick for local matches, applied on Restart like
// the victory pick beside it.
let matchTeamsUnlocked = false;
let chosenTeamsUnlocked = false;
/// The replay-meta fragment: distinct-team locked recordings
/// stay exactly the pre-T1 shape; anything else carries its
/// pair, plus the unlocked flag while unlocked.
function teamMeta(t, unlocked = false) {
  const u = normalizeTeamsUnlocked(unlocked);
  if (teamsIsDefault(t) && !u) return {};
  return u
    ? { teams: [...normalizeTeams(t)], teamsUnlocked: true }
    : { teams: [...normalizeTeams(t)] };
}

// --- MAP-02: map size ----------------------------------------------------
// The size tag the current sim was built with (0 = Tiny, the
// default; 1 = Small, 2 = Medium). Like the victory settings and
// the team assignment it is part of the match definition from
// tick 0: it enters through the sim constructor
// (WasmSim.new_match_victory_teams_kind_size), never changes
// mid-match, and rides the 'start' handshake, the resync and the
// replay meta beside them, so both peers build the identical
// sim. The ONLY surface is the Lobby create panel's picker;
// solo vs-AI gets no size surface and always builds Tiny.
let matchMapSize = 0;
/// The replay-meta fragment: Tiny recordings stay exactly the
/// pre-MAP-02 shape; anything else carries its size tag.
function sizeMeta(mapSize) {
  const s = normalizeMapSize(mapSize);
  if (mapSizeIsDefault(s)) return {};
  return { mapSize: s };
}

// --- M8: lockstep multiplayer -------------------------------------------
// Send-a-link 1v1 over the dumb relay (play/netplay.js holds the
// whole protocol; this file integrates it). `net` is null in every
// local mode — the single-player path below is byte-for-byte the
// pre-M8 game; netplay activates only from the lobby or a room link.
// The seat this client plays: 0 = the first player (host), 2 = the
// second (guest). All "own/foe" checks and per-seat HUD reads go
// through localOwner/foeOwner() so the guest sees its own village.
const RELAY_HTTP = 'https://skirmish-relay.hoardserdure7.workers.dev';
const BUILD_VERSION = 'm8';

// --- the player name + report form (2026-10-24) ------------------
//
// Claudio's rule: SUPER EASY. Nothing here ever gates playing —
// no account, no form, no login. The name is a display string
// stored on this device, riding the match handshake; the report
// form posts into the same relay feedback pipeline as the
// end-of-match card.

/// This player's display name: the name typed once in the
/// lobby, else "Guest".
function myName() {
  return displayName({ stored: readStoredName(localStorage) });
}
let localOwner = 0;
let myTcId = 0; // entity id of the LOCAL player's Town Center
const foeOwner = () => (localOwner === 0 ? 2 : 0);
let net = null; // netplay controller (see openLobby / startNetMatch)
let aiRoom = null; // M12: { mode, seed } while an AI-room match is the
// live game. The room dissolves the moment such a match begins (the
// match is local — see beginAiMatch), so this small marker is what
// lets Restart replay the same configuration and Back to menu find
// the Lobby Browser again, exactly like a local match's mode does.
let localRecorder = null; // replay recorder for LOCAL matches (M8)
let playback = null; // replay playback state while a replay runs

/// Show the victory/defeat overlay (M5). Called by the frame loop
/// the first tick the sim reports a decided match; the sim itself
/// would keep ticking harmlessly, but the picture freezes at the
/// decision — Restart and Back to menu are the exits.
function showMatchEnd(ms) {
  matchEnded = true;
  closeLivePanels(); // the end card replaces the live panels, never stacks over them
  syncCaptureOverlay();
  // The end card (score, feedback form) is real-cursor work.
  exitGamePointerLock();
  const secs = Math.floor(sim.tick_count() / 60);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  endTitle.textContent = ms === 1 ? t('end.victory') : t('end.defeat');
  endDetail.textContent = ms === 1
    ? t('end.detailVictory', { time: `${mm}:${ss}` })
    : t('end.detailDefeat', { time: `${mm}:${ss}` });
  feedbackCtx = {
    result: ms === 1 ? 'victory' : 'defeat',
    durationTicks: sim.tick_count(),
  };
  playAudioCue(ms === 1 ? 'victory' : 'defeat');
  renderEndScore();
  renderEndStats();
  renderEndFeedback();
  endOverlay.style.display = 'flex';
}

/// Fill the end card's score table (VIC-04): the sim's four DE
/// categories plus total for both seats, read at the decision
/// tick. score_for answers [military, economy, technology,
/// society, total] per owner tag — the local seat and the foe's,
/// whichever chair this client sits in.
function renderEndScore() {
  if (!document.getElementById('end-score')) return;
  const you = sim.score_for(localOwner);
  const foe = sim.score_for(foeOwner());
  const rows = ['military', 'economy', 'technology', 'society', 'total'];
  rows.forEach((row, i) => {
    const y = document.getElementById(`end-score-you-${row}`);
    const f = document.getElementById(`end-score-foe-${row}`);
    if (y) y.textContent = String(you[i]);
    if (f) f.textContent = String(foe[i]);
  });
}

/// Diplomacy (Package K, TRD-04 + INF-07): the screen shows
/// what is always public in-match — every player's stance, Age,
/// score (VIC-04) and population — and hosts tribute. It never
/// shows the other player's stockpile, queue contents or
/// research in progress: INF-07's private half holds by
/// construction, because this panel reads only the public
/// per-player fields, the same lens the end card uses. Opening
/// it never pauses the match (online, nothing may).
const DIPLO_RES = [
  { key: 'food', tag: 1, icon: 'i-food', idx: 0 },
  { key: 'wood', tag: 2, icon: 'i-wood', idx: 1 },
  { key: 'gold', tag: 3, icon: 'i-gold', idx: 2 },
  { key: 'stone', tag: 4, icon: 'i-stone', idx: 3 },
];
let diploBuilt = false;
function buildDiplo() {
  if (diploBuilt) return;
  diploBuilt = true;
  const grid = document.getElementById('diplo-tribute-grid');
  if (!grid) return;
  for (const res of DIPLO_RES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost diplo-send';
    btn.id = `diplo-send-${res.key}`;
    btn.innerHTML = `<svg class="ui-icon"><use href="#${res.icon}"/></svg> <span></span>`;
    btn.addEventListener('click', (ev) => {
      const amount = ev.shiftKey ? 500 : 100;
      if (!issue({ t: 'tribute', to: foeOwner(), r: res.tag, a: amount })) {
        flash(t('diplo.notEnough', { res: t('res.' + res.key) }));
        return;
      }
      playAudioCue('orderBuilding');
      flash(t('diplo.sent', { amount, res: t('res.' + res.key) }));
      refreshDiplo();
    });
    grid.append(btn);
  }
}

/// The localized name of a diplomacy stance tag (Teams T3a's
/// STANCE_* tags: 0 Ally / 1 Neutral / 2 Enemy), or the em dash
/// for a non-player seat (the ABI's -1).
function diploStanceName(tag) {
  if (tag === 0) return t('diplo.ally');
  if (tag === 1) return t('diplo.neutral');
  if (tag === 2) return t('diplo.enemy');
  return '—';
}

/// Repaint the diplomacy screen from the sim's public fields:
/// both rows (stance, Age, score total, population) and the
/// tribute desk (the local fee, and each resource's send button
/// armed exactly when the sim would accept a 100 tribute —
/// holdings ≥ 30 and ≥ amount + fee; the sim re-validates at
/// apply time regardless).
/// Teams T3b (NET-11): the stance cells are real data now — my
/// row toward the foe and the incoming row (the foe's stance
/// toward me, which DE's diplomacy tab also shows) read through
/// the T3a ABI (`stance_for`). In an unlocked match the foe row
/// carries a stance selector issuing {t:'diplomacy'} through
/// the ordinary command path; in a locked match the selector
/// renders disabled and the panel states the lock — the panel
/// never offers a control the sim will refuse. A stale wasm
/// without the ABI reads as locked with the pre-T3b Enemy
/// placeholder, exactly the degradation the constructor has.
function refreshDiplo() {
  if (!sim || !diploOverlay || diploOverlay.style.display === 'none') return;
  buildDiplo();
  const youScore = sim.score_for(localOwner);
  const foeScore = sim.score_for(foeOwner());
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  set('diplo-you-age', AGE_NAMES[myAge()] || AGE_NAMES[0]);
  set('diplo-you-score', youScore[4]);
  set('diplo-you-pop', myPop());
  set('diplo-foe-age', AGE_NAMES[sim.age_for(foeOwner())] || AGE_NAMES[0]);
  set('diplo-foe-score', foeScore[4]);
  set('diplo-foe-pop', sim.population_for(foeOwner()));
  // Teams T3b: stance cells + selector from the ABI.
  const hasStanceAbi = typeof sim.stance_for === 'function';
  const myStance = hasStanceAbi ? sim.stance_for(localOwner, foeOwner()) : -1;
  const incoming = hasStanceAbi ? sim.stance_for(foeOwner(), localOwner) : -1;
  if (hasStanceAbi) {
    set('diplo-foe-stance', diploStanceName(myStance));
    set('diplo-foe-incoming', diploStanceName(incoming));
  }
  const diploUnlocked = hasStanceAbi && matchTeamsUnlocked && !playback;
  const stanceSel = document.getElementById('diplo-foe-stance-select');
  if (stanceSel) {
    stanceSel.disabled = !diploUnlocked;
    if (myStance === 0 || myStance === 1 || myStance === 2) {
      stanceSel.value = String(myStance);
    }
    const optKeys = ['diplo.ally', 'diplo.neutral', 'diplo.enemy'];
    for (let tag = 0; tag <= 2; tag++) {
      const opt = document.getElementById(`diplo-stance-opt-${tag}`);
      if (opt) opt.textContent = t(optKeys[tag]);
    }
  }
  set('diplo-lock-note', t(diploUnlocked ? 'diplo.unlockedNote' : 'diplo.lockedNote'));
  const fee = sim.tribute_fee_pct_for(localOwner);
  set('diplo-fee-note', t('diplo.feeNote', { pct: fee }));
  const stock = myStock();
  const cost100 = 100 + Math.ceil((100 * fee) / 100);
  for (const res of DIPLO_RES) {
    const btn = document.getElementById(`diplo-send-${res.key}`);
    if (!btn) continue;
    btn.disabled = stock[res.idx] < 30 || stock[res.idx] < cost100;
    btn.title = t('diplo.sendTitle', { res: t('res.' + res.key) });
    const label = btn.querySelector('span');
    if (label) label.textContent = t('res.' + res.key);
  }
}

function setDiplo(open) {
  if (!diploOverlay) return;
  diploOverlay.style.display = open ? 'flex' : 'none';
  if (open) refreshDiplo();
  syncCaptureOverlay(); // the pill hides under this panel, returns when it closes
}

/// Score (INF-11): the live standings — every player's Age,
/// population and total score (the VIC-04 total; DE keeps the
/// four categories for the post-game screen, and so does the
/// end card here). Public fields only (INF-07), read through
/// the same lens as the diplomacy screen. Never pauses.
function refreshScoreboard() {
  if (!sim || !scoreOverlay || scoreOverlay.style.display === 'none') return;
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  set('score-you-age', AGE_NAMES[myAge()] || AGE_NAMES[0]);
  set('score-you-pop', myPop());
  set('score-you-total', sim.score_for(localOwner)[4]);
  set('score-foe-age', AGE_NAMES[sim.age_for(foeOwner())] || AGE_NAMES[0]);
  set('score-foe-pop', sim.population_for(foeOwner()));
  set('score-foe-total', sim.score_for(foeOwner())[4]);
}

function setScore(open) {
  if (!scoreOverlay) return;
  scoreOverlay.style.display = open ? 'flex' : 'none';
  if (open) refreshScoreboard();
  syncCaptureOverlay(); // the pill hides under this panel, returns when it closes
}

/// Technology Tree (INF-06): the full-screen research graph —
/// every technology in play/techtree.js (the pinned mirror of
/// the sim's table), columns by the Age each requires, grouped
/// under its host building, painted with the LOCAL player's
/// met/unmet prerequisites — plus the BUILDING_TREE building
/// entries, standing alone in their Age column (villagers
/// build them; they have no host building). A view, not a
/// panel: nothing here issues an order. Never pauses.
let techtreeBuilt = false;
function buildTechTree() {
  if (techtreeBuilt) return;
  techtreeBuilt = true;
  const body = document.getElementById('techtree-body');
  if (!body) return;
  const cols = [];
  techTreeColumns().forEach((groups, ageIdx) => {
    const col = document.createElement('div');
    col.className = 'techtree-col';
    const h = document.createElement('h3');
    h.dataset.ageCol = String(ageIdx);
    col.append(h);
    for (const g of groups) {
      const host = document.createElement('div');
      host.className = 'techtree-host';
      host.textContent = BUILD_NAME[g.host] || '';
      col.append(host);
      for (const e of g.entries) {
        const node = document.createElement('div');
        node.className = 'techtree-node';
        node.id = `tt-node-${e.tag}`;
        const name = document.createElement('span');
        name.className = 'tt-name';
        const cost = document.createElement('span');
        cost.className = 'tt-cost';
        const req = document.createElement('span');
        req.className = 'tt-req';
        node.append(name, cost, req);
        col.append(node);
      }
    }
    body.append(col);
    cols.push(col);
  });
  // The building entries (BUILDING_TREE, play/techtree.js):
  // a building has no host building — villagers build it — so
  // its node stands alone in its Age column, in the same node
  // shape as a technology's. (The Palisade Wall, Dark Age, was
  // missing from the tree entirely — bot-loop runs #405–#422:
  // TECH_TREE is technologies only, so no building could ever
  // appear; the only wall a player found was Fortified Wall.)
  for (const e of BUILDING_TREE) {
    const col = cols[e.age];
    if (!col) continue;
    const node = document.createElement('div');
    node.className = 'techtree-node';
    node.id = `tt-bld-${e.kind}`;
    const name = document.createElement('span');
    name.className = 'tt-name';
    const cost = document.createElement('span');
    cost.className = 'tt-cost';
    const req = document.createElement('span');
    req.className = 'tt-req';
    node.append(name, cost, req);
    col.append(node);
  }
}

function refreshTechTree() {
  if (!sim || !techtreeOverlay || techtreeOverlay.style.display === 'none') return;
  buildTechTree();
  const mask = myTechMask();
  const age = myAge();
  document.querySelectorAll('#techtree-body .techtree-col h3').forEach((h) => {
    h.textContent = AGE_NAMES[Number(h.dataset.ageCol)] || '';
  });
  const resKeys = ['food', 'wood', 'gold', 'stone'];
  for (const e of TECH_TREE) {
    const node = document.getElementById(`tt-node-${e.tag}`);
    if (!node) continue;
    const state = techState(e, mask, age);
    node.classList.toggle('done', state === 'done');
    node.classList.toggle('locked', state === 'locked');
    node.querySelector('.tt-name').textContent = TECH_NAME[e.tag] || '';
    const pairs = e.cost
      .map((n, i) => [n, resKeys[i]])
      .filter(([n]) => n > 0);
    node.querySelector('.tt-cost').textContent =
      `${costText(pairs)} · ${e.secs} s · ${t('tree.' + state)}`;
    node.querySelector('.tt-req').textContent =
      e.requires != null && state !== 'done'
        ? t('tree.requires', { name: TECH_NAME[e.requires] || '' })
        : '';
  }
  // The building entries: named from BUILD_NAME (the i18n
  // building table, exactly as the build panel names them),
  // costed in the tech nodes' own line format, and painted
  // available/locked from the player's Age alone — a building
  // is built, never researched, so it is never 'done'.
  for (const e of BUILDING_TREE) {
    const node = document.getElementById(`tt-bld-${e.kind}`);
    if (!node) continue;
    const state = buildingState(e, age);
    node.classList.toggle('done', state === 'done');
    node.classList.toggle('locked', state === 'locked');
    node.querySelector('.tt-name').textContent = BUILD_NAME[e.kind] || '';
    const pairs = e.cost
      .map((n, i) => [n, resKeys[i]])
      .filter(([n]) => n > 0);
    node.querySelector('.tt-cost').textContent =
      `${costText(pairs)} · ${e.secs} s · ${t('tree.' + state)}`;
    node.querySelector('.tt-req').textContent = '';
  }
  const legend = document.getElementById('techtree-legend');
  if (legend) {
    legend.textContent = `${t('tree.done')} · ${t('tree.available')} · ${t('tree.locked')}`;
  }
}

function setTechTree(open) {
  if (!techtreeOverlay) return;
  techtreeOverlay.style.display = open ? 'flex' : 'none';
  if (open) refreshTechTree();
  syncCaptureOverlay(); // the pill hides under this panel, returns when it closes
}

/// Close the three live, non-pausing panels (Diplomacy, Score,
/// Technology Tree) at a match boundary (bot-loop leak, runs
/// #418/#419): the panels are per-match views — left open, the
/// tree stayed display:flex behind the end card, peered out
/// behind the Lobby Browser after Back to menu, and was still
/// open inside the next match. Called by showMatchEnd /
/// netMatchEnd (match end), openLobby (leaving to the lobby)
/// and the per-match adopters resetSim / adoptSim /
/// adoptLoadedSim (new match). In-match behaviour is
/// untouched: the panels still toggle live and never pause.
function closeLivePanels() {
  setDiplo(false);
  setScore(false);
  setTechTree(false);
}

/// INF-11's score timeline: the client samples both players'
/// PUBLIC total scores once per game minute as the match runs
/// (the rule's own Impl note — the sim keeps no history), and
/// the end card draws the two lines. Per-match state, reset at
/// every match start beside the feed's and audio's resets.
let scoreHistory = []; // [[youTotal, foeTotal], ...] per minute
let scoreSampledMinute = -1;
function resetScoreHistory() {
  scoreHistory = [];
  scoreSampledMinute = -1;
  revealMap = false;
  const chip = document.getElementById('end-results-chip');
  if (chip) chip.style.display = 'none';
}
function sampleScore() {
  if (!sim) return;
  const minute = Math.floor(sim.tick_count() / 3600);
  if (minute === scoreSampledMinute) return;
  scoreSampledMinute = minute;
  scoreHistory.push([sim.score_for(localOwner)[4], sim.score_for(foeOwner())[4]]);
}

/// The closing sample (endgame-ui fix, bot-loop runs #449/#451):
/// the per-minute sampler above never records the scores AT the
/// decision tick — a match that ends inside its last minute (the
/// usual Resign) reached the end card with only the opening
/// sample, or none at all if it ended inside minute zero. The
/// end card appends the final totals once, unless the last
/// sample already IS the final totals.
function sampleScoreFinal() {
  if (!sim) return;
  const cur = [sim.score_for(localOwner)[4], sim.score_for(foeOwner())[4]];
  const last = scoreHistory[scoreHistory.length - 1];
  if (!last || last[0] !== cur[0] || last[1] !== cur[1]) {
    scoreHistory.push(cur);
  }
}

/// Fill the end card's statistics (INF-11): the timeline, the
/// sim's run counters per player (kills/losses, buildings
/// razed/lost, resources gathered — match_stats_for's flat
/// [killed, lost, razed, blost, food, wood, gold, stone]) and
/// each player's researched-technology list. Called by
/// showMatchEnd beside renderEndScore.
function renderEndStats() {
  if (!sim) return;
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  const you = sim.match_stats_for(localOwner);
  const foe = sim.match_stats_for(foeOwner());
  const rows = ['killed', 'lost', 'razed', 'blost', 'food', 'wood', 'gold', 'stone'];
  rows.forEach((row, i) => {
    set(`end-stats-you-${row}`, you[i]);
    set(`end-stats-foe-${row}`, foe[i]);
  });
  // The wasm Vec<u32> arrives as a Uint32Array, whose .map coerces the
  // name strings back to numbers (→ 0, then filtered out): the list read
  // "—" even with Loom researched (bot-loop #640–#644, sim probe proved
  // the mask itself correct). Materialise a plain Array first.
  const names = (owner) => Array.from(sim.researched_techs_for(owner))
    .map((tag) => TECH_NAME[tag])
    .filter(Boolean)
    .join(', ');
  set('end-techs-you', `${t('diplo.you')}: ${names(localOwner) || '—'}`);
  set('end-techs-foe', `${t('diplo.opponent')}: ${names(foeOwner()) || '—'}`);
  sampleScoreFinal(); // the graph's last point is the final score
  drawScoreTimeline();
}

/// The timeline itself: two lines over the sampled minutes,
/// the local seat in blue, the foe in red (the match's own
/// colors), scaled to the highest sampled total.
function drawScoreTimeline() {
  const cv = document.getElementById('end-timeline');
  if (!cv || !cv.getContext) return;
  const ctx = cv.getContext('2d');
  const W = cv.width;
  const H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#f3e9d2';
  ctx.fillRect(0, 0, W, H);
  const pts = scoreHistory.length ? scoreHistory : [[0, 0]];
  const max = Math.max(10, ...pts.map(([a, b]) => Math.max(a, b)));
  const x = (i) => (pts.length <= 1 ? W / 2 : (i / (pts.length - 1)) * (W - 16) + 8);
  const y = (v) => H - 8 - (v / max) * (H - 20);
  ctx.strokeStyle = '#b09b72';
  ctx.beginPath();
  ctx.moveTo(8, y(0));
  ctx.lineTo(W - 8, y(0));
  ctx.stroke();
  const line = (idx, color) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(x(i), y(p[idx]));
      else ctx.lineTo(x(i), y(p[idx]));
    });
    ctx.stroke();
    // A marker at every sample (endgame-ui fix, runs #449/#451):
    // a one-sample history strokes NOTHING above — a lone moveTo
    // has no segment — so a short match's graph rendered as an
    // empty cream box even though the table above it was filled.
    // The dots make every sampled minute visible, lone or not.
    pts.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(x(i), y(p[idx]), 3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.lineWidth = 1;
  };
  line(0, '#2c4f9e');
  line(1, '#b03a2e');
}

/// INF-11's "View map": after the decision the player may
/// browse the whole revealed map (DE's post-game view). The
/// fog reads as fully visible while the flag stands (myFog),
/// the end card hides, and the Results chip is the way back.
/// The flag is per-match client state, cleared at match start.
let revealMap = false;
function setRevealMap(on) {
  revealMap = !!on;
  const chip = document.getElementById('end-results-chip');
  if (chip) chip.style.display = on ? '' : 'none';
  if (endOverlay) endOverlay.style.display = on ? 'none' : (matchEnded ? 'flex' : 'none');
}

/// Paint the feedback block for a freshly ended match: hidden
/// for the session after the ✕; the bare GitHub star line once
/// feedback was sent in a past session; otherwise the form, with
/// any unsent text kept (a failed send must never eat it).
function renderEndFeedback() {
  if (!feedbackBlock) return;
  feedbackBlock.style.display = feedbackDismissed ? 'none' : '';
  let done = false;
  try {
    done = localStorage.getItem('skirmish2.feedbackDone') === '1';
  } catch { /* storage unavailable — treat as not sent */ }
  if (feedbackForm) feedbackForm.style.display = done ? 'none' : '';
  if (!done) {
    // Undo a previous thanks state (reachable when the send
    // succeeded but localStorage refused the flag).
    if (feedbackQuestion) feedbackQuestion.hidden = false;
    if (feedbackStarsEl) feedbackStarsEl.hidden = false;
    if (feedbackText) feedbackText.hidden = false;
    if (feedbackSendBtn) feedbackSendBtn.hidden = false;
  }
  if (feedbackError) feedbackError.hidden = true;
  if (feedbackThanks) feedbackThanks.hidden = true;
  if (feedbackSendBtn) feedbackSendBtn.disabled = false;
  paintFeedbackStars();
}

function paintFeedbackStars() {
  feedbackStarBtns.forEach((btn, i) => {
    if (!btn) return;
    const on = i < feedbackStars;
    btn.textContent = on ? '★' : '☆';
    btn.classList.toggle('lit', on);
  });
}

function setFeedbackStars(n) {
  feedbackStars = n;
  paintFeedbackStars();
}

/// POST the feedback to the relay. Fire-and-forget by design:
/// success swaps the form for a thanks line and retires it for
/// good; failure keeps the text and says so quietly. The end
/// card's own buttons never wait on this.
async function sendFeedback() {
  if (!feedbackCtx || feedbackSendBtn.disabled) return;
  feedbackSendBtn.disabled = true;
  if (feedbackError) feedbackError.hidden = true;
  const payload = {
    stars: feedbackStars > 0 ? feedbackStars : null,
    text: feedbackText ? feedbackText.value.slice(0, 1000) : '',
    result: feedbackCtx.result,
    durationTicks: feedbackCtx.durationTicks,
    buildVersion: BUILD_VERSION,
  };
  try {
    const resp = await fetch(RELAY_HTTP + '/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp || !resp.ok) throw new Error('rejected');
    try {
      localStorage.setItem('skirmish2.feedbackDone', '1');
    } catch { /* the thanks state below still applies */ }
    // The thanks state: the form's inputs retire, the line stays.
    if (feedbackQuestion) feedbackQuestion.hidden = true;
    if (feedbackStarsEl) feedbackStarsEl.hidden = true;
    if (feedbackText) feedbackText.hidden = true;
    if (feedbackSendBtn) feedbackSendBtn.hidden = true;
    if (feedbackThanks) feedbackThanks.hidden = false;
  } catch {
    if (feedbackError) {
      feedbackError.textContent = t('feedback.error');
      feedbackError.hidden = false;
    }
    if (feedbackSendBtn) feedbackSendBtn.disabled = false;
  }
}

/// The report / contribute form's send. Same
/// relay /feedback pipeline as the card above — the payload's
/// `kind` is what makes it a FORM entry (urgent / contribution /
/// other) instead of a match review, and the daily digest reads
/// the kind to surface urgent problems first. The name field is
/// optional and prefilled from the player's stored name; it is
/// a display string the sender chose to attach, nothing more.
async function sendReport() {
  if (!reportText || reportSendBtn.disabled) return;
  const text = reportText.value.trim();
  if (!text) { reportText.focus(); return; }
  reportSendBtn.disabled = true;
  if (reportError) reportError.hidden = true;
  const payload = {
    kind: reportType ? reportType.value : 'other',
    text: text.slice(0, 2000),
    name: reportName ? reportName.value : '',
    buildVersion: BUILD_VERSION,
  };
  try {
    const resp = await fetch(RELAY_HTTP + '/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp || !resp.ok) throw new Error('rejected');
    if (reportThanks) {
      reportThanks.textContent = t('report.thanks');
      reportThanks.hidden = false;
    }
    reportText.value = '';
  } catch {
    if (reportError) {
      reportError.textContent = t('report.error');
      reportError.hidden = false;
    }
  } finally {
    reportSendBtn.disabled = false;
  }
}

/// Paint the lobby name field from the stored name.
function refreshNameUi() {
  const nameInput = document.getElementById('player-name');
  if (nameInput) {
    nameInput.value = readStoredName(localStorage) || '';
  }
}
let lDrag = null; // left-button drag state, canvas px: { x0, y0, x1, y1, moved }
let placement = null; // { kind } while placing a building
// BLD-13: while Palisade Wall placement is armed and the left
// button is down, the wall line's anchor cell [cx, cy] (the drag
// start). The drag's live end is the cursor's cell; on release a
// moved drag commits the whole line (attemptPlaceWallLine).
// Walldrag fix (bot-loop, 2026-11-21): a PLAIN CLICK with a wall
// kind armed no longer places a lone segment and disarms — it
// anchors the line here and keeps placement armed
// (wallAnchorPending), and the next plain click commits the
// whole line from this anchor (a second click on the anchor
// cell itself places the single segment). Live drags delivered
// as click-move-click, or with their intermediate moves lost,
// otherwise founded only the two endpoint segments and lost
// placement mode mid-placement (runs #453, two sessions).
let wallAnchor = null;
let wallAnchorPending = false; // wallAnchor waits for its commit click
let repairArm = false; // Repair targeting armed (villager root panel, E)
let orderArm = null; // CMB-10/11 order targeting armed: 'attackmove' | 'patrol' | 'attackground' | null
let healArm = false; // Heal targeting armed (Castle P5a — the Monk panel's Heal button)
let convertArm = false; // Convert targeting armed (Castle P5b — the Monk panel's Convert button)
// M13 hotkey state (client-only, like placement): the armed
// villager build page ('eco' | 'mil' | null), the go-to cycle
// memory (building kind -> last id handed out), and the building
// id list when a Ctrl+Shift go-to selected a whole type at once
// (selectedBuilding stays the primary; the panel addresses it).
let buildPage = null;
let gotoCycleMem = {};
let buildingGroup = null;
// M13 edge scrolling: the last pointer position in VIEWPORT
// client px, tracked on the window whatever element the pointer
// rides over (the 2026-10-19 fix: canvas-only tracking meant the
// top resource bar swallowed the top edge band — the pointer over
// the bar never reached the canvas listener, so the top edge
// never panned). Fed by the pointer listeners in main(); consumed
// by applyEdgeScroll() on the frame loop.
let mouseClientPt = null;
let mouseWorld = null; // last cursor position, world coords
let flashText = '';
let flashUntil = 0;

function flash(msg) {
  flashText = msg;
  flashUntil = performance.now() + 2600;
}

// --- Event notification feed (2026-10-19 study fix, gap 3) --------
// DE's top-left event log ("House Built", "Villager Created",
// "Sheep Found", "Loom Research Complete"...): how a player
// tracks the game while looking somewhere else. Own-player
// events, detected by diffing snapshots of the state the
// client already reads every frame for its own seat (completed
// buildings, living units by kind, researched techs, age, owned
// sheep) — the feed is fog-fair by construction. ONE public
// datum is observed across the table (INF-02/INF-07: every
// player's current Age is always public): the opponent's age
// advance is announced too. The diff -> message mapping is the
// pure play/feed.js; this layer owns the snapshot and the DOM.

const FEED_MAX_LINES = 5;
let feedPrev = null; // previous snapshot; null until a match seeds it
let feedFoeAge = -1; // last announced opponent age; -1 = unseeded

function ownFeedSnapshot() {
  const built = {};
  for (const b of buildingList()) {
    if (b.owner === localOwner && b.complete) built[b.id] = b.kind;
  }
  const st = entityState();
  const units = {};
  let sheep = 0;
  for (let i = 0; i < st.count; i++) {
    if (st.owners[i] !== localOwner || st.hp[i * 2] < 1) continue;
    const k = st.kinds[i];
    if (k === KIND_SHEEP) sheep++;
    else if (k !== KIND_TC) units[k] = (units[k] || 0) + 1;
  }
  const mask = myTechMask();
  return {
    built, units, sheep,
    age: myAge(),
    techs: {
      loom: (mask & 1) !== 0,
      fletching: (mask & 4) !== 0,
      scalemail: (mask & 8) !== 0,
      padded: (mask & 16) !== 0,
      maa: (mask & 32) !== 0,
      wheelbarrow: (mask & 64) !== 0,
      forging: (mask & 128) !== 0,
      barding: (mask & 256) !== 0,
      bloodlines: (mask & 512) !== 0,
      doublebit: (mask & 1024) !== 0,
      goldmining: (mask & 2048) !== 0,
      stonemining: (mask & 4096) !== 0,
      horsecollar: (mask & 8192) !== 0,
      handcart: (mask & 32768) !== 0,
      // TEC-07 wood chain: tags 43/44 cross the 32-bit shift
      // boundary, so these two read through the BigInt helper
      // (the techtree.js techDone lesson) instead of `mask & n`.
      bowsaw: techMaskHas(mask, 43),
      twomansaw: techMaskHas(mask, 44),
    },
  };
}

function pushFeedLine(text) {
  if (!feedEl) return;
  const line = document.createElement('div');
  line.className = 'feed-line';
  line.textContent = text;
  feedEl.prepend(line); // newest on top
  while (feedEl.children.length > FEED_MAX_LINES) {
    feedEl.removeChild(feedEl.children[feedEl.children.length - 1]);
  }
  const fade = setTimeout(() => line.classList.add('fade'), 4000);
  const drop = setTimeout(() => line.remove(), 5000);
  if (fade.unref) fade.unref();
  if (drop.unref) drop.unref();
}

/// The feed's localized formatters (play/feed.js takes them as
/// an argument; its own defaults are the English originals). The
/// participles agree with the entity's gender in the active
/// locale (pt 'Casa construída', es 'Milicia creada').
function feedFmt() {
  const loc = getLocale();
  return {
    built: (name, kind) => t('feed.built.' + genderOf(loc, 'building', BUILD_I18N[kind]), { name }),
    created: (name, kind) => t('feed.created.' + genderOf(loc, 'unit', KIND_I18N[kind]), { name }),
    research: (name) => t('feed.research', { name }),
    feudal: t('feed.feudal'),
    castle: t('feed.castle'),
    imperial: t('feed.imperial'),
    sheep: t('feed.sheep'),
  };
}

/// Diff the current own-player state against the last frame's
/// and post any events. Called once per frame from the live
/// branches of the frame loop (never during replay playback:
/// the feed reports the match being played, not watched).
function updateEventFeed() {
  if (!sim || playback) return;
  const snap = ownFeedSnapshot();
  if (!feedPrev) { feedPrev = snap; return; }
  const prev = feedPrev;
  const lines = diffFeedEvents(prev, snap, {
    buildingName: (k) => BUILD_NAME[k],
    unitName: (k) => KIND_NAME[k],
    techName: (key) => TECH_NAME[{ loom: 0, feudal: 1, fletching: 2, scalemail: 3, padded: 4, maa: 5, wheelbarrow: 6, forging: 7, barding: 8, bloodlines: 9, doublebit: 10, goldmining: 11, stonemining: 12, horsecollar: 13, handcart: 15, lightcavalry: 16, husbandry: 17, caravan: 19, coinage: 25, banking: 26, townwatch: 27, townpatrol: 28, conscription: 29, heavyplow: 30, croprotation: 31, sanctity: 32, fervor: 33, herbalmedicine: 34, atonement: 35, devotion: 36, redemption: 37, heresy: 38, blockprinting: 39, illumination: 40, theocracy: 41, faith: 42, bowsaw: 43, twomansaw: 44, fishinglines: 45, gillnets: 46, mediumwarships: 47, careening: 48, clinkerconstruction: 49, drydock: 50, carvelhull: 51, shipwright: 52, siegeengineers: 53, guardtower: 54, keep: 55, arrowslits: 56 }[key]],
  }, feedFmt());
  feedPrev = snap;
  for (const text of lines) pushFeedLine(text);
  // INF-02: the opponent's age advance is a global event and
  // age is public (INF-07) — announce it like DE does, with
  // the same milestone stinger. Seeded silently alongside the
  // own snapshot; the line names the Age just reached (Feudal,
  // then Castle).
  if (seatAware()) {
    const foeAge = sim.age_for(foeOwner());
    if (feedFoeAge >= 0 && foeAge > feedFoeAge) {
      pushFeedLine(t(foeAge >= 3 ? 'feed.foeImperial' : foeAge >= 2 ? 'feed.foeCastle' : 'feed.foeFeudal'));
      playAudioCue('ageAdvance');
    }
    feedFoeAge = foeAge;
  }
  // Generated audio: the same own-seat transition the feed just
  // voiced earns its cue (construction complete, a villager
  // trained, research complete, the age fanfare). The mapping
  // is play/audio.js's pure cuesForSnapshotDiff; the engine's
  // gate throttles repeats.
  for (const cue of cuesForSnapshotDiff(prev, snap)) playAudioCue(cue);
}

/// Per-match reset (resetSim / adoptSim): the next snapshot
/// seeds silently, and stale lines from the last match go.
function resetEventFeed() {
  feedPrev = null;
  feedFoeAge = -1;
  if (feedEl) feedEl.innerHTML = '';
}

/// Per-match reset of the audio world-state diffs (the HP map
/// behind the under-attack cue, the housed edge, the idle-count
/// edge): the next updateTopBar seeds them silently, so a fresh
/// match never "takes damage" from the last one's numbers.
function resetAudioWorldState() {
  audioPrevHp = null;
  audioPrevHpAll = null;
  audioPrevMetaAll = null;
  audioPrevSheepOwners = new Map();
  lastAttackAlert = null;
  audioHousedPrev = false;
  lastIdleVil = -1;
  lastIdleMil = -1;
}

// --- Placeholder sprites (CC0 test art) --------------------------------
// Temporary Kenney CC0 sprites so the preview already looks like a game;
// each is replaced by our own original art piece by piece (the villager
// and the house already are). Full source and license list:
// assets-placeholder/README.md. Loading is fire-and-forget: until an
// image is ready (or if it fails), the draw functions fall back to the
// original vector shapes below.
const SPRITES = {};
let placeholderSpritesLoaded = false;
function loadPlaceholderSprites() {
  // M10 load order: artwork loads with the game (loading phase),
  // never at page open — the lobby must stay light.
  if (placeholderSpritesLoaded) return;
  placeholderSpritesLoaded = true;
  for (const [key, file] of Object.entries({
    villager: 'villager.png',
    tree: 'tree.png',
    berry: 'berry-bush.png',
    gold: 'gold.png',
    stone: 'stone.png',
    tc: 'town-center.png',
    house: 'house.png',
    barracks: 'barracks.png',
  })) {
    const im = new Image();
    im.src = assetUrl('assets-placeholder/' + file);
    SPRITES[key] = im;
  }
}
function spriteReady(im) {
  return !!im && im.complete && im.naturalWidth > 0;
}
// Draw `im` bottom-anchored at ground point (sx, sy + dyWorld*camS),
// sized by height (hWorld) or width (wWorld) in world units, keeping
// the image's aspect ratio. Returns false when not loaded yet.
function drawSpriteH(im, sx, sy, hWorld, dyWorld = 0) {
  if (!spriteReady(im)) return false;
  const h = hWorld * camS;
  const w = h * (im.naturalWidth / im.naturalHeight);
  ctx.drawImage(im, sx - w / 2, sy + dyWorld * camS - h, w, h);
  return true;
}
function drawSpriteW(im, sx, sy, wWorld, dyWorld = 0) {
  if (!spriteReady(im)) return false;
  const w = wWorld * camS;
  const h = w * (im.naturalHeight / im.naturalWidth);
  ctx.drawImage(im, sx - w / 2, sy + dyWorld * camS - h, w, h);
  return true;
}

// --- Original building art (Base44 test set, batch 1) ------------------
// One PNG per building kind, AI-generated on Claudio's Base44 account
// from this project's standardized prompts (original designs after
// real medieval architecture — clean-room; provenance:
// assets-original/buildings/README.md). Wired in as a TEST set so the
// look can be judged in a real match before more batches are made.
// Draw contract (same as the placeholder sprites it replaces): the
// image is scaled to a per-kind width in world units with aspect
// preserved and anchored bottom-center, its base planted `dyWorld`
// toward the footprint's front edge. While a building is under
// construction the image is clip-revealed by progress over the
// standard foundation diamond — the same construction feedback the
// placeholder sprites always used. Exception: the House has
// dedicated construction stage frames (house-stage1..3.png, one
// generated strip sliced into thirds of the build) drawn full-size
// instead of the clip-reveal; every building kind now has its own
// stage strip (see buildingStageImage). Fallback chain per building: this
// art -> whatever the renderer used before (original stage art / CC0
// placeholder / vector). One image serves both players for the test
// (no per-owner tint yet). Loading starts inside the M10 loading
// phase, and ensureGameLoaded() AWAITS the whole set settling
// (loaded or errored, capped — see whenBuildingArtSettled) before
// any match may start: a match that opened on unsettled art drew
// the CC0 placeholder first and popped to the real art when it
// landed (Claudio's bug report, 2026-10-18).
const BUILDING_ART = { img: {}, settled: {}, loaded: false };
const BUILDING_ART_FILES = {
  tc: 'town-center.png',
  house: 'house.png',
  houseStage1: 'house-stage1.png',
  houseStage2: 'house-stage2.png',
  houseStage3: 'house-stage3.png',
  barracks: 'barracks.png',
  barracksStage1: 'barracks-stage1.png',
  barracksStage2: 'barracks-stage2.png',
  barracksStage3: 'barracks-stage3.png',
  lumber: 'lumber-camp.png',
  lumberStage1: 'lumber-camp-stage1.png',
  lumberStage2: 'lumber-camp-stage2.png',
  lumberStage3: 'lumber-camp-stage3.png',
  mill: 'mill.png',
  millStage1: 'mill-stage1.png',
  millStage2: 'mill-stage2.png',
  millStage3: 'mill-stage3.png',
  mining: 'mining-camp.png',
  miningStage1: 'mining-camp-stage1.png',
  miningStage2: 'mining-camp-stage2.png',
  miningStage3: 'mining-camp-stage3.png',
  range: 'archery-range.png',
  rangeStage1: 'archery-range-stage1.png',
  rangeStage2: 'archery-range-stage2.png',
  rangeStage3: 'archery-range-stage3.png',
  stable: 'stable.png',
  stableStage1: 'stable-stage1.png',
  stableStage2: 'stable-stage2.png',
  stableStage3: 'stable-stage3.png',
  blacksmith: 'blacksmith.png',
  blacksmithStage1: 'blacksmith-stage1.png',
  blacksmithStage2: 'blacksmith-stage2.png',
  blacksmithStage3: 'blacksmith-stage3.png',
  market: 'market.png',
  marketStage1: 'market-stage1.png',
  marketStage2: 'market-stage2.png',
  marketStage3: 'market-stage3.png',
  palisade: 'palisade-wall.png',
  palisadeStage1: 'palisade-wall-stage1.png',
  palisadeStage2: 'palisade-wall-stage2.png',
  palisadeStage3: 'palisade-wall-stage3.png',
  // BLD-20: the Stone Wall's own set (original art, same
  // contract as the palisade's: finished panel + three
  // construction stages on the canonical diamond).
  stonewall: 'stone-wall.png',
  stonewallStage1: 'stone-wall-stage1.png',
  stonewallStage2: 'stone-wall-stage2.png',
  stonewallStage3: 'stone-wall-stage3.png',
  // Wall PIECES (BLD-13/20 angle pass): per-configuration art for
  // both wall families — DE picks each segment's piece from its
  // neighbours and draws it in the tile's isometric frame, angled
  // pieces included (see wallPiece in play/walls.js and
  // gen-wall-pieces.py). The midx set carries real construction
  // stages; every other piece clip-reveals its finished art while
  // building, in the same stage fractions.
  palisadePieceMidX: 'palisade-piece-midx.png',
  palisadePieceMidXStage1: 'palisade-piece-midx-stage1.png',
  palisadePieceMidXStage2: 'palisade-piece-midx-stage2.png',
  palisadePieceMidXStage3: 'palisade-piece-midx-stage3.png',
  palisadePieceEndE: 'palisade-piece-ende.png',
  palisadePieceEndW: 'palisade-piece-endew.png',
  palisadePieceCornerES: 'palisade-piece-corneres.png',
  palisadePieceCornerEN: 'palisade-piece-corneren.png',
  palisadePieceCornerWN: 'palisade-piece-cornerwn.png',
  palisadePieceTeeS: 'palisade-piece-tees.png',
  palisadePieceTeeN: 'palisade-piece-teen.png',
  palisadePieceCross: 'palisade-piece-cross.png',
  palisadePieceDiagSE: 'palisade-piece-diagse.png',
  palisadePieceDiagSW: 'palisade-piece-diagsw.png',
  palisadePieceDiagNW: 'palisade-piece-diagnw.png',
  palisadePieceDiagNS: 'palisade-piece-diagns.png',
  palisadePieceDiagEW: 'palisade-piece-diagew.png',
  palisadePieceElbWSE: 'palisade-piece-elbwse.png',
  palisadePieceElbWNE: 'palisade-piece-elbwne.png',
  palisadePieceElbENW: 'palisade-piece-elbenw.png',
  palisadePieceElbESW: 'palisade-piece-elbesw.png',
  stonewallPieceMidX: 'stone-piece-midx.png',
  stonewallPieceMidXStage1: 'stone-piece-midx-stage1.png',
  stonewallPieceMidXStage2: 'stone-piece-midx-stage2.png',
  stonewallPieceMidXStage3: 'stone-piece-midx-stage3.png',
  stonewallPieceEndE: 'stone-piece-ende.png',
  stonewallPieceEndW: 'stone-piece-endew.png',
  stonewallPieceCornerES: 'stone-piece-corneres.png',
  stonewallPieceCornerEN: 'stone-piece-corneren.png',
  stonewallPieceCornerWN: 'stone-piece-cornerwn.png',
  stonewallPieceTeeS: 'stone-piece-tees.png',
  stonewallPieceTeeN: 'stone-piece-teen.png',
  stonewallPieceCross: 'stone-piece-cross.png',
  stonewallPieceDiagSE: 'stone-piece-diagse.png',
  stonewallPieceDiagSW: 'stone-piece-diagsw.png',
  stonewallPieceDiagNW: 'stone-piece-diagnw.png',
  stonewallPieceDiagNS: 'stone-piece-diagns.png',
  stonewallPieceDiagEW: 'stone-piece-diagew.png',
  stonewallPieceElbWSE: 'stone-piece-elbwse.png',
  stonewallPieceElbWNE: 'stone-piece-elbwne.png',
  stonewallPieceElbENW: 'stone-piece-elbenw.png',
  stonewallPieceElbESW: 'stone-piece-elbesw.png',
  // BLD-18: complete art only (the Town Center precedent) — no
  // stage frames; construction uses the clip-reveal of the
  // finished art over the foundation diamond.
  watchtower: 'watch-tower.png',
  outpost: 'outpost.png',
  // Water W1: complete art only, same contract — an original
  // programmatic blockout (timber pier deck on posts, hut and
  // loading crane) generated for this package; construction
  // clip-reveals it.
  dock: 'dock.png',
  // Castle P3a: complete art only, same contract — an original
  // programmatic blockout (stone keep, twin towers, battlements)
  // generated for this package; construction clip-reveals it.
  castle: 'castle.png',
  farm: 'farm.png',
  farmState1: 'farm-state1.png',
  farmState2: 'farm-state2.png',
  farmState3: 'farm-state3.png',
  farmState4: 'farm-state4.png',
};
// The construction-stage frame for a building kind at a build
// progress (thirds, the House rule): stage 1 foundation + posts,
// stage 2 walls + scaffolding, stage 3 structure complete with roof
// beams. Null for kinds without stage art (the Town Center, the
// Farm) — drawArtImage(null) is false, so callers just fall through
// to their existing chain.
function buildingStageImage(kind, progress) {
  const key = BUILDING_ART_KEY[kind];
  if (!key || kind === 0) return null; // the House has its own path
  const n = progress < 1 / 3 ? 1 : progress < 2 / 3 ? 2 : 3;
  return BUILDING_ART.img[key + 'Stage' + n] || null;
}
// Building kind (sim ABI order) -> BUILDING_ART key, for the kinds
// drawn by drawBuilding / drawNewBuilding.
const BUILDING_ART_KEY = {
  0: 'house', 2: 'barracks', 3: 'lumber', 4: 'mill', 5: 'mining',
  6: 'range', 7: 'stable', 8: 'blacksmith', 9: 'palisade',
  10: 'watchtower', 11: 'outpost', 12: 'market',
  // A Town Center foundation clip-reveals the finished TC art as
  // it rises (no 'tcStage' frames exist, so buildingStageImage
  // falls through to exactly this reveal).
  13: 'tc',
  14: 'stonewall',
  15: 'castle',
  23: 'dock', // Water W1 (BLD-14)
  // BLD-18 completion (2026-11-16): the Guard Tower / Keep
  // kinds draw the line's Watch Tower art until a per-tier
  // art front gives them their own (sk-08 §e).
  25: 'watchtower',
  26: 'watchtower',
};
// The settle cap: the loading gate waits for the art, but a hung
// image (stalled connection) must never block a match longer
// than this. Whatever is still in flight past the cap keeps the
// in-draw fallback chain (with the pending guard in drawTC /
// drawBarracks covering the pop until it lands).
const BUILDING_ART_SETTLE_TIMEOUT_MS = 8000;
let buildingArtSettledPromise = null;
function loadBuildingArt() {
  if (BUILDING_ART.loaded) return;
  BUILDING_ART.loaded = true;
  const pending = [];
  for (const [key, file] of Object.entries(BUILDING_ART_FILES)) {
    const im = new Image();
    BUILDING_ART.img[key] = im;
    BUILDING_ART.settled[key] = false;
    pending.push(new Promise((resolve) => {
      const done = () => { BUILDING_ART.settled[key] = true; resolve(); };
      im.addEventListener('load', done);
      im.addEventListener('error', done);
      im.src = assetUrl('assets-original/buildings/' + file);
      // A cached image may already be complete (loaded or broken)
      // the moment src is set — that counts as settled too.
      if (im.complete) done();
    }));
  }
  const cap = new Promise((r) => { setTimeout(r, BUILDING_ART_SETTLE_TIMEOUT_MS); });
  buildingArtSettledPromise = Promise.race([Promise.all(pending), cap]);
}
// Resolves once every building-art image has settled (loaded or
// errored), or after BUILDING_ART_SETTLE_TIMEOUT_MS — whichever
// comes first. Resolves immediately if art was never kicked off.
function whenBuildingArtSettled() {
  return buildingArtSettledPromise || Promise.resolve();
}
// True while a building-art image is still in flight (not loaded,
// not errored). False for keys that never started loading.
function buildingArtPending(key) {
  return BUILDING_ART.settled[key] === false;
}
// --- Original node + animal art (Base44 sets) -----------------------
// Same provenance and loading phase as the building art (see
// BUILDING_ART above; provenance: assets-original/nodes/README.md
// and assets-original/animals/README.md). Nodes: one image per
// resource kind, preferred over the CC0 placeholder sprites on the
// SAME size/anchor contract the placeholders draw with. Animals:
// four poses per animal from one generated strip (1 idle, 2/3 walk
// strides, 4 graze/root/browse), drawn bottom-anchored at the
// entity, flipped horizontally when it faces right (the poses face
// left). Both sets join the loading phase's readiness set alongside
// the building art — same settle semantics (loaded or errored,
// capped), so a match never opens on unsettled art for them either.
function loadArtSet(art, files, dir) {
  if (art.loaded) return art.settledPromise;
  art.loaded = true;
  const pending = [];
  for (const [key, file] of Object.entries(files)) {
    const im = new Image();
    art.img[key] = im;
    art.settled[key] = false;
    pending.push(new Promise((resolve) => {
      const done = () => { art.settled[key] = true; resolve(); };
      im.addEventListener('load', done);
      im.addEventListener('error', done);
      im.src = assetUrl(dir + file);
      if (im.complete) done();
    }));
  }
  const cap = new Promise((r) => { setTimeout(r, BUILDING_ART_SETTLE_TIMEOUT_MS); });
  art.settledPromise = Promise.race([Promise.all(pending), cap]);
  return art.settledPromise;
}
const NODE_ART = { img: {}, settled: {}, loaded: false, settledPromise: null };
const NODE_ART_FILES = {
  tree: 'tree.png', treeDmg1: 'tree-dmg1.png', treeDmg2: 'tree-dmg2.png',
  treeSpire: 'tree-spire.png', treeSpireDmg1: 'tree-spire-dmg1.png', treeSpireDmg2: 'tree-spire-dmg2.png',
  treeBroad: 'tree-broad.png', treeBroadDmg1: 'tree-broad-dmg1.png', treeBroadDmg2: 'tree-broad-dmg2.png',
  treeRound: 'tree-round.png', treeRoundDmg1: 'tree-round-dmg1.png', treeRoundDmg2: 'tree-round-dmg2.png',
  berry: 'berry-bush.png', gold: 'gold.png', stone: 'stone.png',
};
function loadNodeArt() {
  return loadArtSet(NODE_ART, NODE_ART_FILES, 'assets-original/nodes/');
}
function whenNodeArtSettled() {
  return NODE_ART.settledPromise || Promise.resolve();
}
const ANIMAL_ART = { img: {}, settled: {}, loaded: false, settledPromise: null };
const ANIMAL_ART_FILES = {
  sheep1: 'sheep-pose1.png', sheep2: 'sheep-pose2.png',
  sheep3: 'sheep-pose3.png', sheep4: 'sheep-pose4.png',
  boar1: 'boar-pose1.png', boar2: 'boar-pose2.png',
  boar3: 'boar-pose3.png', boar4: 'boar-pose4.png',
  deer1: 'deer-pose1.png', deer2: 'deer-pose2.png',
  deer3: 'deer-pose3.png', deer4: 'deer-pose4.png',
};
function loadAnimalArt() {
  return loadArtSet(ANIMAL_ART, ANIMAL_ART_FILES, 'assets-original/animals/');
}
function whenAnimalArtSettled() {
  return ANIMAL_ART.settledPromise || Promise.resolve();
}
// --- Original unit animation art (generated sets, 2026-10-19) -------
// Side-view action frames per unit (provenance:
// assets-original/units/README.md), drawn with the ANIMAL_ART model:
// one action strip per verb, frames sliced onto a shared
// bottom-aligned canvas per unit, poses face LEFT and the renderer
// flips them horizontally when the unit moves right on screen.
// This is side-view cycles + flip, NOT 8-direction sheets. The state
// -> action mapping lives in unitArtImage() (beside the animal pose
// code below); every state without art falls back to the previous
// drawing (procedural sheets / vector), so no state regresses.
// Player color: every human unit's cloth is the player blue, and
// the enemy draws a red palette-swap variant built at load with
// makeRedSheet — the same swap the villager sheets use (M5).
const UNIT_ART = { img: {}, imgRed: {}, settled: {}, loaded: false, settledPromise: null };
const UNIT_ART_FILES = {
  villagerWalk1: 'villager/walk-1.png', villagerWalk2: 'villager/walk-2.png',
  villagerWalk3: 'villager/walk-3.png', villagerWalk4: 'villager/walk-4.png',
  villagerGather1: 'villager/gather-1.png', villagerGather2: 'villager/gather-2.png',
  villagerGather3: 'villager/gather-3.png',
  villagerCarry1: 'villager/carry-1.png', villagerCarry2: 'villager/carry-2.png',
  villagerBuild1: 'villager/build-1.png', villagerBuild2: 'villager/build-2.png',
  villagerIdle1: 'villager/idle-1.png',
  archerWalk1: 'archer/walk-1.png', archerWalk2: 'archer/walk-2.png',
  archerWalk3: 'archer/walk-3.png', archerWalk4: 'archer/walk-4.png',
  archerShoot1: 'archer/shoot-1.png', archerShoot2: 'archer/shoot-2.png',
  archerShoot3: 'archer/shoot-3.png',
  archerIdle1: 'archer/idle-1.png',
  militiaWalk1: 'militia/walk-1.png', militiaWalk2: 'militia/walk-2.png',
  militiaWalk3: 'militia/walk-3.png', militiaWalk4: 'militia/walk-4.png',
  militiaAttack1: 'militia/attack-1.png', militiaAttack2: 'militia/attack-2.png',
  militiaAttack3: 'militia/attack-3.png',
  militiaIdle1: 'militia/idle-1.png',
  maaWalk1: 'maa/walk-1.png', maaWalk2: 'maa/walk-2.png',
  maaWalk3: 'maa/walk-3.png', maaWalk4: 'maa/walk-4.png',
  maaAttack1: 'maa/attack-1.png', maaAttack2: 'maa/attack-2.png',
  maaAttack3: 'maa/attack-3.png',
  maaIdle1: 'maa/idle-1.png',
  scoutGallop1: 'scout/gallop-1.png', scoutGallop2: 'scout/gallop-2.png',
  scoutGallop3: 'scout/gallop-3.png', scoutGallop4: 'scout/gallop-4.png',
  scoutIdle1: 'scout/idle-1.png',
};
function loadUnitArt() {
  const p = loadArtSet(UNIT_ART, UNIT_ART_FILES, 'assets-original/units/');
  if (!UNIT_ART.redHooked) {
    UNIT_ART.redHooked = true;
    for (const [key, im] of Object.entries(UNIT_ART.img)) {
      const build = () => { UNIT_ART.imgRed[key] = makeRedSheet(im); };
      if (im.complete && im.naturalWidth > 0) build();
      else im.addEventListener('load', build);
    }
  }
  return p;
}
function whenUnitArtSettled() {
  return UNIT_ART.settledPromise || Promise.resolve();
}

// --- Directional sprite sheets (ours — sprite pipeline, §10) --------
// The directional milestone: sheets rendered from the procedural
// models in tools/sprite-pipeline/models/ — rows = 16 facing
// directions (row 0 faces +X world, increasing toward +Y, the same
// quantization updateVilAnim uses), columns = frames, cell/anchor
// per unit below, drawn at the pipeline's 1.35 readability scale.
// These sheets sit ABOVE the generated side-view sets (UNIT_ART /
// ANIMAL_ART) in every draw chain; the side-view sets remain the
// fallback beneath them. Player color: sheets with a -pcmask twin
// (mask gray = the posterized shade of the player-color pixels)
// get a true palette-remapped red variant at load (buildMaskRed) —
// the reference engine's palette-remap mechanism, with PNGs.
const DIR_ART_SPEC = {
  archer: { states: ['idle', 'walk', 'shoot'], cell: 128, ax: 64, ay: 110, mask: true },
  militia: { states: ['idle', 'walk', 'attack'], cell: 128, ax: 64, ay: 110, mask: true },
  spearman: { states: ['idle', 'walk', 'attack'], cell: 128, ax: 64, ay: 110, mask: true },
  skirmisher: { states: ['idle', 'walk', 'shoot'], cell: 128, ax: 64, ay: 110, mask: true },
  maa: { states: ['idle', 'walk', 'attack'], cell: 128, ax: 64, ay: 110, mask: true },
  scout: { states: ['idle', 'gallop', 'attack'], cell: 160, ax: 80, ay: 138, mask: true },
  sheep: { states: ['idle', 'walk', 'graze'], cell: 128, ax: 64, ay: 110, mask: false },
  boar: { states: ['idle', 'walk', 'graze'], cell: 128, ax: 64, ay: 110, mask: false },
  deer: { states: ['idle', 'walk', 'graze'], cell: 128, ax: 64, ay: 110, mask: false },
  wolf: { states: ['idle', 'walk', 'attack'], cell: 128, ax: 64, ay: 110, mask: false },
};
const DIR_ART = { img: {}, mask: {}, red: {}, settled: {}, loaded: false, settledPromise: null };
const DIR_PC_RED = [0xd2, 0x34, 0x2c]; // red player's base (blue #2e6fd8 is native)

// The red variant of a sheet from its player-color mask: masked
// pixels become the red base at the mask's shade; everything else
// copies the color sheet untouched. Null when shapes disagree.
function buildMaskRed(img, mask) {
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !mask || mask.naturalWidth !== w || mask.naturalHeight !== h) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const mc = document.createElement('canvas');
  mc.width = w; mc.height = h;
  const mg = mc.getContext('2d');
  mg.drawImage(mask, 0, 0);
  const id = g.getImageData(0, 0, w, h);
  const md = mg.getImageData(0, 0, w, h);
  const d = id.data, m = md.data;
  for (let p = 0; p < d.length; p += 4) {
    const s = m[p];
    if (s > 8 && m[p + 3] > 0) {
      d[p] = (DIR_PC_RED[0] * s) / 255;
      d[p + 1] = (DIR_PC_RED[1] * s) / 255;
      d[p + 2] = (DIR_PC_RED[2] * s) / 255;
    }
  }
  g.putImageData(id, 0, 0);
  return c;
}

function loadDirArt() {
  if (DIR_ART.loaded) return DIR_ART.settledPromise;
  DIR_ART.loaded = true;
  const pending = [];
  const track = (store, key, file) => {
    const im = new Image();
    store[key] = im;
    DIR_ART.settled[key] = false;
    pending.push(new Promise((resolve) => {
      const done = () => { DIR_ART.settled[key] = true; resolve(); };
      im.addEventListener('load', done);
      im.addEventListener('error', done);
      im.src = assetUrl('assets-original/' + file);
      if (im.complete) done();
    }));
    return im;
  };
  for (const [unit, spec] of Object.entries(DIR_ART_SPEC)) {
    for (const state of spec.states) {
      const key = `${unit}-${state}`;
      const im = track(DIR_ART.img, key, `${key}.png`);
      if (spec.mask) {
        const mk = track(DIR_ART.mask, key, `${key}-pcmask.png`);
        const build = () => {
          if (spriteReady(im) && spriteReady(mk)) {
            DIR_ART.red[key] = buildMaskRed(im, mk);
          }
        };
        im.addEventListener('load', build);
        mk.addEventListener('load', build);
      }
    }
  }
  loadCorpseArt();
  const cap = new Promise((r) => { setTimeout(r, BUILDING_ART_SETTLE_TIMEOUT_MS); });
  DIR_ART.settledPromise = Promise.race([Promise.all(pending), cap]);
  return DIR_ART.settledPromise;
}
function whenDirArtSettled() {
  return DIR_ART.settledPromise || Promise.resolve();
}

// The sheet frame for an action at the current sim tick. Frame
// counts are PER SHEET — drawDirUnit reads them off the loaded
// image's width — and each action keeps its classic cycle length
// in ticks; the frame is the cycle's phase at the sheet's own
// density, so the 2026-10-22 density pass (walk 8 -> 12, attack
// and shoot 4 -> 8, gallop 8 -> 12) plays the same motion sampled
// finer at exactly the same speed. At the old counts every case
// below reduces to the old per-action divisor formula.
const DIR_CYCLE_TICKS = {
  walk: 56, carry: 56, gallop: 48, gather: 32, build: 24,
  attack: 28, graze: 40, idle: 120,
};
function dirSheetFrame(act, frames) {
  const tick = sim.tick_count();
  if (act.action === 'shoot') {
    // A one-shot over ~20 ticks from the shot, clamped to the
    // last frame (the release pose holds until the next shot).
    const dt = Math.max(0, tick - (act.shotTick || 0));
    return Math.min(frames - 1, Math.floor((dt * frames) / 20));
  }
  const cyc = DIR_CYCLE_TICKS[act.action] || DIR_CYCLE_TICKS.idle;
  return Math.floor((tick * frames) / cyc) % frames;
}

// Draw one directional-sheet cell for `unit` in the state/direction
// `act` ({action, dir}) at ground point (sx, sy). False when the
// sheet (or its frame) is not drawable — the caller falls back.
function drawDirUnit(unit, act, sx, sy) {
  const spec = DIR_ART_SPEC[unit];
  if (!spec || !act) return false;
  const key = `${unit}-${act.action}`;
  const red = drawOwner === foeOwner() ? DIR_ART.red[key] : null;
  const im = red || DIR_ART.img[key];
  if (!unitArtReady(im)) return false;
  const C = spec.cell;
  const rows = Math.max(1, Math.round((im.naturalHeight || im.height) / C));
  const frames = Math.max(1, Math.round((im.naturalWidth || im.width) / C));
  const d = sheetRowForDir16(act.dir, rows);
  const f = ((dirSheetFrame(act, frames) % frames) + frames) % frames;
  const k = (camS * 1.35) / 46;
  ctx.drawImage(im, f * C, d * C, C, C,
    sx - spec.ax * k, sy - spec.ay * k, C * k, C * k);
  return true;
}

// Draw building art bottom-anchored like the placeholder sprites:
// full image when frac >= 1, otherwise clip-revealed to the bottom
// `frac` of the image (the building visibly rises). False when the
// image is not loaded yet.
function drawArtImage(im, sx, sy, wWorld, dyWorld, frac) {
  if (!spriteReady(im)) return false;
  const w = wWorld * camS;
  const h = w * (im.naturalHeight / im.naturalWidth);
  const base = sy + dyWorld * camS;
  if (frac >= 1) {
    ctx.drawImage(im, sx - w / 2, base - h, w, h);
  } else {
    const hh = Math.max(1, h * frac);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx - w / 2, base - hh, w, hh);
    ctx.clip();
    ctx.drawImage(im, sx - w / 2, base - h, w, h);
    ctx.restore();
  }
  return true;
}

// --- Original villager sprites (ours — sprite pipeline v1) -------------
// Generated by tools/sprite-pipeline/render.py from our own procedural
// low-poly model; see SPRITE-PIPELINE.md. Sheets: rows = facing
// directions (row count = the loaded quality tier: 8/16/32; dir 0
// faces +X world, increasing toward +Y), columns = frames. Which
// tier's sheets are loaded is the quality governor's call (see the
// quality block below) — only the active tier is ever fetched. The
// constants below mirror the pipeline and must be changed in both
// places together. Fallback chain per villager: original sheet
// -> CC0 placeholder -> vector circle (all in drawVillager).
const VIL_ORIGINAL = {
  cell: 128, ax: 64, ay: 110, pxPerUnit: 46, drawScale: 1.35,
  frames: { idle: 4, walk: 12, gather: 8, carry: 12, build: 8, attack: 4 },
  dirs: 8, // rows in the currently loaded sheets (the active tier)
  img: {},
  imgRed: {}, // M5: red palette-swap variants, built per sheet load
};
// Visible-carry sheets (2026-10-25): the carry cycle hauling ONE
// resource — the overhead prop IS the cargo (logs / gold / stone /
// meat), one sheet per resource beside the generic 'carry'. They
// share the carry cycle's 12 frames, so frame math never changes;
// vilAnimSheetKey picks among them from the sim's true carry.
const CARRY_RES_KEYS = ['carry-wood', 'carry-gold', 'carry-stone', 'carry-food'];
const VIL_SHEET_KEYS = [...Object.keys(VIL_ORIGINAL.frames), ...CARRY_RES_KEYS];
// --- Original house sprites (ours — sprite pipeline v1) --------------
// One image per construction stage, generated by
// tools/sprite-pipeline/render.py from our procedural cottage model;
// see SPRITE-PIPELINE.md (§8, replacement order #2) and
// assets-original/README.md. Canvas 896x704 with the footprint-center
// ground anchor at (448, 448), rendered at 46 px per world unit — the
// same anchor math as drawOriginalVillager, at true scale (1.0). The
// client picks the stage by build progress; the art replaces the old
// clip-reveal of the placeholder sprite. Fallback chain per house:
// original stage art -> CC0 placeholder (clip-reveal) -> vector.
const HOUSE_STAGES = ['stage0', 'stage1', 'stage2', 'complete'];
const HOUSE_ORIGINAL = {
  w: 896, h: 704, ax: 448, ay: 448, pxPerUnit: 46, drawScale: 1.0,
  img: {},
};
function drawOriginalHouse(b, sx, sy) {
  const stage = b.complete ? 'complete'
    : b.progress < 0.25 ? 'stage0'
    : b.progress < 0.55 ? 'stage1' : 'stage2';
  const im = HOUSE_ORIGINAL.img[stage];
  if (!spriteReady(im)) return false;
  const C = HOUSE_ORIGINAL;
  const k = (camS * C.drawScale) / C.pxPerUnit;
  ctx.drawImage(im, sx - C.ax * k, sy - C.ay * k, C.w * k, C.h * k);
  return true;
}
// Animation state per villager, advanced from sim positions each frame.
// The WASM ABI exposes no unit state, so — like the carry dot —
// movement is inferred client-side. Presentation only, never sim input.
const vilAnim = new Map();
const prevPos = new Map();

function updateVilAnim(i, wx, wy, now) {
  let a = vilAnim.get(i);
  if (!a) {
    // Default facing (MOV-09 model, play/facing.js): dir16 4 =
    // +Y (screen down-left) — sheet row dirs/4 at any tier.
    a = { dir: VIL_ORIGINAL.dirs / 4, dir16: 4, phase: 0, still: 0 };
    vilAnim.set(i, a);
  }
  const p = prevPos.get(i);
  prevPos.set(i, [wx, wy]);
  let moving = false;
  if (p) {
    const dx = wx - p[0];
    const dy = wy - p[1];
    const dist = Math.hypot(dx, dy);
    if (dist > 0.004) {
      moving = true;
      a.still = 0;
      a.phase += dist / 1.5; // ~1.5 world units travelled per walk cycle
      if (dist > 0.02) {
        // MOV-09: the facing model is 16-way at every quality
        // tier; the loaded sheet's row for the facing is derived
        // at the end of this update (sheet rows are storage —
        // SPRITE-PIPELINE §10.5 — not the facing model).
        a.dir16 = turnedDir16(a.dir16 ?? 4, dx, dy);
      }
    } else if (++a.still > 3) {
      a.phase = 0;
    }
  }
  let state = 'idle';
  if (moving) state = carryKind.has(i) ? 'carry' : 'walk';
  else if (atNodeNow.has(i)) state = 'gather';
  else if (atBuildNow.has(i)) state = 'build';
  // Attack readability pass (2026-10-22): a stationary villager
  // with a foe in melee reach fights with its knife — the same
  // foeNearUnit trigger the footmen use for their attack state,
  // so a villager battling a boar or an enemy no longer reads as
  // merely standing next to it. Work states win: a harvester
  // being bitten keeps chopping, as in the reference.
  else if (foeNearUnit(i, wx, wy)) state = 'attack';
  // Facing (forest readability pass): a stationary gatherer turns
  // to FACE its node for the whole harvest — movement facing used
  // to strand it sideways to the tree, one of the reasons the chop
  // read as "standing by the tree".
  const gTarget = state === 'gather' ? atNodeTarget.get(i) : null;
  if (gTarget) {
    a.dir16 = turnedDir16(a.dir16 ?? 4, gTarget.x - wx, gTarget.y - wy);
  }
  // MOV-09: melee engagement turns the unit toward its target —
  // a villager fighting a boar or an enemy strikes in the facing
  // it turned to, like the footmen (unitActionFor's turn).
  if (state === 'attack') {
    const tgt = foeTargetFor(i, wx, wy);
    if (tgt) a.dir16 = turnedDir16(a.dir16 ?? 4, tgt.x - wx, tgt.y - wy);
  }
  let frame;
  if (state === 'walk' || state === 'carry') {
    frame = Math.floor((a.phase % 1) * VIL_ORIGINAL.frames[state]);
  } else if (state === 'gather' || state === 'build') {
    // The work cycles keep their classic 560 ms period at any
    // frame density (140 ms x 4 frames before the 2026-10-22
    // density pass; 70 ms x 8 after) — the impact key stays at
    // phase 1/2, so the hit feedback below never moves.
    frame = Math.floor(now / (560 / VIL_ORIGINAL.frames[state]))
      % VIL_ORIGINAL.frames[state];
  } else if (state === 'attack') {
    // The footmen's attack cadence (dirSheetFrame): 7 sim ticks
    // per frame over the 4-frame windup/strike/follow/recover arc.
    frame = Math.floor(sim.tick_count() / 7) % VIL_ORIGINAL.frames.attack;
  } else {
    frame = Math.floor(now / 400) % VIL_ORIGINAL.frames.idle;
  }
  // Generated combat audio: the knife's strike frame (the arc's
  // halfway frame — the gather impact's twin) sounds once per
  // swing, distance-scaled like the work strikes.
  if (state === 'attack' && !playback) {
    const strike = Math.floor(VIL_ORIGINAL.frames.attack / 2);
    if (frame === strike && a.lastAtkFrame !== strike) {
      const [ccx, ccy] = s2w(canvas.width / 2, canvas.height / 2, camS, camOx, camOy);
      const gain = distanceGain(Math.hypot(wx - ccx, wy - ccy));
      if (gain > 0.02) playSfx('hit.knife', gain);
    }
    a.lastAtkFrame = frame;
  } else if (state !== 'attack') {
    a.lastAtkFrame = -1;
  }
  // Hit feedback: frame 2 of the gather cycle is the axe's impact
  // frame (sprite pipeline pose_gather). A villager gathering WOOD
  // lands one hit per cycle on its tree — the tree renderer turns
  // that into a wobble + wood chips. Deduped per tree per cycle.
  if (state === 'gather' && frame === GATHER_IMPACT_FRAME
      && gTarget && gTarget.kind === 0) {
    noteTreeHit(gTarget, wx, wy, now);
  }
  // Work sounds (INF-10, 2026-10-22 night run): the same
  // impact frame earns one tool-strike tick — axe, pick or
  // hammer — gain-scaled by the worker's distance to the
  // camera center. The engine's gate (one per 400 ms)
  // collapses a whole crew into a single tick per window;
  // off-screen work stays silent. Never during replay
  // playback: the feed and the sounds report the match being
  // played, not watched.
  if ((state === 'gather' || state === 'build') && frame === GATHER_IMPACT_FRAME
      && !playback) {
    const [ccx, ccy] = s2w(canvas.width / 2, canvas.height / 2, camS, camOx, camOy);
    const gain = distanceGain(Math.hypot(wx - ccx, wy - ccy));
    if (gain > 0.02) {
      // The generated set splits the strike by what is being
      // worked: axe on tree, pick on gold (bright) or stone
      // (dull), hammer on the building site, a soft swish for
      // farm, berry and carcass work. The synth tick answers
      // only while an asset is unavailable.
      let key = 'work.farm';
      if (state === 'build') key = 'work.hammer';
      else if (gTarget) {
        key = { 0: 'work.chop', 2: 'work.minegold', 3: 'work.minestone' }[gTarget.kind]
          || 'work.farm';
      }
      if (!playSfx(key, gain)) playAudioCueScaled('work', gain);
    }
  }
  // The sheet row is storage: the modeled 16-way facing mapped
  // onto the loaded tier's rows — the same mapping drawDirUnit
  // applies to the 16-row sheets (sheetRowForDir16). The tier16
  // sheets take the facing exactly; tier8 pairs it, tier32
  // doubles it.
  a.dir = sheetRowForDir16(a.dir16 ?? 4, VIL_ORIGINAL.dirs);
  return { state, dir: a.dir, frame, carryRes: carryResOf(i) };
}

// The sheet a villager frame draws from. While it MOVES, the
// sim's true carry decides (visible-carry pass): hauling shows
// the cargo sheet for the resource — logs, gold, stone or meat
// overhead — and empty hands show the plain walk, whatever the
// position heuristic guessed about the pose. Standing work
// states (gather / build / idle / attack) keep their own sheets:
// the hands are on the tool there, as in the reference.
function vilAnimSheetKey(anim) {
  if (anim.state !== 'walk' && anim.state !== 'carry') return anim.state;
  return anim.carryRes ? `carry-${anim.carryRes}` : 'walk';
}

function drawOriginalVillager(anim, sx, sy) {
  // M5: the opponent's villagers draw from the red variant of the
  // same sheets (generated at load in loadTierSprites) — one sprite
  // pipeline, two player colors.
  const key = vilAnimSheetKey(anim);
  const tries = [key];
  if (key.startsWith('carry-')) tries.push('carry'); // generic bundle until the cargo sheet lands
  if (!tries.includes(anim.state)) tries.push(anim.state);
  let im = null;
  for (const k of tries) {
    const red = drawOwner === foeOwner() ? VIL_ORIGINAL.imgRed[k] : null;
    const cand = red || VIL_ORIGINAL.img[k];
    if (cand && (cand.naturalWidth > 0 || cand.width > 0)) {
      im = cand;
      anim.sheetUsed = k;
      break;
    }
  }
  if (!im) return false;
  const C = VIL_ORIGINAL.cell;
  const k = (camS * VIL_ORIGINAL.drawScale) / VIL_ORIGINAL.pxPerUnit;
  ctx.drawImage(im,
    anim.frame * C, anim.dir * C, C, C,
    sx - VIL_ORIGINAL.ax * k, sy - VIL_ORIGINAL.ay * k, C * k, C * k);
  return true;
}

/// The enemy-red variant of a villager sheet (M5): a copy of the
/// sheet with its blue-dominant pixels channel-swapped to red —
/// the tunic (and only the tunic family) changes color, exactly
/// like a palette swap in the reference pipeline. Built once per
/// sheet load, client-side; the sim never sees it.
function makeRedSheet(im) {
  const c = document.createElement('canvas');
  c.width = im.naturalWidth;
  c.height = im.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  for (let p = 0; p < px.length; p += 4) {
    const r = px[p];
    const gg = px[p + 1];
    const b = px[p + 2];
    if (b > r + 24 && b > gg + 12) {
      px[p] = b;
      px[p + 2] = r;
    }
  }
  g.putImageData(d, 0, 0);
  return c;
}

// --- Adaptive quality governor -----------------------------------------
// Doctrine (ARCHITECTURE.md, "Adaptive quality"): the sim is
// bit-identical for everyone; ONLY the picture scales. This block
// owns the client's quality level end-to-end:
//   probe -> mode (auto / manual override) -> governor (runtime FPS
//   adaptation) -> applyQuality (sprite tier, DPR cap, cosmetics).
// The sim tick loop below never reads any of this. On a slow machine
// the frame loop already drops RENDERED frames via its max-ticks
// guard (the sim slows visually, never logically); the governor's
// job is to make each rendered frame cheaper so the guard rarely
// has to bite.
const QUALITY_STORE_KEY = 'skirmish2.quality';
const probeLevel = scoreProbe(collectProbeSignals());
let storedQuality = null;
try { storedQuality = localStorage.getItem(QUALITY_STORE_KEY); } catch { /* private mode */ }
let qualityMode = resolveMode({
  param: params.get('quality'), stored: storedQuality,
});
const governor = createGovernor({
  initial: levelForMode(qualityMode, probeLevel),
  max: probeLevel, // auto-adaptation may never exceed the probe
});
if (qualityMode !== 'auto') governor.setManual(qualityMode);
let Q = settingsFor(governor.level); // active level's settings
let dprScale = 1; // canvas backing px per CSS px (set by applyQuality)

// Point the sprite loaders at one tier's folder and fetch that
// tier's sheets. Lazy by construction: sheets for other tiers are
// never requested. A tier switch swaps the Image objects; until a
// new sheet arrives, drawVillager/drawHouse fall back down their
// chains (placeholder -> vector), so a switch never blanks a unit.
function loadTierSprites(st) {
  const prevDirs = VIL_ORIGINAL.dirs;
  VIL_ORIGINAL.dirs = st.tier;
  const base = st.tierDir ? `assets-original/${st.tierDir}/` : 'assets-original/';
  VIL_ORIGINAL.imgRed = {}; // rebuilt as each new sheet lands
  for (const state of VIL_SHEET_KEYS) {
    const im = new Image();
    im.src = assetUrl(base + `villager-${state}.png`);
    VIL_ORIGINAL.img[state] = im;
    // M5: the opponent's red variant of this sheet (palette swap).
    // Directional milestone: at the LOW tier the pipeline also
    // ships a player-color mask per sheet — prefer the true
    // mask remap (buildMaskRed) and fall back to the channel swap.
    im.addEventListener('load', () => {
      if (st.tierDir) {
        VIL_ORIGINAL.imgRed[state] = makeRedSheet(im);
        return;
      }
      const mk = new Image();
      mk.addEventListener('load', () => {
        VIL_ORIGINAL.imgRed[state] = buildMaskRed(im, mk) || makeRedSheet(im);
      });
      mk.addEventListener('error', () => {
        VIL_ORIGINAL.imgRed[state] = makeRedSheet(im);
      });
      mk.src = assetUrl(`assets-original/villager-${state}-pcmask.png`);
    });
  }
  for (const stage of HOUSE_STAGES) {
    const im = new Image();
    if (st.tierDir) {
      // The house art is tier-independent; if a tier copy ever
      // fails to load, fall back to the root (LOW) file.
      im.onerror = () => {
        im.onerror = null;
        im.src = assetUrl(`assets-original/house-${stage}.png`);
      };
    }
    im.src = assetUrl(base + `house-${stage}.png`);
    HOUSE_ORIGINAL.img[stage] = im;
  }
  // Facings were quantized on the old tier's rows; rescale them so
  // standing units don't snap to a wrong facing on a tier switch.
  if (prevDirs !== st.tier) {
    for (const a of vilAnim.values()) {
      a.dir = Math.round((a.dir * st.tier) / prevDirs) % st.tier;
    }
  }
}

const qualityModeBtns = {
  auto: document.getElementById('q-auto'),
  high: document.getElementById('q-high'),
  medium: document.getElementById('q-medium'),
  low: document.getElementById('q-low'),
};

// SIM-11: the pause menu's game-speed row (keys are the speed value
// as a string, matching GAME_SPEEDS). The pick is `chosenSpeed`; a
// local Restart applies it, exactly like the match mode above it.
const speedBtns = {
  1: document.getElementById('sp-10'),
  1.5: document.getElementById('sp-15'),
  1.7: document.getElementById('sp-17'),
  2: document.getElementById('sp-20'),
};

function updateSpeedUi() {
  for (const [v, btn] of Object.entries(speedBtns)) {
    if (btn) btn.classList.toggle('active', chosenSpeed === Number(v));
  }
}

function updateQualityUi() {
  // No quality readout in the top bar (Claudio, 2026-10-17 — it took
  // space for nothing); this only marks the active menu button.
  for (const [mode, btn] of Object.entries(qualityModeBtns)) {
    if (btn) btn.classList.toggle('active', qualityMode === mode);
  }
}

// Apply a level end-to-end. `announce` shows the one subtle toast
// the spec allows per automatic change; the initial application at
// load is silent (the level is not displayed anywhere by default).
function applyQuality(level, { announce = false } = {}) {
  Q = settingsFor(level);
  loadTierSprites(Q);
  dprScale = Math.min(window.devicePixelRatio || 1, Q.dprCap);
  fitCanvas();
  updateQualityUi();
  qualLogRequest(); // QUALITYLOG: the next rendered frame reports the new level
  if (announce) {
    flash(t('flash.qualitySet', { name: t('quality.' + level) }));
  }
}

// Pause-menu override. A manual pick pins the governor; Auto hands
// control back (adaptation resumes from the current level, still
// capped at the probe). The ?quality= URL parameter wins for the
// session but is never written to storage (it is a support tool).
function setQualityMode(mode) {
  qualityMode = mode;
  try { localStorage.setItem(QUALITY_STORE_KEY, mode); } catch { /* private mode */ }
  if (mode === 'auto') {
    governor.setManual(null);
    applyQuality(governor.level);
  } else {
    governor.setManual(mode);
    applyQuality(mode);
  }
}

// Boot: set the DPR scale now; main()'s first fitCanvas() call
// picks dprScale up. The initial tier's sheets are NOT fetched
// here anymore (M10 load order): ensureGameLoaded() loads them
// inside the loading phase, when a match actually starts.
// (applyQuality's loadTierSprites call is the post-boot path —
// it also resizes the canvas, which must wait until the camera
// state exists.)
dprScale = Math.min(window.devicePixelRatio || 1, Q.dprCap);
updateQualityUi();

// --- Isometric camera -------------------------------------------------
// Fixed angle, 2:1 dimetric. Pure functions of explicit parameters so
// the projection math can be unit-tested headlessly in Node.
// Screen px per iso unit at load. Raised 5 → 8 (client batch,
// 2026-11-16 — Claudio's standing DE-fidelity rule, resolving
// the black-pause-screen decision): at 5 the start view spanned
// ~48 cells along the diagonal of a 1920 canvas, so the small
// explored diamond around the Town Center read as an island in
// black — and under the Pause overlay the screen read as simply
// black. At 8 the span is ~30 cells, DE's default-view scale:
// the starting base (TC, villagers, the nearest resources)
// fills the frame. Only the STARTING zoom changes — S_MIN /
// S_MAX and every zoom control are untouched, and resetSim /
// adoptSim / the replay entry all read this one constant.
const INITIAL_S = 8;
const S_MIN = 1.2;
const S_MAX = 24;
let camS = INITIAL_S;
let camOx = 0;
let camOy = 0;

function w2s(wx, wy, s, ox, oy) {
  const ix = wx - wy;
  const iy = (wx + wy) / 2;
  return [ox + ix * s, oy + iy * s];
}
function s2w(sx, sy, s, ox, oy) {
  const ix = (sx - ox) / s;
  const iy = (sy - oy) / s;
  return [iy + ix / 2, iy - ix / 2];
}
function centerCamera(wx, wy, s, w, h) {
  return [w / 2 - (wx - wy) * s, h / 2 - ((wx + wy) / 2) * s];
}
// M7: the projection lifts elevated ground — screen y drops by
// (height level × ELEV_LIFT) per world unit of zoom, so units,
// buildings and overlays standing on a hill render on the hill.
// One projection point keeps every sprite consistent.
const ELEV_LIFT = 1.1;
const worldToScreen = (wx, wy) => {
  const [sx, sy] = w2s(wx, wy, camS, camOx, camOy);
  return [sx, sy - heightAtWorld(wx, wy) * ELEV_LIFT * camS];
};

let sim, HALF, GW, GH, CS, OBST;
// M7 world layers (flat row-major, one byte per cell, indexed
// gy * GW + gx): terrain (0 land / 1 deep water / 2 shallows —
// Water W1), heights (0..=6 — MAP-05's seven levels), and
// the LOCAL player's fog grid (0 unexplored / 1 explored /
// 2 visible) — the only knowledge this client renders from.
let TERRAIN = null, HEIGHTS = null, FOG = null;
// Land cells touching water — sand-colored shorelines (computed
// when a match's layers load; terrain never changes mid-match).
let SHORE = new Set();
// Last-known enemy buildings (VIS-06): id -> snapshot of the
// building record as last seen visible. Drawn dimmed while their
// ground is explored-but-not-visible; dropped on re-look if gone.
const seenBuildings = new Map();

function heightAtCell(gx, gy) {
  if (!HEIGHTS || gx < 0 || gy < 0 || gx >= GW || gy >= GH) return 0;
  return HEIGHTS[gy * GW + gx];
}
function heightAtWorld(wx, wy) {
  if (!HEIGHTS) return 0;
  const [gx, gy] = worldToCell(wx, wy);
  return HEIGHTS[gy * GW + gx];
}
function fogAtWorld(wx, wy) {
  if (!FOG) return 2;
  const [gx, gy] = worldToCell(wx, wy);
  return FOG[gy * GW + gx];
}
const cellVisibleW = (wx, wy) => fogAtWorld(wx, wy) === 2;
const cellExploredW = (wx, wy) => fogAtWorld(wx, wy) >= 1;

// Mix a #rrggbb color toward a pale tint by t (0..1) — the hill
// lightening for terrain rendering.
function shade(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (c) => Math.round(c + (224 - c) * t);
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

// Pull the static world layers for the current sim and compute the
// shoreline set. Terrain/heights are fixed per match; fog and
// obstacles refresh per frame in draw().
function refreshWorldLayers() {
  GW = sim.grid_width();
  GH = sim.grid_height();
  CS = sim.cell_size();
  HALF = sim.world_half();
  // MAP-02: the minimap geometry is a function of the world's
  // half-size, so it is rebuilt here with every match — the
  // load-time probe builds it for Tiny only, and a sized match
  // would otherwise plot its world through the Tiny scale and
  // map minimap clicks to the wrong world points. (Tiny rebuilds
  // identically, so the default game is untouched.)
  if (minimapCanvas && minimapCanvas.width > 0 && minimapCanvas.height > 0) {
    mmGeom = createMinimap({
      worldHalf: HALF, width: minimapCanvas.width, height: minimapCanvas.height,
    });
  }
  TERRAIN = sim.terrain();
  HEIGHTS = sim.heights();
  OBST = sim.obstacles();
  FOG = myFog();
  SHORE = new Set();
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const i = gy * GW + gx;
      // Water-side cells are not shoreline sand themselves; a
      // class-1 land cell (land/dirt/sand/snow) touching a
      // water-side cell is (Water W1: the shallows rim fronts
      // the same coast). MAP03-B: the readings are tag sets,
      // not >= 1 — ice, beach and mangrove cells carry their
      // own ground colours and never take the sand trick.
      if (!TERRAIN_COAST_LAND.has(TERRAIN[i]) || TERRAIN[i] === TERRAIN_BEACH) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = gx + dx, ny = gy + dy;
        if (nx >= 0 && ny >= 0 && nx < GW && ny < GH && TERRAIN_WATER_SIDE.has(TERRAIN[ny * GW + nx])) {
          SHORE.add(i);
          break;
        }
      }
    }
  }
}

// Node data is a flat array: [id, x, y, kind, amount_left] per node.
function nodeList() {
  const flat = sim.nodes();
  const out = [];
  for (let i = 0; i < flat.length; i += 5) {
    out.push({
      id: flat[i], x: flat[i + 1], y: flat[i + 2],
      kind: flat[i + 3], amount: flat[i + 4],
    });
  }
  return out;
}

// Building data is a flat array of 13 per building (M5):
// [id, kind, x, y, progress, complete, cell_x, cell_y, size,
//  queue_len, train_progress, owner, hp]. `owner` is the entity
// owner tag (0 ours, 2 the opponent's); `hp` is the remaining-HP
// fraction 0..1 (buildings take damage since M5).
function buildingList() {
  const flat = sim.buildings();
  const out = [];
  for (let i = 0; i < flat.length; i += 14) {
    // BLD-06: the stride carries the footprint rectangle
    // (w, h) as standing; `size` keeps its old meaning — the
    // across edge, min(w, h) — for the square-shaped readers
    // (a gate's size reads 1, as it always did).
    const w = flat[i + 8], h = flat[i + 9];
    out.push({
      id: flat[i], kind: flat[i + 1], x: flat[i + 2], y: flat[i + 3],
      progress: flat[i + 4], complete: flat[i + 5] > 0.5,
      cellX: flat[i + 6], cellY: flat[i + 7], w, h, size: Math.min(w, h),
      queue: flat[i + 10], trainFrac: flat[i + 11],
      owner: flat[i + 12], hpFrac: flat[i + 13],
    });
  }
  return out;
}

// One snapshot of the entity arrays (entity index === entity id —
// the sim never reorders or removes entities; the dead are
// tombstones with hp < 1). `hp` is flat [hp, max_hp] pairs.
function entityState() {
  return {
    kinds: sim.entity_kinds(),
    owners: sim.entity_owners(),
    hp: sim.entity_hp(),
    pos: sim.positions(),
    count: sim.entity_count(),
    // Castle P3b (GAR-02): 1 while the entity is garrisoned — it
    // is out of the field (not drawn, not selectable).
    garrisoned: typeof sim.entity_garrisoned === 'function'
      ? sim.entity_garrisoned() : [],
  };
}
// A living unit of ours: player-owned, not the Town Center, hp >= 1
// (the sim's death rule is hp < 1).
const isOwnUnit = (st, i) =>
  st.owners[i] === localOwner && st.kinds[i] !== KIND_TC && st.hp[i * 2] >= 1
  && !(st.garrisoned && st.garrisoned[i]);

// Every selectable unit of ours (for box select / double-click).
function ownUnitIds() {
  const st = entityState();
  const ids = [];
  for (let i = 0; i < st.count; i++) {
    if (isOwnUnit(st, i)) ids.push(i);
  }
  return ids;
}

// The current selection as an id list, restricted to our living
// units (buildings are never in the selection — the filter keeps it
// true even if a future caller slips one in; the dead drop out the
// frame they die).
function selectedUnits() {
  if (!sim) return [];
  const st = entityState();
  return [...selection].filter((i) => isOwnUnit(st, i));
}

function worldToCell(wx, wy) {
  const cx = Math.max(0, Math.min(GW - 1, Math.floor((wx + HALF) / CS)));
  const cy = Math.max(0, Math.min(GH - 1, Math.floor((wy + HALF) / CS)));
  return [cx, cy];
}

// --- Placement ghost: client mirror of the sim's build validation ----
// Mirrors Sim::validate_build (lib.rs) using only ABI-visible state, so
// the ghost is honest. The sim re-validates every order itself — this
// mirror is a courtesy, never the authority.

// Every living Town Center's reserved 4×4 cell set (BLD-16: both
// players'; the TC's cell −1..+2 on each axis) — shared by the
// square mirror and the gate mirror below.
function tcReservedCells() {
  const set = new Set();
  const kinds = sim.entity_kinds();
  const pos = sim.positions();
  // The sim reserves only a LIVING Town Center's ground (its
  // loop skips dead entities) — a razed TC's tombstone kind
  // still reads KIND_TC here, so the HP pair decides (wallghost
  // fix, 2026-11-19: the ghost refused wall segments beside a
  // dead TC that the sim would have founded).
  const hp = typeof sim.entity_hp === 'function' ? sim.entity_hp() : null;
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] === KIND_TC && (!hp || hp[i * 2] >= 1)) {
      const [tx, ty] = worldToCell(pos[i * 2], pos[i * 2 + 1]);
      for (let dy = -1; dy <= 2; dy++) {
        for (let dx = -1; dx <= 2; dx++) {
          const rx = tx + dx;
          const ry = ty + dy;
          // In-grid only (wallghost fix): the sim stores the
          // reserve as cell pairs and compares pairs, so its
          // out-of-grid cells match nothing; a flat index here
          // would alias (GW, y) onto (0, y+1) for an edge TC.
          if (rx >= 0 && ry >= 0 && rx < GW && ry < GH) set.add(ry * GW + rx);
        }
      }
    }
  }
  return set;
}

// The cells of a gate's 4×1 span anchored at (cx, cy) (Package J,
// BLD-13): four cells along +x when `alongX`, else along +y — the
// sim's gate_span_cells, mirrored.
function gateSpanCells(cx, cy, alongX) {
  const cells = [];
  for (let k = 0; k < 4; k++) cells.push(alongX ? [cx + k, cy] : [cx, cy + k]);
  return cells;
}

// Gate span orientation + derived open state by building id, read
// from the sim's gate_states() side channel and cached per sim
// tick (the carry caches' pattern at entityState's readers).
let gateCache = { tick: -1, simRef: null, map: new Map() };
function gateInfo() {
  const t = sim && typeof sim.tick_count === 'function' ? sim.tick_count() : -1;
  if (gateCache.tick !== t || gateCache.simRef !== sim) {
    const map = new Map();
    if (sim && typeof sim.gate_states === 'function') {
      const flat = sim.gate_states();
      for (let i = 0; i < flat.length; i += 3) {
        map.set(flat[i], { alongX: flat[i + 1] > 0.5, open: flat[i + 2] > 0.5 });
      }
    }
    gateCache = { tick: t, simRef: sim, map };
  }
  return gateCache.map;
}

// The orientation a gate of `kind` would take at anchor (cx, cy)
// — 'x' when the along-x span is placeable (it wins ties, the
// sim's rule), else 'y' when only that span fits, else null.
// Mirrors Sim::gate_span_placeable cell by cell: in bounds, off
// TC reserves and live nodes, and each cell free ground or
// covered by OUR OWN same-family wall segment (the gate replaces
// those). Age and price are mirrorValid's business, not the
// orientation's.
function gateOrientationAt(kind, cx, cy) {
  const fam = WALL_OF_GATE[kind];
  const buildings = buildingList();
  const tcReserved = tcReservedCells();
  const nodes = nodeList();
  const info = gateInfo();
  const cellOk = (x, y) => {
    if (x < 0 || y < 0 || x >= GW || y >= GH) return false;
    // Unexplored ground refuses a gate span too (BLD-01: the
    // sim's gate_span_placeable checks every span cell, exactly
    // as the generic path does — wallghost fix, 2026-11-19).
    if (FOG && FOG[y * GW + x] < 1) return false;
    if (tcReserved.has(y * GW + x)) return false;
    for (const n of nodes) {
      if (n.amount <= 0) continue;
      const nc = worldToCell(n.x, n.y);
      if (nc[0] === x && nc[1] === y) return false;
    }
    const replaced = buildings.some((b) => b.owner === localOwner
      && b.kind === fam && b.cellX === x && b.cellY === y);
    if (replaced) return true;
    if (OBST[y * GW + x]) return false;
    for (const b of buildings) {
      if (isGateKind(b.kind)) {
        const gi = info.get(b.id);
        const cells = gateSpanCells(b.cellX, b.cellY, gi ? gi.alongX : true);
        if (cells.some(([gx, gy]) => gx === x && gy === y)) return false;
      } else {
        const bs = b.size || kindSize(b.kind);
        if (x >= b.cellX && x < b.cellX + bs && y >= b.cellY && y < b.cellY + bs) return false;
      }
    }
    return true;
  };
  if (gateSpanCells(cx, cy, true).every(([x, y]) => cellOk(x, y))) return 'x';
  if (gateSpanCells(cx, cy, false).every(([x, y]) => cellOk(x, y))) return 'y';
  return null;
}

// Client mirror of the sim's gate placement (validate_build_gate):
// a placeable orientation, the Feudal age for the Stone Gate, and
// the price payable.
function mirrorGateValid(kind, cx, cy) {
  if (kind === 19 && myAge() < 1) return false; // Stone Gate is Feudal
  if (gateOrientationAt(kind, cx, cy) === null) return false;
  if (myStock()[1] < BUILD_COST[kind]) return false;
  if (myStock()[3] < BUILD_COST_STONE[kind]) return false;
  if (myStock()[2] < BUILD_COST_GOLD[kind]) return false;
  return true;
}

// MAP03-B terrain tags (the sim's grid table, mirrored): 0 land,
// 1 deep water, 2 shallows, 3 dirt, 4 sand, 5 snow, 6 ice,
// 7 ice navigable, 8 beach, 9 mangrove shallows. The mirror
// readings the placement ghosts need, by tag: WATER_SIDE (the
// Dock straddle's water half, the Fish Trap's cell), BUILDABLE
// (the terrain table's Full build class), COAST_LAND (class-1
// land or beach — the straddle's land half and its adjacency).
const TERRAIN_WATER_SIDE = new Set([1, 2, 7, 8, 9]);
const TERRAIN_BUILDABLE = new Set([0, 3, 4, 5, 9]);
const TERRAIN_COAST_LAND = new Set([0, 3, 4, 5, 8]);
const TERRAIN_BEACH = 8;

// Client mirror of the sim's Dock placement (Water W1, BLD-14):
// the grid predicate's shoreline straddle, read off the terrain
// layer — at least one footprint cell water-side (deep water or
// shallows) and at least one land-side (land, or a shallows cell
// orthogonally adjacent to land) — plus the standing checks the
// square mirror runs (no Town Center reserve, no live node —
// fish shoals excepted since 2026-11-16, see the cell loop —
// no tree on a land/shallows cell, no building overlap, no
// living unit standing on a footprint cell) and the price.
// Resuming our own incomplete Dock is valid before any of
// those checks run. The sim re-validates every order itself.
function mirrorDockValid(cx, cy) {
  const kind = 23;
  const size = kindSize(kind);
  if (cx < 0 || cy < 0 || cx + size > GW || cy + size > GH) return false;
  const buildings = buildingList();
  // Resuming an incomplete Dock of ours (M5: only our OWN —
  // the sim refuses to resume the enemy's). The sim's resume
  // loop precedes every placement check and reads the standing
  // footprint's cells, not only its anchor: an order landing
  // on ANY cell of our own foundation resumes it (SEL-11),
  // before the age, explored and cost checks. The Dock mirror
  // had no resume path, so its building-overlap loop below
  // refused the foundation itself while the sim resumed
  // (dockghost2 fix, 2026-11-19 — docktrap residual #2; the
  // square mirror's any-cell form, ghostaudit 2026-11-19).
  for (const b of buildings) {
    if (!b.complete && b.owner === localOwner && b.kind === kind) {
      const bw = b.w || b.size || kindSize(b.kind);
      const bh = b.h || b.size || kindSize(b.kind);
      if (cx >= b.cellX && cx < b.cellX + bw && cy >= b.cellY && cy < b.cellY + bh) {
        return true;
      }
    }
  }
  for (const b of buildings) {
    const bs = b.size || kindSize(b.kind);
    if (cx < b.cellX + bs && b.cellX < cx + size &&
        cy < b.cellY + bs && b.cellY < cy + size) return false;
  }
  const tcReserved = tcReservedCells();
  const nodes = nodeList();
  // Standing units block placement (the sim's per-cell unit
  // check on the generic path): any LIVING entity standing on
  // a footprint cell — any owner, Gaia included, water cells
  // included — refuses the foundation, except the ordering
  // builder itself. The Dock mirror never ran this check, so
  // the ghost painted green over a standing villager or ship
  // while the sim refused (dockghost2 fix, 2026-11-19 —
  // docktrap residual #1). The exemption follows the square
  // mirror's precedent — the whole current selection is
  // exempt, because the mirror receives only the anchor cell,
  // not the raw click point that names the ONE exempt builder;
  // the multi-selected sub-case stays divergent and is pinned
  // as a KNOWN RESIDUAL in dockghost2.test.mjs.
  const unitCells = new Set();
  {
    const st = entityState();
    const sel = selectedUnits();
    for (let id = 0; id < st.count; id++) {
      if (sel.includes(id)) continue; // the ordering side (see above)
      if (st.hp[id * 2] < 1) continue; // dead (the sim's hp < 1 rule)
      if (st.garrisoned && st.garrisoned[id]) continue; // out of the field
      const uc = worldToCell(st.pos[id * 2], st.pos[id * 2 + 1]);
      unitCells.add(uc[1] * GW + uc[0]);
    }
  }
  const landNeighbor = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < GW && ny < GH && TERRAIN_COAST_LAND.has(TERRAIN[ny * GW + nx]);
    });
  let waterSide = false;
  let landSide = false;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const x = cx + dx, y = cy + dy;
      // Unexplored ground refuses placement (BLD-01, the
      // sim's generic validate_build checks EVERY footprint
      // cell, the Dock included): explored-but-fogged (1)
      // stays legal, the black (0) does not. The mirror never
      // consulted the fog layer, so the Dock ghost painted
      // valid over black water where the sim silently refuses
      // (docktrap fix, 2026-11-19 — the wallghost fix's same
      // hole, flagged in its handoff). FOG is the local
      // player's grid as rendered (myFog, refreshed every draw).
      if (FOG && FOG[y * GW + x] < 1) return false; // unexplored (BLD-01)
      const t = TERRAIN[y * GW + x];
      // MAP03-B: the straddle's halves read the tag sets —
      // water-side tags (deep, shallows, ice navigable, beach,
      // mangrove) and land-side tags (coast land incl. beach
      // itself, or shallows/mangrove beside coast land),
      // exactly the sim's dock_terrain_ok readings.
      if (TERRAIN_WATER_SIDE.has(t)) waterSide = true;
      if (TERRAIN_COAST_LAND.has(t) || ((t === 2 || t === 9) && landNeighbor(x, y))) landSide = true;
      if (tcReserved.has(y * GW + x)) return false;
      if (unitCells.has(y * GW + x)) return false; // a living unit stands here
      // A tree (the static obstacle layer on a non-deep cell)
      // or a live resource node refuses, as in the sim — with
      // one exception (2026-11-16, Claudio's DE rule): a fish
      // shoal (node kinds 7/8, shore/deep fish) does NOT block
      // the Dock. The fish stays in place under the Dock and
      // the shoal's remaining tiles stay fishable beside it,
      // as in DE; every other live node still refuses.
      if (t !== 1 && OBST[y * GW + x]) return false;
      for (const n of nodes) {
        if (n.amount <= 0) continue;
        if (n.kind === 7 || n.kind === 8) continue;
        const nc = worldToCell(n.x, n.y);
        if (nc[0] === x && nc[1] === y) return false;
      }
    }
  }
  if (!waterSide || !landSide) return false;
  if (myStock()[1] < BUILD_COST[kind]) return false;
  if (myStock()[3] < BUILD_COST_STONE[kind]) return false;
  if (myStock()[2] < BUILD_COST_GOLD[kind]) return false;
  return true;
}

// Client mirror of the sim's Fish Trap placement (Water W2b,
// ECO-15): one water-side cell (deep water or shallows — the
// TERRAIN layer's water readings), unobstructed — no live node
// on the cell, no standing building over it, no OTHER living
// unit standing on it (the ordering ship itself may), no living
// Town Center's reserved 4x4 over it, the Feudal Age, and the
// price. Resuming our own incomplete trap at the cell is
// valid, as in the square mirror. The sim re-validates every
// order itself (including the water-domain reach this mirror
// cannot see).
function mirrorTrapValid(cx, cy) {
  const kind = 24;
  if (cx < 0 || cy < 0 || cx >= GW || cy >= GH) return false;
  const buildings = buildingList();
  for (const b of buildings) {
    if (!b.complete && b.owner === localOwner && b.kind === kind && b.cellX === cx && b.cellY === cy) {
      return true;
    }
  }
  // Unexplored ground refuses placement (BLD-01: the explored
  // check is the FIRST check of the sim's
  // validate_build_fish_trap). It sits AFTER the resume return
  // above, exactly as in the sim — validate_build's resume
  // loop precedes the fish-trap branch, so resuming our own
  // incomplete trap never reaches this check. Explored-but-
  // fogged (1) stays legal, the black (0) does not; the mirror
  // never consulted the fog layer, so the trap ghost painted
  // valid over black water where the sim silently refuses
  // (docktrap fix, 2026-11-19 — the wallghost fix's same hole).
  if (FOG && FOG[cy * GW + cx] < 1) return false; // unexplored (BLD-01)
  if (myAge() < 1) return false; // the Fish Trap is Feudal-born
  const t = TERRAIN[cy * GW + cx];
  if (!TERRAIN_WATER_SIDE.has(t)) return false; // water-side only (MAP03-B tag set)
  if (OBST[cy * GW + cx]) return false;
  for (const b of buildings) {
    const bs = b.size || kindSize(b.kind);
    if (cx >= b.cellX && cx < b.cellX + bs && cy >= b.cellY && cy < b.cellY + bs) return false;
  }
  for (const n of nodeList()) {
    if (n.amount <= 0) continue;
    const nc = worldToCell(n.x, n.y);
    if (nc[0] === cx && nc[1] === cy) return false;
  }
  const st = entityState();
  const sel = selectedUnits();
  for (let id = 0; id < st.count; id++) {
    if (sel.includes(id)) continue;
    if (st.hp[id * 2] < 1) continue; // dead (the sim's hp < 1 rule)
    if (st.garrisoned[id]) continue;
    const uc = worldToCell(st.pos[id * 2], st.pos[id * 2 + 1]);
    if (uc[0] === cx && uc[1] === cy) return false;
  }
  // A living Town Center's reserved 4x4 refuses the cell too
  // (BLD-16): validate_build_fish_trap reads the reserve
  // exactly like the generic path — a shoreline TC's reserve
  // can reach a shallows cell — after the unit check and
  // before the price, the placement this check takes here.
  // The trap mirror never consulted tcReservedCells, so a
  // trap inside the reserve painted valid while the sim
  // refused (dockghost2 fix, 2026-11-19 — docktrap
  // residual #3).
  if (tcReservedCells().has(cy * GW + cx)) return false;
  if (myStock()[1] < BUILD_COST[kind]) return false;
  return true;
}

function mirrorValid(kind, cx, cy) {
  // Package J: a gate's mirror is its span rule, not the square.
  if (isGateKind(kind)) return mirrorGateValid(kind, cx, cy);
  // Water W1 (BLD-14): the Dock's mirror is its shoreline rule.
  if (kind === 23) return mirrorDockValid(cx, cy);
  // Water W2b (ECO-15): the Fish Trap's mirror is its water rule.
  if (kind === 24) return mirrorTrapValid(cx, cy);
  // Package I: the Monument is unconstructible — the sim rejects
  // it outright (it enters only as a King of the Hill match's
  // definition), and its cost rows read 0, so without this gate
  // the ghost would paint a free 4x4 green (ghostaudit fix,
  // 2026-11-19).
  if (kind === 21) return false;
  const size = kindSize(kind);
  if (cx < 0 || cy < 0 || cx + size > GW || cy + size > GH) return false;
  const buildings = buildingList();
  // Resuming an incomplete building of the same kind (M5: only
  // our OWN — the sim refuses to resume the enemy's). The sim's
  // resume test reads the standing footprint's cells, not only
  // its anchor: a build order landing on ANY cell of our own
  // foundation resumes it (SEL-11), before every placement, age
  // and cost check. The mirror used to recognise the anchor
  // only, so the foundation's other cells painted red via the
  // overlap loop below while the sim resumed (ghostaudit fix,
  // 2026-11-19).
  for (const b of buildings) {
    if (!b.complete && b.owner === localOwner && b.kind === kind) {
      const bw = b.w || b.size || kindSize(b.kind);
      const bh = b.h || b.size || kindSize(b.kind);
      if (cx >= b.cellX && cx < b.cellX + bw && cy >= b.cellY && cy < b.cellY + bh) {
        return true;
      }
    }
  }
  // M6 gates (mirrors of the sim's validate_build): Farms need a
  // completed Mill of ours; the Feudal buildings need the Feudal
  // Age; the Range and the Stable need a completed Barracks.
  // (The Feudal set is named explicitly — kind 9, the Palisade
  // Wall, is a Dark Age building, BLD-13.) The ghostaudit pass
  // (2026-11-19) completed the table against the sim's
  // age_required / requires_building: the Watch Tower, Market
  // and Town Center rows were missing here (the build PANEL
  // gates those three — the ghost did not), as were the tower
  // line's upgrade forms (Guard Tower / Keep, reached by
  // research and never panel-placed today; the mirror now
  // matches the sim if one is ever armed).
  const ownDone = buildings.filter((b) => b.owner === localOwner && b.complete);
  if (kind === 1 && !ownDone.some((b) => b.kind === 4)) return false;
  if ((kind === 6 || kind === 7 || kind === 8) && myAge() < 1) return false;
  if (kind === 10 && myAge() < 1) return false; // Watch Tower is Feudal (BLD-18)
  if (kind === 12 && myAge() < 1) return false; // Market is Feudal (BLD-19)
  if (kind === 12 && !ownDone.some((b) => b.kind === 4)) return false; // Market needs a completed Mill (BLD-19)
  if (kind === 13 && myAge() < 2) return false; // Town Center is Castle Age (Castle P1)
  if (kind === 14 && myAge() < 1) return false; // Stone Wall is Feudal (BLD-20)
  if (kind === 15 && myAge() < 2) return false; // Castle is Castle Age (Castle P3a)
  if (kind === 16 && myAge() < 2) return false; // University is Castle Age (Castle P3c)
  // Siege Workshop is Castle Age AND needs a completed
  // Blacksmith standing (Castle P4a, BLD-15's chain).
  if (kind === 17 && (myAge() < 2 || !ownDone.some((b) => b.kind === 8))) return false;
  if (kind === 20 && myAge() < 2) return false; // Monastery is Castle Age (Castle P5a); no prerequisite building
  if (kind === 22 && myAge() < 3) return false; // Wonder is Imperial Age (VIC-02); no prerequisite building
  if (kind === 25 && myAge() < 2) return false; // Guard Tower is Castle Age (BLD-18)
  if (kind === 26 && myAge() < 3) return false; // Keep is Imperial Age (BLD-18)
  if ((kind === 6 || kind === 7) && !ownDone.some((b) => b.kind === 2)) return false;
  // Any standing building's footprint (square range overlap).
  for (const b of buildings) {
    const bs = b.size || kindSize(b.kind);
    if (cx < b.cellX + bs && b.cellX < cx + size &&
        cy < b.cellY + bs && b.cellY < cy + size) return false;
    // A standing GATE reserves its whole 4×1 span, not just the
    // anchor cell the square range above reads (its size is 1):
    // in the sim the span is reserved by the blocking grid's
    // dynamic layer — but only while the gate stands CLOSED;
    // an open gate writes no dynamic block, and a wall segment
    // may be founded on its span cells (wallghost fix,
    // 2026-11-19: the ghost painted closed-gate span cells
    // green and the sim silently skipped those segments).
    if (isGateKind(b.kind)) {
      const gi = gateInfo().get(b.id);
      if (!gi || !gi.open) {
        const span = gateSpanCells(b.cellX, b.cellY, gi ? gi.alongX : true);
        for (const [gx, gy] of span) {
          if (gx >= cx && gx < cx + size && gy >= cy && gy < cy + size) return false;
        }
      }
    }
  }
  const cells = [];
  for (let dx = 0; dx < size; dx++) {
    for (let dy = 0; dy < size; dy++) cells.push([cx + dx, cy + dy]);
  }
  // MAP-07: a footprint may not straddle a cliff border — the
  // sim tests every border BETWEEN footprint cells against the
  // height layer (a step of CLIFF_STEP = 3 or more), and the
  // mirror never read HEIGHTS at all, so a House or Barracks
  // spanning a cliff face painted green while the sim refused
  // the whole footprint (ghostaudit fix, 2026-11-19). A 1x1
  // footprint has no internal border and can never fire this,
  // exactly as in the sim. HEIGHTS is guarded the way the other
  // layers are: a staged harness without the layer skips the
  // check rather than throwing.
  const CLIFF_STEP = 3;
  if (typeof HEIGHTS !== 'undefined' && HEIGHTS) {
    const cellSet = new Set(cells.map(([x, y]) => y * GW + x));
    for (const [x, y] of cells) {
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
        if (cellSet.has(ny * GW + nx)
          && Math.abs(HEIGHTS[y * GW + x] - HEIGHTS[ny * GW + nx]) >= CLIFF_STEP) return false;
      }
    }
  }
  // Standing units block placement (the sim's per-cell unit
  // check): any LIVING entity standing on a footprint cell —
  // any owner, Gaia included — refuses the foundation, except
  // the ordering builder itself. Farms are exempt (their
  // farmer stands on the plot by design) and walls are exempt
  // (BLD-20), exactly as in the sim. The mirror never ran this
  // check for the square kinds, so a House ghost painted green
  // over a standing villager or sheep while the sim refused
  // (ghostaudit fix, 2026-11-19). The exemption here follows
  // mirrorTrapValid's precedent — the whole current selection
  // is exempt, because mirrorValid receives only the anchor
  // cell, not the raw click point attemptPlace uses to name
  // the ONE exempt builder (the nearest selected villager);
  // the multi-selected sub-case stays divergent and is pinned
  // as a KNOWN RESIDUAL in ghostaudit.test.mjs.
  const unitCells = new Set();
  if (kind !== 1 && !isWallKind(kind)) {
    const st = entityState();
    const sel = selectedUnits();
    for (let id = 0; id < st.count; id++) {
      if (sel.includes(id)) continue; // the ordering side (see above)
      if (st.hp[id * 2] < 1) continue; // dead (the sim's hp < 1 rule)
      if (st.garrisoned && st.garrisoned[id]) continue; // out of the field
      const uc = worldToCell(st.pos[id * 2], st.pos[id * 2 + 1]);
      unitCells.add(uc[1] * GW + uc[0]);
    }
  }
  // Every Town Center's reserved 4×4 is off-limits (M5: both
  // players'; BLD-16) — the sim reserves the TC's whole footprint
  // (its cell −1..+2 on each axis), not just its anchor cell.
  // The mirror used to block only the anchor cell, so the wall
  // ghost previewed green over 15 cells the sim then silently
  // skipped (BLD-20: the ghost IS the wall — mirror the reserve
  // exactly).
  const tcReserved = tcReservedCells();
  const nodes = nodeList();
  for (const [x, y] of cells) {
    // Unexplored ground refuses placement (BLD-01, the sim's
    // per-cell explored check): a foundation may only stand on
    // ground the placing player has explored at some point —
    // explored-but-fogged (1) stays legal, the black (0) does
    // not. The mirror never consulted the fog layer, so the
    // wall-drag ghost painted segments green over the black
    // and previewed their cost, while the sim skipped those
    // segments silently and charged nothing for them — the
    // "discontinuous walls / preview cost mismatch" reading
    // (wallghost fix, 2026-11-19). FOG is the local player's
    // grid as rendered (myFog, refreshed every draw).
    if (FOG && FOG[y * GW + x] < 1) return false; // unexplored (BLD-01)
    // Water-side terrain refuses a Normal footprint: deep
    // water is already in OBST, but shallows are not (land
    // units wade them, so they are not obstacles) — the sim
    // refuses shallows separately for every Normal kind
    // (validate_build's is_shallows check), and the mirror
    // never read TERRAIN at all (wallghost fix).
    // MAP03-B: a Normal footprint stands only on a Full build
    // class terrain (land/dirt/sand/snow/mangrove shallows) —
    // plus the WallsDocks exception: a WALL kind also stands
    // on beach, as the sim's validate_build admits it.
    if (TERRAIN && !TERRAIN_BUILDABLE.has(TERRAIN[y * GW + x])
      && !(isWallKind(kind) && TERRAIN[y * GW + x] === TERRAIN_BEACH)) return false;
    if (OBST[y * GW + x]) return false; // static wall
    if (tcReserved.has(y * GW + x)) return false; // a Town Center's reserve
    if (unitCells.has(y * GW + x)) return false; // a living unit standing on the cell
    for (const n of nodes) { // a live node on this cell
      if (n.amount <= 0) continue;
      const nc = worldToCell(n.x, n.y);
      if (nc[0] === x && nc[1] === y) return false;
    }
  }
  if (myStock()[1] < BUILD_COST[kind]) return false;
  if (myStock()[3] < BUILD_COST_STONE[kind]) return false;
  if (myStock()[2] < BUILD_COST_GOLD[kind]) return false;
  return true;
}

// --- Click markers (INF-09) --------------------------------------
// Transient order-confirmation markers for GROUND orders only;
// see play/clickmarker.js for the DE evidence and the mapping.
// Spawned by the order paths below (main view + minimap share
// smartOrderAt, so both are covered by construction).
const clickMarkers = new ClickMarkers();

// --- Combat & movement FX (G4) -----------------------------------
// Impact flashes at projectile arrivals + dust under moving
// cavalry; see play/fx.js. Presentation only, gated at the draw
// sites on Q.groundDetail (LOW sheds both).
const impactFlashes = new ImpactFlashes();
const moveDust = new MoveDust();

// --- Carry indicator (client-side heuristic) --------------------------
// The gather presentation (at-node facing, hit feedback) and the
// drop-off button infer work from positions: a villager seen at a
// node is marked with that node's kind; once it leaves the node's
// vicinity it is shown carrying that kind until it reaches the
// Town Center (deposit). This matches the sim's semantics — a
// Move override keeps the carry, only deposit clears it. The
// VISIBLE LOAD itself no longer uses this guesswork — it follows
// the sim's true carry (see carryResOf below).
const AT_NODE_R2 = 2.6 * 2.6;
// Trees take a wider gate (forest-feedback fix, 2026-10-24):
// the sim's woodcutter stands AT the trunk — 2.5 units out
// orthogonally, ≈3.33 at a diagonal corner (the stand-point
// geometry in sim econ/lib), and his gather flip can certify
// up to the stand + his order's 0.5 arrival radius (≈3.83 at a
// diagonal) — beyond the 2.6 every other node uses, so a
// chopper never registered as "at" his tree: no gather pose,
// no wobble, no wood chips, no chop sound (the regression
// Claudio caught live: "uma vez eu vi funcionando uma árvore
// tremendo quando está cortando, mas já não tem mais"). 3.9
// covers the diagonal flip bound plus settling drift; the
// sticky gate below then HOLDS the tree out to 4.8 while he
// keeps working it (a crewmate's separation shove at a shared
// tree must not flicker the feedback off).
const AT_TREE_R2 = 3.9 * 3.9;
const AT_TREE_STICK_R2 = 4.8 * 4.8;
const DEPOSIT_R2 = 3.6 * 3.6;
const lastNodeKind = new Map();
const carryKind = new Map();
const atNodeNow = new Set(); // villagers currently within gather range of a node
// The nearest node per villager (forest readability pass): the
// gather presentation faces THIS node and lands its hit feedback
// on it — position-keyed tree state lives with the tree renderer.
const atNodeTarget = new Map(); // villager idx -> {id, x, y, kind}

// --- Visible carry (the sim's own word) -------------------------------
// What a villager is SEEN hauling — the cargo sheet over its head
// and the kind dot above it — follows the sim's true carry via
// the WASM ABI's entity_carry (per-entity ResourceKind index,
// 255 = hands empty; cached per sim tick + sim instance). The
// prop therefore appears the tick the carry fills and vanishes
// the tick the deposit lands, at camps as well as the TC — the
// heuristic's TC-only clearing could never promise that, and a
// villager merely passing a node never "picks up" a load here.
// Resource index (econ.rs ResourceKind::index): 0 Food, 1 Wood,
// 2 Gold, 3 Stone; the dot reuses CARRY_COLORS' node-kind slots
// (food wears the berry pink, exactly as the dot always did).
const CARRY_RES_OF_TAG = ['food', 'wood', 'gold', 'stone'];
const CARRY_DOT_KIND = { food: 1, wood: 0, gold: 2, stone: 3 };
let carryCacheSim = null;
let carryCacheTick = -1;
const trueCarryRes = new Map(); // entity idx -> 'wood'|'food'|'gold'|'stone'
function carryResOf(i) {
  if (!sim || typeof sim.entity_carry !== 'function') return null;
  const t = sim.tick_count();
  if (sim !== carryCacheSim || t !== carryCacheTick) {
    carryCacheSim = sim;
    carryCacheTick = t;
    trueCarryRes.clear();
    const tags = sim.entity_carry();
    for (let j = 0; j < tags.length; j++) {
      if (tags[j] !== 255) trueCarryRes.set(j, CARRY_RES_OF_TAG[tags[j]]);
    }
  }
  return trueCarryRes.get(i) ?? null;
}

// --- Trade state (the sim's own word, Package D) -------------------
// A Trade Cart's visible load follows the sim's route state via
// the WASM ABI's entity_trade (0 = not trading, 1 = travelling
// empty, 2 = loaded with gold), cached per sim tick + instance
// exactly like the carry sheet above: the gold sacks appear the
// tick the cart loads at the foreign depot and vanish the tick
// the credit lands at home.
let tradeCacheSim = null;
let tradeCacheTick = -1;
const trueTradeState = new Map(); // entity idx -> 1 | 2
function tradeStateOf(i) {
  if (!sim || typeof sim.entity_trade !== 'function') return 0;
  const t = sim.tick_count();
  if (sim !== tradeCacheSim || t !== tradeCacheTick) {
    tradeCacheSim = sim;
    tradeCacheTick = t;
    trueTradeState.clear();
    const tags = sim.entity_trade();
    for (let j = 0; j < tags.length; j++) {
      if (tags[j] !== 0) trueTradeState.set(j, tags[j]);
    }
  }
  return trueTradeState.get(i) ?? 0;
}

// --- Relic state (the sim's own word, Castle P5d) -------------
// A relic's lifecycle (MNK-09) rides the WASM ABI's relic_states
// side channel — flat [id, state, holder] triples (0 ground,
// 1 carried by the holder monk, 2 garrisoned in the holder
// Monastery) — cached per sim tick + instance exactly like the
// trade sheet above: the draw pass reads it to hide garrisoned
// relics and to prop carried ones over their monks' heads, the
// selection panel and the Monastery panel read the counts, and
// the right-click path finds the relic a retrieve order names.
let relicCacheSim = null;
let relicCacheTick = -1;
const relicById = new Map(); // relic id -> { state, holder }
const relicByCarrier = new Map(); // monk id -> relic id
function refreshRelicCache() {
  if (!sim || typeof sim.relic_states !== 'function') return;
  const t = sim.tick_count();
  if (sim === relicCacheSim && t === relicCacheTick) return;
  relicCacheSim = sim;
  relicCacheTick = t;
  relicById.clear();
  relicByCarrier.clear();
  const flat = sim.relic_states();
  for (let j = 0; j + 2 < flat.length; j += 3) {
    const id = flat[j];
    const state = flat[j + 1];
    const holder = flat[j + 2];
    relicById.set(id, { state, holder });
    if (state === 1) relicByCarrier.set(holder, id);
  }
}
function relicStateOf(id) {
  refreshRelicCache();
  return relicById.get(id) ?? null;
}
function carriedRelicOf(monkId) {
  refreshRelicCache();
  return relicByCarrier.get(monkId) ?? null;
}
function firstGarrisonedRelic(buildingId) {
  refreshRelicCache();
  for (const [id, r] of relicById) {
    if (r.state === 2 && r.holder === buildingId) return id;
  }
  return null;
}

function updateCarry(nodes, tcPos, pos, kinds, hp) {
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] !== 0) continue; // villagers only — animals/military carry nothing
    if (hp && hp[i * 2] < 1) { // the dead drop out of the heuristic
      carryKind.delete(i);
      lastNodeKind.delete(i);
      atNodeNow.delete(i);
      atNodeTarget.delete(i);
      continue;
    }
    const wx = pos[i * 2];
    const wy = pos[i * 2 + 1];
    let atKind = null;
    let atNode = null;
    let atD2 = Infinity;
    for (const n of nodes) {
      if (n.amount <= 0) continue;
      const dx = n.x - wx;
      const dy = n.y - wy;
      const d2 = dx * dx + dy * dy;
      const r2 = n.kind === 0 ? AT_TREE_R2 : AT_NODE_R2;
      if (d2 <= r2 && d2 < atD2) {
        atD2 = d2;
        atKind = n.kind;
        atNode = n;
      }
    }
    if (atNode === null) {
      // Sticky trunk (see AT_TREE_R2): a cutter who was at a
      // tree last frame keeps it while he is still beside it.
      const prev = atNodeTarget.get(i);
      if (prev && prev.kind === 0) {
        const n = nodes.find((m) => m.id === prev.id);
        if (n && n.amount > 0) {
          const dx = n.x - wx;
          const dy = n.y - wy;
          if (dx * dx + dy * dy <= AT_TREE_STICK_R2) {
            atKind = 0;
            atNode = n;
          }
        }
      }
    }
    if (atKind !== null) {
      atNodeNow.add(i);
      atNodeTarget.set(i, { id: atNode.id, x: atNode.x, y: atNode.y, kind: atNode.kind });
    } else {
      atNodeNow.delete(i);
      atNodeTarget.delete(i);
    }
    if (atKind !== null) {
      lastNodeKind.set(i, atKind);
    } else if (lastNodeKind.has(i) && !carryKind.has(i)) {
      carryKind.set(i, lastNodeKind.get(i)); // left the node with a load
    }
    if (tcPos) {
      const dx = tcPos[0] - wx;
      const dy = tcPos[1] - wy;
      if (dx * dx + dy * dy <= DEPOSIT_R2) {
        carryKind.delete(i);
        lastNodeKind.delete(i);
      }
    }
  }
}

// --- Input: pan / zoom -------------------------------------------------
const keys = new Set();
addEventListener('keydown', (e) => {
  // P2P chat owns the keyboard while its input is open: typed
  // letters must not pan the camera or fire hotkeys. The input
  // element's own listener handles Enter/Escape (and stops
  // propagation); this guard covers every other key.
  if (chatInputOpen()) return;
  // Form controls own their arrow keys: a focused <input
  // type="range"> (the pause menu's volume slider) steps natively
  // with the arrows, a <select> changes its choice, a text field
  // moves its caret. The blanket preventDefault below killed all
  // of that (bot-loop defect, live-confirmed in proofs #240/#241:
  // the volume slider's arrows did nothing even with explicit
  // focus — only dragging changed the value). Arrow keys aimed at
  // a form control therefore return here, untouched; game keys
  // resume the moment focus leaves the control. Guarded by
  // capability, like handleGameKey (the headless harness loads
  // this file without a full DOM).
  if (e.code.startsWith('Arrow')
    && e.target && typeof e.target.closest === 'function'
    && e.target.closest('input, textarea, select, [contenteditable="true"]')) {
    return;
  }
  if (e.code.startsWith('Arrow')) e.preventDefault();
  // Enter opens the chat input — online matches only, and
  // never while typing in another field (lobby name, password,
  // search). DE's chat key, with DE's scope: the match peer.
  if (e.code === 'Enter' && playing && net && net.session && chatLink) {
    const a = document.activeElement;
    const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
    if (!typing) {
      e.preventDefault();
      openChatInput();
      return;
    }
  }
  if (e.code === 'Escape') {
    // Escape NEVER shows the pause menu (Claudio, 2026-10-23):
    // the Menu button is the only way in — and back out. Do not
    // re-add a pause branch here.
    // Esc stack (Claudio, 2026-10-26 design; approved for
    // automatic execution 2026-10-27): one press does exactly one
    // step, in this order —
    //   1. cancel an armed placement / targeting state,
    //   2. close a transient panel or the chat input,
    //   3. deselect.
    // In fullscreen the Keyboard Lock API (see lockEscapeKey)
    // hands Esc to the game so this stack runs there too;
    // leaving fullscreen is then by holding Esc ~2 s (Chrome
    // warns) or by the fullscreen button. In a window the same
    // stack runs. Where the API does not exist the browser may
    // still take Esc for fullscreen/pointer-lock exit — the
    // stack above is unchanged and no error is raised.
    if (flareArm) {
      setFlareArm(false); // Teams T3b: Esc disarms an armed flare
    } else if (placement) {
      placement = null;
      wallAnchor = null;
      wallAnchorPending = false; // walldrag fix: Esc drops a pending wall anchor too
    } else if (repairArm) {
      repairArm = false;
    } else if (healArm) {
      healArm = false; // Castle P5a: Esc disarms Heal targeting
      convertArm = false; // Castle P5b: Esc disarms Convert targeting
    } else if (orderArm) {
      orderArm = null; // CMB-10/11: Esc disarms order targeting
    } else if (buildPage) {
      buildPage = null; // M13: Esc backs out of an armed build page
    } else if (chatInputOpen()) {
      closeChatInput();
    } else if (helpOverlay.style.display !== 'none') {
      helpOverlay.style.display = 'none';
      syncCaptureOverlay(); // the pill returns with the help overlay closed
    } else if (diploOverlay && diploOverlay.style.display !== 'none') {
      setDiplo(false); // live panels are step-2 transient panels too
    } else if (scoreOverlay && scoreOverlay.style.display !== 'none') {
      setScore(false);
    } else if (techtreeOverlay && techtreeOverlay.style.display !== 'none') {
      setTechTree(false);
    } else if (selection.size || selectedBuilding || selectedAnimal != null) {
      occDeselect('esc'); // FIX #18 (occorder21)
      selectUnits(new Set()); // deselect units / building / animal
    }
    return;
  }
  // M4 game hotkeys (control groups, idle keys, go-to TC): consumed
  // keys never reach the pan-key set below.
  if (playing && sim && handleGameKey(e)) return;
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));

// --- M4 hotkeys ---------------------------------------------------------
// Control groups (SEL-07), idle keys (SEL-08/09), go-to Town Center
// (SEL-10). Returns true when the key was consumed. Everything here
// is client-side selection/camera work on top of the sim's queries —
// the only sim writes are the orders the player then issues.

/// Center the camera on a world point (keeps the current zoom).
function centerOn(wx, wy) {
  const [ox, oy] = centerCamera(wx, wy, camS, canvas.width, canvas.height);
  camOx = ox;
  camOy = oy;
}

/// Group n's members that are still ours and alive (the sim is the
/// truth; group membership is just remembered ids).
function liveGroupMembers(n) {
  const st = entityState();
  return controlGroups.recall(n, (id) => id < st.count && isOwnUnit(st, id));
}

/// The idle key (SEL-08/09): select + center the NEXT idle unit of
/// the kind ('villager' | 'military'), cycling; with `selectAll`,
/// select every idle one instead (the Shift variant). Shared by the
/// '.' / ',' keys and the top-bar idle indicators.
function cycleIdle(kind, selectAll) {
  const ids = kind === 'villager' ? [...myIdleVillagers()] : [...myIdleMilitary()];
  if (!ids.length) {
    flash(kind === 'villager' ? t('flash.noIdleVil') : t('flash.noIdleMil'));
    return;
  }
  if (selectAll) {
    selectUnits(new Set(ids));
    playSelectAck();
    return;
  }
  const id = nextInCycle(ids, kind === 'villager' ? idleCycleVil : idleCycleMil);
  if (kind === 'villager') idleCycleVil = id;
  else idleCycleMil = id;
  selectUnits(new Set([id]));
  const pos = sim.positions();
  centerOn(pos[id * 2], pos[id * 2 + 1]);
  playSelectAck();
}

function handleGameKey(e) {
  // Typing or picking in a form control is never a game key
  // (the pause menu's locale select, the end-card textarea).
  // (Guarded by capability, not DOM constructors: the headless
  // smoke harness loads this file without a full DOM.)
  if (e.target && typeof e.target.closest === 'function'
    && e.target.closest('input, textarea, select, [contenteditable="true"]')) {
    return false;
  }
  // Control groups (SEL-07, wiki Hotkey page — the full DE
  // form): Ctrl+<Number> assigns groups 1–10 (Digit0 is group
  // 10), Ctrl+Alt+<Number> assigns 11–20; <Number> alone (or
  // with Alt for 11–20) selects, a double-tap centers;
  // Shift+<Number> APPENDS the selection to the group;
  // Ctrl+Shift+<Number> selects the group and snaps the view.
  const digit = /^Digit([0-9])$/.exec(e.code);
  if (digit) {
    const base = Number(digit[1]) || 10; // Digit0 → group 10
    const n = base + (e.altKey ? 10 : 0); // the Alt layer: 11–20
    e.preventDefault();
    if (e.repeat) return true;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
      const members = liveGroupMembers(n);
      if (members.length) {
        selectUnits(new Set(members));
        const pos = sim.positions();
        let sx = 0;
        let sy = 0;
        for (const id of members) {
          sx += pos[id * 2];
          sy += pos[id * 2 + 1];
        }
        centerOn(sx / members.length, sy / members.length);
        playSelectAck();
      }
      return true;
    }
    if (e.ctrlKey || e.metaKey) {
      const sel = selectedUnits();
      if (sel.length) controlGroups.assign(n, sel);
      return true;
    }
    if (e.shiftKey) {
      // Append the SELECTION to the group (SEL-07's corrected
      // reading — the group grows; the selection is unchanged).
      const sel = selectedUnits();
      if (sel.length) {
        controlGroups.addToGroup(n, sel);
        playSelectAck();
      }
      return true;
    }
    const members = liveGroupMembers(n);
    if (!members.length) return true;
    selectUnits(new Set(members));
    playSelectAck();
    if (groupTaps.tap(n, performance.now()) === 'center') {
      const pos = sim.positions();
      let sx = 0;
      let sy = 0;
      for (const id of members) {
        sx += pos[id * 2];
        sy += pos[id * 2 + 1];
      }
      centerOn(sx / members.length, sy / members.length);
    }
    return true;
  }
  switch (e.code) {
    case 'Period': // '.' — next idle villager (SEL-08)
      e.preventDefault();
      if (!e.repeat) cycleIdle('villager', e.shiftKey);
      return true;
    case 'Comma': // ',' — next idle military unit (SEL-09)
      e.preventDefault();
      if (!e.repeat) cycleIdle('military', e.shiftKey);
      return true;
    case 'KeyH': { // 'H' — go to the Town Center (SEL-10)
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      e.preventDefault();
      if (e.repeat) return true;
      const tc = ownTcIndex();
      if (tc >= 0) {
        selectBuilding({ type: 'tc', id: tc, owner: localOwner });
        const pos = sim.positions();
        centerOn(pos[tc * 2], pos[tc * 2 + 1]);
        playSelectAck();
      }
      return true;
    }
    case 'Delete': { // SEL-14 (wiki Hotkey page): Delete = one
      // selected unit (or the selected own building);
      // Shift+Delete = all selected units.
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      e.preventDefault();
      if (e.repeat) return true;
      if (selectedBuilding && selectedBuilding.owner === localOwner) {
        deleteSelectedBuilding();
      } else {
        deleteSelectedUnits(e.shiftKey);
      }
      return true;
    }
    case 'Space': { // SEL-10: center the view on the selection
      // (the classic binding the wiki's Hotkey page lists).
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.target && e.target.tagName === 'BUTTON') return false;
      e.preventDefault();
      if (e.repeat) return true;
      const ids = selectedUnits();
      const pos = sim.positions();
      if (ids.length) {
        let sx = 0;
        let sy = 0;
        for (const id of ids) {
          sx += pos[id * 2];
          sy += pos[id * 2 + 1];
        }
        centerOn(sx / ids.length, sy / ids.length);
        playSelectAck();
      } else if (selectedBuilding) {
        if (selectedBuilding.type === 'tc') {
          const tc = selectedBuilding.id;
          centerOn(pos[tc * 2], pos[tc * 2 + 1]);
          playSelectAck();
        } else {
          const bk = buildingList().find((b) => b.id === selectedBuilding.id);
          if (bk) {
            centerOn(bk.x, bk.y);
            playSelectAck();
          }
        }
      }
      return true;
    }
    case 'Backspace': // SEL-10 / INF-01: jump to the most
    case 'Home': {    // recent attack alert's location. The
      // sources name both keys (GAP: Backspace; the wiki's
      // Return-of-Rome table: Home), so both are bound to the
      // same jump — neither reading is left unbound.
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      e.preventDefault();
      if (!e.repeat && lastAttackAlert) {
        centerOn(lastAttackAlert.x, lastAttackAlert.y);
        playSelectAck();
      }
      return true;
    }
    default:
      return handleHotkey(e); // M13: the classic grid (below)
  }
}

// --- M13 hotkeys ----------------------------------------------------------
// The classic grid (play/hotkeys.js holds the tables and the pure
// resolution; this layer owns the gates and the doing). A resolved
// key runs the SAME code a panel click runs (runCommandButton) or
// the same order path a right-click runs — never a parallel one.

/// The renderCommands() context for the current selection,
/// computed the same way the panel computes it.
function panelContext() {
  const sel = selectedUnits();
  if (sel.length) {
    const st = entityState();
    return sel.some((id) => st.kinds[id] === 0) ? 'build' : 'units';
  }
  if (!selectedBuilding || selectedBuilding.owner === foeOwner()) {
    return selectedBuilding ? 'foe' : 'none';
  }
  if (selectedBuilding.type === 'tc') return 'tc';
  const bk = buildingList().find((b) => b.id === selectedBuilding.id);
  return (bk && { 2: 'barracks', 3: 'lumbercamp', 4: 'mill', 5: 'miningcamp', 6: 'range', 7: 'stable', 8: 'blacksmith', 10: 'tower', 11: 'outpost', 15: 'castle', 17: 'siegeworkshop', 25: 'tower', 26: 'tower' }[bk.kind]) || 'none';
}

/// AutoExplore toggle (SEL-17): flips the mode on the LOCAL
/// player's Scout Cavalry in the current selection — ANY scout,
/// starting or trained (current DE, update 111772; Claudio's
/// 2026-10-20 ruling). The sim is the eligibility truth (living
/// Scout Cavalry owned by a player); the client mirrors it per
/// entity through `entity_can_auto_explore`, and reads the
/// on/off state from the sim's flag array. With several scouts
/// selected the toggle is uniform: if any selected scout is off,
/// all turn on; if all are on, all turn off — each scout still
/// explores independently in the sim. Shared by the
/// command-panel button and the G key, so both run the very same
/// order. Returns whether any order was issued.
function toggleAutoExplore() {
  const flags = sim.entity_auto_explore();
  const scouts = selectedUnits().filter((id) => sim.entity_can_auto_explore(id));
  if (!scouts.length) return false;
  const on = !scouts.every((id) => flags[id] === 1);
  let issued = false;
  for (const id of scouts) {
    if ((flags[id] === 1) !== on && issue({ t: 'auto_explore', e: id, on })) {
      issued = true;
    }
  }
  if (!issued) return false;
  playAck('cavalry', 'order');
  return true;
}

/// SEL-14 Stop (wiki Hotkey page): halt every selected unit
/// where it stands — the sim clears its orders and task; a
/// villager keeps its carry.
function stopSelectedUnits() {
  let any = false;
  for (const id of selectedUnits()) {
    if (issue({ t: 'stop', e: id })) any = true;
  }
  if (any) playAudioCue('click');
  return any;
}

/// SEL-14 Delete (wiki Hotkey page): Delete destroys ONE
/// selected unit; Shift+Delete (and the panel button) destroys
/// ALL selected. The sim kills through its ordinary death
/// path, so population frees and animals leave carcasses.
function deleteSelectedUnits(all) {
  const ids = selectedUnits();
  if (!ids.length) return false;
  const targets = all ? ids : [ids[0]];
  let any = false;
  for (const id of targets) {
    if (issue({ t: 'delete', e: id })) any = true;
  }
  if (any) {
    selectUnits(new Set(ids.filter((id) => !targets.includes(id))));
    playAudioCue('click');
  }
  return any;
}

/// SEL-14 + BLD-02: delete the selected own building — a
/// foundation refunds its full cost in the sim; a completed
/// building refunds nothing.
function deleteSelectedBuilding() {
  if (!selectedBuilding || selectedBuilding.owner !== localOwner) return false;
  const ok = selectedBuilding.type === 'tc'
    ? issue({ t: 'delete', e: selectedBuilding.id })
    : issue({ t: 'deleteb', b: selectedBuilding.id });
  if (ok) {
    selectBuilding(null);
    playAudioCue('click');
  }
  return ok;
}

/// Force drop-off for the selection (DE's villager A; the M6
/// ForceDeposit order, exactly as the right-click drop-off path
/// issues it — the carry heuristic decides who is loaded, the
/// sim re-validates each order itself).
function forceDropOffSelected() {
  const st = entityState();
  let any = false;
  for (const id of selectedUnits()) {
    if (st.kinds[id] === 0 && carryKind.has(id) && issue({ t: 'force_dep', e: id })) any = true;
  }
  if (!any) flash(t('flash.noLoadedVil'));
  else playAck('villager', 'order');
}

/// Go-to (Ctrl+letter): cycle our completed buildings of a kind,
/// selecting and centering each in turn; with `selectAll`, take
/// the whole type at once (no centering unless there is one).
function goToBuildingKind(kind, selectAll) {
  const list = buildingList().filter(
    (b) => b.owner === localOwner && b.kind === kind && b.complete);
  if (!list.length) {
    flash(t('flash.noBuildingYet', { name: BUILD_NAME[kind] }));
    return;
  }
  if (selectAll && list.length > 1) {
    selectBuilding({ type: 'building', id: list[0].id, kind, owner: localOwner });
    buildingGroup = list.map((b) => b.id);
    playSelectAck();
    return;
  }
  const id = nextInCycle(list.map((b) => b.id), gotoCycleMem[kind] ?? -1);
  gotoCycleMem[kind] = id;
  const b = list.find((x) => x.id === id);
  selectBuilding({ type: 'building', id: b.id, kind: b.kind, owner: b.owner });
  centerOn(b.x, b.y);
  playSelectAck();
}

function handleHotkey(e) {
  if (e.altKey) return false; // the Alt layer is not ours
  // Never while typing: the lobby search, the room password, any
  // text field owns its letters outright.
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
    || t.tagName === 'SELECT' || t.isContentEditable)) return false;
  // Never over a modal state: the pause menu, the guide, a
  // finished match, a replay. (The M4 keys above keep their
  // older, wider gate — selection keys are harmless there.)
  if (paused || matchEnded || playback) return false;
  if (helpOverlay.style.display !== 'none') return false;
  const ctx = panelContext();
  const act = resolveHotkey({
    context: ctx, page: buildPage, code: e.code,
    ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey,
    // The ids actually on the panel: the one cell two ids
    // share (the TC's Wheelbarrow/Hand Cart rung) resolves to
    // the rung the panel shows.
    rendered: [...cmdGrid.children].map((b) => b.id),
  });
  if (!act) {
    // SEL-17: G toggles AutoExplore — but ONLY in the units
    // context (a military selection: the scout's panel lives
    // there), only unmodified, and only after every existing
    // binding had its say: the build pages' G alias (Mining Camp,
    // on the armed villager eco page) resolves above and keeps
    // the key, and Ctrl+G (go-to Mining Camp) resolves to its
    // goto action above too. Anywhere else G stays unbound — no
    // invented global behaviour.
    if (e.code === 'KeyG' && !e.ctrlKey && !e.metaKey && !e.altKey
        && ctx === 'units') {
      e.preventDefault();
      if (!e.repeat) {
        toggleAutoExplore();
        renderCommands();
      }
      return true;
    }
    // CMB-10: R is DE's dedicated attack-move key (wiki Hotkey
    // page) — the same fall-through discipline as G above: only
    // in the units context, only unmodified, only after every
    // grid binding had its say (no grid slot claims R). It arms
    // the very targeting the panel button arms.
    if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey
        && ctx === 'units') {
      e.preventDefault();
      if (!e.repeat) {
        runCommandButton('attack-move');
        renderCommands();
      }
      return true;
    }
    return false;
  }
  e.preventDefault();
  if (e.repeat) return true; // a held key is one press, as in DE
  switch (act.type) {
    case 'arm':
      buildPage = act.page;
      repairArm = false;
      healArm = false;
      renderCommands();
      playAudioCue('click');
      return true;
    case 'button': {
      const btn = [...cmdGrid.children].find((b) => b.id === act.id);
      // A gated building's button stands disabled in the panel;
      // the key is still consumed (it must not leak into camera
      // panning) but does nothing, like the button itself.
      if (btn && !btn.disabled) {
        // Gap 4: Shift held on a train hotkey queues five, like
        // a Shift+click (resolveHotkey already consumed the key;
        // the modifier only scales the train repeat).
        runCommandButton(act.id, e.shiftKey ? SHIFT_TRAIN_COUNT : 1);
        renderCommands();
      }
      return true;
    }
    case 'drop-off':
      forceDropOffSelected();
      return true;
    case 'goto':
      goToBuildingKind(act.kind, act.all);
      return true;
    default:
      return false;
  }
}

/// The camera-pan gate, shared by the pan keys and edge
/// scrolling (bot-loop applykeys, 2026-11-20): the view rests
/// while the game is paused or ended, during replay playback,
/// outside a match (the lobby, room, loading and end card all
/// sit outside body.in-match), and while the help overlay or
/// the pause menu is visible. Extracted from applyEdgeScroll,
/// whose gate this always was — applyKeys panned ungated, so
/// held WASD/arrow keys drifted the camera behind the pause
/// menu while edge scrolling correctly rested.
function cameraPanGated() {
  if (paused || matchEnded || playback) return true;
  if (!document.body || !document.body.classList.contains('in-match')) return true;
  if (helpOverlay.style.display !== 'none' || pauseMenu.style.display !== 'none') return true;
  return false;
}

function applyKeys(now) {
  const P = 14; // screen px per frame while a pan key is held
  if (!cameraPanGated()) {
    if (keys.has('KeyA') || keys.has('ArrowLeft')) camOx += P;
    if (keys.has('KeyD') || keys.has('ArrowRight')) camOx -= P;
    if (keys.has('KeyW') || keys.has('ArrowUp')) camOy += P;
    if (keys.has('KeyS') || keys.has('ArrowDown')) camOy -= P;
  }
  applyEdgeScroll(now);
}

// --- M13: edge scrolling --------------------------------------------------
// The reference game's camera: rest the pointer against a screen
// edge and the view pans that way, corners diagonally. It shares
// the pan keys' speed (14 canvas px per 60 Hz frame — screen-
// relative, so the world speed follows the zoom on its own) and
// their place in the frame: every branch that pans by keys pans
// by edges. The position is read in VIEWPORT coordinates: the
// pointer counts at any of the four window edges whether it
// rides over the canvas, the top resource bar or the bottom bar
// (the first build read it canvas-only, and the top bar — whose
// elements sit above the canvas and take its pointer events —
// permanently covered the top band, so the top edge never
// panned; Claudio, 2026-10-19). The remaining gates are the
// view's own: inside the window (leaving it clamps the point
// to the viewport edge while the match is live —
// dropMouseClientPt below — so the pan keeps running unlocked,
// instead of dying after one frame), a live match with no modal
// up — the lobby, room, loading and end card all sit outside
// body.in-match, paused or ended matches.
const EDGE_MARGIN_PX = 6; // CSS px from the viewport edge
const EDGE_PX_PER_FRAME = 14; // the pan keys' P, at 60 Hz
let lastEdgeAt = null;

function applyEdgeScroll(now) {
  if (lastEdgeAt == null) lastEdgeAt = now;
  const dt = Math.min(Math.max(now - lastEdgeAt, 0), 100);
  lastEdgeAt = now;
  if (!mouseClientPt) return;
  if (cameraPanGated()) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!vw || !vh) return;
  const v = edgePan(mouseClientPt.x, mouseClientPt.y, vw, vh, EDGE_MARGIN_PX);
  if (!v.x && !v.y) return;
  const r = canvas.getBoundingClientRect();
  const step = EDGE_PX_PER_FRAME * (dt / (1000 / 60))
    * (r.width ? canvas.width / r.width : 1);
  camOx += v.x * step;
  camOy += v.y * step;
}

// The pointer slipping out of a windowed, unlocked match used
// to null the tracked point (the mouseleave / blur handlers in
// main()), so edge-pan died after exactly one frame's step —
// the last in-window mousemove — and never resumed until the
// pointer came back. While the camera could still pan (a live,
// ungated match), clamp the last point to the viewport edge
// instead: the pan keeps running in the direction the cursor
// left by. Anywhere the pan is gated (paused, ended, replay,
// lobby, a panel up) the point is still dropped — there is
// nothing to pan there.
function dropMouseClientPt() {
  if (mouseClientPt && !cameraPanGated()) {
    mouseClientPt = {
      x: Math.min(Math.max(mouseClientPt.x, 0), (window.innerWidth || 1) - 1),
      y: Math.min(Math.max(mouseClientPt.y, 0), (window.innerHeight || 1) - 1),
    };
    return;
  }
  mouseClientPt = null;
}

// --- Fullscreen + pointer lock (2026-10-19; lock 2026-10-23) ---------------
// The streaming model (Claudio, 2026-10-23, after GeForce NOW):
// entering a match takes the game fullscreen AND captures the
// pointer (pointer lock), so the mouse rides the screen edges —
// the top edge included — without ever slipping out to the
// browser chrome; Alt+Tab and Esc stay the ways out, exactly as
// in a streaming client. Under lock the browser freezes every
// event's clientX/Y at the capture point, so the game keeps a
// VIRTUAL cursor (below) and every coordinate read goes through
// it (evClient, beside eventWorld). The top-bar button and the
// pause-menu entry remain the manual fullscreen toggle.
function isFullscreen() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function syncFullscreenUi() {
  const fs = isFullscreen();
  if (fullscreenBtn) {
    fullscreenBtn.textContent = fs ? '⤢' : '⛶';
    fullscreenBtn.title = fs ? t('top.exitFullscreen') : t('top.fullscreen');
  }
  if (pauseFullscreenBtn) {
    pauseFullscreenBtn.textContent = fs ? t('top.exitFullscreen') : t('top.fullscreen');
  }
  // The exit pill exists ONLY in fullscreen: a labelled ✕ under
  // the top bar, so leaving never depends on finding the toggle
  // in a menu. Its click runs the same toggleFullscreen() exit
  // path as the top-bar button (wired in main()).
  if (fsExitPill) {
    fsExitPill.hidden = !fs;
    fsExitPill.textContent = '✕ ' + t('top.exitFullscreen');
  }
  if (!fs) hideFsHint();
}

// --- Fullscreen hint (once per tab session) ----------------------
// The first time a match start lands the player in fullscreen,
// say so — and say how to leave (the ✕ pill, or hold Esc) — for
// ~6 s. Players who did not know the game had taken the whole
// screen had no visible door out; this is that door's sign.
// Once per TAB session (sessionStorage): a reload in the same
// tab does not nag again, a new tab is a new player moment.
const FS_HINT_KEY = 'skirmish2.fsHintShown';
let fsHintPending = false; // a match start asked for fullscreen
let fsHintTimer = 0;

function fsHintAlreadyShown() {
  try { return !!sessionStorage.getItem(FS_HINT_KEY); } catch { return false; }
}

function markFsHintShown() {
  try { sessionStorage.setItem(FS_HINT_KEY, '1'); } catch { /* private mode: the in-page flag below still applies */ }
  fsHintPending = false;
}

function hideFsHint() {
  if (fsHintTimer) { clearTimeout(fsHintTimer); fsHintTimer = 0; }
  if (fsHintEl) fsHintEl.hidden = true;
}

function showFsHint() {
  if (!fsHintEl) return;
  fsHintEl.textContent = t('fs.hint');
  fsHintEl.hidden = false;
  if (fsHintTimer) clearTimeout(fsHintTimer);
  fsHintTimer = setTimeout(hideFsHint, 6000);
}

// The fullscreen request on its own, shared by the toggle and by
// match start: feature-detected both ways (standard, then the
// webkit prefix), the returned promise handed back so callers can
// chain on its settling. A browser without the API (iOS Safari
// on iPhone) simply has neither method — the game plays windowed,
// exactly as before. NEVER a gate on play.
function requestGameFullscreen() {
  const el = document.documentElement;
  try {
    if (el.requestFullscreen) return el.requestFullscreen();
    if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  } catch { /* a refused request must never break a start */ }
  return undefined;
}

function toggleFullscreen() {
  if (isFullscreen()) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) exit.call(document);
    return;
  }
  const p = requestGameFullscreen();
  if (p && p.catch) p.catch(() => {});
}

// Keyboard Lock for Escape (Claudio, 2026-10-26 design;
// approved 2026-10-27): while fullscreen, lock Escape so a
// short Esc press reaches the game (the Esc stack in the
// keydown handler) instead of exiting fullscreen. Leaving
// fullscreen is then by holding Esc ~2 s — Chrome shows its
// own warning for that — or by the fullscreen button.
// SEL-10 (sk-15 §(e), approved by Claudio 2026-11-16): the
// SAME lock also takes KeyL, so Ctrl+L / Ctrl+Shift+L (the
// DE go-to for the Stable) reach the page in fullscreen
// instead of focusing the browser's address bar. CRITICAL:
// each lock() call REPLACES the locked set — both keys must
// stay in this one array; a separate lock(['KeyL']) call
// would silently unlock Escape.
// Feature-detected: browsers without navigator.keyboard
// (Safari/Firefox today) keep the previous behaviour exactly,
// and a refused lock must never break fullscreen or play.
function lockEscapeKey() {
  try {
    const kb = typeof navigator !== 'undefined' ? navigator.keyboard : null;
    if (kb && typeof kb.lock === 'function') {
      const p = kb.lock(['Escape', 'KeyL']);
      if (p && p.catch) p.catch(() => {});
    }
  } catch { /* no Keyboard Lock API: current behaviour stands */ }
}

function unlockEscapeKey() {
  try {
    const kb = typeof navigator !== 'undefined' ? navigator.keyboard : null;
    if (kb && typeof kb.unlock === 'function') kb.unlock();
  } catch { /* nothing locked / no API: nothing to do */ }
}

// fullscreenchange: the button glyph tracks the real state (so
// Esc-out-of-fullscreen stays in sync), and the canvas backing
// store refits NOW — the window resize event lands too and its
// fit is a no-op delta by then, but the first fullscreen frame
// must already be the right size (top-edge scroll reads the
// viewport on the very next frame).
function onFullscreenChange() {
  syncFullscreenUi();
  if (isFullscreen()) lockEscapeKey();
  else unlockEscapeKey();
  // A match start's fullscreen has SETTLED: if the hint is
  // still owed this tab session, show it now (never mid-
  // transition, never twice).
  if (isFullscreen() && fsHintPending && !fsHintAlreadyShown()) {
    markFsHintShown();
    showFsHint();
  } else {
    fsHintPending = false;
  }
  fitCanvas();
  // The transition has SETTLED: if a live match wants capture
  // and the lock is not held, take it now — this is the reliable
  // half of the capture chain (see enterGameCapture). It also
  // makes the manual fullscreen toggle mid-match re-capture.
  if (captureWanted && !pointerLocked) requestGamePointerLock();
  syncCaptureOverlay();
}

// --- Pointer lock + the virtual cursor ------------------------------
// pointerLocked mirrors document.pointerLockElement === canvas
// (kept by syncPointerLock on pointerlockchange). virtualCursor
// is the pointer's true position while locked: mousemove deltas
// accumulate into it, clamped to the viewport, so pushing the
// mouse up keeps the cursor ON the top edge and the M13 edge
// scroll pans on, uninterrupted — the core of Claudio's report.
let pointerLocked = false;
const virtualCursor = { x: 0, y: 0 };
// captureWanted: a live match is on screen and the player has
// asked for capture (every start gesture routes through
// enterGameCapture). It is what makes a lost lock VISIBLE (the
// click-to-capture pill) instead of silent, and what takes the
// lock when a fullscreen transition settles. Cleared when the
// game view is left (setInMatch(false)).
let captureWanted = false;
// A lock request whose promise has not settled yet: a second
// request inside that window makes Chrome fire pointerlockerror
// for the duplicate, which would flash the recovery pill.
let lockRequestInFlight = false;
// Edge-pan fix (bot-loop #635): a request made while the tab is
// unfocused or backgrounded may NEVER settle — no grant, no
// refusal, no pointerlockchange — and the guard above then
// swallows every later pill click forever. A request still in
// flight after LOCK_REQUEST_TIMEOUT_MS is treated as hung: the
// guard is released so the next click can retry, and the pill
// says so instead of silently staying up.
const LOCK_REQUEST_TIMEOUT_MS = 5000;
let lockRequestTimer = 0;
// The last refusal reason, shown on the pill: '' while no
// refusal is outstanding (a fresh request and a granted lock
// both clear it).
let lockRefusal = '';

function clearLockRequestTimer() {
  if (lockRequestTimer) { clearTimeout(lockRequestTimer); lockRequestTimer = 0; }
}

// The request is over, one way or another: release the guard
// (and its watchdog) so the next click can try again.
function endLockRequest() {
  clearLockRequestTimer();
  lockRequestInFlight = false;
}

function pointerLockSupported() {
  return !!(canvas && (canvas.requestPointerLock || canvas.webkitRequestPointerLock));
}

// A full-screen overlay or the open chat box sits ABOVE the pill
// (overlays at z 40 vs the pill's z 30; the chat box is later in
// the DOM at the same z) and swallows its clicks: with one of
// them open the pill looks clickable but no click reaches it.
// Hide the pill while any of them is open — it comes back the
// moment the panel closes, because every panel close path
// (setDiplo / setScore / setTechTree / setHelp / closeReport /
// closeChatInput, and the Esc stack through them) re-runs
// syncCaptureOverlay. The pause menu and end card are already
// covered by the paused / matchEnded legs below and are listed
// here too, so the pill never depends on a flag agreeing with
// the panel's own display.
function captureBlocked() {
  if (chatInputOpen()) return true;
  for (const el of [helpOverlay, pauseMenu, diploOverlay, scoreOverlay, techtreeOverlay, endOverlay, reportOverlay]) {
    if (el && el.style && el.style.display !== 'none') return true;
  }
  return false;
}

// The pill shows exactly when capture is wanted, possible and
// not held — never in the lobby (captureWanted is cleared on
// the way out, and the .in-match class is off), never over the
// pause menu or the end card, never where the API does not
// exist (iOS plays windowed, unnagged, exactly as before).
// Deliberately NOT gated on `playing`: the start paths flip
// .in-match and `playing` in their own orders, and the pill
// must come up reliably when a start's capture was refused.
// A refusal reason, when one is outstanding, rides on the
// pill's own label: a stuck capture says why.
function syncCaptureOverlay() {
  if (!captureOverlayEl) return;
  const show = captureWanted && !pointerLocked && pointerLockSupported()
    && !paused && !matchEnded
    && document.body && document.body.classList.contains('in-match')
    && !captureBlocked();
  captureOverlayEl.hidden = !show;
  if (show && captureOverlayTxt) {
    captureOverlayTxt.textContent = t('capture.click')
      + (lockRefusal ? ' — ' + lockRefusal : '');
  }
  syncPanState();
}

// The pan-state line (bot-loop #635): one small, persistent
// readout under the pill naming the state that decides whether
// the arrow keys pan — locked / unlocked / chat-open / replay /
// paused / ended — so a dead arrow key is diagnosable from the
// screen instead of from the code. It only shows in a match;
// syncCaptureOverlay refreshes it on every capture-relevant
// transition (lock, fullscreen, pause, match end, panel open),
// and the chat open/close paths refresh it through the same sync.
function panStateText() {
  if (pointerLocked) return t('panstate.locked');
  if (chatInputOpen()) return t('panstate.chat');
  if (playback) return t('panstate.replay');
  if (paused) return t('panstate.paused');
  if (matchEnded) return t('panstate.ended');
  return t('panstate.unlocked');
}

function syncPanState() {
  if (!panStateEl) return;
  const inMatch = document.body && document.body.classList.contains('in-match');
  panStateEl.hidden = !inMatch;
  if (inMatch) panStateEl.textContent = panStateText();
}

function positionLockCursor() {
  if (lockCursorEl) {
    lockCursorEl.style.transform =
      `translate(${virtualCursor.x}px, ${virtualCursor.y}px)`;
  }
}

function syncPointerLock() {
  const el = document.pointerLockElement || document.webkitPointerLockElement;
  pointerLocked = !!el && el === canvas;
  if (pointerLocked) {
    // Seed where the real cursor was captured: no jump on entry.
    if (mouseClientPt) {
      virtualCursor.x = mouseClientPt.x;
      virtualCursor.y = mouseClientPt.y;
    } else {
      virtualCursor.x = (window.innerWidth || 0) / 2;
      virtualCursor.y = (window.innerHeight || 0) / 2;
    }
    positionLockCursor();
  }
  if (lockCursorEl) lockCursorEl.hidden = !pointerLocked;
  if (pointerLocked) lockRefusal = '';
  endLockRequest();
  syncCaptureOverlay();
}

function advanceVirtualCursor(e) {
  virtualCursor.x = Math.min(
    Math.max(virtualCursor.x + (e.movementX || 0), 0),
    window.innerWidth || 0);
  virtualCursor.y = Math.min(
    Math.max(virtualCursor.y + (e.movementY || 0), 0),
    window.innerHeight || 0);
  positionLockCursor();
}

// The lock request: a failure never blocks or delays play —
// but since the 2026-10-23 report it is no longer SILENT either:
// a refused request (no gesture, Chrome's re-lock cooldown
// right after an Esc exit) raises the click-to-capture pill,
// whose click is a fresh gesture that retries the whole chain.
function requestGamePointerLock() {
  if (pointerLocked || lockRequestInFlight || !canvas) return;
  try {
    const fn = canvas.requestPointerLock || canvas.webkitRequestPointerLock;
    if (!fn) return;
    lockRequestInFlight = true;
    lockRefusal = '';
    // Watchdog (bot-loop #635): a promise that never settles
    // must not swallow every later click — see
    // LOCK_REQUEST_TIMEOUT_MS above.
    if (lockRequestTimer) clearTimeout(lockRequestTimer);
    lockRequestTimer = setTimeout(() => {
      lockRequestTimer = 0;
      if (!lockRequestInFlight) return;
      lockRequestInFlight = false;
      lockRefusal = t('capture.timeout');
      syncCaptureOverlay();
    }, LOCK_REQUEST_TIMEOUT_MS);
    const p = fn.call(canvas);
    if (p && p.then) {
      p.then(
        () => { endLockRequest(); },
        () => { endLockRequest(); lockRefusal = t('capture.refused'); syncCaptureOverlay(); });
    } else {
      endLockRequest();
    }
  } catch {
    endLockRequest();
    lockRefusal = t('capture.refused');
    syncCaptureOverlay();
  }
}

// pointerlockerror (the async refusal — cooldown, no gesture):
// the request is over; if the match still wants capture, the
// pill is the standing retry.
function onPointerLockError() {
  endLockRequest();
  lockRefusal = t('capture.refused');
  syncCaptureOverlay();
}

function exitGamePointerLock() {
  if (!pointerLocked) return;
  try {
    if (document.exitPointerLock) document.exitPointerLock();
    else if (document.webkitExitPointerLock) document.webkitExitPointerLock();
  } catch { /* already out: nothing to do */ }
}

// Entering play (Claudio, 2026-10-23): lock first, then
// fullscreen (bot-loop #635 — the order before this asked
// fullscreen first, and requestFullscreen() consumes the
// transient activation the lock request needed, so the lock was
// refused and the pill stayed up after every click). Called ONLY
// from user-gesture handlers: the solo start, the room's Start
// button, Restart, Resume, the capture pill, and clicks back
// into the game — the APIs demand a gesture, and the match
// start itself (after the async load) no longer has one.
//
// The lock is deliberately NOT requested from this call when a
// fullscreen transition is in flight: asking mid-transition was
// the flaky ordering behind the 2026-10-23 report (the game ran
// windowed and uncaptured, every failure swallowed). Instead,
// onFullscreenChange requests the lock once the transition has
// SETTLED; if fullscreen was refused outright, the settled
// promise takes the lock windowed — the lock alone already
// keeps the mouse off the browser chrome. Whatever still fails
// leaves the click-to-capture pill up: a visible retry, never a
// silent dead end.
function enterGameCapture() {
  captureWanted = true;
  if (pointerLocked) { syncCaptureOverlay(); return; }
  if (!isFullscreen()) {
    // A match start is taking the screen: arm the once-per-
    // session fullscreen hint; onFullscreenChange shows it when
    // the transition settles (or it simply never fires if the
    // browser refuses fullscreen — windowed play, no hint).
    if (!fsHintAlreadyShown()) fsHintPending = true;
    // Lock FIRST, inside this click's gesture: the lock works
    // windowed, and fullscreen follows. A refused lock is
    // retried windowed by the settled promise below, and a
    // settled fullscreen transition re-takes the lock in
    // onFullscreenChange if it is still not held.
    requestGamePointerLock();
    const p = requestGameFullscreen();
    if (p && typeof p.then === 'function') {
      if (p.catch) p.catch(() => {});
      p.then(
        () => { if (!isFullscreen()) requestGamePointerLock(); },
        () => requestGamePointerLock());
      syncCaptureOverlay();
      return;
    }
  }
  requestGamePointerLock();
  syncCaptureOverlay();
}

// --- Locked-event routing -------------------------------------------
// Under pointer lock the browser retargets EVERY mouse event to
// the locked element (the canvas): the HUD would go deaf — no
// button clicks, the minimap unreachable. This router (document,
// capture phase, wired in main) restores the unlocked hit-testing
// by hand while locked:
//   - mousemove only advances the virtual cursor (never held back);
//   - an event whose virtual position is over the canvas passes
//     through untouched — under lock the real event already
//     targets the canvas, and its handlers read the virtual
//     cursor via evClient, so they never notice the difference;
//   - an event over anything else (a HUD button, the minimap, an
//     overlay control) is suppressed and re-dispatched to the
//     element actually under the virtual cursor, carrying the
//     virtual coordinates and bubbling as a real event does —
//     the same handlers run, with the same numbers, and window-
//     level listeners (selection end, the drag pan) still see it.
// A press routed to a HUD element also forwards the rest of that
// drag (moves + the release) to it — the pointer capture the
// minimap would have set for itself, done by hand.
const LOCK_ROUTED_TYPES = [
  'mousedown', 'mouseup', 'pointerdown', 'pointermove',
  'pointerup', 'pointercancel', 'click', 'dblclick', 'contextmenu',
  'wheel',
];
let lockDragTarget = null;
// Re-entrancy guard for the router below: while a re-dispatched
// event is being delivered, the document capture listeners see
// it again (in a real browser every dispatch travels window →
// document → target). Recognizing our own events is what lets
// them PASS to their true target — see routeLockedEvent.
let routingSyntheticDepth = 0;

function fireSynthetic(target, type, src) {
  const init = {
    bubbles: true, cancelable: true,
    clientX: virtualCursor.x, clientY: virtualCursor.y,
    button: src.button || 0, buttons: src.buttons || 0,
    shiftKey: !!src.shiftKey, ctrlKey: !!src.ctrlKey,
    altKey: !!src.altKey, metaKey: !!src.metaKey,
    detail: src.detail || 0,
  };
  let ev = null;
  if (typeof PointerEvent === 'function' && type.startsWith('pointer')) {
    try {
      ev = new PointerEvent(type, {
        ...init,
        pointerId: src.pointerId != null ? src.pointerId : 1,
        pointerType: 'mouse', isPrimary: true,
      });
    } catch { ev = null; }
  }
  if (!ev && typeof MouseEvent === 'function') {
    try { ev = new MouseEvent(type, init); } catch { ev = null; }
  }
  if (ev) { try { ev.__skirmishRouted = true; } catch { /* a frozen event object: the depth guard still covers it */ } }
  routingSyntheticDepth += 1;
  try {
    if (ev) { target.dispatchEvent(ev); return; }
    // Stub DOM (the node smokes): drive the element's own registry.
    if (typeof target.dispatch === 'function') target.dispatch(type, init);
  } finally {
    routingSyntheticDepth -= 1;
  }
}

function routeLockedEvent(type, e) {
  if (!pointerLocked) return;
  // Our own re-dispatched events must PASS — they are already
  // addressed to their true target. Without this guard the
  // document capture listener intercepted each synthetic event
  // on its way down, stopped it, and re-dispatched it again:
  // in a real browser every routed click died before delivery —
  // "ao clicar não acontece nada" (Claudio, 2026-10-23). The
  // stub smokes never saw it: their dispatch() bypassed the
  // document listeners the real event path travels through.
  if (routingSyntheticDepth > 0 || (e && e.__skirmishRouted)) return;
  if (type === 'pointermove' && lockDragTarget) {
    e.stopPropagation();
    fireSynthetic(lockDragTarget, type, e);
    return;
  }
  const hit = document.elementFromPoint
    ? document.elementFromPoint(virtualCursor.x, virtualCursor.y)
    : null;
  if (!hit || hit === canvas) return; // over the game: pass through
  e.stopPropagation();
  if (type === 'wheel') return; // no HUD wheel handlers exist to feed
  if (type === 'contextmenu') e.preventDefault();
  if (type === 'pointerup' || type === 'pointercancel') {
    fireSynthetic(lockDragTarget || hit, type, e);
    lockDragTarget = null;
    return;
  }
  fireSynthetic(hit, type, e);
  if (type === 'pointerdown') lockDragTarget = hit;
}

function wirePointerLockRouting() {
  document.addEventListener('mousemove', (e) => {
    if (pointerLocked) advanceVirtualCursor(e);
  }, true);
  for (const type of LOCK_ROUTED_TYPES) {
    document.addEventListener(type, (e) => routeLockedEvent(type, e), true);
  }
}

function setPaused(v) {
  if (!playing) return;
  // The pause menu is worked WITH the captured pointer
  // (Claudio, 2026-10-23): the Menu button opens it WITHOUT
  // handing the pointer back — the locked-event router operates
  // every item at the virtual cursor, and closing the menu
  // resumes still captured. Esc is the deliberate way out of
  // capture; the menu is not an exit. (Before this fix, opening
  // the menu unlocked — and under a real browser the routed
  // Menu click never even arrived; see routeLockedEvent.)
  const wasPaused = paused;
  paused = v;
  pauseMenu.style.display = paused ? 'flex' : 'none';
  // QUALITYLOG: a pause OPEN asks the next rendered frame for a
  // qualstate line (level truth vs the menu's active button).
  if (v && !wasPaused) qualLogRequest();
  syncCaptureOverlay();
  // Generated audio: the menu's own open/close cues.
  if (wasPaused !== paused) playAudioCue(paused ? 'menuOpen' : 'menuClose');
  // M8: connection details live in the pause menu (the top bar
  // stays clean) — refresh them whenever the menu opens online.
  if (v && net) {
    updateNetStatus();
    refreshNetPing();
  }
  // VIC-11: locally, the same Resign button serves a local
  // match (online, updateNetStatus above owns its visibility) —
  // a match, not Sandbox, and not one already decided.
  if (v && !net && typeof netUi !== 'undefined' && netUi && netUi.resignBtn) {
    netUi.resignBtn.hidden = !(builtMode !== 'sandbox' && !matchEnded);
  }
}

// --- M8: per-seat reads ---------------------------------------------------
// In local play localOwner is 0 and every helper below takes the
// original seat-0 ABI call — the pre-M8 behavior, unchanged. In an
// online match (or a replay viewed from the second seat) they take
// the per-seat forms, so the guest's HUD, panels and fog are its own.
const seatAware = () => !!net || localOwner !== 0;
const myStock = () => (seatAware() ? sim.stockpile_for(localOwner) : sim.stockpile());
const myAge = () => (seatAware() ? sim.age_for(localOwner) : sim.age());
const myTechMask = () => (seatAware() ? sim.tech_mask_for(localOwner) : sim.tech_mask());
/// Whether tech `tag` is set in a tech mask (bot-loop, 2026-11-01):
/// the mask is the sim's u64 carried as an f64, and tags reached
/// 32+ with the Monastery techs — JS `mask & (1 << tag)` wraps
/// the shift at 32 bits and aliases tag 33 onto the Feudal bit
/// (the live "Fervor — researched." phantom). Test via BigInt,
/// which reads the exact bit at any tag.
const techMaskHas = (mask, tag) => ((BigInt(Math.round(mask)) >> BigInt(tag)) & 1n) === 1n;
const myPop = () => (seatAware() ? sim.population_for(localOwner) : sim.population());
const myPopCap = () => (seatAware() ? sim.population_cap_for(localOwner) : sim.population_cap());
/// The Town Center the command panel acts on: the selected own
/// Town Center when one is selected (additional TCs are buildable
/// from the Castle Age and each carries its own queue), else the
/// seat's first Town Center (`myTcId`). Orders name this id
/// explicitly (cmd.tc), so both netplay clients apply them to the
/// same TC — the selection itself stays local UI state.
const panelTcId = () => (selectedBuilding && selectedBuilding.type === 'tc'
  && selectedBuilding.owner === localOwner ? selectedBuilding.id : myTcId);
const myTrainBlock = () => sim.train_block_reason_at(panelTcId());
const myResearchBlockTc = (t) => sim.research_block_tc_at(panelTcId(), t);
const myTcQueue = () => sim.tc_queue_for(panelTcId());
const myTcProgress = () => sim.tc_progress_for(panelTcId());
const myTrainQueueLen = () => myTcQueue().length;
const myIdleVillagers = () => (seatAware() ? sim.idle_villagers_for(localOwner) : sim.idle_villagers());
const myIdleMilitary = () => (seatAware() ? sim.idle_military_for(localOwner) : sim.idle_military());
// NET-08: in replay playback the fog is the VIEWER's choice — a
// per-player fog (derived from the sim for that seat, never stored)
// or the fully revealed map. Outside playback this is exactly the
// local seat's fog, as before.
let revealedFogCache = null;
function revealedFog() {
  const n = GW * GH;
  if (!revealedFogCache || revealedFogCache.length !== n) {
    revealedFogCache = new Uint8Array(n).fill(2);
  }
  return revealedFogCache;
}
const myFog = () => {
  // INF-11: the post-game revealed map ("View map") — every
  // cell visible while the flag stands.
  if (revealMap) return revealedFog();
  if (playback) {
    if (playback.fogView === 'all') return revealedFog();
    return sim.fog_for(playback.fogView);
  }
  return seatAware() ? sim.fog_for(localOwner) : sim.fog();
};

/// The entity index of the LOCAL player's Town Center.
function ownTcIndex() {
  const kinds = sim.entity_kinds();
  const owners = sim.entity_owners();
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] === KIND_TC && owners[i] === localOwner) return i;
  }
  return -1;
}

// --- M8: the order choke point --------------------------------------------
// Every order the local player gives funnels through issue(). Local
// play applies it to the sim immediately, exactly as the pre-M8 call
// sites did (applyLocalOrder is those very calls), and records it
// for the replay. Netplay stamps it into the lockstep session
// instead — the sim receives it later, at its execution turn, on
// both clients identically (netplay.js's applyCommand is the mirror
// of applyLocalOrder with the per-seat Town Center forms).

function applyLocalOrder(cmd) {
  switch (cmd.t) {
    case 'move': return cmd.q
      ? sim.push_move_queued(cmd.e, cmd.x, cmd.y)
      : sim.push_move(cmd.e, cmd.x, cmd.y);
    // MOV-07: a formation move — the formation tag rides the
    // order; the sim assigns the group's slots.
    case 'formation_move': return cmd.q
      ? sim.push_formation_move_queued(cmd.e, cmd.x, cmd.y, cmd.f)
      : sim.push_formation_move(cmd.e, cmd.x, cmd.y, cmd.f);
    case 'gather': return cmd.q
      ? sim.push_gather_queued(cmd.e, cmd.n)
      : sim.push_gather(cmd.e, cmd.n);
    case 'attack': return cmd.q
      ? sim.push_attack_queued(cmd.e, cmd.tg)
      : sim.push_attack(cmd.e, cmd.tg);
    case 'attackb': return sim.push_attack_building(cmd.e, cmd.b);
    case 'repair': return cmd.q
      ? sim.push_repair_queued(cmd.e, cmd.b)
      : sim.push_repair(cmd.e, cmd.b);
    case 'repair_tc': return cmd.q
      ? sim.push_repair_tc_queued(cmd.e, cmd.tc)
      : sim.push_repair_tc(cmd.e, cmd.tc);
    case 'build': return cmd.q
      ? sim[PUSH_BUILD_QUEUED[cmd.k]](cmd.e, cmd.x, cmd.y)
      : sim[PUSH_BUILD[cmd.k]](cmd.e, cmd.x, cmd.y);
    case 'buildline': return cmd.k === 14
      ? sim.push_build_stone_wall_line(cmd.e, cmd.x0, cmd.y0, cmd.x1, cmd.y1)
      : sim.push_build_wall_line(cmd.e, cmd.x0, cmd.y0, cmd.x1, cmd.y1);
    case 'train_at':
      return cmd.k === 2 ? sim.push_train_scout(cmd.b)
        : cmd.k === 3 ? sim.push_train_militia(cmd.b)
        : cmd.k === 9 ? sim.push_train_spearman(cmd.b)
        : cmd.k === 10 ? sim.push_train_skirmisher(cmd.b)
        : cmd.k === 12 ? sim.push_train_knight(cmd.b)
        : cmd.k === 14 ? sim.push_train_cavalry_archer(cmd.b)
        : cmd.k === 15 ? sim.push_train_petard(cmd.b)
        : cmd.k === 16 ? sim.push_train_trade_cart(cmd.b)
        : cmd.k === 17 ? sim.push_train_battering_ram(cmd.b)
        : cmd.k === 18 ? sim.push_train_mangonel(cmd.b)
        : cmd.k === 19 ? sim.push_train_scorpion(cmd.b)
        : cmd.k === 20 ? sim.push_train_monk(cmd.b)
        : cmd.k === 23 ? sim.push_train_fishing_ship(cmd.b)
        : cmd.k === 24 ? sim.push_train_galley(cmd.b)
        : cmd.k === 25 ? sim.push_train_fire_galley(cmd.b)
        : cmd.k === 26 ? sim.push_train_demolition_raft(cmd.b)
        : cmd.k === 27 ? sim.push_train_hulk(cmd.b)
        : cmd.k === 32 ? sim.push_train_transport_ship(cmd.b)
        : cmd.k === 33 ? sim.push_train_trade_cog(cmd.b)
        : sim.push_train_archer(cmd.b);
    // Package D (TRD-05): task a Trade Cart to a foreign Market.
    // Water W5: the same command tasks a Trade Cog to a foreign
    // Dock — one verb, two depot kinds, the sim decides.
    case 'trade': return sim.push_trade(cmd.e, cmd.b);
    // Castle P5a (MNK-10): task a Monk to heal an allied unit.
    case 'heal': return sim.push_heal(cmd.e, cmd.tg);
    // Castle P5b (MNK-03): task a Monk to convert an enemy unit.
    case 'convert': return sim.push_convert(cmd.e, cmd.tg);
    // Castle P5c (MNK-04): task a Monk to convert an enemy building.
    case 'convertb': return sim.push_convert_building(cmd.e, cmd.b);
    // Castle P5d (MNK-09): task a Monk to pick up a relic (from
    // the ground, or out of an own Monastery — the retrieve).
    case 'pickup': return sim.push_pickup_relic(cmd.e, cmd.tg);
    // Castle P5d (MNK-09): task a carrying Monk to deposit its
    // relic in an own Monastery (the ECO-16 trickle starts).
    case 'deposit': return sim.push_deposit_relic(cmd.e, cmd.b);
    case 'train_vil': return sim.push_train_villager_at(cmd.tc != null ? cmd.tc : myTcId);
    case 'research_tc': return sim.push_research_tc_at(cmd.tc != null ? cmd.tc : myTcId, cmd.tech);
    case 'research_at': return sim.push_research_at(cmd.b, cmd.tech);
    case 'rally_tc': return sim.push_set_rally_tc_of(cmd.tc != null ? cmd.tc : myTcId, cmd.x, cmd.y);
    case 'rally_b': return sim.push_set_rally_building(cmd.b, cmd.x, cmd.y);
    case 'force_dep': return sim.push_force_deposit(cmd.e);
    // Castle P3b (GAR-01/03/07): garrison orders, voluntary
    // ungarrison, and the Town Bell.
    case 'garrison_b': return sim.push_garrison_building(cmd.e, cmd.b);
    case 'garrison_tc': return sim.push_garrison_tc(cmd.e, cmd.tc);
    case 'ungarrison_b': return sim.push_ungarrison_building(cmd.b);
    case 'ungarrison_tc': return sim.push_ungarrison_tc(cmd.tc);
    // Castle P4a (GAR-10): garrison in / ungarrison a Battering
    // Ram — the mobile host.
    case 'garrison_u': return sim.push_garrison_unit(cmd.e, cmd.host);
    case 'ungarrison_u': return sim.push_ungarrison_unit(cmd.host);
    // Water W4 (GAR-09): load onto / unload from a Transport
    // Ship — the GarrisonUnit-shaped pair, on the cargo list
    // that is NOT a garrison (cargo dies with the ship).
    case 'load_t': return sim.push_load_transport(cmd.e, cmd.ship);
    case 'unload_t': return sim.push_unload_transport(cmd.ship);
    case 'town_bell': return sim.push_town_bell(cmd.tc);
    case 'auto_explore': return sim.push_auto_explore(cmd.e, cmd.on);
    case 'attackmove': return cmd.q
      ? sim.push_attack_move_queued(cmd.e, cmd.x, cmd.y)
      : sim.push_attack_move(cmd.e, cmd.x, cmd.y);
    // Castle P4b (CMB-16): attack ground — the Mangonel's
    // bombardment order, armed from its panel button.
    case 'attackground': return cmd.q
      ? sim.push_attack_ground_queued(cmd.e, cmd.x, cmd.y)
      : sim.push_attack_ground(cmd.e, cmd.x, cmd.y);
    case 'patrol': return cmd.q
      ? sim.push_patrol_queued(cmd.e, cmd.x, cmd.y)
      : sim.push_patrol(cmd.e, cmd.x, cmd.y);
    case 'stance': return sim.push_set_stance(cmd.e, cmd.s);
    case 'stop': return sim.push_stop(cmd.e);
    case 'delete': return sim.push_delete(cmd.e);
    case 'deleteb': return sim.push_delete_building(cmd.b);
    case 'cancel_tc': return sim.push_cancel_queue_tc(cmd.tc, cmd.i);
    case 'cancel_b': return sim.push_cancel_queue_building(cmd.b, cmd.i);
    // TRD-01..03: Market trades (owner derived from the building
    // in the sim; the price is the sim's live rate, never the
    // client's).
    case 'mbuy': return sim.push_market_buy(cmd.b, cmd.r);
    case 'msell': return sim.push_market_sell(cmd.b, cmd.r);
    // Package K (TRD-04): a tribute — locally the sender is this
    // client's seat; online the same command rides the bundle and
    // netplay's applier names the sender from the bundle's owner.
    case 'tribute': return sim.push_tribute(localOwner, cmd.to, cmd.r, cmd.a);
    // Teams T3b (NET-11): a diplomacy stance change — locally
    // the sender is this client's seat (as tribute's); online
    // the same command rides the bundle and netplay's applier
    // names the sender from the bundle's owner. The sim
    // re-validates (locked teams refuse whole). Guarded: a
    // stale wasm without the T3a export refuses cleanly.
    case 'diplomacy': return typeof sim.push_set_diplomacy === 'function'
      ? sim.push_set_diplomacy(localOwner, cmd.to, cmd.s)
      : false;
    // ECO-14 (wave-1 leftovers): the Mill reseed desk — the sim
    // derives the owner from the named Mill.
    case 'queue_reseed': return sim.push_queue_reseed(cmd.b);
    case 'dequeue_reseed': return sim.push_dequeue_reseed(cmd.b);
    case 'set_auto_reseed': return sim.push_set_auto_reseed(cmd.b, cmd.on);
    // Water W2b (ECO-15): the Dock trap-reseed desk — the sim
    // derives the owner from the named Dock. Guarded like the
    // diplomacy case: a stale wasm without the exports refuses
    // cleanly.
    case 'queue_trap_reseed': return typeof sim.push_queue_trap_reseed === 'function'
      ? sim.push_queue_trap_reseed(cmd.b) : false;
    case 'dequeue_trap_reseed': return typeof sim.push_dequeue_trap_reseed === 'function'
      ? sim.push_dequeue_trap_reseed(cmd.b) : false;
    case 'set_auto_trap_reseed': return typeof sim.push_set_auto_trap_reseed === 'function'
      ? sim.push_set_auto_trap_reseed(cmd.b, cmd.on) : false;
    // VIC-11: resignation — locally the resigning seat is this
    // client's (as tribute's sender); online the same command
    // rides the bundle and netplay's applier names the sender
    // from the bundle's owner.
    case 'resign': return sim.push_resign(localOwner);
    default: return false;
  }
}

function issue(cmd) {
  // ISSUEDROP (bot-loop engageclient4): the two early returns
  // below used to drop an order SILENTLY — no {ev:'issue'}
  // line at all, so a refused order was indistinguishable in
  // the occlog from one never attempted (engageclient3 code
  // evidence, items 1–2). Each now logs an issue-drop line
  // first. occLog is inert without ?occlog=1, and the typeof
  // guard keeps harnesses that slice issue() without the
  // occLog block in scope working — logging only, no order
  // semantics change: both points still return false.
  if (playback) {
    if (typeof occLog === 'function') occLog({ ev: 'issue-drop', reason: 'playback', cmd });
    return false;
  }
  if (net) {
    if (!net.session || net.phase !== 'playing') {
      if (typeof occLog === 'function') occLog({
        ev: 'issue-drop', reason: 'net-not-playing', cmd,
        phase: net.phase, hasSession: !!net.session,
      });
      return false;
    }
    const sent = net.session.localCommand(cmd) >= 0;
    occLog({ ev: 'issue', cmd, ok: sent, net: true });
    // ATTACKWATCH (engageclient3): follow an accepted attack
    // order past issue time — see the block at occAttackWatches.
    if (typeof occAttackWatchStart === 'function') occAttackWatchStart(cmd, sent);
    return sent;
  }
  const ok = applyLocalOrder(cmd);
  if (ok && playing && localRecorder) {
    localRecorder.addLocal(sim.tick_count(), cmd);
  }
  occLog({ ev: 'issue', cmd, ok });
  // ATTACKWATCH (engageclient3): as the net branch above.
  if (typeof occAttackWatchStart === 'function') occAttackWatchStart(cmd, ok);
  return ok;
}
// M5: the mode decides the construction — Sandbox is the plain
// constructor (no opponent at all); the AI modes go through
// WasmSim.new_match and spawn the mirrored opponent + its script.
function resetSim(mode = matchMode) {
  matchMode = mode;
  builtMode = mode;
  matchEnded = false;
  endOverlay.style.display = 'none';
  closeLivePanels(); // a fresh match starts with no live panel open
  localOwner = 0; // local modes always play the first seat (M8)
  playback = null;
  if (typeof netUi !== 'undefined' && netUi && netUi.playbackBar) {
    netUi.playbackBar.hidden = true;
  }
  // Package C: a local match is built under the pause menu's
  // chosen victory settings (inert in Sandbox, like the rest of
  // the match machinery).
  matchVictory = normalizeVictory(chosenVictory);
  // Teams T1: local matches have no team surface — they always
  // build under the default distinct teams.
  matchTeams = [...TEAMS_DEFAULT];
  // MAP-02: local matches have no size surface either — they
  // always build Tiny. (Without this, a solo match started
  // after an AI-room match would inherit that room's size.)
  matchMapSize = 0;
  // Teams T3b: local matches DO get the lock's surface — the
  // pause menu's unlocked toggle (chosenTeamsUnlocked, applied
  // on Restart like the victory pick) decides whether the
  // diplomacy panel's selector can change the local player's
  // stance toward the AI seat. Sandbox keeps the plain
  // constructor (locked by construction, its settings inert
  // like the mode's other match machinery), so it records
  // locked — the panel must never offer a control the sim
  // will refuse.
  matchTeamsUnlocked = mode === 'sandbox' ? false : chosenTeamsUnlocked;
  sim = mode === 'sandbox'
    ? new WasmSim(seed)
    : buildMatchSim(seed, MODE_TAG[mode], matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  // M8: every local match records its command stream — the end
  // overlay (and the pause menu) can download it as a replay.
  // SIM-11: a fresh local match takes the pause menu's chosen speed.
  matchSpeed = chosenSpeed;
  localRecorder = createRecorder({
    seed, modeTag: MODE_TAG[mode], seats: [0], view: 0, speed: matchSpeed,
    ...victoryMeta(matchVictory),
    ...teamMeta(matchTeams, matchTeamsUnlocked),
    ...sizeMeta(matchMapSize), // MAP-02
  });
  seenBuildings.clear(); // M7: last-known enemy buildings are per-match
  resetScoreHistory(); // INF-11: timeline + revealed-map flag are per-match
  resetEventFeed();
  resetAudioWorldState();
  refreshWorldLayers();
  vilAnim.clear();
  prevPos.clear();
  lastNodeKind.clear();
  carryKind.clear();
  atNodeNow.clear();
  archerShoot.clear();
  seenProjKeys.clear();
  for (const k of Object.keys(UNIT_POSE_STATE)) delete UNIT_POSE_STATE[k];
  occDeselect('restart'); // FIX #18 (occorder21): a (re)started match clears the selection
  qualLogRequest(); // QUALITYLOG: the fresh match's first frames report qualstate
  selectUnits(new Set()); // also clears any building selection
  placement = null;
  // Bot-loop (2026-11-02): armed targeting belongs to the OLD match —
  // a Convert armed before Restart leaked into the fresh match and
  // the first clicks produced "Convert: …" toasts with no Monk in
  // the game (live, session 46c52fe1). Disarm every targeting state
  // here, exactly as Esc / right-click disarm them mid-match.
  repairArm = false;
  orderArm = null;
  healArm = false;
  convertArm = false;
  wallAnchor = null;
  wallAnchorPending = false;
  flareMarkers = []; // Teams T3b: flare markers are per-match
  flareArm = false;
  // M4 client state resets with the match: control groups and the
  // idle-key cycling memory belong to the old game.
  controlGroups.clear();
  groupTaps.reset();
  formationChoice.clear(); // MOV-07: the formation choice too
  idleCycleVil = -1;
  idleCycleMil = -1;

  // Camera: centered on the Town Center.
  const kinds = sim.entity_kinds();
  const pos = sim.positions();
  const tc = kinds.indexOf(KIND_TC);
  myTcId = tc;
  camS = INITIAL_S;
  const [ox, oy] = centerCamera(
    pos[tc * 2], pos[tc * 2 + 1], camS, canvas.width, canvas.height);
  camOx = ox;
  camOy = oy;

  // No opening orders: the villagers start idle beside the Town
  // Center, and the player's clicks are the first orders of the
  // match — the AoE2 standard start (OPENING-SPEC.md §2.1). The
  // client never auto-plays the opening.
}

// Size the canvas backing store: CSS size x dprScale, where
// dprScale is the quality level's DPR cap (quality block). All
// rendering and pointer math work in backing px (pointer handlers
// scale by canvas.width / rect.width), so a higher cap simply buys
// sharpness on strong hardware. On a resize the world point at the
// screen center is kept put by shifting the camera origin by half
// the size delta.
function fitCanvas() {
  const w = Math.max(1, Math.round(window.innerWidth * dprScale));
  const h = Math.max(1, Math.round(window.innerHeight * dprScale));
  camOx += (w - canvas.width) / 2;
  camOy += (h - canvas.height) / 2;
  canvas.width = w;
  canvas.height = h;
}

// --- M8: netplay controller ----------------------------------------------
// The lobby, the room handshake, rejoin, telemetry, and replay
// playback. Protocol + session live in play/netplay.js; the relay
// is a dumb pipe, so presence (hello messages), roles (how you
// entered), and the handshake all happen here, client-side.

let netUi = null; // DOM refs, filled by wireNetUi() in main()
let regionList = NET_REGIONS; // replaced by the relay's /regions when fetched

// --- M9: open-games browser state -----------------------------------
// The directory (relay GET /lobbies) is polled while the Lobby
// Browser is open; the shaping/sorting lives in play/lobby.js.
// M11: the controls row's state — search text, the Password toggle
// and the Server filter — decided purely by lobby.js.
let lobbyPings = {}; // region id -> measured ms (shares loadRegionsAndPings' probes)
let lobbyGames = { open: [], inProgress: 0 };
let lobbyTimer = null;
let lobbySelectedRoom = null;
let lobbyFilters = { search: '', showPassword: true, region: '' };

const regionName = (id) => (regionList.find((r) => r.id === id) || {}).name || id;

function lobbyStatus(text) {
  if (netUi) netUi.lobbyStatus.textContent = text;
}

function showOverlay(el, show) {
  if (el) el.style.display = show ? 'flex' : 'none';
  // The Close game button's visibility derives from the lobby
  // and loading overlays (syncCloseGameUi): every show/hide of
  // either — openLobby, enterLoading, teardownNet, the solo
  // start — re-syncs it here, at the one choke point.
  if (el && typeof netUi !== 'undefined' && netUi
    && (el === netUi.onlineOverlay || el === netUi.loadingOverlay)) {
    syncCloseGameUi();
  }
}

/// THE pre-match state (M11 addendum, Claudio's rule): before a
/// match is entered there is no game on screen at all — play.css
/// hides the canvas and every HUD element unless body carries
/// .in-match, and the lobby sits on the plain page background.
/// This one toggle is flipped at the exact entry points where a
/// match starts (solo start, online 'go', rejoin resume, replay
/// playback) and at every return (openLobby, leaving a match,
/// back-to-menu) — nowhere else.
function setInMatch(on) {
  // Leaving the game view (lobby, menu) hands the pointer back.
  if (!on) { captureWanted = false; exitGamePointerLock(); }
  if (document.body) document.body.classList.toggle('in-match', !!on);
  syncCaptureOverlay();
  syncCloseGameUi(); // .in-match is one of the button's three grounds
}

/// Adopt a freshly built sim as THE match (start of an online game,
/// or the rejoiner's rebuilt one): the same per-match client resets
/// resetSim performs, for an explicit seat.
function adoptSim(newSim, owner) {
  sim = newSim;
  localOwner = owner;
  builtMode = 'online';
  matchEnded = false;
  endOverlay.style.display = 'none';
  closeLivePanels(); // a fresh match starts with no live panel open
  seenBuildings.clear();
  resetScoreHistory(); // INF-11: per-match, as in resetSim
  resetEventFeed();
  resetAudioWorldState();
  refreshWorldLayers();
  vilAnim.clear();
  prevPos.clear();
  lastNodeKind.clear();
  carryKind.clear();
  atNodeNow.clear();
  archerShoot.clear();
  seenProjKeys.clear();
  for (const k of Object.keys(UNIT_POSE_STATE)) delete UNIT_POSE_STATE[k];
  occDeselect('restart'); // FIX #18 (occorder21): a (re)started match clears the selection
  qualLogRequest(); // QUALITYLOG: the fresh match's first frames report qualstate
  selectUnits(new Set());
  placement = null;
  // Bot-loop (2026-11-02): same disarm as resetSim — an online or
  // rejoined match must not inherit the previous match's targeting.
  repairArm = false;
  orderArm = null;
  healArm = false;
  convertArm = false;
  wallAnchor = null;
  wallAnchorPending = false;
  flareMarkers = []; // Teams T3b: flare markers are per-match
  flareArm = false;
  controlGroups.clear();
  groupTaps.reset();
  idleCycleVil = -1;
  idleCycleMil = -1;
  localRecorder = null;
  myTcId = ownTcIndex();
  const pos = sim.positions();
  camS = INITIAL_S;
  const [ox, oy] = centerCamera(
    pos[myTcId * 2], pos[myTcId * 2 + 1], camS, canvas.width, canvas.height);
  camOx = ox;
  camOy = oy;
}

function makeNetSession() {
  return createSession({
    localSlot: net.role === 'host' ? 0 : 1,
    speed: isGameSpeed(net.speed) ? net.speed : GAME_SPEED, // SIM-11
    send: (m) => net.client.send(m),
    applyBundle: (slot, cmds) => {
      const o = slot === 0 ? 0 : 2;
      for (const c of cmds) netApplyCommand(sim, c, o, (oo) => netTcIdOf(sim, oo));
    },
    tickOnce: () => {
      sim.tick();
      return sim.state_hash();
    },
    // NET-04: SIM-06 subsystem parts for the tick just run, so a
    // desync report names the first diverging subsystem. Guarded:
    // a cached older pkg without the export simply omits parts.
    hashParts: typeof sim.state_hash_parts === 'function'
      ? () => sim.state_hash_parts().split(',').slice(0, 4)
      : null,
    onEvent: (e) => {
      if (!net) return;
      if (e.type === 'desync') onDesync(e);
      if (e.type === 'waiting') onNetWaiting(e.waiting);
    },
    onTurn: (turn, c0, c1) => {
      if (!net) return;
      net.lastTurnAt = Date.now();
      net.recorder.addTurn(turn, c0, c1);
      const ms = sim.match_state();
      if (ms !== 0 && net.phase === 'playing') {
        // match_state() speaks for seat 0; invert for the guest.
        netMatchEnd(localOwner === 0 ? ms : (ms === 1 ? 2 : 1), {});
      }
    },
  });
}

let netWaitTimer = null;
let netStallTimer = null;
function onNetWaiting(waiting) {
  // Show the stall pill only for stalls that outlast a blink.
  if (netUi) {
    if (waiting) {
      if (!netWaitTimer) {
        netWaitTimer = setTimeout(() => {
          if (netUi) netUi.netWait.hidden = false;
        }, 500);
      }
    } else {
      clearTimeout(netWaitTimer);
      netWaitTimer = null;
      netUi.netWait.hidden = true;
    }
  }
  // Peer-loss fallback (rejoin fix F1): the relay's 'peer-left'
  // frame is the primary drop signal, but a peer whose connection
  // dies without a close ever reaching the relay sends no frame —
  // all this client sees is an execution stall that never ends.
  // A continuous stall of PEER_STALL_TIMEOUT_MS mid-match is
  // therefore treated as the peer being gone, opening the same
  // grace window. If the peer turns out to be alive (a tab
  // backgrounded for a long while), its resumed traffic revives
  // the match via onPeerBack — nothing is lost but the pause.
  if (waiting) {
    if (!netStallTimer && net && net.phase === 'playing') {
      netStallTimer = setTimeout(() => {
        netStallTimer = null;
        if (net && net.phase === 'playing' && net.session
          && net.session.state().waiting) {
          net.peerGone = true;
          onPeerGone();
        }
      }, PEER_STALL_TIMEOUT_MS);
    }
  } else {
    clearTimeout(netStallTimer);
    netStallTimer = null;
  }
}

function postTelemetry(result) {
  if (!net || net.telemetryPosted) return;
  net.telemetryPosted = true;
  try {
    fetch(RELAY_HTTP + '/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        region: net.region,
        durationTicks: sim ? sim.tick_count() : 0,
        result,
        desyncCount: net.desyncs || 0,
        buildVersion: BUILD_VERSION,
      }),
    }).catch(() => {});
  } catch { /* telemetry never breaks the game */ }
}

function netMatchEnd(localMs, opts) {
  if (!net || net.phase === 'ended') return;
  net.phase = 'ended';
  closeLivePanels(); // incl. the desync exit below, which bypasses showMatchEnd
  exitGamePointerLock(); // end/desync cards are real-cursor work
  syncCaptureOverlay();
  if (net.session) net.session.stop();
  if (netUi) netUi.netWait.hidden = true;
  showOverlay(netUi && netUi.peerOverlay, false);
  const result = opts.desync ? 'desync'
    : opts.selfResign ? 'resigned'
    : opts.resignedByPeer ? 'victory'
    : localMs === 1 ? 'victory' : 'defeat';
  net.finalReplay = net.recorder
    ? net.recorder.finish({ result, ticks: sim.tick_count() })
    : null;
  postTelemetry(result);
  updateNetStatus();
  if (opts.desync) {
    if (netUi) {
      netUi.desyncDetail.textContent = (opts.desyncTick != null && opts.desyncSubsystem)
        ? t('desync.detailTick', {
          turn: opts.desyncTurn, tick: opts.desyncTick, subsystem: opts.desyncSubsystem,
        })
        : t('desync.detail', { turn: opts.desyncTurn });
    }
    showOverlay(netUi && netUi.desyncOverlay, true);
    return;
  }
  showMatchEnd(localMs);
}

function onDesync(e) {
  if (!net) return;
  net.desyncs = (net.desyncs || 0) + 1;
  netMatchEnd(2, {
    desync: true, desyncTurn: e.turn,
    desyncTick: typeof e.tick === 'number' ? e.tick : null,
    desyncSubsystem: e.subsystem || null,
  });
}

/// Tear the whole netplay state down (the caller resets the local
/// game afterwards when appropriate).
function teardownNet() {
  stopChatLink();
  stopLobbyBrowser();
  if (net && net.loadTimer) clearTimeout(net.loadTimer);
  if (net && net.waitNoticeTimer) clearTimeout(net.waitNoticeTimer);
  if (net && net.client) net.client.close();
  net = null;
  if (netUi) {
    showOverlay(netUi.onlineOverlay, false);
    showOverlay(netUi.loadingOverlay, false);
    showOverlay(netUi.desyncOverlay, false);
    showOverlay(netUi.peerOverlay, false);
    netUi.netWait.hidden = true;
    netUi.netStatus.hidden = true;
    if (netUi.resignBtn) netUi.resignBtn.hidden = true;
  }
}

// --- Close game (2026-11-26) -------------------------------------
//
// THE front door out, for a first-time player: until now the only
// way to the website homepage was a note-sized text link at the
// bottom of the pause menu, and every other exit landed on an
// in-game screen (the Lobby Browser, a fresh local game under the
// pause menu). The "✕ Close game" button floats at the top right
// — beside, never instead of, the fullscreen pill: the pill
// leaves fullscreen and the game keeps running; this button
// closes the game and lands on the homepage ('../', the same
// target as the pause menu's back-to-site link). window.close()
// is never attempted: it does nothing on a tab the player opened
// themselves, which is the normal way in.

/// The button shows exactly when a first-timer needs a way out:
/// the lobby is up (browser, create view, room screen), a match
/// is loading, or a match is on screen (.in-match: live play,
/// the pause menu over it, the end card, playback). Visibility is
/// derived from that ground truth here and re-synced at the choke
/// points: showOverlay (the lobby/loading flips), setInMatch and
/// applyLocale (the label follows the language).
function syncCloseGameUi() {
  if (!closeGameBtn) return;
  closeGameBtn.textContent = '✕ ' + t('top.closeGame');
  if (closeGameConfirmTxt) closeGameConfirmTxt.textContent = t('closeGame.confirm');
  if (closeGameLeaveBtn) closeGameLeaveBtn.textContent = t('closeGame.leave');
  if (closeGameStayBtn) closeGameStayBtn.textContent = t('closeGame.stay');
  const overlayUp = (el) => !!(el && el.style.display === 'flex');
  const lobbyUp = typeof netUi !== 'undefined' && netUi && overlayUp(netUi.onlineOverlay);
  const loadingUp = typeof netUi !== 'undefined' && netUi && overlayUp(netUi.loadingOverlay);
  const inMatch = !!(document.body && document.body.classList.contains('in-match'));
  closeGameBtn.hidden = !(lobbyUp || loadingUp || inMatch);
  if (closeGameBtn.hidden) hideCloseGameConfirm();
}

function hideCloseGameConfirm() {
  if (closeGameConfirmEl) closeGameConfirmEl.hidden = true;
}

/// Is the click happening over a LIVE match — the one case where
/// a misclick must not kill anything, so the button asks first?
/// The lobby owning the screen makes exits immediate (whatever
/// match waits underneath was already left behind when the lobby
/// opened over it). Online, 'playing' is the contested state:
/// 'peer-left' has nobody left to notify and 'ended'/'desync'
/// are already decided. Locally it is a running, undecided,
/// non-playback match.
function closeGameLiveMatch() {
  if (typeof netUi !== 'undefined' && netUi && netUi.onlineOverlay
    && netUi.onlineOverlay.style.display === 'flex') return false;
  if (net) return net.phase === 'playing';
  return !!(playing && !matchEnded && !playback);
}

function onCloseGameClick() {
  if (closeGameLiveMatch()) {
    if (closeGameConfirmEl) closeGameConfirmEl.hidden = false;
    return;
  }
  closeGameExit();
}

/// Close the game: notify the peer exactly as the existing flows
/// do, release capture, and navigate to the homepage. A match
/// still loading leaves through cancelLoading — the one
/// cancellation message, unwound by its own path. A live online
/// match sends the pause-menu Resign button's own message, so
/// the peer's client ends the match as a resignation, exactly as
/// today; the teardown that follows is teardownNet, the common
/// leave path. A local match has nobody to notify: the page is
/// simply left.
function closeGameExit() {
  hideCloseGameConfirm();
  if (net && net.phase === 'starting') cancelLoading(true);
  if (net && net.phase === 'playing' && net.client) {
    try { net.client.send({ type: 'resign' }); } catch { /* socket already gone */ }
  }
  if (net) teardownNet();
  exitGamePointerLock();
  if (isFullscreen()) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) {
      try {
        const p = exit.call(document);
        if (p && p.catch) p.catch(() => {});
      } catch { /* navigation follows regardless */ }
    }
  }
  location.href = '../';
}

/// Leave an online match back to local play (pause-menu Restart,
/// Leave match, desync close): telemetry when a match was live,
/// then a fresh local game with the pause menu over it.
function leaveNetMatch(result) {
  if (net && (net.phase === 'playing' || net.phase === 'peer-left')) {
    postTelemetry(result || 'abandoned');
  }
  teardownNet();
  // The fresh local game IS on screen, under the pause menu (this
  // function's own contract above) — it must carry .in-match, or
  // Resume would hide the menu over a page with no game view at
  // all (the bot-loop black screen, 2026-10-25).
  setInMatch(true);
  resetSim(matchMode);
  playing = true;
  setPaused(true);
}

function updateNetStatus() {
  if (!netUi) return;
  if (!net || !net.room) {
    netUi.netStatus.hidden = true;
    if (netUi && netUi.resignBtn) netUi.resignBtn.hidden = true;
    return;
  }
  const stateKey = {
    lobby: 'lobby', starting: 'starting', playing: 'playing',
    'peer-left': 'peerLeft', rebuilding: 'rebuilding',
    ended: 'ended', desync: 'desync',
  }[net.phase];
  const stateTxt = stateKey ? t('net.state.' + stateKey) : net.phase;
  netUi.netStatus.hidden = false;
  netUi.netStatusText.textContent =
    `${t('net.online')} · ${regionName(net.region)} · ${net.role === 'host' ? t('net.youHost') : t('net.youGuest')} · ${stateTxt}` +
    (net.pingMs != null ? ` · ${t('net.ping', { ms: net.pingMs })}` : '');
  if (netUi.resignBtn) {
    netUi.resignBtn.hidden = !(net.phase === 'playing' || net.phase === 'peer-left');
  }
}

function refreshNetPing() {
  if (!net || !net.region) return;
  probeRegionPing({ relayHttp: RELAY_HTTP, region: net.region }).then((r) => {
    if (r && net) {
      net.pingMs = r.ms;
      updateNetStatus();
    }
  }).catch(() => {});
}

// --- M10: lazy game load + the loading phase -----------------------
//
// The heavy game — the WASM binary, the sprite tiers, the world
// constants — loads ONLY here, once a match is actually starting
// (both players ready online, or Play solo). Until then /play is
// a light lobby: no .wasm request, no artwork fetch. The load
// reports its step to the loading screen, so what the player
// watches is the real load, not a spinner over nothing.

let gameLoadPromise = null;

function ensureGameLoaded(onStep) {
  if (!gameLoadPromise) {
    gameLoadPromise = (async () => {
      if (onStep) onStep(t('load.stepDownload'));
      const mod = await import('./pkg/skirmish_sim.js');
      await mod.default(); // fetch + instantiate the .wasm
      WasmSim = mod.WasmSim;
      if (onStep) onStep(t('load.stepArtwork'));
      loadPlaceholderSprites();
      loadBuildingArt();
      loadNodeArt();
      loadAnimalArt();
      loadUnitArt();
      loadDirArt();
      loadTierSprites(Q);
      // The local "loaded" readiness includes the building-art
      // set: this promise must not resolve while a building PNG
      // is still in flight, or the match's first frames draw the
      // CC0 placeholder and pop to the real art when it lands.
      // Settled means loaded OR errored (a failed image keeps the
      // fallback chain), capped at BUILDING_ART_SETTLE_TIMEOUT_MS
      // so a hung image can never block a match. Every entry
      // funnels through here — solo start, the host's start, the
      // guest's start-ack (the M10 loaded signal), AI rooms,
      // rejoin and replay — so gating here gates them all. The
      // node and animal sets settle under the same rule and join
      // the same await.
      await Promise.all([whenBuildingArtSettled(), whenNodeArtSettled(),
        whenAnimalArtSettled(), whenUnitArtSettled(), whenDirArtSettled()]);
      // The world constants are the load-time defaults (Tiny);
      // read them off a throwaway probe sim so no match code
      // ever runs before they exist. refreshWorldLayers re-reads
      // them — and rebuilds the minimap geometry — from the real
      // sim the moment a match is adopted, so a sized match
      // plays at its own dimensions (MAP-02).
      const probe = new WasmSim(1);
      HALF = probe.world_half();
      GW = probe.grid_width();
      GH = probe.grid_height();
      CS = probe.cell_size();
      OBST = probe.obstacles();
      mmGeom = createMinimap({
        worldHalf: HALF, width: minimapCanvas.width, height: minimapCanvas.height,
      });
      if (onStep) onStep(t('load.stepWorld'));
    })();
    // A failed load (offline, blocked fetch) may be retried by
    // the next attempt to play — don't cache the rejection.
    gameLoadPromise.catch(() => { gameLoadPromise = null; });
  }
  return gameLoadPromise;
}

/// Whose seat is loaded in the loading model: seats are fixed —
/// host is Blue (slot 0), guest is Red (slot 1).
function loadingModel() {
  if (!net) return null;
  const selfLoaded = !!net.selfLoaded;
  const peerLoaded = !!net.peerLoaded;
  return net.role === 'host'
    ? { blueLoaded: selfLoaded, redLoaded: peerLoaded }
    : { blueLoaded: peerLoaded, redLoaded: selfLoaded };
}

function renderLoading() {
  if (!netUi || !netUi.loadingOverlay) return;
  const m = loadingModel();
  if (!m) return;
  netUi.loadSlotGuest.style.display = '';
  const row = (label, loaded) =>
    `<span class="slot-name">${label}</span>` +
    `<span class="slot-state">${loaded ? t('load.loaded') : t('load.loadingSeat')}</span>`;
  // The peer's seat names the peer's chosen display name when
  // they set one (net.peerName, from their hello — bot-loop #422:
  // the name travelled but these rows never showed it); our own
  // seat keeps the classic role + colour label.
  const hostLabel = peerSeatLabel(net.role === 'host' ? null : net.peerName, {
    fallback: t('load.blueHost'), named: t('load.blueNamed'),
  });
  netUi.loadSlotHost.innerHTML = row(hostLabel, m.blueLoaded);
  // M12: with an AI guest slot the red seat names the AI (it is
  // this same client's sim — it shows loaded the moment the
  // host's build verifies).
  const guestLabel = slotIsAi(net.guestSlot)
    ? t('load.redAi', { slot: slotLabel(net.guestSlot, slotStrings()) })
    : peerSeatLabel(net.role === 'host' ? net.peerName : null, {
      fallback: t('load.redGuest'), named: t('load.redNamed'),
    });
  netUi.loadSlotGuest.innerHTML = row(guestLabel, m.redLoaded);
}

function setLoadingStatus(text) {
  if (netUi && netUi.loadingStatus) netUi.loadingStatus.textContent = text;
}

/// Enter the loading phase (online): the room screen gives way to
/// the loading screen, both loaded flags start down, and the
/// cancellation timer starts ticking.
function enterLoading() {
  net.phase = 'starting';
  net.selfLoaded = false;
  net.peerLoaded = false;
  showOverlay(netUi.onlineOverlay, false);
  showOverlay(netUi.loadingOverlay, true);
  renderLoading();
  setLoadingStatus(t('load.status'));
  clearTimeout(net.loadTimer);
  net.loadTimer = setTimeout(() => cancelLoading('timeout'), LOAD_TIMEOUT_MS);
  updateNetStatus();
}

function hideLoading() {
  if (netUi) showOverlay(netUi.loadingOverlay, false);
}

/// This client finished loading (sim built, construction hash
/// verified): raise my flag on the loading screen.
function markSelfLoaded() {
  if (!net) return;
  net.selfLoaded = true;
  renderLoading();
}

/// The one cancellation message (addendum rule): a player left or
/// failed to load — the match is cancelled for everyone.
const matchCancelledMsg = () => t('load.matchCancelled');

/// Cancel a match that is still loading and return to the Lobby
/// Browser. `notify` tells the peer (its own cancel — or its
/// disconnect — needs no echo). Never a desync overlay, never a
/// half-started sim: the pending sim is simply dropped.
function cancelLoading(notify) {
  if (!net || net.phase !== 'starting') return;
  clearTimeout(net.loadTimer);
  if (notify && net.client) {
    try { net.client.send({ type: 'cancel' }); } catch { /* socket already gone */ }
  }
  hideLoading();
  openLobby(null);
  lobbyStatus(matchCancelledMsg());
}

// --- room-link consume-once --------------------------------------------------
// A room link is consumed exactly once per tab session: the boot
// that follows it joins the room; a RELOAD of the same tab must
// land on the Lobby Browser (the front door) — the game loads
// only when a match is actually entered. sessionStorage is the
// mark store: it survives reloads in the same tab and dies with
// the tab, which is exactly the wanted semantics.
const ROOM_LINK_MARK_KEY = 'skirmish2.roomLinkConsumed';

function readRoomLinkMark() {
  try { return sessionStorage.getItem(ROOM_LINK_MARK_KEY); } catch { return null; }
}

function writeRoomLinkMark(room) {
  try { sessionStorage.setItem(ROOM_LINK_MARK_KEY, room); } catch { /* storage off — the link just stays re-joinable */ }
}

/// Drop the room params (room/region/private, plus the short
/// link's `g` alias), the amigo param and the dono claim param
/// from the address bar without navigating. Boot arrivals are
/// consumed from the params exactly once (the marks above);
/// from the moment a room exists it lives in memory (net.room)
/// and syncRoomUrl — not this — owns the bar, keeping the
/// room's own link in it for as long as the tab is in the room.
function cleanPlayUrl() {
  try {
    const p = new URLSearchParams(location.search);
    if (!p.has('room') && !p.has('region') && !p.has('private') && !p.has('amigo') && !p.has('g') && !p.has('dono')) return;
    p.delete('room');
    p.delete('region');
    p.delete('private');
    p.delete('amigo');
    p.delete('g');
    p.delete('dono');
    const qs = p.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
  } catch { /* non-http(s) context — nothing to clean */ }
}

// --- amigo-link consume-once -------------------------------------------------
// The homepage's "Play a friend" button links to /play/?amigo=1:
// the visitor came to play a friend, so the boot lands them on
// the create-room view — one tap from making the room and sending
// its invite link. Consumed exactly once per tab session, like a
// room link: the mark lives in sessionStorage, so a RELOAD of the
// same tab lands on the plain Lobby Browser (the front door).
const AMIGO_MARK_KEY = 'skirmish2.amigoConsumed';

function readAmigoMark() {
  try { return sessionStorage.getItem(AMIGO_MARK_KEY); } catch { return null; }
}

function writeAmigoMark() {
  try { sessionStorage.setItem(AMIGO_MARK_KEY, '1'); } catch { /* storage off — the link just stays re-jumpable */ }
}

/// True when this boot should jump to the create view: the amigo
/// param is present and this tab has not consumed it yet.
function amigoIntent(search, consumed) {
  if (consumed) return false;
  return new URLSearchParams(search || '').get('amigo') === '1';
}

// --- dono-link consume-once --------------------------------------------------
// The homepage's invite box mints a room code before anyone has
// entered the game. The friend gets the short link (a guest
// join); the host gets "Enter this room and play" —
// /play/?dono=CODE. The claim boot runs the ORDINARY create
// flow (createGame) with the code as an override — same
// settings defaults, same connection, same room screen; the
// room is simply born with the homepage's code instead of a
// freshly minted one, on the region that code carries. The
// friend may ALREADY be waiting inside when the host claims:
// the hello handshake answers the first hello a client
// receives with its own (see onNetMessage), so the latecomer's
// arrival completes presence on both sides and the both-ready
// gate fires as usual — guest-first needs no special case.
// Consumed exactly once per tab session, like a room link: the
// mark stores the claimed code, so a RELOAD of this tab lands
// on the Lobby Browser instead of re-claiming; a different
// code in the same tab is a fresh claim.
const DONO_MARK_KEY = 'skirmish2.donoConsumed';

function readDonoMark() {
  try { return sessionStorage.getItem(DONO_MARK_KEY); } catch { return null; }
}

function writeDonoMark(code) {
  try { sessionStorage.setItem(DONO_MARK_KEY, code); } catch { /* storage off — the claim just stays repeatable */ }
}

/// The room code the next createGame call must use instead of
/// minting one (null when no claim is armed). The claim boot
/// sets it immediately before running the create flow;
/// createGame consumes it — one claim, one room.
let claimedRoomCode = null;

// --- the room's link in the address bar (roomurl, 2026-11-26) ---------------
// Claudio's direction: the game's link belongs IN the browser
// bar while you play, so copying the address shares the game —
// the bar shows the room's play URL for as long as this tab is
// in the room (lobby, loading, match), follows an auto-server
// migration to the new code, and returns to plain /play/ when
// the room is left. Two session marks make a RELOAD of that bar
// land back in the same room instead of the front door:
//   BAR_ROOM — the room the bar currently names (written by
//     syncRoomUrl itself, so it exists exactly while the bar
//     carries the link). The boot treats a ?room= arrival whose
//     code matches BAR_ROOM as a reload, not a fresh link click,
//     and lets it past the consume-once mark.
//   HOSTED_ROOM — the room this tab created (written by
//     createGame). A reload whose code matches BOTH marks
//     re-claims the host seat through the ordinary claim flow;
//     a private room instead lands on the create view with the
//     code still armed — its password lived only in memory, so
//     the host sets it again before the room reopens.
// A fresh link click (no BAR_ROOM match) keeps the consume-once
// rule untouched: the mark is written, the bar cleaned, and a
// later reload lands on the Lobby Browser.
const BAR_ROOM_KEY = 'skirmish2.barRoom';
const HOSTED_ROOM_KEY = 'skirmish2.hostedRoom';

function readBarRoomMark() {
  try { return sessionStorage.getItem(BAR_ROOM_KEY); } catch { return null; }
}

function readHostedMark() {
  try { return sessionStorage.getItem(HOSTED_ROOM_KEY); } catch { return null; }
}

function writeHostedMark(code) {
  try { sessionStorage.setItem(HOSTED_ROOM_KEY, code); } catch { /* storage off — a reload just rejoins as guest */ }
}

/// Keep the address bar equal to the room this tab is in: the
/// room's play URL while net.room stands, plain /play/ once it
/// is gone. Idempotent; called wherever the room changes
/// (openLobby, createGame, connectToRoom, migration).
function syncRoomUrl() {
  try {
    if (net && net.room) {
      const url = buildPlayUrl('/play/', net.room, net.region,
        { private: net.privacy === 'private' });
      if (location.pathname + location.search !== url) {
        history.replaceState(null, '', url);
      }
      sessionStorage.setItem(BAR_ROOM_KEY, net.room);
    } else {
      if (new URLSearchParams(location.search).has('room')) {
        history.replaceState(null, '', '/play/');
      }
      sessionStorage.removeItem(BAR_ROOM_KEY);
    }
  } catch { /* non-http(s) context / storage off — the bar just stays as it was */ }
}

// --- the handshake ---------------------------------------------------------

async function hostStartMatch() {
  // Fired by the both-ready gate (M10), never by a button: the
  // host's client starts the handshake the moment both players
  // are ready. The heavy load happens first, on the loading
  // screen; only a loaded host sends 'start'.
  if (!net || net.role !== 'host' || !net.peerPresent) return;
  if (net.phase !== 'lobby') return;
  enterLoading();
  const mine = net;
  try {
    await ensureGameLoaded((t) => { if (net === mine) setLoadingStatus(t); });
  } catch {
    if (net === mine) cancelLoading(true);
    return;
  }
  if (net !== mine || net.phase !== 'starting') return; // cancelled mid-load
  net.seed = (Math.random() * 0x7fffffff) >>> 0;
  // Package C: the host's victory settings build the host's sim
  // and ride the handshake, like the speed — the guest builds
  // from the same settings and the hash0 check verifies it.
  matchVictory = normalizeVictory(net.victory);
  // Teams T1: the host's team assignment (the room's guest-seat
  // team pick) rides the same handshake the same way.
  matchTeams = normalizeTeams(net.teams);
  // Teams T3b: the host's unlocked-teams toggle rides the same
  // handshake the same way (junk/absent = locked).
  matchTeamsUnlocked = normalizeTeamsUnlocked(net.teamsUnlocked);
  // MAP-02: the host's map-size pick rides the same handshake
  // the same way (junk/absent = Tiny).
  matchMapSize = normalizeMapSize(net.mapSize);
  net.pendingSim = buildMatchSim(net.seed, MODE_TAG.online, matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  net.client.send({
    type: 'start', seed: net.seed, hash0: net.pendingSim.state_hash(),
    speed: isGameSpeed(net.speed) ? net.speed : GAME_SPEED, // SIM-11: the host's setting paces both clients
    victory: { ...matchVictory }, // Package C: the host's victory settings
    teams: [...matchTeams], // Teams T1: the host's team assignment
    teamsUnlocked: matchTeamsUnlocked, // Teams T3b: the lock posture
    mapSize: matchMapSize, // MAP-02: the host's map-size pick
  });
  // The host's own build IS its verification — it is loaded.
  markSelfLoaded();
  setLoadingStatus(t('load.waitOpponent'));
  updateNetStatus();
}

async function guestHandleStart(msg) {
  // The host started: enter the loading phase and do the real
  // load here (WASM + artwork + world), then build the sim and
  // verify its construction hash against the host's.
  enterLoading();
  const mine = net;
  try {
    await ensureGameLoaded((t) => { if (net === mine) setLoadingStatus(t); });
  } catch {
    if (net === mine) {
      net.client.send({ type: 'start-abort', reason: 'load-failed' });
      cancelLoading(false);
    }
    return;
  }
  if (net !== mine || net.phase !== 'starting') return; // cancelled mid-load
  // Package C: build under the host's victory settings (an
  // older host sends none — plain Conquest stands, and the hash
  // check below still verifies the construction either way).
  net.victory = normalizeVictory(msg.victory);
  matchVictory = net.victory;
  // Teams T1: build under the host's team assignment the same
  // way (an older host sends none — distinct teams stand, and
  // junk normalizes to defaults, never to an accidental ally).
  net.teams = normalizeTeams(msg.teams);
  matchTeams = net.teams;
  // Teams T3b: build under the host's lock posture the same way
  // (an older host sends none — locked stands, and junk
  // normalizes to locked, never to an accidental unlock).
  net.teamsUnlocked = normalizeTeamsUnlocked(msg.teamsUnlocked);
  matchTeamsUnlocked = net.teamsUnlocked;
  // MAP-02: build under the host's map-size pick the same way
  // (an older host sends none — Tiny stands, and junk
  // normalizes to Tiny, never to an accidental larger map).
  net.mapSize = normalizeMapSize(msg.mapSize);
  matchMapSize = net.mapSize;
  const candidate = buildMatchSim(msg.seed, MODE_TAG.online, matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  if (candidate.state_hash() !== msg.hash0) {
    // Same seed, different construction hash: the two builds
    // disagree — lockstep would desync on turn 0. That is a
    // failed load: refuse and cancel cleanly for everyone.
    net.client.send({ type: 'start-abort', reason: 'build-mismatch' });
    cancelLoading(false);
    return;
  }
  net.seed = msg.seed;
  // SIM-11: adopt the host's match speed (older hosts send none —
  // the standard speed stands). Both sessions pace from this value.
  net.speed = isGameSpeed(msg.speed) ? msg.speed : GAME_SPEED;
  net.pendingSim = candidate;
  markSelfLoaded();
  // start-ack IS the loaded signal (M10): the sim is built and
  // the construction hash verified. The host sends 'go' only
  // once both loaded signals are in.
  net.client.send({ type: 'start-ack' });
  setLoadingStatus(t('load.waitHost'));
}

// --- M12: the AI guest slot --------------------------------------
//
// With the guest seat filled by an AI, no second client exists —
// so there is no handshake and no lockstep session. The room
// screen and the loading screen are genuinely the online ones
// (that is the point: the host runs the full flow alone), and
// the match itself is a LOCAL match against the in-sim scripted
// AI at the chosen difficulty, recorded like a local match.

async function hostStartAiMatch() {
  // Fired by the host-only ready gate when the slot is an AI.
  if (!net || net.role !== 'host' || net.phase !== 'lobby') return;
  const mode = slotAiMode(net.guestSlot);
  if (!mode) return;
  enterLoading();
  const mine = net;
  try {
    await ensureGameLoaded((t) => { if (net === mine) setLoadingStatus(t); });
  } catch {
    if (net === mine) cancelLoading(true);
    return;
  }
  if (net !== mine || net.phase !== 'starting') return; // cancelled mid-load
  net.seed = (Math.random() * 0x7fffffff) >>> 0;
  matchVictory = normalizeVictory(net.victory);
  // Teams T1: an AI seat is an opponent by construction — the
  // room's team pick never applies here, whatever it says.
  matchTeams = [...TEAMS_DEFAULT];
  // Teams T3b: an AI-room match likewise always builds locked —
  // the room's unlocked toggle is a human-guest-seat surface,
  // like the team pick beside it.
  matchTeamsUnlocked = false;
  // MAP-02: an AI-room match DOES take the host's map-size pick
  // — the size is a property of the map, not of the guest seat.
  matchMapSize = normalizeMapSize(net.mapSize);
  net.pendingSim = buildMatchSim(net.seed, MODE_TAG[mode], matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  // The host's own build is its verification — and the AI seat
  // counts as loaded the moment that build verifies: there is
  // no second load to wait for.
  markSelfLoaded();
  net.peerLoaded = true;
  renderLoading();
  setLoadingStatus(t('load.starting'));
  beginAiMatch(mode);
}

/// The loading phase ends: the room dissolves (its socket
/// closes, the directory entry goes with it) and the verified
/// sim becomes a local match under the aiRoom marker.
function beginAiMatch(mode) {
  const seed = net.seed;
  const speed = isGameSpeed(net.speed) ? net.speed : GAME_SPEED;
  const candidate = net.pendingSim;
  net.pendingSim = null;
  // The room's life is over: mark it ended BEFORE teardown
  // closes its socket, so the close event can never be read as
  // a peer dropping out of the loading phase.
  net.phase = 'ended';
  teardownNet(); // clears the load timer, closes the room socket
  aiRoom = { mode, seed, speed, victory: { ...matchVictory }, teams: [...matchTeams], teamsUnlocked: matchTeamsUnlocked, mapSize: matchMapSize };
  adoptAiMatch(candidate, mode, seed);
}

/// Put an AI-room match on screen: the same per-match resets an
/// online match gets (adoptSim), then the local corrections —
/// the frame loop must run the AI modes' Conquest check (not
/// the online path), and the replay records like a local match
/// (one seat, the AI difficulty's mode tag).
function adoptAiMatch(candidate, mode, seed) {
  adoptSim(candidate, 0);
  builtMode = mode;
  // SIM-11: the AI-room match paces at the room's chosen speed (the
  // aiRoom marker carries it; a Restart keeps the same speed).
  matchSpeed = aiRoom && isGameSpeed(aiRoom.speed) ? aiRoom.speed : GAME_SPEED;
  localRecorder = createRecorder({
    seed, modeTag: MODE_TAG[mode], seats: [0], view: 0, speed: matchSpeed,
    ...victoryMeta(matchVictory),
    ...teamMeta(matchTeams, matchTeamsUnlocked),
    ...sizeMeta(matchMapSize), // MAP-02
  });
  setInMatch(true); // the match begins: the game appears
  setPaused(false);
  playing = true;
}

/// Pause-menu / end-overlay Restart for an AI-room match: the
/// same configuration again — same seed, same AI difficulty,
/// same victory settings — exactly what Restart means for a
/// local match.
function restartAiMatch() {
  if (!aiRoom) return;
  const { mode, seed } = aiRoom;
  matchVictory = normalizeVictory(aiRoom.victory);
  matchTeams = normalizeTeams(aiRoom.teams);
  matchTeamsUnlocked = normalizeTeamsUnlocked(aiRoom.teamsUnlocked);
  matchMapSize = normalizeMapSize(aiRoom.mapSize);
  adoptAiMatch(buildMatchSim(seed, MODE_TAG[mode], matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize), mode, seed);
}

function beginOnlineMatch() {
  // Both loaded signals are in and 'go' has flown: the loading
  // phase ends here, for both roles.
  clearTimeout(net.loadTimer);
  hideLoading();
  setInMatch(true); // 'go': the game appears
  const owner = net.role === 'host' ? 0 : 2;
  adoptSim(net.pendingSim, owner);
  net.pendingSim = null;
  net.recorder = createRecorder({
    seed: net.seed, modeTag: MODE_TAG.online, region: net.region,
    seats: [0, 2], view: owner,
    speed: isGameSpeed(net.speed) ? net.speed : GAME_SPEED, // SIM-11
    ...victoryMeta(matchVictory), // Package C
    ...teamMeta(matchTeams, matchTeamsUnlocked), // Teams T1 + T3b
    ...sizeMeta(matchMapSize), // MAP-02
  });
  net.session = makeNetSession();
  net.phase = 'playing';
  startChatLink();
  stopLobbyBrowser();
  showOverlay(netUi.onlineOverlay, false);
  setPaused(false);
  playing = true;
  updateNetStatus();
  refreshNetPing();
  return net.session;
}

// --- M10: the room screen --------------------------------------------
//
// Two seats, their ready states, one Start button per player
// (toggle ready). The pure gates live in play/room.js; this is
// the DOM + state half.

/// Admission from THIS client's seat (host: the peer's; guest:
/// my own) — the value the ready gate consumes.
function myAdmitted() {
  if (!net) return false;
  return net.role === 'host'
    ? peerAdmitted({ privacy: net.privacy, peerPwOk: net.peerPwOk })
    : guestAdmitted({ isPrivate: net.privacy === 'private', pwState: net.pwState });
}

/// i18n: the localized label sets the pure room/lobby modules
/// take (their own defaults are the English originals).
function slotStrings() {
  return {
    open: t('slot.open'), closed: t('slot.closed'),
    aiEasy: t('mode.aiEasy'), aiNormal: t('mode.aiNormal'),
  };
}
function roomConfigStrings() {
  return {
    slot: slotStrings(),
    you: t('room.you'),
    format: (guest, speed, victory) => t('room.config', { guest, speed, victory }),
    teamAlly: t('room.teamAlly'), // Teams T1: the allied segment
    teamsUnlocked: t('room.teamsUnlocked'), // Teams T3b: the unlocked segment
  };
}
function lobbyStrings() {
  return {
    unknownServer: t('lobby.unknownServer'),
    titleFmt: (region) => t('lobby.titleAuto', { region }),
    mapName: t('map.arabia'),
  };
}

// The invite link, built on demand from in-memory room state —
// never read from the address bar, which is kept room-free so a
// reload lands on the Lobby Browser (the consume-once rule).
// Every surface that shows or sends the link (the room screen's
// read-only field, Copy, Share) goes through here so they can
// never disagree.
function refreshInviteLink() {
  if (net && net.room) {
    // The SHORT link (glink): site root + the room code, nothing
    // else — the code carries the region, and a private room's
    // guest is asked for the password by the host's 'pw-req'
    // handshake even without a private flag on the link, so one
    // link form serves every room.
    net.roomLinkValue = buildShortUrl(location.origin, net.room);
  }
  if (netUi && netUi.inviteLinkInput) {
    netUi.inviteLinkInput.value = (net && net.roomLinkValue) || '';
  }
  return (net && net.roomLinkValue) || '';
}

// Native sharing (the phone share sheet, the OS share dialog) is
// a MAY: where navigator.share does not exist the Share button
// stays hidden and Copy is the whole surface.
function shareSupported() {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

function renderRoom() {
  if (!netUi || !netUi.roomSection) return;
  const inRoom = !!(net && net.room);
  netUi.roomSection.hidden = !inRoom;
  updateLobbyClose(); // entering/leaving a room changes where the ✕ leads
  if (!inRoom) return;
  const isHost = net.role === 'host';
  const priv = net.privacy === 'private';
  const slot = net.guestSlot || 'open';
  const aiSlot = isHost && slotIsAi(slot);
  const hostReady = isHost ? net.selfReady : net.peerReady;
  // M12: the AI seat always counts as ready.
  const guestReady = aiSlot ? true : (isHost ? net.peerReady : net.selfReady);
  let hostState;
  let guestState;
  if (isHost) hostState = t('room.you');
  else hostState = (net.peerPresent || net.hostSeen) ? t('room.here') : t('room.waiting');
  if (!isHost) {
    guestState = priv && net.pwState !== 'ok' ? t('room.youPw') : t('room.you');
  } else if (aiSlot) {
    guestState = slotLabel(slot, slotStrings());
  } else if (slot === 'closed') {
    guestState = t('room.closedState');
  } else if (net.peerPwOk || net.peerPresent) {
    guestState = t('room.here');
  } else if (net.doorGuest) {
    guestState = t('room.atDoor');
  } else {
    guestState = t('room.waitingGuest');
  }
  const badge = (r) => (r ? ` · <span class="slot-ready">${t('room.readyBadge')}</span>` : '');
  // The peer's seat names the peer's chosen display name when
  // they set one (net.peerName, from their hello — bot-loop #422);
  // our own seat keeps the classic role + colour label.
  const hostSeatLabel = peerSeatLabel(isHost ? null : net.peerName, {
    fallback: t('room.hostSeat'), named: t('room.hostSeatNamed'),
  });
  const guestSeatLabel = peerSeatLabel(isHost ? net.peerName : null, {
    fallback: t('room.guestSeat'), named: t('room.guestSeatNamed'),
  });
  netUi.slotHost.innerHTML =
    '<span class="slot-dot dot-blue"></span>' +
    `<span class="slot-name">${hostSeatLabel}</span>` +
    `<span class="slot-state">${hostState}${badge(hostReady)}</span>`;
  netUi.slotGuest.innerHTML =
    '<span class="slot-dot dot-red"></span>' +
    `<span class="slot-name">${guestSeatLabel}</span>` +
    `<span class="slot-state">${guestState}${badge(guestReady)}</span>`;
  // M12: the configuration summary — the game's fixed facts
  // plus the guest seat, from the viewer's own side of it.
  if (netUi.roomConfigLine) {
    netUi.roomConfigLine.textContent = roomConfigText({
      guestSlot: slot, selfIsGuest: !isHost,
      speed: isGameSpeed(net.speed) ? net.speed : GAME_SPEED, // SIM-11
      victory: victoryLabel(net.victory), // Package C
      teamPick: teamPickForTeams(net.teams), // Teams T1
      teamsUnlocked: normalizeTeamsUnlocked(net.teamsUnlocked), // Teams T3b
      mapSize: normalizeMapSize(net.mapSize), // MAP-02
      mapSizeLabel: mapSizeLabel(net.mapSize), // MAP-02
    }, roomConfigStrings());
  }
  // Auto-server: the room's server line — the region the room
  // sits on; once the pair decision has actually run (stayed or
  // moved) it reads as automatic, best for both. autoBest is
  // only ever set BY a decision, so the silent-fallback case
  // (a table that measured nothing) keeps the plain line.
  if (netUi.roomServerLine) {
    const region = regionName(net.region);
    netUi.roomServerLine.textContent = net.autoBest
      ? t('room.serverAuto', { region })
      : t('room.server', { region });
  }
  // M12: the guest-seat selector is the host's alone, and it
  // locks while a human guest is present (or at the door): the
  // seat cannot be reconfigured out from under a person.
  if (netUi.slotControlRow) {
    netUi.slotControlRow.hidden = !isHost;
    if (netUi.roomGuestSlot) {
      netUi.roomGuestSlot.value = slot;
      netUi.roomGuestSlot.disabled = net.phase !== 'lobby'
        || !!net.peerPresent || !!net.doorGuest;
    }
  }
  // Teams T1: the guest seat's team pick — the host's alone,
  // beside the guest-seat selector, with the same lock (the pick
  // cannot change out from under a present guest; the guest
  // adopts the binding copy from 'start' in any case). It shows
  // only for a human guest seat: an AI seat is an opponent by
  // construction and a closed seat has nobody to team with.
  if (netUi.teamControlRow) {
    netUi.teamControlRow.hidden = !isHost || slotIsAi(slot) || slot === 'closed';
    if (netUi.roomGuestTeam) {
      netUi.roomGuestTeam.value = teamPickForTeams(net.teams);
      netUi.roomGuestTeam.disabled = net.phase !== 'lobby'
        || !!net.peerPresent || !!net.doorGuest;
    }
  }
  // Teams T3b: the unlocked-teams toggle — the host's alone,
  // beside the team pick, with the same visibility and lock (the
  // posture cannot change out from under a present guest; the
  // guest adopts the binding copy from 'start' in any case). It
  // shows only for a human guest seat, for the same reason the
  // team pick does.
  if (netUi.unlockedControlRow) {
    netUi.unlockedControlRow.hidden = !isHost || slotIsAi(slot) || slot === 'closed';
    if (netUi.roomTeamsUnlocked) {
      netUi.roomTeamsUnlocked.checked = normalizeTeamsUnlocked(net.teamsUnlocked);
      netUi.roomTeamsUnlocked.disabled = net.phase !== 'lobby'
        || !!net.peerPresent || !!net.doorGuest;
    }
  }
  // The listed lines describe an OPEN seat; a sealed seat is
  // explained by the configuration line instead.
  netUi.roomListedLine.hidden = priv || slotSealed(slot);
  netUi.roomPrivateLine.hidden = !priv || slotSealed(slot);
  // The password prompt belongs to a guest of a private room who
  // is not in yet.
  const showPw = !isHost && priv && net.pwState !== 'ok';
  netUi.pwRow.hidden = !showPw;
  const showPwNote = showPw && net.pwState === 'wrong';
  netUi.pwNote.hidden = !showPwNote;
  if (showPwNote) netUi.pwNote.textContent = t('status.incorrectPw');
  // The Start toggle: live only for an admitted player with an
  // admitted, present peer — or, with an AI seat, for the host
  // alone (the AI always counts as ready).
  const can = canToggleReady({
    phase: net.phase, peerPresent: net.peerPresent, admitted: myAdmitted(),
    guestSlot: slot,
  });
  netUi.readyBtn.disabled = !can;
  netUi.readyBtn.textContent = net.selfReady ? t('room.readyCancel') : t('room.start');
  netUi.readyBtn.classList.toggle('active', !!net.selfReady);
  // The invite panel: the read-only field carries the current
  // link on every render, and the Share button exists only
  // where the browser offers native sharing.
  refreshInviteLink();
  if (netUi.shareLinkBtn) netUi.shareLinkBtn.hidden = !shareSupported();
  updateRoomClosedPanel();
}

/// roomurl: the late-opener landing inside the room screen. It
/// shows exactly while this room is closed to us (closedNotice
/// set) and nobody has arrived since — presence dissolves it,
/// because a room with a peer in it is a live room again. The
/// two buttons are the way out: make a fresh room, or browse.
function updateRoomClosedPanel() {
  if (!netUi || !netUi.roomClosedPanel) return;
  const show = !!(net && net.room && net.closedNotice && !net.peerPresent);
  netUi.roomClosedPanel.hidden = !show;
  if (show && netUi.roomClosedText) {
    netUi.roomClosedText.textContent = t(
      net.closedNotice === 'underway' ? 'room.closedUnderway'
        : net.closedNotice === 'full' ? 'room.closedFull'
          : 'room.closedWaiting');
  }
}

/// The both-ready rule (host side only — startGate enforces it):
/// when both flags are up, the host's client initiates the start
/// handshake by itself. Un-readying before that simply keeps the
/// gate closed. M12: with an AI guest slot the gate is the host's
/// ready alone, and firing it starts the AI match instead — no
/// handshake exists to send.
function maybeStartMatch() {
  if (!net) return;
  if (startGate({
    role: net.role,
    phase: net.phase,
    peerPresent: net.peerPresent,
    admitted: myAdmitted(),
    selfReady: net.selfReady,
    peerReady: net.peerReady,
    guestSlot: net.guestSlot,
  })) {
    if (slotIsAi(net.guestSlot)) hostStartAiMatch();
    else hostStartMatch();
  }
}

function toggleReady() {
  if (!net || net.phase !== 'lobby') return;
  if (!canToggleReady({
    phase: net.phase, peerPresent: net.peerPresent, admitted: myAdmitted(),
    guestSlot: net.guestSlot,
  })) return;
  net.selfReady = !net.selfReady;
  // Start (2026-10-23): readying up IS this player's Play gesture
  // — capture fullscreen + pointer lock now; the match itself
  // begins at 'go', a network moment with no gesture to spend.
  if (net.selfReady) enterGameCapture();
  net.client.send({ type: 'ready', ready: net.selfReady });
  renderRoom();
  // The status line follows the toggle: a player who has
  // readied was still told "Press Start when you are ready"
  // (the guest's line in the 2026-11-26 screenshot) while
  // already waiting. Say what is true now; un-readying
  // restores the presence line.
  if (net.peerPresent) {
    if (net.selfReady) {
      lobbyStatus(t('status.youReady'));
    } else {
      lobbyStatus(t(net.role === 'host' ? 'status.opponentHere' : 'status.connected'));
    }
  }
  maybeStartMatch();
}

/// Guest: send the typed password to the host for checking. The
/// verdict comes back as pw-ok / pw-no; until pw-ok this client
/// is not present, cannot ready, and the host cannot start.
function submitPassword() {
  if (!net || !netUi.pwInput) return;
  const pw = netUi.pwInput.value;
  if (!pw) return;
  netUi.pwInput.value = '';
  net.pwState = 'sent';
  net.client.send({ type: 'pw', pw });
  lobbyStatus(t('status.checkingPw'));
  renderRoom();
}

// --- Auto-server: the pair's best region -----------------------------------
//
// Claudio's rule (2026-11-26): when both players are in a room,
// the game itself puts BOTH on the server that is best for the
// pair — nobody picks. The room is born on the host's region,
// but presence triggers one probe sweep per client (~1.5 s,
// parallel, never blocking the room): each side measures every
// region with the ordinary probe and shares its table ('pings').
// The HOST decides (bestRegionForPair: minimize the worse
// player's ping) and either stays — the room's server line then
// reads as automatic, best for both — or moves the room ONCE to
// the better region ('migrate'): same room suffix under the new
// region's prefix char, both clients reconnect with their same
// role, name and settings, ready flags reset. A private room's
// admitted guest is not asked for the password again: the
// migrate carries a one-time nonce its post-move hello presents
// (the host admits it exactly like pw-ok — see the hello case).
// The exchange is best-effort by design: a peer whose table
// never arrives (older client, failed probe) leaves today's
// behaviour untouched — the room stays on its region and
// ready/start are never blocked on any of this.

/// Presence completed in the lobby: share this client's ping
/// table with the current peer if the exchange still owes it.
/// Idempotent — every lobby message lands here via onNetMessage,
/// and the flags make repeats free. The sweep itself runs once
/// per room (my pings do not change because the peer did); a
/// later peer in the same room is re-shared the cached table.
function kickAutoServer() {
  if (!net || net.phase !== 'lobby' || !net.room) return;
  if (!net.peerPresent || !myAdmitted()) return;
  if (net.autoMigrated || net.autoProbing || net.autoTableSent) return;
  if (slotIsAi(net.guestSlot) || slotSealed(net.guestSlot)) return;
  if (net.autoPings) {
    net.autoTableSent = true;
    if (net.client) net.client.send({ type: 'pings', table: net.autoPings });
    maybeDecideAutoServer();
    return;
  }
  net.autoProbing = true;
  const mine = net;
  probeAllRegions({ relayHttp: RELAY_HTTP }).then((table) => {
    if (!net || net !== mine) return;
    net.autoProbing = false;
    // The room moved (or the match left the lobby) while the
    // sweep ran: the table describes a room that no longer
    // exists in this form — drop it.
    if (net.autoMigrated || net.phase !== 'lobby') return;
    // A sweep that measured NOTHING (every region null) is
    // almost always cold probe rooms missing the budget from
    // a slow vantage point, not a truly unreachable relay —
    // and sharing it would close the pair decision on no
    // basis, forever (the autoserver live defect, 2026-11-26).
    // Withhold it and retry ONCE per pairing after a short
    // delay; if the retry also measures nothing, the ordinary
    // path below proceeds and today's silent fallback stands.
    const measuredNothing = Object.values(table).every((v) => v == null);
    if (measuredNothing && !net.autoRetried) {
      net.autoRetried = true;
      setTimeout(() => {
        if (net && net === mine) kickAutoServer();
      }, 2000);
      return;
    }
    net.autoPings = table;
    net.autoTableSent = true;
    if (net.client) net.client.send({ type: 'pings', table });
    maybeDecideAutoServer();
  }).catch(() => {
    if (net && net === mine) net.autoProbing = false;
  });
}

/// Host only, and only with both tables in: pick the pair's best
/// region and act on it — stay (mark the server automatic) or
/// spend the one migration. A table that measured nothing is no
/// basis for a decision: close the exchange silently and keep
/// today's behaviour (the room's original region).
function maybeDecideAutoServer() {
  if (!net || net.role !== 'host' || net.phase !== 'lobby') return;
  if (net.autoServerDone || net.autoMigrated) return;
  if (!net.autoPings || !net.peerPings) return;
  const best = bestRegionForPair(net.autoPings, net.peerPings);
  net.autoServerDone = true;
  if (!best) return; // no basis: closed silently — plain line, no confirmation
  if (best === net.region) {
    net.autoBest = net.region;
    // Confirm the stay, so the guest's room screen shows the
    // server as automatic/best-for-both too (the pw-ok pattern:
    // a one-word verdict for a decision the peer cannot see).
    net.client.send({ type: 'server-ok', region: net.region });
    renderRoom();
    return;
  }
  const code = roomCodeForRegion(net.room, best);
  if (!code) return;
  net.autoBest = best;
  // The nonce rides every migrate (public rooms ignore it); for
  // a private room it is the admitted guest's pass on the new
  // region — minted here, held only in the two clients' memory.
  net.migrateNonce = makeMigrateNonce();
  net.client.send({
    type: 'migrate', region: best, code, nonce: net.migrateNonce,
  });
  applyMigration(best, code);
}

/// Move this client to the room's new region/code — the host
/// from its own decision, the guest from the host's 'migrate'.
/// One-time per room session (autoMigrated is the spend flag,
/// and the decision that leads here already closed the exchange),
/// and never once the match has left the lobby. The reconnect
/// reuses connectToRoom wholesale: same role, same name, same
/// room settings — only the region and the code change. Ready
/// flags reset (clean state on the new server), presence clears
/// until the hellos cross again, and a private guest keeps its
/// admission: its pwState stays 'ok' and its next hello carries
/// the nonce (net.migrateNonce, set by the caller on the guest).
function applyMigration(region, code) {
  if (!net || net.phase !== 'lobby' || net.autoMigrated) return;
  net.autoMigrated = true;
  net.autoServerDone = true;
  net.autoBest = region;
  net.selfReady = false;
  net.peerReady = false;
  net.peerPresent = false;
  net.helloReplied = false;
  net.hostSeen = false;
  net.doorGuest = false;
  // Host side of a private room: the old region's pw-ok does
  // not carry over — on the new region the guest is admitted by
  // the migration nonce in its hello, and by nothing else (the
  // nonce is load-bearing, not a courtesy). The guest's own
  // pwState stays 'ok': it never re-types the password.
  net.peerPwOk = false;
  const stale = net.client;
  net.region = region;
  net.room = code;
  net.roomLinkValue = buildShortUrl(location.origin, code);
  // The stale socket's late frames (its 'peer-left', its close)
  // must never touch the new connection: connectToRoom's
  // handlers only answer for the CURRENT net.client, and the
  // socket replaced below is no longer it.
  if (stale) stale.close();
  lobbyStatus(t('status.serverMoved', { region: regionName(region) }));
  connectToRoom();
  renderRoom();
  updateNetStatus();
}

// --- rejoin ------------------------------------------------------------------

async function rejoinFromResync(msg) {
  // The remaining peer transferred the full recorded stream: this
  // client rebuilds the sim from the seed and fast-forwards it,
  // chunked so the page stays alive, then both sides resume from
  // the frontier via startAt/rebase.
  // A rejoin can land on a client whose game never loaded in this
  // page (fresh tab on the same link): go through the same load
  // gate as every other entry — WasmSim and the building art
  // (settled, capped) — before rebuilding.
  try {
    await ensureGameLoaded();
  } catch {
    lobbyStatus(t('status.rebuildFail'));
    return;
  }
  net.phase = 'rebuilding';
  net.seed = msg.seed;
  const slot = typeof msg.yourSlot === 'number' ? msg.yourSlot : 1;
  net.role = slot === 0 ? 'host' : 'guest';
  const owner = slot === 0 ? 0 : 2;
  lobbyStatus(t('status.rebuilding'));
  showOverlay(netUi.onlineOverlay, true);
  // Package C: the rebuild must run under the match's victory
  // settings (the resync carries them) or every Regicide / Sudden
  // Death / timed match would silently rebuild as Conquest and
  // desync from the frontier.
  net.victory = normalizeVictory(msg.victory);
  matchVictory = net.victory;
  // Teams T1: the rebuild must equally run under the match's
  // team assignment (the resync carries it) or an allied match
  // would rebuild as distinct teams and desync the same way.
  net.teams = normalizeTeams(msg.teams);
  matchTeams = net.teams;
  // Teams T3b: the rebuild must equally run under the match's
  // lock posture (the resync carries it) or an unlocked match
  // would rebuild locked and desync the same way (the stance
  // table's hash bytes differ by construction).
  net.teamsUnlocked = normalizeTeamsUnlocked(msg.teamsUnlocked);
  matchTeamsUnlocked = net.teamsUnlocked;
  // MAP-02: the rebuild must equally run under the match's map
  // size (the resync carries it) or a sized match would rebuild
  // as Tiny and desync the same way (the grid dimensions differ
  // by construction).
  net.mapSize = normalizeMapSize(msg.mapSize);
  matchMapSize = net.mapSize;
  const fresh = buildMatchSim(msg.seed, MODE_TAG.online, matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  adoptSim(fresh, owner);
  const byTick = new Map();
  for (const e of msg.events || []) byTick.set(e.tick, e);
  const total = msg.ticks || 0;
  for (let t = 0; t < total; t++) {
    const e = byTick.get(t);
    if (e) {
      for (const c of e.s0) netApplyCommand(sim, c, 0, (o) => netTcIdOf(sim, o));
      if (e.s1) for (const c of e.s1) netApplyCommand(sim, c, 2, (o) => netTcIdOf(sim, o));
    }
    sim.tick();
    if (t % 600 === 599) await new Promise((r) => setTimeout(r, 0));
  }
  net.recorder = createRecorder({
    seed: net.seed, modeTag: MODE_TAG.online, region: net.region,
    seats: [0, 2], view: owner,
    speed: isGameSpeed(net.speed) ? net.speed : GAME_SPEED,
    ...victoryMeta(matchVictory), // Package C
    ...teamMeta(matchTeams, matchTeamsUnlocked), // Teams T1 + T3b
    ...sizeMeta(matchMapSize), // MAP-02
  });
  net.recorder.seed(msg.events || []);
  net.session = makeNetSession();
  net.resyncDelay = msg.delay || NET_DELAY_TURNS;
  net.client.send({ type: 'resync-done' });
  lobbyStatus(t('status.rebuilt'));
}

/// Send a hello in this client's current posture (host extras,
/// migrated-guest nonce) — the same frame the hello reply sends.
/// Used by the departure re-invite in onPeerGone (roomurl2).
function sendHello() {
  if (!net || !net.client) return;
  net.client.send({
    type: 'hello', v: 1, role: net.role, name: myName(),
    ...(net.role === 'host' ? {
      victory: { ...matchVictory },
      teams: [...matchTeams],
      teamsUnlocked: matchTeamsUnlocked,
      mapSize: matchMapSize, // MAP-02: the match's map size
    } : {}),
    ...(net.role === 'guest' && net.migrateNonce
      ? { nonce: net.migrateNonce } : {}),
  });
}

function sendResync() {
  if (!net || !net.session || !net.recorder) return;
  // NET-02: the snapshot pairs a tick count with the recorded
  // event stream — both are only defined at a turn boundary,
  // and execution inside a turn is incremental now, so settle
  // any in-flight turn first (its commands join the stream and
  // the tick count lands on the boundary).
  net.session.settleTurn();
  const snapshot = net.recorder.finish({ result: 'ongoing', ticks: sim.tick_count() });
  net.client.send({
    type: 'resync',
    seed: net.seed,
    ticks: sim.tick_count(),
    delay: net.session.state().delay,
    yourSlot: net.role === 'host' ? 1 : 0,
    events: snapshot.events,
    victory: { ...matchVictory }, // Package C: the match's settings, for the rebuild
    teams: [...matchTeams], // Teams T1: the match's team assignment, for the rebuild
    teamsUnlocked: matchTeamsUnlocked, // Teams T3b: the match's lock posture, for the rebuild
    mapSize: matchMapSize, // MAP-02: the match's map size, for the rebuild
  });
}

function onPeerGone(reinvite = false) {
  if (!net) return;
  if (net.phase === 'playing') {
    // The direct chat dies with the peer's seat; a rejoin
    // starts a fresh link at the resume handshake.
    stopChatLink();
    net.phase = 'peer-left';
    net.peerLeftAt = Date.now();
    // roomurl2: the departure notice is PROOF the seat is empty,
    // and the peer itself may already have returned on the same
    // link and knocked before the notice landed (its hello was
    // answered in-progress while we still showed 'playing').
    // Re-invite with a fresh hello: the waiting returner answers
    // it, and that hello takes the peer-left resync branch. A
    // peer that has not returned yet simply never hears it.
    if (reinvite) sendHello();
    updateNetStatus();
    showOverlay(netUi.peerOverlay, true);
    if (netUi.claimBtn) netUi.claimBtn.disabled = true;
    clearInterval(net.graceTimer);
    net.graceTimer = setInterval(() => {
      if (!net || net.phase !== 'peer-left') {
        clearInterval(net.graceTimer);
        return;
      }
      const left = Math.max(0, Math.ceil(
        (REJOIN_GRACE_MS - (Date.now() - net.peerLeftAt)) / 1000));
      if (netUi.peerDetail) {
        netUi.peerDetail.textContent = left > 0
          ? t('peer.detailGrace', { secs: left })
          : t('peer.detailClosed');
      }
      if (left <= 0 && netUi.claimBtn) netUi.claimBtn.disabled = false;
    }, 250);
  } else if (net.phase === 'starting') {
    // M10: a disconnect during LOADING cancels the match for
    // everyone — no dead screen, no half-started sim; the
    // remaining player lands back in the Lobby Browser with the
    // cancellation message.
    cancelLoading(false);
  } else if (net.phase === 'lobby') {
    net.peerPresent = false;
    net.peerGone = false;
    // M10: a guest who leaves takes both ready flags down — the
    // host must press Start again for the next guest.
    net.peerReady = false;
    net.selfReady = false;
    net.peerPwOk = false;
    net.doorGuest = false;
    // roomurl2: a REJOINING peer's fresh hello earns no reply
    // while our one reply is spent — it then waits forever on
    // "Joining the room…" (live proof 2026-11-26: a reloaded
    // guest never regained presence). The departure re-opens the
    // reply, and the re-invite covers the lag order too (the
    // returner's hello arriving BEFORE this notice): the waiting
    // returner hears the fresh hello and answers it.
    if (reinvite) {
      net.helloReplied = false;
      sendHello();
    }
    lobbyStatus(t('status.opponentLeft'));
    renderRoom();
    updateNetStatus();
  }
}

/// The peer was declared gone, but its turn traffic is flowing
/// again — so it never actually left (the peer-left came from a
/// zombie socket's late error, or the stall fallback fired on a
/// long-backgrounded tab that has since resumed). Every message
/// a dead socket ever sent precedes its close at the relay, so
/// bundle/hash traffic arriving while this client is in
/// 'peer-left' can only come from a live peer: cancel the grace
/// and play on. (A peer that genuinely REJOINS arrives on a new
/// socket and sends a hello first — that path goes through
/// sendResync, not through here, because a rebuilding peer sends
/// no turn traffic until it has resumed.)
function onPeerBack() {
  if (!net || net.phase !== 'peer-left') return;
  net.phase = 'playing';
  net.peerGone = false;
  clearInterval(net.graceTimer);
  clearTimeout(netStallTimer);
  netStallTimer = null;
  showOverlay(netUi.peerOverlay, false);
  flash(t('flash.reconnectedPeer'));
  updateNetStatus();
}

// --- P2P chat (2026-10-24, Claudio) ---------------------------------
//
// DE-style chat between the two players of an online match,
// direct browser-to-browser over an encrypted WebRTC data
// channel (play/chat.js). NOTHING about a message — text or
// taunt code — ever rides the relay socket, is written to
// storage, enters the replay, or reaches telemetry: the relay
// carries only the WebRTC signaling handshake ('rtc'), the
// same dumb-pipe treatment every lobby message gets. When the
// direct channel cannot be established the chat fails closed
// with one plain line — there is no relay fallback. The link
// lives and dies with the match: started when play begins
// (and again on a rejoin resume), closed on teardown and on
// the peer leaving. AI-room and local matches have no peer
// and never create one.

let chatLink = null;
let chatEls = null; // { log, box, codes, input } once grabbed
const CHAT_MAX_LINES = 6;

function chatElements() {
  if (chatEls) return chatEls;
  const log = document.getElementById('chat-log');
  const box = document.getElementById('chat-box');
  const codes = document.getElementById('chat-codes');
  const input = document.getElementById('chat-input');
  if (!log || !box || !codes || !input) return null;
  // The taunt code list lives in the chat box itself (Claudio's
  // subtraction rule: no help page, no menu entry): code =
  // phrase, shown while the input is open. Plain text only.
  codes.textContent = TAUNT_CODES
    .map((code) => `${code} ${TAUNTS[code]}`)
    .join('   ·   ');
  input.placeholder = t('chat.placeholder');
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return; // closed: keys are the game's again
    // The input owns its keys while open: nothing typed here
    // may pan the camera, fire a hotkey, or leave fullscreen.
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      submitChatInput();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeChatInput();
    }
  });
  chatEls = { log, box, codes, input };
  return chatEls;
}

function chatInputOpen() {
  const els = chatElements();
  return !!els && !els.box.hidden;
}

function openChatInput() {
  const els = chatElements();
  if (!els || !chatLink) return;
  if (!chatLink.open) {
    // Still connecting: wait in silence. Failed or closed:
    // fail closed, said plainly once per attempt — there is
    // no lesser channel to offer instead.
    if (chatLink.state() !== 'connecting') flash(t('chat.unavailable'));
    return;
  }
  els.box.hidden = false;
  els.input.value = '';
  els.input.focus();
  syncCaptureOverlay(); // the open chat box covers the pill and swallows the keys
}

function closeChatInput() {
  const els = chatElements();
  if (!els) return;
  els.box.hidden = true;
  if (typeof els.input.blur === 'function') els.input.blur();
  syncCaptureOverlay(); // the pill (and the pan-state line) return with the chat closed
}

function pushChatLine(name, text) {
  const els = chatElements();
  if (!els) return;
  const line = document.createElement('div');
  line.className = 'chat-line';
  const label = document.createElement('span');
  label.textContent = `${name}: `;
  line.appendChild(label);
  // Chat is foreign input: text nodes only, never HTML.
  line.appendChild(document.createTextNode(text));
  els.log.appendChild(line);
  while (els.log.children.length > CHAT_MAX_LINES) {
    els.log.removeChild(els.log.children[0]);
  }
  const fade = setTimeout(() => line.classList.add('fade'), 11000);
  const drop = setTimeout(() => line.remove(), 12000);
  if (fade.unref) fade.unref();
  if (drop.unref) drop.unref();
}

function submitChatInput() {
  const els = chatElements();
  if (!els || !chatLink) return;
  const sent = chatLink.sendInput(els.input.value);
  if (sent) {
    pushChatLine(myName(), sent.kind === 'taunt' ? TAUNTS[sent.code] : sent.text);
  }
  closeChatInput();
}

function startChatLink() {
  if (!net || !net.client) return;
  stopChatLink();
  chatLink = createChatLink({
    isHost: net.role === 'host',
    sendSignal: (msg) => { if (net && net.client) net.client.send(msg); },
    onLocalTaunt: (code) => { gameAudio.playTaunt(code); },
    onMessage: (frame) => {
      const name = (net && net.peerName) || 'Guest';
      if (frame.kind === 'taunt') {
        pushChatLine(name, TAUNTS[frame.code]);
        if (frame.audible) gameAudio.playTaunt(frame.code);
      } else {
        pushChatLine(name, frame.text);
      }
    },
    onEvent: (e) => {
      if (e.type === 'unavailable') flash(t('chat.unavailable'));
    },
  });
  chatLink.start();
}

function stopChatLink() {
  if (chatLink) {
    chatLink.close();
    chatLink = null;
  }
  closeChatInput();
  const els = chatElements();
  if (els) {
    while (els.log.children.length) els.log.removeChild(els.log.children[0]);
  }
}

function onNetMessage(msg) {
  if (!net) return;
  // Live peer traffic while we believe the peer is gone means it
  // is back (see onPeerBack) — checked before the session eats
  // the message, because the session consuming it is exactly the
  // proof of life.
  if (net.phase === 'peer-left'
    && (msg.type === 'bundle' || msg.type === 'hash')) {
    onPeerBack();
  }
  if (net.session && net.session.receive(msg)) return;
  switch (msg.type) {
    case 'peer-left':
      // Relay v6: the room object tells the surviving socket that
      // its peer's socket closed — THE drop signal (rejoin fix
      // F1). Until this existed, peerGone was only ever set by
      // this client's OWN socket closing, so the remaining
      // player never learned of a drop, the grace window never
      // opened, and the returning peer was answered room-full.
      // Only the phases onPeerGone acts on: a stray notice in
      // any other phase (a duplicate close+error pair landing
      // during 'rebuilding', say) changes nothing.
      if (net.phase === 'playing' || net.phase === 'starting'
        || net.phase === 'lobby') {
        net.peerGone = true;
        onPeerGone(true);
      }
      break;
    case 'hello': {
      // The peer's display name rides the hello (an older client
      // sends none — the seat keeps its classic label). Cleaned
      // on arrival; it is foreign input.
      const peerName = cleanDisplayName(msg.name);
      if (peerName) net.peerName = peerName;
      // Package C: adopt the host's advertised victory settings
      // for the room summary (display only — 'start' carries the
      // binding copy the sim is built from).
      if (net.role === 'guest' && msg.victory) {
        net.victory = normalizeVictory(msg.victory);
      }
      // Teams T1: the host's advertised team assignment, the
      // same display-only adoption.
      if (net.role === 'guest' && msg.teams) {
        net.teams = normalizeTeams(msg.teams);
      }
      // Teams T3b: the host's advertised lock posture, the same
      // display-only adoption (the room summary names it).
      if (net.role === 'guest' && msg.teamsUnlocked !== undefined) {
        net.teamsUnlocked = normalizeTeamsUnlocked(msg.teamsUnlocked);
      }
      // MAP-02: the host's advertised map size, the same
      // display-only adoption (the room summary names it).
      if (net.role === 'guest' && msg.mapSize !== undefined) {
        net.mapSize = normalizeMapSize(msg.mapSize);
      }
      // M12: a sealed guest seat (AI / Closed) admits no human —
      // a late hello on a stale link is told the room is full,
      // exactly like a third opener of a two-human room.
      if (net.role === 'host' && net.phase === 'lobby'
        && slotSealed(net.guestSlot)) {
        net.client.send({ type: 'room-full' });
        break;
      }
      if (!net.helloReplied) {
        net.helloReplied = true;
        net.client.send({
          type: 'hello', v: 1, role: net.role, name: myName(),
          ...(net.role === 'host' ? { victory: { ...normalizeVictory(net.victory) }, teams: [...normalizeTeams(net.teams)], teamsUnlocked: normalizeTeamsUnlocked(net.teamsUnlocked), mapSize: normalizeMapSize(net.mapSize) } : {}),
          ...(net.role === 'guest' && net.migrateNonce ? { nonce: net.migrateNonce } : {}),
        });
      }
      // Auto-server: a private room's admitted guest presents
      // the migration nonce — checkNonce admits like pw-ok.
      if (net.role === 'host' && net.phase === 'lobby' && net.privacy === 'private'
        && !net.peerPwOk && checkNonce(net.migrateNonce, msg.nonce)) net.peerPwOk = true;
      // M10 private rooms: a guest at the door of a private room
      // does not count as present until the password check passes
      // (host side). The host asks for the password instead; the
      // door state shows in the guest slot, nothing more.
      if (net.role === 'host' && net.phase === 'lobby'
        && net.privacy === 'private' && !net.peerPwOk) {
        net.doorGuest = true;
        net.client.send({ type: 'pw-req' });
        lobbyStatus(t('status.guestAtDoor'));
        renderRoom();
        updateNetStatus();
        break;
      }
      // Guest side of the same door: the host exists, but in a
      // private room this client is not IN yet — presence waits
      // for 'pw-ok'.
      const guestAtDoor = net.role === 'guest' && net.phase === 'lobby'
        && net.privacy === 'private' && net.pwState !== 'ok';
      const wasGone = net.peerGone;
      net.hellosSeen = (net.hellosSeen || 0) + 1;
      if (guestAtDoor) {
        net.hostSeen = true;
        lobbyStatus(t('status.privateEnter'));
        renderRoom();
        updateNetStatus();
        break;
      }
      const isNewPresence = !net.peerPresent;
      net.peerPresent = true;
      net.peerGone = false;
      // Deliberately NOT resetting net.peerReady on a fresh
      // arrival: the peer's ready can legitimately be recorded
      // before its hello settles presence (see the 'ready'
      // case), and erasing it here was the second half of the
      // both-ready deadlock (2026-11-26). A peer that actually
      // LEAVES clears both ready flags in onPeerGone, so no
      // stale ready survives a real departure.
      // roomurl: someone is here — any closed/waiting landing
      // dissolves and its silence timer is spent.
      if (isNewPresence) {
        net.closedNotice = null;
        if (net.waitNoticeTimer) {
          clearTimeout(net.waitNoticeTimer);
          net.waitNoticeTimer = null;
        }
      }
      if (isNewPresence && net.phase === 'lobby') {
        // Auto-server: a NEW peer reopens the pair exchange for
        // this pairing — their table, my share to them, and the
        // decision all start over (the one migration itself may
        // already be spent; kickAutoServer and the host's
        // decision honour autoMigrated).
        net.peerPings = null;
        net.autoTableSent = false;
        net.autoRetried = false;
        // (A migrated room's decision is final — the post-move
        // hello must not reopen it.)
        if (!net.autoMigrated) {
          net.autoServerDone = false;
          net.autoBest = null;
        }
      }
      // roomurl: a match that is starting has no seat for a
      // third client, and its real peer accounts for at most
      // two hellos (its own plus its reply to mine) — a further
      // hello in 'starting' against a present peer is a stranger
      // opening the link late. Answer 'in-progress' and nothing
      // else. A peer rejoining mid-load returns through the
      // 'peer-left' grace state, not as a third hello; and if
      // one ever did land here, its own client ignores
      // 'in-progress' (it has presence; the receiver case checks),
      // so the answer can never disturb the match.
      if (net.phase === 'starting' && !isNewPresence
        && (net.hellosSeen || 0) > 2) {
        net.client.send({ type: 'in-progress' });
        break;
      }
      if (net.phase === 'lobby' || net.phase === 'starting') {
        if (net.selfReady && net.phase === 'lobby') {
          lobbyStatus(t('status.youReady'));
        } else if (net.role === 'host') {
          lobbyStatus(t('status.opponentHere'));
        } else {
          lobbyStatus(t('status.connected'));
        }
        renderRoom();
      } else if (net.phase === 'peer-left' || (net.phase === 'playing' && wasGone)) {
        // The opponent rejoined on the same link: transfer the
        // recorded match so they can rebuild it.
        showOverlay(netUi.peerOverlay, false);
        net.phase = 'playing';
        sendResync();
      } else if (net.phase === 'playing' && !wasGone && net.hellosSeen > 2) {
        // The real peer accounts for at most two hellos (its own
        // plus its reply to mine); a third hello is a third client
        // opening the link mid-match, and it ALWAYS gets the
        // in-progress answer (roomurl: the late opener lands on
        // "This match is already under way"). roomurl2 removed
        // the F1 seat-silence exception that used to answer such
        // a hello with the resync when the session looked stalled:
        // a stalled session is NOT proof the seat is empty (a
        // backgrounded tab stalls exactly the same way), and the
        // live proof of 2026-11-26 showed a stranger walking
        // straight into a running match through it — with the
        // room link now sitting in the address bar, strangers
        // knocking mid-match are expected, not exotic. The
        // genuine fast return F1 protected is covered by the
        // departure re-invite instead: when the peer-left notice
        // lands, onPeerGone sends a fresh hello, the waiting
        // returner answers it, and THAT hello takes the peer-left
        // resync branch above — proof first (the relay says the
        // seat is empty), resync second.
        net.client.send({ type: 'in-progress' });
      }
      if (net.phase === 'lobby') {
        // Presence just settled — reconverge the start gate.
        // If WE are the readied side, re-announce it: the
        // peer's record of our flag is exactly what a flap on
        // its side can have dropped (the mirror of the early-
        // ready hole in the 'ready' case). Then re-evaluate
        // the gate itself: presence is one of its inputs and
        // may have been the last one missing. hostStartMatch's
        // own phase/role guards make an extra evaluation
        // harmless.
        if (net.selfReady) {
          net.client.send({ type: 'ready', ready: true });
        }
        maybeStartMatch();
      }
      updateNetStatus();
      break;
    }
    case 'room-full':
      // Sealed seat / the room is spoken for: if we never got IN
      // ourselves, the room screen gains the closed landing
      // (roomurl) — the way out is one tap from there.
      if (net.role === 'guest' && net.phase === 'lobby' && !net.peerPresent) {
        net.closedNotice = 'full';
        renderRoom();
      }
      lobbyStatus(t('status.roomFull'));
      break;
    case 'in-progress':
      // roomurl: the match behind this link already started —
      // it can never admit us. The closed landing, firmer words.
      // Guarded by presence: a rejoining peer (who HAS presence)
      // ignores a stray answer that was meant for a stranger.
      if (net.role === 'guest' && net.phase === 'lobby' && !net.peerPresent) {
        net.closedNotice = 'underway';
        renderRoom();
      }
      break;
    case 'start':
      if (net.role === 'guest' && net.phase === 'lobby') guestHandleStart(msg);
      break;
    case 'start-ack':
      // The guest's loaded signal (M10): its sim is built and its
      // construction hash verified. The host's own loaded flag
      // went up when it sent 'start' — with both in, 'go' flies.
      if (net.role === 'host' && net.phase === 'starting' && net.pendingSim) {
        net.peerLoaded = true;
        renderLoading();
        const t0 = performance.now() + 600;
        net.client.send({ type: 'go', inMs: 600 });
        beginOnlineMatch().start(t0);
      }
      break;
    case 'start-abort':
      // The guest failed to load (build mismatch or a failed
      // download): the match is cancelled for everyone.
      if (net.phase === 'starting') cancelLoading(false);
      break;
    case 'cancel':
      // The peer cancelled during loading (or, for a guest still
      // in the room, the host's load failed before 'start'): the
      // match is off; land back in the Lobby Browser with the
      // cancellation message. A cancel never echoes back.
      if (net.phase === 'starting') cancelLoading(false);
      else if (net.phase === 'lobby' && net.room) {
        openLobby(null);
        lobbyStatus(matchCancelledMsg());
      }
      break;
    case 'go':
      if (net.role === 'guest' && net.pendingSim) {
        net.peerLoaded = true; // 'go' means the host is loaded too
        renderLoading();
        beginOnlineMatch().start(performance.now() + (msg.inMs || 600));
      }
      break;
    case 'ready':
      // M10: the peer's ready flag. Record it whenever we are
      // in the lobby — even before presence has settled here.
      // A peer sends its ready exactly once (when it toggles),
      // so dropping an early one deadlocked the room: the
      // guest's ready can beat its hello here (its first hello
      // lost before the host joined the guest-first room the
      // short link creates), and then both screens showed
      // Ready ✓ with no start, ever (live report, 2026-11-26).
      // Presence stays a start INPUT — startGate still
      // requires the peer to be here — so an absent peer's
      // recorded ready starts nothing; and a peer that
      // actually leaves clears the flag again (onPeerGone),
      // so no stale ready survives a real departure.
      if (net.phase === 'lobby') {
        net.peerReady = !!msg.ready;
        renderRoom();
        maybeStartMatch();
      }
      break;
    case 'pw-req':
      // The host's room is private (a stripped link param can't
      // hide it): ask for the password before presence counts.
      if (net.role === 'guest' && net.phase === 'lobby') {
        net.privacy = 'private';
        net.hostSeen = true;
        if (net.pwState === 'na') net.pwState = 'needed';
        lobbyStatus(t('status.privateEnter'));
        renderRoom();
      }
      break;
    case 'pw':
      // Host side of the courtesy lock: compare against the
      // password held in THIS client's memory (set at create
      // time; never sent anywhere, never stored server-side).
      if (net.role === 'host' && net.phase === 'lobby'
        && net.privacy === 'private') {
        if (checkPassword(net.password, msg.pw)) {
          net.peerPwOk = true;
          net.doorGuest = false;
          net.peerPresent = true;
          net.peerReady = false;
          net.client.send({ type: 'pw-ok' });
          lobbyStatus(t('status.opponentHere'));
        } else {
          net.client.send({ type: 'pw-no' });
          lobbyStatus(t('status.wrongPwGuest'));
        }
        renderRoom();
        updateNetStatus();
        // Admission just settled a gate input (presence):
        // re-evaluate like every other input change.
        maybeStartMatch();
      }
      break;
    case 'pw-ok':
      if (net.role === 'guest' && net.phase === 'lobby') {
        net.pwState = 'ok';
        net.peerPresent = true;
        net.peerReady = false;
        lobbyStatus(t('status.youAreIn'));
        renderRoom();
        updateNetStatus();
        maybeStartMatch();
      }
      break;
    case 'pw-no':
      if (net.role === 'guest' && net.phase === 'lobby') {
        net.pwState = 'wrong';
        lobbyStatus(t('status.incorrectPw'));
        renderRoom();
      }
      break;
    case 'pings':
      // Auto-server: the peer's region ping table. Foreign
      // input — sanitized before it is stored, and only ever
      // consumed by the host's pair decision. A table arriving
      // after the exchange closed (decided / migrated) is inert.
      if (net.phase === 'lobby' && !net.autoMigrated) {
        net.peerPings = sanitizePingTable(msg.table);
        maybeDecideAutoServer();
      }
      break;
    case 'migrate':
      // Auto-server: the host moves the room to the pair's best
      // region. The codec already proved the code belongs to the
      // region; the guest follows once, in the lobby only, and
      // keeps the nonce to present in its post-move hello (a
      // private room's admitted guest is not asked again).
      if (net.role === 'guest' && net.phase === 'lobby'
        && !net.autoMigrated) {
        net.migrateNonce = typeof msg.nonce === 'string' ? msg.nonce : null;
        applyMigration(msg.region, msg.code);
      }
      break;
    case 'server-ok':
      // Auto-server: the host decided the pair's best server is
      // the one the room already sits on — nothing moves, and
      // this client's server line reads automatic/best-for-both
      // like the host's. A confirmation naming any other region
      // is not this room's verdict and is ignored.
      if (net.role === 'guest' && net.phase === 'lobby'
        && msg.region === net.region && !net.autoMigrated) {
        net.autoServerDone = true;
        net.autoBest = net.region;
        renderRoom();
      }
      break;
    case 'resign':
      if (net.phase === 'playing' || net.phase === 'peer-left') {
        showOverlay(netUi.peerOverlay, false);
        netMatchEnd(1, { resignedByPeer: true });
      }
      break;
    case 'resync':
      if (net.phase === 'lobby' || net.phase === 'peer-left') {
        showOverlay(netUi.peerOverlay, false);
        rejoinFromResync(msg);
      }
      break;
    case 'resync-done':
      if (net.session && (net.phase === 'playing')) {
        const st = net.session.state();
        const atTurn = st.turn + st.delay + 2;
        net.client.send({ type: 'resume', atTurn });
        net.session.rebase(atTurn, performance.now() + 700);
        startChatLink();
        flash(t('flash.reconnectedPeer'));
      }
      break;
    case 'resume':
      if (net.session && net.phase === 'rebuilding') {
        // F2: hand startAt the rebuilt sim's real tick count — it
        // ticks the empty gap turns itself, so this sim reaches
        // atTurn * TURN_TICKS exactly like the rebased host's
        // (see the invariant in netplay.js startAt).
        net.session.startAt(msg.atTurn, performance.now() + 700,
          net.resyncDelay || undefined, sim.tick_count());
        net.phase = 'playing';
        showOverlay(netUi.onlineOverlay, false);
        setInMatch(true); // the resumed match is on screen again
        setPaused(false);
        playing = true;
        updateNetStatus();
        startChatLink();
        flash(t('flash.reconnectedSelf'));
      }
      break;
    case 'rtc':
      // P2P chat signaling (SDP/ICE for the direct channel).
      // The session never consumes it; the chat link does. The
      // relay forwarded it untouched, like every envelope.
      if (chatLink) chatLink.handleSignal(msg);
      break;
    case 'flare':
      // Teams T3b (INF-04, NET-10): the peer's Signal Allies
      // flare. The session never consumes it (not a command);
      // the sender is the peer by construction — the only other
      // seat in the room — so the marker paints in the peer's
      // player color and the cue plays. Only mid-match: a stray
      // flare in any other phase paints nothing.
      if (net.phase === 'playing') {
        showFlare(msg.x, msg.y, foeOwner(), true);
      }
      break;
    default:
      break;
  }
  // Auto-server: any lobby traffic may be the moment presence
  // completed (a hello, a pw-ok, the peer's own arrival) — the
  // kick is idempotent and flag-guarded, so landing it here
  // covers every ordering, guest-first included.
  kickAutoServer();
}

/// M12: tell the room object whether this room belongs in the
/// open-games directory right now. The seat is the host's to
/// configure, so only the host's client sends it — a control
/// frame the room object honors from the host's connection only
/// and never forwards (see the relay's slot control). Sealed
/// (AI / Closed) delists; Open relists.
function sendSlotListed(listed) {
  if (!net || net.role !== 'host' || !net.client) return;
  try { net.client.send({ type: 'slot', listed: !!listed }); } catch { /* socket gone */ }
}

/// Host: set the guest seat (room screen selector). The selector
/// is disabled while a human guest is present — this is only
/// ever called from an enabled control — and the directory
/// follows the seat: sealed seats leave the open list, Open
/// returns to it (under the M10 public/private rules).
function setGuestSlot(value) {
  if (!net || net.role !== 'host') return;
  const slot = guestSlotOf(value);
  if (slot === net.guestSlot) { renderRoom(); return; }
  net.guestSlot = slot;
  sendSlotListed(!slotSealed(slot));
  renderRoom();
}

/// Host: set the guest seat's team (Teams T1 — the room screen's
/// team pick). The pick is host-local room state like the guest
/// slot: the guest learns the binding copy from the 'start'
/// handshake (and the display copy from the host's hello). A junk
/// value normalizes to Opponent, never to an accidental ally.
function setTeamPick(value) {
  if (!net || net.role !== 'host') return;
  net.teams = teamsForPick(teamPickOf(value));
  renderRoom();
}

/// Host: set the room's lock posture (Teams T3b — the room
/// screen's unlocked-teams toggle). Host-local room state like
/// the team pick: the guest learns the binding copy from the
/// 'start' handshake (and the display copy from the host's
/// hello). Only the literal true unlocks — anything else locks.
function setTeamsUnlocked(value) {
  if (!net || net.role !== 'host') return;
  net.teamsUnlocked = value === true;
  renderRoom();
}

function connectToRoom() {
  // M10: the HOST's create connection carries the private flag —
  // the room registers in the directory as locked (listed, like
  // the reference game's passworded rooms; only the flag travels,
  // never the password).
  const privFlag = net.role === 'host' && net.privacy === 'private'
    ? '&private=1' : '';
  // M12: the host's connection also presents host=1 (only it may
  // steer the listing later, via the slot control) and, when the
  // seat was already filled in the create panel, listed=0 — the
  // room then never enters the open list at all.
  const hostFlag = net.role === 'host' ? '&host=1' : '';
  const listedFlag = net.role === 'host' && slotSealed(net.guestSlot)
    ? '&listed=0' : '';
  // Lobby-size: the host's connection also declares the room's
  // map-size tag, so the directory can show it in the Map column
  // (the same channel as &private=1 / &listed=0 — the relay never
  // reads game frames, so the hello's mapSize cannot feed it; the
  // guest's connection carries no tag and can never set it).
  const sizeFlag = net.role === 'host'
    ? `&mapSize=${normalizeMapSize(net.mapSize)}` : '';
  const wsUrl = RELAY_HTTP.replace(/^http/, 'ws')
    + `/room/${encodeURIComponent(net.room)}?region=${encodeURIComponent(net.region)}${privFlag}${hostFlag}${listedFlag}${sizeFlag}`;
  // The handlers answer only while this client is still the
  // room's connection (net.client === client): an auto-server
  // migration replaces the socket mid-lobby, and the stale
  // socket's late frames — its 'peer-left', its close — must
  // never touch the new connection's state.
  const client = createRelayClient({
    onOpen: () => {
      // Package C: the host's hello also advertises its victory
      // settings, so the guest's room screen can show the real
      // conditions before readying (the binding copy still rides
      // the 'start' handshake). Older clients ignore the field.
      client.send({
        type: 'hello', v: 1, role: net.role, name: myName(),
        ...(net.role === 'host' ? { victory: { ...normalizeVictory(net.victory) }, teams: [...normalizeTeams(net.teams)], teamsUnlocked: normalizeTeamsUnlocked(net.teamsUnlocked), mapSize: normalizeMapSize(net.mapSize) } : {}),
        // Auto-server: a migrated guest presents the one-time
        // nonce in its hello (the host admits it like pw-ok).
        ...(net.role === 'guest' && net.migrateNonce ? { nonce: net.migrateNonce } : {}),
      });
      if (net.autoMigrated) {
        // Auto-server: this connection IS the move — the status
        // line says the server changed to the pair's best and
        // the ready flags start over (applyMigration reset
        // them), whatever the role's ordinary line would say.
        lobbyStatus(t('status.serverMoved', { region: regionName(net.region) }));
      } else if (net.role === 'host') {
        // M12: a sealed seat changes what "created" means — the
        // room is not in the public list and needs no guest.
        if (slotIsAi(net.guestSlot)) {
          lobbyStatus(t('status.roomAi', { slot: slotLabel(net.guestSlot, slotStrings()) }));
        } else if (net.guestSlot === 'closed') {
          lobbyStatus(t('status.roomClosed'));
        } else if (net.privacy === 'private') {
          lobbyStatus(t('status.roomPrivate'));
        } else {
          lobbyStatus(t('status.roomPublic'));
        }
      } else if (net.privacy === 'private') {
        lobbyStatus(t('status.privateEnter'));
      } else {
        lobbyStatus(t('status.joining'));
      }
      renderRoom();
    },
    onMessage: (m) => {
      if (net && net.client === client) onNetMessage(m);
    },
    onClose: () => {
      if (net && net.client === client) {
        net.peerGone = true;
        onPeerGone();
      }
    },
  });
  net.client = client;
  client.connect(wsUrl);
  syncRoomUrl(); // roomurl: the bar names this room (and follows a migration here)
}

/// Open the lobby overlay — since M9 this is the Lobby Browser:
/// the open-games table over the create view. With `join`
/// ({room, region}) the client skips the browser entirely, enters
/// as the guest and connects at once (the link flow).
/// Set when the lobby was opened from the pause menu over a live,
// still-unfinished match (the pause menu's "Play online" entry):
// closing the lobby then returns to that match instead of leaving
// the page with no game on screen (bot-loop black screen,
// 2026-10-25: openLobby cleared .in-match and Resume only hid the
// pause menu, so nothing ever brought the game view back).
let lobbyReturnToMatch = false;

/// Set when the lobby was opened over a FINISHED match (the
/// end card dismissed via View map, then Menu → Play online —
/// bot-loop live trap, confirmed 12+ runs through 2026-11-17,
/// #405–#412): matchEnded excluded this state from
/// lobbyReturnToMatch, so the lobby offered NO ✕ at all, Esc
/// does not close the lobby, and the pause menu underneath was
/// unreachable — the player was trapped and could only escape
/// by starting a new game. Closing from here returns to the
/// finished match exactly as the live-match return does (game
/// view back, pause menu up over it); the end state itself
/// (end card / View-map chip) is untouched by the round-trip.
let lobbyReturnToEnded = false;

/// The lobby's ✕ only exists when closing has somewhere to go:
/// back to the live match it was opened over (lobbyReturnToMatch),
/// back to the finished match it was opened over
/// (lobbyReturnToEnded), or out of a room back to the browser.
/// On the front door itself there is NOTHING under the lobby —
/// openLobby cleared .in-match and the browser IS the page's
/// home screen — so a visible ✕ there stranded the player on a
/// completely black page (bot-loop live reproduction, 2026-11-03:
/// close the auto-opened Lobby Browser on the main menu → black
/// page, only the beta banner left; reload the only recovery).
/// Hide it in that state.
function updateLobbyClose() {
  if (!netUi || !netUi.onlineClose) return;
  const canClose = lobbyReturnToMatch || lobbyReturnToEnded || !!(net && net.room);
  netUi.onlineClose.style.display = canClose ? '' : 'none';
}

function openLobby(join) {
  lobbyReturnToMatch = !!(playing && paused && !matchEnded && !join);
  lobbyReturnToEnded = !!(playing && matchEnded && !join);
  closeLivePanels(); // no live panel peers behind the Lobby Browser
  setInMatch(false); // the lobby is up: no game on screen
  aiRoom = null; // entering the lobby dissolves any AI-room match
  if (net) teardownNet();
  net = {
    role: join ? 'guest' : 'host',
    room: join ? join.room : null,
    region: join ? (join.region || 'wnam') : null,
    client: null, session: null, phase: 'lobby',
    peerPresent: false, peerGone: false, helloReplied: false,
    lastTurnAt: 0, // last executed turn's wall time (seat-silence test)
    seed: null, pendingSim: null, recorder: null,
    desyncs: 0, telemetryPosted: false, pingMs: null,
    selectedRegion: null,
    guestSlot: 'open', // M12: the second seat — Open / AI / Closed
    speed: GAME_SPEED, // SIM-11: the match speed (host's Create Lobby pick)
    mapSize: 0, // MAP-02: the map-size tag (host's Create Lobby pick; the guest adopts the host's)
    victory: { ...VICTORY_DEFAULT }, // Package C: the victory settings (host's Create Lobby pick; the guest adopts the host's)
    teams: [...TEAMS_DEFAULT], // Teams T1: the team assignment (host's room team pick; the guest adopts the host's)
    teamsUnlocked: false, // Teams T3b: the lock posture (host's create/room toggle; the guest adopts the host's)
    // M10 room model. The password lives ONLY in the host
    // client's memory (net.password), set at create time; it is
    // never persisted and never sent anywhere — guests send
    // theirs to the host for comparison, over the room pipe.
    privacy: join && join.private ? 'private' : 'public',
    password: null,
    peerPwOk: false, doorGuest: false, hostSeen: false,
    // Auto-server (the pair's best region): once both players
    // are present, each client probes every region and shares
    // its table; the host decides for the pair and may move the
    // room ONCE to the best region (see kickAutoServer /
    // applyMigration). autoPings is MY table (measured once per
    // room), peerPings the current peer's (sanitized on
    // arrival, reset when a new peer arrives), autoTableSent
    // marks my table shared with the CURRENT peer;
    // autoRetried spends the one re-sweep allowed when a sweep
    // measured nothing at all (cold probe rooms — see
    // kickAutoServer); autoServerDone closes the decision for
    // the current pairing (moved, stayed, or confirmed via
    // 'server-ok'); autoMigrated spends the one move. migrateNonce: the
    // host's issued nonce / the guest's to present in its
    // post-move hello.
    autoPings: null, peerPings: null, autoProbing: false,
    autoTableSent: false, autoRetried: false,
    autoServerDone: false, autoMigrated: false, autoBest: null,
    migrateNonce: null,
    selfReady: false, peerReady: false,
    pwState: join && join.private ? 'needed' : 'na',
    roomLinkValue: '',
    // peerName arrives on the peer's hello.
    peerName: null,
    selfLoaded: false, peerLoaded: false, loadTimer: null,
    // roomurl: the late-opener landing on THIS side of the link.
    // closedNotice is null while the room is live for us; it
    // becomes 'full' / 'underway' when a player answers our hello
    // with room-full / in-progress, or 'waiting' when nobody has
    // answered at all for a while (the game may have ended — the
    // notice is soft and never ends the wait by itself).
    // waitNoticeTimer arms that last check for a joined guest.
    closedNotice: null, waitNoticeTimer: null,
  };
  showOverlay(netUi.onlineOverlay, true);
  hideLoading();
  if (netUi.createBtn) netUi.createBtn.disabled = !!join;
  // Browsing shows the games browser; the create view is a panel
  // the action bar's Create Lobby opens (M11). Joining enters the
  // room screen directly (and the waiting-view ad sidebar).
  if (netUi.gamesSection) netUi.gamesSection.hidden = !!join;
  if (netUi.createSection) netUi.createSection.hidden = true;
  lobbyStatus(join ? t('status.joining') : t('status.pickServer'));
  loadRegionsAndPings();
  if (join) {
    stopLobbyBrowser();
    connectToRoom();
    armWaitNotice(net);
  } else {
    startLobbyBrowser();
  }
  renderRoom();
  updateLobbyClose();
  updateNetStatus();
  syncRoomUrl();
}

/// roomurl: how long a joined guest waits in complete silence
/// before the room screen gently says the game may be over.
/// Silence only: a host who is merely late keeps the wait
/// untouched, and anyone seen (presence or even a door hello)
/// disarms it.
const WAIT_NOTICE_MS = 15000;

function armWaitNotice(mine) {
  if (!mine || mine.role !== 'guest') return;
  mine.waitNoticeTimer = setTimeout(() => {
    if (net !== mine) return;
    if (mine.phase !== 'lobby' || mine.peerPresent || mine.hostSeen) return;
    if (mine.closedNotice) return; // a firmer answer already landed
    mine.closedNotice = 'waiting';
    renderRoom();
  }, WAIT_NOTICE_MS);
}

async function loadRegionsAndPings() {
  const mine = net;
  try {
    const res = await fetch(RELAY_HTTP + '/regions');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.regions) && data.regions.length) {
        regionList = data.regions.map((r) => ({ id: r.id, name: r.label || r.name || r.id }));
      }
    }
  } catch { /* keep the built-in mirror */ }
  if (!net || net !== mine) return;
  renderRegionList({});
  renderRegionFilter();
  renderLobbyGames();
  renderConnQuality();
  const pings = {};
  for (const r of regionList) {
    const res = await probeRegionPing({ relayHttp: RELAY_HTTP, region: r.id })
      .catch(() => null);
    if (!net || net !== mine) return;
    pings[r.id] = res ? res.ms : null;
    lobbyPings[r.id] = pings[r.id];
    renderRegionList(pings);
    renderLobbyGames();
    renderConnQuality();
  }
  // Pre-highlight the nearest server; the choice stays the player's.
  if (net && net === mine && !net.selectedRegion) {
    const fastest = pickFastestRegion(pings);
    if (fastest) selectRegion(fastest);
  }
}

function selectRegion(id) {
  if (!net) return;
  net.selectedRegion = id;
  if (net.role === 'host' && net.phase === 'lobby' && !net.room) {
    net.region = id;
  }
  if (netUi) {
    for (const row of netUi.regionList.querySelectorAll('.region-row')) {
      row.classList.toggle('selected', row.dataset.region === id);
    }
  }
}

function renderRegionList(pings) {
  if (!netUi) return;
  netUi.regionList.innerHTML = '';
  for (const r of regionList) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'region-row'
      + (net && net.selectedRegion === r.id ? ' selected' : '')
      + (net && net.region === r.id && net.room ? ' locked' : '');
    row.dataset.region = r.id;
    const ms = pings[r.id];
    row.innerHTML = `<span class="region-name">${r.name}</span>`
      + `<span class="region-ms">${typeof ms === 'number' ? ms + ' ms' : '…'}</span>`;
    row.addEventListener('click', () => {
      if (net && net.room) return; // region is fixed once the room exists
      selectRegion(r.id);
    });
    netUi.regionList.append(row);
  }
}

function createGame() {
  if (!net || net.room) return;
  // A homepage claim arms exactly one create (the dono boot):
  // take it into a local NOW, so an early return below (private
  // room without a password) can never leak the override into a
  // later, unrelated create.
  const claim = claimedRoomCode;
  claimedRoomCode = null;
  // M10: the privacy choice (Public default / Private + password).
  const privEl = document.querySelector('input[name="room-privacy"]:checked');
  net.privacy = privEl && privEl.value === 'private' ? 'private' : 'public';
  if (net.privacy === 'private') {
    const pw = netUi.roomPassword ? netUi.roomPassword.value : '';
    if (!pw) {
      lobbyStatus(t('status.setPwFirst'));
      if (netUi.roomPassword) netUi.roomPassword.focus();
      return;
    }
    net.password = pw; // host memory only — never persisted
    if (netUi.roomPassword) netUi.roomPassword.value = '';
  }
  // M12: the guest seat may be configured right here, in the
  // create panel (the same control the room screen carries). A
  // seat filled here rides the create connection as listed=0.
  net.guestSlot = guestSlotOf(netUi.createGuestSlot
    ? netUi.createGuestSlot.value : 'open');
  // SIM-11: the host's game-speed pick from the same settings box.
  const speedPick = netUi.createSpeed ? Number(netUi.createSpeed.value) : GAME_SPEED;
  net.speed = isGameSpeed(speedPick) ? speedPick : GAME_SPEED;
  // MAP-02: the host's map-size pick from the same settings box
  // (Tiny default — an untouched picker changes nothing); it
  // rides the 'start' handshake to the guest, like the speed.
  net.mapSize = normalizeMapSize(
    netUi.createMapSize ? Number(netUi.createMapSize.value) : 0);
  // Package C: the host's victory pick from the same settings
  // box — it rides the 'start' handshake to the guest.
  net.victory = victoryFromPick(
    netUi.createVictory ? netUi.createVictory.value : 'conquest',
    netUi.createVictoryTime ? netUi.createVictoryTime.value : 0,
    netUi.createVictoryScore ? netUi.createVictoryScore.value : 0,
    netUi.createVictoryRelic ? netUi.createVictoryRelic.checked : false,
    {
      deathMatch: netUi.createVictoryDeathMatch ? netUi.createVictoryDeathMatch.checked : false,
      empireWars: netUi.createVictoryEmpireWars ? netUi.createVictoryEmpireWars.checked : false,
      kingOfTheHill: netUi.createVictoryKoth ? netUi.createVictoryKoth.checked : false,
      alliedVictory: netUi.createVictoryAllied ? netUi.createVictoryAllied.checked : false,
    });
  // Teams T3b: the host's unlocked-teams pick from the same
  // settings box — it rides the 'start' handshake to the guest
  // (the room screen carries its twin toggle).
  net.teamsUnlocked = !!(netUi.createTeamsUnlocked && netUi.createTeamsUnlocked.checked);
  // A homepage claim (the dono boot) overrides both picks: the
  // room is born with the code the homepage minted, on the
  // region that code carries — everything else in this flow
  // (settings, connection, room screen) is exactly the ordinary
  // create.
  if (claim) {
    net.region = regionFromRoomId(claim) || net.region;
    net.room = claim;
  } else {
    net.region = net.selectedRegion || net.region || regionList[0].id;
    // The region is picked FIRST because the room code carries it
    // in its first char (glink) — that is what lets the invite link
    // be just the site root plus the code.
    net.room = makeRoomId(net.region);
  }
  // The room lives in memory from here — and its link goes INTO
  // the address bar (roomurl): copying the address shares the
  // game, and a reload of this tab lands back in this room (the
  // hosted mark below is what re-claims the host seat then).
  writeHostedMark(net.room);
  syncRoomUrl();
  net.roomLinkValue = buildShortUrl(location.origin, net.room);
  if (netUi.createBtn) netUi.createBtn.disabled = true;
  // The room screen takes over from the browser + create view.
  stopLobbyBrowser();
  if (netUi.gamesSection) netUi.gamesSection.hidden = true;
  if (netUi.createSection) netUi.createSection.hidden = true;
  renderRegionList({});
  renderRoom();
  connectToRoom();
}

// --- M9: the open-games browser ---------------------------------------

function startLobbyBrowser() {
  stopLobbyBrowser();
  refreshLobbyGames();
  lobbyTimer = setInterval(refreshLobbyGames, LOBBIES_REFRESH_MS);
}

function stopLobbyBrowser() {
  if (lobbyTimer) {
    clearInterval(lobbyTimer);
    lobbyTimer = null;
  }
}

async function refreshLobbyGames() {
  try {
    const res = await fetch(RELAY_HTTP + '/lobbies');
    if (!res.ok) return;
    const parsed = parseLobbies(await res.json());
    if (!parsed) return;
    lobbyGames = parsed;
    // A selection that filled up or vanished is dropped; one
    // that still exists survives the refresh untouched (M11).
    if (!selectionSurvives(lobbySelectedRoom, parsed.open)) {
      lobbySelectedRoom = null;
    }
    renderLobbyGames();
  } catch { /* directory unreachable — the last list stands */ }
}

// The colored square beside a ping: green under 120 ms, yellow
// under 220 ms, red above (pingQuality in play/lobby.js); hollow
// while the region is still unmeasured.
function qualitySquare(quality) {
  return `<span class="q-square q-${quality || 'none'}" aria-hidden="true"></span>`;
}

function renderLobbyGames() {
  if (!netUi || !netUi.gamesList) return;
  const models = lobbyGames.open.map((e) => lobbyRowModel(e, {
    regionName: regionName(e.region),
    pingMs: lobbyPings[e.region],
    strings: lobbyStrings(),
  }));
  // Lobby order (oldest game first), then the controls row's
  // filters decide what is visible (M11).
  const rows = filterLobbyRows(sortLobbyRows(models, 'created', 1), lobbyFilters);
  const list = netUi.gamesList;
  list.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'game-row game-head';
  head.innerHTML = `<span class="g-title">${t('lobby.colGame')}</span>`
    + `<span class="g-players">${t('lobby.colPlayers')}</span>`
    + `<span class="g-map">${t('lobby.colMap')}</span>`
    + `<span class="g-loc">${t('lobby.colLocation')}</span>`
    + `<span class="g-server">${t('lobby.colServer')}</span>`;
  list.append(head);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'games-empty';
    empty.textContent = lobbyGames.open.length
      ? t('lobby.emptyFiltered')
      : t('lobby.emptyNone');
    list.append(empty);
  }
  for (const m of rows) {
    const row = document.createElement('div');
    row.className = 'game-row' + (m.room === lobbySelectedRoom ? ' selected' : '');
    row.dataset.room = m.room;
    row.innerHTML = `<span class="g-title">${m.locked ? `<span class="g-lock" title="${t('lobby.lockTitle')}">🔒</span> ` : ''}${m.title}</span>`
      + `<span class="g-players">${m.playersText}</span>`
      + `<span class="g-map">${m.mapText}</span>`
      + `<span class="g-loc">${m.server}</span>`
      + `<span class="g-server">${qualitySquare(m.quality)}${m.pingText}</span>`;
    row.addEventListener('click', () => {
      lobbySelectedRoom = m.room;
      renderLobbyGames();
    });
    row.addEventListener('dblclick', () => joinListedGame(m.room));
    list.append(row);
  }
  if (netUi.joinLobbyBtn) {
    // Join needs a selection that is actually on screen: one the
    // filters hide cannot be joined from here.
    netUi.joinLobbyBtn.disabled = !selectionSurvives(lobbySelectedRoom, rows);
  }
  if (netUi.gamesNote) {
    const n = lobbyGames.inProgress;
    netUi.gamesNote.hidden = !(n > 0);
    netUi.gamesNote.textContent = n > 0
      ? t(n === 1 ? 'lobby.inProgressOne' : 'lobby.inProgressOther', { n })
      : '';
  }
}

/// The controls row's Server dropdown: Any + every region. The
/// options follow regionList (the relay's /regions replaces the
/// built-in mirror); the current filter value is preserved.
function renderRegionFilter() {
  const sel = netUi && netUi.gamesRegionFilter;
  if (!sel) return;
  sel.innerHTML = '';
  const any = document.createElement('option');
  any.value = '';
  any.textContent = t('lobby.any');
  sel.append(any);
  for (const r of regionList) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.name;
    sel.append(opt);
  }
  sel.value = lobbyFilters.region;
}

/// The sidebar's Connection Quality panel (M11): every region
/// with the player's live ping from the probe cycle and its
/// quality square — the reference browser's panel, our regions.
function renderConnQuality() {
  if (!netUi || !netUi.connQualityList) return;
  const list = netUi.connQualityList;
  list.innerHTML = '';
  for (const r of regionList) {
    const ms = lobbyPings[r.id];
    const row = document.createElement('div');
    row.className = 'cq-row';
    row.innerHTML = `<span class="cq-name">${r.name}</span>`
      + `<span class="cq-ms">${typeof ms === 'number' ? Math.round(ms) : '…'}</span>`
      + qualitySquare(pingQuality(typeof ms === 'number' ? ms : null));
    list.append(row);
  }
}

function joinListedGame(room) {
  const entry = lobbyGames.open.find((g) => g.room === room);
  const target = joinTarget(entry);
  if (!target) return;
  lobbySelectedRoom = null;
  openLobby(target);
}

/// The quiet way out of the browser: into a solo match. M10:
/// solo passes through the loading screen too — but the screen
/// lasts exactly as long as the real load takes (the WASM +
/// artwork fetch on first play; near-instant after that). No
/// artificial delay, ever. From an online match it leaves first.
async function playSoloFromLobby() {
  stopLobbyBrowser();
  if (net && (net.phase === 'playing' || net.phase === 'peer-left')) {
    leaveNetMatch('abandoned');
    setPaused(false);
    playing = true;
    return;
  }
  // Play (2026-10-23): fullscreen + pointer lock, asked HERE —
  // inside the click, while the gesture still counts; the start
  // itself lands after the async load, far past it.
  enterGameCapture();
  if (net) teardownNet();
  showOverlay(netUi.onlineOverlay, false);
  // Solo loading screen: one seat — you, loading, then loaded.
  if (netUi) {
    showOverlay(netUi.loadingOverlay, true);
    netUi.loadSlotHost.innerHTML =
      `<span class="slot-name">${t('load.blueYou')}</span>` +
      `<span class="slot-state">${t('load.loadingSeat')}</span>`;
    netUi.loadSlotGuest.style.display = 'none';
    setLoadingStatus(t('load.status'));
  }
  try {
    await ensureGameLoaded((t) => setLoadingStatus(t));
  } catch {
    hideLoading();
    openLobby(null);
    lobbyStatus(t('status.loadFail'));
    return;
  }
  resetSim(matchMode);
  hideLoading();
  setInMatch(true); // solo start: the game appears
  setPaused(false);
  playing = true;
}

// --- replay playback -----------------------------------------------------------

/// NET-08 fog choice: the playback bar cycles the viewer's fog
/// through each seat in the recording, then the fully revealed map,
/// then back. Fog states are derived from the sim per seat on every
/// frame (myFog), never stored in the replay.
function playbackFogLabel() {
  if (!playback) return '';
  if (playback.fogView === 'all') return t('pb.fogAll');
  const idx = playback.owners.indexOf(playback.fogView);
  return t('pb.fogPlayer', { n: idx >= 0 ? idx + 1 : 1 });
}

function cyclePlaybackFog() {
  if (!playback) return;
  const choices = [...playback.owners, 'all'];
  const cur = choices.indexOf(playback.fogView);
  playback.fogView = choices[(cur + 1) % choices.length];
  // Explored-memory (last-seen enemy buildings) belongs to the
  // previous view's fog; it must not leak into the new view.
  seenBuildings.clear();
  if (netUi && netUi.pbFog) netUi.pbFog.textContent = playbackFogLabel();
}

async function startPlayback(rec) {
  if (net) teardownNet();
  // A replay re-simulates the match, so it needs the game loaded
  // (M10 load order) — a first-ever Watch click loads it here.
  try {
    await ensureGameLoaded();
  } catch {
    flash(t('status.loadFail'));
    return;
  }
  const events = replayEvents(rec);
  if (!events) {
    flash(t('flash.notReplay'));
    return;
  }
  const owners = Array.isArray(rec.seats) && rec.seats.length >= 2
    ? rec.seats : [0, 2];
  // Package C: a recording made under victory settings carries
  // them in its meta and rebuilds under them; older recordings
  // have none and replay as the Conquest they were.
  matchVictory = normalizeVictory(rec.victory);
  // Teams T1: a recording made under a team assignment carries
  // it the same way; older recordings have none and replay as
  // the distinct-team matches they were (junk → defaults).
  matchTeams = normalizeTeams(rec.teams);
  // Teams T3b: a recording made unlocked carries its posture
  // the same way; older recordings have none and replay as the
  // locked matches they were (junk → locked).
  matchTeamsUnlocked = normalizeTeamsUnlocked(rec.teamsUnlocked);
  // MAP-02: a recording made on a sized map carries its size
  // tag the same way; older recordings have none and replay as
  // the Tiny matches they were (junk → Tiny).
  matchMapSize = normalizeMapSize(rec.mapSize);
  sim = rec.modeTag === 0
    ? new WasmSim(rec.seed)
    : buildMatchSim(rec.seed, rec.modeTag, matchVictory, matchTeams, matchTeamsUnlocked, matchMapSize);
  playback = {
    rec, events, idx: 0, owners,
    view: typeof rec.view === 'number' ? rec.view : owners[0],
    fogView: typeof rec.view === 'number' ? rec.view : owners[0],
    speed: 1, playing: true, acc: 0, last: 0, done: false,
    totalTicks: rec.ticks || 0,
  };
  adoptSim(sim, playback.view);
  setInMatch(true); // playback entry: the game appears
  // adoptSim replaced `sim` with itself and cleared playback? No —
  // adoptSim does not touch playback; but it DOES reset local state.
  playback.last = performance.now();
  if (netUi && netUi.playbackBar) {
    netUi.playbackBar.hidden = false;
    netUi.pbLabel.textContent = t('pb.line', {
      detail: (rec.region ? regionName(rec.region) + ' · ' : '') + t('pb.seedPart', { seed: rec.seed }),
    });
    netUi.pbToggle.textContent = t('pb.pause');
    netUi.pbSpeed.textContent = '1×';
    if (netUi.pbFog) netUi.pbFog.textContent = playbackFogLabel();
  }
  playing = true;
  setPaused(false);
  flash(t('flash.playingReplay'));
}

function exitPlayback() {
  playback = null;
  if (netUi && netUi.playbackBar) netUi.playbackBar.hidden = true;
  resetSim(matchMode);
  playing = true;
  setPaused(false);
}

function stepReplayTick() {
  const tickNow = sim.tick_count();
  while (playback.idx < playback.events.length
      && playback.events[playback.idx].tick <= tickNow) {
    const e = playback.events[playback.idx++];
    for (const c of e.s0) netApplyCommand(sim, c, playback.owners[0], (o) => netTcIdOf(sim, o));
    if (e.s1) {
      for (const c of e.s1) netApplyCommand(sim, c, playback.owners[1], (o) => netTcIdOf(sim, o));
    }
  }
  sim.tick();
  if (playback.totalTicks && sim.tick_count() >= playback.totalTicks) {
    playback.done = true;
    playback.playing = false;
    if (netUi) netUi.pbToggle.textContent = t('pb.play');
    flash(t('flash.replayEnded'));
  }
}

function drivePlayback(now) {
  if (!playback.playing) {
    playback.last = now;
    return;
  }
  if (!playback.last) playback.last = now;
  // Replay playback follows the same pacing as live play — the
  // advanceTicks conversion at the MATCH's recorded speed (SIM-11;
  // replays recorded before the setting existed carry no speed and
  // pace at GAME_SPEED) — times the viewer's own speed setting.
  // (playback.acc is a game-ms remainder.)
  const adv = advanceTicks(
    playback.acc, Math.min(now - playback.last, 250) * playback.speed,
    isGameSpeed(playback.rec.speed) ? playback.rec.speed : GAME_SPEED);
  playback.last = now;
  playback.acc = adv.accMs;
  let n = 0;
  while (n < adv.ticks && n < 24 && !playback.done) {
    stepReplayTick();
    n++;
  }
  if (adv.ticks > n) playback.acc = 0; // shed the backlog, as the old cap did
}

/// Download a replay object as a .json file.
function downloadReplay(replayObj) {
  if (!replayObj) {
    flash(t('flash.noReplayYet'));
    return;
  }
  const blob = new Blob([JSON.stringify(replayObj)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `skirmish2-replay-seed${replayObj.seed}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  // Success feedback (bot-loop fix, 2026-10-25): until now the ONLY
  // flash in this function was the no-replay failure case, so a
  // successful download was invisible in-page — three live sessions
  // in a row clicked "Download replay" and saw nothing happen at
  // all, reading the button as dead. Confirm the save like every
  // other completed action does.
  flash(t('flash.replaySaved'));
}

function currentReplay() {
  if (playback) return playback.rec;
  if (net && net.recorder) {
    return net.finalReplay || net.recorder.finish({
      result: 'ongoing', ticks: sim.tick_count(),
    });
  }
  if (localRecorder) {
    return localRecorder.finish({
      result: matchEnded ? 'finished' : 'ongoing', ticks: sim.tick_count(),
    });
  }
  return null;
}

/// NET-09: download the current sim state as a .sk2save file —
/// the pause menu's Save game button. The bytes are the sim's
/// own serialization (Sim::save_game): the full state plus its
/// verifying hash, no renderer data. Local matches only: an
/// online match belongs to two clients at once, and its restore
/// path is rejoin (re-simulation), not a snapshot.
function downloadSave() {
  if (!sim || playback || builtMode === 'online') {
    flash(t('flash.saveUnavailable'));
    return;
  }
  const blob = new Blob([sim.save_game()], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `skirmish2-save-tick${sim.tick_count()}.sk2save`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  flash(t('flash.gameSaved'));
}

/// NET-09: adopt a restored sim as THE match (the pause menu's
/// Load): the same per-match client resets resetSim performs,
/// for a sim that arrives whole from a save file instead of
/// being built from a seed. The save carries no command stream,
/// so the restored match has no replay to download
/// (localRecorder stays null, exactly like an online match) —
/// the game itself continues from the saved tick, bit-identical
/// to the match that was saved.
function adoptLoadedSim(loaded) {
  const tag = loaded.mode();
  const mode = tag === 1 ? 'easy' : tag === 2 ? 'normal' : 'sandbox';
  // Teams T3b: a save's lock posture lives inside the sim and
  // the ABI exposes no read for it, so the panel conservatively
  // renders its selector disabled for a loaded match — never
  // offer a control whose acceptance this client cannot know.
  matchTeamsUnlocked = false;
  matchMode = mode;
  builtMode = mode;
  matchEnded = false;
  endOverlay.style.display = 'none';
  closeLivePanels(); // a loaded match starts with no live panel open
  localOwner = 0; // a loaded save is always played from the first seat
  playback = null;
  if (typeof netUi !== 'undefined' && netUi && netUi.playbackBar) {
    netUi.playbackBar.hidden = true;
  }
  sim = loaded;
  resetScoreHistory(); // INF-11: a loaded match starts a fresh timeline
  localRecorder = null;
  // The pause menu's mode radios must agree with the loaded
  // match — Restart applies the checked one.
  for (const inp of modeInputs) inp.checked = inp.value === mode;
  seenBuildings.clear(); // last-known enemy buildings are per-match
  resetEventFeed();
  resetAudioWorldState();
  refreshWorldLayers();
  vilAnim.clear();
  prevPos.clear();
  lastNodeKind.clear();
  carryKind.clear();
  atNodeNow.clear();
  archerShoot.clear();
  seenProjKeys.clear();
  for (const k of Object.keys(UNIT_POSE_STATE)) delete UNIT_POSE_STATE[k];
  occDeselect('restart'); // FIX #18 (occorder21): a (re)started match clears the selection
  qualLogRequest(); // QUALITYLOG: the fresh match's first frames report qualstate
  selectUnits(new Set()); // also clears any building selection
  placement = null;
  controlGroups.clear();
  groupTaps.reset();
  idleCycleVil = -1;
  idleCycleMil = -1;

  // Camera: centered on the Town Center, like a fresh match.
  const kinds = sim.entity_kinds();
  const pos = sim.positions();
  const tc = kinds.indexOf(KIND_TC);
  myTcId = tc;
  camS = INITIAL_S;
  const [ox, oy] = centerCamera(
    pos[tc * 2], pos[tc * 2 + 1], camS, canvas.width, canvas.height);
  camOx = ox;
  camOy = oy;
}

// --- i18n: static strings + the language switch -------------------
// applyStaticStrings re-voices every static element of the page
// from the string table (play/i18n.js). applyLocale is the ONE
// switch path (both language selects call it): persist the
// choice, rebuild the name tables, re-voice the statics, and
// re-run the live renderers so the current screen changes
// language immediately, without a reload.
function setText(id, key, vars) {
  const e = document.getElementById(id);
  if (e) e.textContent = t(key, vars);
}
function setAttr(id, attr, key) {
  const e = document.getElementById(id);
  if (e && e.setAttribute) e.setAttribute(attr, t(key));
}
function setTitle(id, key) {
  const e = document.getElementById(id);
  if (e) e.title = t(key);
}
function setPlaceholder(id, key) {
  const e = document.getElementById(id);
  if (e) e.placeholder = t(key);
}
function setOptions(id, pairs) {
  const sel = document.getElementById(id);
  if (!sel || !sel.options) return;
  for (const opt of sel.options) {
    const k = pairs[opt.value];
    if (k) opt.textContent = t(k);
  }
}

function applyStaticStrings() {
  document.title = t('title.play');
  if (document.documentElement) document.documentElement.lang = getLocale();
  // Beta strip (2026-10-25): one line at the very top of the page,
  // following the language switcher like every other static.
  setText('beta-banner-text', 'beta.banner');
  // Top bar (the age chip / idle titles; the fullscreen button's
  // title is syncFullscreenUi's, called by applyLocale).
  setAttr('res-group', 'aria-label', 'top.resources');
  setTitle('res-age-chip', 'top.currentAge');
  setTitle('idle-vil-btn', 'top.idleVillagers');
  setTitle('idle-mil-btn', 'top.idleMilitary');
  setTitle('pause-btn', 'top.menuTitle');
  // The label lives in its own span (play/index.html): writing
  // EVERY text node of the button — the old loop — also rewrote
  // the whitespace node before the banner icon, which painted
  // the word twice ("Menu [banner] Menu", Claudio 2026-10-20).
  setText('pause-btn-label', 'top.menu');
  // Diplomacy (Package K): the top-bar door and the screen's
  // statics; its live values are refreshDiplo's.
  setTitle('diplo-btn', 'top.diplomacyTitle');
  setText('diplo-btn-label', 'top.diplomacy');
  setText('diplo-title', 'diplo.title');
  setAttr('diplo-close', 'aria-label', 'diplo.close');
  setText('diplo-col-player', 'diplo.player');
  setText('diplo-col-stance', 'diplo.stance');
  setText('diplo-col-incoming', 'diplo.incoming');
  setText('diplo-col-age', 'diplo.age');
  setText('diplo-col-score', 'diplo.score');
  setText('diplo-col-pop', 'diplo.population');
  setText('diplo-you-name', 'diplo.you');
  setText('diplo-foe-name', 'diplo.opponent');
  // Teams T3b: applyLocale no longer paints the foe stance cell
  // — refreshDiplo owns it now (real ABI data, not the pre-T3b
  // hardcoded "Enemy" literal, which remains only as the
  // pre-sim placeholder in the HTML).
  setText('flare-btn-label', 'flare.button');
  setTitle('flare-btn', 'flare.title');
  setText('diplo-tribute-title', 'diplo.tribute');
  setText('diplo-tribute-note', 'diplo.tributeNote');
  // Score + Technology Tree (INF-11 + INF-06): the top-bar
  // doors and the two screens' statics; live values are
  // refreshScoreboard's / refreshTechTree's.
  setTitle('score-btn', 'top.scoreTitle');
  setText('score-btn-label', 'top.score');
  setText('score-title', 'score.title');
  setAttr('score-close', 'aria-label', 'score.close');
  setText('score-col-player', 'diplo.player');
  setText('score-col-age', 'diplo.age');
  setText('score-col-pop', 'diplo.population');
  setText('score-col-total', 'diplo.score');
  setText('score-you-name', 'diplo.you');
  setText('score-foe-name', 'diplo.opponent');
  setTitle('techtree-btn', 'top.techtreeTitle');
  setText('techtree-btn-label', 'top.techtree');
  setText('techtree-title', 'tree.title');
  setAttr('techtree-close', 'aria-label', 'tree.close');
  setAttr('cmd-panel', 'aria-label', 'panel.commands');
  setAttr('sel-panel', 'aria-label', 'panel.selection');
  setAttr('minimap-wrap', 'aria-label', 'panel.minimap');
  setTitle('page-eco', 'cmd.ecoTitle');
  setTitle('page-mil', 'cmd.milTitle');
  // Pause menu.
  setText('pause-title', 'pause.title');
  setAttr('menu-close', 'aria-label', 'pause.closeMenu');
  setText('resume-btn', 'pause.resume');
  setText('help-btn', 'pause.howToPlay');
  setText('restart-btn', 'pause.restart');
  setText('btn-online', 'pause.playOnline');
  setText('net-note', 'pause.netNote');
  setText('btn-resign', 'pause.resign');
  setText('btn-download-replay', 'end.downloadReplay');
  setText('btn-watch-replay', 'pause.watchReplay');
  setText('btn-save-game', 'pause.saveGame');
  setText('btn-load-game', 'pause.loadGame');
  setAttr('mode-row', 'aria-label', 'pause.matchMode');
  setText('mode-sandbox-txt', 'mode.sandbox');
  setText('mode-easy-txt', 'mode.aiEasy');
  setText('mode-normal-txt', 'mode.aiNormal');
  setText('mode-note', 'pause.modeNote');
  setAttr('victory-row', 'aria-label', 'pause.victory');
  setText('vic-conquest-txt', 'victory.conquest');
  setText('vic-regicide-txt', 'victory.regicide');
  setText('vic-sudden-txt', 'victory.sudden');
  setText('vic-time-txt', 'victory.time');
  setText('vic-score-txt', 'victory.score');
  setText('vic-relic-txt', 'victory.relic');
  setText('vic-deathmatch-txt', 'victory.deathMatch');
  setText('vic-empirewars-txt', 'victory.empireWars');
  setText('vic-koth-txt', 'victory.kingOfTheHill');
  setText('vic-allied-txt', 'victory.alliedVictory');
  setText('vic-unlocked-txt', 'set.unlockedTeams');
  setText('victory-note', 'pause.victoryNote');
  setAttr('quality-row', 'aria-label', 'pause.visualQuality');
  setText('quality-title', 'pause.quality');
  setText('q-auto', 'quality.auto');
  setText('q-high', 'quality.high');
  setText('q-medium', 'quality.medium');
  setText('q-low', 'quality.low');
  setText('quality-note', 'pause.qualityNote');
  setAttr('speed-row', 'aria-label', 'pause.speed');
  setText('speed-title', 'pause.speed');
  setText('sp-17', 'speed.standard');
  setText('speed-note', 'pause.speedNote');
  setAttr('audio-row', 'aria-label', 'audio.title');
  setText('audio-title', 'audio.title');
  setText('audio-enabled-txt', 'audio.enabled');
  setText('audio-volume-txt', 'audio.volume');
  setText('audio-note', 'audio.note');
  setText('test-note', 'pause.testBuildNote');
  setText('back-site-link', 'pause.backToSite');
  setText('legal-note', 'legal.note');
  setText('capture-overlay-txt', 'capture.click');
  setText('lang-label-lobby', 'lang.label');
  setText('lang-label-pause', 'lang.label');
  // Help overlay (the items carry <strong> markup — innerHTML).
  setText('help-title', 'help.title');
  setAttr('help-close-x', 'aria-label', 'help.closeGuide');
  setText('help-close', 'help.close');
  setText('help-esc-note', 'help.escNote');
  if (document.querySelectorAll) {
    document.querySelectorAll('.howto li').forEach((li, i) => {
      li.innerHTML = t('help.i' + (i + 1));
    });
  }
  // End card + net overlays.
  setText('end-restart-btn', 'end.restart');
  setText('end-menu-btn', 'end.backToMenu');
  setText('end-replay-btn', 'end.downloadReplay');
  setText('end-score-you', 'end.scoreYou');
  setText('end-score-foe', 'end.scoreFoe');
  setText('end-score-military-l', 'end.scoreMilitary');
  setText('end-score-economy-l', 'end.scoreEconomy');
  setText('end-score-technology-l', 'end.scoreTechnology');
  setText('end-score-society-l', 'end.scoreSociety');
  setText('end-score-total-l', 'end.scoreTotal');
  // INF-11 statistics statics (values are renderEndStats').
  setText('end-timeline-l', 'end.timelineTitle');
  setText('end-stats-you', 'end.scoreYou');
  setText('end-stats-foe', 'end.scoreFoe');
  setText('end-stats-killed-l', 'end.statsUnitsKilled');
  setText('end-stats-lost-l', 'end.statsUnitsLost');
  setText('end-stats-razed-l', 'end.statsBuildingsRazed');
  setText('end-stats-blost-l', 'end.statsBuildingsLost');
  setText('end-stats-food-l', 'end.statsFood');
  setText('end-stats-wood-l', 'end.statsWood');
  setText('end-stats-gold-l', 'end.statsGold');
  setText('end-stats-stone-l', 'end.statsStone');
  setText('end-techs-l', 'end.techsTitle');
  setText('end-viewmap-btn', 'end.viewMap');
  setText('end-results-chip', 'end.results');
  // End-of-match feedback block (its GitHub line is the anchor's
  // text; the stub DOMs have no querySelector hit and skip it).
  setText('feedback-q', 'feedback.question');
  setAttr('feedback-close', 'aria-label', 'feedback.dismiss');
  setAttr('feedback-stars', 'aria-label', 'feedback.rateMatch');
  setPlaceholder('feedback-text', 'feedback.placeholder');
  setText('feedback-send', 'feedback.send');
  setText('feedback-thanks', 'feedback.thanks');
  // The report form and the profile row (2026-10-24). The report
  // type options carry VALUES the relay whitelists
  // (urgent/contribution/other) — only their LABELS are
  // localized here.
  setText('btn-report', 'report.menuEntry');
  setText('report-title', 'report.title');
  setText('report-send', 'report.send');
  setText('report-close', 'help.close');
  setPlaceholder('report-text', 'report.placeholder');
  setPlaceholder('report-name', 'report.namePlaceholder');
  if (reportType) {
    const labels = {
      urgent: t('report.typeUrgent'),
      contribution: t('report.typeContribution'),
      other: t('report.typeOther'),
    };
    const opts = reportType.options || [];
    for (let i = 0; i < opts.length; i++) {
      if (labels[opts[i].value]) opts[i].textContent = labels[opts[i].value];
    }
  }
  setText('profile-name-label', 'profile.nameLabel');
  setPlaceholder('player-name', 'profile.namePlaceholder');
  for (const btn of feedbackStarBtns) {
    if (btn && btn.setAttribute) {
      const n = Number(btn.dataset.stars);
      btn.setAttribute('aria-label', n === 1 ? t('feedback.rateOne') : t('feedback.rateMany', { n }));
    }
  }
  if (document.querySelector) {
    const ghLink = document.querySelector('#feedback-gh-line a');
    if (ghLink) ghLink.textContent = t('feedback.starGithub');
  }
  setText('net-wait', 'netwait.text');
  setText('desync-title', 'desync.title');
  setText('btn-desync-replay', 'end.downloadReplay');
  setText('btn-desync-close', 'end.backToMenu');
  setText('peer-title', 'peer.title');
  setText('peer-detail', 'peer.detailDefault');
  setText('btn-claim-victory', 'peer.claim');
  setText('btn-leave-match', 'peer.leave');
  // Lobby browser + create panel + room screen.
  setAttr('online-close', 'aria-label', 'lobby.close');
  setText('lobby-title-h', 'lobby.title');
  setText('lobby-sub', 'lobby.sub');
  setText('lbl-search', 'lobby.search');
  setPlaceholder('games-search', 'lobby.searchPlaceholder');
  setText('btn-refresh-games', 'lobby.refresh');
  setText('lbl-password', 'lobby.password');
  setText('lbl-server', 'lobby.server');
  setText('btn-solo', 'lobby.playSolo');
  setText('btn-join-lobby', 'lobby.join');
  setText('btn-create-open', 'lobby.create');
  setText('create-title-h', 'create.title');
  setText('btn-create-back', 'create.back');
  setText('create-note', 'create.note');
  setAttr('privacy-row', 'aria-label', 'create.privacyLabel');
  setText('priv-public-txt', 'create.public');
  setText('priv-private-txt', 'create.private');
  setPlaceholder('room-password', 'create.pwPlaceholder');
  setText('settings-title', 'set.title');
  setText('set-map-name', 'set.map');
  setText('set-map-value', 'map.arabia');
  setText('set-map-size-name', 'set.mapSize');
  setText('set-victory-name', 'set.victory');
  setOptions('create-victory', {
    conquest: 'victory.conquest', regicide: 'victory.regicide', sudden: 'victory.sudden',
  });
  setText('set-victory-time-name', 'victory.time');
  setText('set-victory-score-name', 'victory.score');
  setText('set-victory-relic-name', 'victory.relic');
  setText('set-victory-deathmatch-name', 'victory.deathMatch');
  setText('set-victory-empirewars-name', 'victory.empireWars');
  setText('set-victory-koth-name', 'victory.kingOfTheHill');
  setText('set-victory-allied-name', 'victory.alliedVictory');
  setText('set-teams-unlocked-name', 'set.unlockedTeams');
  setText('set-players-name', 'set.players');
  setText('set-guest-name', 'set.guestSlot');
  const slotOptions = {
    open: 'slot.openOption', 'ai-easy': 'mode.aiEasy',
    'ai-normal': 'mode.aiNormal', closed: 'slot.closedOption',
  };
  setOptions('create-guest-slot', slotOptions);
  setOptions('guest-slot-select', slotOptions);
  setText('set-speed-name', 'pause.speed');
  setOptions('create-speed', {
    1: 'speed.10', 1.5: 'speed.15', 1.7: 'speed.standard', 2: 'speed.20',
  });
  setText('btn-create-game', 'lobby.create');
  setText('room-title-h', 'room.title');
  setText('slot-control-txt', 'set.guestSlot');
  setText('team-control-txt', 'set.guestTeam');
  setText('unlocked-control-txt', 'set.unlockedTeams');
  setOptions('guest-team-select', {
    opponent: 'team.opponentOption', ally: 'team.allyOption',
  });
  setText('room-listed-line', 'room.listedLine');
  setText('room-private-line', 'room.privateLine');
  setPlaceholder('pw-input', 'room.pwPlaceholder');
  setText('btn-pw-enter', 'room.enter');
  setText('invite-txt', 'room.invite');
  setText('btn-closed-create', 'room.createNew');
  setText('btn-closed-browse', 'room.browseGames');
  setText('btn-copy-link', 'room.copyLink');
  setText('btn-share-link', 'room.share');
  setText('btn-play-friend', 'lobby.playFriend');
  setText('play-friend-note', 'lobby.playFriendNote');
  setText('conn-title-h', 'conn.title');
  setText('loading-title-h', 'load.title');
  // Ad slots: the caption + note (the slot bodies belong to ads.js).
  if (document.querySelectorAll) {
    document.querySelectorAll('.ad-label').forEach((e) => { e.textContent = t('ad.label'); });
    document.querySelectorAll('.ad-note').forEach((e) => { e.textContent = t('ad.note'); });
  }
  // Playback bar (its label is startPlayback's while one runs).
  setText('pb-exit', 'pb.exit');
  if (!playback) setText('pb-label', 'pb.label');
}

function applyLocale(loc) {
  setLocale(loc);
  refreshNames();
  applyStaticStrings();
  refreshNameUi(); // the lobby name field follows the locale paint
  syncFullscreenUi();
  syncCloseGameUi(); // the Close game labels follow the locale too
  cmdSig = '';
  selSig = '';
  lastAge = -1;
  for (const id of ['lang-select', 'lang-select-pause']) {
    const s = document.getElementById(id);
    if (s) s.value = getLocale();
  }
  if (netUi) {
    renderLobbyGames();
    renderRegionFilter();
    renderConnQuality();
    renderRegionList(lobbyPings);
    renderRoom();
    updateNetStatus();
    // In the browser (no room yet) the status line is the
    // standing pick-a-server prompt — re-voice it too. In a
    // room it carries event history and is left alone.
    if (net && !net.room) lobbyStatus(t('status.pickServer'));
    if (playback && netUi.pbToggle) {
      netUi.pbToggle.textContent = playback.playing ? t('pb.pause') : t('pb.play');
    }
    if (playback && netUi.pbFog) {
      netUi.pbFog.textContent = playbackFogLabel();
    }
  }
  syncAudioUi();
}

/// Reflect the audio engine's persisted settings in the pause
/// menu's controls (called on boot, on every locale switch —
/// applyStaticStrings re-voices the labels — and after a change).
function syncAudioUi() {
  const s = gameAudio.settings();
  if (audioEnabledInput) audioEnabledInput.checked = s.enabled;
  if (audioVolumeInput) audioVolumeInput.value = String(Math.round(s.volume * 100));
}

async function main() {
  // M10 load order: NO WASM init and NO sim at boot. The lobby is
  // light — the game loads inside the loading phase, when a
  // match actually starts (ensureGameLoaded). HALF/GW/GH/CS/OBST
  // and the minimap geometry are set there, from a probe sim.
  HALF = null;
  fitCanvas();
  addEventListener('resize', () => {
    fitCanvas();
  });

  // --- Menus -----------------------------------------------------------
  // No start screen (Claudio's direction, 2026-10-17): online is
  // the front door (the Lobby Browser below); solo starts from
  // it in one tap. The mode radios live in the pause menu;
  // Restart applies the checked one.
  for (const inp of modeInputs) inp.checked = inp.value === matchMode;
  function chosenMode() {
    const chosen = document.querySelector('input[name="match-mode"]:checked');
    return chosen ? chosen.value : matchMode;
  }
  // Package C: the victory controls beside the mode radios. The
  // pick updates chosenVictory on every change (the speed-row
  // pattern); Restart's resetSim builds under it.
  function syncVictoryInputs() {
    const pick = victoryPickOf(chosenVictory);
    for (const inp of victoryInputs) inp.checked = inp.value === pick.kind;
    if (vicTimeInput) vicTimeInput.value = String(pick.minutes);
    if (vicScoreInput) vicScoreInput.value = String(pick.score);
    if (vicRelicInput) vicRelicInput.checked = pick.relicVictory;
    if (vicDeathMatchInput) vicDeathMatchInput.checked = pick.deathMatch;
    if (vicEmpireWarsInput) vicEmpireWarsInput.checked = pick.empireWars;
    if (vicKothInput) vicKothInput.checked = pick.kingOfTheHill;
    if (vicAlliedInput) vicAlliedInput.checked = pick.alliedVictory;
    // Teams T3b: the unlocked toggle beside the victory boxes is
    // team settings, not victory settings — it syncs alongside.
    if (vicUnlockedInput) vicUnlockedInput.checked = chosenTeamsUnlocked;
  }
  function readVictoryInputs() {
    const chosen = document.querySelector('input[name="victory-mode"]:checked');
    chosenVictory = victoryFromPick(
      chosen ? chosen.value : 'conquest',
      vicTimeInput ? vicTimeInput.value : 0,
      vicScoreInput ? vicScoreInput.value : 0,
      vicRelicInput ? vicRelicInput.checked : false,
      {
        deathMatch: vicDeathMatchInput ? vicDeathMatchInput.checked : false,
        empireWars: vicEmpireWarsInput ? vicEmpireWarsInput.checked : false,
        kingOfTheHill: vicKothInput ? vicKothInput.checked : false,
        alliedVictory: vicAlliedInput ? vicAlliedInput.checked : false,
      });
    // Teams T3b: the unlocked toggle updates its own pick on
    // every change, applied on Restart like the victory pick.
    chosenTeamsUnlocked = vicUnlockedInput ? vicUnlockedInput.checked : false;
  }
  for (const inp of victoryInputs) inp.addEventListener('change', readVictoryInputs);
  if (vicTimeInput) vicTimeInput.addEventListener('change', readVictoryInputs);
  if (vicScoreInput) vicScoreInput.addEventListener('change', readVictoryInputs);
  if (vicRelicInput) vicRelicInput.addEventListener('change', readVictoryInputs);
  if (vicDeathMatchInput) vicDeathMatchInput.addEventListener('change', readVictoryInputs);
  if (vicEmpireWarsInput) vicEmpireWarsInput.addEventListener('change', readVictoryInputs);
  if (vicKothInput) vicKothInput.addEventListener('change', readVictoryInputs);
  if (vicAlliedInput) vicAlliedInput.addEventListener('change', readVictoryInputs);
  if (vicUnlockedInput) vicUnlockedInput.addEventListener('change', readVictoryInputs);
  syncVictoryInputs();
  playing = false; // no match exists until one is entered
  paused = false;
  // The Menu button is the ONLY way to show the pause menu
  // (Claudio, 2026-10-23) — and it toggles it back closed, so
  // the menu is fully Menu-button-driven; Escape never shows
  // it (see the keydown handler).
  pauseBtn.addEventListener('click', () => setPaused(!paused));
  // Diplomacy (Package K): its own top-bar door, toggling like
  // the Menu button — and, unlike the menu, it never pauses.
  if (diploBtn) diploBtn.addEventListener('click', () => setDiplo(diploOverlay.style.display === 'none'));
  // Teams T3b (NET-11): the foe row's stance selector — enabled
  // only in unlocked matches (refreshDiplo owns the disabled
  // state); a change issues the diplomacy command through the
  // ordinary path (issue → applyLocalOrder locally, the bundle
  // online), and the panel repaints from the sim's table.
  const diploStanceSelect = document.getElementById('diplo-foe-stance-select');
  if (diploStanceSelect) {
    diploStanceSelect.addEventListener('change', () => {
      const tag = Number(diploStanceSelect.value);
      if (tag === 0 || tag === 1 || tag === 2) {
        if (issue({ t: 'diplomacy', to: foeOwner(), s: tag })) {
          playAudioCue('click');
        }
        refreshDiplo();
      }
    });
  }
  const diploClose = document.getElementById('diplo-close');
  if (diploClose) diploClose.addEventListener('click', () => setDiplo(false));
  // Teams T3b (INF-04): the Signal Allies button beside the
  // minimap arms a one-shot flare click (minimap or world);
  // clicking it again disarms. In solo/AI matches it still arms
  // — the sender sees their own marker (presentation only).
  const flareBtn = document.getElementById('flare-btn');
  if (flareBtn) {
    flareBtn.addEventListener('click', () => {
      if (!playing || playback) return;
      setFlareArm(!flareArm);
      if (flareArm) flash(t('flare.armed'));
    });
  }
  // Score + Technology Tree (INF-11 + INF-06): top-bar doors
  // like diplomacy's — toggle open/closed, never pause.
  if (scoreBtn) scoreBtn.addEventListener('click', () => setScore(scoreOverlay.style.display === 'none'));
  const scoreClose = document.getElementById('score-close');
  if (scoreClose) scoreClose.addEventListener('click', () => setScore(false));
  if (techtreeBtn) techtreeBtn.addEventListener('click', () => setTechTree(techtreeOverlay.style.display === 'none'));
  const techtreeClose = document.getElementById('techtree-close');
  if (techtreeClose) techtreeClose.addEventListener('click', () => setTechTree(false));
  // INF-11's View map and the way back to the results.
  const viewMapBtn = document.getElementById('end-viewmap-btn');
  if (viewMapBtn) viewMapBtn.addEventListener('click', () => setRevealMap(true));
  const resultsChip = document.getElementById('end-results-chip');
  if (resultsChip) resultsChip.addEventListener('click', () => setRevealMap(false));
  if (fullscreenBtn) fullscreenBtn.addEventListener('click', toggleFullscreen);
  if (pauseFullscreenBtn) pauseFullscreenBtn.addEventListener('click', toggleFullscreen);
  // The floating exit pill: visible only in fullscreen (see
  // syncFullscreenUi), and its click is the same exit path.
  if (fsExitPill) fsExitPill.addEventListener('click', toggleFullscreen);
  // Close game: one click out (or, over a live match, the
  // Leave/Stay confirm first). Stay only folds the confirm away;
  // Leave runs the whole exit.
  if (closeGameBtn) closeGameBtn.addEventListener('click', onCloseGameClick);
  if (closeGameStayBtn) closeGameStayBtn.addEventListener('click', hideCloseGameConfirm);
  if (closeGameLeaveBtn) closeGameLeaveBtn.addEventListener('click', closeGameExit);
  syncCloseGameUi();
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  document.addEventListener('pointerlockchange', syncPointerLock);
  document.addEventListener('webkitpointerlockchange', syncPointerLock);
  document.addEventListener('pointerlockerror', onPointerLockError);
  document.addEventListener('webkitpointerlockerror', onPointerLockError);
  syncFullscreenUi();
  // Locked play: the virtual cursor + the HUD event router.
  wirePointerLockRouting();
  // Re-entry (2026-10-23): after an Esc-unlock or an Alt+Tab, the
  // next click INTO the game re-captures (fullscreen + lock). Only
  // a live, unpaused match — menu and overlay clicks keep the
  // real cursor, and HUD clicks never reach the canvas anyway.
  canvas.addEventListener('pointerdown', () => {
    if (playing && !paused && !matchEnded && !pointerLocked
      && document.body && document.body.classList.contains('in-match')) {
      enterGameCapture();
    }
  });
  // The capture pill: the visible way back in. Its click is a
  // fresh user gesture, so the full chain (fullscreen, then the
  // lock on settle) re-runs — including right after an Esc,
  // once Chrome's re-lock cooldown has passed; a click inside
  // the cooldown simply keeps the pill up for the next one.
  if (captureOverlayEl) {
    captureOverlayEl.addEventListener('click', () => { enterGameCapture(); });
  }
  // Idle indicators double as buttons: the same cycle the '.' / ','
  // keys run (SEL-08/09).
  idleVilBtn.addEventListener('click', () => { if (sim) cycleIdle('villager', false); });
  idleMilBtn.addEventListener('click', () => { if (sim) cycleIdle('military', false); });
  // Generated audio: the first pointer/key gesture unlocks the
  // context (autoplay policy — capture phase, so it runs before
  // the gesture's own handlers and their cues can sound).
  addEventListener('pointerdown', () => { gameAudio.unlock(); }, true);
  addEventListener('keydown', () => { gameAudio.unlock(); }, true);
  // The pause menu's sound controls: persisted on/off + volume.
  if (audioEnabledInput) {
    audioEnabledInput.addEventListener('change', () => {
      gameAudio.setEnabled(!!audioEnabledInput.checked);
      if (audioEnabledInput.checked) {
        gameAudio.unlock();
        playAudioCue('click');
      }
    });
  }
  if (audioVolumeInput) {
    audioVolumeInput.addEventListener('input', () => {
      gameAudio.setVolume(Number(audioVolumeInput.value) / 100);
    });
    audioVolumeInput.addEventListener('change', () => playAudioCue('click'));
  }
  syncAudioUi();
  // The generic UI click: one delegated listener voices ordinary
  // chrome clicks. Surfaces with their own cue (the command grid,
  // the canvas, the menu open/close buttons, the idle pills) are
  // skipped — they speak for themselves.
  document.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest('#cmd-grid, #view, #pause-btn, #resume-btn, #menu-close, #idle-vil-btn, #idle-mil-btn')) return;
    if (t.closest('button, select, input, .game-row')) playAudioCue('click');
  });
  resumeBtn.addEventListener('click', () => { enterGameCapture(); setPaused(false); });
  menuClose.addEventListener('click', () => { enterGameCapture(); setPaused(false); });
  // Portrait click deselects (Claudio, 2026-10-26 design): the
  // mouse-only twin of the Esc stack's last step — works in
  // every browser, fullscreen or windowed, locked or not.
  // With nothing selected it is a plain no-op.
  if (selPortrait) {
    selPortrait.addEventListener('click', () => {
      if (selection.size || selectedBuilding || selectedAnimal != null) {
        occDeselect('portrait'); // FIX #18 (occorder21)
        selectUnits(new Set());
        selSig = '';
      }
    });
  }
  // The help overlay, through one funnel (bot-loop #635): the
  // capture pill hides under it and must return when it closes,
  // so every open/close path re-runs syncCaptureOverlay.
  function setHelp(open) {
    helpOverlay.style.display = open ? 'flex' : 'none';
    syncCaptureOverlay();
  }
  helpCloseX.addEventListener('click', () => { setHelp(false); });
  helpBtn.addEventListener('click', () => { setHelp(true); });
  helpClose.addEventListener('click', () => { setHelp(false); });
  helpOverlay.addEventListener('click', (e) => {
    if (e.target === helpOverlay) setHelp(false);
  });
  restartBtn.addEventListener('click', () => {
    // Restart begins a fresh match in the mode checked in the menu.
    // In an online match, Restart leaves the match (it cannot be
    // restarted locally — the opponent is a person, not a script).
    if (net) {
      leaveNetMatch('abandoned');
      return;
    }
    // A fresh match begins on every path below (2026-10-23).
    enterGameCapture();
    // M12: an AI-room match restarts like a local match — the
    // same configuration (same seed, same AI difficulty).
    if (aiRoom) {
      restartAiMatch();
      return;
    }
    resetSim(chosenMode());
    setInMatch(true); // a fresh live match is on screen
    setPaused(false);
    playing = true;
  });
  // Match end (M5): Restart runs the menu's checked mode again from
  // the same seed; Back to menu leaves to the Lobby Browser (the
  // solo path joined the AI-room path on 2026-11-16 — see the
  // endMenuBtn handler below).
  endRestartBtn.addEventListener('click', () => {
    enterGameCapture(); // every path here begins a fresh match
    if (net) {
      // The finished online match cannot restart; leave it and
      // begin a fresh local match in the mode checked in the menu.
      leaveNetMatch('abandoned');
      resetSim(chosenMode());
      setInMatch(true);
      setPaused(false);
      return;
    }
    // M12: an AI-room match restarts with its own configuration.
    if (aiRoom) {
      restartAiMatch();
      return;
    }
    resetSim(chosenMode());
    setInMatch(true);
    playing = true;
    paused = false;
  });
  endMenuBtn.addEventListener('click', () => {
    if (net) {
      leaveNetMatch('abandoned');
      return;
    }
    // Back to menu LEAVES the finished match (endgame-ui fix,
    // bot-loop runs #449/#451): the match-standing flags clear
    // BEFORE openLobby derives its return flags from them, so
    // the lobby this lands on is the front door — it offers no
    // return-to-ended, its ✕ stays hidden, and closing it can
    // never reveal the resigned match sitting paused underneath
    // (frozen clock, pop 0/5). The clearing must be durable, not
    // just for this openLobby call: a later room-leave inside
    // the lobby re-derives the flags, and a still-standing
    // matchEnded would resurrect the dead return there. The
    // Play-online path over a finished match (View map → Menu →
    // Play online) does NOT pass through this handler and keeps
    // its return exactly as before (see lobbytrap.smoke.mjs).
    playing = false;
    matchEnded = false;
    paused = false;
    // M12: from an AI-room match, Back to menu means the Lobby
    // Browser (the room was the way in).
    if (aiRoom) {
      endOverlay.style.display = 'none';
      openLobby(null);
      return;
    }
    // Solo (client batch, 2026-11-16 — Claudio's standing
    // DE-fidelity rule): Back to menu means the Lobby Browser
    // here too, exactly as from an AI-room match above — the
    // button now lands in the same place from every mode. The
    // old solo path (bf599f8, 2026-10-17) reset a fresh match and
    // opened the pause menu over it; that design is retired.
    // openLobby takes the game off screen itself (setInMatch
    // (false) — the pre-match state, the lobby on the plain
    // background, not a black page: the 2026-11-04 black-screen
    // defect came from clearing .in-match while keeping the
    // pause menu as the only surface; here the lobby IS the
    // surface, and its Play solo button starts the next match).
    // The match-standing flags were cleared above, so the lobby
    // offers no return-to-match for the finished game.
    endOverlay.style.display = 'none';
    openLobby(null);
  });

  // End-of-match feedback: stars paint on click, Send posts to
  // the relay (sendFeedback owns the thanks/error states), and
  // the ✕ hides the block for the rest of the page session.
  feedbackStarBtns.forEach((btn, i) => {
    if (btn) btn.addEventListener('click', () => setFeedbackStars(i + 1));
  });
  if (feedbackSendBtn) feedbackSendBtn.addEventListener('click', () => { sendFeedback(); });
  if (feedbackCloseBtn) {
    feedbackCloseBtn.addEventListener('click', () => {
      feedbackDismissed = true;
      if (feedbackBlock) feedbackBlock.style.display = 'none';
    });
  }

  // The report / contribute overlay (pause-menu entry) and the
  // lobby's profile row (2026-10-24).
  const closeReport = () => { if (reportOverlay) reportOverlay.style.display = 'none'; syncCaptureOverlay(); };
  if (reportBtn) reportBtn.addEventListener('click', () => {
    if (reportThanks) reportThanks.hidden = true;
    if (reportError) reportError.hidden = true;
    if (reportName && !reportName.value) {
      const stored = readStoredName(localStorage);
      if (stored) reportName.value = stored;
    }
    if (reportOverlay) reportOverlay.style.display = 'flex';
    syncCaptureOverlay(); // the pill hides under this panel
  });
  if (reportCloseBtn) reportCloseBtn.addEventListener('click', closeReport);
  if (reportCloseX) reportCloseX.addEventListener('click', closeReport);
  if (reportOverlay) reportOverlay.addEventListener('click', (e) => {
    if (e.target === reportOverlay) closeReport();
  });
  if (reportSendBtn) reportSendBtn.addEventListener('click', () => { sendReport(); });
  const nameInput = document.getElementById('player-name');
  if (nameInput) {
    nameInput.addEventListener('change', () => {
      writeStoredName(localStorage, nameInput.value);
      nameInput.value = readStoredName(localStorage) || '';
    });
  }

  // --- M8 wiring: lobby, online menu entries, replay ----------------
  netUi = {
    onlineOverlay: document.getElementById('online-overlay'),
    onlineClose: document.getElementById('online-close'),
    gamesSection: document.getElementById('games-section'),
    createSection: document.getElementById('create-section'),
    gamesList: document.getElementById('games-list'),
    gamesNote: document.getElementById('games-in-progress'),
    gamesSearch: document.getElementById('games-search'),
    gamesShowLocked: document.getElementById('games-show-locked'),
    gamesRegionFilter: document.getElementById('games-region-filter'),
    refreshGamesBtn: document.getElementById('btn-refresh-games'),
    joinLobbyBtn: document.getElementById('btn-join-lobby'),
    createOpenBtn: document.getElementById('btn-create-open'),
    playFriendBtn: document.getElementById('btn-play-friend'),
    createBackBtn: document.getElementById('btn-create-back'),
    connQualityList: document.getElementById('conn-quality-list'),
    soloBtn: document.getElementById('btn-solo'),
    regionList: document.getElementById('region-list'),
    createBtn: document.getElementById('btn-create-game'),
    roomPassword: document.getElementById('room-password'),
    pwSetRow: document.getElementById('pw-set-row'),
    createGuestSlot: document.getElementById('create-guest-slot'),
    createSpeed: document.getElementById('create-speed'),
    createMapSize: document.getElementById('create-map-size'),
    createVictory: document.getElementById('create-victory'),
    createVictoryTime: document.getElementById('create-victory-time'),
    createVictoryScore: document.getElementById('create-victory-score'),
    createVictoryRelic: document.getElementById('create-victory-relic'),
    createVictoryDeathMatch: document.getElementById('create-victory-deathmatch'),
    createVictoryEmpireWars: document.getElementById('create-victory-empirewars'),
    createVictoryKoth: document.getElementById('create-victory-koth'),
    createVictoryAllied: document.getElementById('create-victory-allied'),
    createTeamsUnlocked: document.getElementById('create-teams-unlocked'),
    roomSection: document.getElementById('room-section'),
    slotHost: document.getElementById('slot-host'),
    slotGuest: document.getElementById('slot-guest'),
    roomConfigLine: document.getElementById('room-config-line'),
    roomServerLine: document.getElementById('room-server-line'),
    slotControlRow: document.getElementById('slot-control-row'),
    roomGuestSlot: document.getElementById('guest-slot-select'),
    teamControlRow: document.getElementById('team-control-row'),
    roomGuestTeam: document.getElementById('guest-team-select'),
    unlockedControlRow: document.getElementById('unlocked-control-row'),
    roomTeamsUnlocked: document.getElementById('room-teams-unlocked'),
    roomListedLine: document.getElementById('room-listed-line'),
    roomPrivateLine: document.getElementById('room-private-line'),
    pwRow: document.getElementById('pw-row'),
    pwInput: document.getElementById('pw-input'),
    pwEnterBtn: document.getElementById('btn-pw-enter'),
    pwNote: document.getElementById('pw-note'),
    readyBtn: document.getElementById('btn-ready'),
    roomClosedPanel: document.getElementById('room-closed-panel'),
    roomClosedText: document.getElementById('room-closed-text'),
    closedCreateBtn: document.getElementById('btn-closed-create'),
    closedBrowseBtn: document.getElementById('btn-closed-browse'),
    copyLinkBtn: document.getElementById('btn-copy-link'),
    inviteLinkInput: document.getElementById('invite-link-input'),
    shareLinkBtn: document.getElementById('btn-share-link'),
    lobbyStatus: document.getElementById('lobby-status'),
    loadingOverlay: document.getElementById('loading-overlay'),
    loadSlotHost: document.getElementById('load-slot-host'),
    loadSlotGuest: document.getElementById('load-slot-guest'),
    loadingStatus: document.getElementById('loading-status'),
    netStatus: document.getElementById('net-status'),
    netStatusText: document.getElementById('net-status-text'),
    resignBtn: document.getElementById('btn-resign'),
    netWait: document.getElementById('net-wait'),
    desyncOverlay: document.getElementById('desync-overlay'),
    desyncDetail: document.getElementById('desync-detail'),
    desyncReplayBtn: document.getElementById('btn-desync-replay'),
    desyncCloseBtn: document.getElementById('btn-desync-close'),
    peerOverlay: document.getElementById('peer-overlay'),
    peerDetail: document.getElementById('peer-detail'),
    claimBtn: document.getElementById('btn-claim-victory'),
    leaveBtn: document.getElementById('btn-leave-match'),
    playbackBar: document.getElementById('playback-bar'),
    pbLabel: document.getElementById('pb-label'),
    pbToggle: document.getElementById('pb-toggle'),
    pbSpeed: document.getElementById('pb-speed'),
    pbFog: document.getElementById('pb-fog'),
    pbExit: document.getElementById('pb-exit'),
  };
  const onlineBtn = document.getElementById('btn-online');
  if (onlineBtn) onlineBtn.addEventListener('click', () => openLobby(null));
  if (netUi.onlineClose) {
    netUi.onlineClose.addEventListener('click', () => {
      if (net && net.room) {
        // In a room, the ✕ means "leave the room": tear the
        // session down and land back on the Lobby Browser front
        // door. (Before this, it merely hid the overlay — the
        // session stayed alive invisibly and the page went black,
        // the same stranding as the front-door case.) This check
        // comes FIRST: a room entered from a lobby that was opened
        // over a live or finished match must not be hijacked by
        // the return flags below — openLobby(join) clears them,
        // but the host's create flow sets net.room inside the
        // same session, flags still standing.
        openLobby(null);
        return;
      }
      if (lobbyReturnToMatch) {
        // Opened from the pause menu over a live match: closing
        // the lobby returns to that match — drop the lobby's net
        // session, bring the game view back, and leave the pause
        // menu up over it, exactly as it was before "Play online".
        lobbyReturnToMatch = false;
        teardownNet();
        setInMatch(true);
        setPaused(true);
        // Bot-loop (2026-11-02): the map area could come back SOLID
        // BLACK behind the pause menu after this round-trip (five
        // live sightings; HUD and panels fine, Resume healed it).
        // The stub-DOM smoke cannot reproduce it — the paint census
        // there is identical across the round-trip and fog_for(0)
        // equals fog() — so the failure lives in the real browser's
        // handling of the canvas while #view was display:none under
        // the lobby: the compositor drops the hidden canvas layer
        // and the restored element can sit unpainted until the next
        // full frame cycle settles. Force the issue on the return
        // path itself: refit the backing store — reassigning
        // canvas.width rebuilds the layer, and the frame loop's
        // next repaint (≤1 frame later) then lands on a live
        // surface, so the first visible frame after the close is
        // the match, not the backdrop.
        fitCanvas();
        return;
      }
      if (lobbyReturnToEnded) {
        // Opened over a FINISHED match (View map → Menu → Play
        // online — the bot-loop lobby trap, #405–#412): closing
        // returns to that finished match exactly as the
        // live-match return above does — drop the lobby's net
        // session, bring the game view back, leave the pause
        // menu up over it. matchEnded and the end state (end
        // card hidden under View map, Results chip showing) are
        // not touched: Resume lands back on the post-game map.
        // Same canvas-refit discipline as the live return.
        lobbyReturnToEnded = false;
        teardownNet();
        setInMatch(true);
        setPaused(true);
        fitCanvas();
        return;
      }
      // Front door (or any state with nothing under the lobby):
      // the ✕ is hidden here by updateLobbyClose, because hiding
      // the overlay would leave a black page with nothing on it.
      // Guard anyway so no path can strand the player.
      updateLobbyClose();
    });
  }
  if (netUi.refreshGamesBtn) {
    netUi.refreshGamesBtn.addEventListener('click', () => refreshLobbyGames());
  }
  // M11 controls row: search / Password toggle / Server filter —
  // each keystroke or change re-renders through lobby.js' pure
  // filter; the directory poll keeps running underneath.
  if (netUi.gamesSearch) {
    netUi.gamesSearch.addEventListener('input', () => {
      lobbyFilters.search = netUi.gamesSearch.value;
      renderLobbyGames();
    });
  }
  if (netUi.gamesShowLocked) {
    netUi.gamesShowLocked.addEventListener('change', () => {
      lobbyFilters.showPassword = !!netUi.gamesShowLocked.checked;
      renderLobbyGames();
    });
  }
  if (netUi.gamesRegionFilter) {
    netUi.gamesRegionFilter.addEventListener('change', () => {
      lobbyFilters.region = netUi.gamesRegionFilter.value;
      renderLobbyGames();
    });
  }
  if (netUi.joinLobbyBtn) {
    netUi.joinLobbyBtn.addEventListener('click', () => {
      if (lobbySelectedRoom) joinListedGame(lobbySelectedRoom);
    });
  }
  // M11 action bar: Create Lobby opens the create panel; the
  // panel's quiet back line returns to the browser.
  if (netUi.createOpenBtn) {
    netUi.createOpenBtn.addEventListener('click', () => {
      if (netUi.gamesSection) netUi.gamesSection.hidden = true;
      if (netUi.createSection) netUi.createSection.hidden = false;
    });
  }
  // "Play with a friend": the same jump to the create view the
  // Create Lobby button makes — the friend flow IS create a room
  // and send the link (the note under the button says exactly
  // that); no separate screen to learn.
  if (netUi.playFriendBtn) {
    netUi.playFriendBtn.addEventListener('click', () => {
      if (netUi.gamesSection) netUi.gamesSection.hidden = true;
      if (netUi.createSection) netUi.createSection.hidden = false;
    });
  }
  if (netUi.createBackBtn) {
    netUi.createBackBtn.addEventListener('click', () => {
      if (netUi.createSection) netUi.createSection.hidden = true;
      if (netUi.gamesSection) netUi.gamesSection.hidden = false;
    });
  }
  if (netUi.soloBtn) {
    netUi.soloBtn.addEventListener('click', playSoloFromLobby);
  }
  if (netUi.createBtn) netUi.createBtn.addEventListener('click', createGame);
  // M12: the room screen's guest-seat selector (host only; the
  // create panel's twin is read by createGame itself).
  if (netUi.roomGuestSlot) {
    netUi.roomGuestSlot.addEventListener('change', () => {
      setGuestSlot(netUi.roomGuestSlot.value);
    });
  }
  // Teams T1: the room screen's guest-team pick (host only; the
  // binding copy rides the 'start' handshake).
  if (netUi.roomGuestTeam) {
    netUi.roomGuestTeam.addEventListener('change', () => {
      setTeamPick(netUi.roomGuestTeam.value);
    });
  }
  // Teams T3b: the room screen's unlocked-teams toggle (host
  // only; the create panel's twin is read by createGame itself).
  if (netUi.roomTeamsUnlocked) {
    netUi.roomTeamsUnlocked.addEventListener('change', () => {
      setTeamsUnlocked(netUi.roomTeamsUnlocked.checked);
    });
  }
  // M10: the room screen's one button toggles ready; the host's
  // client starts the match itself when both players are ready.
  if (netUi.readyBtn) netUi.readyBtn.addEventListener('click', toggleReady);
  // roomurl: the closed landing's way out — a fresh room (the
  // create view, one tap from a new link) or the games browser.
  // Both leave this room first through the ordinary front door.
  if (netUi.closedCreateBtn) netUi.closedCreateBtn.addEventListener('click', () => {
    openLobby(null);
    if (netUi.gamesSection) netUi.gamesSection.hidden = true;
    if (netUi.createSection) netUi.createSection.hidden = false;
  });
  if (netUi.closedBrowseBtn) netUi.closedBrowseBtn.addEventListener('click', () => {
    openLobby(null);
  });
  if (netUi.pwEnterBtn) netUi.pwEnterBtn.addEventListener('click', submitPassword);
  if (netUi.pwInput) {
    netUi.pwInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitPassword();
    });
  }
  // The privacy choice reveals the password field (private rooms).
  for (const radio of document.querySelectorAll('input[name="room-privacy"]')) {
    radio.addEventListener('change', () => {
      if (netUi.pwSetRow) {
        netUi.pwSetRow.hidden = !(radio.checked && radio.value === 'private');
      }
    });
  }
  if (netUi.copyLinkBtn) {
    netUi.copyLinkBtn.addEventListener('click', () => {
      // The invite link is built on demand from in-memory room
      // state — never read from the address bar, which is kept
      // room-free so a reload lands on the Lobby Browser.
      const link = refreshInviteLink();
      if (link && navigator.clipboard) {
        navigator.clipboard.writeText(link);
      }
      flash(t('flash.linkCopied'));
    });
  }
  if (netUi.inviteLinkInput) {
    // One click selects the whole link, for a manual copy on
    // browsers without a clipboard API.
    netUi.inviteLinkInput.addEventListener('click', () => {
      netUi.inviteLinkInput.select();
    });
  }
  if (netUi.shareLinkBtn) {
    // The Share button starts hidden and renderRoom unhides it
    // only where navigator.share exists; this guard is the same
    // check, so a stale visible button can never throw.
    netUi.shareLinkBtn.hidden = !shareSupported();
    netUi.shareLinkBtn.addEventListener('click', () => {
      if (!shareSupported()) return;
      const link = refreshInviteLink();
      if (!link) return;
      try {
        const p = navigator.share({
          title: document.title,
          text: t('room.shareText'),
          url: link,
        });
        // A dismissed share sheet rejects its promise: that is
        // the player changing their mind, not an error — silent.
        if (p && p.catch) p.catch(() => {});
      } catch { /* sharing unavailable mid-flight: silent */ }
    });
  }
  if (netUi.resignBtn) {
    netUi.resignBtn.addEventListener('click', () => {
      if (net) {
        net.client.send({ type: 'resign' });
        showOverlay(netUi.peerOverlay, false);
        netMatchEnd(2, { selfResign: true });
        setPaused(false);
        return;
      }
      // VIC-11 (local match): resign through the SIM — the
      // ordinary command path (issue → applyLocalOrder →
      // push_resign), recorded for the replay like every local
      // order. The sweep lands at the next tick boundary and
      // the frame loop raises the defeat overlay off
      // match_state, exactly as for a Conquest defeat; the
      // resigned player's buildings stay standing as ruins.
      if (issue({ t: 'resign' })) {
        setPaused(false);
      }
    });
  }
  if (netUi.claimBtn) {
    netUi.claimBtn.addEventListener('click', () => {
      if (!net) return;
      showOverlay(netUi.peerOverlay, false);
      netMatchEnd(1, {});
    });
  }
  if (netUi.leaveBtn) {
    netUi.leaveBtn.addEventListener('click', () => leaveNetMatch('abandoned'));
  }
  if (netUi.desyncReplayBtn) {
    netUi.desyncReplayBtn.addEventListener('click', () => downloadReplay(currentReplay()));
  }
  if (netUi.desyncCloseBtn) {
    netUi.desyncCloseBtn.addEventListener('click', () => leaveNetMatch('desync'));
  }
  const endReplayBtn = document.getElementById('end-replay-btn');
  if (endReplayBtn) {
    endReplayBtn.addEventListener('click', () => downloadReplay(currentReplay()));
  }
  const dlReplayBtn = document.getElementById('btn-download-replay');
  if (dlReplayBtn) {
    dlReplayBtn.addEventListener('click', () => downloadReplay(currentReplay()));
  }
  const replayFile = document.getElementById('replay-file');
  if (replayFile) {
    replayFile.addEventListener('change', async () => {
      enterGameCapture(); // playback enters the game view too
      const f = replayFile.files && replayFile.files[0];
      replayFile.value = '';
      if (!f) return;
      try {
        const rec = JSON.parse(await f.text());
        if (!isReplay(rec)) throw new Error('not a replay');
        setPaused(false);
        startPlayback(rec);
      } catch {
        flash(t('flash.notReplay'));
      }
    });
  }
  // NET-09: pause-menu Save / Load (local matches — see
  // downloadSave). Load refuses anything the sim's own verifier
  // refuses, a two-player save (its restore path is the online
  // rejoin), and any load attempted over a live online match or
  // a replay playback.
  const saveBtn = document.getElementById('btn-save-game');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => downloadSave());
  }
  const saveFile = document.getElementById('save-file');
  if (saveFile) {
    saveFile.addEventListener('change', async () => {
      enterGameCapture();
      const f = saveFile.files && saveFile.files[0];
      saveFile.value = '';
      if (!f) return;
      try {
        if (playback || (net && net.session && net.phase === 'playing')) {
          throw new Error('busy');
        }
        const loaded = WasmSim.load_game(new Uint8Array(await f.arrayBuffer()));
        if (!loaded || loaded.mode() === 3) throw new Error('not a save');
        setPaused(false);
        adoptLoadedSim(loaded);
        setInMatch(true);
        playing = true;
        flash(t('flash.gameLoaded'));
      } catch (err) {
        flash(t(err && err.message === 'busy'
          ? 'flash.saveUnavailable'
          : 'flash.notSave'));
      }
    });
  }
  if (netUi.pbToggle) {
    netUi.pbToggle.addEventListener('click', () => {
      if (!playback || playback.done) return;
      playback.playing = !playback.playing;
      netUi.pbToggle.textContent = playback.playing ? t('pb.pause') : t('pb.play');
    });
  }
  if (netUi.pbSpeed) {
    netUi.pbSpeed.addEventListener('click', () => {
      if (!playback) return;
      const speeds = [0.5, 1, 2, 4];
      const next = speeds[(speeds.indexOf(playback.speed) + 1) % speeds.length];
      playback.speed = next;
      netUi.pbSpeed.textContent = next + '×';
    });
  }
  if (netUi.pbFog) netUi.pbFog.addEventListener('click', cyclePlaybackFog);
  if (netUi.pbExit) netUi.pbExit.addEventListener('click', exitPlayback);

  // M9: the play page OPENS on the Lobby Browser (online-first) —
  // i18n: voice the whole page in the stored/detected locale
  // before the lobby opens, and wire the two language selects
  // (lobby header + pause menu) to the one switch path.
  refreshNames();
  applyLocale(getLocale());
  for (const id of ['lang-select', 'lang-select-pause']) {
    const sel = document.getElementById(id);
    if (sel) sel.addEventListener('change', () => applyLocale(sel.value));
  }
  // the local match waits behind the panel and "Play solo instead"
  // starts it in one tap. Arriving by link skips the browser and
  // joins that room directly; ?online=1 lands on the browser too.
  // Reload rule: a fresh link is consumed ONCE per tab — the mark
  // is written and the address bar cleaned BEFORE joining, so a
  // later reload of this tab lands on the Lobby Browser. The one
  // exception is roomurl's: while this tab is IN a room its bar
  // carries that room's link, and a reload of THAT bar re-enters
  // the room (guest) or re-claims it (host) — see the bar-room /
  // hosted marks.
  {
    // roomurl: a ?room= arrival whose code matches the bar-room
    // mark is a RELOAD of the room this tab is in, not a fresh
    // link click — it passes the consume-once mark below. If
    // the hosted mark matches too, this tab created that room:
    // the host seat is re-claimed through the claim flow (a
    // public room at once; a private room lands on the create
    // view with the code still armed — its password lived only
    // in the old page's memory and is set again there).
    const barRoom = readBarRoomMark();
    let join = linkJoinRoom(location.search, readRoomLinkMark());
    if (!join && barRoom) {
      const un = linkJoinRoom(location.search, null);
      if (un && un.room === barRoom) join = un;
    }
    const reclaim = !!(join && barRoom === join.room
      && readHostedMark() === join.room);
    // Read the amigo intent BEFORE cleanPlayUrl strips the param.
    const amigo = amigoIntent(location.search, readAmigoMark());
    // The homepage claim, likewise read before the bar is
    // cleaned: a room link still wins (it names a room to JOIN);
    // the claim instead runs the create flow with the
    // homepage's code. A malformed claim reads as no claim at
    // all and the boot degrades to the plain front door.
    const claim = claimRoomFromParams(location.search, readDonoMark());
    setPaused(true);
    if (join && reclaim && !join.private) {
      // Reload of my own public room: re-claim the host seat
      // through the ordinary create, born with the same code.
      cleanPlayUrl();
      openLobby(null);
      claimedRoomCode = join.room;
      createGame();
    } else if (join && reclaim) {
      // Reload of my own PRIVATE room: land on the create view
      // with the code still armed — set the password again,
      // Create, and the room reopens under the very same link.
      cleanPlayUrl();
      openLobby(null);
      claimedRoomCode = join.room;
      if (netUi.gamesSection) netUi.gamesSection.hidden = true;
      if (netUi.createSection) netUi.createSection.hidden = false;
      lobbyStatus(t('status.reclaimPrivate'));
    } else if (join) {
      writeRoomLinkMark(join.room);
      cleanPlayUrl();
      openLobby({ room: join.room, region: join.region, private: join.private });
    } else if (claim) {
      // The mark is written and the bar cleaned BEFORE the
      // create runs — a reload of this tab lands on the Lobby
      // Browser, never re-claims. The create itself is the
      // ordinary flow with the code armed as its override, so
      // the host lands on the room screen of a room born with
      // exactly the homepage's code, its short invite link
      // already in the panel.
      writeDonoMark(claim);
      cleanPlayUrl();
      openLobby(null);
      claimedRoomCode = claim;
      createGame();
    } else {
      cleanPlayUrl(); // a consumed link's params leave the bar too
      openLobby(null);
      if (amigo) {
        // The homepage's "Play a friend" landing: a room link
        // would have won above; here the visitor came to play a
        // friend, so make the same jump to the create view the
        // Lobby's own friend button makes. The mark is written
        // first — a reload lands on the plain Lobby Browser.
        writeAmigoMark();
        if (netUi.gamesSection) netUi.gamesSection.hidden = true;
        if (netUi.createSection) netUi.createSection.hidden = false;
      }
    }
  }
  // Quality override (pause menu): Auto / High / Medium / Low.
  for (const [mode, btn] of Object.entries(qualityModeBtns)) {
    if (btn) btn.addEventListener('click', () => setQualityMode(mode));
  }
  updateQualityUi();
  // SIM-11: game-speed row (pause menu) — the pick applies on Restart.
  for (const [v, btn] of Object.entries(speedBtns)) {
    if (btn) btn.addEventListener('click', () => {
      chosenSpeed = Number(v);
      updateSpeedUi();
    });
  }
  updateSpeedUi();

  // Command panel: ONE delegated listener — renderCommands() rebuilds
  // the buttons per selection context, so per-button refs would go
  // stale. The behavior lives in runCommandButton() (top level), so
  // the M13 hotkeys run the very same code a click runs.
  cmdGrid.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn || btn.disabled) return;
    // Gap 4: Shift+click on a train button queues five.
    runCommandButton(btn.id, ev.shiftKey ? SHIFT_TRAIN_COUNT : 1);
  });
  // ECO-14: a right-click on the Mill's reseed-queue button
  // removes one paid reseed (refunded) — the one contextmenu
  // the command panel owns; everything else keeps the
  // browser default suppressed by the canvas-level handler.
  cmdGrid.addEventListener('contextmenu', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn || btn.disabled) return;
    if (btn.id !== 'reseed-queue' && btn.id !== 'trap-reseed-queue') return;
    ev.preventDefault();
    if (selectedBuilding && selectedBuilding.type === 'building') {
      // Water W2b: the Dock's trap-reseed queue refunds on
      // right-click exactly like the Mill's (ECO-14's gesture).
      const ok = btn.id === 'trap-reseed-queue'
        ? issue({ t: 'dequeue_trap_reseed', b: selectedBuilding.id })
        : issue({ t: 'dequeue_reseed', b: selectedBuilding.id });
      if (ok) {
        playAudioCue('orderBuilding');
      }
    }
  });

  // Minimap camera control: click or drag to jump the main camera.
  // The bottom bar floats above #view, so these gestures never reach
  // the canvas selection/pan handlers. Client px are converted to
  // canvas px through the bounding rect — the CSS display size
  // differs from the attribute size on narrow screens.
  // M4 (SEL-16): a RIGHT-click on the minimap instead issues the
  // smart order (or sets a rally point) at that world point.
  let mmDrag = false;
  function minimapPointerWorld(ev) {
    if (!mmGeom) return null;
    const r = minimapCanvas.getBoundingClientRect();
    const p = evClient(ev);
    const mx = (p.x - r.left) * (minimapCanvas.width / r.width);
    const my = (p.y - r.top) * (minimapCanvas.height / r.height);
    return minimapToWorld(mmGeom, mx, my);
  }
  function minimapJump(ev) {
    const w = minimapPointerWorld(ev);
    if (!w) return;
    [camOx, camOy] = cameraCenteredOn(w[0], w[1], camS, canvas.width, canvas.height);
  }
  minimapCanvas.addEventListener('pointerdown', (ev) => {
    if (ev.button === 2) {
      const w = minimapPointerWorld(ev);
      if (w) {
        occLog({ ev: 'rclick-minimap', world: [w[0], w[1]], shift: ev.shiftKey });
        smartOrderAt(w[0], w[1], ev.shiftKey);
      }
      return;
    }
    // Teams T3b (INF-04): with a flare armed, this left-click
    // places the flare instead of jumping the camera.
    if (flareArm) {
      const w = minimapPointerWorld(ev);
      setFlareArm(false);
      if (w) sendFlare(w[0], w[1]);
      return;
    }
    mmDrag = true;
    // Capture is an optimization for drag tracking; a routed or
    // locked pointer may refuse it — the router forwards the drag
    // either way, so a refusal must never break the jump.
    try { minimapCanvas.setPointerCapture(ev.pointerId); } catch { /* forwarded by the lock router instead */ }
    minimapJump(ev);
  });
  minimapCanvas.addEventListener('pointermove', (ev) => {
    if (mmDrag) minimapJump(ev);
  });
  minimapCanvas.addEventListener('pointerup', () => { mmDrag = false; });
  minimapCanvas.addEventListener('pointercancel', () => { mmDrag = false; });
  minimapCanvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // --- Pointer ---------------------------------------------------------
  // THE coordinate accessor (2026-10-23): under pointer lock an
  // event's own clientX/Y freeze at the capture point, so every
  // picking / drag / zoom read goes through here and gets the
  // virtual cursor instead. Unlocked, it is exactly the event's
  // own point — the same numbers as always.
  function evClient(ev) {
    if (pointerLocked) return virtualCursor;
    return { x: ev.clientX, y: ev.clientY };
  }

  function eventWorld(ev) {
    const r = canvas.getBoundingClientRect();
    const p = evClient(ev);
    const sx = (p.x - r.left) * (canvas.width / r.width);
    const sy = (p.y - r.top) * (canvas.height / r.height);
    let [wx, wy] = s2w(sx, sy, camS, camOx, camOy);
    // M7: the projection lifts elevated ground (see worldToScreen);
    // picking must undo the lift — solve with the height at the
    // flat estimate, then once more with the refined one.
    const h = heightAtWorld(wx, wy);
    if (h > 0) {
      [wx, wy] = s2w(sx, sy + h * ELEV_LIFT * camS, camS, camOx, camOy);
      const h2 = heightAtWorld(wx, wy);
      if (h2 !== h) [wx, wy] = s2w(sx, sy + h2 * ELEV_LIFT * camS, camS, camOx, camOy);
    }
    return [wx, wy];
  }

  function eventScreen(ev) {
    const r = canvas.getBoundingClientRect();
    const p = evClient(ev);
    return [
      (p.x - r.left) * (canvas.width / r.width),
      (p.y - r.top) * (canvas.height / r.height),
    ];
  }

  // Left-click pick: one of OUR living units (villagers, Scout,
  // military, captured sheep) — Gaia's animals are never selected.
  // The sheep is the smallest sprite in the game and its wool
  // sits well above its ground point, so it gets a wider pick
  // radius: clicks on the visible body must select it (the
  // 1.9 wu standard radius only covers clicks near its feet).
  // The Battering Ram's drawn body (drawBatteringRam): an A-frame
  // ~3.0 world units tall and ~3.1 wide, rising straight up the
  // screen from its ground point. A click on the visible body
  // converts to a ground point up to ~4.2 units north-west of the
  // Ram (screen-up is the (-d, -d) world direction), outside both
  // pick radii — so body clicks missed, a bystander beside the Ram
  // won entityAt's nearest test, and the order degraded to a
  // ground move: the Ram could neither be selected nor garrisoned
  // by clicking its body (live sessions b57befa2 + fa0c2b59, the
  // tree-canopy pick family). ramBodyD2 decomposes the click
  // against the drawn body — h = height up the sprite, dx =
  // screen-x offset from its column — and returns the squared
  // distance to the body's centre when the click lands on it,
  // else null. The ground pick stays primary; this only names
  // clicks the ground radii cannot reach.
  const RAM_BODY_H = 3.0;
  const RAM_BODY_HALF_W = 1.6;
  function ramBodyD2(st, i, wx, wy) {
    const dxw = wx - st.pos[i * 2];
    const dyw = wy - st.pos[i * 2 + 1];
    const h = -(dxw + dyw) / 2;
    const dx = dxw - dyw;
    if (h < 0 || h > RAM_BODY_H || Math.abs(dx) > RAM_BODY_HALF_W) return null;
    return (h - RAM_BODY_H / 2) ** 2 + dx ** 2;
  }

  // Generalised unit sprite-body pick (FIX #3, bot-loop
  // occorder3): the Ram's body pick above and the tree-canopy
  // pick below are one-off instances of a general fact — EVERY
  // unit sprite rises up the screen from its ground point, so a
  // click on the visible body converts to a ground point up to
  // ~4.2 wu north-west of the unit (sprite height along both
  // axes), outside entityAt's 2.2 ground radius. FIX #2c closed
  // the half of the Scout's sprite whose conversion still landed
  // in radius; the upper half named nothing and degraded to a
  // ground move (occordersweep2 S6: 48.4% of the sprite, with or
  // without a coincident friendly). This pick names those clicks
  // for every kind, in the Ram's own (h, dx) decomposition:
  // h = height up the sprite, dx = screen-x offset from the
  // unit's column, both in world units.
  //
  // UNIT_BODY_BOX maps an entity kind tag to [dxMin, dxMax, H]:
  // the unit's BODY in that space — conservative content bounds
  // read off the actual draw code, never the blit dest box's
  // transparent margin and never a transient weapon/tool swing:
  //  * cached-sprite kinds use the content bounds their own
  //    painters document beside their *_BOX (Scout/cavalry
  //    figure x [-1.17, 1.85], top 2.81; Petard [-0.6, 1.07],
  //    2.23; Mangonel [-1.72, 1.74], 3.05; Scorpion
  //    [-2.05, 1.95], 2.0; Monk [-0.62, 0.91], 2.62; King
  //    [-0.66, 0.95], 2.85; Trade Cart [-1.35, 2.01], 2.18;
  //    the Relic's painter spans [-0.6, 0.6] up to 1.62);
  //  * DIR-sheet / UNIT_ART foot kinds use UNIT_ART_H as H
  //    (drawUnitPose's own height) and the vector fallback's
  //    body span (shield/sword/bow bodies — the spearman's and
  //    skirmisher's upright shafts ARE their silhouette, so
  //    their H is the shaft tip: 3.05 / 2.7);
  //  * the Villager's H is the carry sheet's top (3.08 — the
  //    load overhead is body, the gather swing is not);
  //  * animals and ships use their vector draws' extents
  //    (hull/mast/sail tops; a ship's sail corners over-claim —
  //    the box is a rectangle, the sail a triangle — bounded by
  //    the drawn extents and harmless on water, where no land
  //    unit's ground click competes).
  // Kind 1 (Town Center) has no entry — it is a building pick
  // (tcAt), never a unit target here; kind 17 (Battering Ram)
  // has none either — ramBodyD2 above already owns it, ahead of
  // every other pick. spriteBodyD2 returns the squared distance
  // to the box's centre in (dx, h) space when the click lands
  // on the body, else null — ramBodyD2's exact contract.
  const UNIT_BODY_BOX = {
    0: [-1.1, 1.1, 3.1], // Villager
    2: [-1.17, 1.85, 2.81], // Scout Cavalry
    3: [-1.17, 1.15, 2.6], // Militia
    4: [-0.9, 1.15, 2.55], // Archer
    5: [-1.3, 1.3, 1.6], // Sheep
    6: [-1.3, 1.8, 1.55], // Boar
    7: [-1.05, 1.7, 2.3], // Deer
    8: [-1.17, 1.15, 2.65], // Man-at-Arms
    9: [-1.3, 0.65, 3.05], // Spearman
    10: [-1.43, 0.65, 2.7], // Skirmisher
    11: [-1.55, 1.85, 1.8], // Wolf
    12: [-1.17, 1.85, 2.81], // Knight (cavalry figure)
    13: [-1.17, 1.85, 2.81], // Light Cavalry
    14: [-1.17, 1.85, 2.81], // Cavalry Archer
    15: [-0.6, 1.07, 2.23], // Petard
    16: [-1.35, 2.01, 2.18], // Trade Cart
    18: [-1.72, 1.74, 3.05], // Mangonel
    19: [-2.05, 1.95, 2.0], // Scorpion
    20: [-0.62, 0.91, 2.62], // Monk
    21: [-0.6, 0.6, 1.62], // Relic
    22: [-0.66, 0.95, 2.85], // King
    23: [-1.55, 1.55, 3.1], // Fishing Ship
    24: [-1.7, 1.7, 3.6], // Galley
    25: [-1.7, 1.7, 2.9], // Fire Galley
    26: [-1.6, 1.6, 1.25], // Demolition Raft
    27: [-1.75, 1.75, 3.0], // Hulk
    28: [-1.8, 1.95, 3.9], // War Galley
    29: [-1.8, 1.8, 3.4], // Fire Ship
    30: [-1.8, 1.8, 1.35], // Demolition Ship
    31: [-1.85, 1.85, 3.4], // War Hulk
    32: [-1.9, 1.9, 3.0], // Transport Ship
    33: [-1.7, 1.7, 3.6], // Trade Cog
  };
  function spriteBodyD2(st, i, wx, wy) {
    const b = UNIT_BODY_BOX[st.kinds[i]];
    if (!b) return null;
    const dxw = wx - st.pos[i * 2];
    const dyw = wy - st.pos[i * 2 + 1];
    const h = -(dxw + dyw) / 2;
    const dx = dxw - dyw;
    if (h < 0 || h > b[2] || dx < b[0] || dx > b[1]) return null;
    const cx = (b[0] + b[1]) / 2;
    return (h - b[2] / 2) ** 2 + (dx - cx) ** 2;
  }

  function unitAt(wx, wy) {
    const st = entityState();
    // A click on a Ram's drawn body names the Ram ahead of the
    // ground pick (the body is what the player clicked; a unit
    // standing beside it must not win the pick).
    let bodyBest = null;
    let bodyBestD2 = Infinity;
    for (let i = 0; i < st.count; i++) {
      if (!isOwnUnit(st, i) || st.kinds[i] !== KIND_RAM) continue;
      const bd2 = ramBodyD2(st, i, wx, wy);
      if (bd2 !== null && bd2 < bodyBestD2) {
        bodyBestD2 = bd2;
        bodyBest = i;
      }
    }
    if (bodyBest !== null) return bodyBest;
    // FIX #4 (selection parity, bot-loop selpick): our own units
    // are selectable by their drawn body too — the generalised
    // sprite-body pick (spriteBodyD2, FIX #3) restricted to own
    // units. A click on a unit's upper body converts to ground
    // up to ~4.2 wu north-west of it, outside the 1.9 ground
    // radius below, so body clicks named nothing (or a bystander
    // whose ground point sat near the displaced point). The Ram
    // pick above keeps precedence; the closest body centre wins.
    let sBest = null;
    let sBestD2 = Infinity;
    for (let i = 0; i < st.count; i++) {
      if (!isOwnUnit(st, i)) continue;
      const bd2 = spriteBodyD2(st, i, wx, wy);
      if (bd2 !== null && bd2 < sBestD2) {
        sBestD2 = bd2;
        sBest = i;
      }
    }
    if (sBest !== null) return sBest;
    let best = null;
    let bestD2 = 1.9 * 1.9;
    for (let i = 0; i < st.count; i++) {
      if (!isOwnUnit(st, i)) continue;
      const r = st.kinds[i] === KIND_SHEEP ? 2.75 : 1.9;
      const d2 = (st.pos[i * 2] - wx) ** 2 + (st.pos[i * 2 + 1] - wy) ** 2;
      if (d2 < r * r && (best === null || d2 < bestD2)) {
        bestD2 = d2;
        best = i;
      }
    }
    return best;
  }

  // Left-click selection pick (FIX #4, bot-loop selpick —
  // selection parity with the right-click discipline): the
  // plain-click handler's candidate, ANY living unit (ours →
  // a real selection; anyone else's → an information selection
  // through selectAnimal, exactly as the occluded-outline path
  // already routes it). unitAt alone could not be this pick:
  // it is own-only by contract (the double-click handler relies
  // on that), and it ran BEFORE the occluded pick in the
  // handler, so on ~44% of outline clicks the coincident OWN
  // unit's ground radius named our unit instead of the enemy
  // the player clicked (occordersweep2, H1) — and no non-Ram
  // unit could be selected by its upper body at all (FIX #3
  // named those clicks for orders only).
  // Precedence mirrors entityAt exactly:
  //   1. Ram body (any owner) — the Ram is what was clicked;
  //   2. occluded outline — the painted outline names its unit
  //      ahead of every ground/body candidate (FIX #2);
  //   3. sprite body (spriteBodyD2) with FIX #2c/#3 ownership
  //      classes: an own Transport Ship (kind 32, a load host)
  //      keeps its win (class 0), a non-own unit (class 1)
  //      beats our own coincident bystander (class 2), closest
  //      body centre wins within a class. Fog gate as in
  //      entityAt: a non-own unit is body-pickable only while
  //      its cell is currently visible (it is not drawn
  //      otherwise). The Relic (kind 21) takes no part — it is
  //      a ground object, never a unit selection here; the Town
  //      Center (kind 1) has no body box and stays tcAt's.
  //   4. unitAt's own pick (Ram body / own body / own ground
  //      radius) — own-unit selection exactly as before when no
  //      outline or rival body claims the click.
  // Canvas only by construction: the only caller is the canvas
  // plain-click handler — the minimap's left click jumps the
  // camera and never selects, so no minimap pick changes
  // (SEL-16's ground-only doctrine is untouched).
  function selectionAt(wx, wy) {
    // FIX #21 (bot-loop selpick, 2026-11-20): selection-pick
    // instrumentation, client-only, ?occlog=1 only — the
    // residual occorder22 left open. The `pick` occLog line
    // lives only in orderAt (right-click); this pick logged
    // NOTHING, so run #450's failed left-click on a hidden foe
    // could not be discriminated from its own capture (three
    // pixel classes had to be proven by staging instead).
    // Every return below first records WHICH stage resolved
    // it in selectionAt.lastStage; the plain-click handler
    // reads that and emits the single { ev:'selpick', ... }
    // line for the click (its own fallback stages included,
    // and the null case). No behaviour changes: lastStage is
    // write-only bookkeeping no pick reads, and occLog is
    // inert without the flag.
    selectionAt.lastStage = null;
    const st = entityState();
    let bodyBest = null;
    let bodyBestD2 = Infinity;
    for (let i = 0; i < st.count; i++) {
      if (st.kinds[i] !== KIND_RAM || st.hp[i * 2] < 1) continue;
      const bd2 = ramBodyD2(st, i, wx, wy);
      if (bd2 !== null && bd2 < bodyBestD2) {
        bodyBestD2 = bd2;
        bodyBest = i;
      }
    }
    selectionAt.lastStage = 'ram-body';
    if (bodyBest !== null) return bodyBest;
    const occ = occludedUnitAt(wx, wy);
    selectionAt.lastStage = 'outline';
    if (occ !== null) return occ;
    // FIX #11 (bot-loop occorder13, run #438): the selection
    // pick's ground foe candidate — entityAt's foeGroundAtPoint
    // discipline (FIX #2c/#9), which selectionAt never had.
    // Run #438 (the FIX #10 build, live): an enemy under the
    // player's Town Center roof at the CENTRE of the footprint,
    // a friendly Villager standing in front of it; a left-click
    // LOW on the outline selected the Villager. Measured in the
    // harness (occorder13): at the foe's feet the foe's body
    // misses (the click is screen-down from its ground point,
    // h < 0) and no outline winner exists, so the body stage
    // below named our Villager by its body and the unitAt
    // fallback named it by its ground radius, while the foe
    // stood inside the 2.2 ground pick radius the order pick
    // has arbitrated since FIX #2c. A non-own unit counts only
    // while its cell is currently visible — this pick has no
    // post-pick fog gate, so the gate is restated here, exactly
    // as the body stage's own fog rule above. The candidate
    // only SHADOWS an own winner (the body stage's class 2, or
    // the unitAt fallback's own pick): it never creates a
    // selection from nothing, and the outline stage above keeps
    // the frontmost-outline doctrine (occorder8) untouched.
    const foeGroundSelAtPoint = () => {
      let gBest = null;
      let gBestD2 = 2.2 * 2.2;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
        if (st.owners[i] === localOwner) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        const d2 = (st.pos[i * 2] - wx) ** 2
          + (st.pos[i * 2 + 1] - wy) ** 2;
        if (d2 < gBestD2) {
          gBestD2 = d2;
          gBest = i;
        }
      }
      return gBest;
    };
    // FIX #12 (bot-loop occorder14, run #440): the selection
    // pick's TC-arena shadow — entityAt's foeTcArenaAtPoint
    // discipline (FIX #11 + the centre-disc gate below in
    // entityAt), which selectionAt never had. Run #440's
    // Test B (the FIX #11 build, live): a left-click LOW at
    // the centre foe's feet selected the player's own Scout
    // standing in front/south of the TC. Measured in the
    // harness (occorder14): at the foe's feet past the 2.2
    // ground radius, where the foe's body misses (h < 0) and
    // no outline winner exists, the body stage names our
    // Scout by its body and the unitAt fallback names it by
    // its ground radius, while entityAt (post-FIX #12)
    // resolves the foe by the arena — the selection layer
    // alone diverged. So the arena candidate is restated
    // here with the same two gates (click inside OUR Town
    // Center's footprint; foe inside that same footprint
    // within one half-extent of the click, or within 5.0 of
    // the TC centre — the draining disc) and the same fog
    // rule (this pick has no post-pick gate, as for
    // foeGroundSelAtPoint above). Like the ground shadow it
    // only SHADOWS an own winner (the body stage's class 2,
    // or the unitAt fallback's own pick): it never creates
    // a selection from nothing, and the outline stage above
    // keeps the frontmost-outline doctrine (occorder8).
    const foeTcArenaSelAtPoint = () => {
      const tc = tcAt(wx, wy);
      if (tc === null || st.owners[tc] !== localOwner) return null;
      const tx = st.pos[tc * 2];
      const ty = st.pos[tc * 2 + 1];
      let aBest = null;
      let aBestD2 = Infinity;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
        if (st.owners[i] === localOwner) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        // FIX #14 (bot-loop occorder17, run #444): membership
        // widened to tcHalf() + 2, as in entityAt's arena —
        // see the full note there.
        if (Math.abs(st.pos[i * 2] - tx) > tcHalf() + 2
            || Math.abs(st.pos[i * 2 + 1] - ty) > tcHalf() + 2) continue;
        const d2 = (st.pos[i * 2] - wx) ** 2
          + (st.pos[i * 2 + 1] - wy) ** 2;
        const c2 = (st.pos[i * 2] - tx) ** 2
          + (st.pos[i * 2 + 1] - ty) ** 2;
        if (d2 >= tcHalf() * tcHalf() && c2 > 5.0 * 5.0) continue;
        if (d2 < aBestD2) {
          aBestD2 = d2;
          aBest = i;
        }
      }
      return aBest;
    };
    let sBest = null;
    let sBestD2 = Infinity;
    let sBestCls = 3;
    for (let i = 0; i < st.count; i++) {
      if (st.hp[i * 2] < 1) continue;
      if (st.garrisoned && st.garrisoned[i]) continue;
      if (st.kinds[i] === KIND_TC || st.kinds[i] === KIND_RELIC) continue;
      if (st.owners[i] !== localOwner
          && !cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
      const bd2 = spriteBodyD2(st, i, wx, wy);
      if (bd2 === null) continue;
      const cls = st.owners[i] === localOwner
        ? (st.kinds[i] === 32 ? 0 : 2) : 1;
      if (cls < sBestCls || (cls === sBestCls && bd2 < sBestD2)) {
        sBestCls = cls;
        sBestD2 = bd2;
        sBest = i;
      }
    }
    if (sBest !== null) {
      // FIX #11: an own body winner (class 2 only — an own
      // Transport Ship's class-0 host win and a foe's class-1
      // win are untouched) is shadowed by a ground-resolved
      // foe, exactly as entityAt's body stage has done since
      // FIX #10.
      if (sBestCls === 2) {
        const foeSel = foeGroundSelAtPoint();
        selectionAt.lastStage = 'body-ground-shadow';
        if (foeSel !== null) return foeSel;
        // FIX #12 (occorder14): the TC-arena shadow after the
        // ground shadow, as in entityAt — a centre-foe click
        // on our own unit's drawn body inside the footprint,
        // past the ground radius, selects the foe under the
        // same roof instead of our bystander.
        const foeArenaSel = foeTcArenaSelAtPoint();
        selectionAt.lastStage = 'body-arena-shadow';
        if (foeArenaSel !== null) return foeArenaSel;
      }
      selectionAt.lastStage = 'body';
      return sBest;
    }
    // FIX #11: the same shadow at the ground fallback — when
    // unitAt would name our own unit and a foe stands inside
    // the ground pick radius, the foe is the selection (an
    // information selection, as for any non-own pick here).
    if (unitAt(wx, wy) !== null) {
      const foeSel = foeGroundSelAtPoint();
      selectionAt.lastStage = 'fallback-ground-shadow';
      if (foeSel !== null) return foeSel;
      // FIX #12 (occorder14): the TC-arena shadow at the
      // ground fallback too, after the ground shadow — the
      // run #440 Test B shape (our Scout named by its ground
      // radius at the centre foe's feet).
      const foeArenaSel = foeTcArenaSelAtPoint();
      selectionAt.lastStage = 'fallback-arena-shadow';
      if (foeArenaSel !== null) return foeArenaSel;
    }
    // FIX #20 (bot-loop occorder22, run #450): the CREATOR
    // half of the same three candidates — the selection
    // pick's last divergence from the order pick. Run #450
    // (live): an enemy (id 28) hidden under the player's
    // Town Center roof drained the TC 2400 -> 1723; the
    // diagnostic right-click resolved it through the
    // outline (pick {picked:28, afterGate:28,
    // tFromOutline:true}) and the Militia engaged, but a
    // left-click on the same red unit selected nothing —
    // the selection stayed on the Militia. Discrimination
    // (occorder22, pixel classes staged against entityAt):
    // at the outline pixel itself both picks agree (the
    // outline stage above), but three pixel classes on the
    // same figure resolve in entityAt and named NOTHING
    // here, because every candidate this pick restated
    // from entityAt was shadow-only (FIX #11's ground
    // candidate "never creates a selection from nothing";
    // FIX #12/#14's arena the same) and one entityAt stage
    // was never restated at all:
    //   R. the record-rect stage (FIX #5) — a click on the
    //      VISIBLE part of a recorded foe's sprite, outside
    //      rect n cover, at the tall attack pose's height
    //      where the static body box misses (occorder8
    //      already noted this stage "has no counterpart in
    //      selectionAt"; FIX #7 closed the order side only);
    //   G. the ground candidate — a record-less foe at the
    //      click's feet, inside the 2.2 ground radius,
    //      with no own winner to shadow (entityAt's ground
    //      stage names foes directly, as its best);
    //   A. the TC arena — a LOW inside-footprint click
    //      past the ground radius on a centre foe, with no
    //      own winner (entityAt's ground stage consults
    //      the arena on a null winner, FIX #11).
    // So the three candidates are consulted once more
    // here, as creators, in entityAt's own stage order
    // (record-rect, then ground, then arena) — ONLY where
    // every stage above named nothing, so every previously
    // non-null selection is unchanged by construction and
    // occorder8's body-over-rect doctrine stands (a body
    // winner, own or foe, is never shadowed by the rect
    // creator). Fog discipline is each candidate's own,
    // unchanged: a record exists only for a fog-visible
    // unit (occlusion.js's fairness gate), and the ground
    // / arena restatements above gate on cellVisibleW —
    // this pick has no post-pick fog gate to catch a
    // fog-hidden foe later, so the gates stay inside.
    const occRectSel = occludedRectUnitAt(wx, wy);
    selectionAt.lastStage = 'record-rect';
    if (occRectSel !== null) return occRectSel;
    const foeGroundCreate = foeGroundSelAtPoint();
    selectionAt.lastStage = 'ground-create';
    if (foeGroundCreate !== null) return foeGroundCreate;
    const foeArenaCreate = foeTcArenaSelAtPoint();
    selectionAt.lastStage = 'arena-create';
    if (foeArenaCreate !== null) return foeArenaCreate;
    selectionAt.lastStage = 'unitAt';
    return unitAt(wx, wy);
  }

  // Left-click pick for an animal that is NOT ours (a wild Gaia
  // sheep/boar/deer — kind tags 5/6/7 — or the enemy's sheep): an
  // information selection only. The reference lets you click any
  // animal to inspect it; in earlier builds the click silently
  // cleared the selection, which read as "sheep can't be
  // selected" (Claudio, 2026-10-20). Fog rule matches enemy
  // targets: only what is currently visible can be picked.
  function animalAt(wx, wy) {
    const st = entityState();
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < st.count; i++) {
      const k = st.kinds[i];
      if (k !== KIND_SHEEP && k !== 6 && k !== 7) continue;
      if (st.owners[i] === localOwner || st.hp[i * 2] < 1) continue;
      if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
      const r = k === KIND_SHEEP ? 2.75 : 2.2;
      const d2 = (st.pos[i * 2] - wx) ** 2 + (st.pos[i * 2 + 1] - wy) ** 2;
      if (d2 < r * r && d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    return best;
  }

  // Occluded-outline pick (FIX #2, bot-loop runs #402–#413):
  // a unit hidden behind a building shows only its INF-12
  // outline — the sprite clipped by the occluder — and the
  // ground picks cannot name it: the visible outline sits
  // screen-up from the unit's ground point, so a click on it
  // converts to ground displaced north-west of the unit,
  // outside entityAt's radius, and the building's own pick
  // wins by default. The player watched an enemy outline
  // attack their Town Center for minutes with no counter-play:
  // clicking the outline selected only the TC. The pick
  // therefore consults the occlusion pass's last-frame records
  // (drawOccludedOutlines keeps them in lastOccludedOutlines):
  // the click — converted back to screen space, the exact
  // inverse of eventWorld's projection — names the unit when
  // it falls inside the region the outline is actually painted
  // on (the unit's alpha-tight rect ∩ an occluder's rect).
  // Fog rule: a record exists only for a unit the pass could
  // outline, which already required current fog visibility —
  // the outline reveals pixel occlusion only, never fog.
  // Among overlapping outlines the frontmost unit (greatest
  // painter depth) wins. Records are one frame old at worst;
  // each is re-validated against the live state (alive, not
  // garrisoned) before it can name a pick.
  function occludedUnitAt(wx, wy) {
    if (!lastOccludedOutlines.length) return null;
    const [sx, sy] = worldToScreen(wx, wy);
    const id = occludedPickAt(lastOccludedOutlines, sx, sy);
    if (id === null) return null;
    // The records are one frame old at worst: re-validate
    // against the live state before the id can name a pick.
    const st = entityState();
    if (id >= st.count || st.hp[id * 2] < 1) return null;
    if (st.garrisoned && st.garrisoned[id]) return null;
    return id;
  }

  // Record-rect pick (FIX #5, bot-loop occorder4, run #427):
  // occludedUnitAt above names a click only inside the painted
  // outline itself (the record's rect ∩ an occluder's rect).
  // The rest of the same unit's sprite — the part the player
  // sees standing BESIDE the occluder, continuous with the
  // outline — fell back to the static picks: the sprite-body
  // pick's per-kind content boxes (FIX #3), whose heights are
  // the CACHED sprites' bounds. A unit drawn by a taller path
  // (the DIR scout's attack pose reaches h ≈ 3.55–3.9 against
  // the cached figure's 2.81) paints real pixels above that
  // box, and a click on those pixels — the top of the very
  // figure the player is aiming at, often the only part of it
  // showing over a roof line — named nothing and degraded
  // (occorder3's honesty bound named this slice). The record
  // is the measured rect of the sprite AS DRAWN THIS FRAME,
  // pose included, so for a unit that HAS a record its whole
  // recorded rect is the click target, exactly as the whole
  // sprite is in DE: a click anywhere on the figure names the
  // unit. Same trust as the outline pick (the record exists
  // only for a fog-visible unit — occlusion.js's fairness
  // gate), same revalidation, frontmost record wins. Canvas
  // picks only, by the caller's screenPick gate, like every
  // record pick.
  function occludedRectUnitAt(wx, wy) {
    if (!lastOccludedOutlines.length) return null;
    const [sx, sy] = worldToScreen(wx, wy);
    let best = null;
    let bestDepth = -Infinity;
    for (const rec of lastOccludedOutlines) {
      if (!rec || !rec.rect) continue;
      if (sx >= rec.rect.x && sx < rec.rect.x + rec.rect.w
          && sy >= rec.rect.y && sy < rec.rect.y + rec.rect.h
          && rec.depth > bestDepth) {
        bestDepth = rec.depth;
        best = rec.id;
      }
    }
    if (best === null) return null;
    // The records are one frame old at worst: re-validate
    // against the live state before the id can name a pick.
    const st = entityState();
    if (best >= st.count || st.hp[best * 2] < 1) return null;
    if (st.garrisoned && st.garrisoned[best]) return null;
    return best;
  }

  // Right-click target pick: ANY living entity (ours or Gaia's —
  // the attack-target test). Slightly more generous radius: boars
  // are big, and a missed click should still read as an attack.
  // `screenPick` gates the FIX #2 occluded-outline candidate
  // below: it is a MAIN-CANVAS pick (the outline exists only
  // there), so callers pass it only for canvas clicks — the
  // minimap's pick stays the plain ground pick, exactly like
  // the tree-canopy fallback (SEL-16).
  function entityAt(wx, wy, screenPick = false) {
    const st = entityState();
    // Same Ram-body precedence as unitAt: a right-click on the
    // drawn body is a click on the Ram (garrison / attack target),
    // never on a bystander standing beside it.
    let bodyBest = null;
    let bodyBestD2 = Infinity;
    for (let i = 0; i < st.count; i++) {
      if (st.kinds[i] !== KIND_RAM || st.hp[i * 2] < 1) continue;
      const bd2 = ramBodyD2(st, i, wx, wy);
      if (bd2 !== null && bd2 < bodyBestD2) {
        bodyBestD2 = bd2;
        bodyBest = i;
      }
    }
    if (bodyBest !== null) return bodyBest;
    // FIX #2: a click on an occluded unit's painted outline
    // names that unit, ahead of the ground pick below — the
    // ground point of an outline click is displaced off the
    // unit, so the ground pick would name a bystander or
    // nothing and the order would degrade to a ground move.
    const occ = screenPick ? occludedUnitAt(wx, wy) : null;
    // FIX #7 (bot-loop occorder8, run #431 addendum — capture B):
    // the foe candidate for the two record stages below, resolved
    // by the unit's drawn BODY (spriteBodyD2 — the same test the
    // body stage further down and selectionAt's body pick use)
    // instead of by an INF-12 record. Capture B (the FIX #6 live
    // proof): the enemy Scout under our Town Center had NO record
    // in that frame's record set at all (recordIds [2,4,1,3] —
    // every record a friendly starting unit), while our own
    // Villager's outline WAS hit at the click pixel (picked:1,
    // outline:1), so FIX #6's record-only preference found no
    // foe, the Villager won, and the click degraded through the
    // refused garrison_tc to a ground move — the same failure
    // shape as capture A, one layer down. A record is a volatile
    // per-frame artefact: drawOccludedOutlines keeps one only
    // while occlusionFor's covered fraction stays >= 0.15
    // against an occluder drawn strictly in front, and at the
    // Town Center art's edge that fraction falls off a cliff
    // (the foe's own attack/reposition steps and its animation
    // frames' alpha-tight rects move it across the threshold —
    // measured in occorder8's sweep), so a unit the player can
    // see outlined in one frame can hold no record in the next
    // while standing in exactly the same place. Its BODY is the
    // stable geometry: the click pixel of capture B lies inside
    // the enemy's sprite-body box (harness-measured), and with
    // the records emptied both picks name the enemy through the
    // body stage — the record winner's short-circuit is the only
    // thing that kept entityAt from reaching it. So when a
    // record stage's winner is our own unit, a non-own unit
    // whose BODY is also hit at the point is resolved at the
    // point too, exactly as a record-hit foe is under FIX #6:
    // same fog rule as the body stage (a non-own unit counts
    // only while its cell is currently visible), closest body
    // centre wins. The garrison reading still applies whenever
    // NO enemy is resolved at the point by record OR body.
    const foeBodyAtPoint = () => {
      let bBest = null;
      let bBestD2 = Infinity;
      for (let i = 0; i < st.count; i++) {
        if (st.owners[i] === localOwner || st.hp[i * 2] < 1) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        const bd2 = spriteBodyD2(st, i, wx, wy);
        if (bd2 !== null && bd2 < bBestD2) {
          bBestD2 = bd2;
          bBest = i;
        }
      }
      return bBest;
    };
    // FIX #8 (bot-loop occorder10, run #433 trial 1): the foe
    // candidate for the outline stage below, resolved by the
    // unit's recorded RECT (the frame's measured sprite rect —
    // FIX #5's geometry: for a unit that HAS a record, its
    // whole recorded rect is the click target) instead of by
    // the outline intersection (rect ∩ cover) or the body box.
    // Trial 1 (the FIX #6/#7 build, live): the enemy Scout
    // under our Town Center held a record (recordIds
    // [2,57,4,1,3]) and our own selected Scout's outline was
    // hit at the click pixel (picked:4, outline:4,
    // outlineRect:4), yet no attack issued — the click
    // degraded through the refused garrison_tc to a ground
    // move, exactly as in run #431. The harness discrimination
    // (occorder10) stages the one configuration consistent
    // with every logged field in which a foe IS resolved at
    // the point: the foe's recorded rect covers the point
    // (its figure is drawn there — the tall attack pose,
    // h ≈ 3.55–3.9 per occorder4), while its outline
    // intersection misses (the foe is occluded by a
    // neighbouring occluder whose cover rect intersects the
    // foe's rect away from the point, so rect ∩ cover does
    // not reach it — FIX #6's foeOcc, which re-picks by
    // occludedPickAt, finds nothing) and its static body box
    // misses too (the point sits at body height 3.0, above
    // the Scout box top 2.81 — FIX #7's foeBodyAtPoint finds
    // nothing). The record-rect stage further down already
    // holds the rect foe preference (FIX #6, second half),
    // but it is unreachable behind an own outline winner: the
    // outline stage returns occ first. So the rect candidate
    // is restated here, at the stage that can be reached:
    // a non-own record whose rect covers the point, frontmost
    // wins, alive / not garrisoned — the record-rect stage's
    // own loop verbatim. Fog trust is the record's existence,
    // exactly as for foeOcc (a record exists only for a
    // fog-visible unit — occlusion.js's fairness gate). The
    // garrison reading still applies whenever NO enemy is
    // resolved at the point by outline, rect or body.
    const foeRectAtPoint = () => {
      const [frx, fry] = worldToScreen(wx, wy);
      let fBest = null;
      let fBestDepth = -Infinity;
      for (const rec of lastOccludedOutlines) {
        if (!rec || !rec.rect || rec.id == null) continue;
        if (st.owners[rec.id] === localOwner) continue;
        if (rec.id >= st.count || st.hp[rec.id * 2] < 1) continue;
        if (st.garrisoned && st.garrisoned[rec.id]) continue;
        if (frx >= rec.rect.x && frx < rec.rect.x + rec.rect.w
            && fry >= rec.rect.y && fry < rec.rect.y + rec.rect.h
            && rec.depth > fBestDepth) {
          fBestDepth = rec.depth;
          fBest = rec.id;
        }
      }
      return fBest;
    };
    // FIX #9 (bot-loop occorder11, run #434): the ground
    // candidate for the outline stage's foe gate — FIX #2c's
    // own geometry (the nearest non-own unit within
    // entityAt's 2.2 ground pick radius), restated at the
    // stage that can actually be reached. Run #434 (the
    // FIX #8 build, live): attacker and foe are BOTH Scout
    // Cavalry coincident under our Town Center, the attacker
    // itself standing at the TC; the click LOW on the red
    // outline resolved the attacker's OWN Scout from its
    // outline (pick {selection:[4], picked:4, afterGate:4,
    // tFromOutline:true, outline:4, outlineRect:4, records:5,
    // recordIds:[2,56,4,1,3], pickedKind:2, pickedOwner:0})
    // and degraded through the refused garrison_tc to a
    // ground move — the foe Scout 56, present in recordIds,
    // kept draining the TC. Harness discrimination
    // (occorder11, sweep over the staged frame): wherever
    // the foe's rect IS hit at the point, FIX #6/#7/#8 fire
    // in this same configuration (same-kind foe, the winner
    // the selected unit itself — neither blocks the gate);
    // the one region that reproduces the capture is the band
    // just BELOW the foe rect's bottom edge (~1–5 px, at the
    // foe's feet, where a LOW click lands): the foe's
    // recorded rect misses there, its outline intersection
    // (a subset of the rect) misses, and its static body box
    // misses too (the click is screen-down from the foe's
    // ground point — h < 0 in spriteBodyD2's decomposition),
    // so foeOcc / foeRectAtPoint / foeBodyAtPoint all find
    // nothing. But the click's ground point lies ~0.35 wu
    // from the foe — inside the 2.2 ground radius, nearer
    // the foe than our own Scout — and the ground stage
    // below already holds exactly that reading (FIX #2c: a
    // right-click pick never names our own unit while a
    // non-own unit is also in pick range), unreachable
    // behind an own outline winner because the outline
    // stage returns occ first and its foe preference never
    // consulted the ground candidate. So the ground
    // candidate is restated here, LAST inside the gate (the
    // measured rect and the drawn body are tighter
    // geometries and keep precedence): the ground stage's
    // own loop (Town Centers skipped, alive, nearest wins),
    // plus the garrison skip every other foe candidate in
    // this gate carries. Fog discipline is the ground
    // stage's own: a target named this way is not
    // tFromOutline, so orderAt's fog gate still applies to
    // it, exactly as for a ground-stage pick. The garrison
    // reading still applies whenever NO enemy is resolved
    // at the point by outline, rect, body or ground.
    const foeGroundAtPoint = () => {
      let gBest = null;
      let gBestD2 = 2.2 * 2.2;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
        if (st.owners[i] === localOwner) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        const d2 = (st.pos[i * 2] - wx) ** 2
          + (st.pos[i * 2 + 1] - wy) ** 2;
        if (d2 < gBestD2) {
          gBestD2 = d2;
          gBest = i;
        }
      }
      return gBest;
    };
    // FIX #11 (bot-loop occorder13, run #438): the TC-arena
    // ground candidate — the foe geometry that remains when a
    // hidden foe stands at the CENTRE of our own Town Center's
    // footprint instead of at its east edge. Run #438 (the
    // FIX #10 build, live): the enemy sat under the roof at the
    // TC centre from minute 1; the player selected his own
    // Militia (Aggressive) and right-clicked LOW at the feet /
    // bottom edge of the red outline, TWICE, with two different
    // Militia — BOTH garrisoned into the TC ("Garrisoned.",
    // TC "Garrisoned: 1/15", then "2/15"). No attack. The
    // harness discrimination (occorder13, column scan at the
    // foe's column, centre staging): on the foe's figure and
    // for ~11 px below its feet the pick already resolves the
    // foe (outline / rect / body / the 2.2 ground radius); the
    // garrison band begins exactly where the ground distance
    // passes 2.2 (measured: attack at d = 1.94, garrison at
    // d = 2.30) and runs down the TC art to its bottom edge —
    // every foe geometry misses there (the click is screen-
    // down from the foe, h < 0; below its recorded rect), yet
    // the click is still ON the Town Center the foe is hiding
    // under, inside its footprint. At the east edge this band
    // was masked twice over: below the foe's feet lay open
    // ground outside the footprint (a move, not a garrison),
    // and our own defending unit's rect/body stood in the band
    // carrying the foeGround consultation (FIX #10). At the
    // centre the band lies on the TC art itself: where our
    // front Villager's record extends into it, the Villager
    // wins the pick outright and orderAt garrisons; where
    // nothing wins, orderAt's tcAt garrison branch fires with
    // no foe arbitration at all — the ground candidate is
    // suppressed inside the footprint. So: when the click's
    // ground point lies inside OUR Town Center's footprint
    // and a non-own unit stands inside that SAME footprint
    // within one half-extent (tcHalf) of the click, that foe
    // is resolved at the point — the click landed on the very
    // building the foe is under, in its near half.
    // FIX #12 (occorder14, run #440) adds the centre-disc
    // gate inside the candidate (see its loop): a foe within
    // 5.0 of the TC centre is resolved at any inside-footprint
    // click. The half-extent limit is what keeps the earlier bounds:
    // occorder11's bound B (foe 12.25 wu from the click) and
    // occorder12's bound R (13.75 wu) keep their garrison/move
    // shapes, and a click outside the footprint (occorder12's
    // attempt-1 shape) never reaches this candidate. Fog
    // discipline is the ground candidate's own: a target named
    // this way is not tFromOutline, so orderAt's fog gate
    // still applies to it. Canvas picks only, by the call
    // sites' screenPick gates — the minimap path is untouched.
    // The candidate ALSO carries the body candidate's fog
    // rule at the pick level (foeBodyAtPoint's discipline,
    // pinned by occorder8): a foe whose cell is not currently
    // visible names nothing here — the arena arbitrates only
    // what the player can see under their own roof.
    const foeTcArenaAtPoint = () => {
      const tc = tcAt(wx, wy);
      if (tc === null || st.owners[tc] !== localOwner) return null;
      const tx = st.pos[tc * 2];
      const ty = st.pos[tc * 2 + 1];
      let aBest = null;
      let aBestD2 = Infinity;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
        if (st.owners[i] === localOwner) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        // FIX #14 (bot-loop occorder17, run #444): the
        // membership box widens from tcHalf (8) to tcHalf + 2
        // (10). Run #444 (the FIX #12 build, live): an enemy
        // Scout's red outline showed through the player's TC
        // roof from minute 1 (record 56 in the frame's record
        // set, left-clicks on the outline selecting it
        // repeatedly), yet the diagnostic right-click LOW at
        // its feet returned picked:null / outline:null /
        // outlineRect:null and degraded through the refused
        // garrison_tc to a ground move. Discrimination
        // (occorder17, pixel sweeps over every footprint
        // position class): a foe inside the ±8 box is covered
        // at every band (outline / rect / body / ground /
        // arena — zero signature pixels), so the live foe
        // stood OUTSIDE it; a foe anchored in the 9–10 strip
        // behind the TC (west / north / NW) still holds a
        // record — its sprite overlaps the TC art, the
        // anchor up to ~2 wu past the art's edge with the
        // sprite's own ~2.1 wu reach painting the rest — and
        // its outline clicks resolve, but its FEET band
        // (below the recorded rect: ground past 2.2, body
        // missed with h < 0) falls to this arena alone, and
        // the ±8 membership excluded it by 1–2 wu. The same
        // strip on the east/south is inside the SIM's
        // footprint (which spans −6..+10 around the entity
        // position — the TC entity stands on its footprint's
        // (1,1) cell centre): those foes hold no record and
        // their tall sprite's top band (body height 3.75,
        // above the cached box's 2.81) degraded identically.
        // +2 is the sprite-reach strip: past +10 a foe cannot
        // hold a TC-occluded record at all (measured covered
        // fraction ~0.03 at (−11,0), under INF-12's 0.15).
        // Both distance gates below are unchanged, so the
        // earlier bounds (foes failing BOTH gates) keep their
        // shapes exactly.
        if (Math.abs(st.pos[i * 2] - tx) > tcHalf() + 2
            || Math.abs(st.pos[i * 2 + 1] - ty) > tcHalf() + 2) continue;
        const d2 = (st.pos[i * 2] - wx) ** 2
          + (st.pos[i * 2 + 1] - wy) ** 2;
        // FIX #12 (bot-loop occorder14, run #440): the second
        // eligibility gate — the CENTRE DISC. Run #440 (the
        // FIX #11 build, live, served-verified): the enemy
        // stood at the CENTRE of the player's TC draining it
        // (2400 → 2047), the player's Aggressive Militia stood
        // ~1 tile south of the centre, and a right-click LOW
        // at the bottom tip of the red outline GARRISONED
        // again — the #438 signature on the build whose
        // directed test had PASSED at the SE-pillar geometry
        // (#439). Discrimination (occorder14, column scans +
        // sweeps over every centre staging): on the FIX #11
        // build the ONLY inside-footprint garrison band left
        // is the arena's own radius — every own-win gate
        // consults the arena, the foe inside the footprint is
        // visible and alive, tcAt(click) is the own TC (the
        // garrison branch itself proves it), so the one gate
        // that can still fail is d(click, foe) >= tcHalf (8):
        // the band runs from d = 8 to the footprint corner at
        // d = 11.31 for a centre foe. At the SE edge (#439's
        // pass) that band is harmless — it lies on the far
        // NW sliver of the footprint, while a LOW click there
        // is either within 8 of the edge foe or outside the
        // footprint entirely (a move). At the CENTRE the band
        // covers the footprint's whole southern half — the
        // TC art's lower region a LOW click at the outline's
        // bottom tip lands on. A foe DRAINING the TC entity
        // stands within melee reach of its centre (the
        // engageprobe/acqprobe disc, r <= 3 around the
        // centre), so: a foe inside the footprint AND within
        // 5.0 of the TC centre (the draining disc plus a
        // half-tile margin) is resolved at ANY click inside
        // the same footprint, whatever the click distance.
        // The earlier bounds keep their shapes because their
        // foe fails BOTH gates: occorder11 bound B /
        // occorder12 bound R / occorder13's bound stage a foe
        // at (-6,-1) — 6.08 from the centre, outside the
        // disc — with clicks 8.39–13.75 away, outside the
        // radius. Deliberate garrison is untouched where it
        // was live-proven (#439): a footprint click with NO
        // foe inside the footprint still garrisons, and a
        // far-side click past a non-centre foe still does.
        const c2 = (st.pos[i * 2] - tx) ** 2
          + (st.pos[i * 2 + 1] - ty) ** 2;
        if (d2 >= tcHalf() * tcHalf() && c2 > 5.0 * 5.0) continue;
        if (d2 < aBestD2) {
          aBestD2 = d2;
          aBest = i;
        }
      }
      return aBest;
    };
    // FIX #25 (bot-loop engageclient2, bot-loop #486 — the
    // engageclient scoping's staged residual, its §5/R1 + P3):
    // the TC-arena candidate above tests the click through
    // tcAt — the click's GROUND point inside the ±tcHalf
    // footprint box. But the occluded foe's outline is painted
    // ON the Town Center's ART, and the art rises straight up
    // the screen from the footprint (FIX #22's geometry): a
    // click high on the roof / upperworks — on the top band of
    // the hidden foe's figure, above its cached body box
    // (spriteBodyD2's top), in a frame where the foe holds NO
    // INF-12 record (the volatile per-frame artefact of
    // FIX #7) — converts to a ground point displaced
    // north-west of the foe, past the 2.2 ground radius AND
    // outside the footprint box. Every foe candidate then
    // misses in conjunction (outline / rect: no foe record;
    // body: the click sits above the cached box top; ground:
    // displacement > 2.2; arena: tcAt null), an own outline
    // winner (the selected unit itself, frontmost under the
    // same roof) or null survives, and orderAt reinterprets
    // the click as a garrison / ground move — the unit walks
    // to the displaced point and idles beside the foe it was
    // ordered to attack. So the arena is restated in ART
    // space, with tcArtAt's own content bands (FIX #22, read
    // off drawTC's sprite contract — the click must land on
    // the TC's drawn art, which is exactly where an occluded
    // outline is painted): when the click lies on OUR Town
    // Center's art and a non-own unit stands within the
    // arena's membership box (±tcHalf + 2 of the centre,
    // FIX #14) and within one half-extent (tcHalf) of the
    // click, that foe is resolved at the point. Fog
    // discipline is the arena's own (a foe whose cell is not
    // currently visible names nothing; a target named this
    // way is not tFromOutline, so orderAt's fog gate still
    // applies). The distance gate keeps the earlier bounds:
    // a far click on the art past a membership foe (d >= 8)
    // names nothing, and a click below the art's bottom edge
    // (iy > 1.75 — the occorder13/14/17 bounds' shape) never
    // reaches this candidate. Canvas picks only, by the call
    // sites' screenPick gates, like the arena it extends.
    const foeTcArtArenaAtPoint = () => {
      let tc = null;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] !== KIND_TC || st.owners[i] !== localOwner) continue;
        const dxw = wx - st.pos[i * 2];
        const dyw = wy - st.pos[i * 2 + 1];
        const ix = dxw - dyw;
        const iy = (dxw + dyw) / 2;
        if (iy < -11.5 || iy > 1.75) continue;
        if ((Math.abs(ix) <= 8.0 && iy >= -5.9) || Math.abs(ix) <= 4.5) {
          tc = i;
          break;
        }
      }
      if (tc === null) return null;
      const tx = st.pos[tc * 2];
      const ty = st.pos[tc * 2 + 1];
      let aBest = null;
      let aBestD2 = Infinity;
      for (let i = 0; i < st.count; i++) {
        if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
        if (st.owners[i] === localOwner) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (!cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        if (Math.abs(st.pos[i * 2] - tx) > tcHalf() + 2
            || Math.abs(st.pos[i * 2 + 1] - ty) > tcHalf() + 2) continue;
        const d2 = (st.pos[i * 2] - wx) ** 2
          + (st.pos[i * 2 + 1] - wy) ** 2;
        if (d2 >= tcHalf() * tcHalf()) continue;
        if (d2 < aBestD2) {
          aBestD2 = d2;
          aBest = i;
        }
      }
      return aBest;
    };
    // FIX #6 (bot-loop occorder7, run #431 capture): foe
    // preference inside the record picks — FIX #2c's ground-pick
    // discipline extended to the outline pick, as occorder5's
    // bound 2 anticipated. The raw outline pick is frontmost-wins
    // regardless of owner (occlusion.js's documented rule, kept
    // for selection): when our own unit's outline stands in front
    // of a non-own unit's outline at the SAME pixel, the raw pick
    // names OURS — in run #431's capture the selected Scout
    // itself (pick {picked:4, pickedOwner:0, pickedKind:2,
    // outline:4} while the enemy's record 56 was also hit at the
    // point) — and orderAt then reinterpreted the click from its
    // ground point inside our own Town Center: garrison_tc
    // (refused, mounted) and a ground move, the Scout walking to
    // the point and idling while the enemy kept draining the TC.
    // A right-click is an ORDER, not a selection: when a non-own
    // record is also hit at the point, the actionable reading is
    // the non-own unit (in DE, right-clicking an enemy unit
    // orders an attack on it, even inside a friendly building's
    // footprint; the garrison reading applies only when no enemy
    // is resolved at the point). The same two hosts keep their
    // win as in FIX #2c — an own Battering Ram (kind 17) or
    // Transport Ship (kind 32) is a garrison/load target, not a
    // bystander. Canvas-only, like every record pick; the raw
    // picks (occludedUnitAt / occludedRectUnitAt) and the
    // left-click selection path are untouched.
    if (screenPick && (occ === null || (st.owners[occ] === localOwner
        && st.kinds[occ] !== KIND_RAM && st.kinds[occ] !== 32))) {
      const [fox, foy] = worldToScreen(wx, wy);
      const foeOcc = occludedPickAt(
        lastOccludedOutlines.filter((r) => r && r.id != null
          && st.owners[r.id] !== localOwner), fox, foy);
      if (foeOcc !== null && foeOcc < st.count && st.hp[foeOcc * 2] >= 1
          && !(st.garrisoned && st.garrisoned[foeOcc])) return foeOcc;
      // FIX #7 (occorder8): no foe RECORD is hit at the point,
      // but a foe resolved by its drawn body still beats our
      // own outline winner (capture B — the foe held no record
      // that frame). Only when an own winner would otherwise
      // short-circuit: with no record winner at all the click
      // falls through to the body stage's full discipline.
      // FIX #8 (occorder10) runs first inside that same gate:
      // a foe resolved by its recorded RECT beats our own
      // outline winner too (trial 1 — the foe held a record
      // whose rect, but neither its outline intersection nor
      // its body box, covered the point; the measured rect is
      // the authority, ahead of the static body box, exactly
      // as the record-rect stage below orders them).
      if (occ !== null) {
        const foeRect = foeRectAtPoint();
        if (foeRect !== null) return foeRect;
        const foeBody = foeBodyAtPoint();
        if (foeBody !== null) return foeBody;
        // FIX #9 (occorder11) runs last inside that same
        // gate: a foe resolved by the ground pick radius
        // beats our own outline winner too (run #434 — the
        // LOW click at the foe's feet, where outline, rect
        // and body all miss but the foe stands within the
        // ground radius FIX #2c already arbitrates).
        const foeGround = foeGroundAtPoint();
        if (foeGround !== null) return foeGround;
        // FIX #11 (occorder13) runs after it: a foe resolved
        // by the TC arena beats our own outline winner too
        // (run #438 — the LOW click below the centre foe's
        // feet, on our front Villager's outline inside the
        // footprint, past the ground radius).
        const foeArena = foeTcArenaAtPoint();
        if (foeArena !== null) return foeArena;
        // FIX #25 (engageclient2): the art-space arena after
        // it — a HIGH click on the TC art, on the foe's top
        // band, whose ground point lands outside the footprint
        // box the ground-space arena tests.
        const foeArtArena = foeTcArtArenaAtPoint();
        if (foeArtArena !== null) return foeArtArena;
      }
    }
    if (occ !== null) return occ;
    // FIX #5 (bot-loop occorder4): the record-rect pick — a
    // click on the VISIBLE part of a partially occluded unit's
    // sprite names that unit too, through the frame's measured
    // rect (see occludedRectUnitAt). It runs ahead of the
    // static body pick because the measured rect is the
    // authority for a unit the occlusion pass could see: it
    // covers the tall draw paths' pixels above the FIX #3
    // content boxes, which are the cached sprites' bounds.
    const occRect = screenPick ? occludedRectUnitAt(wx, wy) : null;
    // FIX #6 (occorder7): the same foe preference at the
    // record-rect stage — a non-own unit whose recorded rect
    // also covers the point beats our own frontmost record-rect
    // winner (same host exemptions as the outline stage above).
    if (screenPick && occRect !== null && st.owners[occRect] === localOwner
        && st.kinds[occRect] !== KIND_RAM && st.kinds[occRect] !== 32) {
      const [frx, fry] = worldToScreen(wx, wy);
      let foeRect = null;
      let foeRectDepth = -Infinity;
      for (const rec of lastOccludedOutlines) {
        if (!rec || !rec.rect || rec.id == null) continue;
        if (st.owners[rec.id] === localOwner) continue;
        if (rec.id >= st.count || st.hp[rec.id * 2] < 1) continue;
        if (st.garrisoned && st.garrisoned[rec.id]) continue;
        if (frx >= rec.rect.x && frx < rec.rect.x + rec.rect.w
            && fry >= rec.rect.y && fry < rec.rect.y + rec.rect.h
            && rec.depth > foeRectDepth) {
          foeRectDepth = rec.depth;
          foeRect = rec.id;
        }
      }
      if (foeRect !== null) return foeRect;
      // FIX #7 (occorder8): the same body extension at the
      // record-rect stage — a foe resolved by its drawn body
      // beats our own frontmost record-rect winner even when
      // the foe holds no record this frame (capture B's layer,
      // reached here when the outline stage missed the pixel).
      const foeBody = foeBodyAtPoint();
      if (foeBody !== null) return foeBody;
      // FIX #10 (bot-loop occorder12, run #437): the same
      // ground extension FIX #9 gave the outline stage, at the
      // record-rect stage — the gap occorder11's honesty bound
      // named and left for a live capture. Run #437 (build
      // 579708a) is that capture: our Militia right-clicked the
      // enemy Scout under our Town Center twice; attempt 2
      // GARRISONED into the TC ("Garrisoned.", TC 1/15) — with
      // a FOOT attacker the refused-garrison shape of the
      // mounted captures becomes a successful garrison. The
      // harness sweep (occorder12) stages the fork: where the
      // click lands on our own unit's recorded rect but
      // OUTSIDE every rect ∩ cover (the visible part of our
      // unit beside the TC art's edge — occ === null, so the
      // outline stage's ground candidate never runs), at the
      // foe's feet (its rect and body both miss, h < 0), the
      // foe stands inside the 2.2 ground radius yet this stage
      // never consulted it, returned our own unit, and orderAt
      // reinterpreted the click as a garrison. Consulted LAST
      // here, exactly as at the outline stage: the measured
      // rect and the drawn body keep precedence.
      const foeGround = foeGroundAtPoint();
      if (foeGround !== null) return foeGround;
      // FIX #11 (occorder13): the TC-arena candidate after
      // the ground candidate, as at the outline stage — a
      // centre-foe click on our own unit's recorded rect
      // inside the footprint, past the ground radius, names
      // the foe under the same roof instead of garrisoning.
      const foeArena = foeTcArenaAtPoint();
      if (foeArena !== null) return foeArena;
      // FIX #25 (engageclient2): the art-space arena after
      // it, as at the outline stage.
      const foeArtArena = foeTcArtArenaAtPoint();
      if (foeArtArena !== null) return foeArtArena;
    }
    if (occRect !== null) return occRect;
    // FIX #3 (bot-loop occorder3): the generalised sprite-body
    // pick (spriteBodyD2 above) — a click on a unit's drawn body
    // names that unit, ahead of the ground pick, exactly as the
    // Ram's body pick above names the Ram ahead of a bystander
    // at the click's ground point. Canvas only, like the outline
    // pick it follows: it is gated on screenPick, so the minimap
    // (which draws no sprites) keeps the plain ground pick
    // (SEL-16). Fog rule: a non-own unit is body-pickable only
    // while its cell is currently visible — the draw loop's own
    // gate (VIS-01: non-own units draw only in visible cells),
    // restated here so a body box reaching across a fog edge
    // names nothing the player cannot see; orderAt's own fog
    // gate below remains as the second line, untouched.
    // Ownership classes carry FIX #2c's discipline into the
    // body pick: an own Transport Ship (kind 32) is a load
    // target and keeps its win (class 0 — the Ram's equivalent
    // case already returned above), a non-own unit (class 1)
    // beats our own bystander (class 2), and within a class the
    // closest body centre wins, ramBodyD2's metric.
    if (screenPick) {
      let sBest = null;
      let sBestD2 = Infinity;
      let sBestCls = 3;
      for (let i = 0; i < st.count; i++) {
        if (st.hp[i * 2] < 1) continue;
        if (st.garrisoned && st.garrisoned[i]) continue;
        if (st.owners[i] !== localOwner
            && !cellVisibleW(st.pos[i * 2], st.pos[i * 2 + 1])) continue;
        const bd2 = spriteBodyD2(st, i, wx, wy);
        if (bd2 === null) continue;
        const cls = st.owners[i] === localOwner
          ? (st.kinds[i] === 32 ? 0 : 2) : 1;
        if (cls < sBestCls || (cls === sBestCls && bd2 < sBestD2)) {
          sBestCls = cls;
          sBestD2 = bd2;
          sBest = i;
        }
      }
      // FIX #10 (occorder12, run #437): the body stage's own
      // ground gap — the second half of the same fork. A click
      // on our own unit's drawn BODY (its box is wider than its
      // recorded rect, so a band of body points reaches this
      // stage with occ === null and occRect === null), at the
      // foe's feet where the foe's body misses (h < 0), short-
      // circuited to our own unit before the ground stage's
      // FIX #2c reading could run — same garrison/move
      // degradation, measured in the same occorder12 sweep.
      // So when the body winner is our own unit, a non-own
      // unit inside the ground pick radius wins first — the
      // ground stage's own arbitration, restated at the stage
      // that can be reached. The class-0 host (an own
      // Transport Ship, kind 32) keeps its win, as in FIX #2c;
      // a foe body winner (class 1) is untouched. Fog
      // discipline is the ground candidate's own (see FIX #9):
      // the target is not tFromOutline, so orderAt's fog gate
      // still applies to it.
      if (sBest !== null && sBestCls === 2) {
        const foeGround = foeGroundAtPoint();
        if (foeGround !== null) return foeGround;
        // FIX #11 (occorder13): the TC-arena candidate after
        // the ground candidate, as at the record stages — a
        // centre-foe click on our own unit's drawn body inside
        // the footprint, past the ground radius, names the
        // foe under the same roof instead of garrisoning.
        const foeArena = foeTcArenaAtPoint();
        if (foeArena !== null) return foeArena;
        // FIX #25 (engageclient2): the art-space arena after
        // it, as at the outline stage.
        const foeArtArena = foeTcArtArenaAtPoint();
        if (foeArtArena !== null) return foeArtArena;
      }
      if (sBest !== null) return sBest;
    }
    let best = null;
    let bestD2 = 2.2 * 2.2;
    let foeBest = null;
    let foeBestD2 = 2.2 * 2.2;
    for (let i = 0; i < st.count; i++) {
      if (st.kinds[i] === KIND_TC || st.hp[i * 2] < 1) continue;
      const d2 = (st.pos[i * 2] - wx) ** 2 + (st.pos[i * 2 + 1] - wy) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
      if (st.owners[i] !== localOwner && d2 < foeBestD2) {
        foeBestD2 = d2;
        foeBest = i;
      }
    }
    // FIX #2c (bot-loop occorder2, run #423): a right-click pick
    // never names our OWN unit while a non-own unit is also in
    // pick range. The live failure: our Scout stood on (nearly)
    // the hidden enemy's tile at the Town Center's east porch;
    // whenever the outline record could not name the enemy (no
    // record that frame, or the enemy beside the TC art's rect
    // and not occluded at all), the ground pick named our own
    // Scout — nearest, winning every equal-distance tie as the
    // lower id — and orderAt degraded to a garrison attempt
    // (refused: mounted units cannot garrison in a TC) and then
    // a ground move onto the spot. Our own unit is never the
    // target of a right-click order in this spot: the actionable
    // reading of the click is the non-own unit. Two hosts keep
    // their win — a Battering Ram (kind 17) or Transport Ship
    // (kind 32) in range is a garrison/load target, not a
    // bystander. (occordersweep2.mjs: with a coincident friendly
    // and no record, 51.6% of the enemy sprite's clicks named
    // our Scout and 100% issued a move; the record-present path
    // above was already correct and is untouched.)
    if (best !== null && foeBest !== null
        && st.owners[best] === localOwner
        && st.kinds[best] !== KIND_RAM && st.kinds[best] !== 32) {
      return foeBest;
    }
    // FIX #11 (occorder13, run #438): the ground stage's own
    // TC-arena gap — the second half of the centre fork. A
    // LOW click below the centre foe's feet on the TC art
    // where NO stage named anything (outline, rect and body
    // all miss; the foe past the 2.2 radius) reached this
    // stage with best === null and fell out of entityAt as
    // nothing, so orderAt reinterpreted the click from its
    // ground point inside our own TC footprint as a pure
    // garrison — no foe arbitration anywhere in the order
    // path. Canvas picks only (screenPick), like the body
    // stage above: the minimap keeps the plain ground pick.
    // The Ram / Transport host wins keep their exemption, as
    // in FIX #2c: the arena is consulted only when the ground
    // winner is our own non-host unit or nothing at all.
    if (screenPick && (best === null
        || (st.owners[best] === localOwner
          && st.kinds[best] !== KIND_RAM && st.kinds[best] !== 32))) {
      const foeArena = foeTcArenaAtPoint();
      if (foeArena !== null) return foeArena;
      // FIX #25 (engageclient2): the art-space arena after
      // it — a HIGH click on the TC art that named nothing
      // (or only our own unit) by ground geometry still names
      // the foe under that roof.
      const foeArtArena = foeTcArtArenaAtPoint();
      if (foeArtArena !== null) return foeArtArena;
    }
    return best;
  }

  // Placed-building hit test (Barracks selection): the building
  // whose footprint box contains the point.
  function buildingAt(wx, wy) {
    for (const b of buildingList()) {
      const half = (b.size * CS) / 2;
      if (Math.abs(b.x - wx) <= half && Math.abs(b.y - wy) <= half) return b;
    }
    return null;
  }

  // Placed-building ART hit test (FIX #23, bot-loop bldgsel,
  // 2026-11-21): the selection fallback for a click on a placed
  // building's drawn art ABOVE the ground plane — the
  // generalisation of tcArtAt (FIX #22) named as that fix's
  // residual. buildingAt above tests the click's GROUND point
  // against the footprint box, but the art rises straight up
  // the screen from that footprint (drawBarracks: width 13.5,
  // base +2.6; drawHouse: HOUSE_W 8.6, HOUSE_DY 2.0) — a click
  // on the roof converts to a ground point displaced
  // north-west of the centre (screen-up is the (-d, -d) world
  // direction), past the footprint edge on one or both axes:
  // the click named no unit and no building and the plain-
  // click handler fell through to its empty-ground deselect
  // (the old "Barracks roof click cleared" sightings; staged
  // per-pixel in play/bldgsel.test.mjs on the pristine FIX #22
  // build: five Barracks roof/tower pixels and four House
  // roof/chimney pixels, every one solid art — alpha 255,
  // solid 5x5 neighbourhood in the shipped sprite — and every
  // one deselecting). In DE the building is the large object:
  // clicking any visible part of it selects it. So the click
  // is decomposed against the building's centre in SCREEN
  // space — ix = dxw - dyw, iy = (dxw + dyw) / 2, the w2s
  // axes — and tested against the kind's art bands, stepped
  // UNDER the sprite's measured per-row alpha silhouette
  // (barracks.png 243x253, house.png 237x273: the rows are
  // solid, and each band's ix interval fits every sprite row
  // in its iy interval, so a claimed pixel is opaque art;
  // the silhouettes' diagonal notches and the blit rect's
  // transparent margins claim nothing). Only the two staged
  // kinds carry bands (House 0, Barracks 2); every other kind
  // keeps its ground-only reading, unstaged here. The bands'
  // bottom edges ride the draw contracts' base offsets
  // (House +2.0, Barracks +2.6); the body bands' lower corners
  // sit over the footprint diamond, where buildingAt has
  // already named the building — the fallback is reachable
  // only above/behind it. Selection-only by its call site
  // (the plain-click handler's building fallback, consulted
  // only where buildingAt named nothing and after every unit
  // pick has named nothing); buildingAt's other callers
  // (orders, repair, garrison) keep the ground-only test,
  // untouched.
  const BUILDING_ART_BANDS = {
    0: [ // House (drawHouse: 8.6 wide, base +2.0; silhouette
      // widens from the chimney [1.76, 2.34] at iy -7.62 to
      // [-3.86, 4.01] at iy -3.99)
      [-7.6, -7.0, 1.8, 2.3],
      [-7.0, -6.3, 0.7, 2.55],
      [-6.3, -5.7, -0.8, 2.9],
      [-5.7, -4.9, -2.0, 3.1],
      [-4.9, -4.2, -3.0, 3.6],
      [-4.2, 2.0, -3.6, 3.6],
    ],
    2: [ // Barracks (drawBarracks: 13.5 wide, base +2.6;
      // silhouette widens from the tower tip [2.81, 4.03] at
      // iy -11.01 to [-5.81, 5.75] at iy -6.12)
      [-11.0, -10.3, 2.9, 4.0],
      [-10.3, -9.2, 1.4, 4.3],
      [-9.2, -8.1, -0.6, 4.9],
      [-8.1, -7.4, -2.9, 5.5],
      [-7.4, -6.2, -4.2, 5.6],
      [-6.2, 2.6, -5.5, 5.5],
    ],
  };
  function buildingArtAt(wx, wy) {
    for (const b of buildingList()) {
      const bands = BUILDING_ART_BANDS[b.kind];
      if (!bands) continue;
      const dxw = wx - b.x;
      const dyw = wy - b.y;
      const ix = dxw - dyw;
      const iy = (dxw + dyw) / 2;
      for (const [top, bottom, lo, hi] of bands) {
        if (iy >= top && iy <= bottom && ix >= lo && ix <= hi) return b;
      }
    }
    return null;
  }

  // Town Center hit test: the TC whose footprint box (pos ± tcHalf()
  // on both axes) contains the point — deliberately more generous
  // than unitAt's pick radius, since the TC is a big building.
  function tcAt(wx, wy) {
    const kinds = sim.entity_kinds();
    const pos = sim.positions();
    for (let i = 0; i < kinds.length; i++) {
      if (kinds[i] !== KIND_TC) continue;
      if (Math.abs(pos[i * 2] - wx) <= tcHalf() &&
          Math.abs(pos[i * 2 + 1] - wy) <= tcHalf()) return i;
    }
    return null;
  }

  // Town Center ART hit test (FIX #22, bot-loop tcsel, run
  // #452): the selection fallback for a click on the TC's
  // drawn art ABOVE the ground plane. tcAt above tests the
  // click's GROUND point against the footprint box, but the
  // art rises straight up the screen from that footprint —
  // a click on the roof or a tower converts to a ground
  // point displaced north-west of the centre (screen-up is
  // the (-d, -d) world direction, the tree-canopy / Ram-body
  // family), up to ~11.5 wu out, past the ±8 footprint edge:
  // the click named no unit and no building and the plain-
  // click handler fell through to its empty-ground deselect
  // ("No selection" on a click squarely on the TC's roof,
  // live proof #452 — with or without an enemy under the
  // porch; the pixels that DO land inside the footprint
  // select the TC as always). In DE the building is the
  // large object: clicking any visible part of it selects
  // it. So the click is decomposed against the TC's centre
  // in SCREEN space — ix = screen-x offset, iy = screen-y
  // offset, both in camS units (the w2s projection's own
  // axes: ix = dxw - dyw, iy = (dxw + dyw) / 2) — and tested
  // against the art's content bands, read off drawTC's
  // sprite contract (width tcArtCells x CS x 1.12 = 17.92,
  // bottom anchored 4.4 above the sprite's bottom edge) and
  // the Base44 art's measured alpha content: the main body
  // spans ix in [-8.0, 8.0] for iy in [-5.9, 1.75], and the
  // narrower upperworks (roof block and tower tops) span
  // |ix| <= 4.5 for iy in [-11.5, 1.75]. Conservative by
  // construction, like UNIT_BODY_BOX: the transparent
  // margins of the blit rect claim nothing. Selection-only
  // by its call site (the plain-click handler's building
  // fallback, consulted only after every unit pick has
  // named nothing — a pixel that names a hidden foe through
  // FIX #20's creators still selects the foe, exactly as
  // before); tcAt's other callers (orders, repair, garrison)
  // keep the ground-only test, untouched.
  function tcArtAt(wx, wy) {
    const kinds = sim.entity_kinds();
    const pos = sim.positions();
    for (let i = 0; i < kinds.length; i++) {
      if (kinds[i] !== KIND_TC) continue;
      const dxw = wx - pos[i * 2];
      const dyw = wy - pos[i * 2 + 1];
      const ix = dxw - dyw;
      const iy = (dxw + dyw) / 2;
      if (iy < -11.5 || iy > 1.75) continue;
      if (Math.abs(ix) <= 8.0 && iy >= -5.9) return i;
      if (Math.abs(ix) <= 4.5) return i;
    }
    return null;
  }

  function nodeAt(wx, wy) {
    let best = null;
    let bestD2 = 4 * 4;
    for (const n of nodeList()) {
      if (n.amount <= 0) continue;
      const d2 = (n.x - wx) * (n.x - wx) + (n.y - wy) * (n.y - wy);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = n;
      }
    }
    return best;
  }

  // Canopy pick (bot-loop defect, 2026-10-29; live formals #86,
  // #87, #88): a tree's sprite is drawn TREE_H world units tall,
  // rising straight UP the screen from the trunk's ground point
  // (drawTreeImage), but a click is converted to world coordinates
  // on the ground plane — screen-up is the (-d, -d) direction in
  // world axes — so a click on the canopy lands up to ~TREE_H
  // units north-west of the trunk, far outside nodeAt's 4-unit
  // radius. The click silently became a ground move: the villager
  // walked to empty ground beside the forest and idled, and only
  // a second click on the trunk/base started the chopping. In DE,
  // clicking any visible part of a tree tasks the villager onto
  // it (the sheep pick above applies the same visible-body rule).
  // Decompose the click's offset from each tree's trunk: H is the
  // height up the sprite the click sits at, dx its screen-x offset
  // from the trunk's column. The click belongs to the tree when
  // 0 <= H <= TREE_H and |dx| <= CANOPY_HALF_W (the drawn canopy
  // half width, from drawTreeImage's own constants). Among
  // candidates the closest column wins, then the lowest height.
  // Only trees (kind 0), and only as a fallback when the plain
  // ground pick missed — ground clicks keep their old meaning
  // everywhere the canopy does not actually cover them.
  const CANOPY_HALF_W = TREE_H * 0.76 * TREE_WIDE / 2;
  function treeCanopyAt(wx, wy) {
    let best = null;
    let bestDx = Infinity;
    let bestH = Infinity;
    for (const n of nodeList()) {
      if (n.kind !== 0 || n.amount <= 0) continue;
      const dxw = wx - n.x;
      const dyw = wy - n.y;
      const h = -(dxw + dyw) / 2;
      const dx = dxw - dyw;
      if (h < 0 || h > TREE_H || Math.abs(dx) > CANOPY_HALF_W) continue;
      if (Math.abs(dx) < bestDx || (Math.abs(dx) === bestDx && h < bestH)) {
        bestDx = Math.abs(dx);
        bestH = h;
        best = n;
      }
    }
    return best;
  }

  // The smart order at a point, from the main view OR the minimap
  // (SEL-16): with the Town Center or a Barracks selected, a
  // right-click sets that building's rally point (SEL-13); with
  // units selected it is the context order below. `queued` is the
  // Shift form (SEL-12): the order lines up behind each unit's
  // current one instead of replacing it.
  function smartOrderAt(wx, wy, queued = false, fromCanvas = false) {
    // CMB-10/11: with order targeting armed, a right-click HERE
    // (the minimap — the canvas right-click disarms instead)
    // issues the armed order at this point.
    if (orderArm) {
      attemptOrderGround(wx, wy, queued);
      return;
    }
    if (selectedBuilding) {
      // M5: rally points belong to OUR buildings only — an enemy
      // building selected for information takes no orders at all;
      // the click falls through to the unit-order path (whose
      // selection is empty, so it just flashes the hint).
      const foe = selectedBuilding.owner === foeOwner();
      if (!foe && selectedBuilding.type === 'tc') {
        if (issue({ t: 'rally_tc', tc: selectedBuilding.id, x: wx, y: wy })) {
          playAudioCue('orderBuilding');
          clickMarkers.add('ground', wx, wy, performance.now());
        }
        return;
      }
      if (!foe && selectedBuilding.type === 'building' && [2, 6, 7, 23].includes(selectedBuilding.kind)) {
        if (issue({ t: 'rally_b', b: selectedBuilding.id, x: wx, y: wy })) {
          playAudioCue('orderBuilding');
          clickMarkers.add('ground', wx, wy, performance.now());
        }
        return;
      }
    }
    orderAt(wx, wy, queued, fromCanvas);
  }

  // Context order at a point (M3): an entity there (Gaia animal or
  // our own sheep) means Attack for everyone who can fight; a node
  // means Gather for villagers and Move for the rest; ground means
  // Move. Goes ONLY to the current selection (AoE2-style) — with an
  // empty selection the order does nothing but flash the hint.
  function orderAt(wx, wy, queued = false, fromCanvas = false) {
    const targets = selectedUnits();
    if (targets.length === 0) {
      // FIX #16 (bot-loop occorder20, run #446): this return
      // was the ONE order path invisible to ?occlog=1 — every
      // other right-click logs its pick and its issues, this
      // one logged nothing, so run #446's live capture (an
      // enemy Spearman draining the TC at full HP; the
      // diagnostic right-click with an own Militia believed
      // selected produced rclick alone, the selection clear
      // and the "Select a unit first." toast) could not be
      // discriminated from its own log: the pick layer, the
      // handler's early returns and this return all had to be
      // eliminated by hand (occorder20's harness proves this
      // return is the signature's unique producer — the
      // selectUnitFirst fallback fires only with no unit
      // selection, no info animal and no building selected).
      // Record the skip, with the selection state that caused
      // it, before flashing. Behaviour is unchanged: no
      // selection, no order — DE's reading, exactly as before.
      if (typeof occLog === 'function') occLog({
        ev: 'order-skip', wx, wy, fromCanvas, reason: 'empty-selection',
        selAnimal: selectedAnimal, selBuilding: selectedBuilding,
      });
      flash(selectedAnimal != null
        ? t('flash.notYourAnimal')
        : selectedBuilding != null
        ? (selectedBuilding.owner === foeOwner()
          ? t('flash.enemyOrders')
          : selectedBuilding.type === 'tc'
            ? t('flash.tcTrains')
            : t('flash.trainFromPanel'))
        : t('flash.selectUnitFirst'));
      return;
    }
    const st = entityState();
    // Group-move shape: with 2+ units ordered onto open ground, each
    // keeps its offset from the group's centroid (clamped to 6
    // units), so a group arrives in the shape it left in instead of
    // stacking onto one point. An offset that would land inside a
    // static wall falls back to the plain shared target.
    let moveDest = null;
    if (targets.length >= 2) {
      let cx = 0;
      let cy = 0;
      for (const id of targets) {
        cx += st.pos[id * 2];
        cy += st.pos[id * 2 + 1];
      }
      cx /= targets.length;
      cy /= targets.length;
      moveDest = (id) => {
        let dx = st.pos[id * 2] - cx;
        let dy = st.pos[id * 2 + 1] - cy;
        const len = Math.hypot(dx, dy);
        if (len > 6) {
          dx *= 6 / len;
          dy *= 6 / len;
        }
        const tx = wx + dx;
        const ty = wy + dy;
        const [ccx, ccy] = worldToCell(tx, ty);
        return OBST[ccy * GW + ccx] ? [wx, wy] : [tx, ty];
      };
    }
    let groundMoveSent = false;
    // MOV-07: with a formation chosen, a group ground move
    // names the SHARED destination and the formation on every
    // member's order — no per-unit offsets (the offsets are
    // the formation's own slots, which the sim assigns by
    // class layer at order time).
    const useFormation = formationApplies(formationChoice, targets.length);
    const sendMove = (id) => {
      if (useFormation) {
        const sent = issue({
          t: 'formation_move', e: id, x: wx, y: wy,
          f: formationChoice.tag(), q: queued || undefined,
        });
        if (sent) groundMoveSent = true;
        return sent;
      }
      const [mx, my] = moveDest ? moveDest(id) : [wx, wy];
      const sent = issue({ t: 'move', e: id, x: mx, y: my, q: queued || undefined });
      if (sent) groundMoveSent = true;
      return sent;
    };
    // The order acknowledgement's voice: the ordered group's
    // class answers — one voice per order, however many units it
    // names (generated sound set). A sheep-only group stays mute.
    const orderAck = (action) => {
      const cls = ackClassForKinds(targets.map((id) => st.kinds[id]));
      if (cls && cls !== 'animal') playAck(cls, action);
    };
    // The enemy Town Center (M5): entityAt skips Town Centers, so
    // it gets its own pick — an attack order for everyone who can
    // fight. Our own TC is never a target: clicks on it fall
    // through to the ordinary logic below.
    const tcT = tcAt(wx, wy);
    // M7: an order can only name what the player knows — the
    // enemy Town Center once its ground is explored (VIS-06).
    if (tcT != null && st.owners[tcT] === foeOwner()
        && cellExploredW(st.pos[tcT * 2], st.pos[tcT * 2 + 1])) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === KIND_SHEEP) continue;
        if (issue({ t: 'attack', e: id, tg: tcT, q: queued || undefined })) any = true;
      }
      if (any) { orderAck('attack'); return; }
    }
    // Named tgt, never t: t is the i18n function, and this local
    // used to shadow it for the whole function — every later
    // flash(t('flash.…')) then called the entity id (or null)
    // and threw AFTER the order had been issued.
    let tgt = entityAt(wx, wy, fromCanvas);
    const tgtPicked = tgt; // OCCLOG: the pick before the fog gate below
    // FIX #2b (bot-loop runs #417–#419): a target named through
    // the occluded outline is exempt from the fog gate below.
    // The outline record exists only because the draw pass
    // could outline the unit, which already required current
    // fog visibility (occlusion.js's fairness gate — the same
    // trust the left-click pick places in the record, with no
    // post-pick gate at all). Re-reading the cell here could
    // only null a target the player is literally looking at:
    // on the published build the right-click attack on a red
    // outline degraded to a ground move (the ordered unit
    // walked to the outline point and idled while the hidden
    // enemy kept draining the Town Center), 7+ live attempts.
    const tFromOutline = tgt != null && fromCanvas && occludedUnitAt(wx, wy) === tgt;
    // M7: a non-own unit is a target only while currently visible
    // — in explored memory or the black it cannot be clicked
    // (the click falls through to a ground move, as a miss does).
    if (tgt != null && !tFromOutline && st.owners[tgt] !== localOwner
        && !cellVisibleW(st.pos[tgt * 2], st.pos[tgt * 2 + 1])) tgt = null;
    // OCCLOG (occorder5): the pick resolution, recorded before
    // any branch consumes it — picked vs after-gate is the
    // discriminating pair for the occluded-outline defect: it
    // separates "the click never named the enemy" (pick stage)
    // from "named, then dropped" (gate stage) from "named and
    // kept, yet no attack was issued" (branch/issue stage,
    // whose verdicts the issue log records one by one).
    if (typeof occLog === 'function') occLog({
      ev: 'pick', wx, wy, fromCanvas, selection: targets.slice(),
      picked: tgtPicked, afterGate: tgt, tFromOutline,
      outline: fromCanvas ? occludedUnitAt(wx, wy) : null,
      outlineRect: fromCanvas ? occludedRectUnitAt(wx, wy) : null,
      records: lastOccludedOutlines.length,
      recordIds: lastOccludedOutlines.map((r) => (r ? r.id : null)),
      pickedKind: tgtPicked != null ? st.kinds[tgtPicked] : null,
      pickedOwner: tgtPicked != null ? st.owners[tgtPicked] : null,
      pickedFog: tgtPicked != null
        ? cellVisibleW(st.pos[tgtPicked * 2], st.pos[tgtPicked * 2 + 1]) : null,
    });
    // Relic pickup (Castle P5d, MNK-09): a right-click on a
    // relic with Monk(s) selected tasks every selected Monk to
    // pick it up — ahead of the generic Gaia-attack block below,
    // because a relic is a Gaia object NO unit may attack (the
    // sim refuses attack orders on it). The sim's
    // can_pickup_relic gates each monk (already carrying, or
    // the relic already carried, refuses there and the click
    // falls through to the ground move at the bottom).
    if (tgt != null && st.kinds[tgt] === KIND_RELIC
        && targets.some((id) => st.kinds[id] === 20)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 20) continue;
        if (issue({ t: 'pickup', e: id, tg: tgt })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    if (tgt != null && (st.owners[tgt] === 1 || st.owners[tgt] === foeOwner() || st.kinds[tgt] === KIND_SHEEP)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === KIND_SHEEP) continue; // sheep don't fight
        if (issue({ t: 'attack', e: id, tg: tgt, q: queued || undefined })) any = true;
      }
      if (any) { orderAck('attack'); return; }
      // Nobody could attack (e.g. only sheep selected): fall through
      // to a plain move toward the point.
    }
    // Garrison in a Ram (Castle P4a, GAR-10/SEL-11): a right-click
    // on an OWN Battering Ram with foot units selected loads them
    // into it — the mobile host takes the same gesture the
    // buildings take below. The sim's can_garrison_unit gates
    // every unit (kind, ownership, capacity); ineligible members
    // of the selection are simply refused and stay put.
    if (tgt != null && st.owners[tgt] === localOwner && st.kinds[tgt] === 17) {
      let any = false;
      for (const id of targets) {
        if (issue({ t: 'garrison_u', e: id, host: tgt })) any = true;
      }
      if (any) { orderAck('order'); flash(t('flash.garrisoned')); return; }
    }
    // Load a Transport Ship (Water W4, GAR-09/SEL-11): a
    // right-click on an OWN Transport Ship with land units
    // selected loads them onto it — the same gesture the Ram
    // takes above, on the cargo list that is not a garrison.
    // The sim's can_load_transport gates every unit (land
    // domain, ownership, capacity 5); ineligible members of
    // the selection are simply refused and stay put.
    if (tgt != null && st.owners[tgt] === localOwner && st.kinds[tgt] === 32) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === 32) continue; // a ship cannot board
        if (issue({ t: 'load_t', e: id, ship: tgt })) any = true;
      }
      if (any) { orderAck('order'); flash(t('flash.loaded')); return; }
    }
    // The reverse gesture: an own Transport Ship selected and
    // a right-click on an own land unit loads THAT unit.
    if (tgt != null && st.owners[tgt] === localOwner && targets.length === 1
        && st.kinds[targets[0]] === 32 && st.kinds[tgt] !== 32) {
      if (issue({ t: 'load_t', e: tgt, ship: targets[0] })) {
        orderAck('order'); flash(t('flash.loaded')); return;
      }
    }
    // Heal (Castle P5a, MNK-10): a right-click on an OWN wounded
    // unit with Monk(s) selected tasks every selected Monk to
    // heal it — the monk's whole right-click purpose, ahead of
    // the ground-move fall-through (a click on a healthy ally or
    // with no monk selected keeps the ordinary meaning). The
    // sim's can_heal gates each monk (siege targets and the Town
    // Center are refused there and fall through).
    if (tgt != null && st.owners[tgt] === localOwner
        && st.hp[tgt * 2] < st.hp[tgt * 2 + 1]
        && targets.some((id) => st.kinds[id] === 20)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 20) continue;
        if (issue({ t: 'heal', e: id, tg: tgt })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    // Convert (Castle P5b, MNK-03): a right-click on an ENEMY
    // unit with Monk(s) selected tasks every selected Monk to
    // convert it — the monk's other right-click purpose. The
    // sim's can_convert gates each monk (faith, MNK-08's list —
    // a Ram without Redemption is refused there and the click
    // falls through to the ordinary meanings).
    if (tgt != null && st.owners[tgt] !== localOwner && st.owners[tgt] !== 1
        && targets.some((id) => st.kinds[id] === 20)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 20) continue;
        if (issue({ t: 'convert', e: id, tg: tgt })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    const bT = buildingAt(wx, wy);
    // Trade tasking (Package D, TRD-05/07): a Trade Cart clicked
    // onto a foreign Market — ANY other player's completed
    // Market, the enemy's included: trade never consults
    // diplomacy, only ownership. Ahead of the attack order below
    // because the cart has no attack and this click is its whole
    // purpose; explored ground only, like every object order
    // (VIS-06). No queued form — the order replaces, like
    // AttackBuilding.
    if (bT && bT.kind === 12 && bT.complete && bT.owner !== localOwner
        && cellExploredW(bT.x, bT.y)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 16) continue;
        if (issue({ t: 'trade', e: id, b: bT.id })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    // Trade tasking on water (Water W5, TRD-05/07): a Trade Cog
    // clicked onto a foreign Dock — the Cart block's exact mirror
    // on the second depot kind (building kind 23). The Cog has
    // no attack either, so the click is its whole purpose; the
    // sim refuses the cross-kind pairings, so a Cart in the
    // selection simply issues nothing here.
    if (bT && bT.kind === 23 && bT.complete && bT.owner !== localOwner
        && cellExploredW(bT.x, bT.y)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 33) continue;
        if (issue({ t: 'trade', e: id, b: bT.id })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    // Convert a building (Castle P5c, MNK-04): a right-click on
    // an enemy building with Monk(s) selected tasks every
    // selected Monk to convert it (Redemption and adjacency are
    // the sim's call — can_convert_building gates each monk; a
    // refused monk simply issues nothing and the click falls
    // through to the attack meaning below for the rest).
    if (bT && bT.owner === foeOwner() && cellExploredW(bT.x, bT.y)
        && targets.some((id) => st.kinds[id] === 20)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 20) continue;
        if (issue({ t: 'convertb', e: id, b: bT.id })) any = true;
      }
      if (any) { orderAck('order'); return; }
    }
    // An enemy building (M5): attack it via the building order.
    // (No queued form in M5 — the order replaces, like a fresh
    // right-click should.)
    if (bT && bT.owner === foeOwner() && cellExploredW(bT.x, bT.y)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === KIND_SHEEP) continue;
        if (issue({ t: 'attackb', e: id, b: bT.id })) any = true;
      }
      if (any) { orderAck('attack'); return; }
    }
    // Deposit / retrieve a relic (Castle P5d, MNK-09): a
    // right-click on an OWN Monastery with Monk(s) selected — a
    // carrying monk deposits its relic (the ECO-16 trickle
    // starts); with no carrier in the selection and relics in
    // the store, an empty-handed monk retrieves the first one.
    // The sim gates both orders; a refused click falls through.
    if (bT && bT.owner === localOwner && bT.kind === 20
        && targets.some((id) => st.kinds[id] === 20)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] !== 20) continue;
        if (typeof sim.carrying_relic === 'function' && sim.carrying_relic(id) >= 0) {
          if (issue({ t: 'deposit', e: id, b: bT.id })) any = true;
        }
      }
      if (!any && typeof sim.monastery_relic_count === 'function'
          && sim.monastery_relic_count(bT.id) > 0) {
        const rid = firstGarrisonedRelic(bT.id);
        if (rid != null) {
          for (const id of targets) {
            if (st.kinds[id] !== 20) continue;
            if (issue({ t: 'pickup', e: id, tg: rid })) { any = true; break; }
          }
        }
      }
      if (any) { orderAck('order'); return; }
    }
    // Build-resume (SEL-11, 2026-10-22): an own foundation —
    // a building still under construction, Farms included —
    // takes every selected villager as a builder. The sim's
    // Build order resumes the standing foundation (never a
    // second charge, never a second building), and the click
    // may land on any of its cells.
    if (bT && bT.owner === localOwner && !bT.complete) {
      let any = false;
      for (const id of targets) {
        // Water W2b: an own Fish Trap foundation takes selected
        // FISHING SHIPS as its builders (the trap's builder is
        // the ship, never a villager); every other foundation
        // keeps the villager-only rule.
        if (st.kinds[id] !== 0 && !(bT.kind === 24 && st.kinds[id] === 23)) continue;
        // Command coordinates: `push_build` re-derives the cell
        // from the world point, so the click point is the order.
        if (issue({ t: 'build', k: bT.kind, e: id, x: wx, y: wy, q: queued || undefined })) any = true;
      }
      if (any) { playAck('villager', 'order'); return; }
    }
    // Repair (BLD-17): an own, complete, damaged building takes
    // every selected villager as a repairer. One exception: a
    // loaded villager clicking a drop-off building still drops
    // off first (the block below) — hauling home is the older,
    // load-bearing gesture, and the Repair button covers camps.
    if (bT && bT.owner === localOwner && bT.kind !== 1 && bT.complete
        && bT.hpFrac < 0.999) {
      const isDrop = bT.kind >= 3 && bT.kind <= 5;
      const anyLoaded = targets.some(
        (id) => st.kinds[id] === 0 && carryKind.has(id));
      if (!(isDrop && anyLoaded)) {
        let any = false;
        for (const id of targets) {
          if (st.kinds[id] !== 0) continue;
          if (issue({ t: 'repair', e: id, b: bT.id, q: queued || undefined })) any = true;
        }
        if (any) { playAck('villager', 'order'); return; }
      }
    }
    // FIX #5 (bot-loop occorder4, run #427): a click that
    // resolved to an ENEMY unit never falls through to the
    // garrison / drop-off / ground-move readings below. The
    // attack block above returns when any selected unit's
    // attack order is accepted; reaching this line with an
    // enemy still named means every attack was refused at
    // issue time — and reinterpreting the same click from its
    // raw ground point (which lies inside our own Town
    // Center's footprint whenever the enemy stands under its
    // roof) produced the two live failure shapes of run #427:
    // a foot unit GARRISONED into the very TC it was ordered
    // to defend ("Garrisoned."), and a mounted unit walked to
    // the click point and idled beside the attacker. The
    // click named an enemy: the only faithful outcomes are
    // the attack or no order at all (the selection keeps its
    // current orders). The branches above this guard that
    // legitimately reuse an enemy-named click — a Monk's
    // convert, the relic pickup, the building readings (they
    // name a bT target, never this unit target) — have
    // already run.
    if (tgt != null && st.owners[tgt] === foeOwner()) {
      if (typeof occLog === 'function') occLog({ ev: 'enemy-guard', tgt });
      return;
    }
    // Garrison (Castle P3b, GAR-01/SEL-11): a right-click on an
    // OWN garrisonable building — the Town Center, a tower, the
    // Castle — with eligible units selected is a garrison order:
    // they walk there and enter on arrival. One exception rides
    // the older gesture: a LOADED villager clicking the Town
    // Center still drops off first (the block below), so loaded
    // villagers are skipped here and fall through to it.
    // FIX #15 (bot-loop occorder18, run #445): the TC branch is
    // gated on what the pick resolved to, not only on where the
    // point lies. In the capture the click resolved to an OWN
    // unit standing in the footprint (picked:72) and this
    // branch — testing tcT alone — swallowed it as a garrison
    // of the selected Militia (e:73). In the DE, garrison is
    // ordered by right-clicking the building itself; a click
    // that names a unit is an order on that unit. entityAt
    // skips Town Centers, so a click on the TC itself names no
    // unit (tgt null) — the gate admits exactly that case, and
    // the TC entity itself, and lets every unit-named click
    // fall through to the ordinary readings below. FIX #5's
    // enemy guard above covers the foe-named case; this gate
    // covers every other unit, ours included. The branches
    // above that legitimately reuse an own-unit click (Ram
    // garrison, Transport load, Monk heal) have already run.
    // FIX #24 (bot-loop kingpick, run #474): the gate gains
    // the selection-member disjunct. Run #474's clean capture
    // (Regicide, no enemy anywhere near): the selected King
    // (entity 53) right-clicked on his own TC's footprint
    // resolved through his own occlusion outline to HIMSELF
    // (pick {picked:53, afterGate:53, tFromOutline:true,
    // recordIds:[53,2,1,3]} — the TC, an occluder, never
    // holds a pick record) and this gate vetoed the garrison:
    // the click degraded to {t:'move', e:53} and the King
    // stood outside. The King SPAWNS inside the footprint
    // (the sim's KING_SPAWN_OFFSET (-5,-5) from the TC
    // centre, behind its art), so nearly every footprint
    // click near his corner names him. FIX #15's reading
    // governs an OTHER-unit click (run #445: picked 72,
    // selected 73 — a second unit exists to interact with);
    // a pick naming a member of the very selection receiving
    // the order carries no such reading — there is no other
    // unit — so the building reading of the point applies,
    // exactly as in DE: right-clicking your Town Center with
    // units selected garrisons them, even when the click
    // pixel lands on one of the selected units standing
    // inside it. An enemy is never in targets, so FIX #5's
    // guard and the #473 enemy reading are untouched; the
    // FIX #16 building gate and FIX #17 drop-off gate keep
    // their shape (the same self-pick shape there is a
    // recorded residual, not this capture).
    if (tcT != null && st.owners[tcT] === localOwner && (tgt == null || tgt === tcT || targets.includes(tgt))) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === 0 && carryKind.has(id)) continue;
        if (issue({ t: 'garrison_tc', e: id, tc: tcT })) any = true;
      }
      if (any) { orderAck('order'); flash(t('flash.garrisoned')); return; }
    }
    // FIX #16 (bot-loop occorder19): the building branch takes
    // the same pick gate as FIX #15's TC branch above. It
    // tested bT alone — the click POINT inside the footprint —
    // so a click that resolved to an OWN unit standing inside
    // a tower / Castle footprint was swallowed as a garrison
    // of the whole selection, exactly run #445's shape one
    // building kind over. entityAt never names a placed
    // building (towers, the Castle and the camps are not
    // entities), so a click on the building itself is exactly
    // the tgt == null case — FIX #15's second disjunct
    // (tgt === tcT) exists only because the Town Center IS an
    // entity and has no analogue here. A unit-named click
    // falls through to the ordinary readings below.
    if (bT && bT.owner === localOwner && bT.complete
        && (bT.kind === 10 || bT.kind === 25 || bT.kind === 26 || bT.kind === 15) && tgt == null) {
      let any = false;
      for (const id of targets) {
        if (issue({ t: 'garrison_b', e: id, b: bT.id })) any = true;
      }
      if (any) { orderAck('order'); flash(t('flash.garrisoned')); return; }
    }
    // Force drop-off (M6, ECO-07): the click lands on OUR Town
    // Center or one of our camps — every selected villager the
    // carry heuristic sees loaded hauls its load in now, then
    // returns to its work on its own. The heuristic is the client's
    // carry view; the sim re-validates each order itself.
    // FIX #17 (bot-loop occorder19): the same pick gate as
    // FIX #15/#16 — ownDrop tested the click POINT alone, so a
    // loaded villager right-clicking an OWN unit inside the
    // Town Center footprint dropped off instead of moving to
    // the named unit (for the TC this is the fall-through
    // FIX #15 left behind: its gate stops the garrison, then
    // this branch re-read the same point); the camp disjunct
    // has the identical shape. Drop-off is ordered by clicking
    // the building itself — no unit named, or the TC entity —
    // and a unit-named click falls through to the ground move.
    const ownDrop = (tcT != null && st.owners[tcT] === localOwner)
      || (bT && bT.owner === localOwner && bT.kind >= 3 && bT.kind <= 5);
    if (ownDrop && (tgt == null || tgt === tcT)) {
      let any = false;
      for (const id of targets) {
        if (st.kinds[id] === 0 && carryKind.has(id) && issue({ t: 'force_dep', e: id })) any = true;
      }
      if (any) { playAck('villager', 'order'); return; }
    }
    let n = nodeAt(wx, wy);
    // Canopy fallback (see treeCanopyAt): a main-canvas click on
    // a tree's drawn canopy names that tree, exactly as a trunk
    // click does. Canvas only — the minimap draws no tall sprites,
    // so its pick stays the plain ground pick (SEL-16).
    if (!n && fromCanvas) n = treeCanopyAt(wx, wy);
    // M7: a node on unexplored ground cannot be ordered — the
    // click is a ground move instead.
    if (n && !cellExploredW(n.x, n.y)) n = null;
    let any = false;
    for (const id of targets) {
      // Gather pairing (the sim's can_gather_pair, ECO-15): a
      // villager works any node; a Fishing Ship (kind 23) works
      // fish spots only (node kinds 7/8). Before this branch the
      // ship fell through to a plain Move — its panel promised
      // "right-click a fish spot to gather" but the click never
      // fished (bot-loop proof, 2026-11-05). Water W2b: the
      // ship also works Fish Trap nodes (kind 9) — its own
      // owner's only; the sim's gate refuses a foreign trap.
      const gathersHere = n && (st.kinds[id] === 0
        || (st.kinds[id] === 23 && (n.kind === 7 || n.kind === 8 || n.kind === 9)));
      if (gathersHere) {
        if (issue({ t: 'gather', e: id, n: n.id, q: queued || undefined })) any = true;
      } else if (sendMove(id)) {
        any = true;
      }
    }
    if (any) orderAck('order');
    // INF-09 click marker: the click named a NODE (an object) —
    // no ground marker, exactly as in DE. A pure ground move
    // (nobody was sent to an object) gets the marker at the
    // clicked point. Object orders above (attack / repair /
    // drop-off) returned earlier and never reach this line.
    if (!n && groundMoveSent) {
      clickMarkers.add('ground', wx, wy, performance.now());
    }
  }

  // Repair targeting (BLD-17): the armed click picks the building;
  // every selected villager is ordered onto it. An invalid pick
  // flashes and STAYS armed, exactly like a rejected placement.
  function attemptRepair(wx, wy, queued = false) {
    const b = buildingAt(wx, wy);
    if (!b) {
      // Package J (BLD-07's TC slice): the Town Center is an
      // ENTITY, not a placed building — the armed repair click
      // names it through its own hit test and its own order.
      const tc = tcAt(wx, wy);
      const st0 = entityState();
      if (tc != null && st0.hp[tc * 2] >= 1) {
        attemptRepairTc(tc, queued);
        return;
      }
      flash(t('flash.repairArmOwn'));
      return;
    }
    if (b.owner !== localOwner) {
      flash(t('flash.repairOwnOnly'));
      return;
    }
    if (b.kind === 1) {
      flash(t('flash.repairFarms'));
      return;
    }
    if (!b.complete) {
      flash(t('flash.repairConstruction'));
      return;
    }
    if (b.hpFrac >= 0.999) {
      flash(t('flash.repairUndamaged'));
      return;
    }
    const st = entityState();
    let any = false;
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== 0) continue;
      if (issue({ t: 'repair', e: id, b: b.id, q: queued || undefined })) any = true;
    }
    if (!any) {
      repairArm = false;
      flash(t('flash.repairSelectVil'));
      return;
    }
    if (!queued) repairArm = false;
    playAck('villager', 'order');
  }

  // Town Center repair targeting (Package J, BLD-07): the armed
  // click picked OUR Town Center (an entity — see attemptRepair);
  // every selected villager is ordered onto it through the
  // repair_tc order. The invalid-pick discipline is the building
  // form's own: an enemy's Town Center and an undamaged one flash
  // and stay armed.
  function attemptRepairTc(tc, queued = false) {
    const st = entityState();
    if (st.owners[tc] !== localOwner) {
      flash(t('flash.repairOwnOnly'));
      return;
    }
    if (st.hp[tc * 2] >= st.hp[tc * 2 + 1]) {
      flash(t('flash.repairUndamaged'));
      return;
    }
    let any = false;
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== 0) continue;
      if (issue({ t: 'repair_tc', e: id, tc, q: queued || undefined })) any = true;
    }
    if (!any) {
      repairArm = false;
      flash(t('flash.repairSelectVil'));
      return;
    }
    if (!queued) repairArm = false;
    playAck('villager', 'order');
  }

  // Heal targeting (Castle P5a, MNK-10): the armed click names
  // the patient — one of our own wounded units. Every selected
  // Monk takes the order (the sim re-validates each: kind,
  // ownership, the siege/building exclusions). No queued form —
  // the Heal order replaces, like Trade. The mirror flashes are
  // courtesies; the sim's can_heal is the authority.
  function attemptHeal(wx, wy) {
    const tg = entityAt(wx, wy, true); // a canvas targeting click (FIX #2 screen pick applies)
    if (tg == null) {
      flash(t('flash.healArmUnit'));
      return;
    }
    const st = entityState();
    if (st.owners[tg] !== localOwner) {
      flash(t('flash.healOwnOnly'));
      return;
    }
    if (st.hp[tg * 2] >= st.hp[tg * 2 + 1]) {
      flash(t('flash.healFull'));
      return;
    }
    let any = false;
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== 20) continue;
      if (issue({ t: 'heal', e: id, tg })) any = true;
    }
    if (!any) {
      healArm = false;
      flash(t('flash.healSelectMonk'));
      return;
    }
    healArm = false;
    playAudioCue('click');
  }

  // Convert targeting (Castle P5b, MNK-03): the armed click
  // names the victim — an enemy unit. Every selected Monk takes
  // the order (the sim re-validates each: full faith, MNK-08's
  // eligibility list). No queued form — the Convert order
  // replaces, like Heal. The mirror flashes are courtesies; the
  // sim's can_convert_target / can_convert are the authority.
  function attemptConvert(wx, wy) {
    const tg = entityAt(wx, wy, true); // a canvas targeting click (FIX #2 screen pick applies)
    if (tg == null) {
      // Castle P5c (MNK-04): the armed click may name an enemy
      // BUILDING instead — every selected Monk takes the
      // building convert order (the sim re-validates each).
      const bT = buildingAt(wx, wy);
      if (bT && bT.owner === foeOwner()) {
        const st0 = entityState();
        let any = false;
        for (const id of selectedUnits()) {
          if (st0.kinds[id] !== 20) continue;
          if (issue({ t: 'convertb', e: id, b: bT.id })) any = true;
        }
        if (any) {
          convertArm = false;
          playAudioCue('click');
          return;
        }
      }
      flash(t('flash.convertArmBuilding'));
      return;
    }
    const st = entityState();
    if (st.owners[tg] === localOwner || st.owners[tg] === 1) {
      flash(t('flash.convertEnemyOnly'));
      return;
    }
    let any = false;
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== 20) continue;
      if (issue({ t: 'convert', e: id, tg })) any = true;
    }
    if (!any) {
      convertArm = false;
      flash(t('flash.convertRefused'));
      return;
    }
    convertArm = false;
    playAudioCue('click');
  }

  // Attack-move / patrol targeting (CMB-10/11): the armed click
  // names the destination for every selected military unit. Group
  // destinations keep the orderAt group-move shape (each unit's
  // offset from the centroid, clamped, with the shared point as
  // the obstacle fallback). A successful order drops the ground
  // click marker (INF-09a: a ground order) and disarms — Shift
  // keeps the arm, like repair targeting, so a patrol's legs can
  // be chained click by click (each later patrol order appends a
  // leg in the sim).
  function attemptOrderGround(wx, wy, queued = false) {
    const kind = orderArm;
    if (!kind) return;
    const st = entityState();
    // CMB-16 (Castle P4b): attack ground belongs to the Mangonel
    // alone — every selected Mangonel bombards the SAME point
    // (no group offsets: the order names a point of earth, and
    // DE's grouped attack-ground converges on it).
    const targets = kind === 'attackground'
      ? selectedUnits().filter((id) => st.kinds[id] === 18 && st.owners[id] === localOwner)
      : selectedUnits().filter((id) => [2, 3, 4, 8, 9, 10].includes(st.kinds[id]));
    if (!targets.length) {
      orderArm = null;
      flash(t(kind === 'attackground' ? 'flash.orderSelectMangonel' : 'flash.orderSelectMil'));
      renderCommands();
      return;
    }
    let moveDest = null;
    if (targets.length >= 2 && kind !== 'attackground') {
      let cx = 0;
      let cy = 0;
      for (const id of targets) {
        cx += st.pos[id * 2];
        cy += st.pos[id * 2 + 1];
      }
      cx /= targets.length;
      cy /= targets.length;
      moveDest = (id) => {
        let dx = st.pos[id * 2] - cx;
        let dy = st.pos[id * 2 + 1] - cy;
        const len = Math.hypot(dx, dy);
        if (len > 6) {
          dx *= 6 / len;
          dy *= 6 / len;
        }
        const tx = wx + dx;
        const ty = wy + dy;
        const [ccx, ccy] = worldToCell(tx, ty);
        return OBST[ccy * GW + ccx] ? [wx, wy] : [tx, ty];
      };
    }
    let any = false;
    for (const id of targets) {
      const [mx, my] = moveDest ? moveDest(id) : [wx, wy];
      if (issue({ t: kind, e: id, x: mx, y: my, q: queued || undefined })) any = true;
    }
    if (any) {
      clickMarkers.add('ground', wx, wy, performance.now());
      const cls = ackClassForKinds(targets.map((id) => st.kinds[id]));
      if (cls) playAck(cls, kind === 'patrol' ? 'order' : 'attack');
    }
    if (!queued) orderArm = null;
    renderCommands();
  }

  function attemptPlace(wx, wy, queued = false) {
    // The builder is the selected VILLAGER nearest the placement
    // point: with a group selected, the closest pair of hands does
    // the work (the sim's Build command names a single builder, and
    // only villagers build). Water W2b (ECO-15): the Fish Trap is
    // the one exception — its builder is the nearest selected
    // FISHING SHIP (entity kind 23), the game's first non-villager
    // builder.
    const wantKind = placement.kind === 24 ? 23 : 0;
    const st = entityState();
    const pos = st.pos;
    let builder = null;
    let bestD2 = Infinity;
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== wantKind) continue;
      const d2 = (pos[id * 2] - wx) ** 2 + (pos[id * 2 + 1] - wy) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        builder = id;
      }
    }
    if (builder == null) {
      const wasTrap = placement.kind === 24;
      placement = null;
      flash(t(wasTrap ? 'flash.buildSelectShip' : 'flash.buildSelectVil'));
      return;
    }
    const [cx, cy] = worldToCell(wx, wy);
    // Send a point strictly inside the anchor cell; the sim anchors
    // the footprint at the cell containing the point.
    const px = -HALF + cx * CS + 0.01;
    const py = -HALF + cy * CS + 0.01;
    // Queued (Shift) placement: the build lines up behind the
    // builder's current order and placement mode STAYS armed, so a
    // row of buildings can be queued with repeated Shift+clicks.
    // (The queued form validates at execution — see Sim::can_queue —
    // so its acceptance here only proves the builder can build.)
    const ok = issue({
      t: 'build', e: builder, k: placement.kind, x: px, y: py,
      q: queued || undefined,
    });
    if (ok) {
      if (!queued) placement = null;
      playAudioCue('buildingPlaced'); // the wood knock
    } else {
      flash(t('flash.cannotBuildThere', { name: BUILD_NAME[placement.kind] }));
      playSfx('ui.error'); // the refusal buzz (generated set)
    }
  }

  // BLD-13/BLD-20: commit a dragged wall line (palisade or
  // stone). A single semantic command per villager carries both
  // endpoints (as cell-center world points); the sim expands the
  // line with the same straight-line raster the ghost previewed, then
  // validates and charges each segment itself — invalid or
  // unaffordable cells are skipped (a gap, never a partial
  // charge) and the foundations stand at once. DE tasks EVERY
  // selected villager to the line, so the command goes to all
  // selected villagers (nearest the line's start first); the sim
  // distributes them along the line — each takes the first
  // segment nobody is building yet — and a lone villager walks
  // the whole line raising segment after segment.
  function attemptPlaceWallLine(ax, ay, bx, by) {
    const kind = placement.kind;
    const st = entityState();
    const pos = st.pos;
    const wx = -HALF + (ax + 0.5) * CS;
    const wy = -HALF + (ay + 0.5) * CS;
    const builders = [];
    for (const id of selectedUnits()) {
      if (st.kinds[id] !== 0) continue;
      const d2 = (pos[id * 2] - wx) ** 2 + (pos[id * 2 + 1] - wy) ** 2;
      builders.push({ id, d2 });
    }
    if (builders.length === 0) {
      placement = null;
      flash(t('flash.buildSelectVil'));
      return;
    }
    builders.sort((p, q) => p.d2 - q.d2);
    let any = false;
    for (const b of builders) {
      const ok = issue({
        t: 'buildline', e: b.id, k: kind, x0: wx, y0: wy,
        x1: -HALF + (bx + 0.5) * CS, y1: -HALF + (by + 0.5) * CS,
      });
      any = any || ok;
    }
    if (any) {
      placement = null;
      playAudioCue('buildingPlaced');
    } else {
      flash(t('flash.cannotBuildThere', { name: BUILD_NAME[kind] }));
      playSfx('ui.error'); // the refusal buzz (generated set)
    }
  }

  canvas.addEventListener('mousemove', (ev) => {
    mouseWorld = eventWorld(ev);
  });
  // M13 edge scrolling reads the pointer's viewport position
  // from the window: it counts at the screen edges over ANY
  // element — canvas, top bar, bottom bar — because the bars
  // float over the canvas and would otherwise swallow their
  // edge bands (the top bar did exactly that to the top edge).
  // Overlays still rest the pan via applyEdgeScroll's own gates.
  addEventListener('mousemove', (e) => {
    // Under pointer lock the point IS the virtual cursor (the
    // router advanced it in the capture phase, before this).
    mouseClientPt = pointerLocked
      ? { x: virtualCursor.x, y: virtualCursor.y }
      : { x: e.clientX, y: e.clientY };
    // Bot-loop fix (2026-11-11): mouseWorld must ALSO track at the
    // window level, not only on canvas mousemove. The placement
    // ghost (incl. the wall line's segment/cost label) renders from
    // mouseWorld, but the top/bottom bars float over the canvas and
    // swallow mousemove for their bands — a wall drag ending over a
    // bar froze the ghost at the bar's edge while the release
    // (window mouseup, eventWorld of the release event itself)
    // committed the full endpoint: live-directed readings showed
    // the preview at "3 segments · 9 wood" in the last instant and
    // 5 foundations / 15 wood placed on release. 'mousemove' is
    // never stopped by the pointer-lock router, so this handler
    // sees every move the release can see.
    mouseWorld = eventWorld(e);
  });
  // Window blur keeps the old null: focus is gone, and the next
  // mousemove re-seeds the point on return. Mouseleave clamps
  // instead (dropMouseClientPt above): the window stays focused
  // while the cursor slips out, and edge-pan must keep running.
  document.addEventListener('mouseleave', dropMouseClientPt);
  addEventListener('blur', () => {
    mouseClientPt = null;
  });

  // ---- AoE2-style selection (left button) ----
  // Click a unit: select only it. Click empty ground: deselect.
  // Drag: selection box — every own unit whose ground point falls
  // inside joins the selection. Shift+click toggles one unit;
  // shift+drag ADDS the boxed units. Double-click a unit: select all
  // units of the same kind visible on screen. Left-click NEVER issues
  // an order — orders are the right button's job (or the build menu).
  canvas.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const [sx, sy] = eventScreen(ev);
    lDrag = { x0: sx, y0: sy, x1: sx, y1: sy, moved: false };
    // BLD-13/BLD-20: with wall placement armed, the press cell
    // anchors the wall line; the release cell ends it. Walldrag
    // fix: a pending click anchor (wallAnchorPending) is NOT
    // overwritten — this press is its commit click (or a drag
    // whose release cell ends the anchored line).
    if (placement && isWallKind(placement.kind)) {
      if (!wallAnchorPending) wallAnchor = worldToCell(...eventWorld(ev));
    } else {
      wallAnchor = null;
      wallAnchorPending = false;
    }
  });
  window.addEventListener('mousemove', (ev) => {
    if (!lDrag) return;
    const [sx, sy] = eventScreen(ev);
    lDrag.x1 = sx;
    lDrag.y1 = sy;
    if (Math.abs(sx - lDrag.x0) + Math.abs(sy - lDrag.y0) > 6) lDrag.moved = true;
  });
  window.addEventListener('mouseup', (ev) => {
    if (ev.button !== 0 || !lDrag) return;
    const d = lDrag;
    lDrag = null;
    const [wx, wy] = eventWorld(ev);
    // The release point IS the cursor's world point: keep the
    // ghost's source in sync with it, so what the last rendered
    // preview showed and what this release commits can never be
    // two different endpoints (see the window-mousemove note).
    mouseWorld = [wx, wy];
    // Teams T3b (INF-04): with a flare armed, a plain click on
    // the world places the flare instead of selecting.
    if (flareArm) {
      setFlareArm(false);
      if (!d.moved) sendFlare(wx, wy);
      return;
    }
    if (placement) {
      if (isWallKind(placement.kind)) {
        // BLD-13/BLD-20 + walldrag fix (2026-11-21): a wall
        // release commits the line from the anchor cell to the
        // release cell. The drag classification reads the
        // release event itself, not only `d.moved` — that flag
        // is set by the intermediate mousemove handler, so a
        // drag whose moves were coalesced, dropped or never
        // delivered (fast flick, automation press/release)
        // used to collapse into a single segment at the
        // release cell. A plain click with no pending anchor
        // ANCHORS the line and keeps placement armed; the
        // next plain click (or a drag release) commits it.
        const [ex, ey] = worldToCell(wx, wy);
        const [rsx, rsy] = eventScreen(ev);
        const releaseMoved = d.moved
          || Math.abs(rsx - d.x0) + Math.abs(rsy - d.y0) > 6;
        if ((releaseMoved || wallAnchorPending) && wallAnchor) {
          attemptPlaceWallLine(wallAnchor[0], wallAnchor[1], ex, ey);
          wallAnchorPending = false;
        } else {
          wallAnchor = [ex, ey];
          wallAnchorPending = true;
          playAudioCue('click');
        }
      } else if (!d.moved) {
        attemptPlace(wx, wy, ev.shiftKey); // a placement click, not a drag
      }
      if (!wallAnchorPending) wallAnchor = null;
      return;
    }
    if (repairArm) {
      if (!d.moved) attemptRepair(wx, wy, ev.shiftKey); // a targeting click, not a drag
      return;
    }
    if (healArm) {
      if (!d.moved) attemptHeal(wx, wy); // a targeting click, not a drag
      return;
    }
    if (convertArm) {
      if (!d.moved) attemptConvert(wx, wy); // a targeting click, not a drag
      return;
    }
    if (orderArm) {
      if (!d.moved) attemptOrderGround(wx, wy, ev.shiftKey); // a targeting click, not a drag
      return;
    }
    if (d.moved) {
      // Selection box (screen space): ground point inside the rect.
      const x0 = Math.min(d.x0, d.x1);
      const x1 = Math.max(d.x0, d.x1);
      const y0 = Math.min(d.y0, d.y1);
      const y1 = Math.max(d.y0, d.y1);
      const pos = sim.positions();
      const boxed = [];
      for (const id of ownUnitIds()) {
        const [sx, sy] = worldToScreen(pos[id * 2], pos[id * 2 + 1]);
        if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) boxed.push(id);
      }
      if (ev.shiftKey) {
        const next = new Set(selection);
        for (const id of boxed) next.add(id);
        selectUnits(next);
      } else {
        if (!boxed.length) occDeselect('empty-ground'); // FIX #18 (occorder21): a box over empty ground
        selectUnits(new Set(boxed));
      }
      if (boxed.length) playSelectAck();
      return;
    }
    // Plain click.
    // FIX #4 (selection parity): the candidate comes from
    // selectionAt — the occluded-outline and sprite-body picks
    // run with the right-click discipline (entityAt), so a
    // click on an enemy's outline or body names the enemy even
    // when our own unit stands on the same tile, and any unit
    // can be selected by its visible body. Our own unit is a
    // real selection; anyone else's is an information selection
    // through the animal path's machinery (selectAnimal).
    // FIX #21 (bot-loop selpick): the one selpick line for
    // this click — the resolved candidate and the stage that
    // resolved it (selectionAt's substage, read from
    // selectionAt.lastStage, or one of this handler's own
    // fallback stages below, or 'none' for the null case).
    // Emitted at each terminal point of the plain-click path,
    // before the branch consumes the candidate — exactly once
    // per plain click, in the `pick` line's style.
    // Instrumentation only: occLog is inert without
    // ?occlog=1, and nothing here touches selection state.
    const logSelPick = (picked, stage, kind, owner) => {
      if (typeof occLog !== 'function') return;
      let k = kind;
      let o = owner;
      if (k === undefined) {
        const pst = entityState();
        k = picked != null ? (pst.kinds[picked] ?? null) : null;
        o = picked != null ? (pst.owners[picked] ?? null) : null;
      }
      occLog({
        ev: 'selpick', wx, wy, shift: ev.shiftKey, picked, stage,
        pickedKind: k, pickedOwner: o,
      });
    };
    const v = selectionAt(wx, wy);
    if (v != null && isOwnUnit(entityState(), v)) {
      logSelPick(v, selectionAt.lastStage);
      if (ev.shiftKey) {
        const next = new Set(selection);
        if (next.has(v)) next.delete(v);
        else next.add(v);
        selectUnits(next);
      } else {
        selectUnits(new Set([v]));
      }
      playSelectAck();
    } else if (!ev.shiftKey) {
      if (v != null) {
        logSelPick(v, selectionAt.lastStage);
        selectAnimal(v);
        return;
      }
      // FIX #2: a click on an occluded unit's painted outline
      // names the unit, ahead of the building it hides behind
      // (see occludedUnitAt) — our own unit becomes a real
      // selection; anyone else's is an information selection
      // through the animal path's machinery (selectAnimal).
      // (selectionAt above already consulted the outline; this
      // stays as the fallback if the picks ever diverge.)
      const occ = occludedUnitAt(wx, wy);
      if (occ != null) {
        logSelPick(occ, 'outline-fallback');
        if (isOwnUnit(entityState(), occ)) {
          selectUnits(new Set([occ]));
          playSelectAck();
        } else {
          selectAnimal(occ);
        }
        return;
      }
      // No unit hit: an animal that is not ours selects for
      // information (see animalAt); the Town Center and placed
      // buildings are selections of their own (kept OUT of the
      // unit Set); empty ground clears both selections. M5: the
      // enemy's TC and buildings select too — for information
      // only (their owner rides along in the descriptor; the
      // panels gate on it).
      const a = animalAt(wx, wy);
      if (a != null) {
        logSelPick(a, 'animal');
        selectAnimal(a);
        return;
      }
      const tc = tcAt(wx, wy);
      // FIX #22 (bot-loop tcsel, run #452): the art fallback —
      // a click on the TC's drawn art above the ground plane
      // converts to a ground point outside the footprint box
      // tcAt tests, so the roof/tower pixels fell through to
      // the empty-ground deselect below. Consult tcArtAt only
      // where tcAt named nothing (every ground click keeps
      // its old reading), and only here, after every unit
      // pick above has named nothing — a pixel that names a
      // hidden foe through FIX #20's creators never reaches
      // this fallback and still selects the foe.
      const tcArt = tc === null ? tcArtAt(wx, wy) : null;
      const tcPick = tc !== null ? tc : tcArt;
      const st = entityState();
      // M7: information selection obeys fog too — an enemy Town
      // Center or building selects only once its ground is
      // explored; in the black the click is plain empty ground.
      if (tcPick != null && (st.owners[tcPick] === localOwner
          || cellExploredW(st.pos[tcPick * 2], st.pos[tcPick * 2 + 1]))) {
        logSelPick(tcPick, tc !== null ? 'tc' : 'tc-art');
        selectBuilding({ type: 'tc', id: tcPick, owner: st.owners[tcPick] });
        playSelectAck();
      } else {
        // FIX #23 (bot-loop bldgsel, 2026-11-21): the art
        // fallback — a click on a placed building's drawn art
        // above the ground plane converts to a ground point
        // outside the footprint box buildingAt tests, so the
        // roof pixels fell through to the empty-ground deselect
        // below. Consult buildingArtAt only where buildingAt
        // named nothing (every ground click keeps its old
        // reading), and only here, after every unit pick above
        // and the TC readings have named nothing; the fog gate
        // below applies to the art pick unchanged.
        const bGround = buildingAt(wx, wy);
        const b = bGround !== null ? bGround : buildingArtAt(wx, wy);
        if (b && (b.owner !== foeOwner() || cellExploredW(b.x, b.y))) {
          logSelPick(b.id, bGround !== null ? 'building' : 'building-art', b.kind, b.owner);
          selectBuilding({ type: 'building', id: b.id, kind: b.kind, owner: b.owner });
          playSelectAck();
        } else {
          logSelPick(null, 'none');
          occDeselect('empty-ground'); // FIX #18 (occorder21)
          selectUnits(new Set());
        }
      }
    } else {
      // Shift held and selectionAt named nobody of ours (a
      // non-own candidate, or nothing): the handler changes
      // no selection — the click still gets its selpick line.
      logSelPick(v, v != null ? selectionAt.lastStage : 'none');
    }
  });
  canvas.addEventListener('dblclick', (ev) => {
    const [wx, wy] = eventWorld(ev);
    const v = unitAt(wx, wy);
    if (v == null) return;
    const kinds = sim.entity_kinds();
    const kind = kinds[v];
    const pos = sim.positions();
    const same = [];
    for (const id of ownUnitIds()) {
      if (kinds[id] !== kind) continue;
      const [sx, sy] = worldToScreen(pos[id * 2], pos[id * 2 + 1]);
      if (sx >= 0 && sx <= canvas.width && sy >= 0 && sy <= canvas.height) same.push(id);
    }
    if (ev.shiftKey) {
      const next = new Set(selection);
      for (const id of same) next.add(id);
      selectUnits(next);
    } else {
      selectUnits(new Set(same));
    }
    if (same.length) playSelectAck();
  });

  // Zoom toward the cursor with the mouse wheel.
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    const p = evClient(ev);
    const mx = (p.x - r.left) * (canvas.width / r.width);
    const my = (p.y - r.top) * (canvas.height / r.height);
    const ns = Math.min(S_MAX, Math.max(S_MIN, camS * Math.exp(-ev.deltaY * 0.0012)));
    camOx = mx - (mx - camOx) * (ns / camS);
    camOy = my - (my - camOy) * (ns / camS);
    camS = ns;
  }, { passive: false });

  // Pinch zoom (touch, Claudio 2026-10-17): two fingers on the
  // canvas zoom the CAMERA toward the pinch midpoint — fast, direct
  // ratio — while the page itself never zooms (touch-action:none on
  // the canvas, viewport maximum-scale, and the preventDefaults
  // here; iOS Safari also gets the gesturestart block below).
  let pinchD = 0;
  const pinchDist = (e) => Math.hypot(
    e.touches[0].clientX - e.touches[1].clientX,
    e.touches[0].clientY - e.touches[1].clientY);
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) { pinchD = pinchDist(e); e.preventDefault(); }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchD > 0) {
      e.preventDefault();
      const d = pinchDist(e);
      const r = canvas.getBoundingClientRect();
      const mx = ((e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left) * (canvas.width / r.width);
      const my = ((e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top) * (canvas.height / r.height);
      const ns = Math.min(S_MAX, Math.max(S_MIN, camS * (d / pinchD)));
      camOx = mx - (mx - camOx) * (ns / camS);
      camOy = my - (my - camOy) * (ns / camS);
      camS = ns;
      pinchD = d;
    }
  }, { passive: false });
  const pinchEnd = (e) => { if (e.touches.length < 2) pinchD = 0; };
  canvas.addEventListener('touchend', pinchEnd);
  canvas.addEventListener('touchcancel', pinchEnd);
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // Pan by dragging with the right mouse button; a right *click*
  // (no drag) issues a context order without changing the selection —
  // or cancels placement mode.
  let drag = null; // [clientX, clientY, moved]
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 2) { const p = evClient(e); drag = [p.x, p.y, false]; }
  });
  addEventListener('mousemove', (e) => {
    if (!drag) return;
    const r = canvas.getBoundingClientRect();
    const f = canvas.width / r.width;
    const p = evClient(e);
    if (Math.abs(p.x - drag[0]) + Math.abs(p.y - drag[1]) > 3) {
      drag[2] = true;
    }
    camOx += (p.x - drag[0]) * f;
    camOy += (p.y - drag[1]) * f;
    drag = [p.x, p.y, drag[2]];
  });
  addEventListener('mouseup', (e) => {
    if (e.button !== 2 || !drag) return;
    const wasClick = !drag[2];
    drag = null;
    if (!wasClick) return;
    if (placement) {
      placement = null;
      wallAnchor = null;
      wallAnchorPending = false; // walldrag fix: a right-click drops a pending wall anchor too
      return;
    }
    if (repairArm) {
      repairArm = false;
      return;
    }
    if (healArm) {
      healArm = false; // Castle P5a: a right-click cancels Heal targeting
      convertArm = false; // Castle P5b: a right-click cancels Convert targeting
      renderCommands();
      return;
    }
    if (orderArm) {
      orderArm = null; // CMB-10/11: a right-click cancels order targeting
      renderCommands();
      return;
    }
    if (buildPage) {
      buildPage = null; // M13: a right-click backs out of a page too
      return;
    }
    const [wx, wy] = eventWorld(e);
    occLog({ ev: 'rclick', screen: eventScreen(e), world: [wx, wy], shift: e.shiftKey });
    smartOrderAt(wx, wy, e.shiftKey, true);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Fixed 60 Hz tick loop decoupled from rAF, with a max-ticks-per-frame
  // guard: on a slow machine the preview slows down visually, never
  // logically (same rule as the real game). The sim only advances while
  // playing and unpaused — it starts paused behind the start overlay.
  // The quality governor samples the RENDERED frame rate on the same
  // loop (only while playing — a paused scene proves nothing) and
  // steps the visual level down/up; it cannot touch the tick logic
  // above: worst case on weak hardware stays "fewer, cheaper frames
  // of the identical simulation".
  let acc = 0; // game-ms remainder (advanceTicks, play/netplay.js)
  let last = performance.now();
  let prevFrameAt = null;
  // Per-frame tick cap: a long hitch sheds its backlog instead of
  // spiralling (the pre-speed-fix loop capped at 5 ticks of 1.0x
  // time; 9 ticks is the same catch-up window in game time at
  // GAME_SPEED = 1.7).
  const MAX_TICKS_PER_FRAME = 9;
  function frame(now) {
    // M10 load order: before any match is entered there is no
    // sim at all — the lobby sits over an empty canvas. Paint the
    // bare backdrop and wait.
    if (!sim) {
      ctx.fillStyle = '#0b0f14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      prevFrameAt = now;
      last = now;
      requestAnimationFrame(frame);
      return;
    }
    // M8: in an online match the lockstep session owns the tick
    // loop — it applies both players' bundles at their execution
    // turns and ticks there; the free-running accumulator below is
    // bypassed (never both). The pause menu does NOT hold an online
    // match: the opponent plays on, so the session pumps regardless
    // of `paused`. In replay playback the replay driver ticks.
    if (net && net.session) {
      if (net.phase === 'playing' || net.phase === 'peer-left') {
        net.session.pump(now);
      }
      updateEventFeed();
      if (prevFrameAt != null) {
        const step = governor.sample(now - prevFrameAt, now);
        if (step.changed) applyQuality(step.level, { announce: true });
      }
      prevFrameAt = now;
      last = now;
      applyKeys(now);
      draw();
      requestAnimationFrame(frame);
      return;
    }
    if (playback) {
      drivePlayback(now);
      prevFrameAt = now;
      last = now;
      applyKeys(now);
      draw();
      requestAnimationFrame(frame);
      return;
    }
    if (playing && !paused && !matchEnded) {
      // Game speed (gap 2 + SIM-11): the accumulator converts wall
      // time to ticks at the MATCH's speed (DE Normal 1.7x unless
      // the match was set slower/faster) — advanceTicks is the one
      // place that conversion lives, shared with the netplay
      // pacing and replay playback.
      const adv = advanceTicks(acc, Math.min(now - last, 250), matchSpeed);
      acc = adv.accMs;
      const n = Math.min(adv.ticks, MAX_TICKS_PER_FRAME);
      if (adv.ticks > n) acc = 0; // shed the backlog, as the old cap did
      for (let i = 0; i < n; i++) sim.tick();
      // M5: Conquest check — the first decided tick raises the
      // end overlay and holds the sim (see showMatchEnd).
      if (builtMode !== 'sandbox') {
        const ms = sim.match_state();
        if (ms !== 0) showMatchEnd(ms);
      }
      updateEventFeed();
      if (prevFrameAt != null) {
        const step = governor.sample(now - prevFrameAt, now);
        if (step.changed) applyQuality(step.level, { announce: true });
      }
    } else {
      acc = 0;
    }
    prevFrameAt = now;
    last = now;
    applyKeys(now);
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// --- Drawing helpers ----------------------------------------------------
function poly(pts, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

// Diamond centered at (cx, cy) with half-width hw and half-height hh.
function diamond(cx, cy, hw, hh, fill) {
  poly([[cx, cy - hh], [cx + hw, cy], [cx, cy + hh], [cx - hw, cy]], fill);
}

function shadow(sx, sy, rx) {
  if (!Q.shadows) return; // cosmetic: LOW sheds shadows first
  // G3 contact-shadow richness: a wide soft halo under the core
  // grounds units/buildings/nodes on the terrain instead of a
  // single flat ellipse. Gated by Q.groundDetail (LOW sheds it,
  // like every detail pass); the core ellipse is unchanged.
  if (Q.groundDetail) {
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.ellipse(sx, sy, rx * 1.45, (rx * 1.45) / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(sx, sy, rx, rx / 2, 0, 0, Math.PI * 2);
  ctx.fill();
}

const up = (p, h) => [p[0], p[1] - h];

// (M7: the arena's drawBlock wall sprite is retired — there are no
// wall cells anymore; blocked ground is water or trees, rendered
// as terrain and nodes.)

// --- Resource node sprites ----------------------------------------------
function amountBar(sx, sy, frac) {
  const w = 3 * camS;
  const h = Math.max(2, camS * 0.55);
  const x = sx - w / 2;
  const y = sy + 0.6 * camS;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = '#20261c';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = frac > 0.3 ? '#7dd87d' : '#e0a13c';
  ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
}

// Construction progress bar, drawn at an explicit anchor (above the
// building), gold fill — same visual family as amountBar. The width
// follows the footprint (BLD-20): the default 5 world units suits
// the 2×2-and-up buildings; 1×1 kinds pass a segment-scale width
// (CS × 0.9) so the bar belongs to the one cell it describes.
function progressBar(sx, sy, frac, wWorld = 5) {
  const w = wWorld * camS;
  const h = Math.max(3, camS * 0.6);
  const x = sx - w / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x - 1, sy - 1, w + 2, h + 2);
  ctx.fillStyle = '#20261c';
  ctx.fillRect(x, sy, w, h);
  ctx.fillStyle = '#d9a441';
  ctx.fillRect(x, sy, w * Math.max(0, Math.min(1, frac)), h);
}


// --- Trees: damage stages, hit feedback, falling, stumps --------
// Forest readability pass (2026-10-20, Claudio's live-play
// feedback). Everything here is renderer-only presentation over
// the node's remaining-wood fraction — the same channel farm
// growth stages use. The sim's gather rate, wood per tree and
// node lifecycle are untouched; nothing here feeds back into a
// command or the hash.
//
//   frac > 2/3   intact widened pine (canopies overlap into a
//                forest mass; per-tree flip/scale/tint from a
//                position hash, so no two neighbours stamp alike)
//   1/3 .. 2/3   tree-dmg1 art (notch, ~30% foliage gone) + lean
//   frac < 1/3   tree-dmg2 art (deep notch, ~60% gone) + lean
//   depletion    client-side tip-over (~0.5 s, away from the last
//                cutter when known), the felled tree lying on the
//                ground for FALLEN_MS, then a fading stump
//                (~18 s, the rubble-decal pattern)
//   each axe hit the tree wobbles briefly and sheds wood chips
//                (pooled particles; LOW sheds fewer, never none
//                of the wobble)
const GATHER_IMPACT_FRAME = 4; // pose_gather's strike key sits at phase 1/2 of the cycle: frame 2 of 4 before the density pass, frame 4 of 8 after it
const TREE_H = 6.8; // world units: art is ~0.76 aspect
const TREE_WIDE = 1.45; // horizontal stretch applied in drawTreeImage:
                    // the drawn tree spans TREE_H * 0.76 * TREE_WIDE
                    // ≈ 7.5 wu of screen width — ≈94% of the 8-wu iso
                    // diamond width of its 4-wu cell — so the tree
                    // FILLS its tile and reaches the cell borders,
                    // the way DE's trees do (Claudio's decision,
                    // 2026-10-25; bot-loop improvement, 2026-10-27).
                    // Before, the drawn width was ≈4.27 wu (≈53% of
                    // the diamond): a cutter at the sim's stand —
                    // which does NOT change here (2.5 wu orthogonal,
                    // test-pinned in the sim) — read on screen as
                    // chopping across a strip of bare green, which
                    // is exactly what Claudio reported live on
                    // 2026-10-24 and what the bot loop kept
                    // re-measuring (≈95–123 px of green at zoom).
                    // Neighbours 4 wu apart now overlap canopies
                    // into a denser forest mass, as in DE.
const FALL_MS = 500;
const FALLEN_MS = 3000; // the felled tree LIES on the ground this
                        // long before it becomes a stump (DE's
                        // sequence: standing -> fallen -> stump;
                        // Claudio's decision, 2026-10-25). Before
                        // this the fallen tree was removed 120 ms
                        // after the tip-over while fading out during
                        // the fall itself, so no live session ever
                        // saw a tree fall or lie felled.
const STUMP_FADE_MS = 18000;
const treeKey = (x, y) => `${Math.round(x * 8)},${Math.round(y * 8)}`;
const treeWobble = new Map(); // key -> hit time (ms)
const treeLastHit = new Map(); // key -> {x, y} last cutter pos
const treePrev = new Map(); // key -> {x, y, frac} last frame
const fallingTrees = []; // {x, y, stage, ang, t0, stumpDone}
const stumpSites = []; // {x, y, t0}
const woodChips = []; // {x, y, vx, vy, t0, life, rot}
let treeSim = null;

// Deterministic per-position jitter in [0, 1): tint bucket,
// variant, flip, scale, fall angle, wood-chip scatter. The mix
// is a murmur3-style avalanche (two multiply/xorshift rounds)
// over the quantized position + salt, so every output bit
// depends on every input bit. The old body fed round(x*8) /
// round(y*8) into a single multiply, and on cell centers both
// quanta are ≡ 16 (mod 32) — the lattice aliasing collapsed the
// output to [0, 0.5) only, so tint bucket 2 (cool) and tree
// variants 2/3 (broad/round) NEVER occurred, every tree flipped
// the same way, and the fall angle never covered the full circle
// (bot-loop #632, measured buckets [9547, 4853, 0], variants
// [7163, 7237, 0, 0] over the Tiny lattice). With this mix all 3
// buckets and all 4 variants occur on the lattice with a roughly
// even spread (treehash.test.mjs pins it). Presentation only: a
// tree keeps its (new) type/tint deterministically from its
// position; the sim, its state and the golden hash never see it.
function treeHash(x, y, salt) {
  let h = Math.imul(Math.round(x * 8) ^ Math.imul(salt + 1, 0x9E3779B1), 0x85EBCA6B);
  h ^= Math.imul(Math.round(y * 8), 0xC2B2AE35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85EBCA6B);
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Ground detail (presentation only): the ground draw historically
// filled every land cell with one of two flat checker greens, so
// flat ground read as a two-colour checkerboard with no texture at
// any Quality level (diagnosis: bot-loop run #1079,
// ground-render-diagnosis.md). groundHash is the treeHash mixing
// pattern keyed on integer cell coordinates: a deterministic [0,1)
// per (cell, salt), so the variation below is stable across frames
// and identical for every viewer of the same cell — the sim, its
// state and the golden hash never see it.
function groundHash(gx, gy, salt) {
  let h = Math.imul((gx + 1) ^ Math.imul(salt + 1, 0x9E3779B1), 0x85EBCA6B);
  h ^= Math.imul(gy + 1, 0xC2B2AE35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85EBCA6B);
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Fall direction (screen angle) for a tree at (x, y): away from
// its last cutter when a hit is on record, else a fixed
// per-position direction.
function treeFallAngle(x, y) {
  const hit = treeLastHit.get(treeKey(x, y));
  if (hit) {
    const dx = x - hit.x;
    const dy = y - hit.y;
    if (dx * dx + dy * dy > 0.01) return Math.atan2((dx + dy) / 2, dx - dy);
  }
  return treeHash(x, y, 7) * Math.PI * 2;
}

// One axe hit on a tree node (from updateVilAnim's impact frame).
// Deduped per tree per 140 ms gather-cycle step.
const treeHitCycle = new Map(); // key -> last cycle index fed
function noteTreeHit(node, vx, vy, now) {
  const key = treeKey(node.x, node.y);
  const cycle = Math.floor(now / 140);
  if (treeHitCycle.get(key) === cycle) return;
  treeHitCycle.set(key, cycle);
  treeWobble.set(key, now);
  treeLastHit.set(key, { x: vx, y: vy });
  // Wood chips from the trunk at axe height, flung away from the
  // cutter and up. Pooled + capped; LOW spawns fewer (the wobble
  // above is the information and is never tier-gated).
  const low = governor.level === 'low';
  const n = low ? 2 : 4;
  const dx = node.x - vx;
  const dy = node.y - vy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  for (let k = 0; k < n; k++) {
    if (woodChips.length >= 240) woodChips.shift();
    const sp = 2.2 + treeHash(node.x + k, node.y, k + 3) * 2.4;
    woodChips.push({
      x: node.x + ux * 0.3, y: node.y + uy * 0.3, z: 1.15,
      vx: ux * sp + (treeHash(node.x, node.y + k, 11) - 0.5) * 1.6,
      vy: uy * sp + (treeHash(node.x, node.y + k, 13) - 0.5) * 1.6,
      vz: 2.6 + treeHash(node.x, node.y + k, 17) * 1.8,
      t0: now, life: low ? 380 : 520,
      rot: treeHash(node.x, node.y + k, 19) * 6.28,
    });
  }
}

// Per-frame tree bookkeeping: remember live trees; a tree that
// was here and is gone (depleted) starts its tip-over — but only
// on explored ground (VIS-06: memory, never invention).
function updateTreeTracking(nodes, now) {
  if (treeSim !== sim) {
    treeSim = sim;
    treePrev.clear();
    treeWobble.clear();
    treeLastHit.clear();
    treeHitCycle.clear();
    fallingTrees.length = 0;
    stumpSites.length = 0;
    woodChips.length = 0;
  }
  const live = new Set();
  for (const n of nodes) {
    if (n.kind !== 0 || n.amount <= 0) continue;
    const key = treeKey(n.x, n.y);
    live.add(key);
    treePrev.set(key, { x: n.x, y: n.y, frac: n.amount / NODE_MAX[0] });
  }
  for (const [key, prev] of treePrev) {
    if (live.has(key)) continue;
    treePrev.delete(key);
    if (fogAtWorld(prev.x, prev.y) === 0) continue;
    fallingTrees.push({
      x: prev.x, y: prev.y,
      stage: prev.frac > 2 / 3 ? 0 : prev.frac > 1 / 3 ? 1 : 2,
      ang: treeFallAngle(prev.x, prev.y), t0: now, stumpDone: false,
    });
    // Generated audio: the fall itself — creak, crash and thump,
    // distance-scaled like every world sound (never in replays).
    if (!playback) {
      const gain = combatGainAt(prev.x, prev.y);
      if (gain > 0.02) playSfx('work.treefall', gain);
    }
  }
  // A felled tree lies on the ground for FALLEN_MS, then becomes
  // a stump (the stump replaces it; the two never overlap).
  for (let k = fallingTrees.length - 1; k >= 0; k--) {
    const f = fallingTrees[k];
    if (now - f.t0 > FALL_MS + FALLEN_MS && !f.stumpDone) {
      f.stumpDone = true;
      stumpSites.push({ x: f.x, y: f.y, t0: now });
    }
    if (now - f.t0 > FALL_MS + FALLEN_MS) fallingTrees.splice(k, 1);
  }
  for (let k = stumpSites.length - 1; k >= 0; k--) {
    if (now - stumpSites[k].t0 > STUMP_FADE_MS) stumpSites.splice(k, 1);
  }
}

// Tinted variants of a tree image (deterministic per-tree tint
// jitter, baked once into offscreen canvases — no per-frame
// filter cost). Buckets: 0 neutral, 1 warm, 2 cool.
const treeTintCache = new Map();
function treeTinted(im, bucket) {
  if (bucket === 0 || !spriteReady(im)) return im;
  let per = treeTintCache.get(im);
  if (!per) {
    per = [null, null, null];
    treeTintCache.set(im, per);
  }
  if (!per[bucket]) {
    const c = document.createElement('canvas');
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = bucket === 1 ? 'rgba(255, 176, 84, 0.10)' : 'rgba(110, 150, 255, 0.10)';
    g.fillRect(0, 0, c.width, c.height);
    per[bucket] = c;
  }
  return per[bucket];
}

// Tree VARIETY (bot-loop front 6, Claudio's order 2026-10-28:
// "fazer vários tipos diferentes de árvores, para ficar mais
// parecido ao DE — todas as árvores são iguais"). Four types
// with distinct silhouettes and baked-in tones (classic layered
// pine, tall spire, broad flat-topped wall, round dense crown),
// all generated from our own pine source by
// tools/art/tree_variants.py on the same 300x393 canvas and the
// same trunk/anchor contract, so every type still FILLS its
// tile (front 1, closed) and the draw math is unchanged. The
// type is PRESENTATION ONLY: assigned deterministically from
// the position hash, so a tree keeps its type across damage
// stages and into its fall; the sim, its state and the golden
// hash never see it.
const TREE_VARIANTS = [
  ['tree', 'treeDmg1', 'treeDmg2'],
  ['treeSpire', 'treeSpireDmg1', 'treeSpireDmg2'],
  ['treeBroad', 'treeBroadDmg1', 'treeBroadDmg2'],
  ['treeRound', 'treeRoundDmg1', 'treeRoundDmg2'],
];
function treeVariant(x, y) {
  return Math.floor(treeHash(x, y, 21) * TREE_VARIANTS.length);
}

function treeStageImage(frac, variant = 0) {
  const set = TREE_VARIANTS[variant] || TREE_VARIANTS[0];
  const stage = frac > 2 / 3 ? 0 : frac > 1 / 3 ? 1 : 2;
  const im = NODE_ART.img[set[stage]];
  if (spriteReady(im)) return im;
  // Variant art not loaded yet (or a stage missing): the
  // classic set is the fallback, exactly as stages fell back
  // before variety existed.
  if (stage === 0) return NODE_ART.img.tree;
  const dmg = stage === 1 ? NODE_ART.img.treeDmg1 : NODE_ART.img.treeDmg2;
  return spriteReady(dmg) ? dmg : NODE_ART.img.tree;
}

// Draw one tree image with the pass's transforms: base planted at
// (sx, sy) exactly (the trunk anchor never moves), variation
// scale/flip/lean applied around it, optional extra rotation for
// the falling animation.
function drawTreeImage(im, sx, sy, wx, wy, opts = {}) {
  const h = TREE_H * camS * (opts.scale ?? 1);
  // A tinted tree arrives as an offscreen canvas (treeTinted bakes
  // the warm/cool tint into one), and a canvas has no
  // naturalWidth/naturalHeight — reading them gives undefined, so
  // w came out NaN and the 2D context silently ignored the
  // drawImage (a call with a non-finite numeric argument must be
  // ignored per spec): the tree drew its shadow and amount bar but
  // no sprite (bot-loop #630/#631, invisible trees). Read the
  // canvas's own size when there is no natural size — the same
  // canvas-aware read drawUnitPose and normalizeDrawImageCall
  // already use.
  const w = h * ((im.naturalWidth || im.width) / (im.naturalHeight || im.height)) * TREE_WIDE;
  ctx.save();
  ctx.translate(sx + (opts.ox || 0), sy);
  if (opts.rot) ctx.rotate(opts.rot);
  if (opts.flip) ctx.scale(-1, 1);
  if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
  ctx.drawImage(im, -w / 2, -h, w, h);
  ctx.restore();
}

// G5 canopy depth (presentation only): the tree sprites read as
// one flat lit plane — no shadow/light modelling inside the crown
// (bot-loop queue G5, runs #1108–#1135). Two soft hash-jittered
// layers over the canopy zone — a cool shadow low in the crown and
// a warm light high in it — give the canopy depth without touching
// the protected silhouettes or any art asset. Gated by
// Q.groundDetail like every cosmetic pass (LOW sheds it). The sim,
// its state and the golden hash never see any of it.
function drawCanopyDepth(sx, sy, wx, wy, opts = {}) {
  if (!Q.groundDetail) return;
  const u = camS * (opts.scale ?? 1);
  const h = TREE_H * u;
  const jx = (treeHash(wx, wy, 301) - 0.5) * 0.5 * u;
  const jy = (treeHash(wx, wy, 307) - 0.5) * 0.3 * u;
  ctx.save();
  ctx.translate(sx + (opts.ox || 0), sy);
  if (opts.rot) ctx.rotate(opts.rot);
  if (opts.flip) ctx.scale(-1, 1);
  // Shadow layer: low-left of the crown centre.
  ctx.fillStyle = 'rgba(10,32,16,0.20)';
  ctx.beginPath();
  ctx.ellipse(jx - 0.45 * u, -h * 0.58 + jy + 0.35 * u, 1.30 * u, 0.95 * u, -0.35, 0, Math.PI * 2);
  ctx.fill();
  // Light layer: high-right of the crown centre.
  ctx.fillStyle = 'rgba(216,255,176,0.14)';
  ctx.beginPath();
  ctx.ellipse(jx + 0.50 * u, -h * 0.66 + jy - 0.30 * u, 1.05 * u, 0.78 * u, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTree(sx, sy, frac = 1, wx = 0, wy = 0) {
  const u = camS;
  shadow(sx, sy, 1.5 * u);
  const key = treeKey(wx, wy);
  const stage = frac > 2 / 3 ? 0 : frac > 1 / 3 ? 1 : 2;
  // Deterministic per-tree variation from the position hash.
  const flip = treeHash(wx, wy, 1) < 0.5;
  const scale = 0.92 + treeHash(wx, wy, 2) * 0.16; // ±8%
  const bucket = Math.floor(treeHash(wx, wy, 3) * 3);
  // Damage lean: grows with the stage, toward the fall side.
  const lean = (stage === 1 ? 0.028 : stage === 2 ? 0.062 : 0)
    * (Math.cos(treeFallAngle(wx, wy)) >= 0 ? 1 : -1);
  // Hit wobble: a short decaying shake after the last axe impact.
  // Amplitudes carry a VISIBILITY FLOOR (bot-loop fix, 2026-10-25):
  // the original 0.09-unit shift / 0.02-rad sway moved the canopy
  // 0.45 px at the default zoom (INITIAL_S = 5 px/unit) — sub-pixel,
  // so the shake Claudio asked for never reached the screen (three
  // live sessions saw a perfectly still tree). At 0.30 units /
  // 0.08 rad the trunk shifts ~1.5 px and the treetop swings
  // ~2.2 px at that zoom: a clear hit shudder, still well short
  // of cartoonish. (INITIAL_S is 8 since 2026-11-16, so both read
  // proportionally larger now.) treefeedback.test.mjs pins this
  // floor.
  let ox = 0;
  let wob = 0;
  const hitAt = treeWobble.get(key);
  if (hitAt != null) {
    const age = performance.now() - hitAt;
    if (age < 240) {
      const d = 1 - age / 240;
      ox = Math.sin(age / 22) * 0.30 * u * d;
      wob = Math.sin(age / 22) * 0.08 * d;
    }
  }
  const im = treeStageImage(frac, treeVariant(wx, wy));
  if (spriteReady(im)) {
    drawTreeImage(treeTinted(im, bucket), sx, sy, wx, wy,
      { flip, scale, rot: lean + wob, ox });
    drawCanopyDepth(sx, sy, wx, wy, { flip, scale, rot: lean + wob, ox });
    return;
  }
  if (drawSpriteH(SPRITES.tree, sx, sy, 4.4)) return;
  // Fallback vector tree, scaled to the same filled-tile read as
  // the sprite path (TREE_H / TREE_WIDE above).
  ctx.fillStyle = '#6b4a2b'; // trunk
  ctx.fillRect(sx - 0.26 * u, sy - 1.8 * u, 0.52 * u, 1.8 * u);
  ctx.fillStyle = '#256b2e'; // canopy, dark side
  ctx.beginPath();
  ctx.arc(sx - 0.8 * u, sy - 2.2 * u, 1.65 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2e8b3a'; // canopy, main
  ctx.beginPath();
  ctx.arc(sx + 0.5 * u, sy - 2.5 * u, 1.9 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3aa544'; // canopy, lit top
  ctx.beginPath();
  ctx.arc(sx + 0.05 * u, sy - 3.05 * u, 1.1 * u, 0, Math.PI * 2);
  ctx.fill();
}

// A falling tree mid-tip-over (spawned by updateTreeTracking).
function drawFallingTree(f, now) {
  const im = treeStageImage(f.stage === 0 ? 1 : f.stage === 1 ? 0.5 : 0.2, treeVariant(f.x, f.y));
  if (!spriteReady(im)) return;
  const [sx, sy] = worldToScreen(f.x, f.y);
  const p = Math.min(1, (now - f.t0) / FALL_MS);
  const ease = p * p * (3 - 2 * p);
  // Rotate the tree's up-vector toward the fall direction.
  let target = f.ang + Math.PI / 2;
  while (target > Math.PI) target -= Math.PI * 2;
  while (target < -Math.PI) target += Math.PI * 2;
  const rot = target * ease * 0.94;
  // No fade: the tree tips over at full opacity and then lies
  // felled on the ground (p stays 1, rot stays at the target)
  // until updateTreeTracking turns it into a stump.
  const flip = treeHash(f.x, f.y, 1) < 0.5;
  const scale = 0.92 + treeHash(f.x, f.y, 2) * 0.16;
  drawTreeImage(im, sx, sy, f.x, f.y, { flip, scale, rot });
}

// The stump a felled tree leaves: a short trunk stub with a pale
// fresh-cut top, drawn in the node family's vector language.
function drawStump(site, alpha) {
  const [sx, sy] = worldToScreen(site.x, site.y);
  const u = camS;
  ctx.save();
  ctx.globalAlpha = alpha;
  shadow(sx, sy, 0.9 * u);
  ctx.fillStyle = '#6b4a2b';
  ctx.beginPath();
  ctx.moveTo(sx - 0.30 * u, sy);
  ctx.lineTo(sx - 0.22 * u, sy - 0.78 * u);
  ctx.lineTo(sx + 0.22 * u, sy - 0.78 * u);
  ctx.lineTo(sx + 0.30 * u, sy);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#d9b380'; // fresh-cut top
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.78 * u, 0.22 * u, 0.09 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Wood chips in flight (screen-projected from world each frame;
// gravity in world units). Drawn after the fog dim with the
// click markers — live action feedback stays readable.
function drawWoodChips(now) {
  for (let k = woodChips.length - 1; k >= 0; k--) {
    const c = woodChips[k];
    const age = now - c.t0;
    if (age > c.life) {
      woodChips.splice(k, 1);
      continue;
    }
    const t = age / 1000;
    const wx = c.x + c.vx * t;
    const wy = c.y + c.vy * t;
    const wz = Math.max(0, c.z + c.vz * t - 4.4 * t * t);
    const [sx, sy] = worldToScreen(wx, wy);
    const s = Math.max(1.6, camS * 0.16);
    ctx.save();
    ctx.globalAlpha = 1 - (age / c.life) * 0.5;
    ctx.translate(sx, sy - wz * camS);
    ctx.rotate(c.rot + age / 90);
    ctx.fillStyle = (k % 3 === 0) ? '#d9b380' : '#8a6238';
    ctx.fillRect(-s / 2, -s / 4, s, s / 2);
    ctx.restore();
  }
}


// Node glint / density overlay (G5, presentation only): gold and
// stone mines read as flat clusters with no glint, and berry bushes
// as sparse dots (bot-loop runs #1108/#1109). Drawn OVER whichever
// node art (sprite or vector fallback) was just painted, gated by
// Q.groundDetail (LOW sheds it, like every ground-detail pass).
// Positions are treeHash-placed from the node's world position, so
// they are stable per node; the gold/stone sparkle twinkles on the
// same 4-phase 700 ms clock as the water shimmer. The sim, its
// state and the golden hash never see any of it.
function drawNodeGlints(sx, sy, wx, wy, kind) {
  if (!Q.groundDetail) return;
  const u = camS;
  const phase = Math.floor(Date.now() / 700) % 4;
  ctx.save();
  if (kind === 'berry') {
    // Denser fruit: five extra hash-placed berry dots over the bush.
    for (let s = 0; s < 5; s++) {
      const dx = (treeHash(wx, wy, 181 + s * 7) - 0.5) * 1.7;
      const dy = -0.25 - treeHash(wx, wy, 191 + s * 7) * 0.85;
      ctx.fillStyle = s % 2 ? '#ff5f9e' : '#ffb3d1';
      ctx.beginPath();
      ctx.arc(sx + dx * u, sy + dy * u, Math.max(1.1, 0.11 * u), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    const n = kind === 'gold' ? 3 : 2;
    for (let s = 0; s < n; s++) {
      const dx = (treeHash(wx, wy, 211 + s * 7) - 0.5) * 1.6;
      const dy = -0.3 - treeHash(wx, wy, 223 + s * 7) * 0.7;
      const on = Math.floor(treeHash(wx, wy, 229 + s * 7) * 4) === phase;
      ctx.globalAlpha = on ? 0.95 : 0.30;
      ctx.fillStyle = kind === 'gold' ? '#fff6c8' : '#eef2f5';
      const r = Math.max(1.2, 0.09 * u);
      ctx.beginPath();
      ctx.moveTo(sx + dx * u, sy + dy * u - r * 1.8);
      ctx.lineTo(sx + dx * u + r, sy + dy * u);
      ctx.lineTo(sx + dx * u, sy + dy * u + r * 1.8);
      ctx.lineTo(sx + dx * u - r, sy + dy * u);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBerry(sx, sy, _known, wx = 0, wy = 0) {
  const u = camS;
  shadow(sx, sy, 1.4 * u);
  if (drawSpriteH(NODE_ART.img.berry, sx, sy, 1.9) || drawSpriteH(SPRITES.berry, sx, sy, 1.9)) {
    drawNodeGlints(sx, sy, wx, wy, 'berry');
    return;
  }
  const blob = (dx, dy, rw, rh, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(sx + dx, sy + dy, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  blob(-0.7 * u, -0.4 * u, 0.95 * u, 0.6 * u, '#a1235e');
  blob(0.7 * u, -0.35 * u, 0.9 * u, 0.55 * u, '#b52a68');
  blob(0, -0.7 * u, 1.0 * u, 0.62 * u, '#d63384');
  ctx.fillStyle = '#ff8fc0'; // berries
  for (const [dx, dy] of [[-0.5, -0.75], [0.3, -0.95], [0.75, -0.5]]) {
    ctx.beginPath();
    ctx.arc(sx + dx * u, sy + dy * u, 0.16 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  drawNodeGlints(sx, sy, wx, wy, 'berry');
}

function drawGold(sx, sy, _known, wx = 0, wy = 0) {
  const u = camS;
  shadow(sx, sy, 1.3 * u);
  if (drawSpriteW(NODE_ART.img.gold, sx, sy, 2.6) || drawSpriteW(SPRITES.gold, sx, sy, 2.6)) {
    drawNodeGlints(sx, sy, wx, wy, 'gold');
    return;
  }
  // Angular crystals: small diamonds in three gold tones.
  diamond(sx - 0.7 * u, sy - 0.45 * u, 0.5 * u, 0.55 * u, '#c78f00');
  diamond(sx + 0.1 * u, sy - 0.8 * u, 0.65 * u, 0.85 * u, '#ffd700');
  diamond(sx + 0.8 * u, sy - 0.4 * u, 0.45 * u, 0.5 * u, '#e0a800');
  diamond(sx + 0.1 * u, sy - 1.05 * u, 0.22 * u, 0.3 * u, '#fff3a0');
  drawNodeGlints(sx, sy, wx, wy, 'gold');
}

function drawStone(sx, sy, _known, wx = 0, wy = 0) {
  const u = camS;
  shadow(sx, sy, 1.35 * u);
  if (drawSpriteW(NODE_ART.img.stone, sx, sy, 2.8) || drawSpriteW(SPRITES.stone, sx, sy, 2.8)) {
    drawNodeGlints(sx, sy, wx, wy, 'stone');
    return;
  }
  poly([
    [sx - 0.95 * u, sy], [sx - 0.55 * u, sy - 0.8 * u],
    [sx + 0.1 * u, sy - 1.0 * u], [sx + 0.55 * u, sy - 0.55 * u],
    [sx + 0.7 * u, sy],
  ], '#8a8f98');
  poly([
    [sx + 0.25 * u, sy], [sx + 0.6 * u, sy - 0.6 * u],
    [sx + 1.05 * u, sy - 0.45 * u], [sx + 1.15 * u, sy],
  ], '#a7adb5');
  poly([
    [sx - 0.55 * u, sy - 0.8 * u], [sx + 0.1 * u, sy - 1.0 * u],
    [sx + 0.3 * u, sy - 0.7 * u], [sx - 0.25 * u, sy - 0.62 * u],
  ], '#c3c8cd');
  drawNodeGlints(sx, sy, wx, wy, 'stone');
}

// A farm field: a tilled-soil diamond spanning the farm's 3x3 cells
// around its center point (half-extent 1.5 cells; the 3x3 footprint
// is Claudio's decision of 2026-10-22), with furrow lines and a crop
// tint whose strength follows the food remaining (full field = lush,
// nearly depleted = mostly bare soil). `cropFrac` null draws bare
// soil (under construction).
function farmHalf() { return 1.5 * CS; } // CS is set when the sim loads
function drawFarmPlot(wx, wy, cropFrac) {
  const fh = farmHalf();
  const t = worldToScreen(wx - fh, wy - fh);
  const r = worldToScreen(wx + fh, wy - fh);
  const b = worldToScreen(wx + fh, wy + fh);
  const l = worldToScreen(wx - fh, wy + fh);
  poly([t, r, b, l], '#6b4a2c'); // tilled soil
  // Furrows: three lines running one way across the field.
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = Math.max(1, camS * 0.18);
  for (const f of [0.25, 0.5, 0.75]) {
    const x1 = t[0] + (l[0] - t[0]) * f;
    const y1 = t[1] + (l[1] - t[1]) * f;
    const x2 = r[0] + (b[0] - r[0]) * f;
    const y2 = r[1] + (b[1] - r[1]) * f;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  if (cropFrac != null) {
    const a = 0.12 + 0.5 * Math.max(0, Math.min(1, cropFrac));
    poly([t, r, b, l], `rgba(96, 165, 62, ${a.toFixed(3)})`);
  }
}

function drawFarm(sx, sy, frac, wx, wy) {
  shadow(sx, sy, 5.1 * camS); // 3x3 field: 3.4 * 1.5 (Claudio 2026-10-22)
  // Base44 art: the farm plot image fitted to the field's
  // footprint diamond (width matched to the diamond, aspect kept,
  // centered on it). The image is one of four growth states picked
  // by the food fraction remaining (frac > 0.66 ripe, > 0.4 green,
  // > 0.15 shoots, else planted), so a field visibly winds down as
  // it is harvested; farm.png itself is the ripe frame. The
  // depletion cue survives as a bare-soil tint that strengthens as
  // the crop runs out. Fallback: the vector plot.
  // (A farm UNDER CONSTRUCTION still draws the bare vector plot via
  // drawBuilding/drawFarmPlot — the construction feedback.)
  const stateIm = frac > 0.66 ? BUILDING_ART.img.farmState4
    : frac > 0.4 ? BUILDING_ART.img.farmState3
    : frac > 0.15 ? BUILDING_ART.img.farmState2
    : BUILDING_ART.img.farmState1;
  const im = spriteReady(stateIm) ? stateIm : BUILDING_ART.img.farm;
  if (spriteReady(im)) {
    const fh = farmHalf();
    const t = worldToScreen(wx - fh, wy - fh);
    const r = worldToScreen(wx + fh, wy - fh);
    const b = worldToScreen(wx + fh, wy + fh);
    const l = worldToScreen(wx - fh, wy + fh);
    const w = r[0] - l[0];
    const h = w * (im.naturalHeight / im.naturalWidth);
    const cx = (t[0] + b[0]) / 2;
    const cy = (t[1] + b[1]) / 2;
    ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
    if (frac < 1) {
      poly([t, r, b, l], `rgba(107, 74, 44, ${((1 - frac) * 0.4).toFixed(3)})`);
    }
    return;
  }
  drawFarmPlot(wx, wy, frac);
}

// A carcass (M3): a fallen animal — meat mound in two red tones with
// pale bone ticks. Same painter family as the other node vectors; the
// amount bar above it (drawn by the caller) shows the meat left, and
// it decays visibly over time. `frac` is amount / nominal full.
function drawCarcass(sx, sy, frac) {
  const u = camS;
  shadow(sx, sy, 1.5 * u);
  ctx.fillStyle = '#7c3f2a';
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.35 * u, 1.25 * u, 0.62 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#a2542f';
  ctx.beginPath();
  ctx.ellipse(sx - 0.25 * u, sy - 0.55 * u, 0.85 * u, 0.45 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e8ddc8';
  ctx.lineWidth = Math.max(1, 0.22 * u);
  for (const [dx, dy, a] of [[-0.8, -0.5, -0.5], [0.1, -0.85, 0.2], [0.8, -0.45, 0.6]]) {
    ctx.beginPath();
    ctx.moveTo(sx + dx * u, sy + dy * u);
    ctx.lineTo(sx + (dx + Math.sin(a) * 0.45) * u, sy + (dy - 0.45) * u);
    ctx.stroke();
  }
}

// A shore-fish spot (Water W2 client, ECO-15): a small shoal at the
// surface — pale fish shapes under light ripples at the water's
// edge. Original vector art in the node family's flat style; the
// amount bar above it (drawn by the caller) shows the food left.
function drawShoreFish(sx, sy, frac) {
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.55)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  for (const [dx, dy, r] of [[-0.5, -0.3, 0.85], [0.45, -0.55, 0.6], [0.1, 0.05, 1.05]]) {
    ctx.beginPath();
    ctx.ellipse(sx + dx * u, sy + dy * u, r * u, r * 0.38 * u, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const fish = (dx, dy, len, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(sx + dx * u, sy + dy * u, len * u, len * 0.34 * u, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx + (dx + len * 0.85) * u, sy + (dy - len * 0.05) * u);
    ctx.lineTo(sx + (dx + len * 1.3) * u, sy + (dy - len * 0.42) * u);
    ctx.lineTo(sx + (dx + len * 1.3) * u, sy + (dy + len * 0.32) * u);
    ctx.closePath();
    ctx.fill();
  };
  fish(-0.55, -0.35, 0.62, '#bcd9e4');
  fish(0.35, -0.15, 0.5, '#a8c8da');
  fish(-0.05, -0.7, 0.44, '#cfe6ef');
}

// A deep-sea fish spot (Water W2 client, ECO-15): a larger, darker
// shoal further from shore — the same flat node style in deep-water
// tones, so the two fish kinds read apart at a glance.
function drawDeepFish(sx, sy, frac) {
  const u = camS;
  ctx.strokeStyle = 'rgba(170, 215, 240, 0.4)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  for (const [dx, dy, r] of [[-0.4, -0.35, 0.95], [0.5, -0.1, 0.7]]) {
    ctx.beginPath();
    ctx.ellipse(sx + dx * u, sy + dy * u, r * u, r * 0.36 * u, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const fish = (dx, dy, len, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(sx + dx * u, sy + dy * u, len * u, len * 0.36 * u, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx + (dx + len * 0.85) * u, sy + (dy - len * 0.05) * u);
    ctx.lineTo(sx + (dx + len * 1.32) * u, sy + (dy - len * 0.45) * u);
    ctx.lineTo(sx + (dx + len * 1.32) * u, sy + (dy + len * 0.35) * u);
    ctx.closePath();
    ctx.fill();
  };
  fish(-0.45, -0.4, 0.85, '#5e93b5');
  fish(0.5, -0.55, 0.66, '#4d84a8');
  fish(0.05, -0.05, 0.58, '#6ba3c2');
}

// A completed Fish Trap (Water W2b, ECO-15): a floating wooden
// frame with a net slung under it and two cork floats — the flat
// vector node style of the fish spots (original placeholder art,
// presentation only). The frame sags as the stock runs down
// (frac is the node's remaining fraction, as for every node).
function drawFishTrap(sx, sy, frac) {
  const u = camS;
  const sag = (1 - frac) * 0.35;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.4)';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.4 * u, 1.25 * u, 0.45 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  // The frame: four posts and the slung net between them.
  ctx.strokeStyle = '#8a6844';
  ctx.lineWidth = Math.max(1, 0.22 * u);
  for (const [dx, dy] of [[-1.05, -0.5], [1.05, -0.5], [-1.05, 0.42], [1.05, 0.42]]) {
    ctx.beginPath();
    ctx.moveTo(sx + dx * u, sy + (dy - 0.55) * u);
    ctx.lineTo(sx + dx * u, sy + (dy + 0.25) * u);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(233, 226, 205, 0.85)';
  ctx.lineWidth = Math.max(1, 0.09 * u);
  for (let i = 0; i <= 3; i++) {
    const t = i / 3;
    const x = sx + (-1.05 + 2.1 * t) * u;
    ctx.beginPath();
    ctx.moveTo(x, sy - 0.95 * u);
    ctx.quadraticCurveTo(x, sy + (0.35 + sag) * u, x, sy + 0.62 * u);
    ctx.stroke();
  }
  for (let i = 0; i <= 2; i++) {
    const t = i / 2;
    const y = sy + (-0.8 + 1.25 * t + sag * (1 - Math.abs(t - 0.5) * 2)) * u;
    ctx.beginPath();
    ctx.moveTo(sx - 1.05 * u, y);
    ctx.lineTo(sx + 1.05 * u, y);
    ctx.stroke();
  }
  // Cork floats on the top corners.
  ctx.fillStyle = '#d9a05b';
  for (const dx of [-1.05, 1.05]) {
    ctx.beginPath();
    ctx.ellipse(sx + dx * u, sy - 1.0 * u, 0.28 * u, 0.16 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

const NODE_DRAW = [drawTree, drawBerry, drawGold, drawStone, drawFarm, drawCarcass, drawCarcass, drawShoreFish, drawDeepFish, drawFishTrap];

// --- Building sprites -----------------------------------------------------
// The Town Center's footprint metrics come from the sim's one
// table (BLD-06): building kind tag 13's row in
// `kind_footprints()` — the TC's declared 4x4 (BLD-16; the
// fallback row below is that same 4x4 for a stale wasm).
// tcHalf() is the half-extent in world units (4x4 cells x 4 wu
// → 8). The art is drawn footprint-based like the other Base44
// buildings (drawNewBuilding): width = footprint x 1.12, base planted
// half-footprint x 0.45 toward the front corner — NOT the old
// 9.5 / +1.6 placeholder contract, which left the compound small
// inside its 4x4 footprint diamond with empty space at the sides.
// tcArtCells() is the footprint edge, in cells.
function tcFootprint() {
  return kindFootprints()[13] || [4, 4];
}
function tcHalf() { return tcFootprint()[0] * 2; }
function tcArtCells() { return tcFootprint()[0]; }
function drawTC(wx, wy, owner = 0) {
  const a = tcHalf();
  const t = worldToScreen(wx - a, wy - a);
  const r = worldToScreen(wx + a, wy - a);
  const b = worldToScreen(wx + a, wy + a);
  const l = worldToScreen(wx - a, wy + a);
  const [sx, sy] = worldToScreen(wx, wy);
  shadow(sx, sy, (r[0] - l[0]) / 2);
  // Building sprite, footprint-based like drawNewBuilding: width =
  // 4 cells x CS x 1.12 (= 17.92 world units at CS = 4), base planted
  // The Base44 art is normalized in processing so its measured
  // ground-contact diamond sits on the canonical diamond (width
  // 0.893 x canvas, equator at canvas height - 0.2457 x canvas
  // width): drawn at footprint x 1.12 wide with the anchor 4.4 wu
  // above the sprite's bottom edge (half-footprint x 0.55), its
  // base corners land exactly on the 4x4 footprint diamond.
  // The CC0 placeholder is the fallback (same draw contract).
  const tcArtHalf = (tcArtCells() * CS) / 2;
  if (drawSpriteW(BUILDING_ART.img.tc, sx, sy,
    tcArtCells() * CS * 1.12, tcArtHalf * 0.55)) return;
  // While the real art is still in flight — reachable only when
  // the loading gate's settle cap let the match start first —
  // fall through to the vector Town Center below instead of the
  // CC0 placeholder photo, so the eventual pop is from our own
  // shapes, not a photo swap. Once the art has settled the normal
  // chain resumes: an errored image keeps the placeholder.
  if (!buildingArtPending('tc') &&
    drawSpriteW(SPRITES.tc, sx, sy,
      tcArtCells() * CS * 1.12, tcArtHalf * 0.55)) return;
  const h = 2.2 * camS; // wall height
  poly([l, b, up(b, h), up(l, h)], '#b09468'); // front-left wall
  poly([b, r, up(r, h), up(b, h)], '#8a6f45'); // front-right wall
  poly([up(t, h), up(r, h), up(b, h), up(l, h)], '#9c4a2f'); // roof
  // Raised roof cap, for a hip-roof hint.
  const cx = (t[0] + b[0]) / 2;
  const cy = (t[1] + b[1]) / 2 - h - 0.7 * camS;
  diamond(cx, cy, (r[0] - l[0]) / 4, (r[0] - l[0]) / 8, '#b85c38');
  // M5: the owner's pennant — a small player-color triangle above
  // the roof cap, so the two Town Centers read apart at a glance
  // (blue ours, red the enemy's).
  ctx.fillStyle = owner === foeOwner() ? ENEMY_COLOR : OWN_COLOR;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 1.15 * camS);
  ctx.lineTo(cx + 1.05 * camS, cy - 0.82 * camS);
  ctx.lineTo(cx, cy - 0.49 * camS);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffe9c9';
  ctx.font = `bold ${Math.max(9, Math.round(1.1 * camS))}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TC', cx, cy);
}

// House rendering. First choice is the Base44 art (see
// BUILDING_ART above): while under construction it draws dedicated
// construction stage frames (one generated strip, sliced into
// thirds of the build progress) over a foundation diamond, on the
// finished art's draw contract so completion has no design jump;
// the clip-reveal of the finished art is the fallback if a stage
// frame is not loaded. Fallback is our original stage
// art (see HOUSE_ORIGINAL above): the sprite carries its own
// foundation and the construction stage follows build progress.
// Last resorts: the CC0 placeholder sprite with the same clip-reveal,
// and finally a vector block that grows with progress.
const HOUSE_W = 8.6; // world units wide (placeholder draw contract)
const HOUSE_DY = 2.0; // base planted toward the footprint's front edge
function drawHouse(b) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  shadow(sx, sy, 3.6 * camS);
  if (spriteReady(BUILDING_ART.img.house)) {
    const t = worldToScreen(b.x - CS, b.y - CS);
    const r = worldToScreen(b.x + CS, b.y - CS);
    const bt = worldToScreen(b.x + CS, b.y + CS);
    const l = worldToScreen(b.x - CS, b.y + CS);
    poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
    if (b.complete) {
      drawArtImage(BUILDING_ART.img.house, sx, sy, HOUSE_W, HOUSE_DY, 1);
    } else {
      // Construction stages: dedicated per-stage frames drawn
      // full-size on the finished house's draw contract, so the
      // build visibly grows stage by stage (foundation + posts ->
      // walls + scaffolding -> roof beams) and completion lands on
      // the same design. If the needed stage frame is not loaded
      // yet, fall back to clip-revealing the finished art.
      const stage = b.progress < 1 / 3 ? BUILDING_ART.img.houseStage1
        : b.progress < 2 / 3 ? BUILDING_ART.img.houseStage2
        : BUILDING_ART.img.houseStage3;
      if (!drawArtImage(stage, sx, sy, HOUSE_W, HOUSE_DY, 1)) {
        drawArtImage(BUILDING_ART.img.house, sx, sy, HOUSE_W, HOUSE_DY,
          b.progress);
      }
    }
  } else if (!drawOriginalHouse(b, sx, sy)) {
    // Foundation: the footprint as a flat stone diamond.
    const t = worldToScreen(b.x - CS, b.y - CS);
    const r = worldToScreen(b.x + CS, b.y - CS);
    const bt = worldToScreen(b.x + CS, b.y + CS);
    const l = worldToScreen(b.x - CS, b.y + CS);
    poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
    const im = SPRITES.house;
    if (spriteReady(im)) {
      const w = HOUSE_W * camS;
      const h = w * (im.naturalHeight / im.naturalWidth);
      const base = sy + HOUSE_DY * camS;
      if (b.complete) {
        ctx.drawImage(im, sx - w / 2, base - h, w, h);
      } else {
        const hh = Math.max(1, h * b.progress);
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx - w / 2, base - hh, w, hh);
        ctx.clip();
        ctx.drawImage(im, sx - w / 2, base - h, w, h);
        ctx.restore();
      }
    } else {
      // Vector fallback: a low wall block that grows with progress,
      // plus a roof slab when complete.
      const hh = (b.complete ? 2.0 : 2.0 * b.progress) * camS;
      poly([l, bt, up(bt, hh), up(l, hh)], '#a08b62');
      poly([bt, r, up(r, hh), up(bt, hh)], '#7d6845');
      if (b.complete) {
        poly([up(t, hh), up(r, hh), up(bt, hh), up(l, hh)], '#9c4a2f');
      }
    }
  }
  if (!b.complete) progressBar(sx, sy - 4.9 * camS, b.progress);
}

// Barracks rendering (M3): while under construction, the Base44
// construction stage frames over a 3-cell foundation diamond (the
// clip-reveal of the finished art is the fallback), full-size when
// done; the CC0 placeholder keep sprite
// (assets-placeholder/barracks.png) with the same treatment is the
// fallback, and a stone-block vector the last resort. The footprint
// is 3×3 cells.
function drawBarracks(b) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const half = (b.size * CS) / 2; // footprint half-extent, world units
  shadow(sx, sy, half * 1.45 * camS);
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
  const im = SPRITES.barracks;
  if (!b.complete &&
    drawArtImage(buildingStageImage(2, b.progress), sx, sy, 13.5, 2.6, 1)) {
    // Construction stage frame drawn (the House rule: dedicated
    // per-stage frames on the finished art's draw contract).
  } else if (drawArtImage(BUILDING_ART.img.barracks, sx, sy, 13.5, 2.6,
    b.complete ? 1 : b.progress)) {
    // Base44 art drawn (full, or clip-revealed by progress).
  } else if (spriteReady(im) && !buildingArtPending('barracks')) {
    // Same pending guard as drawTC: while the real art is still
    // in flight, grow the vector block below rather than the CC0
    // placeholder photo; a settled (errored) image restores it.
    const w = 13.5 * camS;
    const h = w * (im.naturalHeight / im.naturalWidth);
    const base = sy + 2.6 * camS;
    if (b.complete) {
      ctx.drawImage(im, sx - w / 2, base - h, w, h);
    } else {
      const hh = Math.max(1, h * b.progress);
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx - w / 2, base - hh, w, hh);
      ctx.clip();
      ctx.drawImage(im, sx - w / 2, base - h, w, h);
      ctx.restore();
    }
  } else {
    // Vector fallback: a wide stone block that grows with progress,
    // with a banner slit when complete.
    const hh = (b.complete ? 3.4 : 3.4 * b.progress) * camS;
    poly([l, bt, up(bt, hh), up(l, hh)], '#8f9299');
    poly([bt, r, up(r, hh), up(bt, hh)], '#6d7076');
    if (b.complete) {
      poly([up(t, hh), up(r, hh), up(bt, hh), up(l, hh)], '#7a4a35');
      ctx.fillStyle = '#b03a2e';
      const cx = (t[0] + bt[0]) / 2;
      ctx.fillRect(cx - 0.3 * camS, (t[1] + bt[1]) / 2 - hh, 0.6 * camS, 1.6 * camS);
    }
  }
  if (!b.complete) progressBar(sx, sy - 6.4 * camS, b.progress);
}

// --- Building fire, smoke and rubble (milestone §10.3) -----------
// The documented damage stages, nothing more: smoke at HP <= 75%,
// flames at HP <= 50% (the flame clusters grow with damage inside
// the stage — presentation, not a third threshold). All original
// procedural canvas art, drawn in the building's own painter pass.
function flamePath(cx, baseY, w, h, sway, color, alpha) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(cx - w, baseY);
  ctx.quadraticCurveTo(cx - w * 0.9, baseY - h * 0.55, cx + sway, baseY - h);
  ctx.quadraticCurveTo(cx + w * 0.9, baseY - h * 0.55, cx + w, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawBuildingFireAt(sx, baseY, sizeTiles, hpFrac, seed) {
  if (hpFrac > 0.75 || hpFrac <= 0) return;
  const now = performance.now();
  const u = camS;
  // Smoke: three puffs rising and thinning, phase-offset per site.
  for (let k = 0; k < 3; k++) {
    const cyc = ((now / 1600) + seed * 0.13 + k * 0.37) % 1;
    const px = sx + Math.sin(seed * 7 + k * 2.4) * sizeTiles * 0.45 * u
      + Math.sin(cyc * 5 + seed) * 0.4 * u;
    const py = baseY - cyc * 3.4 * u;
    const r = (0.55 + cyc * 1.25) * u * (0.7 + sizeTiles * 0.16);
    ctx.fillStyle = `rgba(46,44,48,${(0.32 * (1 - cyc)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (hpFrac > 0.5) return; // smoke stage only
  const dmg = (0.5 - hpFrac) / 0.5; // 0..1 inside the flame stage
  const n = 2 + Math.round(dmg * (sizeTiles + 1));
  const spread = sizeTiles * 1.6 * u;
  for (let k = 0; k < n; k++) {
    const fx = sx + ((k / (n - 1)) - 0.5) * spread;
    const fh = (1.15 + dmg * 1.5) * u
      * (0.8 + 0.25 * Math.sin(now / 87 + seed * 9 + k * 1.7));
    const fw = fh * 0.42;
    const sway = Math.sin(now / 130 + seed * 5 + k) * 0.12 * u;
    flamePath(fx, baseY + 0.25 * u, fw, fh, sway, '#e8641c', 0.85);
    flamePath(fx, baseY + 0.25 * u, fw * 0.66, fh * 0.72, sway * 0.6, '#f59b23', 0.9);
    flamePath(fx, baseY + 0.25 * u, fw * 0.36, fh * 0.45, sway * 0.3, '#ffd94a', 0.95);
  }
}

// Rubble: one procedural heap image per footprint class, kept at
// the site fading out (adopted ~20 s, UNVERIFIED duration — the
// manual says only "eventually disappear"). The sim footprint
// frees at destruction; the decal is pure presentation over free
// ground, fog-gated like the building it replaces.
const RUBBLE_FADE_MS = 20000;
const rubbleImgCache = {};
let rubbleSim = null;
const rubbleSeen = new Map(); // building id -> {x, y, size, owner}
const rubbleTCSeen = new Map(); // entity index -> {x, y, owner}
const rubbleSites = []; // {x, y, size, owner, t0}

function rubbleImage(size) {
  if (rubbleImgCache[size]) return rubbleImgCache[size];
  const c = document.createElement('canvas');
  c.width = 168; c.height = 88;
  const g = c.getContext('2d');
  let rngState = 1234 + size * 777;
  const rnd = () => {
    rngState = (rngState * 1103515245 + 12345) & 0x7fffffff;
    return rngState / 0x7fffffff;
  };
  // The mound.
  const grad = g.createLinearGradient(0, 20, 0, 88);
  grad.addColorStop(0, '#6e5c49');
  grad.addColorStop(1, '#453a2f');
  g.fillStyle = grad;
  g.beginPath();
  g.ellipse(84, 66, 80, 24, 0, Math.PI, 0);
  g.fill();
  // Scattered chunks.
  for (let k = 0; k < 16; k++) {
    const rx = 14 + rnd() * 140;
    const ry = 52 + rnd() * 28;
    const rw = 5 + rnd() * 11;
    const rh = 3 + rnd() * 6;
    g.fillStyle = ['#7d6a54', '#5d4f3e', '#8a7a62', '#4c4133'][k % 4];
    g.fillRect(rx, ry, rw, rh);
  }
  // Two broken beams.
  g.strokeStyle = '#3d2c1c';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(38, 66);
  g.lineTo(74, 40);
  g.stroke();
  g.beginPath();
  g.moveTo(128, 68);
  g.lineTo(102, 44);
  g.stroke();
  rubbleImgCache[size] = c;
  return c;
}

function drawRubble(site, alpha) {
  const im = rubbleImage(site.size);
  const [sx, sy] = worldToScreen(site.x, site.y);
  const w = site.size * CS * 1.06 * camS;
  const h = w * (im.height / im.width);
  ctx.globalAlpha = alpha;
  ctx.drawImage(im, sx - w / 2, sy - h + h * 0.16, w, h);
  ctx.globalAlpha = 1;
}

// Per-draw bookkeeping: a complete building (or Town Center) that
// was renderable and is now gone leaves a rubble site. Enemy sites
// spawn only when the ground is currently visible — re-scouting a
// razed building reveals its rubble, never before.
function updateRubble(buildings, st) {
  if (rubbleSim !== sim) {
    rubbleSim = sim;
    rubbleSeen.clear();
    rubbleTCSeen.clear();
    rubbleSites.length = 0;
  }
  const now = performance.now();
  const live = new Set();
  for (const b of buildings) {
    live.add(b.id);
    if (b.kind === 1 || b.kind === 24 || !b.complete) continue; // farms and fish traps leave no rubble
    if (b.owner !== foeOwner() || fogAtWorld(b.x, b.y) === 2) {
      rubbleSeen.set(b.id, { x: b.x, y: b.y, size: b.size, owner: b.owner });
    }
  }
  for (const [id, site] of rubbleSeen) {
    if (live.has(id)) continue;
    if (site.owner !== foeOwner() || fogAtWorld(site.x, site.y) === 2) {
      rubbleSites.push({ ...site, t0: now });
      rubbleSeen.delete(id);
    }
  }
  for (let i = 0; i < st.count; i++) {
    if (st.kinds[i] !== KIND_TC) continue;
    const x = st.pos[i * 2], y = st.pos[i * 2 + 1];
    if (st.hp[i * 2] >= 1) {
      rubbleTCSeen.set(i, { x, y, owner: st.owners[i] });
    } else if (rubbleTCSeen.has(i)) {
      const site = rubbleTCSeen.get(i);
      rubbleTCSeen.delete(i);
      if (site.owner !== foeOwner() || fogAtWorld(x, y) >= 1) {
        rubbleSites.push({ ...site, size: 4, t0: now });
      }
    }
  }
}

// --- Corpses (animation pass 2026-10-22) ---------------------------
// Client-only battlefield dressing, the unit-scale twin of the
// rubble pattern above: the sim keeps a dead unit as an hp<1
// tombstone, and the client — which already observes every
// tombstone in the draw snapshot — plays the pipeline's `die`
// fall there and leaves the body fading on the field. Nothing
// here feeds the sim, a command or the hash. Fog mirrors rubble
// EXACTLY: an enemy unit is only remembered while its ground is
// visible, its corpse spawns only if that ground is still
// visible at the death moment, and an enemy corpse never draws
// in unexplored fog (explored memory may show it, like rubble).
// Player color washes out once the fall settles (buildWashed
// Corpse). LOW quality sheds corpses FIRST (quality.js).
const CORPSE_FADE_MS = 18000; // adopted — rubble's class of value
const CORPSE_FALL_MS = 600; // 6 die frames at 100 ms
const CORPSE_FRAMES = 6;
const CORPSE_KIND_UNIT = {
  0: 'villager', 2: 'scout', 3: 'militia', 4: 'archer',
  8: 'maa', 9: 'spearman', 10: 'skirmisher',
};
// Die-sheet cell geometry — mirrors STATE_CANVAS in
// tools/sprite-pipeline/models/*.py; change both or neither.
const CORPSE_SPEC = {
  villager: { cw: 232, ch: 208, ax: 116, ay: 152 },
  archer: { cw: 232, ch: 208, ax: 116, ay: 152 },
  militia: { cw: 232, ch: 208, ax: 116, ay: 152 },
  maa: { cw: 232, ch: 208, ax: 116, ay: 152 },
  spearman: { cw: 232, ch: 208, ax: 116, ay: 152 },
  skirmisher: { cw: 232, ch: 208, ax: 116, ay: 152 },
  scout: { cw: 304, ch: 232, ax: 152, ay: 162 },
};
const CORPSE_ART = { img: {}, mask: {}, red: {}, washed: {} };
let corpseSim = null;
const corpseSeen = new Map(); // entity index -> {unit, owner, x, y, dir}
const corpseSites = []; // {unit, owner, x, y, dir, t0}

// The settled-corpse variant of a die sheet: masked (player
// color) pixels become neutral gray at the mask's own shade and
// every other pixel desaturates 40% toward its luminance — a
// body on the field belongs to no one. Built once per sheet.
function buildWashedCorpse(img, mask) {
  if (!img || !(img.naturalWidth > 0)) return null;
  const w = img.naturalWidth, h = img.naturalHeight;
  if (mask && (mask.naturalWidth !== w || mask.naturalHeight !== h)) {
    mask = null;
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const id = g.getImageData(0, 0, w, h);
  const d = id.data;
  let md = null;
  if (mask) {
    const mc = document.createElement('canvas');
    mc.width = w; mc.height = h;
    const mg = mc.getContext('2d');
    mg.drawImage(mask, 0, 0);
    md = mg.getImageData(0, 0, w, h).data;
  }
  for (let p = 0; p < d.length; p += 4) {
    if (d[p + 3] === 0) continue;
    const s = md ? md[p] : 0;
    if (s > 8 && md[p + 3] > 0) {
      d[p] = s; d[p + 1] = s; d[p + 2] = s;
    } else {
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      d[p] = d[p] * 0.6 + lum * 0.4;
      d[p + 1] = d[p + 1] * 0.6 + lum * 0.4;
      d[p + 2] = d[p + 2] * 0.6 + lum * 0.4;
    }
  }
  g.putImageData(id, 0, 0);
  return c;
}

function loadCorpseArt() {
  for (const unit of Object.keys(CORPSE_SPEC)) {
    const key = `${unit}-die`;
    const im = new Image();
    CORPSE_ART.img[key] = im;
    const mk = new Image();
    CORPSE_ART.mask[key] = mk;
    const build = () => {
      if (spriteReady(im) && spriteReady(mk)) {
        CORPSE_ART.red[key] = buildMaskRed(im, mk);
        CORPSE_ART.washed[key] = buildWashedCorpse(im, mk);
      } else if (spriteReady(im) && !CORPSE_ART.washed[key]) {
        CORPSE_ART.washed[key] = buildWashedCorpse(im, null);
      }
    };
    im.addEventListener('load', build);
    im.addEventListener('error', build);
    mk.addEventListener('load', build);
    im.src = assetUrl(`assets-original/${key}.png`);
    mk.src = assetUrl(`assets-original/${key}-pcmask.png`);
  }
}

// The facing row (of 16) a corpse keeps: the last facing the
// unit's own animation state recorded while it lived. The die
// sheets carry 16 rows, so the modeled facing IS the row.
function corpseDir16(i, unit) {
  if (unit === 'villager') {
    const a = vilAnim.get(i);
    if (!a) return 4;
    // The modeled 16-way facing; the tier-row conversion is the
    // legacy fallback for an entry that predates the model.
    return a.dir16 !== undefined ? a.dir16
      : (((Math.round((a.dir * 16) / VIL_ORIGINAL.dirs) % 16) + 16) % 16);
  }
  const p = UNIT_POSE_STATE[i];
  return p ? p.dir : 4;
}

// Per-draw bookkeeping, mirroring updateRubble: a remembered
// living unit whose tombstone appears leaves a corpse site.
function updateCorpses(st) {
  if (corpseSim !== sim) {
    corpseSim = sim;
    corpseSeen.clear();
    corpseSites.length = 0;
  }
  const now = performance.now();
  for (let i = 0; i < st.count; i++) {
    const unit = CORPSE_KIND_UNIT[st.kinds[i]];
    if (!unit) { corpseSeen.delete(i); continue; }
    const owner = st.owners[i];
    const x = st.pos[i * 2], y = st.pos[i * 2 + 1];
    if (st.hp[i * 2] >= 1) {
      if (owner !== foeOwner() || fogAtWorld(x, y) === 2) {
        corpseSeen.set(i, { unit, owner, x, y, dir: corpseDir16(i, unit) });
      }
    } else if (corpseSeen.has(i)) {
      const seen = corpseSeen.get(i);
      corpseSeen.delete(i);
      if (seen.owner !== foeOwner() || fogAtWorld(seen.x, seen.y) === 2) {
        corpseSites.push({ ...seen, t0: now });
      }
    }
  }
}

function drawCorpse(site, now) {
  const key = `${site.unit}-die`;
  const spec = CORPSE_SPEC[site.unit];
  const age = now - site.t0;
  let im, frame;
  if (age < CORPSE_FALL_MS) {
    // The fall plays in the owner's colors.
    const red = site.owner === foeOwner() ? CORPSE_ART.red[key] : null;
    im = red || CORPSE_ART.img[key];
    frame = Math.min(CORPSE_FRAMES - 1,
      Math.floor(age / (CORPSE_FALL_MS / CORPSE_FRAMES)));
  } else {
    // Settled: washed out, last frame, fading with the site.
    im = CORPSE_ART.washed[key] || CORPSE_ART.img[key];
    frame = CORPSE_FRAMES - 1;
  }
  if (!unitArtReady(im)) return;
  const fadeStart = CORPSE_FADE_MS - 5000;
  const alpha = age > fadeStart
    ? Math.max(0, 1 - (age - fadeStart) / 5000) : 1;
  const [sx, sy] = worldToScreen(site.x, site.y);
  const k = (camS * 1.35) / 46;
  ctx.globalAlpha = alpha;
  ctx.drawImage(im, frame * spec.cw, site.dir * spec.ch, spec.cw, spec.ch,
    sx - spec.ax * k, sy - spec.ay * k, spec.cw * k, spec.ch * k);
  ctx.globalAlpha = 1;
}
// BLD-18: flame and HP-bar heights for the two tall 1×1
// structures, whose art rises well above the generic building
// line (world units above the footprint center). Kinds absent
// here use the size-based defaults at the call sites.
const TALL_FIRE_Y = { 10: 10.2, 11: 6.2, 15: 6.6 };
const TALL_BAR_Y = { 10: 11.8, 11: 8.0, 15: 8.2 };

// Package I (AI-09 / VIC-08): the King of the Hill Monument —
// original vector art: a stepped stone base and a tapering
// obelisk with a gold pyramidion, drawn in the footprint's
// isometric frame like every other building. While a player
// holds it (the building's owner byte, flipped by the sim's
// presence sweep) a pennant in the holder's cloth flies from
// the tip; while Gaia holds it the stone stands bare. The
// Monument is never under construction and never damaged, so
// no stage or fire treatment applies.
function drawMonument(b) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const half = (b.size * CS) / 2;
  shadow(sx, sy, half * 1.45 * camS);
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  const w = (r[0] - l[0]) / 2; // screen half-width of the footprint diamond
  const h = (bt[1] - t[1]) / 2; // screen half-height
  const lift = (pts, dy) => pts.map(([x, y]) => [x, y - dy]);
  // Bot-loop fix (2026-11-04): the tier-side calls below lift ONE
  // point, not a point list — feeding a single [x, y] to lift()
  // iterated the point itself and threw on the y number, killing
  // the frame loop (rAF is rescheduled only at the end of frame())
  // in every King of the Hill match: the match froze and ignored
  // all orders. lift1 is the single-point form.
  const lift1 = ([x, y], dy) => [x, y - dy];
  const scaled = (pts, f) => pts.map(([x, y]) => [sx + (x - sx) * f, sy + (y - sy) * f]);
  // Ground slab + two stepped tiers.
  poly([t, r, bt, l], '#6e6250');
  const slabA = scaled([t, r, bt, l], 0.82);
  poly([slabA[3], slabA[2], lift1(slabA[2], h * 0.30), lift1(slabA[3], h * 0.30)], '#7d7261');
  poly([slabA[1], slabA[2], lift1(slabA[2], h * 0.30), lift1(slabA[1], h * 0.30)], '#8d8271');
  poly(lift(slabA, h * 0.30), '#9a8f7c');
  const slabB = lift(scaled([t, r, bt, l], 0.56), h * 0.30);
  poly([slabB[3], slabB[2], lift1(slabB[2], h * 0.26), lift1(slabB[3], h * 0.26)], '#8d8271');
  poly([slabB[1], slabB[2], lift1(slabB[2], h * 0.26), lift1(slabB[1], h * 0.26)], '#9a8f7c');
  poly(lift(slabB, h * 0.26), '#a89d88');
  // The obelisk: two faces tapering to the pyramidion.
  const baseY = sy - h * 0.56;
  const bw = w * 0.30;
  const tipY = baseY - h * 2.5;
  const capY = tipY + h * 0.34;
  poly([[sx - bw, baseY], [sx, baseY + bw * 0.5], [sx, capY + bw * 0.08], [sx - bw * 0.16, capY]], '#a89d88');
  poly([[sx + bw, baseY], [sx, baseY + bw * 0.5], [sx, capY + bw * 0.08], [sx + bw * 0.16, capY]], '#8d8271');
  // Gold pyramidion.
  poly([[sx - bw * 0.16, capY], [sx + bw * 0.16, capY], [sx, tipY]], '#d8b34a');
  // The holder's pennant (owner 0 = first player, 2 = foe;
  // 1 = Gaia, bare stone).
  if (b.owner === 0 || b.owner === 2) {
    const cloth = b.owner === foeOwner() ? ENEMY_CLOTH : '#31579e';
    ctx.strokeStyle = '#3a2c1c';
    ctx.lineWidth = Math.max(1, 0.10 * camS);
    ctx.beginPath();
    ctx.moveTo(sx, tipY);
    ctx.lineTo(sx, tipY - h * 0.52);
    ctx.stroke();
    poly([[sx, tipY - h * 0.52], [sx + w * 0.30, tipY - h * 0.38], [sx, tipY - h * 0.24]], cloth);
  }
}

// A Fish Trap foundation (Water W2b): four posts rising out of
// the water and a progress bar — the completed trap is drawn by
// the node renderer instead (drawFishTrap), like the Farm.
function drawFishTrapFoundation(b) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const u = camS;
  ctx.strokeStyle = '#8a6844';
  ctx.lineWidth = Math.max(1, 0.22 * u);
  for (const [dx, dy] of [[-1.05, -0.5], [1.05, -0.5], [-1.05, 0.42], [1.05, 0.42]]) {
    ctx.beginPath();
    ctx.moveTo(sx + dx * u, sy + (dy - 0.55 * b.progress) * u);
    ctx.lineTo(sx + dx * u, sy + (dy + 0.25) * u);
    ctx.stroke();
  }
  progressBar(sx, sy - 2.2 * u, b.progress);
}

// G3-final (run #1114): the chimney wisp as a shared helper.
// drawBuilding's buildings breathe through it, and the Town
// Center — an ENTITY (KIND_TC) drawn by drawTC, never a
// sim.buildings() entry — calls it from its own draw branch
// (run #1113 diagnosis: the TC wisp was impossible by
// construction while the pass lived only in drawBuilding).
// Two-tone puffs (pale halo + grey core) rising 3.0 * camS on a
// slow 3000ms cycle; alpha/radius floors pinned by
// grounddetail.test.mjs. Presentation only, gated by the
// caller on Q.groundDetail.
function drawChimneyWisp(ax, topY, seedA) {
  const nowA = performance.now();
  for (let k = 0; k < 3; k++) {
    const cyc = ((nowA / 3000) + seedA * 0.07 + k / 3) % 1;
    const px = ax + Math.sin(seedA * 5 + k * 2.1) * 0.5 * camS
      + cyc * 1.1 * camS;
    const py = topY - cyc * 3.0 * camS;
    const r = (0.45 + cyc * 1.15) * camS;
    ctx.fillStyle = `rgba(232,235,238,${(0.38 * (1 - cyc * 0.55)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(96,104,114,${(0.42 * (1 - cyc)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBuilding(b, all) {
  if (b.kind === 24) {
    // Water W2b: a Fish Trap under construction (a completed
    // one is skipped by the render loop and drawn as a node).
    drawFishTrapFoundation(b);
  } else if (b.kind === 1) {
    // Farm under construction: bare tilled plot + progress bar.
    // (A completed farm is drawn by the node renderer instead.)
    // Shadow/bar offsets scale with the 3x3 field (Claudio
    // 2026-10-22): 3.4 * 1.5 = 5.1.
    const [sx, sy] = worldToScreen(b.x, b.y);
    shadow(sx, sy, 5.1 * camS);
    drawFarmPlot(b.x, b.y, null);
    progressBar(sx, sy - 5.1 * camS, b.progress);
  } else if (b.kind === 2) {
    drawBarracks(b);
  } else if (b.kind === 21) {
    drawMonument(b);
  } else if (isGateKind(b.kind)) {
    drawGate(b, all);
  } else if (b.kind === 9) {
    drawPalisade(b, all);
  } else if (b.kind === 14) {
    drawStoneWall(b, all);
  } else if (b.kind >= 3) {
    drawNewBuilding(b);
  } else {
    drawHouse(b);
  }
  // G3 ambient life (presentation only): a complete, undamaged
  // building breathes a chimney wisp; a foundation under
  // construction kicks up tan work-dust puffs at its base. Both
  // gated by Q.groundDetail (LOW sheds them, like every cosmetic
  // pass). Distinct from the dark damage smoke below (§10.3):
  // slower and smaller. The sim never sees any of it.
  // Legibility pass (run #1112): the first cut (alpha <= 0.20,
  // light grey on light roofs/grass, 2 puffs) was served and
  // code-verified but NOT seen in 5 min of live watching — the
  // same invisibility family as the old tree shake. The wisp is
  // now two-tone (pale halo + grey core) so it reads against
  // both roofs and sky/grass, with 3 puffs, larger radii and
  // alpha floors pinned by grounddetail.test.mjs.
  if (Q.groundDetail && b.kind !== 1 && b.kind !== 9 && b.kind !== 14) {
    const [ax, ay] = worldToScreen(b.x, b.y);
    const nowA = performance.now();
    const seedA = b.id * 1.71;
    if (b.complete && b.hpFrac > 0.999) {
      const topY = ay - (b.size === 3 ? 5.3
        : TALL_FIRE_Y[b.kind] ?? (b.size === 1 ? 2.4 : 4.2)) * camS;
      drawChimneyWisp(ax, topY, seedA);
    } else if (!b.complete) {
      // G3-final (run #1114): the dust is born at the FRONT
      // EDGE of the footprint (baseY = ay + b.size * camS, the
      // edge a player actually watches) instead of the base
      // centre, where the grey foundation slab swallowed it
      // (run #1113: never seen live on House/Barracks/Palisade).
      // Larger radius and a higher alpha floor, both pinned.
      const baseY = ay + b.size * camS;
      for (let k = 0; k < 3; k++) {
        const cyc = ((nowA / 1300) + seedA * 0.11 + k / 3) % 1;
        const px = ax + Math.sin(seedA * 9 + k * 2.7) * b.size * 0.9 * camS;
        const py = baseY - cyc * 1.8 * camS;
        const r = (0.55 + cyc * 1.30) * camS;
        ctx.fillStyle = `rgba(178,152,106,${(0.62 * (1 - cyc)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // Fire/smoke by damage fraction (milestone §10.3): complete,
  // non-farm buildings only — a foundation has nothing to burn.
  if (b.complete && b.kind !== 1) {
    const [fx, fy] = worldToScreen(b.x, b.y);
    drawBuildingFireAt(fx, fy - (b.size === 3 ? 5.3
      : TALL_FIRE_Y[b.kind] ?? (b.size === 1 ? 2.4 : 4.2)) * camS,
      b.size, b.hpFrac, b.id * 1.71);
  }
  // M5: a damaged building shows its HP above the roof — buildings
  // are attackable now, and their remaining health is information,
  // never stripped by the quality governor.
  // BLD-20: only once the building stands COMPLETE. A foundation's
  // HP rides the construction line by design (BLD-05), so the
  // "damaged" reading lit this bar on EVERY building under
  // construction, stacked a few pixels from its gold progress
  // bar — at high zoom the pair reads as one giant black slab,
  // and a wall line under construction wore a skyline of them
  // (Claudio's 2026-10-23 screenshot). DE shows no HP bar on a
  // foundation; the progress bar carries the state until the
  // building stands.
  if (b.complete && b.hpFrac < 0.999) {
    const [sx, sy] = worldToScreen(b.x, b.y);
    hpBar(sx, sy - (b.size === 3 ? 7.3
      : TALL_BAR_Y[b.kind] ?? (b.size === 1 ? 3.6 : 5.8)) * camS, b.hpFrac);
  }
}

// BLD-13/20 angle pass: a wall segment's neighbours pick its
// PIECE — the DE wall-piece rule. The landed draw had ONE panel
// per kind, mirrored for the other axis: straight billboards on
// every configuration, diagonals and corners read wrong to a DE
// eye (Claudio's live verdict 2026-10-23: the walls were shown
// "sem os ângulos que deveriam estar"). Now each segment is
// classified by its full 8-neighbour same-kind mask (wallPiece in
// play/walls.js) into a baked per-configuration piece — sloped
// middle sections, corner pieces turning through the tile, capped
// ends, T/cross junctions, diagonal arms — drawn in the tile's
// isometric frame (gen-wall-pieces.py; catalogue + audit in the
// study dossier's DE-WALL-PIECES-ADDENDUM).
function wallNeighbourMask(b, all) {
  const mask = { e: false, s: false, w: false, n: false, se: false, sw: false, ne: false, nw: false };
  for (const o of all || buildingList()) {
    if (o === b || o.kind !== b.kind) continue;
    const dx = o.cellX - b.cellX;
    const dy = o.cellY - b.cellY;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) continue;
    if (dx === 1 && dy === 0) mask.e = true;
    else if (dx === -1 && dy === 0) mask.w = true;
    else if (dx === 0 && dy === 1) mask.s = true;
    else if (dx === 0 && dy === -1) mask.n = true;
    else if (dx === 1 && dy === 1) mask.se = true;
    else if (dx === -1 && dy === 1) mask.sw = true;
    else if (dx === 1 && dy === -1) mask.ne = true;
    else if (dx === -1 && dy === -1) mask.nw = true;
  }
  return mask;
}

// wallPiece key -> BUILDING_ART suffix (pieces live under the
// family's key + 'Piece' + suffix).
const WALL_PIECE_ART = {
  midx: 'MidX', ende: 'EndE', endew: 'EndW', corneres: 'CornerES',
  corneren: 'CornerEN', cornerwn: 'CornerWN', tees: 'TeeS', teen: 'TeeN',
  cross: 'Cross', diagse: 'DiagSE', diagsw: 'DiagSW', diagnw: 'DiagNW',
  diagns: 'DiagNS', diagew: 'DiagEW',
  elbwse: 'ElbWSE', elbwne: 'ElbWNE', elbenw: 'ElbENW', elbesw: 'ElbESW',
};
// Construction reveal fractions for pieces without their own
// stage art — the stage thirds' own fractions (the palisade stage
// semantics), so a corner foundation rises in the same steps as a
// straight run does.
const WALL_STAGE_FRAC = [0.35, 0.65, 0.90];

// Draw one wall segment's art for its neighbour configuration.
// Returns true when art was drawn; the caller falls back to its
// vector draw otherwise. A segment with no neighbours at all
// ('single') keeps the family's established panel chain,
// untouched.
function drawWallPieceArt(b, all, sx, sy, half) {
  const famKey = BUILDING_ART_KEY[b.kind];
  const piece = wallPiece(wallNeighbourMask(b, all));
  let drawn = false;
  drawWallArt(piece.flip, sx, () => {
    if (piece.key === 'single') {
      if (!b.complete) {
        drawn = drawArtImage(buildingStageImage(b.kind, b.progress), sx, sy,
          CS * 1.12, half * 0.45, 1);
      }
      if (!drawn) {
        drawn = drawArtImage(BUILDING_ART.img[famKey], sx, sy,
          CS * 1.12, half * 0.45, b.complete ? 1 : b.progress);
      }
      return;
    }
    const pieceImg = BUILDING_ART.img[famKey + 'Piece' + WALL_PIECE_ART[piece.key]];
    if (b.complete) {
      drawn = drawArtImage(pieceImg, sx, sy, CS * 1.12, half * 0.45, 1);
      return;
    }
    const n = b.progress < 1 / 3 ? 1 : b.progress < 2 / 3 ? 2 : 3;
    if (piece.key === 'midx') {
      drawn = drawArtImage(BUILDING_ART.img[famKey + 'PieceMidXStage' + n], sx, sy,
        CS * 1.12, half * 0.45, 1);
    }
    if (!drawn) {
      drawn = drawArtImage(pieceImg, sx, sy, CS * 1.12, half * 0.45, WALL_STAGE_FRAC[n - 1]);
    }
  });
  return drawn;
}

// Run a wall segment's art draw, mirrored around the segment's
// screen center when its connections call for the flip.
function drawWallArt(flip, sx, draw) {
  if (!flip) {
    draw();
    return;
  }
  ctx.save();
  ctx.translate(2 * sx, 0);
  ctx.scale(-1, 1);
  draw();
  ctx.restore();
}

// A Gate (Package J, BLD-13): the wall family's segment art laid
// over the span's four cells — the family's own draw, fed
// pseudo-segments so the neighbour mask reads the span as one
// continuous run joining the real wall line on both sides. An
// OPEN gate (the derived state: an owner's unit at the gate and
// no foreign one) draws faded — its leaves stand open; closed,
// it reads as wall. A foundation wears the family's stage art
// per cell, progress bars included.
function drawGate(b, all) {
  const info = gateInfo().get(b.id) || { alongX: true, open: false };
  const famKind = WALL_OF_GATE[b.kind];
  const drawFam = famKind === 9 ? drawPalisade : drawStoneWall;
  const segs = [];
  for (let k = 0; k < 4; k++) {
    const cellX = b.cellX + (info.alongX ? k : 0);
    const cellY = b.cellY + (info.alongX ? 0 : k);
    segs.push({
      ...b, kind: famKind, cellX, cellY,
      x: -HALF + (cellX + 0.5) * CS, y: -HALF + (cellY + 0.5) * CS,
    });
  }
  const allPlus = (all || buildingList()).concat(segs);
  ctx.save();
  if (b.complete && info.open) ctx.globalAlpha = 0.45;
  for (const s of segs) drawFam(s, allPlus);
  ctx.restore();
}

// The Palisade Wall segment (BLD-13): one cell of sharpened
// timber stakes. Art follows the building contract, sized
// footprint × 1.12 like every other building — and since the
// angle pass, the art is the segment's neighbour-configuration
// PIECE (drawWallPieceArt): sloped runs, turning corners, capped
// ends, diagonal arms, in the tile's isometric frame. Last
// resort: the vector fence below, same palette, so a segment
// never renders as a foreign block.
function drawPalisade(b, all) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const half = CS / 2;
  shadow(sx, sy, half * 1.3 * camS);
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
  if (!drawWallPieceArt(b, all, sx, sy, half)) drawPalisadeVector(sx, sy, b);
  if (!b.complete) progressBar(sx, sy - 3.1 * camS, b.progress, CS * 0.9);
}

// The Stone Wall segment (BLD-20): one cell of coursed stone
// blocks — the palisade's draw contract with its own piece set
// and a stone-block vector fallback.
function drawStoneWall(b, all) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const half = CS / 2;
  shadow(sx, sy, half * 1.3 * camS);
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
  if (!drawWallPieceArt(b, all, sx, sy, half)) drawStoneWallVector(sx, sy, b);
  if (!b.complete) progressBar(sx, sy - 3.1 * camS, b.progress, CS * 0.9);
}

// Vector fallback for a stone wall segment: two staggered
// courses of ashlar blocks in the foundation gray's family,
// growing with construction progress.
function drawStoneWallVector(sx, sy, b) {
  const u = camS;
  const hgt = 2.6 * u * (b.complete ? 1 : Math.max(0.15, b.progress));
  const w = 1.9 * u;
  ctx.fillStyle = '#8d8578';
  ctx.fillRect(sx - w, sy - hgt, 2 * w, hgt);
  ctx.fillStyle = '#7c7568';
  ctx.fillRect(sx - w, sy - hgt, 2 * w, Math.max(1, hgt * 0.14));
  ctx.strokeStyle = '#5d574d';
  ctx.lineWidth = Math.max(1, 0.09 * u);
  ctx.beginPath();
  ctx.moveTo(sx - w, sy - hgt / 2);
  ctx.lineTo(sx + w, sy - hgt / 2);
  ctx.moveTo(sx - w * 0.33, sy - hgt);
  ctx.lineTo(sx - w * 0.33, sy - hgt / 2);
  ctx.moveTo(sx + w * 0.33, sy - hgt);
  ctx.lineTo(sx + w * 0.33, sy - hgt / 2);
  ctx.moveTo(sx, sy - hgt / 2);
  ctx.lineTo(sx, sy);
  ctx.stroke();
}

// Vector fallback for a palisade segment: five sharpened oak
// stakes across the cell on two darker rails, growing with
// construction progress.
function drawPalisadeVector(sx, sy, b) {
  const u = camS;
  const hgt = 2.3 * u * (b.complete ? 1 : Math.max(0.15, b.progress));
  const shades = ['#7a5230', '#8a5f36', '#6f4a2a', '#835831', '#75502e'];
  ctx.strokeStyle = '#5d4030';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  for (const f of [0.38, 0.68]) {
    ctx.beginPath();
    ctx.moveTo(sx - 1.8 * u, sy - hgt * f);
    ctx.lineTo(sx + 1.8 * u, sy - hgt * f);
    ctx.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const cx = sx + (i - 2) * 0.82 * u;
    const w = 0.34 * u;
    const tip = sy - hgt * (1 - Math.abs(i - 2) * 0.045);
    ctx.fillStyle = shades[i];
    ctx.beginPath();
    ctx.moveTo(cx - w, sy);
    ctx.lineTo(cx - w, tip + 0.34 * u);
    ctx.lineTo(cx, tip);
    ctx.lineTo(cx + w, tip + 0.34 * u);
    ctx.lineTo(cx + w, sy);
    ctx.closePath();
    ctx.fill();
  }
}

// The M6 buildings (Lumber Camp, Mill, Mining Camp, Archery Range,
// Stable, Blacksmith): the Base44 art over the foundation
// diamond (full when complete; while building, the construction
// stage frames, with the clip-reveal of the finished art as the
// fallback), sized to the footprint width × 1.12 like the Barracks
// placeholder contract. Fallback: the original vector draws in the
// Barracks' family — a block growing with progress in a per-kind
// palette, a small feature on completion, and the owner's pennant
// (red for the enemy, the M5 treatment; the art path draws the same
// image for both players, so no pennant there).
const NEW_BUILDING_STYLE = {
  3: { wall: '#8a6b42', wall2: '#6f5533', roof: '#5d4630' }, // Lumber Camp: timber
  4: { wall: '#b09a68', wall2: '#8f7a4e', roof: '#c9a86a' }, // Mill: pale timber
  5: { wall: '#9a8f6a', wall2: '#7a7050', roof: '#6b6248' }, // Mining Camp
  6: { wall: '#a3763f', wall2: '#82592c', roof: '#7a4a35' }, // Archery Range
  7: { wall: '#96684a', wall2: '#77503a', roof: '#5d4630' }, // Stable
  8: { wall: '#6f6f76', wall2: '#54545c', roof: '#3f3f45' }, // Blacksmith: dark stone
  10: { wall: '#8d8578', wall2: '#6e675c', roof: '#5d4630' }, // Watch Tower: pale stone
  25: { wall: '#8d8578', wall2: '#6e675c', roof: '#5d4630' }, // Guard Tower: the line's stone (BLD-18 completion)
  26: { wall: '#8d8578', wall2: '#6e675c', roof: '#5d4630' }, // Keep: the line's stone (BLD-18 completion)
  11: { wall: '#8a6b42', wall2: '#6f5533', roof: '#7a4a35' }, // Outpost: timber
  12: { wall: '#a3763f', wall2: '#82592c', roof: '#b03a2e' }, // Market: timber + red canvas
  13: { wall: '#a08b62', wall2: '#7d6a48', roof: '#5d4630' }, // Town Center: heavy timber + stone
  15: { wall: '#9b9587', wall2: '#7c7668', roof: '#5d564c' }, // Castle: pale stone keep (Castle P3a)
  16: { wall: '#a89a7c', wall2: '#8a7c60', roof: '#8c3f34' }, // University: ivory stone + deep red roof (Castle P3c)
  17: { wall: '#7a6248', wall2: '#5f4c36', roof: '#4a3b2a' }, // Siege Workshop: heavy dark timber (Castle P4a)
  20: { wall: '#b3a284', wall2: '#94835f', roof: '#7a5c2e' }, // Monastery: pale stone + bronze-gold roof (Castle P5a; kind 20 since the landing renumber — 18/19 are the gates)
  23: { wall: '#8a6b42', wall2: '#6f5533', roof: '#7a3e2c' }, // Dock: pier timber + rust-red roof (Water W1; fallback if the art has not landed)
};

function drawNewBuilding(b) {
  const [sx, sy] = worldToScreen(b.x, b.y);
  const half = (b.size * CS) / 2;
  shadow(sx, sy, half * 1.45 * camS);
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  poly([t, r, bt, l], b.complete ? 'rgba(0,0,0,0.12)' : '#8d8578');
  // Under construction: the dedicated stage frame on the finished
  // art's draw contract (the House rule); the clip-reveal below is
  // the fallback when a stage frame is not loaded.
  let artDrawn = false;
  if (!b.complete) {
    artDrawn = drawArtImage(buildingStageImage(b.kind, b.progress), sx, sy,
      b.size * CS * 1.12, half * 0.45, 1);
  }
  if (!artDrawn &&
    !drawArtImage(BUILDING_ART.img[BUILDING_ART_KEY[b.kind]], sx, sy,
      b.size * CS * 1.12, half * 0.45, b.complete ? 1 : b.progress)) {
    const st = NEW_BUILDING_STYLE[b.kind];
    const hgt = (b.size === 3 ? 3.2 : 2.1) * (b.complete ? 1 : b.progress) * camS;
    poly([l, bt, up(bt, hgt), up(l, hgt)], st.wall);
    poly([bt, r, up(r, hgt), up(bt, hgt)], st.wall2);
    if (b.complete) {
      poly([up(t, hgt), up(r, hgt), up(bt, hgt), up(l, hgt)], st.roof);
      drawBuildingFeature(b.kind, sx, sy, hgt);
      if (b.owner === foeOwner()) {
        // The enemy's pennant above the roof (M5's owner treatment).
        poly([[sx, sy - hgt - 1.9 * camS], [sx + 1.15 * camS, sy - hgt - 1.55 * camS],
          [sx, sy - hgt - 1.2 * camS]], ENEMY_COLOR);
        ctx.fillStyle = '#3a2c1c';
        ctx.fillRect(sx - 0.06 * camS, sy - hgt - 1.9 * camS, 0.12 * camS, 1.9 * camS);
      }
    }
  }
  if (!b.complete) progressBar(sx, sy - (b.size === 3 ? 6.4 : TALL_BAR_Y[b.kind] ?? 4.9) * camS,
    b.progress, b.size === 1 ? CS * 0.9 : 5);
}

// One small identifying feature per M6 building kind, drawn on the
// roof point (sx, sy - hgt): logs for the Lumber Camp, the Mill's
// sail cross, ore flecks for the Mining Camp, a target for the
// Range, a fence line for the Stable, a chimney with an ember for
// the Blacksmith.
function drawBuildingFeature(kind, sx, sy, hgt) {
  const u = camS;
  const top = sy - hgt;
  ctx.lineWidth = Math.max(1, 0.14 * u);
  if (kind === 3) {
    ctx.fillStyle = '#6f4f2a';
    for (const dx of [-1.5, -0.5, 0.5]) {
      ctx.beginPath();
      ctx.ellipse(sx + dx * u, top + 0.5 * u, 0.42 * u, 0.22 * u, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 4) {
    ctx.strokeStyle = '#e8dcc0';
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(sx, top - 0.9 * u);
      ctx.lineTo(sx + dx * 1.05 * u, top - 0.9 * u + dy * 1.05 * u);
      ctx.stroke();
    }
    ctx.fillStyle = '#5d4630';
    ctx.beginPath();
    ctx.arc(sx, top - 0.9 * u, 0.18 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 5) {
    ctx.fillStyle = '#ffd75e';
    for (const [dx, dy] of [[-1.1, 0.3], [0.1, 0.55], [1.15, 0.25]]) {
      ctx.beginPath();
      ctx.arc(sx + dx * u, top + dy * u, 0.17 * u, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 6) {
    ctx.strokeStyle = '#e8e8e8';
    ctx.beginPath();
    ctx.arc(sx + 1.5 * u, top + 0.4 * u, 0.55 * u, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#b03a2e';
    ctx.beginPath();
    ctx.arc(sx + 1.5 * u, top + 0.4 * u, 0.28 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 7) {
    ctx.strokeStyle = '#5d4630';
    for (const dy of [0.15, 0.6]) {
      ctx.beginPath();
      ctx.moveTo(sx - 1.9 * u, top + dy * u);
      ctx.lineTo(sx + 1.9 * u, top + dy * u);
      ctx.stroke();
    }
  } else if (kind === 8) {
    ctx.fillStyle = '#2e2e33';
    ctx.fillRect(sx + 0.9 * u, top - 0.95 * u, 0.5 * u, 0.95 * u);
    ctx.fillStyle = '#ff9a3c';
    ctx.beginPath();
    ctx.arc(sx - 0.8 * u, top + 0.45 * u, 0.2 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 10 || kind === 25 || kind === 26) {
    // The tower's arrow slit (the whole line, BLD-18 completion).
    ctx.fillStyle = '#2e2a24';
    ctx.fillRect(sx - 0.14 * u, top - 0.5 * u, 0.28 * u, 0.8 * u);
  } else if (kind === 15) {
    // The Castle's battlements: a row of stone merlons along the
    // roof point, with the keep's dark gate slit below center.
    ctx.fillStyle = '#6e675c';
    for (const dx of [-1.6, -0.8, 0, 0.8, 1.6]) {
      ctx.fillRect(sx + dx * u - 0.28 * u, top - 0.55 * u, 0.56 * u, 0.55 * u);
    }
    ctx.fillStyle = '#2e2a24';
    ctx.fillRect(sx - 0.22 * u, top + 0.35 * u, 0.44 * u, 0.85 * u);
  } else if (kind === 16) {
    // The University's pediment and columns: a gold open book
    // at the roof point over two pale columns (Castle P3c).
    ctx.fillStyle = '#d8b34a';
    ctx.beginPath();
    ctx.moveTo(sx - 0.5 * u, top - 0.62 * u);
    ctx.lineTo(sx, top - 0.38 * u);
    ctx.lineTo(sx + 0.5 * u, top - 0.62 * u);
    ctx.lineTo(sx + 0.5 * u, top - 0.18 * u);
    ctx.lineTo(sx, top - 0.42 * u);
    ctx.lineTo(sx - 0.5 * u, top - 0.18 * u);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e8e0cc';
    ctx.fillRect(sx - 1.05 * u, top + 0.1 * u, 0.3 * u, 0.9 * u);
    ctx.fillRect(sx + 0.75 * u, top + 0.1 * u, 0.3 * u, 0.9 * u);
  } else if (kind === 17) {
    // The Siege Workshop's mark: a battering log hung in its
    // frame at the roof point — the product on the roof
    // (Castle P4a).
    ctx.strokeStyle = '#3a2c1c';
    ctx.beginPath();
    ctx.moveTo(sx - 1.3 * u, top + 0.95 * u);
    ctx.lineTo(sx - 0.7 * u, top - 0.45 * u);
    ctx.lineTo(sx + 0.7 * u, top - 0.45 * u);
    ctx.lineTo(sx + 1.3 * u, top + 0.95 * u);
    ctx.stroke();
    ctx.fillStyle = '#8a6844';
    ctx.fillRect(sx - 1.05 * u, top + 0.18 * u, 2.1 * u, 0.34 * u);
    ctx.fillStyle = '#c8ccd2';
    ctx.fillRect(sx + 0.82 * u, top + 0.18 * u, 0.23 * u, 0.34 * u);
  } else if (kind === 20) {
    // The Monastery's dome and cross at the roof point
    // (Castle P5a; kind 20 since the landing renumber).
    ctx.fillStyle = '#7a5c2e';
    ctx.beginPath();
    ctx.arc(sx, top + 0.1 * u, 0.62 * u, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(sx - 0.07 * u, top - 0.85 * u, 0.14 * u, 0.5 * u);
    ctx.fillRect(sx - 0.3 * u, top - 0.68 * u, 0.6 * u, 0.13 * u);
  } else if (kind === 11) {
    // The outpost's lookout flag.
    ctx.fillStyle = '#3a2c1c';
    ctx.fillRect(sx - 0.05 * u, top - 1.1 * u, 0.1 * u, 1.1 * u);
    ctx.fillStyle = '#e8dcc0';
    ctx.beginPath();
    ctx.moveTo(sx, top - 1.1 * u);
    ctx.lineTo(sx + 0.7 * u, top - 0.9 * u);
    ctx.lineTo(sx, top - 0.7 * u);
    ctx.fill();
  }
}

// Gold selection ring under a unit (shared by every unit draw).
function drawSelRing(sx, sy, rWorld, color) {
  ctx.strokeStyle = color || '#ffcf4d';
  ctx.lineWidth = Math.max(1.5, camS * 0.22);
  ctx.beginPath();
  ctx.ellipse(sx, sy, rWorld * camS, (rWorld / 2) * camS, 0, 0, Math.PI * 2);
  ctx.stroke();
}

// Thin HP bar (green → red as HP falls), drawn above a damaged unit.
function hpBar(sx, sy, frac) {
  const w = 2.6 * camS;
  const h = Math.max(2, camS * 0.42);
  const x = sx - w / 2;
  const f = Math.max(0, Math.min(1, frac));
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x - 1, sy - 1, w + 2, h + 2);
  ctx.fillStyle = '#20261c';
  ctx.fillRect(x, sy, w, h);
  ctx.fillStyle = f > 0.5 ? '#7dd87d' : f > 0.25 ? '#e0a13c' : '#d84a35';
  ctx.fillRect(x, sy, w * f, h);
}

// The Villager's final vector figure, painted on an arbitrary
// context (the cached sprite below, or the frame canvas as the
// last resort). Shapes and colours are the pre-sprite fallback's
// own, verbatim: a single filled circle in the unit's palette
// colour (or the enemy colour) with a thin dark outline. The
// centre rides 1.15 u above the ground point, exactly where the
// fallback's `by` anchor put it.
function paintVillagerFigure(g, sx, sy, u, color) {
  const by = sy - 1.15 * u; // fallback body center
  g.fillStyle = color;
  g.beginPath();
  g.arc(sx, by, 0.85 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.4)';
  g.lineWidth = 1;
  g.stroke();
}

// Bot-loop H3b fix (2026-11-18): the figure above used to be
// painted straight onto the frame canvas as drawVillager's last
// fallback. The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so a
// Villager on this fallback could never be outlined or
// outline-picked behind a building. The fallback sits behind
// THREE sprite layers (the original sheet, the UNIT_ART poses,
// the CC0 placeholder sprite), so it only paints when none of
// them is drawable — but that is exactly the degraded state the
// record matters in (occorder2-build H3). Like the monk, the
// Castle cavalry, the Scout and the Spearman/Skirmisher before
// him, the figure is now painted ONCE into a cached sprite per
// fill colour (the 16-entry COLORS palette, or ENEMY_COLOR) and
// blitted with drawImage; the direct vector paint remains only
// for a canvas-less stub. Presentation only: sim and golden
// hash untouched.
const VILLAGER_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-0.85, 0.85] (the circle's rim), y [-2.0, -0.3] (circle
// top → bottom); the box below adds a small margin.
const VILLAGER_BOX = { x0: -1.1, y0: -2.25, w: 2.2, h: 2.4 };
const villagerSpriteCache = new Map(); // color -> canvas | null
function villagerSprite(color) {
  if (villagerSpriteCache.has(color)) return villagerSpriteCache.get(color);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(VILLAGER_BOX.w * VILLAGER_SPRITE_U);
    cv.height = Math.ceil(VILLAGER_BOX.h * VILLAGER_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintVillagerFigure(g, -VILLAGER_BOX.x0 * VILLAGER_SPRITE_U,
        -VILLAGER_BOX.y0 * VILLAGER_SPRITE_U, VILLAGER_SPRITE_U, color);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  villagerSpriteCache.set(color, cv);
  return cv;
}

function drawVillager(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const anim = updateVilAnim(i, wx, wy, performance.now());
  // Directional sheet first (the milestone standard); below it the
  // generated side-view frames, then the CC0 placeholder -> vector
  // chain, unchanged.
  const orig = drawOriginalVillager(anim, sx, sy);
  const ua = orig ? null : unitArtImage('villager', i, wx, wy);
  const art = ua ? drawUnitPose(ua.im, sx, sy, UNIT_ART_H.villager, ua.flip) : false;
  const spr = art || orig || drawSpriteH(SPRITES.villager, sx, sy, 2.4);
  const by = sy - 1.15 * u; // fallback body center / label anchor
  if (!spr) {
    const color = drawOwner === foeOwner() ? ENEMY_COLOR : COLORS[i % COLORS.length];
    const vspr = villagerSprite(color);
    if (vspr) {
      ctx.drawImage(vspr, sx + VILLAGER_BOX.x0 * u, sy + VILLAGER_BOX.y0 * u,
        VILLAGER_BOX.w * u, VILLAGER_BOX.h * u);
    } else {
      paintVillagerFigure(ctx, sx, sy, u, color);
    }
  }
  // The kind dot rides on the TRUE carry — the same state that
  // picks the cargo sheet: it appears with the load and is gone
  // the moment the deposit lands, never over empty hands.
  if (anim.carryRes) {
    // With a carry drawing the load is on the unit itself, so the
    // kind-colored dot rides above the bundle; otherwise above the head.
    const dotH = art ? (ua.action === 'carry' ? 3.05 : 2.8)
      : orig ? (anim.sheetUsed && anim.sheetUsed.startsWith('carry') ? 3.28 : 2.6) : spr ? 2.8 : 2.35;
    ctx.fillStyle = CARRY_COLORS[CARRY_DOT_KIND[anim.carryRes]];
    ctx.beginPath();
    ctx.arc(sx, sy - dotH * u, 0.4 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.stroke();
  }
  // Unit id label: debug-grade detail — idLabels is false at every
  // quality level (quality.js), so players never see internal ids;
  // this draw stays only as a manual debug override.
  if (Q.idLabels) {
    ctx.fillStyle = '#101010';
    ctx.font = `${Math.max(7, Math.round(u))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i), sx, spr ? sy + 0.5 * u : by);
  }
}

// --- M3 unit drawings (v1: clean original vectors) --------------------
// Flat shapes in the same painter family as the node vectors, drawn
// from the unit's ground point (sx, sy); the sprite pipeline replaces
// them piece by piece like it did the villager. No HP bar here — the
// painter loop adds it above any damaged unit.

function legs(sx, sy, u, dxs, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 0.22 * u);
  for (const dx of dxs) {
    ctx.beginPath();
    ctx.moveTo(sx + dx * u, sy - 0.55 * u);
    ctx.lineTo(sx + dx * u, sy);
    ctx.stroke();
  }
}

// The Scout's vector figure, painted on an arbitrary context
// (the cached sprite below, or the frame canvas as the last
// resort). Shapes and colours are the pre-sprite fallback's own,
// verbatim.
function paintScoutFigure(g, sx, sy, u, cloth) {
  paintLegsOn(g, sx, sy, u, [-0.75, -0.3, 0.45, 0.85], '#5d4630');
  g.fillStyle = '#8a6844'; // horse body
  g.beginPath();
  g.ellipse(sx, sy - 0.95 * u, 1.15 * u, 0.55 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#8a6844'; // neck
  g.lineWidth = 0.5 * u;
  g.beginPath();
  g.moveTo(sx + 0.85 * u, sy - 1.2 * u);
  g.lineTo(sx + 1.3 * u, sy - 1.75 * u);
  g.stroke();
  g.fillStyle = '#77572f'; // head
  g.beginPath();
  g.ellipse(sx + 1.45 * u, sy - 1.8 * u, 0.38 * u, 0.22 * u, 0.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = cloth; // rider torso (player color)
  g.beginPath();
  g.ellipse(sx - 0.05 * u, sy - 1.85 * u, 0.42 * u, 0.55 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // rider head
  g.beginPath();
  g.arc(sx - 0.05 * u, sy - 2.55 * u, 0.26 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#d8d8d8'; // spear, held diagonal
  g.lineWidth = Math.max(1, 0.14 * u);
  g.beginPath();
  g.moveTo(sx + 0.25 * u, sy - 2.5 * u);
  g.lineTo(sx + 1.05 * u, sy - 1.15 * u);
  g.stroke();
}

// Bot-loop occorder fix (2026-11-18): the figure above used to be
// stroked straight onto the frame canvas as drawScout's fallback.
// The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so a
// Scout on this fallback could never be outlined or
// outline-picked behind a building. The fallback is the Scout's
// ONLY non-DIR path while ATTACKING (the UNIT_ART set carries
// gallop/idle frames but no attack frames), which is exactly the
// hidden-attacker state: with the directional sheet unavailable
// the enemy Scout draining the Town Center lost its pick record,
// and right-clicks on it degraded to ground moves (bot-loop runs
// #420/#421; the stanceatk probe proved the sim itself executes
// the explicit Attack in every stance). Like the monk and the
// Castle cavalry before it, the figure is now painted ONCE into
// a cached sprite per cloth and blitted with drawImage; the
// direct vector paint remains only for a canvas-less stub.
// Presentation only: sim and golden hash untouched.
const SCOUT_SPRITE_U = 16; // cached-sprite pixels per world unit
const SCOUT_BOX = { x0: -1.4, y0: -3.05, w: 3.5, h: 3.2 };
const scoutSpriteCache = new Map(); // cloth -> canvas | null
function scoutSprite(cloth) {
  if (scoutSpriteCache.has(cloth)) return scoutSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(SCOUT_BOX.w * SCOUT_SPRITE_U);
    cv.height = Math.ceil(SCOUT_BOX.h * SCOUT_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintScoutFigure(g, -SCOUT_BOX.x0 * SCOUT_SPRITE_U,
        -SCOUT_BOX.y0 * SCOUT_SPRITE_U, SCOUT_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  scoutSpriteCache.set(cloth, cv);
  return cv;
}

function drawScout(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.2 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.5);
  const act = unitActionFor('scout', i, wx, wy);
  if (drawDirUnit('scout', act, sx, sy)) return;
  const ua = unitArtImage('scout', i, wx, wy, act);
  if (ua && drawUnitPose(ua.im, sx, sy, UNIT_ART_H.scout, ua.flip)) return;
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = scoutSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + SCOUT_BOX.x0 * u, sy + SCOUT_BOX.y0 * u,
      SCOUT_BOX.w * u, SCOUT_BOX.h * u);
  } else {
    paintScoutFigure(ctx, sx, sy, u, cloth);
  }
}

// Castle P2 cavalry draws (vector only — no art sheets exist
// for these kinds yet, so no art layer is consulted; the bodies
// follow drawScout's horse-and-rider construction, with each
// kind's own silhouette: the Knight in full armor with sword
// and shield, the Light Cavalry a leaner scout-line rider with
// a lance, the Cavalry Archer with a bow). Presentation only.
//
// Bot-loop fix (2026-11-02): like the monk (f217c5e), the
// figure is painted ONCE into a cached offscreen sprite per
// (variant, cloth) and blitted with drawImage. The pure-vector
// original recorded no drawImage calls, so the INF-12
// occlusion pass (recordFrameSprites / drawOccludedOutlines)
// skipped these units outright (`if (!it.calls.length)
// continue;`) and they never received the owner-colour
// silhouette when a building hid them. The figure is fully
// static — no walk/attack animation state feeds it (the legs
// are fixed strokes, exactly as drawn before) — so a cached
// sprite is frame-equivalent. Shapes and colours identical;
// only the paint path changes. Sim untouched.
const CAVALRY_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.17, 1.85] (shield edge → horse head), y [-2.81, 0]
// (rider head top → feet); the box below adds a small margin.
const CAVALRY_BOX = { x0: -1.4, y0: -3.05, w: 3.5, h: 3.2 };
const cavalrySpriteCache = new Map(); // `${variant}|${cloth}` -> canvas | null
function paintLegsOn(g, sx, sy, u, dxs, color) {
  g.strokeStyle = color;
  g.lineWidth = Math.max(1, 0.22 * u);
  for (const dx of dxs) {
    g.beginPath();
    g.moveTo(sx + dx * u, sy - 0.55 * u);
    g.lineTo(sx + dx * u, sy);
    g.stroke();
  }
}
function paintCavalryFigure(g, sx, sy, u, variant, cloth) {
  paintLegsOn(g, sx, sy, u, [-0.75, -0.3, 0.45, 0.85], '#5d4630');
  g.fillStyle = variant === 'knight' ? '#6e6258' : '#8a6844'; // horse body (armored barding tone for the Knight)
  g.beginPath();
  g.ellipse(sx, sy - 0.95 * u, 1.15 * u, 0.55 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = g.fillStyle; // neck
  g.lineWidth = 0.5 * u;
  g.beginPath();
  g.moveTo(sx + 0.85 * u, sy - 1.2 * u);
  g.lineTo(sx + 1.3 * u, sy - 1.75 * u);
  g.stroke();
  g.fillStyle = '#77572f'; // head
  g.beginPath();
  g.ellipse(sx + 1.45 * u, sy - 1.8 * u, 0.38 * u, 0.22 * u, 0.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = variant === 'knight' ? '#b9bec6' : cloth; // rider: steel armor (Knight) or player color
  g.beginPath();
  g.ellipse(sx - 0.05 * u, sy - 1.85 * u, 0.42 * u, 0.55 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = variant === 'knight' ? '#9aa1ab' : '#e8c39a'; // head / helm
  g.beginPath();
  g.arc(sx - 0.05 * u, sy - 2.55 * u, 0.26 * u, 0, Math.PI * 2);
  g.fill();
  if (variant === 'cavarcher') {
    g.strokeStyle = '#8a6844'; // bow
    g.lineWidth = Math.max(1, 0.13 * u);
    g.beginPath();
    g.arc(sx + 0.75 * u, sy - 1.9 * u, 0.55 * u, -1.1, 1.1);
    g.stroke();
  } else if (variant === 'knight') {
    g.strokeStyle = '#d8d8d8'; // sword, held diagonal
    g.lineWidth = Math.max(1, 0.16 * u);
    g.beginPath();
    g.moveTo(sx + 0.25 * u, sy - 2.4 * u);
    g.lineTo(sx + 1.0 * u, sy - 1.2 * u);
    g.stroke();
    g.fillStyle = cloth; // shield (player color)
    g.beginPath();
    g.arc(sx - 0.75 * u, sy - 1.6 * u, 0.42 * u, 0, Math.PI * 2);
    g.fill();
  } else {
    g.strokeStyle = '#d8d8d8'; // lance, held diagonal (Light Cavalry)
    g.lineWidth = Math.max(1, 0.12 * u);
    g.beginPath();
    g.moveTo(sx + 0.2 * u, sy - 2.6 * u);
    g.lineTo(sx + 1.15 * u, sy - 1.05 * u);
    g.stroke();
  }
}
function cavalrySprite(variant, cloth) {
  const key = `${variant}|${cloth}`;
  if (cavalrySpriteCache.has(key)) return cavalrySpriteCache.get(key);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(CAVALRY_BOX.w * CAVALRY_SPRITE_U);
    cv.height = Math.ceil(CAVALRY_BOX.h * CAVALRY_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintCavalryFigure(g, -CAVALRY_BOX.x0 * CAVALRY_SPRITE_U,
        -CAVALRY_BOX.y0 * CAVALRY_SPRITE_U, CAVALRY_SPRITE_U, variant, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  cavalrySpriteCache.set(key, cv);
  return cv;
}
function drawCavalry(i, wx, wy, variant) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.2 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.5);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = cavalrySprite(variant, cloth);
  if (spr) {
    ctx.drawImage(spr, sx + CAVALRY_BOX.x0 * u, sy + CAVALRY_BOX.y0 * u,
      CAVALRY_BOX.w * u, CAVALRY_BOX.h * u);
  } else {
    paintCavalryFigure(ctx, sx, sy, u, variant, cloth);
  }
}
function drawKnight(i, wx, wy) { drawCavalry(i, wx, wy, 'knight'); }
function drawLightCavalry(i, wx, wy) { drawCavalry(i, wx, wy, 'lightcav'); }
function drawCavalryArcher(i, wx, wy) { drawCavalry(i, wx, wy, 'cavarcher'); }

// The Petard (Castle P3a, CMB-17): original vector figure — a
// runner in a plain tunic hauling the dark powder barrel that
// is his whole identity, fuse spark on top. No sprite set ships
// for him yet; this is his draw, not a fallback.
//
// Bot-loop fix (2026-11-02): painted ONCE into a cached
// offscreen sprite per tunic colour and blitted with drawImage,
// following the monk fix (f217c5e) — the pure-vector original
// recorded no drawImage calls, so the INF-12 occlusion pass
// skipped him (`if (!it.calls.length) continue;`) and he never
// got the owner-colour silhouette behind a building. The
// figure is fully static (the fuse spark is a fixed dot, not
// time-animated), so the cached sprite is frame-equivalent.
// Shapes and colours identical; sim untouched.
const PETARD_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-0.6, 1.07] (tunic edge → barrel edge), y [-2.23, 0]
// (head top → feet); the box below adds a small margin.
const PETARD_BOX = { x0: -0.85, y0: -2.5, w: 2.15, h: 2.65 };
const petardSpriteCache = new Map(); // tunic colour -> canvas | null
function paintPetardFigure(g, sx, sy, u, cloth) {
  g.fillStyle = cloth; // tunic (player color)
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.6 * u, 0.78 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // head
  g.beginPath();
  g.arc(sx, sy - 1.9 * u, 0.33 * u, 0, Math.PI * 2);
  g.fill();
  // The barrel, carried in front: dark staves, iron bands.
  g.fillStyle = '#4a3826';
  g.beginPath();
  g.ellipse(sx + 0.55 * u, sy - 0.95 * u, 0.52 * u, 0.62 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#2e2a24';
  g.lineWidth = Math.max(1, 0.11 * u);
  for (const dy of [-0.3, 0.18]) {
    g.beginPath();
    g.ellipse(sx + 0.55 * u, sy - 0.95 * u + dy * u, 0.52 * u, 0.62 * u, 0, -0.5, 0.5);
    g.stroke();
  }
  // The fuse spark.
  g.fillStyle = '#ffb347';
  g.beginPath();
  g.arc(sx + 0.55 * u, sy - 1.72 * u, 0.13 * u, 0, Math.PI * 2);
  g.fill();
}
function petardSprite(cloth) {
  if (petardSpriteCache.has(cloth)) return petardSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(PETARD_BOX.w * PETARD_SPRITE_U);
    cv.height = Math.ceil(PETARD_BOX.h * PETARD_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintPetardFigure(g, -PETARD_BOX.x0 * PETARD_SPRITE_U,
        -PETARD_BOX.y0 * PETARD_SPRITE_U, PETARD_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  petardSpriteCache.set(cloth, cv);
  return cv;
}
function drawPetard(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = petardSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + PETARD_BOX.x0 * u, sy + PETARD_BOX.y0 * u,
      PETARD_BOX.w * u, PETARD_BOX.h * u);
  } else {
    paintPetardFigure(ctx, sx, sy, u, cloth);
  }
}

// The Battering Ram (Castle P4a, GAR-10): original vector
// figure — a great iron-capped log slung by chains in a timber
// A-frame on four wheels, under a pitched hide roof. No sprite
// set ships for it yet; this is its draw, not a fallback.
//
// Bot-loop fix (2026-11-02): painted ONCE into a cached
// offscreen sprite per roof colour and blitted with drawImage,
// following the monk fix (f217c5e) — the pure-vector original
// recorded no drawImage calls, so the INF-12 occlusion pass
// skipped it (`if (!it.calls.length) continue;`) and it never
// got the owner-colour silhouette behind a building. The
// figure is fully static, so the cached sprite is
// frame-equivalent. Shapes and colours identical; sim
// untouched.
const RAM_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.55, 1.55] (roof edges), y [-2.95, 0.06] (roof apex →
// wheel bottoms); the box below adds a small margin.
const RAM_BOX = { x0: -1.8, y0: -3.2, w: 3.6, h: 3.4 };
const ramSpriteCache = new Map(); // roof colour -> canvas | null
function paintBatteringRamFigure(g, sx, sy, u, roof) {
  // Wheels: two dark discs at the frame's feet.
  g.fillStyle = '#2e2418';
  for (const dx of [-1.15, 1.15]) {
    g.beginPath();
    g.arc(sx + dx * u, sy - 0.28 * u, 0.34 * u, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The A-frame legs.
  g.strokeStyle = '#5f4c36';
  g.lineWidth = Math.max(1.2, 0.22 * u);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(sx + s * 1.35 * u, sy - 0.35 * u);
    g.lineTo(sx + s * 0.35 * u, sy - 2.2 * u);
    g.stroke();
  }
  // The pitched roof over the frame (the ram's hide cover).
  g.fillStyle = roof;
  g.beginPath();
  g.moveTo(sx - 1.55 * u, sy - 2.05 * u);
  g.lineTo(sx, sy - 2.95 * u);
  g.lineTo(sx + 1.55 * u, sy - 2.05 * u);
  g.closePath();
  g.fill();
  // The log, slung level under the apex, iron cap at the head.
  g.fillStyle = '#8a6844';
  g.fillRect(sx - 1.3 * u, sy - 1.55 * u, 2.35 * u, 0.5 * u);
  g.fillStyle = '#c8ccd2';
  g.fillRect(sx + 1.05 * u, sy - 1.55 * u, 0.3 * u, 0.5 * u);
  // The sling chains from the apex to the log.
  g.strokeStyle = '#3a3a40';
  g.lineWidth = Math.max(1, 0.09 * u);
  for (const dx of [-0.7, 0.55]) {
    g.beginPath();
    g.moveTo(sx, sy - 2.35 * u);
    g.lineTo(sx + dx * u, sy - 1.58 * u);
    g.stroke();
  }
}
function batteringRamSprite(roof) {
  if (ramSpriteCache.has(roof)) return ramSpriteCache.get(roof);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(RAM_BOX.w * RAM_SPRITE_U);
    cv.height = Math.ceil(RAM_BOX.h * RAM_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintBatteringRamFigure(g, -RAM_BOX.x0 * RAM_SPRITE_U,
        -RAM_BOX.y0 * RAM_SPRITE_U, RAM_SPRITE_U, roof);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  ramSpriteCache.set(roof, cv);
  return cv;
}
function drawBatteringRam(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.9 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 2.1);
  const roof = drawOwner === foeOwner() ? '#7c3f34' : '#6b6248';
  const spr = batteringRamSprite(roof);
  if (spr) {
    ctx.drawImage(spr, sx + RAM_BOX.x0 * u, sy + RAM_BOX.y0 * u,
      RAM_BOX.w * u, RAM_BOX.h * u);
  } else {
    paintBatteringRamFigure(ctx, sx, sy, u, roof);
  }
}

// The Mangonel (Castle P4b): original vector figure — a timber
// frame on two big spoked wheels, its long throwing arm cocked
// up over the frame with a sling and stone at the tip, a rope
// coil and a spare stone at its feet. The owner's color rides
// the cloth draped on the frame's side, as with its siege kin.
//
// Bot-loop fix (2026-11-02): painted ONCE into a cached
// offscreen sprite per cloth colour and blitted with drawImage,
// following the monk fix (f217c5e) — the pure-vector original
// recorded no drawImage calls, so the INF-12 occlusion pass
// skipped it (`if (!it.calls.length) continue;`) and it never
// got the owner-colour silhouette behind a building. The arm
// is drawn in its fixed cocked pose (no firing animation state
// feeds this draw), so the cached sprite is frame-equivalent.
// Shapes and colours identical; sim untouched.
const MANGONEL_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.72, 1.74] (sling stone → spare stone), y [-3.05, 0.06]
// (arm tip → wheel bottoms); the box below adds a small margin.
const MANGONEL_BOX = { x0: -1.95, y0: -3.3, w: 3.9, h: 3.5 };
const mangonelSpriteCache = new Map(); // cloth colour -> canvas | null
function paintMangonelFigure(g, sx, sy, u, cloth) {
  // Wheels: two large dark discs with hub dots.
  g.fillStyle = '#2e2418';
  for (const dx of [-1.05, 1.05]) {
    g.beginPath();
    g.arc(sx + dx * u, sy - 0.42 * u, 0.46 * u, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#8a6844';
  for (const dx of [-1.05, 1.05]) {
    g.beginPath();
    g.arc(sx + dx * u, sy - 0.42 * u, 0.15 * u, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The frame: two uprights and a crossbeam at axle height.
  g.strokeStyle = '#5f4c36';
  g.lineWidth = Math.max(1.2, 0.24 * u);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(sx + s * 1.05 * u, sy - 0.45 * u);
    g.lineTo(sx + s * 0.55 * u, sy - 1.85 * u);
    g.stroke();
  }
  g.fillStyle = '#6d543a';
  g.fillRect(sx - 1.25 * u, sy - 1.0 * u, 2.5 * u, 0.34 * u);
  // The owner's cloth on the frame's side.
  g.fillStyle = cloth;
  g.fillRect(sx - 0.62 * u, sy - 1.0 * u, 1.24 * u, 0.55 * u);
  // The throwing arm, cocked up to the left, pivot at the
  // frame's top: butt with its counterweight low-right, long
  // end high-left with the sling cup and its stone.
  g.strokeStyle = '#8a6844';
  g.lineWidth = Math.max(1.2, 0.26 * u);
  g.beginPath();
  g.moveTo(sx + 0.75 * u, sy - 1.35 * u);
  g.lineTo(sx - 1.35 * u, sy - 3.05 * u);
  g.stroke();
  g.fillStyle = '#4a4234';
  g.fillRect(sx + 0.62 * u, sy - 1.62 * u, 0.5 * u, 0.55 * u);
  // The sling: two cords from the arm's tip to the cupped stone.
  g.strokeStyle = '#3a3a40';
  g.lineWidth = Math.max(1, 0.08 * u);
  g.beginPath();
  g.moveTo(sx - 1.35 * u, sy - 3.05 * u);
  g.lineTo(sx - 1.78 * u, sy - 2.62 * u);
  g.moveTo(sx - 1.35 * u, sy - 3.05 * u);
  g.lineTo(sx - 1.05 * u, sy - 2.5 * u);
  g.stroke();
  g.fillStyle = '#6e6e73';
  g.beginPath();
  g.arc(sx - 1.42 * u, sy - 2.48 * u, 0.3 * u, 0, 0, Math.PI * 2);
  g.fill();
  // A spare stone at the frame's foot.
  g.fillStyle = '#5b5b60';
  g.beginPath();
  g.arc(sx + 1.5 * u, sy - 0.18 * u, 0.24 * u, 0, 0, Math.PI * 2);
  g.fill();
}
function mangonelSprite(cloth) {
  if (mangonelSpriteCache.has(cloth)) return mangonelSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(MANGONEL_BOX.w * MANGONEL_SPRITE_U);
    cv.height = Math.ceil(MANGONEL_BOX.h * MANGONEL_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintMangonelFigure(g, -MANGONEL_BOX.x0 * MANGONEL_SPRITE_U,
        -MANGONEL_BOX.y0 * MANGONEL_SPRITE_U, MANGONEL_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  mangonelSpriteCache.set(cloth, cv);
  return cv;
}
function drawMangonel(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 2.0 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 2.2);
  const cloth = drawOwner === foeOwner() ? '#a03a2c' : '#2c5ea0';
  const spr = mangonelSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + MANGONEL_BOX.x0 * u, sy + MANGONEL_BOX.y0 * u,
      MANGONEL_BOX.w * u, MANGONEL_BOX.h * u);
  } else {
    paintMangonelFigure(ctx, sx, sy, u, cloth);
  }
}

// The Scorpion (Castle P4c, PRJ-09): original vector figure —
// a low wheeled ballista: two spoked wheels under a long
// timber frame, a horizontal trough with a long loaded bolt,
// and the torsion bow arms at the front with their string.
// Painted through the same cached-sprite path as the Mangonel
// and the Monk, so the INF-12 occlusion pass records its
// drawImage and the owner-colour silhouette shows behind
// buildings exactly like its workshop kin.
const SCORPION_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-2.05, 1.95] (bow tip → winch), y [-2.0, 0] (bow top →
// wheel bottom); the box below adds a small margin.
const SCORPION_BOX = { x0: -2.2, y0: -2.15, w: 4.4, h: 2.35 };
const scorpionSpriteCache = new Map(); // cloth colour -> canvas | null
function paintScorpionFigure(g, sx, sy, u, cloth) {
  // The wheels: two dark spoked wheels under the frame.
  for (const s of [-1, 1]) {
    g.fillStyle = '#4a3826';
    g.beginPath();
    g.arc(sx + s * 1.1 * u, sy - 0.55 * u, 0.55 * u, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#8a6844';
    g.lineWidth = Math.max(1, 0.09 * u);
    for (const a of [0, Math.PI / 2]) {
      g.beginPath();
      g.moveTo(sx + (s * 1.1 - 0.42 * Math.cos(a)) * u, sy + (-0.55 - 0.42 * Math.sin(a)) * u);
      g.lineTo(sx + (s * 1.1 + 0.42 * Math.cos(a)) * u, sy + (-0.55 + 0.42 * Math.sin(a)) * u);
      g.stroke();
    }
    g.fillStyle = '#2e2115';
    g.beginPath();
    g.arc(sx + s * 1.1 * u, sy - 0.55 * u, 0.14 * u, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The frame: a long low base beam on two short posts.
  g.fillStyle = '#6d543a';
  g.fillRect(sx - 1.75 * u, sy - 1.12 * u, 3.5 * u, 0.3 * u);
  g.fillStyle = '#5f4c36';
  g.fillRect(sx - 1.35 * u, sy - 0.95 * u, 0.28 * u, 0.28 * u);
  g.fillRect(sx + 1.05 * u, sy - 0.95 * u, 0.28 * u, 0.28 * u);
  // The owner's cloth hung on the frame's side.
  g.fillStyle = cloth;
  g.fillRect(sx - 0.55 * u, sy - 0.82 * u, 1.1 * u, 0.45 * u);
  // The trough: a thick slider beam running the frame's length,
  // rising slightly toward the bow at the front (left).
  g.strokeStyle = '#8a6844';
  g.lineWidth = Math.max(1.2, 0.26 * u);
  g.beginPath();
  g.moveTo(sx + 1.6 * u, sy - 1.28 * u);
  g.lineTo(sx - 1.6 * u, sy - 1.52 * u);
  g.stroke();
  // The loaded bolt along the trough, iron tip at the front.
  g.strokeStyle = '#c9c2b4';
  g.lineWidth = Math.max(1, 0.09 * u);
  g.beginPath();
  g.moveTo(sx + 1.35 * u, sy - 1.36 * u);
  g.lineTo(sx - 1.85 * u, sy - 1.6 * u);
  g.stroke();
  g.fillStyle = '#3a3a40';
  g.beginPath();
  g.moveTo(sx - 1.85 * u, sy - 1.6 * u);
  g.lineTo(sx - 1.62 * u, sy - 1.7 * u);
  g.lineTo(sx - 1.66 * u, sy - 1.48 * u);
  g.closePath();
  g.fill();
  // The torsion bow: two arms sweeping forward from the frame's
  // front, and the string between their tips, behind the bolt.
  g.strokeStyle = '#5f4c36';
  g.lineWidth = Math.max(1.2, 0.2 * u);
  g.beginPath();
  g.moveTo(sx - 1.45 * u, sy - 1.5 * u);
  g.quadraticCurveTo(sx - 1.95 * u, sy - 1.75 * u, sx - 1.98 * u, sy - 1.98 * u);
  g.moveTo(sx - 1.45 * u, sy - 1.5 * u);
  g.quadraticCurveTo(sx - 1.9 * u, sy - 1.2 * u, sx - 1.82 * u, sy - 1.02 * u);
  g.stroke();
  g.strokeStyle = '#d8d2c2';
  g.lineWidth = Math.max(1, 0.06 * u);
  g.beginPath();
  g.moveTo(sx - 1.98 * u, sy - 1.98 * u);
  g.lineTo(sx - 1.7 * u, sy - 1.55 * u);
  g.lineTo(sx - 1.82 * u, sy - 1.02 * u);
  g.stroke();
  // The winch at the stock's rear: a small drum and handle.
  g.fillStyle = '#4a3826';
  g.beginPath();
  g.arc(sx + 1.68 * u, sy - 1.32 * u, 0.17 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#4a3826';
  g.lineWidth = Math.max(1, 0.08 * u);
  g.beginPath();
  g.moveTo(sx + 1.68 * u, sy - 1.32 * u);
  g.lineTo(sx + 1.9 * u, sy - 1.55 * u);
  g.stroke();
}
function scorpionSprite(cloth) {
  if (scorpionSpriteCache.has(cloth)) return scorpionSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(SCORPION_BOX.w * SCORPION_SPRITE_U);
    cv.height = Math.ceil(SCORPION_BOX.h * SCORPION_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintScorpionFigure(g, -SCORPION_BOX.x0 * SCORPION_SPRITE_U,
        -SCORPION_BOX.y0 * SCORPION_SPRITE_U, SCORPION_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  scorpionSpriteCache.set(cloth, cv);
  return cv;
}
function drawScorpion(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 2.0 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 2.2);
  const cloth = drawOwner === foeOwner() ? '#a03a2c' : '#2c5ea0';
  const spr = scorpionSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + SCORPION_BOX.x0 * u, sy + SCORPION_BOX.y0 * u,
      SCORPION_BOX.w * u, SCORPION_BOX.h * u);
  } else {
    paintScorpionFigure(ctx, sx, sy, u, cloth);
  }
}

// The Monk (Castle P5a, MNK-10): original vector figure — a
// hooded brown robe with the owner's sash, a staff topped by
// a small gold cross. The monk carries no weapon (CLS-08);
// its silhouette is the robe and the staff.
//
// Bot-loop fix (2026-11-02): the figure is painted ONCE into a
// cached offscreen sprite per sash colour and blitted with
// drawImage, instead of stroking the vector shapes straight
// onto the frame canvas every frame. The INF-12 occlusion pass
// (recordFrameSprites / drawOccludedOutlines) can only see
// units whose draw records drawImage calls — a call-less item
// is skipped (`if (!it.calls.length) continue;`) — so the
// pure-vector monk NEVER received the owner-colour silhouette
// every sprite unit gets when a building hides it. That is
// exactly the live defect: a trained monk spawns on the first
// free ring cell (the NW corner, behind the Monastery), the
// building paints over him, and with no silhouette the player
// sees only the hood tip and staff cross peeking above the
// roof — four live sessions read it as "Train Monk does
// nothing". The sprite carries the identical shapes/colours;
// only the paint path changes. Sim untouched.
const MONK_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-0.62, 0.91] (robe edge → staff cross), y [-2.62, 0]
// (cross top → feet); the box below adds a small margin.
// The Relic (Castle P5d, MNK-09): a small golden reliquary on a
// stone pedestal — an original vector prop in the monk/trade-cart
// figure family, painted once into a cached sprite (the INF-12
// occlusion pass needs the drawImage, per the trade-cart fix) and
// blitted like the monk. The same figure, scaled down, is the
// prop drawMonk holds over a carrying monk's head.
const RELIC_SPRITE_U = 16; // cached-sprite pixels per world unit
const RELIC_BOX = { x0: -0.7, y0: -2.05, w: 1.4, h: 2.2 };
let relicSpriteCache = null; // canvas | null (one figure, no variants)
function paintRelicFigure(g, sx, sy, u) {
  // The pedestal: a plain stone block the shrine stands on.
  g.fillStyle = '#8d8578';
  g.fillRect(sx - 0.52 * u, sy - 0.34 * u, 1.04 * u, 0.34 * u);
  g.fillStyle = '#6f695e';
  g.fillRect(sx - 0.6 * u, sy - 0.1 * u, 1.2 * u, 0.1 * u);
  // The shrine: a gold casket with a darker lid line.
  g.fillStyle = '#c9a227';
  g.fillRect(sx - 0.42 * u, sy - 1.18 * u, 0.84 * u, 0.84 * u);
  g.strokeStyle = '#7a5c14';
  g.lineWidth = Math.max(1, 0.07 * u);
  g.strokeRect(sx - 0.42 * u, sy - 1.18 * u, 0.84 * u, 0.84 * u);
  g.fillStyle = '#e8c95a';
  g.fillRect(sx - 0.42 * u, sy - 1.18 * u, 0.84 * u, 0.18 * u);
  // The cross on the casket's face.
  g.fillStyle = '#7a5c14';
  g.fillRect(sx - 0.05 * u, sy - 0.92 * u, 0.1 * u, 0.44 * u);
  g.fillRect(sx - 0.19 * u, sy - 0.8 * u, 0.38 * u, 0.09 * u);
  // The finial cross crowning the shrine.
  g.fillStyle = '#c9a227';
  g.fillRect(sx - 0.05 * u, sy - 1.62 * u, 0.1 * u, 0.44 * u);
  g.fillRect(sx - 0.19 * u, sy - 1.5 * u, 0.38 * u, 0.09 * u);
}
function relicSprite() {
  if (relicSpriteCache !== null) return relicSpriteCache;
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(RELIC_BOX.w * RELIC_SPRITE_U);
    cv.height = Math.ceil(RELIC_BOX.h * RELIC_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintRelicFigure(g, -RELIC_BOX.x0 * RELIC_SPRITE_U,
        -RELIC_BOX.y0 * RELIC_SPRITE_U, RELIC_SPRITE_U);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  relicSpriteCache = cv;
  return cv;
}
function drawRelic(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.8 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.1);
  const spr = relicSprite();
  if (spr) {
    ctx.drawImage(spr, sx + RELIC_BOX.x0 * u, sy + RELIC_BOX.y0 * u,
      RELIC_BOX.w * u, RELIC_BOX.h * u);
  } else {
    paintRelicFigure(ctx, sx, sy, u);
  }
}

const MONK_BOX = { x0: -0.85, y0: -3.0, w: 1.9, h: 3.15 };
const monkSpriteCache = new Map(); // sash colour -> canvas | null
function paintMonkFigure(g, sx, sy, u, sash) {
  // The staff, planted at his right side.
  g.strokeStyle = '#4a3826';
  g.lineWidth = Math.max(1, 0.13 * u);
  g.beginPath();
  g.moveTo(sx + 0.72 * u, sy - 0.1 * u);
  g.lineTo(sx + 0.72 * u, sy - 2.35 * u);
  g.stroke();
  g.fillStyle = '#d8b34a'; // the staff's gold cross
  g.fillRect(sx + 0.65 * u, sy - 2.62 * u, 0.14 * u, 0.42 * u);
  g.fillRect(sx + 0.53 * u, sy - 2.5 * u, 0.38 * u, 0.11 * u);
  // The robe: a plain brown bell.
  g.fillStyle = '#6b4a2e';
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.62 * u, 0.82 * u, 0, 0, Math.PI * 2);
  g.fill();
  // The owner's sash across the chest.
  g.strokeStyle = sash;
  g.lineWidth = Math.max(1, 0.2 * u);
  g.beginPath();
  g.moveTo(sx - 0.38 * u, sy - 1.25 * u);
  g.lineTo(sx + 0.38 * u, sy - 0.6 * u);
  g.stroke();
  // The hood, and the face in its shadow.
  g.fillStyle = '#54381f';
  g.beginPath();
  g.arc(sx, sy - 1.92 * u, 0.4 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a';
  g.beginPath();
  g.arc(sx, sy - 1.88 * u, 0.27 * u, 0, 0, Math.PI * 2);
  g.fill();
}
function monkSprite(sash) {
  if (monkSpriteCache.has(sash)) return monkSpriteCache.get(sash);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(MONK_BOX.w * MONK_SPRITE_U);
    cv.height = Math.ceil(MONK_BOX.h * MONK_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintMonkFigure(g, -MONK_BOX.x0 * MONK_SPRITE_U,
        -MONK_BOX.y0 * MONK_SPRITE_U, MONK_SPRITE_U, sash);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  monkSpriteCache.set(sash, cv);
  return cv;
}
function drawMonk(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const sash = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = monkSprite(sash);
  if (spr) {
    ctx.drawImage(spr, sx + MONK_BOX.x0 * u, sy + MONK_BOX.y0 * u,
      MONK_BOX.w * u, MONK_BOX.h * u);
  } else {
    paintMonkFigure(ctx, sx, sy, u, sash);
  }
  // Castle P5d (MNK-09): a monk carrying a relic reads as
  // carrying — the reliquary rides above his head (the relic
  // entity itself is not drawn while carried; see the draw
  // loop). The prop is part of this draw call, so the INF-12
  // occlusion silhouette covers it with the monk.
  if (carriedRelicOf(i) != null) {
    paintRelicFigure(ctx, sx + 0.15 * u, sy - 2.55 * u, 0.55 * u);
  }
}

// The King (Package C, VIC-06): the Regicide figure — an
// original vector king in the owner's cloth with a gold crown
// and sceptre, painted ONCE into a cached offscreen sprite per
// cloth colour and blitted with drawImage, following the monk
// pattern, so the INF-12 occlusion pass can see him (a King
// standing behind his Castle or Town Center still gets the
// owner-colour silhouette). Shapes and colours are the game's
// own; the sim is untouched.
const KING_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-0.66, 0.95] (robe edge → sceptre orb), y [-2.85, 0]
// (crown top → feet); the box below adds a small margin.
const KING_BOX = { x0: -0.9, y0: -3.1, w: 2.1, h: 3.25 };
const kingSpriteCache = new Map(); // cloth colour -> canvas | null
function paintKingFigure(g, sx, sy, u, cloth) {
  // The sceptre, planted at his right side, gold orb on top.
  g.strokeStyle = '#4a3826';
  g.lineWidth = Math.max(1, 0.13 * u);
  g.beginPath();
  g.moveTo(sx + 0.74 * u, sy - 0.1 * u);
  g.lineTo(sx + 0.74 * u, sy - 2.2 * u);
  g.stroke();
  g.fillStyle = '#d8b34a';
  g.beginPath();
  g.arc(sx + 0.74 * u, sy - 2.38 * u, 0.17 * u, 0, 0, Math.PI * 2);
  g.fill();
  // The robe: a long bell in the owner's cloth, gold hem.
  g.fillStyle = cloth;
  g.beginPath();
  g.ellipse(sx, sy - 0.88 * u, 0.66 * u, 0.88 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#d8b34a';
  g.lineWidth = Math.max(1, 0.14 * u);
  g.beginPath();
  g.moveTo(sx - 0.5 * u, sy - 0.28 * u);
  g.lineTo(sx + 0.5 * u, sy - 0.28 * u);
  g.stroke();
  // The head, and the gold crown above it (three points).
  g.fillStyle = '#e8c39a';
  g.beginPath();
  g.arc(sx, sy - 1.98 * u, 0.3 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#d8b34a';
  g.beginPath();
  g.moveTo(sx - 0.34 * u, sy - 2.18 * u);
  g.lineTo(sx - 0.34 * u, sy - 2.62 * u);
  g.lineTo(sx - 0.12 * u, sy - 2.34 * u);
  g.lineTo(sx, sy - 2.7 * u);
  g.lineTo(sx + 0.12 * u, sy - 2.34 * u);
  g.lineTo(sx + 0.34 * u, sy - 2.62 * u);
  g.lineTo(sx + 0.34 * u, sy - 2.18 * u);
  g.closePath();
  g.fill();
}
function kingSprite(cloth) {
  if (kingSpriteCache.has(cloth)) return kingSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(KING_BOX.w * KING_SPRITE_U);
    cv.height = Math.ceil(KING_BOX.h * KING_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintKingFigure(g, -KING_BOX.x0 * KING_SPRITE_U,
        -KING_BOX.y0 * KING_SPRITE_U, KING_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  kingSpriteCache.set(cloth, cv);
  return cv;
}
function drawKing(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = kingSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + KING_BOX.x0 * u, sy + KING_BOX.y0 * u,
      KING_BOX.w * u, KING_BOX.h * u);
  } else {
    paintKingFigure(ctx, sx, sy, u, cloth);
  }
}

// The Trade Cart (Package D, TRD-05): original vector figure —
// a horse hauling a two-wheeled cart. The load is the sim's own
// word (entity_trade): empty canvas on the outbound leg, gold
// sacks heaped on the return — the player reads the route's
// state off the cart, as in the reference game.
//
// Bot-loop fix (2026-11-02): painted ONCE into a cached
// offscreen sprite per (driver cloth, loaded) pair and blitted
// with drawImage, following the monk fix (f217c5e) — the
// pure-vector original recorded no drawImage calls, so the
// INF-12 occlusion pass skipped it (`if (!it.calls.length)
// continue;`) and it never got the owner-colour silhouette
// behind a building. The figure's only state is the binary
// loaded flag, which already quantizes the draw into exactly
// two figures, so the cache is keyed by it and stays
// frame-equivalent. Shapes and colours identical; sim
// untouched.
const TRADE_CART_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.35, 2.01] (cart bed → horse head), y [-2.18, 0]
// (driver head top → feet); the box below adds a small margin.
const TRADE_CART_BOX = { x0: -1.6, y0: -2.45, w: 3.85, h: 2.6 };
const tradeCartSpriteCache = new Map(); // `${cloth}|${loaded}` -> canvas | null
function paintTradeCartFigure(g, sx, sy, u, cloth, loaded) {
  // The horse, ahead of the cart (facing right, like every
  // figure's neutral pose): body, neck and head, four legs.
  g.fillStyle = '#6d4c33';
  g.beginPath();
  g.ellipse(sx + 0.95 * u, sy - 1.05 * u, 0.62 * u, 0.42 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#6d4c33';
  g.lineWidth = Math.max(1, 0.16 * u);
  for (const dx of [0.62, 0.82, 1.08, 1.28]) {
    g.beginPath();
    g.moveTo(sx + dx * u, sy - 0.75 * u);
    g.lineTo(sx + dx * u, sy - 0.12 * u);
    g.stroke();
  }
  g.beginPath(); // neck + head
  g.moveTo(sx + 1.42 * u, sy - 1.28 * u);
  g.lineTo(sx + 1.78 * u, sy - 1.62 * u);
  g.stroke();
  g.fillStyle = '#5d4030';
  g.beginPath();
  g.arc(sx + 1.84 * u, sy - 1.66 * u, 0.17 * u, 0, Math.PI * 2);
  g.fill();
  // The shafts from horse to cart.
  g.strokeStyle = '#8a6844';
  g.lineWidth = Math.max(1, 0.09 * u);
  g.beginPath();
  g.moveTo(sx + 0.42 * u, sy - 0.95 * u);
  g.lineTo(sx - 0.28 * u, sy - 0.9 * u);
  g.stroke();
  // The cart bed and its two spoked wheels.
  g.fillStyle = '#8a6844';
  g.fillRect(sx - 1.35 * u, sy - 1.28 * u, 1.35 * u, 0.5 * u);
  g.fillStyle = '#4a3826';
  for (const dx of [-1.08, -0.28]) {
    g.beginPath();
    g.arc(sx + dx * u, sy - 0.42 * u, 0.3 * u, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#c9a227';
    g.lineWidth = Math.max(1, 0.06 * u);
    g.beginPath();
    g.arc(sx + dx * u, sy - 0.42 * u, 0.3 * u, 0, Math.PI * 2);
    g.stroke();
  }
  // The load: plain canvas empty, gold sacks loaded.
  if (loaded) {
    g.fillStyle = '#c9a227';
    for (const [dx, dy] of [[-1.12, -1.5], [-0.72, -1.62], [-0.34, -1.5]]) {
      g.beginPath();
      g.ellipse(sx + dx * u, sy + dy * u, 0.24 * u, 0.2 * u, 0, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.fillStyle = '#b8a888';
    g.beginPath();
    g.ellipse(sx - 0.68 * u, sy - 1.38 * u, 0.6 * u, 0.22 * u, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The driver, seated at the front of the bed (player color).
  g.fillStyle = cloth;
  g.beginPath();
  g.ellipse(sx - 0.12 * u, sy - 1.52 * u, 0.26 * u, 0.36 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a';
  g.beginPath();
  g.arc(sx - 0.12 * u, sy - 2.02 * u, 0.16 * u, 0, Math.PI * 2);
  g.fill();
}
function tradeCartSprite(cloth, loaded) {
  const key = `${cloth}|${loaded ? 1 : 0}`;
  if (tradeCartSpriteCache.has(key)) return tradeCartSpriteCache.get(key);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(TRADE_CART_BOX.w * TRADE_CART_SPRITE_U);
    cv.height = Math.ceil(TRADE_CART_BOX.h * TRADE_CART_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintTradeCartFigure(g, -TRADE_CART_BOX.x0 * TRADE_CART_SPRITE_U,
        -TRADE_CART_BOX.y0 * TRADE_CART_SPRITE_U, TRADE_CART_SPRITE_U, cloth, loaded);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  tradeCartSpriteCache.set(key, cv);
  return cv;
}
// The Fishing Ship (Water W2 client, ECO-15): an original vector
// boat in the unit family's flat style — a timber hull on a soft
// water ripple (no land shadow), a mast and a single sail in the
// owner's color, and a net draped over the side. Presentation
// only; the sim's domain rules keep it on water.
function drawFishingShip(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.7 * u, 0.55 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 1.9);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  // Mast + sail (owner color).
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 0.55 * u);
  ctx.lineTo(sx, sy - 3.1 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx + 0.12 * u, sy - 3.0 * u);
  ctx.lineTo(sx + 1.25 * u, sy - 1.15 * u);
  ctx.lineTo(sx + 0.12 * u, sy - 1.15 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8dcc0';
  ctx.beginPath();
  ctx.moveTo(sx - 0.12 * u, sy - 2.8 * u);
  ctx.lineTo(sx - 0.95 * u, sy - 1.15 * u);
  ctx.lineTo(sx - 0.12 * u, sy - 1.15 * u);
  ctx.closePath();
  ctx.fill();
  // Hull.
  poly([
    [sx - 1.55 * u, sy - 0.95 * u], [sx + 1.55 * u, sy - 0.95 * u],
    [sx + 1.05 * u, sy - 0.05 * u], [sx - 1.05 * u, sy - 0.05 * u],
  ], '#8a6238');
  ctx.strokeStyle = '#5d3d20';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.55 * u, sy - 0.95 * u);
  ctx.lineTo(sx + 1.55 * u, sy - 0.95 * u);
  ctx.stroke();
  // The net over the bow side: three pale arcs.
  ctx.strokeStyle = 'rgba(230, 230, 220, 0.85)';
  ctx.lineWidth = Math.max(1, 0.09 * u);
  for (const f of [0, 1, 2]) {
    ctx.beginPath();
    ctx.arc(sx + (0.75 + f * 0.3) * u, sy - 0.85 * u, (0.34 - f * 0.07) * u, 0.3, Math.PI - 0.6);
    ctx.stroke();
  }
}

// Water W3a (CLS-07): the Feudal combat ships — original
// flat-vector hulls in the Fishing Ship's drawing language (a
// wake ellipse, an owner-color sail or cloth, a brown hull);
// no DE art. The Galley is the Fishing Ship's bigger war
// sibling: a taller mast, a single large owner-color sail and
// a row of oar strokes along the hull.
function drawGalley(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.8 * u, 0.58 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.0);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.17 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 0.55 * u);
  ctx.lineTo(sx, sy - 3.6 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx + 0.12 * u, sy - 3.5 * u);
  ctx.lineTo(sx + 1.5 * u, sy - 1.2 * u);
  ctx.lineTo(sx + 0.12 * u, sy - 1.2 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8dcc0';
  ctx.beginPath();
  ctx.moveTo(sx - 0.12 * u, sy - 3.3 * u);
  ctx.lineTo(sx - 1.05 * u, sy - 1.2 * u);
  ctx.lineTo(sx - 0.12 * u, sy - 1.2 * u);
  ctx.closePath();
  ctx.fill();
  poly([
    [sx - 1.7 * u, sy - 1.0 * u], [sx + 1.7 * u, sy - 1.0 * u],
    [sx + 1.15 * u, sy - 0.05 * u], [sx - 1.15 * u, sy - 0.05 * u],
  ], '#7d5830');
  ctx.strokeStyle = '#5d3d20';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.7 * u, sy - 1.0 * u);
  ctx.lineTo(sx + 1.7 * u, sy - 1.0 * u);
  ctx.stroke();
  // Oars: three short strokes a side below the rail.
  ctx.strokeStyle = 'rgba(230, 220, 195, 0.8)';
  ctx.lineWidth = Math.max(1, 0.09 * u);
  for (const f of [-1, 0, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx + f * 0.75 * u, sy - 0.35 * u);
    ctx.lineTo(sx + (f * 0.75 - 0.35) * u, sy + 0.25 * u);
    ctx.stroke();
  }
}

// The Fire Galley: a low hull, no sail — a brazier amidships
// with two flame tongues, and bronze beak at the bow. The
// flame is the silhouette: it reads at a glance in a melee.
function drawFireGalley(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.8 * u, 0.58 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.0);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  poly([
    [sx - 1.7 * u, sy - 0.95 * u], [sx + 1.7 * u, sy - 0.95 * u],
    [sx + 1.15 * u, sy - 0.05 * u], [sx - 1.15 * u, sy - 0.05 * u],
  ], '#6e4a26');
  ctx.strokeStyle = '#4a3016';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.7 * u, sy - 0.95 * u);
  ctx.lineTo(sx + 1.7 * u, sy - 0.95 * u);
  ctx.stroke();
  // Owner-color stripe along the rail.
  ctx.strokeStyle = cloth;
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.6 * u, sy - 0.82 * u);
  ctx.lineTo(sx + 1.6 * u, sy - 0.82 * u);
  ctx.stroke();
  // The brazier: a dark bowl on a short post.
  ctx.strokeStyle = '#3a3a3a';
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 0.9 * u);
  ctx.lineTo(sx, sy - 1.5 * u);
  ctx.stroke();
  poly([
    [sx - 0.55 * u, sy - 1.75 * u], [sx + 0.55 * u, sy - 1.75 * u],
    [sx + 0.35 * u, sy - 1.45 * u], [sx - 0.35 * u, sy - 1.45 * u],
  ], '#2e2e2e');
  // Flames: two tongues, orange over yellow.
  ctx.fillStyle = '#e06a1b';
  ctx.beginPath();
  ctx.moveTo(sx - 0.42 * u, sy - 1.75 * u);
  ctx.quadraticCurveTo(sx - 0.1 * u, sy - 2.9 * u, sx + 0.18 * u, sy - 2.2 * u);
  ctx.quadraticCurveTo(sx + 0.34 * u, sy - 2.75 * u, sx + 0.44 * u, sy - 1.75 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f2b63c';
  ctx.beginPath();
  ctx.moveTo(sx - 0.2 * u, sy - 1.75 * u);
  ctx.quadraticCurveTo(sx, sy - 2.45 * u, sx + 0.22 * u, sy - 1.75 * u);
  ctx.closePath();
  ctx.fill();
}

// The Demolition Raft: a flat log platform with barrels —
// no mast, no sail. Three dark barrels banded in the owner's
// color make the cargo (and the threat) unmistakable.
function drawDemolitionRaft(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.75 * u, 0.55 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 1.95);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  // The log platform: three horizontal logs.
  ctx.fillStyle = '#8a6238';
  for (const f of [-0.62, -0.28, 0.06]) {
    ctx.beginPath();
    ctx.ellipse(sx, sy + f * u, 1.6 * u, 0.17 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#5d3d20';
  ctx.lineWidth = Math.max(1, 0.1 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.28 * u, 1.6 * u, 0.51 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Barrels: three dark casks with an owner-color band.
  for (const f of [-0.85, 0, 0.85]) {
    poly([
      [sx + (f - 0.3) * u, sy - 0.55 * u], [sx + (f + 0.3) * u, sy - 0.55 * u],
      [sx + (f + 0.36) * u, sy - 1.25 * u], [sx + (f - 0.36) * u, sy - 1.25 * u],
    ], '#4c3823');
    ctx.fillStyle = cloth;
    ctx.fillRect(sx + (f - 0.37) * u, sy - 0.98 * u, 0.74 * u, 0.14 * u);
  }
}

// The Hulk: the heavy melee hull — broad-beamed, high-sided,
// a fighting platform fore and aft and a short mast with a
// furled owner-color cloth. Bulk is the silhouette.
function drawHulk(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.85 * u, 0.6 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.05);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  // High hull.
  poly([
    [sx - 1.75 * u, sy - 1.25 * u], [sx + 1.75 * u, sy - 1.25 * u],
    [sx + 1.2 * u, sy - 0.05 * u], [sx - 1.2 * u, sy - 0.05 * u],
  ], '#75522c');
  ctx.strokeStyle = '#4f3418';
  ctx.lineWidth = Math.max(1, 0.13 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.75 * u, sy - 1.25 * u);
  ctx.lineTo(sx + 1.75 * u, sy - 1.25 * u);
  ctx.stroke();
  // Fighting platforms: two raised decks at the ends.
  poly([
    [sx - 1.7 * u, sy - 1.6 * u], [sx - 0.95 * u, sy - 1.6 * u],
    [sx - 0.95 * u, sy - 1.25 * u], [sx - 1.7 * u, sy - 1.25 * u],
  ], '#8a6238');
  poly([
    [sx + 0.95 * u, sy - 1.6 * u], [sx + 1.7 * u, sy - 1.6 * u],
    [sx + 1.7 * u, sy - 1.25 * u], [sx + 0.95 * u, sy - 1.25 * u],
  ], '#8a6238');
  // Short mast with the furled owner-color cloth.
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 1.25 * u);
  ctx.lineTo(sx, sy - 3.0 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx - 0.55 * u, sy - 2.95 * u);
  ctx.lineTo(sx + 0.55 * u, sy - 2.95 * u);
  ctx.lineTo(sx + 0.4 * u, sy - 2.3 * u);
  ctx.lineTo(sx - 0.4 * u, sy - 2.3 * u);
  ctx.closePath();
  ctx.fill();
}

// Water W3b (CLS-07): the Castle Age tiers — the same
// flat-vector language, one step heavier per hull: the War
// Galley gains a bolt-shooter frame on the bow and a striped
// sail; the Fire Ship a taller flame and an iron-banded hull;
// the Demolition Ship a bigger raft with five barrels; the
// War Hulk higher platforms and a second furled cloth. No DE
// art, presentation only.
function drawWarGalley(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.9 * u, 0.6 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.1);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.18 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 0.55 * u);
  ctx.lineTo(sx, sy - 3.9 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx + 0.12 * u, sy - 3.8 * u);
  ctx.lineTo(sx + 1.65 * u, sy - 1.25 * u);
  ctx.lineTo(sx + 0.12 * u, sy - 1.25 * u);
  ctx.closePath();
  ctx.fill();
  // The sail's pale stripe: this tier's quick tell.
  ctx.strokeStyle = '#e8dcc0';
  ctx.lineWidth = Math.max(1, 0.22 * u);
  ctx.beginPath();
  ctx.moveTo(sx + 0.2 * u, sy - 2.6 * u);
  ctx.lineTo(sx + 1.05 * u, sy - 2.6 * u);
  ctx.stroke();
  ctx.fillStyle = '#e8dcc0';
  ctx.beginPath();
  ctx.moveTo(sx - 0.12 * u, sy - 3.6 * u);
  ctx.lineTo(sx - 1.15 * u, sy - 1.25 * u);
  ctx.lineTo(sx - 0.12 * u, sy - 1.25 * u);
  ctx.closePath();
  ctx.fill();
  poly([
    [sx - 1.8 * u, sy - 1.05 * u], [sx + 1.8 * u, sy - 1.05 * u],
    [sx + 1.25 * u, sy - 0.05 * u], [sx - 1.25 * u, sy - 0.05 * u],
  ], '#75522c');
  ctx.strokeStyle = '#4f3418';
  ctx.lineWidth = Math.max(1, 0.13 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.8 * u, sy - 1.05 * u);
  ctx.lineTo(sx + 1.8 * u, sy - 1.05 * u);
  ctx.stroke();
  // The bolt-shooter: a dark frame angled on the bow.
  ctx.strokeStyle = '#2e2e2e';
  ctx.lineWidth = Math.max(1, 0.2 * u);
  ctx.beginPath();
  ctx.moveTo(sx + 1.15 * u, sy - 1.05 * u);
  ctx.lineTo(sx + 1.95 * u, sy - 1.7 * u);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(230, 220, 195, 0.8)';
  ctx.lineWidth = Math.max(1, 0.09 * u);
  for (const f of [-1, 0, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx + f * 0.8 * u, sy - 0.35 * u);
    ctx.lineTo(sx + (f * 0.8 - 0.35) * u, sy + 0.25 * u);
    ctx.stroke();
  }
}

// The Fire Ship: the Fire Galley's brazier grown — a taller
// flame over an iron-banded hull, the rail stripe doubled.
function drawFireShip(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.9 * u, 0.6 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.1);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  poly([
    [sx - 1.8 * u, sy - 1.0 * u], [sx + 1.8 * u, sy - 1.0 * u],
    [sx + 1.25 * u, sy - 0.05 * u], [sx - 1.25 * u, sy - 0.05 * u],
  ], '#63431f');
  ctx.strokeStyle = '#3f2a10';
  ctx.lineWidth = Math.max(1, 0.13 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.8 * u, sy - 1.0 * u);
  ctx.lineTo(sx + 1.8 * u, sy - 1.0 * u);
  ctx.stroke();
  // Iron bands across the hull.
  ctx.strokeStyle = '#3a3a3a';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  for (const f of [-0.9, 0, 0.9]) {
    ctx.beginPath();
    ctx.moveTo(sx + f * u, sy - 1.0 * u);
    ctx.lineTo(sx + f * 0.85 * u, sy - 0.1 * u);
    ctx.stroke();
  }
  ctx.strokeStyle = cloth;
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.7 * u, sy - 0.86 * u);
  ctx.lineTo(sx + 1.7 * u, sy - 0.86 * u);
  ctx.stroke();
  ctx.strokeStyle = '#3a3a3a';
  ctx.lineWidth = Math.max(1, 0.17 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 0.95 * u);
  ctx.lineTo(sx, sy - 1.6 * u);
  ctx.stroke();
  poly([
    [sx - 0.62 * u, sy - 1.9 * u], [sx + 0.62 * u, sy - 1.9 * u],
    [sx + 0.4 * u, sy - 1.55 * u], [sx - 0.4 * u, sy - 1.55 * u],
  ], '#2e2e2e');
  // The taller flame: three tongues this tier.
  ctx.fillStyle = '#e06a1b';
  ctx.beginPath();
  ctx.moveTo(sx - 0.5 * u, sy - 1.9 * u);
  ctx.quadraticCurveTo(sx - 0.14 * u, sy - 3.4 * u, sx + 0.16 * u, sy - 2.5 * u);
  ctx.quadraticCurveTo(sx + 0.3 * u, sy - 3.15 * u, sx + 0.52 * u, sy - 1.9 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f2b63c';
  ctx.beginPath();
  ctx.moveTo(sx - 0.24 * u, sy - 1.9 * u);
  ctx.quadraticCurveTo(sx, sy - 2.8 * u, sx + 0.26 * u, sy - 1.9 * u);
  ctx.closePath();
  ctx.fill();
}

// The Demolition Ship: the raft grown — a longer log platform
// and five barrels, the cargo reading bigger at a glance.
function drawDemolitionShip(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.9 * u, 0.6 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.1);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  ctx.fillStyle = '#7d5830';
  for (const f of [-0.66, -0.3, 0.06]) {
    ctx.beginPath();
    ctx.ellipse(sx, sy + f * u, 1.8 * u, 0.18 * u, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#4f3418';
  ctx.lineWidth = Math.max(1, 0.11 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.3 * u, 1.8 * u, 0.55 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (const f of [-1.15, -0.58, 0, 0.58, 1.15]) {
    poly([
      [sx + (f - 0.26) * u, sy - 0.6 * u], [sx + (f + 0.26) * u, sy - 0.6 * u],
      [sx + (f + 0.32) * u, sy - 1.35 * u], [sx + (f - 0.32) * u, sy - 1.35 * u],
    ], '#41301c');
    ctx.fillStyle = cloth;
    ctx.fillRect(sx + (f - 0.33) * u, sy - 1.05 * u, 0.66 * u, 0.15 * u);
  }
}

// The War Hulk: the Hulk's bulk one step further — higher
// platforms, a taller mast and two furled cloths.
function drawWarHulk(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.95 * u, 0.62 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.15);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  poly([
    [sx - 1.85 * u, sy - 1.35 * u], [sx + 1.85 * u, sy - 1.35 * u],
    [sx + 1.3 * u, sy - 0.05 * u], [sx - 1.3 * u, sy - 0.05 * u],
  ], '#6b4a24');
  ctx.strokeStyle = '#453012';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.85 * u, sy - 1.35 * u);
  ctx.lineTo(sx + 1.85 * u, sy - 1.35 * u);
  ctx.stroke();
  poly([
    [sx - 1.8 * u, sy - 1.85 * u], [sx - 0.95 * u, sy - 1.85 * u],
    [sx - 0.95 * u, sy - 1.35 * u], [sx - 1.8 * u, sy - 1.35 * u],
  ], '#7d5830');
  poly([
    [sx + 0.95 * u, sy - 1.85 * u], [sx + 1.8 * u, sy - 1.85 * u],
    [sx + 1.8 * u, sy - 1.35 * u], [sx + 0.95 * u, sy - 1.35 * u],
  ], '#7d5830');
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.17 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 1.35 * u);
  ctx.lineTo(sx, sy - 3.4 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx - 0.6 * u, sy - 3.35 * u);
  ctx.lineTo(sx + 0.6 * u, sy - 3.35 * u);
  ctx.lineTo(sx + 0.44 * u, sy - 2.65 * u);
  ctx.lineTo(sx - 0.44 * u, sy - 2.65 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8dcc0';
  ctx.beginPath();
  ctx.moveTo(sx - 0.42 * u, sy - 2.5 * u);
  ctx.lineTo(sx + 0.42 * u, sy - 2.5 * u);
  ctx.lineTo(sx + 0.32 * u, sy - 1.95 * u);
  ctx.lineTo(sx - 0.32 * u, sy - 1.95 * u);
  ctx.closePath();
  ctx.fill();
}

// Water W4 (GAR-09): the Transport Ship — original flat vector:
// a broad, open cargo hull (wider and plainer than the war
// hulls, with the empty hold visible), a short mast with a
// furled sail, and crates stacked aft. No DE art, ever.
function drawTransportShip(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.9 * u, 0.6 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.1);
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  // Broad open hull.
  poly([
    [sx - 1.9 * u, sy - 1.2 * u], [sx + 1.9 * u, sy - 1.2 * u],
    [sx + 1.35 * u, sy - 0.05 * u], [sx - 1.35 * u, sy - 0.05 * u],
  ], '#8a6238');
  ctx.strokeStyle = '#5d3d20';
  ctx.lineWidth = Math.max(1, 0.13 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.9 * u, sy - 1.2 * u);
  ctx.lineTo(sx + 1.9 * u, sy - 1.2 * u);
  ctx.stroke();
  // The open hold: a dark inset deck amidships.
  poly([
    [sx - 1.25 * u, sy - 1.2 * u], [sx + 0.7 * u, sy - 1.2 * u],
    [sx + 0.55 * u, sy - 0.8 * u], [sx - 1.05 * u, sy - 0.8 * u],
  ], '#4a3520');
  // Crates stacked aft (the cargo tell).
  poly([
    [sx + 0.85 * u, sy - 1.65 * u], [sx + 1.55 * u, sy - 1.65 * u],
    [sx + 1.55 * u, sy - 1.2 * u], [sx + 0.85 * u, sy - 1.2 * u],
  ], '#a97e46');
  poly([
    [sx + 1.0 * u, sy - 2.0 * u], [sx + 1.45 * u, sy - 2.0 * u],
    [sx + 1.45 * u, sy - 1.65 * u], [sx + 1.0 * u, sy - 1.65 * u],
  ], '#96703c');
  // Short mast with a furled (owner-color) sail bundle.
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 0.35 * u, sy - 1.2 * u);
  ctx.lineTo(sx - 0.35 * u, sy - 3.0 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx - 0.85 * u, sy - 2.85 * u);
  ctx.lineTo(sx + 0.15 * u, sy - 2.85 * u);
  ctx.lineTo(sx + 0.05 * u, sy - 2.45 * u);
  ctx.lineTo(sx - 0.75 * u, sy - 2.45 * u);
  ctx.closePath();
  ctx.fill();
}

// Water W5 (TRD-05): the Trade Cog — an original flat-vector
// merchantman in the fleet's idiom: a broad, high-sided hull
// with a single mast and a big square sail in the owner's
// cloth, visibly laden on the homeward leg — the trade state
// (tradeStateOf, the sim's own summary) fills the deck with
// cargo crates once the Cog has loaded at the foreign Dock,
// the sea mirror of the Cart's loaded packs.
function drawTradeCog(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  ctx.strokeStyle = 'rgba(220, 240, 250, 0.45)';
  ctx.lineWidth = Math.max(1, 0.14 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.1 * u, 1.8 * u, 0.58 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (selection.has(i)) drawSelRing(sx, sy, 2.0);
  const loaded = tradeStateOf(i) === 2;
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  // Broad hull, fuller than the war lines.
  poly([
    [sx - 1.7 * u, sy - 1.3 * u], [sx + 1.7 * u, sy - 1.3 * u],
    [sx + 1.15 * u, sy - 0.05 * u], [sx - 1.15 * u, sy - 0.05 * u],
  ], '#7d5a30');
  ctx.strokeStyle = '#54391a';
  ctx.lineWidth = Math.max(1, 0.13 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.7 * u, sy - 1.3 * u);
  ctx.lineTo(sx + 1.7 * u, sy - 1.3 * u);
  ctx.stroke();
  // Sterncastle block.
  poly([
    [sx + 0.95 * u, sy - 1.62 * u], [sx + 1.66 * u, sy - 1.62 * u],
    [sx + 1.66 * u, sy - 1.3 * u], [sx + 0.95 * u, sy - 1.3 * u],
  ], '#8f683a');
  // The cargo: crates on deck, only on the loaded leg home.
  if (loaded) {
    poly([
      [sx - 1.05 * u, sy - 1.78 * u], [sx - 0.35 * u, sy - 1.78 * u],
      [sx - 0.35 * u, sy - 1.3 * u], [sx - 1.05 * u, sy - 1.3 * u],
    ], '#c9a45c');
    poly([
      [sx - 0.28 * u, sy - 1.66 * u], [sx + 0.3 * u, sy - 1.66 * u],
      [sx + 0.3 * u, sy - 1.3 * u], [sx - 0.28 * u, sy - 1.3 * u],
    ], '#b28c46');
  }
  // Mast + the square sail (owner color), the cog's one canvas.
  ctx.strokeStyle = '#6f5533';
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.beginPath();
  ctx.moveTo(sx, sy - 1.3 * u);
  ctx.lineTo(sx, sy - 3.6 * u);
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(sx - 1.05 * u, sy - 3.5 * u);
  ctx.lineTo(sx + 1.05 * u, sy - 3.5 * u);
  ctx.lineTo(sx + 0.88 * u, sy - 2.2 * u);
  ctx.lineTo(sx - 0.88 * u, sy - 2.2 * u);
  ctx.closePath();
  ctx.fill();
}

function drawTradeCart(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.5 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.6);
  const loaded = tradeStateOf(i) === 2;
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = tradeCartSprite(cloth, loaded);
  if (spr) {
    ctx.drawImage(spr, sx + TRADE_CART_BOX.x0 * u, sy + TRADE_CART_BOX.y0 * u,
      TRADE_CART_BOX.w * u, TRADE_CART_BOX.h * u);
  } else {
    paintTradeCartFigure(ctx, sx, sy, u, cloth, loaded);
  }
}

function drawMilitia(i, wx, wy) {
  drawFootman(i, wx, wy, 'militia');
}
function drawManAtArms(i, wx, wy) {
  drawFootman(i, wx, wy, 'maa');
}
// The Spearman's vector figure, painted on an arbitrary context
// (the cached sprite below, or the frame canvas as the last
// resort). Shapes and colours are the pre-sprite fallback's own,
// verbatim: the footman body with spearman's props — the long
// spear upright in the right hand, the big round shield.
function paintSpearmanFigure(g, sx, sy, u, cloth) {
  g.fillStyle = cloth; // tunic (player color)
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.62 * u, 0.8 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // head
  g.beginPath();
  g.arc(sx, sy - 1.95 * u, 0.34 * u, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = cloth; // shield panel (player color)
  g.beginPath();
  g.arc(sx - 0.8 * u, sy - 1.05 * u, 0.5 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#7a4a21'; // shield rim
  g.lineWidth = Math.max(1, 0.1 * u);
  g.beginPath();
  g.arc(sx - 0.8 * u, sy - 1.05 * u, 0.5 * u, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#8a6844'; // spear shaft
  g.lineWidth = Math.max(1, 0.13 * u);
  g.beginPath();
  g.moveTo(sx + 0.55 * u, sy - 0.35 * u);
  g.lineTo(sx + 0.55 * u, sy - 2.75 * u);
  g.stroke();
  g.fillStyle = '#d8d8d8'; // spear tip
  g.beginPath();
  g.moveTo(sx + 0.47 * u, sy - 2.75 * u);
  g.lineTo(sx + 0.63 * u, sy - 2.75 * u);
  g.lineTo(sx + 0.55 * u, sy - 3.05 * u);
  g.closePath();
  g.fill();
}

// Bot-loop H3 fix (2026-11-18): the figure above used to be
// painted straight onto the frame canvas as drawSpearman's
// fallback. The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so a
// Spearman on this fallback could never be outlined or
// outline-picked behind a building. The fallback is the
// Spearman's ONLY non-DIR path in EVERY state: UNIT_ART_FILES
// carries no spearman entries at all, so unitArtImage can never
// answer for him, and an unavailable DIR sheet leaves this pure
// vector paint for idle, walk and attack alike — the
// hidden-attacker state included (occorder2-build H3). Like the
// monk, the Castle cavalry and the Scout before him, the figure
// is now painted ONCE into a cached sprite per cloth and blitted
// with drawImage; the direct vector paint remains only for a
// canvas-less stub. Presentation only: sim and golden hash
// untouched.
const SPEARMAN_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.3, 0.65] (shield edge → spear tip), y [-3.05, 0]
// (spear tip → feet); the box below adds a small margin.
const SPEARMAN_BOX = { x0: -1.55, y0: -3.3, w: 2.45, h: 3.45 };
const spearmanSpriteCache = new Map(); // cloth -> canvas | null
function spearmanSprite(cloth) {
  if (spearmanSpriteCache.has(cloth)) return spearmanSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(SPEARMAN_BOX.w * SPEARMAN_SPRITE_U);
    cv.height = Math.ceil(SPEARMAN_BOX.h * SPEARMAN_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintSpearmanFigure(g, -SPEARMAN_BOX.x0 * SPEARMAN_SPRITE_U,
        -SPEARMAN_BOX.y0 * SPEARMAN_SPRITE_U, SPEARMAN_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  spearmanSpriteCache.set(cloth, cv);
  return cv;
}

function drawSpearman(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const act = unitActionFor('spearman', i, wx, wy);
  if (drawDirUnit('spearman', act, sx, sy)) return;
  const ua = unitArtImage('spearman', i, wx, wy, act);
  if (ua && drawUnitPose(ua.im, sx, sy, UNIT_ART_H.spearman, ua.flip)) return;
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = spearmanSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + SPEARMAN_BOX.x0 * u, sy + SPEARMAN_BOX.y0 * u,
      SPEARMAN_BOX.w * u, SPEARMAN_BOX.h * u);
  } else {
    paintSpearmanFigure(ctx, sx, sy, u, cloth);
  }
}
// The Skirmisher's vector figure, painted on an arbitrary
// context (the cached sprite below, or the frame canvas as the
// last resort). Shapes and colours are the pre-sprite fallback's
// own, verbatim: the archer body with skirmisher's props — the
// large shield on the left arm, a javelin upright in the right.
function paintSkirmisherFigure(g, sx, sy, u, cloth) {
  g.fillStyle = cloth; // tunic (archer green / enemy red)
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.58 * u, 0.8 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // head
  g.beginPath();
  g.arc(sx, sy - 1.95 * u, 0.34 * u, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = cloth; // shield panel
  g.beginPath();
  g.arc(sx - 0.85 * u, sy - 1.05 * u, 0.58 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#7a4a21'; // shield rim
  g.lineWidth = Math.max(1, 0.1 * u);
  g.beginPath();
  g.arc(sx - 0.85 * u, sy - 1.05 * u, 0.58 * u, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#8a6844'; // javelin shaft
  g.lineWidth = Math.max(1, 0.12 * u);
  g.beginPath();
  g.moveTo(sx + 0.55 * u, sy - 0.7 * u);
  g.lineTo(sx + 0.55 * u, sy - 2.45 * u);
  g.stroke();
  g.fillStyle = '#d8d8d8'; // javelin tip
  g.beginPath();
  g.moveTo(sx + 0.48 * u, sy - 2.45 * u);
  g.lineTo(sx + 0.62 * u, sy - 2.45 * u);
  g.lineTo(sx + 0.55 * u, sy - 2.7 * u);
  g.closePath();
  g.fill();
}

// Bot-loop H3 fix (2026-11-18): the figure above used to be
// painted straight onto the frame canvas as drawSkirmisher's
// fallback. The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so a
// Skirmisher on this fallback could never be outlined or
// outline-picked behind a building. The fallback is the
// Skirmisher's ONLY non-DIR path in EVERY state: UNIT_ART_FILES
// carries no skirmisher entries at all, so unitArtImage can
// never answer for him, and an unavailable DIR sheet leaves this
// pure vector paint for idle, walk and shoot alike — the
// hidden-attacker state included (occorder2-build H3). Like the
// monk, the Castle cavalry and the Scout before him, the figure
// is now painted ONCE into a cached sprite per cloth and blitted
// with drawImage; the direct vector paint remains only for a
// canvas-less stub. Presentation only: sim and golden hash
// untouched.
const SKIRMISHER_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.43, 0.65] (shield edge → javelin tip), y [-2.7, 0]
// (javelin tip → feet); the box below adds a small margin.
const SKIRMISHER_BOX = { x0: -1.68, y0: -2.95, w: 2.58, h: 3.1 };
const skirmisherSpriteCache = new Map(); // cloth -> canvas | null
function skirmisherSprite(cloth) {
  if (skirmisherSpriteCache.has(cloth)) return skirmisherSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(SKIRMISHER_BOX.w * SKIRMISHER_SPRITE_U);
    cv.height = Math.ceil(SKIRMISHER_BOX.h * SKIRMISHER_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintSkirmisherFigure(g, -SKIRMISHER_BOX.x0 * SKIRMISHER_SPRITE_U,
        -SKIRMISHER_BOX.y0 * SKIRMISHER_SPRITE_U, SKIRMISHER_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  skirmisherSpriteCache.set(cloth, cv);
  return cv;
}

function drawSkirmisher(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const act = unitActionFor('skirmisher', i, wx, wy);
  if (drawDirUnit('skirmisher', act, sx, sy)) return;
  const ua = unitArtImage('skirmisher', i, wx, wy, act);
  if (ua && drawUnitPose(ua.im, sx, sy, UNIT_ART_H.skirmisher, ua.flip)) return;
  const cloth = drawOwner === foeOwner() ? ENEMY_ARCHER_CLOTH : '#4a6e46';
  const spr = skirmisherSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + SKIRMISHER_BOX.x0 * u, sy + SKIRMISHER_BOX.y0 * u,
      SKIRMISHER_BOX.w * u, SKIRMISHER_BOX.h * u);
  } else {
    paintSkirmisherFigure(ctx, sx, sy, u, cloth);
  }
}
// The sword footmen's vector figure, painted on an arbitrary
// context (the cached sprite below, or the frame canvas as the
// last resort). Shapes and colours are the pre-sprite fallback's
// own, verbatim: one shared body for Militia and Man-at-Arms,
// as the fallback always drew them.
function paintFootmanFigure(g, sx, sy, u, cloth) {
  g.fillStyle = cloth; // tunic (player color)
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.62 * u, 0.8 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // head
  g.beginPath();
  g.arc(sx, sy - 1.95 * u, 0.34 * u, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#7a4a21'; // shield
  g.beginPath();
  g.arc(sx - 0.75 * u, sy - 1.0 * u, 0.42 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#e8e8e8'; // sword
  g.lineWidth = Math.max(1, 0.16 * u);
  g.beginPath();
  g.moveTo(sx + 0.55 * u, sy - 1.5 * u);
  g.lineTo(sx + 1.15 * u, sy - 2.2 * u);
  g.stroke();
}

// Bot-loop H3b fix (2026-11-18): the figure above used to be
// painted straight onto the frame canvas as drawFootman's
// fallback. The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so a
// Militia or Man-at-Arms on this fallback could never be
// outlined or outline-picked behind a building. UNIT_ART covers
// their attack states (militiaAttack* / maaAttack*) only when
// those images are loaded; with the DIR sheet also unavailable
// this pure vector paint is what an attacking footman degrades
// to — the Scout's pre-5413df1 shape, named in occorder2-build
// H3. Like the monk, the Castle cavalry, the Scout and the
// Spearman/Skirmisher before him, the figure is now painted
// ONCE into a cached sprite per cloth and blitted with
// drawImage; the direct vector paint remains only for a
// canvas-less stub. Presentation only: sim and golden hash
// untouched.
const FOOTMAN_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-1.17, 1.21] (shield edge → sword tip incl. stroke), y
// [-2.29, 0] (head top → feet); the box below adds a small
// margin.
const FOOTMAN_BOX = { x0: -1.42, y0: -2.54, w: 2.88, h: 2.69 };
const footmanSpriteCache = new Map(); // cloth -> canvas | null
function footmanSprite(cloth) {
  if (footmanSpriteCache.has(cloth)) return footmanSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(FOOTMAN_BOX.w * FOOTMAN_SPRITE_U);
    cv.height = Math.ceil(FOOTMAN_BOX.h * FOOTMAN_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintFootmanFigure(g, -FOOTMAN_BOX.x0 * FOOTMAN_SPRITE_U,
        -FOOTMAN_BOX.y0 * FOOTMAN_SPRITE_U, FOOTMAN_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  footmanSpriteCache.set(cloth, cv);
  return cv;
}

// Shared draw for the two sword footmen; `unit` picks the art set
// (the Man-at-Arms wears the heavier armor in his own frames; the
// vector fallback below is the same body for both, as before).
function drawFootman(i, wx, wy, unit) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const act = unitActionFor(unit, i, wx, wy);
  if (drawDirUnit(unit, act, sx, sy)) return;
  const ua = unitArtImage(unit, i, wx, wy, act);
  if (ua && drawUnitPose(ua.im, sx, sy, UNIT_ART_H[unit], ua.flip)) return;
  const cloth = drawOwner === foeOwner() ? ENEMY_CLOTH : '#31579e';
  const spr = footmanSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + FOOTMAN_BOX.x0 * u, sy + FOOTMAN_BOX.y0 * u,
      FOOTMAN_BOX.w * u, FOOTMAN_BOX.h * u);
  } else {
    paintFootmanFigure(ctx, sx, sy, u, cloth);
  }
}

// The Archer's vector figure, painted on an arbitrary context
// (the cached sprite below, or the frame canvas as the last
// resort). Shapes and colours are the pre-sprite fallback's own,
// verbatim.
function paintArcherFigure(g, sx, sy, u, cloth) {
  g.fillStyle = cloth; // tunic (archer green / enemy red)
  g.beginPath();
  g.ellipse(sx, sy - 0.85 * u, 0.58 * u, 0.8 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e8c39a'; // head
  g.beginPath();
  g.arc(sx, sy - 1.95 * u, 0.34 * u, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#8a6844'; // bow arc
  g.lineWidth = Math.max(1, 0.16 * u);
  g.beginPath();
  g.arc(sx + 0.75 * u, sy - 1.35 * u, 0.62 * u, -1.1, 1.1);
  g.stroke();
  g.strokeStyle = '#e8e8e8'; // bowstring
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(sx + 1.12 * u, sy - 1.92 * u);
  g.lineTo(sx + 1.12 * u, sy - 0.78 * u);
  g.stroke();
}

// Bot-loop H3b fix (2026-11-18): the figure above used to be
// painted straight onto the frame canvas as drawArcher's
// fallback. The INF-12 occlusion pass (recordFrameSprites /
// drawOccludedOutlines) can only see units whose draw records
// drawImage calls — a call-less item is skipped outright — so an
// Archer on this fallback could never be outlined or
// outline-picked behind a building. UNIT_ART covers his shoot
// state (archerShoot*) only when those images are loaded; with
// the DIR sheet also unavailable this pure vector paint is what
// a shooting Archer degrades to — the Scout's pre-5413df1
// shape, named in occorder2-build H3. Like the monk, the Castle
// cavalry, the Scout and the Spearman/Skirmisher before him,
// the figure is now painted ONCE into a cached sprite per cloth
// and blitted with drawImage; the direct vector paint remains
// only for a canvas-less stub. Presentation only: sim and
// golden hash untouched.
const ARCHER_SPRITE_U = 16; // cached-sprite pixels per world unit
// Sprite content bounds in unit space (feet at the origin):
// x [-0.58, 1.45] (tunic edge → bow arc incl. stroke), y
// [-2.29, 0] (head top → feet); the box below adds a small
// margin.
const ARCHER_BOX = { x0: -0.83, y0: -2.54, w: 2.53, h: 2.69 };
const archerSpriteCache = new Map(); // cloth -> canvas | null
function archerSprite(cloth) {
  if (archerSpriteCache.has(cloth)) return archerSpriteCache.get(cloth);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.ceil(ARCHER_BOX.w * ARCHER_SPRITE_U);
    cv.height = Math.ceil(ARCHER_BOX.h * ARCHER_SPRITE_U);
    const g = cv.getContext('2d');
    if (!g) cv = null;
    else {
      paintArcherFigure(g, -ARCHER_BOX.x0 * ARCHER_SPRITE_U,
        -ARCHER_BOX.y0 * ARCHER_SPRITE_U, ARCHER_SPRITE_U, cloth);
    }
  } catch {
    cv = null; // no canvas available (test stubs): vector fallback
  }
  archerSpriteCache.set(cloth, cv);
  return cv;
}

function drawArcher(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 0.95 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.25);
  const act = unitActionFor('archer', i, wx, wy);
  if (drawDirUnit('archer', act, sx, sy)) return;
  const ua = unitArtImage('archer', i, wx, wy, act);
  if (ua && drawUnitPose(ua.im, sx, sy, UNIT_ART_H.archer, ua.flip)) return;
  const cloth = drawOwner === foeOwner() ? ENEMY_ARCHER_CLOTH : '#4a6e46';
  const spr = archerSprite(cloth);
  if (spr) {
    ctx.drawImage(spr, sx + ARCHER_BOX.x0 * u, sy + ARCHER_BOX.y0 * u,
      ARCHER_BOX.w * u, ARCHER_BOX.h * u);
  } else {
    paintArcherFigure(ctx, sx, sy, u, cloth);
  }
}

// --- Animal pose art (Base44 sets, see ANIMAL_ART above) -----------
// The renderer gets fresh positions every frame but no velocity, so
// movement and facing are derived per entity from the position
// delta between draws: still = the idle pose (with an occasional
// graze/root/browse pose 4 on a slow per-animal phase), moving =
// walk strides 2/3 alternating on a tick phase. Facing is
// screen-space: in the dimetric projection, moving right on screen
// means the world delta has (dx - dy) > 0. The generated poses face
// left, so rightward movement draws them flipped. Renderer-only
// state; the vector draws below stay as the fallback.
const ANIMAL_POSE_STATE = {};
function animalPoseFor(i, wx, wy) {
  const st = ANIMAL_POSE_STATE[i] ||
    (ANIMAL_POSE_STATE[i] = { x: wx, y: wy, face: -1, dir: 4, stamp: -1, pose: null });
  if (st.stamp === poseStamp && st.pose) return st.pose;
  const dx = wx - st.x;
  const dy = wy - st.y;
  const moving = Math.abs(dx) + Math.abs(dy) > 0.0001;
  if (moving) {
    const sdx = dx - dy;
    if (sdx > 0.0001) st.face = 1;
    else if (sdx < -0.0001) st.face = -1;
    if (Math.hypot(dx, dy) > 0.004) {
      // MOV-09: the movement facing from the one facing model
      // (play/facing.js), shared by every draw path.
      st.dir = dir16FromVector(dx, dy);
    }
  }
  st.x = wx;
  st.y = wy;
  st.pose = { moving, face: st.face, dir: st.dir };
  st.stamp = poseStamp;
  return st.pose;
}
// The pose image for one animal this frame, plus its flip flag.
// kind is the ANIMAL_ART key prefix: 'sheep' | 'boar' | 'deer'.
// The directional-sheet action for an animal this draw: walk
// while it moves, the graze cycle on the same slow phase the
// side-view poses use, idle otherwise — with the world facing.
function dirAnimalAct(i, wx, wy, engage = false) {
  const pose = animalPoseFor(i, wx, wy);
  const tick = sim.tick_count();
  if (pose.moving) return { action: 'walk', dir: pose.dir };
  // MOV-09: melee engagement turns the unit toward its target.
  // Only the boar engages among the grazers (it has no attack
  // cycle — the turned facing is the whole read of the bite);
  // its caller passes engage. Sheep and deer never engage.
  if (engage && foeNearUnit(i, wx, wy)) {
    const tgt = foeTargetFor(i, wx, wy);
    if (tgt) {
      const d = turnedDir16(pose.dir, tgt.x - wx, tgt.y - wy);
      const pst = ANIMAL_POSE_STATE[i];
      if (pst) pst.dir = d;
      return { action: 'idle', dir: d };
    }
  }
  if ((Math.floor(tick / 240) + i) % 5 === 0) return { action: 'graze', dir: pose.dir };
  return { action: 'idle', dir: pose.dir };
}

function animalPoseImage(kind, i, wx, wy) {
  const { moving, face } = animalPoseFor(i, wx, wy);
  const tick = sim.tick_count();
  let n;
  if (moving) n = (Math.floor(tick / 8) + i) % 2 === 0 ? 2 : 3;
  else n = (Math.floor(tick / 240) + i) % 5 === 0 ? 4 : 1;
  return { im: ANIMAL_ART.img[kind + n], flip: face > 0 };
}
// Draw an animal pose bottom-anchored at (sx, sy), hWorld tall,
// flipped horizontally when flip is set. False when not loaded.
function drawAnimalPose(im, sx, sy, hWorld, flip) {
  if (!spriteReady(im)) return false;
  const h = hWorld * camS;
  const w = h * (im.naturalWidth / im.naturalHeight);
  if (flip) {
    ctx.save();
    ctx.translate(sx, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(im, -w / 2, sy - h, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(im, sx - w / 2, sy - h, w, h);
  }
  return true;
}

// The owner band on a sheep: an ellipse stroke around the torso
// in the owner's colour — the "lenço na cor do dono" (Claudio,
// 2026-10-20) — drawn over whichever sprite path rendered the
// animal, so it reads at game zoom from every facing. A null
// colour (a wild Gaia sheep) draws nothing: unowned, unmarked.
function drawSheepBand(sx, sy, u, color) {
  if (!color) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, 0.30 * u);
  ctx.beginPath();
  ctx.ellipse(sx, sy - 1.02 * u, 0.80 * u, 0.36 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
}

function drawSheep(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  // The sheep's owner as a colour: blue for our herd, red for the
  // enemy's, none while it is wild. (Client owner tags: 0 = the
  // human seat, 1 = Gaia, 2 = the opponent.)
  const ownerColor = drawOwner === 1 ? null
    : (drawOwner === foeOwner() ? ENEMY_COLOR : OWN_COLOR);
  shadow(sx, sy, 0.9 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.2, ownerColor);
  else if (selectedAnimal === i) drawSelRing(sx, sy, 1.2);
  if (drawDirUnit('sheep', dirAnimalAct(i, wx, wy), sx, sy)) {
    // The owner band applies on this path too (see drawSheepBand).
    drawSheepBand(sx, sy, u, ownerColor);
    return;
  }
  const sheepPose = animalPoseImage('sheep', i, wx, wy);
  if (drawAnimalPose(sheepPose.im, sx, sy, 2.0, sheepPose.flip)) {
    // The owner band applies on this path too (see drawSheepBand).
    drawSheepBand(sx, sy, u, ownerColor);
    return;
  }
  legs(sx, sy, u, [-0.5, 0.5], '#4a4038');
  ctx.fillStyle = '#e9e6df'; // wool: three overlapping puffs
  for (const [dx, dy, r] of [[-0.45, -0.8, 0.5], [0.35, -0.85, 0.55], [0, -1.1, 0.5]]) {
    ctx.beginPath();
    ctx.arc(sx + dx * u, sy + dy * u, r * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#4a4038'; // head
  ctx.beginPath();
  ctx.ellipse(sx + 0.95 * u, sy - 0.8 * u, 0.3 * u, 0.22 * u, 0.4, 0, Math.PI * 2);
  ctx.fill();
  drawSheepBand(sx, sy, u, ownerColor);
}

function drawBoar(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.25 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.55);
  if (drawDirUnit('boar', dirAnimalAct(i, wx, wy, true), sx, sy)) return;
  const boarPose = animalPoseImage('boar', i, wx, wy);
  if (drawAnimalPose(boarPose.im, sx, sy, 2.1, boarPose.flip)) return;
  legs(sx, sy, u, [-0.7, -0.25, 0.5, 0.9], '#3a2a20');
  ctx.fillStyle = '#5d4030'; // bulky body
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.85 * u, 1.3 * u, 0.68 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#4c3424'; // head wedge
  ctx.beginPath();
  ctx.ellipse(sx + 1.25 * u, sy - 0.7 * u, 0.55 * u, 0.42 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f2ead8'; // tusks
  ctx.lineWidth = Math.max(1, 0.18 * u);
  for (const dy of [-0.55, -0.85]) {
    ctx.beginPath();
    ctx.moveTo(sx + 1.55 * u, sy + dy * u);
    ctx.lineTo(sx + 1.8 * u, sy + (dy - 0.3) * u);
    ctx.stroke();
  }
  ctx.strokeStyle = '#3a2a20'; // bristle ridge
  ctx.lineWidth = Math.max(1, 0.2 * u);
  ctx.beginPath();
  ctx.moveTo(sx - 1.0 * u, sy - 1.35 * u);
  ctx.lineTo(sx + 0.6 * u, sy - 1.5 * u);
  ctx.stroke();
}

function drawDeer(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.1 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.4);
  if (drawDirUnit('deer', dirAnimalAct(i, wx, wy), sx, sy)) return;
  const deerPose = animalPoseImage('deer', i, wx, wy);
  if (drawAnimalPose(deerPose.im, sx, sy, 2.9, deerPose.flip)) return;
  legs(sx, sy, u, [-0.65, -0.25, 0.45, 0.8], '#8a6a42');
  ctx.fillStyle = '#b98d54'; // body
  ctx.beginPath();
  ctx.ellipse(sx, sy - 1.05 * u, 1.05 * u, 0.5 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#b98d54'; // neck
  ctx.lineWidth = 0.42 * u;
  ctx.beginPath();
  ctx.moveTo(sx + 0.8 * u, sy - 1.3 * u);
  ctx.lineTo(sx + 1.2 * u, sy - 1.95 * u);
  ctx.stroke();
  ctx.fillStyle = '#a87f49'; // head
  ctx.beginPath();
  ctx.ellipse(sx + 1.35 * u, sy - 2.05 * u, 0.34 * u, 0.2 * u, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#7a5c33'; // antlers
  ctx.lineWidth = Math.max(1, 0.13 * u);
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx + 1.3 * u, sy - 2.2 * u);
    ctx.lineTo(sx + (1.3 + 0.3 * s) * u, sy - 2.65 * u);
    ctx.stroke();
  }
}

// The wolf's directional-sheet action (AI-08): walk while it
// moves, the lunge while it stands beside a foe (the same
// adjacency inference the footmen use), idle at its post
// otherwise. Wolves hold their ground — no graze cycle.
function dirWolfAct(i, wx, wy) {
  const pose = animalPoseFor(i, wx, wy);
  if (pose.moving) return { action: 'walk', dir: pose.dir };
  if (foeNearUnit(i, wx, wy)) {
    // MOV-09: the lunge turns the wolf toward its prey, and the
    // turn persists in the pose state like the footmen's.
    const tgt = foeTargetFor(i, wx, wy);
    if (tgt) {
      const d = turnedDir16(pose.dir, tgt.x - wx, tgt.y - wy);
      const pst = ANIMAL_POSE_STATE[i];
      if (pst) pst.dir = d;
      return { action: 'attack', dir: d };
    }
    return { action: 'attack', dir: pose.dir };
  }
  return { action: 'idle', dir: pose.dir };
}

function drawWolf(i, wx, wy) {
  const [sx, sy] = worldToScreen(wx, wy);
  const u = camS;
  shadow(sx, sy, 1.1 * u);
  if (selection.has(i)) drawSelRing(sx, sy, 1.4);
  if (drawDirUnit('wolf', dirWolfAct(i, wx, wy), sx, sy)) return;
  legs(sx, sy, u, [-0.6, -0.2, 0.4, 0.75], '#43464c');
  ctx.fillStyle = '#6e7278'; // lean grey body
  ctx.beginPath();
  ctx.ellipse(sx, sy - 0.95 * u, 1.15 * u, 0.52 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#43464c'; // dark saddle
  ctx.beginPath();
  ctx.ellipse(sx - 0.05 * u, sy - 1.24 * u, 0.85 * u, 0.28 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5a5e63'; // bushy tail, carried low
  ctx.lineWidth = 0.34 * u;
  ctx.beginPath();
  ctx.moveTo(sx - 1.05 * u, sy - 1.0 * u);
  ctx.lineTo(sx - 1.55 * u, sy - 0.55 * u);
  ctx.stroke();
  ctx.fillStyle = '#676b70'; // head
  ctx.beginPath();
  ctx.ellipse(sx + 1.25 * u, sy - 1.25 * u, 0.42 * u, 0.3 * u, 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b4b8bd'; // pale muzzle
  ctx.beginPath();
  ctx.ellipse(sx + 1.62 * u, sy - 1.15 * u, 0.24 * u, 0.16 * u, 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#43464c'; // pointed ears
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx + (1.02 + 0.15 * s) * u, sy - 1.46 * u);
    ctx.lineTo(sx + (1.10 + 0.15 * s) * u, sy - 1.78 * u);
    ctx.lineTo(sx + (1.22 + 0.15 * s) * u, sy - 1.44 * u);
    ctx.closePath();
    ctx.fill();
  }
}

// --- Unit animation art (UNIT_ART sets) -----------------------------
// Same inference model as the animals: the renderer gets positions
// every frame and no velocity or order state, so movement/facing
// come from the per-entity position delta, and work states come
// from the heuristics the client already maintains — carryKind (a
// villager hauling a load) and atNodeNow (a villager at a resource
// node) — plus two snapshots refreshed once per draw in
// updateUnitAnimState: atBuildNow (a villager beside its owner's
// unfinished building) and archerShoot (an archer whose arrow was
// just seen spawning). Melee attack is inferred by adjacency: a
// footman standing beside a living non-owned entity is mid-fight.
// Presentation only, never sim input.
const UNIT_ART_H = { villager: 2.55, archer: 2.55, militia: 2.6, maa: 2.65, scout: 3.1, spearman: 2.6, skirmisher: 2.55 };
const UNIT_POSE_STATE = {};
// Incremented once per draw() pass: the pose helpers memoize on it
// so the directional draw and the side-view fallback read ONE
// position delta per entity per pass (a second read would see a
// zero delta and report the unit as still).
let poseStamp = 0;
const atBuildNow = new Set();
const archerShoot = new Map(); // entity id -> {tick, face}
const seenProjKeys = new Set();
let frameSt = null; // the entityState() snapshot of the running draw

function unitPoseFor(i, wx, wy) {
  const st = UNIT_POSE_STATE[i] ||
    (UNIT_POSE_STATE[i] = { x: wx, y: wy, face: -1, dir: 4, stamp: -1, pose: null });
  if (st.stamp === poseStamp && st.pose) return st.pose;
  const dx = wx - st.x;
  const dy = wy - st.y;
  const moving = Math.abs(dx) + Math.abs(dy) > 0.0001;
  if (moving) {
    const sdx = dx - dy;
    if (sdx > 0.0001) st.face = 1;
    else if (sdx < -0.0001) st.face = -1;
    if (Math.hypot(dx, dy) > 0.004) {
      // Facing for the directional sheets: the world movement
      // angle through the one facing model (play/facing.js,
      // MOV-09) — the same quantization the villager sheets use.
      st.dir = dir16FromVector(dx, dy);
    }
  }
  st.x = wx;
  st.y = wy;
  st.pose = { moving, face: st.face, dir: st.dir };
  st.stamp = poseStamp;
  return st.pose;
}

// Per-draw refresh of the two inferred states the pose picker
// needs beyond carryKind/atNodeNow. Called from draw() with the
// frame's building list and entity snapshot.
function updateUnitAnimState(buildings, st) {
  atBuildNow.clear();
  const pos = st.pos;
  for (let i = 0; i < st.count; i++) {
    if (st.kinds[i] !== 0 || st.hp[i * 2] < 1) continue; // villagers only
    const wx = pos[i * 2];
    const wy = pos[i * 2 + 1];
    for (const b of buildings) {
      if (b.complete || b.owner !== st.owners[i]) continue;
      const rr = (b.size * CS) / 2 + 3.0;
      const dx = b.x - wx;
      const dy = b.y - wy;
      if (dx * dx + dy * dy <= rr * rr) {
        atBuildNow.add(i);
        break;
      }
    }
  }
  // Ranged releases: a projectile whose spawn key was not in the
  // previous draw is new; its start point is the shooter's position
  // at release (the sim's ranged units are the Archer and the
  // Skirmisher — both play the shoot pose off this projection).
  const proj = sim.projectiles();
  const now = sim.tick_count();
  const live = new Set();
  for (let p = 0; p < proj.length; p += 6) {
    const key = proj[p + 4] + ':' + proj[p] + ':' + proj[p + 1];
    live.add(key);
    if (seenProjKeys.has(key)) continue;
    seenProjKeys.add(key);
    if (now - proj[p + 4] > 3) continue; // first sighting, but stale
    let best = -1;
    let bestD2 = 2.0 * 2.0;
    for (let i = 0; i < st.count; i++) {
      if ((st.kinds[i] !== 4 && st.kinds[i] !== 10) || st.hp[i * 2] < 1) continue;
      const dx = pos[i * 2] - proj[p];
      const dy = pos[i * 2 + 1] - proj[p + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    if (best >= 0) {
      const sdx = (proj[p + 2] - proj[p]) - (proj[p + 3] - proj[p + 1]);
      archerShoot.set(best, {
        tick: proj[p + 4], face: sdx > 0 ? 1 : -1,
        // The shot's facing, through the one facing model.
        dir: dir16FromVector(proj[p + 2] - proj[p], proj[p + 3] - proj[p + 1]),
      });
    }
  }
  if (seenProjKeys.size > 1024) {
    for (const k of seenProjKeys) if (!live.has(k)) seenProjKeys.delete(k);
  }
}

// A living entity that is not i's owner's, close enough to be the
// footman's melee opponent (an enemy unit, or a Gaia animal — a
// boar being fought reads exactly the same).
function foeNearUnit(i, wx, wy) {
  if (!frameSt) return false;
  const st = frameSt;
  const pos = st.pos;
  for (let j = 0; j < st.count; j++) {
    if (j === i || st.hp[j * 2] < 1) continue;
    if (st.owners[j] === st.owners[i] || st.kinds[j] === KIND_TC) continue;
    const dx = pos[j * 2] - wx;
    const dy = pos[j * 2 + 1] - wy;
    if (dx * dx + dy * dy <= 2.3 * 2.3) return true;
  }
  return false;
}

// The nearest entity foeNearUnit would flag, as a position —
// the melee target a unit turns to face when it engages
// (MOV-09: melee engagement turns the unit toward its target).
// Same scan, same radius and exclusions; null when there is
// no foe in reach.
function foeTargetFor(i, wx, wy) {
  if (!frameSt) return null;
  const st = frameSt;
  const pos = st.pos;
  let best = null;
  let bestD2 = 2.3 * 2.3;
  for (let j = 0; j < st.count; j++) {
    if (j === i || st.hp[j * 2] < 1) continue;
    if (st.owners[j] === st.owners[i] || st.kinds[j] === KIND_TC) continue;
    const dx = pos[j * 2] - wx;
    const dy = pos[j * 2 + 1] - wy;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestD2) {
      bestD2 = d2;
      best = { x: pos[j * 2], y: pos[j * 2 + 1] };
    }
  }
  return best;
}

// A UNIT_ART image is drawable when loaded; the enemy variant is a
// palette-swap CANVAS, which spriteReady (an <img> test) would
// reject — accept either shape, like drawOriginalVillager does.
function unitArtReady(im) {
  return !!im && (im.naturalWidth > 0 || im.width > 0);
}
function unitArtPick(unit, action, n) {
  const key = unit + action[0].toUpperCase() + action.slice(1) + n;
  const red = drawOwner === foeOwner() ? UNIT_ART.imgRed[key] : null;
  const im = red || UNIT_ART.img[key];
  return unitArtReady(im) ? im : null;
}

// The frame for one unit this draw: {im, flip, action} or null when
// the chosen action has no art yet (the caller falls back to the
// previous drawing for that unit).
// The inferred action for one unit this draw: {action, n, face,
// dir, shotTick}. Shared by the directional-sheet draw (which adds
// the world facing `dir`) and the side-view picker below; `n` is
// the side-view frame number, the sheet frame is derived from the
// action + tick in dirSheetFrame.

// Generated combat audio bookkeeping: the last attack marker
// sounded per entity, so a swing sounds once, not per frame.
const atkSndMark = new Map();
function combatGainAt(wx, wy) {
  const [ccx, ccy] = s2w(canvas.width / 2, canvas.height / 2, camS, camOx, camOy);
  return distanceGain(Math.hypot(wx - ccx, wy - ccy));
}

function unitActionFor(unit, i, wx, wy) {
  const pose = unitPoseFor(i, wx, wy);
  const tick = sim.tick_count();
  let action = 'idle';
  let n = 1;
  let face = pose.face;
  let dir = pose.dir;
  let shotTick = -1;
  if (unit === 'villager') {
    if (pose.moving) {
      if (carryKind.has(i)) {
        action = 'carry';
        n = (Math.floor(tick / 7) + i) % 2 + 1;
      } else {
        action = 'walk';
        n = (Math.floor(tick / 7) + i) % 4 + 1;
      }
    } else if (atNodeNow.has(i)) {
      action = 'gather';
      n = Math.floor(tick / 8) % 3 + 1;
    } else if (atBuildNow.has(i)) {
      action = 'build';
      n = Math.floor(tick / 6) % 2 + 1;
    } else if (foeNearUnit(i, wx, wy)) {
      action = 'attack';
      n = Math.floor(tick / 7) % 3 + 1;
    }
  } else if (unit === 'scout') {
    if (pose.moving) {
      action = 'gallop';
      n = (Math.floor(tick / 6) + i) % 4 + 1;
    } else if (foeNearUnit(i, wx, wy)) {
      // The rider's sword slash (attack readability pass,
      // 2026-10-22): same foeNearUnit trigger as the footmen.
      action = 'attack';
      n = Math.floor(tick / 7) % 3 + 1;
    }
  } else if (unit === 'archer' || unit === 'skirmisher') {
    if (pose.moving) {
      action = 'walk';
      n = (Math.floor(tick / 7) + i) % 4 + 1;
    } else {
      const shot = archerShoot.get(i);
      if (shot && tick - shot.tick <= 18) {
        action = 'shoot';
        n = Math.min(3, Math.floor((tick - shot.tick) / 6) + 1);
        face = shot.face; // the arrow's screen direction, not the last walk facing
        dir = shot.dir; // ...and its world direction, for the sheets
        shotTick = shot.tick;
      }
    }
  } else { // militia | maa | spearman
    if (pose.moving) {
      action = 'walk';
      n = (Math.floor(tick / 7) + i) % 4 + 1;
    } else if (foeNearUnit(i, wx, wy)) {
      action = 'attack';
      n = Math.floor(tick / 7) % 3 + 1;
    }
  }
  // MOV-09: melee engagement turns the unit toward its target.
  // The attack pose is rendered in the turned facing (the stale
  // last-movement facing no longer strikes sideways), the turn
  // is written back into the pose state so an idle unit keeps
  // it (and its corpse inherits it), and the side-view flip
  // follows the facing. Ranged units already face their shot
  // (archerShoot above); work states face their node/site on
  // their own paths (updateVilAnim).
  if (action === 'attack') {
    const tgt = foeTargetFor(i, wx, wy);
    if (tgt) {
      dir = turnedDir16(dir, tgt.x - wx, tgt.y - wy);
      const f = faceForDir16(dir);
      if (f !== 0) face = f;
      const pst = UNIT_POSE_STATE[i];
      if (pst) {
        pst.dir = dir;
        if (f !== 0) pst.face = f;
      }
    }
  }
  // Generated combat audio: this runs on the draw path, so only
  // visible units are heard. The strike frame of the attack arc
  // (n == 2 of windup/strike/recover) sounds the weapon once per
  // swing; a fresh shot looses the bow and schedules the arrow's
  // landing a flight-time later.
  if (!playback) {
    if (action === 'attack') {
      const mark = `atk:${n}`;
      if (n === 2 && atkSndMark.get(i) !== mark) {
        const gain = combatGainAt(wx, wy);
        if (gain > 0.02) {
          playSfx(unit === 'spearman' ? 'hit.spear' : 'hit.sword', gain);
        }
      }
      atkSndMark.set(i, mark);
    } else if (action === 'shoot' && shotTick >= 0) {
      const mark = `shot:${shotTick}`;
      if (atkSndMark.get(i) !== mark) {
        atkSndMark.set(i, mark);
        const gain = combatGainAt(wx, wy);
        if (gain > 0.02) {
          playSfx('bow.release', gain);
          playSfx('arrow.hit', gain * 0.8, 0.24);
        }
      }
    }
  }
  return { action, n, face, dir, shotTick };
}

function unitArtImage(unit, i, wx, wy, pre) {
  const a = pre || unitActionFor(unit, i, wx, wy);
  const im = unitArtPick(unit, a.action, a.n);
  return im ? { im, flip: a.face > 0, action: a.action } : null;
}

// Draw a unit-art frame bottom-anchored at (sx, sy), hWorld tall,
// flipped horizontally when flip is set. False when not drawable.
function drawUnitPose(im, sx, sy, hWorld, flip) {
  if (!unitArtReady(im)) return false;
  const h = hWorld * camS;
  const w = h * ((im.naturalWidth || im.width) / (im.naturalHeight || im.height));
  if (flip) {
    ctx.save();
    ctx.translate(sx, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(im, -w / 2, sy - h, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(im, sx - w / 2, sy - h, w, h);
  }
  return true;
}

// An arrow in flight, centered at (cx, cy) and rotated to `ang`
// (its screen-space direction of travel): wooden shaft, steel
// triangular head, and — when `detailed` — pale fletching barbs at
// the tail. Replaces the M3 tail-line/dot marks.
function drawArrowShape(cx, cy, ang, detailed) {
  const u = camS;
  const hx = Math.cos(ang);
  const hy = Math.sin(ang);
  const px = -hy;
  const py = hx;
  const half = 0.62 * u; // half the arrow's length
  const tipX = cx + hx * half;
  const tipY = cy + hy * half;
  const tailX = cx - hx * half;
  const tailY = cy - hy * half;
  const hbX = cx + hx * half * 0.45; // the head's base center
  const hbY = cy + hy * half * 0.45;
  ctx.strokeStyle = '#a97c46'; // shaft
  ctx.lineWidth = Math.max(1, u * 0.1);
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(hbX, hbY);
  ctx.stroke();
  ctx.fillStyle = '#d9d9d9'; // head
  const hw = 0.13 * u;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(hbX + px * hw, hbY + py * hw);
  ctx.lineTo(hbX - px * hw, hbY - py * hw);
  ctx.closePath();
  ctx.fill();
  if (detailed) {
    ctx.strokeStyle = '#e8ddc8'; // fletching
    ctx.lineWidth = Math.max(1, u * 0.07);
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(tailX + (hx * 0.28 + px * s * 0.16) * u,
        tailY + (hy * 0.28 + py * s * 0.16) * u);
      ctx.stroke();
    }
  }
}

// --- Interface panels (top bar / commands / selection / toast) ------
// updateHud() was split per the AoE2-style layout: each panel updates
// from draw(), and the two panels that rebuild DOM (commands,
// selection) are signature-gated so they only touch the DOM when
// something they display actually changed — never at 60 fps.

let lastIdleVil = -1;
let lastIdleMil = -1;
let lastAge = -1; // M6: the last age tag shown in the top bar
// Generated-audio world state: the previous frame's own-seat HP
// map (entities + buildings) behind the under-attack cue, and
// the housed edge. Seeded silently on the first frame of a
// match (resetAudioWorldState, next to the feed's reset).
let audioPrevHp = null;
let audioPrevHpAll = null; // every entity/building, for combat noise
let audioPrevMetaAll = null; // kind/position memory for deaths (generated audio)
let audioPrevSheepOwners = new Map(); // sheep conversions bleat (generated audio)
let lastAttackAlert = null; // INF-01: { x, y, at } of the latest located alert
let audioHousedPrev = false;

// --- Teams T3b: ally flares (INF-04, NET-10) ---------------------
// A flare is a non-command net message ({type:'flare', x, y})
// beside the command stream: it never enters a bundle, never
// reaches the sim or the hashed state, and a replay need not
// contain it. Receivers paint a flashing X on the minimap in
// the SENDER's player color (seat 0 blue / seat 2 red — an
// adopted presentation choice, not a DE claim) reusing the
// INF-01 alert painter and its adopted 6 s lifetime / 500 ms
// blink (play/alerts.js; DE's "a few seconds" is not pinned to
// a number in the fetched source, spec register #3), and play
// a cue through the audio layer (the existing 'select' synth
// cue — no new asset; DE's flare sound is likewise unpinned).
// Solo/AI: the recipient set is empty; the sender still sees
// their own marker (presentation only — no DE parity is claimed
// for self-display).
let flareMarkers = []; // { x, y, at, color } — presentation only
let flareArm = false; // the Signal Allies button's one-shot arm

/// The minimap player color of an owner tag's seat.
function flareColorFor(owner) {
  return owner === 0 ? OWN_COLOR : ENEMY_COLOR;
}

/// Show a flare marker (mine or the peer's) and, for a received
/// flare, play the cue. Markers are pruned by the frame loop's
/// minimap paint (alertFresh owns the 6 s window).
function showFlare(x, y, owner, received) {
  flareMarkers.push({ x, y, at: performance.now(), color: flareColorFor(owner) });
  if (received) playAudioCue('select');
}

/// Place my flare at a world point: my own marker shows at
/// once (presentation), and in an online match the envelope
/// rides the room socket to the peer. Never a command — the
/// lockstep session is not involved, by NET-10's discipline.
function sendFlare(x, y) {
  showFlare(x, y, localOwner, false);
  if (net && net.client && net.phase === 'playing') {
    net.client.send({ type: 'flare', x, y });
  }
}

/// Arm (or disarm) the one-shot flare click and reflect it on
/// the button. Esc disarms too (the keydown stack's first step,
/// beside placement).
function setFlareArm(on) {
  flareArm = !!on;
  const btn = document.getElementById('flare-btn');
  if (btn && btn.classList) btn.classList.toggle('active', flareArm);
}

function updateTopBar() {
  // Diplomacy (Package K): an open diplomacy screen stays live.
  if (diploOverlay && diploOverlay.style.display !== 'none') refreshDiplo();
  // INF-11 + INF-06 (wave-1 leftovers): the per-minute score
  // sample for the post-game timeline, and the two new live
  // panels staying live while open.
  sampleScore();
  if (scoreOverlay && scoreOverlay.style.display !== 'none') refreshScoreboard();
  if (techtreeOverlay && techtreeOverlay.style.display !== 'none') refreshTechTree();
  const [food, wood, gold, stone] = myStock();
  resFood.textContent = Math.floor(food);
  resWood.textContent = Math.floor(wood);
  resGold.textContent = Math.floor(gold);
  resStone.textContent = Math.floor(stone);
  // M6: the age chip — the player's current age, always visible.
  const age = myAge();
  if (age !== lastAge) {
    lastAge = age;
    resAge.textContent = AGE_NAMES[age] || AGE_NAMES[0];
  }
  const pop = myPop();
  const cap = myPopCap();
  resPop.textContent = `${pop} / ${cap}`;
  // INF-08: the match clock — elapsed GAME time (ticks ÷ 60, the
  // sim ticks at 60 Hz), mm:ss, h:mm:ss past an hour, so speed
  // settings stretch it exactly as they stretch the game.
  // Restored 2026-11-16 (client batch, Claudio's standing
  // DE-fidelity rule), reversing the 2026-10-17 removal
  // (1432660). updateTopBar runs on every frame in every state
  // (the frame loop draws through Pause, the end screen and
  // playback), and the element is a permanent top-bar child —
  // so the clock cannot disappear after Resume, and while
  // paused it shows the frozen game time, as DE's does.
  if (gameClock) {
    const secs = Math.floor(sim.tick_count() / 60);
    const hh = Math.floor(secs / 3600);
    const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    gameClock.textContent = hh > 0 ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  // VIC-03: the relic countdown readout — the Package C
  // conditions ship no in-match clock, so this chip is the
  // minimal readout in their style: it appears only while an
  // all-relics countdown runs (either player's — DE announces
  // the countdown to the whole table), showing whose it is and
  // the game time left, and hides the tick it cancels or ends.
  if (relicCountdownChip && relicCountdownVal) {
    const holder = sim && typeof sim.relic_countdown_holder === 'function'
      ? sim.relic_countdown_holder() : -1;
    if (holder >= 0 && typeof sim.relic_countdown_ticks_left === 'function') {
      const secs = Math.ceil(sim.relic_countdown_ticks_left() / 60);
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      relicCountdownVal.textContent = t(
        holder === localOwner ? 'victory.relicCountdown' : 'victory.relicCountdownFoe',
        { time: `${mm}:${ss}` });
      relicCountdownChip.hidden = false;
    } else {
      relicCountdownChip.hidden = true;
    }
  }
  // Package I: the Monument countdown readout, in the VIC-03
  // chip's style — it appears only while a player holds the
  // Monument (the countdown runs only then; while Gaia holds
  // it the clock stands at the full countdown and no chip
  // shows), naming the holder and the game time left, and
  // hides the tick the hold is lost or the match ends.
  if (kothCountdownChip && kothCountdownVal) {
    const holder = sim && typeof sim.koth_owner === 'function'
      ? sim.koth_owner() : -1;
    if ((holder === 0 || holder === 2) && typeof sim.koth_ticks_left === 'function') {
      const secs = Math.ceil(sim.koth_ticks_left() / 60);
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      kothCountdownVal.textContent = t(
        holder === localOwner ? 'victory.kothCountdown' : 'victory.kothCountdownFoe',
        { time: `${mm}:${ss}` });
      kothCountdownChip.hidden = false;
    } else {
      kothCountdownChip.hidden = true;
    }
  }
  // VIC-02: the Wonder countdown readout, in the VIC-03
  // chip's style — it appears only while a completed Wonder's
  // countdown runs (either player's), naming the holder and
  // the game time left, and hides the tick the Wonder falls
  // or the match ends.
  if (wonderCountdownChip && wonderCountdownVal) {
    const holder = sim && typeof sim.wonder_countdown_holder === 'function'
      ? sim.wonder_countdown_holder() : -1;
    if (holder >= 0 && typeof sim.wonder_countdown_ticks_left === 'function') {
      const secs = Math.ceil(sim.wonder_countdown_ticks_left() / 60);
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      wonderCountdownVal.textContent = t(
        holder === localOwner ? 'victory.wonderCountdown' : 'victory.wonderCountdownFoe',
        { time: `${mm}:${ss}` });
      wonderCountdownChip.hidden = false;
    } else {
      wonderCountdownChip.hidden = true;
    }
  }
  // Warn tint when housed (reason 3) or simply at the cap.
  const housedNow = myTrainBlock() === 3 || pop >= cap;
  resPop.classList.toggle('warn', housedNow);
  // Idle indicators (INF-03): live counts from the sim's idle
  // queries; the buttons light up while anyone is standing free.
  const nVil = myIdleVillagers().length;
  if (nVil !== lastIdleVil) {
    // Generated audio: a villager BECOMING idle earns at most
    // one very soft tick (the engine throttles it to one per
    // 20 s, and the count only rising counts — never a nag).
    if (lastIdleVil >= 0 && nVil > lastIdleVil) playAudioCue('idleTick');
    lastIdleVil = nVil;
    idleVilCount.textContent = String(nVil);
    idleVilBtn.classList.toggle('has-idle', nVil > 0);
  }
  const nMil = myIdleMilitary().length;
  if (nMil !== lastIdleMil) {
    lastIdleMil = nMil;
    idleMilCount.textContent = String(nMil);
    idleMilBtn.classList.toggle('has-idle', nMil > 0);
  }
  updateAudioWorldState(housedNow);
}

/// Generated audio from own-seat state transitions: the housed
/// edge, and HP dropping anywhere in our own village (units,
/// the Town Center, buildings) — the under-attack warning. All
/// of it reads state the client already holds for its own seat
/// (fog-fair by construction), only while a match is being
/// played (never during replay playback), and the engine's
/// gate hard-throttles the attack cue to one per 9 s.
///
/// INF-01 (2026-10-22 night run): the same own-HP diff now
/// also LOCATES the alert — play/alerts.js finds which own
/// thing lost HP and where it stands; the minimap flashes
/// there for a few seconds and the go-to key jumps the camera
/// to it (SEL-10). One located alert per 9 s, the cue's own
/// clock, so horn and marker can never disagree.
///
/// INF-10 (2026-10-22 night run): the all-owners HP diff earns
/// ambient combat noise, gain-scaled by the nearest drop's
/// distance to the camera center — a fight is heard in
/// proportion to how close the view is to it.
function updateAudioWorldState(housedNow) {
  if (!sim || playback) return;
  if (housedNow && !audioHousedPrev) playAudioCue('housed');
  audioHousedPrev = housedNow;
  const hp = new Map();
  const hpAll = new Map();
  const meta = new Map();
  const st = entityState();
  const sheepOwners = new Map();
  for (let i = 0; i < st.count; i++) {
    const key = 'e' + i;
    hpAll.set(key, st.hp[i * 2]);
    meta.set(key, { x: st.pos[i * 2], y: st.pos[i * 2 + 1], kind: st.kinds[i] });
    if (st.owners[i] === localOwner) hp.set(key, st.hp[i * 2]);
    if (st.kinds[i] === 5) {
      sheepOwners.set(i, st.owners[i]);
      // A sheep joining our herd bleats — the conversion sound
      // of the reference (generated set, distance-scaled).
      const prevOwner = audioPrevSheepOwners.get(i);
      if (prevOwner != null && prevOwner !== localOwner
          && st.owners[i] === localOwner) {
        const [ccx, ccy] = s2w(canvas.width / 2, canvas.height / 2, camS, camOx, camOy);
        const gain = distanceGain(Math.hypot(st.pos[i * 2] - ccx, st.pos[i * 2 + 1] - ccy));
        if (gain > 0.02) playSfx('sheep.baa', gain);
      }
    }
  }
  for (const b of buildingList()) {
    const key = 'b' + b.id;
    hpAll.set(key, b.hpFrac);
    meta.set(key, { x: b.x, y: b.y, kind: b.kind, building: true });
    if (b.owner === localOwner) hp.set(key, b.hpFrac);
  }
  if (audioPrevHp) {
    const drop = firstHpDrop(audioPrevHp, hp, meta);
    if (drop) {
      // The alert is typed, as in the reference: bells when the
      // town is under attack (a building, or a villager), the
      // horn when soldiers are taking the hit.
      const dm = meta.get(drop.key);
      playAttackAlert(drop.key.startsWith('b') || (dm && dm.kind === 0));
      const now = performance.now();
      if (alertDue(lastAttackAlert, now)) {
        lastAttackAlert = { x: drop.x, y: drop.y, at: now };
      }
    }
    const [ccx, ccy] = s2w(canvas.width / 2, canvas.height / 2, camS, camOx, camOy);
    const fight = nearestHpDrop(audioPrevHpAll, hpAll, meta, ccx, ccy);
    if (fight) {
      const gain = distanceGain(fight.dist);
      if (gain > 0.02) {
        playAudioCueScaled('combat', gain);
        // A fighting animal growls over the fray (generated set).
        const fm = meta.get(fight.key);
        if (fm && fm.kind === 11) playSfx('wolf.growl', gain);
        else if (fm && fm.kind === 6) playSfx('boar.grunt', gain);
      }
    }
    // Generated audio: deaths and destructions ride the same
    // all-owners diff — an entity whose hp crossed to a
    // tombstone, or a building that left the list entirely.
    if (audioPrevMetaAll) {
      const DEATH_KEYS = {
        0: 'death.human', 2: 'death.cavalry', 3: 'death.human',
        4: 'death.human', 5: 'sheep.death', 6: 'boar.death',
        7: 'deer.death', 8: 'death.human', 9: 'death.human',
        10: 'death.human', 11: 'wolf.death',
      };
      for (const [key, before] of audioPrevHpAll) {
        const m = audioPrevMetaAll.get(key);
        if (!m) continue;
        const cur = hpAll.get(key);
        const dead = m.building
          ? (cur == null || cur <= 0)
          : (before >= 1 && (cur == null || cur < 1));
        if (!dead) continue;
        const gain = distanceGain(Math.hypot(m.x - ccx, m.y - ccy));
        if (gain <= 0.02) continue;
        // Wall segments fall silently — only real structures
        // crash (building kinds 9 and 14 are the two walls).
        if (m.building) {
          if (m.kind !== 9 && m.kind !== 14) playSfx('build.destroy', gain);
        } else if (DEATH_KEYS[m.kind]) {
          playSfx(DEATH_KEYS[m.kind], gain);
        }
      }
    }
  }
  playAmbience();
  audioPrevHp = hp;
  audioPrevHpAll = hpAll;
  audioPrevMetaAll = meta;
  audioPrevSheepOwners = sheepOwners;
}

/// One training attempt for a train button; true when the sim
/// (or the lockstep session) accepted the order. Extracted from
/// runCommandButton so the Shift repeat below runs the identical
/// order a plain click runs — never a parallel path.
function attemptTrain(id) {
  if (id === 'train') return issue({ t: 'train_vil', tc: panelTcId() });
  const kindTag = {
    'train-scout': 2, 'train-militia': 3, 'train-archer': 4,
    'train-spearman': 9, 'train-skirmisher': 10,
    'train-knight': 12, 'train-cavalry-archer': 14,
    'train-petard': 15, 'train-trade-cart': 16, 'train-ram': 17,
    'train-mangonel': 18, 'train-scorpion': 19,
    'train-monk': 20, 'train-fishing-ship': 23,
    'train-galley': 24, 'train-fire-galley': 25,
    'train-demolition-raft': 26, 'train-hulk': 27,
    'train-transport-ship': 32,
    'train-trade-cog': 33,
  }[id];
  if (kindTag == null) return false;
  return selectedBuilding && selectedBuilding.type === 'building'
    ? issue({ t: 'train_at', b: selectedBuilding.id, k: kindTag })
    : false;
}

/// The refusal flash a single train click produces (the wording
/// is unchanged); shown when a train run queued nothing at all.
function flashTrainRefusal(id) {
  if (id === 'train') {
    const reason = myTrainBlock();
    flash(['', t('train.noFoodVillager'),
      t('block.queueFull'), t('train.housedShort')][reason] || t('block.cannotTrain'));
    return;
  }
  if (selectedBuilding) {
    const kindTag = {
      'train-scout': 2, 'train-militia': 3, 'train-archer': 4,
      'train-spearman': 9, 'train-skirmisher': 10,
      'train-knight': 12, 'train-cavalry-archer': 14,
      'train-petard': 15, 'train-trade-cart': 16, 'train-ram': 17,
      'train-mangonel': 18, 'train-scorpion': 19,
      'train-monk': 20, 'train-fishing-ship': 23,
      'train-galley': 24, 'train-fire-galley': 25,
      'train-demolition-raft': 26, 'train-hulk': 27,
      'train-transport-ship': 32,
      'train-trade-cog': 33,
    }[id];
    const reason = sim.building_train_block(selectedBuilding.id, kindTag);
    flash(['', t('train.noResourcesUnit'),
      t('block.queueFull'), t('train.housedShort')][reason] || t('block.cannotTrain'));
  }
}

// Shift+train x5 (2026-10-19 study fix, gap 4): DE queues five
// of a unit when Shift is held on its train button or hotkey.
// The repeat is deliberately dumb — the same issue() a plain
// click makes, up to five times, stopping at the first refusal;
// food, queue and housing rules stay the sim's. Research
// buttons are not train buttons and never repeat.
const SHIFT_TRAIN_COUNT = 5;

/// Run one command-panel button by id — the single implementation
/// behind the panel's delegated click listener AND the M13
/// hotkeys, so a key press and a click can never drift apart.
/// Callers gate on the button not being disabled (the listener
/// checks the element; the hotkey path checks it too). `times`
/// is the Shift+train repeat count (SHIFT_TRAIN_COUNT with Shift
/// held, 1 otherwise); only train buttons honor it.
function runCommandButton(id, times = 1) {
  if (id === 'train' || id === 'train-scout'
    || id === 'train-militia' || id === 'train-archer'
    || id === 'train-spearman' || id === 'train-skirmisher'
    || id === 'train-knight' || id === 'train-cavalry-archer'
    || id === 'train-petard' || id === 'train-trade-cart' || id === 'train-ram'
    || id === 'train-mangonel' || id === 'train-scorpion' || id === 'train-monk'
    || id === 'train-fishing-ship' || id === 'train-galley'
    || id === 'train-fire-galley' || id === 'train-demolition-raft'
    || id === 'train-hulk' || id === 'train-transport-ship' || id === 'train-trade-cog') {
    let done = 0;
    while (done < times && attemptTrain(id)) done++;
    if (done === 0) flashTrainRefusal(id);
    else playAudioCue(id === 'train' ? 'orderVillager' : 'orderMilitary');
    return;
  }
  if (id === 'page-eco' || id === 'page-mil') {
    // UI FIX 4 addendum: the root openers arm the very page the
    // Q / W hotkeys arm — one shared buildPage state drives the
    // rendered grid for mouse and keyboard alike.
    buildPage = id === 'page-eco' ? 'eco' : 'mil';
    repairArm = false;
    healArm = false;
    playAudioCue('click');
  } else if (id === 'page-back') {
    placement = null;
    repairArm = false;
    healArm = false;
    buildPage = null; // back to the root page
    playAudioCue('click');
  } else if (id === 'auto-explore') {
    // SEL-17: the selected scouts' AutoExplore toggle — the same
    // order the G key issues (toggleAutoExplore plays the cue).
    toggleAutoExplore();
  } else if (id === 'attack-move' || id === 'patrol' || id === 'attack-ground') {
    // CMB-10/11: arm (or disarm) order targeting — the click
    // that follows names the destination, exactly like build
    // placement. Re-clicking the armed button disarms it.
    // CMB-16 (Castle P4b): Attack Ground arms the same way for
    // the Mangonel — the click that follows names the point.
    const kind = id === 'attack-move' ? 'attackmove'
      : id === 'attack-ground' ? 'attackground' : 'patrol';
    orderArm = orderArm === kind ? null : kind;
    if (orderArm) {
      placement = null;
      repairArm = false;
      flash(t(kind === 'attackmove' ? 'flash.attackMoveArm'
        : kind === 'attackground' ? 'flash.attackGroundArm' : 'flash.patrolArm'));
      healArm = false;
    }
    playAudioCue('click');
  } else if (id === 'heal') {
    // Castle P5a (MNK-10): arm (or disarm) Heal targeting — the
    // click that follows picks one of our wounded units, exactly
    // like Repair's arm. Re-clicking the armed button disarms it.
    healArm = !healArm;
    if (healArm) {
      placement = null;
      repairArm = false;
      orderArm = null;
      convertArm = false;
      flash(t('flash.healArm'));
    }
    playAudioCue('click');
  } else if (id === 'convert') {
    // Castle P5b (MNK-03): arm (or disarm) Convert targeting —
    // the click that follows picks an enemy unit, exactly like
    // Heal's arm. Re-clicking the armed button disarms it.
    convertArm = !convertArm;
    if (convertArm) {
      placement = null;
      repairArm = false;
      orderArm = null;
      healArm = false;
      flash(t('flash.convertArm'));
    }
    playAudioCue('click');
  } else if (id.startsWith('formation-')) {
    // MOV-07: set (or clear) the standing formation choice —
    // a client-side setting like the build page, applied at
    // once, issuing nothing: it names the shape of the NEXT
    // group ground move. renderCommands repaints the faces.
    formationChoice.choose(id.slice('formation-'.length));
    renderCommands();
    playAudioCue('click');
  } else if (id.startsWith('stance-')) {
    // CMB-09: set the stance of every selected military unit —
    // a setting, applied at once, no targeting.
    const tag = Number(id.slice(7));
    const st = entityState();
    let any = false;
    for (const uid of selectedUnits()) {
      if (![2, 3, 4, 8, 9, 10].includes(st.kinds[uid])) continue;
      if (issue({ t: 'stance', e: uid, s: tag })) any = true;
    }
    if (any) playAudioCue('click');
  } else if (id === 'town-bell') {
    // GAR-07: ring the selected Town Center's bell (the sim holds
    // the rung state; the second ring sends everyone back).
    if (issue({ t: 'town_bell', tc: panelTcId() })) playAudioCue('orderBuilding');
  } else if (id === 'reseed-queue') {
    // ECO-14: buy one farm reseed ahead at the selected Mill
    // (60 wood, paid now; right-click refunds — see the grid's
    // contextmenu listener).
    if (selectedBuilding && selectedBuilding.type === 'building') {
      if (issue({ t: 'queue_reseed', b: selectedBuilding.id })) {
        playAudioCue('orderBuilding');
      } else {
        flash(t('block.noResources'));
      }
    }
  } else if (id === 'reseed-auto') {
    // ECO-14: flip the selected Mill owner's auto-reseed toggle.
    if (selectedBuilding && selectedBuilding.type === 'building') {
      const [, auto] = sim.reseed_for(localOwner);
      if (issue({ t: 'set_auto_reseed', b: selectedBuilding.id, on: auto !== 1 })) {
        playAudioCue('orderBuilding');
      }
    }
  } else if (id === 'trap-reseed-queue') {
    // Water W2b: buy one trap reseed ahead at the selected
    // Dock (100 wood, paid now; right-click refunds — see the
    // grid's contextmenu listener).
    if (selectedBuilding && selectedBuilding.type === 'building') {
      if (issue({ t: 'queue_trap_reseed', b: selectedBuilding.id })) {
        playAudioCue('orderBuilding');
      } else {
        flash(t('block.noResources'));
      }
    }
  } else if (id === 'trap-reseed-auto') {
    // Water W2b: flip the selected Dock owner's auto
    // trap-reseed toggle.
    if (selectedBuilding && selectedBuilding.type === 'building') {
      const [, auto] = sim.trap_reseed_for(localOwner);
      if (issue({ t: 'set_auto_trap_reseed', b: selectedBuilding.id, on: auto !== 1 })) {
        playAudioCue('orderBuilding');
      }
    }
  } else if (id === 'build-fish-trap') {
    // Water W2b: arm (or disarm) Fish Trap placement from the
    // Fishing Ship's panel — the build-* branch below cannot
    // parse this id (its kind rides the button, not a number).
    repairArm = false;
    wallAnchor = null;
    wallAnchorPending = false; // walldrag fix: arming the trap starts with no wall anchor
    placement = placement && placement.kind === 24 ? null : { kind: 24 };
    playAudioCue(placement ? 'orderBuilding' : 'click');
  } else if (id === 'unload-transport') {
    // Water W4 (GAR-09): unload the selected Transport Ship at
    // a shoreline (it sails to one first if needed).
    const selT = selectedUnits();
    if (selT.length === 1) {
      if (issue({ t: 'unload_t', ship: selT[0] })) playAudioCue('orderBuilding');
    }
  } else if (id === 'ungarrison') {
    // GAR-03: voluntary ungarrison of the selected building or TC.
    // Castle P4a: a selected Ram ungarrisons the same way (its
    // passengers step out where it stands).
    const selU = selectedUnits();
    if (selU.length === 1) {
      const stU = entityState();
      if (stU.kinds[selU[0]] === 17 && stU.owners[selU[0]] === localOwner) {
        if (issue({ t: 'ungarrison_u', host: selU[0] })) playAudioCue('orderBuilding');
        return;
      }
    }
    if (selectedBuilding && selectedBuilding.type === 'tc') {
      if (issue({ t: 'ungarrison_tc', tc: panelTcId() })) playAudioCue('orderBuilding');
    } else if (selectedBuilding && selectedBuilding.type === 'building') {
      if (issue({ t: 'ungarrison_b', b: selectedBuilding.id })) playAudioCue('orderBuilding');
    }
  } else if (id === 'retrieve-relic') {
    // Castle P5d (MNK-09): the Monastery panel's retrieve —
    // the nearest own fielded Monk who is not already carrying
    // walks to the selected Monastery and lifts its first
    // garrisoned relic out (the same PickupRelic order the
    // right-click issues; the sim re-validates it).
    if (selectedBuilding && selectedBuilding.type === 'building') {
      const rid = firstGarrisonedRelic(selectedBuilding.id);
      if (rid != null) {
        const stR = entityState();
        let best = null;
        let bestD2 = Infinity;
        for (let i = 0; i < stR.count; i++) {
          if (stR.kinds[i] !== 20 || stR.owners[i] !== localOwner
              || stR.hp[i * 2] < 1 || (stR.garrisoned && stR.garrisoned[i])) continue;
          if (typeof sim.carrying_relic === 'function' && sim.carrying_relic(i) >= 0) continue;
          const d2 = (stR.pos[i * 2] - selectedBuilding.x) ** 2
            + (stR.pos[i * 2 + 1] - selectedBuilding.y) ** 2;
          if (d2 < bestD2) { bestD2 = d2; best = i; }
        }
        if (best != null && issue({ t: 'pickup', e: best, tg: rid })) {
          playAudioCue('orderBuilding');
        } else {
          flash(t('flash.noFreeMonk'));
        }
      }
    }
  } else if (id === 'stop') {
    // SEL-14: halt every selected unit where it stands.
    stopSelectedUnits();
  } else if (id === 'delete') {
    // SEL-14: the panel Delete is the Shift+Delete form —
    // every selected unit.
    deleteSelectedUnits(true);
  } else if (id === 'delete-building') {
    // SEL-14 + BLD-02: destroy the selected own building.
    deleteSelectedBuilding();
  } else if (id === 'repair') {
    // BLD-17: arm (or disarm) Repair targeting — the click that
    // follows picks the building, exactly like build placement.
    repairArm = !repairArm;
    if (repairArm) {
      placement = null;
      healArm = false;
      flash(t('flash.repairArm'));
    }
    playAudioCue('click');
  } else if (id.startsWith('build-')) {
    const kind = Number(id.slice(6));
    repairArm = false;
    wallAnchor = null;
    wallAnchorPending = false; // walldrag fix: (re)arming a kind starts with no wall anchor
    // Package J (BLD-13): a wall button's press cycle is wall →
    // its gate → off (the gate rides the wall's button — see
    // buildBtn); every other kind keeps the plain toggle.
    const gateKind = GATE_OF_WALL[kind];
    if (gateKind != null && placement && placement.kind === kind) {
      placement = { kind: gateKind };
    } else if (gateKind != null && placement && placement.kind === gateKind) {
      placement = null;
    } else {
      placement = placement && placement.kind === kind ? null : { kind };
    }
    playAudioCue(placement ? 'orderBuilding' : 'click');
    // The page STAYS armed while placement runs (UI FIX 4
    // addendum cancel rule): cancelling placement — Esc, a
    // right-click, re-clicking the building — lands back on the
    // page the building came from; only a further Esc, a
    // right-click on the open page, or Back returns to the root.
  } else if (id === 'research-loom' || id === 'research-age' || id === 'research-wheelbarrow' || id === 'research-handcart' || id === 'research-townwatch' || id === 'research-townpatrol') {
    // M6: Town Center research (shared queue with training).
    // The age button is dynamic (DE's single advance slot): from
    // Dark it researches Feudal (tag 1), from Feudal Castle (7).
    // Package K (VIS-03): the Town Watch line rides the same
    // branch — Town Watch (27), then Town Patrol (28) in its cell.
    const tag = id === 'research-loom' ? 0
      : id === 'research-wheelbarrow' ? 6
      : id === 'research-handcart' ? 15
      : id === 'research-townwatch' ? 27
      : id === 'research-townpatrol' ? 28
      : myAge() >= 2 ? 18
      : myAge() >= 1 ? 14 : 1;
    const ok = issue({ t: 'research_tc', tc: panelTcId(), tech: tag });
    if (!ok) {
      const rb = myResearchBlockTc(tag);
      flash(tag === 1 && rb === 4
        ? t('cmd.feudalNeeds')
        : tag === 14 && rb === 4
          ? t('cmd.castleNeeds')
          : tag === 18 && rb === 4
            ? t('cmd.imperialNeeds')
            : RESEARCH_BLOCK_TITLES[rb] || t('block.cannotResearch'));
    } else {
      playAudioCue('orderBuilding');
    }
  } else if (id.startsWith('research-')) {
    // M6: building research — Blacksmith lines + Man-at-Arms,
    // and the 2026-10-22 Feudal completion set (Forging, Scale
    // Barding, Bloodlines, the camp economy techs, Horse Collar).
    const tag = {
      'research-fletching': 2, 'research-scalemail': 3,
      'research-padded': 4, 'research-maa': 5,
      'research-forging': 7, 'research-barding': 8,
      'research-bloodlines': 9, 'research-doublebit': 10,
      'research-lightcavalry': 16, 'research-husbandry': 17,
      'research-caravan': 19,
      'research-ballistics': 20, 'research-murderholes': 21,
      'research-treadmill': 22, 'research-masonry': 23,
      'research-fortifiedwall': 24,
      'research-coinage': 25, 'research-banking': 26,
      'research-conscription': 29,
      'research-drilledmarch': 58, 'research-siegecarpentry': 59,
      'research-goldmining': 11, 'research-stonemining': 12,
      'research-horsecollar': 13,
      'research-heavyplow': 30, 'research-croprotation': 31,
      'research-sanctity': 32, 'research-fervor': 33,
      'research-herbalmedicine': 34,
      'research-atonement': 35, 'research-devotion': 36,
      'research-redemption': 37, 'research-heresy': 38,
      'research-blockprinting': 39, 'research-illumination': 40,
      'research-theocracy': 41, 'research-faith': 42,
      'research-bowsaw': 43, 'research-twomansaw': 44,
      'research-fishinglines': 45, 'research-gillnets': 46,
      'research-mediumwarships': 47,
      'research-demolitionship': 57,
      'research-careening': 48, 'research-clinkerconstruction': 49,
      'research-drydock': 50, 'research-carvelhull': 51, 'research-shipwright': 52,
      'research-siegeengineers': 53,
      'research-guardtower': 54, 'research-keep': 55, 'research-arrowslits': 56,
    }[id];
    if (tag != null && selectedBuilding && selectedBuilding.type === 'building') {
      if (!issue({ t: 'research_at', b: selectedBuilding.id, tech: tag })) {
        flash(RESEARCH_BLOCK_TITLES[sim.research_block_at(selectedBuilding.id, tag)]
          || t('block.cannotResearch'));
      } else {
        playAudioCue('orderBuilding');
      }
    }
  } else if (id.startsWith('trade-')) {
    // TRD-01..03: Market trades through the order choke point —
    // one lot per click, five on Shift+click (the delegated
    // listener passes the count, as for training). Each trade
    // re-reads the sim's live price: every executed trade moves
    // the global rate, so a held Shift buys five lots at five
    // successive prices, never five at the first.
    const [, side, res] = id.split('-');
    const tag = { food: 1, wood: 2, stone: 4 }[res];
    if (tag != null && selectedBuilding && selectedBuilding.type === 'building') {
      let done = 0;
      while (done < times
        && issue({ t: side === 'buy' ? 'mbuy' : 'msell', b: selectedBuilding.id, r: tag })) {
        done++;
      }
      if (done === 0) { flash(t('block.cannotTrade')); playSfx('ui.error'); }
      else if (!playSfx('ui.coin')) playAudioCue('click');
    }
  }
}

function cmdButton({ id, icon, img, label, costIcon, cost, cost2Icon, cost2, title, disabled, active, key }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = id;
  btn.className = 'cmd-btn' + (active ? ' active' : '');
  btn.disabled = !!disabled;
  // UI FIX 4 (Claudio, 2026-10-19): the DE command button is
  // JUST a square with its icon — no name and no price printed
  // on the face. Name and full cost (both resources, where two
  // apply) live in the hover tooltip: every call site's title
  // states them (e.g. 'Train Militia — 60 food · 20 gold').
  // The label/cost arguments stay in the signature because the
  // call sites pass them alongside the title; the face renders
  // only the glyph and the hotkey letter at its top-left corner.
  // NO indicators on the face (Claudio, 2026-10-19 addendum):
  // the production queue count is NOT a badge here — it lives
  // where DE puts it, in the selection panel's info line
  // (queue length + progress %), which updateSelPanel renders.
  btn.title = title;
  const glyph = img
    ? pngIcon(img, 'cmd-icon')
    : `<svg class="cmd-icon"><use href="#${icon}"/></svg>`;
  btn.innerHTML =
    `<span class="cmd-icon-wrap">${glyph}` +
    (key ? `<span class="cmd-key">${key}</span>` : '') +
    `</span>`;
  return btn;
}

let cmdSig = ''; // signature of the last-rendered command context

// Train-block explanations, indexed by the sim's TrainBlock tag
// (shared shape for the Town Center and production buildings).
// i18n: rebuilt by refreshNames().
let TRAIN_BLOCK_TITLES = [
  '',
  'Not enough resources.',
  'The training queue is full.',
  'Housed: population is at capacity — training is refused until a House stands.',
];

// Contextual commands, bottom-left: units selected (with a villager
// among them) -> build buttons (driving the existing placement
// flow); Town Center selected -> train Villager; Barracks selected
// -> train Militia/Archer; nothing -> an empty panel (DE's command
// panel carries no explanatory text). Button ids are stable across
// rebuilds; clicks are handled by the one delegated listener on
// #cmd-grid in main().
function renderCommands() {
  const selUnits = selectedUnits();
  const st = entityState();
  const hasVillager = selUnits.some((id) => st.kinds[id] === 0);
  const wood = myStock()[1];
  const reason = myTrainBlock();
  const queue = myTrainQueueLen();
  const bk = selectedBuilding && selectedBuilding.type === 'building'
    ? buildingList().find((b) => b.id === selectedBuilding.id) || null
    : null;
  // M5: an enemy building/TC selection is information-only — its
  // context renders nothing, never command buttons.
  const foeSel = !!selectedBuilding && selectedBuilding.owner === foeOwner();
  // M6: each production/research building gets its own context.
  const BUILDING_CONTEXT = { 2: 'barracks', 3: 'lumbercamp', 4: 'mill', 5: 'miningcamp', 6: 'range', 7: 'stable', 8: 'blacksmith', 10: 'tower', 11: 'outpost', 12: 'market', 15: 'castle', 16: 'university', 17: 'siegeworkshop', 20: 'monastery', 23: 'dock', 25: 'tower', 26: 'tower' };
  const context = selUnits.length > 0
    ? (hasVillager ? 'build' : 'units')
    : selectedBuilding
      ? (foeSel ? 'foe'
        : selectedBuilding.type === 'tc' ? 'tc'
        : (bk && BUILDING_CONTEXT[bk.kind]) || 'none')
      : 'none';
  // SEL-17: the AutoExplore button lives in the units context and
  // shows when any of the LOCAL player's Scout Cavalry is in the
  // selection — every scout is eligible, starting or trained
  // (current DE, update 111772); the sim answers eligibility per
  // entity and the client only mirrors it. The pressed face is on
  // when any selected scout is exploring (a mixed selection
  // toggles uniformly — see toggleAutoExplore).
  const selScouts = context === 'units'
    ? selUnits.filter((id) => sim.entity_can_auto_explore(id)) : [];
  const scoutSel = selScouts.length > 0;
  const scoutAuto = scoutSel
    && selScouts.some((id) => sim.entity_auto_explore()[id] === 1);
  // CMB-09/10/11: the military orders (Attack Move, Patrol) and
  // the stance row show in the units context whenever a military
  // unit is selected. The pressed stance face is the stance every
  // selected military unit shares, read from the sim's
  // per-entity tags (-1 when the selection is mixed).
  const selMil = context === 'units'
    ? selUnits.filter((id) => [2, 3, 4, 8, 9, 10].includes(st.kinds[id])) : [];
  // Water W2b (ECO-15): the Fish Trap's builder selection — our
  // own Fishing Ships in the units selection carry the Build
  // Fish Trap button (the ship panel's one build order).
  const selShips = context === 'units'
    ? selUnits.filter((id) => st.kinds[id] === 23 && st.owners[id] === localOwner) : [];
  const milStanceTags = selMil.length ? sim.entity_stance() : null;
  const milStance = selMil.length
    ? (selMil.every((id) => milStanceTags[id] === milStanceTags[selMil[0]])
      ? milStanceTags[selMil[0]] : -1)
    : -1;
  const age = myAge();
  const techMask = myTechMask();
  const blockM = bk && context === 'barracks' ? sim.building_train_block(bk.id, 3) : -1;
  const blockSp = bk && context === 'barracks' ? sim.building_train_block(bk.id, 9) : -1;
  const blockA = bk && context === 'range' ? sim.building_train_block(bk.id, 4) : -1;
  const blockSk = bk && context === 'range' ? sim.building_train_block(bk.id, 10) : -1;
  const blockS = bk && context === 'stable' ? sim.building_train_block(bk.id, 2) : -1;
  const blockK = bk && context === 'stable' ? sim.building_train_block(bk.id, 12) : -1;
  const blockCA = bk && context === 'range' ? sim.building_train_block(bk.id, 14) : -1;
  const blockP = bk && context === 'castle' ? sim.building_train_block(bk.id, 15) : -1;
  const blockR = bk && context === 'siegeworkshop' ? sim.building_train_block(bk.id, 17) : -1;
  const blockMg = bk && context === 'siegeworkshop' ? sim.building_train_block(bk.id, 18) : -1;
  const blockSc = bk && context === 'siegeworkshop' ? sim.building_train_block(bk.id, 19) : -1;
  const blockTC = bk && context === 'market' ? sim.building_train_block(bk.id, 16) : -1;
  const blockMo = bk && context === 'monastery' ? sim.building_train_block(bk.id, 20) : -1;
  const blockFS = bk && context === 'dock' ? sim.building_train_block(bk.id, 23) : -1;
  const blockGa = bk && context === 'dock' ? sim.building_train_block(bk.id, 24) : -1;
  const blockFG = bk && context === 'dock' ? sim.building_train_block(bk.id, 25) : -1;
  const blockDR = bk && context === 'dock' ? sim.building_train_block(bk.id, 26) : -1;
  const blockHu = bk && context === 'dock' ? sim.building_train_block(bk.id, 27) : -1;
  const blockTS = bk && context === 'dock' ? sim.building_train_block(bk.id, 32) : -1;
  const blockTCog = bk && context === 'dock' ? sim.building_train_block(bk.id, 33) : -1;
  // Research blocks: the TC set (Loom 0, Feudal 1, Wheelbarrow 6,
  // Castle 14, Hand Cart 15) and the building techs, keyed by
  // tag — Blacksmith (Fletching 2, Scale Mail 3, Padded 4,
  // Forging 7, Scale Barding 8), Barracks (MAA 5), Stable
  // (Bloodlines 9), Lumber Camp (Double-Bit Axe 10, Bow Saw 43,
  // Two-Man Saw 44), Mining Camp
  // (Gold 11, Stone 12), Mill (Horse Collar 13).
  const rbTc = context === 'tc'
    ? [myResearchBlockTc(0), myResearchBlockTc(1), myResearchBlockTc(6),
      myResearchBlockTc(14), myResearchBlockTc(15), myResearchBlockTc(18),
      myResearchBlockTc(27), myResearchBlockTc(28)] : [-1, -1, -1, -1, -1, -1, -1, -1];
  const RB_TAGS = {
    blacksmith: [2, 3, 4, 7, 8], barracks: [5], stable: [9, 16, 17],
    lumbercamp: [10, 43, 44], miningcamp: [11, 12], mill: [13, 30, 31], market: [19, 25, 26],
    university: [20, 21, 22, 23, 24, 48, 49, 50, 51, 52, 53, 54, 55, 56], castle: [29, 58, 59],
    lumbercamp: [10, 43, 44], miningcamp: [11, 12], mill: [13], market: [19, 25, 26],
    university: [20, 21, 22, 23, 24, 48, 49, 50, 51, 52, 53, 54, 55, 56], monastery: [32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42],
    dock: [45, 46, 47, 57],
  };
  const rbB = bk && RB_TAGS[context]
    ? Object.fromEntries(RB_TAGS[context].map((t) => [t, sim.research_block_at(bk.id, t)]))
    : {};
  const tcQueueCodes = context === 'tc' ? myTcQueue().join('.') : '';
  const bkQueueCodes = bk ? sim.building_queue(bk.id).join('.') : '';
  const sig = [context, Math.floor(wood), Math.floor(myStock()[0]), Math.floor(myStock()[2]),
    Math.floor(myStock()[3]),
    reason, queue, bk ? bk.id : -1, bk ? bk.queue : -1, bk && bk.complete ? 1 : 0,
    blockM, blockSp, blockA, blockSk, blockS, blockK, blockCA, blockP, blockR, blockMg, blockSc, blockTC, blockMo, blockFS, blockGa, blockFG, blockDR, blockHu, blockTS, blockTCog, age, techMask, rbTc.join('.'), Object.values(rbB).join('.'),
    tcQueueCodes, bkQueueCodes, buildPage || '', repairArm ? 1 : 0, healArm ? 1 : 0, convertArm ? 1 : 0,
    // Castle P3b: the garrison counts and the bell state are panel
    // state (button faces + disabled states read them).
    context === 'tc' ? sim.tc_garrison_count(panelTcId()) : -1,
    context === 'tc' ? (sim.tc_bell_active(panelTcId()) ? 1 : 0) : -1,
    bk ? sim.building_garrison_count(bk.id) : -1,
    // ECO-14: the Mill's reseed state is panel state (the queue
    // count in the button's title, the toggle's active face).
    context === 'mill' ? sim.reseed_for(localOwner).join('.') : '',
    // Water W2b: the Dock's trap-reseed state and the selected
    // ships are panel state the same way (the desk's titles and
    // the Build Fish Trap button's presence).
    context === 'dock' && typeof sim.trap_reseed_for === 'function'
      ? sim.trap_reseed_for(localOwner).join('.') : '',
    selShips.length ? selShips.join('.') : -1,
    // Castle P4a: a selected Ram's passenger count is panel state
    // too (its Ungarrison button's disabled face reads it).
    selUnits.length === 1 && st.kinds[selUnits[0]] === 17
      ? sim.unit_garrison_count(selUnits[0]) : -1,
    // Castle P4b: a selected Mangonel is panel state (its
    // Attack Ground button appears with the selection).
    selUnits.some((id) => st.kinds[id] === 18 && st.owners[id] === localOwner) ? 1 : 0,
    scoutSel ? selScouts.join('.') : -1, scoutAuto ? 1 : 0,
    selMil.length ? selMil.join('.') : -1, milStance, orderArm || '',
    // MOV-07: the standing formation choice is panel state —
    // its pressed face must repaint when it changes.
    formationChoice.current() || '',
    placement ? placement.kind : -1,
    // TRD-01..03: on the Market panel the prices ARE the state —
    // any player's trade moves them, so they join the signature
    // (plus our stone stock, the one trade input the stock terms
    // above do not already cover).
    context === 'market'
      ? sim.market_prices().join('.') + ':' + Math.floor(myStock()[3]) : ''].join('|');
  if (sig === cmdSig) return;
  cmdSig = sig;
  cmdGrid.innerHTML = '';
  // Castle P3c: the military build page carries nine kinds —
  // its grid grows a fourth row for the University (see
  // PAGE_KEYS.mil in hotkeys.js); every other panel keeps the
  // canonical three rows. VIC-02: the economic page grows the
  // same fourth row for the Wonder (see PAGE_KEYS.eco).
  cmdGrid.classList.toggle('grid-tall',
    context === 'build' && (buildPage === 'mil' || buildPage === 'eco'));
  if (context === 'build') {
    // M6: the full building set. Availability gates mirror the sim:
    // Farms need a completed Mill; the Feudal buildings show locked
    // (with their requirement in the title) until the age advances;
    // the Range and the Stable also need a completed Barracks.
    // M13: with a build page armed (Q / W), the panel shows that
    // page's buildings only, each badged with its hotkey letter.
    const all = buildingList();
    const hasMill = all.some((b) => b.owner === localOwner && b.kind === 4 && b.complete);
    const hasBarracks = all.some((b) => b.owner === localOwner && b.kind === 2 && b.complete);
    const hasBlacksmith = all.some((b) => b.owner === localOwner && b.kind === 8 && b.complete);
    const buildBtn = (kind) => {
      // Package J (BLD-13): the two wall buttons carry their
      // family's GATE on a second press (the panel grid is full —
      // both pages already fill all nine cells — so the gate
      // rides its wall's button: press once for the wall, again
      // for the gate, a third time to cancel). While the gate is
      // the armed placement, the button SHOWS the gate (its name,
      // art and price), so what you see is what you will place.
      const gateKind = GATE_OF_WALL[kind];
      const shown = gateKind != null && placement && placement.kind === gateKind
        ? gateKind : kind;
      let gate = null;
      if (kind === 15 && age < 2) gate = t('gate.castle');
      else if (kind === 16 && age < 2) gate = t('gate.castle');
      // Castle P4a: the Siege Workshop is Castle Age AND stands
      // behind a completed Blacksmith (BLD-15's chain) — age
      // gate first, then the building, like the Market's shape.
      else if (kind === 17 && age < 2) gate = t('gate.castle');
      else if (kind === 17 && !hasBlacksmith) gate = t('gate.blacksmith');
      // Castle P5a: the Monastery is Castle Age, with NO
      // prerequisite building (the dossier's row) — age gate only.
      else if (kind === 20 && age < 2) gate = t('gate.castle');
      // VIC-02: the Wonder is Imperial Age, with NO prerequisite
      // building (the dossier's row) — age gate only.
      else if (kind === 22 && age < 3) gate = t('gate.imperial');
      else if (kind === 13 && age < 2) gate = t('gate.castle');
      else if (kind === 1 && !hasMill) gate = t('gate.mill');
      // The Feudal kinds (BLD-18: the Watch Tower joins them;
      // BLD-20: the Stone Wall too; the Outpost and the Palisade
      // Wall are Dark-Age kinds and never age-gated).
      else if ((kind === 6 || kind === 7 || kind === 8 || kind === 10 || kind === 14) && age < 1) gate = t('gate.feudal');
      else if ((kind === 6 || kind === 7) && !hasBarracks) gate = t('gate.barracks');
      // BLD-19: the Market is Feudal AND needs a completed Mill
      // (the wiki's requirement row) — age gate first, then Mill.
      else if (kind === 12 && age < 1) gate = t('gate.feudal');
      else if (kind === 12 && !hasMill) gate = t('gate.mill');
      const lacksWood = wood < BUILD_COST[shown];
      const lacksStone = myStock()[3] < BUILD_COST_STONE[shown];
      const lacksGold = myStock()[2] < BUILD_COST_GOLD[shown];
      const costParts = [];
      if (BUILD_COST[shown] > 0) costParts.push([BUILD_COST[shown], 'wood']);
      if (BUILD_COST_STONE[shown] > 0) costParts.push([BUILD_COST_STONE[shown], 'stone']);
      if (BUILD_COST_GOLD[shown] > 0) costParts.push([BUILD_COST_GOLD[shown], 'gold']);
      const baseTitle = gate
        ? t('cmd.buildGate', { name: BUILD_NAME[shown], gate })
        : t(lacksWood || lacksStone || lacksGold ? 'cmd.buildNeeds' : 'cmd.buildOk',
          { name: BUILD_NAME[shown], cost: costText(costParts) });
      return cmdButton({
        id: `build-${kind}`, icon: BUILD_ICON[shown], img: BUILD_PNG[shown], label: BUILD_NAME[shown],
        // The badge price is the wood cost when the kind has one;
        // the all-stone Stone Wall badges its stone instead
        // (BLD-20). The full price always rides the title.
        costIcon: BUILD_COST[shown] > 0 ? 'i-wood' : 'i-stone',
        cost: BUILD_COST[shown] > 0 ? BUILD_COST[shown] : BUILD_COST_STONE[shown],
        disabled: !!gate || lacksWood || lacksStone || lacksGold,
        active: !!placement && (placement.kind === kind || placement.kind === gateKind),
        key: badgeForButton({ context, page: buildPage, id: `build-${kind}` }),
        title: gateKind != null ? `${baseTitle} ${t('cmd.gateHint')}` : baseTitle,
      });
    };
    if (buildPage) {
      cmdGrid.append(...PAGE_KINDS[buildPage].map(buildBtn));
      // The page's last slot is Back (root) — a plain return
      // glyph, no PNG; its click runs the same state change an
      // Esc on the open page runs.
      cmdGrid.append(cmdButton({
        id: 'page-back', icon: 'i-back', label: t('cmd.back'),
        key: badgeForButton({ context, page: buildPage, id: 'page-back' }),
        title: t('cmd.backTitle'),
      }));
    } else {
      // DE page model (UI FIX 4 addendum): the root shows ONLY
      // the two category openers, badged with the very letters
      // (Q / W) that arm the same pages from the keyboard; the
      // remaining grid slots stay empty panel, exactly like the
      // reference game's villager panel.
      cmdGrid.append(
        cmdButton({
          id: 'page-eco', img: 'house.png', label: t('cmd.economic'),
          key: 'Q', title: t('cmd.ecoTitle'),
        }),
        cmdButton({
          id: 'page-mil', img: 'barracks.png', label: t('cmd.military'),
          key: 'W', title: t('cmd.milTitle'),
        }),
        // BLD-17: the root's third slot is Repair, as in the
        // reference panel — E arms targeting; the click that
        // follows picks one of our damaged buildings.
        cmdButton({
          id: 'repair', icon: 'i-hammer', label: t('cmd.repair'),
          key: 'E', active: repairArm,
          title: t('cmd.repairTitle'),
        }),
      );
    }
  } else if (context === 'tc') {
    // M6: the Town Center also researches — Loom and the Feudal
    // advancement share its queue with villager training (TEC-03).
    const loomDone = (techMask & 1) !== 0;
    const feudalDone = age >= 1;
    const castleDone = age >= 2;
    const imperialDone = age >= 3;
    const wbDone = (techMask & 64) !== 0;
    const hcDone = (techMask & 32768) !== 0;
    cmdGrid.append(
      cmdButton({
        id: 'train', icon: 'i-train', img: 'villager.png', label: 'Villager',
        costIcon: 'i-food', cost: 50,
        disabled: reason === 2 || reason === 3, // queue full or housed: the button is blocked (HOUSED front, 2026-10-27); the no-food block still flashes on click
        key: badgeForButton({ context, id: 'train', index: 0 }),
        title: TRAIN_BLOCK_TITLES[reason]
          ? t('cmd.trainVilBlocked', { block: TRAIN_BLOCK_TITLES[reason] })
          : t('cmd.trainVilTitle', { cost: costText([[50, 'food']]) }),
      }),
      cmdButton({
        id: 'research-loom', icon: 'i-loom', img: 'loom.png', label: 'Loom',
        costIcon: 'i-gold', cost: 50,
        disabled: loomDone || rbTc[0] === 2 || rbTc[0] === 3 || rbTc[0] === 4,
        key: badgeForButton({ context, id: 'research-loom', index: 1 }),
        title: loomDone
          ? t('cmd.loomDone', { name: TECH_NAME[0] })
          : t('cmd.loomTitle', { name: TECH_NAME[0], cost: costText([[50, 'gold']]), secs: 25 }) + (RESEARCH_BLOCK_TITLES[rbTc[0]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[0]] : ''),
      }),
      // The age-advance button (DE's single slot): it offers
      // the NEXT Age — Feudal from Dark, Castle from Feudal —
      // and settles into the done state at Castle (Imperial is
      // not in the game yet).
      age >= 3
        ? cmdButton({
          id: 'research-age', icon: 'i-feudal', img: 'feudal.png', label: AGE_NAMES[3],
          disabled: true,
          key: badgeForButton({ context, id: 'research-age', index: 2 }),
          title: t('cmd.feudalDone', { age: AGE_NAMES[3] }),
        })
        : age >= 2
          ? cmdButton({
            id: 'research-age', icon: 'i-feudal', img: 'feudal.png', label: AGE_NAMES[3],
            costIcon: 'i-food', cost: 1000, cost2Icon: 'i-gold', cost2: 800,
            disabled: rbTc[5] === 2 || rbTc[5] === 3,
            key: badgeForButton({ context, id: 'research-age', index: 2 }),
            title: rbTc[5] === 4
              ? t('cmd.imperialGate', { age: AGE_NAMES[3] })
              : t('cmd.imperialTitle', { age: AGE_NAMES[3], cost: costText([[1000, 'food'], [800, 'gold']]), secs: 190 }) + (RESEARCH_BLOCK_TITLES[rbTc[5]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[5]] : ''),
          })
          : age >= 1
          ? cmdButton({
            id: 'research-age', icon: 'i-feudal', img: 'feudal.png', label: AGE_NAMES[2],
            costIcon: 'i-food', cost: 800, cost2Icon: 'i-gold', cost2: 200,
            disabled: rbTc[3] === 2 || rbTc[3] === 3,
            key: badgeForButton({ context, id: 'research-age', index: 2 }),
            title: rbTc[3] === 4
              ? t('cmd.castleGate', { age: AGE_NAMES[2] })
              : t('cmd.castleTitle', { age: AGE_NAMES[2], cost: costText([[800, 'food'], [200, 'gold']]), secs: 160 }) + (RESEARCH_BLOCK_TITLES[rbTc[3]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[3]] : ''),
          })
          : cmdButton({
            id: 'research-age', icon: 'i-feudal', img: 'feudal.png', label: AGE_NAMES[1],
            costIcon: 'i-food', cost: 500,
            disabled: feudalDone || rbTc[1] === 2 || rbTc[1] === 3,
            key: badgeForButton({ context, id: 'research-age', index: 2 }),
            title: feudalDone
              ? t('cmd.feudalDone', { age: AGE_NAMES[1] })
              : rbTc[1] === 4
                ? t('cmd.feudalGate', { age: AGE_NAMES[1] })
                : t('cmd.feudalTitle', { age: AGE_NAMES[1], cost: costText([[500, 'food']]), secs: 130 }) + (RESEARCH_BLOCK_TITLES[rbTc[1]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[1]] : ''),
          }),
      // The Wheelbarrow line (ECO-03) is ONE cell of the TC
      // panel (S, right of Loom), exactly as in DE: the cell
      // shows the line's current rung — Wheelbarrow (Feudal:
      // carry +25%, move +10% faster) until it is researched,
      // then Hand Cart (Castle P1: carry +50% to 20, +10%
      // speed) in the very same cell. The two never stand side
      // by side. Glyph-only buttons (the stroke-symbol tier;
      // no PNG icon exists in the art set for them).
      wbDone
        ? cmdButton({
          id: 'research-handcart', icon: 'i-wheelbarrow', label: 'Hand Cart',
          costIcon: 'i-food', cost: 300, cost2Icon: 'i-wood', cost2: 200,
          disabled: hcDone || rbTc[4] === 2 || rbTc[4] === 3 || rbTc[4] === 4,
          key: badgeForButton({ context, id: 'research-handcart', index: 4 }),
          title: hcDone
            ? t('cmd.handcartDone', { name: TECH_NAME[15] })
            : t('cmd.handcartTitle', { name: TECH_NAME[15], cost: costText([[300, 'food'], [200, 'wood']]), secs: 55 }) + (RESEARCH_BLOCK_TITLES[rbTc[4]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[4]] : ''),
        })
        : cmdButton({
          id: 'research-wheelbarrow', icon: 'i-wheelbarrow', label: 'Wheelbarrow',
          costIcon: 'i-food', cost: 175, cost2Icon: 'i-wood', cost2: 50,
          disabled: rbTc[2] === 2 || rbTc[2] === 3 || rbTc[2] === 4,
          key: badgeForButton({ context, id: 'research-wheelbarrow', index: 3 }),
          title: t('cmd.wheelbarrowTitle', { name: TECH_NAME[6], cost: costText([[175, 'food'], [50, 'wood']]), secs: 75 }) + (RESEARCH_BLOCK_TITLES[rbTc[2]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[2]] : ''),
        }),
    );
    // Package K (VIS-03): the Town Watch line is ONE cell of the
    // TC panel (D, right of the Wheelbarrow cell — the reference
    // panel keeps Town Watch at D), chained like the Wheelbarrow
    // line: Town Watch (Feudal: buildings +4 LoS) until it is
    // researched, then Town Patrol (Castle: a further +4) in the
    // very same cell. Walls, Farms and gates never gain the
    // bonus — the sim's sight table holds the exclusions.
    const twDone = (techMask & (1 << 27)) !== 0;
    const tpDone = (techMask & (1 << 28)) !== 0;
    cmdGrid.append(
      twDone
        ? cmdButton({
          id: 'research-townpatrol', icon: 'i-townpatrol', label: 'Town Patrol',
          costIcon: 'i-food', cost: 300, cost2Icon: 'i-gold', cost2: 100,
          disabled: tpDone || rbTc[7] === 2 || rbTc[7] === 3 || rbTc[7] === 4,
          key: badgeForButton({ context, id: 'research-townpatrol', index: 6 }),
          title: tpDone
            ? t('cmd.researchDone', { name: TECH_NAME[28] })
            : t('cmd.townpatrolTitle', { name: TECH_NAME[28], cost: costText([[300, 'food'], [100, 'gold']]), secs: 40 }) + (RESEARCH_BLOCK_TITLES[rbTc[7]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[7]] : ''),
        })
        : cmdButton({
          id: 'research-townwatch', icon: 'i-townwatch', label: 'Town Watch',
          costIcon: 'i-food', cost: 75,
          disabled: rbTc[6] === 2 || rbTc[6] === 3 || rbTc[6] === 4,
          key: badgeForButton({ context, id: 'research-townwatch', index: 5 }),
          title: t('cmd.townwatchTitle', { name: TECH_NAME[27], cost: costText([[75, 'food']]), secs: 25 }) + (RESEARCH_BLOCK_TITLES[rbTc[6]] ? ' ' + RESEARCH_BLOCK_TITLES[rbTc[6]] : ''),
        }),
    );
  } else if (context === 'barracks') {
    const underConstruction = !bk.complete;
    const maaDone = (techMask & 32) !== 0;
    cmdGrid.append(
      cmdButton({
        id: 'train-militia', icon: 'i-militia', img: 'militia.png', label: 'Militia',
        costIcon: 'i-food', cost: 60, cost2Icon: 'i-gold', cost2: 20,
        disabled: underConstruction || blockM === 2 || blockM === 3,
        key: badgeForButton({ context, id: 'train-militia', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[3], building: BUILD_NAME[2] })
          : t('cmd.trainTitle', { name: KIND_NAME[3], cost: costText([[60, 'food'], [20, 'gold']]) }) + (TRAIN_BLOCK_TITLES[blockM] ? ' ' + TRAIN_BLOCK_TITLES[blockM] : ''),
      }),
      // The Spearman: DE's second Barracks slot (W). A Feudal
      // unit at a Dark-Age building — the sim's train block
      // greys it (train_age), and the title carries the age
      // requirement until then, like the build gates do.
      cmdButton({
        id: 'train-spearman', icon: 'i-spearman', label: 'Spearman',
        costIcon: 'i-food', cost: 35, cost2Icon: 'i-wood', cost2: 25,
        disabled: underConstruction || blockSp === 2 || blockSp === 3,
        key: badgeForButton({ context, id: 'train-spearman', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[9], building: BUILD_NAME[2] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[9], gate: t('gate.feudal') })
            : t('cmd.trainTitle', { name: KIND_NAME[9], cost: costText([[35, 'food'], [25, 'wood']]) }) + (TRAIN_BLOCK_TITLES[blockSp] ? ' ' + TRAIN_BLOCK_TITLES[blockSp] : ''),
      }),
      cmdButton({
        id: 'research-maa', icon: 'i-maa', img: 'man-at-arms.png', label: 'Man-at-Arms',
        costIcon: 'i-food', cost: 100, cost2Icon: 'i-gold', cost2: 40,
        disabled: underConstruction || maaDone || rbB[5] === 2 || rbB[5] === 3 || rbB[5] === 4,
        key: badgeForButton({ context, id: 'research-maa', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[5], building: BUILD_NAME[2] })
          : maaDone
            ? t('cmd.maaDone', { name: TECH_NAME[5], militia: KIND_NAME[3], name2: TECH_NAME[5] })
            : t('cmd.maaTitle', { name: TECH_NAME[5], cost: costText([[100, 'food'], [40, 'gold']]), secs: 40, militia: KIND_NAME[3] }) + (RESEARCH_BLOCK_TITLES[rbB[5]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[5]] : ''),
      }),
    );
  } else if (context === 'range') {
    const underConstruction = !bk.complete;
    cmdGrid.append(
      cmdButton({
        id: 'train-archer', icon: 'i-archer', img: 'archer.png', label: 'Archer',
        costIcon: 'i-wood', cost: 25, cost2Icon: 'i-gold', cost2: 45,
        disabled: underConstruction || blockA === 2 || blockA === 3,
        key: badgeForButton({ context, id: 'train-archer', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[4], building: BUILD_NAME[6] })
          : t('cmd.trainTitle', { name: KIND_NAME[4], cost: costText([[25, 'wood'], [45, 'gold']]) }) + (TRAIN_BLOCK_TITLES[blockA] ? ' ' + TRAIN_BLOCK_TITLES[blockA] : ''),
      }),
      // The Skirmisher: DE's second Archery Range slot (W).
      cmdButton({
        id: 'train-skirmisher', icon: 'i-skirmisher', label: 'Skirmisher',
        costIcon: 'i-food', cost: 25, cost2Icon: 'i-wood', cost2: 35,
        disabled: underConstruction || blockSk === 2 || blockSk === 3,
        key: badgeForButton({ context, id: 'train-skirmisher', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[10], building: BUILD_NAME[6] })
          : t('cmd.trainTitle', { name: KIND_NAME[10], cost: costText([[25, 'food'], [35, 'wood']]) }) + (TRAIN_BLOCK_TITLES[blockSk] ? ' ' + TRAIN_BLOCK_TITLES[blockSk] : ''),
      }),
      // Castle P2: the Cavalry Archer — DE's Castle-Age Range
      // unit (third top-row slot, E). The sim's train block
      // greys it before Castle (train_age), and the title
      // carries the age requirement until then, like the
      // Spearman's Feudal gate.
      cmdButton({
        id: 'train-cavalry-archer', icon: 'i-archer', label: 'Cavalry Archer',
        costIcon: 'i-wood', cost: 40, cost2Icon: 'i-gold', cost2: 60,
        disabled: underConstruction || blockCA === 2 || blockCA === 3,
        key: badgeForButton({ context, id: 'train-cavalry-archer', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[14], building: BUILD_NAME[6] })
          : age < 2
            ? t('cmd.buildGate', { name: KIND_NAME[14], gate: t('gate.castle') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[14], cost: costText([[40, 'wood'], [60, 'gold']]), secs: 37 }) + (TRAIN_BLOCK_TITLES[blockCA] ? ' ' + TRAIN_BLOCK_TITLES[blockCA] : ''),
      }),
    );
  } else if (context === 'stable') {
    const underConstruction = !bk.complete;
    const bloodDone = (techMask & 512) !== 0;
    const lcDone = (techMask & 65536) !== 0;
    const husbDone = (techMask & 131072) !== 0;
    cmdGrid.append(
      cmdButton({
        id: 'train-scout', icon: 'i-villager', img: 'scout.png', label: 'Scout Cavalry',
        costIcon: 'i-food', cost: 80,
        disabled: underConstruction || blockS === 2 || blockS === 3,
        key: badgeForButton({ context, id: 'train-scout', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[2], building: BUILD_NAME[7] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[2], cost: costText([[80, 'food']]), secs: 30 }) + (TRAIN_BLOCK_TITLES[blockS] ? ' ' + TRAIN_BLOCK_TITLES[blockS] : ''),
      }),
      // Castle P2: the Knight — DE's Castle-Age Stable unit
      // (second top-row slot, W). Castle gate in the title
      // until then, like the Spearman's Feudal gate.
      cmdButton({
        id: 'train-knight', icon: 'i-villager', label: 'Knight',
        costIcon: 'i-food', cost: 60, cost2Icon: 'i-gold', cost2: 75,
        disabled: underConstruction || blockK === 2 || blockK === 3,
        key: badgeForButton({ context, id: 'train-knight', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[12], building: BUILD_NAME[7] })
          : age < 2
            ? t('cmd.buildGate', { name: KIND_NAME[12], gate: t('gate.castle') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[12], cost: costText([[60, 'food'], [75, 'gold']]), secs: 30 }) + (TRAIN_BLOCK_TITLES[blockK] ? ' ' + TRAIN_BLOCK_TITLES[blockK] : ''),
      }),
      // Castle P2: the Light Cavalry upgrade — the second-row
      // slot under its own unit (A, under the Scout), the
      // arrangement the Barracks' Man-at-Arms already uses.
      // Glyph-only button.
      cmdButton({
        id: 'research-lightcavalry', icon: 'i-bloodlines', label: 'Light Cavalry',
        costIcon: 'i-food', cost: 150, cost2Icon: 'i-gold', cost2: 50,
        disabled: underConstruction || lcDone || rbB[16] === 2 || rbB[16] === 3 || rbB[16] === 4,
        key: badgeForButton({ context, id: 'research-lightcavalry', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[16], building: BUILD_NAME[7] })
          : lcDone
            ? t('cmd.researchDone', { name: TECH_NAME[16] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[16], gate: t('gate.castle') })
              : t('cmd.lightcavalryTitle', { name: TECH_NAME[16], cost: costText([[150, 'food'], [50, 'gold']]), secs: 45, scout: KIND_NAME[2] }) + (RESEARCH_BLOCK_TITLES[rbB[16]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[16]] : ''),
      }),
      // Bloodlines (2026-10-22): the Stable's Feudal research —
      // mounted units +20 HP. Glyph-only button. (Castle P2
      // moved it to the second row, S — see hotkeys.js.)
      cmdButton({
        id: 'research-bloodlines', icon: 'i-bloodlines', label: 'Bloodlines',
        costIcon: 'i-food', cost: 150, cost2Icon: 'i-gold', cost2: 100,
        disabled: underConstruction || bloodDone || rbB[9] === 2 || rbB[9] === 3 || rbB[9] === 4,
        key: badgeForButton({ context, id: 'research-bloodlines', index: 3 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[9], building: BUILD_NAME[7] })
          : bloodDone
            ? t('cmd.researchDone', { name: TECH_NAME[9] })
            : t('cmd.bloodlinesTitle', { name: TECH_NAME[9], cost: costText([[150, 'food'], [100, 'gold']]), secs: 50 }) + (RESEARCH_BLOCK_TITLES[rbB[9]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[9]] : ''),
      }),
      // Castle P2: Husbandry — mounted units +10% speed.
      // Glyph-only button, second row (D).
      cmdButton({
        id: 'research-husbandry', icon: 'i-bloodlines', label: 'Husbandry',
        costIcon: 'i-food', cost: 150,
        disabled: underConstruction || husbDone || rbB[17] === 2 || rbB[17] === 3 || rbB[17] === 4,
        key: badgeForButton({ context, id: 'research-husbandry', index: 4 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[17], building: BUILD_NAME[7] })
          : husbDone
            ? t('cmd.researchDone', { name: TECH_NAME[17] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[17], gate: t('gate.castle') })
              : t('cmd.husbandryTitle', { name: TECH_NAME[17], cost: costText([[150, 'food']]), secs: 40 }) + (RESEARCH_BLOCK_TITLES[rbB[17]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[17]] : ''),
      }),
    );
  } else if (context === 'castle') {
    // Castle P3a: the Castle's panel — Train Petard, its only
    // production (the generic roster has no unique units; the
    // empty slots stay absent per the icon-only panel law).
    // Package M adds the Castle's one research: Conscription,
    // in the grid's second cell.
    // TEC-11 (2026-11-22): the unique-technology pair appends
    // after Conscription in the positional grid — Drilled
    // March (Castle Age, E) and Siege Carpentry (Imperial
    // Age, A). The exact DE grid slot of a civ's UT buttons
    // is not documented (research-de/tec11-net02.md §A.3);
    // appending keeps every existing cell unmoved.
    const underConstruction = !bk.complete;
    const consDone = (techMask & (1 << 29)) !== 0;
    const dmDone = techMaskHas(techMask, 58);
    const scDone = techMaskHas(techMask, 59);
    cmdGrid.append(
      cmdButton({
        id: 'train-petard', icon: 'i-petard', label: 'Petard',
        costIcon: 'i-food', cost: 65, cost2Icon: 'i-gold', cost2: 20,
        disabled: underConstruction || blockP === 2 || blockP === 3,
        key: badgeForButton({ context, id: 'train-petard', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[15], building: BUILD_NAME[15] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[15], cost: costText([[65, 'food'], [20, 'gold']]), secs: 25 }) + (TRAIN_BLOCK_TITLES[blockP] ? ' ' + TRAIN_BLOCK_TITLES[blockP] : ''),
      }),
      cmdButton({
        id: 'research-conscription', icon: 'i-conscription', label: 'Conscription',
        costIcon: 'i-food', cost: 150, cost2Icon: 'i-gold', cost2: 150,
        disabled: underConstruction || consDone || rbB[29] === 2 || rbB[29] === 3 || rbB[29] === 4,
        key: badgeForButton({ context, id: 'research-conscription', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[29], building: BUILD_NAME[15] })
          : consDone
            ? t('cmd.researchDone', { name: TECH_NAME[29] })
            : age < 3
              ? t('cmd.buildGate', { name: TECH_NAME[29], gate: t('gate.imperial') })
              : t('cmd.conscriptionTitle', { name: TECH_NAME[29], cost: costText([[150, 'food'], [150, 'gold']]), secs: 60 }) + (RESEARCH_BLOCK_TITLES[rbB[29]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[29]] : ''),
      }),
      // TEC-11: Drilled March — the Castle-Age unique
      // technology (infantry +10% speed), third cell (E).
      cmdButton({
        id: 'research-drilledmarch', icon: 'i-drilledmarch', label: 'Drilled March',
        costIcon: 'i-food', cost: 400, cost2Icon: 'i-gold', cost2: 300,
        disabled: underConstruction || dmDone || rbB[58] === 2 || rbB[58] === 3 || rbB[58] === 4,
        key: badgeForButton({ context, id: 'research-drilledmarch', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[58], building: BUILD_NAME[15] })
          : dmDone
            ? t('cmd.researchDone', { name: TECH_NAME[58] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[58], gate: t('gate.castle') })
              : t('cmd.drilledmarchTitle', { name: TECH_NAME[58], cost: costText([[400, 'food'], [300, 'gold']]), secs: 45 }) + (RESEARCH_BLOCK_TITLES[rbB[58]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[58]] : ''),
      }),
      // TEC-11: Siege Carpentry — the Imperial-Age unique
      // technology (siege weapons +25% HP), fourth cell (A,
      // the second row's first cell).
      cmdButton({
        id: 'research-siegecarpentry', icon: 'i-siegecarpentry', label: 'Siege Carpentry',
        costIcon: 'i-food', cost: 600, cost2Icon: 'i-gold', cost2: 500,
        disabled: underConstruction || scDone || rbB[59] === 2 || rbB[59] === 3 || rbB[59] === 4,
        key: badgeForButton({ context, id: 'research-siegecarpentry', index: 3 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[59], building: BUILD_NAME[15] })
          : scDone
            ? t('cmd.researchDone', { name: TECH_NAME[59] })
            : age < 3
              ? t('cmd.buildGate', { name: TECH_NAME[59], gate: t('gate.imperial') })
              : t('cmd.siegecarpentryTitle', { name: TECH_NAME[59], cost: costText([[600, 'food'], [500, 'gold']]), secs: 50 }) + (RESEARCH_BLOCK_TITLES[rbB[59]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[59]] : ''),
      }),
    );
  } else if (context === 'siegeworkshop') {
    // Castle P4a: the Siege Workshop's panel — Train Battering
    // Ram, in the Castle panel's production shape. Castle P4b:
    // Train Mangonel rides beside the Ram as the panel's second
    // production. Castle P4c: Train Scorpion completes the
    // workshop's roster as the panel's third production.
    const underConstruction = !bk.complete;
    cmdGrid.append(
      cmdButton({
        id: 'train-ram', icon: 'i-ram', label: 'Battering Ram',
        costIcon: 'i-wood', cost: 160, cost2Icon: 'i-gold', cost2: 75,
        disabled: underConstruction || blockR === 2 || blockR === 3,
        key: badgeForButton({ context, id: 'train-ram', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[17], building: BUILD_NAME[17] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[17], cost: costText([[160, 'wood'], [75, 'gold']]), secs: 36 }) + (TRAIN_BLOCK_TITLES[blockR] ? ' ' + TRAIN_BLOCK_TITLES[blockR] : ''),
      }),
      cmdButton({
        id: 'train-mangonel', icon: 'i-mangonel', label: 'Mangonel',
        costIcon: 'i-wood', cost: 160, cost2Icon: 'i-gold', cost2: 135,
        disabled: underConstruction || blockMg === 2 || blockMg === 3,
        key: badgeForButton({ context, id: 'train-mangonel', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[18], building: BUILD_NAME[17] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[18], cost: costText([[160, 'wood'], [135, 'gold']]), secs: 46 }) + (TRAIN_BLOCK_TITLES[blockMg] ? ' ' + TRAIN_BLOCK_TITLES[blockMg] : ''),
      }),
      cmdButton({
        id: 'train-scorpion', icon: 'i-scorpion', label: 'Scorpion',
        costIcon: 'i-wood', cost: 75, cost2Icon: 'i-gold', cost2: 75,
        disabled: underConstruction || blockSc === 2 || blockSc === 3,
        key: badgeForButton({ context, id: 'train-scorpion', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[19], building: BUILD_NAME[17] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[19], cost: costText([[75, 'wood'], [75, 'gold']]), secs: 30 }) + (TRAIN_BLOCK_TITLES[blockSc] ? ' ' + TRAIN_BLOCK_TITLES[blockSc] : ''),
      }),
    );
  } else if (context === 'monastery') {
    // Castle P5a: the Monastery's panel — Train Monk (its only
    // production) and the first two rows of its technology set:
    // Sanctity (Monks +15 HP) and Fervor (Monks +15% speed).
    // Castle P5e: Herbal Medicine (garrison healing ×6) joins
    // as the panel's fourth button, in the next positional
    // slot (A — the second row's first cell).
    // The rest of TEC-10's Castle row joins with the P5b/P5c
    // slices; the Imperial row stays absent, never fake buttons.
    // The research buttons mirror the University's techBtn: the
    // hard research blocks (2/3/4) grey, the funds block (1)
    // stays clickable and flashes its reason (the fd194a2 law).
    const underConstruction = !bk.complete;
    const techBtn = (id, tag, icon, titleKey, secs, gold, index) => {
      const done = techMaskHas(techMask, tag);
      const rb = rbB[tag];
      return cmdButton({
        id, icon, label: TECH_NAME[tag],
        costIcon: 'i-gold', cost: gold,
        key: badgeForButton({ context, id, index }),
        disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[20] })
          : done
            ? t('cmd.researchDone', { name: TECH_NAME[tag] })
            : t(titleKey, { name: TECH_NAME[tag], cost: costText([[gold, 'gold']]), secs })
              + (RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''),
      });
    };
    cmdGrid.append(
      cmdButton({
        id: 'train-monk', icon: 'i-monk', img: 'monk.png', label: 'Monk',
        costIcon: 'i-gold', cost: 100,
        disabled: underConstruction || blockMo === 2 || blockMo === 3,
        key: badgeForButton({ context, id: 'train-monk', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[20], building: BUILD_NAME[20] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[20], cost: costText([[100, 'gold']]), secs: 51 }) + (TRAIN_BLOCK_TITLES[blockMo] ? ' ' + TRAIN_BLOCK_TITLES[blockMo] : ''),
      }),
      techBtn('research-sanctity', 32, 'i-sanctity', 'cmd.sanctityTitle', 60, 175, 1),
      techBtn('research-fervor', 33, 'i-fervor', 'cmd.fervorTitle', 50, 140, 2),
      techBtn('research-herbalmedicine', 34, 'i-herbalmedicine', 'cmd.herbalTitle', 35, 200, 3),
      techBtn('research-atonement', 35, 'i-atonement', 'cmd.atonementTitle', 40, 325, 4),
      // Devotion is the set's one mixed-cost row (100 food /
      // 200 gold — dossier §5.6), so it cannot ride techBtn's
      // gold-only shape; it mirrors the Market's chained cells.
      (() => {
        const tag = 36;
        const done = techMaskHas(techMask, tag);
        const rb = rbB[tag];
        return cmdButton({
          id: 'research-devotion', icon: 'i-devotion', label: TECH_NAME[tag],
          costIcon: 'i-food', cost: 100, cost2Icon: 'i-gold', cost2: 200,
          key: badgeForButton({ context, id: 'research-devotion', index: 5 }),
          disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
          title: underConstruction
            ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[20] })
            : done
              ? t('cmd.researchDone', { name: TECH_NAME[tag] })
              : t('cmd.devotionTitle', { name: TECH_NAME[tag], cost: costText([[100, 'food'], [200, 'gold']]), secs: 40 })
                + (RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''),
        });
      })(),
      techBtn('research-redemption', 37, 'i-redemption', 'cmd.redemptionTitle', 50, 475, 6),
      techBtn('research-heresy', 38, 'i-heresy', 'cmd.heresyTitle', 60, 1000, 7),
      // Castle P5f: the Imperial Monastery row (TEC-10 complete).
      techBtn('research-blockprinting', 39, 'i-blockprinting', 'cmd.blockprintingTitle', 55, 200, 8),
      techBtn('research-illumination', 40, 'i-illumination', 'cmd.illuminationTitle', 65, 120, 9),
      techBtn('research-theocracy', 41, 'i-theocracy', 'cmd.theocracyTitle', 75, 200, 10),
      // Faith is a mixed-cost row (550 food / 750 gold — update
      // 99311), so it cannot ride techBtn's gold-only shape; it
      // mirrors Devotion's mixed-cost cell.
      (() => {
        const tag = 42;
        const done = techMaskHas(techMask, tag);
        const rb = rbB[tag];
        return cmdButton({
          id: 'research-faith', icon: 'i-faith', label: TECH_NAME[tag],
          costIcon: 'i-food', cost: 550, cost2Icon: 'i-gold', cost2: 750,
          key: badgeForButton({ context, id: 'research-faith', index: 11 }),
          disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
          title: underConstruction
            ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[20] })
            : done
              ? t('cmd.researchDone', { name: TECH_NAME[tag] })
              : t('cmd.faithTitle', { name: TECH_NAME[tag], cost: costText([[550, 'food'], [750, 'gold']]), secs: 60 })
                + (RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''),
        });
      })(),
      // Castle P5d (MNK-09): the relic store's desk — the count
      // itself rides the panel's info line; this button sends
      // the nearest free own Monk to lift the first garrisoned
      // relic back out (the retrieve order; the ECO-16 trickle
      // stops while it is carried). Grey at an empty store.
      (() => {
        const rN = typeof sim.monastery_relic_count === 'function'
          ? sim.monastery_relic_count(bk.id) : 0;
        return cmdButton({
          id: 'retrieve-relic', icon: 'i-gold', label: t('cmd.retrieveRelic'),
          key: badgeForButton({ context, id: 'retrieve-relic', index: 12 }),
          disabled: underConstruction || rN === 0,
          title: t('cmd.retrieveRelicTitle', { n: rN }),
        });
      })(),
    );
  } else if (context === 'dock') {
    // Water W2 client (ECO-15): the Dock's panel — Train Fishing
    // Ship (its first roster entry, Dark Age) and the fishing
    // pair: Fishing Lines (Feudal) and Gillnets (Castle, chained
    // from Fishing Lines). The research buttons follow the panel
    // law: hard blocks (2/3/4) grey the button, the funds block
    // (1) stays clickable and flashes its reason on click.
    const underConstruction = !bk.complete;
    const flDone = techMaskHas(techMask, 45);
    const gnDone = techMaskHas(techMask, 46);
    const mwDone = techMaskHas(techMask, 47);
    const dsDone = techMaskHas(techMask, 57);
    cmdGrid.append(
      cmdButton({
        id: 'train-fishing-ship', icon: 'i-fishing-ship', label: 'Fishing Ship',
        costIcon: 'i-wood', cost: 75,
        disabled: underConstruction || blockFS === 2 || blockFS === 3,
        key: badgeForButton({ context, id: 'train-fishing-ship', index: 0 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[23], building: BUILD_NAME[23] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[23], cost: costText([[75, 'wood']]), secs: 40 }) + (TRAIN_BLOCK_TITLES[blockFS] ? ' ' + TRAIN_BLOCK_TITLES[blockFS] : ''),
      }),
      cmdButton({
        id: 'research-fishinglines', icon: 'i-fishinglines', label: 'Fishing Lines',
        costIcon: 'i-food', cost: 50, cost2Icon: 'i-wood', cost2: 100,
        disabled: underConstruction || flDone || rbB[45] === 2 || rbB[45] === 3 || rbB[45] === 4,
        key: badgeForButton({ context, id: 'research-fishinglines', index: 1 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[45], building: BUILD_NAME[23] })
          : flDone
            ? t('cmd.researchDone', { name: TECH_NAME[45] })
            : age < 1
              ? t('cmd.buildGate', { name: TECH_NAME[45], gate: t('gate.feudal') })
              : t('cmd.fishinglinesTitle', { name: TECH_NAME[45], cost: costText([[50, 'food'], [100, 'wood']]), secs: 20 }) + (RESEARCH_BLOCK_TITLES[rbB[45]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[45]] : ''),
      }),
      cmdButton({
        id: 'research-gillnets', icon: 'i-gillnets', label: 'Gillnets',
        costIcon: 'i-food', cost: 150, cost2Icon: 'i-wood', cost2: 200,
        disabled: underConstruction || gnDone || rbB[46] === 2 || rbB[46] === 3 || rbB[46] === 4,
        key: badgeForButton({ context, id: 'research-gillnets', index: 2 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[46], building: BUILD_NAME[23] })
          : gnDone
            ? t('cmd.researchDone', { name: TECH_NAME[46] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[46], gate: t('gate.castle') })
              : t('cmd.gillnetsTitle', { name: TECH_NAME[46], cost: costText([[150, 'food'], [200, 'wood']]), secs: 45 }) + (RESEARCH_BLOCK_TITLES[rbB[46]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[46]] : ''),
      }),
      // Water W3a (CLS-07): the Feudal combat ships — the
      // Dock's second roster row, behind the Feudal gate: the
      // sim's train block greys them (train_age) and the title
      // carries the age requirement until then, the Spearman
      // pattern; the button greys on the hard blocks like the
      // Fishing Ship's, the funds block stays clickable and
      // flashes. Costs are two-resource (wood + gold).
      cmdButton({
        id: 'train-galley', icon: 'i-galley', label: 'Galley',
        costIcon: 'i-wood', cost: 90, cost2Icon: 'i-gold', cost2: 30,
        disabled: underConstruction || blockGa === 2 || blockGa === 3,
        key: badgeForButton({ context, id: 'train-galley', index: 3 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[24], building: BUILD_NAME[23] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[24], gate: t('gate.feudal') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[24], cost: costText([[90, 'wood'], [30, 'gold']]), secs: 36 }) + (TRAIN_BLOCK_TITLES[blockGa] ? ' ' + TRAIN_BLOCK_TITLES[blockGa] : ''),
      }),
      cmdButton({
        id: 'train-fire-galley', icon: 'i-fire-galley', label: 'Fire Galley',
        costIcon: 'i-wood', cost: 75, cost2Icon: 'i-gold', cost2: 45,
        disabled: underConstruction || blockFG === 2 || blockFG === 3,
        key: badgeForButton({ context, id: 'train-fire-galley', index: 4 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[25], building: BUILD_NAME[23] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[25], gate: t('gate.feudal') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[25], cost: costText([[75, 'wood'], [45, 'gold']]), secs: 49 }) + (TRAIN_BLOCK_TITLES[blockFG] ? ' ' + TRAIN_BLOCK_TITLES[blockFG] : ''),
      }),
      cmdButton({
        id: 'train-demolition-raft', icon: 'i-demolition-raft', label: 'Demolition Raft',
        costIcon: 'i-wood', cost: 70, cost2Icon: 'i-gold', cost2: 80,
        disabled: underConstruction || blockDR === 2 || blockDR === 3,
        key: badgeForButton({ context, id: 'train-demolition-raft', index: 5 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[26], building: BUILD_NAME[23] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[26], gate: t('gate.feudal') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[26], cost: costText([[70, 'wood'], [80, 'gold']]), secs: 45 }) + (TRAIN_BLOCK_TITLES[blockDR] ? ' ' + TRAIN_BLOCK_TITLES[blockDR] : ''),
      }),
      cmdButton({
        id: 'train-hulk', icon: 'i-hulk', label: 'Hulk',
        costIcon: 'i-wood', cost: 75, cost2Icon: 'i-gold', cost2: 35,
        disabled: underConstruction || blockHu === 2 || blockHu === 3,
        key: badgeForButton({ context, id: 'train-hulk', index: 6 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[27], building: BUILD_NAME[23] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[27], gate: t('gate.feudal') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[27], cost: costText([[75, 'wood'], [35, 'gold']]), secs: 42 }) + (TRAIN_BLOCK_TITLES[blockHu] ? ' ' + TRAIN_BLOCK_TITLES[blockHu] : ''),
      }),
      // Water W3b (CLS-07): Medium Warships — the Castle Age
      // line upgrade. Standing Galleys / Fire Galleys / Hulks
      // convert in the sim on completion and later production
      // spawns at the Castle tier, so the train buttons above
      // keep their Feudal faces (the Man-at-Arms pattern: the
      // queue entry keeps the base kind). The button follows
      // the fishing pair's research law: hard blocks grey,
      // funds stays clickable. (The Demolition line converts
      // under its OWN research — the button at the grid's end,
      // per current DE; the 2026-11-16 split.)
      cmdButton({
        id: 'research-mediumwarships', icon: 'i-mediumwarships', label: 'Medium Warships',
        costIcon: 'i-wood', cost: 150, cost2Icon: 'i-gold', cost2: 100,
        disabled: underConstruction || mwDone || rbB[47] === 2 || rbB[47] === 3 || rbB[47] === 4,
        key: badgeForButton({ context, id: 'research-mediumwarships', index: 7 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[47], building: BUILD_NAME[23] })
          : mwDone
            ? t('cmd.researchDone', { name: TECH_NAME[47] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[47], gate: t('gate.castle') })
              : t('cmd.mediumwarshipsTitle', { name: TECH_NAME[47], cost: costText([[150, 'wood'], [100, 'gold']]), secs: 50 }) + (RESEARCH_BLOCK_TITLES[rbB[47]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[47]] : ''),
      }),
      // Water W4 (GAR-09): the Transport Ship — the Dock's
      // second Dark Age roster entry (beside the Fishing Ship,
      // so no age gate in the title): 125 wood, 46 s. It
      // carries 5 land units between shores; the cargo rides
      // the ship, not a garrison.
      cmdButton({
        id: 'train-transport-ship', icon: 'i-transport-ship', label: 'Transport Ship',
        costIcon: 'i-wood', cost: 125,
        disabled: underConstruction || blockTS === 2 || blockTS === 3,
        key: badgeForButton({ context, id: 'train-transport-ship', index: 8 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[32], building: BUILD_NAME[23] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[32], cost: costText([[125, 'wood']]), secs: 46 }) + (TRAIN_BLOCK_TITLES[blockTS] ? ' ' + TRAIN_BLOCK_TITLES[blockTS] : ''),
      }),
      // Water W5 (TRD-05): the Trade Cog — the Dock's second
      // production line, the Market's Cart mirrored onto the
      // Dock depot kind. Feudal, 100 wood / 50 gold, 36 s; the
      // train-block law is the ships' own (hard blocks grey,
      // funds stays clickable). Cell: index 9 (KeyV), the
      // fourth row's first cell — Water W4's Transport Ship
      // holds index 8 (KeyC) on the merged tree, the move the
      // W5 handoff's merge notes prescribed.
      cmdButton({
        id: 'train-trade-cog', icon: 'i-trade-cog', label: 'Trade Cog',
        costIcon: 'i-wood', cost: 100, cost2Icon: 'i-gold', cost2: 50,
        disabled: underConstruction || blockTCog === 2 || blockTCog === 3,
        key: badgeForButton({ context, id: 'train-trade-cog', index: 9 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[33], building: BUILD_NAME[23] })
          : age < 1
            ? t('cmd.buildGate', { name: KIND_NAME[33], gate: t('gate.feudal') })
            : t('cmd.trainTitleTime', { name: KIND_NAME[33], cost: costText([[100, 'wood'], [50, 'gold']]), secs: 36 }) + (TRAIN_BLOCK_TITLES[blockTCog] ? ' ' + TRAIN_BLOCK_TITLES[blockTCog] : ''),
      }),
      // Water split (2026-11-16, CLS-07): Demolition Ship —
      // the Demolition line's OWN Dock research (current DE,
      // update 169123: a standalone upgrade, 150 wood /
      // 100 gold, Castle Age, 50 s), split out of Medium
      // Warships, which no longer touches the line. Standing
      // Demolition Rafts convert in the sim on completion and
      // later production spawns Demolition Ships, so the
      // Raft's train button keeps its Feudal face (the same
      // CLS-03 pattern). The button appends at the grid's end
      // (index 10, KeyN — the positional grid's fourth row
      // continues past the Trade Cog's V), with the
      // research-block law of every Dock research: hard blocks
      // grey, funds stays clickable.
      cmdButton({
        id: 'research-demolitionship', icon: 'i-demolitionship', label: 'Demolition Ship',
        costIcon: 'i-wood', cost: 150, cost2Icon: 'i-gold', cost2: 100,
        disabled: underConstruction || dsDone || rbB[57] === 2 || rbB[57] === 3 || rbB[57] === 4,
        key: badgeForButton({ context, id: 'research-demolitionship', index: 10 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[57], building: BUILD_NAME[23] })
          : dsDone
            ? t('cmd.researchDone', { name: TECH_NAME[57] })
            : age < 2
              ? t('cmd.buildGate', { name: TECH_NAME[57], gate: t('gate.castle') })
              : t('cmd.demolitionshipTitle', { name: TECH_NAME[57], cost: costText([[150, 'wood'], [100, 'gold']]), secs: 50 }) + (RESEARCH_BLOCK_TITLES[rbB[57]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[57]] : ''),
      }),
    );
    // Water W2b (ECO-15): the trap-reseed desk — the Mill
    // reseed desk's mirror at the Dock (ECO-14's shape, the
    // trap's price): the paid queue (click buys one,
    // right-click refunds one) and the auto-reseed toggle.
    // Unbadged, mouse-only, like the Mill desk: the grid's
    // letters belong to the train/research row.
    if (bk.complete && typeof sim.trap_reseed_for === 'function') {
      const [tq, tAuto] = sim.trap_reseed_for(localOwner);
      cmdGrid.append(cmdButton({
        id: 'trap-reseed-queue', icon: 'i-reseed', label: t('dock.trapReseedQueue'),
        key: null,
        // The queue count lives in the title, not on the
        // face — the panel law (no indicators on faces).
        title: t('dock.trapReseedTitle', { n: tq }),
      }));
      cmdGrid.append(cmdButton({
        id: 'trap-reseed-auto', icon: 'i-croprotation', label: t('dock.trapReseedAuto'),
        key: null, active: tAuto === 1,
        title: t('dock.trapReseedAutoTitle', { state: t(tAuto === 1 ? 'reseed.on' : 'reseed.off') }),
      }));
    }
  } else if (context === 'blacksmith') {
    // M6: the Blacksmith's Feudal researches — the three armor /
    // arrow lines, plus Forging and Scale Barding Armor from
    // the 2026-10-22 Feudal completion set.
    const underConstruction = !bk.complete;
    const techBtn = (id, tag, icon, img, label, title, cost = 100, cost2, index) => {
      const done = (techMask & (1 << tag)) !== 0;
      const rb = rbB[tag];
      return cmdButton({
        id, icon, img, label, costIcon: 'i-food', cost,
        cost2Icon: cost2 ? 'i-gold' : undefined, cost2,
        key: badgeForButton({ context, id, index }),
        disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[8] })
          : done
            ? t('cmd.researchDone', { name: TECH_NAME[tag] })
            : `${title}${RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''}`,
      });
    };
    cmdGrid.append(
      techBtn('research-fletching', 2, 'i-fletching', 'fletching.png', 'Fletching',
        t('cmd.fletchingTitle', { name: TECH_NAME[2], cost: costText([[100, 'food'], [50, 'gold']]), secs: 30 }), 100, 50, 0),
      techBtn('research-scalemail', 3, 'i-scalemail', 'scale-mail.png', 'Scale Mail',
        t('cmd.scalemailTitle', { name: TECH_NAME[3], cost: costText([[100, 'food']]), secs: 40 }), 100, undefined, 1),
      techBtn('research-padded', 4, 'i-padded', 'padded-armor.png', 'Padded Armor',
        t('cmd.paddedTitle', { name: TECH_NAME[4], cost: costText([[100, 'food']]), secs: 40 }), 100, undefined, 2),
      // Glyph-only buttons (the stroke-symbol tier; no PNG icons
      // exist in the art set for these two).
      techBtn('research-forging', 7, 'i-forging', undefined, 'Forging',
        t('cmd.forgingTitle', { name: TECH_NAME[7], cost: costText([[150, 'food']]), secs: 50 }), 150, undefined, 3),
      techBtn('research-barding', 8, 'i-barding', undefined, 'Scale Barding Armor',
        t('cmd.bardingTitle', { name: TECH_NAME[8], cost: costText([[150, 'food']]), secs: 45 }), 150, undefined, 4),
    );
  } else if (context === 'market') {
    // TRD-01..03: the Market's exchange — six trade buttons in
    // the plain two-row grid (sell row over buy row; food, wood,
    // stone left to right). Every price on a tooltip is the SIM's
    // own (market_prices(): sell then buy per commodity) — the
    // client never computes one. One lot (100) per click, five
    // on Shift+click through the same count the train buttons
    // get. The disabled face mirrors the sim's can-trade checks
    // (display only; the push is the real gate).
    const underConstruction = !bk.complete;
    const prices = sim.market_prices();
    const stock = myStock(); // [food, wood, gold, stone]
    const tradeBtn = (side, res, stockIdx, priceIdx, icon, index) => {
      const price = prices[priceIdx];
      const afford = side === 'buy' ? stock[2] >= price : stock[stockIdx] >= 100;
      return cmdButton({
        id: `trade-${side}-${res}`, icon,
        key: badgeForButton({ context, id: `trade-${side}-${res}`, index }),
        disabled: underConstruction || !afford,
        title: underConstruction
          ? t('cmd.underConstruction', { name: BUILD_NAME[10], building: BUILD_NAME[10] })
          : t(side === 'buy' ? 'cmd.buyTitle' : 'cmd.sellTitle',
            { res: t('res.' + res), price }),
      });
    };
    cmdGrid.append(
      tradeBtn('sell', 'food', 0, 0, 'i-sell-food', 0),
      tradeBtn('sell', 'wood', 1, 2, 'i-sell-wood', 1),
      tradeBtn('sell', 'stone', 3, 4, 'i-sell-stone', 2),
      tradeBtn('buy', 'food', 0, 1, 'i-buy-food', 3),
      tradeBtn('buy', 'wood', 1, 3, 'i-buy-wood', 4),
      tradeBtn('buy', 'stone', 3, 5, 'i-buy-stone', 5),
    );
    // Package D (TRD-05/08): the Market's bottom row — Train
    // Trade Cart (the cart that runs the route this panel's
    // exchange prices) and Caravan, its speed research. The
    // train button mirrors the Castle's single-production shape;
    // the research button mirrors the Stable's tech buttons,
    // disabled flag included (the 13:22 lesson).
    const caravanDone = (techMask & (1 << 19)) !== 0;
    const rbCaravan = rbB[19];
    cmdGrid.append(
      cmdButton({
        id: 'train-trade-cart', icon: 'i-trade-cart', label: 'Trade Cart',
        costIcon: 'i-wood', cost: 100, cost2Icon: 'i-gold', cost2: 50,
        disabled: underConstruction || blockTC === 2 || blockTC === 3,
        key: badgeForButton({ context, id: 'train-trade-cart', index: 6 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: KIND_NAME[16], building: BUILD_NAME[12] })
          : t('cmd.trainTitleTime', { name: KIND_NAME[16], cost: costText([[100, 'wood'], [50, 'gold']]), secs: 51 }) + (TRAIN_BLOCK_TITLES[blockTC] ? ' ' + TRAIN_BLOCK_TITLES[blockTC] : ''),
      }),
      cmdButton({
        id: 'research-caravan', icon: 'i-caravan', label: 'Caravan',
        costIcon: 'i-food', cost: 200, cost2Icon: 'i-gold', cost2: 200,
        disabled: underConstruction || caravanDone || rbCaravan === 2 || rbCaravan === 3 || rbCaravan === 4,
        key: badgeForButton({ context, id: 'research-caravan', index: 7 }),
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[19], building: BUILD_NAME[12] })
          : caravanDone
            ? t('cmd.researchDone', { name: TECH_NAME[19] })
            : t('cmd.caravanTitle', { name: TECH_NAME[19], cost: costText([[200, 'food'], [200, 'gold']]), secs: 40 }) + (RESEARCH_BLOCK_TITLES[rbCaravan] ? ' ' + RESEARCH_BLOCK_TITLES[rbCaravan] : ''),
      }),
    );
    // Package K (TRD-04): the fee line — Coinage (Castle:
    // tribute fee 30% → 20%) until it is researched, then
    // Banking (Imperial: the fee falls to 0%) in its place (the
    // chained arrangement, like the Town Center's lines). The
    // Market's nine grid cells are all spoken for — the
    // exchange, the cart, Caravan, and Delete at C — so, like
    // the garrison buttons, this one renders UNBADGED after the
    // grid and answers to the mouse; no letter is invented for
    // it. The research button mirrors Caravan's, disabled flag
    // included.
    const coinageDone = (techMask & (1 << 25)) !== 0;
    const bankingDone = (techMask & (1 << 26)) !== 0;
    cmdGrid.append(
      coinageDone
        ? cmdButton({
          id: 'research-banking', icon: 'i-banking', label: 'Banking',
          costIcon: 'i-food', cost: 300, cost2Icon: 'i-gold', cost2: 200,
          disabled: underConstruction || bankingDone || rbB[26] === 2 || rbB[26] === 3 || rbB[26] === 4,
          key: null,
          title: underConstruction
            ? t('cmd.underConstruction', { name: TECH_NAME[26], building: BUILD_NAME[12] })
            : bankingDone
              ? t('cmd.researchDone', { name: TECH_NAME[26] })
              : t('cmd.bankingTitle', { name: TECH_NAME[26], cost: costText([[300, 'food'], [200, 'gold']]), secs: 70 }) + (RESEARCH_BLOCK_TITLES[rbB[26]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[26]] : ''),
        })
        : cmdButton({
          id: 'research-coinage', icon: 'i-coinage', label: 'Coinage',
          costIcon: 'i-food', cost: 200, cost2Icon: 'i-gold', cost2: 100,
          disabled: underConstruction || rbB[25] === 2 || rbB[25] === 3 || rbB[25] === 4,
          key: null,
          title: underConstruction
            ? t('cmd.underConstruction', { name: TECH_NAME[25], building: BUILD_NAME[12] })
            : t('cmd.coinageTitle', { name: TECH_NAME[25], cost: costText([[200, 'food'], [100, 'gold']]), secs: 70 }) + (RESEARCH_BLOCK_TITLES[rbB[25]] ? ' ' + RESEARCH_BLOCK_TITLES[rbB[25]] : ''),
        }),
    );
  } else if (context === 'university') {
    // Castle P3c: the University's five researches — glyph-only
    // buttons like the Blacksmith's Forging line, with the same
    // research-lock law (fd194a2): blocks 2/3/4 grey the button,
    // the funds block (1) stays clickable and flashes its reason.
    // Heated Shot is NOT here: deferred (anti-ship only — this
    // game has no water domain), never a fake button.
    const underConstruction = !bk.complete;
    const techBtn = (id, tag, icon, titleKey, costParts, secs, index) => {
      // BigInt mask read (the techMaskHas helper): the ship
      // pair's tags (48/49, Water W5) cross the 32-bit shift
      // boundary where `(1 << tag)` wraps — the camp panels'
      // lesson, applied here before it can bite.
      const done = techMaskHas(techMask, tag);
      const rb = rbB[tag];
      return cmdButton({
        id, icon, label: TECH_NAME[tag],
        key: badgeForButton({ context, id, index }),
        disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[16] })
          : done
            ? t('cmd.researchDone', { name: TECH_NAME[tag] })
            : t(titleKey, { name: TECH_NAME[tag], cost: costText(costParts), secs })
              + (RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''),
      });
    };
    cmdGrid.append(
      techBtn('research-ballistics', 20, 'i-ballistics', 'cmd.ballisticsTitle',
        [[300, 'wood'], [175, 'gold']], 60, 0),
      techBtn('research-murderholes', 21, 'i-murderholes', 'cmd.murderholesTitle',
        [[200, 'food'], [100, 'stone']], 35, 1),
      techBtn('research-treadmill', 22, 'i-treadmill', 'cmd.treadmillTitle',
        [[200, 'wood'], [50, 'stone']], 20, 2),
      techBtn('research-masonry', 23, 'i-masonry', 'cmd.masonryTitle',
        [[150, 'food'], [175, 'wood']], 50, 3),
      techBtn('research-fortifiedwall', 24, 'i-fortifiedwall', 'cmd.fortifiedwallTitle',
        [[200, 'food'], [100, 'wood']], 50, 4),
      // Water W5 (CLS-07's tech half): the University ship pair
      // — Careening (ships +1 pierce armor) and Clinker
      // Construction (ships +10% speed), Castle Age researches
      // on the same lock law. (The panel comment above predates
      // the water domain; Heated Shot stays deferred on its own
      // terms, not these buttons'.)
      techBtn('research-careening', 48, 'i-careening', 'cmd.careeningTitle',
        [[100, 'food'], [200, 'gold']], 40, 5),
      techBtn('research-clinkerconstruction', 49, 'i-clinkerconstruction', 'cmd.clinkerTitle',
        [[150, 'food'], [100, 'wood']], 40, 6),
      // Water W6: the Imperial University ship trio — Dry
      // Dock (ships +1 pierce armor, +15% speed), Carvel Hull
      // (ships +10% speed) and Shipwright (ships −20% wood,
      // created +54% faster at the Dock), Imperial Age
      // researches on the same lock law; costs/times VERIFIED
      // at W6 Passo 0 (wiki Technology table).
      techBtn('research-drydock', 50, 'i-drydock', 'cmd.drydockTitle',
        [[200, 'food'], [400, 'gold']], 60, 7),
      techBtn('research-carvelhull', 51, 'i-carvelhull', 'cmd.carvelhullTitle',
        [[350, 'food'], [200, 'wood']], 60, 8),
      techBtn('research-shipwright', 52, 'i-shipwright', 'cmd.shipwrightTitle',
        [[1000, 'food'], [300, 'gold']], 60, 9),
      // TEC-08: Siege Engineers (siege weapons +20% attack vs
      // buildings, Petards +40%, ranged siege +1 range, rams
      // +1 LoS), Imperial Age research on the same lock law;
      // cost/time VERIFIED (wiki Technology table, fetched
      // 2026-11-16).
      techBtn('research-siegeengineers', 53, 'i-siegeengineers', 'cmd.siegeengineersTitle',
        [[500, 'food'], [600, 'wood']], 45, 10),
      // BLD-18 completion (2026-11-16): the tower trio — the
      // Guard Tower upgrade (Castle Age; every standing Watch
      // Tower converts on completion, and towers built after
      // are born Guard), the Keep upgrade (Imperial, chains
      // from Guard Tower) and Arrowslits (+1/+2/+3 attack by
      // tower tier). Costs/times mirror the sim's tech table.
      techBtn('research-guardtower', 54, 'i-guardtower', 'cmd.guardtowerTitle',
        [[100, 'food'], [250, 'wood']], 30, 11),
      techBtn('research-keep', 55, 'i-keep', 'cmd.keepTitle',
        [[500, 'food'], [350, 'wood']], 75, 12),
      techBtn('research-arrowslits', 56, 'i-arrowslits', 'cmd.arrowslitsTitle',
        [[250, 'food'], [250, 'wood']], 25, 13),
    );
  } else if (context === 'lumbercamp' || context === 'mill' || context === 'miningcamp') {
    // The economy researches (2026-10-22): Double-Bit Axe at the
    // Lumber Camp, Horse Collar at the Mill, Gold / Stone Mining
    // at the Mining Camp. Glyph-only buttons, like Wheelbarrow.
    const underConstruction = !bk.complete;
    const campBtn = (id, tag, icon, label, titleKey, titleParams, index) => {
      // BigInt mask read (the techMaskHas helper): the wood
      // chain's tags (43/44) cross the 32-bit shift boundary
      // where `(1 << tag)` wraps — the techtree.js lesson.
      const done = techMaskHas(techMask, tag);
      const rb = rbB[tag];
      const pairs = titleParams.cost;
      return cmdButton({
        id, icon, label,
        costIcon: 'i-' + pairs[0][1], cost: pairs[0][0],
        cost2Icon: pairs[1] ? 'i-' + pairs[1][1] : undefined,
        cost2: pairs[1] ? pairs[1][0] : undefined,
        key: badgeForButton({ context, id, index }),
        disabled: underConstruction || done || rb === 2 || rb === 3 || rb === 4,
        title: underConstruction
          ? t('cmd.underConstruction', { name: TECH_NAME[tag], building: BUILD_NAME[bk.kind] })
          : done
            ? t('cmd.researchDone', { name: TECH_NAME[tag] })
            : t(titleKey, { name: TECH_NAME[tag], cost: costText(pairs), secs: titleParams.secs })
              + (RESEARCH_BLOCK_TITLES[rb] ? ' ' + RESEARCH_BLOCK_TITLES[rb] : ''),
      });
    };
    if (context === 'lumbercamp') {
      cmdGrid.append(campBtn('research-doublebit', 10, 'i-doublebit', 'Double-Bit Axe',
        'cmd.doublebitTitle', { cost: [[100, 'food'], [50, 'wood']], secs: 25 }, 0));
      // TEC-07: the wood chain completes — Bow Saw (Castle,
      // chains from Double-Bit Axe) and Two-Man Saw (Imperial,
      // from Bow Saw) take W and E, the Mill chain's own
      // arrangement. No dedicated saw glyphs exist in the art
      // set, so both reuse the Double-Bit Axe icon class (the
      // saw line's glyph), like the glyph-only economy buttons
      // above.
      cmdGrid.append(campBtn('research-bowsaw', 43, 'i-doublebit', 'Bow Saw',
        'cmd.bowsawTitle', { cost: [[150, 'food'], [100, 'wood']], secs: 50 }, 1));
      cmdGrid.append(campBtn('research-twomansaw', 44, 'i-doublebit', 'Two-Man Saw',
        'cmd.twomansawTitle', { cost: [[300, 'food'], [200, 'wood']], secs: 100 }, 2));
    } else if (context === 'mill') {
      cmdGrid.append(campBtn('research-horsecollar', 13, 'i-horsecollar', 'Horse Collar',
        'cmd.horsecollarTitle', { cost: [[75, 'food'], [75, 'wood']], secs: 20 }, 0));
      // ECO-14 (wave-1 leftovers): the farm chain completes —
      // Heavy Plow (Castle, chains from Horse Collar) and Crop
      // Rotation (Imperial, from Heavy Plow) take W and E.
      cmdGrid.append(campBtn('research-heavyplow', 30, 'i-heavyplow', 'Heavy Plow',
        'cmd.heavyplowTitle', { cost: [[125, 'food'], [125, 'wood']], secs: 40 }, 1));
      cmdGrid.append(campBtn('research-croprotation', 31, 'i-croprotation', 'Crop Rotation',
        'cmd.croprotationTitle', { cost: [[250, 'food'], [250, 'wood']], secs: 70 }, 2));
      // ECO-14: the reseed desk — the paid queue (click buys
      // one, right-click refunds one) and the auto-reseed
      // toggle. Unbadged, mouse-only, like the garrison
      // buttons: the grid's letters belong to the researches.
      if (bk.complete) {
        const [rq, auto] = sim.reseed_for(localOwner);
        cmdGrid.append(cmdButton({
          id: 'reseed-queue', icon: 'i-reseed', label: t('mill.reseedQueue'),
          key: null,
          // The queue count lives in the title, not on the
          // face — the panel law (no indicators on faces).
          title: t('mill.reseedTitle', { n: rq }),
        }));
        cmdGrid.append(cmdButton({
          id: 'reseed-auto', icon: 'i-croprotation', label: t('mill.reseedAuto'),
          key: null, active: auto === 1,
          title: t('mill.reseedAutoTitle', { state: t(auto === 1 ? 'reseed.on' : 'reseed.off') }),
        }));
      }
    } else {
      cmdGrid.append(
        campBtn('research-goldmining', 11, 'i-goldmining', 'Gold Mining',
          'cmd.goldminingTitle', { cost: [[100, 'food'], [75, 'wood']], secs: 30 }, 0),
        campBtn('research-stonemining', 12, 'i-stonemining', 'Stone Mining',
          'cmd.stoneminingTitle', { cost: [[100, 'food'], [75, 'wood']], secs: 30 }, 1),
      );
    }
  }
  // Castle P3b (GAR-03/07): the garrison buttons ride along on
  // every garrison-host panel — Town Bell + Ungarrison on the TC,
  // Ungarrison on the towers, the Castle and the production
  // buildings (production garrisons are eject-only). Icon-only
  // faces per the panel law; names/counts live in the titles.
  // The buttons carry NO grid letter: the pinned DE panels
  // leave these cells to other occupants (the TC's W/E are not
  // letters at all in the reference), so — like the building
  // Delete — they render unbadged and answer to the mouse.
  // BLD-18 completion (2026-11-16): 'outpost' leaves the list —
  // the Outpost's garrison capacity is 0 in DE, so it never
  // shows garrison buttons (its panel context stays 'outpost'
  // for the info display).
  const GAR_PANEL = ['tc', 'castle', 'tower', 'barracks', 'range', 'stable', 'siegeworkshop', 'monastery', 'dock'];
  if (GAR_PANEL.includes(context)) {
    const gCount = context === 'tc' ? sim.tc_garrison_count(panelTcId())
      : (bk ? sim.building_garrison_count(bk.id) : 0);
    if (context === 'tc') {
      const bellOn = sim.tc_bell_active(panelTcId());
      cmdGrid.append(cmdButton({
        id: 'town-bell', icon: 'i-bell', label: t('cmd.townBell'),
        active: bellOn, key: null,
        title: t(bellOn ? 'cmd.townBellBackTitle' : 'cmd.townBellTitle'),
      }));
    }
    cmdGrid.append(cmdButton({
      id: 'ungarrison', icon: 'i-ungarrison', label: t('cmd.ungarrison'),
      disabled: gCount === 0, key: null,
      title: gCount > 0 ? t('cmd.ungarrisonTitle', { n: gCount }) : t('cmd.ungarrisonNone'),
    }));
  }
  if (context === 'units' && selShips.length) {
    // Water W2b (ECO-15): the Fishing Ship's one build order —
    // Build Fish Trap, on its own panel (the SPEC's pin: the
    // Age requirement moves this flow — Dark Age shows the
    // button greyed with its gate, Feudal arms it). Unbadged
    // and mouse-only, like the Ram's Ungarrison: the ship has
    // no lettered grid in the reference panel. Clicking arms
    // placement of kind 24; the ghost mirror (mirrorTrapValid)
    // and attemptPlace's ship branch run the order.
    const trapGate = age < 1;
    const lacksWood = wood < BUILD_COST[24];
    cmdGrid.append(cmdButton({
      id: 'build-fish-trap', icon: BUILD_ICON[24], label: BUILD_NAME[24],
      costIcon: 'i-wood', cost: BUILD_COST[24],
      disabled: trapGate || lacksWood,
      active: !!placement && placement.kind === 24,
      key: null,
      title: trapGate
        ? t('cmd.buildGate', { name: BUILD_NAME[24], gate: t('gate.feudal') })
        : t(lacksWood ? 'cmd.buildNeeds' : 'cmd.buildOk',
          { name: BUILD_NAME[24], cost: costText([[BUILD_COST[24], 'wood']]) }),
    }));
  }
  if (context === 'units' && selMil.length) {
    // CMB-10/11: Attack Move (R — DE's dedicated key) and Patrol
    // arm order targeting; the click that follows names the
    // destination. CMB-09: the stance row — four faces, the
    // shared stance of the selected military units pressed.
    const STANCE_BTN = [
      ['stance-0', 'i-stance-aggressive', 'cmd.stanceAggressive', 'cmd.stanceAggressiveTitle'],
      ['stance-1', 'i-stance-defensive', 'cmd.stanceDefensive', 'cmd.stanceDefensiveTitle'],
      ['stance-2', 'i-stance-standground', 'cmd.stanceStandGround', 'cmd.stanceStandGroundTitle'],
      ['stance-3', 'i-stance-noattack', 'cmd.stanceNoAttack', 'cmd.stanceNoAttackTitle'],
    ];
    cmdGrid.append(
      cmdButton({
        id: 'attack-move', icon: 'i-attackmove', label: t('cmd.attackMove'),
        active: orderArm === 'attackmove', key: 'R',
        title: t('cmd.attackMoveTitle'),
      }),
      cmdButton({
        id: 'patrol', icon: 'i-patrol', label: t('cmd.patrol'),
        active: orderArm === 'patrol',
        key: badgeForButton({ context, id: 'patrol' }),
        title: t('cmd.patrolTitle'),
      }),
      ...STANCE_BTN.map(([bid, icon, labelKey, titleKey], tag) => cmdButton({
        id: bid, icon, label: t(labelKey),
        active: milStance === tag,
        key: badgeForButton({ context, id: bid }),
        title: t(titleKey),
      })),
    );
    // MOV-07: the formation row — four faces under the stance
    // row. The formation is a standing choice, not an order:
    // pressing a face issues nothing; the next ground move of
    // 2+ selected units travels in that formation (the sim
    // assigns slots by class layer). Pressing the active
    // face again clears the choice (the stance discipline).
    // Unbadged and mouse-only, like the garrison buttons:
    // the grid's letters belong to the orders above.
    cmdGrid.append(
      ...FORMATIONS.map((fm) => cmdButton({
        id: `formation-${fm.id}`, icon: `i-formation-${fm.id}`,
        label: t(fm.labelKey),
        active: formationChoice.current() === fm.id, key: null,
        title: t(fm.titleKey),
      })),
    );
  }
  if (context === 'units' && scoutSel) {
    // SEL-17: the AutoExplore toggle (G) for the selected
    // scout(s). The pressed face mirrors the sim's flag; the
    // tooltip carries the name and the state, as every command
    // button here.
    cmdGrid.append(cmdButton({
      id: 'auto-explore', icon: 'i-explore', label: t('cmd.autoExplore'),
      active: !!scoutAuto, key: 'G',
      title: t(scoutAuto ? 'cmd.autoExploreOnTitle' : 'cmd.autoExploreTitle'),
    }));
  }
  // GAR-10's voluntary ungarrison (Castle P4a): an own Ram's
  // panel carries the same Ungarrison button the buildings
  // carry — unbadged, mouse-only, like theirs. The passenger
  // count rides the tooltip; the button greys at zero.
  // Water W4 (GAR-09): an own Transport Ship's panel carries
  // the Unload button — unbadged, mouse-only, like the Ram's
  // Ungarrison. The cargo count rides the tooltip; the button
  // greys at zero. Unloading sails the ship to the nearest
  // shore first when it is not beside one (the sim's order).
  if (context === 'units' && selUnits.length === 1
      && st.kinds[selUnits[0]] === 32 && st.owners[selUnits[0]] === localOwner) {
    const cN = typeof sim.transport_cargo_count === 'function'
      ? sim.transport_cargo_count(selUnits[0]) : 0;
    cmdGrid.append(cmdButton({
      id: 'unload-transport', icon: 'i-ungarrison', label: t('cmd.unloadTransport'),
      disabled: cN === 0, key: null,
      title: cN > 0 ? t('cmd.unloadTransportTitle', { n: cN }) : t('cmd.unloadTransportNone'),
    }));
  }
  if (context === 'units' && selUnits.length === 1
      && st.kinds[selUnits[0]] === 17 && st.owners[selUnits[0]] === localOwner) {
    const gN = sim.unit_garrison_count(selUnits[0]);
    cmdGrid.append(cmdButton({
      id: 'ungarrison', icon: 'i-ungarrison', label: t('cmd.ungarrison'),
      disabled: gN === 0, key: null,
      title: gN > 0 ? t('cmd.ungarrisonTitle', { n: gN }) : t('cmd.ungarrisonNone'),
    }));
  }
  // CMB-16's Attack Ground (Castle P4b): an own Mangonel's
  // panel carries the bombardment button — it arms ground
  // targeting (orderArm 'attackground'); the click that
  // follows names the point. Unbadged and mouse-only, like
  // the garrison buttons above: the pinned DE panels give
  // this command no grid letter in our layout.
  if (context === 'units'
      && selUnits.some((id) => st.kinds[id] === 18 && st.owners[id] === localOwner)) {
    cmdGrid.append(cmdButton({
      id: 'attack-ground', icon: 'i-attackground', label: t('cmd.attackGround'),
      active: orderArm === 'attackground', key: null,
      title: t('cmd.attackGroundTitle'),
    }));
  }
  // Castle P5a (MNK-10): the Heal button rides a units panel
  // whenever an own Monk is among the selection — unbadged,
  // mouse-only, like the garrison buttons. It arms the heal
  // cursor; the next click on an own wounded unit issues the
  // order (monks also heal on their own when idle — the
  // button is the deliberate form).
  if (context === 'units'
      && selUnits.some((i) => st.kinds[i] === 20 && st.owners[i] === localOwner)) {
    cmdGrid.append(cmdButton({
      id: 'heal', icon: 'i-heal', label: t('cmd.heal'),
      active: healArm, key: null,
      title: t('cmd.healTitle'),
    }));
    // Castle P5b (MNK-03): the Convert button rides beside Heal
    // on the same terms — it arms the convert cursor; the next
    // click on an enemy unit issues the order.
    cmdGrid.append(cmdButton({
      id: 'convert', icon: 'i-convert', label: t('cmd.convert'),
      active: convertArm, key: null,
      title: t('cmd.convertTitle'),
    }));
  }
  // SEL-14 (wiki Hotkey page): Stop and Delete ride along
  // whenever UNITS are selected — Stop halts every selected
  // unit where it stands; the panel Delete is the Shift+Delete
  // form (all selected units). An own building's panel carries
  // its own Delete (a foundation refunds in full — BLD-02;
  // a finished building refunds nothing).
  if (selUnits.length > 0) {
    cmdGrid.append(
      cmdButton({
        id: 'stop', icon: 'i-stop', label: t('cmd.stop'),
        key: context === 'units' ? badgeForButton({ context, id: 'stop' }) : null,
        title: t('cmd.stopTitle'),
      }),
      cmdButton({
        id: 'delete', icon: 'i-delete', label: t('cmd.delete'),
        key: context === 'units' ? badgeForButton({ context, id: 'delete' }) : null,
        title: t('cmd.deleteTitle'),
      }),
    );
  }
  if (selectedBuilding && selectedBuilding.owner === localOwner) {
    cmdGrid.append(cmdButton({
      id: 'delete-building', icon: 'i-delete', label: t('cmd.delete'),
      title: t('cmd.deleteBuildingTitle'),
    }));
  }
  // Panel placement (2026-10-23): a button's hotkey letter is
  // its grid CELL — every lettered button is placed into its
  // own cell (panelCellFor / GRID_CELLS in hotkeys.js) and the
  // cells of absent buttons stay empty, instead of the grid
  // filling in append order and the badges landing wherever
  // the code order put them (Claudio's Q A W / S D Town
  // Center). Unlettered buttons (AutoExplore, the unit
  // Stop/Delete riding a villager selection) keep the next
  // free cell in reading order via CSS auto-flow.
  for (const el of cmdGrid.children) {
    const cell = panelCellFor({ context, page: buildPage, id: el.id });
    if (!cell) continue;
    const [row, col] = GRID_CELLS[cell];
    el.style.gridRowStart = String(row);
    el.style.gridColumnStart = String(col);
  }
  // Panel-grid overflow fix (bot-loop, 2026-11-06): the building
  // Delete rides cell C by design (panelCellFor), but panels that
  // grew a lettered C button — the Dock's Transport Ship (W4),
  // the Monastery's Block Printing, the University's Carvel
  // Hull (W6) — stack the Delete exactly on top of that button:
  // two definite-position items in one cell, the later-appended
  // Delete painting over and swallowing the clicks (proven live
  // on the Dock: the Transport Ship read "covered" at every
  // browser zoom and could not be trained by mouse). Panels
  // with more than nine buttons spill the rest into implicit
  // rows below the capped bottom strip, where they are equally
  // unreachable. Fix, presentation only: outside the build
  // pages, grow the grid's explicit rows to fit every button
  // (all rows share the strip height), and when the Delete's
  // cell is contested — a definite-position collision, or any
  // button flowing past cell C — move the Delete to the
  // bottom-right free cell of the grown grid. Small panels
  // (nine buttons or fewer, cell C free) keep the pinned layout
  // exactly as panels.test.mjs documents it.
  if (context !== 'build') {
    const kids = [...cmdGrid.children];
    const placed = kids.filter((el) => el.style.gridRowStart);
    let maxRow = 3;
    for (const el of placed) {
      maxRow = Math.max(maxRow, Number(el.style.gridRowStart));
    }
    let rows = Math.max(3, maxRow, Math.ceil(kids.length / 3));
    const del = kids.find((el) => el.id === 'delete-building');
    if (del) {
      const cells = placed.map((el) => el.style.gridRowStart + ',' + el.style.gridColumnStart);
      const contested = new Set(cells).size !== cells.length || kids.length > 9;
      if (contested) {
        // Every other button's definite cell stays taken (a
        // lettered button sharing cell C keeps it); the Delete
        // takes the bottom-right free cell of the grown grid.
        const taken = new Set();
        for (const el of placed) {
          if (el === del) continue;
          taken.add(el.style.gridRowStart + ',' + el.style.gridColumnStart);
        }
        let spot = null;
        for (let n = rows * 3 - 1; n >= 0 && !spot; n--) {
          const key = (Math.floor(n / 3) + 1) + ',' + (n % 3 + 1);
          if (!taken.has(key)) spot = [Math.floor(n / 3) + 1, n % 3 + 1];
        }
        if (!spot) { rows += 1; spot = [rows, 3]; }
        del.style.gridRowStart = String(spot[0]);
        del.style.gridColumnStart = String(spot[1]);
      }
    }
    cmdGrid.style.gridTemplateRows = rows > 3
      ? 'repeat(' + rows + ', minmax(0, 1fr))' : '';
  } else {
    cmdGrid.style.gridTemplateRows = '';
  }
  // 'foe' and no-selection contexts (and a units selection without
  // a scout) render nothing: DE's command panel carries
  // no explanatory text — with no command buttons to show, the
  // panel is simply empty wood.
}

let selSig = ''; // signature of the last-rendered selection panel

// Selection panel, bottom-center: single unit -> portrait + name +
// HP + hint; group -> count + one cell per unit (capped at 12 +
// "+k"); Town Center / Barracks -> portrait + queue state; nothing
// -> guidance.
/// TEC-05: one cancel chip per entry of the selected TC's or
/// production building's queue, rendered into the selection
/// grid. Clicking a chip cancels exactly that entry through the
/// order channel; the sim refunds the entry's full cost.
function queueCancelChips(kind, id, codes) {
  codes.forEach((code, i) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'sel-cell qchip';
    chip.textContent = queueEntryName(code);
    chip.title = t('sel.cancelEntry', { name: queueEntryName(code) });
    chip.addEventListener('click', () => {
      if (kind === 'tc') issue({ t: 'cancel_tc', tc: id, i });
      else issue({ t: 'cancel_b', b: id, i });
      selSig = ''; // the queue changed under the panel: re-render
    });
    selGrid.append(chip);
  });
}

function updateSelPanel() {
  // Dead-Town-Center bookkeeping (bot-loop, 2026-11-03): a razed
  // Town Center drops the selection, exactly as a dead animal
  // does below. Without this the panel of a destroyed TC stayed
  // up forever, offering Train / Town Bell / Ungarrison buttons
  // all greyed with the sim's generic dead-TC refusal ("The
  // training queue is full") — a live session read that zombie
  // panel as a Town Bell soft-lock: the TC was gone, its
  // garrison ejected unharmed, and no defeat screen was owed
  // (the player still had living units), so nothing ever
  // replaced the dead panel.
  if (selectedBuilding && selectedBuilding.type === 'tc') {
    const stc = entityState();
    const tcId = selectedBuilding.id;
    if (tcId >= stc.count || stc.hp[tcId * 2] < 1) {
      selectedBuilding = null;
    }
  }
  // Info-selected animal bookkeeping, before anything reads the
  // selection: a dead animal drops the selection; one that
  // converts to us mid-selection becomes a real unit selection
  // (it can take orders now); one stolen by the enemy stays an
  // information selection under its new owner.
  if (selectedAnimal != null) {
    const st0 = entityState();
    const i = selectedAnimal;
    if (i >= st0.count || st0.hp[i * 2] < 1) {
      selectedAnimal = null;
    } else if (st0.owners[i] === localOwner) {
      selectUnits(new Set([i]));
    }
  }
  const selUnits = selectedUnits();
  const st = entityState();
  const queue = myTrainQueueLen();
  const reason = myTrainBlock();
  const bk = selectedBuilding && selectedBuilding.type === 'building'
    ? buildingList().find((b) => b.id === selectedBuilding.id) || null
    : null;
  // M5: enemy selections get their own info-only contexts.
  const foeSel = !!selectedBuilding && selectedBuilding.owner === foeOwner();
  // M6: the production/research buildings share one info shape.
  // The camps and the Mill joined with their researches
  // (2026-10-22): their queues carry research entries only.
  // The Market joined 2026-10-30 (bot-loop): Package D made it a
  // producer/researcher (Trade Cart + Caravan), but it still fell
  // into the plain 'building' shape, whose info line is only the
  // exchange rates — a live session (fc61130d) trained a cart and
  // researched Caravan with NO queue/progress line ever shown, so
  // the player could not tell the click had worked. As a
  // production building it gets the queue line + cancel chips;
  // its idle line keeps the rates (see the production branch).
  // The University (kind 16, Castle P3c) is a pure researcher and
  // joins the same shape, or its queue line would not render either.
  // The Siege Workshop (kind 17, Castle P4a) trains the Battering
  // Ram and joins the same shape (bot-loop, 2026-10-30): live
  // session b57befa2 trained a Ram on the combo build and saw no
  // "Training…" queue line at all — the same defect family.
  // The Monastery (kind 20, Castle P5a) trains the Monk and joins
  // the same shape (bot-loop, 2026-11-01): live sessions on
  // 2026-11-01 trained Monks and saw NO queue/progress line and
  // NO cancel chip — the player could not tell the click had
  // worked, the same defect family a third time.
  const PROD_KINDS = [2, 3, 4, 5, 6, 7, 8, 12, 15, 16, 17, 20, 23, 24, 25, 26, 27, 32];
  const context = selUnits.length > 0 ? 'units'
    : selectedBuilding
      ? (selectedBuilding.type === 'tc'
        ? (foeSel ? 'foe-tc' : 'tc')
        : foeSel ? 'foe-building'
        : bk && PROD_KINDS.includes(bk.kind) ? 'production' : 'building')
      : selectedAnimal != null ? 'animal'
      : 'none';
  const singleHp = selUnits.length === 1 ? Math.floor(st.hp[selUnits[0] * 2]) : -1;
  const TRAINS_TAG = { 2: 3, 6: 4, 7: 2, 12: 16, 15: 15, 17: 17, 20: 20, 23: 23 };
  const bkBlock = bk && TRAINS_TAG[bk.kind] != null
    ? sim.building_train_block(bk.id, TRAINS_TAG[bk.kind]) : -1;
  const tcQueueCodes = myTcQueue().join('.');
  const tcProgBucket = Math.floor(myTcProgress() * 20);
  const bkQueueCodes = bk ? sim.building_queue(bk.id).join('.') : '';
  // The selected TC's HP joins the signature (M5): the enemy TC
  // panel must tick down live while it is being razed. Same for a
  // selected building's HP fraction.
  const selTcHp = selectedBuilding && selectedBuilding.type === 'tc'
    ? Math.floor(st.hp[selectedBuilding.id * 2]) : -1;
  // INF-05: the single selected unit's / building's display stats
  // (attack + armor from the sim's effective rows, tech patches
  // included). They join the signature — a completed research
  // (Forging, Scale Mail…) must refresh the panel the tick it
  // lands, exactly as it refreshes combat.
  const selStats = context === 'units' && selUnits.length === 1
      && st.kinds[selUnits[0]] !== KIND_SHEEP
      ? sim.entity_display_stats(selUnits[0])
    : (context === 'tc' || context === 'foe-tc') && selectedBuilding
      ? sim.entity_display_stats(selectedBuilding.id)
    : (context === 'production' || context === 'building' || context === 'foe-building') && bk
      ? sim.building_display_stats(bk.id)
      : null;
  const sig = [context, selUnits.join(','), JSON.stringify(selectedBuilding),
    selStats ? selStats.join(',') : '',
    selectedAnimal != null
      ? `${selectedAnimal}:${Math.floor(st.hp[selectedAnimal * 2])}:${st.owners[selectedAnimal]}`
      : '',
    queue, reason, singleHp, bk ? bk.queue : -1, bkBlock,
    bk && bk.complete ? 1 : 0, selTcHp, tcQueueCodes, bkQueueCodes, tcProgBucket,
    myAge(), myTechMask(), (buildingGroup || []).join(','),
    bk ? Math.round(bk.hpFrac * 40) : -1,
    // TRD-01..03: a selected Market's info line carries the live
    // global prices — they move on ANY player's trade, so they
    // join the signature while a Market is selected.
    bk && bk.kind === 12 ? sim.market_prices().join('.') : '',
    // Castle P3b: the selected host's garrison count is panel
    // state (the info line carries it).
    selectedBuilding && selectedBuilding.type === 'tc'
      ? sim.tc_garrison_count(selectedBuilding.id)
      : bk ? sim.building_garrison_count(bk.id) : -1].join('|');
  if (sig === selSig) return;
  selSig = sig;

  selGrid.innerHTML = '';
  selInfo.classList.remove('warn');
  if (context === 'units') {
    const kind = st.kinds[selUnits[0]];
    const kindName = KIND_NAME[kind] || t('unit.fallback');
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = KIND_PNG[kind]
      ? pngIcon(KIND_PNG[kind], 'ui-icon')
      : `<svg class="ui-icon"><use href="#${KIND_ICON[kind] || 'i-villager'}"/></svg>`;
    if (selUnits.length === 1) {
      const id = selUnits[0];
      const hpTxt = t('sel.hp', { cur: Math.ceil(st.hp[id * 2]), max: st.hp[id * 2 + 1] });
      selName.textContent = kindName;
      if (kind === 0) {
        selInfo.textContent = t('sel.villagerInfo', { hp: hpTxt });
      } else if (kind === KIND_SHEEP) {
        selInfo.textContent = t('sel.sheepInfo', { hp: hpTxt });
      } else if (kind === 20) {
        // Castle P5a: the monk never attacks — its line names
        // the heal order instead of the military boilerplate.
        selInfo.textContent = t('sel.monkInfo', { hp: hpTxt, faith: sim.monk_faith(id) });
        // Castle P5d: a carrying monk's line says so (MNK-09).
        if (typeof sim.carrying_relic === 'function' && sim.carrying_relic(id) >= 0) {
          selInfo.textContent += ' · ' + t('sel.carryingRelic');
        }
      } else if (kind === 23) {
        // Water W2 client (ECO-15): the Fishing Ship never
        // attacks — its line names the gather order instead of
        // the military boilerplate.
        selInfo.textContent = t('sel.fishingShipInfo', { hp: hpTxt });
      } else if (kind === KIND_RELIC) {
        // Castle P5d: the relic's own line (MNK-09) — what it
        // is and the one interaction it accepts.
        selInfo.textContent = t('sel.relicInfo', { hp: hpTxt });
      } else {
        selInfo.textContent = t('sel.militaryInfo', { hp: hpTxt });
      }
      // Castle P4a (GAR-10): a Ram's info line carries its
      // passenger count — the mobile host's garrison, read from
      // the sim like every other host's.
      if (kind === 17) {
        const gN = sim.unit_garrison_count(id);
        if (gN > 0) {
          selInfo.textContent += ' · ' + t('sel.garrisonLine', { n: gN, cap: 6 });
        }
      }
      // Water W4 (GAR-09): a Transport's info line carries its
      // cargo count (capacity 5) — the cargo list read from the
      // sim like every host's count.
      if (kind === 32 && typeof sim.transport_cargo_count === 'function') {
        const cN = sim.transport_cargo_count(id);
        if (cN > 0) {
          selInfo.textContent += ' · ' + t('sel.cargoLine', { n: cN, cap: 5 });
        }
      }
    } else {
      selName.textContent = `${selUnits.length} · ${kindName}`;
      selInfo.textContent = t('sel.groupInfo');
      const shown = selUnits.slice(0, 12);
      for (let i = 0; i < shown.length; i++) {
        // INF-05 / DE selection panel: clicking one portrait in a
        // group selection narrows the selection to just that unit
        // (bot-loop defect, live-reported 2026-10-30 by two
        // independent sessions: the cells were inert spans and the
        // click did nothing). A button, like the queue cancel
        // chips, so it is focusable and clickable.
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'sel-cell';
        cell.innerHTML = KIND_PNG[kind]
          ? pngIcon(KIND_PNG[kind], 'ui-icon')
          : '<svg class="ui-icon"><use href="#i-villager"/></svg>';
        const cellId = shown[i];
        cell.addEventListener('click', () => {
          selectUnits(new Set([cellId]));
          selSig = ''; // the selection changed under the panel: re-render
        });
        selGrid.append(cell);
      }
      if (selUnits.length > shown.length) {
        const more = document.createElement('span');
        more.className = 'sel-cell more';
        more.textContent = `+${selUnits.length - shown.length}`;
        selGrid.append(more);
      }
    }
  } else if (context === 'tc') {
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = pngIcon('town-center.png', 'ui-icon');
    selName.textContent = t('unit.townCenter');
    const codes = myTcQueue();
    if (codes.length > 0) {
      // TEC-05: one cancel chip per queue entry.
      queueCancelChips('tc', panelTcId(), codes);
      // The queue line comes first (addendum, 2026-10-19): with
      // the button badge gone, this line is where the queue
      // count + progress live — including while housed, where
      // the stall note rides along instead of replacing it.
      const head = codes[0];
      selInfo.textContent = (head >= 100
        ? t('sel.researchingQ', { name: queueEntryName(head), pct: Math.round(myTcProgress() * 100), n: codes.length })
        : t('sel.trainingVilQ', { pct: Math.round(myTcProgress() * 100), n: codes.length }))
        + (reason === 3 ? t('sel.housedSuffix') : '');
      if (reason === 3) selInfo.classList.add('warn');
    } else if (reason === 3) {
      selInfo.textContent = t('sel.housedLine');
      selInfo.classList.add('warn');
    } else {
      selInfo.textContent = t('sel.tcIdle');
    }
  } else if (context === 'production') {
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = pngIcon(BUILD_PNG[bk.kind], 'ui-icon');
    // M13: a Ctrl+Shift go-to selects a whole type at once; the
    // name carries the count (commands address the first).
    selName.textContent = buildingGroup && buildingGroup.length > 1
      ? `${BUILD_NAME[bk.kind]} ×${buildingGroup.length}`
      : BUILD_NAME[bk.kind];
    const codes = sim.building_queue(bk.id);
    if (!bk.complete) {
      selInfo.textContent = t('sel.underConstruction');
    } else if (codes.length > 0) {
      // TEC-05: one cancel chip per queue entry.
      queueCancelChips('b', bk.id, codes);
      const head = codes[0];
      selInfo.textContent = (head >= 100
        ? t('sel.researchingB', { name: queueEntryName(head), n: codes.length })
        : t('sel.trainingB', { name: queueEntryName(head), n: codes.length }))
        + (bkBlock === 3 ? t('sel.housedSuffix') : '');
      if (bkBlock === 3) selInfo.classList.add('warn');
    } else if (bkBlock === 3) {
      selInfo.textContent = t('sel.housedLine');
      selInfo.classList.add('warn');
    } else {
      selInfo.textContent = bk.kind === 8
        ? t('sel.blacksmithIdle')
        : bk.kind === 12
          // The Market's idle line is its exchange rates — the
          // prices ARE its state (TRD-01..03), as in the plain
          // building shape it had before joining PROD_KINDS.
          ? t('sel.marketRates', {
            sf: sim.market_prices()[0], bf: sim.market_prices()[1],
            sw: sim.market_prices()[2], bw: sim.market_prices()[3],
            ss: sim.market_prices()[4], bs: sim.market_prices()[5],
          })
          : (bk.kind === 3 || bk.kind === 4 || bk.kind === 5)
            ? t('sel.researchIdle')
            : t('sel.productionIdle');
    }
  } else if (context === 'animal') {
    // An animal that is not ours: portrait, name, hit points, and
    // one honest line about what it is (wild / the enemy's). No
    // commands — the command panel stays in its empty state.
    const i = selectedAnimal;
    const kind = st.kinds[i];
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = KIND_PNG[kind]
      ? pngIcon(KIND_PNG[kind], 'ui-icon')
      : `<svg class="ui-icon"><use href="#${KIND_ICON[kind] || 'i-villager'}"/></svg>`;
    selName.textContent = KIND_NAME[kind] || t('unit.fallback');
    const hpTxt = t('sel.hp', { cur: Math.ceil(st.hp[i * 2]), max: st.hp[i * 2 + 1] });
    selInfo.textContent = kind === KIND_SHEEP
      ? (st.owners[i] === 1
        ? t('sel.gaiaSheepInfo', { hp: hpTxt })
        : t('sel.foeSheepInfo', { hp: hpTxt }))
      : (kind === 6 || kind === 7 || kind === 11)
        ? t('sel.wildAnimalInfo', { hp: hpTxt })
        // FIX #2: the info selection now also carries enemy
        // UNITS (an occluded enemy picked through its outline)
        // — their line says what they are, not "wild animal".
        : t('sel.enemyUnitInfo', { hp: hpTxt });
  } else if (context === 'foe-tc') {
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = pngIcon('town-center.png', 'ui-icon');
    selName.textContent = t('sel.enemyTc');
    const id = selectedBuilding.id;
    selInfo.textContent = t('sel.enemyTcInfo', {
      hp: t('sel.hp', { cur: Math.max(0, Math.ceil(st.hp[id * 2])), max: st.hp[id * 2 + 1] }),
    });
  } else if (context === 'foe-building') {
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = pngIcon(bk ? BUILD_PNG[bk.kind] : 'house.png', 'ui-icon');
    selName.textContent = bk ? t('sel.enemyName', { name: BUILD_NAME[bk.kind] }) : t('sel.enemyName', { name: t('building.fallback') });
    selInfo.textContent = bk
      ? t('sel.enemyInfo', { cur: Math.round(bk.hpFrac * BUILD_MAXHP[bk.kind]), max: BUILD_MAXHP[bk.kind], under: bk.complete ? '' : t('sel.underSuffix') })
      : '';
  } else if (context === 'building') {
    selPortrait.classList.remove('empty');
    selPortrait.innerHTML = pngIcon(bk ? BUILD_PNG[bk.kind] : 'house.png', 'ui-icon');
    selName.textContent = bk
      ? (buildingGroup && buildingGroup.length > 1
        ? `${BUILD_NAME[bk.kind]} ×${buildingGroup.length}`
        : BUILD_NAME[bk.kind])
      : t('building.fallback');
    selInfo.textContent = bk && !bk.complete
      ? t('sel.underConstruction')
      : bk && bk.kind === 12
        ? t('sel.marketRates', {
          sf: sim.market_prices()[0], bf: sim.market_prices()[1],
          sw: sim.market_prices()[2], bw: sim.market_prices()[3],
          ss: sim.market_prices()[4], bs: sim.market_prices()[5],
        })
        : '';
  } else {
    // No selection: the medallion stays EMPTY (bot-loop defect,
    // live proofs #179/#180). This branch used to substitute a
    // villager.png placeholder and rely on the 'empty' class to
    // dim it, but .sel-portrait.empty only sets `color` — which
    // dims SVG symbols, not a PNG <img> — so a full-strength
    // portrait lingered beside "No selection", even across a
    // Restart. No icon at all is the honest empty state.
    selPortrait.classList.add('empty');
    selPortrait.innerHTML = '';
    selName.textContent = t('sel.none');
    selInfo.textContent = t('sel.noneInfo');
  }
  // Building HP number (client batch, 2026-11-16 — Claudio's
  // standing DE-fidelity rule): a selected unit's line leads
  // with "HP cur / max" (sel.hp), and the foe-building line has
  // always carried the number — but an OWN building's line
  // showed none (the only HP read was the world-space bar over
  // a damaged building). Own TC / production / plain buildings
  // now lead with the same sel.hp text: the TC from the entity
  // HP pair (the foe-TC read), a placed building from its HP
  // fraction over the kind's max (the foe-building read).
  if ((context === 'tc' || context === 'production' || context === 'building')
      && selectedBuilding) {
    let hpTxt = null;
    if (selectedBuilding.type === 'tc') {
      const id = selectedBuilding.id;
      hpTxt = t('sel.hp', {
        cur: Math.max(0, Math.ceil(st.hp[id * 2])),
        max: st.hp[id * 2 + 1],
      });
    } else if (bk && BUILD_MAXHP[bk.kind] != null) {
      hpTxt = t('sel.hp', {
        cur: Math.round(bk.hpFrac * BUILD_MAXHP[bk.kind]),
        max: BUILD_MAXHP[bk.kind],
      });
    }
    if (hpTxt) {
      selInfo.textContent = selInfo.textContent
        ? `${hpTxt} · ${selInfo.textContent}` : hpTxt;
    }
  }
  // Castle P3b: a garrison host's info line carries its garrison
  // count — and, for the armed shelters, the live arrows per
  // volley (the sim's own stored counts, never recomputed here).
  if ((context === 'tc' || context === 'production' || context === 'building')
      && selectedBuilding) {
    const isTc = selectedBuilding.type === 'tc';
    const gN = isTc ? sim.tc_garrison_count(selectedBuilding.id)
      : (bk ? sim.building_garrison_count(bk.id) : 0);
    if (gN > 0) {
      const cap = isTc ? 15 : ({ 10: 5, 25: 5, 26: 5, 15: 20, 23: 5 }[bk.kind] ?? 10);
      let line = t('sel.garrisonLine', { n: gN, cap });
      const arrows = isTc ? sim.tc_garrison_arrows(selectedBuilding.id)
        : (bk && (bk.kind === 10 || bk.kind === 25 || bk.kind === 26 || bk.kind === 15 || bk.kind === 23))
          ? sim.building_garrison_arrows(bk.id) : 0;
      if (arrows > 0) line += ' · ' + t('sel.garrisonArrows', { n: arrows });
      selInfo.textContent = selInfo.textContent ? `${selInfo.textContent} · ${line}` : line;
    }
  }
  // Castle P5d: a Monastery's info line carries its garrisoned
  // relic count (MNK-09) — the ECO-16 trickle's source, read
  // from the sim like every other count in this panel.
  if (context === 'building' && bk && bk.kind === 20
      && typeof sim.monastery_relic_count === 'function') {
    const rN = sim.monastery_relic_count(bk.id);
    if (rN > 0) {
      const line = t('sel.relicLine', { n: rN });
      selInfo.textContent = selInfo.textContent ? `${selInfo.textContent} · ${line}` : line;
    }
  }
  // INF-05: append the attack/armor stats to the single-selection
  // info line (computed above, through the sim's own getters, so
  // the panel can never disagree with combat).
  if (selStats && selStats.length >= 3) {
    const s = selStats[0] >= 0
      ? t('sel.statsAtk', { atk: selStats[0], melee: selStats[1], pierce: selStats[2] })
      : t('sel.statsNoAtk', { melee: selStats[1], pierce: selStats[2] });
    selInfo.textContent = selInfo.textContent ? `${selInfo.textContent} · ${s}` : s;
  }
}

// Transient toast (placement rejections, training blocks).
function updateToast() {
  if (flashText && performance.now() < flashUntil) {
    toast.textContent = flashText;
    toast.style.display = 'block';
  } else {
    toast.style.display = 'none';
  }
}

// --- Frame ------------------------------------------------------------------
/// The rally flag (SEL-13): a dashed gold line from the building
/// to its rally point, a small flag planted there, and a gold ring
/// when the point snapped to a resource node. Extracted (M8) so
/// the per-seat Town Center rally draws the identical flag.
function drawRallyFlag(from, rx, ry, nodeId) {
  const [fx, fy] = worldToScreen(from[0], from[1]);
  const [tx, ty] = worldToScreen(rx, ry);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 207, 77, 0.75)';
  ctx.fillStyle = '#ffcf4d';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(fx, fy);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.setLineDash([]);
  // The flag: a pole and a triangular pennant at the point.
  const pole = 2.4 * camS;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx, ty - pole);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tx, ty - pole);
  ctx.lineTo(tx + 1.1 * camS, ty - pole + 0.38 * camS);
  ctx.lineTo(tx, ty - pole + 0.76 * camS);
  ctx.closePath();
  ctx.fill();
  if (nodeId >= 0) {
    ctx.beginPath();
    ctx.arc(tx, ty, 0.9 * camS, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// --- Occluded-unit outlines (INF-12) ---------------------------------
// The canvas half of play/occlusion.js: while the painter's pass
// runs, every drawImage call an item makes is recorded (image,
// source rect, dest rect, transform). After the pass, a unit
// whose alpha-tight rect is materially covered by items drawn
// in front of it (buildings, the Town Center, trees) gets its
// outline — its own sprite alpha, flattened to its owner's
// colour and reduced to its border — painted over the
// occluders, clipped to the occluders' own alpha, so exactly
// the hidden part's outline shows through, as in DE. The
// decision (geometry + the fog fairness gate) is occlusion.js's;
// nothing here touches the sim.
//
// Bot-loop fix2 (2026-11-02): three building kinds have no art
// at all (BUILDING_ART_KEY has no 16 University / 17 Siege
// Workshop / 20 Monastery), so their vector fallback is not a
// first-frames transient — it is their permanent draw, and it
// records no image calls in EVERY frame. Such buildings never
// became occluders: no unit behind a Monastery could ever get
// a silhouette, which is why a freshly trained Monk stayed
// invisible even after the unit-side fix (f217c5e) made the
// Monk himself recordable. Placed buildings therefore carry
// synthesized occluder geometry (buildingOccGeo: the vector
// box's own silhouette polygon + its bounding rect), used by
// the pass only when the item recorded no calls — art-drawn
// buildings keep their exact alpha path untouched.
//
// The recorder is deliberately dumb: it patches ctx.drawImage
// only for the duration of the sorted pass and normalizes every
// call to the 9-argument form. Items opt in via `occ` on their
// draw entry ({role:'unit', owner, fogVisible} or
// {role:'occluder'}); unrecorded items simply never outline and
// never occlude. Vector-fallback draws (art not yet loaded)
// record no image calls, so they neither outline nor occlude
// for those frames — the loading gate settles the art before a
// match starts, so this is a first-frames transient only.
// Known approximation: drawArtImage's construction clip (a
// rising building reveals its bottom `frac`) is not replayed
// into the occluder mask, so a unit behind a building under
// construction can outline over the not-yet-raised part.

function normalizeDrawImageCall(im, args) {
  const iw = im.naturalWidth || im.width || 0;
  const ih = im.naturalHeight || im.height || 0;
  if (!iw || !ih) return null;
  if (args.length === 2) {
    return { im, sx: 0, sy: 0, sw: iw, sh: ih, dx: args[0], dy: args[1], dw: iw, dh: ih };
  }
  if (args.length === 4) {
    return { im, sx: 0, sy: 0, sw: iw, sh: ih, dx: args[0], dy: args[1], dw: args[2], dh: args[3] };
  }
  if (args.length === 8) {
    return {
      im, sx: args[0], sy: args[1], sw: args[2], sh: args[3],
      dx: args[4], dy: args[5], dw: args[6], dh: args[7],
    };
  }
  return null;
}

// Run the sorted draw entries, recording each opted-in item's
// drawImage calls. Returns [{occ, depth, calls}].
function recordFrameSprites(draws) {
  const items = [];
  let current = null;
  const orig = ctx.drawImage;
  ctx.drawImage = function (im, ...rest) {
    if (current) {
      const call = normalizeDrawImageCall(im, rest);
      if (call) {
        const t = ctx.getTransform();
        call.m = [t.a, t.b, t.c, t.d, t.e, t.f];
        current.calls.push(call);
      }
    }
    return orig.call(ctx, im, ...rest);
  };
  try {
    for (const d of draws) {
      current = d.occ ? { occ: d.occ, depth: d.key, calls: [] } : null;
      if (current) items.push(current);
      d.fn();
    }
  } finally {
    ctx.drawImage = orig;
    current = null;
  }
  return items;
}

// Alpha-tight bounding box of a call's source region, in source
// pixels (cached per image + region; a scan happens once per
// unique sprite cell). Null when the scan is unavailable — the
// caller then falls back to the full source rect.
const occAlphaBoxCache = new WeakMap();
function alphaBoxOf(call) {
  let per = occAlphaBoxCache.get(call.im);
  if (!per) {
    per = new Map();
    occAlphaBoxCache.set(call.im, per);
  }
  const key = `${call.sx},${call.sy},${call.sw},${call.sh}`;
  if (per.has(key)) return per.get(key);
  let box = null;
  try {
    const w = Math.max(1, Math.round(call.sw));
    const h = Math.max(1, Math.round(call.sh));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(call.im, call.sx, call.sy, call.sw, call.sh, 0, 0, w, h);
    const data = g.getImageData(0, 0, w, h).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 >= 0) {
      box = { x: call.sx + x0, y: call.sy + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }
  } catch {
    box = null;
  }
  per.set(key, box);
  return box;
}

// A recorded call's device-pixel rect: its alpha-tight source
// box mapped into dest space, then through the recorded
// transform (bounding box of the four corners). Cached on the
// call object (calls are per-frame, so the cache dies with them).
function callRectOf(call) {
  if (call.rect) return call.rect;
  const ab = alphaBoxOf(call);
  const sx = ab ? ab.x : call.sx;
  const sy = ab ? ab.y : call.sy;
  const sw = ab ? ab.w : call.sw;
  const sh = ab ? ab.h : call.sh;
  const rx = call.sw ? call.dw / call.sw : 0;
  const ry = call.sh ? call.dh / call.sh : 0;
  const dx = call.dx + (sx - call.sx) * rx;
  const dy = call.dy + (sy - call.sy) * ry;
  const dw = sw * rx;
  const dh = sh * ry;
  const [a, b, c, d, e, f] = call.m;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [px, py] of [[dx, dy], [dx + dw, dy], [dx, dy + dh], [dx + dw, dy + dh]]) {
    const X = a * px + c * py + e;
    const Y = b * px + d * py + f;
    if (X < x0) x0 = X;
    if (X > x1) x1 = X;
    if (Y < y0) y0 = Y;
    if (Y > y1) y1 = Y;
  }
  call.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  return call.rect;
}

function unionRectOf(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x, y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

// The unit's sprite region flattened to a flat colour (its own
// alpha, the colour filled in) — cached per image + region +
// colour. This flattened silhouette is the raw material for
// DE's "player-colored outline": paintOccludedSilhouette keeps
// only its border (see OCC_OUTLINE_PX there), so what shows
// through the occluder is the unit's outline in its owner's
// colour, never the filled shape.
const occTintCache = new WeakMap();
function tintedSpriteOf(call, color) {
  let per = occTintCache.get(call.im);
  if (!per) {
    per = new Map();
    occTintCache.set(call.im, per);
  }
  const key = `${call.sx},${call.sy},${call.sw},${call.sh},${color}`;
  if (per.has(key)) return per.get(key);
  let cv = null;
  try {
    cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(call.sw));
    cv.height = Math.max(1, Math.round(call.sh));
    const g = cv.getContext('2d');
    g.drawImage(call.im, call.sx, call.sy, call.sw, call.sh, 0, 0, cv.width, cv.height);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, cv.width, cv.height);
  } catch {
    cv = null;
  }
  per.set(key, cv);
  return cv;
}

// The outline colour for an owner tag, mirroring drawSheep's
// band logic (own = blue, foe = red); Gaia gets DE's Gaia
// colour (white) — the wiki notes animals' colour shows
// through their outline too (INF-12).
const GAIA_OUTLINE_COLOR = '#dfe6ea';
function outlineColorFor(owner) {
  if (owner === 1) return GAIA_OUTLINE_COLOR;
  return owner === foeOwner() ? ENEMY_COLOR : OWN_COLOR;
}

const occMaskCv = document.createElement('canvas');
const occSilCv = document.createElement('canvas');
const occErodeCv = document.createElement('canvas');

// Outline-only (client batch, 2026-11-16 — Claudio's standing
// DE-fidelity rule): DE shows an occluded unit's OUTLINE in the
// owner's colour, not the filled silhouette this pass used to
// paint. The outline is what remains of the clipped silhouette
// after its eroded interior is cut away; the erosion keeps only
// pixels whose 8 neighbours at this distance (device px) are
// also inside the silhouette, so the surviving band is about
// this thick. A shape thinner than the erosion keeps its full
// silhouette — at that size the outline IS the shape.
const OCC_OUTLINE_PX = 2;
const OCC_ERODE_OFFSETS = [
  [OCC_OUTLINE_PX, 0], [-OCC_OUTLINE_PX, 0],
  [0, OCC_OUTLINE_PX], [0, -OCC_OUTLINE_PX],
  [OCC_OUTLINE_PX, OCC_OUTLINE_PX], [OCC_OUTLINE_PX, -OCC_OUTLINE_PX],
  [-OCC_OUTLINE_PX, OCC_OUTLINE_PX], [-OCC_OUTLINE_PX, -OCC_OUTLINE_PX],
];

// Synthesized occluder geometry for a placed building: the
// screen-space silhouette of the generic building box (the
// shape drawNewBuilding's vector fallback paints — footprint
// diamond raised by the box height), as a polygon in draw
// order plus its bounding rect. Corners go through
// worldToScreen exactly like the building's own draw, and the
// height mirrors the fallback's ((size 3 ? 3.2 : 2.1) units,
// scaled by construction progress while the building rises).
function buildingOccGeo(b) {
  const half = (b.size * CS) / 2;
  const t = worldToScreen(b.x - half, b.y - half);
  const r = worldToScreen(b.x + half, b.y - half);
  const bt = worldToScreen(b.x + half, b.y + half);
  const l = worldToScreen(b.x - half, b.y + half);
  const hgt = (b.size === 3 ? 3.2 : 2.1)
    * (b.complete ? 1 : b.progress) * camS;
  const up = (p) => [p[0], p[1] - hgt];
  const poly = [up(t), up(r), r, bt, l, up(l)];
  let minX = Infinity, minY = Infinity;
  let maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of poly) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return {
    rect: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    poly,
  };
}

// Synthesized occluder geometry for the Town Center — the
// buildingOccGeo mirror for the one occluder that is an ENTITY,
// not a placed building (bot-loop occorder fix, 2026-11-18).
// Without it, a Town Center drawn by its vector fallback (the
// art chain's last resort — no drawImage calls recorded) is a
// call-less occluder: drawOccludedOutlines skips it outright,
// so nothing behind the TC can be outlined or outline-picked —
// the hidden-attacker case itself, the very scene INF-12 exists
// for. The polygon mirrors drawTC's vector shape: the footprint
// diamond raised by the 2.2-unit wall height. Used only when
// the TC recorded no draw calls (occ.rect / occ.poly are the
// pass's no-calls fallback, exactly as for placed buildings).
function tcOccGeo(wx, wy) {
  const a = tcHalf();
  const t = worldToScreen(wx - a, wy - a);
  const r = worldToScreen(wx + a, wy - a);
  const bt = worldToScreen(wx + a, wy + a);
  const l = worldToScreen(wx - a, wy + a);
  const hgt = 2.2 * camS;
  const up = (p) => [p[0], p[1] - hgt];
  const poly = [up(t), up(r), r, bt, l, up(l)];
  let minX = Infinity, minY = Infinity;
  let maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of poly) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return {
    rect: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    poly,
  };
}

// Paint one unit's OUTLINE over its occluders: the unit's own
// tinted alpha, clipped to the union of the covering occluders'
// alpha (their recorded images replayed into a mask the size of
// the unit's rect), then reduced to its border — the filled
// silhouette minus its eroded interior — so only the outline
// shows through, as in DE. LOW quality keeps the aid but clips
// to the occluders' rects instead of their pixel alpha —
// cheaper, and per the governor's doctrine information is never
// shed, only cosmetic fidelity is.
function paintOccludedSilhouette(unitEntry, cover, color) {
  const r = unitEntry.rect;
  const bx = Math.floor(r.x);
  const by = Math.floor(r.y);
  const bw = Math.max(1, Math.ceil(r.x + r.w) - bx);
  const bh = Math.max(1, Math.ceil(r.y + r.h) - by);
  occMaskCv.width = bw;
  occMaskCv.height = bh;
  const mg = occMaskCv.getContext('2d');
  if (governor.level === 'low') {
    mg.fillStyle = '#ffffff';
    for (const o of cover) {
      const ir = intersectionRect(r, o.rect);
      if (ir) mg.fillRect(ir.x - bx, ir.y - by, ir.w, ir.h);
    }
  } else {
    for (const o of cover) {
      for (const call of o.it.calls) {
        mg.setTransform(call.m[0], call.m[1], call.m[2], call.m[3],
          call.m[4] - bx, call.m[5] - by);
        mg.drawImage(call.im, call.sx, call.sy, call.sw, call.sh,
          call.dx, call.dy, call.dw, call.dh);
      }
      // Bot-loop fix2 (2026-11-02): a call-less occluder (a
      // building drawn by the vector fallback — the Monastery,
      // University and Siege Workshop have no building art, so
      // they record no drawImage calls) contributes its
      // synthesized silhouette polygon to the mask instead;
      // without it the mask stays empty and no silhouette can
      // ever show through such a building.
      if (!o.it.calls.length && o.it.occ.poly) {
        mg.setTransform(1, 0, 0, 1, 0, 0);
        mg.fillStyle = '#ffffff';
        mg.beginPath();
        o.it.occ.poly.forEach(([px, py], idx) => {
          if (idx === 0) mg.moveTo(px - bx, py - by);
          else mg.lineTo(px - bx, py - by);
        });
        mg.closePath();
        mg.fill();
      }
    }
    mg.setTransform(1, 0, 0, 1, 0, 0);
  }
  occSilCv.width = bw;
  occSilCv.height = bh;
  const sg = occSilCv.getContext('2d');
  for (const call of unitEntry.it.calls) {
    const tinted = tintedSpriteOf(call, color);
    if (!tinted) continue;
    sg.setTransform(call.m[0], call.m[1], call.m[2], call.m[3],
      call.m[4] - bx, call.m[5] - by);
    sg.drawImage(tinted, 0, 0, call.sw, call.sh,
      call.dx, call.dy, call.dw, call.dh);
  }
  sg.setTransform(1, 0, 0, 1, 0, 0);
  sg.globalCompositeOperation = 'destination-in';
  sg.drawImage(occMaskCv, 0, 0);
  sg.globalCompositeOperation = 'source-over';
  // Outline-only: cut the eroded interior out of the clipped
  // silhouette, leaving its border band. The erosion replays
  // the silhouette into a scratch canvas and keeps, via
  // destination-in at each neighbour offset, only the pixels
  // that are inside from every side.
  occErodeCv.width = bw;
  occErodeCv.height = bh;
  const eg = occErodeCv.getContext('2d');
  eg.drawImage(occSilCv, 0, 0);
  eg.globalCompositeOperation = 'destination-in';
  for (const [dx, dy] of OCC_ERODE_OFFSETS) {
    eg.drawImage(occSilCv, dx, dy);
  }
  eg.globalCompositeOperation = 'source-over';
  sg.globalCompositeOperation = 'destination-out';
  sg.drawImage(occErodeCv, 0, 0);
  sg.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(occSilCv, bx, by);
  ctx.restore();
}

// The last frame's occluded-unit records, kept for the pick
// functions (FIX #2, bot-loop): {id, rect, cover, depth} per
// unit whose outline was painted — rect is the unit's
// alpha-tight screen rect, cover the occluder rects that hid
// it (the outline shows exactly on rect ∩ cover). Rebuilt by
// every drawOccludedOutlines pass; empty between matches.
let lastOccludedOutlines = [];

// The occlusion pass itself: group the recorded items into
// units and occluders (with their alpha-tight rects), ask
// occlusion.js who is hidden, and paint those units' outlines.
function drawOccludedOutlines(items) {
  lastOccludedOutlines = [];
  const units = [];
  const occluders = [];
  for (const it of items) {
    let rect = null;
    for (const call of it.calls) {
      const cr = callRectOf(call);
      rect = rect ? unionRectOf(rect, cr) : { ...cr };
    }
    // Bot-loop fix2 (2026-11-02): an item with no recorded calls
    // can still take part when its draw entry carries
    // synthesized geometry (occ.rect — placed buildings compute
    // it in buildingOccGeo, because the vector-fallback kinds
    // record no drawImage calls and were previously invisible
    // to this pass as occluders).
    if (!rect && it.occ.rect) rect = { ...it.occ.rect };
    if (!rect) continue;
    const entry = { it, rect, depth: it.depth };
    if (it.occ.role === 'unit') units.push(entry);
    else occluders.push(entry);
  }
  if (!units.length || !occluders.length) return;
  for (const u of units) {
    const res = occlusionFor(
      { rect: u.rect, depth: u.depth, fogVisible: u.it.occ.fogVisible },
      occluders);
    if (!res.occluded) continue;
    paintOccludedSilhouette(u, res.cover, outlineColorFor(u.it.occ.owner));
    // FIX #2: keep the record for the pick functions — a click
    // on the painted outline must name this unit (see
    // occludedUnitAt). Units whose draw entry carries no
    // entity id (the ground relic) take no part in picking.
    if (u.it.occ.id != null) {
      lastOccludedOutlines.push({
        id: u.it.occ.id,
        rect: u.rect,
        cover: res.cover.map((o) => o.rect),
        depth: u.depth,
      });
    }
  }
}

function draw() {
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(0, 0, W, H);

  poseStamp++; // one pose computation per entity per draw pass

  // M7: fog and obstacles change as the match runs (sight moves,
  // trees fall) — refresh both flat layers every frame, like every
  // other sim read here. Terrain and heights are static per match
  // (refreshWorldLayers).
  FOG = myFog();
  OBST = sim.obstacles();

  // Ground (M7): the generated terrain as diamond tiles — land in
  // the two alternating greens, lightened per elevation level,
  // with a darker step skirt under each raised cell; water in two
  // blues; sand on shorelines. Unexplored cells are the black
  // shroud (VIS-01) — nothing about them is drawn at all.
  const hw = CS * camS;
  const hh = hw / 2;
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const fi = gy * GW + gx;
      const wx = -HALF + (gx + 0.5) * CS;
      const wy = -HALF + (gy + 0.5) * CS;
      const [cx, cy] = worldToScreen(wx, wy);
      if (cx < -hw || cx > W + hw || cy < -hh || cy > H + hh) continue;
      if (FOG[fi] === 0) {
        diamond(cx, cy, hw, hh, '#05070a');
        continue;
      }
      const hgt = HEIGHTS[fi];
      let base;
      if (TERRAIN[fi] === 1) base = (gx + gy) % 2 ? '#2a639c' : '#2e6da8';
      // Water W1 (MAP-08): shallows (tag 2) render as lighter
      // water — the amphibious rim a player can wade and a Dock
      // can straddle; presentation only, no sim consequence.
      else if (TERRAIN[fi] === 2) base = (gx + gy) % 2 ? '#63a4cf' : '#6dadd8';
      // MAP03-B ground colours (presentation only, our own
      // palette): dirt, sand, snow, ice, navigable ice, beach
      // (the shoreline sand, now a real terrain), mangrove
      // shallows (green water).
      else if (TERRAIN[fi] === 3) base = (gx + gy) % 2 ? '#8a6b48' : '#93744e';
      else if (TERRAIN[fi] === 4) base = (gx + gy) % 2 ? '#c2a878' : '#cbb183';
      else if (TERRAIN[fi] === 5) base = (gx + gy) % 2 ? '#e8edf2' : '#dfe7ee';
      else if (TERRAIN[fi] === 6) base = (gx + gy) % 2 ? '#a8c8dc' : '#b4d2e4';
      else if (TERRAIN[fi] === 7) base = (gx + gy) % 2 ? '#8fbcd8' : '#9ac6de';
      else if (TERRAIN[fi] === 8) base = (gx + gy) % 2 ? '#b8a06a' : '#bfa971';
      else if (TERRAIN[fi] === 9) base = (gx + gy) % 2 ? '#5e8f74' : '#67a07e';
      else if (SHORE.has(fi)) base = '#b8a06a';
      else base = (gx + gy) % 2 ? '#3f7a37' : '#457f3b';
      // MAP-05 relief (front 10, presentation only): a directional
      // hillshade term. The light sits at screen upper-left, which
      // in grid axes is the -x side (screen NW) with a -y lean, so
      // ground whose downhill faces that way reads lit and ground
      // facing +x (screen SE) reads shaded:
      //   relief ∝ 2*(hE - hW) + (hS - hN)
      // (west flank of a hill: hE > hW -> lit; east flank: shaded).
      // Zero wherever the four neighbours share the cell's level,
      // so flat ground renders exactly as before; slopes and hill
      // edges gain the lit/shadow sides that make elevation read
      // as relief instead of flat contour steps (live observation,
      // bot-loop run #480). Sim, heights and ELEV_LIFT untouched.
      // Legibility pass (bot-loop run #484, on the reliefprobe
      // measurement, handoff reliefprobe-build.md): at the old
      // 0.08 coefficient the modal slope rendered +3 on the green
      // channel — BELOW the ground checker's own +5 delta — so the
      // relief was arithmetically invisible live (#482/#483). The
      // coefficient is now 0.24 with a ±0.30 clamp: the modal slope
      // reads ~+9 and a canonical 1-level slope ~+15 on green,
      // 2–3x the checker noise, while flat ground still takes
      // exactly 0 and renders as before.
      const hE = gx + 1 < GW ? HEIGHTS[fi + 1] : hgt;
      const hW = gx > 0 ? HEIGHTS[fi - 1] : hgt;
      const hS = gy + 1 < GH ? HEIGHTS[fi + GW] : hgt;
      const hN = gy > 0 ? HEIGHTS[fi - GW] : hgt;
      const relief = Math.max(-0.30, Math.min(0.30,
        0.24 * (2 * (hE - hW) + (hS - hN)) / 3));
      // Ground detail (presentation only): deterministic per-cell
      // tone variation — a fine grain keyed on the cell plus a
      // broad patch term keyed on the 4x4 block, so flat ground
      // gains texture at play zoom and soft tonal patches when
      // zoomed out. Flows through the same shade() calls as the
      // relief, so fog dimming (applied later) treats detail and
      // base identically.
      // G1 texture widening (bot-loop run #1130): the original
      // ±0.085 bound read as a flat two-tone checker in every live
      // session #1126–#1129 — the grain was smaller than the
      // checker's own step, so the checker stayed the dominant
      // signal. The bound is now ±0.15 (fine ±0.10 + patch ±0.05),
      // still under the relief term's ±0.30, so terrain-type
      // colours and the hillshade stay legible while the per-cell
      // grain finally out-reads the checker alternation.
      const gtone = (groundHash(gx, gy, 5) - 0.5) * 0.20
        + (groundHash(gx >> 2, gy >> 2, 9) - 0.5) * 0.10;
      if (hgt > 0) {
        // The step: the level below shows as two faces. The SE
        // face (screen lower-right) sits opposite the light and
        // shades deeper than the SW face — the asymmetry is what
        // makes a step read as a face rather than a contour line.
        // Each face is drawn ONLY where the neighbour across its
        // edge is strictly lower, with depth proportional to the
        // drop: reliefprobe's raster replication measured 0.0%
        // pixel survival for faces whose front neighbour is at
        // the same level (they are overpainted by that neighbour's
        // top), and a fixed 1-level face understated every drop
        // of 2+ levels. SW edge borders cell (gx, gy+1) = hS;
        // SE edge borders cell (gx+1, gy) = hE.
        const liftPx = ELEV_LIFT * camS;
        if (hS < hgt) poly([[cx - hw, cy], [cx, cy + hh], [cx, cy + hh + (hgt - hS) * liftPx], [cx - hw, cy + (hgt - hS) * liftPx]], shade(base, -0.20));
        if (hE < hgt) poly([[cx, cy + hh], [cx + hw, cy], [cx + hw, cy + liftPx * (hgt - hE)], [cx, cy + hh + liftPx * (hgt - hE)]], shade(base, -0.38));
        // MAP-07: a cliff face — a neighbor CLIFF_STEP (3) or
        // more levels lower — stacks a darker tread per level
        // down toward the low ground, so the sheer drop reads
        // as a rock face instead of a floating step. Gentle
        // steps (≤ 2) draw exactly as before.
        const lowN = Math.min(hgt, hE, hW, hS, hN);
        for (let k = 2; k <= hgt - lowN - 1; k++) {
          diamond(cx, cy + k * ELEV_LIFT * camS, hw, hh, shade(base, -0.25 - 0.08 * (k - 1)));
        }
        diamond(cx, cy, hw, hh, shade(base, hgt * 0.09 + relief + gtone));
        // G1 relief rim + cliff strata (presentation only, gated
        // by Q.groundDetail so LOW sheds it): a pale rim along the
        // upper edges of a raised cell where the ground across the
        // edge is lower makes the elevation step read at a glance,
        // and horizontal strata lines across a 2+ level S/E face
        // make a cliff read as rock instead of a smooth skirt.
        if (Q.groundDetail) {
          ctx.lineWidth = Math.max(1, camS * 0.4);
          ctx.strokeStyle = 'rgba(255,246,214,0.38)';
          if (hW < hgt || hN < hgt) { ctx.beginPath(); ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy - hh); ctx.stroke(); }
          if (hN < hgt || hE < hgt) { ctx.beginPath(); ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + hw, cy); ctx.stroke(); }
          const dropSE = hgt - Math.min(hS, hE);
          if (dropSE >= 2) {
            ctx.strokeStyle = 'rgba(20,14,8,0.30)';
            for (let sIdx = 1; sIdx <= dropSE - 1; sIdx++) {
              const fy = cy + hh + (sIdx / dropSE) * dropSE * liftPx * 0.82;
              ctx.beginPath(); ctx.moveTo(cx - hw * 0.55, fy - hh * 0.55); ctx.lineTo(cx + hw * 0.55, fy + hh * 0.55); ctx.stroke();
            }
          }
        }
      } else {
        diamond(cx, cy, hw, hh, shade(base, relief + gtone));
      }
    }
  }
  // Ground grid strokes: a second full-grid stroke pass — pure
  // cosmetics, the first thing LOW drops after shadows. Only
  // currently-visible ground is stroked (fog is information; the
  // stroke grid is not).
  if (Q.groundStrokes) {
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    ctx.lineWidth = 1;
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        if (FOG[gy * GW + gx] !== 2) continue;
        const [cx, cy] = worldToScreen(-HALF + (gx + 0.5) * CS, -HALF + (gy + 0.5) * CS);
        if (cx < -hw || cx > W + hw || cy < -hh || cy > H + hh) continue;
        ctx.beginPath();
        ctx.moveTo(cx, cy - hh);
        ctx.lineTo(cx + hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx - hw, cy);
        ctx.closePath();
        ctx.stroke();
      }
    }
  }
  // Ground detail speckle pass (presentation only): tiny grass
  // marks inside currently-visible land/dirt cells, placed
  // deterministically from groundHash so they never shimmer
  // between frames. Gated by Q.groundDetail (LOW sheds it, like
  // the grid strokes) and by on-screen cell size — below ~12 px
  // half-width the marks would alias into noise, and the per-cell
  // tone variation above still carries the texture there. Only
  // fog==2 cells: explored-but-unseen ground keeps its flat dim
  // read, so the pass leaks no information.
  if (Q.groundDetail && hw >= 12) {
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const fi = gy * GW + gx;
        if (FOG[fi] !== 2) continue;
        const tag = TERRAIN[fi];
        const isShore = SHORE.has(fi);
        if (tag !== 0 && tag !== 3 && tag !== 4 && tag !== 5 && tag !== 6 && tag !== 7 && tag !== 8 && tag !== 9 && !isShore) continue;
        const [cx, cy] = worldToScreen(-HALF + (gx + 0.5) * CS, -HALF + (gy + 0.5) * CS);
        if (cx < -hw || cx > W + hw || cy < -hh || cy > H + hh) continue;
        if (tag === 6 || tag === 7) {
          // Ice / navigable ice (G1): crack lines + a glint, so ice
          // reads as a frozen surface, not flat pale blue. Navigable
          // ice (7) gets a darker vein so the two stay distinct.
          ctx.lineWidth = 1;
          ctx.strokeStyle = tag === 6 ? 'rgba(255,255,255,0.45)' : 'rgba(38,84,124,0.35)';
          for (let s = 0; s < 2; s++) {
            const ax = cx + (groundHash(gx, gy, 113 + s * 7) - 0.5) * hw * 1.1;
            const ay = cy + (groundHash(gx, gy, 127 + s * 7) - 0.5) * hh * 1.1;
            const len = hw * (0.18 + groundHash(gx, gy, 131 + s * 7) * 0.16);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + len, ay + len * 0.28); ctx.lineTo(ax + len * 1.5, ay - len * 0.12); ctx.stroke();
          }
          const qx = cx + (groundHash(gx, gy, 137) - 0.5) * hw * 1.2;
          const qy = cy + (groundHash(gx, gy, 139) - 0.5) * hh * 1.2;
          // G1-special softening (run #1132): the glint was a tiny
          // hard fillRect — the same rectangular read g1soft fixed
          // on grass. Now a soft ellipse (halo + core), legible at
          // play zoom without a hard edge.
          ctx.fillStyle = 'rgba(255,255,255,0.22)';
          ctx.beginPath(); ctx.ellipse(qx, qy, Math.max(2, hw * 0.16), Math.max(1.5, hh * 0.14), 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.50)';
          ctx.beginPath(); ctx.ellipse(qx, qy, Math.max(1.5, hw * 0.09), Math.max(1, hh * 0.08), 0, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        if (tag === 9) {
          // Mangrove shallows (G1): dark root specks + light leaf
          // glints over the green water, so the swamp reads dense.
          // G1-special softening (run #1132): root specks and the
          // leaf glint become soft ellipses (halo + core) at the
          // g1soft legibility floor, not tiny hard rectangles.
          for (let s = 0; s < 3; s++) {
            const px = cx + (groundHash(gx, gy, 149 + s * 7) - 0.5) * hw * 1.2;
            const py = cy + (groundHash(gx, gy, 151 + s * 7) - 0.5) * hh * 1.2;
            ctx.fillStyle = 'rgba(22,48,32,0.14)';
            ctx.beginPath(); ctx.ellipse(px, py, Math.max(2, hw * 0.17), Math.max(1.5, hh * 0.15), 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(22,48,32,0.30)';
            ctx.beginPath(); ctx.ellipse(px, py, Math.max(1.5, hw * 0.10), Math.max(1, hh * 0.09), 0, 0, Math.PI * 2); ctx.fill();
          }
          const px = cx + (groundHash(gx, gy, 157) - 0.5) * hw * 1.1;
          const py = cy + (groundHash(gx, gy, 163) - 0.5) * hh * 1.1;
          ctx.fillStyle = 'rgba(196,232,178,0.28)';
          ctx.beginPath(); ctx.ellipse(px, py, Math.max(1.5, hw * 0.09), Math.max(1, hh * 0.08), 0, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        if (tag === 5) {
          // Snow: soft drifts — one shadow-blue patch and one
          // white glint per cell.
          const px = cx + (groundHash(gx, gy, 91) - 0.5) * hw * 1.1;
          const py = cy + (groundHash(gx, gy, 97) - 0.5) * hh * 1.1;
          // G1-special softening (run #1132): drift and glint as
          // soft ellipses (halo + core), not hard rectangles.
          ctx.fillStyle = 'rgba(165,185,205,0.10)';
          ctx.beginPath(); ctx.ellipse(px, py, Math.max(2.5, hw * 0.26), Math.max(1.5, hh * 0.22), 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(165,185,205,0.20)';
          ctx.beginPath(); ctx.ellipse(px, py, Math.max(2, hw * 0.16), Math.max(1, hh * 0.13), 0, 0, Math.PI * 2); ctx.fill();
          const qx = cx + (groundHash(gx, gy, 101) - 0.5) * hw * 1.2;
          const qy = cy + (groundHash(gx, gy, 103) - 0.5) * hh * 1.2;
          ctx.fillStyle = 'rgba(255,255,255,0.40)';
          ctx.beginPath(); ctx.ellipse(qx, qy, Math.max(1.5, hw * 0.09), Math.max(1, hh * 0.08), 0, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        if (tag === 4 || tag === 8) {
          // Sand / beach: wind-ripple dots, darker than the base.
          // G1-special softening (run #1132): ripple dots as soft
          // ellipses (halo + core), not hard rectangles.
          for (let s = 0; s < 2; s++) {
            const px = cx + (groundHash(gx, gy, 107 + s * 7) - 0.5) * hw * 1.2;
            const py = cy + (groundHash(gx, gy, 109 + s * 7) - 0.5) * hh * 1.2;
            ctx.fillStyle = 'rgba(122,96,50,0.10)';
            ctx.beginPath(); ctx.ellipse(px, py, Math.max(2, hw * 0.20), Math.max(1.5, hh * 0.16), 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(122,96,50,0.20)';
            ctx.beginPath(); ctx.ellipse(px, py, Math.max(1.5, hw * 0.12), Math.max(1, hh * 0.09), 0, 0, Math.PI * 2); ctx.fill();
          }
          continue;
        }
        if (isShore && tag !== 3) {
          // Shoreline: wet-sand specks instead of grass, so the
          // water's edge reads as a beach rim, not a hard line.
          // G1-special softening (run #1132): wet-sand specks as
          // soft ellipses, not hard rectangles.
          for (let s = 0; s < 2; s++) {
            const px = cx + (groundHash(gx, gy, 81 + s * 7) - 0.5) * hw * 1.2;
            const py = cy + (groundHash(gx, gy, 87 + s * 7) - 0.5) * hh * 1.2;
            ctx.fillStyle = 'rgba(96,74,40,0.22)';
            ctx.beginPath(); ctx.ellipse(px, py, Math.max(1.5, hw * 0.10), Math.max(1, hh * 0.09), 0, 0, Math.PI * 2); ctx.fill();
          }
          continue;
        }
        // G1 intra-cell mottle (run #1130): three soft patches
        // inside the diamond — dark worn earth and pale dry grass
        // alternating by hash — so the tile interior itself is
        // textured, not just its average tone. Hash-placed, so
        // they never shimmer; same Q.groundDetail gate as the
        // whole speckle pass (LOW sheds them).
        // Legibility floor (run #1130 live proof): the first cut
        // (hw*0.20 patches at alpha 0.16/0.13) was NOT visible on
        // the confirmed-served build — delta ~10/channel reads as
        // nothing at play zoom. Patches are now hw*0.34 wide at
        // alpha 0.28/0.22, the same lesson as the G3 wisp floors.
        // Softening (run #1131): the #1130 rectangles read live as
        // hard-edged bands, not organic mottle. Each patch is now
        // two stacked ellipses — a wide low-alpha halo (hw*0.30
        // radius) under the full-alpha core (hw*0.19 radius) —
        // hash-rotated, so edges feather while the core keeps the
        // #1130 legibility floor.
        for (let s = 0; s < 3; s++) {
          const mx = cx + (groundHash(gx, gy, 223 + s * 7) - 0.5) * hw * 1.05;
          const my = cy + (groundHash(gx, gy, 229 + s * 7) - 0.5) * hh * 1.05;
          const rot = (groundHash(gx, gy, 241 + s * 7) - 0.5) * 0.9;
          ctx.fillStyle = s % 2 === 0
            ? (tag === 0 ? 'rgba(22,48,18,0.12)' : 'rgba(70,52,26,0.10)')
            : (tag === 0 ? 'rgba(208,234,164,0.10)' : 'rgba(238,222,168,0.09)');
          ctx.beginPath();
          ctx.ellipse(mx, my, Math.max(2, hw * 0.30), Math.max(1.5, hh * 0.27), rot, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = s % 2 === 0
            ? (tag === 0 ? 'rgba(22,48,18,0.28)' : 'rgba(70,52,26,0.24)')
            : (tag === 0 ? 'rgba(208,234,164,0.22)' : 'rgba(238,222,168,0.20)');
          ctx.beginPath();
          ctx.ellipse(mx, my, Math.max(1.5, hw * 0.19), Math.max(1, hh * 0.17), rot, 0, Math.PI * 2);
          ctx.fill();
        }
        const tuft = tag === 0 ? 'rgba(24,52,20,0.28)' : 'rgba(62,44,24,0.25)';
        const speck = tag === 0 ? 'rgba(214,236,170,0.20)' : 'rgba(240,220,170,0.20)';
        ctx.lineWidth = 1;
        // Grass tufts: three short blades from a hashed anchor
        // point inside the diamond — two per cell, a third when
        // zoomed in far enough for it to read as detail rather
        // than noise.
        const tuftCount = hw >= 26 ? 3 : 2;
        for (let s = 0; s < tuftCount; s++) {
          const ax = cx + (groundHash(gx, gy, 21 + s * 7) - 0.5) * hw * 1.1;
          const ay = cy + (groundHash(gx, gy, 29 + s * 7) - 0.5) * hh * 1.1;
          const bl = hh * (0.22 + groundHash(gx, gy, 33 + s * 7) * 0.18);
          ctx.strokeStyle = tuft;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - bl * 0.28, ay - bl);
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax, ay - bl * 1.15);
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax + bl * 0.28, ay - bl);
          ctx.stroke();
        }
        // One light speck (a dry patch / pebble glint).
        const px = cx + (groundHash(gx, gy, 47) - 0.5) * hw * 1.2;
        const py = cy + (groundHash(gx, gy, 53) - 0.5) * hh * 1.2;
        ctx.fillStyle = speck;
        ctx.fillRect(px, py, Math.max(1.5, hw * 0.07), Math.max(1, hh * 0.07));
        // Sparse wildflowers on plain grass (~10% of cells, one
        // dot each): the cheapest possible colour accent, and
        // because it is hash-placed it never moves between frames.
        if (tag === 0 && groundHash(gx, gy, 71) > 0.90) {
          const fx = cx + (groundHash(gx, gy, 73) - 0.5) * hw * 1.1;
          const fy = cy + (groundHash(gx, gy, 79) - 0.5) * hh * 1.1;
          ctx.fillStyle = groundHash(gx, gy, 83) > 0.5
            ? 'rgba(246,214,90,0.75)' : 'rgba(244,244,238,0.75)';
          ctx.fillRect(fx, fy, Math.max(1.4, hw * 0.05), Math.max(1.4, hh * 0.09));
        }
      }
    }
  }
  // Water shimmer pass (presentation only): a sparse field of
  // light dashes on visible open water and shallows that cycles
  // through four hash phases (~700 ms each), so the surface
  // twinkles gently instead of sitting as flat checker blues.
  // Same gate as the speckle pass; positions are hash-placed per
  // phase, the sim never sees any of it.
  if (Q.groundDetail && hw >= 10) {
    const wphase = Math.floor(Date.now() / 700) % 4;
    ctx.fillStyle = 'rgba(228,244,255,0.32)';
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const fi = gy * GW + gx;
        if (FOG[fi] !== 2) continue;
        const tag = TERRAIN[fi];
        if (tag !== 1 && tag !== 2) continue;
        // Shore foam (G2): shallows get an animated foam dash on the
        // same 4-phase clock — the water's edge breathes instead of
        // ending in a hard line.
        // G2 shore concentration (g2shore): foam belongs at the
        // land's edge, not scattered over open shallows. A water
        // cell touching coast land (tags 0/3/4/5/8) foams far more
        // often and carries a second, shorter dash; deep water
        // (tag 1) directly against land gains a sparse foam dash
        // of its own. Open-water shallows keep the original sparse
        // read. Presentation only, same Q.groundDetail gate.
        const shoreEdge = (gx > 0 && [0, 3, 4, 5, 8].includes(TERRAIN[fi - 1]))
          || (gx + 1 < GW && [0, 3, 4, 5, 8].includes(TERRAIN[fi + 1]))
          || (gy > 0 && [0, 3, 4, 5, 8].includes(TERRAIN[fi - GW]))
          || (gy + 1 < GH && [0, 3, 4, 5, 8].includes(TERRAIN[fi + GW]));
        const foamHit = tag === 2
          ? groundHash(gx, gy, 167 + wphase) > (shoreEdge ? 0.25 : 0.55)
          : (shoreEdge && groundHash(gx, gy, 167 + wphase) > 0.80);
        if (foamHit) {
          const [fcx, fcy] = worldToScreen(-HALF + (gx + 0.5) * CS, -HALF + (gy + 0.5) * CS);
          if (fcx >= -hw && fcx <= W + hw && fcy >= -hh && fcy <= H + hh) {
            ctx.fillStyle = tag === 2 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.40)';
            ctx.fillRect(fcx + (groundHash(gx, gy, 173) - 0.5) * hw, fcy + (groundHash(gx, gy, 179) - 0.5) * hh, Math.max(2, hw * 0.30), Math.max(1, hh * 0.07));
            if (tag === 2 && shoreEdge) {
              ctx.fillRect(fcx + (groundHash(gx, gy, 181) - 0.5) * hw, fcy + (groundHash(gx, gy, 191) - 0.5) * hh, Math.max(2, hw * 0.18), Math.max(1, hh * 0.06));
            }
            ctx.fillStyle = 'rgba(228,244,255,0.32)';
          }
        }
        if (groundHash(gx, gy, 61 + wphase) <= 0.88) continue;
        const [cx, cy] = worldToScreen(-HALF + (gx + 0.5) * CS, -HALF + (gy + 0.5) * CS);
        if (cx < -hw || cx > W + hw || cy < -hh || cy > H + hh) continue;
        const px = cx + (groundHash(gx, gy, 67) - 0.5) * hw * 1.1;
        const py = cy + (groundHash(gx, gy, 69) - 0.5) * hh * 1.1;
        ctx.fillRect(px, py, Math.max(2, hw * 0.24), Math.max(1, hh * 0.06));
      }
    }
  }

  const nodes = nodeList();
  const buildings = buildingList();
  // M7 (VIS-06): the buildings this frame may DRAW — ours always;
  // the enemy's live record while visible (refreshing the
  // last-known snapshot), the snapshot while merely explored, and
  // nothing while unexplored. A snapshot whose ground is visible
  // again with no building standing is dropped — re-seeing updates
  // memory, including to "razed".
  const renderBuildings = [];
  for (const b of buildings) {
    if (b.owner !== foeOwner()) {
      renderBuildings.push(b);
      continue;
    }
    const f = fogAtWorld(b.x, b.y);
    if (f === 2) {
      seenBuildings.set(b.id, { ...b });
      renderBuildings.push(b);
    } else if (f === 1) {
      const snap = seenBuildings.get(b.id);
      if (snap) renderBuildings.push(snap);
    }
  }
  for (const [id, snap] of seenBuildings) {
    if (fogAtWorld(snap.x, snap.y) === 2 && !buildings.some((b) => b.id === id)) {
      seenBuildings.delete(id);
    }
  }
  const st = entityState();
  const kinds = st.kinds;
  const pos = st.pos;
  const count = st.count;

  // The carry heuristic's deposit point is OUR Town Center (M5:
  // with two TCs on the map, the first owner-0 one — never the
  // enemy's, or our haulers would "deposit" by walking past it).
  let tcPos = null;
  for (let i = 0; i < count; i++) {
    if (kinds[i] === KIND_TC && st.owners[i] === localOwner) {
      tcPos = [pos[i * 2], pos[i * 2 + 1]];
      break;
    }
  }
  frameSt = st; // snapshot for the unit-animation inference (foeNearUnit)
  // G4 cavalry dust: feed every living cavalry unit's position;
  // the tracker spawns puffs only under ones actually moving.
  if (Q.groundDetail) {
    const liveCav = new Set();
    for (let i = 0; i < count; i++) {
      if (isCavalryKind(kinds[i]) && st.hp[i * 2] >= 1
        && !(st.garrisoned && st.garrisoned[i])) {
        liveCav.add(i);
        moveDust.feed(i, true, pos[i * 2], pos[i * 2 + 1], performance.now());
      }
    }
    moveDust.prune(liveCav);
  }
  updateCarry(nodes, tcPos, pos, kinds, st.hp);
  updateUnitAnimState(buildings, st);

  // Active paths as thin ground lines (our living units only — the
  // TC never moves, and Gaia's routes stay hidden). Cosmetic:
  // MEDIUM/HIGH only.
  if (Q.pathLines) {
    ctx.lineWidth = 1.5;
    for (let i = 0; i < count; i++) {
      if (!isOwnUnit(st, i)) continue;
      const path = sim.entity_path(i);
      if (path.length >= 4) {
        ctx.strokeStyle = COLORS[i % COLORS.length] + '88';
        ctx.beginPath();
        const [ex, ey] = worldToScreen(pos[i * 2], pos[i * 2 + 1]);
        ctx.moveTo(ex, ey);
        for (let k = 0; k < path.length; k += 2) {
          const [px, py] = worldToScreen(path[k], path[k + 1]);
          ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }
  }

  // Painter's algorithm: every sprite-like drawable sorted by wx + wy,
  // drawn back-to-front so nearer things overlap farther ones.
  const draws = [];
  // (M7: the old arena's stone blocks are gone — obstacles are now
  // terrain: water renders in the ground pass, trees as nodes.)
  for (const n of nodes) {
    // Fog (VIS-01/06): a node draws only on explored ground. A
    // depleted node still draws while its ground is not currently
    // visible (memory says it stands); once re-seen empty it
    // vanishes for good. Amount bars are live information — only
    // in visible cells.
    const f = fogAtWorld(n.x, n.y);
    if (f === 0) continue;
    if (n.amount <= 0 && f === 2) continue;
    const known = n.amount > 0 ? n.amount / NODE_MAX[n.kind] : 1;
    draws.push({
      key: n.x + n.y,
      // INF-12: trees are occluders (DE outlines units behind
      // trees too); other node kinds are ground-hugging.
      occ: n.kind === 0 ? { role: 'occluder' } : null,
      fn: () => {
        const [sx, sy] = worldToScreen(n.x, n.y);
        NODE_DRAW[n.kind](sx, sy, known, n.x, n.y);
        if (f === 2) amountBar(sx, sy, n.amount / NODE_MAX[n.kind]);
      },
    });
  }
  for (const b of renderBuildings) {
    if (b.kind === 1 && b.complete) continue; // drawn as a farm node
    if (b.kind === 24 && b.complete) continue; // drawn as a fish trap node (Water W2b)
    draws.push({ key: b.x + b.y + CS, occ: { role: 'occluder', ...buildingOccGeo(b) }, fn: () => drawBuilding(b, renderBuildings) });
  }
  // Tree depletion tracking (falling trees + stumps) — the same
  // per-frame bookkeeping pattern as rubble, over the node list.
  updateTreeTracking(nodes, performance.now());
  for (const f of fallingTrees) {
    draws.push({ key: f.x + f.y + 0.4, fn: () => drawFallingTree(f, performance.now()) });
  }
  for (const site of stumpSites) {
    const age = performance.now() - site.t0;
    const fadeStart = STUMP_FADE_MS - 5000;
    const alpha = age > fadeStart ? 1 - (age - fadeStart) / 5000 : 1;
    if (fogAtWorld(site.x, site.y) === 0) continue;
    draws.push({ key: site.x + site.y + 0.3, fn: () => drawStump(site, alpha) });
  }
  // Rubble decals (milestone §10.3): tracked from the live lists,
  // drawn at ground level under whatever now walks the site.
  updateRubble(buildings, st);
  for (let k = rubbleSites.length - 1; k >= 0; k--) {
    const site = rubbleSites[k];
    const age = performance.now() - site.t0;
    if (age > RUBBLE_FADE_MS) { rubbleSites.splice(k, 1); continue; }
    if (site.owner === foeOwner() && fogAtWorld(site.x, site.y) === 0) continue;
    const fadeStart = RUBBLE_FADE_MS - 5000;
    const alpha = age > fadeStart ? 1 - (age - fadeStart) / 5000 : 1;
    draws.push({ key: site.x + site.y + 0.5, fn: () => drawRubble(site, alpha) });
  }
  // Corpses: tracked from the same unit snapshot, drawn at
  // ground level with the rubble decals (animation pass
  // 2026-10-22). Expired sites are pruned even when the quality
  // flag is off; LOW sheds the drawing entirely (first cosmetic
  // out — quality.js).
  updateCorpses(st);
  for (let k = corpseSites.length - 1; k >= 0; k--) {
    const site = corpseSites[k];
    if (performance.now() - site.t0 > CORPSE_FADE_MS) {
      corpseSites.splice(k, 1);
      continue;
    }
    if (!Q.corpses) continue;
    if (site.owner === foeOwner() && fogAtWorld(site.x, site.y) === 0) continue;
    draws.push({ key: site.x + site.y + 0.5, fn: () => drawCorpse(site, performance.now()) });
  }
  // Unit draws dispatch by kind (M3); the dead are skipped (they
  // are tombstones in the sim, invisible here). A damaged unit gets
  // an HP bar above it.
  const UNIT_DRAW = [drawVillager, null, drawScout, drawMilitia, drawArcher,
    drawSheep, drawBoar, drawDeer, drawManAtArms, // 8: Man-at-Arms (M6)
    drawSpearman, drawSkirmisher, drawWolf, // 9/10: Feudal base units, 11: Wolf (AI-08)
    drawKnight, drawLightCavalry, drawCavalryArcher, // 12/13/14: Castle P2 cavalry
    drawPetard, // 15: Petard (Castle P3a)
    drawTradeCart, // 16: Trade Cart (Package D)
    drawBatteringRam, // 17: Battering Ram (Castle P4a)
    drawMangonel, // 18: Mangonel (Castle P4b)
    drawScorpion, // 19: Scorpion (Castle P4c)
    drawMonk, // 20: Monk (Castle P5a)
    drawRelic, // 21: Relic (Castle P5d)
    drawKing, // 22: King (Package C, VIC-06)
    drawFishingShip, // 23: Fishing Ship (Water W2, ECO-15)
    drawGalley, // 24: Galley (Water W3a, CLS-07)
    drawFireGalley, // 25: Fire Galley (Water W3a, CLS-07)
    drawDemolitionRaft, // 26: Demolition Raft (Water W3a, CLS-07)
    drawHulk, // 27: Hulk (Water W3a, CLS-07)
    drawWarGalley, // 28: War Galley (Water W3b, CLS-07)
    drawFireShip, // 29: Fire Ship (Water W3b, CLS-07)
    drawDemolitionShip, // 30: Demolition Ship (Water W3b, CLS-07)
    drawWarHulk, // 31: War Hulk (Water W3b, CLS-07)
    drawTransportShip, // 32: Transport Ship (Water W4, GAR-09)
    drawTradeCog, // 33: Trade Cog (Water W5, TRD-05)
    drawManAtArms]; // 34: Liu Bei, hero subject (CLS-06) — reuses the Man-at-Arms sprite; scenario/test spawns only, never in a normal match
  for (let i = 0; i < count; i++) {
    const wx = pos[i * 2];
    const wy = pos[i * 2 + 1];
    if (kinds[i] === KIND_TC) {
      // A razed TC's tombstone still reads KIND_TC (the sim never
      // removes dead entities) — the HP pair decides, as in
      // tcReservedCells: a dead TC draws nothing here; its rubble
      // site (updateRubble, ~20 s) is the only trace left.
      if (st.hp[i * 2] < 1) continue;
      // Sort by the TC's base/front edge so units in front overlap it.
      const owner = st.owners[i];
      // M7 (VIS-06): the enemy Town Center is a building for
      // knowledge — drawn once its ground is explored, but its HP
      // is live information, shown only while visible.
      const f = owner === localOwner ? 2 : fogAtWorld(wx, wy);
      if (f === 0) continue;
      const hp = st.hp[i * 2];
      const maxHp = st.hp[i * 2 + 1];
      draws.push({
        key: wx + wy + tcHalf(),
        // INF-12: the TC is an occluder like any building — the
        // enemy scout hiding behind it is the case that counts.
        // The synthesized geometry keeps it an occluder even
        // when its draw records no calls (vector fallback).
        occ: { role: 'occluder', ...tcOccGeo(wx, wy) },
        fn: () => {
          drawTC(wx, wy, owner);
          // G3-final (run #1114): the TC breathes the same
          // chimney wisp as the buildings — it is an entity,
          // not a sim.buildings() entry, so drawBuilding's pass
          // never reached it (run #1113 diagnosis). Anchored at
          // the roof height (sy - 8.6 * camS), gated like every
          // cosmetic pass. Threshold is 85%, not the buildings'
          // >99.9%: the enemy Scout's drain (D11) shaves the TC
          // from ~01:00 in nearly every match, so a full-HP gate
          // made the wisp practically never visible — proven live
          // in run #1114's first verification (65 s+ of zoomed
          // watching, NOT SEEN, while House/Barracks wisps showed
          // in the same frames). Below 85% the damage fire alone
          // speaks. Anchor history: the first live check of the
          // 85% cut DID draw the puffs (cycling on the front
          // facade) but anchored at the HP-bar height
          // (sy - 5.4 * camS) they rose only to the eave and
          // never cleared the roof peak/cupola — the TC sprite
          // is far taller than the HP-bar offset. Anchor raised
          // to sy - 8.6 * camS so the 3.0 * camS rise clears the
          // roofline and reads as chimney smoke against the sky.
          if (Q.groundDetail && hp >= maxHp * 0.85) {
            const [sx, sy] = worldToScreen(wx, wy);
            drawChimneyWisp(sx, sy - 8.6 * camS, i * 1.71);
          }
          // M5: a Town Center under attack shows its HP like any
          // unit — razing it is how matches end.
          if (f === 2 && hp < maxHp) {
            const [sx, sy] = worldToScreen(wx, wy);
            hpBar(sx, sy - 5.4 * camS, hp / maxHp);
            drawBuildingFireAt(sx, sy - 4.4 * camS, 4, hp / maxHp, i * 2.39);
          }
        },
      });
    } else if (kinds[i] === KIND_RELIC && relicStateOf(i) && relicStateOf(i).state !== 0) {
      // Castle P5d (MNK-09): a relic off the ground is not
      // drawn at its stored position — a carried one rides as
      // drawMonk's prop, a garrisoned one lives only as the
      // Monastery panel's count.
      continue;
    } else if (kinds[i] === KIND_RELIC && st.hp[i * 2] >= 1) {
      // Bot-loop fix (2026-11-03): a relic ON THE GROUND is a
      // static Gaia OBJECT, not a unit — VIS-06's visible-only
      // gate is for units, and the generic unit branch below
      // applied it to the relic, so a discovered relic vanished
      // the moment no unit stood watch over its cell (two long
      // live sessions swept explored ground and found nothing:
      // the relic only ever rendered inside a live sight
      // circle). Like the resource nodes and the buildings, it
      // draws on EXPLORED ground (the fog-dim pass below dims
      // it when merely explored) and stays hidden while
      // unexplored. Runtime-pinned by play/relicdraw.smoke.mjs.
      if (!cellExploredW(wx, wy)) continue;
      const owner = st.owners[i];
      draws.push({
        key: wx + wy,
        occ: {
          role: 'unit', owner,
          fogVisible: cellExploredW(wx, wy),
        },
        fn: () => {
          drawOwner = owner; // player color for this draw (M5)
          drawRelic(i, wx, wy);
        },
      });
    } else if (st.hp[i * 2] >= 1 && !(st.garrisoned && st.garrisoned[i])) {
      // M7 (VIS-01): enemy and Gaia UNITS draw only in currently
      // visible cells — explored memory remembers buildings, never
      // units (VIS-06).
      if (st.owners[i] !== localOwner && !cellVisibleW(wx, wy)) continue;
      const drawFn = UNIT_DRAW[kinds[i]] || drawVillager;
      const hp = st.hp[i * 2];
      const maxHp = st.hp[i * 2 + 1];
      const owner = st.owners[i];
      draws.push({
        key: wx + wy,
        // INF-12: a unit may be outlined when a front item hides
        // it. fogVisible restates this push's own draw condition
        // (own units always draw; others only in visible cells),
        // and occlusion.js enforces it as a hard gate.
        occ: {
          role: 'unit', owner, id: i,
          fogVisible: owner === localOwner || cellVisibleW(wx, wy),
        },
        fn: () => {
          drawOwner = owner; // player color for this draw (M5)
          drawFn(i, wx, wy);
          if (hp < maxHp) {
            const [sx, sy] = worldToScreen(wx, wy);
            hpBar(sx, sy - 3.3 * camS, hp / maxHp);
          }
        },
      });
    }
  }
  draws.sort((a, b) => a.key - b.key);
  // INF-12: the pass runs recorded (see recordFrameSprites) so
  // the occlusion outline pass below knows every sprite's exact
  // pixels and painter order.
  const frameSprites = recordFrameSprites(draws);
  drawOccludedOutlines(frameSprites);

  // Arrows in flight (M3): interpolate along the sim's fixed
  // trajectory and draw an oriented arrow (drawArrowShape) rotated
  // to the screen-space direction of travel — the delta between
  // the interpolated positions at t and t + dt, arc lift included,
  // so the arrow pitches with its arc. LOW drops only the
  // fletching; the arrow and its heading are information.
  {
    const proj = sim.projectiles();
    const now = sim.tick_count();
    // G4: arrivals (projectiles present last frame, gone now)
    // spawn impact flashes at their targets. Observed every
    // frame the detail pass is on; LOW never tracks them.
    if (Q.groundDetail) impactFlashes.observe(proj, performance.now());
    for (let p = 0; p < proj.length; p += 6) {
      const span = Math.max(1, proj[p + 5] - proj[p + 4]);
      const t = Math.max(0, Math.min(1, (now - proj[p + 4]) / span));
      const wx = proj[p] + (proj[p + 2] - proj[p]) * t;
      const wy = proj[p + 1] + (proj[p + 3] - proj[p + 1]) * t;
      // M7 (VIS-01): an arrow is a unit for knowledge — drawn only
      // while its cell is currently visible.
      if (!cellVisibleW(wx, wy)) continue;
      const lift = Math.sin(Math.PI * t) * 1.2 * camS;
      const [sx, sy] = worldToScreen(wx, wy);
      const t2 = Math.min(1, t + 0.06);
      const wx2 = proj[p] + (proj[p + 2] - proj[p]) * t2;
      const wy2 = proj[p + 1] + (proj[p + 3] - proj[p + 1]) * t2;
      const [sx2, sy2] = worldToScreen(wx2, wy2);
      const lift2 = Math.sin(Math.PI * t2) * 1.2 * camS;
      const ang = Math.atan2((sy2 - lift2) - (sy - lift), sx2 - sx);
      // G4 trail: two fading ghost positions behind the arrow
      // when the trail pass is on (projTrail + groundDetail;
      // LOW sheds both, the arrow itself is information and
      // always draws).
      if (Q.projTrail && Q.groundDetail) {
        for (const back of [0.09, 0.18]) {
          const tb = Math.max(0, t - back);
          const bx = proj[p] + (proj[p + 2] - proj[p]) * tb;
          const by = proj[p + 1] + (proj[p + 3] - proj[p + 1]) * tb;
          if (!cellVisibleW(bx, by)) continue;
          const [bsx, bsy] = worldToScreen(bx, by);
          const blift = Math.sin(Math.PI * tb) * 1.2 * camS;
          ctx.save();
          ctx.globalAlpha = back < 0.1 ? 0.35 : 0.18;
          drawArrowShape(bsx, bsy - blift, ang, false);
          ctx.restore();
        }
      }
      drawArrowShape(sx, sy - lift, ang, Q.projTrail);
    }
  }

  // G4 transient FX (presentation only, Q.groundDetail — LOW
  // sheds): cavalry dust puffs at the units' feet and impact
  // flashes where projectiles arrived this frame. Drawn with the
  // arrows, before the fog dim, so the dim still reads over them.
  if (Q.groundDetail) {
    const nowFx = performance.now();
    for (const d of moveDust.active(nowFx)) {
      if (!cellVisibleW(d.x, d.y)) continue;
      const [dx, dy] = worldToScreen(d.x, d.y);
      const sh = dustShape(d.t);
      ctx.fillStyle = `rgba(178, 156, 116, ${sh.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(dx, dy - sh.rise * camS, sh.r * camS, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const f of impactFlashes.active(nowFx)) {
      if (!cellVisibleW(f.x, f.y)) continue;
      const [fx, fy] = worldToScreen(f.x, f.y);
      const sh = flashShape(f.t);
      ctx.save();
      ctx.globalAlpha = sh.alpha;
      ctx.strokeStyle = '#ffd98a';
      ctx.lineWidth = Math.max(1, 0.09 * camS);
      ctx.beginPath();
      ctx.arc(fx, fy, sh.ringR * camS, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#fff3d6';
      for (let k = 0; k < 4; k++) {
        const a = (Math.PI / 4) * (2 * k + 1);
        ctx.beginPath();
        ctx.moveTo(fx + Math.cos(a) * sh.ringR * camS * 0.4, fy + Math.sin(a) * sh.ringR * camS * 0.4);
        ctx.lineTo(fx + Math.cos(a) * (sh.ringR + sh.sparkLen) * camS, fy + Math.sin(a) * (sh.ringR + sh.sparkLen) * camS);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Fog dim (M7, VIS-01): explored-but-not-visible ground draws
  // under a dim veil — terrain, nodes and last-known buildings
  // were all painted at full brightness above, and this pass is
  // what makes memory read as memory. (Unexplored cells were never
  // painted — the ground pass left them black.)
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      if (FOG[gy * GW + gx] !== 1) continue;
      const [cx, cy] = worldToScreen(-HALF + (gx + 0.5) * CS, -HALF + (gy + 0.5) * CS);
      if (cx < -hw || cx > W + hw || cy < -hh || cy > H + hh) continue;
      diamond(cx, cy, hw, hh, 'rgba(6, 8, 12, 0.48)');
    }
  }

  // Click markers + wood chips (INF-09 / tree hit feedback):
  // drawn AFTER the fog dim on purpose — DE shows the move marker
  // even in the black (Study 1, f_011: the red X sits in the
  // fog), because it is the player's own order echo, not world
  // information.
  drawWoodChips(performance.now());
  {
    const lowTier = governor.level === 'low';
    for (const m of clickMarkers.active(performance.now(), lowTier)) {
      const { heads, alpha } = markerHeads(m.t);
      const [cx, cy] = worldToScreen(m.x, m.y);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#e23b2e';
      for (const h of heads) {
        // Project the head's world offset; the triangle points
        // from the head toward the centre.
        const ox = (h.dx - h.dy) * camS;
        const oy = ((h.dx + h.dy) / 2) * camS;
        const ang = Math.atan2(-oy, -ox);
        const L = 0.42 * camS;
        const W = 0.30 * camS;
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(L / 2, 0);
        ctx.lineTo(-L / 2, -W / 2);
        ctx.lineTo(-L / 2, W / 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // Waypoint pennants (INF-09): the persistent flags of the
  // selected units' queued order chains, read from the sim's
  // order routes every frame — a flag exists exactly while its
  // order does (completion, replacement and death remove it by
  // construction). Drawn after the fog dim like the click
  // marker: DE plants the flags IN the black (study 2, f_006) —
  // they are the player's own order echo, not world
  // information. Only the leader's chain draws for a group
  // selection (the "Waypoint Markers" article, via
  // play/pennants.js). Own units only, in the player's colour.
  if (selection.size) {
    const st = entityState();
    const routes = [];
    for (const id of selection) {
      if (isOwnUnit(st, id)) routes.push(sim.entity_order_route(id));
    }
    const shape = pennantShape();
    for (const p of pennantsForSelection(routes)) {
      const [sx, sy] = worldToScreen(p.x, p.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(216, 220, 224, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + shape.poleTop[0] * camS, sy + shape.poleTop[1] * camS);
      ctx.stroke();
      ctx.fillStyle = OWN_COLOR;
      ctx.beginPath();
      ctx.moveTo(sx + shape.poleTop[0] * camS, sy + shape.poleTop[1] * camS);
      ctx.lineTo(sx + shape.tip[0] * camS, sy + shape.tip[1] * camS);
      ctx.lineTo(sx + shape.low[0] * camS, sy + shape.low[1] * camS);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Building selection: a gold outline around the footprint — the
  // building counterpart of the unit selection ring.
  {
    let outline = null; // [centerX, centerY, halfExtent]
    if (selectedBuilding && selectedBuilding.type === 'tc') {
      const id = selectedBuilding.id;
      outline = [pos[id * 2], pos[id * 2 + 1], tcHalf()];
    } else if (selectedBuilding && selectedBuilding.type === 'building') {
      const b = renderBuildings.find((bb) => bb.id === selectedBuilding.id);
      if (b) outline = [b.x, b.y, (b.size * CS) / 2];
    }
    if (outline) {
      const [bx, by, half] = outline;
      const pts = [
        worldToScreen(bx - half, by - half),
        worldToScreen(bx + half, by - half),
        worldToScreen(bx + half, by + half),
        worldToScreen(bx - half, by + half),
      ];
      poly(pts, 'rgba(255, 207, 77, 0.10)');
      ctx.strokeStyle = 'rgba(255, 207, 77, 0.95)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Rally flag (SEL-13): when the Town Center or a Barracks is
  // selected and holds a rally point, a dashed gold line runs from
  // the building to the point, with a small flag planted there. A
  // rally that snapped to a resource node shows a gold ring on the
  // node as well. Only the selected building's flag shows. M5:
  // never for an enemy selection — the opponent's rally is its own
  // business, and entry 0 is always OUR Town Center's rally.
  if (selectedBuilding && selectedBuilding.owner !== foeOwner()) {
    const rallies = sim.rally_points();
    let entry = -1;
    let from = null;
    if (selectedBuilding.type === 'tc' && seatAware()) {
      // M8: the per-seat TC rally, shaped like one rally_points entry.
      const r = sim.tc_rally_of(selectedBuilding.id);
      entry = -2;
      from = [pos[selectedBuilding.id * 2], pos[selectedBuilding.id * 2 + 1]];
      if (r[3] > 0.5) {
        drawRallyFlag(from, r[0], r[1], r[2]);
      }
    } else if (selectedBuilding.type === 'tc') {
      entry = 0;
      from = [pos[selectedBuilding.id * 2], pos[selectedBuilding.id * 2 + 1]];
    } else if (selectedBuilding.type === 'building') {
      const bi = buildings.findIndex((b) => b.id === selectedBuilding.id);
      if (bi >= 0) {
        entry = 1 + bi;
        from = [buildings[bi].x, buildings[bi].y];
      }
    }
    if (entry >= 0 && rallies[entry * 4 + 3] > 0.5) {
      drawRallyFlag(from, rallies[entry * 4], rallies[entry * 4 + 1], rallies[entry * 4 + 2]);
    }
  }

  // Placement ghost: the footprint under the cursor, green when the
  // mirrored sim rules allow building there, red when they don't.
  // BLD-13/BLD-20: while a wall drag is live the ghost is the whole
  // line — one cell diamond per segment, green where the sim
  // would place it and red where it would skip it. The green/red
  // walk mirrors the sim's per-segment charging (a cell holding
  // our own unfinished segment of the same wall kind resumes for
  // free; each later green cell spends the segment's price from
  // the remaining budget — wood for the palisade, stone for the
  // stone wall), so the preview shows the same gaps the release
  // will leave.
  if (placement && mouseWorld) {
    const [cx, cy] = worldToCell(mouseWorld[0], mouseWorld[1]);
    if (isWallKind(placement.kind) && wallAnchor && ((lDrag && lDrag.moved) || wallAnchorPending)) {
      const kind = placement.kind;
      const segCost = kind === 14 ? BUILD_COST_STONE[14] : BUILD_COST[kind];
      const cells = wallLineCells(wallAnchor[0], wallAnchor[1], cx, cy);
      let budget = kind === 14 ? myStock()[3] : myStock()[1];
      let placeable = 0;
      for (const [wx2, wy2] of cells) {
        const resume = buildings.some((b) => !b.complete && b.owner === localOwner
          && b.kind === kind && b.cellX === wx2 && b.cellY === wy2);
        let ok = mirrorValid(kind, wx2, wy2);
        if (ok && !resume) {
          if (budget >= segCost) {
            budget -= segCost;
            placeable++;
          } else ok = false;
        } else if (ok) placeable++;
        const x0 = -HALF + wx2 * CS;
        const y0 = -HALF + wy2 * CS;
        poly([
          worldToScreen(x0, y0), worldToScreen(x0 + CS, y0),
          worldToScreen(x0 + CS, y0 + CS), worldToScreen(x0, y0 + CS),
        ], ok ? 'rgba(90, 230, 120, 0.30)' : 'rgba(240, 70, 55, 0.30)');
      }
      // Segment count + total cost at the drag's end cell.
      const label = t(kind === 14 ? 'wall.previewStone' : 'wall.preview',
        { n: placeable, cost: placeable * segCost });
      const [lx, ly] = worldToScreen(-HALF + (cx + 0.5) * CS, -HALF + cy * CS);
      ctx.font = `bold ${Math.max(11, Math.round(1.15 * camS))}px sans-serif`;
      ctx.textAlign = 'center';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(20,16,10,.72)';
      ctx.fillRect(lx - tw / 2 - 5, ly - 2.7 * camS, tw + 10, 1.8 * camS);
      ctx.fillStyle = '#ffe9c9';
      ctx.fillText(label, lx, ly - 1.4 * camS);
    } else if (isGateKind(placement.kind)) {
      // Package J: the gate ghost is its resolved span — four
      // cell diamonds along the orientation the sim would take
      // (along-x first), green when the placement mirrors valid.
      const orient = gateOrientationAt(placement.kind, cx, cy);
      const ok = mirrorValid(placement.kind, cx, cy);
      for (const [gx, gy] of gateSpanCells(cx, cy, orient !== 'y')) {
        const x0 = -HALF + gx * CS;
        const y0 = -HALF + gy * CS;
        poly([
          worldToScreen(x0, y0), worldToScreen(x0 + CS, y0),
          worldToScreen(x0 + CS, y0 + CS), worldToScreen(x0, y0 + CS),
        ], ok ? 'rgba(90, 230, 120, 0.30)' : 'rgba(240, 70, 55, 0.30)');
      }
    } else {
      const ok = mirrorValid(placement.kind, cx, cy);
      const size = kindSize(placement.kind);
      const x0 = -HALF + cx * CS;
      const y0 = -HALF + cy * CS;
      const pts = [
        worldToScreen(x0, y0),
        worldToScreen(x0 + size * CS, y0),
        worldToScreen(x0 + size * CS, y0 + size * CS),
        worldToScreen(x0, y0 + size * CS),
      ];
      poly(pts, ok ? 'rgba(90, 230, 120, 0.30)' : 'rgba(240, 70, 55, 0.30)');
      ctx.strokeStyle = ok ? 'rgba(140, 255, 170, 0.9)' : 'rgba(255, 110, 95, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Selection box while left-dragging: translucent gold rect.
  // Wall-drag exception (bot-loop #1128/#1129, live-confirmed): while
  // a wall line is being dragged, this gold filled rect painted over
  // the per-segment ghost diamonds and read as a filled translucent
  // rectangle instead of a line of segments — suppress it so the
  // wall preview is only the segment line + its label.
  if (lDrag && lDrag.moved
    && !(placement && isWallKind(placement.kind) && wallAnchor)) {
    const x = Math.min(lDrag.x0, lDrag.x1);
    const y = Math.min(lDrag.y0, lDrag.y1);
    const w = Math.abs(lDrag.x1 - lDrag.x0);
    const h = Math.abs(lDrag.y1 - lDrag.y0);
    ctx.fillStyle = 'rgba(255, 207, 77, 0.12)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255, 207, 77, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);
  }

  updateTopBar();
  renderCommands();
  updateSelPanel();
  updateToast();

  // Minimap: reuses this frame's nodes/buildings/entity state, so
  // it costs no extra ABI calls. Gaia animals get their own dot
  // colors; the dead are skipped.
  let mmTerrainCells = 0; // QUALITYLOG census for this frame (0 = the minimap pass painted no terrain)
  if (mmGeom) {
    const GAIA_COLORS = { 5: '#cfd4d8', 6: '#a2532f', 7: '#c9a35f', 21: '#e8c95a' };
    const mmEntities = [];
    for (let i = 0; i < count; i++) {
      // The dead are skipped — TCs included: a razed TC's tombstone
      // still reads KIND_TC, so without this its square plots on the
      // minimap forever as if the Town Center still stood.
      if (st.hp[i * 2] < 1) continue;
      // M7 (VIS-10): the minimap obeys the same fog as the main
      // view — our units always; the enemy Town Center once
      // explored; every other non-own unit only while visible.
      const ex = pos[i * 2], ey = pos[i * 2 + 1];
      if (st.owners[i] !== localOwner) {
        const f = fogAtWorld(ex, ey);
        // Bot-loop fix (2026-11-03): a ground relic is a static
        // object (see the main-view branch) — it plots on the
        // minimap once its ground is EXPLORED, in relic gold;
        // a carried/garrisoned relic plots nowhere.
        if (kinds[i] === KIND_RELIC) {
          const rs = relicStateOf(i);
          if (f < 1 || (rs && rs.state !== 0)) continue;
        } else if (kinds[i] === KIND_TC ? f < 1 : f !== 2) continue;
      }
      mmEntities.push({
        x: ex, y: ey, kind: kinds[i],
        // M5: three minimap families — Gaia's own colors, our blue,
        // the enemy's red.
        color: st.owners[i] === 1
          ? (GAIA_COLORS[kinds[i]] || '#9a9a9a')
          : st.owners[i] === foeOwner() ? ENEMY_COLOR : OWN_COLOR,
        selected: selection.has(i),
      });
    }
    const mmResult = renderMinimap(mmCtx, mmGeom, {
      gridW: GW, gridH: GH, cellSize: CS, obstacles: OBST,
      // M7: terrain + heights + fog — the minimap's ground IS the
      // world as the local player knows it (VIS-10).
      terrain: TERRAIN, heights: HEIGHTS, fog: FOG,
      // G6: the minimap shares the main ground's per-cell tonal
      // detail at levels whose groundDetail is on (LOW sheds it).
      tonal: Q.groundDetail,
      // M7: nodes plot only on explored ground.
      nodes: nodes.filter((n) => cellExploredW(n.x, n.y)),
      // M5: enemy buildings plot in enemy red. M6: our buildings
      // plot in their per-kind colors (camps/range/stable/smith);
      // House/Farm/Barracks keep the parchment default. M7: the
      // enemy's entries are the fog-filtered render list
      // (last-known snapshots included).
      buildings: renderBuildings.map((b) => (b.owner === foeOwner()
        ? { ...b, color: ENEMY_COLOR }
        : { ...b, color: BUILDING_MINIMAP_COLOR[b.kind] })),
      entities: mmEntities,
      // INF-01: flash the latest attack location while it is
      // fresh; play/alerts.js owns the lifetime/blink math.
      alert: alertFresh(lastAttackAlert, performance.now())
        ? {
          x: lastAttackAlert.x, y: lastAttackAlert.y,
          on: alertFlashOn(lastAttackAlert, performance.now()),
        }
        : null,
      // INF-04 (Teams T3b): ally flares — the alert painter's
      // lifetime/blink, each marker in its sender's color.
      // Expired markers are pruned here, once per frame.
      flares: (() => {
        const now = performance.now();
        flareMarkers = flareMarkers.filter((f) => alertFresh(f, now));
        return flareMarkers.map((f) => ({
          x: f.x, y: f.y, color: f.color, on: alertFlashOn(f, now),
        }));
      })(),
      cam: { s: camS, ox: camOx, oy: camOy, viewW: W, viewH: H },
    });
    if (mmResult && typeof mmResult.terrainCells === 'number') {
      mmTerrainCells = mmResult.terrainCells;
    }
  }
  // QUALITYLOG: the frame is fully rendered (ground pass +
  // minimap) — report its qualstate on the throttled cadence,
  // or on this frame when an event requested one.
  occQualState(mmTerrainCells);
}

main().catch((e) => {
  // No #hud text line anymore: load failures surface on the toast.
  toast.textContent = t('flash.wasmFail', { err: e });
  toast.style.display = 'block';
  console.error(e);
});
