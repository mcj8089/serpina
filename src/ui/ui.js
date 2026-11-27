/**
 * SERPINA · UIManager — DOM shell (boot / menu / HUD / overlays / leaderboard)
 * ---------------------------------------------------------------------------
 * Contract §6. Owns every DOM read/write for the UI layer; never touches game
 * rules. All user-facing copy goes through this.t(key) — i18n first, then an
 * inline EN fallback dictionary so nothing ever renders as a raw key, even
 * before config/locales.js lands. Every key used here is exported in
 * UI_TEXT_KEYS so the locales module can cover the whole surface.
 *
 * The original jQuery snake (yxmb/8/index.html) is functionally mirrored:
 *   score panel · NO/name/score ranking list with descending-insert slide-down
 *   · 清除记录 · start overlay with nickname (empty → Guest) · 重新开始
 *   · 操作指南 column (arrow keys + space) — then extended with modes, HUD,
 *   settings, results and share hosts.
 */

import * as CFG from "../../config/game.config.js";
import { TUTORIAL_TEXT_KEYS } from "./tutorial.js";

const $ = (id, root) => (root || document).getElementById(id);
const MAX_BOARD_ROWS = 20;
const MAX_PREVIEW_ROWS = 5;

/* --------------------------------------------------------------------------
 * Inline fallback copy (EN). i18n wins whenever it resolves the key.
 * ----------------------------------------------------------------------- */
const FALLBACK_EN = {
  splash_kicker: "Pipy Games presents",
  splash_health: "Play in moderation. Long sessions tire the eyes — take a 20 minute break every hour.",
  splash_sub: "Greenhouse Serpent",
  loading_assets: "Warming the terrarium lamps",
  loading_world: "Planting the mossy beds",
  loading_audio: "Tuning the brass chimes",
  loading_ready: "Coiling the serpent",
  loading_done: "Greenhouse ready",
  loading_tip_1: "Tip: five fruits in and the serpent quickens its pace.",
  loading_tip_2: "Tip: the snake cannot turn straight back on itself.",
  loading_tip_3: "Tip: Space pauses the greenhouse at any moment.",
  loading_tip_4: "Tip: glass walls and your own coil both end the run.",

  menu_kicker: "A classic snake, replanted",
  menu_tagline: "Fifty-four by forty mossy beds. One amber serpent. Every fruit counts.",
  menu_play: "Release the Serpent",
  menu_play_sub: "Arrows / WASD to steer · Space to pause",
  menu_board: "Leaderboard",
  menu_settings: "Settings",
  menu_howto: "How to Play",
  menu_share: "Share",
  menu_name: "Nickname",
  menu_name_ph: "Leave blank to enter as Guest",
  menu_name_guest: "Guest",
  menu_foot: "Every serpent, fruit and brass fitting in SERPINA is hand-painted original art.",
  menu_health: "Play in moderation · take a break every 30 minutes.",
  menu_stat_best: "Best",
  menu_stat_length: "Longest",
  menu_stat_cleared: "Beds cleared",
  menu_stat_growth: "Growth",
  menu_mode_pick: "Choose a mode first",

  mode_classic: "Classic",
  mode_campaign: "Greenhouse Run",
  mode_zen: "Zen Bed",
  mode_classic_sub: "100 ms tick · walls kill · endless",
  mode_campaign_sub: "10 painted levels · 2 boss lizards",
  mode_zen_sub: "Walls soft · no speed-up · grow slow",

  levels_title: "Greenhouse Beds",
  levels_progress: "{n} / {max} cleared",
  levels_locked: "Clear the bed before this one to unlock it.",
  levels_boss: "Boss bed",
  levels_bed: "Bed {n}",
  levels_current: "Next",

  hud_score: "Fruit",
  hud_speed: "Pace",
  hud_length: "Length",
  hud_best: "Best",
  hud_progress: "Vine growth",
  hud_next_pace: "Next pace in {n}",
  hud_target: "{eaten} / {target} fruit",
  hud_ms: "{n}ms",
  hud_level: "Bed {n}",

  buff_slow: "Slow hourglass",
  buff_magnet: "Pheromone",
  buff_phase: "Wall breath",
  buff_ghost: "Ghost coil",

  boss_phase: "Phase {n}",
  boss_default_name: "Mire Tyrant",

  game_pause: "Pause",
  game_paused: "The Serpent Rests",
  game_resume: "Resume",
  game_restart: "Restart",
  game_home: "Back to menu",
  game_share: "Share",
  pause_hint: "Space or P resumes; the greenhouse waits for you.",
  game_hint: "Steer with the arrow keys — Space pauses.",
  game_hint_touch: "Swipe the glass or use the brass pad to steer.",
  dpad_pause: "Pause",
  dir_up: "Up",
  dir_down: "Down",
  dir_left: "Left",
  dir_right: "Right",

  results_over: "The Coil Unwinds",
  results_clear: "Bed Cleared",
  results_fail: "The Serpent Falls",
  results_score: "Fruit eaten",
  results_best: "Best",
  results_length: "Serpent length",
  results_level: "Bed",
  results_mode: "Mode",
  results_cause: "Fate",
  results_rank: "Leaderboard rank",
  results_newbest: "New personal best",
  results_replay: "Run again",
  results_next: "Next bed",
  results_share: "Share the run",
  results_board: "Leaderboard",
  results_home: "Back to menu",
  results_tip_1: "Five fruits in and the serpent quickens — plan the turn before you need it.",
  results_tip_2: "Berries rot fast, beetles sting, blight shortens you. Choose the next bite early.",
  results_tip_3: "In campaign, the boss strikes in telegraphed arcs — eat between them.",
  results_rank_value: "#{n}",
  results_level_end: "Final",
  results_none: "—",
  cause_wall: "Hit the glass",
  cause_self: "Tangled in itself",
  cause_obstacle: "Struck a stone",
  cause_boss: "Eaten by the tyrant",
  cause_poison: "Dissolved in poison",
  cause_unknown: "Ended",

  board_title: "Hall of Coils",
  board_sub: "Runs are filed by fruit eaten; the newest record slides in where it belongs.",
  board_sub_short: "Top runs",
  hint_skin_juvenile: "Hatchling scales — keep eating to mature.",
  hint_skin_emerald: "Emerald phase unlocked — the serpent glides faster now.",
  hint_skin_goldcrown: "Gold Crown! The serpent has earned its legend.",
  board_col_name: "Name",
  board_col_mode: "Mode",
  board_col_score: "Score",
  board_empty: "No runs yet — the ledger is clean moss.",
  board_clear: "Clear records",
  board_clear_note: "Stored on this device only.",
  board_clear_confirm: "Clear every recorded run on this device?",
  board_clear_done: "Ledger wiped clean.",
  board_close: "Close leaderboard",
  board_no_name: "No.",

  settings_title: "Settings",
  settings_audio: "Sound",
  settings_bgm: "Music",
  settings_sfx: "Effects",
  settings_display: "Display",
  settings_quality: "Render quality",
  settings_quality_auto: "Auto",
  settings_quality_high: "Lush",
  settings_quality_balanced: "Balanced",
  settings_quality_fast: "Swift",
  settings_shake: "Screen shake",
  settings_shake_desc: "Brass rattles on boss strikes. Turn off for a calmer picture.",
  settings_coach: "Coaching",
  settings_tutorial: "Gameplay tutorial",
  settings_tutorial_desc: "Replay the painted step-by-step guide on the overlay canvas.",
  settings_tutorial_btn: "Show again",
  settings_done: "Done",
  settings_close: "Close settings",
  set_on: "On",
  set_off: "Off",

  howto_title: "Instructions",
  howto_sub: "The original rules, untouched: 54×40 beds, 100 ms per step, five fruits per speed-up, walls and your own body are fatal.",
  howto_1_title: "Enter a name",
  howto_1_body: "Type a nickname on the menu. Leave it blank and the ledger files you as Guest.",
  howto_2_title: "Steer",
  howto_2_body: "Arrow keys or WASD turn the serpent — the snake cannot reverse into itself. On a phone, swipe anywhere or use the brass pad.",
  howto_3_title: "Pause",
  howto_3_body: "Space (or P, or the brass pause button) freezes the greenhouse; press again to resume.",
  howto_4_title: "Eat and grow",
  howto_4_body: "Each fruit is +1 score and +1 body segment. Every five fruits the tick shortens by 10 ms, down to 10 ms.",
  howto_5_title: "Death",
  howto_5_body: "Hit the glass wall, a stone or your own coil and the run ends — classic mode has no second life.",
  howto_6_title: "Records",
  howto_6_body: "Finished runs slide into the leaderboard by score. Clear records wipes the ledger on this device.",
  howto_close: "Start slithering",
  howto_tutorial: "Watch the animated guide",

  toast_started: "The serpent is loose",
  toast_paused: "Paused",
  toast_resumed: "Resumed",
  toast_speedup: "Faster! Tick now {n}ms",
  toast_newbest: "New personal best — {n}",
  toast_grow: "+{n} length",
  toast_cleared: "Bed cleared",
  toast_locked: "Bed still locked",
  toast_revive: "One more breath",
  toast_name_saved: "Filed as {n}",
  toast_settings_saved: "Settings saved",
  toast_share_copy: "Link copied to the clipboard",
  toast_share_error: "Could not reach the share sheet",
  toast_tutorial_replay: "Replaying the animated guide",
  toast_boss_spawn: "The Mire Tyrant wakes",
  toast_boss_down: "The tyrant is down",
  toast_board_updated: "Filed at #{n}",
  toast_touch_on: "Brass direction pad on",

  ad_playing: "Advertisement",
  ad_reward_btn: "Watch to revive",
  ad_reward_wait: "Ad plays in {n}s",
  ad_revive_title: "Give the serpent one more breath?",
  ad_revive_body: "Watch a short clip and continue this run from where you fell.",
  ad_revive_yes: "Revive",
  ad_revive_no: "No, close the run",
  ad_enabled_soon: "Reviving opens once the sponsor slot is live.",

  domain_title: "This copy is off the manifest",
  domain_body: "SERPINA is licensed to run on localhost and pipygames.com. Redirecting you to the official greenhouse in {n}…",
  domain_now: "Take me there",

  fatal_title: "The greenhouse went dark",
  fatal_msg: "Something jammed the serpent. Reload to try again.",
  fatal_reload: "Reload"
};

