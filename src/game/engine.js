/**
 * SERPINA · 游戏引擎（规则内核 · 无 DOM / 无 canvas / 无渲染依赖）
 * ------------------------------------------------------------------
 * 1:1 复刻基准：`80套(SY-026-A)H5小游戏源码大合集/yxmb/8/index.html` 的 mySnakeFn()：
 *   · 场地 810×600px ÷ 15px 步进 = 54×40 格（本作逻辑舞台 1080×800，cell=20px）
 *   · 初始蛇：arr_snake [["300px","390px"],["300px","405px"],["300px","420px"]]
 *     → 蛇头(行20,列26)、尾(行20,列28)，del_x=-15（向左），速度 speed=100ms
 *   · 每个 setInterval 周期走「一格」；吃到食物：+1 分（myscore）、尾端复制一节、
 *     食物随机重生（跳过与蛇身重合的格子）；!(myscore%5) && speed>10 → speed-=10
 *   · 撞边界（HT<0||HT>585||HL<0||HL>795）或撞自身 → clearInterval + 失败结算
 *   · 原作方向守卫 `if(!myVar.del_x == bour)` 是笔误；本作按设计案改为
 *     「屏蔽 180° 掉头 + 长度 2 的输入队列」，连按（如 一 tick 内 上→左）不被吞。
 *
 * 扩展玩法（campaign / zen）全部走 MODES 开关，绝不改动 classic 的行为与数值。
 * state 结构、事件表以 docs/serpina-contract.md §3 为唯一权威。
 */

import {
  GRID,
  RULES,
  MODES_BY_ID,
  FOODS,
  FOODS_BY_ID,
  POWERUPS,
  POWERUPS_BY_ID,
  OBSTACLES_BY_ID,
  BOSSES,
  THEME
} from "../../config/game.config.js";
import { LEVELS } from "../../config/levels.js";
import {
  DIRS,
  isOpposite,
  normalizeDir,
  cellKey,
  clamp,
  chebyshev,
  resolveRng,
  computeClassicTickMs,
  classicSpeedLevel,
  pickWeighted,
  randomFreeCell,
  dashLineCells,
  diskCells,
  ringCells,
  skinForLength
} from "./snake_rules.js";

/* ---------------- 坐标换算工具（契约要求 engine.js 导出） ----------------
 * 单元格左上角 → 舞台逻辑像素；中心点 = 左上角 + cell/2。
 */
export function cellToWorld(col, row) {
  return {
    x: col * GRID.cell,
    y: row * GRID.cell,
    cx: col * GRID.cell + GRID.cell / 2,
    cy: row * GRID.cell + GRID.cell / 2
  };
}

/** 舞台逻辑像素 → 单元格（可越界，越界值交给调用方判定；向下取整） */
export function worldToCell(x, y) {
  return { col: Math.floor(x / GRID.cell), row: Math.floor(y / GRID.cell) };
}

/* 一次 update 内的安全上限：防止极端 dt 造成的「死亡螺旋」（classic 最快 10ms/tick） */
const MAX_FRAME_MS = 250;
const MAX_TICKS_PER_UPDATE = 12;

/** 列表 → id 索引表；空/缺省时回退到本模块 import 的默认表 */
function mapOf(list, fallback) {
  if (!Array.isArray(list) || !list.length) return fallback;
  return list.reduce((m, x) => ((m[x.id] = x), m), {});
}

export class SnakeGame {
  /**
   * @param {{config?:object, levels?:object[], mode?:string, rng?:(()=>number)|number}} opts
   *   config 可以是 game.config.js 的模块命名空间或散件对象；缺省用本模块 import 的同名表。
   *   rng 注入以便测试确定性（函数直接用 / 数字作 mulberry32 种子 / 缺省 Math.random）。
   */
  constructor(opts) {
    const o = opts || {};
    const C = o.config || {};
    this.GRID = C.GRID || GRID;
    this.RULES = C.RULES || RULES;
    this.MODES = mapOf(C.MODES, MODES_BY_ID);
    this.FOODS_BY_ID = mapOf(C.FOODS, FOODS_BY_ID);
    this.POWERUPS = Array.isArray(C.POWERUPS) && C.POWERUPS.length ? C.POWERUPS : POWERUPS;
    this.POWERUPS_BY_ID = mapOf(this.POWERUPS, POWERUPS_BY_ID);
    this.OBSTACLES_BY_ID = mapOf(C.OBSTACLES, OBSTACLES_BY_ID);
    this.BOSSES = C.BOSSES || BOSSES;
    this.THEME = C.THEME || THEME;
    this.LEVELS = Array.isArray(o.levels)
      ? o.levels
      : (o.levels && o.levels.LEVELS) || LEVELS;
    this.rng = resolveRng(o.rng);

    /* 内部运行态（外部一律通过 state 只读访问） */
    this._events = [];
    this._occ = new Map(); // 占位计数表：key -> 覆盖该格的蛇节数（O(1) 自撞判定）
    this._obstacleSet = new Set();
    this._powerupSet = new Set();
    this._foodSeq = 0;
    this._uid = 0;
    this._lastEatMs = -1e9;
    this.best = 0;

    this.reset(o.mode || "classic", o.levelIndex || 0);
  }

