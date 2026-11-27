/**
 * SERPINA: EMERALD SERPENT · 启动与会话流程（main.js）
 * ------------------------------------------------------------------
 * 把「公共管线」（i18n / 域名锁 / 广告桥 / 存档 / 音频 / 素材）与
 * 「玩法层」SnakeGame、「绘制层」SceneRenderer、「界面层」
 * UIManager / TutorialDirector / ShareStudio 串成一条完整生命周期：
 *
 *   boot（站点地址 → 健康游戏忠告 → 蛇形进度条）
 *     → menu（模式 / 昵称 / 排行榜 / 关卡）
 *     → game（rAF 主循环：engine.update → 事件分发 → renderer.render → ui.setHud）
 *     → results（结算 → 排行榜写入 → 分享卡片）→ menu
 *
 * 输入：桌面 = 方向键 / WASD + 空格（暂停）+ P + Esc + Enter/R；
 *       移动 = 舞台滑动手势 + UI 的黄铜方向盘（ui 触发 onDirection）。
 *
 * 1:1 复刻口径（原作 jQuery 贪吃蛇）全部由 engine.js 保证：54×40 网格、初始 3 节、
 * 头在 (26,20) 向左、100ms/tick、每吃 5 个 −10ms（下限 10ms）、撞墙或自撞即结束、
 * 分数 = 吃到食物数、昵称空则「游客/Guest」、排行榜按分数降序插入且可清除。
 * 本文件只调度，不改任何数值。
 */

import { GAME_CONFIG, GRID, STAGE, THEME } from "../config/game.config.js";
import { LEVELS } from "../config/levels.js";
import { DOMAIN_CONFIG } from "../config/domains.config.js";
import { ADS_CONFIG } from "../config/ads.config.js";
import { LOCALES } from "../config/locales.js";

import { I18n } from "./core/i18n.js";
import { SaveStore } from "./core/save.js";
import { AudioEngine } from "./core/audio.js";
import { DomainGuard } from "./core/domain.js";
import { AdsBridge } from "./core/ads.js";

import { AssetPack } from "./art/assets.js";
import { SceneRenderer } from "./art/renderer.js";
import { SnakeGame, cellToWorld } from "./game/engine.js";

import { UIManager } from "./ui/ui.js";
import { TutorialDirector } from "./ui/tutorial.js";
import { ShareStudio } from "./ui/share.js";

/* ------------------------------ 小工具 ------------------------------ */

const $ = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const has = (obj, name) => !!obj && typeof obj[name] === "function";
/** 安全调用：跨模块存在同义方法名（tick/frame 等）时不因命名差异炸掉 */
function call(obj, names, ...args) {
  for (const n of [].concat(names)) {
    if (has(obj, n)) return obj[n](...args);
  }
  return undefined;
}

/* 一帧最多推进的模拟毫秒：切后台回来不「瞬移」多格（原作无此保护） */
const MAX_FRAME_MS = 50;
/* 一次死亡允许的广告复活次数（与 ads.config 的 maxPerRun 双保险） */
const REVIVE_PER_RUN = 1;
const MODE_IDS = ["classic", "campaign", "zen"];

const params = readQuery();

const app = {
  ready: false,
  session: 0,
  i18n: null,
  save: null,
  audio: null,
  domain: null,
  ads: null,
  assets: null,
  renderer: null,
  engine: null,
  ui: null,
  tutorial: null,
  share: null,
  mode: "classic",
  levelIndex: 0,
  running: false,
  lastFrame: 0,
  timeMs: 0,
  adPaused: false,
  reviveUsed: 0,
  doubleBusy: false,
  locked: false,
  referral: "",
  quality: "auto",
  shake: true,
  tutorialOn: false,
  lastSkin: "",
  pendingResults: null
};

/* ------------------------------ 启动参数 ------------------------------ */

function readQuery() {
  const out = {};
  try {
    const q = new URLSearchParams(location.search);
    q.forEach((v, k) => { out[k] = v; });
  } catch (e) { /* 非法 query 忽略 */ }
  return out;
}

/** 分享裂变入口：?ref=share&from=<昵称>&score=<n>&mode=<id>&level=<id> */
function readLaunchLinks() {
  if (params.ref === "share" && params.from) {
    app.referral = String(params.from).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 24);
  }
  if (MODE_IDS.includes(params.mode)) app.mode = params.mode;
  const lvl = Number(params.level);
  if (Number.isFinite(lvl) && lvl > 0) {
    app.levelIndex = clamp(Math.round(lvl) - 1, 0, LEVELS.length - 1);
  } else if (params.level) {
    const idx = LEVELS.findIndex((l) => l && l.id === String(params.level));
    if (idx >= 0) app.levelIndex = idx;
  }
  if (["high", "low", "auto"].includes(params.quality)) app.quality = params.quality;
}

/* ------------------------------ 致命兜底 ------------------------------ */

