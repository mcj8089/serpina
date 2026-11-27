/**
 * SERPINA · 音频引擎
 * ------------------------------------------------------------------
 * 负责 AudioContext、总线（音乐 / 音效 / 温室空间感）、循环 BGM 与全部 SFX。
 * 所有 WAV 由 tools/gen_audio.py 原创合成，不含任何原作音频资源。
 *
 * 与上层约定：
 *   unlock()      首次用户手势后调用，返回是否真正可播放
 *   loadAll()     后台批量解码（不阻塞首屏）
 *   playSfx()     一次性音效，支持 volume / rate / pan / when / throttleMs
 *   playBgm()     循环背景音乐，同名不会重启
 *   turn()        转向辅助（蛇每改一次方向）
 *   eat(step)     进食辅助（音高随成长进度微微升高）
 *   death(cause)  死亡辅助（撞墙 / 撞自己 / 障碍 / BOSS / 毒池 分层）
 *
 * 缺文件一律静默降级：fetch 失败只打一条 warn，播放时 buffers 里没有就直接返回。
 *
 * file:// 双击版（dist/）：Chrome 禁止 fetch 本地文件，因此自动切到「媒体元素模式」，
 * 用 <audio> 直接播 assets/audio/*.wav（音量走 master×bus，无混响/声像），功能不丢。
 */

/* SFX 名单 = docs/serpina-contract.md §8，与 tools/gen_audio.py 一一对应 */
const SFX_NAMES = [
  "ui_click", "ui_hover", "ui_back", "ui_open", "ui_error",
  "turn", "eat", "berry", "beetle", "blight",
  "powerup", "slow", "magnet", "phase", "ghost",
  "die", "wall_hit", "self_hit",
  "boss_roar", "boss_hit", "boss_dash", "boss_down",
  "level_clear", "level_fail", "unlock", "speedup",
  "share_pop", "copy", "pause", "resume",
  "coin", "tick"
];

const BGM_NAMES = [
  "menu_theme", "greenhouse", "twilight", "night", "boss_theme", "results_theme"
];

const AUDIO_BASE = "assets/audio/";

/* file:// 下 fetch 一律被 CORS 拦死，改走 <audio> 元素 */
const IS_FILE_PROTOCOL = typeof location !== "undefined" && location.protocol === "file:";
/* 同一音效最多同时播放的媒体元素个数（连打方向时不堆爆） */
const EL_POOL = 3;

/* 同一音效在该毫秒数内重复触发会被丢弃：贪吃蛇连打方向 / 连续进食时不爆音 */
const DEFAULT_THROTTLE = {
  turn: 55,
  eat: 55,
  berry: 60,
  beetle: 60,
  blight: 70,
  tick: 80,
  coin: 55,
  boss_hit: 45,
  ui_hover: 90,
  speedup: 180
};

/**
 * 生成一段「湿润温室」冲激响应：短、干、带一点木质与玻璃的早期反射。
 * 与水下混响的区别 —— 尾巴更短（衰减更快）、_send 更弱_，
 * 只给蛇信与果实碎裂一点空间感，不把画面糊成一团。
 */
