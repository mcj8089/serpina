/**
 * i18n · 语言（英文默认 / 中文可选）
 * ------------------------------------------------------------------
 * 只从 URL 读取：?lang=zh → 中文；?lang=en 或不传 → 英文。
 * 游戏内没有语言切换按钮（需求如此）。
 */

export class I18n {
  constructor(packs) {
    this.packs = packs || {};
    this.lang = "en";
    this.listeners = [];
  }

  init() {
    let lang = "en";
    try {
      const q = new URLSearchParams(location.search);
      const raw = (q.get("lang") || "").toLowerCase();
      if (raw === "zh" || raw === "cn" || raw.startsWith("zh-")) lang = "zh";
      else if (raw === "en" || raw.startsWith("en-")) lang = "en";
    } catch (e) {
      /* ignore */
    }
    this.lang = lang;
    try {
      document.documentElement.setAttribute("lang", lang === "zh" ? "zh-CN" : "en");
    } catch (e) {
      /* ignore */
    }
    return this.lang;
  }

  get isZh() {
    return this.lang === "zh";
  }

  /** 翻译一条；缺 key 时回退英文，再回退 key 本身 */
  t(key, vars) {
    const pack = this.packs[this.lang] || this.packs.en || {};
    let str = pack[key];
    if (str == null) str = (this.packs.en || {})[key];
    if (str == null) return key;
    if (vars) {
      str = String(str).replace(/\{(\w+)\}/g, (m, k) =>
        vars[k] != null ? String(vars[k]) : m
      );
    }
    return str;
  }

  /** 把 DOM 里所有 [data-i18n] 刷成当前语言 */
  apply(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      const txt = this.t(key);
      if (el.hasAttribute("data-i18n-html")) el.innerHTML = txt;
      else el.textContent = txt;
    });
    scope.querySelectorAll("[data-i18n-ph]").forEach((el) => {
      el.setAttribute("placeholder", this.t(el.getAttribute("data-i18n-ph")));
    });
    scope.querySelectorAll("[data-i18n-title]").forEach((el) => {
      el.setAttribute("title", this.t(el.getAttribute("data-i18n-title")));
    });
  }
}

export default I18n;