function fatal(err) {
  console.error("[serpina] fatal", err);
  const msg = String((err && err.message) || err || "Unknown error");
  if (app.ui && has(app.ui, "showFatal")) app.ui.showFatal(msg);
  else {
    const box = $("fatal");
    const node = $("fatal-msg");
    if (node) node.textContent = msg;
    if (box) box.classList.remove("hidden");
  }
}

window.addEventListener("error", (e) => { if (!app.ready) fatal(e.error || e.message); });
window.addEventListener("unhandledrejection", (e) => { if (!app.ready) fatal(e.reason); });

/* ------------------------------ 文档元信息（OG / Twitter） ------------------------------ */

function applyDocumentMeta() {
  const i = app.i18n;
  const title = i.t("meta_title");
  const desc = i.t("meta_description");
  if (title && title !== "meta_title") document.title = title;
  if (desc && desc !== "meta_description") {
    setMeta("name", "description", desc);
    setMeta("property", "og:description", desc);
    setMeta("name", "twitter:description", desc);
  }
  setMeta("property", "og:title", title);
  setMeta("name", "twitter:title", title);
  setMeta("property", "og:site_name", "pipygames.com");
  setMeta("property", "og:type", "website");
  setMeta("name", "twitter:card", "summary_large_image");
}

function setMeta(attr, key, value) {
  if (!value || value === key) return;
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", value);
}

/* ------------------------------ 音乐路由 ------------------------------ */

function bgmForScene() {
  const screen = app.ui ? app.ui.screen : "boot";
  if (screen !== "game") return "menu_theme";
  const st = app.engine ? app.engine.state : null;
  if (st && st.boss) return "boss_theme";
  const theme = (st && st.level && st.level.theme) || "greenhouse";
  if (theme === "night") return "night";
  if (theme === "twilight") return "twilight";
  if (theme === "boss") return "boss_theme";
  return "greenhouse";
}

function syncBgm() {
  if (!app.audio || app.locked) return;
  const name = bgmForScene();
  const volume = name === "boss_theme" ? 0.58 : name === "menu_theme" ? 0.5 : 0.46;
  call(app.audio, "playBgm", name, { volume });
}

/* ------------------------------ 渲染参数 ------------------------------ */

