/**
 * SERPINA · art/procedural.js
 * ------------------------------------------------------------------
 * 程序化美术基座：确定性噪声、离屏预渲染缓存、材质精灵（土壤/鳞甲/光斑）
 * 以及食物 / 道具 / 障碍 / BOSS 的「无图兜底高画质绘制器」。
 * 任何素材缺失都不允许出现方块或空白 —— 这里保证兜底本身就是成品。
 *
 * 性能策略：
 *  - 所有静态/重绘内容进入 keyed offscreen cache（theme+size+seed）
 *  - 逐帧只 drawImage 这些缓存 + 轻量渐变，避免每帧 gradient 爆炸
 */

/* ------------------------------------------------------------------ */
/* 随机与噪声                                                          */
/* ------------------------------------------------------------------ */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 整数坐标哈希 → [0,1)，用于可平铺的 value noise */
export function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1442695041;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

/** 周期 value noise：在 (px×py) 的矩形格内无缝平铺 */
export function periodicNoise(x, y, px, py, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const x0 = ((xi % px) + px) % px;
  const x1 = ((xi + 1) % px + px) % px;
  const y0 = ((yi % py) + py) % py;
  const y1 = ((yi + 1) % py + py) % py;
  const u = smooth(xf);
  const v = smooth(yf);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** 倍频叠加周期噪声 */
export function fbm(x, y, px, py, seed, octaves) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  const oct = octaves || 4;
  for (let i = 0; i < oct; i++) {
    sum += amp * periodicNoise(x * f, y * f, px * f, py * f, seed + i * 101);
    f *= 2;
    amp *= 0.5;
  }
  return sum;
}

/* ------------------------------------------------------------------ */
/* 画布工具 + keyed 缓存                                                */
/* ------------------------------------------------------------------ */

export function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const x = c.getContext("2d");
  return { c, x };
}

const OFF_CACHE = new Map();
const OFF_LIMIT = 48;

/** keyed 离屏缓存：同 key 复用同一张画布 */
export function offscreen(key, w, h, painter) {
  let entry = OFF_CACHE.get(key);
  if (!entry) {
    const made = makeCanvas(w, h);
    painter(made.x, made.c.width, made.c.height);
    entry = { c: made.c, hits: 0 };
    OFF_CACHE.set(key, entry);
    if (OFF_CACHE.size > OFF_LIMIT) {
      /* 淘汰最久未用的，保持缓存体积可控 */
      let oldest = null;
      for (const [k, v] of OFF_CACHE) if (!oldest || v.hits < oldest[1]) oldest = [k, v.hits];
      if (oldest) OFF_CACHE.delete(oldest[0]);
    }
  }
  entry.hits++;
  return entry.c;
}

export function clearOffscreenCache(prefix) {
  if (!prefix) OFF_CACHE.clear();
  else for (const k of Array.from(OFF_CACHE.keys())) if (k.startsWith(prefix)) OFF_CACHE.delete(k);
}

/* ------------------------------------------------------------------ */
/* 颜色工具                                                            */
/* ------------------------------------------------------------------ */

export function shade(hex, k) {
  /* k>0 提亮，k<0 压暗 */
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  if (k >= 0) {
    r += (255 - r) * k;
    g += (255 - g) * k;
    b += (255 - b) * k;
  } else {
    r *= 1 + k;
    g *= 1 + k;
    b *= 1 + k;
  }
  return "rgb(" + (r | 0) + "," + (g | 0) + "," + (b | 0) + ")";
}

export function rgba(hex, a) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
}

function mixHex(h1, h2, t) {
  const p = (s) => {
    const n = parseInt(s.replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = p(h1);
  const b = p(h2);
  return "rgb(" + Math.round(a[0] + (b[0] - a[0]) * t) + "," + Math.round(a[1] + (b[1] - a[1]) * t) + "," + Math.round(a[2] + (b[2] - a[2]) * t) + ")";
}

/* ------------------------------------------------------------------ */
/* 材质精灵：软光点 / 渐晕 / 藤蔓光环 / 雕花箭头                        */
/* ------------------------------------------------------------------ */

export function softDot(color, r, core) {
  return offscreen("dot|" + color + "|" + Math.round(r) + "|" + (core || 0), r * 2 + 2, r * 2 + 2, (x, w) => {
    const c = w / 2;
    const g = x.createRadialGradient(c, c, Math.max(0.5, r * (core || 0.18)), c, c, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, w, w);
  });
}

export function vignetteSprite(w, h, edge, center) {
  return offscreen("vig|" + w + "x" + h + "|" + edge, w, h, (x, cw, ch) => {
    const g = x.createRadialGradient(cw / 2, ch * 0.46, Math.min(cw, ch) * 0.3, cw / 2, ch * 0.52, Math.max(cw, ch) * 0.74);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.72, center || "rgba(0,0,0,0.12)");
    g.addColorStop(1, edge);
    x.fillStyle = g;
    x.fillRect(0, 0, cw, ch);
  });
}

/** 藤蔓呼吸光环（tutorial/realtime cue）：环由小枝叶编成，非几何线框 */
export function vineRing(key, radius, leafColor, ringColor) {
  const size = radius * 2 + 26;
  return offscreen("vineRing|" + key + "|" + Math.round(radius), size, size, (x) => {
    const c = size / 2;
    x.translate(c, c);
    const rnd = mulberry32(1234 + radius);
    /* 底盘柔和光 */
    const glow = x.createRadialGradient(0, 0, radius * 0.55, 0, 0, radius * 1.25);
    glow.addColorStop(0, "rgba(0,0,0,0)");
    glow.addColorStop(0.72, rgba(ringColor, 0.14));
    glow.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = glow;
    x.fillRect(-c, -c, size, size);
    /* 编织藤蔓：两段错相的正弦环 */
    for (let layer = 0; layer < 2; layer++) {
      x.beginPath();
      const rr = radius + (layer ? 2.5 : -2.5);
      for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.06) {
        const wob = Math.sin(a * 7 + layer * 2.3) * 3.2;
        const px = Math.cos(a) * (rr + wob);
        const py = Math.sin(a) * (rr + wob);
        if (a === 0) x.moveTo(px, py);
        else x.lineTo(px, py);
      }
      x.closePath();
      x.strokeStyle = layer ? shade(ringColor, -0.25) : ringColor;
      x.lineWidth = layer ? 2.4 : 3;
      x.stroke();
    }
    /* 环上叶片 */
    const leaf = makeLeafPath(11 + radius * 0.05);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rnd() * 0.2;
      const rr = radius + Math.sin(a * 7) * 3;
      x.save();
      x.translate(Math.cos(a) * rr, Math.sin(a) * rr);
      x.rotate(a + (i % 2 ? 1.1 : -1.9));
      const lg = x.createLinearGradient(0, 0, 0, -13);
      lg.addColorStop(0, shade(leafColor, -0.35));
      lg.addColorStop(1, shade(leafColor, 0.12));
      x.fillStyle = lg;
      x.fill(leaf);
      x.restore();
    }
    /* 四角黄铜铆钉节点 */
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI * 2 * 0.25 + Math.PI / 4;
      const px = Math.cos(a) * radius;
      const py = Math.sin(a) * radius;
      const bg = x.createRadialGradient(px - 1, py - 1, 0.5, px, py, 4);
      bg.addColorStop(0, "#ffe9a8");
      bg.addColorStop(0.6, "#d4a509");
      bg.addColorStop(1, "#5c4405");
      x.fillStyle = bg;
      x.beginPath();
      x.arc(px, py, 4, 0, Math.PI * 2);
      x.fill();
    }
  });
}

