/**
 * Локальный (оффлайн) раннер матча: движок и боты крутятся прямо в браузере.
 * Тик — OFFLINE_TICK_MS (100 мс) реального времени, dt ограничен 0.05..0.5 с.
 * Снапшот пушится в Zustand-стор после каждого тика (~10 Гц).
 */
import { createGame, applyAction, tickGame } from '@shared/engine.js';
import * as ai from '@shared/ai.js';
import { buildSnapshot } from '@shared/snapshot.js';
import { BOT_PROFILES, GOAL, OFFLINE_TICK_MS } from '@shared/config.js';
import { useGameStore } from './useGameStore.js';
import { loadProfile, sanitizeProfile } from './profile.js';

const TICK_MS = Number.isFinite(OFFLINE_TICK_MS) && OFFLINE_TICK_MS > 0 ? OFFLINE_TICK_MS : 100;
const MIN_DT = 0.05;
const MAX_DT = 0.5;
const DEFAULT_BOT_COUNT = 3;
const MAX_BOTS = Array.isArray(BOT_PROFILES) ? Math.min(6, BOT_PROFILES.length) : 0;

const isDev = (() => {
  try {
    return !!(import.meta.env && import.meta.env.DEV);
  } catch {
    return false;
  }
})();

function devWarn(...args) {
  if (isDev) console.warn('[offlineGame]', ...args);
}

function now() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function normalizeDifficulty(value) {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

function normalizeBotCount(value, fallback = DEFAULT_BOT_COUNT) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_BOTS, Math.max(0, Math.floor(n)));
}

function makeSeed() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return (buf[0] % 2_147_483_646) + 1;
    }
  } catch {
    /* ignore */
  }
  return Math.floor(Math.random() * 2_147_483_646) + 1;
}

/* ─────────────────────────── Состояние раннера ─────────────────────────── */

/** @type {ReturnType<typeof setInterval> | null} */
let timer = null;
let running = false;
/** @type {any | null} */
let gameState = null;
/** @type {string | null} */
let selfId = null;
let lastTime = 0;
/** @type {any | null} */
let lastSnapshot = null;
let lastConfig = { botCount: DEFAULT_BOT_COUNT, difficulty: 'normal', playerProfile: null };
let snapshotWarned = false;
let botWarned = false;
let loopErrorLogged = false;

function buildBotPlayers(botCount, difficulty) {
  const players = [];
  for (let i = 0; i < botCount; i++) {
    const profile = BOT_PROFILES[i % BOT_PROFILES.length];
    players.push({
      id: `bot-${i + 1}`,
      name: profile.name,
      company: profile.company,
      color: profile.color,
      isBot: true,
      difficulty,
    });
  }
  return players;
}

function initBots(state) {
  if (!state || !state.players) return;
  const bots = Object.values(state.players).filter((p) => p && p.isBot);
  if (typeof ai.createBotMemory !== 'function') return;
  for (const bot of bots) {
    try {
      if (!bot._ai) bot._ai = ai.createBotMemory(bot, state);
    } catch (err) {
      devWarn('createBotMemory failed', err);
    }
  }
}

function stopTimerOnly() {
  running = false;
  if (timer != null) {
    clearInterval(timer);
    timer = null;
  }
}

function pushSnapshot() {
  if (!gameState || !selfId) return null;
  try {
    const snapshot = { ...buildSnapshot(gameState, selfId), mode: 'offline' };
    lastSnapshot = snapshot;
    useGameStore.getState().setGame(snapshot);
    return snapshot;
  } catch (err) {
    if (!snapshotWarned) {
      snapshotWarned = true;
      devWarn('buildSnapshot failed', err);
    }
    return null;
  }
}

function finishIfNeeded() {
  if (gameState && gameState.status === 'finished') {
    // Финальный снапшот уже отправлен (с results); интервал останавливаем, стор не чистим.
    stopTimerOnly();
    return true;
  }
  return false;
}

function step() {
  if (!running || !gameState) return;

  const t = now();
  let dt = (t - lastTime) / 1000;
  lastTime = t;
  if (!Number.isFinite(dt)) dt = TICK_MS / 1000;
  dt = Math.min(MAX_DT, Math.max(MIN_DT, dt));

  try {
    if (gameState.status === 'playing') {
      const next = tickGame(gameState, dt);
      if (next) gameState = next;

      if (gameState.status === 'playing') {
        const players = Object.values(gameState.players || {});
        for (const bot of players) {
          if (gameState.status !== 'playing') break;
          if (!bot || !bot.isBot || bot.abandoned) continue;
          try {
            if (typeof ai.botTick === 'function') ai.botTick(gameState, bot.id, dt);
          } catch (err) {
            if (!botWarned) {
              botWarned = true;
              devWarn('botTick failed', err);
            }
          }
        }
      }
    }
  } catch (err) {
    // Не роняем приложение: останавливаем цикл, показываем ошибку, отдаём последний снапшот.
    stopTimerOnly();
    if (!loopErrorLogged) {
      loopErrorLogged = true;
      console.error('[offlineGame] tick failed', err);
    }
    pushSnapshot();
    useGameStore.getState().addToast({ type: 'error', message: 'Ошибка игрового цикла — матч остановлен' });
    return;
  }

  pushSnapshot();
  finishIfNeeded();
}

