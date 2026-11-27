/**
 * SERPINA · TutorialDirector — gameplay-guidance layer on the #guide canvas
 * ---------------------------------------------------------------------------
 * Contract §7. Step-by-step first-run tutorial with painted gesture demos
 * (desktop: an engraved keyboard whose pressed arrow lights up while a miniature
 * serpent turns; mobile: a hand-painted finger tracing a swipe arc), speech-bubble
 * copy per step, skip / replay affordances and realtime cues (breathing vine halo
 * on fresh food, warning pulse on a first obstacle, an engraved arrow toward the
 * exit/target, red telegraph styling on boss wind-ups).
 *
 * Everything here is drawn as designed artwork with real animation phases —
 * Path2D + gradients + noise, no rectangles-with-text, no blinking labels.
 *
 * Progressive disclosure: the step fades out smoothly the moment the player
 * actually performs the action (keys/swipe are watched locally, engine events can
 * be forwarded with onEngineEvent). `?tutorial=0` (verify mode) makes start()
 * jump straight to idle.
 */

import * as CFG from "../../config/game.config.js";

/* every text key this module renders — merged into UI_TEXT_KEYS by ui.js */
export const TUTORIAL_TEXT_KEYS = [
  "tutorial_title",
  "tutorial_sub",
  "tut_step_of",
  "tut_skip",
  "tut_replay",
  "tut_hint_keys",
  "tut_hint_swipe",
  "tut_hint_eat",
  "tut_hint_pause",
  "tut_hint_die",
  "tut_turn_title",
  "tut_turn_body",
  "tut_swipe_title",
  "tut_swipe_body",
  "tut_eat_title",
  "tut_eat_body",
  "tut_pause_title",
  "tut_pause_body",
  "tut_die_title",
  "tut_die_body",
  "tut_cue_food",
  "tut_cue_obstacle",
  "tut_cue_target",
  "tut_cue_boss",
  "tut_cue_power",
  "tut_done_title",
  "tut_done_body",
  "tut_cap_keys",
  "tut_cap_swipe",
  "tut_cap_eat",
  "tut_cap_pause",
  "tut_cap_die",
  "tut_plate_pause",
  "tut_plate_ledger"
];

/* keys whose copy lives in locales.js under a slightly different name —
   tried in order, so the guide localises as soon as the pack has either one. */
const KEY_ALIASES = {
  tut_kicker: ["tutorial_title", "tutorial_sub"],
  tut_step_of: ["tut_step"],
  tut_done_title: ["tut_done"],
  tut_done_body: ["tut_again"],
  tut_skip: ["tut_skip"],
  tut_replay: ["tut_replay", "tut_again"]
};

const FALLBACK = {
  tut_kicker: "How to play",
  tut_step_of: "Step {n} of {max}",
  tut_skip: "Skip",
  tut_replay: "Replay",
  tut_hint_keys: "Press an arrow key to turn — the serpent never reverses into itself.",
  tut_hint_swipe: "Swipe anywhere on the glass to turn.",
  tut_hint_eat: "Steer onto a fruit: +1 score, +1 segment.",
  tut_hint_pause: "Space, P or the brass button pauses the greenhouse.",
  tut_hint_die: "Glass walls, stones and your own coil are fatal.",
  tut_turn_title: "Steer the serpent",
  tut_turn_body: "Arrow keys or WASD turn it one bed at a time. A turn straight back on itself is ignored — plan the corner before you reach it.",
  tut_swipe_title: "Swipe on the glass",
  tut_swipe_body: "On a phone, swipe anywhere across the terrarium — or tap the brass direction pad. One swipe, one heading.",
  tut_eat_title: "Eat to grow",
  tut_eat_body: "Every fruit is one point and one new body segment. Five fruits in, the tick shortens by 10 ms — the pace climbs all game.",
  tut_pause_title: "Breathe with Space",
  tut_pause_body: "Space or P freezes the terrarium instantly; the brass pause button does the same on a phone.",
  tut_die_title: "Fate and records",
  tut_die_body: "Hit the glass, a stone or your own coil and the run ends. Your score slides into the leaderboard by rank.",
  tut_cue_food: "Fresh fruit",
  tut_cue_obstacle: "Mind the stone",
  tut_cue_target: "Head here",
  tut_cue_boss: "Wind-up!",
  tut_cue_power: "Pick it up",
  tut_done_title: "You are ready",
  tut_done_body: "The greenhouse is yours. Grow long, turn early.",
  tut_cap_keys: "one bed per tick · no 180° turns",
  tut_cap_swipe: "swipe up · the coil answers",
  tut_cap_eat: "five fruits · one pace step",
  tut_cap_pause: "the terrarium waits for you",
  tut_cap_die: "glass, stones and your own coil end the run",
  tut_plate_pause: "PAUSE",
  tut_plate_ledger: "leaderboard"
};

/* inline step plan used until config/game.config.js exports TUTORIAL_STEPS */
const DEFAULT_STEPS = [
  { id: "turn", titleKey: "tut_turn_title", bodyKey: "tut_turn_body", hintKey: "tut_hint_keys", demo: "keys", ms: 7600 },
  { id: "swipe", titleKey: "tut_swipe_title", bodyKey: "tut_swipe_body", hintKey: "tut_hint_swipe", demo: "swipe", ms: 6600 },
  { id: "eat", titleKey: "tut_eat_title", bodyKey: "tut_eat_body", hintKey: "tut_hint_eat", demo: "eat", ms: 7200 },
  { id: "pause", titleKey: "tut_pause_title", bodyKey: "tut_pause_body", hintKey: "tut_hint_pause", demo: "pause", ms: 6400 },
  { id: "die", titleKey: "tut_die_title", bodyKey: "tut_die_body", hintKey: "tut_hint_die", demo: "die", ms: 7200 }
];

const DIRS = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1]
};

const TAU = Math.PI * 2;

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(t) { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); }
function easeOutBack(t) { const c1 = 1.70158; const x = clamp(t, 0, 1); return 1 + (c1 + 1) * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }

export class TutorialDirector {
  constructor(overlayCanvas, options) {
    const opts = options || {};
    this.canvas = overlayCanvas || null;
    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.i18n = opts.i18n || null;
    this.config = opts.config || {};
    this.CFG = CFG;
    this.isTouch = opts.isTouch != null
      ? !!opts.isTouch
      : (() => {
          try { return window.matchMedia("(pointer: coarse)").matches; } catch (e) { return false; }
        })();

    this.stage = { w: 1080, h: 800 };
    this.cell = 20;
    this._readConfig();

    this.steps = this._steps();
    this.index = -1;
    this.active = false;
    this.idle = true;
    this.finished = false;
    this.time = 0;
    this.stepElapsed = 0;
    this.demoClock = 0;
    this.fade = 0;              // 0..1 overlay opacity (animates in/out)
    this.targetFade = 0;
    this.cues = [];
    this.bursts = [];
    this.ripples = [];
    this._raf = 0;
    this._last = 0;
    this._dpr = 1;
    this._view = { scale: 1, ox: 0, oy: 0, w: 0, h: 0 };
    this._actions = Object.create(null);
    this._listeners = [];
    this.verifyMode = false;

    try {
      const q = new URLSearchParams(window.location.search);
      this.verifyMode = q.get("tutorial") === "0";
    } catch (e) { /* ignore */ }

    this.resize();
    this._watch();
  }

  _readConfig() {
    const GRID = this.get("GRID", null);
    const STAGE = this.get("STAGE", null);
    if (GRID && GRID.cols && GRID.rows && GRID.cell) {
      this.grid = { cols: GRID.cols, rows: GRID.rows };
      this.cell = GRID.cell;
    } else {
      this.grid = { cols: 54, rows: 40 };
      this.cell = 20;
    }
    if (STAGE && STAGE.w && STAGE.h) this.stage = { w: STAGE.w, h: STAGE.h };
    this.theme = this.get("THEME", {
      amber: "#FFC400", amberDeep: "#D4A509", moss: "#2F5D3A", mossDeep: "#12261A",
      bark: "#3A2A18", jade: ["#0B3D2E", "#1C7A4B", "#5FD38A"]
    });
  }

  get(key, fallback) {
    const v = CFG[key] !== undefined ? CFG[key] : this.config[key];
    return v === undefined || v === null ? fallback : v;
  }

  _steps() {
    const cfg = this.get("TUTORIAL_STEPS", null);
    const list = Array.isArray(cfg) && cfg.length ? cfg.map((s) => {
      const id = s.id || "step";
      const demo = s.demo || (id === "turn" ? "keys" : id === "die" ? "die" : id);
      return {
        id,
        titleKey: s.titleKey || "tut_" + id + "_title",
        bodyKey: s.bodyKey || "tut_" + id + "_body",
        hintKey: s.hintKey || "tut_hint_" + demo,
        demo,
        ms: s.ms || 6800
      };
    }) : DEFAULT_STEPS.slice();
    if (this.isTouch) {
      list.forEach((s) => { if (s.demo === "keys") s.demo = "swipe"; });
    }
    return list;
  }

  t(key, vars) {
    if (!key) return "";
    let out = null;
    const i = this.i18n;
    if (i && typeof i.t === "function") {
      const tried = [key].concat(KEY_ALIASES[key] || []);
      for (const k of tried) {
        try { const s = i.t(k, vars); if (s != null && s !== k) { out = s; break; } } catch (e) { /* ignore */ }
      }
    }
    if (out == null) {
      const fb = FALLBACK[key];
      out = fb != null ? interpolate(fb, vars) : key;
    }
    return String(out);
  }