/** 雕花指引箭头（预渲染朝向 +x），leaf/gold 双色 */
export function ornateArrow(key, length, gold, leaf) {
  const w = length + 34;
  const h = 46;
  return offscreen("arrow|" + key + "|" + length, w, h, (x) => {
    x.translate(4, h / 2);
    /* 尾羽：三片渐细的卷叶 */
    for (let i = 0; i < 3; i++) {
      x.save();
      x.translate(i * 7 - 2, 0);
      x.rotate((i % 2 ? 0.5 : -0.5) + Math.PI / 2);
      x.fillStyle = rgba(leaf, 0.85 - i * 0.18);
      x.fill(makeLeafPath(15 - i * 2));
      x.restore();
    }
    /* 箭身：黄铜锥体 + 高光棱线 */
    const shaftG = x.createLinearGradient(0, -6, 0, 6);
    shaftG.addColorStop(0, shade(gold, 0.35));
    shaftG.addColorStop(0.4, gold);
    shaftG.addColorStop(1, shade(gold, -0.45));
    x.fillStyle = shaftG;
    x.beginPath();
    x.moveTo(16, -4.5);
    x.quadraticCurveTo(length * 0.55, -6.2, length - 4, -2.5);
    x.lineTo(length - 4, 2.5);
    x.quadraticCurveTo(length * 0.55, 6.2, 16, 4.5);
    x.quadraticCurveTo(8, 0, 16, -4.5);
    x.closePath();
    x.fill();
    /* 箭头：三层 barb */
    const headG = x.createLinearGradient(length - 26, 0, length + 26, 0);
    headG.addColorStop(0, shade(gold, -0.2));
    headG.addColorStop(0.55, shade(gold, 0.4));
    headG.addColorStop(1, "#fff4cf");
    x.fillStyle = headG;
    x.beginPath();
    x.moveTo(length + 26, 0);
    x.quadraticCurveTo(length + 2, -2, length - 2, -16);
    x.quadraticCurveTo(length - 7, -3, length - 18, -11);
    x.quadraticCurveTo(length - 15, -2, length - 24, 0);
    x.quadraticCurveTo(length - 15, 2, length - 18, 11);
    x.quadraticCurveTo(length - 7, 3, length - 2, 16);
    x.quadraticCurveTo(length + 2, 2, length + 26, 0);
    x.closePath();
    x.fill();
    /* 叶脉浮雕暗边 */
    x.strokeStyle = "rgba(20,12,2,0.5)";
    x.lineWidth = 1.4;
    x.beginPath();
    x.moveTo(16, 0);
    x.lineTo(length + 18, 0);
    x.stroke();
    x.fillStyle = "rgba(255,250,230,0.55)";
    x.beginPath();
    x.moveTo(20, -2.4);
    x.quadraticCurveTo(length * 0.55, -3.8, length - 6, -1.4);
    x.lineTo(length - 6, -0.2);
    x.quadraticCurveTo(length * 0.55, -2.6, 20, -1.2);
    x.closePath();
    x.fill();
  });
}

/** 叶片 Path2D（尖端朝 -y，基部在原点） */
export function makeLeafPath(len) {
  const p = new Path2D();
  const wdt = len * 0.52;
  p.moveTo(0, 0);
  p.bezierCurveTo(-wdt, -len * 0.35, -wdt * 0.7, -len * 0.85, 0, -len);
  p.bezierCurveTo(wdt * 0.7, -len * 0.85, wdt, -len * 0.35, 0, 0);
  p.closePath();
  return p;
}

/* ------------------------------------------------------------------ */
/* 地面 / 苔藓 / 土壤 纹理                                             */
/* ------------------------------------------------------------------ */

/** 无缝苔藓泥土地面（tile 尺寸 = 舞台的一半，2×2 拼满无接缝） */
export function mossGroundTile(theme, w, h) {
  const S = Math.max(64, Math.round(w || 540));
  const T = Math.max(64, Math.round(h || 400));
  return offscreen("ground|" + theme.id + "|" + S + "x" + T, S, T, (x) => {
    const g = x.createLinearGradient(0, 0, 0, T);
    g.addColorStop(0, theme.soilTop);
    g.addColorStop(1, theme.soilBottom);
    x.fillStyle = g;
    x.fillRect(0, 0, S, T);
    /* 大尺度湿度斑块（矩形周期噪声，双轴无缝） */
    const img = x.getImageData(0, 0, S, T);
    const d = img.data;
    const fx = 4;
    const fy = 3;
    for (let py = 0; py < T; py += 2) {
      for (let px = 0; px < S; px += 2) {
        const n = fbm((px / S) * fx, (py / T) * fy, fx, fy, theme.seed, 4);
        const n2 = fbm((px / S) * fx * 3, (py / T) * fy * 3, fx * 3, fy * 3, theme.seed + 77, 3);
        const k = (n - 0.5) * 42 + (n2 - 0.5) * 18;
        const i = (py * S + px) * 4;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const j = ((py + dy) * S + px + dx) * 4;
            d[j] = Math.max(0, Math.min(255, d[j] + k * 0.52));
            d[j + 1] = Math.max(0, Math.min(255, d[j + 1] + k));
            d[j + 2] = Math.max(0, Math.min(255, d[j + 2] + k * 0.5));
          }
        }
      }
    }
    x.putImageData(img, 0, 0);
    /* 苔藓绒簇：软点 + 少量立芽（跨界绘制保证平铺连续） */
    const rnd = mulberry32(theme.seed ^ 0x5c5c);
    const moss = softDot(rgba(theme.mossLit, 0.16), 13);
    const wrapDraw = (draw, px, py, half) => {
      draw(px, py);
      if (px < half) draw(px + S, py);
      if (px > S - half) draw(px - S, py);
      if (py < half) draw(px, py + T);
      if (py > T - half) draw(px, py - T);
    };
    for (let i = 0; i < 340; i++) {
      const px = rnd() * S;
      const py = rnd() * T;
      const s = 9 + rnd() * 24;
      x.globalAlpha = 0.25 + rnd() * 0.4;
      wrapDraw((dx, dy) => x.drawImage(moss, dx - s / 2, dy - s / 2, s, s), px, py, s / 2);
    }
    x.globalAlpha = 1;
    /* 腐叶碎屑 */
    const leaf = makeLeafPath(9);
    for (let i = 0; i < 60; i++) {
      const px = rnd() * S;
      const py = rnd() * T;
      const tint = rnd();
      const fill = tint < 0.4 ? rgba(theme.litterA, 0.34) : rgba(theme.litterB, 0.3);
      wrapDraw((dx, dy) => {
        x.save();
        x.translate(dx, dy);
        x.rotate(tint * 13);
        x.fillStyle = fill;
        x.fill(leaf);
        x.restore();
      }, px, py, 10);
    }
    /* 细小石粒高光 */
    for (let i = 0; i < 90; i++) {
      const px = rnd() * S;
      const py = rnd() * T;
      const r = 0.8 + rnd() * 1.7;
      x.fillStyle = "rgba(220,230,200," + (0.05 + rnd() * 0.09).toFixed(3) + ")";
      x.beginPath();
      x.arc(px, py, r, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = "rgba(0,0,0,0.18)";
      x.beginPath();
      x.arc(px + r * 0.7, py + r * 0.5, r, 0, Math.PI * 2);
      x.fill();
    }
  });
}

/* ------------------------------------------------------------------ */
/* 蛇的鳞甲精灵（按皮肤配色烘焙）                                       */
/* ------------------------------------------------------------------ */

/**
 * 鳞片单元：盾形覆瓦，基部叠压、梢部收窄；带顶光与暗缘。
 * variant: 0 中央行（更亮更大），1 侧行（稍暗），2 腹侧（最小、最暗）
 */
export function scalePlate(skinKey, skin, variant, size) {
  const W = Math.ceil(size * 1.8) + 4;
  const H = Math.ceil(size * 1.5) + 4;
  return offscreen("plate|" + skinKey + "|" + variant + "|" + Math.round(size), W, H, (x) => {
    x.translate(W / 2, H * 0.58);
    const s = size;
    const top = variant === 0 ? shade(skin.plateHi, 0.08) : variant === 1 ? shade(skin.plateHi, -0.04) : shade(skin.plateHi, -0.12);
    const bot = variant === 0 ? shade(skin.plateLo, -0.04) : shade(skin.plateLo, variant === 1 ? -0.12 : -0.2);
    const g = x.createLinearGradient(0, -s, 0, s * 0.6);
    g.addColorStop(0, top);
    g.addColorStop(0.55, bot);
    g.addColorStop(1, shade(skin.plateLo, -0.4));
    x.fillStyle = g;
    x.beginPath();
    /* 盾形：上缘圆弧，两侧斜收，下缘微翘（覆瓦咬合观感） */
    x.moveTo(-s * 0.78, -s * 0.2);
    x.quadraticCurveTo(-s * 0.7, -s * 0.85, 0, -s * 0.9);
    x.quadraticCurveTo(s * 0.7, -s * 0.85, s * 0.78, -s * 0.2);
    x.quadraticCurveTo(s * 0.55, s * 0.42, 0, s * 0.5);
    x.quadraticCurveTo(-s * 0.55, s * 0.42, -s * 0.78, -s * 0.2);
    x.closePath();
    x.fill();
    /* 梢部镜面亮线 */
    x.strokeStyle = "rgba(255,255,240," + (0.1 + skin.gloss * 0.4).toFixed(3) + ")";
    x.lineWidth = Math.max(0.6, s * 0.12);
    x.beginPath();
    x.moveTo(-s * 0.5, -s * 0.52);
    x.quadraticCurveTo(0, -s * 0.78, s * 0.5, -s * 0.52);
    x.stroke();
    /* 下缘叠压暗线 */
    x.strokeStyle = "rgba(0,0,0,0.3)";
    x.lineWidth = Math.max(0.5, s * 0.1);
    x.beginPath();
    x.moveTo(-s * 0.55, s * 0.24);
    x.quadraticCurveTo(0, s * 0.5, s * 0.55, s * 0.24);
    x.stroke();
  });
}

