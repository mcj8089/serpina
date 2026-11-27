/**
 * SERPINA · art/renderer.js
 * ------------------------------------------------------------------
 * 舞台渲染总控（契约 §4）。坐标系唯一权威：
 *   逻辑网格 54×40，单元格 20px，舞台 1080×800，DPR/CSS 缩放统一处理。
 *
 * 层序：远景玻璃暖房 → 中景蕨石 → 苔土地面 → 汁痕(fx.under) → 障碍/毒池/
 * 预警格 → 道具/食物 → BOSS → 蛇(投影→躯体→头) → 特效(over) → 光束/孢子 →
 * 近景枝叶 → 暗角 → 实时引导（藤蔓呼吸环 + 雕花箭头）。
 *
 * 对 config 的读取全部防御式：engine agent 并行产出 game.config.js，
 * 任何导出缺失都落到内置默认，绝不抛错。
 */

import * as CFG from "../../config/game.config.js";
import { FxLayer } from "./fx.js";
import { Backdrop, SCENES } from "./backdrop.js";
import { SerpentPainter } from "./serpent.js";
import { fallbackSprite, powerupSprite, obstacleSprite, bossSprite, poisonSprite, vineRing, ornateArrow, offscreen, clearOffscreenCache, softDot, rgba, shade, vignetteSprite, hashStr, makeCanvas } from "./procedural.js";

const TAU = Math.PI * 2;
const CELL = 20;
const STAGE_W = 1080;
const STAGE_H = 800;

const D_SKINS = null; /* config.THEME.skins 优先；painter 自带默认 */

function cfgVal(name, fallback) {
  const v = CFG[name];
  return v === undefined || v === null ? fallback : v;
}

export class SceneRenderer {
  constructor(canvas, opts) {
    const o = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.config = o.config || CFG;
    this.assets = o.assets || null;
    this.grid = (this.config && this.config.GRID) || cfgVal("GRID", { cols: 54, rows: 40, cell: CELL });
    this.stage = (this.config && this.config.STAGE) || cfgVal("STAGE", { w: STAGE_W, h: STAGE_H });
    this.themeCfg = (this.config && this.config.THEME) || cfgVal("THEME", {});
    this.dpr = 1;
    this.scale = 1;
    this.cssW = this.stage.w;
    this.cssH = this.stage.h;
    this.time = 0;
    this.themeId = "greenhouse";
    this.quality = "high";
    this.motion = true;
    this.backdrop = new Backdrop();
    this.backdrop.setAssets(this.assets);
    this.backdrop.resize(this.stage.w, this.stage.h);
    this.fx = new FxLayer({ quality: this.quality });
    this.serpent = new SerpentPainter({ cell: this.grid.cell, serpent: cfgVal("SERPENT", {}) });
    this.serpent.configure(this.grid.cell, (this.config && this.config.SERPENT) || cfgVal("SERPENT", null));
    this.shake = { mag: 0, ms: 0, t: 0 };
    this._foodAnim = new Map();
    this._collapse = 0;
    this._lastStatus = "";
    this._headScreen = { x: this.stage.w / 2, y: this.stage.h / 2 };
    this._lastFxSpawnAt = 0;
  }

  /* ------------------------- 公共 API ------------------------- */

  setOptions(opts) {
    const o = opts || {};
    if (o.motion != null) this.motion = !!o.motion;
    if (o.quality) this._setQuality(o.quality);
  }

  _setQuality(q) {
    const nq = q === "low" || q === "fast" || q === "balanced" ? (q === "fast" ? "low" : this.quality) : q;
    const use = q === "low" || q === "fast" ? "low" : "high";
    if (use !== this.quality) {
      this.quality = use;
      this.fx.setQuality(use);
      this.backdrop.setQuality(use);
      clearOffscreenCache("bd|");
      this.resize();
    }
  }

  setTheme(themeId) {
    const id = SCENES[themeId] ? themeId : "greenhouse";
    if (id !== this.themeId) {
      this.themeId = id;
      this.backdrop.setTheme(id);
      clearOffscreenCache("vig|");
    }
  }

