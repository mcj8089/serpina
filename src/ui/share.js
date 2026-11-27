/**
 * SERPINA · ShareStudio（分享工坊）
 * ------------------------------------------------------------------
 * 需求：移动端走 Web Share API（拿不到就退化为纯文本分享）；
 *       桌面端给 9 个平台按钮 —— Facebook / X / Reddit / WhatsApp /
 *       Telegram / LinkedIn 用官方分享意图；YouTube / TikTok / Instagram
 *       没有网页发布入口，于是生成分享卡片 PNG + 复制链接 + 引导打开 App。
 *
 * 分享卡片 = 实时画面（renderer.snapshot() / canvas 截取）
 *            + 昵称「@xxx 邀请你来玩…」+ 游戏 logo + pipygames.com。
 * 昵称输入框可选，默认为空（空 = 游客 / Guest，与原作排行榜一致）。
 *
 * 所有链接都带 ref=share，落地页能认出「谁挑战了我」；
 * 每次分享都打埋点 track("share", {platform, ok}) 并在存档里计数。
 */

import { SHARE_BASE_URL } from "../../config/domains.config.js";
import { assetUrl } from "../art/assets.js";

const SANS = '"Segoe UI", "Helvetica Neue", "Noto Sans SC", Arial, sans-serif';
const DISPLAY = '"Trebuchet MS", "Franklin Gothic Medium", "Arial Black", sans-serif';

/* 本作调色（温室苔绿 + 琥珀金传承色），与 config/game.config.js 的 THEME 一致 */
const AMBER = "#FFC400";
const AMBER_DEEP = "#D4A509";

const enc = encodeURIComponent;
const POSTER_ASSET = "assets/images/thumbnail.png";
const LOGO_ASSET = "assets/images/logo.png";
const BRAND = "SERPINA";
const BRAND_SUB = "EMERALD SERPENT";

/**
 * 9 个平台的清单（顺序即面板顺序）。
 *   intent(url, text) —— 有官方网页分享入口的平台，直接带文案开新窗口；
 *   app               —— 没有网页发布入口：先出卡片 + 复制链接，再打开 App。
 */
const PLATFORMS = [
  {
    id: "facebook", label: "Facebook", glyph: "f", tint: "#1877F2",
    intent: (url, text) => `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}&quote=${enc(text)}`
  },
  {
    id: "x", label: "X", glyph: "X", tint: "#14171a",
    intent: (url, text) => `https://twitter.com/intent/tweet?url=${enc(url)}&text=${enc(text)}`
  },
  {
    id: "reddit", label: "Reddit", glyph: "r/", tint: "#FF4500",
    intent: (url, text) => `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(text)}`
  },
  {
    id: "whatsapp", label: "WhatsApp", glyph: "wa", tint: "#25D366",
    intent: (url, text) => `https://api.whatsapp.com/send?text=${enc(`${text} ${url}`)}`
  },
  {
    id: "telegram", label: "Telegram", glyph: "tg", tint: "#229ED9",
    intent: (url, text) => `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`
  },
  {
    id: "linkedin", label: "LinkedIn", glyph: "in", tint: "#0A66C2",
    intent: (url) => `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`
  },
  { id: "youtube", label: "YouTube", glyph: "yt", tint: "#FF0000", app: "https://www.youtube.com/upload" },
  { id: "tiktok", label: "TikTok", glyph: "tt", tint: "#2b2b2b", app: "https://www.tiktok.com/upload" },
  { id: "instagram", label: "Instagram", glyph: "ig", tint: "#C13584", app: "https://www.instagram.com/" }
];

export const SHARE_PLATFORM_IDS = PLATFORMS.map((p) => p.id);

/* ------------------------------ canvas 小工具 ------------------------------ */

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 拉丁文按词折行，CJK 按字断，保证双语卡片都不溢出 */
function wrappedLines(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text));
  const lines = [];
  let line = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const test = line + ch;
    if (line && ctx.measureText(test).width > maxWidth) {
      const space = line.lastIndexOf(" ");
      if (space > 0) {
        lines.push(line.slice(0, space));
        line = line.slice(space + 1) + ch;
      } else {
        lines.push(line);
        line = ch;
      }
      if (lines.length === maxLines - 1) {
        let last = line;
        let j = i + 1;
        for (; j < chars.length; j++) {
          const t = last + chars[j];
          if (ctx.measureText(t).width > maxWidth) break;
          last = t;
        }
        if (j < chars.length) {
          while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
          last += "…";
        }
        lines.push(last);
        return lines;
      }
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function amberGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#FFF0A8");
  g.addColorStop(0.5, AMBER);
  g.addColorStop(1, AMBER_DEEP);
  return g;
}

function formatInt(value) {
  return Number(value || 0).toLocaleString("en-US");
}

function modeKey(mode) {
  const m = String(mode || "classic").toLowerCase();
  return m === "campaign" || m === "zen" ? m : "classic";
}