  /* ============================ 生命周期 ============================ */

  /**
   * 重置整局。classic/zen 忽略 levelIndex；campaign 装载 LEVELS[levelIndex]。
   * 初始布局与原作一致：头 (26,20)、身 (27,20)、尾 (28,20)，方向 left。
   */
  reset(mode, levelIndex = 0) {
    const R = this.RULES;
    this.mode = this.MODES[mode] ? mode : "classic";
    this.flags = this.MODES[this.mode];
    this.levelIndex = this.mode === "campaign" ? clamp(Math.round(levelIndex) || 0, 0, this.LEVELS.length - 1) : 0;
    this.level = this.mode === "campaign" ? this.LEVELS[this.levelIndex] || this.LEVELS[0] : null;

    this.cols = (this.level && this.level.cols) || this.GRID.cols;
    this.rows = (this.level && this.level.rows) || this.GRID.rows;

    /* --- 运行状态机：ready → running ⇄ paused → dead / cleared --- */
    this.status = "ready";
    this.started = false;
    this.paused = false;
    this.alive = true;

    /* --- 计分与计时（classic 分数 = 已吃食物数，即原作 myscore） --- */
    this.score = 0;
    this.foodsEaten = 0;
    this.speedLevel = 0;
    this.combo = 0;
    this._lastEatMs = -1e9;
    this.coins = 0;
    this.xp = 0;
    this.elapsedMs = 0;
    this.accumulator = 0;

    /* --- 蛇：数组首元素永远是蛇头；对象一经放入不再改写（供插值引用） --- */
    this._cells = [
      { col: R.startCol, row: R.startRow },
      { col: R.startCol + 1, row: R.startRow },
      { col: R.startCol + 2, row: R.startRow }
    ];
    this._prevCells = this._cells.map((c) => ({ col: c.col, row: c.row }));
    this.dir = R.startDir;
    this.growth = 0;
    this._ghostCharges = 0;
    this._inputQueue = [];

    /* --- 障碍（仅 campaign；classic/zen 恒空）：展平 + 剔除压在出生蛇上的格 --- */
    this._buildObstacles();

    /* --- 食物 / 道具 / 效果 / BOSS --- */
    this._events = [];
    this._powerupsField = [];
    this._powerupSet = new Set();
    this._effects = [];
    this.boss = this._spawnBoss();
    this.foods = [];
    this._rebuildOcc();
    this._fillFoods();

    /* --- 复活快照：每个「干净的 tick」刷新，revive() 用最后一次安全布局 --- */
    this._lastSafe = { cells: this._snapshot(), dir: this.dir };
    this._reviveUsed = false;
    return this;
  }

  /** 从待命进入运行（第一次输入或 UI 点开始都会调它） */
  start() {
    if (this.status === "ready") {
      this.status = "running";
      this.started = true;
      return true;
    }
    return false;
  }

  /**
   * 输入方向（"left"|"up"|"right"|"down"，也兼容 arrowleft/w 等写法）。
   * 屏蔽 180° 掉头与重复输入；队列最多 2 条，保证「一 tick 内 上→左」双按都生效。
   * turn 事件在方向真正被 tick 采纳时发出。
   */
  setDirection(dirName) {
    if (this.status === "dead" || this.status === "cleared" || this.paused) return false;
    const dir = normalizeDir(dirName);
    if (!dir) return false;
    const last = this._inputQueue.length ? this._inputQueue[this._inputQueue.length - 1] : this.dir;
    if (dir === last || isOpposite(dir, last)) return false; // 重复 / 掉头 → 吞掉
    if (this._inputQueue.length >= (this.RULES.inputQueueMax || 2)) return false;
    this._inputQueue.push(dir);
    return true;
  }

  pause() {
    if (this.status === "running") {
      this.status = "paused";
      this.paused = true;
      return true;
    }
    return false;
  }

  resume() {
    if (this.status === "paused") {
      this.status = "running";
      this.paused = false;
      return true;
    }
    return false;
  }

  /** 返回切换后的 paused 值 */
  togglePause() {
    if (this.status === "paused") this.resume();
    else this.pause();
    return this.paused;
  }

  /** 手动推进恰好一个 tick（测试 / 引导用）：恰好推进 tickMs 的时间 + 恰好一个 tick 事件 */
  stepOnce() {
    if (this.status === "dead" || this.status === "cleared" || this.paused) return false;
    if (this.status === "ready") this.start();
    const tick = this._effectiveTickMs();
    this._advanceTimers(tick);
    if (this.status !== "running") return false; // 定时器推进途中毒池等致死（保守处理）
    this._tick();
    return this.status === "running" || this.status === "dead";
  }

