/**
 * SERPINA · art/assets.js
 * ------------------------------------------------------------------
 * 素材装载器：spriteKeys()/sceneKeys() 从 config 的 SPRITES 取值
 * （serpent/food/powerup/obstacle/boss/scene 六组）。
 * get/has/heightFor/load 签名与供体一致；缺图不崩 —— renderer 会
 * 自动退化为 procedural.js 的程序化高画质兜底。
 *
 * config 由 engine agent 并行产出：这里用 namespace import +
 * 全字段防御式读取，任何导出缺失都回退到安全默认值。
 */

import * as CFG from "../../config/game.config.js";

const SPRITE_BASE = "assets/images/sprites/";
const IMAGE_BASE = "assets/images/";

/* 当 config 尚未成型的兜底键名（与 SPRITES 约定的文件名一致，无扩展名） */
const FALLBACK_SPRITES = {
  serpent: ["serpent-juvenile", "serpent-emerald", "serpent-gold-crown"],
  food: ["food-fruit", "food-berry", "food-beetle", "food-blight"],
  powerup: ["powerup-slow", "powerup-magnet", "powerup-phase", "powerup-ghost"],
  obstacle: ["obstacle-stone", "obstacle-log", "obstacle-roots"],
  boss: ["boss-mire-tyrant"],
  scene: []
};

const FALLBACK_SCENES = {
  /* 满幅场景底（可选 garnish）；renderer 程序化图层不依赖它们 */
  images: { keyart: "keyart.jpg", thumbnail: "thumbnail.png", logo: "logo.png" },
  themes: {
    greenhouse: "scene-greenhouse.jpg",
    twilight: "scene-twilight.jpg",
    night: "scene-night.jpg",
    boss: "scene-boss.jpg"
  }
};

export function spritesTable() {
  const src = CFG.SPRITES || {};
  const out = {};
  for (const key of Object.keys(FALLBACK_SPRITES)) {
    const v = Array.isArray(src[key]) ? src[key] : null;
    out[key] = v ? v.filter((s) => typeof s === "string") : FALLBACK_SPRITES[key].slice();
  }
  /* config 里多出来的未知分组也一并保留 */
  for (const key of Object.keys(src)) {
    if (!out[key] && Array.isArray(src[key])) out[key] = src[key].filter((s) => typeof s === "string");
  }
  return out;
}

/** 需要透明抠图的精灵（蛇体段/食物/道具/障碍/BOSS/近景点缀） */
export function spriteKeys() {
  const t = spritesTable();
  const keys = [];
  for (const group of Object.values(t)) keys.push(...group);
  return Array.from(new Set(keys));
}

/** 满幅场景/品牌图 key → url 后缀 */
export function sceneEntries() {
  const cfgImages = (CFG.ASSETS && CFG.ASSETS.images) || FALLBACK_SCENES.images;
  const list = [];
  for (const theme of Object.keys(FALLBACK_SCENES.themes)) {
    const fromCfg = CFG.THEME_IMAGES && CFG.THEME_IMAGES[theme];
    list.push([theme, IMAGE_BASE + (fromCfg || FALLBACK_SCENES.themes[theme])]);
  }
  if (cfgImages && cfgImages.keyart) list.push(["keyart", IMAGE_BASE + cfgImages.keyart]);
  if (cfgImages && cfgImages.logo) list.push(["logo", IMAGE_BASE + cfgImages.logo]);
  if (cfgImages && cfgImages.thumbnail) list.push(["thumbnail", IMAGE_BASE + cfgImages.thumbnail]);
  return list;
}

export function sceneKeys() {
  return sceneEntries().map((e) => e[0]);
}

export class AssetPack {
  constructor() {
    this.images = new Map();
    this.aspects = new Map();
    this.failed = new Set();
    this.progress = 0;
  }

  /** 拿图；没有就返回 null（调用方负责程序化兜底，绝不显示方块） */
  get(art) {
    if (!art) return null;
    return this.images.get(art) || null;
  }

  has(art) {
    return !!art && this.images.has(art);
  }

  /** 精灵显示高度：给定宽 × 真实宽高比（缺图给 1:1） */
  heightFor(art, width) {
    const a = this.aspects.get(art);
    return Math.round(width * (a == null ? 1 : a));
  }

  /**
   * 并发加载。onProgress(0~1) 供开屏进度条。
   * 单图失败仅记录，不中断、不抛。
   */
  async load(onProgress, opts) {
    const options = opts || {};
    const sprites = spriteKeys().map((k) => [k, SPRITE_BASE + k + ".png"]);
    const scenes = sceneEntries();
    const jobs = options.withoutScenes ? sprites : sprites.concat(scenes);
    const total = jobs.length || 1;
    let done = 0;

    const tasks = jobs.map(([key, url]) =>
      loadFirst([url, url.replace(/\.jpg$/, ".png"), url.replace(/\.png$/, ".jpg")]).then((img) => {
        done++;
        if (img) {
          this.images.set(key, img);
          this.aspects.set(key, img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1);
        } else {
          this.failed.add(key);
        }
        if (onProgress) onProgress(done / total);
        return img;
      })
    );
    await Promise.all(tasks);
    this.progress = 1;
    return this;
  }
}

function loadOne(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = assetUrl(src);
  });
}

/**
 * dist/ 网页版会把图片编成 base64 挂在 window 上：
 * file:// 下的 <img> 属于「跨源」，画到画布上会污染画布，
 * 分享卡片的 toDataURL/getImageData 就会抛 SecurityError；data URI 不会。
 */
export function assetUrl(url) {
  const map = typeof window !== "undefined" ? window.__EMBEDDED_IMAGES__ : null;
  return map && map[url] ? map[url] : url;
}

function resolveSrc(url) {
  return assetUrl(url);
}

/** 依次尝试多个扩展名，全部失败返回 null */
async function loadFirst(urls) {
  for (const url of urls) {
    const img = await loadOne(url);
    if (img) return img;
  }
  return null;
}

/** 主题 → 背景图 key（renderer 用它做 optional 图层） */
export function themeImageKey(themeId) {
  const t = themeId || "greenhouse";
  return FALLBACK_SCENES.themes[t] ? t : "greenhouse";
}

export default AssetPack;