function renderOptions() {
  const coarse = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
    (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  const q = normalizeQuality(app.quality);
  return {
    quality: q === "auto" ? (coarse ? "low" : "high") : q,
    shake: app.shake,
    stage: STAGE,
    grid: GRID,
    theme: THEME,
    dpr: clamp(window.devicePixelRatio || 1, 1, q === "low" ? 1.5 : 2)
  };
}

/**
 * 画质档归一：存档用 auto|high|balanced|fast（save.js 的白名单），
 * 渲染器只认 high|low，balanced 按 high 处理、fast 按 low 处理。
 */
function normalizeQuality(q) {
  if (q === "fast" || q === "low") return "low";
  if (q === "high" || q === "balanced") return "high";
  return "auto";
}

/* ------------------------------ 一局游戏的开始 ------------------------------ */

function newEngine(mode, levelIndex) {
  const idx = clamp(Math.round(levelIndex || 0), 0, LEVELS.length - 1);
  const engine = new SnakeGame({ config: GAME_CONFIG, levels: LEVELS, mode, levelIndex: idx, rng: Math.random });
  engine.setBest(app.save && has(app.save, "bestFor") ? app.save.bestFor(mode) : 0);
  return engine;
}

function startRun(mode, levelIndex) {
  const m = MODE_IDS.includes(mode) ? mode : "classic";
  const idx = clamp(Math.round(levelIndex || 0), 0, LEVELS.length - 1);
  app.mode = m;
  app.levelIndex = m === "campaign" ? idx : 0;
  app.session++;
  app.reviveUsed = 0;
  app.doubleBusy = false;
  app.pendingResults = null;
  app.lastSkin = "";

  app.engine = newEngine(app.mode, app.levelIndex);
  if (app.renderer) {
    if (has(app.renderer, "setOptions")) app.renderer.setOptions(renderOptions());
    const theme = m === "campaign" && LEVELS[app.levelIndex] ? LEVELS[app.levelIndex].theme : "greenhouse";
    call(app.renderer, "setTheme", theme);
    call(app.renderer, "resize");
  }
  if (app.ads) call(app.ads, "resetRun");

  app.ui.showScreen("game");
  app.ui.setHud(app.engine.state);
  app.ui.setHint(hintForRun());
  if (app.tutorial) call(app.tutorial, "setPlayerName", () => app.ui.getName());

  /* 首次进入（或设置里主动重看）播放分步教学；教学期间先不放行计时 */
  const seen = !!app.save.state.seenHowto;
  const wantTutorial = params.tutorial !== "0" && (!seen || !!app.save.state.settings.replayTutorial) && m !== "zen";
  if (wantTutorial) openTutorial();
  else closeTutorial(false);

  app.engine.start();
  app.running = !wantTutorial;
  app.lastFrame = performance.now();
  syncBgm();
  track("run_start", { mode: app.mode, level: app.levelIndex + 1 });
}

function hintForRun() {
  if (app.mode === "campaign") return "hint_campaign";
  if (app.mode === "zen") return "hint_zen";
  return "hint_classic";
}

/* ------------------------------ 玩法引导层 ------------------------------ */

function openTutorial() {
  if (!app.tutorial) return;
  app.tutorialOn = true;
  call(app.tutorial, "start", { instant: params.tutorial === "instant" });
  if (has(app.ui, "setTutorialVisible")) app.ui.setTutorialVisible(true);
}

function closeTutorial(markSeen) {
  app.tutorialOn = false;
  call(app.tutorial, "stop");
  if (has(app.ui, "setTutorialVisible")) app.ui.setTutorialVisible(false);
  if (markSeen !== false) {
    if (app.save && has(app.save, "markSeenHowto")) app.save.markSeenHowto();
    if (app.save && app.save.state.settings) app.save.state.settings.replayTutorial = false;
  }
}

/** 教学结束 → 放行本局（引擎此时仍是 running，只是没有被 update 推进） */
function resumeAfterTutorial() {
  if (!app.engine || app.running) return;
  if (app.engine.state.status === "dead") return;
  app.engine.resume();
  app.running = app.ui.screen === "game";
  app.lastFrame = performance.now();
}

/** 引擎事件 → 教学的分步完成判定与实时提示（引导层自带 rAF，本文件不驱动它） */
function tutorialFeed(evt) {
  if (!app.tutorial) return;
  if (has(app.tutorial, "onEngineEvent")) app.tutorial.onEngineEvent(evt);
}

/* ------------------------------ 事件分发（音效 / 粒子 / UI） ------------------------------ */

function handleEvents() {
  const events = app.engine.drainEvents();
  if (!events || !events.length) return;
  const a = app.audio;
  const r = app.renderer;

  for (const evt of events) {
    tutorialFeed(evt);
    switch (evt.type) {
      case "turn":
        if (a) call(a, "turn", evt.dir);
        break;
      case "eat": {
        const kind = evt.food && evt.food.kind;
        const name = kind === "berry" ? "berry" : kind === "beetle" ? "beetle" : kind === "blight" ? "blight" : "eat";
        if (a) call(a, "playSfx", name, { volume: 0.85, rate: 0.96 + Math.random() * 0.1 });
        if (r) call(r, "spawnFx", "eat", cellToWorld(evt.col, evt.row), { kind });
        checkSkinChange();
        break;
      }
      case "powerup":
        if (a) {
          call(a, "playSfx", "powerup", { volume: 0.8 });
          call(a, "playSfx", evt.id, { volume: 0.5 });
        }
        if (r) call(r, "spawnFx", "power", cellToWorld(evt.col, evt.row), { id: evt.id });
        app.ui.toast("power_" + evt.id, 1600);
        break;
      case "expire":
        if (a) call(a, "playSfx", "ui_back", { volume: 0.3 });
        break;
      case "speedUp":
        if (a) call(a, "playSfx", "speedup", { volume: 0.5 });
        app.ui.toast("hint_speed", 1500);
        break;
      case "telegraph":
        if (a) call(a, "playSfx", "boss_dash", { volume: 0.5 });
        if (r) call(r, "screenShake", app.shake ? 3 : 0, 220);
        app.ui.setHint("hint_boss_telegraph");
        break;
      case "bossHit":
        if (a) call(a, "playSfx", "boss_hit", { volume: 0.7 });
        if (r) call(r, "spawnFx", "boss", cellToWorld(evt.col || 0, evt.row || 0), { kind: "hit" });
        break;
      case "bossSpawn":
        if (a) call(a, "playSfx", "boss_roar", { volume: 0.9 });
        syncBgm();
        app.ui.setHint("hint_boss");
        break;
      case "bossDown":
        if (a) call(a, "playSfx", "boss_down", { volume: 0.95 });
        if (r) call(r, "spawnFx", "boss", null, { kind: "down" });
        app.ui.setHint("hint_boss_down");
        break;
      case "levelup":
        onLevelCleared();
        break;
      case "die":
        onDeath(evt);
        break;
      case "revive":
        if (r) call(r, "spawnFx", "level", null, { kind: "revive" });
        break;
      default:
        break;
    }
  }
  if (app.ui) {
    const st = app.engine.state;
    app.ui.setHud(st);
    app.ui.setBossBar(st.boss);
  }
}

/** 长度跨过成长门槛（juvenile → emerald → goldCrown）时给一次光爆 */
function checkSkinChange() {
  const skin = app.engine.state.serpent.skin;
  if (skin === app.lastSkin) return;
  app.lastSkin = skin;
  const head = app.engine.state.serpent.head;
  if (app.renderer && head) call(app.renderer, "spawnFx", "level", cellToWorld(head.col, head.row), { kind: "skin" });
  if (app.audio) call(app.audio, "playSfx", "unlock", { volume: 0.65 });
  if (app.save && has(app.save, "unlockSkin")) app.save.unlockSkin(skin);
  app.ui.toast("hint_skin_" + String(skin).toLowerCase(), 2200);
}

/* ------------------------------ 关卡通关 / 死亡 / 结算 ------------------------------ */

function onLevelCleared() {
  const st = app.engine.state;
  const level = LEVELS[st.levelIndex] || null;
  if (app.audio) call(app.audio, "playSfx", "level_clear", { volume: 0.9 });
  if (app.renderer) call(app.renderer, "spawnFx", "level", null, { kind: "clear" });
  if (app.save && level && has(app.save, "recordLevelResult")) {
    app.save.recordLevelResult({
      levelId: level.id,
      index: st.levelIndex,
      score: st.score,
      target: level.targetFood,
      cleared: true
    });
  }
  if (app.ads) call(app.ads, "onLevelCleared");
  if (app.save) app.save.save();
  finishRun({
    levelCleared: true,
    hasNext: st.levelIndex + 1 < LEVELS.length,
    nextIndex: st.levelIndex + 1
  });
}

function onDeath(evt) {
  const a = app.audio;
  if (a) {
    call(a, "death", evt.cause);
    if (evt.cause === "wall") call(a, "playSfx", "wall_hit", { volume: 0.8 });
    if (evt.cause === "self") call(a, "playSfx", "self_hit", { volume: 0.8 });
  }
  if (app.renderer) {
    const col = clamp(evt.col == null ? 0 : evt.col, 0, GRID.cols - 1);
    const row = clamp(evt.row == null ? 0 : evt.row, 0, GRID.rows - 1);
    call(app.renderer, "spawnFx", "die", cellToWorld(col, row), { cause: evt.cause });
    call(app.renderer, "screenShake", app.shake ? 7 : 0, 340);
  }
  finishRun({ levelCleared: false, cause: evt.cause || "unknown" });
}

function finishRun(extra) {
  app.running = false;
  const st = app.engine.state;
  const mode = st.mode;
  const score = st.score;
  const prevBest = app.save.bestFor(mode);
  const isNewBest = score > prevBest;
  const name = app.ui.getName() || app.save.state.name || (app.i18n.isZh ? "游客" : "Guest");

  if (app.save && has(app.save, "recordRun")) {
    app.save.recordRun({
      mode,
      score,
      length: st.serpent.length,
      foodsEaten: st.foodsEaten,
      levelIndex: st.levelIndex,
      cause: extra.cause || "unknown",
      cleared: !!extra.levelCleared,
      coins: st.coins,
      xp: st.xp,
      name
    });
  }

  /* 排行榜：与原作一致 —— 昵称 + 分数降序插入 + 序号重排；0 分不记录 */
  if (score > 0 && app.save && has(app.save, "addBoardEntry")) {
    app.save.addBoardEntry({ name, score, mode, at: Date.now() });
  }
  if (app.save) app.save.save();

  const payload = {
    mode,
    score,
    best: app.save.bestFor(mode),
    length: st.serpent.length,
    levelIndex: st.levelIndex,
    level: LEVELS[st.levelIndex] || null,
    cause: extra.cause || "unknown",
    levelCleared: !!extra.levelCleared,
    hasNext: !!extra.hasNext,
    nextIndex: extra.nextIndex,
    isNewBest,
    rank: has(app.save, "rankIndex") ? app.save.rankIndex({ score, mode }) : 0,
    name,
    coins: st.coins,
    xp: st.xp
  };
  app.pendingResults = payload;

  mountReviveSlot(payload);
  app.ui.showResults(payload);
  if (app.save.board) app.ui.renderLeaderboard(app.save.board());
  syncBgm();
  track("run_end", { mode, score, cause: payload.cause, cleared: payload.levelCleared });

  /* 通关插屏：ads.config 未启用时静默跳过 */
  if (payload.levelCleared && app.ads) {
    app.ads.interstitial("afterLevel", { level: payload.levelIndex + 1 }).catch(() => {});
  }
}

/** 结算页的「看广告复活」按钮位（广告未启用 → 不放按钮） */
function mountReviveSlot(payload) {
  if (!has(app.ui, "setReviveRequest")) return;
  const eligible = app.ads && app.ads.canShow("rewardedRevive") &&
    app.reviveUsed < REVIVE_PER_RUN && !payload.levelCleared && payload.score > 0;
  if (!eligible) { app.ui.setReviveRequest(null); return; }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-revive";
  btn.textContent = app.i18n.t("revive_offer");
  btn.addEventListener("click", () => requestRevive(btn));
  app.ui.setReviveRequest(btn);
}

async function requestRevive(btn) {
  if (app.reviveUsed >= REVIVE_PER_RUN) return;
  if (btn) btn.disabled = true;
  const granted = app.ads ? await app.ads.rewarded("rewardedRevive") : true;
  if (btn) btn.disabled = false;
  if (!granted) {
    app.ui.toast("ad_skipped", 1600);
    return;
  }
  app.reviveUsed++;
  if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
  app.engine.revive();
  app.running = true;
  app.lastFrame = performance.now();
  if (app.audio) call(app.audio, "playSfx", "resume", { volume: 0.7 });
  app.ui.showScreen("game");
  app.ui.setHint("hint_revive");
  track("revive", { mode: app.mode });
}

/* ------------------------------ 分享 ------------------------------ */

function openShare(context) {
  if (!app.share) return;
  const st = app.engine ? app.engine.state : null;
  const r = app.pendingResults || {};
  app.share.open(Object.assign({
    name: app.ui.getName(),
    score: r.score != null ? r.score : (st ? st.score : 0),
    best: app.save.bestFor(app.mode),
    length: st ? st.serpent.length : 0,
    mode: app.mode,
    levelIndex: app.levelIndex,
    referral: app.referral
  }, context || {}));
  if (app.audio) call(app.audio, "playSfx", "share_pop", { volume: 0.6 });
}

/** 结算「翻倍」奖励：激励视频位（未启用直接到账） */
async function doubleReward() {
  const payload = app.pendingResults;
  if (!payload || app.doubleBusy || payload.doubled) return;
  app.doubleBusy = true;
  const granted = app.ads ? await app.ads.rewarded("doubleScore") : true;
  if (granted) {
    payload.score = payload.score * 2;
    payload.doubled = true;
    app.ui.showResults(payload);
    app.ui.toast("ad_doubled", 1800);
    track("double_score", { mode: app.mode, score: payload.score });
  }
  app.doubleBusy = false;
}

/* ------------------------------ 埋点 ------------------------------ */

function track(name, payload) {
  try {
    const sdk = window.GameSDK;
    if (sdk && typeof sdk.track === "function") sdk.track(name, payload || {});
  } catch (e) { /* 埋点永不影响玩法 */ }
}

/* ------------------------------ 输入 ------------------------------ */

const KEY_DIR = {
  ArrowLeft: "left", ArrowUp: "up", ArrowRight: "right", ArrowDown: "down",
  KeyA: "left", KeyW: "up", KeyD: "right", KeyS: "down"
};

function onKeyDown(e) {
  const tag = (e.target && e.target.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA") {
    if (e.code === "Escape" && e.target.blur) e.target.blur();
    return;
  }
  const dir = KEY_DIR[e.code];
  if (dir) {
    e.preventDefault();
    firstGesture();
    if (app.running && app.engine) app.engine.setDirection(dir);
    return;
  }
  if (e.code === "Space" || e.code === "KeyP") { e.preventDefault(); togglePause(); return; }
  if (e.code === "Escape") {
    e.preventDefault();
    if (app.ui.screen === "game") pauseGame(false);
    else if (has(app.ui, "closeAllModals")) app.ui.closeAllModals();
    return;
  }
  if (e.code === "Enter") {
    if (app.ui.screen === "menu") { e.preventDefault(); startRun(app.mode, app.levelIndex); }
    else if (app.ui.screen === "results") { e.preventDefault(); restartRun(); }
  }
  if (e.code === "KeyR" && (app.ui.screen === "results" || app.ui.screen === "pause")) restartRun();
}

/* 触摸：舞台滑动手势（与原作四向键盘操作一一对应） */
const swipe = { active: false, x: 0, y: 0, fired: false };

function onTouchStart(e) {
  if (!e.touches || e.touches.length !== 1) return;
  swipe.active = true;
  swipe.fired = false;
  swipe.x = e.touches[0].clientX;
  swipe.y = e.touches[0].clientY;
  firstGesture();
}

function onTouchMove(e) {
  if (!swipe.active || swipe.fired || !e.touches || e.touches.length !== 1) return;
  const dx = e.touches[0].clientX - swipe.x;
  const dy = e.touches[0].clientY - swipe.y;
  const TH = 26;
  if (Math.abs(dx) < TH && Math.abs(dy) < TH) return;
  const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
  swipe.fired = true;
  if (app.running && app.engine) app.engine.setDirection(dir);
  if (e.cancelable) e.preventDefault();
}

function onTouchEnd() { swipe.active = false; }

/* 首次用户手势：解锁 WebAudio（浏览器自动播放策略） */
let gestureBound = false;
function firstGesture() {
  if (gestureBound) return;
  gestureBound = true;
  if (app.audio) app.audio.unlock().then(() => syncBgm()).catch(() => {});
}

function bindGlobalInput() {
  window.addEventListener("keydown", onKeyDown, { passive: false });
  const stage = $("stage");
  if (stage) {
    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: true });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: true });
  }
  ["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, firstGesture, { once: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && app.running) pauseGame(true);
  });
  window.addEventListener("resize", () => {
    call(app.renderer, "resize");
    call(app.tutorial, "resize");
  });
}