  /* ------------------------------- lifecycle ------------------------------ */

  /**
   * start({ instant }) — instant:true (or ?tutorial=0) drops straight to idle so
   * headless verification never waits on the guide layer.
   */
  start(opts) {
    const o = opts || {};
    if (o.instant || this.verifyMode && o.instant !== false) {
      this.stop();
      this.idle = true;
      this.active = false;
      this.targetFade = 0;
      this.fade = 0;
      this.index = -1;
      this.clear();
      return this;
    }
    this._ensureLoop();
    this.active = true;
    this.idle = false;
    this.finished = false;
    this.index = 0;
    this.stepElapsed = 0;
    this.demoClock = 0;
    this.targetFade = 1;
    this.time = 0;
    this._emitControls(true);
    return this;
  }

  replay() {
    return this.start({ instant: false });
  }

  next() {
    if (!this.steps.length) return this.stop();
    if (this.index >= this.steps.length - 1) {
      this._showDoneCard();
      return this;
    }
    this.index += 1;
    this.stepElapsed = 0;
    this.demoClock = 0;
    this._pulseRipple();
    return this;
  }

  skip() {
    this.active = false;
    this.targetFade = 0;
    this._emitControls(false);
    this.idle = true;
    this.finished = true;
    window.setTimeout(() => { if (!this.active) this.clear(); }, 520);
    return this;
  }

  stop() {
    this.active = false;
    this.targetFade = 0;
    this._emitControls(false);
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
    this.clear();
    return this;
  }

  /** main.js can forward engine events: {type:"turn"|"eat"|"pause"|"die"|...} */
  onEngineEvent(evt) {
    if (!evt) return;
    if (evt.type === "turn") this.complete("turn");
    else if (evt.type === "eat") { this.complete("eat"); this.cue("food", evt); }
    else if (evt.type === "powerup") this.cue("power", evt);
    else if (evt.type === "telegraph" || evt.type === "bossSpawn") this.cue("boss", evt);
    else if (evt.type === "die") this.complete("die");
    else if (evt.type === "levelup" || evt.type === "bossDown") this.cue("exit", evt);
  }

  /** progressive disclosure: mark an action as performed → that step fades out */
  complete(action) {
    if (!action) return;
    this._actions[action] = true;
    const step = this.steps[this.index];
    if (this.active && step && step.id === action) {
      this._holdMs = 420;
      window.setTimeout(() => {
        if (this.active && this.steps[this.index] === step) this.next();
      }, 480);
    }
  }

  /* --------------------------------- cues -------------------------------- */

  /**
   * cue(kind, worldPos) — kind: "food" | "obstacle" | "boss" | "exit" | "target" |
   * "power" | "pause" | "danger". worldPos may be stage px {x,y}, cells {col,row}
   * or an engine event. Cues live alongside the step demos and fade on their own.
   */
  cue(kind, worldPos, opts) {
    if (!kind) return null;
    const p = this._toWorld(worldPos);
    const entry = {
      kind: String(kind),
      x: p.x,
      y: p.y,
      t: 0,
      life: (opts && opts.life) || defaultCueLife(kind),
      size: (opts && opts.size) || 0,
      seed: Math.random() * 1000
    };
    // one instance per kind+cell keeps repeated events tidy
    const dup = this.cues.findIndex((c) => c.kind === entry.kind && Math.hypot(c.x - p.x, c.y - p.y) < this.cell * 0.6);
    if (dup >= 0) this.cues[dup] = entry;
    else this.cues.push(entry);
    if (this.cues.length > 8) this.cues.shift();
    this._ensureLoop();
    if (!this.active) { this.targetFade = Math.max(this.targetFade, 0.86); this.idle = false; }
    return entry;
  }

  clearCues(kind) {
    this.cues = kind ? this.cues.filter((c) => c.kind !== kind) : [];
  }

  _toWorld(pos) {
    if (!pos) return { x: this.stage.w / 2, y: this.stage.h / 2 };
    if (Array.isArray(pos)) return { x: num(pos[0], this.stage.w / 2), y: num(pos[1], this.stage.h / 2) };
    if (pos.col != null || pos.row != null) {
      return {
        x: num(pos.col, 0) * this.cell + this.cell / 2,
        y: num(pos.row, 0) * this.cell + this.cell / 2
      };
    }
    if (pos.world && (pos.world.col != null)) return this._toWorld(pos.world);
    return { x: num(pos.x, this.stage.w / 2), y: num(pos.y, this.stage.h / 2) };
  }

