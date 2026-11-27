/**
 * SERPINA · art/fx.js
 * ------------------------------------------------------------------
 * 特效层：每一种特效都有 发生(appear) → 存续(sustain) → 消散(dissipate)
 * 三段曲线；分为 under（残渍/尘土，画在蛇之下）与 over（粒子/光环/闪）。
 *
 * 类型：eat / die / power / boss / turn / level / ui
 * 性能：对象池复用 + quality 降数量；全部使用预烘焙精灵 drawImage，
 *       每帧零渐变分配（除少量全屏 bloom 的两三个渐变）。
 */

import { juiceSprite, shardSprite, stainSprite, dustPuff, softDot, hashStr, rgba } from "./procedural.js";

const TAU = Math.PI * 2;

/* 三段生命周期：0..1 → alpha / scale 曲线 */
function stage(k) {
  if (k < 0.18) return { a: k / 0.18, s: 0.55 + 0.45 * (k / 0.18) };
  if (k > 0.72) {
    const t = (1 - k) / 0.28;
    return { a: t, s: 1 + (1 - t) * 0.3 };
  }
  return { a: 1, s: 1 };
}

export class FxLayer {
  constructor(opts) {
    const o = opts || {};
    this.quality = o.quality || "high";
    this.time = 0;
    this.particles = [];
    this.rings = [];
    this.stains = [];
    this.auras = [];
    this.floats = [];
    this.bloom = null;
    this._cap = 420;
  }

  setQuality(q) {
    this.quality = q || "high";
  }

  clear() {
    this.particles.length = 0;
    this.rings.length = 0;
    this.stains.length = 0;
    this.auras.length = 0;
    this.floats.length = 0;
    this.bloom = null;
  }

  get count() {
    return this.particles.length + this.rings.length + this.stains.length + this.auras.length + this.floats.length;
  }

  /* ------------------------------ 生成 ------------------------------ */