  screenShake(mag, ms) {
    if (!this.motion) return;
    this.shake.mag = Math.max(this.shake.mag, mag || 8);
    this.shake.t = 0;
    this.shake.ms = Math.max(this.shake.ms || 0, ms || 240);
  }

  resize() {
    const canvas = this.canvas;
    const rect = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
    const cssW = Math.max(320, Math.round((rect && rect.width) || canvas.clientWidth || this.stage.w));
    const cssH = Math.max(240, Math.round((rect && rect.height) || canvas.clientHeight || this.stage.h));
    const maxDpr = this.quality === "low" ? 1 : 2;
    const dpr = Math.max(1, Math.min(maxDpr, (typeof window !== "undefined" && window.devicePixelRatio) || 1));
    const scale = Math.min(cssW / this.stage.w, cssH / this.stage.h);
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.scale = scale;
    this.offX = (cssW - this.stage.w * scale) / 2;
    this.offY = (cssH - this.stage.h * scale) / 2;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    return { w: this.stage.w, h: this.stage.h, scale, dpr };
  }

  spawnFx(type, worldPos, opts) {
    const p = worldPos || { x: this.stage.w / 2, y: this.stage.h / 2 };
    this.fx.spawn(type, p.x, p.y, opts);
    if (type === "die") this.screenShake(10, 420);
    if (type === "boss") this.screenShake(7, 260);
    if (type === "level") this.screenShake(4, 500);
  }

  snapshot(scale) {
    const s = scale || 0.5;
    const w = Math.round(this.stage.w * s);
    const h = Math.round(this.stage.h * s);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    x.drawImage(this.canvas, this.offX * this.dpr, this.offY * this.dpr, this.stage.w * this.scale * this.dpr, this.stage.h * this.scale * this.dpr, 0, 0, w, h);
    try {
      return c.toDataURL("image/jpeg", 0.82);
    } catch (e) {
      return "";
    }
  }

  /* ------------------------- 主绘制 ------------------------- */

  render(state, dtMs, meta) {
    const ctx = this.ctx;
    const dt = Math.min(50, Math.max(0, dtMs || 16.7));
    this.time += dt / 1000;
    /* quality 外部钩子（settings/移动端） */
    const wq = typeof window !== "undefined" && window.__SNAKE__ && window.__SNAKE__.quality;
    if (wq) this._setQuality(wq);

    const stage = this.stage;
    this.fx.update(dt);
    const headN = this._updateBackdropHead(state);
    this.backdrop.update(dt, headN);

    /* 抖屏 */
    let shx = 0;
    let shy = 0;
    const metaShake = meta && meta.shake ? meta.shake : 0;
    if (this.shake.ms > 0) {
      this.shake.t += dt;
      if (this.shake.t >= this.shake.ms) {
        this.shake.ms = 0;
        this.shake.mag = 0;
      } else {
        const k = 1 - this.shake.t / this.shake.ms;
        const m = this.shake.mag * k;
        shx = (Math.random() - 0.5) * m;
        shy = (Math.random() - 0.5) * m;
      }
    }
    if (metaShake) {
      shx += (Math.random() - 0.5) * metaShake;
      shy += (Math.random() - 0.5) * metaShake;
    }

    /* 全屏（含 letterbox）暗底 */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const lb = ctx.createLinearGradient(0, 0, 0, this.cssH);
    lb.addColorStop(0, "#0a140c");
    lb.addColorStop(1, "#04070a");
    ctx.fillStyle = lb;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    /* 舞台变换 */
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.offX + shx * this.scale, this.offY + shy * this.scale);
    ctx.scale(this.scale, this.scale);

    /* 舞台外沿保护：绘制不超过 stage 边界的光晕裁进框内 */
    ctx.save();
    ctx.beginPath();
    ctx.rect(-4, -4, stage.w + 8, stage.h + 8);
    ctx.clip();

    /* ---- 背景：地面打底，远景玻璃骨架以半透叠在其上，中景蕨石压边 ---- */
    this.backdrop.drawGround(ctx);
    this.backdrop.drawFar(ctx);
    this.backdrop.drawMid(ctx);
    this.backdrop.drawShafts(ctx);
    this.backdrop.drawSpores(ctx, false);
    this.backdrop.drawMood(ctx);

    /* ---- fx 底层（残渍） ---- */
    this.fx.drawUnder(ctx, stage.w, stage.h);