/* ------------------------------ 暂停 / 流程 ------------------------------ */

function pauseGame(auto) {
  if (!app.running || !app.engine) return;
  if (app.engine.state.status === "dead") return;
  app.engine.pause();
  app.running = false;
  if (app.audio) call(app.audio, "playSfx", "pause", { volume: 0.6 });
  app.ui.showScreen("pause");
  if (auto) app.ui.toast("hint_auto_pause", 2200);
  if (app.tutorialOn) closeTutorial(true);
  track("pause", { mode: app.mode, auto: !!auto });
}

function resumeGame() {
  if (!app.engine) return;
  if (app.tutorialOn) { closeTutorial(true); }
  app.engine.resume();
  app.running = true;
  app.lastFrame = performance.now();
  if (app.audio) call(app.audio, "playSfx", "resume", { volume: 0.6 });
  app.ui.showScreen("game");
}

function pauseOverlayOpen() {
  const u = app.ui;
  return !!u && ((u.modalStack && u.modalStack.indexOf("pause") >= 0) || u.screen === "pause");
}

function togglePause() {
  if (!app.running && pauseOverlayOpen()) { resumeGame(); return; }
  if (app.tutorialOn) { closeTutorial(true); resumeAfterTutorial(); return; }
  if (app.ui.screen === "game") pauseGame(false);
}