/**
 * Запускает новый оффлайн-матч. Предыдущий (если был) останавливает.
 * @param {{botCount?: number, difficulty?: 'easy'|'normal'|'hard', botDifficulty?: string, playerProfile?: object, seed?: number}} [options]
 * @returns {object|null} первый снапшот или null при ошибке запуска
 */
export function startOfflineGame(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const store = useGameStore.getState();

  stopTimerOnly();

  const botCount = normalizeBotCount(opts.botCount, DEFAULT_BOT_COUNT);
  const difficulty = normalizeDifficulty(opts.difficulty ?? opts.botDifficulty ?? 'normal');

  const storeProfile = store.profile || loadProfile();
  const rawProfile = opts.playerProfile && typeof opts.playerProfile === 'object' ? opts.playerProfile : storeProfile;
  const profile = sanitizeProfile({ ...storeProfile, ...rawProfile }, storeProfile);

  selfId = profile.playerId;
  snapshotWarned = false;
  botWarned = false;
  loopErrorLogged = false;
  lastSnapshot = null;

  const human = {
    id: profile.playerId,
    name: profile.name,
    company: profile.company,
    color: profile.color,
    isBot: false,
    difficulty: 'normal',
  };
  const players = [human, ...buildBotPlayers(botCount, difficulty)];
  const seed = Number.isFinite(Number(opts.seed)) && opts.seed !== undefined ? Number(opts.seed) : makeSeed();

  let state;
  try {
    state = createGame({ players, goal: GOAL, seed });
  } catch (err) {
    console.error('[offlineGame] createGame failed', err);
    useGameStore.getState().addToast({ type: 'error', message: 'Не удалось запустить игру' });
    return null;
  }
  if (!state || typeof state !== 'object') {
    useGameStore.getState().addToast({ type: 'error', message: 'Не удалось запустить игру' });
    return null;
  }

  initBots(state);

  let snapshot;
  try {
    snapshot = { ...buildSnapshot(state, selfId), mode: 'offline' };
  } catch (err) {
    console.error('[offlineGame] buildSnapshot failed', err);
    useGameStore.getState().addToast({ type: 'error', message: 'Не удалось запустить игру' });
    return null;
  }

  gameState = state;
  lastSnapshot = snapshot;
  lastConfig = {
    botCount,
    difficulty,
    playerProfile: { ...profile },
  };

  const startedAt = Date.now();
  const st = useGameStore.getState();
  st.setGame(snapshot, {
    mode: 'offline',
    roomId: null,
    local: true,
    startedAt,
    playersCount: players.length,
    botCount,
    difficulty,
    seed,
  });
  st.setGameMode('offline');
  st.setScreen('game');
  st.setModal(null);

  running = true;
  lastTime = now();
  timer = setInterval(step, TICK_MS);
  // В Node (тесты/SSR-подобные окружения) не держим event loop живым из-за интервала.
  if (timer && typeof timer.unref === 'function') timer.unref();

  return snapshot;
}

/**
 * Реванш с теми же настройками (при необходимости можно переопределить поля).
 * @param {{botCount?: number, difficulty?: string, playerProfile?: object}} [overrides]
 */
export function restartOfflineGame(overrides = {}) {
  const store = useGameStore.getState();
  const base = lastConfig && lastConfig.playerProfile ? lastConfig : null;
  const ov = overrides && typeof overrides === 'object' ? overrides : {};

  const cfg = {
    botCount: ov.botCount ?? base?.botCount ?? DEFAULT_BOT_COUNT,
    difficulty: ov.difficulty ?? ov.botDifficulty ?? base?.difficulty ?? 'normal',
    playerProfile: ov.playerProfile || store.profile || base?.playerProfile || loadProfile(),
  };
  if (ov.seed !== undefined) cfg.seed = ov.seed;
  return startOfflineGame(cfg);
}

/** Останавливает интервал оффлайн-матча. Финальный/текущий снапшот в сторе остаётся. */
export function stopOfflineGame() {
  stopTimerOnly();
}

/**
 * Применяет действие игрока в оффлайн-матче. При успехе сразу публикует свежий снапшот.
 * @returns {{ok: true, type: string, [key: string]: any} | {ok: false, code?: string, error: string}}
 */
export function applyOfflineAction(action) {
  if (!gameState || !selfId) {
    return { ok: false, code: 'NO_GAME', error: 'Игра не запущена' };
  }
  if (!running && gameState.status === 'finished') {
    return { ok: false, code: 'FINISHED', error: 'Матч уже завершён' };
  }

  let res;
  try {
    res = applyAction(gameState, selfId, action);
  } catch (err) {
    devWarn('applyAction threw', err);
    return { ok: false, code: 'ENGINE_ERROR', error: 'Не удалось выполнить действие' };
  }
  if (!res || typeof res !== 'object') {
    return { ok: false, code: 'ENGINE_ERROR', error: 'Не удалось выполнить действие' };
  }

  if (res.ok) {
    // tickGame мог заменить объект состояния — синхронизируем ссылку не нужна: applyAction мутирует player.
    pushSnapshot();
    finishIfNeeded();
  }
  return res;
}

/** id локального игрока в текущем/последнем оффлайн-матче. */
export function getOfflineSelfId() {
  return selfId;
}

/** Запущен ли сейчас оффлайн-цикл (полезно для отладки/UI). */
export function isOfflineGameRunning() {
  return running;
}