    const st = state || {};
    const theme = this.themeCfg || {};

    /* ---- 障碍 ---- */
    const obstacles = st.obstacles || [];
    for (const ob of obstacles) this._drawObstacle(ctx, ob);

    /* ---- BOSS 预警格与毒池（画在蛇下） ---- */
    if (st.boss) this._drawBossTelegraph(ctx, st.boss);
    if (st.boss && st.boss.poisonPools) {
      for (const pool of st.boss.poisonPools) this._drawPoison(ctx, pool);
    }

    /* ---- 道具 ---- */
    for (const pu of st.powerups || []) this._drawPowerup(ctx, pu);

    /* ---- 食物 ---- */
    const foods = st.foods && st.foods.length ? st.foods : st.food ? [st.food] : [];
    for (const f of foods) this._drawFood(ctx, f);

    /* ---- BOSS 本体 ---- */
    if (st.boss) this._drawBoss(ctx, st.boss);

    /* ---- 蛇 ---- */
    this._drawSerpent(ctx, st);

    /* ---- fx 上层 ---- */
    this.fx.drawOver(ctx, stage.w, stage.h);

    /* ---- 近景 + 孢子前层 + 暗角 ---- */
    this.backdrop.drawSpores(ctx, true);
    this.backdrop.drawNear(ctx);
    ctx.drawImage(vignetteSprite(stage.w, stage.h, rgba(theme.mossDeep || "#12261A", 0.55)), 0, 0);
    /* 琥珀 UI 呼应的舞台描边（细铜线 + 四角叶节点） */
    this._stageFrame(ctx, stage, theme);

    /* ---- 实时引导 ---- */
    if (meta && meta.tutorial) this._drawCues(ctx, meta.tutorial, st);

    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* ------------------------- 场景元素 ------------------------- */

  _cellC(col, row) {
    const c = this.grid.cell;
    return { x: col * c + c / 2, y: row * c + c / 2 };
  }

  _updateBackdropHead(state) {
    const cells = state && state.serpent && state.serpent.cells;
    if (cells && cells.length) {
      const p = this._cellC(cells[0].col, cells[0].row);
      this._headScreen = p;
      return { x: p.x / this.stage.w, y: p.y / this.stage.h };
    }
    return null;
  }

  _drawObstacle(ctx, ob) {
    const c = this.grid.cell;
    const p = this._cellC(ob.col, ob.row);
    const img = this.assets && ob.art && this.assets.has(ob.art) ? this.assets.get(ob.art) : null;
    const size = Math.round(c * 2.3);
    if (img) {
      const h = this.assets.heightFor(ob.art, size);
      ctx.save();
      this._groundShadow(ctx, p.x, p.y + size * 0.32, size * 0.6, 0.42);
      ctx.drawImage(img, p.x - size / 2, p.y - h / 2, size, h);
      ctx.restore();
      return;
    }
    const sp = obstacleSprite(ob.art || ob.id || "stone", size);
    ctx.save();
    this._groundShadow(ctx, p.x, p.y + sp.height * 0.42, Math.max(sp.width, sp.height) * 0.5, 0.4);
    ctx.drawImage(sp, p.x - sp.width / 2, p.y - sp.height / 2);
    ctx.restore();
  }

  _groundShadow(ctx, x, y, r, a) {
    const sp = softDot("rgba(0,0,0,0.8)", Math.max(4, Math.round(r)));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(x, y);
    ctx.scale(1, 0.45);
    ctx.translate(-sp.width / 2, -sp.height / 2);
    ctx.drawImage(sp, 0, 0);
    ctx.restore();
  }

