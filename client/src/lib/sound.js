/**
 * АМПЕРИЯ — звуковые эффекты (SFX) на WebAudio без внешних файлов.
 *
 * Чистый ESM. Никаких обращений к DOM/AudioContext на этапе импорта:
 * контекст создаётся лениво — при первом вызове `initSound()` или `playSound()`
 * (то есть после пользовательского жеста). Если WebAudio недоступен,
 * все функции безопасно превращаются в no-op и ничего не пишут в консоль.
 *
 * Граф: голоса → master gain → DynamicsCompressor → destination.
 *
 * Публичный API:
 *   initSound()               → boolean (удалось ли получить/разбудить контекст)
 *   playSound(name)           → boolean (был ли запланирован звук)
 *   setSoundEnabled(bool)     → boolean (текущее состояние)
 *   setSoundVolume(0..1)      → number  (текущая громкость)
 *   isSoundEnabled()          → boolean
 *   getSoundVolume()          → number
 *   isSoundReady()            → boolean (контекст создан и не закрыт)
 *   SOUND_NAMES               → readonly string[]
 */

export const SOUND_NAMES = Object.freeze([
  'click',
  'hover',
  'place',
  'wire',
  'upgrade',
  'demolish',
  'research',
  'cash',
  'error',
  'win',
  'lose',
  'peak',
  'join',
  'start',
]);

const DEFAULT_VOLUME = 0.7;
const MAX_CONCURRENT = 8; // одновременно звучащих «событий» (не считая приоритетных)
const MAX_TRACKED_SOURCES = 96;
const MASTER_SMOOTHING = 0.08; // сек, плавное изменение громкости

/** Минимальный интервал между одинаковыми звуками, сек (защита от «пулемёта»). */
const RATE_LIMIT = {
  hover: 0.05,
  click: 0.03,
  place: 0.05,
  wire: 0.05,
  upgrade: 0.06,
  demolish: 0.06,
  research: 0.12,
  cash: 0.07,
  error: 0.14,
  win: 0.45,
  lose: 0.45,
  peak: 0.25,
  join: 0.09,
  start: 0.35,
  default: 0.025,
};

/** Важные звуки не отбрасываются лимитом полифонии. */
const PRIORITY = new Set(['win', 'lose', 'start', 'research', 'peak', 'error']);

/* ────────────────────────────── Состояние модуля ────────────────────────────── */

let ctx = null;
let master = null;
let noiseBuffer = null;
let noiseOwner = null;

let enabled = true;
let volume = DEFAULT_VOLUME;

let liveSources = []; // { src, stopAt }
let activeEvents = []; // { endsAt }
const lastPlayed = new Map();

/* ────────────────────────────── Утилиты WebAudio ────────────────────────────── */

function getAudioCtor() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  if (!g) return null;
  return g.AudioContext || g.webkitAudioContext || null;
}

function nowOf(c) {
  const t = c && typeof c.currentTime === 'number' ? c.currentTime : 0;
  return Number.isFinite(t) && t > 0 ? t : 0;
}

function cancelParam(param, now) {
  try {
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
    else if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
  } catch {
    try {
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
    } catch {
      /* ignore */
    }
  }
}

