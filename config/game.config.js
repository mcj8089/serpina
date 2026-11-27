/**
 * SERPINA · 全局配置（网格 / 规则 / 模式 / 食物 / 道具 / BOSS / 主题 / 素材清单）
 * ------------------------------------------------------------------
 * 复刻基准：`80套(SY-026-A)H5小游戏源码大合集/yxmb/8/index.html`（jQuery 贪吃蛇）。
 * 原作场地 810×600px、15px 步进 → 54×40 格；本作把单元格放大到 20px 逻辑像素
 * （舞台 1080×800），规则数值（100ms 起步、每 5 食 −10ms、下限 10ms）保持 1:1。
 * 本文件是 engine / renderer / ui / plumbing 四个模块的共同数据源，
 * 导出名与结构以 docs/serpina-contract.md §1 为唯一权威。
 * 所有导出常量均为可序列化的纯对象/纯数组（不含函数、不含 Infinity）。
 */

/* ---------------- 逻辑网格与舞台（唯一坐标系权威） ---------------- */
export const GRID = { cols: 54, rows: 40, cell: 20 };
export const STAGE = { w: 1080, h: 800 };

/* ---------------- 原作规则数值（禁止改动语义） ----------------
 * startCol/startRow：原作 arr_snake 起始 [["300px","390px"],["300px","405px"],["300px","420px"]]
 *   → top 300/15 = 行20、left 390/15 = 列26，蛇头在列26、尾巴依次 27/28，向左移动（del_x=-15）。
 * baseTickMs：原作 setInterval speed=100。
 * speedEvery/speedStepMs/minTickMs：原作「!(myscore%5) && speed>10 → speed-=10」，下限 10ms。
 */
export const RULES = {
  startLen: 3,
  startCol: 26,
  startRow: 20,
  startDir: "left",
  baseTickMs: 100,
  minTickMs: 10,
  speedEvery: 5,
  speedStepMs: 10,
  wallKills: true,
  selfKills: true,
  /* ---- 扩展参数（不影响上列原作语义） ---- */
  inputQueueMax: 2, // 输入队列长度（连按不吞键）
  maxSegments: 200, // 性能上限：单条蛇最多节点数（超出后食物不再生长）
  minShrinkLen: 3, // 毒莓收缩的下限（不低于初始长度）
  reviveSafeRadius: 3, // 复活时清理周身毒池的半径（格）
  comboWindowMs: 3200 // 连击窗口：窗口内连续进食 combo+1（仅展示用，classic 分数不受影响）
};

/* ---------------- 模式表（扩展全部藏在模式开关后面） ----------------
 * classic = 1:1 原作；campaign = 关卡闯关；zen = 无尽放松（穿墙、不自杀、不提速）。
 * 每个模式的布尔位由 engine 读取，classic 位必须永远与原作一致。
 */
export const MODES = [
  {
    id: "classic",
    nameKey: "mode_classic",
    endless: true,
    wrap: false, // 边界不穿越（撞墙即死）
    wallKills: true,
    selfKills: true,
    speedRamp: true, // 启用「每 5 食 −10ms」提速曲线
    obstacles: false,
    powerups: false,
    multiFood: false, // 同屏食物数固定 1
    boss: false,
    scoreMode: "foods", // classic 分数 = 已吃食物数（原作 myscore 口径）
    foodIds: ["fruit"],
    tickMs: null // null = 用 RULES.baseTickMs + 提速曲线
  },
  {
    id: "campaign",
    nameKey: "mode_campaign",
    endless: false,
    wrap: false,
    wallKills: true,
    selfKills: true,
    speedRamp: false, // 速度由关卡 tickMs 决定
    obstacles: true,
    powerups: true,
    multiFood: true,
    boss: true,
    scoreMode: "points",
    foodIds: null, // 每关在 levels.js 里指定
    tickMs: null
  },
  {
    id: "zen",
    nameKey: "mode_zen",
    endless: true,
    wrap: true, // 穿墙（扩展玩法，classic 不受影响）
    wallKills: false,
    selfKills: false,
    speedRamp: false,
    obstacles: false,
    powerups: false,
    multiFood: false,
    boss: false,
    scoreMode: "foods",
    foodIds: ["fruit", "berry"],
    tickMs: 100
  }
];