  /* -------------------------------- geometry ------------------------------- */

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = clamp(window.devicePixelRatio || 1, 1, this.isTouch ? 2 : 3);
    const w = Math.max(2, Math.round((rect.width || this.stage.w) * dpr));
    const h = Math.max(2, Math.round((rect.height || this.stage.h) * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this._dpr = dpr;
    const cssW = w / dpr;
    const cssH = h / dpr;
    const scale = Math.min(cssW / this.stage.w, cssH / this.stage.h);
    this._view = {
      scale,
      ox: (cssW - this.stage.w * scale) / 2,
      oy: (cssH - this.stage.h * scale) / 2,
      w: cssW,
      h: cssH
    };
  }

  /** maps stage logical coordinates (1080×800) into device pixels, contain-fit */
  _applyTransform(ctx) {
    const v = this._view;
    ctx.setTransform(v.scale * this._dpr, 0, 0, v.scale * this._dpr, v.ox * this._dpr, v.oy * this._dpr);
  }

  clear() {
    if (!this.ctx || !this.canvas) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /* --------------------------------- loop --------------------------------- */

  _ensureLoop() {
    if (this._raf) return;
    this._last = 0;
    const tick = (now) => {
      this._raf = requestAnimationFrame(tick);
      const dt = this._last ? clamp(now - this._last, 0, 50) : 16.7;
      this._last = now;
      this.frame(dt);
    };
    this._raf = requestAnimationFrame(tick);
  }

  /**
   * demoLoop(kind, dtMs) — public per contract: advance and paint one demo
   * (used by verification or by main.js when it drives the guide itself).
   */
  demoLoop(kind, dtMs) {
    const dt = clamp(dtMs || 16.7, 0, 50);
    this.demoClock += dt;
    this.time += dt;
    if (!this._raf) this._ensureLoop();
    if (kind && this.steps[this.index] && this.steps[this.index].demo !== kind) {
      this._forcedDemo = kind;
    }
    return this.demoClock;
  }

  /** frame(dtMs) — also exposed as tick(dtMs) so main.js can drive the guide
   *  from its own rAF loop instead of the internal one. */
  tick(dtMs) {
    return this.frame(dtMs);
  }

  frame(dtMs) {
    const dt = clamp(dtMs || 16.7, 0, 50);
    if (!this.ctx) return;
    this.time += dt;
    this.fade = lerp(this.fade, this.targetFade, clamp(dt / 260, 0, 1));

    const hasCues = this.cues.length > 0 || this.bursts.length > 0 || this.ripples.length > 0;
    if (this.fade < 0.004 && !this.active && !hasCues) {
      if (this.canvas.width && this.ctx) this.clear();
      this.idle = true;
      if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
      return;
    }

    if (this.active) {
      this.stepElapsed += dt;
      this.demoClock += dt;
      const step = this.steps[this.index];
      if (step && this.stepElapsed > step.ms && !this._holdMs) this.next();
      if (this._holdMs) this._holdMs -= dt;
    }

    // age cues / particles
    this.cues.forEach((c) => { c.t += dt; });
    this.cues = this.cues.filter((c) => c.t < c.life);
    this.bursts.forEach((p) => {
      p.t += dt;
      const k = p.t / 1000;
      p.x += p.vx * k * 0;
      p.y += p.vy * (dt / 1000) * 60 * 0.4;
      p.vx *= 0.98;
      p.vy *= 0.98;
    });
    if (this.bursts.length) this.bursts = this.bursts.filter((p) => p.t < p.life);
    this.ripples.forEach((r) => { r.t += dt; });
    if (this.ripples.length) this.ripples = this.ripples.filter((r) => r.t < r.life);

    this.draw();
  }

  _pulseRipple() {
    this.ripples.push({ x: this.stage.w / 2, y: this.stage.h / 2, t: 0, life: 700 });
  }

  /* --------------------------------- paint -------------------------------- */

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this._applyTransform(ctx);

    const a = this.fade;
    if (a <= 0.004) return;

    ctx.save();
    ctx.globalAlpha = a;

    if (this.active) {
      this._drawScrim(ctx);
      const step = this.steps[this.index] || this.steps[0];
      const isDone = this.finished;
      this._drawBubble(ctx, step, isDone);
      const demo = this._forcedDemo || (step ? step.demo : "keys");
      this._drawDemoStage(ctx, demo, step);
      this._drawProgressDots(ctx);
      this._drawHintStrip(ctx, step);
    }

    // realtime cues always render (also during live play, when active is false)
    this.cues.forEach((c) => this._drawCue(ctx, c));
    this._drawBursts(ctx);
    this._drawRipples(ctx);

    ctx.restore();
  }

  get step() {
    return this.active && this.index >= 0 ? this.steps[this.index] : null;
  }

  get stepIndex() { return this.index; }

  /* ------------------------- region: sub-painters ------------------------- */

  _drawScrim(ctx) {
    const S = this.stage;
    const grad = ctx.createLinearGradient(0, 0, 0, S.h);
    grad.addColorStop(0, "rgba(6,12,8,0.62)");
    grad.addColorStop(0.45, "rgba(5,10,7,0.38)");
    grad.addColorStop(1, "rgba(4,8,6,0.58)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S.w, S.h);

    // spotlight that keeps the demo readable without hiding the greenhouse
    const rg = ctx.createRadialGradient(S.w * 0.72, S.h * 0.32, 40, S.w * 0.72, S.h * 0.32, S.w * 0.46);
    rg.addColorStop(0, "rgba(255,196,0,0.14)");
    rg.addColorStop(1, "rgba(255,196,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, S.w, S.h);
  }

  _drawBubble(ctx, step, isDone) {
    const box = { x: 40, y: 44, w: 500, h: 244 };
    const pop = smoothstep(this.stepElapsed / 320);
    const y = box.y + (1 - pop) * 26;
    const titleKey = isDone && this.finished ? "tut_done_title" : step.titleKey;
    const bodyKey = isDone && this.finished ? "tut_done_body" : step.bodyKey;

    paintPlate(ctx, box.x, y, box.w, box.h, { radius: 26, brass: 0.95, moss: 0.35 });

    // tail pointing at the demo stage
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(box.x + box.w - 74, y + box.h - 6);
    ctx.quadraticCurveTo(box.x + box.w + 6, y + box.h + 22, box.x + box.w - 10, y + box.h + 60);
    ctx.quadraticCurveTo(box.x + box.w - 40, y + box.h + 8, box.x + box.w - 110, y + box.h + 2);
    ctx.closePath();
    const tg = ctx.createLinearGradient(box.x, y, box.x, y + box.h + 60);
    tg.addColorStop(0, "#2A1E10");
    tg.addColorStop(1, "#12100A");
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = "rgba(221,175,74,0.6)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // kicker + step counter
    ctx.save();
    ctx.textBaseline = "top";
    ctx.font = "700 15px " + SANS;
    ctx.fillStyle = "rgba(212,165,9,0.95)";
    const kicker = this.t("tut_kicker").toUpperCase();
    spaced(ctx, kicker, box.x + 26, y + 22, 3.4);
    ctx.font = "italic 14px " + DISPLAY;
    ctx.fillStyle = "rgba(169,183,159,0.9)";
    ctx.textAlign = "right";
    ctx.fillText(this.t("tut_step_of", { n: Math.min(this.index + 1, this.steps.length), max: this.steps.length }),
      box.x + box.w - 26, y + 22);
    ctx.textAlign = "left";

    // title
    ctx.font = "600 30px " + DISPLAY;
    ctx.fillStyle = "#FFE9A8";
    shadowText(ctx, this.t(titleKey), box.x + 26, y + 48, "rgba(0,0,0,0.6)", 3);

    // body copy, hand-wrapped
    ctx.font = "17px " + SANS;
    ctx.fillStyle = "rgba(226,236,220,0.94)";
    const lines = wrap(ctx, this.t(bodyKey), box.w - 60, 4);
    lines.forEach((line, i) => ctx.fillText(line, box.x + 26, y + 96 + i * 25));

    // per-step hint line in amber italics
    if (!isDone) {
      ctx.font = "italic 600 16px " + DISPLAY;
      ctx.fillStyle = "rgba(255,196,0,0.9)";
      const hintKey = step.hintKey || (this.isTouch && step.demo === "swipe" ? "tut_hint_swipe" : "tut_hint_" + step.demo);
      ctx.fillText("› " + this.t(hintKey), box.x + 26, y + box.h - 30);
    }
    ctx.restore();
  }

  _drawProgressDots(ctx) {
    const total = this.steps.length;
    const startX = 66;
    const y = 314;
    for (let i = 0; i < total; i++) {
      const done = i < this.index;
      const now = i === this.index;
      const x = startX + i * 30;
      vineDot(ctx, x, y, now ? 10 : 7, done ? 1 : now ? 1 : 0.42, now, this.time);
      if (done) {
        ctx.save();
        ctx.strokeStyle = "rgba(95,211,138,0.95)";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x - 1, y + 3.4);
        ctx.lineTo(x + 4.6, y - 3.2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  _drawHintStrip(ctx, step) {
    const S = this.stage;
    const key = step && step.hintKey ? step.hintKey : (this.isTouch ? "tut_hint_swipe" : "tut_hint_keys");
    ctx.save();
    ctx.textBaseline = "alphabetic";
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(227,214,178,0.72)";
    ctx.textAlign = "center";
    ctx.fillText(this.t(key), S.w / 2, S.h - 26);
    ctx.restore();
  }

  /* -------------------------------- demos -------------------------------- */

  _drawDemoStage(ctx, kind, step) {
    const S = this.stage;
    const box = { x: S.w - 520, y: 70, w: 470, h: 300 };
    if (kind === "keys") this._demoKeys(ctx, box);
    else if (kind === "swipe") this._demoSwipe(ctx, box);
    else if (kind === "eat") this._demoEat(ctx, box);
    else if (kind === "pause") this._demoPause(ctx, box);
    else if (kind === "die") this._demoDie(ctx, box);
    else this._demoKeys(ctx, box);
    this._forcedDemo = null;
  }

  /** desktop: engraved keycaps, the pressed arrow lights up, serpent turns */
  _demoKeys(ctx, box) {
    paintTerrariumPlate(ctx, box, this.theme, this.time);

    const t = this.demoClock;
    const LOOP = 5200;
    const phase = (t % LOOP) / LOOP;
    // choreography: left → up → right → (glide)
    const seq = [
      { dir: "left", from: 0.00, to: 0.26 },
      { dir: "up", from: 0.26, to: 0.52 },
      { dir: "right", from: 0.52, to: 0.78 }
    ];
    let activeDir = "left";
    let press = 0;
    seq.forEach((s, i) => {
      if (phase >= s.from && phase < s.to) {
        activeDir = s.dir;
        const local = (phase - s.from) / (s.to - s.from);
        press = local < 0.32 ? smoothstep(local / 0.32) : Math.max(0, 1 - (local - 0.32) / 0.5);
      }
    });

    /* keyboard cluster */
    const kx = box.x + 66;
    const ky = box.y + 172;
    const cap = 46;
    const gap = 6;
    const keyPos = {
      up: [kx + cap + gap, ky],
      left: [kx, ky + cap + gap],
      down: [kx + cap + gap, ky + cap + gap],
      right: [kx + 2 * (cap + gap), ky + cap + gap]
    };
    Object.keys(keyPos).forEach((dir) => {
      const [x, y] = keyPos[dir];
      drawKeycap(ctx, x, y, cap, cap, dir, dir === activeDir ? press : 0, this.theme, this.time);
    });
    // WASD legend, etched
    ctx.save();
    ctx.font = "12px " + SANS;
    ctx.fillStyle = "rgba(169,183,159,0.6)";
    ctx.textAlign = "center";
    ctx.fillText("W A S D", kx + cap + gap / 2 + 14, ky + cap * 2 + gap + 26);
    ctx.restore();

    /* miniature serpent turning as the key lights up */
    const track = serpentTurnTrack(box, phase);
    paintMiniSerpent(ctx, track.points, {
      width: 15,
      theme: this.theme,
      time: this.time,
      head: true,
      tongue: phase > 0.9
    });

    // engraved arrow between the track legs
    const leg = track.arrow;
    if (leg) {
      drawOrnateArrow(ctx, leg.from, leg.to, {
        width: 3,
        alpha: 0.35 + 0.55 * press,
        color: "rgba(255,196,0,0.95)",
        phase: this.time / 620
      });
    }
    ctx.save();
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(255,233,168,0.82)";
    ctx.fillText(this.t("tut_cap_keys"), box.x + 22, box.y + box.h - 18);
    ctx.restore();
  }

  /** mobile: a hand-painted finger traces a swipe arc, serpent follows */
  _demoSwipe(ctx, box) {
    paintTerrariumPlate(ctx, box, this.theme, this.time);
    // glass sheen for the "swipe the screen" metaphor
    ctx.save();
    const gl = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
    gl.addColorStop(0, "rgba(196,232,210,0.1)");
    gl.addColorStop(0.4, "rgba(196,232,210,0.02)");
    gl.addColorStop(1, "rgba(196,232,210,0.08)");
    ctx.fillStyle = gl;
    roundRectPath(ctx, box.x + 14, box.y + 14, box.w - 28, box.h - 28, 18);
    ctx.fill();
    ctx.restore();

    const LOOP = 4600;
    const phase = (this.demoClock % LOOP) / LOOP;
    const arc = swipeArc(box, phase);
    drawSwipeTrail(ctx, arc.samples, { color: "rgba(255,196,0,0.85)", width: 7, head: phase });
    drawFinger(ctx, arc.head, arc.angle, {
      press: phase < 0.78 ? 1 : Math.max(0, 1 - (phase - 0.78) / 0.22),
      time: this.time
    });
    paintMiniSerpent(ctx, arc.serpent, { width: 13, theme: this.theme, time: this.time, head: true, tongue: false });
    drawOrnateArrow(ctx, arc.arrow.from, arc.arrow.to, { width: 3, alpha: 0.6, color: "rgba(95,211,138,0.9)", phase: this.time / 700 });

    ctx.save();
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(255,233,168,0.82)";
    ctx.fillText(this.t("tut_cap_swipe"), box.x + 22, box.y + box.h - 18);
    ctx.restore();
  }

  /** eating: breathing halo on the fruit, lunge, juice burst, respawn */
  _demoEat(ctx, box) {
    paintTerrariumPlate(ctx, box, this.theme, this.time);
    const LOOP = 4400;
    const phase = (this.demoClock % LOOP) / LOOP;
    const fruit = { x: box.x + box.w - 108, y: box.y + 108 };
    const start = { x: box.x + 62, y: box.y + 190 };

    const lunge = clamp((phase - 0.42) / 0.26, 0, 1);
    const gone = phase > 0.72;
    const head = {
      x: lerp(start.x, fruit.x - 14, smoothstep(lunge)),
      y: lerp(start.y, fruit.y + 10, smoothstep(lunge))
    };
    const spine = [];
    for (let i = 0; i <= 20; i++) {
      const k = i / 20;
      const bx = lerp(start.x - 0, head.x, k);
      const by = lerp(start.y + Math.sin(k * 3.4 + this.time / 420) * 16, head.y + Math.sin(k * 2.2) * 6, k);
      spine.push({ x: bx - (1 - k) * 120 * (1 - lunge * 0.35), y: by });
    }

    if (!gone) {
      drawBreathHalo(ctx, fruit.x, fruit.y, 34 + Math.sin(this.time / 320) * 3, this.time, this.theme);
      paintFruit(ctx, fruit.x, fruit.y, 21, { time: this.time, wilt: 0 });
    }
    paintMiniSerpent(ctx, spine, { width: 15, theme: this.theme, time: this.time, head: true, tongue: lunge > 0.7 && !gone });

    if (gone) {
      const k = (phase - 0.72) / 0.28;
      juiceBurst(ctx, fruit.x, fruit.y, k, this.theme);
      scorePop(ctx, fruit.x, fruit.y - 34 - k * 26, "+1", 1 - k);
      if (k > 0.8) {
        const fresh = { x: box.x + 128, y: box.y + 84 };
        drawBreathHalo(ctx, fresh.x, fresh.y, 26, this.time, this.theme);
        paintFruit(ctx, fresh.x, fresh.y, 17, { time: this.time, wilt: 0 });
      }
    }
    ctx.save();
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(255,233,168,0.82)";
    ctx.fillText(this.t("tut_cap_eat"), box.x + 22, box.y + box.h - 18);
    ctx.restore();
  }

  /** pause: brass button + SPACE cap breathing, serpent freezing mid-glide */
  _demoPause(ctx, box) {
    paintTerrariumPlate(ctx, box, this.theme, this.time);
    const LOOP = 4200;
    const phase = (this.demoClock % LOOP) / LOOP;
    const hit = phase > 0.3 && phase < 0.62;
    const press = hit ? 1 - Math.abs(((phase - 0.3) / 0.32) - 0.5) * 2 : 0;

    const gliding = phase < 0.34 ? 1 : Math.max(0, 1 - (phase - 0.34) / 0.16);
    const spine = [];
    for (let i = 0; i <= 18; i++) {
      const k = i / 18;
      spine.push({
        x: box.x + 74 + k * 250 * gliding + Math.sin(this.time / 900) * 6 * gliding,
        y: box.y + 116 + Math.sin(k * 5 + this.time / 260) * 18 * gliding
      });
    }
    paintMiniSerpent(ctx, spine, { width: 15, theme: this.theme, time: this.time, head: true, tongue: false });

    // motion streaks that stop
    if (gliding > 0.05) {
      ctx.save();
      ctx.strokeStyle = "rgba(196,232,210,0.22)";
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(box.x + 40 + i * 14, box.y + 92 + i * 18);
        ctx.lineTo(box.x + 40 + i * 14 + 40 * gliding, box.y + 92 + i * 18);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawKeycap(ctx, box.x + 92, box.y + 200, 148, 44, "space", press, this.theme, this.time);
    drawPausePlate(ctx, box.x + 300, box.y + 196, { press, time: this.time, label: this.t("tut_plate_pause") });

    ctx.save();
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(255,233,168,0.82)";
    ctx.fillText(this.t("tut_cap_pause"), box.x + 22, box.y + box.h - 18);
    ctx.restore();
  }

  /** death + records: coil meets the glass, crumbles, ledger card slides in */
  _demoDie(ctx, box) {
    paintTerrariumPlate(ctx, box, this.theme, this.time);
    const LOOP = 5200;
    const phase = (this.demoClock % LOOP) / LOOP;
    const crash = clamp((phase - 0.34) / 0.18, 0, 1);
    const wallX = box.x + box.w - 56;

    // glass wall plate with brass rail
    ctx.save();
    const wg = ctx.createLinearGradient(wallX - 10, 0, wallX + 26, 0);
    wg.addColorStop(0, "rgba(196,232,210,0.03)");
    wg.addColorStop(0.5, "rgba(196,232,210,0.22)");
    wg.addColorStop(1, "rgba(196,232,210,0.05)");
    ctx.fillStyle = wg;
    ctx.fillRect(wallX - 6, box.y + 18, 28, box.h - 36);
    ctx.strokeStyle = "rgba(221,175,74,0.7)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(wallX - 6, box.y + 18);
    ctx.lineTo(wallX - 6, box.y + box.h - 18);
    ctx.stroke();
    ctx.restore();

    const spine = [];
    const reach = lerp(0, 1, smoothstep(clamp(phase / 0.34, 0, 1)));
    for (let i = 0; i <= 18; i++) {
      const k = i / 18;
      const x = box.x + 60 + k * (wallX - box.x - 84) * reach;
      const y = box.y + 150 + Math.sin(k * 4.2 + this.time / 300) * 26 * (1 - crash * 0.6);
      spine.push({ x, y, sag: crash * (1 - k) * 34 });
    }
    if (crash < 0.9) {
      paintMiniSerpent(ctx, spine, { width: 15, theme: this.theme, time: this.time, head: true, sag: crash * 22, wilt: crash });
    }
    if (crash > 0.02) {
      dustBurst(ctx, wallX - 22, box.y + 150, crash, this.theme);
    }
    if (phase > 0.56) {
      const k = clamp((phase - 0.56) / 0.2, 0, 1);
      ledgerCard(ctx, box.x + 26, box.y + box.h - 92 + (1 - easeOutBack(k)) * 80, {
        alpha: k,
        name: (this.playerName && this.playerName()) || "Guest",
        score: this.previewScore != null ? this.previewScore : 12,
        rank: 1,
        theme: this.theme,
        label: this.t("tut_plate_ledger")
      });
    }
    ctx.save();
    ctx.font = "italic 15px " + DISPLAY;
    ctx.fillStyle = "rgba(255,233,168,0.82)";
    ctx.fillText(this.t("tut_cap_die"), box.x + 22, box.y + box.h - 18);
    ctx.restore();
  }

  /* ----------------------------- realtime cues ---------------------------- */

  _drawCue(ctx, c) {
    const k = c.t / c.life;
    const inA = smoothstep(c.t / 260);
    const outA = 1 - smoothstep(clamp((k - 0.72) / 0.28, 0, 1));
    const alpha = clamp(Math.min(inA, outA), 0, 1);
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    const size = c.size || this.cell * 1.9;

    if (c.kind === "food" || c.kind === "fruit") {
      drawBreathHalo(ctx, c.x, c.y, size, this.time + c.seed, this.theme);
      drawOrnateArrow(ctx, { x: c.x, y: c.y - size * 3.1 }, { x: c.x, y: c.y - size * 1.5 },
        { width: 3, alpha: 0.5, color: "rgba(255,196,0,0.9)", phase: this.time / 640, bob: 6 });
    } else if (c.kind === "obstacle" || c.kind === "danger" || c.kind === "poison") {
      drawWarningPulse(ctx, c.x, c.y, size, this.time + c.seed, this.theme, k);
    } else if (c.kind === "boss" || c.kind === "telegraph") {
      drawBossTelegraph(ctx, c.x, c.y, size * 2.4, this.time + c.seed, this.theme, k);
    } else if (c.kind === "exit" || c.kind === "target") {
      drawBreathHalo(ctx, c.x, c.y, size * 1.2, this.time + c.seed, this.theme, true);
      drawOrnateArrow(ctx, { x: c.x, y: c.y + size * 3.4 }, { x: c.x, y: c.y + size * 1.5 },
        { width: 4, alpha: 0.85, color: "rgba(95,211,138,0.95)", phase: this.time / 520, bob: 10 });
    } else if (c.kind === "power") {
      drawPowerSwirl(ctx, c.x, c.y, size, this.time + c.seed, this.theme);
    } else if (c.kind === "pause") {
      drawPausePlate(ctx, c.x, c.y, { press: 0.4 + 0.3 * Math.sin(this.time / 300), time: this.time, label: this.t("tut_plate_pause") });
    } else {
      drawBreathHalo(ctx, c.x, c.y, size, this.time + c.seed, this.theme);
    }
    ctx.restore();
  }

  _drawBursts(ctx) {
    if (!this.bursts.length) return;
    ctx.save();
    this.bursts.forEach((p) => {
      const k = p.t / p.life;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(p.x + p.dx * k * 60, p.y + p.dy * k * 60 + k * k * 22, p.r * (1 - k * 0.6), p.r * (1 - k * 0.6), 0, 0, TAU);
      ctx.fill();
    });
    ctx.restore();
  }

  _drawRipples(ctx) {
    ctx.save();
    this.ripples.forEach((r) => {
      const k = r.t / r.life;
      ctx.globalAlpha = (1 - k) * 0.32;
      ctx.strokeStyle = "rgba(255,196,0,0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 40 + k * this.stage.w * 0.6, 0, TAU);
      ctx.stroke();
    });
    ctx.restore();
  }

  /* -------------------------------- input hooks ---------------------------- */

  /**
   * Local watchers give progressive disclosure without extra wiring: the step
   * that teaches turning fades out as soon as the player really turns.
   */
  _watch() {
    try {
      const onKey = (e) => {
        const k = e.key || "";
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "a", "d", "w", "s", "A", "D", "W", "S"].includes(k)) {
          this.complete("turn");
        } else if (k === " " || k === "Spacebar" || k === "p" || k === "P") {
          this.complete("pause");
        }
      };
      const onPointer = (e) => {
        if (!this.active) return;
        const step = this.steps[this.index];
        if (step && (step.demo === "swipe" || step.id === "turn")) this.complete("turn");
      };
      window.addEventListener("keydown", onKey, { passive: true });
      window.addEventListener("pointerdown", onPointer, { passive: true });
      window.addEventListener("resize", () => this.resize(), { passive: true });
      this._listeners = [[window, "keydown", onKey], [window, "pointerdown", onPointer]];
    } catch (e) { /* non-DOM environment */ }
  }

  _emitControls(visible) {
    try {
      const host = document.getElementById("tut-controls");
      if (host) host.hidden = !visible;
    } catch (e) { /* ignore */ }
  }

  /** lets the results/menu overlay or main.js hand us a name for the ledger demo */
  setPlayerName(fnOrName) {
    this.playerName = typeof fnOrName === "function" ? fnOrName : () => String(fnOrName || "Guest");
  }

  _showDoneCard() {
    this.finished = true;
    this.stepElapsed = 0;
    this._holdMs = 0;
    this.active = true;
    window.setTimeout(() => { this.skip(); }, 2600);
  }
}

/* ========================================================================== *
 *  Painting helpers — every shape here is designed artwork, not a primitive.
 * ========================================================================== */

const DISPLAY = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,serif';
const SANS = 'system-ui,"Segoe UI","Helvetica Neue",Arial,sans-serif';

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function interpolate(text, vars) {
  if (!vars || text == null) return text;
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

function defaultCueLife(kind) {
  if (kind === "obstacle" || kind === "danger") return 2600;
  if (kind === "boss" || kind === "telegraph") return 3400;
  if (kind === "exit" || kind === "target") return 4200;
  return 3000;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function spaced(ctx, text, x, y, tracking) {
  let cx = x;
  for (const ch of String(text)) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + (tracking || 0);
  }
  return cx;
}

function shadowText(ctx, text, x, y, color, blur) {
  const prev = ctx.shadowColor;
  const prevBlur = ctx.shadowBlur;
  ctx.shadowColor = color || "rgba(0,0,0,0.7)";
  ctx.shadowBlur = blur || 4;
  ctx.fillText(text, x, y);
  ctx.shadowColor = prev;
  ctx.shadowBlur = prevBlur;
}

function wrap(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const test = line ? line + " " + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  if (maxLines && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/[\s.,:;]+$/, "") + "…";
    return kept;
  }
  return lines;
}

/** mossy terrarium plate with a brass rim, grain, and inner shadow */
function paintTerrariumPlate(ctx, box, theme, time) {
  ctx.save();
  const g = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
  g.addColorStop(0, "rgba(18,38,26,0.9)");
  g.addColorStop(0.55, "rgba(9,20,14,0.88)");
  g.addColorStop(1, "rgba(20,16,8,0.92)");
  roundRectPath(ctx, box.x, box.y, box.w, box.h, 22);
  ctx.fillStyle = g;
  ctx.fill();

  // soil band + fern silhouettes so the plate reads as a bed, not a UI box
  ctx.save();
  roundRectPath(ctx, box.x, box.y, box.w, box.h, 22);
  ctx.clip();
  const soil = ctx.createLinearGradient(0, box.y + box.h - 74, 0, box.y + box.h);
  soil.addColorStop(0, "rgba(35,26,18,0.0)");
  soil.addColorStop(1, "rgba(35,26,18,0.85)");
  ctx.fillStyle = soil;
  ctx.fillRect(box.x, box.y + box.h - 74, box.w, 74);
  ctx.globalAlpha = 0.35;
  for (let i = 0; i < 7; i++) {
    const fx = box.x + 22 + i * (box.w - 44) / 6;
    const sway = Math.sin(time / 900 + i) * 4;
    ctx.strokeStyle = "rgba(28,122,75,0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(fx, box.y + box.h - 16);
    ctx.quadraticCurveTo(fx + sway, box.y + box.h - 54, fx + sway * 2.2, box.y + box.h - 84);
    ctx.stroke();
    for (let l = 0; l < 4; l++) {
      const ly = box.y + box.h - 30 - l * 16;
      ctx.beginPath();
      ctx.ellipse(fx + sway * (l / 4) + 7, ly, 8 - l, 3, -0.5, 0, TAU);
      ctx.fillStyle = "rgba(47,93,58,0.5)";
      ctx.fill();
    }
  }
  ctx.restore();

  // brass rim
  roundRectPath(ctx, box.x, box.y, box.w, box.h, 22);
  ctx.strokeStyle = "rgba(221,175,74,0.7)";
  ctx.lineWidth = 3;
  ctx.stroke();
  roundRectPath(ctx, box.x + 5, box.y + 5, box.w - 10, box.h - 10, 18);
  ctx.strokeStyle = "rgba(255,233,168,0.14)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // corner rivets
  [[box.x + 16, box.y + 16], [box.x + box.w - 16, box.y + 16],
    [box.x + 16, box.y + box.h - 16], [box.x + box.w - 16, box.y + box.h - 16]].forEach(([rx, ry]) => {
    const rg = ctx.createRadialGradient(rx - 2, ry - 2, 0.5, rx, ry, 5);
    rg.addColorStop(0, "#FFF3C4");
    rg.addColorStop(0.6, "#DDAF4A");
    rg.addColorStop(1, "#5B3D11");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(rx, ry, 4.4, 0, TAU);
    ctx.fill();
  });
  ctx.restore();
}

/** speech-bubble plate: parchment face, brass bevel, moss shadow */
function paintPlate(ctx, x, y, w, h, opts) {
  ctx.save();
  const o = opts || {};
  ctx.shadowColor = "rgba(0,0,0,0.62)";
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 14;
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, "#2C2012");
  g.addColorStop(0.5, "#171A14");
  g.addColorStop(1, "#0D120C");
  roundRectPath(ctx, x, y, w, h, o.radius || 22);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // brass bevel
  roundRectPath(ctx, x, y, w, h, o.radius || 22);
  const bg = ctx.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, "rgba(248,230,176,0.95)");
  bg.addColorStop(0.35, "rgba(221,175,74,0.75)");
  bg.addColorStop(0.7, "rgba(91,61,17,0.85)");
  bg.addColorStop(1, "rgba(221,175,74,0.6)");
  ctx.strokeStyle = bg;
  ctx.lineWidth = 3;
  ctx.stroke();

  // inner moss wash
  roundRectPath(ctx, x + 6, y + 6, w - 12, h - 12, (o.radius || 22) - 6);
  ctx.strokeStyle = "rgba(110,156,126,0.28)";
  ctx.lineWidth = 1;
  ctx.stroke();
  const mg = ctx.createRadialGradient(x + w * 0.1, y + h * 1.05, 10, x + w * 0.1, y + h, w * 0.7);
  mg.addColorStop(0, "rgba(47,93,58,0.35)");
  mg.addColorStop(1, "rgba(47,93,58,0)");
  ctx.fillStyle = mg;
  roundRectPath(ctx, x + 6, y + 6, w - 12, h - 12, (o.radius || 22) - 6);
  ctx.fill();

  // etched corner flourishes
  ctx.strokeStyle = "rgba(255,196,0,0.32)";
  ctx.lineWidth = 1.6;
  const corners = [[x + 14, y + 14, 1, 1], [x + w - 14, y + 14, -1, 1], [x + 14, y + h - 14, 1, -1], [x + w - 14, y + h - 14, -1, -1]];
  corners.forEach(([cx, cy, sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(cx + 22 * sx, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy + 22 * sy);
    ctx.stroke();
  });
  ctx.restore();
}

/* ---------------------------------- keycap -------------------------------- */

function drawKeycap(ctx, x, y, w, h, dir, press, theme, time) {
  ctx.save();
  const d = clamp(press, 0, 1);
  const sink = d * 4;

  // socket shadow under the cap
  roundRectPath(ctx, x - 2, y + 4, w + 4, h + 4, 12);
  ctx.fillStyle = "rgba(4,8,5,0.7)";
  ctx.fill();

  // brass skirt
  roundRectPath(ctx, x, y + sink, w, h, 11);
  const skirt = ctx.createLinearGradient(x, y + sink, x, y + h + sink);
  skirt.addColorStop(0, "#F8E6B0");
  skirt.addColorStop(0.4, "#C79A3A");
  skirt.addColorStop(1, "#4A3210");
  ctx.fillStyle = skirt;
  ctx.fill();

  // cap face
  const inset = 4;
  roundRectPath(ctx, x + inset, y + sink + inset, w - inset * 2, h - inset * 2, 8);
  const face = ctx.createLinearGradient(x, y + sink, x, y + sink + h);
  if (d > 0.02) {
    face.addColorStop(0, mixHex("#FFF3C4", "#FFC400", 0.35 + d * 0.4));
    face.addColorStop(1, mixHex("#D4A509", "#8A6213", d));
  } else {
    face.addColorStop(0, "#3A3A32");
    face.addColorStop(0.5, "#22231E");
    face.addColorStop(1, "#141612");
  }
  ctx.fillStyle = face;
  ctx.fill();

  // glow when pressed
  if (d > 0.02) {
    ctx.save();
    ctx.globalAlpha = 0.55 * d;
    ctx.shadowColor = "rgba(255,196,0,0.95)";
    ctx.shadowBlur = 26 * d;
    roundRectPath(ctx, x + inset, y + sink + inset, w - inset * 2, h - inset * 2, 8);
    ctx.strokeStyle = "#FFE9A8";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // glyph
  ctx.save();
  ctx.translate(x + w / 2, y + sink + h / 2);
  ctx.fillStyle = d > 0.02 ? "#221604" : "rgba(255,233,168,0.9)";
  ctx.strokeStyle = ctx.fillStyle;
  if (dir === "space") {
    ctx.font = "700 15px " + SANS;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("SPACE", 0, 0);
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 18, h / 2 - 12);
    ctx.lineTo(w / 2 - 18, h / 2 - 12);
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    const rot = { up: 0, right: Math.PI / 2, down: Math.PI, left: -Math.PI / 2 }[dir] || 0;
    ctx.rotate(rot);
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-9, 6);
    ctx.lineTo(0, -8);
    ctx.lineTo(9, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(0, 11);
    ctx.stroke();
    // engraved bevel on the arrow
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = "#FFFDF2";
    ctx.beginPath();
    ctx.moveTo(-9, 4);
    ctx.lineTo(0, -10);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

/* -------------------------------- serpent -------------------------------- */

/** Catmull-Rom-ish spline through the spine, painted as a tapered tube */
function paintMiniSerpent(ctx, points, opts) {
  if (!points || points.length < 2) return;
  const o = opts || {};
  const theme = o.theme || {};
  const width = o.width || 16;
  const wilt = o.wilt || 0;
  const smooth = smoothPoints(points, 12);

  ctx.save();

  // cast shadow
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.translate(3, 8);
  strokeRibbon(ctx, smooth, width * 1.05, "rgba(4,10,6,0.9)", 0);
  ctx.restore();

  // body ribbon (amber → deep amber cross-fade, tapering to the tail)
  strokeRibbon(ctx, smooth, width, theme.amber || "#FFC400", wilt);

  // belly scales
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (let i = 2; i < smooth.length - 2; i += 2) {
    const a = smooth[i];
    const b = smooth[i + 1];
    const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
    const t = i / smooth.length;
    const w = width * (1 - t * 0.62) * 0.42;
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(a.x, a.y + Math.sin(ang) * 2, Math.max(1.4, w), ang - 1, ang + 1);
    ctx.stroke();
  }
  ctx.restore();

  // dorsal highlight
  ctx.save();
  ctx.globalAlpha = 0.75 - wilt * 0.4;
  ctx.strokeStyle = "#FFF3C4";
  ctx.lineWidth = Math.max(1.2, width * 0.16);
  ctx.beginPath();
  smooth.forEach((p, i) => {
    const t = i / (smooth.length - 1);
    const off = -width * 0.22 * (1 - t * 0.6);
    const nx = i < smooth.length - 1 ? smooth[i + 1].x - p.x : p.x - smooth[i - 1].x;
    const ny = i < smooth.length - 1 ? smooth[i + 1].y - p.y : p.y - smooth[i - 1].y;
    const l = Math.hypot(nx, ny) || 1;
    const px = p.x - (ny / l) * off;
    const py = p.y + (nx / l) * off;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.restore();

  // head
  const head = smooth[smooth.length - 1];
  const prev = smooth[smooth.length - 2];
  const ang = Math.atan2(head.y - prev.y, head.x - prev.x);
  paintSerpentHead(ctx, head.x, head.y, ang, width * 1.5, theme, o);
  ctx.restore();
}

function smoothPoints(points, passes) {
  let out = points;
  for (let p = 0; p < passes; p++) {
    const next = [out[0]];
    for (let i = 1; i < out.length - 1; i++) {
      next.push({
        x: (out[i - 1].x + out[i].x * 2 + out[i + 1].x) / 4,
        y: (out[i - 1].y + out[i].y * 2 + out[i + 1].y) / 4 + (out[i].sag || 0) * 0.25,
        sag: out[i].sag || 0
      });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  // resample to a denser, evenly spaced spine
  const dense = [];
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i];
    const b = out[i + 1];
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const k = s / steps;
      dense.push({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) + lerp(a.sag || 0, b.sag || 0, k) * k });
    }
  }
  dense.push(out[out.length - 1]);
  return dense;
}

function strokeRibbon(ctx, spine, width, color, wilt) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < spine.length - 1; i++) {
    const t = i / (spine.length - 1);
    const w = Math.max(1.5, width * (1 - t * 0.72));
    const a = spine[i];
    const b = spine[i + 1];
    const g = ctx.createLinearGradient(a.x, a.y - w / 2, a.x, a.y + w / 2);
    const shade = wilt * 0.5;
    g.addColorStop(0, mixHex("#FFF3C4", color, 0.25 + shade));
    g.addColorStop(0.45, color);
    g.addColorStop(1, mixHex("#8A6213", color, 0.35 - shade * 0.3));
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintSerpentHead(ctx, x, y, ang, size, theme, opts) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const s = size / 16;

  // skull
  ctx.beginPath();
  ctx.moveTo(-10 * s, -7 * s);
  ctx.quadraticCurveTo(6 * s, -10 * s, 15 * s, 0);
  ctx.quadraticCurveTo(6 * s, 10 * s, -10 * s, 7 * s);
  ctx.quadraticCurveTo(-14 * s, 0, -10 * s, -7 * s);
  const hg = ctx.createLinearGradient(0, -10 * s, 0, 10 * s);
  hg.addColorStop(0, "#FFF3C4");
  hg.addColorStop(0.45, theme.amber || "#FFC400");
  hg.addColorStop(1, "#9A6C1E");
  ctx.fillStyle = hg;
  ctx.shadowColor = "rgba(255,196,0,0.45)";
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(60,40,2,0.6)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // brow ridge
  ctx.beginPath();
  ctx.moveTo(-4 * s, -6 * s);
  ctx.quadraticCurveTo(5 * s, -8 * s, 11 * s, -2 * s);
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // eye + pupil tracking the heading
  ctx.beginPath();
  ctx.ellipse(4 * s, -3.4 * s, 3.1 * s, 2.6 * s, 0, 0, TAU);
  ctx.fillStyle = "#FFF8E2";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(4.6 * s, -3.4 * s, 1.2 * s, 2.2 * s, 0, 0, TAU);
  ctx.fillStyle = "#1A1206";
  ctx.fill();

  // nostril
  ctx.beginPath();
  ctx.arc(13 * s, -1.6 * s, 0.9 * s, 0, TAU);
  ctx.fillStyle = "rgba(40,26,2,0.8)";
  ctx.fill();

  // tongue flick
  if (opts && opts.tongue) {
    ctx.strokeStyle = "#E5544A";
    ctx.lineWidth = 2 * s;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(15 * s, 0);
    ctx.lineTo(24 * s, 0);
    ctx.lineTo(28 * s, -3 * s);
    ctx.moveTo(24 * s, 0);
    ctx.lineTo(28 * s, 3 * s);
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------ gesture art ------------------------------ */

/** hand-painted finger with nail, shading and contact shadow */
function drawFinger(ctx, point, angle, opts) {
  const o = opts || {};
  const press = clamp(o.press == null ? 1 : o.press, 0, 1);
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(angle);

  // contact ring on the glass
  ctx.globalAlpha = 0.5 * press;
  const cg = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
  cg.addColorStop(0, "rgba(255,233,168,0.85)");
  cg.addColorStop(1, "rgba(255,196,0,0)");
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(0, 0, 26, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // drop shadow of the hand
  ctx.save();
  ctx.translate(6, 12);
  ctx.fillStyle = "rgba(4,8,5,0.55)";
  ctx.beginPath();
  ctx.ellipse(26, 6, 34, 20, 0.5, 0, TAU);
  ctx.fill();
  ctx.restore();

  // finger body
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-6, 24, 18, 44);
  ctx.quadraticCurveTo(44, 62, 66, 48);
  ctx.quadraticCurveTo(78, 36, 62, 20);
  ctx.quadraticCurveTo(34, 2, 14, -6);
  ctx.quadraticCurveTo(4, -8, 0, 0);
  const fg = ctx.createLinearGradient(0, 0, 60, 50);
  fg.addColorStop(0, "#F7D6B4");
  fg.addColorStop(0.4, "#E6B48E");
  fg.addColorStop(0.75, "#C68F69");
  fg.addColorStop(1, "#8E5D40");
  ctx.fillStyle = fg;
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.shadowBlur = 0;

  // knuckle crease
  ctx.strokeStyle = "rgba(90,52,32,0.45)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(30, 26);
  ctx.quadraticCurveTo(40, 34, 52, 32);
  ctx.stroke();

  // nail
  ctx.beginPath();
  ctx.ellipse(9, 4, 9, 6.4, -0.7, 0, TAU);
  const ng = ctx.createLinearGradient(0, 0, 16, 8);
  ng.addColorStop(0, "rgba(255,248,236,0.95)");
  ng.addColorStop(1, "rgba(226,180,150,0.85)");
  ctx.fillStyle = ng;
  ctx.fill();
  ctx.strokeStyle = "rgba(140,90,60,0.5)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

/** swipe trail: fading dotted arc with chevrons */
function drawSwipeTrail(ctx, samples, opts) {
  if (!samples || samples.length < 2) return;
  const o = opts || {};
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 1; i < samples.length; i++) {
    const t = i / samples.length;
    ctx.globalAlpha = (o.alpha == null ? 1 : o.alpha) * (0.15 + t * 0.75);
    ctx.strokeStyle = o.color || "rgba(255,196,0,0.85)";
    ctx.lineWidth = (o.width || 7) * (0.4 + t * 0.8);
    ctx.beginPath();
    ctx.moveTo(samples[i - 1].x, samples[i - 1].y);
    ctx.lineTo(samples[i].x, samples[i].y);
    ctx.stroke();
  }
  // chevrons along the path
  ctx.globalAlpha = 0.85;
  for (let i = 4; i < samples.length - 1; i += 7) {
    const a = samples[i];
    const b = samples[i + 1];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(ang);
    ctx.strokeStyle = "rgba(255,233,168,0.9)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-5, -6);
    ctx.lineTo(4, 0);
    ctx.lineTo(-5, 6);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** breathing vine halo — the signature guidance ring */
function drawBreathHalo(ctx, x, y, r, time, theme, isExit) {
  ctx.save();
  const pulse = 1 + Math.sin(time / 360) * 0.06;
  const R = r * pulse;
  const glow = ctx.createRadialGradient(x, y, R * 0.5, x, y, R * 2.1);
  glow.addColorStop(0, isExit ? "rgba(95,211,138,0.3)" : "rgba(255,196,0,0.26)");
  glow.addColorStop(1, "rgba(255,196,0,0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, R * 2.1, 0, TAU);
  ctx.fill();

  // two counter-rotating vine rings
  for (let ring = 0; ring < 2; ring++) {
    const dir = ring ? -1 : 1;
    const rr = R * (ring ? 1.18 : 1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((time / (ring ? 2600 : 1800)) * dir);
    ctx.beginPath();
    for (let i = 0; i <= 60; i++) {
      const a = (i / 60) * TAU;
      const wob = Math.sin(a * 5 + time / 500) * (ring ? 3.2 : 2.4);
      const px = Math.cos(a) * (rr + wob);
      const py = Math.sin(a) * (rr + wob);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = isExit ? "rgba(95,211,138,0.85)" : "rgba(255,196,0,0.8)";
    ctx.lineWidth = ring ? 1.6 : 2.6;
    ctx.shadowColor = isExit ? "rgba(95,211,138,0.6)" : "rgba(255,196,0,0.6)";
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // leaf nubs on the outer ring
    if (ring) {
      for (let l = 0; l < 5; l++) {
        const a = (l / 5) * TAU;
        ctx.save();
        ctx.translate(Math.cos(a) * rr, Math.sin(a) * rr);
        ctx.rotate(a + 0.6);
        ctx.beginPath();
        ctx.ellipse(0, 0, 7, 3.2, 0, 0, TAU);
        ctx.fillStyle = "rgba(47,93,58,0.9)";
        ctx.fill();
        ctx.strokeStyle = "rgba(127,216,166,0.7)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // inner candle core
  ctx.beginPath();
  ctx.arc(x, y, R * 0.34, 0, TAU);
  ctx.fillStyle = "rgba(255,243,196,0.16)";
  ctx.fill();
  ctx.restore();
}

/** warning pulse for a first obstacle: chevrons + hatched danger ring */
function drawWarningPulse(ctx, x, y, r, time, theme, k) {
  ctx.save();
  const beat = (time % 900) / 900;
  const expand = 1 + beat * 0.5;

  ctx.beginPath();
  ctx.arc(x, y, r * expand, 0, TAU);
  ctx.strokeStyle = "rgba(229,84,74," + (0.85 - beat * 0.6).toFixed(3) + ")";
  ctx.lineWidth = 3.4;
  ctx.setLineDash([9, 7]);
  ctx.stroke();
  ctx.setLineDash([]);

  // hatched danger disc
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.86, 0, TAU);
  ctx.clip();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = "rgba(229,84,74,0.9)";
  ctx.lineWidth = 4;
  for (let i = -2; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(x - r + i * 9, y - r);
    ctx.lineTo(x - r + i * 9 + r * 2, y + r);
    ctx.stroke();
  }
  ctx.restore();

  // warning triangle, engraved
  ctx.save();
  ctx.translate(x, y - r * 1.5);
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(14, 10);
  ctx.lineTo(-14, 10);
  ctx.closePath();
  const tg = ctx.createLinearGradient(0, -14, 0, 10);
  tg.addColorStop(0, "#FFB3A2");
  tg.addColorStop(1, "#8E2A26");
  ctx.fillStyle = tg;
  ctx.shadowColor = "rgba(229,84,74,0.8)";
  ctx.shadowBlur = 16;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255,233,168,0.8)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = "#2A0C0A";
  ctx.fillRect(-1.6, -7, 3.2, 10);
  ctx.beginPath();
  ctx.arc(0, 6, 1.9, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

/** boss wind-up: red telegraph plate with a charging arc */
function drawBossTelegraph(ctx, x, y, r, time, theme, k) {
  ctx.save();
  const charge = (time % 1200) / 1200;
  ctx.translate(x, y);

  // jagged danger plate
  ctx.beginPath();
  const spikes = 12;
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * TAU + charge * 0.6;
    const rr = (i % 2 ? r * 0.74 : r) * (1 + charge * 0.08);
    const px = Math.cos(a) * rr;
    const py = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
  g.addColorStop(0, "rgba(229,84,74,0.5)");
  g.addColorStop(1, "rgba(142,42,38,0.12)");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,120,100,0.9)";
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // charging arc
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.12, -Math.PI / 2, -Math.PI / 2 + TAU * charge);
  ctx.strokeStyle = "rgba(255,196,0,0.9)";
  ctx.lineWidth = 4;
  ctx.stroke();

  // strike direction chevrons
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.moveTo(-14, i * 16 - 20);
    ctx.lineTo(0, i * 16 - 8);
    ctx.lineTo(14, i * 16 - 20);
    ctx.strokeStyle = "rgba(255,233,168," + (0.7 - i * 0.18).toFixed(2) + ")";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
}

/** engraved double-line arrow with barbs — points at targets and exits */
function drawOrnateArrow(ctx, from, to, opts) {
  if (!from || !to) return;
  const o = opts || {};
  const width = o.width || 3;
  const bob = o.bob == null ? 8 : o.bob;
  const t = (o.phase || 0) % 1;
  const shift = Math.sin(t * TAU) * bob;

  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const len = Math.hypot(to.x - from.x, to.y - from.y) + shift;

  ctx.save();
  ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
  ctx.translate(from.x, from.y);
  ctx.rotate(ang);
  ctx.strokeStyle = o.color || "rgba(255,196,0,0.95)";
  ctx.lineCap = "round";

  // shaft: two engraved lines
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(0, -width * 0.9);
  ctx.lineTo(len - width * 3, -width * 0.9);
  ctx.moveTo(0, width * 0.9);
  ctx.lineTo(len - width * 3, width * 0.9);
  ctx.stroke();

  // barbs
  ctx.lineWidth = width * 0.8;
  for (let i = 1; i <= 2; i++) {
    const bx = len * (0.3 + i * 0.2);
    ctx.beginPath();
    ctx.moveTo(bx, -width * 3.2);
    ctx.lineTo(bx + width * 2, 0);
    ctx.lineTo(bx, width * 3.2);
    ctx.stroke();
  }

  // head
  ctx.beginPath();
  ctx.moveTo(len - width * 5, -width * 3.4);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - width * 5, width * 3.4);
  ctx.closePath();
  ctx.fillStyle = o.color || "rgba(255,196,0,0.95)";
  ctx.shadowColor = "rgba(255,196,0,0.6)";
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.restore();
}

function drawPowerSwirl(ctx, x, y, r, time, theme) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    const rr = r * (1 + i * 0.3);
    const a0 = (time / (900 + i * 240)) % TAU;
    ctx.arc(0, 0, rr, a0, a0 + 2.1);
    ctx.strokeStyle = "rgba(255,196,0," + (0.75 - i * 0.2).toFixed(2) + ")";
    ctx.lineWidth = 3 - i * 0.6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.4, 0, TAU);
  ctx.fillStyle = "rgba(255,243,196,0.4)";
  ctx.fill();
  ctx.restore();
}

/** the brass pause hardware, drawn as a real control */
function drawPausePlate(ctx, x, y, opts) {
  const o = opts || {};
  const press = clamp(o.press || 0, 0, 1);
  ctx.save();
  ctx.translate(x, y);
  roundRectPath(ctx, -52, -22, 104, 44, 12);
  const g = ctx.createLinearGradient(0, -22, 0, 22);
  g.addColorStop(0, mixHex("#F8E6B0", "#5B3D11", 0.15 + press * 0.3));
  g.addColorStop(1, "#1C1206");
  ctx.fillStyle = g;
  ctx.shadowColor = "rgba(255,196,0," + (0.25 + press * 0.5).toFixed(2) + ")";
  ctx.shadowBlur = 18 + press * 16;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255,233,168,0.9)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#FFE9A8";
  ctx.fillRect(-16, -12, 8, 24);
  ctx.fillRect(6, -12, 8, 24);
  ctx.font = "700 11px " + SANS;
  ctx.fillStyle = "rgba(255,233,168,0.8)";
  ctx.textAlign = "center";
  ctx.fillText(o.label || "PAUSE", 0, 36);
  ctx.restore();
}

/* --------------------------- scene choreography -------------------------- */

/** serpent path that turns twice inside the demo plate, plus an arrow leg */
function serpentTurnTrack(box, phase) {
  const cell = 34;
  const ox = box.x + 250;
  const oy = box.y + 100;
  const pts = [];
  // legs: right → up → right, cycled by phase
  const legs = [
    { from: [ox + 170, oy + 90], to: [ox + 40, oy + 90], until: 0.26 },
    { from: [ox + 40, oy + 90], to: [ox + 40, oy + 20], until: 0.52 },
    { from: [ox + 40, oy + 20], to: [ox + 170, oy + 20], until: 0.78 }
  ];
  let walked = 0;
  const total = 3;
  const prog = clamp(phase / 0.78, 0, 1) * total;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const local = clamp(prog - i, 0, 1);
    const fx = lerp(leg.from[0], leg.to[0], local);
    const fy = lerp(leg.from[1], leg.to[1], local);
    for (let s = 0; s < 9; s++) {
      const k = s / 8;
      pts.push({
        x: lerp(leg.from[0], fx, k) - (i ? 0 : k * 0),
        y: lerp(leg.from[1], fy, k) + Math.sin(k * 6 + phase * 18) * 2.5
      });
    }
    walked += local;
  }
  const head = pts[pts.length - 1] || { x: ox, y: oy };
  const tail = pts[Math.max(0, pts.length - 26)] || head;
  const mid = pts[Math.max(0, Math.floor(pts.length * 0.35))] || tail;
  return {
    points: pts.slice(-46),
    arrow: { from: tail, to: mid }
  };
}

/** swipe geometry: arc samples, finger head, serpent spine following it */
function swipeArc(box, phase) {
  const cx = box.x + box.w * 0.5;
  const cy = box.y + box.h * 0.62;
  const r = Math.min(box.w, box.h) * 0.36;
  const startA = Math.PI * 0.92;
  const sweep = -Math.PI * 0.95;
  const head = clamp(phase / 0.78, 0, 1);
  const samples = [];
  const n = 26;
  for (let i = 0; i <= n; i++) {
    const k = (i / n) * head;
    const a = startA + sweep * k;
    samples.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.72 });
  }
  const last = samples[samples.length - 1];
  const prev = samples[Math.max(0, samples.length - 3)];
  const angle = Math.atan2(last.y - prev.y, last.x - prev.x) - Math.PI / 2.4;
  const serpent = [];
  for (let i = 0; i <= 16; i++) {
    const k = i / 16;
    const idx = Math.max(0, Math.min(samples.length - 1, Math.floor((1 - k) * (samples.length - 1) * 0.6)));
    const p = samples[idx] || last;
    serpent.push({ x: p.x - k * 6, y: p.y + k * 26 + Math.sin(k * 5 + phase * 12) * 4 });
  }
  return {
    samples,
    head: last,
    angle,
    serpent: serpent.reverse(),
    arrow: { from: { x: last.x + 62, y: last.y - 30 }, to: { x: last.x + 8, y: last.y - 4 } }
  };
}

/* ----------------------------- extra painted bits ------------------------ */

function paintFruit(ctx, x, y, r, opts) {
  const o = opts || {};
  ctx.save();
  ctx.translate(x, y);
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r);
  g.addColorStop(0, "#FFF0B4");
  g.addColorStop(0.35, "#FFC400");
  g.addColorStop(1, "#9A6C1E");
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  // specular
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.38, r * 0.28, r * 0.18, -0.6, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fill();
  // stem + leaf
  ctx.strokeStyle = "#3A2A18";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(2, -r - 7, 6, -r - 10);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(9, -r - 6, 7, 3.4, -0.5, 0, TAU);
  ctx.fillStyle = "#2F5D3A";
  ctx.fill();
  ctx.restore();
}

function juiceBurst(ctx, x, y, k, theme) {
  ctx.save();
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + k;
    const d = 12 + k * 70;
    const px = x + Math.cos(a) * d;
    const py = y + Math.sin(a) * d * 0.8 + k * k * 24;
    const r = Math.max(0.6, (4.4 - k * 3.6) * (0.6 + (i % 3) * 0.35));
    ctx.globalAlpha = Math.max(0, 1 - k);
    ctx.fillStyle = i % 3 === 0 ? "#FFF3C4" : "#FFC400";
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  }
  // shockwave ring
  ctx.globalAlpha = Math.max(0, 0.6 - k * 0.7);
  ctx.strokeStyle = "rgba(255,243,196,0.9)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 10 + k * 90, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function dustBurst(ctx, x, y, k, theme) {
  ctx.save();
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI / 2 + (i / 16 - 0.5) * 2.4;
    const d = 8 + k * 56;
    const px = x + Math.cos(a) * d;
    const py = y + Math.sin(a) * d * 0.7 + k * k * 30;
    ctx.globalAlpha = Math.max(0, 0.8 - k);
    ctx.fillStyle = i % 2 ? "rgba(120,140,110,0.8)" : "rgba(200,180,140,0.7)";
    ctx.beginPath();
    ctx.arc(px, py, 3 + (i % 4), 0, TAU);
    ctx.fill();
  }
  // amber crack flash
  ctx.globalAlpha = Math.max(0, 0.9 - k * 1.6);
  ctx.strokeStyle = "#FFC400";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(x, y - 22);
  ctx.lineTo(x - 8, y - 4);
  ctx.lineTo(x + 6, y + 8);
  ctx.lineTo(x - 4, y + 26);
  ctx.stroke();
  ctx.restore();
}

function scorePop(ctx, x, y, text, alpha) {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = "700 26px " + DISPLAY;
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFE9A8";
  ctx.shadowColor = "rgba(255,196,0,0.7)";
  ctx.shadowBlur = 16;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** mini ledger card — mirrors the original NO/name/score ranking row */
function ledgerCard(ctx, x, y, opts) {
  const o = opts || {};
  ctx.save();
  ctx.globalAlpha = clamp(o.alpha, 0, 1);
  const w = 300;
  const h = 62;
  paintPlate(ctx, x, y, w, h, { radius: 12 });
  // NO medallion
  const g = ctx.createLinearGradient(x + 10, y + 10, x + 10, y + h - 10);
  g.addColorStop(0, "#F8E6B0");
  g.addColorStop(1, "#9A6C1E");
  roundRectPath(ctx, x + 12, y + 15, 34, 32, 8);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.font = "700 16px " + SANS;
  ctx.fillStyle = "#1A1206";
  ctx.textAlign = "center";
  ctx.fillText(String(o.rank || 1), x + 29, y + 36);
  ctx.textAlign = "left";
  ctx.font = "16px " + SANS;
  ctx.fillStyle = "#FFE9A8";
  ctx.fillText(String(o.name || "Guest"), x + 58, y + 30);
  ctx.font = "italic 12px " + DISPLAY;
  ctx.fillStyle = "rgba(169,183,159,0.85)";
  ctx.fillText(o.label || "leaderboard", x + 58, y + 48);
  ctx.font = "700 22px " + SANS;
  ctx.fillStyle = "#FFC400";
  ctx.textAlign = "right";
  ctx.shadowColor = "rgba(255,196,0,0.6)";
  ctx.shadowBlur = 12;
  ctx.fillText(String(o.score != null ? o.score : 0), x + w - 16, y + 40);
  ctx.restore();
}

function vineDot(ctx, x, y, r, alpha, now, time) {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.2, x, y, r * (now ? 1.25 + Math.sin(time / 300) * 0.1 : 1.1));
  g.addColorStop(0, now ? "#FFF3C4" : "#5FD38A");
  g.addColorStop(1, "rgba(11,61,46,0.9)");
  ctx.beginPath();
  ctx.arc(x, y, r * (now ? 1.2 : 1), 0, TAU);
  ctx.fillStyle = g;
  ctx.shadowColor = now ? "rgba(255,196,0,0.7)" : "rgba(95,211,138,0.35)";
  ctx.shadowBlur = now ? 16 : 6;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(221,175,74,0.7)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

/** cheap hex mixer for gradients (no colorjs dependency) */
function mixHex(a, b, t) {
  const pa = parseHex(a);
  const pb = parseHex(b);
  const k = clamp(t, 0, 1);
  const c = [0, 1, 2].map((i) => Math.round(lerp(pa[i], pb[i], k)));
  return "rgb(" + c.join(",") + ")";
}

function parseHex(hex) {
  const h = String(hex || "#000000").replace("#", "");
  const full = h.length === 3 ? h.split("").map((ch) => ch + ch).join("") : h;
  const n = parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export default TutorialDirector;