/* ------------------------------------------------------------------ */
/* 兜底精灵绘制器：食物 / 道具 / 障碍 / BOSS / 毒池                     */
/* ------------------------------------------------------------------ */

function contactShadow(x, cx, cy, rw, rh, a) {
  const g = x.createRadialGradient(cx, cy, 1, cx, cy, rw);
  g.addColorStop(0, "rgba(0,0,0," + (a || 0.4) + ")");
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.save();
  x.translate(cx, cy);
  x.scale(1, rh / rw);
  x.translate(-cx, -cy);
  x.fillStyle = g;
  x.beginPath();
  x.arc(cx, cy, rw, 0, Math.PI * 2);
  x.fill();
  x.restore();
}

/** 圆润果体 + 次表面透光 + 蒂叶 + 高光 + 投影 */
function paintFruit(x, S) {
  const cx = S / 2;
  const r = S * 0.34;
  const cy = S * 0.56;
  contactShadow(x, cx, cy + r * 0.92, r * 1.15, r * 0.42, 0.45);
  /* 果身：三瓣曲线（微葫芦形） */
  x.beginPath();
  x.moveTo(cx, cy - r * 1.02);
  x.bezierCurveTo(cx + r * 0.72, cy - r * 1.02, cx + r * 1.06, cy - r * 0.3, cx + r * 0.92, cy + r * 0.3);
  x.bezierCurveTo(cx + r * 0.78, cy + r * 0.92, cx + r * 0.3, cy + r * 1.05, cx, cy + r * 1.0);
  x.bezierCurveTo(cx - r * 0.3, cy + r * 1.05, cx - r * 0.78, cy + r * 0.92, cx - r * 0.92, cy + r * 0.3);
  x.bezierCurveTo(cx - r * 1.06, cy - r * 0.3, cx - r * 0.72, cy - r * 1.02, cx, cy - r * 1.02);
  x.closePath();
  const body = x.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.15, cx, cy, r * 1.25);
  body.addColorStop(0, "#ffe9a0");
  body.addColorStop(0.35, "#f6b73c");
  body.addColorStop(0.7, "#c96f16");
  body.addColorStop(1, "#6e3a0d");
  x.fillStyle = body;
  x.fill();
  /* 次表面透光（边缘暖红） */
  x.save();
  x.clip();
  const sss = x.createRadialGradient(cx + r * 0.4, cy + r * 0.45, r * 0.1, cx + r * 0.4, cy + r * 0.45, r * 0.9);
  sss.addColorStop(0, "rgba(255,120,60,0.35)");
  sss.addColorStop(1, "rgba(255,80,40,0)");
  x.fillStyle = sss;
  x.fillRect(0, 0, S, S);
  /* 竖向果纹 */
  x.strokeStyle = "rgba(120,60,10,0.22)";
  x.lineWidth = Math.max(0.8, S * 0.012);
  for (let i = -2; i <= 2; i++) {
    x.beginPath();
    x.moveTo(cx + i * r * 0.32, cy - r * 0.92);
    x.quadraticCurveTo(cx + i * r * 0.44, cy, cx + i * r * 0.3, cy + r * 0.95);
    x.stroke();
  }
  x.restore();
  /* 高光 */
  const hl = x.createRadialGradient(cx - r * 0.42, cy - r * 0.5, 1, cx - r * 0.42, cy - r * 0.5, r * 0.55);
  hl.addColorStop(0, "rgba(255,255,240,0.85)");
  hl.addColorStop(0.5, "rgba(255,255,240,0.25)");
  hl.addColorStop(1, "rgba(255,255,240,0)");
  x.fillStyle = hl;
  x.beginPath();
  x.ellipse(cx - r * 0.4, cy - r * 0.48, r * 0.3, r * 0.42, -0.5, 0, Math.PI * 2);
  x.fill();
  /* 果蒂 */
  x.strokeStyle = "#4a3116";
  x.lineWidth = Math.max(1.4, S * 0.03);
  x.lineCap = "round";
  x.beginPath();
  x.moveTo(cx, cy - r * 0.98);
  x.quadraticCurveTo(cx + r * 0.05, cy - r * 1.28, cx - r * 0.14, cy - r * 1.36);
  x.stroke();
  /* 蒂叶：两片带叶脉 */
  const leaf = makeLeafPath(S * 0.2);
  x.save();
  x.translate(cx + r * 0.04, cy - r * 1.16);
  x.rotate(1.35);
  const lg = x.createLinearGradient(0, 0, 0, -S * 0.2);
  lg.addColorStop(0, "#2c5226");
  lg.addColorStop(1, "#7fb54a");
  x.fillStyle = lg;
  x.fill(leaf);
  x.strokeStyle = "rgba(10,30,8,0.5)";
  x.lineWidth = 1;
  x.beginPath();
  x.moveTo(0, -2);
  x.lineTo(0, -S * 0.19);
  x.stroke();
  x.restore();
  x.save();
  x.translate(cx - r * 0.1, cy - r * 1.18);
  x.rotate(-1.75);
  x.scale(0.78, 0.78);
  x.fillStyle = "#3f6d31";
  x.fill(leaf);
  x.restore();
  /* 露珠 */
  x.fillStyle = "rgba(230,255,240,0.5)";
  x.beginPath();
  x.arc(cx + r * 0.5, cy + r * 0.15, r * 0.09, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "rgba(255,255,255,0.85)";
  x.beginPath();
  x.arc(cx + r * 0.47, cy + r * 0.12, r * 0.03, 0, Math.PI * 2);
  x.fill();
}

/** 浆果簇：三四颗紫红小球 + 果霜 + 细梗 */
function paintBerries(x, S) {
  const cx = S / 2;
  const cy = S * 0.6;
  contactShadow(x, cx, cy + S * 0.26, S * 0.34, S * 0.12, 0.42);
  const rnd = mulberry32(99);
  const spots = [
    [-0.3, 0.12, 0.3],
    [0.26, 0.06, 0.27],
    [-0.04, 0.3, 0.24],
    [0.05, -0.06, 0.22],
    [-0.36, -0.14, 0.17]
  ];
  /* 梗 */
  x.strokeStyle = "#57401f";
  x.lineWidth = Math.max(1, S * 0.018);
  x.lineCap = "round";
  for (const [dx, dy] of spots) {
    x.beginPath();
    x.moveTo(cx + dx * S * 0.7, cy + dy * S * 0.7 - S * 0.06);
    x.quadraticCurveTo(cx, cy - S * 0.36, cx + S * 0.02, cy - S * 0.3);
    x.stroke();
  }
  const leaf = makeLeafPath(S * 0.16);
  x.save();
  x.translate(cx + S * 0.03, cy - S * 0.3);
  x.rotate(1.3);
  x.fillStyle = "#3e6b30";
  x.fill(leaf);
  x.restore();
  for (const [dx, dy, rr] of spots) {
    const px = cx + dx * S * 0.7;
    const py = cy + dy * S * 0.7;
    const r = rr * S * 0.36;
    const g = x.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.1, px, py, r);
    g.addColorStop(0, "#e0608a");
    g.addColorStop(0.45, "#a12352");
    g.addColorStop(0.8, "#5c0f31");
    g.addColorStop(1, "#30061a");
    x.fillStyle = g;
    x.beginPath();
    x.arc(px, py, r, 0, Math.PI * 2);
    x.fill();
    /* 果霜 */
    x.fillStyle = "rgba(255,235,245," + (0.1 + rnd() * 0.12).toFixed(3) + ")";
    x.beginPath();
    x.ellipse(px - r * 0.15, py - r * 0.2, r * 0.62, r * 0.5, -0.4, 0, Math.PI * 2);
    x.fill();
    /* 高光 */
    x.fillStyle = "rgba(255,255,255,0.75)";
    x.beginPath();
    x.ellipse(px - r * 0.34, py - r * 0.42, r * 0.16, r * 0.1, -0.6, 0, Math.PI * 2);
    x.fill();
  }
}