/* ---------------- 食物表 ----------------
 * kind：fruit 标准果（+1 分 +1 节，classic 唯一食物）
 *       berry 浆果簇（+2 分 +1 节、限时衰减）
 *       beetle 金甲虫（+5 分不加长）
 *       blight 毒莓（-1 分并收缩 1 节，惩罚性、可绕过）
 * grow<0 表示收缩；ttlMs=0 表示永久。weight 为关卡加权随机权重。
 */
export const FOODS = [
  { id: "fruit", kind: "fruit", art: "food-fruit", points: 1, grow: 1, ttlMs: 0, weight: 10, sfx: "eat" },
  { id: "berry", kind: "berry", art: "food-berry", points: 2, grow: 1, ttlMs: 6000, weight: 6, sfx: "berry" },
  { id: "beetle", kind: "beetle", art: "food-beetle", points: 5, grow: 0, ttlMs: 8000, weight: 2, sfx: "beetle" },
  { id: "blight", kind: "blight", art: "food-blight", points: -1, grow: -1, ttlMs: 9000, weight: 3, sfx: "blight" }
];

/* ---------------- 道具表（仅 campaign 出现） ----------------
 * effect：slow=tick 间隔 ×tickMul；magnet=半径 magnetRadius 格内食物每 tick 被吸引 1 格；
 *         phase=持续期内穿墙穿身；ghost=可穿透自身一次（提前耗尽或到期）。
 */
export const POWERUPS = [
  { id: "slow", art: "power-slow", durMs: 6000, effect: "slow", points: 1, tickMul: 1.6 },
  { id: "magnet", art: "power-magnet", durMs: 7000, effect: "magnet", points: 1, magnetRadius: 3 },
  { id: "phase", art: "power-phase", durMs: 5000, effect: "phase", points: 1 },
  { id: "ghost", art: "power-ghost", durMs: 10000, effect: "ghost", points: 1, charges: 1 }
];

/* ---------------- 障碍表（撞之即死，与原作撞墙同源） ----------------
 * hp=-1 表示不可摧毁（原 Infinity 语义，保持 JSON 可序列化）。
 */
export const OBSTACLES = [
  { id: "stone", art: "obstacle-stone", hp: -1 },
  { id: "log", art: "obstacle-log", hp: -1 },
  { id: "vine", art: "obstacle-vine", hp: -1 }
];

/* ---------------- BOSS：腐化巨蜥（第 5 / 10 关） ----------------
 * 状态机 idle → telegraph(kind, ms) → strike → recover，phases 为技能循环表。
 * kind：dash 直线冲锋（沿蛇头所在行/列整线）、sweep 尾扫（环形格 + 留下毒池）、
 *       gulp 吞噬（以自身为半径 radius 的圆形区域）。
 * 吃食物即削血：每吃 1 个食物扣 dmgPerFood 点，hp 归零或达成 targetFood 通关。
 */
export const BOSSES = {
  "mire-tyrant": {
    id: "mire-tyrant",
    name: "Mire Tyrant",
    nameKey: "boss_mire_tyrant",
    art: "boss-mire-tyrant",
    hp: 20,
    radius: 2, // gulp 半径 / 体型格数
    idleMs: 1600, // idle 阶段时长（行动间隙，供玩家抢食）
    stepEveryMs: 900, // idle 期间向蛇头逼近的步进间隔
    dmgPerFood: 1, // 每吃 1 个食物造成的 BOSS 伤害
    poolTtlMs: 5000, // sweep 毒池存活时间
    phases: [
      { kind: "dash", telegraphMs: 900, strikeMs: 320, recoverMs: 800 },
      { kind: "sweep", telegraphMs: 1000, strikeMs: 360, recoverMs: 900 },
      { kind: "gulp", telegraphMs: 1200, strikeMs: 420, recoverMs: 1100 }
    ]
  },
  "mire-tyrant-elder": {
    id: "mire-tyrant-elder",
    name: "Elder Mire Tyrant",
    nameKey: "boss_mire_tyrant_elder",
    art: "boss-mire-tyrant",
    hue: 26, // 同模型换色（renderer 用）
    hp: 30,
    radius: 3,
    idleMs: 1300,
    stepEveryMs: 700,
    dmgPerFood: 1,
    poolTtlMs: 6000,
    phases: [
      { kind: "dash", telegraphMs: 760, strikeMs: 340, recoverMs: 680 },
      { kind: "gulp", telegraphMs: 1000, strikeMs: 440, recoverMs: 820 },
      { kind: "sweep", telegraphMs: 860, strikeMs: 380, recoverMs: 760 }
    ]
  }
};

