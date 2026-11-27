/**
 * SERPINA: EMERALD SERPENT · 广告位配置（预留，随时可开）
 * ------------------------------------------------------------------
 * 现在没有广告账号 → enabled:false。所有广告调用都会自动降级成
 * 「不发广告、不阻塞」：复活直接生效、翻倍直接到账、插屏直接跳过
 * （src/core/ads.js + src/sdk/gamesdk.js 已经把这条降级路径写好）。
 *
 * 拿到账号后只改三处：
 *   1) enabled: true
 *   2) provider: "poki" | "crazygames" | "custom"
 *   3) 各广告位的 id（平台后台给的 ad unit id）
 * 其余代码一行都不用动。
 *
 * 本作广告位（蛇的克制投放）：
 *   rewardedRevive  激励视频：撞墙/咬到自己后原地复活一次（每局限 1 次）
 *   doubleScore     激励视频：结算页把本局分数与金币 ×2
 *   afterLevel      插屏：每通关 2 个关卡插一次（结算页关闭后触发）
 *   menuBanner      横幅：主菜单底部预留 320×100 位
 *
 * doubleReward / lowCoinRescue 是供体项目遗留名，此处作为同义别名保留，
 * 方便 main.js 迁移期间不报错；新版本请直接用上面的蛇语义名字。
 */

export const ADS_CONFIG = {
  enabled: false, // ← 拿到账号改 true

  // none | mock | poki | crazygames | custom
  // mock = 本地假广告（走一次遮罩，方便联调暂停 / 静音逻辑）
  provider: "mock",
  testMode: true,
  debug: true,

  global: {
    pauseGameDuringAd: true,
    muteAudioDuringAd: true,
    fillTimeoutMs: 9000,
    simulateMs: 1300
  },

  placements: {
    rewardedRevive: {
      format: "rewarded", id: "", enabled: true,
      maxPerRun: 1, cooldownMs: 0
    },
    doubleScore: {
      format: "rewarded", id: "", enabled: true,
      maxPerRun: 1, cooldownMs: 0, multiplier: 2
    },
    afterLevel: {
      format: "interstitial", id: "", enabled: true,
      everyNPlays: 2, cooldownMs: 90000
    },
    menuBanner: {
      format: "banner", id: "", enabled: true,
      slot: "menu-bottom", width: 320, height: 100
    },

    /* ---- 兼容别名（同上两条，勿在新代码里使用） ---- */
    lowCoinRescue: {
      format: "rewarded", id: "", enabled: false,
      maxPerRun: 1, cooldownMs: 0, rewardCoin: 0
    },
    doubleReward: {
      format: "rewarded", id: "", enabled: false,
      maxPerRun: 1, cooldownMs: 0, multiplier: 2
    }
  },

  providerConfig: {
    poki: {
      sdkUrl: "https://game-cdn.poki.com/scripts/v2/poki-sdk.js",
      gameId: ""
    },
    crazygames: {
      sdkUrl: "https://sdk.crazygames.com/crazygames-sdk-v3.js"
    },
    custom: {
      scriptUrl: "",
      adapterGlobal: "GameAdAdapter"
    }
  },

  mockTextKey: "ad_playing"
};

export default ADS_CONFIG;
