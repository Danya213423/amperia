/**
 * Глобальный Zustand-стор клиента «АМПЕРИЯ».
 * Чистый ESM (без React-хуков); localStorage читается только в браузере.
 */
import { create } from 'zustand';
import { DEFAULT_PROFILE, loadProfile, sanitizeProfile, saveProfile } from './profile.js';

export const SETTINGS_STORAGE_KEY = 'amperia_settings_v1';

export const DEFAULT_SETTINGS = Object.freeze({
  sound: true,
  volume: 0.7,
  quality: 'high',
  showHints: true,
  cameraShake: false,
});

const TOAST_TYPES = new Set(['info', 'success', 'error', 'warning']);
const TOAST_LIMIT = 5;
const TOAST_TTL_DEFAULT = 3500;
const TOAST_DEDUPE_MS = 700;
const SCREENS = new Set(['landing', 'lobby', 'game']);
const MODALS = new Set(['rules', 'settings']);

/** Приводит настройки к валидному виду; отсутствующие/битые поля берутся из base. */
function sanitizeSettings(input, base = DEFAULT_SETTINGS) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base || DEFAULT_SETTINGS;

  const rawVolume = Number(src.volume ?? fb.volume);
  const volume = Number.isFinite(rawVolume) ? Math.min(1, Math.max(0, Math.round(rawVolume * 100) / 100)) : fb.volume;

  return {
    sound: typeof src.sound === 'boolean' ? src.sound : fb.sound,
    volume,
    quality: src.quality === 'low' || src.quality === 'high' ? src.quality : fb.quality,
    showHints: typeof src.showHints === 'boolean' ? src.showHints : fb.showHints,
    cameraShake: typeof src.cameraShake === 'boolean' ? src.cameraShake : fb.cameraShake,
  };
}

function loadSettings() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) return sanitizeSettings(JSON.parse(raw), DEFAULT_SETTINGS);
    }
  } catch {
    /* приватный режим / битый JSON / SSR */
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(settings) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    /* игнорируем: настройки не критичны */
  }
}

let toastSeq = 0;
const toastTimers = new Map();

function scheduleToastDismiss(id, ttl, dismiss) {
  if (!(ttl > 0)) return;
  const timer = setTimeout(() => {
    toastTimers.delete(id);
    dismiss(id);
  }, ttl);
  if (timer && typeof timer.unref === 'function') timer.unref();
  toastTimers.set(id, timer);
}