  _drawFood(ctx, f) {
    const c = this.grid.cell;
    const p = this._cellC(f.col, f.row);
    const sig = (f.id || "") + f.col + "," + f.row;
    let anim = this._foodAnim.get(sig);
    if (anim == null) {
      anim = 0;
      if (this._foodAnim.size > 12) this._foodAnim.clear();
    }
    anim = Math.min(1, anim + 0.06);
    this._foodAnim.set(sig, anim);
    /* TTL 消失前闪烁 */
    let ttlK = 1;
    if (f.ttlMs && f.ttlLeftMs != null && f.ttlLeftMs < 2600) {
      ttlK = 0.4 + 0.6 * Math.abs(Math.sin(this.time * 9)) * Math.max(0.2, f.ttlLeftMs / 2600);
    }
    const appear = anim < 1 ? anim * anim * (3 - 2 * anim) : 1;
    const bob = Math.sin(this.time * 2.4 + hashStr(sig) * 0.001) * 2.2;
    const size = Math.round(c * 1.75);
    ctx.save();
    ctx.globalAlpha = appear * ttlK;
    this._groundShadow(ctx, p.x, p.y + size * 0.34, size * 0.42, 0.42 * appear);
    /* 琥珀微光（呼应原作 #FFC400） */
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = appear * ttlK * (0.2 + Math.sin(this.time * 3 + 1) * 0.06);
    const glow = softDot("rgba(255,212,90,0.8)", Math.round(size * 0.8));
    ctx.drawImage(glow, p.x - glow.width / 2, p.y + bob - glow.height / 2);
    ctx.restore();
    const img = this.assets && f.art && this.assets.has(f.art) ? this.assets.get(f.art) : null;
    if (img) {
      const h = this.assets.heightFor(f.art, size);
      ctx.translate(p.x, p.y + bob);
      ctx.rotate(Math.sin(this.time * 1.6 + hashStr(sig) * 0.002) * 0.07);
      ctx.drawImage(img, -size / 2, -h / 2, size, h);
    } else {
      const sp = fallbackSprite(f.kind || "fruit", f.art || f.id || "", size);
      ctx.translate(p.x, p.y + bob);
      ctx.rotate(Math.sin(this.time * 1.6 + hashStr(sig) * 0.002) * 0.07);
      ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
    }
    ctx.restore();
  }

  _drawPowerup(ctx, pu) {
    const c = this.grid.cell;
    const p = this._cellC(pu.col, pu.row);
    const size = Math.round(c * 2.05);
    const bob = Math.sin(this.time * 2 + 1.3) * 3;
    const spin = Math.sin(this.time * 1.2);
    ctx.save();
    ctx.globalAlpha = 0.95;
    this._groundShadow(ctx, p.x, p.y + size * 0.4, size * 0.4, 0.4);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.22 + Math.sin(this.time * 4) * 0.08;
    const gl = softDot("rgba(150,240,255,0.85)", Math.round(size * 0.9));
    ctx.drawImage(gl, p.x - gl.width / 2, p.y + bob - gl.height / 2);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.95;
    const img = this.assets && pu.art && this.assets.has(pu.art) ? this.assets.get(pu.art) : null;
    if (img) {
      const h = this.assets.heightFor(pu.art, size);
      ctx.drawImage(img, p.x - size / 2, p.y + bob - h / 2, size, h);
    } else {
      const sp = powerupSprite(this._effectFor(pu), size);
      ctx.translate(p.x, p.y + bob);
      ctx.rotate(spin * 0.12);
      ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
    }
    ctx.restore();
  }

  _effectFor(pu) {
    const a = String(pu.effect || pu.art || pu.id || "").toLowerCase();
    if (/slow|hour|time/.test(a)) return "slow";
    if (/magnet|pull/.test(a)) return "magnet";
    if (/ghost/.test(a)) return "ghost";
    if (/phase|wall|breath/.test(a)) return "phase";
    return "phase";
  }

  /* ------------------------- BOSS 相关 ------------------------- */