/** 金甲虫：甲壳分缝、鞘翅光泽、六足与触角 */
function paintBeetle(x, S) {
  const cx = S / 2;
  const cy = S * 0.56;
  contactShadow(x, cx, cy + S * 0.3, S * 0.32, S * 0.1, 0.45);
  /* 足 */
  x.strokeStyle = "#241608";
  x.lineWidth = Math.max(1.2, S * 0.022);
  x.lineCap = "round";
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) {
      x.beginPath();
      x.moveTo(cx + side * S * 0.16, cy - S * 0.1 + i * S * 0.14);
      x.quadraticCurveTo(cx + side * S * 0.3, cy - S * 0.12 + i * S * 0.15, cx + side * S * 0.36, cy - S * 0.02 + i * S * 0.16);
      x.stroke();
    }
  }
  /* 触角 */
  for (const side of [-1, 1]) {
    x.beginPath();
    x.moveTo(cx + side * S * 0.05, cy - S * 0.3);
    x.quadraticCurveTo(cx + side * S * 0.16, cy - S * 0.42, cx + side * S * 0.22, cy - S * 0.36);
    x.stroke();
  }
  /* 头部与前胸背板 */
  const head = x.createLinearGradient(0, cy - S * 0.34, 0, cy - S * 0.12);
  head.addColorStop(0, "#5a3a12");
  head.addColorStop(1, "#2c1a06");
  x.fillStyle = head;
  x.beginPath();
  x.ellipse(cx, cy - S * 0.24, S * 0.11, S * 0.09, 0, 0, Math.PI * 2);
  x.fill();
  x.beginPath();
  x.ellipse(cx, cy - S * 0.1, S * 0.17, S * 0.12, 0, 0, Math.PI * 2);
  x.fill();
  /* 鞘翅 */
  const wing = x.createLinearGradient(cx - S * 0.24, cy - S * 0.1, cx + S * 0.2, cy + S * 0.3);
  wing.addColorStop(0, "#ffdf8a");
  wing.addColorStop(0.35, "#d99a26");
  wing.addColorStop(0.7, "#9c6210");
  wing.addColorStop(1, "#4d2c05");
  x.fillStyle = wing;
  x.beginPath();
  x.moveTo(cx, cy - S * 0.06);
  x.bezierCurveTo(cx + S * 0.26, cy - S * 0.05, cx + S * 0.24, cy + S * 0.3, cx, cy + S * 0.34);
  x.bezierCurveTo(cx - S * 0.24, cy + S * 0.3, cx - S * 0.26, cy - S * 0.05, cx, cy - S * 0.06);
  x.closePath();
  x.fill();
  /* 分缝 + 刻点行 */
  x.strokeStyle = "rgba(30,16,2,0.7)";
  x.lineWidth = Math.max(1, S * 0.016);
  x.beginPath();
  x.moveTo(cx, cy - S * 0.05);
  x.lineTo(cx, cy + S * 0.33);
  x.stroke();
  x.strokeStyle = "rgba(60,32,4,0.35)";
  x.lineWidth = Math.max(0.6, S * 0.008);
  for (const side of [-1, 1]) {
    for (let i = 1; i <= 2; i++) {
      x.beginPath();
      x.moveTo(cx + side * i * S * 0.07, cy - S * 0.02);
      x.quadraticCurveTo(cx + side * i * S * 0.09, cy + S * 0.15, cx + side * i * S * 0.05, cy + S * 0.28);
      x.stroke();
    }
  }
  /* 金属镜面高光 */
  const spec = x.createLinearGradient(cx - S * 0.2, cy - S * 0.05, cx - S * 0.02, cy + S * 0.1);
  spec.addColorStop(0, "rgba(255,255,255,0)");
  spec.addColorStop(0.5, "rgba(255,250,210,0.55)");
  spec.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = spec;
  x.beginPath();
  x.ellipse(cx - S * 0.11, cy + S * 0.08, S * 0.1, S * 0.18, 0.5, 0, Math.PI * 2);
  x.fill();
  /* 眼睛 */
  x.fillStyle = "#0b0603";
  for (const side of [-1, 1]) {
    x.beginPath();
    x.arc(cx + side * S * 0.075, cy - S * 0.26, S * 0.018, 0, Math.PI * 2);
    x.fill();
  }
}

/** 毒莓：灰败肿胀、霉斑、蚊蝇绕飞 */
function paintBlight(x, S) {
  const cx = S / 2;
  const cy = S * 0.58;
  const r = S * 0.3;
  contactShadow(x, cx, cy + r * 0.95, r * 1.1, r * 0.4, 0.4);
  x.beginPath();
  x.moveTo(cx, cy - r * 1.05);
  x.bezierCurveTo(cx + r * 1.1, cy - r * 0.7, cx + r * 0.95, cy + r * 0.7, cx + r * 0.15, cy + r * 1.0);
  x.bezierCurveTo(cx - r * 0.7, cy + r * 0.95, cx - r * 1.12, cy - r * 0.3, cx, cy - r * 1.05);
  x.closePath();
  const g = x.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.12, cx, cy, r * 1.25);
  g.addColorStop(0, "#9a86a8");
  g.addColorStop(0.4, "#5d4062");
  g.addColorStop(0.8, "#33203a");
  g.addColorStop(1, "#190d1e");
  x.fillStyle = g;
  x.fill();
  /* 霉斑 */
  x.save();
  x.clip();
  const rnd = mulberry32(4242);
  for (let i = 0; i < 7; i++) {
    const px = cx + (rnd() - 0.5) * r * 1.6;
    const py = cy + (rnd() - 0.5) * r * 1.7;
    const rr = r * (0.14 + rnd() * 0.2);
    const fg = x.createRadialGradient(px, py, 1, px, py, rr);
    fg.addColorStop(0, "rgba(150,200,120,0.5)");
    fg.addColorStop(0.6, "rgba(110,160,90,0.28)");
    fg.addColorStop(1, "rgba(90,140,80,0)");
    x.fillStyle = fg;
    x.beginPath();
    x.arc(px, py, rr, 0, Math.PI * 2);
    x.fill();
  }
  /* 淤伤 */
  const br = x.createRadialGradient(cx + r * 0.3, cy + r * 0.3, 1, cx + r * 0.3, cy + r * 0.3, r * 0.7);
  br.addColorStop(0, "rgba(20,10,26,0.5)");
  br.addColorStop(1, "rgba(20,10,26,0)");
  x.fillStyle = br;
  x.fillRect(0, 0, S, S);
  x.restore();
  /* 枯萎果蒂 */
  x.strokeStyle = "#3c3018";
  x.lineWidth = Math.max(1.4, S * 0.028);
  x.lineCap = "round";
  x.beginPath();
  x.moveTo(cx, cy - r * 0.95);
  x.quadraticCurveTo(cx + r * 0.2, cy - r * 1.35, cx - r * 0.22, cy - r * 1.5);
  x.stroke();
  /* 绕飞蚊蝇 */
  x.fillStyle = "rgba(15,12,14,0.85)";
  for (let i = 0; i < 3; i++) {
    const a = i * 2.3;
    x.beginPath();
    x.ellipse(cx + Math.cos(a) * r * 1.3, cy - r * 1.2 + Math.sin(a) * r * 0.4, S * 0.014, S * 0.01, a, 0, Math.PI * 2);
    x.fill();
  }
  /* 病气微光 */
  const veil = x.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.5);
  veil.addColorStop(0, "rgba(140,200,110,0.1)");
  veil.addColorStop(1, "rgba(120,180,90,0)");
  x.fillStyle = veil;
  x.fillRect(0, 0, S, S);
}

/** 道具通用黄铜框 */
function powerupFrame(x, S, tint) {
  const cx = S / 2;
  const cy = S * 0.54;
  const r = S * 0.36;
  contactShadow(x, cx, cy + r * 0.98, r * 1.1, r * 0.4, 0.42);
  /* 背光 */
  const glow = x.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.5);
  glow.addColorStop(0, rgba(tint, 0.3));
  glow.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = glow;
  x.fillRect(0, 0, S, S);
  /* 框环 */
  const ring = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ring.addColorStop(0, "#ffe9a8");
  ring.addColorStop(0.45, "#c99a1e");
  ring.addColorStop(0.75, "#7a5608");
  ring.addColorStop(1, "#3f2d05");
  x.strokeStyle = ring;
  x.lineWidth = S * 0.07;
  x.beginPath();
  x.arc(cx, cy, r, 0, Math.PI * 2);
  x.stroke();
  /* 铆钉 */
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    x.fillStyle = "#f7d774";
    x.beginPath();
    x.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, S * 0.022, 0, Math.PI * 2);
    x.fill();
  }
  /* 内盘（暗色底） */
  const plate = x.createRadialGradient(cx - r * 0.2, cy - r * 0.25, 1, cx, cy, r);
  plate.addColorStop(0, "#20301f");
  plate.addColorStop(1, "#0a120a");
  x.fillStyle = plate;
  x.beginPath();
  x.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
  x.fill();
  return { cx, cy, r: r * 0.86 };
}