function resumeContext(c) {
  try {
    if (c.state === 'suspended' && typeof c.resume === 'function') {
      const p = c.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

function getContext() {
  if (ctx && ctx.state !== 'closed') return ctx;

  ctx = null;
  master = null;
  noiseBuffer = null;
  noiseOwner = null;

  const Ctor = getAudioCtor();
  if (!Ctor) return null;

  try {
    const c = new Ctor();
    if (!c || typeof c.createGain !== 'function') return null;

    const m = c.createGain();
    m.gain.value = enabled ? volume : 0;

    let comp = null;
    try {
      if (typeof c.createDynamicsCompressor === 'function') {
        comp = c.createDynamicsCompressor();
        if (comp.threshold) comp.threshold.value = -18;
        if (comp.knee) comp.knee.value = 20;
        if (comp.ratio) comp.ratio.value = 8;
        if (comp.attack) comp.attack.value = 0.003;
        if (comp.release) comp.release.value = 0.2;
      }
    } catch {
      comp = null;
    }

    if (comp) {
      try {
        m.connect(comp);
        comp.connect(c.destination);
      } catch {
        comp = null;
      }
    }
    if (!comp) {
      try {
        m.connect(c.destination);
      } catch {
        return null;
      }
    }

    ctx = c;
    master = m;
    lastPlayed.clear();
    liveSources = [];
    activeEvents = [];
    return c;
  } catch {
    ctx = null;
    master = null;
    return null;
  }
}

function trackSource(src, stopAt) {
  liveSources.push({ src, stopAt });
  if (liveSources.length > MAX_TRACKED_SOURCES) {
    liveSources.splice(0, liveSources.length - MAX_TRACKED_SOURCES);
  }
}

function prune(now) {
  if (liveSources.length > 0) {
    liveSources = liveSources.filter((item) => item.stopAt > now);
  }
  if (activeEvents.length > 0) {
    activeEvents = activeEvents.filter((item) => item.endsAt > now);
  }
}

function stopAllVoices(now) {
  for (const item of liveSources) {
    try {
      item.src.stop(now);
    } catch {
      try {
        item.src.stop();
      } catch {
        /* ignore */
      }
    }
  }
  liveSources = [];
}

/* ────────────────────────────── Синтез голосов ────────────────────────────── */

/** Частота MIDI-ноты: 69 → 440 Гц (A4). */
function midi(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function createKit(c, now) {
  const kit = {
    c,
    now,
    dest: master || c.destination,
    end: now,
    sources: [],
  };
  kit.tone = (opts) => playTone(kit, opts);
  kit.noise = (opts) => playNoise(kit, opts);
  return kit;
}

/**
 * Тон с огибающей: атака → экспоненциальный спад до тишины.
 * `f1` включает плавный sweep от `f0` к `f1`.
 */
function playTone(kit, opts = {}) {
  const c = kit.c;
  const at = Math.max(0, finiteOr(opts.at, 0));
  const t0 = kit.now + at;
  const dur = Math.max(0.02, finiteOr(opts.dur, 0.1));

  const osc = c.createOscillator();
  const gain = c.createGain();
  if (!osc || !gain || !osc.frequency || !gain.gain) return 0;

  try {
    osc.type = opts.type || 'sine';
  } catch {
    /* некоторые типы могут не поддерживаться — оставляем sine */
  }

  const f0 = Math.max(20, finiteOr(opts.f0, 440));
  const f1 = Math.max(20, finiteOr(opts.f1, f0));
  osc.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) {
    const sweep = Math.max(0.02, Math.min(dur, finiteOr(opts.sweep, dur)));
    osc.frequency.exponentialRampToValueAtTime(f1, t0 + sweep);
  }
  if (opts.detune != null && osc.detune && typeof osc.detune.setValueAtTime === 'function') {
    osc.detune.setValueAtTime(finiteOr(opts.detune, 0), t0);
  }

  const peak = Math.max(0.0004, finiteOr(opts.gain, 0.08));
  const attack = Math.max(0.002, Math.min(finiteOr(opts.attack, 0.005), dur * 0.5));
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  osc.connect(gain);
  gain.connect(kit.dest);

  const stopAt = t0 + dur + 0.03;
  osc.start(t0);
  osc.stop(stopAt);

  kit.sources.push(osc);
  trackSource(osc, stopAt);
  if (stopAt > kit.end) kit.end = stopAt;
  return stopAt;
}

function getNoiseBuffer(c) {
  if (noiseBuffer && noiseOwner === c) return noiseBuffer;
  if (typeof c.createBuffer !== 'function') return null;
  const rate = Math.max(8000, finiteOr(c.sampleRate, 44100));
  const length = Math.max(1, Math.floor(rate * 0.6));
  const buf = c.createBuffer(1, length, rate);
  if (!buf || typeof buf.getChannelData !== 'function') return null;
  const data = buf.getChannelData(0);
  if (!data || typeof data.length !== 'number') return null;
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  noiseOwner = c;
  return buf;
}

/** Шумовой «удар»/«вжух»: bufferSource → biquad-фильтр → огибающая. */
function playNoise(kit, opts = {}) {
  const c = kit.c;
  if (typeof c.createBufferSource !== 'function') return 0;
  const buf = getNoiseBuffer(c);
  if (!buf) return 0;

  const at = Math.max(0, finiteOr(opts.at, 0));
  const t0 = kit.now + at;
  const dur = Math.max(0.02, finiteOr(opts.dur, 0.15));

  const src = c.createBufferSource();
  const gain = c.createGain();
  if (!src || !gain || !gain.gain) return 0;
  src.buffer = buf;

  let tail = src;
  let filter = null;
  try {
    if (typeof c.createBiquadFilter === 'function') {
      filter = c.createBiquadFilter();
      if (filter) {
        filter.type = opts.filter || 'lowpass';
        const f0 = Math.max(30, finiteOr(opts.f0, 900));
        const f1 = Math.max(30, finiteOr(opts.f1, f0));
        filter.frequency.setValueAtTime(f0, t0);
        if (f1 !== f0) filter.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
        if (filter.Q) filter.Q.setValueAtTime(finiteOr(opts.q, 0.8), t0);
        src.connect(filter);
        tail = filter;
      }
    }
  } catch {
    filter = null;
    tail = src;
  }

  const peak = Math.max(0.0004, finiteOr(opts.gain, 0.08));
  const attack = Math.max(0.002, Math.min(finiteOr(opts.attack, 0.004), dur * 0.5));
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  tail.connect(gain);
  gain.connect(kit.dest);

  const stopAt = t0 + dur + 0.03;
  try {
    src.start(t0, Math.random() * 0.3);
  } catch {
    try {
      src.start(t0);
    } catch {
      return 0;
    }
  }
  try {
    src.stop(stopAt);
  } catch {
    /* ignore */
  }

  kit.sources.push(src);
  trackSource(src, stopAt);
  if (stopAt > kit.end) kit.end = stopAt;
  return stopAt;
}

/* ────────────────────────────── Рецепты звуков ────────────────────────────── */

const BUILDERS = {
  /** Короткий мягкий тик. */
  click(k) {
    k.tone({ type: 'triangle', f0: 1040, f1: 760, dur: 0.055, gain: 0.085, attack: 0.002 });
    k.tone({ type: 'sine', f0: 2080, f1: 1900, dur: 0.028, gain: 0.03, attack: 0.002 });
  },

  /** Очень тихий высокий тик. */
  hover(k) {
    k.tone({ type: 'sine', f0: 2600, f1: 2200, dur: 0.032, gain: 0.022, attack: 0.002 });
  },

  /** Низкий удар + восходящий тон. */
  place(k) {
    k.tone({ type: 'sine', f0: 150, f1: 52, dur: 0.22, gain: 0.24, attack: 0.004 });
    k.noise({ filter: 'lowpass', f0: 900, f1: 180, dur: 0.1, gain: 0.1, attack: 0.003 });
    k.tone({ type: 'triangle', f0: 196, f1: 392, dur: 0.17, gain: 0.09, at: 0.045, attack: 0.01 });
    k.tone({ type: 'sine', f0: 392, f1: 784, dur: 0.14, gain: 0.045, at: 0.045, attack: 0.01 });
  },

  /** «Зззп» — быстрый свип вверх с шумом. */
  wire(k) {
    k.tone({ type: 'sawtooth', f0: 260, f1: 1400, dur: 0.17, gain: 0.05, attack: 0.012, sweep: 0.13 });
    k.tone({ type: 'square', f0: 130, f1: 700, dur: 0.15, gain: 0.026, at: 0.015, attack: 0.01, sweep: 0.12 });
    k.noise({ filter: 'bandpass', f0: 1100, f1: 3600, q: 1.4, dur: 0.15, gain: 0.06, attack: 0.03 });
  },

  /** Два восходящих тона. */
  upgrade(k) {
    k.tone({ type: 'triangle', f0: midi(76), dur: 0.14, gain: 0.11, attack: 0.005 });
    k.tone({ type: 'sine', f0: midi(83), dur: 0.16, gain: 0.06, attack: 0.005 });
    k.tone({ type: 'triangle', f0: midi(81), dur: 0.16, gain: 0.115, at: 0.085, attack: 0.005 });
    k.tone({ type: 'sine', f0: midi(88), dur: 0.2, gain: 0.06, at: 0.085, attack: 0.005 });
    k.tone({ type: 'sine', f0: midi(93), dur: 0.26, gain: 0.032, at: 0.085, attack: 0.008 });
  },

  /** Низкий шумовой удар. */
  demolish(k) {
    k.noise({ filter: 'lowpass', f0: 800, f1: 110, q: 0.7, dur: 0.3, gain: 0.22, attack: 0.003 });
    k.tone({ type: 'sine', f0: 120, f1: 42, dur: 0.28, gain: 0.22, attack: 0.004 });
    k.tone({ type: 'triangle', f0: 180, f1: 70, dur: 0.12, gain: 0.06, attack: 0.004 });
  },

  /** Арпеджио из 4–5 нот. */
  research(k) {
    [64, 67, 71, 76, 79].forEach((n, i) => {
      k.tone({ type: 'triangle', f0: midi(n), dur: 0.24, gain: 0.095, at: i * 0.07, attack: 0.005 });
      k.tone({ type: 'sine', f0: midi(n + 12), dur: 0.2, gain: 0.035, at: i * 0.07, attack: 0.005 });
    });
    k.tone({ type: 'sine', f0: midi(88), dur: 0.5, gain: 0.05, at: 0.36, attack: 0.02 });
  },

  /** Звонкий короткий «дзынь» из высоких синусов. */
  cash(k) {
    k.tone({ type: 'sine', f0: 1318.51, dur: 0.16, gain: 0.08, attack: 0.002 });
    k.tone({ type: 'sine', f0: 1760, dur: 0.18, gain: 0.07, at: 0.035, attack: 0.002 });
    k.tone({ type: 'sine', f0: 2637.02, dur: 0.22, gain: 0.045, at: 0.07, attack: 0.002 });
    k.tone({ type: 'triangle', f0: 880, dur: 0.1, gain: 0.04, attack: 0.002 });
  },

  /** Низкий двойной бип. */
  error(k) {
    k.tone({ type: 'square', f0: 155, dur: 0.1, gain: 0.055, attack: 0.004 });
    k.tone({ type: 'triangle', f0: 77.5, dur: 0.1, gain: 0.09, attack: 0.004 });
    k.tone({ type: 'square', f0: 123.5, dur: 0.14, gain: 0.055, at: 0.13, attack: 0.004 });
    k.tone({ type: 'triangle', f0: 61.7, dur: 0.14, gain: 0.09, at: 0.13, attack: 0.004 });
  },

  /** Торжественное восходящее арпеджио с финальным аккордом. */
  win(k) {
    [72, 76, 79, 84, 88].forEach((n, i) => {
      const at = i * 0.1;
      k.tone({ type: 'triangle', f0: midi(n), dur: 0.32, gain: 0.1, at, attack: 0.006 });
      k.tone({ type: 'sine', f0: midi(n + 12), dur: 0.26, gain: 0.04, at, attack: 0.006 });
    });
    [48, 60, 64, 67, 72].forEach((n, i) => {
      k.tone({ type: 'triangle', f0: midi(n), dur: 0.85, gain: i === 0 ? 0.09 : 0.06, at: 0.52, attack: 0.02 });
    });
    k.tone({ type: 'sine', f0: midi(84), dur: 0.8, gain: 0.04, at: 0.52, attack: 0.02 });
  },

  /** Нисходящая минорная фраза. */
  lose(k) {
    [69, 65, 62, 57].forEach((n, i) => {
      k.tone({
        type: 'triangle',
        f0: midi(n),
        dur: i === 3 ? 0.6 : 0.3,
        gain: 0.105,
        at: i * 0.17,
        attack: 0.012,
      });
    });
    k.tone({ type: 'sine', f0: midi(50), dur: 0.64, gain: 0.08, at: 0.51, attack: 0.015 });
    k.tone({ type: 'sine', f0: midi(45), dur: 0.64, gain: 0.07, at: 0.51, attack: 0.02 });
  },

  /** Энергичный двойной сигнал пика спроса. */
  peak(k) {
    [0, 1].forEach((i) => {
      const at = i * 0.17;
      k.tone({
        type: 'sawtooth',
        f0: midi(i === 0 ? 72 : 74),
        f1: midi(i === 0 ? 79 : 83),
        dur: 0.16,
        gain: 0.05,
        at,
        attack: 0.008,
        sweep: 0.11,
      });
      k.tone({
        type: 'square',
        f0: midi(i === 0 ? 76 : 79),
        dur: 0.07,
        gain: 0.035,
        at: at + 0.085,
        attack: 0.004,
      });
      k.tone({
        type: 'triangle',
        f0: midi(i === 0 ? 84 : 88),
        dur: 0.12,
        gain: 0.09,
        at: at + 0.085,
        attack: 0.004,
      });
    });
  },

  /** «Поп» при входе игрока. */
  join(k) {
    k.tone({ type: 'sine', f0: 540, f1: 140, dur: 0.14, gain: 0.2, attack: 0.003 });
    k.tone({ type: 'triangle', f0: 1080, f1: 540, dur: 0.05, gain: 0.045, attack: 0.002 });
    k.tone({ type: 'sine', f0: 270, f1: 200, dur: 0.1, gain: 0.06, at: 0.02, attack: 0.004 });
  },

  /** «В бой!» — восходящий свип и мажорный аккорд. */
  start(k) {
    k.tone({ type: 'sawtooth', f0: midi(45), f1: midi(57), dur: 0.22, gain: 0.05, attack: 0.02, sweep: 0.18 });
    k.tone({ type: 'triangle', f0: midi(57), f1: midi(72), dur: 0.2, gain: 0.07, at: 0.02, attack: 0.015, sweep: 0.16 });
    [60, 64, 67, 72].forEach((n) => {
      k.tone({ type: 'triangle', f0: midi(n), dur: 0.55, gain: 0.07, at: 0.18, attack: 0.012 });
    });
    [72, 76, 79, 84].forEach((n) => {
      k.tone({ type: 'sine', f0: midi(n), dur: 0.5, gain: 0.035, at: 0.18, attack: 0.014 });
    });
    k.noise({ filter: 'highpass', f0: 1800, f1: 5000, dur: 0.3, gain: 0.04, at: 0.16, attack: 0.06 });
  },
};

/* ────────────────────────────── Публичный API ────────────────────────────── */

/**
 * Создать/разбудить AudioContext. Вызывать по первому пользовательскому жесту.
 * @returns {boolean} удалось ли получить контекст
 */
export function initSound() {
  try {
    if (!enabled) return false;
    const c = getContext();
    if (!c) return false;
    resumeContext(c);
    return true;
  } catch {
    return false;
  }
}

/**
 * Проиграть синтезированный звук по имени. Безопасен всегда.
 * @param {string} name
 * @returns {boolean} был ли запланирован звук
 */
export function playSound(name) {
  try {
    if (!enabled || volume <= 0.0005) return false;
    if (typeof name !== 'string') return false;
    const build = BUILDERS[name];
    if (typeof build !== 'function') return false;

    const c = getContext();
    if (!c) return false;
    resumeContext(c);

    const now = nowOf(c);
    prune(now);

    // Ограничение частоты одинаковых звуков.
    const gap = RATE_LIMIT[name] ?? RATE_LIMIT.default;
    const last = lastPlayed.get(name);
    if (last !== undefined) {
      const delta = now - last;
      if (delta >= 0 && delta < gap) return false;
    }

    // Ограничение полифонии: приоритетные звуки проходят всегда.
    if (!PRIORITY.has(name) && activeEvents.length >= MAX_CONCURRENT) return false;

    lastPlayed.set(name, now);

    const kit = createKit(c, now);
    try {
      build(kit);
    } catch {
      return false;
    }
    if (kit.sources.length === 0) return false;

    activeEvents.push({ endsAt: kit.end });
    return true;
  } catch {
    return false;
  }
}

/**
 * Включить/выключить звук. Выключение — мгновенная тишина (master gain = 0,
 * активные голоса останавливаются). Контекст при этом не создаётся.
 * @param {boolean} value
 * @returns {boolean} новое состояние
 */
export function setSoundEnabled(value) {
  try {
    enabled = Boolean(value);
    if (ctx && master && master.gain) {
      const now = nowOf(ctx);
      const g = master.gain;
      cancelParam(g, now);
      if (enabled) {
        const current = Math.max(0, Math.min(1, finiteOr(g.value, 0)));
        g.setValueAtTime(current, now);
        g.linearRampToValueAtTime(volume, now + MASTER_SMOOTHING);
      } else {
        g.setValueAtTime(0, now);
        stopAllVoices(now);
        activeEvents = [];
      }
    }
  } catch {
    /* ignore */
  }
  return enabled;
}

/**
 * Плавно изменить громкость (0..1). Значение вне диапазона обрезается.
 * @param {number} value
 * @returns {number} текущая громкость
 */
export function setSoundVolume(value) {
  const n = Number(value);
  if (Number.isFinite(n)) {
    volume = Math.max(0, Math.min(1, n));
  }
  try {
    if (ctx && master && master.gain && enabled) {
      const now = nowOf(ctx);
      const g = master.gain;
      cancelParam(g, now);
      const current = Math.max(0, Math.min(1, finiteOr(g.value, 0)));
      g.setValueAtTime(current, now);
      g.linearRampToValueAtTime(volume, now + MASTER_SMOOTHING);
    }
  } catch {
    /* ignore */
  }
  return volume;
}

/** @returns {boolean} */
export function isSoundEnabled() {
  return enabled;
}

/** @returns {number} 0..1 */
export function getSoundVolume() {
  return volume;
}

/** @returns {boolean} создан ли уже AudioContext */
export function isSoundReady() {
  return Boolean(ctx && ctx.state !== 'closed');
}

const sound = {
  initSound,
  playSound,
  setSoundEnabled,
  setSoundVolume,
  isSoundEnabled,
  getSoundVolume,
  isSoundReady,
  SOUND_NAMES,
};

export default sound;
