/**
 * SERPINA · art/serpent.js
 * ------------------------------------------------------------------
 * 蛇 = 一条连续的、变宽的管状躯体：
 *  cells + prevCells + progress 逐点插值 → 世界坐标骨架 →
 *  Catmull-Rom 等弧长重采样 → 宽度包络（颈过渡 / 体段 / 尾渐尖）→
 *  轮廓 Path2D → 裁剪内画纵向光照渐变 + 覆瓦鳞甲（三排错相）+
 *  腹鳞带 + 背脊高光线 + 外缘轮廓光；头部分层（吻/眉脊/眼/竖瞳/
 *  鼻孔/口线/信子定时器/成长冠饰）；死亡时躯体波浪放大 + 收窄瘫软。
 *
 * 成长皮肤：juvenile（嫩芽蟒，呼应原作琥珀金）→ emerald（翡翠蟒）
 *          → goldCrown（金冠古蛇）。config.THEME.skins 若提供则覆盖默认。
 */

import { offscreen, scalePlate, softDot, shade, rgba, mulberry32, makeLeafPath } from "./procedural.js";

const TAU = Math.PI * 2;

export const SKINS = {
  juvenile: {
    g0: "#d9c860", g1: "#9aa73c", g2: "#4f5a22",
    plateHi: "#c2b14a", plateLo: "#57601f",
    belly: "#efe4a4", ridge: "#fff6c8", rim: "#ffe9a8",
    eye: "#ffdf7a", eyeRing: "#8a6a14", crest: "#b39136",
    gloss: 0.34, spot: "rgba(90,84,20,0.5)"
  },
  emerald: {
    g0: "#7adca4", g1: "#22915c", g2: "#0b3d2b",
    plateHi: "#3fae72", plateLo: "#0e4d33",
    belly: "#cfeec2", ridge: "#d9ffe6", rim: "#7fe0a8",
    eye: "#ffd166", eyeRing: "#0c4a30", crest: "#ffd76e",
    gloss: 0.62, spot: "rgba(6,40,26,0.55)"
  },
  goldCrown: {
    g0: "#ffe188", g1: "#cf9d18", g2: "#5c4310",
    plateHi: "#e8bc4a", plateLo: "#6e5313",
    belly: "#fff1c8", ridge: "#fffbe4", rim: "#ffe9a8",
    eye: "#fff3c4", eyeRing: "#7a4a08", crest: "#fff3c4",
    gloss: 0.88, spot: "rgba(80,52,6,0.5)"
  }
};

export function skinPalette(name, override) {
  const base = SKINS[name] || SKINS.emerald;
  return override && override[name] ? Object.assign({}, base, override[name]) : base;
}

/* ---------------- 复用的暂存数组（避免逐帧分配） ---------------- */
const SX = new Float64Array(900);
const SY = new Float64Array(900);
const SW = new Float64Array(900);
const SA = new Float64Array(900);
const AR = new Float64Array(900);