/* ---------------- 美术调色板（renderer / ui 共用） ----------------
 * 保留原作黑底金字的琥珀 #FFC400 作主强调色 + 深墨绿苔藓底。
 * skins：蛇的三段成长配色，由 bodyLength ≥ minLen 决定（engine 写入 state.serpent.skin）。
 */
export const THEME = {
  amber: "#FFC400",
  amberDeep: "#D4A509",
  moss: "#2F5D3A",
  mossDeep: "#12261A",
  bark: "#3A2A18",
  jade: ["#0B3D2E", "#1C7A4B", "#5FD38A"],
  soil: "#231A12",
  leaf: "#6FA85A",
  berry: "#C65A7E",
  beetle: "#E0A83C",
  blight: "#7A5FA0",
  danger: "#E24B2C",
  ink: "#0B0B0B",
  parchment: "#F4E8C6",
  skins: {
    juvenile: {
      minLen: 0,
      body: ["#3E7A52", "#2F5D3A"],
      belly: "#C9DFA8",
      ridge: "#8FCB7A",
      eye: "#FFD84D",
      glow: "rgba(143, 203, 122, 0.20)",
      crown: false
    },
    emerald: {
      minLen: 12,
      body: ["#1C7A4B", "#0B3D2E"],
      belly: "#D9E9A6",
      ridge: "#5FD38A",
      eye: "#FFC400",
      glow: "rgba(95, 211, 138, 0.28)",
      crown: false
    },
    goldCrown: {
      minLen: 30,
      body: ["#D4A509", "#7A5A10"],
      belly: "#F7E7A8",
      ridge: "#FFC400",
      eye: "#FFF3C4",
      glow: "rgba(255, 196, 0, 0.34)",
      crown: true
    }
  },
  /* 关卡背景主题（levels.js 的 theme 字段指向这里） */
  themes: {
    greenhouse: {
      sky: ["#1d3527", "#12261A", "#081209"],
      ray: "rgba(255, 226, 130, 0.14)",
      fog: "rgba(18, 38, 26, 0.30)",
      accent: "#5FD38A"
    },
    twilight: {
      sky: ["#33213F", "#1A1226", "#0B0812"],
      ray: "rgba(255, 196, 0, 0.10)",
      fog: "rgba(26, 18, 38, 0.34)",
      accent: "#C65A7E"
    },
    night: {
      sky: ["#101A22", "#090F16", "#04070B"],
      ray: "rgba(140, 200, 255, 0.08)",
      fog: "rgba(6, 10, 16, 0.40)",
      accent: "#7FD8E0"
    }
  }
};

/* ---------------- 蛇的绘制参数（renderer 读取，engine 只读 skin 阈值） ---------------- */
export const SERPENT = {
  bodyCells: 1.15, // 身体节点直径（格数）
  headCells: 1.55, // 蛇头直径（格数）
  taper: 0.86, // 尾端逐节收窄系数
  scaleNoiseSeed: 20260, // 程序化鳞甲噪声种子
  tongueEveryMs: 1400, // 信子吐出间隔
  curveSegments: 9, // Catmull-Rom 每段细分样点数
  bellyEvery: 2, // 每隔几节画一片腹鳞
  glow: { color: "rgba(255, 196, 0, 0.22)", blur: 14 }
};