export const useGameStore = create((set, get) => ({
  // ── Состояние (раздел 10 контракта) ────────────────────────────────────
  screen: 'landing', // 'landing' | 'lobby' | 'game'
  profile: loadProfile(), // { playerId, name, company, color }
  connection: { online: false, connecting: true, error: null, onlineCount: 0 },
  rooms: [], // сводки комнат
  room: null, // полный объект текущей комнаты
  game: null, // snapshot (+ roomId?, mode?, local?)
  gameMode: null, // 'online' | 'offline' | null
  gameMeta: null, // { roomId, mode, startedAt, playersCount, difficulty, ... }
  leaders: [],
  toasts: [],
  settings: loadSettings(),
  modal: null, // 'rules' | 'settings' | null

  // ── Действия ───────────────────────────────────────────────────────────
  setScreen: (screen) => {
    if (!SCREENS.has(screen)) return;
    if (get().screen === screen) return;
    set({ screen });
  },

  /** Обновляет профиль, санитизирует и сохраняет в localStorage. */
  updateProfile: (partial) => {
    const current = get().profile || DEFAULT_PROFILE;
    const merged = { ...current, ...(partial && typeof partial === 'object' ? partial : {}) };
    const clean = sanitizeProfile(merged, current);
    const saved = saveProfile(clean);
    set({ profile: saved });
    return saved;
  },

  setConnection: (partial) => {
    if (!partial || typeof partial !== 'object') return;
    set((s) => ({ connection: { ...s.connection, ...partial } }));
  },

  setRooms: (rooms) => set({ rooms: Array.isArray(rooms) ? rooms : [] }),

  setRoom: (room) => {
    if (!room || typeof room !== 'object') {
      set({ room: null });
      return;
    }
    set({ room: { ...room, messages: Array.isArray(room.messages) ? room.messages : [] } });
  },

  /**
   * Кладёт снапшот в стор. `meta` (если передан) подмешивается в gameMeta;
   * `meta.mode` при наличии заодно выставляет gameMode.
   */
  setGame: (snapshot, meta) => {
    if (!snapshot || typeof snapshot !== 'object') {
      set({ game: null, gameMeta: null });
      return;
    }
    set((s) => {
      const patch = { game: snapshot };
      if (meta && typeof meta === 'object') {
        patch.gameMeta = { ...(s.gameMeta || {}), ...meta };
        if (meta.mode === 'online' || meta.mode === 'offline') patch.gameMode = meta.mode;
      }
      return patch;
    });
  },

  clearGame: () => set({ game: null, gameMeta: null, gameMode: null }),

  setGameMode: (mode) => set({ gameMode: mode === 'online' || mode === 'offline' ? mode : null }),

  setLeaders: (leaders) => set({ leaders: Array.isArray(leaders) ? leaders : [] }),

  /**
   * Добавляет тост и планирует его авто-удаление.
   * @param {{type?: 'info'|'success'|'error'|'warning', title?: string|null, message: string, ttl?: number}|string} input
   * @returns {string|null} id тоста
   */
  addToast: (input) => {
    const data = typeof input === 'string' ? { message: input } : input && typeof input === 'object' ? input : {};
    const message = data.message == null ? '' : String(data.message);
    const title = data.title == null || data.title === '' ? null : String(data.title);
    if (!message && !title) return null;

    const type = TOAST_TYPES.has(data.type) ? data.type : 'info';
    const ttlRaw = data.ttl === undefined || data.ttl === null ? TOAST_TTL_DEFAULT : Number(data.ttl);
    const ttl = Number.isFinite(ttlRaw) ? ttlRaw : TOAST_TTL_DEFAULT;
    const now = Date.now();

    // Не дублируем одинаковые ошибки, летящие очередью (например, клики по занятой клетке).
    const existing = get().toasts.find(
      (t) => t.message === message && t.type === type && now - t.createdAt < TOAST_DEDUPE_MS,
    );
    if (existing) return existing.id;

    const id = `toast_${++toastSeq}_${now.toString(36)}`;
    const toast = { id, type, title, message, createdAt: now, ttl };
    set((s) => ({ toasts: [...s.toasts, toast].slice(-TOAST_LIMIT) }));
    scheduleToastDismiss(id, ttl, (tid) => get().dismissToast(tid));
    return id;
  },

  dismissToast: (id) => {
    if (id == null) return;
    const timer = toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.delete(id);
    }
    if (!get().toasts.some((t) => t.id === id)) return;
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  /** Обновляет настройки, валидирует и сохраняет в localStorage. */
  updateSettings: (partial) => {
    const current = get().settings || DEFAULT_SETTINGS;
    const next = sanitizeSettings(
      { ...current, ...(partial && typeof partial === 'object' ? partial : {}) },
      current,
    );
    saveSettings(next);
    set({ settings: next });
    return next;
  },

  setModal: (modal) => {
    const next = MODALS.has(modal) ? modal : null;
    if (get().modal === next) return;
    set({ modal: next });
  },

  goLobby: () => {
    if (get().screen === 'lobby') return;
    set({ screen: 'lobby' });
  },

  goLanding: () => {
    if (get().screen === 'landing') return;
    set({ screen: 'landing' });
  },
}));

/** Текущий снимок стора (без подписки). */
export const getState = () => useGameStore.getState();

/** Вспомогательный сеттер для сокет-слоя (например, дописать сообщение в room.messages). */
export const setState = (partial) => useGameStore.setState(partial);

export { sanitizeSettings };
export default useGameStore;