  _drawBoss(ctx, boss) {
    const c = this.grid.cell;
    const radiusCells = (boss.radius || 2.4);
    const size = Math.round(c * radiusCells * 2);
    const p = this._cellC(boss.col == null ? 27 : boss.col, boss.row == null ? 20 : boss.row);
    const bob = Math.sin(this.time * 1.4) * 4;
    const hpK = boss.hpMax ? boss.hp / boss.hpMax : 1;
    ctx.save();
    /* 威压光环 */
    ctx.globalCompositeOperation = "lighter";
    const pulse = 0.14 + Math.abs(Math.sin(this.time * 1.6)) * 0.1;
    ctx.globalAlpha = pulse * (boss.phase > 1 ? 1.5 : 1);
    const aura = softDot("rgba(255,120,60,0.85)", Math.round(size * 0.62));
    ctx.drawImage(aura, p.x - aura.width / 2, p.y + bob - aura.height / 2);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    this._groundShadow(ctx, p.x, p.y + size * 0.34, size * 0.46, 0.5);
    const img = this.assets && boss.art && this.assets.has(boss.art) ? this.assets.get(boss.art) : null;
    ctx.translate(p.x, p.y + bob);
    ctx.rotate(Math.sin(this.time * 0.9) * 0.05);
    let body = null, bodyH = size;
    if (img) {
      bodyH = this.assets.heightFor(boss.art, size);
      body = { draw: () => ctx.drawImage(img, -size / 2, -bodyH / 2, size, bodyH) };
      ctx.drawImage(img, -size / 2, -bodyH / 2, size, bodyH);
    } else {
      const sp = bossSprite(size, size * 0.82, hpK < 0.35 ? "blood" : "mire");
      body = { draw: () => ctx.drawImage(sp, -sp.width / 2, -sp.height / 2) };
      ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
    }
    /* 受创泛红：以自身精灵叠亮 + 体内径向热光（绝无方框） */
    if (boss.flashMs > 0) {
      const k = Math.min(0.6, boss.flashMs / 150);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = k * 0.5;
      body.draw();
      ctx.globalAlpha = k * 0.42;
      const g = ctx.createRadialGradient(0, 0, size * 0.08, 0, 0, size * 0.5);
      g.addColorStop(0, "rgba(255,140,86,0.95)");
      g.addColorStop(0.55, "rgba(220,60,30,0.5)");
      g.addColorStop(1, "rgba(90,12,8,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.5, bodyH * 0.5, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawBossTelegraph(ctx, boss) {
    const tg = boss.telegraph;
    if (!tg || !tg.cells) return;
    const c = this.grid.cell;
    const k = tg.msLeft != null && tg.ms ? Math.max(0, Math.min(1, 1 - tg.msLeft / tg.ms)) : (this.time % 1);
    const pulse = 0.62 + Math.abs(Math.sin(this.time * 10)) * 0.38;
    const R = Math.round(c * 1.5);
    for (const cellPos of tg.cells) {
      const p = this._cellC(cellPos.col, cellPos.row);
      const sp = offscreen("warn2|" + R, R * 2, R * 2, (x) => {
        const g = x.createRadialGradient(R, R, 2, R, R, R);
        g.addColorStop(0, "rgba(255,96,52,0.8)");
        g.addColorStop(0.4, "rgba(208,48,24,0.5)");
        g.addColorStop(0.75, "rgba(120,28,12,0.24)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        x.fillStyle = g;
        x.fillRect(0, 0, R * 2, R * 2);
        /* 腐蚀焦痕底斑 */
        x.fillStyle = "rgba(46,8,6,0.34)";
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * TAU + 0.4;
          const rr = R * (0.35 + (i % 3) * 0.16);
          x.beginPath();
          x.ellipse(R + Math.cos(a) * rr, R + Math.sin(a) * rr, 4.5, 2.6, a, 0, TAU);
          x.fill();
        }
        /* 灼烧警戒缘：亮色环 + 余烬齿 */
        x.strokeStyle = "rgba(255,126,54,0.55)";
        x.lineWidth = 2.6;
        x.beginPath();
        x.arc(R, R, R * 0.84, 0, TAU);
        x.stroke();
        x.fillStyle = "rgba(255,96,40,0.5)";
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU;
          const rr = R * (0.8 + (i % 2 ? 0.14 : 0));
          x.beginPath();
          x.ellipse(R + Math.cos(a) * rr, R + Math.sin(a) * rr, 5.4, 2.4, a, 0, TAU);
          x.fill();
        }
        /* 中心灼核 */
        x.globalCompositeOperation = "lighter";
        x.fillStyle = "rgba(255,180,90,0.55)";
        x.beginPath();
        x.arc(R, R, R * 0.16, 0, TAU);
        x.fill();
      });
      ctx.save();
      ctx.globalAlpha = Math.min(1, pulse * (0.55 + k * 0.55));
      const grow = 0.85 + k * 0.5;
      ctx.drawImage(sp, p.x - (sp.width * grow) / 2, p.y - (sp.height * grow) / 2, sp.width * grow, sp.height * grow);
      ctx.restore();
    }
  }

  _drawPoison(ctx, pool) {
    const c = this.grid.cell;
    const p = this._cellC(pool.col, pool.row);
    const seed = (pool.col * 54 + pool.row) % 97;
    const sp = poisonSprite(c * 2.8, seed);
    ctx.save();
    const fade = pool.ttlMs ? Math.min(1, (pool.ttlLeftMs == null ? 1 : pool.ttlLeftMs / Math.max(1, pool.ttlMs)) * 3) : 1;
    ctx.globalAlpha = 0.92 * fade;
    /* 贴地：轻微竖压 + 下移 + 接触阴影片 */
    ctx.translate(p.x, p.y + c * 0.18);
    this._groundShadow(ctx, 0, sp.height * 0.3, sp.width * 0.52, 0.35 * fade);
    ctx.rotate(Math.sin(this.time * 0.8 + seed) * 0.04);
    ctx.scale(1, 0.82);
    ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
    /* 上冒气泡 */
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      const t = (this.time * 0.6 + i / 3 + seed * 0.1) % 1;
      const bx = Math.sin((t + i) * 9 + seed) * c * 0.62;
      const by = c * 0.34 - t * c * 1.05;
      ctx.globalAlpha = (1 - t) * 0.5 * fade;
      const b = softDot("rgba(170,255,150,0.8)", 5);
      ctx.drawImage(b, bx - b.width / 2, by - b.height / 2);
    }
    ctx.restore();
  }