  /**
   * 帧驱动：累加器 → tick。dtMs 由调用方 clamp（main.js 限 50ms），
   * 内部再钳一次上限并限制单次 update 的 tick 数，保证喂固定 dt 时完全确定。
   */
  update(dtMs) {
    if (this.status !== "running") return;
    const dt = clamp(Number(dtMs) || 0, 0, MAX_FRAME_MS);
    if (dt <= 0) return;
    this.elapsedMs += dt;
    this._advanceTimers(dt);
    if (this.status !== "running") return; // 计时推进中死亡（毒池到期不致死，防御性写法）
    this.accumulator += dt;
    let guard = 0;
    while (
      this.status === "running" &&
      guard < MAX_TICKS_PER_UPDATE &&
      this.accumulator >= this._effectiveTickMs()
    ) {
      this.accumulator -= this._effectiveTickMs();
      this._tick();
      guard++;
      if (!this.alive) {
        this.accumulator = 0;
        break;
      }
    }
    if (guard >= MAX_TICKS_PER_UPDATE) this.accumulator = 0; // 丢弃积压，杜绝死亡螺旋
  }

  /** 取走并清空事件缓冲（main.js 分发音频 / 粒子 / UI） */
  drainEvents() {
    const e = this._events;
    this._events = [];
    return e;
  }

  /**
   * 广告复活（可选）：一局仅限一次。恢复到最后一次安全快照布局、
   * 清理周身毒池、打断 BOSS 前摇、丢弃与蛇身重叠的食物。发出 {type:"revive"}。
   */
  revive() {
    if (this.status !== "dead" || this._reviveUsed || !this._lastSafe) return false;
    this._reviveUsed = true;
    const snap = this._lastSafe;
    this._cells = snap.cells.map((c) => ({ col: c.col, row: c.row }));
    this._prevCells = snap.cells.map((c) => ({ col: c.col, row: c.row }));
    this.dir = snap.dir;
    this._inputQueue = [];
    this.growth = 0;
    this.accumulator = 0;
    this._rebuildOcc();
    this._powerupSet = new Set(); // 场地道具随复活清场（避免复活在道具上白拿）
    this._powerupsField = [];
    /* 清理周身毒池（半径 reviveSafeRadius）与重叠食物 */
    const rad = this.RULES.reviveSafeRadius || 3;
    if (this.boss) {
      this.boss.poisonPools = this.boss.poisonPools.filter(
        (p) => !this._cells.some((c) => chebyshev(c.col, c.row, p.col, p.row) <= rad)
      );
      this._bossCancel(); // 打断前摇 / 打击，回到 idle 间隙
    }
    this.foods = this.foods.filter((f) => !this._isBody(f.col, f.row));
    this._fillFoods();
    this.alive = true;
    this.paused = false;
    this.started = true;
    this.status = "running";
    this._emit({ type: "revive" });
    return true;
  }

  /* ============================ 只读状态 ============================ */

  get state() {
    const tickMs = this._effectiveTickMs();
    const head = this._cells[0];
    return {
      mode: this.mode,
      levelIndex: this.levelIndex,
      level: this.level,
      alive: this.alive,
      paused: this.paused,
      started: this.started,
      status: this.status,
      score: this.score,
      foodsEaten: this.foodsEaten,
      tickMs,
      speedLevel: this.flags.speedRamp
        ? classicSpeedLevel(this.foodsEaten, this.RULES)
        : 0,
      accumulator: this.accumulator,
      progress: tickMs > 0 ? clamp(this.accumulator / tickMs, 0, 1) : 0,
      serpent: {
        cells: this._cells,
        prevCells: this._prevCells,
        dir: this.dir,
        nextDir: this._inputQueue.length ? this._inputQueue[0] : this.dir,
        length: this._cells.length,
        growth: this.growth,
        skin: skinForLength(this._cells.length, this.THEME.skins),
        head: head
      },
      food: this.foods.length ? this.foods[0] : null,
      foods: this.foods,
      powerups: this._powerupsField,
      obstacles: this._obstacles,
      boss: this.boss,
      effects: this._effects,
      combo: this.combo,
      best: this.best,
      coins: this.coins,
      xp: this.xp,
      events: this._events
    };
  }

  /** main.js 测试钩子 / 存档联动可用 */
  setBest(v) {
    this.best = Math.max(0, Math.round(Number(v) || 0));
    return this.best;
  }

  forceLevel(i) {
    this.reset("campaign", i);
    return this.state;
  }

  /* ============================ 内部：装配 ============================ */

  /** 基础 tick（不含 slow 修饰）：classic 走提速曲线；campaign 走关卡 tickMs */
  _baseTickMs() {
    if (this.flags.speedRamp) return computeClassicTickMs(this.foodsEaten, this.RULES);
    if (this.level && this.level.tickMs) return this.level.tickMs;
    if (this.flags.tickMs) return this.flags.tickMs;
    return this.RULES.baseTickMs;
  }

  _effectiveTickMs() {
    const slow = this._effects.find((e) => e.type === "slow");
    const mul = slow ? (this.POWERUPS_BY_ID[slow.id] || {}).tickMul : null;
    return this._baseTickMs() * (mul || 1);
  }

  _hasEffect(type) {
    return this._effects.some((e) => e.type === type);
  }