  spawn(type, x, y, opts) {
    const o = opts || {};
    const q = this.quality === "low" ? 0.4 : 1;
    const color = o.color || "#ffcf5e";
    switch (type) {
      case "eat": {
        const n = Math.round((o.big ? 26 : 16) * q);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * TAU;
          const sp = 40 + Math.random() * 150 * (o.big ? 1.5 : 1);
          this._particle({
            x, y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 60,
            g: 240,
            life: 420 + Math.random() * 380,
            size: 2.4 + Math.random() * 4.2,
            sprite: juiceSprite(color, 6),
            kind: "juice"
          });
        }
        /* 果汁雾点 */
        for (let i = 0; i < Math.round(6 * q); i++) {
          this._particle({
            x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 20,
            vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 30, g: 20,
            life: 700, size: 6 + Math.random() * 8, sprite: softDot(rgba(color, 0.5), 10), kind: "glow"
          });
        }
        this._ring(x, y, { maxR: 34 + (o.big ? 30 : 0), ms: 380, color, width: 3.2 });
        this._stain(x, y, color, 15 + Math.random() * 9);
        break;
      }
      case "turn": {
        const dir = o.angle || 0;
        for (let i = 0; i < Math.round(5 * q); i++) {
          this._particle({
            x: x - Math.cos(dir) * 8, y: y - Math.sin(dir) * 8,
            vx: -Math.cos(dir) * (30 + Math.random() * 40) + (Math.random() - 0.5) * 30,
            vy: -Math.sin(dir) * (30 + Math.random() * 40) + (Math.random() - 0.5) * 30,
            g: 12, life: 300 + Math.random() * 200, size: 3 + Math.random() * 4,
            sprite: dustPuff(9), kind: "dust"
          });
        }
        break;
      }
      case "power": {
        this.auras.push({ x, y, color, life: 0, ms: 1500 + (o.ms || 0), seed: Math.random() * 10 });
        this._ring(x, y, { maxR: 56, ms: 520, color, width: 4 });
        this._ring(x, y, { maxR: 78, ms: 760, color, width: 2.2, delay: 120 });
        for (let i = 0; i < Math.round(18 * q); i++) {
          const a = Math.random() * TAU;
          this._particle({
            x, y,
            vx: Math.cos(a) * 60, vy: Math.sin(a) * 40 - 70, g: -30,
            life: 700 + Math.random() * 500, size: 3 + Math.random() * 3,
            sprite: softDot(rgba(color, 0.8), 7), kind: "glow"
          });
        }
        break;
      }
      case "boss": {
        this._ring(x, y, { maxR: 96, ms: 460, color: o.color || "#ff7a4a", width: 6 });
        for (let i = 0; i < Math.round(24 * q); i++) {
          const a = Math.random() * TAU;
          const sp = 90 + Math.random() * 220;
          this._particle({
            x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 320,
            life: 400 + Math.random() * 300, size: 5 + Math.random() * 6,
            sprite: shardSprite(o.color || "#b0885a", 12), kind: "shard", spin: (Math.random() - 0.5) * 14
          });
        }
        for (let i = 0; i < Math.round(8 * q); i++) {
          this._particle({
            x: x + (Math.random() - 0.5) * 40, y, vx: (Math.random() - 0.5) * 40, vy: -30, g: -10,
            life: 900, size: 12 + Math.random() * 10, sprite: dustPuff(14), kind: "dust"
          });
        }
        break;
      }
      case "die": {
        /* 躯体碎块 + 扬尘 + 迟缓冲击环 */
        for (let i = 0; i < Math.round(30 * q); i++) {
          const a = Math.random() * TAU;
          const sp = 50 + Math.random() * 190;
          this._particle({
            x: x + (Math.random() - 0.5) * 30, y: y + (Math.random() - 0.5) * 30,
            vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, g: 300,
            life: 800 + Math.random() * 700, size: 6 + Math.random() * 9,
            sprite: shardSprite(o.color || "#3f7a4a", 14), kind: "shard", spin: (Math.random() - 0.5) * 10, bounce: true
          });
        }
        for (let i = 0; i < Math.round(12 * q); i++) {
          this._particle({
            x: x + (Math.random() - 0.5) * 60, y: y + (Math.random() - 0.5) * 40,
            vx: (Math.random() - 0.5) * 50, vy: -25 - Math.random() * 35, g: -6,
            life: 1100 + Math.random() * 600, size: 14 + Math.random() * 18,
            sprite: dustPuff(16), kind: "dust"
          });
        }
        this._ring(x, y, { maxR: 120, ms: 720, color: o.color || "#8fd07a", width: 5 });
        this._stain(x, y, o.color || "#2c4a28", 26);
        break;
      }
      case "level": {
        this.bloom = { life: 0, ms: 1500, color, seed: Math.random() * 7 };
        this._ring(x, y, { maxR: 260, ms: 900, color, width: 8 });
        this._ring(x, y, { maxR: 340, ms: 1300, color: "#fff2c0", width: 3, delay: 180 });
        for (let i = 0; i < Math.round(40 * q); i++) {
          const a = Math.random() * TAU;
          const sp = 60 + Math.random() * 200;
          this._particle({
            x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 100, g: 60,
            life: 1000 + Math.random() * 900, size: 3 + Math.random() * 4,
            sprite: softDot("rgba(255,230,150,0.9)", 6), kind: "glow"
          });
        }
        break;
      }
      case "ui": {
        for (let i = 0; i < Math.round(8 * q); i++) {
          const a = Math.random() * TAU;
          this._particle({
            x, y, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40 - 30, g: 30,
            life: 500, size: 2 + Math.random() * 3,
            sprite: softDot(rgba(color, 0.9), 5), kind: "glow"
          });
        }
        if (o.text) this.floats.push({ x, y, text: String(o.text), life: 0, ms: 1100, color });
        break;
      }
      default:
        break;
    }
  }

  _particle(p) {
    if (this.particles.length >= this._cap) this.particles.shift();
    p.maxLife = p.life;
    p.rot = Math.random() * TAU;
    this.particles.push(p);
  }

  _ring(x, y, o) {
    this.rings.push({ x, y, color: o.color, width: o.width, maxR: o.maxR, life: -(o.delay || 0), ms: o.ms });
  }

  _stain(x, y, color, r) {
    if (this.stains.length > 26) this.stains.shift();
    this.stains.push({ x, y, r, color, life: 0, ms: 5200, seed: hashStr(color) % 9 });
  }

  /* ------------------------------ 更新 ------------------------------ */

  update(dtMs) {
    const dt = dtMs;
    this.time += dt / 1000;
    const ps = this.particles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) {
        ps[i] = ps[ps.length - 1];
        ps.pop();
        continue;
      }
      const s = dt / 1000;
      p.vy += p.g * s;
      p.vx *= 0.985;
      p.x += p.vx * s;
      p.y += p.vy * s;
      if (p.bounce && p.vy > 0 && p.y > p.floorY) p.vy = 0;
      if (p.spin) p.rot += p.spin * s;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dt;
      if (r.life > r.ms) this.rings.splice(i, 1);
    }
    for (let i = this.stains.length - 1; i >= 0; i--) {
      const st = this.stains[i];
      st.life += dt;
      if (st.life > st.ms) this.stains.splice(i, 1);
    }
    for (let i = this.auras.length - 1; i >= 0; i--) {
      const a = this.auras[i];
      a.life += dt;
      if (a.life > a.ms) this.auras.splice(i, 1);
    }
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life += dt;
      if (f.life > f.ms) this.floats.splice(i, 1);
    }
    if (this.bloom) {
      this.bloom.life += dt;
      if (this.bloom.life > this.bloom.ms) this.bloom = null;
    }
  }

  /* ------------------------------ 绘制 ------------------------------ */

  /** 蛇之下的层：残渍、光环底圈 */
  drawUnder(ctx, w, h) {
    for (const st of this.stains) {
      const k = st.life / st.ms;
      const a = k < 0.08 ? k / 0.08 : (1 - k) / 0.92;
      if (a <= 0) continue;
      ctx.globalAlpha = Math.min(1, a) * 0.85;
      const sp = stainSprite(st.color, st.r);
      ctx.drawImage(sp, st.x - sp.width / 2, st.y - sp.height / 2);
    }
    ctx.globalAlpha = 1;
    for (const au of this.auras) {
      const k = au.life / au.ms;
      const stg = stage(k);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = stg.a * 0.4;
      const r = 40 + Math.sin(this.time * 4 + au.seed) * 6;
      const sp = softDot(rgba(au.color, 0.5), Math.round(r));
      ctx.drawImage(sp, au.x - sp.width / 2, au.y - sp.height / 2);
      ctx.restore();
    }
  }

  /** 蛇之上的层：粒子、冲击环、上升光尘、飘字、全屏 bloom */
  drawOver(ctx, w, h) {
    /* 冲击环（渐变环带） */
    for (const r of this.rings) {
      if (r.life < 0) continue;
      const k = r.life / r.ms;
      const e = 1 - Math.pow(1 - k, 3);
      const rad = 6 + r.maxR * e;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(0.8, r.width * (1 - k));
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, TAU);
      ctx.stroke();
      /* 内侧细环，双层更像设计的 */
      ctx.globalAlpha = (1 - k) * 0.4;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad * 0.82, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    /* 粒子 */
    for (const p of this.particles) {
      const k = 1 - p.life / p.maxLife;
      const stg = stage(k);
      ctx.globalAlpha = Math.max(0, Math.min(1, stg.a));
      if (p.kind === "glow") {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const s = p.size * 2.2 * (0.6 + stg.s * 0.4);
        ctx.drawImage(p.sprite, p.x - s / 2, p.y - s / 2, s, s);
        ctx.restore();
      } else if (p.kind === "shard") {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        const s = p.size * 1.6;
        ctx.drawImage(p.sprite, -s / 2, -s / 2, s, s);
        ctx.restore();
      } else if (p.kind === "dust") {
        const s = p.size * (1 + k * 1.6);
        ctx.globalAlpha *= 0.9;
        ctx.drawImage(p.sprite, p.x - s / 2, p.y - s / 2, s, s);
      } else {
        const s = p.size * stg.s * 1.8;
        ctx.drawImage(p.sprite, p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
    /* aura 上升光尘 */
    for (const au of this.auras) {
      const k = au.life / au.ms;
      const stg = stage(k);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const n = this.quality === "low" ? 5 : 9;
      for (let i = 0; i < n; i++) {
        const t = (this.time * 0.5 + i / n + au.seed) % 1;
        const a2 = t * TAU * 1.6 + au.seed;
        const rr = 26 + t * 20;
        const px = au.x + Math.cos(a2) * rr;
        const py = au.y - t * 46 + Math.sin(a2 * 2) * 4;
        ctx.globalAlpha = stg.a * (1 - t) * 0.7;
        const sp = softDot(rgba(au.color, 0.9), 5);
        ctx.drawImage(sp, px - 5, py - 5, 10, 10);
      }
      ctx.restore();
    }
    /* 飘字（雕花底衬 + 渐变字） */
    if (this.floats.length) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const f of this.floats) {
        const k = f.life / f.ms;
        const y = f.y - k * 46;
        const a = k < 0.12 ? k / 0.12 : 1 - Math.pow((k - 0.12) / 0.88, 2);
        ctx.globalAlpha = Math.max(0, a);
        ctx.font = "800 22px Georgia, 'Times New Roman', serif";
        ctx.lineWidth = 4;
        ctx.strokeStyle = "rgba(10,16,8,0.8)";
        ctx.strokeText(f.text, f.x, y);
        const g = ctx.createLinearGradient(f.x, y - 12, f.x, y + 8);
        g.addColorStop(0, "#fff3c4");
        g.addColorStop(1, f.color);
        ctx.fillStyle = g;
        ctx.fillText(f.text, f.x, y);
      }
      ctx.restore();
    }
    /* 通关绽放 */
    if (this.bloom) {
      const b = this.bloom;
      const k = b.life / b.ms;
      const stg = stage(k);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = stg.a * 0.34;
      const g = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * (0.3 + k * 0.6));
      g.addColorStop(0, "rgba(255,244,200,0.9)");
      g.addColorStop(0.5, rgba(b.color, 0.35));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }
}

export default FxLayer;