function restartRun() { startRun(app.mode, app.levelIndex); }

function goHome() {
  app.running = false;
  closeTutorial(false);
  app.ui.showScreen("menu");
  syncMenu();
  syncBgm();
}

/* ------------------------------ 菜单数据 ------------------------------ */

function syncMenu() {
  if (!app.ui) return;
  app.ui.setName(app.save.state.name || "");
  if (app.save.board) app.ui.renderLeaderboard(app.save.board());
  if (has(app.ui, "setMenuStats")) {
    app.ui.setMenuStats({
      classicBest: app.save.bestFor("classic"),
      campaignBest: app.save.bestFor("campaign"),
      zenBest: app.save.bestFor("zen"),
      cleared: has(app.save, "clearedCount") ? app.save.clearedCount() : 0,
      totalLevels: LEVELS.length,
      stars: has(app.save, "totalStars") ? app.save.totalStars() : 0,
      starsMax: has(app.save, "totalStarsMax") ? app.save.totalStarsMax() : LEVELS.length * 3,
      xp: app.save.state.xp || 0,
      career: has(app.save, "career") ? app.save.career() : null,
      referral: app.referral
    });
  }
  if (has(app.ui, "renderLevelSelect")) {
    app.ui.renderLevelSelect(LEVELS.map((l, i) => {
      const rec = has(app.save, "getLevel") ? app.save.getLevel(l.id) : null;
      return {
        id: l.id,
        index: i,
        name: l.nameKey ? app.i18n.t(l.nameKey) : l.name,
        target: l.targetFood,
        tickMs: l.tickMs,
        boss: !!l.boss,
        theme: l.theme,
        unlocked: has(app.save, "isLevelUnlocked") ? app.save.isLevelUnlocked(i) : true,
        stars: (rec && rec.stars) || 0,
        best: (rec && rec.score) || 0
      };
    }));
  }
  if (has(app.ui, "applySettings")) app.ui.applySettings(app.save.state.settings);
}

