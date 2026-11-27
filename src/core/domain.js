/**
 * 域名锁
 * ------------------------------------------------------------------
 * 规则（需求）：只有白名单域名能正常玩；
 *   其他域名 → 游戏仍然加载完（可以看到画面）→ 等 3 秒 → 跳转指定站点。
 *
 * 实现优先走公共 SDK（SDK.protect.guardDomain），
 * SDK 缺失时用本地等价实现兜底，保证「防搬运」永远生效。
 */

export class DomainGuard {
  constructor(config, i18n) {
    this.cfg = config || {};
    this.i18n = i18n;
    this.result = null;
    this._timer = null;
    this._redirectTimer = null;
    this.locked = false;
  }

  static normalize(host) {
    return String(host || "").toLowerCase().replace(/\.$/, "");
  }

  static matchHost(host, pattern) {
    const h = DomainGuard.normalize(host);
    let p = DomainGuard.normalize(pattern);
    if (!h || !p) return false;
    if (p.startsWith("*.")) p = p.slice(2);
    return h === p || h.endsWith("." + p);
  }

  /** 纯本地判定（不依赖 SDK） */
  check() {
    let host = "";
    let protocol = "";
    try {
      host = location.hostname;
      protocol = location.protocol;
    } catch (e) {
      /* ignore */
    }
    let allowed = false;
    let reason = "host-not-allowed";

    if (this.cfg.enabled === false) {
      allowed = true;
      reason = "disabled";
    } else if (protocol === "file:" && this.cfg.allowFileProtocol) {
      allowed = true;
      reason = "file-protocol";
    } else {
      // 本地开发地址一律放行（含 127.0.0.1 / localhost / 局域网 IP）
      const isLocal =
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "::1" ||
        /^192\.168\./.test(host) ||
        /^10\./.test(host);
      if (isLocal) {
        allowed = true;
        reason = "local-dev";
      } else {
        allowed = (this.cfg.allowedHosts || []).some((p) => DomainGuard.matchHost(host, p));
        reason = allowed ? "ok" : "host-not-allowed";
      }
    }

    this.result = { allowed, host, protocol, reason };
    if (this.cfg.debug) {
      console.log(
        "%c[DOMAIN] " + (allowed ? "✔ allowed" : "✘ blocked") + " → " + (host || "(file)"),
        "color:" + (allowed ? "#34d399" : "#f87171")
      );
    }
    return this.result;
  }

  /** 若未授权：弹遮罩 + 倒计时 + 自动跳转。返回是否被锁 */
  guard(hooks) {
    const cb = hooks || {};
    const res = this.check();
    if (res.allowed) return false;

    this.locked = true;
    const delay = Math.max(0, this.cfg.redirectDelayMs || 0);
    const started = Date.now();

    if (cb.onLock) cb.onLock({ host: res.host, delay, redirectUrl: this.cfg.redirectUrl });

    this._timer = setInterval(() => {
      const left = Math.max(0, delay - (Date.now() - started));
      if (cb.onTick) cb.onTick(Math.ceil(left / 1000), left);
      if (left <= 0) {
        clearInterval(this._timer);
        this._timer = null;
        this.redirect();
      }
    }, 150);

    // 兜底：即使定时器被节流，也保证跳转
    this._redirectTimer = setTimeout(() => this.redirect(), delay + 500);
    return true;
  }

  redirect() {
    const url = this.cfg.redirectUrl;
    if (!url) return;
    try {
      location.replace(url);
    } catch (e) {
      location.href = url;
    }
  }

  /** 立即跳（遮罩上的按钮用） */
  goNow() {
    this.redirect();
  }
}

export default DomainGuard;
