/**
 * SERPINA · art/backdrop.js
 * ------------------------------------------------------------------
 * 舞台背景：四层视差（远：暖房玻璃骨架+垂藤 / 中：蕨叶与苔石 /
 * 地面：苔藓土壤 / 近：角落枝叶），体积光束、漂浮孢子。
 *
 * 所有重图层离屏预渲染（key = theme + 尺寸 + 质量），
 * 每帧只做 drawImage + 少量 lighter 渐变 → 60fps 无压力。
 * 主题：greenhouse / twilight / night / boss，绝不允许纯色填充。
 */

import { offscreen, makeCanvas, mulberry32, mossGroundTile, shaftSprite, softDot, rgba, shade, makeLeafPath, hashStr } from "./procedural.js";

const TAU = Math.PI * 2;

/* 场景调色板（config.THEME 存在时会被 renderer 覆写关键色） */
export const SCENES = {
  greenhouse: {
    id: "greenhouse", seed: 11,
    sky: ["#b8d8b0", "#7fae82", "#41704d"],
    soilTop: "#2d3a24", soilBottom: "#161f12",
    mossLit: "#6f9c58", litterA: "#7c5a2c", litterB: "#4b3a1d",
    shaft: "#ffe9b0", shaftAlpha: 0.5, ambient: 1.0,
    vine: "#3f7040", frame: "#8a6d33", glass: "rgba(210,235,205,0.16)",
    spore: "rgba(235,250,210,0.8)", sporeCount: 46, ember: false, danger: false
  },
  twilight: {
    id: "twilight", seed: 23,
    sky: ["#7a4f8e", "#b7605f", "#2e2b46"],
    soilTop: "#282421", soilBottom: "#120f10",
    mossLit: "#5d7a52", litterA: "#6d4a26", litterB: "#3d2c16",
    shaft: "#ffb46e", shaftAlpha: 0.55, ambient: 0.9,
    vine: "#335a3c", frame: "#7c5a28", glass: "rgba(255,180,120,0.12)",
    spore: "rgba(255,205,150,0.8)", sporeCount: 52, ember: false, danger: false
  },
  night: {
    id: "night", seed: 37,
    sky: ["#182b45", "#0e1d33", "#070d18"],
    soilTop: "#141c18", soilBottom: "#060a08",
    mossLit: "#3c5c44", litterA: "#3d3a18", litterB: "#241c0e",
    shaft: "#9db8e8", shaftAlpha: 0.32, ambient: 0.8,
    vine: "#1f3c2c", frame: "#4d4128", glass: "rgba(120,160,220,0.1)",
    spore: "rgba(255,210,110,0.9)", sporeCount: 34, ember: true, danger: false
  },
  boss: {
    id: "boss", seed: 51,
    sky: ["#3c1620", "#28101c", "#12070d"],
    soilTop: "#20140f", soilBottom: "#0c0705",
    mossLit: "#55642f", litterA: "#5c3a1c", litterB: "#31200e",
    shaft: "#ff8a5c", shaftAlpha: 0.42, ambient: 0.86,
    vine: "#2e4426", frame: "#6e4426", glass: "rgba(255,110,70,0.1)",
    spore: "rgba(255,150,80,0.85)", sporeCount: 58, ember: true, danger: true
  }
};

export class Backdrop {
  constructor() {
    this.theme = SCENES.greenhouse;
    this.w = 1080;
    this.h = 800;
    this.quality = "high";
    this.time = 0;
    this.head = { x: 0.5, y: 0.5 };
    this.spores = [];
    this.assets = null;
  }

  setAssets(assets) {
    this.assets = assets || null;
  }

  setTheme(themeId) {
    const t = SCENES[themeId] || SCENES.greenhouse;
    if (t !== this.theme) {
      this.theme = t;
      this._dirty = true;
      this._seedSpores();
    }
  }