/* ------------------------------ 设置 ------------------------------ */

function applySettings(patch) {
  if (!patch) return;
  const next = Object.assign({}, app.save.state.settings, patch);
  if (patch.bgm != null) next.bgm = clamp(Number(patch.bgm) || 0, 0, 1);
  if (patch.sfx != null) next.sfx = clamp(Number(patch.sfx) || 0, 0, 1);
  if (patch.quality) {
    /* 写回存档白名单词汇：low/fast → fast，high/balanced → high，其余 → auto */
    const nq = normalizeQuality(patch.quality);
    next.quality = nq === "low" ? "fast" : nq === "high" ? "high" : "auto";
  }
  if (patch.shake != null) next.shake = !!patch.shake;
  app.save.setSettings(next);
  app.shake = next.shake !== false;
  app.quality = next.quality || "auto";
  if (app.audio) app.audio.setVolumes(next);
  if (app.renderer && has(app.renderer, "setOptions")) app.renderer.setOptions(renderOptions());
  track("settings", { bgm: next.bgm, sfx: next.sfx, quality: next.quality, shake: next.shake });
}

/* ------------------------------ 主循环 ------------------------------ */

function loop(now) {
  requestAnimationFrame(loop);
  const dt = clamp(now - (app.lastFrame || now), 0, MAX_FRAME_MS);
  app.lastFrame = now;
  app.timeMs += dt;

  /* 教学层自带 rAF；这里只负责判断它是否已经放完 */
  if (app.tutorialOn && app.tutorial && !app.tutorial.active) {
    closeTutorial(true);
    resumeAfterTutorial();
  }

  if (app.running && app.engine) {
    app.engine.update(dt);
    handleEvents();
  }

  if (app.renderer && app.engine) {
    const meta = { timeMs: app.timeMs, shake: app.shake };
    app.renderer.render(app.engine.state, dt, meta);
  }
}