export class ShareStudio {
  /**
   * 两种调用方式都支持：
   *   new ShareStudio({ i18n, save, audio, onToast, elements, renderer })
   *   new ShareStudio(canvasProvider, { i18n, save, config })
   */
  constructor(canvasProvider, maybeOpts) {
    let opts = maybeOpts;
    if (!opts && canvasProvider && typeof canvasProvider === "object" &&
        !canvasProvider.getContext && !canvasProvider.snapshot) {
      opts = canvasProvider;
      canvasProvider = null;
    }
    const o = opts || {};
    this.i18n = o.i18n || { t: (k) => k };
    this.save = o.save || null;
    this.audio = o.audio || null;
    this.assets = o.assets || null;
    this.config = o.config || null;
    this.onToast = o.onToast || (() => {});
    this.renderer = o.renderer || null;
    this.canvasProvider = o.canvasProvider || canvasProvider || o.canvas || null;

    this.context = {};
    this.isOpen = false;
    this.images = {};
    this.selfBuilt = false;

    this.el = this._resolveElements(o.elements || {});
    this._loadImages();
    this._buildPlatforms();
    this._bind();
  }

  /* ------------------------------- setup ------------------------------- */

  /** 宿主页面没给 DOM 时，自己造一个 #share-panel 弹层（自带温室/琥珀样式） */
  _resolveElements(provided) {
    const byId = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);
    const pick = (key, id) => provided[key] || byId(id);
    const el = {
      root: pick("root", "share-panel"),
      nameInput: pick("nameInput", "share-name"),
      copyBtn: pick("copyBtn", "share-copy"),
      downloadBtn: pick("downloadBtn", "share-download"),
      nativeBtn: pick("nativeBtn", "share-native"),
      platforms: pick("platforms", "share-platforms"),
      copyField: pick("copyField", "share-copy-field"),
      cardCanvas: pick("cardCanvas", "share-card-canvas"),
      title: pick("title", "share-title"),
      subtitle: pick("subtitle", "share-sub"),
      closeBtn: provided.closeBtn || byId("share-close") || byId("share-close-x"),
      overlay: provided.overlay || byId("share-panel") || byId("overlay-share")
    };
    if (!el.root && !el.platforms) this._buildPanel(el);
    return el;
  }

  _buildPanel(el) {
    if (typeof document === "undefined" || !document.body) return;
    const wrap = document.createElement("div");
    wrap.id = "share-panel";
    wrap.className = "share-studio hidden";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "share-title");
    wrap.innerHTML = [
      '<div class="ss-card">',
      '  <header class="ss-head">',
      "    <div>",
      '      <h2 id="share-title" class="ss-title"></h2>',
      '      <p id="share-sub" class="ss-sub"></p>',
      "    </div>",
      '    <button type="button" id="share-close" class="ss-x" aria-label="Close">×</button>',
      "  </header>",
      '  <div class="ss-body">',
      '    <div class="ss-shot">',
      '      <canvas id="share-card-canvas" width="1200" height="630"></canvas>',
      '      <p class="ss-note" data-role="cta"></p>',
      "    </div>",
      '    <div class="ss-side">',
      '      <input id="share-name" class="ss-name" type="text" maxlength="24" autocomplete="off" spellcheck="false" />',
      '      <p class="ss-label" data-role="label"></p>',
      '      <div id="share-platforms" class="ss-grid"></div>',
      '      <input id="share-copy-field" class="ss-field hidden" readonly />',
      '      <div class="ss-actions">',
      '        <button type="button" id="share-native" class="ss-btn hidden"></button>',
      '        <button type="button" id="share-copy" class="ss-btn"></button>',
      '        <button type="button" id="share-download" class="ss-btn ss-btn-amber"></button>',
      "      </div>",
      "    </div>",
      "  </div>",
      "</div>"
    ].join("\n");
    /* 宿主页留了 #share-host（ui.js 约定）就挂进去，否则贴到 body 上 */
    const host = document.getElementById("share-host") || document.body;
    host.appendChild(wrap);
    this._injectStyles();
    this.selfBuilt = true;

    el.root = wrap;
    el.overlay = wrap;
    el.nameInput = wrap.querySelector("#share-name");
    el.copyBtn = wrap.querySelector("#share-copy");
    el.downloadBtn = wrap.querySelector("#share-download");
    el.nativeBtn = wrap.querySelector("#share-native");
    el.platforms = wrap.querySelector("#share-platforms");
    el.copyField = wrap.querySelector("#share-copy-field");
    el.cardCanvas = wrap.querySelector("#share-card-canvas");
    el.title = wrap.querySelector("#share-title");
    el.subtitle = wrap.querySelector("#share-sub");
    el.closeBtn = wrap.querySelector("#share-close");
    el.cta = wrap.querySelector('[data-role="cta"]');
    el.label = wrap.querySelector('[data-role="label"]');
  }

  /** 样式只在自造面板时注入，绝不覆盖宿主已经设计好的 #share-panel */
  _injectStyles() {
    if (document.getElementById("serpina-share-style")) return;
    const style = document.createElement("style");
    style.id = "serpina-share-style";
    style.textContent = [
      "#share-panel.share-studio{position:fixed;inset:0;z-index:70;display:grid;place-items:center;",
      "background:radial-gradient(120% 90% at 50% 0%,rgba(18,38,26,.86),rgba(4,10,7,.94));",
      "backdrop-filter:blur(6px);opacity:0;pointer-events:none;transition:opacity .28s ease}",
      "#share-panel.share-studio:not(.hidden){opacity:1;pointer-events:auto}",
      "#share-panel.share-studio .ss-card{width:min(1020px,94vw);max-height:92vh;overflow:auto;",
      "background:linear-gradient(160deg,#12281C,#0A1810 62%,#07130D);border:1px solid rgba(255,196,0,.34);",
      "border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,240,180,.12);",
      "padding:18px 20px 22px;color:#E9F3E6;font-family:" + SANS + ";",
      "transform:translateY(18px) scale(.97);transition:transform .3s cubic-bezier(.2,.9,.25,1)}",
      "#share-panel.share-studio:not(.hidden) .ss-card{transform:none}",
      "#share-panel.share-studio .ss-head{display:flex;gap:14px;align-items:flex-start;justify-content:space-between;",
      "border-bottom:1px solid rgba(255,196,0,.22);padding-bottom:12px;margin-bottom:14px}",
      "#share-panel.share-studio .ss-title{margin:0;font-size:24px;letter-spacing:.02em;color:" + AMBER + "}",
      "#share-panel.share-studio .ss-sub{margin:6px 0 0;font-size:13px;color:rgba(233,243,230,.7);max-width:62ch}",
      "#share-panel.share-studio .ss-x{background:none;border:1px solid rgba(255,196,0,.34);color:" + AMBER + ";",
      "width:34px;height:34px;border-radius:10px;font-size:20px;cursor:pointer}",
      "#share-panel.share-studio .ss-body{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr);gap:18px}",
      "@media (max-width:820px){#share-panel.share-studio .ss-body{grid-template-columns:1fr}}",
      "#share-panel.share-studio .ss-shot canvas{width:100%;height:auto;display:block;border-radius:14px;",
      "border:1px solid rgba(255,196,0,.26)}",
      "#share-panel.share-studio .ss-note{margin:8px 0 0;font-size:12px;color:rgba(255,196,0,.78)}",
      "#share-panel.share-studio .ss-label{margin:0 0 8px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;",
      "color:rgba(233,243,230,.55)}",
      "#share-panel.share-studio .ss-name{width:100%;padding:10px 12px;border-radius:10px;font-size:15px;",
      "background:rgba(6,16,11,.7);border:1px solid rgba(255,196,0,.28);color:#FFF4CC;outline:none;box-sizing:border-box}",
      "#share-panel.share-studio .ss-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px;margin:12px 0}",
      "#share-panel.share-studio .ss-grid button{display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:12px;",
      "cursor:pointer;font-size:13px;color:#EAF4E7;background:linear-gradient(160deg,rgba(47,93,58,.9),rgba(12,28,20,.92));",
      "border:1px solid rgba(255,196,0,.2);transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease}",
      "#share-panel.share-studio .ss-grid button:hover,#share-panel.share-studio .ss-grid button:focus-visible{",
      "transform:translateY(-2px);border-color:" + AMBER + ";box-shadow:0 8px 22px rgba(0,0,0,.42);outline:none}",
      "#share-panel.share-studio .ss-grid i{font-style:normal;font-weight:700;font-size:12px;",
      "min-width:24px;height:24px;display:grid;place-items:center;border-radius:8px;color:#fff}",
      "#share-panel.share-studio .ss-actions{display:flex;flex-wrap:wrap;gap:8px}",
      "#share-panel.share-studio .ss-btn{padding:10px 14px;border-radius:12px;cursor:pointer;font-size:14px;",
      "background:rgba(255,255,255,.06);border:1px solid rgba(255,196,0,.3);color:#F4F8EE}",
      "#share-panel.share-studio .ss-btn-amber{background:linear-gradient(160deg," + AMBER + "," + AMBER_DEEP + ");",
      "color:#10231A;font-weight:700;border-color:transparent}",
      "#share-panel.share-studio .ss-field{width:100%;padding:8px 10px;border-radius:8px;font-size:12px;",
      "background:rgba(0,0,0,.4);border:1px solid rgba(255,196,0,.2);color:#DCE8D8;box-sizing:border-box}",
      "#share-panel.share-studio .hidden,#share-panel.share-studio .ss-field.hidden{display:none}"
    ].join("");
    document.head.appendChild(style);
  }

  /** 缺主视觉 / 缺 logo 都不崩：卡片会退化成程序化徽章 */
  _loadImages() {
    const load = (name, file) => {
      const img = new Image();
      img.onload = () => {
        this.images[name] = img;
        if (this.isOpen) this.drawCard();
      };
      img.onerror = () => {};
      img.src = assetUrl(file);
    };
    load("logo", LOGO_ASSET);
    load("poster", POSTER_ASSET);
  }

  _buildPlatforms() {
    const root = this.el.platforms;
    if (!root || root.querySelector("button")) return;
    if (this.selfBuilt) {
      for (const p of PLATFORMS) root.appendChild(this._platformButton(p));
      return;
    }
    const label = document.createElement("span");
    label.className = "share-label";
    label.setAttribute("data-i18n", "share_to");
    label.textContent = this.t("share_to");
    const grid = document.createElement("div");
    grid.className = "share-grid";
    for (const p of PLATFORMS) grid.appendChild(this._platformButton(p, "share-name"));
    root.appendChild(label);
    root.appendChild(grid);
  }

  _platformButton(p, nameClass) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-platform", p.id);
    btn.title = p.label;
    const icon = document.createElement("i");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = p.glyph;
    icon.style.background = p.tint;
    const name = document.createElement("span");
    name.className = nameClass || "ss-name-lbl";
    name.textContent = p.label;
    btn.appendChild(icon);
    btn.appendChild(name);
    return btn;
  }

  _bind() {
    const { nameInput, copyBtn, downloadBtn, nativeBtn, platforms, closeBtn, overlay, root } = this.el;
    if (closeBtn) closeBtn.addEventListener("click", () => this.close());
    if (overlay && overlay !== root) {
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) this.close();
      });
    }
    if (root && this.selfBuilt) {
      root.addEventListener("click", (e) => {
        if (e.target === root) this.close();
      });
    }
    if (nameInput) {
      let timer = null;
      nameInput.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.drawCard();
          this._syncSubtitle();
        }, 120);
      });
      nameInput.addEventListener("change", () => this._commitName());
    }
    if (copyBtn) copyBtn.addEventListener("click", () => this.copyLink());
    if (downloadBtn) downloadBtn.addEventListener("click", () => this.download());
    if (nativeBtn) {
      if (this.hasNativeShare()) {
        nativeBtn.classList.remove("hidden");
        nativeBtn.addEventListener("click", () => this.nativeShare());
      } else {
        nativeBtn.classList.add("hidden");
      }
    }
    if (platforms) {
      platforms.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-platform]");
        if (btn) this.shareTo(btn.getAttribute("data-platform"));
      });
    }
  }

  /* ------------------------------ 昵称 / 文案 ------------------------------ */

  t(key, vars) {
    return this.i18n && this.i18n.t ? this.i18n.t(key, vars) : key;
  }

  hasNativeShare() {
    return typeof navigator !== "undefined" && !!navigator.share;
  }

  /** 输入框实时值；控制字符与超长一律夹掉（和存档用同一套清洗规则） */
  get name() {
    const raw = this.el.nameInput
      ? this.el.nameInput.value
      : this.save && this.save.state
        ? this.save.state.name
        : "";
    return String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 24);
  }

  /** 昵称留空 = 游客（原作口径），分享卡片与链接 from 参数都用它 */
  get displayName() {
    return this.name || this.t("share_anon");
  }

  _commitName() {
    if (this.save && this.save.setName) this.save.setName(this.name);
  }

  /* -------------------------------- 开关 -------------------------------- */

  open(context) {
    this.context = context || {};
    this.isOpen = true;
    if (this.el.nameInput) this.el.nameInput.value = (this.save && this.save.state && this.save.state.name) || "";
    if (this.el.root) this.el.root.classList.remove("hidden");
    if (this.el.nativeBtn) {
      if (this.hasNativeShare()) this.el.nativeBtn.classList.remove("hidden");
      else this.el.nativeBtn.classList.add("hidden");
    }
    this._syncSubtitle();
    this._syncLabels();
    this._grabSnapshot();
    this._track("panel_open", true);
  }

  close() {
    this.isOpen = false;
    this._commitName();
    if (this.el.root) this.el.root.classList.add("hidden");
  }

  /** 供 ui.js 调用：宿主自己管理显隐时也能只刷新内容 */
  show() {
    this.open(this.context);
  }

  hide() {
    this.close();
  }

  /* ------------------------------ 文案同步 ------------------------------ */

  _syncSubtitle() {
    if (!this.el.subtitle) return;
    const cleared = this.save && this.save.clearedCount ? this.save.clearedCount() : 0;
    this.el.subtitle.textContent = this.t(
      cleared > 0 ? "share_sub_progress" : "share_sub",
      { name: this.displayName, n: cleared }
    );
  }

  _syncLabels() {
    for (const p of PLATFORMS) {
      const sel = '[data-platform="' + p.id + '"]';
      const btn = this.el.platforms && this.el.platforms.querySelector(sel);
      if (!btn) continue;
      const nameEl = btn.querySelector(".share-name, .ss-name-lbl");
      if (nameEl) nameEl.textContent = p.label;
      btn.title = this.t("share_to") + " · " + p.label;
    }
    const label = this.el.platforms && this.el.platforms.querySelector(".share-label, .ss-label");
    if (label) label.textContent = this.t("share_to");
    if (this.el.title) this.el.title.textContent = this.t("share_title");
    if (this.el.copyBtn) this.el.copyBtn.textContent = this.t("share_copy");
    if (this.el.downloadBtn) this.el.downloadBtn.textContent = this.t("share_download");
    if (this.el.nativeBtn) this.el.nativeBtn.textContent = this.t("share_native");
    if (this.el.nameInput) this.el.nameInput.placeholder = this.t("share_name_ph");
    if (this.el.cta) this.el.cta.textContent = this.t("share_cta");
    if (this.el.label) this.el.label.textContent = this.t("share_to");
  }

  /* ------------------------------ 上下文口径 ------------------------------ */

  get hasResult() {
    const c = this.context;
    return !!(c && (c.score != null || c.level || c.levelIndex != null));
  }

  get score() {
    const c = this.context;
    const raw = c && c.score != null ? c.score : c && c.haul;
    return Math.max(0, Math.round(Number(raw) || 0));
  }

  get mode() {
    return modeKey(this.context && this.context.mode);
  }

  modeName() {
    return this.t("mode_" + this.mode);
  }

  /** 关卡口径：ui.js 传的是 levelIndex（数字），直接开面板也可能传 level 对象 */
  get levelRef() {
    const c = this.context || {};
    if (c.level) return c.level;
    if (c.levelIndex != null && Number(c.levelIndex) >= 0) return { index: Number(c.levelIndex) };
    return null;
  }

  levelName() {
    const level = this.levelRef;
    if (!level) return BRAND;
    if (level.nameKey && this.i18n && this.i18n.t) return this.i18n.t(level.nameKey);
    if (level.name) return String(level.name);
    if (level.index != null) return this.t("levels_bed", { n: level.index + 1 });
    return BRAND;
  }

  levelId() {
    const level = this.levelRef;
    if (!level) return "";
    if (level.id) return String(level.id);
    if (level.index != null) return "l" + (level.index + 1);
    return "";
  }

  /* -------------------------------- payload -------------------------------- */

  /** SHARE_BASE_URL?ref=share&lang=<en|zh>&from=<名字>&score=<n>&mode=<id> */
  shareUrl() {
    const params = new URLSearchParams();
    params.set("ref", "share");
    params.set("lang", (this.i18n && this.i18n.lang) || "en");
    if (this.name) params.set("from", this.name);
    params.set("score", String(this.score));
    params.set("mode", this.mode);
    const levelId = this.levelId();
    if (levelId) params.set("level", levelId);
    const base = String(SHARE_BASE_URL || "");
    return base + (base.indexOf("?") >= 0 ? "&" : "?") + params.toString();
  }

  /** 社媒需要公网图片（Open Graph / Pinterest 类）时的海报地址 */
  posterUrl() {
    const base = String(SHARE_BASE_URL || "").replace(/[?#].*$/, "");
    return (base.endsWith("/") ? base : base + "/") + POSTER_ASSET;
  }

  shareText() {
    const vars = { name: this.displayName, score: formatInt(this.score), mode: this.modeName() };
    if (this.hasResult && this.score > 0) {
      return this.t("share_caption_score", vars);
    }
    const cleared = this.save && this.save.clearedCount ? this.save.clearedCount() : 0;
    if (cleared > 0) return this.t("share_caption_levels", Object.assign({ n: cleared }, vars));
    return this.t("share_caption_plain", vars);
  }

  /** 埋点：SDK 缺席时静默丢弃，不影响流程 */
  _track(platform, ok, extra) {
    try {
      const sdk = typeof window !== "undefined" ? window.GameSDK : null;
      if (sdk && typeof sdk.track === "function") {
        const payload = Object.assign({ platform, ok: !!ok }, extra || {});
        sdk.track("share", payload);
      }
    } catch (e) {
      /* 埋点永远不该影响分享 */
    }
  }

  _sfx(name, volume) {
    try {
      if (this.audio && this.audio.playSfx) this.audio.playSfx(name, { volume });
    } catch (e) {
      /* 音频未就绪也不该报错 */
    }
  }

  /* -------------------------------- 分享动作 -------------------------------- */

  /** 组装某平台的跳转地址；copyFirst = YouTube / TikTok / Instagram 这类无网页发布入口 */
  intentFor(platform) {
    const def = PLATFORMS.find((p) => p.id === String(platform || "").toLowerCase());
    if (!def) return null;
    if (def.intent) {
      return { def, target: def.intent(this.shareUrl(), this.shareText()), copyFirst: false };
    }
    if (def.app) {
      return { def, target: def.app, copyFirst: true };
    }
    return null;
  }

  shareTo(platform) {
    const built = this.intentFor(platform);
    if (!built) return;
    const { def, target, copyFirst } = built;
    this._commitName();
    /* 没有发布入口的三个平台：先把卡片 PNG 落地 + 文案进剪贴板，玩家打开 App 直接发 */
    if (copyFirst) this._prepareAppCard(def);
    this._countShare();
    this._sfx("share_pop", 0.55);
    this._track(def.id, true, { copyFirst });
    const win = window.open(target, "_blank", "noopener,noreferrer,width=680,height=580");
    if (!win) {
      this.onToast(this.t("toast_share_blocked"));
      this._track(def.id, false, { reason: "popup-blocked" });
    } else if (copyFirst) {
      this.onToast(this.t("share_paste_hint", { platform: def.label }));
    }
  }

  _prepareAppCard(def) {
    this.copyTextOnly(`${this.shareText()} ${this.shareUrl()}`);
    this.downloadQuiet(def.id);
  }

  _countShare() {
    try {
      if (this.save && this.save.countShare) this.save.countShare();
    } catch (e) {
      /* 存档失败不影响分享 */
    }
  }

  /* ---------------------------------- 移动端 ---------------------------------- */

  /** Web Share API：能带图片就带卡片，被拒绝就退化为纯文本分享 */
  async nativeShare() {
    if (!this.hasNativeShare()) return this.copyLink();
    this._commitName();
    this._countShare();
    this._sfx("share_pop", 0.5);
    const text = this.shareText();
    const url = this.shareUrl();
    try {
      const file = await this._cardFile();
      const payload = file
        ? { title: BRAND, text, url, files: [file] }
        : { title: BRAND, text, url };
      await navigator.share(payload);
      this._track("native", true, { withFile: !!file });
      return true;
    } catch (err) {
      if (err && err.name === "AbortError") {
        this._track("native", false, { reason: "aborted" });
        return false;
      }
      try {
        await navigator.share({ title: BRAND, text, url });
        this._track("native", true, { textOnly: true });
        return true;
      } catch (e2) {
        this._track("native", false, { reason: String((e2 && e2.name) || e2) });
        return this.copyLink();
      }
    }
  }

  async copyLink() {
    const url = this.shareUrl();
    const ok = await this.copyTextOnly(url);
    this.onToast(this.t(ok ? "share_copied" : "share_copy_fail"));
    if (ok) {
      this._countShare();
      this._sfx("copy", 0.5);
    }
    this._track("copy", ok, {});
    return ok;
  }

  /** 剪贴板：先走 async API，再退到隐藏 input + execCommand */
  async copyTextOnly(text) {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) {
      ok = false;
    }
    if (!ok && this.el.copyField) {
      this.el.copyField.classList.remove("hidden");
      this.el.copyField.value = text;
      this.el.copyField.select();
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
    }
    return ok;
  }
  /* -------------------------------- 实时画面 -------------------------------- */

  /** 取一帧游戏画面：renderer.snapshot() 优先，其次 canvas.toDataURL；缺谁都退回主视觉 */
  _grabSnapshot() {
    this.snapshot = null;
    this._snapshotPromise = null;
    let dataUrl = "";
    try {
      const r = this.renderer;
      if (r && typeof r.snapshot === "function") dataUrl = r.snapshot(0.62) || "";
      if (!dataUrl) {
        const c = typeof this.canvasProvider === "function"
          ? this.canvasProvider()
          : this.canvasProvider;
        if (c && typeof c.toDataURL === "function") dataUrl = c.toDataURL("image/jpeg", 0.86);
      }
    } catch (e) {
      dataUrl = "";
    }
    if (!dataUrl || typeof dataUrl !== "string" || dataUrl.indexOf("data:image") !== 0) {
      return Promise.resolve(null);
    }
    const img = new Image();
    this._snapshotPromise = new Promise((resolve) => {
      img.onload = () => {
        this.snapshot = img;
        if (this.isOpen) this.drawCard();
        resolve(img);
      };
      img.onerror = () => resolve(null);
      setTimeout(() => resolve(null), 2000);
    });
    img.src = dataUrl;
    return this._snapshotPromise;
  }

  /* -------------------------------- 卡片输出 -------------------------------- */

  /** 把卡片做成 File 供 Web Share API 用；环境不支持返回 null（静默降级） */
  async _cardFile() {
    const canvas = this.el.cardCanvas;
    if (!canvas || typeof canvas.toBlob !== "function") return null;
    if (typeof File === "undefined") return null;
    try {
      const blob = await new Promise((resolve) => {
        let settled = false;
        const done = (b) => {
          if (settled) return;
          settled = true;
          resolve(b);
        };
        try {
          canvas.toBlob((b) => done(b), "image/png");
        } catch (e) {
          done(null);
        }
        setTimeout(() => done(null), 1500);
      });
      if (!blob) return null;
      return new File([blob], this._fileName("serpina"), { type: "image/png" });
    } catch (e) {
      return null;
    }
  }

  _fileName(prefix) {
    const level = this.levelId() || this.mode;
    return prefix + "-" + level + "-" + this.score + ".png";
  }

  /** 下载卡片：先落昵称再重绘，保证截图 / 文案都是最新的 */
  download() {
    this._commitName();
    this.drawCard();
    if (!this._saveCard()) {
      this.onToast(this.t("toast_share_blocked"));
      this._track("download", false, {});
      return false;
    }
    this._countShare();
    this._sfx("share_pop", 0.55);
    this.onToast(this.t("share_saved"));
    this._track("download", true, {});
    return true;
  }

  /** 静默存一份（给 YouTube / TikTok / Instagram 引导用，不弹 toast） */
  downloadQuiet(tag) {
    this.drawCard();
    const ok = this._saveCard(tag);
    this._track("card_png", ok, { for: tag });
    return ok;
  }

  _saveCard(tag) {
    const canvas = this.el.cardCanvas;
    if (!canvas) return false;
    try {
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = this._fileName(tag || "serpina");
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch (e) {
      return false;
    }
  }

  /* -------------------------------- 分享卡片 -------------------------------- */

  /** 1200x630 卡片：温室夜色底 + 实时画面 + 昵称邀请语 + logo + pipygames.com */
  drawCard() {
    const canvas = this.el.cardCanvas;
    if (!canvas) return;
    let ctx = null;
    try {
      ctx = canvas.getContext("2d");
    } catch (e) {
      ctx = null;
    }
    if (!ctx) return;
    const W = canvas.width || 1200;
    const H = canvas.height || 630;
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
    bg.addColorStop(0, "#12281C");
    bg.addColorStop(0.55, "#0A1810");
    bg.addColorStop(1, "#050D09");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const box = { x: Math.round(W * 0.533), y: Math.round(H * 0.146), w: 500, h: 380 };
    this._paintBackdrop(ctx, W, H);
    this._paintSnapshot(ctx, box);
    this._paintBrand(ctx, W, H);
    this._paintStats(ctx, W, H);
    this._paintFooter(ctx, W, H);
    this._paintFrame(ctx, W, H);
    ctx.restore();
  }

  /** 四道琥珀光柱 + 漂浮孢子：固定伪随机种子，同一局重绘结果稳定 */
  _paintBackdrop(ctx, W, H) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const shafts = [
      { x: 150, w: 190, a: 0.16 },
      { x: 430, w: 150, a: 0.11 },
      { x: 760, w: 210, a: 0.13 },
      { x: 1040, w: 140, a: 0.09 }
    ];
    for (const s of shafts) {
      const g = ctx.createLinearGradient(s.x, 0, s.x + s.w * 0.6, H);
      g.addColorStop(0, "rgba(255,196,0," + s.a + ")");
      g.addColorStop(0.55, "rgba(255,196,0," + (s.a * 0.35).toFixed(4) + ")");
      g.addColorStop(1, "rgba(255,196,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(s.x, 0);
      ctx.lineTo(s.x + s.w, 0);
      ctx.lineTo(s.x + s.w * 1.5, H);
      ctx.lineTo(s.x - s.w * 0.4, H);
      ctx.closePath();
      ctx.fill();
    }
    let seed = 20261004;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 56; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const r = 0.8 + rnd() * 2.6;
      ctx.fillStyle = "rgba(210,255,190," + (0.1 + rnd() * 0.22).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 有真实画面（或主视觉）就 cover 裁切贴上，都没有就退回程序化蛇形徽章 */
  _paintSnapshot(ctx, box) {
    const img = this.snapshot || this.images.poster || null;
    ctx.save();
    roundRect(ctx, box.x, box.y, box.w, box.h, 20);
    ctx.clip();
    if (img && img.width && img.height) {
      const scale = Math.max(box.w / img.width, box.h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
      const veil = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.h);
      veil.addColorStop(0, "rgba(5,13,9,.10)");
      veil.addColorStop(1, "rgba(5,13,9,.55)");
      ctx.fillStyle = veil;
      ctx.fillRect(box.x, box.y, box.w, box.h);
    } else {
      ctx.fillStyle = "rgba(8,20,14,.86)";
      ctx.fillRect(box.x, box.y, box.w, box.h);
      this._paintSerpentBadge(ctx, box.x + box.w / 2, box.y + box.h / 2, Math.min(box.w, box.h) * 0.4);
    }
    ctx.restore();
    ctx.save();
    roundRect(ctx, box.x, box.y, box.w, box.h, 20);
    ctx.strokeStyle = "rgba(255,196,0,.62)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  /** 兜底徽章：一条琥珀盘绕的蛇 + 一颗发光果实，纯代码绘制，不依赖任何图片 */
  _paintSerpentBadge(ctx, cx, cy, radius) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const coil = (lw, stroke, alpha) => {
      ctx.beginPath();
      for (let i = 0; i <= 220; i++) {
        const t = i / 220;
        const ang = t * Math.PI * 3.4 - Math.PI / 2;
        const r = radius * (0.22 + t * 0.78);
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r * 0.82;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineWidth = lw;
      ctx.strokeStyle = stroke;
      ctx.globalAlpha = alpha;
      ctx.stroke();
    };
    ctx.shadowColor = "rgba(255,196,0,.5)";
    ctx.shadowBlur = radius * 0.7;
    coil(radius * 1.05, "#1E5230", 1);
    ctx.shadowBlur = 0;
    coil(radius * 0.68, amberGradient(ctx, cx - radius, cy - radius, cx + radius, cy + radius), 1);
    coil(radius * 0.22, "rgba(255,240,168,.7)", 0.9);
    const hx = cx + Math.cos(Math.PI * 2.9 - Math.PI / 2) * radius;
    const hy = cy + Math.sin(Math.PI * 2.9 - Math.PI / 2) * radius * 0.82;
    const fruit = ctx.createRadialGradient(hx - 3, hy - 4, 2, hx, hy, radius * 0.5);
    fruit.addColorStop(0, "#FFF3B0");
    fruit.addColorStop(0.5, AMBER);
    fruit.addColorStop(1, "rgba(212,165,9,.15)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = fruit;
    ctx.beginPath();
    ctx.arc(hx, hy, Math.max(6, radius * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 左上品牌区：logo（缺图退化）+ SERPINA 字标 + 副名 */
  _paintBrand(ctx, W, H) {
    const logo = this.images.logo;
    ctx.save();
    ctx.textBaseline = "alphabetic";
    if (logo && logo.width && logo.height) {
      const h = 58;
      const w = Math.min(190, (logo.width / logo.height) * h);
      ctx.drawImage(logo, 62, 52, w, h);
    } else {
      this._paintSerpentBadge(ctx, 96, 82, 26);
    }
    ctx.font = "700 52px " + DISPLAY;
    try {
      ctx.letterSpacing = "3px";
    } catch (e) {
      /* 老浏览器没有字距 API，不影响出图 */
    }
    ctx.fillStyle = amberGradient(ctx, 62, 0, 420, 0);
    ctx.fillText(BRAND, 62, 176);
    try {
      ctx.letterSpacing = "7px";
    } catch (e) {
      /* 同上 */
    }
    ctx.font = "600 15px " + SANS;
    ctx.fillStyle = "rgba(233,243,230,.62)";
    ctx.fillText(BRAND_SUB, 65, 208);
    try {
      ctx.letterSpacing = "0px";
    } catch (e) {
      /* 同上 */
    }
    ctx.restore();
  }

  /** 邀请语（@昵称 邀请你来玩…）+ 分数 + 模式/关卡/长度胶囊，文案全部走 locale */
  _paintStats(ctx, W, H) {
    const c = this.context || {};
    ctx.save();
    ctx.textBaseline = "alphabetic";
    let y = 272;
    ctx.font = "600 26px " + SANS;
    ctx.fillStyle = "#EAF4E7";
    const invite = this.t("share_card_invite", { name: this.displayName });
    const lines = wrappedLines(ctx, invite, 520, 2);
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 62, y);
      y += 36;
    }

    if (this.hasResult) {
      ctx.font = "700 76px " + DISPLAY;
      ctx.fillStyle = amberGradient(ctx, 62, 0, 380, 0);
      ctx.fillText(formatInt(this.score), 62, y + 62);
      ctx.font = "600 14px " + SANS;
      ctx.fillStyle = "rgba(255,196,0,.8)";
      try {
        ctx.letterSpacing = "5px";
      } catch (e) {
        /* 忽略 */
      }
      ctx.fillText(String(this.t("share_card_score_label")).toUpperCase(), 66, y + 90);
      try {
        ctx.letterSpacing = "0px";
      } catch (e) {
        /* 忽略 */
      }
      y += 124;
    } else {
      y += 26;
    }

    const chips = [this.modeName()];
    if (this.levelRef) chips.push(this.levelName());
    const len = Number(c.length != null ? c.length : (c.state && c.state.length)) || 0;
    if (len > 0) chips.push(this.t("share_card_length", { n: len }));
    ctx.font = "600 15px " + SANS;
    let cx = 62;
    for (const text of chips.slice(0, 3)) {
      const label = String(text);
      const tw = ctx.measureText(label).width;
      const pad = 14;
      roundRect(ctx, cx, y, tw + pad * 2, 34, 17);
      ctx.fillStyle = "rgba(255,196,0,.12)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,196,0,.4)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = "rgba(240,248,236,.92)";
      ctx.fillText(label, cx + pad, y + 22);
      cx += tw + pad * 2 + 10;
    }
    ctx.restore();
  }

  /** 底栏：行动号召 + 站点域名（卡片里唯一的公网地址） */
  _paintFooter(ctx, W, H) {
    ctx.save();
    ctx.fillStyle = "rgba(255,196,0,.28)";
    ctx.fillRect(62, 508, W - 124, 2);
    ctx.textBaseline = "alphabetic";
    ctx.font = "600 19px " + SANS;
    ctx.fillStyle = "#FFD75E";
    ctx.fillText(this.t("share_cta"), 62, 552);
    ctx.font = "500 13px " + SANS;
    ctx.fillStyle = "rgba(233,243,230,.5)";
    ctx.fillText(this.t("share_card_url_hint"), 62, 578);
    ctx.textAlign = "right";
    ctx.font = "700 26px " + DISPLAY;
    ctx.fillStyle = "rgba(233,243,230,.92)";
    ctx.fillText("pipygames.com", W - 62, 556);
    ctx.restore();
  }

  /** 卡片外框：黄铜双线 + 四角藤环铆钉，把「设计过的边框」和截图区分开 */
  _paintFrame(ctx, W, H) {
    ctx.save();
    const brass = ctx.createLinearGradient(0, 0, W, H);
    brass.addColorStop(0, "rgba(255,233,168,.72)");
    brass.addColorStop(0.42, "rgba(185,140,44,.6)");
    brass.addColorStop(0.7, "rgba(124,90,24,.55)");
    brass.addColorStop(1, "rgba(242,216,148,.68)");
    ctx.strokeStyle = brass;
    ctx.lineWidth = 6;
    roundRect(ctx, 16, 16, W - 32, H - 32, 26);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(0,0,0,.5)";
    roundRect(ctx, 26, 26, W - 52, H - 52, 20);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,233,168,.34)";
    roundRect(ctx, 29, 29, W - 58, H - 58, 18);
    ctx.stroke();
    const corners = [[16, 16], [W - 16, 16], [16, H - 16], [W - 16, H - 16]];
    for (const [cx, cy] of corners) {
      const g = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, 9);
      g.addColorStop(0, "#fff3c4");
      g.addColorStop(0.55, "#d4a509");
      g.addColorStop(1, "#4a3405");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,246,200,.35)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* -------------------------------- 其它对外接口 -------------------------------- */

  /** 给 ui.js / main.js 复用：当前面板里的平台清单（id + 显示名） */
  platforms() {
    return PLATFORMS.map((p) => ({ id: p.id, label: p.label }));
  }
}

export default ShareStudio;