  setQuality(q) {
    if (q !== this.quality) {
      this.quality = q;
      this._dirty = true;
      this._seedSpores();
    }
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this._dirty = true;
    this._seedSpores();
  }

  /* ------------------------------ 构建 ------------------------------ */

  _key(tag) {
    return "bd|" + tag + "|" + this.theme.id + "|" + this.w + "x" + this.h + "|" + this.quality;
  }

  build() {
    const th = this.theme;
    const W = this.w;
    const H = this.h;
    /* 远景：暖房玻璃骨架 + 垂藤（覆盖顶部，越下越透明） */
    this._far = offscreen(this._key("far"), W, H, (x) => this._paintFar(x, W, H, th));
    /* 中景：边缘蕨叶与苔石 */
    this._mid = offscreen(this._key("mid"), W, H, (x) => this._paintMid(x, W, H, th));
    /* 地面：无缝苔土（tile = 舞台一半尺寸，2×2 精确拼接） */
    this._ground = offscreen(this._key("ground"), W, H, (x) => {
      const tile = mossGroundTile(th, W / 2, H / 2);
      for (let gy = 0; gy < 2; gy++) for (let gx = 0; gx < 2; gx++) x.drawImage(tile, gx * W / 2, gy * H / 2);
      /* 中央踩踏区更暗，保证前景可读 */
      const g = x.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.85);
      g.addColorStop(0, "rgba(0,0,0,0.16)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
    });
    /* 近景：四角深绿枝叶（画在蛇之上） */
    this._near = offscreen(this._key("near"), W, H, (x) => this._paintNear(x, W, H, th));
    this._dirty = false;
  }