function paintHourglass(x, S) {
  const { cx, cy } = powerupFrame(x, S, "#9fd0ff");
  const w = S * 0.3;
  const h = S * 0.42;
  /* 玻璃体 */
  x.beginPath();
  x.moveTo(cx - w / 2, cy - h / 2);
  x.lineTo(cx + w / 2, cy - h / 2);
  x.lineTo(cx + S * 0.018, cy);
  x.lineTo(cx + w / 2, cy + h / 2);
  x.lineTo(cx - w / 2, cy + h / 2);
  x.lineTo(cx - S * 0.018, cy);
  x.closePath();
  const gl = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
  gl.addColorStop(0, "rgba(160,220,255,0.85)");
  gl.addColorStop(0.5, "rgba(230,250,255,0.95)");
  gl.addColorStop(1, "rgba(140,200,240,0.8)");
  x.fillStyle = gl;
  x.fill();
  /* 上下木托 */
  x.fillStyle = "#6b4a1e";
  x.fillRect(cx - w * 0.62, cy - h / 2 - S * 0.045, w * 1.24, S * 0.05);
  x.fillRect(cx - w * 0.62, cy + h / 2 - S * 0.005, w * 1.24, S * 0.05);
  /* 沙 */
  x.fillStyle = "#ffd76e";
  x.beginPath();
  x.moveTo(cx - w * 0.4, cy - h * 0.46);
  x.lineTo(cx + w * 0.4, cy - h * 0.46);
  x.lineTo(cx + S * 0.012, cy - h * 0.06);
  x.lineTo(cx - S * 0.012, cy - h * 0.06);
  x.closePath();
  x.fill();
  x.beginPath();
  x.moveTo(cx - w * 0.42, cy + h * 0.46);
  x.quadraticCurveTo(cx, cy + h * 0.1, cx + w * 0.42, cy + h * 0.46);
  x.closePath();
  x.fill();
  /* 流沙细线 */
  x.strokeStyle = "rgba(255,220,130,0.9)";
  x.lineWidth = Math.max(1, S * 0.012);
  x.beginPath();
  x.moveTo(cx, cy - h * 0.06);
  x.lineTo(cx, cy + h * 0.3);
  x.stroke();
  /* 玻璃反光 */
  x.fillStyle = "rgba(255,255,255,0.5)";
  x.fillRect(cx - w * 0.34, cy - h * 0.4, S * 0.016, h * 0.32);
}

function paintMagnet(x, S) {
  const { cx, cy } = powerupFrame(x, S, "#ff9d6e");
  /* 红色马蹄磁体：拱形在上、双腿朝下、腿端银极性帽 */
  const w = S * 0.155;
  const lw = S * 0.115;
  const leg = S * 0.16;
  const topY = cy - S * 0.06;
  x.lineCap = "butt";
  x.lineJoin = "round";
  const hoof = () => {
    x.beginPath();
    x.moveTo(cx - w, topY + leg);
    x.lineTo(cx - w, topY);
    x.arc(cx, topY, w, Math.PI, Math.PI * 2, false);
    x.lineTo(cx + w, topY + leg);
  };
  /* 暗色垫底（轮廓与投影感） */
  hoof();
  x.strokeStyle = "rgba(16,3,2,0.85)";
  x.lineWidth = lw + S * 0.024;
  x.stroke();
  /* 红漆主体：横向受光渐变 */
  const g = x.createLinearGradient(cx - w - lw / 2, 0, cx + w + lw / 2, 0);
  g.addColorStop(0, "#6c110d");
  g.addColorStop(0.3, "#b8261d");
  g.addColorStop(0.52, "#e0553f");
  g.addColorStop(0.75, "#a2201a");
  g.addColorStop(1, "#570c09");
  hoof();
  x.strokeStyle = g;
  x.lineWidth = lw;
  x.stroke();
  /* 外弧镜面高光 + 内弧暗槽 */
  x.strokeStyle = "rgba(255,186,160,0.5)";
  x.lineWidth = Math.max(1, S * 0.02);
  x.beginPath();
  x.arc(cx, topY, w + lw * 0.3, Math.PI * 1.1, Math.PI * 1.9);
  x.stroke();
  x.strokeStyle = "rgba(30,4,2,0.55)";
  x.lineWidth = Math.max(1, S * 0.016);
  x.beginPath();
  x.arc(cx, topY, w - lw * 0.32, Math.PI * 1.08, Math.PI * 1.92);
  x.stroke();
  /* 双腿银色极性帽 */
  const capH = leg * 0.42;
  for (const px of [cx - w, cx + w]) {
    const sg = x.createLinearGradient(px - lw / 2, 0, px + lw / 2, 0);
    sg.addColorStop(0, "#67707a");
    sg.addColorStop(0.38, "#e6edf2");
    sg.addColorStop(0.62, "#aab4bd");
    sg.addColorStop(1, "#474e56");
    x.fillStyle = sg;
    x.fillRect(px - lw / 2, topY + leg - capH, lw, capH);
    x.strokeStyle = "rgba(10,8,8,0.7)";
    x.lineWidth = Math.max(1, S * 0.01);
    x.beginPath();
    x.moveTo(px - lw / 2, topY + leg - capH);
    x.lineTo(px + lw / 2, topY + leg - capH);
    x.stroke();
    x.fillStyle = "rgba(8,10,12,0.5)";
    x.fillRect(px - lw / 2, topY + leg - S * 0.012, lw, S * 0.012);
  }
  /* 磁极间场线弧 */
  x.strokeStyle = "rgba(255,225,150,0.5)";
  x.lineWidth = Math.max(1, S * 0.013);
  for (let i = 0; i < 3; i++) {
    x.beginPath();
    x.arc(cx, topY + leg - S * 0.005, S * (0.05 + i * 0.028), Math.PI * 0.08, Math.PI * 0.92);
    x.stroke();
  }
}

function paintPhaseBreath(x, S) {
  const { cx, cy } = powerupFrame(x, S, "#a8ffe0");
  /* 三股渐细的风旋 */
  for (let i = 0; i < 3; i++) {
    const yy = cy - S * 0.16 + i * S * 0.16;
    const g = x.createLinearGradient(cx - S * 0.3, 0, cx + S * 0.3, 0);
    g.addColorStop(0, "rgba(150,255,220,0)");
    g.addColorStop(0.4, "rgba(170,255,228,0.9)");
    g.addColorStop(1, "rgba(120,230,200,0.1)");
    x.strokeStyle = g;
    x.lineWidth = Math.max(1.6, S * (0.062 - i * 0.012));
    x.lineCap = "round";
    x.beginPath();
    x.moveTo(cx - S * 0.28, yy);
    x.bezierCurveTo(cx - S * 0.05, yy - S * 0.14, cx + S * 0.18, yy + S * 0.14, cx + S * 0.3, yy - S * 0.02);
    x.stroke();
    /* 风端卷须 */
    x.beginPath();
    x.arc(cx + S * 0.28, yy + S * 0.03, S * 0.045, -0.5, Math.PI * 1.4);
    x.stroke();
  }
  /* 穿墙符号：断裂的砖线 */
  x.strokeStyle = "rgba(255,255,255,0.22)";
  x.setLineDash([S * 0.05, S * 0.045]);
  x.lineWidth = Math.max(1, S * 0.016);
  x.beginPath();
  x.moveTo(cx, cy - S * 0.3);
  x.lineTo(cx, cy + S * 0.3);
  x.stroke();
  x.setLineDash([]);
}

function paintGhost(x, S) {
  const { cx, cy } = powerupFrame(x, S, "#d8d4ff");
  const w = S * 0.24;
  const h = S * 0.3;
  const g = x.createLinearGradient(0, cy - h, 0, cy + h);
  g.addColorStop(0, "rgba(240,240,255,0.95)");
  g.addColorStop(0.7, "rgba(190,190,230,0.55)");
  g.addColorStop(1, "rgba(160,160,220,0.05)");
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(cx - w, cy + h * 0.9);
  x.quadraticCurveTo(cx - w * 1.05, cy - h * 0.4, cx, cy - h);
  x.quadraticCurveTo(cx + w * 1.05, cy - h * 0.4, cx + w, cy + h * 0.9);
  /* 飘摆下摆 */
  x.quadraticCurveTo(cx + w * 0.72, cy + h * 0.55, cx + w * 0.5, cy + h);
  x.quadraticCurveTo(cx + w * 0.25, cy + h * 0.6, cx, cy + h * 0.95);
  x.quadraticCurveTo(cx - w * 0.28, cy + h * 0.6, cx - w * 0.55, cy + h);
  x.quadraticCurveTo(cx - w * 0.8, cy + h * 0.55, cx - w, cy + h * 0.9);
  x.closePath();
  x.fill();
  /* 脸 */
  x.fillStyle = "rgba(30,28,60,0.85)";
  for (const side of [-1, 1]) {
    x.beginPath();
    x.ellipse(cx + side * w * 0.36, cy - h * 0.35, S * 0.026, S * 0.04, 0, 0, Math.PI * 2);
    x.fill();
  }
  x.beginPath();
  x.ellipse(cx, cy - h * 0.05, S * 0.028, S * 0.034, 0, 0, Math.PI * 2);
  x.fill();
}

