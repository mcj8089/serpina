/**
 * SERPINA · 纯规则数学（无 DOM、无渲染依赖，engine 与测试共用）
 * ------------------------------------------------------------------
 * 这里只放「可独立验证」的纯函数：方向表、反向判定、classic 提速曲线、
 * 确定性随机源、空格取点、BOSS 预警格形的几何计算、成长皮肤阈值。
 * 全部函数不持有状态，输入相同输出必相同（随机函数除外，需注入 rng）。
 */

/* ---------------- 方向表：与原作 del_x/del_y 一一对应 ----------------
 * 原作：左 del_x=-15 / 右 del_x=+15 / 上 del_y=-15 / 下 del_y=+15，
 * 本作用「格」做单位（一格一 tick），dc=列增量、dr=行增量。
 */
export const DIRS = {
  left: { dc: -1, dr: 0 },
  right: { dc: 1, dr: 0 },
  up: { dc: 0, dr: -1 },
  down: { dc: 0, dr: 1 }
};

/** 180° 掉头对照表（正确的方向守卫核心，替代原作 buggy 的 !del_x == bour） */
export const OPPOSITE = { left: "right", right: "left", up: "down", down: "up" };

/** 该方向是否为「当前方向的反向」——反向输入必须屏蔽 */
export function isOpposite(dir, from) {
  return !!dir && !!from && OPPOSITE[dir] === from;
}

/** 归一化任意写法的方向名（箭头键码 / wasd / 全称 → "left|right|up|down"|null） */
export function normalizeDir(name) {
  const k = String(name || "").toLowerCase();
  if (k === "left" || k === "arrowleft" || k === "a") return "left";
  if (k === "right" || k === "arrowright" || k === "d") return "right";
  if (k === "up" || k === "arrowup" || k === "w") return "up";
  if (k === "down" || k === "arrowdown" || k === "s") return "down";
  return null;
}

/* ---------------- 网格与键值 ---------------- */

/** (col,row) → 一维整型键（用于 Set/Map 的 O(1) 占位查询） */
export function cellKey(col, row, cols) {
  return row * cols + col;
}

/** 一维键 → {col,row} */
export function keyToCell(key, cols) {
  return { col: key % cols, row: Math.floor(key / cols) };
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function chebyshev(c0, r0, c1, r1) {
  return Math.max(Math.abs(c0 - c1), Math.abs(r0 - r1));
}

/* ---------------- 确定性随机源 ---------------- */

/** mulberry32：32 位种子 → [0,1) 均匀分布，测试可复现 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 归一化外部注入：函数直接用、数字当种子、其他退回 Math.random */
export function resolveRng(rng) {
  if (typeof rng === "function") return rng;
  if (typeof rng === "number" && Number.isFinite(rng)) return mulberry32(rng);
  return Math.random;
}

/* ---------------- classic 提速曲线（1:1 原作） ----------------
 * 原作：!(myscore%5) && speed>10 → speed-=10（setInterval 重建）。
 * 等价闭式：tick = max(minTickMs, baseTickMs − floor(foods/speedEvery)×speedStepMs)。
 * 吃满 5 个 → 90ms，吃满 45 个 → 10ms 触底。
 */
export function computeClassicTickMs(foodsEaten, rules) {
  const steps = Math.floor(Math.max(0, foodsEaten) / rules.speedEvery);
  return Math.max(rules.minTickMs, rules.baseTickMs - steps * rules.speedStepMs);
}

/** 提速档位数（0..9），供 HUD 展示「速度等级」 */
export function classicSpeedLevel(foodsEaten, rules) {
  const maxSteps = Math.floor((rules.baseTickMs - rules.minTickMs) / rules.speedStepMs);
  return Math.min(maxSteps, Math.floor(Math.max(0, foodsEaten) / rules.speedEvery));
}

/* ---------------- 加权抽取 ---------------- */

/** 按 item.weight 的加权随机；表为空返回 null */
export function pickWeighted(list, rng) {
  if (!list || !list.length) return null;
  let total = 0;
  for (const it of list) total += Math.max(0, it.weight || 1);
  if (total <= 0) return list[0];
  let roll = rng() * total;
  for (const it of list) {
    roll -= Math.max(0, it.weight || 1);
    if (roll <= 0) return it;
  }
  return list[list.length - 1];
}

/* ---------------- 空格取点（食物/道具落点） ----------------
 * 优先「拒绝采样」：格子数远大于禁入数时最快（O(1)/次）。
 * 若连续拒绝超限（场地几乎占满），退化为全表扫描 + 随机取一，
 * 全满时返回 null（此时食物不存在，蛇只能等死或续命）。
 */
export function randomFreeCell(rng, cols, rows, blocked, opts) {
  const maxTry = (opts && opts.maxTry) || 120;
  const total = cols * rows;
  if (blocked && blocked.size >= total) return null;
  for (let i = 0; i < maxTry; i++) {
    const col = Math.floor(rng() * cols);
    const row = Math.floor(rng() * rows);
    const key = cellKey(col, row, cols);
    if (!blocked || !blocked.has(key)) return { col, row };
  }
  /* 兜底：收集全部空格（极少走到这里） */
  const free = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const key = cellKey(col, row, cols);
      if (!blocked || !blocked.has(key)) free.push({ col, row });
    }
  }
  if (!free.length) return null;
  return free[Math.floor(rng() * free.length) % free.length];
}