/* ------------------------------ 域名锁 ------------------------------ */

function installDomainGuard() {
  app.domain = new DomainGuard(DOMAIN_CONFIG, app.i18n);
  const locked = app.domain.guard({
    onLock: (info) => {
      app.locked = true;
      app.running = false;
      if (app.audio) app.audio.stopBgm(200);
      if (has(app.ui, "showDomain")) app.ui.showDomain(info);
    },
    onTick: (secondsLeft) => { if (app.locked && has(app.ui, "updateDomain")) app.ui.updateDomain(secondsLeft); }
  });
  return !locked;
}

/* ------------------------------ 广告桥 ------------------------------ */

function installAds() {
  app.ads = new AdsBridge(ADS_CONFIG, app.i18n);
  app.ads.init({
    onOverlayShow: (text) => { if (has(app.ui, "showAd")) app.ui.showAd(text); app.running = false; },
    onOverlayHide: () => {
      if (has(app.ui, "hideAd")) app.ui.hideAd();
      if (app.engine && app.ui.screen === "game" && app.engine.state.status === "running") {
        app.running = true;
        app.lastFrame = performance.now();
      }
    },
    onStart: () => { app.adPaused = true; if (app.engine) app.engine.pause(); },
    onEnd: () => {
      app.adPaused = false;
      if (app.engine && app.ui.screen === "game" && app.engine.state.alive) app.engine.resume();
    }
  });
}

/* ------------------------------ 界面回调接线 ------------------------------ */

function bindUi() {
  app.ui.bind({
    onStart: (mode, levelIndex) => { firstGesture(); startRun(mode, levelIndex); },
    onRestart: () => restartRun(),
    onNextLevel: (index) => startRun("campaign", index != null ? index : app.levelIndex + 1),
    onHome: () => goHome(),
    onPause: () => pauseGame(false),
    onResume: () => resumeGame(),
    onDirection: (dir) => { if (app.running && app.engine) app.engine.setDirection(dir); },
    onNameChange: (name) => { app.save.setName(name); app.save.save(); },
    onShare: (ctx) => openShare(ctx),
    onRevive: () => requestRevive(null),
    onDouble: () => doubleReward(),
    onSettings: (patch) => applySettings(patch),
    onClearBoard: () => {
      app.save.clearBoard();
      app.save.save();
      app.ui.renderLeaderboard(app.save.board ? app.save.board() : []);
      app.ui.toast("board_cleared", 1800);
      if (app.audio) call(app.audio, "playSfx", "ui_back", { volume: 0.6 });
    },
    onReplayTutorial: () => {
      app.save.state.settings.replayTutorial = true;
      if (app.ui.screen !== "game") startRun(app.mode, app.levelIndex);
      openTutorial();
    },
    onTutorialReplay: () => openTutorial(),
    onTutorialSkip: () => { closeTutorial(true); resumeAfterTutorial(); },
    onHowtoClose: () => app.ui.showScreen("menu"),
    onDomainGo: () => app.domain && app.domain.goNow()
  });
}

/* ------------------------------ 启动 ------------------------------ */