/** 苔石：不规则岩面 + 顶苔 + 裂纹 + 接触影 */
function paintStone(x, S, seed) {
  const cx = S / 2;
  const cy = S * 0.56;
  const r = S * 0.36;
  contactShadow(x, cx, cy + r * 0.82, r * 1.1, r * 0.4, 0.5);
  const rnd = mulberry32(seed || 7);
  /* 轮廓：8 顶点不规则多边形（贝塞尔圆滑） */
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const rr = r * (0.78 + rnd() * 0.36);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.86]);
  }
  x.beginPath();
  x.moveTo((pts[0][0] + pts[7][0]) / 2, (pts[0][1] + pts[7][1]) / 2);
  for (let i = 0; i < 8; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % 8];
    x.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  x.closePath();
  const body = x.createLinearGradient(cx - r * 0.5, cy - r, cx + r * 0.4, cy + r);
  body.addColorStop(0, "#9aa39a");
  body.addColorStop(0.35, "#6d7669");
  body.addColorStop(0.8, "#454b3d");
  body.addColorStop(1, "#262a1f");
  x.fillStyle = body;
  x.fill();
  /* 岩面明暗块 */
  x.save();
  x.clip();
  for (let i = 0; i < 5; i++) {
    x.fillStyle = "rgba(" + (rnd() > 0.5 ? "230,235,215," : "10,12,8,") + (0.05 + rnd() * 0.08).toFixed(3) + ")";
    x.beginPath();
    x.ellipse(cx + (rnd() - 0.5) * r * 1.4, cy + (rnd() - 0.5) * r * 1.2, r * (0.2 + rnd() * 0.4), r * (0.15 + rnd() * 0.3), rnd() * 3, 0, Math.PI * 2);
    x.fill();
  }
  /* 裂纹 */
  x.strokeStyle = "rgba(12,14,8,0.5)";
  x.lineWidth = Math.max(0.8, S * 0.01);
  for (let i = 0; i < 2; i++) {
    x.beginPath();
    let px = cx + (rnd() - 0.5) * r;
    let py = cy - r * 0.7;
    x.moveTo(px, py);
    for (let k = 0; k < 4; k++) {
      px += (rnd() - 0.5) * r * 0.5;
      py += r * 0.35;
      x.lineTo(px, py);
    }
    x.stroke();
  }
  /* 顶苔 */
  const moss = softDot(rgba("#4f8c46", 0.5), 10);
  for (let i = 0; i < 26; i++) {
    const px = cx + (rnd() - 0.5) * r * 1.5;
    const py = cy - r * (0.55 + rnd() * 0.5);
    const s = 8 + rnd() * 14;
    x.globalAlpha = 0.5 + rnd() * 0.4;
    x.drawImage(moss, px - s / 2, py - s / 2, s, s);
  }
  x.globalAlpha = 1;
  /* 苔上微亮芽 */
  x.strokeStyle = "rgba(150,210,110,0.5)";
  x.lineWidth = 1;
  for (let i = 0; i < 8; i++) {
    const px = cx + (rnd() - 0.5) * r * 1.3;
    const py = cy - r * (0.6 + rnd() * 0.4);
    x.beginPath();
    x.moveTo(px, py);
    x.quadraticCurveTo(px + 1, py - 4, px + 2 + rnd() * 3, py - 6);
    x.stroke();
  }
  x.restore();
  /* 顶缘受光 */
  x.strokeStyle = "rgba(220,230,200,0.3)";
  x.lineWidth = Math.max(1, S * 0.012);
  x.beginPath();
  x.arc(cx, cy, r * 0.86, Math.PI * 1.15, Math.PI * 1.75);
  x.stroke();
}

/** 倒木：树皮波纹 + 年轮断面 + 苔带 */
function paintLog(x, S) {
  const cx = S / 2;
  const cy = S * 0.55;
  const w = S * 0.4;
  const h = S * 0.34;
  contactShadow(x, cx, cy + h + S * 0.02, w * 1.1, h * 0.35, 0.5);
  /* 主体（横向圆柱） */
  x.beginPath();
  x.moveTo(cx - w, cy - h);
  x.lineTo(cx + w * 0.8, cy - h);
  x.quadraticCurveTo(cx + w, cy - h, cx + w, cy);
  x.quadraticCurveTo(cx + w, cy + h, cx + w * 0.8, cy + h);
  x.lineTo(cx - w * 0.8, cy + h);
  x.quadraticCurveTo(cx - w, cy + h, cx - w, cy);
  x.quadraticCurveTo(cx - w, cy - h, cx - w * 0.8, cy - h);
  x.closePath();
  const g = x.createLinearGradient(0, cy - h, 0, cy + h);
  g.addColorStop(0, "#6d4d2a");
  g.addColorStop(0.3, "#4c3319");
  g.addColorStop(0.75, "#2e1e0d");
  g.addColorStop(1, "#171007");
  x.fillStyle = g;
  x.fill();
  /* 树皮纹（沿长度的波浪细纹） */
  x.save();
  x.clip();
  const rnd = mulberry32(31);
  x.strokeStyle = "rgba(18,12,5,0.5)";
  for (let i = 0; i < 9; i++) {
    x.lineWidth = 0.8 + rnd() * 1.6;
    x.beginPath();
    const yy = cy - h + (i / 9) * h * 2 + rnd() * 4;
    x.moveTo(cx - w, yy);
    x.bezierCurveTo(cx - w * 0.3, yy + (rnd() - 0.5) * 8, cx + w * 0.3, yy + (rnd() - 0.5) * 8, cx + w, yy + (rnd() - 0.5) * 5);
    x.stroke();
  }
  /* 苔带（顶面） */
  const moss = softDot(rgba("#57924b", 0.6), 8);
  for (let i = 0; i < 30; i++) {
    const px = cx - w + rnd() * w * 2;
    const py = cy - h * (0.3 + rnd() * 0.8);
    x.globalAlpha = 0.3 + rnd() * 0.55;
    x.drawImage(moss, px - 6, py - 6, 12, 12);
  }
  x.globalAlpha = 1;
  x.restore();
  /* 左断面年轮 */
  const rx = cx - w + S * 0.02;
  x.fillStyle = "#8a6a3a";
  x.beginPath();
  x.ellipse(rx, cy, S * 0.055, h, 0, 0, Math.PI * 2);
  x.fill();
  x.strokeStyle = "rgba(70,48,20,0.8)";
  x.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    x.beginPath();
    x.ellipse(rx, cy, S * 0.055 * (i / 4), h * (i / 4), 0, 0, Math.PI * 2);
    x.stroke();
  }
  /* 断枝桩 */
  x.fillStyle = "#3a2812";
  x.beginPath();
  x.ellipse(cx + w * 0.35, cy - h * 0.9, S * 0.03, S * 0.022, 0.5, 0, Math.PI * 2);
  x.fill();
}

/** 根须结：从土里拱起的缠结根系 */
function paintRoots(x, S) {
  const cx = S / 2;
  const cy = S * 0.6;
  contactShadow(x, cx, cy + S * 0.22, S * 0.3, S * 0.1, 0.45);
  const rnd = mulberry32(555);
  x.lineCap = "round";
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI + (i / 4) * Math.PI;
    const len = S * (0.2 + rnd() * 0.14);
    const g = x.createLinearGradient(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len * 0.7);
    g.addColorStop(0, "#4a3418");
    g.addColorStop(1, "#1d1408");
    x.strokeStyle = g;
    x.lineWidth = S * (0.06 - i * 0.006);
    x.beginPath();
    x.moveTo(cx + (rnd() - 0.5) * S * 0.1, cy + S * 0.1);
    x.quadraticCurveTo(cx + Math.cos(a) * len * 0.5, cy + Math.sin(a) * len * 0.8 - S * 0.12, cx + Math.cos(a) * len, cy + Math.sin(a) * len * 0.55 + S * 0.06);
    x.stroke();
    /* 根须高光 */
    x.strokeStyle = "rgba(200,180,140,0.14)";
    x.lineWidth = S * 0.012;
    x.stroke();
  }
  /* 中央根瘤 */
  const n = x.createRadialGradient(cx - 3, cy - 6, 2, cx, cy, S * 0.14);
  n.addColorStop(0, "#5e4520");
  n.addColorStop(1, "#241706");
  x.fillStyle = n;
  x.beginPath();
  x.ellipse(cx, cy - S * 0.02, S * 0.12, S * 0.09, 0.2, 0, Math.PI * 2);
  x.fill();
}

