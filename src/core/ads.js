/**
 * 广告桥（游戏侧唯一入口）
 * ------------------------------------------------------------------
 * 游戏只认这一层，永远不直接摸 window.GameSDK.ads：
 *   - 接了 SDK 且 config/ads.config.js 里 enabled=true → 真广告；
 *   - 没接 SDK / 未启用 → 全部「静默通过」，复活直接成功、插屏直接跳过。
 *
 * 所以现在（没有广告账号）也能完整跑通流程，接账号时只改 config/ads.config.js。
 */

export class AdsBridge {
  constructor(config, i18n) {
    this.cfg = config || {};
    this.i18n = i18n;
    this.sdk = (typeof window !== "undefined" && window.GameSDK) || null;
    this.hooks = {};
    this._inited = false;
  }

  /** 由 main.js 调用：绑定游戏自己的广告遮罩 + 暂停/静音钩子 */
  init(hooks) {
    this.hooks = hooks || {};
    if (!this.sdk || !this.sdk.ads) return this;
    const ads = this.sdk.ads;

    ads.bindOverlay({
      show: (text) => {
        if (this.hooks.onOverlayShow) this.hooks.onOverlayShow(text || this.i18n.t("ad_playing"));
      },
      hide: () => {
        if (this.hooks.onOverlayHide) this.hooks.onOverlayHide();
      }
    });

    ads.onAdStart = () => {
      if (this.hooks.onStart) this.hooks.onStart();
    };
    ads.onAdEnd = () => {
      if (this.hooks.onEnd) this.hooks.onEnd();
    };
    this._inited = true;
    return this;
  }

  /** SDK 的广告模块是否真的可用（已启用 + provider 就绪） */
  get ready() {
    return !!(this.sdk && this.sdk.ads && this.sdk.ads.enabled);
  }

  canShow(name) {
    if (!this.ready) return false;
    try {
      return !!this.sdk.ads.canShow(name);
    } catch (e) {
      return false;
    }
  }

  /** 激励视频：true = 看完可以发奖（未启用时直接 true，保证流程不断） */
  async rewarded(name) {
    if (!this.canShow(name)) return true;
    try {
      return (await this.sdk.ads.showRewarded(name)) === true;
    } catch (e) {
      return true;
    }
  }

  /** 插屏：无论成功失败都不阻塞游戏 */
  async interstitial(name, ctx) {
    if (!this.canShow(name)) return false;
    try {
      return !!(await this.sdk.ads.showInterstitial(name, ctx || {}));
    } catch (e) {
      return false;
    }
  }

  /** 每局开始（SDK 内部用来算 maxPerRun） */
  resetRun() {
    if (this.sdk && this.sdk.ads && this.sdk.ads.resetRun) this.sdk.ads.resetRun();
  }

  /** 每过一关（SDK 内部用来算 everyNLevels 插屏） */
  onLevelCleared() {
    if (this.sdk && this.sdk.ads && this.sdk.ads.onLevelCleared) this.sdk.ads.onLevelCleared();
  }
}

export default AdsBridge;
