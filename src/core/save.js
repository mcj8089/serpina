/**
 * SERPINA · 存档（纪录 / 关卡星级 / 排行榜 / 设置 / 解锁 / 分享昵称）
 * ------------------------------------------------------------------
 * localStorage 为主，公共 SDK 的 shield 做校验和与数值上限守护：
 *   - 手改成天文数字 → 上报 tamper 并夹回合法范围；
 *   - SDK 缺失时自动降级为纯 localStorage，不崩；
 *   - 任何字段缺失 / 类型错误 / 越界 → 一律归一化成合法值。
 *
 * 排行榜（board）复刻原作行为：
 *   新记录按分数降序插入到对应位置，随后整表重排序号，超出上限的尾部丢弃，
 *   「清除记录」一键清空。昵称留空 = 原作口径的「游客 / Guest」。
 *
 * 说明：本文件用 namespace import 读取 config，因为 game.config.js / levels.js
 * 由引擎组并行产出；namespace 形式不会因某个具名导出暂缺而在运行时抛错。
 */

import * as CFG from "../../config/game.config.js";
import * as LEVELS_MOD from "../../config/levels.js";

const KEY = "serpina.save.v1";
const NAME_MAX = 24;
const BOARD_MAX = 20;
const SCORE_MAX = 1e7;

/* 关卡表（引擎未产出时退化为内置的 l1~l10 口径，保证存档逻辑独立可跑） */
const LEVEL_LIST = Array.isArray(LEVELS_MOD.LEVELS) ? LEVELS_MOD.LEVELS : [];
const FALLBACK_LEVEL_IDS = Array.from({ length: 10 }, (_, i) => "l" + (i + 1));
const LEVEL_IDS = new Set((LEVEL_LIST.length ? LEVEL_LIST : FALLBACK_LEVEL_IDS).map((l) => (typeof l === "string" ? l : l && l.id)));

/* 模式表（classic / campaign / zen 之外的 id 一律不上榜） */
const MODE_LIST = Array.isArray(CFG.MODES) ? CFG.MODES : [];
const FALLBACK_MODES = ["classic", "campaign", "zen"];
const MODE_IDS = new Set((MODE_LIST.length ? MODE_LIST : FALLBACK_MODES).map((m) => (typeof m === "string" ? m : m && m.id)));

/* 蛇皮解锁：与 config/game.config.js 的 THEME.skins 对齐 */
const SKIN_LIST = CFG.THEME && CFG.THEME.skins ? Object.keys(CFG.THEME.skins) : [];
const FALLBACK_SKINS = ["juvenile", "emerald", "goldCrown"];
const SKIN_IDS = new Set(SKIN_LIST.length ? SKIN_LIST : FALLBACK_SKINS);

export const DEFAULT_SETTINGS = {
  bgm: 0.7,
  sfx: 0.85,
  quality: "auto",
  shake: true
};

const QUALITIES = new Set(["auto", "high", "balanced", "fast"]);

const DEFAULT_STATE = {
  v: 1,
  name: "",
  bestScore: 0,
  classicBest: 0,
  campaignStars: {}, // { [levelId]: 0..3 }
  cleared: [], // 已通关的 levelId（顺序 = 首次通关顺序）
  coins: 0,
  xp: 0,
  seenHowto: false,
  settings: Object.assign({}, DEFAULT_SETTINGS),
  board: [], // [{ rank, name, score, mode, at }]
  shareCount: 0,
  plays: 0,
  stats: {
    longestSerpent: 0, // 生涯最长蛇身（节）
    foodsEaten: 0, // 生涯进食总数
    levelsCleared: 0, // 已通关关卡数（= cleared.length，读档时同步）
    bossesDefeated: 0, // 击败 BOSS 次数
    speedruns: 0 // 达成的最高速度档累计次数
  },
  unlocks: {
    skins: ["juvenile"], // 已解锁蛇皮（幼蛇恒开）
    seeds: [] // 已收集的种子（关卡奖励）
  }
};

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function clampInt(v, min, max, def) {
  return Math.round(clampNum(v, min, max, def));
}

const CONTROL_RE = new RegExp("[\\u0000-\\u001f\\u007f]", "g");