  /* ------------------------- 蛇 ------------------------- */

  _drawSerpent(ctx, st) {
    const serpent = st.serpent;
    if (!serpent || !serpent.cells || !serpent.cells.length) return;
    const dead = st.status === "dead" || st.alive === false;
    if (dead) this._collapse = Math.min(1, this._collapse + 0.016);
    else this._collapse = 0;
    if (this._lastStatus !== st.status) {
      if (dead) this.fx.spawn("die", this._headScreen, { color: "#87b56a" });
      this._lastStatus = st.status || "";
    }
    /* 道具视觉状态 */
    const eff = st.effects || [];
    const has = (id) => eff.some((e) => e.id === id || e.effect === id || e.type === id);
    let alpha = 1;
    if (has("phase")) alpha = 0.62;
    if (has("ghost")) alpha = 0.4;
    if (dead) alpha *= 1 - this._collapse * 0.15;
    const foods = st.foods && st.foods.length ? st.foods : st.food ? [st.food] : [];
    const gaze = foods.length ? this._cellC(foods[0].col, foods[0].row) : null;
    const skinArt = this._skinArt(serpent.skin);
    const skinSprite = skinArt && this.assets && this.assets.has(skinArt) ? this.assets.get(skinArt) : null;
    const res = this.serpent.draw(ctx, {
      serpent,
      progress: st.progress,
      time: this.time,
      cell: this.grid.cell,
      stageH: this.stage.h,
      quality: this.quality,
      skins: (this.themeCfg && this.themeCfg.skins) || D_SKINS,
      collapse: this._collapse,
      alpha,
      gaze,
      skinSprite
    });
    if (res) {
      this._headScreen = { x: res.headX, y: res.headY };
      /* 幽灵形态：微光描边呼吸 */
      if (has("ghost") || has("phase")) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.16 + Math.sin(this.time * 5) * 0.08;
        const g = softDot("rgba(160,220,255,0.9)", 26);
        ctx.drawImage(g, res.headX - 26, res.headY - 26, 52, 52);
        ctx.restore();
      }
      if (has("slow")) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.12;
        const g2 = softDot("rgba(140,200,255,0.9)", 34);
        ctx.drawImage(g2, res.headX - 34, res.headY - 34, 68, 68);
        ctx.restore();
      }
    }
  }

  _skinArt(skin) {
    const sprites = (this.config && this.config.SPRITES) || cfgVal("SPRITES", {}) || {};
    const list = sprites.serpent || [];
    if (!list.length) return null;
    const key = String(skin || "emerald").toLowerCase();
    const idx = key.indexOf("juvenile") >= 0 ? 0 : key.indexOf("gold") >= 0 ? Math.min(2, list.length - 1) : Math.min(1, list.length - 1);
    return list[idx] || list[0];
  }

  /* ------------------------- 舞台边框 / 引导 ------------------------- */

  _stageFrame(ctx, stage, theme) {
    const amber = theme.amber || "#FFC400";
    ctx.save();
    /* 外圈铜线暗框 */
    ctx.strokeStyle = rgba(amber, 0.22);
    ctx.lineWidth = 5;
    ctx.strokeRect(2.5, 2.5, stage.w - 5, stage.h - 5);
    ctx.strokeStyle = "rgba(0,0,0,0.5)";
    ctx.lineWidth = 2;
    ctx.strokeRect(7, 7, stage.w - 14, stage.h - 14);
    /* 四角黄铜叶节点：小巧、暗铜色，起点缀而非抢戏 */
    const node = offscreen("frameNode2|" + amber, 44, 44, (x) => {
      x.translate(22, 22);
      x.scale(0.78, 0.78);
      const leaf = makeLeafDecor(x);
      const g = x.createLinearGradient(-16, -16, 16, 16);
      g.addColorStop(0, shade(amber, 0.08));
      g.addColorStop(0.6, shade(amber, -0.4));
      g.addColorStop(1, "#2a1d04");
      x.fillStyle = g;
      x.fill(leaf);
      x.fillStyle = "rgba(255,236,180,0.22)";
      x.beginPath();
      x.arc(-5, -5, 2.2, 0, TAU);
      x.fill();
    });
    const corners = [[9, 9, 0], [stage.w - 9, 9, Math.PI / 2], [stage.w - 9, stage.h - 9, Math.PI], [9, stage.h - 9, -Math.PI / 2]];
    for (const [cx, cy, rot] of corners) {
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.drawImage(node, -14, -14, 44, 44);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawCues(ctx, tut, st) {
    const hl = tut.highlight || [];
    const ringColors = { food: "#ffd76e", obstacle: "#ff8a5c", boss: "#ff5c4a", powerup: "#7ce8ff", serpent: "#8fd07a" };
    for (const h of hl) {
      const p = this._cellC(h.col, h.row);
      const color = ringColors[h.kind] || "#ffd76e";
      const radius = Math.round(this.grid.cell * 1.25);
      const sp = vineRing(h.kind + "|" + color, radius, "#4f8c46", color);
      const breathe = 1 + Math.sin(this.time * 3.1) * 0.08;
      ctx.save();
      ctx.globalAlpha = 0.75 + Math.sin(this.time * 3.1) * 0.2;
      const wdt = sp.width * breathe;
      ctx.drawImage(sp, p.x - wdt / 2, p.y - wdt / 2, wdt, wdt * (sp.height / sp.width));
      ctx.restore();
    }
    const arrow = tut.arrow;
    if (arrow) {
      const target = this._cellC(arrow.col, arrow.row);
      const head = this._headScreen;
      const dx = target.x - head.x;
      const dy = target.y - head.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const bob = Math.sin(this.time * 4) * 6;
      const ax = target.x - ux * (dist * 0.42 + 40 + bob);
      const ay = target.y - uy * (dist * 0.42 + 40 + bob);
      const sp = ornateArrow("cue", 54, "#FFC400", "#4f8c46");
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(Math.atan2(dy, dx) + Math.PI); /* 箭尾朝向 -> 指向目标改为朝前 */
      ctx.rotate(Math.PI);
      ctx.globalAlpha = 0.9;
      const scale = 0.9 + Math.sin(this.time * 4) * 0.06;
      ctx.scale(scale, scale);
      ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
      ctx.restore();
    }
  }
}

function makeLeafDecor() {
  return makeLeafPathLocal(22);
}
function makeLeafPathLocal(len) {
  const p = new Path2D();
  const wdt = len * 0.5;
  p.moveTo(0, 0);
  p.bezierCurveTo(-wdt, -len * 0.35, -wdt * 0.7, -len * 0.85, 0, -len);
  p.bezierCurveTo(wdt * 0.7, -len * 0.85, wdt, -len * 0.35, 0, 0);
  p.closePath();
  return p;
}

export default SceneRenderer;