/* ---------------- 素材文件名清单（无扩展名；缺图 renderer 必须程序化退化） ---------------- */
export const SPRITES = {
  food: ["food-fruit", "food-berry", "food-beetle", "food-blight"],
  powerup: ["power-slow", "power-magnet", "power-phase", "power-ghost"],
  obstacle: ["obstacle-stone", "obstacle-log", "obstacle-vine"],
  boss: ["boss-mire-tyrant"],
  serpent: ["serpent-head", "serpent-body", "serpent-tail", "serpent-crown"],
  scene: ["greenhouse-backdrop", "twilight-backdrop", "night-backdrop", "frame-brass", "logo"]
};

/* ---------------- 静态资源（tools/prep_images.py / gen_audio.py 产出对应文件） ---------------- */
export const ASSETS = {
  images: {
    keyart: "keyart.jpg",
    thumbnail: "thumbnail.png",
    logo: "logo.png"
  },
  audio: {
    sfx: [
      "ui_click", "ui_hover", "ui_back", "ui_open", "ui_error", "turn", "eat", "berry", "beetle",
      "blight", "powerup", "slow", "magnet", "phase", "ghost", "die", "wall_hit", "self_hit",
      "boss_roar", "boss_hit", "boss_dash", "boss_down", "level_clear", "level_fail", "unlock",
      "speedup", "share_pop", "copy", "pause", "resume", "coin", "tick"
    ],
    bgm: ["menu_theme", "greenhouse", "twilight", "night", "boss_theme", "results_theme"],
    base: "assets/audio/"
  }
};

/* ---------------- 分步教学（tutorial.js 读取） ---------------- */
export const TUTORIAL_STEPS = [
  { id: "turn", titleKey: "tut_turn_title", bodyKey: "tut_turn_body", demo: "keys", ms: 5200 },
  { id: "swipe", titleKey: "tut_swipe_title", bodyKey: "tut_swipe_body", demo: "swipe", ms: 4600 },
  { id: "eat", titleKey: "tut_eat_title", bodyKey: "tut_eat_body", demo: "eat", ms: 5200 },
  { id: "pause", titleKey: "tut_pause_title", bodyKey: "tut_pause_body", demo: "pause", ms: 3800 },
  { id: "die", titleKey: "tut_die_title", bodyKey: "tut_die_body", demo: "die", ms: 4200 }
];

/* ---------------- 特效参数（数量/寿命，renderer 读取） ---------------- */
export const FX = {
  particleMax: 220,
  eatBurst: 16,
  eatShards: 6,
  dieBurst: 40,
  dustPuffs: 12,
  powerAuraMs: 900,
  shockwaveMs: 420,
  juiceTrailMs: 900,
  telegraphPulseHz: 2.6,
  shake: { eat: 0.8, die: 9, bossStrike: 6, speedUp: 1.2 },
  floatTextMs: 1000,
  fadeMs: 320
};

/* ---------------- 便捷聚合与索引（额外导出，契约名单之外、不影响其他模块） ---------------- */
export const FOODS_BY_ID = FOODS.reduce((m, f) => ((m[f.id] = f), m), {});
export const POWERUPS_BY_ID = POWERUPS.reduce((m, p) => ((m[p.id] = p), m), {});
export const OBSTACLES_BY_ID = OBSTACLES.reduce((m, o) => ((m[o.id] = o), m), {});
export const MODES_BY_ID = MODES.reduce((m, s) => ((m[s.id] = s), m), {});

/** 聚合配置对象（兼容 main.js 以单对象传递 config 的写法） */
export const GAME_CONFIG = {
  meta: {
    id: "serpina",
    title: "SERPINA · Serpent Grove",
    shortName: "Serpina",
    version: "1.0.0",
    studio: "Pipy Games",
    canonical: "https://pipygames.com/games/serpina/",
    shareBase: "https://pipygames.com/games/serpina/"
  },
  GRID, STAGE, RULES, MODES, FOODS, POWERUPS, OBSTACLES, BOSSES,
  THEME, SERPENT, SPRITES, ASSETS, TUTORIAL_STEPS, FX
};

/** 主题色板的别名导出（THEME.themes 的顶层快捷入口） */
export const THEMES = THEME.themes;

export default GAME_CONFIG;