function cleanText(v, max) {
  return String(v == null ? "" : v)
    .replace(CONTROL_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** 排行榜昵称：空 = 「游客」，与原作 input placeholder 的行为一致 */
function boardName(v) {
  const n = cleanText(v, NAME_MAX);
  return n || "Guest";
}

/** ISO 时间戳，非法输入退化为「现在」 */
function stampOf(at) {
  if (at instanceof Date && !Number.isNaN(at.getTime())) return at.toISOString();
  const t = Date.parse(String(at == null ? "" : at));
  if (Number.isFinite(t)) return new Date(t).toISOString();
  return new Date().toISOString();
}

/** 稳定 id 列表（用于 cleared / seeds / skins），去重 + 限长 + 合法性过滤 */
function cleanIds(list, allowed, max) {
  const out = [];
  const arr = Array.isArray(list) ? list : [];
  for (const raw of arr) {
    const id = cleanText(raw, 24);
    if (!id) continue;
    if (allowed && !allowed.has(id)) continue;
    if (out.includes(id)) continue;
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** 降序插入 + 重排序号 + 截断 = 原作排行榜的三步行为 */
function normalizeBoard(list) {
  const rows = [];
  const arr = Array.isArray(list) ? list : [];
  for (const raw of arr) {
    if (!raw || typeof raw !== "object") continue;
    const score = clampInt(raw.score, 0, SCORE_MAX, 0);
    if (score <= 0) continue;
    const mode = MODE_IDS.has(cleanText(raw.mode, 16)) ? cleanText(raw.mode, 16) : "classic";
    rows.push({
      name: boardName(raw.name),
      score,
      mode,
      at: stampOf(raw.at)
    });
    if (rows.length >= BOARD_MAX * 4) break; // 手改存档塞一万行时的护栏
  }
  /* 分数相同 → 先到的排前面（复刻原作「insertBefore 第一个更小的」的稳定性） */
  rows.sort((a, b) => (b.score - a.score) || String(a.at).localeCompare(String(b.at)));
  const board = rows.slice(0, BOARD_MAX);
  board.forEach((row, i) => {
    row.rank = i + 1;
  });
  return board;
}

export class SaveStore {
  constructor(config) {
    this.config = config || null;
    this.state = this._clone(DEFAULT_STATE);
    this.sdk = null;
  }

  _clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  bindSDK(sdk) {
    this.sdk = sdk || null;
  }

  /* ------------------------------ 读 / 写 ------------------------------ */

  load() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch (e) {
      raw = null;
    }
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
    }
    if (!data || typeof data !== "object") data = {};

    const s = this.state;
    s.v = 1;
    s.name = cleanText(data.name, NAME_MAX);
    s.seenHowto = !!data.seenHowto;
    s.bestScore = clampInt(data.bestScore, 0, SCORE_MAX, 0);
    s.classicBest = clampInt(data.classicBest, 0, SCORE_MAX, 0);
    s.coins = clampInt(data.coins, 0, 1e9, 0);
    s.xp = clampInt(data.xp, 0, 1e9, 0);
    s.plays = clampInt(data.plays, 0, 1e7, 0);
    s.shareCount = clampInt(data.shareCount, 0, 1e7, 0);
    /* 老版本存档里只有 shares，迁移成 shareCount */
    if (!data.shareCount && Number.isFinite(Number(data.shares))) {
      s.shareCount = clampInt(data.shares, 0, 1e7, 0);
    }

    /* 两栏纪录互相守护：bestScore 不可能低于经典模式纪录 */
    s.bestScore = Math.max(s.bestScore, s.classicBest);

    if (data.settings && typeof data.settings === "object") {
      const d = data.settings;
      s.settings.bgm = clampNum(d.bgm != null ? d.bgm : d.music, 0, 1, DEFAULT_SETTINGS.bgm);
      s.settings.sfx = clampNum(d.sfx, 0, 1, DEFAULT_SETTINGS.sfx);
      s.settings.quality = QUALITIES.has(d.quality) ? d.quality : DEFAULT_SETTINGS.quality;
      s.settings.shake = d.shake !== false && d.motion !== false;
    }

    const stats = data.stats && typeof data.stats === "object" ? data.stats : {};
    s.stats.longestSerpent = clampInt(stats.longestSerpent, 0, 1e5, 0);
    s.stats.foodsEaten = clampInt(stats.foodsEaten, 0, 1e9, 0);
    s.stats.bossesDefeated = clampInt(stats.bossesDefeated, 0, 1e6, 0);
    s.stats.speedruns = clampInt(stats.speedruns, 0, 1e6, 0);
    /* 早期版本把统计摊平在顶层，读档时兼容一次 */
    if (!s.stats.foodsEaten && Number.isFinite(Number(data.totalFood))) {
      s.stats.foodsEaten = clampInt(data.totalFood, 0, 1e9, 0);
    }
    if (!s.stats.longestSerpent && Number.isFinite(Number(data.longest))) {
      s.stats.longestSerpent = clampInt(data.longest, 0, 1e5, 0);
    }

    /* 关卡星级：campaignStars（新）← levels[].stars（旧供体结构） */
    const starSrc = data.campaignStars && typeof data.campaignStars === "object"
      ? data.campaignStars
      : data.levels && typeof data.levels === "object"
        ? mapLevelStars(data.levels)
        : {};
    s.campaignStars = {};
    for (const id of Object.keys(starSrc)) {
      if (!LEVEL_IDS.has(id)) continue;
      const rec = starSrc[id];
      const stars = clampInt(rec && typeof rec === "object" ? rec.stars : rec, 0, 3, 0);
      if (stars > 0) s.campaignStars[id] = stars;
    }

    /* 通关列表：显式 cleared[] 优先，否则从星级推出来 */
    let cleared = cleanIds(data.cleared, LEVEL_IDS, LEVEL_IDS.size);
    if (!cleared.length) {
      cleared = Object.keys(s.campaignStars).filter((id) => s.campaignStars[id] >= 1);
    }
    const oldUnlocked = Array.isArray(data.unlockedLevels) ? data.unlockedLevels : [];
    if (cleared.length) {
      s.cleared = cleared;
    } else {
      s.cleared = cleanIds(oldUnlocked, LEVEL_IDS, LEVEL_IDS.size);
      for (const id of s.cleared) if (!s.campaignStars[id]) s.campaignStars[id] = 1;
    }
    s.stats.levelsCleared = s.cleared.length;

    /* 排行榜 */
    s.board = normalizeBoard(data.board);

    /* 解锁 */
    const unl = data.unlocks && typeof data.unlocks === "object" ? data.unlocks : {};
    const skins = cleanIds(unl.skins, SKIN_IDS, SKIN_IDS.size);
    if (!skins.includes("juvenile")) skins.unshift("juvenile");
    s.unlocks.skins = skins;
    s.unlocks.seeds = cleanIds(unl.seeds, null, 200);
    /* 旧档里的 seed 奖励（reward.seed）汇总进 seeds */
    if (!s.unlocks.seeds.length) s.unlocks.seeds = cleanIds(data.seeds, null, 200);

    if (this.sdk && this.sdk.shield) {
      try {
        this.sdk.shield.verify(data, KEY);
      } catch (e) {
        /* ignore */
      }
    }
    return this.state;
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
      if (this.sdk && this.sdk.shield) this.sdk.shield.save(this.state, KEY);
    } catch (e) {
      /* 隐私模式 / file:// 下可能失败，忽略 */
    }
    return this.state;
  }

  reset() {
    this.state = this._clone(DEFAULT_STATE);
    this.save();
    return this.state;
  }

  /* ------------------------------ 排行 / 纪录 ------------------------------ */

  /** 当前排行榜（降序、带 rank 序号） */
  board() {
    return this.state.board.map((r) => Object.assign({}, r));
  }

  /**
   * 复刻原作 rankingList()：按分数降序插入新纪录，然后整表重排序号。
   * entry: { name, score, mode, at } → 返回插入后的行（含 rank），非法输入返回 null。
   */
  addBoardEntry(entry) {
    const e = entry || {};
    const score = clampInt(e.score, 0, SCORE_MAX, 0);
    if (score <= 0) return null;
    const row = {
      name: boardName(e.name != null ? e.name : this.state.name),
      score,
      mode: MODE_IDS.has(cleanText(e.mode, 16)) ? cleanText(e.mode, 16) : "classic",
      at: stampOf(e.at)
    };
    const rows = this.state.board.slice();
    rows.push(row);
    this.state.board = normalizeBoard(rows);
    const placed = this.state.board.find(
      (r) => r.score === row.score && r.name === row.name && r.at === row.at
    );
    this.save();
    return placed ? Object.assign({}, placed) : null;
  }

  /** 原作「清除记录」 */
  clearBoard() {
    this.state.board = [];
    this.save();
    return this.state.board;
  }

  /** 该分数在这局模式下能否刷新纪录 */
  isRecord(score, mode) {
    const s = clampInt(score, 0, SCORE_MAX, 0);
    if (s <= 0) return false;
    return s > this.bestFor(mode);
  }

  bestFor(mode) {
    const m = cleanText(mode, 16);
    if (m === "classic") return this.state.classicBest;
    return this.state.bestScore;
  }

  /* ------------------------------ 一局结算 ------------------------------ */

  /**
   * 记录一趟运行（引擎 state 的只读摘要）。所有数值只升不降、全部夹紧。
   * run: {
   *   mode, levelId, score, length, foods, tickMs, cleared, stars,
   *   coins, xp, bossDefeated, seed
   * }
   * → { isNewBest, best, classicBest, prevBest, stars, coins, xp, unlocked, leveledUp }
   */
  recordRun(run) {
    const r = run || {};
    const mode = MODE_IDS.has(cleanText(r.mode, 16)) ? cleanText(r.mode, 16) : "classic";
    const score = clampInt(r.score, 0, SCORE_MAX, 0);
    const length = clampInt(r.length, 0, 1e5, 0);
    const foods = clampInt(r.foods, 0, 1e6, 0);
    const prevBest = mode === "classic" ? this.state.classicBest : this.state.bestScore;
    const isNewBest = score > prevBest;

    const s = this.state;
    s.plays = Math.min(1e7, s.plays + 1);
    s.stats.longestSerpent = Math.max(s.stats.longestSerpent, length);
    s.stats.foodsEaten = Math.min(1e9, s.stats.foodsEaten + foods);
    s.coins = Math.min(1e9, s.coins + clampInt(r.coins, 0, 1e6, 0));
    s.xp = Math.min(1e9, s.xp + clampInt(r.xp, 0, 1e6, 0));
    s.bestScore = Math.max(s.bestScore, score);
    if (mode === "classic") s.classicBest = Math.max(s.classicBest, score);

    /* 关卡星级与通关 */
    const id = cleanText(r.levelId, 24);
    let stars = clampInt(r.stars, 0, 3, 0);
    const wasCleared = s.cleared.includes(id);
    if (id && LEVEL_IDS.has(id)) {
      if (r.cleared) stars = Math.max(stars, 1);
      if (stars > 0) {
        s.campaignStars[id] = Math.max(s.campaignStars[id] || 0, stars);
        if (!wasCleared) s.cleared.push(id);
      }
    }
    s.stats.levelsCleared = s.cleared.length;

    if (r.bossDefeated) s.stats.bossesDefeated = Math.min(1e6, s.stats.bossesDefeated + 1);
    const seed = cleanText(r.seed, 24);
    if (seed && !s.unlocks.seeds.includes(seed) && s.unlocks.seeds.length < 200) {
      s.unlocks.seeds.push(seed);
    }

    /* 蛇皮随最长蛇身自动解锁（juvenile → emerald → goldCrown） */
    const leveledUp = this._syncSkinUnlocks();

    this.save();

    return {
      isNewBest,
      best: s.bestScore,
      classicBest: s.classicBest,
      prevBest,
      stars: s.campaignStars[id] || 0,
      newlyCleared: !wasCleared && !!r.cleared,
      coins: s.coins,
      xp: s.xp,
      leveledUp,
      unlocked: this.nextLockedLevel()
    };
  }

  /** 皮肤解锁线：幼蛇 → 30 节翡翠蟒 → 60 节金冠古蛇 */
  _syncSkinUnlocks() {
    const skinOrder = SKIN_IDS.size ? Array.from(SKIN_IDS) : FALLBACK_SKINS;
    const gates = this.skinGates();
    let changed = false;
    for (const skin of skinOrder) {
      const at = gates[skin] != null ? gates[skin] : 0;
      if (this.state.stats.longestSerpent >= at && !this.state.unlocks.skins.includes(skin)) {
        this.state.unlocks.skins.push(skin);
        changed = true;
      }
    }
    return changed;
  }

  skinGates() {
    const fromCfg = this.config && this.config.skinGates ? this.config.skinGates : null;
    if (fromCfg && typeof fromCfg === "object") return fromCfg;
    const cfgSkin = CFG.SERPENT && CFG.SERPENT.skinGates;
    if (cfgSkin && typeof cfgSkin === "object") return cfgSkin;
    return { juvenile: 0, emerald: 30, goldCrown: 60 };
  }

  /** 激励视频 / 种子兑换：解锁一条蛇皮 */
  unlockSkin(skinId) {
    const id = cleanText(skinId, 24);
    if (!id || !SKIN_IDS.has(id)) return false;
    if (this.state.unlocks.skins.includes(id)) return false;
    this.state.unlocks.skins.push(id);
    this.save();
    return true;
  }

  hasSkin(skinId) {
    return this.state.unlocks.skins.includes(cleanText(skinId, 24));
  }

  equippedSkin() {
    const skins = this.state.unlocks.skins;
    return skins.length ? skins[skins.length - 1] : "juvenile";
  }

  /* ------------------------------ 关卡进度 ------------------------------ */

  /** 已通关数（拿到 ≥1 星即算通过） */
  clearedCount() {
    return this.state.cleared.length;
  }

  totalStars() {
    return Object.values(this.state.campaignStars).reduce((sum, n) => sum + (n || 0), 0);
  }

  totalStarsMax() {
    return (LEVEL_LIST.length || LEVEL_IDS.size || 10) * 3;
  }

  getLevel(levelId) {
    const id = cleanText(levelId, 24);
    const stars = this.state.campaignStars[id] || 0;
    if (!stars) return null;
    return { id, stars, cleared: this.state.cleared.includes(id) };
  }

  /** 兼容供体写法：save.recordLevelResult({ levelId, cleared, stars, ... }) */
  recordLevelResult(result) {
    const r = result || {};
    return this.recordRun(
      Object.assign({}, r, {
        mode: r.mode || "campaign",
        foods: r.foods != null ? r.foods : r.landed,
        coins: r.coins != null ? r.coins : r.earned,
        cleared: r.cleared,
        stars: r.stars
      })
    );
  }

  /**
   * 关卡是否可进。
   * 既接受 1 基序号（isLevelUnlocked(3)）也接受关卡 id（isLevelUnlocked("l3")）。
   * 规则：第 1 关恒开；其余要求前一关已通关。
   */
  isLevelUnlocked(indexOrId) {
    const id = this.levelIdOf(indexOrId);
    if (!id) return false;
    if (this.state.cleared.includes(id)) return true;
    const order = this.levelOrder();
    const i = order.indexOf(id);
    if (i <= 0) return true; // 首关 / 未知关卡默认放行
    return this.state.cleared.includes(order[i - 1]);
  }

  /** 第一个尚未通关的关卡（= 「继续游戏」的目标） */
  nextLockedLevel() {
    const order = this.levelOrder();
    for (const id of order) {
      if (!this.state.cleared.includes(id)) return id;
    }
    return order[order.length - 1] || null;
  }

  deepestIndex() {
    const order = this.levelOrder();
    let best = 1;
    order.forEach((id, i) => {
      if (this.state.cleared.includes(id)) best = i + 1;
    });
    return Math.min(best, order.length || 1);
  }

  levelIdOf(indexOrId) {
    const order = this.levelOrder();
    if (typeof indexOrId === "number" || /^\d+$/.test(String(indexOrId))) {
      const n = clampInt(indexOrId, 1, 9999, 1);
      return order[n - 1] || null;
    }
    const id = cleanText(indexOrId, 24);
    return LEVEL_IDS.has(id) ? id : null;
  }

  levelOrder() {
    if (LEVEL_LIST.length) {
      return LEVEL_LIST.map((l) => (typeof l === "string" ? l : l.id)).filter(Boolean);
    }
    return FALLBACK_LEVEL_IDS.slice(0, LEVEL_IDS.size || 10);
  }

  /** 激励视频：把当前关的星级 +1（上限 3） */
  addBonusStar(levelId) {
    const id = cleanText(levelId, 24);
    if (!id || !LEVEL_IDS.has(id)) return 0;
    const cur = this.state.campaignStars[id] || 0;
    if (cur >= 3) return cur;
    this.state.campaignStars[id] = cur + 1;
    if (!this.state.cleared.includes(id)) this.state.cleared.push(id);
    this._syncClearedCount();
    this.save();
    return this.state.campaignStars[id];
  }

  /** 通关数与 cleared 列表保持同步（stats.levelsCleared 是派生值） */
  _syncClearedCount() {
    this.state.stats.levelsCleared = this.state.cleared.length;
    return this.state.stats.levelsCleared;
  }

  /** 通关星级 → 结算用 0~1（分享卡片与藤蔓进度条共用） */
  starsForRatio(level, ratio) {
    const gates = (level && level.starRatio) || [0.8, 1.2, 1.7];
    const r = clampNum(ratio, 0, 99, 0);
    if (r >= gates[2]) return 3;
    if (r >= gates[1]) return 2;
    if (r >= gates[0]) return 1;
    return 0;
  }

  /* ------------------------------ 头衔 / 生涯 ------------------------------ */

  /** 由生涯吃果数换算的头衔档（0~6），供 UI 显示 */
  rankIndex() {
    const eaten = this.state.stats.foodsEaten;
    const gates = [0, 25, 80, 180, 340, 600, 1000];
    let idx = 0;
    gates.forEach((at, i) => {
      if (eaten >= at) idx = i;
    });
    return idx;
  }

  rankInfo() {
    const gates = [0, 25, 80, 180, 340, 600, 1000];
    const index = this.rankIndex();
    const eaten = this.state.stats.foodsEaten;
    const at = gates[index];
    const nextAt = gates[index + 1] != null ? gates[index + 1] : null;
    return {
      index,
      key: "rank_" + index,
      at,
      nextAt,
      toNext: nextAt != null ? Math.max(0, nextAt - eaten) : 0,
      eaten,
      progress: nextAt != null ? Math.min(1, (eaten - at) / Math.max(1, nextAt - at)) : 1
    };
  }

  /** 生涯摘要（菜单 / 设置页展示） */
  career() {
    const s = this.state;
    return {
      bestScore: s.bestScore,
      classicBest: s.classicBest,
      longestSerpent: s.stats.longestSerpent,
      foodsEaten: s.stats.foodsEaten,
      levelsCleared: s.cleared.length,
      bossesDefeated: s.stats.bossesDefeated,
      stars: this.totalStars(),
      starsMax: this.totalStarsMax(),
      coins: s.coins,
      xp: s.xp,
      skins: s.unlocks.skins.length,
      plays: s.plays
    };
  }

  /* ------------------------------ 设置 ------------------------------ */

  setSettings(patch) {
    const p = patch || {};
    const s = this.state.settings;
    const bgm = p.bgm != null ? p.bgm : p.music != null ? p.music : p.master != null ? p.master : null;
    if (bgm != null) s.bgm = clampNum(bgm, 0, 1, s.bgm);
    if (p.sfx != null) s.sfx = clampNum(p.sfx, 0, 1, s.sfx);
    const shake = p.shake != null ? p.shake : p.motion;
    if (shake != null) s.shake = !!shake;
    if (p.quality != null && QUALITIES.has(p.quality)) s.quality = p.quality;
    this.save();
    return Object.assign({}, s);
  }

  /** 交给 audio.setVolumes() 的音量包（保持 { master, music, sfx } 口径） */
  volumes() {
    const s = this.state.settings;
    return { master: 1, music: s.bgm, sfx: s.sfx };
  }

  /* ------------------------------ 杂项 ------------------------------ */

  setName(name) {
    this.state.name = cleanText(name, NAME_MAX);
    this.save();
    return this.state.name;
  }

  /** 排行榜 / 标题上用的显示名：空 = 游客 */
  displayName(fallback) {
    return this.state.name || fallback || "Guest";
  }

  markSeenHowto() {
    if (!this.state.seenHowto) {
      this.state.seenHowto = true;
      this.save();
    }
  }

  countShare() {
    this.state.shareCount = Math.min(1e7, this.state.shareCount + 1);
    this.save();
    return this.state.shareCount;
  }
}

function mapLevelStars(levels) {
  const out = {};
  for (const id of Object.keys(levels)) {
    const rec = levels[id];
    if (rec && typeof rec === "object") out[id] = rec.stars;
    else out[id] = rec;
  }
  return out;
}

export { KEY as SAVE_KEY, BOARD_MAX, DEFAULT_STATE };
export default SaveStore;
