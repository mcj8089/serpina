/**
 * SERPINA · 战役关卡表（10 关，难度递增，第 5 / 10 关为 BOSS 战）
 * ------------------------------------------------------------------
 * 契约：docs/serpina-contract.md §2。classic 模式不使用本表（无尽原作规则），
 * 本表只服务于 campaign 闯关；zen 模式亦不读取障碍。
 *
 * 每关字段：
 *   tickMs        该关基础 tick 间隔（ms）——速度曲线从这里线性收紧，
 *                 与 classic 的「每 5 食 −10ms」互不干扰（MODES.classic.speedRamp）。
 *   targetFood    通关需吃下的食物数（BOSS 关里同时是削血量口径）。
 *   obstacles     障碍格：{col,row,id} 单格 或 {rect:{c0,r0,c1,r1},id} 矩形（含端点）。
 *   foodIds       本关食物加权池（权重取 game.config.js 的 FOODS.weight）。
 *   foodCount     同屏并存食物数（classic 恒为 1，这里体现「多食物」扩展）。
 *   powerupChance 每次进食后掉落道具的概率。
 *   boss          null 或 BOSSES 的 key。
 *   theme         greenhouse | twilight | night（对应 THEME.themes）。
 *   reward        { seed 种子货币, xp 经验 }。
 */

import { GRID } from "./game.config.js";

const C = GRID.cols; // 54
const R = GRID.rows; // 40

/** 对称石阵：四角各放一块 size×size 的石柱（rect 写法演示 + 实用性） */
function cornerStones(id, size) {
  const s = [];
  const pts = [
    { col: 10, row: 8 }, { col: C - 11, row: 8 },
    { col: 10, row: R - 9 }, { col: C - 11, row: R - 9 }
  ];
  for (const p of pts) {
    s.push({ rect: { c0: p.col, r0: p.row, c1: p.col + size - 1, r1: p.row + size - 1 }, id });
  }
  return s;
}

/** 横向倒木：一条居中的木障（避开出生走廊行 20、列 20~34） */
function logBand(row, c0, c1) {
  return { rect: { c0, r0: row, c1, r1: row }, id: "log" };
}