/* ---------------- BOSS 预警格几何（telegraph.cells 直接给 renderer 画） ---------------- */

/** 水平/垂直整线冲锋：从 from 朝 axis 方向切过蛇头所在行或列（取偏移小的轴） */
export function dashLineCells(from, head, cols, rows) {
  const dCol = Math.abs(head.col - from.col);
  const dRow = Math.abs(head.row - from.row);
  const cells = [];
  if (dCol <= dRow) {
    /* 竖向冲锋：同列整柱 */
    const r0 = Math.min(from.row, head.row);
    const r1 = Math.max(from.row, head.row);
    for (let r = r0; r <= r1; r++) cells.push({ col: from.col, row: r });
  } else {
    /* 横向冲锋：同行整行 */
    const c0 = Math.min(from.col, head.col);
    const c1 = Math.max(from.col, head.col);
    for (let c = c0; c <= c1; c++) cells.push({ col: c, row: from.row });
  }
  return cells;
}

/** 以 center 为圆心、 Chebyshev 半径 radius 的实心方块区域（gulp 吞噬范围） */
export function diskCells(center, radius, cols, rows) {
  const cells = [];
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dc = -radius; dc <= radius; dc++) {
      const col = center.col + dc;
      const row = center.row + dr;
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      if (dc * dc + dr * dr <= radius * radius + radius * 0.6) cells.push({ col, row });
    }
  }
  return cells;
}

/** 环形尾扫：半径 [r0,r1] 的环带格（sweep 预警 + 打击后落毒池） */
export function ringCells(center, r0, r1, cols, rows) {
  const cells = [];
  for (let dr = -r1; dr <= r1; dr++) {
    for (let dc = -r1; dc <= r1; dc++) {
      const col = center.col + dc;
      const row = center.row + dr;
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      const cheb = Math.max(Math.abs(dc), Math.abs(dr));
      if (cheb >= r0 && cheb <= r1) cells.push({ col, row });
    }
  }
  return cells;
}

/* ---------------- 蛇成长皮肤（THEME.skins 的 minLen 阈值） ---------------- */
export function skinForLength(length, skins) {
  let best = "juvenile";
  let bestMin = -1;
  for (const id of Object.keys(skins || {})) {
    const min = (skins[id] && skins[id].minLen) || 0;
    if (length >= min && min > bestMin) {
      best = id;
      bestMin = min;
    }
  }
  return best;
}