function makeImpulse(ctx, seconds = 0.78, decay = 5.6) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, length, rate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.5;
    }
    /* 早期反射：玻璃暖房骨架 + 苔石，间隔比金属舱体更短、更密、更轻 */
    for (let k = 1; k <= 4; k++) {
      const idx = Math.floor((rate * 0.007 * k) / (c === 0 ? 1 : 1.09));
      if (idx < length) data[idx] += 0.16 / k;
    }
  }
  return buf;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.buffers = new Map();
    this.volumes = { master: 0.85, music: 0.55, sfx: 0.85 };
    this.adMuted = false;
    this.bgm = null;
    this.pendingBgm = "";
    this.loaded = false;
    this.loadPromise = null;
    this.lastPlay = new Map();
    this.elMode = IS_FILE_PROTOCOL;
    this.elPool = new Map();
    this.elBgmCache = new Map();
    this.elBgm = null;
    this.elBgmBase = 1;
    this._initGraph();
    /* 没有 WebAudio 的浏览器也走媒体元素，至少声音不丢 */
    if (!this.ctx) this.elMode = true;
  }

  _initGraph() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      console.warn("[audio] WebAudio unavailable");
      return;
    }
    try {
      this.ctx = new Ctor();
    } catch (err) {
      console.warn("[audio] context failed", err);
      return;
    }
    const ctx = this.ctx;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 20;
    this.compressor.ratio.value = 3.2;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.2;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.volumes.master;

    /* 温室音色：只做一层很轻的高频柔化（玻璃与叶片吃掉的极高频），
       不像海水那样把 15kHz 以下全压掉 —— 蛇信与果实要有空气感。 */
    this.canopyLP = ctx.createBiquadFilter();
    this.canopyLP.type = "lowpass";
    this.canopyLP.frequency.value = 17400;
    this.canopyLP.Q.value = 0.3;

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.volumes.music;
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = this.volumes.sfx;

    this.musicGain.connect(this.canopyLP);
    this.sfxGain.connect(this.canopyLP);
    this.canopyLP.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    this.convolver = ctx.createConvolver();
    try {
      this.convolver.buffer = makeImpulse(ctx, 0.78, 5.6);
    } catch (err) {
      this.convolver = null;
    }
    if (this.convolver) {
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.13;
      this.reverbReturn = ctx.createGain();
      this.reverbReturn.gain.value = 0.34;
      this.sfxGain.connect(this.reverbSend);
      this.musicGain.connect(this.reverbSend);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(this.reverbReturn);
      this.reverbReturn.connect(this.canopyLP);
    }
  }

  get ready() {
    return !!this.ctx;
  }

  now() {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  async unlock() {
    if (this.elMode) {
      if (this.pendingBgm) {
        const n = this.pendingBgm;
        this.pendingBgm = "";
        this.playBgm(n);
      } else if (this.elBgm) {
        const p = this.elBgm.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
      return true;
    }
    if (!this.ctx) return false;
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch (err) {
        return false;
      }
    }
    return this.ctx.state === "running";
  }

  async suspend() {
    if (this.elMode) {
      if (this.elBgm) this.elBgm.pause();
      return;
    }
    if (!this.ctx || this.ctx.state !== "running") return;
    try {
      await this.ctx.suspend();
    } catch (err) {
      /* ignore */
    }
  }

  async resume() {
    if (this.elMode) {
      if (this.elBgm && this.elBgm.paused && !this.adMuted) {
        const p = this.elBgm.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
      return;
    }
    if (!this.ctx || this.ctx.state !== "suspended") return;
    try {
      await this.ctx.resume();
    } catch (err) {
      /* ignore */
    }
  }

  setAdMuted(on) {
    this.adMuted = !!on;
    this._applyMaster();
  }

  /**
   * 接受 { master, music, sfx }，也兼容存档里的 { bgm } 写法。
   * 任一字段缺失就保持原值，非法值夹到 0~1。
   */
  setVolumes(v) {
    const p = v || {};
    if (p.master != null) this.volumes.master = clamp(p.master, 0, 1);
    const music = p.music != null ? p.music : p.bgm;
    if (music != null) this.volumes.music = clamp(music, 0, 1);
    if (p.sfx != null) this.volumes.sfx = clamp(p.sfx, 0, 1);
    if (this.elMode) {
      this._applyElVolumes();
      return;
    }
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(this.volumes.music, t, 0.04);
    this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, t, 0.04);
    this._applyMaster();
  }

  _applyMaster() {
    if (this.elMode) {
      this._applyElVolumes();
      return;
    }
    if (!this.ctx) return;
    const target = this.adMuted ? 0.0001 : Math.max(0.0001, this.volumes.master);
    try {
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
    } catch (err) {
      /* ignore */
    }
  }

  /* ------------------------ 媒体元素模式（file://） ------------------------ */

  _elLevel(bus, base) {
    const master = this.adMuted ? 0 : clamp(this.volumes.master, 0, 1);
    const level = clamp(this.volumes[bus], 0, 1);
    return clamp(master * level * clamp(base == null ? 1 : base, 0, 1), 0, 1);
  }

  _applyElVolumes() {
    if (this.elBgm) this.elBgm.volume = this._elLevel("music", this.elBgmBase || 1);
    for (const pool of this.elPool.values()) {
      for (const el of pool) el.volume = this._elLevel("sfx", el._serpBase || 0.8);
    }
  }

  _freeEl(name) {
    let pool = this.elPool.get(name);
    if (!pool) {
      pool = [];
      this.elPool.set(name, pool);
    }
    let el = pool.find((e) => e.paused || e.ended);
    if (!el && pool.length < EL_POOL) {
      el = new Audio(AUDIO_BASE + name + ".wav");
      el.preload = "auto";
      pool.push(el);
    }
    return el || null;
  }

  _playSfxEl(name, o) {
    const throttle = o.throttleMs == null ? DEFAULT_THROTTLE[name] : o.throttleMs;
    const now = performance.now();
    if (throttle && !o.when) {
      const last = this.lastPlay.get(name) || 0;
      if (now - last < throttle) return null;
      this.lastPlay.set(name, now);
    }
    const el = this._freeEl(name);
    if (!el) return null;
    el._serpBase = o.volume == null ? 0.8 : clamp(o.volume, 0, 1);
    try {
      el.playbackRate = o.rate || 1;
      el.volume = this._elLevel("sfx", el._serpBase);
      el.currentTime = 0;
    } catch (err) {
      /* 元数据还没就绪时仍可 play() */
    }
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        const pool = this.elPool.get(name);
        if (pool) {
          const i = pool.indexOf(el);
          if (i >= 0) pool.splice(i, 1);
        }
      });
    }
    return el;
  }

  _playBgmEl(name, o) {
    const volume = o.volume == null ? 1 : clamp(o.volume, 0, 1);
    if (this.elBgm && this.elBgm._serpName === name) {
      this.elBgmBase = volume;
      this.elBgm.volume = this._elLevel("music", volume);
      return this.elBgm;
    }
    this._stopBgmEl();
    /* 同一首只建一个元素并缓存复用：切来切去不重新下载，也不会中止请求 */
    let el = this.elBgmCache.get(name);
    if (!el) {
      el = new Audio(AUDIO_BASE + name + ".wav");
      el.loop = true;
      el.preload = "auto";
      el._serpName = name;
      this.elBgmCache.set(name, el);
    }
    el.volume = 0;
    this.elBgm = el;
    this.elBgmBase = volume;
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        /* 手势未到 / 缺文件：保持 silent，后续 unlock() 会重试 */
        if (this.elBgm === el) this.elBgm = null;
      });
    }
    /* 手动淡入（file:// 无 AudioParam，用 setInterval 推 volume） */
    const steps = Math.max(1, Math.round((o.fadeMs == null ? 900 : o.fadeMs) / 60));
    let i = 0;
    const timer = setInterval(() => {
      i++;
      if (this.elBgm !== el) {
        clearInterval(timer);
        return;
      }
      el.volume = this._elLevel("music", (volume * i) / steps);
      if (i >= steps) clearInterval(timer);
    }, 60);
    return el;
  }

  _stopBgmEl() {
    const el = this.elBgm;
    this.elBgm = null;
    if (!el) return;
    try {
      /* 只暂停、不清 src：清了会让正在下载的 wav 记一条失败请求 */
      el.pause();
    } catch (err) {
      /* ignore */
    }
  }

  loadAll() {
    if (this.elMode) {
      /* 媒体元素模式：<audio> 自带下载，不需要 fetch + decodeAudioData */
      this.loaded = true;
      this.loadPromise = Promise.resolve();
      if (this.pendingBgm) {
        const n = this.pendingBgm;
        this.pendingBgm = "";
        this.playBgm(n);
      }
      return this.loadPromise;
    }
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this._loadAll();
    return this.loadPromise;
  }

  async _loadAll() {
    const ctx = this.ctx;
    if (!ctx) return;
    /* 首屏只需要菜单主题与温室环境乐，其余排队后台解码 */
    const queue = [{ name: "menu_theme", bgm: true }, { name: "greenhouse", bgm: true }];
    const priority = [
      "ui_click", "turn", "eat", "die", "wall_hit", "self_hit",
      "powerup", "coin", "level_clear", "pause", "resume"
    ];
    for (const n of priority) queue.push({ name: n, bgm: false });
    for (const n of SFX_NAMES) {
      if (!priority.includes(n)) queue.push({ name: n, bgm: false });
    }
    for (const n of BGM_NAMES) {
      if (n !== "menu_theme" && n !== "greenhouse") queue.push({ name: n, bgm: true });
    }

    const load = async ({ name, bgm }) => {
      try {
        const res = await fetch(AUDIO_BASE + name + ".wav", { cache: "force-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const buf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        this.buffers.set(name, decoded);
        if (bgm && this.pendingBgm === name) {
          this.pendingBgm = "";
          this.playBgm(name);
        }
      } catch (err) {
        console.warn("[audio] missing sound", name, err.message || err);
      }
    };

    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const item = queue[next++];
        await load(item);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    this.loaded = true;
  }

  /* ------------------------------ SFX ------------------------------ */
  playSfx(name, opts) {
    const o = opts || {};
    if (this.elMode) return this._playSfxEl(name, o);
    if (!this.ctx) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const now = this.ctx.currentTime;
    const throttle = o.throttleMs == null ? DEFAULT_THROTTLE[name] : o.throttleMs;
    if (throttle && !o.when) {
      const last = this.lastPlay.get(name) || 0;
      if (now - last < throttle / 1000) return null;
      this.lastPlay.set(name, now);
    }
    const when = Math.max(now, Number(o.when) || now);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate || 1;
    const gain = this.ctx.createGain();
    gain.gain.value = o.volume == null ? 0.8 : o.volume;
    let node = src;
    if (o.pan != null && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      src.connect(gain);
      gain.connect(p);
      node = p;
    } else {
      src.connect(gain);
    }
    node.connect(this.sfxGain);
    src.start(when);
    return src;
  }

  /* --------------------------- 蛇语义辅助 --------------------------- */

  /** 转向：鳞片擦过苔面的短促摩擦声，音高随转向方向微微变化 */
  turn(dir, pan) {
    const up = dir === "up";
    const down = dir === "down";
    this.playSfx("turn", {
      volume: 0.3,
      rate: up ? 1.08 : down ? 0.93 : 1,
      pan
    });
  }

  /**
   * 进食。step = 本关已吃食物数（也接受 { step, kind, pan } 形式）。
   * 音高随成长缓步上行（上限 +5 个半音），稀有食物用各自的专属采样。
   */
  eat(step, opts) {
    const o = opts || {};
    const n = Number(Number.isFinite(step) ? step : (step && step.step) || 0);
    const kind = o.kind || (step && step.kind) || "fruit";
    const name =
      kind === "berry" ? "berry" :
      kind === "beetle" ? "beetle" :
      kind === "blight" ? "blight" : "eat";
    const semitone = Math.min(5, Math.floor(Math.max(0, n) / 5));
    this.playSfx(name, {
      volume: kind === "blight" ? 0.42 : 0.46,
      rate: Math.pow(2, semitone / 12) * (0.985 + Math.random() * 0.03),
      pan: o.pan
    });
    if (n > 0 && n % 5 === 0 && kind !== "blight") {
      /* 每 5 个食物提速一次 —— 与 engine 的 speedUp 事件同频，给一点亮色 */
      this.playSfx("speedup", { volume: 0.3, when: this.now() + 0.06 });
    }
  }

  /**
   * 死亡。cause = "wall"|"self"|"obstacle"|"boss"|"poison"。
   * 底层一律铺 die（躯体瘫软），上面叠对应的撞击层。
   */
  death(cause, pan) {
    const c = String(cause || "wall").toLowerCase();
    this.playSfx("die", { volume: 0.62, rate: 0.97, pan });
    if (c === "wall" || c === "obstacle") {
      this.playSfx("wall_hit", { volume: 0.5, rate: c === "obstacle" ? 0.9 : 1, pan, when: this.now() + 0.05 });
    } else if (c === "self") {
      this.playSfx("self_hit", { volume: 0.5, pan, when: this.now() + 0.05 });
    } else if (c === "boss" || c === "poison") {
      this.playSfx("boss_hit", { volume: 0.52, rate: 0.8, pan, when: this.now() + 0.05 });
    }
  }

  /* ------------------------------ BGM ------------------------------ */
  playBgm(name, opts) {
    const o = opts || {};
    if (this.elMode) return this._playBgmEl(name, o);
    if (!this.ctx) return;
    const fade = o.fadeMs == null ? 900 : o.fadeMs;
    const volume = o.volume == null ? 1 : o.volume;
    if (!this.buffers.has(name)) {
      this.pendingBgm = name;
      return;
    }
    if (this.bgm && this.bgm.name === name) {
      if (this.bgm.gain) {
        this.bgm.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.08);
      }
      return;
    }
    const buf = this.buffers.get(name);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, volume), now + fade / 1000);
    src.connect(gain);
    gain.connect(this.musicGain);
    src.start(now + 0.03);

    const old = this.bgm;
    this.bgm = { src, gain, name };
    if (old) this._fadeOutBgm(old, Math.min(700, fade));
  }

  _fadeOutBgm(old, fadeMs) {
    if (!old || !old.gain) return;
    try {
      const t = this.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setTargetAtTime(0.0001, t, Math.max(0.03, fadeMs / 3500));
      setTimeout(() => {
        try {
          old.src.stop();
          old.src.disconnect();
          old.gain.disconnect();
        } catch (err) {
          /* ignore */
        }
      }, fadeMs + 260);
    } catch (err) {
      /* ignore */
    }
  }

  stopBgm(fadeMs = 600) {
    this.pendingBgm = "";
    if (this.elMode) {
      this._stopBgmEl();
      return;
    }
    if (!this.bgm) return;
    const old = this.bgm;
    this.bgm = null;
    this._fadeOutBgm(old, fadeMs);
  }
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export { SFX_NAMES, BGM_NAMES, DEFAULT_THROTTLE };
export default AudioEngine;