function interpolate(text, vars) {
  if (!vars || text == null) return text;
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

/* campaign bed names — mirrors config/locales.js so the level pill and the
   level select never render a bare `level_5` even if a pack is missing one */
const LEVEL_NAMES_EN = {
  level_1: "Moss Nursery",
  level_2: "Fern Hollow",
  level_3: "Brass Trellis",
  level_4: "Fallen Logs",
  level_5: "Tyrant's Clearing",
  level_6: "Spore Bed",
  level_7: "Root Maze",
  level_8: "Ember Greenhouse",
  level_9: "Midnight Bog",
  level_10: "Throne of the Elder Tyrant"
};
Object.keys(LEVEL_NAMES_EN).forEach((k) => {
  if (FALLBACK_EN[k] == null) FALLBACK_EN[k] = LEVEL_NAMES_EN[k];
});

/** all UI text: keys read from config (modes, levels, bosses) plus the static list */
export const UI_TEXT_KEYS = Array.from(
  new Set([
    ...Object.keys(FALLBACK_EN),
    ...TUTORIAL_TEXT_KEYS,
    /* generated families: mode_<id>_sub, level_<nameKey>, buff_<effect> are
       resolved at runtime from config; locales may add per-level nameKeys. */
    "level_1", "level_2", "level_3", "level_4", "level_5",
    "level_6", "level_7", "level_8", "level_9", "level_10"
  ])
);

/* ========================================================================== */
export class UIManager {
  constructor(rootDoc, options) {
    const opts = options || {};
    this.doc = rootDoc || document;
    this.i18n = opts.i18n || null;
    this.config = opts.config || {};
    this.CFG = CFG;

    this.handlers = {};
    this.screen = "boot";
    this.modalStack = [];
    this.board = [];
    this.lastHud = null;
    this.lastResults = null;
    this.bossVisible = false;
    this._toastTimers = new Set();
    this._tipIndex = 0;
    this._tipTimer = 0;
    this._bootLabelKey = "loading_assets";
    this.mode = "classic";
    this.levelIndex = 0;
    this.settings = { bgm: 0.7, sfx: 0.85, quality: "auto", shake: true };

    const q = this._query();
    this.isTouch = q.touch === "1" ||
      (this._hasPointer() && window.matchMedia("(pointer: coarse)").matches);
    if (this.doc.body) this.doc.body.setAttribute("data-touch", this.isTouch ? "1" : "0");
    if (q.touch === "0" && this.doc.body) this.doc.body.setAttribute("data-touch", "0");

    this._cacheNodes();
    this._bindStatic();
    this._syncConfigChrome();
    this.renderLeaderboard(this.board);
    this._applyI18n();
  }

  /* ------------------------------- plumbing ------------------------------- */

  _query() {
    const out = {};
    try {
      new URLSearchParams(window.location.search).forEach((v, k) => { out[k] = v; });
    } catch (e) { /* ignore */ }
    return out;
  }

  _hasPointer() {
    try { return typeof window.matchMedia === "function"; } catch (e) { return false; }
  }

  /** safe config getter: works while the engine agent is still landing exports */
  get(key, fallback) {
    const v = CFG[key] !== undefined ? CFG[key] : this.config[key];
    return v === undefined || v === null ? fallback : v;
  }

  t(key, vars) {
    if (key == null) return "";
    if (typeof key !== "string") return String(key);
    let out = null;
    const i = this.i18n;
    if (i && typeof i.t === "function") {
      try {
        const s = i.t(key, vars);
        if (s != null && s !== key) out = s;
      } catch (e) { /* fall through to the inline dictionary */ }
    }
    if (out == null) {
      const fb = FALLBACK_EN[key];
      out = fb != null ? fb : key;
      if (fb != null) out = interpolate(fb, vars);
    }
    return String(out);
  }

  /** true when the string looks like one of our keys rather than free text */
  isKey(str) {
    return typeof str === "string" && /^[a-z0-9_]+$/.test(str) &&
      (FALLBACK_EN[str] != null || (this.i18n && this.i18n.packs &&
        ((this.i18n.packs.en || {})[str] != null)));
  }

  _applyI18n() {
    if (this.i18n && typeof this.i18n.apply === "function") {
      try { this.i18n.apply(this.doc); } catch (e) { /* ignore */ }
    }
    // re-fill the static labels that i18n.apply leaves untouched
    const set = (id, key) => { const el = $(id, this.doc); if (el && key) el.textContent = this.t(key); };
    set("boot-site", null);
    const advice = $("boot-advice", this.doc);
    if (advice) advice.textContent = this.t("splash_health");
    set("boot-kicker", "splash_kicker");
    set("boot-brand-sub", "splash_sub");
    set("boot-label", this._bootLabelKey);
    set("vine-label", null);
    const pause = $("pause-title", this.doc);
    if (pause) pause.textContent = this.t("game_paused");
    const hint = $("game-hint", this.doc);
    if (hint) hint.textContent = this.t(this.isTouch ? "game_hint_touch" : "game_hint");
    this._syncSettingsUI();
    this.renderLeaderboard(this.board);
    this._renderModeLabels();
    this.renderLevelSelect();
  }

  refresh() {
    this._applyI18n();
  }

  bind(handlers) {
    this.handlers = Object.assign({}, this.handlers, handlers || {});
    return this;
  }

  _fire(name, ...args) {
    const fn = this.handlers && this.handlers[name];
    if (typeof fn === "function") {
      try { return fn(...args); } catch (e) { console.warn("[ui] handler failed:", name, e); }
    }
    return undefined;
  }

  _click(el, fn) {
    if (!el) return;
    el.addEventListener("click", (e) => {
      e.preventDefault();
      fn(e);
    });
  }

  _cacheNodes() {
    const ids = [
      "screen-boot", "screen-menu", "screen-game", "screen-pause", "screen-results",
      "screen-board", "screen-settings", "screen-howto", "overlay-ad", "overlay-domain",
      "fatal", "toast-host", "share-host", "hud", "score", "level-pill", "progress-vine",
      "buff-row", "boss-bar", "name-input", "board-list", "board-preview", "clear-board",
      "boot-gauge", "boot-pct", "boot-head", "boot-tip", "vine-stem", "vine-label",
      "boss-fill", "boss-name", "boss-phase", "hud-speed", "hud-length", "hud-best",
      "res-score", "res-best", "res-length", "res-level", "res-mode", "res-cause", "res-rank",
      "res-ring", "res-ring-num", "results-title", "results-newbest", "revive-slot",
      "stat-best", "stat-length", "stat-cleared", "stat-xp", "level-select", "levels-progress",
      "board-empty", "board-preview-empty", "set-bgm", "set-sfx", "set-quality", "set-shake",
      "set-bgm-val", "set-sfx-val", "pause-score", "pause-length", "pause-speed",
      "tut-controls", "stage", "guide", "touch-pad", "game-hint", "ad-text",
      "domain-body", "domain-host", "fatal-msg"
    ];
    this.nodes = {};
    ids.forEach((id) => { this.nodes[id] = $(id, this.doc); });
  }

  /* ------------------------------ static bind ----------------------------- */

  _syncConfigChrome() {
    const modes = this.get("MODES", null);
    const cards = this.doc.querySelectorAll("#mode-picker .mode-card");
    if (Array.isArray(modes) && modes.length && cards) {
      // hide the static cards whose mode is not in config, adopt the first valid one
      let firstVisible = null;
      cards.forEach((card) => {
        const id = card.getAttribute("data-mode");
        const known = modes.some((m) => ((m && m.id) || m) === id);
        card.hidden = !known;
        if (known && !firstVisible) firstVisible = id;
      });
      if (firstVisible && firstVisible !== this.mode) this.setMode(firstVisible);
    }
    const levels = this.get("LEVELS", null);
    if (Array.isArray(levels)) this.totalLevels = levels.length;
  }

  _bindStatic() {
    const n = this.nodes;

    /* menu */
    this._click($("btn-play", this.doc), () => this._fire("onStart", this.mode, this.levelIndex));
    this._click($("btn-board", this.doc), () => this.showScreen("leaderboard"));
    this._click($("btn-settings", this.doc), () => this.showScreen("settings"));
    this._click($("btn-howto", this.doc), () => this.showScreen("howto"));
    this._click($("btn-share", this.doc), () => this._fire("onShare", { mode: this.mode, name: this.getName() }));

    const picker = $("mode-picker", this.doc);
    if (picker) {
      picker.querySelectorAll(".mode-card").forEach((card) => {
        this._click(card, () => this.setMode(card.getAttribute("data-mode")));
      });
    }

    const nameInput = n["name-input"];
    if (nameInput) {
      const mark = () => {
        const shell = nameInput.closest(".field-shell");
        if (shell) shell.classList.toggle("is-filled", nameInput.value.trim().length > 0);
      };
      nameInput.addEventListener("input", mark);
      nameInput.addEventListener("change", mark);
      nameInput.addEventListener("blur", () => this._fire("onNameChange", this.getName()));
      mark();
    }

    /* game / hud */
    this._click($("btn-pause", this.doc), () => this._fire("onPause"));
    this._click($("dpad-action", this.doc), () => this._fire("onPause"));
    const pad = n["touch-pad"];
    if (pad) {
      pad.querySelectorAll(".dpad").forEach((btn) => {
        const dir = btn.getAttribute("data-dir");
        const press = (e) => {
          e.preventDefault();
          btn.classList.add("is-pressed");
          this._fire("onDirection", dir);
          window.setTimeout(() => btn.classList.remove("is-pressed"), 160);
        };
        btn.addEventListener("pointerdown", press);
      });
    }
    this._click($("btn-tut-skip", this.doc), () => this._fire("onTutorialSkip"));
    this._click($("btn-tut-replay", this.doc), () => this._fire("onTutorialReplay"));

    /* pause */
    this._click($("btn-resume", this.doc), () => this._fire("onResume"));
    this._click($("btn-restart", this.doc), () => { this.closeScreen("pause"); this._fire("onRestart"); });
    this._click($("btn-quit", this.doc), () => { this.closeScreen("pause"); this._fire("onHome"); });
    this._click($("btn-pause-tutorial", this.doc), () => { this.closeScreen("pause"); this._fire("onReplayTutorial"); });
    this._click($("btn-pause-share", this.doc), () => this._fire("onShare", this._sharePayload()));

    /* results */
    this._click($("btn-again", this.doc), () => { this.closeScreen("results"); this._fire("onRestart"); });
    this._click($("btn-next-level", this.doc), () => { this.closeScreen("results"); this._fire("onNextLevel"); });
    this._click($("btn-results-share", this.doc), () => this._fire("onShare", this._sharePayload()));
    this._click($("btn-results-board", this.doc), () => this.showScreen("leaderboard"));
    this._click($("btn-results-home", this.doc), () => { this.closeScreen("results"); this._fire("onHome"); });

    /* leaderboard */
    this._click($("board-close", this.doc), () => this._closeTop());
    this._click($("clear-board", this.doc), () => {
      if (!window.confirm(this.t("board_clear_confirm"))) return;
      this._fire("onClearBoard");
      this.board = [];
      this.renderLeaderboard(this.board);
      this.toast(this.t("board_clear_done"));
    });

    /* settings */
    this._click($("settings-close", this.doc), () => this._closeTop());
    this._click($("settings-done", this.doc), () => { this._fire("onSettings", { ...this.settings }); this._closeTop(); });
    this._click($("btn-replay-tutorial", this.doc), () => {
      this._fire("onReplayTutorial");
      this._closeTop();
    });
    ["set-bgm", "set-sfx"].forEach((id) => {
      const el = $(id, this.doc);
      if (!el) return;
      const sync = () => {
        const v = Math.round(Number(el.value)) / 100;
        this.settings[id === "set-bgm" ? "bgm" : "sfx"] = v;
        this._syncSettingsUI();
        this._fire("onSettings", { [id === "set-bgm" ? "bgm" : "sfx"]: v });
      };
      el.addEventListener("input", sync);
      el.addEventListener("change", sync);
    });
    const quality = $("set-quality", this.doc);
    if (quality) {
      quality.addEventListener("change", () => {
        this.settings.quality = quality.value;
        this._fire("onSettings", { quality: quality.value });
      });
    }
    const shake = $("set-shake", this.doc);
    if (shake) {
      shake.addEventListener("click", () => {
        const on = shake.getAttribute("data-on") !== "true";
        shake.setAttribute("data-on", String(on));
        shake.setAttribute("aria-checked", String(on));
        shake.textContent = this.t(on ? "set_on" : "set_off");
        this.settings.shake = on;
        this._fire("onSettings", { shake: on });
      });
    }

    /* howto */
    this._click($("howto-close", this.doc), () => { this._closeTop(); this._fire("onHowtoClose"); });
    this._click($("howto-close-x", this.doc), () => this._closeTop());
    this._click($("btn-howto-tutorial", this.doc), () => { this._closeTop(); this._fire("onReplayTutorial"); });

    /* domain / ad / fatal */
    this._click($("domain-go", this.doc), () => this._fire("onDomainGo"));
    this._click($("fatal-reload", this.doc), () => { try { window.location.reload(); } catch (e) { /* ignore */ } });

    /* escape closes the top-most dialog */
    this.doc.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.modalStack.length) {
        e.preventDefault();
        this._closeTop();
      }
    });

    if (this.isTouch) {
      const hint = this.nodes["game-hint"];
      if (hint) hint.textContent = this.t("game_hint_touch");
    }
  }

  _sharePayload() {
    const r = this.lastResults || {};
    return {
      name: this.getName(),
      score: r.score != null ? r.score : (this.lastHud ? this.lastHud.score : 0),
      best: r.best,
      length: r.length,
      mode: r.mode || this.mode,
      levelIndex: r.levelIndex != null ? r.levelIndex : this.levelIndex
    };
  }

  /* -------------------------------- screens -------------------------------- */

  showScreen(name) {
    const base = { boot: "screen-boot", menu: "screen-menu", game: "screen-game" };
    const modal = {
      howto: "screen-howto",
      pause: "screen-pause",
      results: "screen-results",
      leaderboard: "screen-board",
      board: "screen-board",
      settings: "screen-settings"
    };
    if (base[name]) {
      this.closeAllModals();
      this._setBase(name);
      return this;
    }
    if (modal[name]) {
      if (name === "leaderboard" || name === "board") this.renderLeaderboard(this.board);
      if (name === "settings") this._syncSettingsUI();
      this._openModal(name, modal[name]);
      return this;
    }
    if (name === null || name === "none") { this.closeAllModals(); }
    return this;
  }

  _setBase(name) {
    const map = { boot: "screen-boot", menu: "screen-menu", game: "screen-game" };
    Object.keys(map).forEach((key) => {
      const el = $(map[key], this.doc);
      if (!el) return;
      const active = key === name;
      if (active && !el.classList.contains("is-active")) {
        el.classList.add("is-active", "is-entering");
        window.setTimeout(() => el.classList.remove("is-entering"), 520);
      } else if (!active && el.classList.contains("is-active")) {
        el.classList.remove("is-active");
      }
    });
    this.screen = name;
    if (this.doc.body) this.doc.body.setAttribute("data-screen", name);
    if (name === "menu") this._renderModeLabels();
    if (name === "boot") this._startTips();
    else this._stopTips();
  }

  _openModal(key, id) {
    const el = $(id, this.doc);
    if (!el) return;
    el.classList.remove("is-closing");
    el.classList.add("is-open");
    if (this.modalStack[this.modalStack.length - 1] !== key) this.modalStack.push(key);
  }

  closeScreen(key) {
    const map = {
      howto: "screen-howto", pause: "screen-pause", results: "screen-results",
      board: "screen-board", leaderboard: "screen-board", settings: "screen-settings"
    };
    const id = map[key];
    if (!id) return;
    const el = $(id, this.doc);
    if (el) {
      el.classList.add("is-closing");
      window.setTimeout(() => { el.classList.remove("is-closing", "is-open"); }, 260);
    }
    const i = this.modalStack.lastIndexOf(key === "leaderboard" ? "leaderboard" : key);
    if (i >= 0) this.modalStack.splice(i, 1);
    const j = this.modalStack.lastIndexOf("board");
    if (key === "leaderboard" && j >= 0) this.modalStack.splice(j, 1);
  }

  _closeTop() {
    const top = this.modalStack[this.modalStack.length - 1];
    if (!top) return;
    this.closeScreen(top);
  }

  closeAllModals() {
    ["howto", "pause", "results", "board", "settings"].forEach((key) => {
      const el = $("screen-" + key, this.doc);
      if (el) el.classList.remove("is-open", "is-closing");
    });
    this.modalStack = [];
  }

  get blocking() {
    return this.modalStack.length > 0;
  }

  /* --------------------------------- boot ---------------------------------- */

  /**
   * r = 0..1, labelKey = one of loading_assets / loading_world / loading_audio /
   * loading_ready / loading_done. The serpent body strokes itself along the
   * wavy path; the head rides the same curve via getPointAtLength().
   */
  setLoadingProgress(r, labelKey) {
    const v = clamp01(r);
    const gauge = this.nodes["boot-gauge"];
    if (gauge) {
      gauge.style.setProperty("--boot-p", String(v));
      const path = this.doc.getElementById("serpentBody");
      const head = this.nodes["boot-head"];
      if (path && head) {
        try {
          const total = path.getTotalLength ? path.getTotalLength() : 1000;
          const p = path.getPointAtLength(Math.max(0, Math.min(total, total * v)));
          // viewBox is 1000 x 120 with 10/6 px CSS padding on the svg box
          head.style.setProperty("--boot-hx", String(clamp01(p.x / 1000)));
          head.style.setProperty("--boot-hy", String(clamp01(p.y / 120)));
        } catch (e) { /* head simply stays put if path metrics are unavailable */ }
      }
      gauge.classList.toggle("is-complete", v >= 0.999);
    }
    const pct = this.nodes["boot-pct"];
    if (pct) pct.textContent = Math.round(v * 100) + "%";
    if (labelKey) {
      this._bootLabelKey = labelKey;
      const label = this.nodes["boot-label"];
      if (label) label.textContent = this.t(labelKey);
    }
    if (v >= 0.999) {
      const label = this.nodes["boot-label"];
      if (label) label.textContent = this.t("loading_done");
      this._stopTips();
    }
  }

  _startTips() {
    if (this._tipTimer || !this.nodes["boot-tip"]) return;
    this._tipTimer = window.setInterval(() => {
      const el = this.nodes["boot-tip"];
      if (!el) return;
      el.classList.add("is-swapping");
      window.setTimeout(() => {
        this._tipIndex = (this._tipIndex + 1) % 4;
        el.textContent = this.t("loading_tip_" + (this._tipIndex + 1));
        el.classList.remove("is-swapping");
      }, 380);
    }, 5200);
  }

  _stopTips() {
    if (this._tipTimer) { window.clearInterval(this._tipTimer); this._tipTimer = 0; }
  }

  /* --------------------------------- menu ---------------------------------- */

  setMode(mode, levelIndex) {
    if (mode) this.mode = mode;
    if (typeof levelIndex === "number") this.levelIndex = levelIndex;
    const cards = this.doc.querySelectorAll("#mode-picker .mode-card");
    if (cards) {
      cards.forEach((card) => {
        const on = card.getAttribute("data-mode") === this.mode;
        card.classList.toggle("is-active", on);
        card.setAttribute("aria-checked", String(on));
      });
    }
    const play = $("btn-play", this.doc);
    if (play) {
      const sub = play.querySelector(".btn-copy small");
      if (sub) sub.textContent = this.t(this.mode === "campaign" ? "levels_bed" : "menu_play_sub",
        this.mode === "campaign" ? { n: this.levelIndex + 1 } : undefined);
    }
    this.renderLevelSelect();
    return this.mode;
  }

  _renderModeLabels() {
    const cards = this.doc.querySelectorAll("#mode-picker .mode-card");
    if (!cards) return;
    const modes = this.get("MODES", []) || [];
    cards.forEach((card) => {
      const id = card.getAttribute("data-mode");
      const nameEl = card.querySelector(".mode-name");
      const descEl = card.querySelector(".mode-desc");
      const fromCfg = modes.find((m) => ((m && m.id) || m) === id);
      const nameKey = (fromCfg && fromCfg.nameKey) || "mode_" + id;
      if (nameEl) nameEl.textContent = this.t(nameKey);
      if (descEl) descEl.textContent = this.t("mode_" + id + "_sub");
    });
  }

  /** campaign level select; uses config.LEVELS when the engine agent has landed it */
  renderLevelSelect(options) {
    const host = this.nodes["level-select"];
    if (!host) return;
    const cfgLevels = this.get("LEVELS", null);
    const levels = Array.isArray(cfgLevels) ? cfgLevels : null;
    const total = levels ? levels.length : 10;
    const unlocked = (options && options.isUnlocked) || this._unlockFn || null;
    const cleared = (options && options.cleared) || this._cleared || null;
    host.innerHTML = "";
    for (let i = 0; i < total; i++) {
      const level = levels ? levels[i] : null;
      const isBoss = !!(level && level.boss) || (i + 1) % 5 === 0 && !level;
      const locked = unlocked ? !unlocked(i, level) : false;
      const done = cleared ? cleared(i, level) : false;
      const btn = this.doc.createElement("button");
      btn.type = "button";
      btn.className = "lvl" +
        (locked ? " is-locked" : "") +
        (done ? " is-cleared" : "") +
        (isBoss ? " is-boss" : "") +
        (i === this.levelIndex && this.mode === "campaign" ? " is-current" : "");
      btn.setAttribute("role", "listitem");
      btn.dataset.levelIndex = String(i);
      const nameKey = level && level.nameKey ? level.nameKey : null;
      const label = nameKey ? this.t(nameKey) : this.t("levels_bed", { n: i + 1 });
      btn.innerHTML =
        '<span class="lvl-num">' + (i + 1) + "</span>" +
        '<small>' + esc(label.length > 12 ? label.slice(0, 11) + "…" : label) + "</small>" +
        (isBoss ? '<span class="lvl-skull" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 11a6 6 0 1 1 12 0v3H6z"/><circle cx="9.5" cy="11" r="1.2" fill="currentColor"/><circle cx="14.5" cy="11" r="1.2" fill="currentColor"/></svg></span>' : "");
      btn.title = label;
      btn.setAttribute("aria-label", label + (locked ? " — " + this.t("levels_locked") : ""));
      this._click(btn, () => {
        if (locked) { this.toast(this.t("levels_locked")); return; }
        this.setMode("campaign", i);
        this._fire("onStart", "campaign", i);
      });
      host.appendChild(btn);
    }
    const progress = this.nodes["levels-progress"];
    if (progress) {
      const doneCount = cleared ? Array.from({ length: total }, (_, i) => (cleared(i, levels ? levels[i] : null) ? 1 : 0)).reduce((a, b) => a + b, 0) : 0;
      progress.textContent = this.t("levels_progress", { n: doneCount, max: total });
    }
  }

  /** main.js may feed menu stats / unlock state; all optional */
  setMenuStats(stats) {
    const s = stats || {};
    if (this.nodes["stat-best"]) this.nodes["stat-best"].textContent = String(s.best != null ? s.best : 0);
    if (this.nodes["stat-length"]) this.nodes["stat-length"].textContent = String(s.longest != null ? s.longest : (s.length || 3));
    if (this.nodes["stat-cleared"]) {
      this.nodes["stat-cleared"].textContent = (s.cleared != null ? s.cleared : 0) + " / " + (s.total != null ? s.total : 10);
    }
    if (this.nodes["stat-xp"]) {
      this.nodes["stat-xp"].textContent = s.rankLabel || ("Lv " + (s.level != null ? s.level : 1));
    }
  }

  setLevelState(fn) {
    if (typeof fn === "function") { this._unlockFn = fn; this.renderLevelSelect({ isUnlocked: fn, cleared: this._cleared }); }
  }

  setCleared(fn) {
    if (typeof fn === "function") { this._cleared = fn; this.renderLevelSelect({ isUnlocked: this._unlockFn, cleared: fn }); }
  }

  setName(name) {
    const v = name == null ? "" : String(name);
    if (this.nodes["name-input"]) {
      this.nodes["name-input"].value = v;
      const shell = this.nodes["name-input"].closest(".field-shell");
      if (shell) shell.classList.toggle("is-filled", v.trim().length > 0);
    }
    this._name = v;
    return this;
  }

  getName() {
    const raw = this.nodes["name-input"] ? this.nodes["name-input"].value : (this._name || "");
    const trimmed = String(raw || "").trim();
    return trimmed.length ? trimmed : this.t("menu_name_guest");
  }

  /* --------------------------------- HUD ----------------------------------- */

  setHud(state) {
    if (!state) return;
    this.lastHud = state;
    const n = this.nodes;

    if (n.score) {
      const next = String(state.score != null ? state.score : 0);
      if (n.score.textContent !== next) {
        n.score.textContent = next;
        n.score.classList.remove("is-bump");
        void n.score.offsetWidth;
        n.score.classList.add("is-bump");
      }
    }

    if (n["level-pill"]) {
      const modeId = state.mode || this.mode || "classic";
      const lvl = state.level || null;
      let label;
      if (modeId === "campaign") {
        const idx = (state.levelIndex != null ? state.levelIndex : this.levelIndex) + 1;
        label = lvl && lvl.nameKey ? this.t(lvl.nameKey) : this.t("levels_bed", { n: idx });
      } else {
        label = this.t("mode_" + modeId);
      }
      n["level-pill"].textContent = label;
      n["level-pill"].classList.toggle("is-boss", !!state.boss || !!(lvl && lvl.boss));
    }

    if (n["hud-speed"]) {
      const ms = Math.round(state.tickMs || this.get("RULES", { baseTickMs: 100 }).baseTickMs || 100);
      n["hud-speed"].textContent = ms + "ms";
    }
    if (n["hud-length"]) {
      n["hud-length"].textContent = String(state.serpent ? state.serpent.length : (state.length || 3));
    }
    if (n["hud-best"]) n["hud-best"].textContent = String(state.best != null ? state.best : 0);

    /* vine growth: campaign counts fruit toward the bed target, classic shows
       the run to the next speed-up (five fruits, original rule) */
    const vine = n["progress-vine"];
    if (vine) {
      const rules = this.get("RULES", { speedEvery: 5 });
      const eaten = state.foodsEaten != null ? state.foodsEaten : (state.score || 0);
      const target = state.level && state.level.targetFood ? state.level.targetFood : null;
      let ratio, label;
      if (target) {
        ratio = clamp01(eaten / target);
        label = this.t("hud_target", { eaten: Math.min(eaten, target), target });
      } else {
        const every = rules.speedEvery || 5;
        ratio = (eaten % every) / every;
        label = this.t("hud_next_pace", { n: eaten === 0 ? every : (every - (eaten % every)) || every });
      }
      vine.style.setProperty("--vine-p", String(ratio));
      vine.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
      vine.dataset.tier = String(ratio >= 0.99 ? 3 : ratio >= 0.66 ? 2 : ratio >= 0.3 ? 1 : 0);
      vine.classList.toggle("is-full", ratio >= 0.99);
      if (n["vine-label"]) n["vine-label"].textContent = label;
    }

    this._renderBuffs(state.effects || []);
    this.setBossBar(state.boss || null);

    if (this.screen === "game" && this.modalStack.indexOf("pause") >= 0) this._fillPause(state);
  }

  _renderBuffs(effects) {
    const host = this.nodes["buff-row"];
    if (!host) return;
    const list = Array.isArray(effects) ? effects : [];
    const seen = new Set();
    list.forEach((eff) => {
      const id = eff.id || eff.type;
      seen.add(id);
      let chip = host.querySelector('[data-buff="' + CSS.escape(id) + '"]');
      if (!chip) {
        chip = this.doc.createElement("span");
        chip.className = "buff buff-" + (eff.type || "slow");
        chip.dataset.buff = id;
        chip.innerHTML =
          '<span class="buff-glyph">' + buffGlyph(eff.type) + "</span>" +
          '<span class="buff-name">' + esc(this.t("buff_" + (eff.type || "slow"))) + "</span>" +
          '<span class="buff-time">0</span>';
        host.appendChild(chip);
      }
      const total = eff.msTotal || eff.ms || 1;
      const left = Math.max(0, eff.msLeft != null ? eff.msLeft : 0);
      chip.style.setProperty("--buff-p", String(clamp01(left / total)));
      chip.querySelector(".buff-time").textContent = (left / 1000).toFixed(1) + "s";
    });
    Array.from(host.children).forEach((chip) => {
      if (seen.has(chip.dataset.buff)) return;
      if (!chip.classList.contains("is-expires")) chip.classList.add("is-expires");
      if (chip.dataset.dying !== "1") {
        chip.dataset.dying = "1";
        window.setTimeout(() => chip.remove(), 460);
      }
    });
  }

  /* ------------------------------- boss bar -------------------------------- */

  setBossBar(boss) {
    const bar = this.nodes["boss-bar"];
    if (!bar) return;
    if (!boss) {
      if (this.bossVisible) {
        bar.classList.add("is-down");
        window.setTimeout(() => { bar.hidden = true; }, 380);
        this.bossVisible = false;
      }
      return;
    }
    if (bar.hidden) {
      bar.hidden = false;
      bar.classList.remove("is-down");
    }
    this.bossVisible = true;
    const hpMax = boss.hpMax || boss.maxHp || 1;
    const ratio = clamp01((boss.hp || 0) / hpMax);
    bar.style.setProperty("--boss-p", String(ratio));
    if (this.nodes["boss-fill"]) this.nodes["boss-fill"].style.setProperty("--boss-p", String(ratio));
    const bosses = this.get("BOSSES", null);
    const meta = bosses && boss.id ? bosses[boss.id] : null;
    const nameEl = this.nodes["boss-name"];
    if (nameEl) nameEl.textContent = (meta && meta.name) || boss.name || this.t("boss_default_name");
    const phaseEl = this.nodes["boss-phase"];
    if (phaseEl) {
      /* 阶段 = 血量档位（暴君按剩余生命进入 I / II / III 形态） */
      const tier = ratio > 0.66 ? 1 : ratio > 0.33 ? 2 : 3;
      phaseEl.textContent = this.t("boss_phase", { n: roman(tier) });
    }
    bar.classList.toggle("is-telegraph", !!(boss.telegraph && boss.telegraph.cells && boss.telegraph.cells.length));
  }

  /* ------------------------------- results -------------------------------- */

  showResults(payload) {
    const p = payload || {};
    this.lastResults = p;
    const n = this.nodes;

    const cleared = !!p.levelCleared;
    const title = n["results-title"];
    if (title) {
      title.textContent = this.t(p.score > 0 || cleared ? (cleared ? "results_clear" : "results_over") : "results_fail");
      title.classList.toggle("is-clear", cleared);
      title.classList.toggle("is-fail", !cleared);
    }
    if (n["res-score"]) n["res-score"].textContent = String(p.score != null ? p.score : 0);
    if (n["res-best"]) n["res-best"].textContent = String(p.best != null ? p.best : 0);
    if (n["res-length"]) n["res-length"].textContent = String(p.length != null ? p.length : 3);
    const modeId = p.mode || this.mode || "classic";
    if (n["res-level"]) {
      if (modeId === "campaign") {
        const idx = (p.levelIndex != null ? p.levelIndex : this.levelIndex) + 1;
        const lvl = p.level || (Array.isArray(this.get("LEVELS", null)) ? this.get("LEVELS", [])[idx - 1] : null);
        n["res-level"].textContent = lvl && lvl.nameKey ? this.t(lvl.nameKey) : this.t("levels_bed", { n: idx });
      } else {
        n["res-level"].textContent = this.t("results_none");
      }
    }
    if (n["res-mode"]) n["res-mode"].textContent = this.t("mode_" + modeId);
    if (n["res-cause"]) n["res-cause"].textContent = this.t("cause_" + (p.cause || "unknown"));
    if (n["res-rank"]) n["res-rank"].textContent = p.rank ? this.t("results_rank_value", { n: p.rank }) : this.t("results_none");

    const badge = n["results-newbest"];
    if (badge) {
      badge.hidden = !p.isNewBest;
      badge.textContent = this.t("results_newbest");
    }

    /* length ring: 40 segments reads as a full coil */
    const ring = n["res-ring"];
    if (ring) {
      const ratio = clamp01((p.length || 3) / 40);
      ring.style.setProperty("--ring-p", String(ratio));
      if (n["res-ring-num"]) n["res-ring-num"].textContent = String(p.length != null ? p.length : 3);
    }

    const tip = $("results-tip", this.doc);
    if (tip) tip.textContent = this.t(cleared ? "results_tip_3" : "results_tip_" + (1 + (Math.floor(Math.random() * 3))));

    const next = $("btn-next-level", this.doc);
    if (next) next.hidden = !(p.hasNext || (cleared && modeId === "campaign"));

    /* revive slot: main.js / ads bridge can mount a card, we provide the frame */
    const slot = n["revive-slot"];
    if (slot) {
      slot.innerHTML = "";
      if (p.canRevive) {
        const card = this.doc.createElement("div");
        card.className = "revive-card";
        card.innerHTML =
          '<div><strong>' + esc(this.t("ad_revive_title")) + "</strong>" +
          '<p>' + esc(this.t("ad_revive_body")) + "</p></div>";
        const yes = this.doc.createElement("button");
        yes.type = "button";
        yes.className = "btn btn-amber";
        yes.textContent = this.t("ad_revive_yes");
        this._click(yes, () => { slot.innerHTML = ""; this._fire("onRevive"); });
        const no = this.doc.createElement("button");
        no.type = "button";
        no.className = "btn btn-quiet";
        no.textContent = this.t("ad_revive_no");
        this._click(no, () => { slot.innerHTML = ""; });
        card.appendChild(yes);
        card.appendChild(no);
        slot.appendChild(card);
      }
    }

    this.showScreen("results");
    return this;
  }

  /** lets the ads bridge own the revive slot without touching my DOM internals */
  setReviveRequest(node) {
    const slot = this.nodes["revive-slot"];
    if (!slot) return;
    slot.innerHTML = "";
    if (node) slot.appendChild(node);
  }

  _fillPause(state) {
    const n = this.nodes;
    if (n["pause-score"]) n["pause-score"].textContent = String(state.score != null ? state.score : 0);
    if (n["pause-length"]) n["pause-length"].textContent = String(state.serpent ? state.serpent.length : 3);
    if (n["pause-speed"]) n["pause-speed"].textContent = Math.round(state.tickMs || 100) + "ms";
  }

  /* ------------------------------ leaderboard ------------------------------ */

  renderLeaderboard(list) {
    const rows = Array.isArray(list) ? list.slice() : [];
    this.board = rows;
    rows.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    this._paintList(this.nodes["board-list"], rows, MAX_BOARD_ROWS, false);
    this._paintList(this.nodes["board-preview"], rows, MAX_PREVIEW_ROWS, true);
    const empty = this.nodes["board-empty"];
    if (empty) empty.hidden = rows.length > 0;
    const emptyPrev = this.nodes["board-preview-empty"];
    if (emptyPrev) emptyPrev.hidden = rows.length > 0;
    return this;
  }

  _paintList(host, rows, limit, compact) {
    if (!host) return;
    host.innerHTML = "";
    rows.slice(0, limit).forEach((row, i) => host.appendChild(this._rowNode(row, i + 1, compact)));
  }

  _rowNode(row, no, compact) {
    const li = this.doc.createElement("li");
    if (no === 1) li.classList.add("top1");
    else if (no === 2) li.classList.add("top2");
    else if (no === 3) li.classList.add("top3");
    li.dataset.score = String(row.score != null ? row.score : 0);
    if (row.at) li.dataset.at = String(row.at);
    const mode = row.mode ? this.t("mode_" + row.mode) : "";
    li.innerHTML =
      '<span class="board-no">' + no + "</span>" +
      '<span class="board-name">' + esc(row.name || this.t("menu_name_guest")) + "</span>" +
      '<span class="board-mode">' + esc(mode) + "</span>" +
      '<span class="board-score">' + esc(String(row.score != null ? row.score : 0)) + "</span>";
    if (compact) { const m = li.querySelector(".board-mode"); if (m) m.remove(); }
    return li;
  }

  /**
   * Original behaviour: walk the list, insert before the first smaller score
   * (or append), animate the slide-down, then renumber every NO.
   */
  addLeaderRow(row) {
    if (!row) return 0;
    const entry = {
      name: row.name || this.getName(),
      score: Number(row.score) || 0,
      mode: row.mode || this.mode,
      at: row.at || Date.now()
    };
    this.board.push(entry);
    this.board.sort((a, b) => b.score - a.score);
    if (this.board.length > MAX_BOARD_ROWS) this.board = this.board.slice(0, MAX_BOARD_ROWS);

    const host = this.nodes["board-list"];
    let rank = this.board.findIndex((r) => r.at === entry.at) + 1;
    if (rank < 1) rank = this.board.length;

    if (host) {
      const score = entry.score;
      const items = Array.from(host.querySelectorAll("li"));
      const newNode = this._rowNode(entry, rank, false);
      newNode.classList.add("is-new");
      let inserted = false;
      for (let i = 0; i < items.length; i++) {
        if (Number(items[i].dataset.score || 0) < score) {
          items.forEach((li) => { if (!li.classList.contains("is-new")) li.classList.add("is-shift"); });
          host.insertBefore(newNode, items[i]);
          inserted = true;
          break;
        }
      }
      if (!inserted) {
        items.forEach((li) => { if (!li.classList.contains("is-new")) li.classList.add("is-shift"); });
        host.appendChild(newNode);
      }
      window.setTimeout(() => {
        Array.from(host.querySelectorAll("li")).forEach((li) => li.classList.remove("is-shift"));
      }, 460);
      // renumber, mirroring the original's $.each('.NO')
      Array.from(host.querySelectorAll("li")).forEach((li, i) => {
        const no = li.querySelector(".board-no");
        if (no) no.textContent = String(i + 1);
        li.classList.toggle("top1", i === 0);
        li.classList.toggle("top2", i === 1);
        li.classList.toggle("top3", i === 2);
      });
      while (host.children.length > MAX_BOARD_ROWS) host.removeChild(host.lastElementChild);
      const empty = this.nodes["board-empty"];
      if (empty) empty.hidden = host.children.length > 0;
    }
    this._paintList(this.nodes["board-preview"], this.board, MAX_PREVIEW_ROWS, true);
    const emptyPrev = this.nodes["board-preview-empty"];
    if (emptyPrev) emptyPrev.hidden = this.board.length > 0;
    return rank;
  }

  /* --------------------------------- toast -------------------------------- */

  toast(keyOrText, ms) {
    const host = this.nodes["toast-host"];
    const text = this.isKey(keyOrText) ? this.t(keyOrText) : String(keyOrText == null ? "" : keyOrText);
    if (!host || !text) return null;
    const el = this.doc.createElement("div");
    el.className = "toast";
    el.textContent = text;
    host.appendChild(el);
    const life = Math.max(900, Number(ms) || 2400);
    const timer = window.setTimeout(() => {
      el.classList.add("is-out");
      window.setTimeout(() => el.remove(), 420);
      this._toastTimers.delete(timer);
    }, life);
    this._toastTimers.add(timer);
    while (host.children.length > 4) host.firstElementChild.remove();
    return el;
  }

  /* -------------------------------- settings ------------------------------- */

  applySettings(settings) {
    this.settings = Object.assign({}, this.settings, settings || {});
    this._syncSettingsUI();
    return this.settings;
  }

  _syncSettingsUI() {
    const n = this.nodes;
    const s = this.settings;
    const range = (el, out, value) => {
      if (!el) return;
      const pct = Math.round(clamp01(value) * 100);
      el.value = String(pct);
      el.style.setProperty("--range-fill", pct + "%");
      if (out) out.textContent = pct + "%";
    };
    range(n["set-bgm"], n["set-bgm-val"], s.bgm);
    range(n["set-sfx"], n["set-sfx-val"], s.sfx);
    if (n["set-quality"]) n["set-quality"].value = s.quality || "auto";
    const shake = n["set-shake"];
    if (shake) {
      shake.setAttribute("data-on", String(!!s.shake));
      shake.setAttribute("aria-checked", String(!!s.shake));
      shake.textContent = this.t(s.shake ? "set_on" : "set_off");
    }
  }

  /* ------------------------------ overlays -------------------------------- */

  showDomain(info) {
    const el = $("overlay-domain", this.doc);
    if (!el) return;
    const body = this.nodes["domain-body"];
    const delayMs = (info && (info.delayMs != null ? info.delayMs : info.delay)) || 3000;
    if (body) body.textContent = this.t("domain_body", { n: Math.max(1, Math.round(delayMs / 1000)) });
    const host = this.nodes["domain-host"];
    if (host) host.textContent = info && info.host ? info.host : "-";
    el.classList.add("is-open");
  }

  updateDomain(secondsLeft) {
    const body = this.nodes["domain-body"];
    if (body) body.textContent = this.t("domain_body", { n: Math.max(0, secondsLeft) });
  }

  showAd(text) {
    const el = $("overlay-ad", this.doc);
    if (!el) return;
    el.classList.add("is-open");
    const t = this.nodes["ad-text"];
    if (t) t.textContent = text ? (this.isKey(text) ? this.t(text) : text) : this.t("ad_playing");
  }

  hideAd() {
    const el = $("overlay-ad", this.doc);
    if (el) el.classList.remove("is-open");
  }

  showFatal(message) {
    const el = $("fatal", this.doc);
    if (!el) return;
    const msg = this.nodes["fatal-msg"];
    if (msg && message) msg.textContent = String(message);
    el.classList.add("is-open");
  }

  /** tutorial chrome: the guide canvas draws the art, this shows the buttons */
  setTutorialVisible(visible) {
    const host = this.nodes["tut-controls"];
    if (host) host.hidden = !visible;
    if (this.nodes["guide"]) this.nodes["guide"].style.opacity = visible ? "1" : "";
  }

  setHint(keyOrText) {
    const el = this.nodes["game-hint"];
    if (!el) return;
    if (!keyOrText) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = this.isKey(keyOrText) ? this.t(keyOrText) : String(keyOrText);
  }
}

/* ------------------------------- helpers --------------------------------- */

function buffGlyph(type) {
  const paths = {
    slow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h10M7 21h10M8 3c0 5 4 6 4 9s-4 4-4 9M16 3c0 5-4 6-4 9s4 4 4 9"/></svg>',
    magnet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 4v8a6 6 0 0 0 12 0V4M6 4H2m4 0h4m8 0h4m-4 0h-4M6 12h4m4 0h4"/></svg>',
    phase: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12c3-6 13-6 16 0-3 6-13 6-16 0z"/><path d="M9 5l-2 14M17 5l-2 14"/></svg>',
    ghost: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 19V11a7 7 0 0 1 14 0v8l-3-2-2 2-2-2-2 2z"/><circle cx="10" cy="11" r="1" fill="currentColor"/><circle cx="14" cy="11" r="1" fill="currentColor"/></svg>'
  };
  return paths[type] || paths.slow;
}

function roman(n) {
  const map = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  let v = Math.max(1, Math.min(20, Math.round(n || 1)));
  for (const [value, sym] of map) {
    while (v >= value) { out += sym; v -= value; }
  }
  return out || "I";
}

export default UIManager;