  /** 障碍展平：{col,row,id} 与 {rect:{c0,r0,c1,r1},id} 混写均可 */
  _buildObstacles() {
    this._obstacles = [];
    this._obstacleSet = new Set();
    const list = this.mode === "campaign" && this.level && this.flags.obstacles ? this.level.obstacles || [] : [];
    const startKeys = new Set(
      [0, 1, 2].map((i) => cellKey(this.RULES.startCol + i, this.RULES.startRow, this.cols))
    );
    for (const spec of list) {
      const id = spec.id || "stone";
      const art = (this.OBSTACLES_BY_ID[id] || {}).art || "obstacle-stone";
      const cells = [];
      if (spec.rect) {
        const { c0, r0, c1, r1 } = spec.rect;
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) cells.push({ col: c, row: r });
        }
      } else {
        cells.push({ col: spec.col, row: spec.row });
      }
      for (const cell of cells) {
        if (cell.col < 0 || cell.col >= this.cols || cell.row < 0 || cell.row >= this.rows) continue;
        const key = cellKey(cell.col, cell.row, this.cols);
        if (startKeys.has(key)) continue; // 防御：障碍绝不压在出生走廊上
        if (this._obstacleSet.has(key)) continue;
        this._obstacleSet.add(key);
        this._obstacles.push({ col: cell.col, row: cell.row, id, art });
      }
    }
  }

  /** BOSS 装配（campaign 且关卡声明时）；state 形状严格按契约 §3 */
  _spawnBoss() {
    if (!(this.mode === "campaign" && this.flags.boss && this.level && this.level.boss)) return null;
    const spec = this.BOSSES[this.level.boss];
    if (!spec) return null;
    /* 出生位：右上象限、远离出生走廊（列 26 行 20） */
    const col = Math.floor(this.cols * 0.78);
    const row = Math.floor(this.rows * 0.24);
    this._emit({ type: "bossSpawn", id: spec.id });
    return {
      id: spec.id,
      col,
      row,
      hp: spec.hp,
      hpMax: spec.hp,
      phase: "idle",
      telegraph: null,
      poisonPools: [],
      /* —— 以下为引擎内部字段（下划线前缀，renderer 忽略） —— */
      _spec: spec,
      _timerMs: spec.idleMs || 1600,
      _stepMs: 0,
      _cycle: 0
    };
  }

  /* ============================ 内部：核心 tick ============================ */

  /** 推进恰好一格运动（含转向采纳 / 磁吸 / 进食 / 各类判定），发出一个 tick 事件 */
  _tick() {
    if (this.status !== "running" || !this.alive) return;

    /* 1. 采纳输入队列（90° 转向在 tick 边界生效 → 逐格、无对角） */
    if (this._inputQueue.length) {
      const nd = this._inputQueue.shift();
      if (nd !== this.dir && !isOpposite(nd, this.dir)) {
        this.dir = nd;
        this._emit({ type: "turn", dir: nd });
      }
    }
    const d = DIRS[this.dir];
    const head = this._cells[0];
    let nc = head.col + d.dc;
    let nr = head.row + d.dr;

    /* 2. 磁吸：把半径内的食物朝蛇头拉一格（先吸后判吃不切手） */
    if (this._hasEffect("magnet")) this._magnetPull(head);

    /* 3. 边界：classic/campaign 撞墙死；zen 或 phase 状态穿墙回绕（取模，负坐标安全） */
    const out = nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows;
    if (out) {
      if (this.flags.wrap || this._hasEffect("phase")) {
        nc = ((nc % this.cols) + this.cols) % this.cols;
        nr = ((nr % this.rows) + this.rows) % this.rows;
      } else if (this.flags.wallKills) {
        this._die("wall", nc, nr);
        this._emit({ type: "tick" });
        return;
      }
    }

    const key = cellKey(nc, nr, this.cols);

    /* 4. 障碍：撞之即死（与原作撞墙同源；phase 也不给穿——障碍是实体） */
    if (this._obstacleSet.has(key)) {
      this._die("obstacle", nc, nr);
      this._emit({ type: "tick" });
      return;
    }

    /* 5. BOSS 危险区：毒池 / 本体 / 打击格 */
    if (this.boss && this.boss.phase !== "down") {
      const b = this.boss;
      if (b.poisonPools.some((p) => p.col === nc && p.row === nr)) {
        this._die("poison", nc, nr);
        this._emit({ type: "tick" });
        return;
      }
      if (nc === b.col && nr === b.row) {
        this._die("boss", nc, nr);
        this._emit({ type: "tick" });
        return;
      }
      if (b.phase === "strike" && b.telegraph) {
        const cells = b.telegraph.cells;
        if (cells.some((c) => c.col === nc && c.row === nr)) {
          this._die("boss", nc, nr);
          this._emit({ type: "tick" });
          return;
        }
      }
    }

    /* 6. 吃判：候选格上有食物？（本作 grow/points 按食物表；classic 食物恒 fruit +1/+1） */
    const fi = this.foods.findIndex((f) => f.col === nc && f.row === nr);
    const ate = fi >= 0 ? this.foods[fi] : null;
    const spec = ate ? this.FOODS_BY_ID[ate.id] || { points: 1, grow: 1 } : null;

    /* 7. 尾步：原作「头补一节 + 尾删一节；吃到则尾端复制」的等价实现 ——
     *    grow>0 → 本 tick 不删尾（并挂起多余节数）；grow<0 → 额外收缩。
     *    自撞判定用「删尾之后」的占位表，与原作 li:last 先移除再 selfDetection 完全一致
     *    （所以「进入尾刚让出的格」合法；吃食生长的 tick 尾未移除 → 撞尾合法死亡）。 */
    let keepTail = false;
    let shrink = 0;
    if (ate) {
      const g = this.flags.scoreMode === "foods" ? Math.max(0, spec.grow || 1) : spec.grow || 0;
      if (g > 0) {
        if (this._cells.length + this.growth < this.RULES.maxSegments) {
          keepTail = true;
          this.growth += g - 1;
        }
      } else if (g < 0) {
        shrink = -g;
      }
    }
    if (!ate && this.growth > 0) {
      keepTail = true;
      this.growth -= 1;
    }
    const old = this._cells;
    this._prevCells = old.slice(); // 上一 tick 布局（对象不可变，浅拷贝即可）
    if (!keepTail) this._popTail();
    /* 毒莓收缩：在常规尾步之外再削 shrink 节，但蛇身不低于 minShrinkLen */
    while (shrink > 0 && old.length > (this.RULES.minShrinkLen || 3)) {
      this._popTail();
      shrink -= 1;
    }

    /* 8. 自撞判定（phase 直接过；ghost 有护体次数则消耗一次） */
    if ((this._occ.get(key) || 0) > 0) {
      if (this._hasEffect("phase")) {
        /* 穿身 */
      } else if (this._ghostCharges > 0) {
        this._ghostCharges -= 1;
        this._consumeEffectByType("ghost");
      } else if (this.flags.selfKills) {
        this._die("self", nc, nr);
        this._emit({ type: "tick" });
        return;
      }
      /* zen：selfKills=false → 允许重叠穿过（占位表用计数维持一致性） */
    }

    /* 9. 落头（新对象入库，prev/cells 之间不共享可变引用） */
    this._cells = [{ col: nc, row: nr }, ...old];
    this._occSet(key, 1);

    /* 10. 进食结算 */
    if (ate) this._eat(ate, fi, nc, nr);

    /* 11. 道具拾取（候选格命中场地道具） */
    this._pickupAt(nc, nr);

    /* 12. 刷新复活快照（本 tick 干净存活） */
    this._lastSafe = { cells: this._snapshot(), dir: this.dir };

    /* 13. 通关判定（campaign：吃满目标数即通关；BOSS 关同口径——吃食即削血） */
    if (this.level && this.foodsEaten >= (this.level.targetFood || Infinity)) this._clearLevel();

    this._emit({ type: "tick" });
  }

  /* ============================ 内部：进食与生成 ============================ */

  _eat(food, index, col, row) {
    const spec = this.FOODS_BY_ID[food.id] || { points: 1, grow: 1, sfx: "eat" };
    const points = this.flags.scoreMode === "foods" ? 1 : spec.points;
    this.foods.splice(index, 1);
    this.foodsEaten += 1;
    this.score = Math.max(0, this.score + points);
    if (this.score > this.best) this.best = this.score;

    /* 连击窗口（classic 分数口径不受影响，只是 HUD 展示） */
    const win = this.RULES.comboWindowMs || 3200;
    this.combo = this.elapsedMs - this._lastEatMs <= win ? this.combo + 1 : 1;
    this._lastEatMs = this.elapsedMs;

    this._emit({ type: "eat", food: { id: food.id, kind: food.kind, art: food.art }, col, row, points, grow: spec.grow });

    /* BOSS 关：吃食即伤害 */
    if (this.boss && this.boss.phase !== "down") {
      const dmg = (this.boss._spec && this.boss._spec.dmgPerFood) || 1;
      this.boss.hp = Math.max(0, this.boss.hp - dmg);
      this._emit({ type: "bossHit", hp: this.boss.hp, hpMax: this.boss.hpMax, dmg });
      if (this.boss.hp <= 0) this._bossDown();
    }

    /* classic 提速曲线：每 5 食 −10ms、下限 10ms（原作 speed-=10 + speed>10 的等价闭式） */
    if (this.flags.speedRamp) {
      const next = computeClassicTickMs(this.foodsEaten, this.RULES);
      if (next !== computeClassicTickMs(this.foodsEaten - 1, this.RULES)) {
        this._emit({ type: "speedUp", tickMs: next });
      }
    }

    /* 食物重生（多食物关卡补足 foodCount）+ 道具掉骰（仅 campaign） */
    this._fillFoods();
    if (this.flags.powerups && this.level && this.rng() < (this.level.powerupChance || 0)) {
      this._spawnFieldPowerup();
    }
  }

  /** 同屏食物数：classic/zen 恒 1；campaign 用关卡 foodCount（多食物扩展） */
  _foodCount() {
    if (this.mode === "campaign" && this.level) return Math.max(1, this.level.foodCount || 1);
    return 1;
  }

  _fillFoods() {
    while (this.foods.length < this._foodCount()) {
      if (!this._spawnFood()) break; // 场地占满 → 保底不抛错
    }
  }

  /** 食物落点：永不与 蛇身/障碍/BOSS 格/毒池/道具/其他食物 重合；类型按权重随机 */
  _spawnFood() {
    const ids = (this.flags.foodIds && this.flags.foodIds.length ? this.flags.foodIds : this.LEVEL_FOOD_IDS()) || [];
    const pool = ids.map((id) => this.FOODS_BY_ID[id]).filter(Boolean);
    const def = pickWeighted(pool.length ? pool : [this.FOODS_BY_ID.fruit || FOODS[0]], this.rng);
    if (!def) return null;
    const cell = randomFreeCell(this.rng, this.cols, this.rows, this._blockedKeys());
    if (!cell) return null;
    const food = {
      id: def.id,
      kind: def.kind,
      art: def.art,
      col: cell.col,
      row: cell.row,
      points: def.points,
      grow: def.grow,
      ttlMs: def.ttlMs || 0,
      ttlLeftMs: def.ttlMs || 0,
      uid: "f" + ++this._foodSeq
    };
    this.foods.push(food);
    return food;
  }

  LEVEL_FOOD_IDS() {
    if (this.level && this.level.foodIds) return this.level.foodIds;
    return this.flags.foodIds || ["fruit"];
  }

  /** 生成禁入格集合：蛇身 + 障碍 + 现有食物 + 场地道具 + BOSS 格 + 毒池 */
  _blockedKeys() {
    const blocked = new Set(this._occ.keys());
    for (const k of this._obstacleSet) blocked.add(k);
    for (const f of this.foods) blocked.add(cellKey(f.col, f.row, this.cols));
    for (const p of this._powerupSet) blocked.add(p);
    if (this.boss) {
      blocked.add(cellKey(this.boss.col, this.boss.row, this.cols));
      for (const p of this.boss.poisonPools) blocked.add(cellKey(p.col, p.row, this.cols));
    }
    return blocked;
  }

  _spawnFieldPowerup() {
    const pool = this.POWERUPS.length ? this.POWERUPS : Object.values(this.POWERUPS_BY_ID);
    if (!pool.length) return;
    const def = pool[Math.floor(this.rng() * pool.length) % pool.length];
    const cell = randomFreeCell(this.rng, this.cols, this.rows, this._blockedKeys());
    if (!cell) return;
    const key = cellKey(cell.col, cell.row, this.cols);
    this._powerupSet.add(key);
    this._powerupsField.push({
      id: def.id,
      art: def.art,
      effect: def.effect,
      col: cell.col,
      row: cell.row,
      expiresMs: 12000 // 场地停留时间，到期自动消失
    });
  }

  /**
   * 磁吸： Chebyshev 半径（magnetRadius，默认 3 格）内的食物每 tick 朝蛇头挪一格。
   * 优先偏移大的轴；目标被蛇身/障碍/其他食物/BOSS 占据则试另一轴，全堵则原地。
   */
  _magnetPull(head) {
    const magnet = this._effects.find((e) => e.type === "magnet");
    if (!magnet) return;
    const spec = this.POWERUPS_BY_ID[magnet.id] || {};
    const radius = spec.magnetRadius || 3;
    for (const f of this.foods) {
      if (chebyshev(f.col, f.row, head.col, head.row) > radius) continue;
      const dCol = head.col - f.col;
      const dRow = head.row - f.row;
      const steps = [];
      if (Math.abs(dCol) >= Math.abs(dRow)) {
        if (dCol !== 0) steps.push({ col: f.col + Math.sign(dCol), row: f.row });
        if (dRow !== 0) steps.push({ col: f.col, row: f.row + Math.sign(dRow) });
      } else {
        if (dRow !== 0) steps.push({ col: f.col, row: f.row + Math.sign(dRow) });
        if (dCol !== 0) steps.push({ col: f.col + Math.sign(dCol), row: f.row });
      }
      for (const s of steps) {
        if (s.col < 0 || s.col >= this.cols || s.row < 0 || s.row >= this.rows) continue;
        const key = cellKey(s.col, s.row, this.cols);
        if (this._obstacleSet.has(key) || (this._occ.get(key) || 0) > 0) continue;
        if (this.foods.some((o) => o !== f && o.col === s.col && o.row === s.row)) continue;
        if (this.boss && this.boss.phase !== "down" && s.col === this.boss.col && s.row === this.boss.row) continue;
        f.col = s.col;
        f.row = s.row;
        break;
      }
    }
  }

  _pickupAt(col, row) {
    const key = cellKey(col, row, this.cols);
    if (!this._powerupSet.has(key)) return;
    const idx = this._powerupsField.findIndex((p) => p.col === col && p.row === row);
    if (idx < 0) {
      this._powerupSet.delete(key);
      return;
    }
    const item = this._powerupsField.splice(idx, 1)[0];
    this._powerupSet.delete(key);
    const spec = this.POWERUPS_BY_ID[item.id] || {};
    if (this.flags.scoreMode === "points") this.score += spec.points || 0;
    this._emit({ type: "powerup", id: item.id, col, row });
    this._applyEffect(item, spec);
  }

  _applyEffect(item, spec) {
    if (item.effect === "ghost") this._ghostCharges += (spec.charges || 1);
    const dur = spec.durMs || 5000;
    /* 同类效果刷新时长，不重复堆叠 */
    const ex = this._effects.find((e) => e.type === item.effect);
    if (ex) {
      ex.msLeft = dur;
      ex.msTotal = dur;
    } else {
      this._effects.push({ type: item.effect, id: item.id, msLeft: dur, msTotal: dur });
    }
  }

  _consumeEffectByType(type) {
    const idx = this._effects.findIndex((e) => e.type === type);
    if (idx >= 0) {
      const e = this._effects[idx];
      this._effects.splice(idx, 1);
      this._emit({ type: "expire", id: e.id });
    }
  }

  /* ============================ 内部：时间推进（TTL / 道具 / BOSS） ============================ */

  _advanceTimers(dt) {
    /* 1. 效果时长 */
    for (let i = this._effects.length - 1; i >= 0; i--) {
      const e = this._effects[i];
      e.msLeft -= dt;
      if (e.msLeft <= 0) {
        if (e.type === "ghost") this._ghostCharges = Math.max(0, this._ghostCharges - 1);
        this._effects.splice(i, 1);
        this._emit({ type: "expire", id: e.id });
      }
    }

    /* 2. 食物 TTL 衰减（berry 等限时食物到期消失并补足同屏数） */
    for (let i = this.foods.length - 1; i >= 0; i--) {
      const f = this.foods[i];
      if (f.ttlMs > 0) {
        f.ttlLeftMs -= dt;
        if (f.ttlLeftMs <= 0) {
          this.foods.splice(i, 1);
          this._emit({ type: "expire", id: f.id });
          this._fillFoods();
        }
      }
    }

    /* 3. 场地道具过期 */
    for (let i = this._powerupsField.length - 1; i >= 0; i--) {
      const p = this._powerupsField[i];
      p.expiresMs -= dt;
      if (p.expiresMs <= 0) {
        this._powerupsField.splice(i, 1);
        this._powerupSet.delete(cellKey(p.col, p.row, this.cols));
        this._emit({ type: "expire", id: p.id });
      }
    }

    /* 4. 连击窗口静默归零 */
    const win = this.RULES.comboWindowMs || 3200;
    if (this.combo > 0 && this.elapsedMs - this._lastEatMs > win) this.combo = 0;

    /* 5. BOSS 状态机：idle → telegraph → strike → recover 循环 */
    if (this.boss) this._updateBoss(dt);
  }

  _updateBoss(dt) {
    const b = this.boss;
    const spec = b._spec;
    if (!spec) return;
    /* 毒池 TTL（ttlMs 字段即剩余时间，契约 §3 形状） */
    for (let i = b.poisonPools.length - 1; i >= 0; i--) {
      b.poisonPools[i].ttlMs -= dt;
      if (b.poisonPools[i].ttlMs <= 0) b.poisonPools.splice(i, 1);
    }

    if (b.phase === "down") {
      b._timerMs -= dt; // 尸体展示期结束后从 state 移除
      if (b._timerMs <= 0) this.boss = null;
      return;
    }

    if (b.phase === "idle") {
      /* idle 间隙缓慢逼近蛇头一格一步（被障碍/边界挡住就原地等） */
      b._stepMs += dt;
      const stepEvery = spec.stepEveryMs || 900;
      if (b._stepMs >= stepEvery) {
        b._stepMs = 0;
        this._bossStep();
      }
      b._timerMs -= dt;
      if (b._timerMs <= 0) this._bossBeginTelegraph();
      return;
    }

    if (b.phase === "telegraph") {
      b.telegraph.msLeft -= dt;
      b._timerMs -= dt;
      if (b._timerMs <= 0) this._bossBeginStrike();
      return;
    }

    if (b.phase === "strike") {
      b._timerMs -= dt;
      if (b._timerMs <= 0) {
        b.phase = "recover";
        b._timerMs = (b.telegraph && b.telegraph._recoverMs) || 800;
        b.telegraph = null;
      }
      return;
    }

    if (b.phase === "recover") {
      b._timerMs -= dt;
      if (b._timerMs <= 0) {
        b.phase = "idle";
        b._timerMs = spec.idleMs || 1600;
      }
    }
  }

  /** BOSS 走一格：优先偏移大的轴，目标格被占则试另一轴，全被占原地等待 */
  _bossStep() {
    const b = this.boss;
    const head = this._cells[0];
    const dCol = head.col - b.col;
    const dRow = head.row - b.row;
    const tries = Math.abs(dCol) >= Math.abs(dRow)
      ? [
          { col: b.col + Math.sign(dCol), row: b.row },
          { col: b.col, row: b.row + Math.sign(dRow) }
        ]
      : [
          { col: b.col, row: b.row + Math.sign(dRow) },
          { col: b.col + Math.sign(dCol), row: b.row }
        ];
    for (const t of tries) {
      if (t.col < 0 || t.col >= this.cols || t.row < 0 || t.row >= this.rows) continue;
      if (t.col === b.col && t.row === b.row) continue; // 该轴已对齐，无位移
      const key = cellKey(t.col, t.row, this.cols);
      if (this._obstacleSet.has(key) || (this._occ.get(key) || 0) > 0) continue;
      b.col = t.col;
      b.row = t.row;
      return;
    }
  }

  _bossBeginTelegraph() {
    const b = this.boss;
    const spec = b._spec;
    const phases = spec.phases || [];
    if (!phases.length) return;
    const ph = phases[b._cycle % phases.length];
    b._cycle += 1;
    const head = this._cells[0];
    let cells = [];
    if (ph.kind === "dash") cells = dashLineCells({ col: b.col, row: b.row }, head, this.cols, this.rows);
    else if (ph.kind === "gulp") cells = diskCells({ col: b.col, row: b.row }, spec.radius || 2, this.cols, this.rows);
    else cells = ringCells({ col: b.col, row: b.row }, 1, spec.radius || 2, this.cols, this.rows);
    b.phase = "telegraph";
    b.telegraph = { kind: ph.kind, cells, msLeft: ph.telegraphMs, _strikeMs: ph.strikeMs, _recoverMs: ph.recoverMs };
    b._timerMs = ph.telegraphMs;
    this._emit({ type: "telegraph", kind: ph.kind, cells });
  }

  _bossBeginStrike() {
    const b = this.boss;
    const t = b.telegraph;
    if (!t) return;
    b.phase = "strike";
    b._timerMs = t._strikeMs || 320;
    t.msLeft = b._timerMs; // renderer 用 msLeft 画打击倒计时，strike 期间预警格仍是致命区
    /* dash：冲锋终点 = 预警线远离 BOSS 的一端 */
    if (t.kind === "dash" && t.cells.length) {
      const end = t.cells[t.cells.length - 1];
      b.col = end.col;
      b.row = end.row;
    }
    /* sweep：尾扫过后环带留下毒池（rng 抽样，上限 8） */
    if (t.kind === "sweep") {
      const spec = b._spec;
      const ttl = spec.poolTtlMs || 5000;
      const cells = t.cells.slice();
      const count = Math.min(8, cells.length);
      for (let i = 0; i < count; i++) {
        const j = Math.floor(this.rng() * cells.length);
        const c = cells.splice(j, 1)[0];
        if (c) b.poisonPools.push({ col: c.col, row: c.row, ttlMs: ttl });
      }
    }
  }

  _bossDown() {
    const b = this.boss;
    if (!b) return;
    b.hp = 0;
    b.phase = "down";
    b._timerMs = 900; // 死亡演出时长，展示期后 boss 置 null
    b.telegraph = null;
    b.poisonPools = [];
    this._emit({ type: "bossDown", id: b.id });
  }

  /** 复活时打断 BOSS：回到 idle，清预警 */
  _bossCancel() {
    const b = this.boss;
    if (!b || b.phase === "down") return;
    b.phase = "idle";
    b.telegraph = null;
    b._timerMs = (b._spec && b._spec.idleMs) || 1600;
  }

  /* ============================ 内部：占位表与死亡 ============================ */

  /** 蛇身占位计数（增量维护，O(1)；避免每 tick O(n) 扫描 → 54×40/200 节 60fps 无压力） */
  _rebuildOcc() {
    this._occ = new Map();
    for (const c of this._cells) this._occSet(cellKey(c.col, c.row, this.cols), 1);
  }

  _occSet(key, delta) {
    const v = (this._occ.get(key) || 0) + delta;
    if (v <= 0) this._occ.delete(key);
    else this._occ.set(key, v);
  }

  _popTail() {
    const tail = this._cells.pop();
    if (tail) this._occSet(cellKey(tail.col, tail.row, this.cols), -1);
  }

  _isBody(col, row) {
    return (this._occ.get(cellKey(col, row, this.cols)) || 0) > 0;
  }

  _snapshot() {
    return this._cells.map((c) => ({ col: c.col, row: c.row }));
  }

  /** 死亡：冻结布局（蛇头停在越界/致命格上供 renderer 播瘫软动画）、破 best、发 die */
  _die(cause, col, row) {
    if (!this.alive || this.status === "dead") return;
    this.alive = false;
    this.paused = false;
    this.status = "dead";
    this._inputQueue = [];
    if (this.score > this.best) this.best = this.score;
    this._emit({ type: "die", cause, col, row });
  }

  /** 通关：吃满 targetFood（BOSS 关与削血同口径） */
  _clearLevel() {
    if (this.status === "cleared") return;
    this.status = "cleared";
    this._inputQueue = [];
    const reward = (this.level && this.level.reward) || { seed: 0, xp: 0 };
    this.coins += reward.seed || 0;
    this.xp += reward.xp || 0;
    if (this.score > this.best) this.best = this.score;
    if (this.boss && this.boss.phase !== "down") this._bossDown();
    this._emit({ type: "levelup", levelIndex: this.levelIndex });
  }

  _emit(evt) {
    this._events.push(evt);
  }
}

export default SnakeGame;