  _paintFar(x, W, H, th) {
    /* 玻璃外墙的天空渐层 */
    const sky = x.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, th.sky[0]);
    sky.addColorStop(0.4, th.sky[1]);
    sky.addColorStop(1, "rgba(0,0,0,0)");
    x.globalAlpha = 0.34;
    x.fillStyle = sky;
    x.fillRect(0, 0, W, H);
    x.globalAlpha = 1;
    /* 玻璃后朦胧植物剪影 */
    const rnd = mulberry32(th.seed * 7 + 1);
    for (let i = 0; i < 26; i++) {
      const px = rnd() * W;
      const py = H * (0.04 + rnd() * 0.4);
      const s = 30 + rnd() * 90;
      x.fillStyle = rgba(shadeHexLocal(th.sky[2], -0.15), 0.16 + rnd() * 0.12);
      x.beginPath();
      x.ellipse(px, py, s * 0.5, s, rnd() * 0.6 - 0.3, 0, TAU);
      x.fill();
    }
    /* 拱形窗格：黄铜竖框 + 横梁 + 弧顶 */
    x.strokeStyle = th.frame;
    x.lineCap = "round";
    const cols = 7;
    for (let i = 0; i <= cols; i++) {
      const px = (i / cols) * W;
      const sway = Math.sin(i * 1.7) * 6;
      x.lineWidth = 7;
      const g = x.createLinearGradient(px - 4, 0, px + 4, 0);
      g.addColorStop(0, shade(th.frame, -0.35));
      g.addColorStop(0.5, shade(th.frame, 0.3));
      g.addColorStop(1, shade(th.frame, -0.2));
      x.strokeStyle = g;
      x.beginPath();
      x.moveTo(px + sway, H * 0.02);
      x.quadraticCurveTo(px + sway * 2, H * 0.28, px - sway, H * 0.62);
      x.stroke();
      /* 框上铆钉 */
      x.fillStyle = rgba("#ffe9a8", 0.5);
      for (let k = 0; k < 3; k++) {
        x.beginPath();
        x.arc(px + sway * (k - 1), H * (0.12 + k * 0.16), 2.2, 0, TAU);
        x.fill();
      }
    }
    /* 横向弧梁 */
    for (let r0 = 0; r0 < 3; r0++) {
      const yy = H * (0.1 + r0 * 0.2);
      x.strokeStyle = shade(th.frame, -0.1 - r0 * 0.08);
      x.lineWidth = 5;
      x.beginPath();
      x.moveTo(-10, yy);
      x.quadraticCurveTo(W / 2, yy - 26 - r0 * 8, W + 10, yy);
      x.stroke();
      x.strokeStyle = "rgba(0,0,0,0.3)";
      x.lineWidth = 1.6;
      x.beginPath();
      x.moveTo(-10, yy + 3.5);
      x.quadraticCurveTo(W / 2, yy - 22 - r0 * 8, W + 10, yy + 3.5);
      x.stroke();
    }
    /* 玻璃反光条 */
    x.save();
    x.globalAlpha = 0.5;
    for (let i = 0; i < 5; i++) {
      const px = W * (0.08 + i * 0.2);
      const g2 = x.createLinearGradient(px, 0, px + 60, H * 0.5);
      g2.addColorStop(0, "rgba(0,0,0,0)");
      g2.addColorStop(0.5, th.glass);
      g2.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g2;
      x.fillRect(px, 0, 60, H * 0.5);
    }
    x.restore();
    /* 垂吊藤蔓（顶部悬下，缓摇由逐帧 alpha 层模拟，这里烘焙静态形） */
    this._hangVines(x, W, H, th, 9, 0.14);
    /* 底部融入雾气（远景基座） */
    const fog = x.createLinearGradient(0, H * 0.45, 0, H * 0.8);
    fog.addColorStop(0, "rgba(0,0,0,0)");
    fog.addColorStop(1, "rgba(8,14,8,0.5)");
    x.fillStyle = fog;
    x.fillRect(0, H * 0.4, W, H * 0.45);
  }

  _hangVines(x, W, H, th, n, alpha) {
    const rnd = mulberry32(th.seed * 31 + 5);
    const leaf = makeLeafPath(13);
    for (let i = 0; i < n; i++) {
      const px = W * ((i + 0.2 + rnd() * 0.6) / n);
      const len = H * (0.1 + rnd() * 0.28);
      const bend = (rnd() - 0.5) * 60;
      x.strokeStyle = shade(th.vine, -0.3);
      x.lineWidth = 2.6;
      x.beginPath();
      x.moveTo(px, -6);
      x.bezierCurveTo(px + bend * 0.3, len * 0.3, px - bend * 0.4, len * 0.6, px + bend * 0.2, len);
      x.stroke();
      const steps = Math.floor(len / 16);
      for (let s0 = 0; s0 < steps; s0++) {
        const t = s0 / steps;
        const lx = px + bend * (t * t * 0.8 - t * 0.2);
        const ly = len * t;
        x.save();
        x.translate(lx, ly);
        x.rotate((s0 % 2 ? 1 : -1) * (0.8 + rnd() * 0.5));
        const lg = x.createLinearGradient(0, 0, 0, -12);
        lg.addColorStop(0, shade(th.vine, -0.25));
        lg.addColorStop(1, shade(th.vine, 0.18));
        x.fillStyle = lg;
        x.globalAlpha = 0.75;
        x.fill(leaf);
        x.restore();
      }
      /* 藤尖小灯果 */
      if (rnd() > 0.5) {
        const g = x.createRadialGradient(px + bend * 0.2, len, 1, px + bend * 0.2, len, 6);
        g.addColorStop(0, rgba("#ffd76e", 0.9));
        g.addColorStop(1, "rgba(255,200,80,0)");
        x.globalAlpha = 0.55;
        x.fillStyle = g;
        x.beginPath();
        x.arc(px + bend * 0.2, len, 6, 0, TAU);
        x.fill();
      }
    }
    x.globalAlpha = alpha / 0.14 > 1 ? 1 : 1;
  }

  _paintMid(x, W, H, th) {
    const rnd = mulberry32(th.seed * 13 + 3);
    /* 左右边缘蕨叶丛（低位，不抢中央战场） */
    const fern = (fx, fy, scale, rot, dark) => {
      x.save();
      x.translate(fx, fy);
      x.rotate(rot);
      x.scale(scale, scale);
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 7; i++) {
          const t = i / 7;
          const len = 52 * (1 - t * 0.72);
          const px = side * (10 + t * 8);
          const py = -t * 62;
          x.save();
          x.translate(px, py);
          x.rotate(side * (1.15 - t * 0.35));
          const g = x.createLinearGradient(0, 0, 0, -len);
          const base = dark ? shade(th.vine, -0.45) : shade(th.vine, -0.12);
          g.addColorStop(0, base);
          g.addColorStop(1, dark ? shade(th.vine, -0.2) : shade(th.vine, 0.22));
          x.fillStyle = g;
          x.fill(makeLeafPath(len));
          /* 羽状齿 */
          x.strokeStyle = "rgba(0,0,0,0.28)";
          x.lineWidth = 1;
          x.beginPath();
          x.moveTo(0, -2);
          x.lineTo(0, -len + 3);
          x.stroke();
          x.restore();
        }
      }
      x.restore();
    };
    fern(28, H * 0.98, 1.5, -0.22, false);
    fern(W - 24, H * 0.97, 1.6, 0.2, false);
    fern(-6, H * 0.62, 1.1, 0.85, true);
    fern(W + 6, H * 0.58, 1.15, -0.9, true);
    fern(18, H * 0.4, 0.8, 1.35, true);
    fern(W - 14, H * 0.34, 0.8, -1.3, true);
    /* 角落苔石堆（程序化石，带苔顶） */
    for (const [sx, sy, ss] of [[W * 0.14, H * 0.97, 60], [W * 0.86, H * 0.99, 74], [W * 0.04, H * 0.8, 44], [W * 0.96, H * 0.78, 40]]) {
      const sp = offscreen("bd|rock|" + Math.round(ss) + "|" + th.id + "|" + Math.round(sx), ss * 2, ss * 1.6, (rx) => {
        paintBoulder(rx, ss * 2, ss * 1.6, th, hashStr(String(sx)) + th.seed);
      });
      x.drawImage(sp, sx - ss, sy - ss * 0.8, ss * 2, ss * 1.6);
    }
    /* 地面蕨叶点缀若干（压暗，避免干扰食物辨识） */
    for (let i = 0; i < 8; i++) {
      fern(W * (0.1 + rnd() * 0.8), H * (0.25 + rnd() * 0.7), 0.55 + rnd() * 0.3, (rnd() - 0.5) * 0.8, true);
    }
  }

  _paintNear(x, W, H, th) {
    const rnd = mulberry32(th.seed * 17 + 9);
    /* 四角深绿大叶探入画面（顶光剪影 + 叶脉 + 边缘高光） */
    const bigLeaf = (cx, cy, rot, len, flip) => {
      x.save();
      x.translate(cx, cy);
      x.rotate(rot);
      x.scale(flip ? -1 : 1, 1);
      const g = x.createLinearGradient(0, 0, len * 0.4, -len);
      g.addColorStop(0, shade(th.vine, -0.55));
      g.addColorStop(0.7, shade(th.vine, -0.3));
      g.addColorStop(1, shade(th.vine, -0.05));
      x.fillStyle = g;
      for (let i = 0; i < 4; i++) {
        x.save();
        x.rotate(i * 0.4 - 0.55);
        const ll = len * (1 - i * 0.13);
        x.fill(makeLeafPath(ll));
        /* 叶脉 */
        x.strokeStyle = "rgba(190,230,170,0.14)";
        x.lineWidth = 1.6;
        x.beginPath();
        x.moveTo(0, -4);
        x.quadraticCurveTo(ll * 0.16, -ll * 0.5, 0, -ll + 4);
        x.stroke();
        x.restore();
      }
      x.restore();
    };
    bigLeaf(-8, H + 4, -0.5, H * 0.3, false);
    bigLeaf(W + 8, H + 6, 0.55, H * 0.32, true);
    bigLeaf(-4, -6, Math.PI - 0.4, H * 0.2, false);
    bigLeaf(W + 4, -8, Math.PI + 0.45, H * 0.22, true);
    /* 底部探出的根须剪影（贴边、暗、细，不抢地面可读性） */
    x.lineCap = "round";
    for (let i = 0; i < 5; i++) {
      const px = W * (0.15 + i * 0.18 + rnd() * 0.05);
      x.strokeStyle = shade(th.frame, -0.62);
      x.lineWidth = 5 - i % 3;
      x.beginPath();
      x.moveTo(px, H + 12);
      x.quadraticCurveTo(px + (rnd() - 0.5) * 34, H - 10 - rnd() * 12, px + (rnd() - 0.5) * 60, H + 4);
      x.stroke();
    }
  }

  /* ------------------------------ 孢子 ------------------------------ */

  _seedSpores() {
    const th = this.theme;
    const n = Math.round(th.sporeCount * (this.quality === "low" ? 0.45 : 1));
    this.spores = [];
    const rnd = mulberry32(th.seed * 101);
    for (let i = 0; i < n; i++) {
      this.spores.push({
        x: rnd() * this.w, y: rnd() * this.h,
        r: 1 + rnd() * 2.6, sp: 0.2 + rnd() * 0.8,
        ph: rnd() * TAU, amp: 6 + rnd() * 22,
        depth: rnd(), glow: th.ember ? 1 : 0.55 + rnd() * 0.45
      });
    }
  }

  update(dtMs, headN) {
    this.time += dtMs / 1000;
    if (headN) {
      this.head.x += (headN.x - this.head.x) * Math.min(1, dtMs / 400);
      this.head.y += (headN.y - this.head.y) * Math.min(1, dtMs / 400);
    }
    const t = this.time;
    for (const s of this.spores) {
      s.y -= s.sp * dtMs * 0.016 * (s.depth * 0.6 + 0.5);
      s.x += Math.sin(t * 0.5 + s.ph) * 0.06;
      if (s.y < -8) {
        s.y = this.h + 8;
        s.x = Math.random() * this.w;
      }
      if (s.x < -8) s.x = this.w + 8;
      if (s.x > this.w + 8) s.x = -8;
    }
  }

  _par(f) {
    return { x: (this.head.x - 0.5) * -f, y: (this.head.y - 0.5) * -f * 0.5 };
  }

  /* ------------------------------ 绘制 ------------------------------ */

  drawGround(ctx) {
    if (this._dirty) this.build();
    /* 若 config 提供了满幅场景图，作为质感底 */
    const img = this.assets && this.assets.get(this.theme.id);
    if (img) {
      ctx.globalAlpha = 0.5;
      drawCover(ctx, img, this.w, this.h);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this._ground, 0, 0);
  }

  drawFar(ctx) {
    if (this._dirty) this.build();
    const p = this._par(14);
    const bob = Math.sin(this.time * 0.12) * 4;
    ctx.drawImage(this._far, p.x + bob, p.y);
  }

  drawMid(ctx) {
    const p = this._par(24);
    const bob = Math.sin(this.time * 0.2) * 3;
    ctx.drawImage(this._mid, p.x + bob, p.y + 2);
  }

  drawNear(ctx) {
    const p = this._par(38);
    const bob = Math.sin(this.time * 0.26 + 1) * 5;
    ctx.drawImage(this._near, p.x + bob, p.y - 3);
  }

  /** 体积光束（lighter）：窄、暖、弱，避免灰柱抢戏 */
  drawShafts(ctx) {
    const th = this.theme;
    const spr = shaftSprite(Math.round(this.w * 0.13), Math.round(this.h * 1.15), th.shaft);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const pulses = th.danger ? 0.75 + Math.sin(this.time * 2.4) * 0.25 : 1;
    for (let i = 0; i < 3; i++) {
      const baseX = this.w * (0.16 + i * 0.34);
      const sway = Math.sin(this.time * 0.17 + i * 2.1) * 26;
      ctx.globalAlpha = th.shaftAlpha * pulses * (0.55 + Math.sin(this.time * 0.4 + i) * 0.12);
      ctx.save();
      ctx.translate(baseX + sway, -60);
      ctx.rotate((i - 1) * 0.12 + Math.sin(this.time * 0.1 + i) * 0.02);
      ctx.drawImage(spr, -spr.width / 2, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  /** 漂浮孢子（前/后层各一次） */
  drawSpores(ctx, front) {
    const th = this.theme;
    const spr = softDot(th.spore, 7);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const s of this.spores) {
      const isFront = s.depth > 0.5;
      if (isFront !== !!front) continue;
      const x = s.x + Math.sin(this.time * 0.6 + s.ph) * s.amp;
      const tw = 0.5 + 0.5 * Math.sin(this.time * 2.2 + s.ph * 3);
      ctx.globalAlpha = (0.16 + tw * 0.3) * s.glow * (isFront ? 1 : 0.55);
      const sz = s.r * (isFront ? 5 : 3.2);
      ctx.drawImage(spr, x - sz / 2, s.y - sz / 2, sz, sz);
    }
    ctx.restore();
  }

  /** boss 主题底噪红光（每帧两三个渐变，可接受） */
  drawMood(ctx) {
    const th = this.theme;
    if (!th.danger) return;
    const pulse = 0.1 + Math.abs(Math.sin(this.time * 1.6)) * 0.08;
    const g = ctx.createRadialGradient(this.w / 2, this.h / 2, this.h * 0.25, this.w / 2, this.h / 2, this.h * 0.85);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(170,40,30," + pulse.toFixed(3) + ")");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }
}

/* 工具：cover 绘制 */
function drawCover(ctx, img, w, h) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function shadeHexLocal(hex, k) {
  try {
    return shade(hex, k);
  } catch (e) {
    return hex;
  }
}

/** 苔石堆（中景专用，比障碍石更大更暗） */
function paintBoulder(x, W, H, th, seed) {
  const rnd = mulberry32(seed);
  const cx = W / 2;
  const cy = H * 0.6;
  const r = Math.min(W, H) * 0.42;
  /* 接触影 */
  const sh = x.createRadialGradient(cx, cy + r * 0.6, r * 0.2, cx, cy + r * 0.75, r * 1.3);
  sh.addColorStop(0, "rgba(0,0,0,0.45)");
  sh.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = sh;
  x.fillRect(0, 0, W, H);
  /* 主石 */
  const pts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const rr = r * (0.72 + rnd() * 0.4);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.72]);
  }
  x.beginPath();
  x.moveTo((pts[0][0] + pts[8][0]) / 2, (pts[0][1] + pts[8][1]) / 2);
  for (let i = 0; i < 9; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % 9];
    x.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  x.closePath();
  const g = x.createLinearGradient(0, cy - r, cx, cy + r);
  g.addColorStop(0, "#767e70");
  g.addColorStop(0.45, "#4c5346");
  g.addColorStop(1, "#1e2118");
  x.fillStyle = g;
  x.fill();
  /* 苔帽 */
  x.save();
  x.clip();
  const moss = softDot(rgba(th.mossLit, 0.5), 10);
  for (let i = 0; i < 34; i++) {
    const px = cx + (rnd() - 0.5) * r * 1.8;
    const py = cy - r * (0.1 + rnd() * 0.75);
    x.globalAlpha = 0.35 + rnd() * 0.4;
    x.drawImage(moss, px - 9, py - 9, 18, 18);
  }
  x.globalAlpha = 1;
  x.restore();
}

export default Backdrop;