function lerp(a, b, t) {
  return a + (b - a) * t;
}
function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export class SerpentPainter {
  constructor(opts) {
    const o = opts || {};
    this.cell = o.cell || 20;
    this.params = Object.assign({ bodyCells: 1.15, headCells: 1.55, scaleNoiseSeed: 7, tongueEveryMs: 2700 }, o.serpent);
    this.prevHeadAngle = 0;
    this.headAngleInit = false;
    this.angularVel = 0;
    this._blink = { left: 2.5, timer: 0, dur: 0 };
    this._rnd = mulberry32(this.params.scaleNoiseSeed || 7);
    this._blinkLeft = 1.8 + this._rnd() * 2.2;
  }

  configure(cell, serpentParams) {
    this.cell = cell || this.cell;
    if (serpentParams) Object.assign(this.params, serpentParams);
  }

  /* 骨架：lerp 后 Catmull-Rom 等弧长重采样 */
  buildSpine(serpent, progress, time, collapse) {
    const cell = this.cell;
    const cells = serpent.cells || [];
    const prevCells = serpent.prevCells || cells;
    const n = cells.length;
    if (!n) return 0;
    const p = clamp(progress == null ? 0 : progress, 0, 1);
    /* 控制点 */
    const cp = [];
    for (let i = 0; i < n; i++) {
      const c = cells[i];
      const pv = prevCells[i] || c;
      cp.push([lerp(pv.col * cell + cell / 2, c.col * cell + cell / 2, p), lerp(pv.row * cell + cell / 2, c.row * cell + cell / 2, p)]);
    }
    /* 尾尖延长：最后一个中心点向尾外伸半格（随 progress 呼吸，防止弹出） */
    const tail = cp[n - 1];
    const before = cp[Math.max(0, n - 2)];
    let tdx = tail[0] - before[0];
    let tdy = tail[1] - before[1];
    const tl = Math.hypot(tdx, tdy) || 1;
    cp.push([tail[0] + (tdx / tl) * cell * (0.45 + 0.05 * Math.sin(time * 4)), tail[1] + (tdy / tl) * cell * 0.45]);
    /* 头前伸半个「鼻尖」 */
    const head = cp[0];
    const second = cp[1] || [head[0] - tdx, head[1] - tdy];
    let hdx = head[0] - second[0];
    let hdy = head[1] - second[1];
    const hl = Math.hypot(hdx, hdy) || 1;
    cp.unshift([head[0] + (hdx / hl) * cell * 0.35, head[1] + (hdy / hl) * cell * 0.35]);

    const P = cp;
    const catm = (t, i) => {
      const p0 = P[Math.max(0, i - 1)];
      const p1 = P[i];
      const p2 = P[Math.min(P.length - 1, i + 1)];
      const p3 = P[Math.min(P.length - 1, i + 2)];
      const t2 = t * t;
      const t3 = t2 * t;
      return [
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      ];
    };
    const STEP = Math.max(3.4, cell * 0.3);
    let N = 0;
    const maxN = SX.length - 2;
    for (let i = 0; i < P.length - 1 && N < maxN; i++) {
      const dx = P[i + 1][0] - P[i][0];
      const dy = P[i + 1][1] - P[i][1];
      const dist = Math.hypot(dx, dy);
      const sub = Math.max(2, Math.round(dist / STEP));
      for (let k = 0; k < sub && N < maxN; k++) {
        const q = catm(k / sub, i);
        SX[N] = q[0];
        SY[N] = q[1];
        AR[N] = (N === 0 ? 0 : AR[N - 1]) + Math.hypot(q[0] - (N ? SX[N - 1] : q[0]), q[1] - (N ? SY[N - 1] : q[1]));
        N++;
      }
    }
    if (N < maxN) {
      SX[N] = P[P.length - 1][0];
      SY[N] = P[P.length - 1][1];
      AR[N] = (N ? AR[N - 1] : 0) + Math.hypot(P[P.length - 1][0] - (N ? SX[N - 1] : 0), P[P.length - 1][1] - (N ? SY[N - 1] : 0));
      N++;
    }

    /* 身体波动（速度波纹 + 死亡瘫软的放大摆动） */
    const waveAmp = (1.6 + (serpent.wave || 0) * 0.012) + collapse * 7;
    const waveK = 0.055 + collapse * 0.02;
    for (let i = 0; i < N; i++) {
      const a = Math.sin(AR[i] * waveK - time * (8 + collapse * 2)) * waveAmp * (0.35 + 0.65 * Math.min(1, AR[i] / (cell * 2)));
      const ang = i < N - 1 ? Math.atan2(SY[i + 1] - SY[i], SX[i + 1] - SX[i]) : SA[i - 1] || 0;
      SX[i] += Math.cos(ang + Math.PI / 2) * a;
      SY[i] += Math.sin(ang + Math.PI / 2) * a;
    }
    /* 重算切线 */
    for (let i = 0; i < N; i++) {
      const j = Math.min(N - 1, i + 1);
      const h = Math.max(0, i - 1);
      SA[i] = Math.atan2(SY[j] - SY[h], SX[j] - SX[h]);
    }
    /* 宽度包络 */
    const bodyR = (cell * this.params.bodyCells) / 2;
    const headR = (cell * this.params.headCells) / 2;
    const totalLen = AR[N - 1];
    const tailZone = cell * 2.4;
    for (let i = 0; i < N; i++) {
      const dFromHead = AR[i];
      const dFromTail = totalLen - AR[i];
      let w = bodyR;
      if (dFromHead < cell * 0.9) w = lerp(headR * 0.58, bodyR * 1.04, dFromHead / (cell * 0.9));
      if (dFromTail < tailZone) w *= Math.pow(clamp(dFromTail / tailZone, 0, 1), 0.62);
      w *= 1 + Math.sin(AR[i] * 0.12 + time * 3) * 0.035;
      w *= 1 - collapse * 0.32;
      SW[i] = Math.max(0.5, w);
    }
    return N;
  }

  silhouettePath(N) {
    const path = new Path2D();
    path.moveTo(SX[0] + Math.cos(SA[0] + Math.PI / 2) * SW[0], SY[0] + Math.sin(SA[0] + Math.PI / 2) * SW[0]);
    for (let i = 1; i < N; i++) {
      path.lineTo(SX[i] + Math.cos(SA[i] + Math.PI / 2) * SW[i], SY[i] + Math.sin(SA[i] + Math.PI / 2) * SW[i]);
    }
    for (let i = N - 1; i >= 0; i--) {
      path.lineTo(SX[i] - Math.cos(SA[i] + Math.PI / 2) * SW[i], SY[i] - Math.sin(SA[i] + Math.PI / 2) * SW[i]);
    }
    path.closePath();
    return path;
  }

  /* ------------------------------------------------------------------ */

  draw(ctx, opts) {
    const serpent = opts.serpent;
    if (!serpent || !serpent.cells || !serpent.cells.length) return null;
    const cell = this.cell;
    const time = opts.time || 0;
    const collapse = opts.collapse || 0;
    const quality = opts.quality || "high";
    const skinName = serpent.skin || "juvenile";
    const skin = skinPalette(skinName, opts.skins);
    const N = this.buildSpine(serpent, opts.progress, time, collapse);
    if (N < 4) return null;
    const path = this.silhouettePath(N);

    const alpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.save();
    ctx.globalAlpha = alpha;

    /* ---- 接触投影（地面软荫，两段模拟模糊） ---- */
    if (quality !== "low") {
      ctx.save();
      ctx.globalAlpha = alpha * 0.2;
      ctx.fillStyle = "#05070a";
      ctx.translate(6.5, 9);
      ctx.fill(path);
      ctx.globalAlpha = alpha * 0.16;
      ctx.translate(-2, -3);
      ctx.fill(path);
      ctx.restore();
    }

    /* ---- 主体：裁剪内光照 + 鳞甲 ---- */
    ctx.save();
    ctx.clip(path);
    /* 纵向光（顶亮底暗） */
    const grad = ctx.createLinearGradient(0, 0, 0, opts.stageH || 800);
    grad.addColorStop(0, skin.g0);
    grad.addColorStop(0.5, skin.g1);
    grad.addColorStop(1, skin.g2);
    ctx.fillStyle = grad;
    ctx.fill(path);

    /* 侧向体积暗部：贴近上缘亮、下缘压暗（相对身体法线） */
    for (let i = 1; i < N; i += 5) {
      const nx = Math.cos(SA[i] + Math.PI / 2);
      const ny = Math.sin(SA[i] + Math.PI / 2);
      ctx.fillStyle = rgba(skin.g2, 0.16);
      ctx.fillRect(SX[i] + nx * SW[i] * 0.55 - 2, SY[i] + ny * SW[i] * 0.55 - 2, 4, 4);
    }

    /* 精灵纹理 garnish（若美术图存在） */
    if (opts.skinSprite) {
      ctx.globalAlpha = alpha * 0.16;
      const p = ctx.createPattern(opts.skinSprite, "repeat");
      if (p) {
        ctx.fillStyle = p;
        ctx.fill(path);
      }
      ctx.globalAlpha = alpha;
    }

    /* 覆瓦鳞甲：中央行 + 左右侧行，行内错半个步距 */
    if (quality === "low") {
      this._platesRow(ctx, skin, skinName, N, 0, 0, 1);
    } else {
      this._platesRow(ctx, skin, skinName, N, 0, 0, 1);
      this._platesRow(ctx, skin, skinName, N, 1, 0.5, 0.62);
      this._platesRow(ctx, skin, skinName, N, 1, -0.5, 0.62);
      this._platesRow(ctx, skin, skinName, N, 2, 0.82, 0.5);
      this._platesRow(ctx, skin, skinName, N, 2, -0.82, 0.5);
    }

    /* 腹鳞带：固定「行进右侧」（俯视微侧滚），奶油色横向瓦片 */
    this._bellyBand(ctx, skin, N, quality);

    /* 背脊高光线 */
    const ridge = softDot(skin.ridge, 8);
    ctx.globalCompositeOperation = "lighter";
    const step = Math.max(6, cell * 0.5);
    for (let i = 2; i < N - 2; i++) {
      if ((AR[i] % step) > (AR[i - 1] % step)) {
        const s = SW[i] * (0.5 + skin.gloss * 0.5);
        ctx.globalAlpha = alpha * (0.1 + skin.gloss * 0.16) * (1 - collapse * 0.5);
        ctx.drawImage(ridge, SX[i] - s, SY[i] - s, s * 2, s * 2);
      }
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;

    /* 皮斑（幼蛇金斑 / 翡翠蟒暗斑） */
    if (skin.spot && quality !== "low") {
      ctx.fillStyle = skin.spot;
      for (let i = 4; i < N - 2; i += 9) {
        const off = ((i * 13) % 7) / 7 - 0.5;
        ctx.beginPath();
        ctx.ellipse(SX[i] + Math.cos(SA[i] + Math.PI / 2) * SW[i] * off, SY[i] + Math.sin(SA[i] + Math.PI / 2) * SW[i] * off, SW[i] * 0.24, SW[i] * 0.16, SA[i], 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();

    /* ---- 轮廓光 + 暗缘 ---- */
    ctx.save();
    ctx.globalAlpha = alpha * 0.55;
    ctx.strokeStyle = shade(skin.rim, -0.1);
    ctx.lineWidth = 1.6;
    ctx.stroke(path);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha * 0.22;
    ctx.strokeStyle = skin.rim;
    ctx.lineWidth = 1.2;
    ctx.stroke(path);
    ctx.restore();

    /* ---- 头部 ---- */
    this._head(ctx, {
      x: SX[0], y: SY[0], angle: SA[0], cell, time, skin, skinName,
      quality, collapse, serpent, opts, alpha
    });
    ctx.restore();
    return { headX: SX[0], headY: SY[0], headAngle: SA[0], tailX: SX[N - 1], tailY: SY[N - 1] };
  }

  _platesRow(ctx, skin, skinName, N, variant, side, sizeK) {
    const plate = scalePlate(skinName, skin, variant, 8);
    const cell = this.cell;
    let last = -999;
    const stagger = variant === 1 ? cell * 0.33 : 0;
    for (let i = 1; i < N - 1; i++) {
      const a = AR[i] + stagger;
      const rowStep = Math.max(4, this.cell * (variant === 0 ? 0.34 : 0.4));
      if (a - last < rowStep) continue;
      last = a;
      const hw = SW[i];
      if (hw < 2) continue;
      const nx = Math.cos(SA[i] + Math.PI / 2);
      const ny = Math.sin(SA[i] + Math.PI / 2);
      const px = SX[i] + nx * hw * side;
      const py = SY[i] + ny * hw * side;
      const s = hw * sizeK;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(SA[i] - Math.PI / 2);
      /* 侧排略微外翻，营造管面弧度 */
      if (side) ctx.rotate(side * 0.5);
      ctx.globalAlpha = (ctx.globalAlpha || 1) * (side === 0 ? 0.78 : 0.58);
      ctx.drawImage(plate, -s * (plate.width / plate.height) * 0.55, -s, s * (plate.width / plate.height) * 1.1, s * 2.05);
      ctx.restore();
    }
  }

  _bellyBand(ctx, skin, N, quality) {
    const band0 = 0.34;
    const band1 = 0.9;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const nx = Math.cos(SA[i] + Math.PI / 2);
      const ny = Math.sin(SA[i] + Math.PI / 2);
      const px = SX[i] + nx * SW[i] * band0;
      const py = SY[i] + ny * SW[i] * band0;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let i = N - 1; i >= 0; i--) {
      const nx = Math.cos(SA[i] + Math.PI / 2);
      const ny = Math.sin(SA[i] + Math.PI / 2);
      ctx.lineTo(SX[i] + nx * SW[i] * band1, SY[i] + ny * SW[i] * band1);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(skin.belly, 0.5);
    ctx.fill();
    /* 腹瓦横棱 */
    ctx.strokeStyle = rgba(skin.g2, 0.4);
    ctx.lineWidth = 1;
    const step = Math.max(7, this.cell * 0.55);
    let last = -999;
    for (let i = 0; i < N; i++) {
      if (AR[i] - last < step) continue;
      last = AR[i];
      const nx = Math.cos(SA[i] + Math.PI / 2);
      const ny = Math.sin(SA[i] + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(SX[i] + nx * SW[i] * band0, SY[i] + ny * SW[i] * band0);
      ctx.lineTo(SX[i] + nx * SW[i] * band1, SY[i] + ny * SW[i] * band1);
      ctx.stroke();
    }
  }

  /* ---------------- 头部 ---------------- */
  _head(ctx, H) {
    const { x, y, angle, cell, time, skin, skinName, quality, collapse, opts } = H;
    const headR = (cell * this.params.headCells) / 2;
    const L = headR * 1.9; /* 头长 */
    const Wd = headR * 1.12; /* 半宽 */

    /* 角速度（瞳孔追随 + 颈部形变） */
    if (this.headAngleInit) {
      let d = angle - this.prevHeadAngle;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      this.angularVel = this.angularVel * 0.7 + d * 12;
    } else {
      this.headAngleInit = true;
    }
    this.prevHeadAngle = angle;
    const av = clamp(this.angularVel, -1.4, 1.4);

    /* 颈后接触阴影 */
    if (quality !== "low") {
      ctx.save();
      ctx.globalAlpha = H.alpha * 0.22;
      ctx.fillStyle = "#05070a";
      ctx.beginPath();
      ctx.ellipse(x + 5, y + 7, L * 0.62, Wd * 0.72, angle, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    if (collapse) ctx.rotate(collapse * 0.5);
    ctx.translate(collapse * -4, collapse * 5);
    ctx.globalAlpha = H.alpha;

    /* 兜帽/颊展（goldCrown 最宽，emerald 中等） */
    const flare = skinName === "goldCrown" ? 1.3 : skinName === "emerald" ? 1.1 : 0.98;
    ctx.beginPath();
    ctx.moveTo(L * 0.55, 0); /* 吻尖 */
    ctx.bezierCurveTo(L * 0.52, -Wd * 0.62, L * 0.18, -Wd * flare, -L * 0.28, -Wd * flare * 0.82);
    ctx.bezierCurveTo(-L * 0.52, -Wd * 0.5, -L * 0.52, Wd * 0.5, -L * 0.28, Wd * flare * 0.82);
    ctx.bezierCurveTo(L * 0.18, Wd * flare, L * 0.52, Wd * 0.62, L * 0.55, 0);
    ctx.closePath();
    const hg = ctx.createLinearGradient(0, -Wd, 0, Wd);
    hg.addColorStop(0, shade(skin.g0, 0.1));
    hg.addColorStop(0.45, skin.g1);
    hg.addColorStop(1, shade(skin.g2, 0.1));
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.save();
    ctx.clip();
    /* 头部盾鳞 */
    if (quality !== "low") {
      const plate = scalePlate(skinName, skin, 0, 7);
      ctx.globalAlpha = H.alpha * 0.85;
      const rnd = mulberry32(skinName.length * 7 + 3);
      for (let i = 0; i < 12; i++) {
        const px = (rnd() - 0.4) * L;
        const py = (rnd() - 0.5) * Wd * 1.5;
        const s = Wd * (0.16 + rnd() * 0.18);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rnd() * 1.2 - 0.6 - Math.PI / 2);
        ctx.drawImage(plate, -s * 1.3, -s, s * 2.6, s * 2);
        ctx.restore();
      }
      ctx.globalAlpha = H.alpha;
    }
    /* 颅顶中线暗缝 */
    ctx.strokeStyle = rgba(skin.g2, 0.55);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(L * 0.5, 0);
    ctx.quadraticCurveTo(-L * 0.1, 0, -L * 0.5, 0);
    ctx.stroke();
    /* 眉脊 */
    for (const side of [-1, 1]) {
      ctx.strokeStyle = rgba(skin.g2, 0.75);
      ctx.lineWidth = Wd * 0.16;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(L * 0.02, side * Wd * 0.34);
      ctx.quadraticCurveTo(L * 0.22, side * Wd * 0.72, L * 0.42, side * Wd * 0.4);
      ctx.stroke();
    }
    ctx.restore();

    /* 眼睛 */
    this._blinkLeft -= 0.016;
    if (this._blinkLeft < 0) {
      this._blink.timer += 16;
      if (this._blink.timer > 110) {
        this._blink.timer = 0;
        this._blinkLeft = 1.8 + this._rnd() * 3.4;
      }
    }
    const blink = this._blinkLeft < 0 ? clamp(1 - Math.abs(this._blink.timer / 55 - 1), 0, 1) : 0;
    /* 视线追随（食物）：换算到头局部 */
    let gx = 0.4;
    let gy = 0;
    if (opts.gaze) {
      const dx = opts.gaze.x - x;
      const dy = opts.gaze.y - y;
      const c = Math.cos(-angle);
      const s = Math.sin(-angle);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const l = Math.hypot(lx, ly) || 1;
      gx = clamp(lx / l, -1, 1) * 0.55 + 0.35;
      gy = clamp(ly / l, -1, 1) * 0.55;
    }
    for (const side of [-1, 1]) {
      const ex = L * 0.16;
      const ey = side * Wd * 0.66;
      /* 眼窝暗底 */
      ctx.fillStyle = rgba(skin.g2, 0.8);
      ctx.beginPath();
      ctx.ellipse(ex, ey, Wd * 0.3, Wd * 0.27, 0, 0, TAU);
      ctx.fill();
      if (blink > 0.2) {
        /* 眨眼：半闭的眼睑 */
        ctx.fillStyle = shade(skin.g1, -0.1);
        ctx.beginPath();
        ctx.ellipse(ex, ey, Wd * 0.27, Wd * 0.27 * (1 - blink * 0.75), 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = rgba(skin.g2, 0.8);
        ctx.lineWidth = 1;
        ctx.stroke();
        continue;
      }
      /* 虹膜 */
      const ig = ctx.createRadialGradient(ex - Wd * 0.06 + gx * 1.4, ey - Wd * 0.06 + gy * 1.4, Wd * 0.03, ex, ey, Wd * 0.26);
      ig.addColorStop(0, shade(skin.eye, 0.35));
      ig.addColorStop(0.65, skin.eye);
      ig.addColorStop(1, skin.eyeRing);
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.ellipse(ex, ey, Wd * 0.24, Wd * 0.22, 0, 0, TAU);
      ctx.fill();
      /* 竖瞳：随角速度斜移，追随行进方向 */
      ctx.save();
      ctx.translate(ex + gx * Wd * 0.08, ey + gy * Wd * 0.08);
      ctx.rotate(av * 0.4);
      ctx.fillStyle = "#0a0704";
      ctx.beginPath();
      ctx.ellipse(0, 0, Wd * 0.055, Wd * 0.185, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
      /* 眼神高光 + 下缘反光 */
      ctx.fillStyle = "rgba(255,255,250,0.9)";
      ctx.beginPath();
      ctx.arc(ex - Wd * 0.07, ey - Wd * 0.08, Wd * 0.045, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "rgba(255,240,200,0.35)";
      ctx.beginPath();
      ctx.arc(ex + Wd * 0.05, ey + Wd * 0.08, Wd * 0.03, 0, TAU);
      ctx.fill();
      /* 眼下缘线 */
      ctx.strokeStyle = rgba(skin.eyeRing, 0.8);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(ex, ey, Wd * 0.24, side > 0 ? 0.2 : -Math.PI - 0.2, side > 0 ? Math.PI - 0.2 : -0.2 + Math.PI * 2, side < 0);
      ctx.stroke();
    }

    /* 鼻孔 */
    ctx.fillStyle = "rgba(10,8,4,0.85)";
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(L * 0.44, side * Wd * 0.2);
      ctx.rotate(side * 0.5);
      ctx.beginPath();
      ctx.ellipse(0, 0, Wd * 0.045, Wd * 0.03, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = "rgba(255,250,220,0.25)";
      ctx.beginPath();
      ctx.arc(L * 0.44, side * Wd * 0.2 - Wd * 0.045, Wd * 0.02, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "rgba(10,8,4,0.85)";
    }
    /* 口线 + 颊鳞光泽 */
    ctx.strokeStyle = "rgba(12,10,4,0.6)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(L * 0.54, Wd * 0.06);
    ctx.quadraticCurveTo(L * 0.2, Wd * 0.3, -L * 0.16, Wd * 0.34);
    ctx.stroke();
    const cheek = softDot("rgba(255,255,235,0.6)", 10);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = H.alpha * (0.14 + skin.gloss * 0.2);
    ctx.drawImage(cheek, -L * 0.05 - 8, -Wd * 0.55 - 8, 16, 16);
    ctx.globalAlpha = H.alpha;
    ctx.globalCompositeOperation = "source-over";

    /* 冠饰 */
    if (skinName === "goldCrown") {
      /* 金冠：五枚向后倾的角鳞沿颅顶 */
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const px = L * (0.32 - t * 0.72);
        const py = 0;
        const spike = makeLeafPath(Wd * (0.5 + (1 - Math.abs(t - 0.4)) * 0.6));
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(px, side * Wd * (0.34 - Math.abs(t - 0.5) * 0.2));
          ctx.rotate(side * 0.6 - 1.2);
          const g = ctx.createLinearGradient(0, 0, 0, -Wd * 0.8);
          g.addColorStop(0, "#a8781c");
          g.addColorStop(0.6, "#f4c94a");
          g.addColorStop(1, "#fff3c4");
          ctx.fillStyle = g;
          ctx.fill(spike);
          ctx.restore();
        }
      }
      /* 冠顶微光轮 */
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = H.alpha * (0.12 + Math.abs(Math.sin(time * 1.3)) * 0.08);
      const halo = softDot("rgba(255,220,110,0.85)", 30);
      ctx.drawImage(halo, -30, -30, 60, 60);
      ctx.restore();
    } else if (skinName === "emerald") {
      /* 翡翠侧冠鳍 */
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(-L * 0.3, side * Wd * 0.7);
        ctx.rotate(side * 0.9 + Math.PI);
        const fin = makeLeafPath(Wd * 0.75);
        const g = ctx.createLinearGradient(0, 0, 0, -Wd * 0.75);
        g.addColorStop(0, "#0e4d33");
        g.addColorStop(1, "#7fe0a8");
        ctx.fillStyle = g;
        ctx.fill(fin);
        ctx.restore();
      }
    } else {
      /* 幼蛇：额顶两枚小奶斑 */
      ctx.fillStyle = "rgba(255,246,200,0.5)";
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(L * 0.06, side * Wd * 0.32, Wd * 0.06, 0, TAU);
        ctx.fill();
      }
    }

    /* 信子：tongueEveryMs 定时弹出，双颤 */
    const every = (this.params.tongueEveryMs || 2700) / 1000;
    const cyc = (time + 1.7) % every;
    const flickWindow = 0.55;
    let ext = 0;
    if (cyc > every - flickWindow) {
      const k = (cyc - (every - flickWindow)) / flickWindow;
      ext = Math.sin(k * Math.PI) * (0.6 + 0.4 * Math.abs(Math.sin(k * Math.PI * 3.2)));
    }
    if (collapse) ext = 0.75 + Math.sin(time * 2) * 0.1; /* 死亡：信子垂吐 */
    if (ext > 0.03) {
      const tl = L * (0.5 + ext * 0.9);
      const sway = Math.sin(time * 24) * 0.22 * ext;
      ctx.save();
      ctx.translate(L * 0.5, Wd * 0.05);
      ctx.strokeStyle = "#8f2f24";
      ctx.lineWidth = Math.max(1.2, Wd * 0.09);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(tl * 0.6, sway * tl, tl, sway * tl * 1.2);
      ctx.stroke();
      /* 分叉 */
      const fx = tl;
      const fy = sway * tl * 1.2;
      const ang = Math.atan2(sway, 1);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(fx * 0.86, fy * 0.86);
        ctx.quadraticCurveTo(fx + tl * 0.1, fy + side * tl * 0.12, fx + tl * 0.18, fy + side * tl * 0.2);
        ctx.stroke();
      }
      /* 湿润高光 */
      ctx.strokeStyle = "rgba(255,160,140,0.5)";
      ctx.lineWidth = Math.max(0.6, Wd * 0.035);
      ctx.beginPath();
      ctx.moveTo(1, -Wd * 0.02);
      ctx.quadraticCurveTo(tl * 0.6, sway * tl - Wd * 0.04, tl * 0.9, fy * 0.9);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
}

export default SerpentPainter;