export const LEVELS = [
  {
    id: "l1", index: 1, name: "Moss Nursery", nameKey: "level_1",
    mode: "campaign", cols: C, rows: R,
    tickMs: 95, targetFood: 8, foodCount: 1,
    obstacles: [],
    foodIds: ["fruit"],
    powerupChance: 0,
    boss: null,
    theme: "greenhouse",
    reward: { seed: 2, xp: 10 }
  },
  {
    id: "l2", index: 2, name: "Fern Hollow", nameKey: "level_2",
    mode: "campaign", cols: C, rows: R,
    tickMs: 92, targetFood: 10, foodCount: 1,
    obstacles: [{ col: 18, row: 12, id: "stone" }, { col: 36, row: 28, id: "stone" }],
    foodIds: ["fruit", "berry"],
    powerupChance: 0.04,
    boss: null,
    theme: "greenhouse",
    reward: { seed: 3, xp: 14 }
  },
  {
    id: "l3", index: 3, name: "Brass Trellis", nameKey: "level_3",
    mode: "campaign", cols: C, rows: R,
    tickMs: 88, targetFood: 12, foodCount: 2,
    obstacles: cornerStones("stone", 2),
    foodIds: ["fruit", "berry", "beetle"],
    powerupChance: 0.06,
    boss: null,
    theme: "greenhouse",
    reward: { seed: 4, xp: 18 }
  },
  {
    id: "l4", index: 4, name: "Fallen Logs", nameKey: "level_4",
    mode: "campaign", cols: C, rows: R,
    tickMs: 82, targetFood: 14, foodCount: 2,
    obstacles: [logBand(10, 6, 24), logBand(29, 29, 47), { col: 40, row: 20, id: "stone" }],
    foodIds: ["fruit", "berry", "beetle"],
    powerupChance: 0.08,
    boss: null,
    theme: "twilight",
    reward: { seed: 5, xp: 22 }
  },
  {
    id: "l5", index: 5, name: "Tyrant's Clearing", nameKey: "level_5",
    mode: "campaign", cols: C, rows: R,
    tickMs: 78, targetFood: 16, foodCount: 2,
    /* BOSS 竞技场：只留边缘四颗石，保证中央机动空间 */
    obstacles: [
      { col: 6, row: 6, id: "stone" }, { col: C - 7, row: 6, id: "stone" },
      { col: 6, row: R - 7, id: "stone" }, { col: C - 7, row: R - 7, id: "stone" }
    ],
    foodIds: ["fruit", "berry", "beetle"],
    powerupChance: 0.1,
    boss: "mire-tyrant",
    theme: "twilight",
    reward: { seed: 8, xp: 35 }
  },
  {
    id: "l6", index: 6, name: "Spore Bed", nameKey: "level_6",
    mode: "campaign", cols: C, rows: R,
    tickMs: 74, targetFood: 18, foodCount: 2,
    obstacles: [
      { col: 14, row: 14, id: "vine" }, { col: 40, row: 14, id: "vine" },
      { col: 14, row: 26, id: "vine" }, { col: 40, row: 26, id: "vine" }
    ],
    foodIds: ["fruit", "berry", "beetle", "blight"],
    powerupChance: 0.1,
    boss: null,
    theme: "night",
    reward: { seed: 5, xp: 26 }
  },
  {
    id: "l7", index: 7, name: "Root Maze", nameKey: "level_7",
    mode: "campaign", cols: C, rows: R,
    tickMs: 68, targetFood: 20, foodCount: 2,
    obstacles: [
      logBand(12, 8, 20), logBand(27, 33, 45),
      { rect: { c0: 26, r0: 6, c1: 27, r1: 15 }, id: "log" },
      { rect: { c0: 26, r0: 24, c1: 27, r1: 33 }, id: "log" }
    ],
    foodIds: ["fruit", "berry", "beetle", "blight"],
    powerupChance: 0.12,
    boss: null,
    theme: "night",
    reward: { seed: 6, xp: 30 }
  },
  {
    id: "l8", index: 8, name: "Ember Greenhouse", nameKey: "level_8",
    mode: "campaign", cols: C, rows: R,
    tickMs: 62, targetFood: 22, foodCount: 2,
    obstacles: cornerStones("vine", 2).concat([
      { col: 26, row: 10, id: "stone" }, { col: 27, row: 30, id: "stone" }
    ]),
    foodIds: ["fruit", "berry", "beetle", "blight"],
    powerupChance: 0.12,
    boss: null,
    theme: "twilight",
    reward: { seed: 7, xp: 34 }
  },
  {
    id: "l9", index: 9, name: "Midnight Bog", nameKey: "level_9",
    mode: "campaign", cols: C, rows: R,
    tickMs: 55, targetFood: 25, foodCount: 3,
    obstacles: [
      { rect: { c0: 12, r0: 8, c1: 13, r1: 16 }, id: "log" },
      { rect: { c0: 40, r0: 23, c1: 41, r1: 31 }, id: "log" },
      /* 注意：不要压在出生走廊（行 20、列 20~28）上，engine 还会做一层防御性剔除 */
      { col: 26, row: 16, id: "stone" }, { col: 27, row: 24, id: "stone" }
    ],
    foodIds: ["fruit", "berry", "beetle", "blight"],
    powerupChance: 0.14,
    boss: null,
    theme: "night",
    reward: { seed: 9, xp: 40 }
  },
  {
    id: "l10", index: 10, name: "Throne of the Elder Tyrant", nameKey: "level_10",
    mode: "campaign", cols: C, rows: R,
    tickMs: 50, targetFood: 28, foodCount: 3,
    obstacles: [
      { col: 8, row: 6, id: "stone" }, { col: C - 9, row: 6, id: "stone" },
      { col: 8, row: R - 7, id: "stone" }, { col: C - 9, row: R - 7, id: "stone" },
      { col: 26, row: 6, id: "vine" }, { col: 27, row: R - 7, id: "vine" }
    ],
    foodIds: ["fruit", "berry", "beetle", "blight"],
    powerupChance: 0.15,
    boss: "mire-tyrant-elder",
    theme: "night",
    reward: { seed: 15, xp: 60 }
  }
];

/**
 * 难度曲线参数（ui 画难度条 / 校验关卡表递增性用）。
 * 数值与上面十关的实际排布保持一致。
 */
export const DIFFICULTY = {
  targetFood: { base: 8, perLevel: 2, bossBonus: 0 }, // 目标食物数 ≈ 8 + 2×(index-1)
  tickMs: { start: 95, end: 50, classicBase: 100, classicMin: 10 }, // 速度包络
  foodCount: { from: 1, to: 3 }, // 同屏食物数
  powerupChance: { from: 0, to: 0.15 },
  blightFromLevel: 6, // 毒莓从第 6 关起入场
  bossLevels: [5, 10], // BOSS 关卡号
  obstacleDensity: [0, 0.001, 0.002, 0.003, 0.002, 0.003, 0.004, 0.004, 0.004, 0.003]
};

/* ---------------- 便捷查询（契约之外的附加导出，供 main/ui 使用） ---------------- */
export const TOTAL_LEVELS = LEVELS.length;

export function levelById(id) {
  return LEVELS.find((l) => l.id === id) || null;
}

/** 按 1 起始的关卡序号取关（levelByIndex(1) === LEVELS[0]） */
export function levelByIndex(index) {
  return LEVELS.find((l) => l.index === Number(index)) || null;
}

export function nextLevel(id) {
  const i = LEVELS.findIndex((l) => l.id === id);
  return i >= 0 && i + 1 < LEVELS.length ? LEVELS[i + 1] : null;
}

export default LEVELS;