/** 腐化巨蜥（BOSS 兜底）：俯视分层造型，cached */
function paintBossLizard(x, W, H, hueTint) {
  const cx = W / 2;
  const cy = H * 0.46;
  const rnd = mulberry32(2026);
  const u = Math.min(W, H) / 100; /* 尺度单位 */
  const body = "#3c4a2e";
  const bodyDark = "#1a2113";
  const armor = hueTint === "blood" ? "#5a3020" : "#4c3d24";
  contactShadow(x, cx, cy + 34 * u, 46 * u, 14 * u, 0.5);

  /* 尾（后段，向下弯出画面中心） */
  x.strokeStyle = bodyDark;
  x.lineCap = "round";
  for (let pass = 0; pass < 2; pass++) {
    x.lineWidth = (16 - pass * 9) * u;
    x.strokeStyle = pass ? body : bodyDark;
    x.beginPath();
    x.moveTo(cx + 18 * u, cy + 16 * u);
    x.bezierCurveTo(cx + 34 * u, cy + 34 * u, cx - 6 * u, cy + 46 * u, cx - 30 * u, cy + 40 * u);
    x.stroke();
  }
  /* 尾棘 */
  x.fillStyle = armor;
  for (let i = 0; i < 5; i++) {
    const t = i / 5;
    const tx = cx + (18 - 46 * t) * u;
    const ty = cy + (16 + 26 * t + 8 * Math.sin(t * 3)) * u;
    x.beginPath();
    x.moveTo(tx, ty - 6 * u);
    x.lineTo(tx + 4 * u, ty - 13 * u - i * 0.6 * u);
    x.lineTo(tx + 7 * u, ty - 4 * u);
    x.closePath();
    x.fill();
  }
  /* 后腿 */
  for (const side of [-1, 1]) {
    x.strokeStyle = bodyDark;
    x.lineWidth = 9 * u;
    x.beginPath();
    x.moveTo(cx + side * 14 * u, cy + 20 * u);
    x.quadraticCurveTo(cx + side * 30 * u, cy + 26 * u, cx + side * 34 * u, cy + 36 * u);
    x.stroke();
    x.lineWidth = 3.4 * u;
    x.lineCap = "round";
    x.strokeStyle = "#20261a";
    for (let k = 0; k < 3; k++) {
      x.beginPath();
      x.moveTo(cx + side * 34 * u, cy + 36 * u);
      x.lineTo(cx + side * (30 + k * 4) * u, cy + 42 * u);
      x.stroke();
    }
  }
  /* 躯干：宽肩细腰 */
  x.beginPath();
  x.moveTo(cx - 24 * u, cy - 6 * u);
  x.bezierCurveTo(cx - 28 * u, cy + 10 * u, cx - 16 * u, cy + 22 * u, cx, cy + 22 * u);
  x.bezierCurveTo(cx + 16 * u, cy + 22 * u, cx + 28 * u, cy + 10 * u, cx + 24 * u, cy - 6 * u);
  x.bezierCurveTo(cx + 18 * u, cy - 18 * u, cx - 18 * u, cy - 18 * u, cx - 24 * u, cy - 6 * u);
  x.closePath();
  const bg = x.createLinearGradient(0, cy - 18 * u, 0, cy + 22 * u);
  bg.addColorStop(0, shade(body, 0.22));
  bg.addColorStop(0.4, body);
  bg.addColorStop(1, bodyDark);
  x.fillStyle = bg;
  x.fill();
  /* 背甲：三列盾状鳞板 */
  x.save();
  x.clip();
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4; i++) {
      const px = cx + (row - 1) * 12 * u + (rnd() - 0.5) * 3 * u;
      const py = cy - 12 * u + i * 10 * u;
      const g = x.createLinearGradient(0, py - 6 * u, 0, py + 5 * u);
      g.addColorStop(0, shade(armor, 0.4));
      g.addColorStop(0.55, armor);
      g.addColorStop(1, "rgba(0,0,0,0.55)");
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(px - 6 * u, py);
      x.quadraticCurveTo(px - 5 * u, py - 6 * u, px, py - 6.5 * u);
      x.quadraticCurveTo(px + 5 * u, py - 6 * u, px + 6 * u, py);
      x.quadraticCurveTo(px, py + 4 * u, px - 6 * u, py);
      x.closePath();
      x.fill();
    }
  }
  /* 皮面颗粒 */
  for (let i = 0; i < 140; i++) {
    x.fillStyle = "rgba(0,0,0," + (0.05 + rnd() * 0.1).toFixed(3) + ")";
    x.beginPath();
    x.arc(cx + (rnd() - 0.5) * 48 * u, cy + (rnd() - 0.5) * 40 * u, rnd() * 1.6 * u, 0, Math.PI * 2);
    x.fill();
  }
  x.restore();
  /* 前臂 */
  for (const side of [-1, 1]) {
    x.strokeStyle = body;
    x.lineWidth = 8 * u;
    x.beginPath();
    x.moveTo(cx + side * 20 * u, cy - 6 * u);
    x.quadraticCurveTo(cx + side * 32 * u, cy - 12 * u, cx + side * 36 * u, cy - 4 * u);
    x.stroke();
    x.strokeStyle = "#20261a";
    x.lineWidth = 3 * u;
    for (let k = 0; k < 3; k++) {
      x.beginPath();
      x.moveTo(cx + side * 36 * u, cy - 4 * u);
      x.lineTo(cx + side * (40 + k * 2.4) * u, cy + (1 + k * 2.2) * u);
      x.stroke();
    }
  }
  /* 头骨：宽额 + 下颚 */
  x.beginPath();
  x.moveTo(cx, cy - 8 * u);
  x.bezierCurveTo(cx - 20 * u, cy - 12 * u, cx - 22 * u, cy - 30 * u, cx - 10 * u, cy - 36 * u);
  x.bezierCurveTo(cx - 4 * u, cy - 39 * u, cx + 4 * u, cy - 39 * u, cx + 10 * u, cy - 36 * u);
  x.bezierCurveTo(cx + 22 * u, cy - 30 * u, cx + 20 * u, cy - 12 * u, cx, cy - 8 * u);
  x.closePath();
  const hg = x.createLinearGradient(0, cy - 38 * u, 0, cy - 8 * u);
  hg.addColorStop(0, shade(body, 0.32));
  hg.addColorStop(0.6, body);
  hg.addColorStop(1, bodyDark);
  x.fillStyle = hg;
  x.fill();
  /* 吻部鳞纹与缝线 */
  x.strokeStyle = "rgba(10,14,6,0.55)";
  x.lineWidth = 1.4 * u;
  x.beginPath();
  x.moveTo(cx, cy - 38 * u);
  x.lineTo(cx, cy - 12 * u);
  x.stroke();
  /* 眉角（角质感） */
  for (const side of [-1, 1]) {
    x.fillStyle = armor;
    x.beginPath();
    x.moveTo(cx + side * 13 * u, cy - 30 * u);
    x.quadraticCurveTo(cx + side * 22 * u, cy - 36 * u, cx + side * 26 * u, cy - 44 * u);
    x.quadraticCurveTo(cx + side * 18 * u, cy - 36 * u, cx + side * 10 * u, cy - 32 * u);
    x.closePath();
    x.fill();
    x.strokeStyle = "rgba(255,240,200,0.25)";
    x.lineWidth = 1.2 * u;
    x.stroke();
  }
  /* 眼：竖瞳 + 琥珀光 */
  for (const side of [-1, 1]) {
    const ex = cx + side * 9 * u;
    const ey = cy - 26 * u;
    const gl = x.createRadialGradient(ex, ey, 1, ex, ey, 7 * u);
    gl.addColorStop(0, "rgba(255,220,90,0.9)");
    gl.addColorStop(0.55, "rgba(200,120,20,0.55)");
    gl.addColorStop(1, "rgba(120,60,0,0)");
    x.fillStyle = gl;
    x.beginPath();
    x.arc(ex, ey, 7 * u, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#f6c14b";
    x.beginPath();
    x.ellipse(ex, ey, 3.6 * u, 2.8 * u, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#120a02";
    x.beginPath();
    x.ellipse(ex, ey, 1 * u, 2.6 * u, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "rgba(255,255,240,0.9)";
    x.beginPath();
    x.arc(ex - u, ey - u, 0.8 * u, 0, Math.PI * 2);
    x.fill();
  }
  /* 毒腺发光（颈后瘤） */
  for (const side of [-1, 1]) {
    const gx = cx + side * 16 * u;
    const gy = cy - 12 * u;
    const vg = x.createRadialGradient(gx, gy, 1, gx, gy, 8 * u);
    vg.addColorStop(0, "rgba(150,255,120,0.8)");
    vg.addColorStop(0.5, "rgba(90,200,80,0.35)");
    vg.addColorStop(1, "rgba(60,160,60,0)");
    x.fillStyle = vg;
    x.beginPath();
    x.arc(gx, gy, 8 * u, 0, Math.PI * 2);
    x.fill();
  }
  /* 体侧轮廓光（顶光自上方） */
  x.strokeStyle = "rgba(220,240,200,0.16)";
  x.lineWidth = 2 * u;
  x.beginPath();
  x.moveTo(cx - 24 * u, cy - 4 * u);
  x.quadraticCurveTo(cx - 18 * u, cy - 16 * u, cx - 8 * u, cy - 18 * u);
  x.stroke();
}

/** 毒池：病气的黏液洼 */
function paintPoisonPool(x, S, seed) {
  const cx = S / 2;
  const cy = S * 0.55;
  const rnd = mulberry32(seed || 12);
  const pts = [];
  const R = S * 0.38;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const rr = R * (0.72 + rnd() * 0.32);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.7]);
  }
  x.beginPath();
  x.moveTo((pts[0][0] + pts[9][0]) / 2, (pts[0][1] + pts[9][1]) / 2);
  for (let i = 0; i < 10; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % 10];
    x.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  x.closePath();
  const g = x.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
  g.addColorStop(0, "rgba(140,230,110,0.55)");
  g.addColorStop(0.6, "rgba(70,150,70,0.42)");
  g.addColorStop(1, "rgba(30,80,40,0.24)");
  x.fillStyle = g;
  x.fill();
  x.save();
  x.clip();
  /* 浮沫圈 */
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = R * (0.3 + rnd() * 0.62);
    const bx = cx + Math.cos(a) * rr;
    const by = cy + Math.sin(a) * rr * 0.7;
    const br = S * (0.015 + rnd() * 0.03);
    x.fillStyle = "rgba(180,240,150," + (0.15 + rnd() * 0.25).toFixed(3) + ")";
    x.beginPath();
    x.arc(bx, by, br, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = "rgba(220,255,190,0.35)";
    x.lineWidth = 1;
    x.stroke();
  }
  x.restore();
  /* 边缘黏膜 */
  x.strokeStyle = "rgba(40,90,40,0.5)";
  x.lineWidth = 2;
  x.stroke();
}