async function boot() {
  /* 1) 语言 + 界面骨架 */
  app.i18n = new I18n(LOCALES);
  app.i18n.init();
  applyDocumentMeta();

  app.ui = new UIManager(document, { i18n: app.i18n, config: GAME_CONFIG });
  app.ui.showScreen("boot");
  app.ui.setLoadingProgress(0.02, "boot_start");

  /* 2) 公共 SDK（埋点 / 存档守护 / 域名 / 广告） */
  const sdk = window.GameSDK || null;
  if (sdk && typeof sdk.init === "function") {
    try { sdk.init({ domain: DOMAIN_CONFIG, ads: ADS_CONFIG }); } catch (e) { console.warn("[sdk] init failed", e); }
  }

  /* 3) 存档 */
  app.save = new SaveStore(GAME_CONFIG);
  if (app.save.bindSDK) app.save.bindSDK(sdk);
  app.save.load();
  app.shake = app.save.state.settings.shake !== false;
  app.quality = app.save.state.settings.quality || "auto";

  /* 4) 音频 / 素材 / 渲染 / 教学 / 分享 */
  app.audio = new AudioEngine();
  app.audio.setVolumes(app.save.state.settings);

  app.assets = new AssetPack();
  readLaunchLinks();

  app.renderer = new SceneRenderer($("stage"), {
    config: GAME_CONFIG,
    assets: app.assets,
    options: renderOptions()
  });
  if (has(app.renderer, "setOptions")) app.renderer.setOptions(renderOptions());
  call(app.renderer, "resize");

  const guide = $("guide");
  if (guide) {
    app.tutorial = new TutorialDirector(guide, {
      i18n: app.i18n,
      config: GAME_CONFIG,
      isTouch: !!app.ui.isTouch
    });
    call(app.tutorial, "resize");
  }

  app.share = new ShareStudio(() => app.renderer, {
    i18n: app.i18n,
    save: app.save,
    audio: app.audio,
    assets: app.assets,
    config: GAME_CONFIG,
    renderer: app.renderer,
    onToast: (m) => app.ui.toast(m, 1800)
  });

  bindUi();

  /* 5) 域名锁（未授权：加载完成 → 等 3 秒 → 跳转 pipygames.com） */
  const allowed = installDomainGuard();

  /* 6) 广告桥（enabled:false 时所有调用静默通过） */
  installAds();

  /* 7) 素材 + 音频并行装载，进度驱动蛇形进度条 */
  let assetRatio = 0;
  let audioRatio = 0;
  const paint = () => app.ui.setLoadingProgress(clamp(0.05 + assetRatio * 0.62 + audioRatio * 0.33, 0, 1));
  paint();
  await app.assets.load((r) => { assetRatio = r; paint(); });
  try { await app.audio.loadAll(); } catch (e) { console.warn("[audio] load skipped", e); }
  audioRatio = 1;
  paint();
  app.ui.setLoadingProgress(1, "boot_ready");

  bindGlobalInput();

  /* 8) 就绪 → 菜单 */
  app.ready = true;
  if (has(app.ui, "refresh")) app.ui.refresh();
  syncMenu();
  app.ui.showScreen("menu");
  if (!allowed) return;

  /* ?autoplay=1 / ?mode= / ?level= 直达开局（无头校验与分享落地用） */
  if (params.autoplay === "1" || params.level || params.mode) {
    firstGesture();
    startRun(params.mode || app.mode, app.levelIndex);
  }

  track("load", {
    lang: app.i18n.lang,
    mode: app.mode,
    missing_assets: Array.from(app.assets.failed || []).join(","),
    version: "1.0.0"
  });

  requestAnimationFrame((t) => { app.lastFrame = t; loop(t); });
  exposeTestApi();
}

/* ------------------------------ 测试钩子 ------------------------------ */

function exposeTestApi() {
  /**
   * tools/verify.cjs 依赖此对象「步进模拟时钟」而不是等待挂钟秒数：
   * 无头浏览器会节流 rAF，用真实时间等待会误判（见项目记忆 headless-canvas-raf-throttle）。
   */
  window.__SNAKE__ = {
    version: "1.0.0",
    get engine() { return app.engine; },
    get tutorialOn() { return app.tutorialOn; },
    renderer: app.renderer,
    ui: app.ui,
    tutorial: app.tutorial,
    assets: app.assets,
    i18n: app.i18n,
    save: app.save,
    audio: app.audio,
    ads: app.ads,
    domain: app.domain,
    app,
    state: () => (app.engine ? app.engine.state : null),
    api: {
      start: (mode, levelIndex) => startRun(mode || "classic", levelIndex || 0),
      forceLevel: (index) => startRun("campaign", index),
      setDir: (dir) => { if (app.engine) app.engine.setDirection(dir); },
      /** 步进 n 个 tick（每 tick 恰好一格，等价原作 setInterval 的一拍） */
      tick: (n) => {
        if (!app.engine) return 0;
        const count = Math.max(0, Math.round(n || 1));
        for (let i = 0; i < count; i++) app.engine.stepOnce();
        handleEvents();
        return count;
      },
      /** 用固定 dt 推进模拟时间，不受 rAF 节流影响 */
      step: (ms, dtMs) => {
        if (!app.engine) return 0;
        const stepMs = dtMs || 16;
        let acc = 0;
        for (let t = 0; t < ms; t += stepMs) { app.engine.update(stepMs); acc += stepMs; }
        handleEvents();
        return acc;
      },
      pause: () => pauseGame(false),
      resume: () => resumeGame(),
      home: () => goHome(),
      revive: () => requestRevive(null),
      double: () => doubleReward(),
      share: () => openShare(null),
      setQuality: (q) => applySettings({ quality: q }),
      clearBoard: () => { app.save.clearBoard(); app.save.save(); },
      frame: () => new Promise((r) => requestAnimationFrame(r))
    }
  };
}

/* ------------------------------ go ------------------------------ */

boot().catch(fatal);