/* ------------------------------------------------------------------ */
/* 对外精灵接口（renderer 以 key 拿兜底画布）                           */
/* ------------------------------------------------------------------ */

/**
 * 通用：按 artKey 取兜底精灵（缓存）。size 为逻辑像素。
 * kind/art 字符串包含的关键词决定画什么。
 */
export function fallbackSprite(kind, artKey, size, seedOrTint) {
  const S = Math.max(24, Math.round(size));
  const k = String(kind || "").toLowerCase();
  const a = String(artKey || "").toLowerCase();
  const isFruit = /fruit|fig|amber/.test(k) || /fruit|fig/.test(a);
  const isBerry = /berry/.test(k) && !blight(k, a);
  const isBeetle = /beetle|gold/.test(k) || /beetle/.test(a);
  const isBlight = blight(k, a);
  if (isBlight) return offscreen("fb|blight|" + S, S, S, (x) => paintBlight(x, S));
  if (isBeetle) return offscreen("fb|beetle|" + S, S, S, (x) => paintBeetle(x, S));
  if (isBerry) return offscreen("fb|berry|" + S, S, S, (x) => paintBerries(x, S));
  if (isFruit || (!k && !a)) return offscreen("fb|fruit|" + S, S, S, (x) => paintFruit(x, S));
  return offscreen("fb|fruit|" + S, S, S, (x) => paintFruit(x, S));
}

function blight(k, a) {
  return /blight|rot|toxic/.test(k) || /blight|rot/.test(a);
}

export function powerupSprite(effect, size) {
  const S = Math.max(30, Math.round(size));
  const fn = effect === "slow" ? paintHourglass
    : effect === "magnet" ? paintMagnet
    : effect === "phase" ? paintPhaseBreath
    : effect === "ghost" ? paintGhost
    : paintPhaseBreath;
  return offscreen("fb|pu|" + (effect || "phase") + "|" + S, S, S, (x) => fn(x, S));
}

export function obstacleSprite(artKey, size) {
  const S = Math.max(30, Math.round(size));
  const a = String(artKey || "").toLowerCase();
  if (/log|wood|branch|fallen/.test(a)) return offscreen("fb|log|" + S, S, S, (x) => paintLog(x, S));
  if (/root|tangle|vine/.test(a)) return offscreen("fb|root|" + S, S, S, (x) => paintRoots(x, S));
  return offscreen("fb|stone|" + S + "|" + a, S, S, (x) => paintStone(x, S, hashStr(a) | 0));
}

export function bossSprite(w, h, tint) {
  const W = Math.max(60, Math.round(w));
  const H = Math.max(60, Math.round(h));
  return offscreen("fb|boss|" + W + "x" + H + "|" + (tint || "mire"), W, H, (x) => paintBossLizard(x, W, H, tint));
}

export function poisonSprite(size, seed) {
  const S = Math.max(40, Math.round(size));
  return offscreen("fb|poison|" + S + "|" + seed, S, S, (x) => paintPoisonPool(x, S, seed));
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* FX 精灵                                                             */
/* ------------------------------------------------------------------ */

export function juiceSprite(color, r) {
  const S = Math.ceil(r * 2) + 4;
  return offscreen("fx|juice|" + color + "|" + Math.round(r), S, S, (x) => {
    x.translate(S / 2, S / 2);
    const g = x.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
    g.addColorStop(0, "rgba(255,255,240,0.95)");
    g.addColorStop(0.35, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g;
    x.beginPath();
    x.arc(0, 0, r, 0, Math.PI * 2);
    x.fill();
  });
}

export function shardSprite(color, len) {
  const S = Math.ceil(len * 1.6);
  return offscreen("fx|shard|" + color + "|" + Math.round(len), S, S, (x) => {
    x.translate(S / 2, S / 2);
    const w = len * 0.42;
    const g = x.createLinearGradient(-len / 2, 0, len / 2, 0);
    g.addColorStop(0, shade(color, -0.4));
    g.addColorStop(0.45, color);
    g.addColorStop(1, shade(color, 0.3));
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(-len * 0.4, 0);
    x.lineTo(-w * 0.4, -w);
    x.lineTo(len * 0.42, -w * 0.25);
    x.lineTo(w * 0.3, w * 0.9);
    x.closePath();
    x.fill();
    x.fillStyle = "rgba(255,255,250,0.35)";
    x.beginPath();
    x.moveTo(-len * 0.3, -w * 0.2);
    x.lineTo(len * 0.36, -w * 0.2);
    x.lineTo(w * 0.2, -w * 0.6);
    x.closePath();
    x.fill();
  });
}

export function stainSprite(color, r) {
  const S = Math.ceil(r * 2) + 4;
  return offscreen("fx|stain|" + color + "|" + Math.round(r), S, S, (x) => {
    x.translate(S / 2, S / 2);
    const rnd = mulberry32(Math.round(r * 7) ^ hashStr(color));
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2;
      const d = rnd() * r * 0.6;
      const rr = r * (0.2 + rnd() * 0.4);
      x.fillStyle = rgba(color, 0.1 + rnd() * 0.14);
      x.beginPath();
      x.ellipse(Math.cos(a) * d, Math.sin(a) * d * 0.7, rr, rr * 0.7, a, 0, Math.PI * 2);
      x.fill();
    }
  });
}

export function dustPuff(r) {
  const S = Math.ceil(r * 2) + 4;
  return offscreen("fx|dust|" + Math.round(r), S, S, (x) => {
    x.translate(S / 2, S / 2);
    const rnd = mulberry32(Math.round(r * 13));
    for (let i = 0; i < 9; i++) {
      const a = rnd() * Math.PI * 2;
      const d = rnd() * r * 0.5;
      const rr = r * (0.25 + rnd() * 0.45);
      x.fillStyle = "rgba(180,160,120," + (0.05 + rnd() * 0.08).toFixed(3) + ")";
      x.beginPath();
      x.arc(Math.cos(a) * d, Math.sin(a) * d, rr, 0, Math.PI * 2);
      x.fill();
    }
  });
}

/** 光束片：上宽下窄的斜光刃（black底透明边） */
export function shaftSprite(w, h, color) {
  return offscreen("bg|shaft|" + w + "x" + h + "|" + color, w, h, (x) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgba(color, 0.3));
    g.addColorStop(0.55, rgba(color, 0.1));
    g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(w * 0.3, 0);
    x.lineTo(w * 0.7, 0);
    x.lineTo(w * 0.94, h);
    x.lineTo(w * 0.06, h);
    x.closePath();
    x.fill();
  });
}

export { mixHex };
