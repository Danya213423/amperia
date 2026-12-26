/**
 * Socket.IO-клиент «АМПЕРИЯ» (singleton).
 *
 * Важно: все исходящие события шлём с payload-объектом (по умолчанию `{}`) и ack-колбэком:
 *   socket.emit(event, payload, (response) => ...)
 * Серверные обработчики должны иметь сигнатуру `(payload, ack)`.
 */
import { io } from 'socket.io-client';
import { useGameStore } from './useGameStore.js';
import { createRelaySocket } from './relaySocket.js';

const ACK_TIMEOUT_MS = 8000;
const FETCH_TIMEOUT_MS = 6000;

/** @type {import('socket.io-client').Socket | null} */
let socket = null;
let initialized = false;
let profileGetter = null;

/* ─────────────────────────── URL-хелперы ─────────────────────────── */

function envServerUrl() {
  try {
    const env = import.meta.env;
    return env && env.VITE_SERVER_URL ? String(env.VITE_SERVER_URL).trim() : '';
  } catch {
    return '';
  }
}

function envRelayUrl() {
  try {
    const env = import.meta.env;
    return env && env.VITE_RELAY_URL ? String(env.VITE_RELAY_URL).trim() : '';
  } catch {
    return '';
  }
}

function isRelayMode() {
  return Boolean(envRelayUrl()) && !envServerUrl();
}

function resolveServerUrl() {
  const fromEnv = envServerUrl();
  if (fromEnv) return fromEnv;
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    return window.location.origin;
  }
  return 'http://localhost:3001';
}

/** Абсолютный URL API-эндпоинта (если задан VITE_SERVER_URL — идём на него, иначе same-origin). */
function apiUrl(path) {
  const base = envServerUrl();
  if (base) return base.replace(/\/+$/, '') + path;
  return path;
}

/**
 * Статическая сборка без сервера (GitHub Pages / GitLab Pages / file:// или сборка с VITE_STATIC_ONLY=1):
 * сокет не поднимаем вовсе, чтобы не плодить 404/ERR_CONNECTION_REFUSED в консоли — доступна только оффлайн-игра.
 */
function isStaticMode() {
  if (isRelayMode()) return false;
  try {
    const env = import.meta.env;
    if (env && (env.VITE_STATIC_ONLY === '1' || env.VITE_STATIC_ONLY === 'true' || env.VITE_STATIC_ONLY === true)) {
      return true;
    }
  } catch {
    /* ignore */
  }
  if (envServerUrl()) return false;
  try {
    const host = (window.location && window.location.hostname) || '';
    const proto = (window.location && window.location.protocol) || '';
    return proto === 'file:' || /\.github\.io$/i.test(host) || /\.gitlab\.io$/i.test(host);
  } catch {
    return false;
  }
}

/* ─────────────────────────── Базовые обёртки ─────────────────────────── */

function addToast(type, message, title) {
  if (!message) return null;
  return useGameStore.getState().addToast({ type, message, title });
}

function normalizeError(err, fallback = 'Сервер недоступен') {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  if (err.message) return String(err.message);
  return fallback;
}

/**
 * Отправляет событие с ack. Возвращает Promise с ответом сервера.
 * Reject(new Error(message)) при отсутствии сокета/соединения или таймауте 8 с.
 */
export function emitAck(event, payload = {}) {
  return new Promise((resolve, reject) => {
    const sock = socket;
    if (!sock) {
      reject(new Error('Сервер недоступен'));
      return;
    }
    if (!sock.connected) {
      reject(new Error('Нет соединения с сервером'));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Сервер не отвечает'));
    }, ACK_TIMEOUT_MS);
    try {
      sock.emit(event, payload, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      });
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(normalizeError(err, 'Ошибка соединения')));
    }
  });
}

/** Успешный ack или `{ ok:false, error }`; никогда не reject-ит. */
async function safeAck(event, payload = {}) {
  try {
    const res = await emitAck(event, payload);
    if (res && typeof res === 'object') return res;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: normalizeError(err, 'Сервер недоступен') };
  }
}

/** JSON-запрос с таймаутом; при любой ошибке reject-ит (без шума в консоли). */
async function fetchJson(url) {
  if (typeof fetch !== 'function') throw new Error('fetch недоступен');
  let controller = null;
  let timer = null;
  try {
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          /* ignore */
        }
      }, FETCH_TIMEOUT_MS);
    }
    const init = { headers: { Accept: 'application/json' } };
    if (controller) init.signal = controller.signal;
    const res = await fetch(url, init);
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'ERR'}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ─────────────────────────── Обработчики сокета ─────────────────────────── */

function currentProfile() {
  try {
    if (typeof profileGetter === 'function') {
      const p = profileGetter();
      if (p && typeof p === 'object' && p.playerId) return p;
    }
  } catch {
    /* ignore */
  }
  return useGameStore.getState().profile;
}

/** Возврат игрока в игру/лобби после переподключения (ответ profile:hello). */
function applyHelloResponse(res) {
  if (!res || typeof res !== 'object' || res.ok === false) return;
  const s = useGameStore.getState();
  const hasRoom = res.room && typeof res.room === 'object';
  const hasGame = res.game && typeof res.game === 'object';
  const screen = res.screen || (hasGame ? 'game' : hasRoom ? 'lobby' : null);

  if (screen === 'game' && hasGame) {
    const roomId = (hasRoom && res.room.id) || res.game.roomId || s.room?.id || null;
    if (hasRoom) s.setRoom(res.room);
    const snapshot = roomId && !res.game.roomId ? { ...res.game, roomId } : res.game;
    s.setGame(snapshot, {
      mode: 'online',
      roomId,
      startedAt: s.gameMeta?.startedAt || Date.now() - Math.max(0, Number(res.game.elapsed) || 0) * 1000,
    });
    s.setGameMode('online');
    s.setScreen('game');
    return;
  }

  if (hasRoom) {
    s.setRoom(res.room);
    if (screen === 'lobby' && s.screen !== 'lobby') {
      if (s.screen === 'game') s.clearGame();
      s.setScreen('lobby');
    }
    return;
  }

  // Сервер не помнит нас в комнате: подчищаем возможные «хвосты» после разрыва.
  if (s.room) s.setRoom(null);
  if (s.screen === 'game') {
    s.clearGame();
    s.setScreen('lobby');
  }
}

function handleConnect() {
  useGameStore.getState().setConnection({ online: true, connecting: false, error: null });

  const profile = currentProfile();
  if (profile && profile.playerId) {
    emitAck('profile:hello', {
      playerId: profile.playerId,
      name: profile.name,
      company: profile.company,
      color: profile.color,
    })
      .then((res) => applyHelloResponse(res))
      .catch(() => {
        /* сервер не ответил на hello — не роняем приложение */
      });
  }

  // Фоновое обновление данных лобби (без toast-ошибок, если сервер недоступен).
  refreshRooms();
  refreshLeaders();
  refreshHealth();
}

function handleDisconnect() {
  const s = useGameStore.getState();
  const c = s.connection;
  if (c.online === false && c.connecting === false) return;
  s.setConnection({ online: false, connecting: false });
}

function handleConnectError() {
  const s = useGameStore.getState();
  const c = s.connection;
  if (c.online === false && c.connecting === false && c.error === 'Сервер недоступен') return;
  s.setConnection({ online: false, connecting: false, error: 'Сервер недоступен' });
}

function handleReconnectAttempt() {
  useGameStore.getState().setConnection({ connecting: true, error: null });
}

function handleLobbyRooms(payload) {
  const rooms = Array.isArray(payload) ? payload : payload && Array.isArray(payload.rooms) ? payload.rooms : [];
  useGameStore.getState().setRooms(rooms);
}

function handleLobbyStats(payload) {
  if (!payload || typeof payload !== 'object') return;
  const s = useGameStore.getState();
  const patch = {};
  if (typeof payload.online === 'number' && Number.isFinite(payload.online)) patch.onlineCount = payload.online;
  if (Object.keys(patch).length) s.setConnection(patch);
  if (Array.isArray(payload.rooms)) s.setRooms(payload.rooms);
}

function handleRoomState(room) {
  if (!room || typeof room !== 'object') return;
  const s = useGameStore.getState();
  s.setRoom(room);
  if (s.screen !== 'game') s.setScreen('lobby');
}

function handleRoomChat(message) {
  if (!message || typeof message !== 'object') return;
  const room = useGameStore.getState().room;
  if (!room) return;
  const list = Array.isArray(room.messages) ? room.messages : [];
  if (message.id != null && list.some((m) => m && m.id === message.id)) return;
  const nextRoom = { ...room, messages: [...list, message].slice(-60) };
  useGameStore.setState({ room: nextRoom });
}

function handleGameStart(payload) {
  if (!payload || typeof payload !== 'object') return;
  const { roomId: rawRoomId = null, seed = undefined, ...rest } = payload;
  const s = useGameStore.getState();
  const roomId = rawRoomId || s.room?.id || s.room?.roomId || null;
  const snapshot = roomId ? { ...rest, roomId } : rest;
  if (seed !== undefined) snapshot.seed = seed;

  const meta = {
    mode: 'online',
    roomId,
    // startedAt — момент фактического старта матча (для реконнекта вычитаем уже сыгранное время).
    startedAt: Date.now() - Math.max(0, Number(snapshot.elapsed) || 0) * 1000,
    playersCount: Array.isArray(snapshot.standings) ? snapshot.standings.length : undefined,
  };
  if (seed !== undefined) meta.seed = seed;
  s.setGame(snapshot, meta);
  s.setGameMode('online');
  s.setScreen('game');
}

function handleGameSnapshot(payload) {
  if (!payload || typeof payload !== 'object') return;
  const s = useGameStore.getState();
  // Не принимаем «призрачные» снапшоты, если мы уже не в игре.
  if (!s.game) return;
  const { roomId: rawRoomId = null, seed = undefined, ...rest } = payload;
  const roomId = rawRoomId || s.gameMeta?.roomId || null;
  if (rawRoomId && s.gameMeta?.roomId && rawRoomId !== s.gameMeta.roomId) return;
  const snapshot = roomId ? { ...rest, roomId } : rest;
  const seedValue = seed !== undefined ? seed : s.gameMeta?.seed;
  if (seedValue !== undefined) snapshot.seed = seedValue;
  s.setGame(snapshot, { mode: 'online', roomId });
}

function handleToast(payload) {
  if (!payload) return;
  const message = typeof payload === 'string' ? payload : payload.message;
  if (!message) return;
  const type = payload && payload.type === 'info' ? 'info' : 'error';
  addToast(type, String(message));
}

function bindHandlers(sock) {
  sock.on('connect', handleConnect);
  sock.on('disconnect', handleDisconnect);
  sock.on('connect_error', handleConnectError);
  if (sock.io && typeof sock.io.on === 'function') {
    sock.io.on('reconnect_attempt', handleReconnectAttempt);
  }

  sock.on('lobby:rooms', handleLobbyRooms);
  sock.on('lobby:stats', handleLobbyStats);
  sock.on('room:state', handleRoomState);
  sock.on('room:chat', handleRoomChat);
  sock.on('game:start', handleGameStart);
  sock.on('game:snapshot', handleGameSnapshot);
  sock.on('server:error', handleToast);
  sock.on('toast', handleToast);
}

/* ─────────────────────────── Публичный API сокета ─────────────────────────── */

/**
 * Создаёт/подключает singleton-сокет и навешивает обработчики. Идемпотентно.
 * В SSR (нет window) ничего не делает и возвращает null.
 * @param {() => {playerId:string,name:string,company:string,color:string}} [getProfile]
 */
export function initSocket(getProfile) {
  if (typeof getProfile === 'function') profileGetter = getProfile;
  if (typeof window === 'undefined') return null;

  if (isRelayMode()) {
    if (initialized && socket) {
      if (!socket.connected && !socket.active) {
        useGameStore.getState().setConnection({ connecting: true, error: null });
        socket.connect();
      }
      return socket;
    }
    socket = createRelaySocket(envRelayUrl());
    bindHandlers(socket);
    initialized = true;
    useGameStore.getState().setConnection({ connecting: true, error: null });
    socket.connect();
    return socket;
  }

  if (isStaticMode()) {
    initialized = true;
    useGameStore.getState().setConnection({
      online: false,
      connecting: false,
      error: 'Онлайн-режим недоступен в статической сборке',
    });
    return null;
  }

  if (initialized && socket) {
    if (!socket.connected && !socket.active) {
      useGameStore.getState().setConnection({ connecting: true, error: null });
      socket.connect();
    }
    return socket;
  }

  socket = io(resolveServerUrl(), {
    autoConnect: false,
    // Начинаем с HTTP long-polling и апгрейдимся до WebSocket: так лобби и матч работают
    // даже за прокси/туннелями, которые режут WebSocket, а на обычном сервере апгрейд происходит сразу.
    transports: ['polling', 'websocket'],
    tryAllTransports: true,
    reconnection: true,
  });
  bindHandlers(socket);
  initialized = true;
  useGameStore.getState().setConnection({ connecting: true, error: null });
  socket.connect();
  return socket;
}

/** Текущий singleton-сокет (или null до initSocket/в SSR). */
export function getSocket() {
  return socket;
}

/** Принудительно закрыть соединение (например, при размонтировании приложения). */
export function closeSocket() {
  if (socket) {
    try {
      socket.removeAllListeners();
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }
  socket = null;
  initialized = false;
}

/**
 * Список комнат из лобби. Ошибки не показываем тостом (это фоновый запрос).
 * @returns {Promise<{ok:boolean, rooms?: any[], error?: string}>}
 */
export async function refreshRooms() {
  if (isStaticMode()) return { ok: false, error: 'Онлайн-режим недоступен в статической сборке', rooms: [] };
  const res = await safeAck('lobby:list', {});
  if (res.ok === false) return { ok: false, error: res.error || 'Не удалось загрузить комнаты', rooms: [] };
  const rooms = Array.isArray(res.rooms) ? res.rooms : [];
  useGameStore.getState().setRooms(rooms);
  return { ok: true, rooms };
}

/**
 * Лидерборд с HTTP API. При недоступности сервера тихо возвращает `{ ok:false }`.
 * @returns {Promise<{ok:boolean, leaders?: any[], updatedAt?: any, error?: string}>}
 */
export async function refreshLeaders() {
  if (isRelayMode()) return { ok: true, leaders: [] };
  if (isStaticMode()) return { ok: false, error: 'Лидерборд недоступен в статической сборке', leaders: [] };
  try {
    const data = await fetchJson(apiUrl('/api/leaderboard'));
    const leaders = Array.isArray(data) ? data : Array.isArray(data?.leaders) ? data.leaders : [];
    useGameStore.getState().setLeaders(leaders);
    return { ok: true, leaders, updatedAt: data?.updatedAt ?? null };
  } catch {
    return { ok: false, error: 'Лидерборд недоступен', leaders: [] };
  }
}

/** То же, что refreshLeaders() (алиас из контракта). */
export async function fetchLeaders() {
  return refreshLeaders();
}

/** Обновляет onlineCount из /api/health (без toast и без шума при недоступности). */
export async function refreshHealth() {
  if (isRelayMode()) return { ok: true, data: { online: 1, mode: 'relay' } };
  if (isStaticMode()) return { ok: false, error: 'Сервер недоступен в статической сборке' };
  try {
    const data = await fetchJson(apiUrl('/api/health'));
    if (!data || typeof data !== 'object') return { ok: false, error: 'Некорректный ответ' };
    const online = typeof data.online === 'number' ? data.online : typeof data.players === 'number' ? data.players : null;
    if (online !== null && Number.isFinite(online)) {
      useGameStore.getState().setConnection({ onlineCount: Math.max(0, Math.floor(online)) });
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Сервер недоступен' };
  }
}

/**
 * Создать комнату. При успехе кладёт комнату в стор и переводит на экран лобби.
 * @param {{name?: string, botCount?: number, botDifficulty?: 'easy'|'normal'|'hard', difficulty?: string}} [input]
 */
export async function createRoom(input = {}) {
  const opts = input && typeof input === 'object' ? input : {};
  const name = typeof opts.name === 'string' ? opts.name.trim().slice(0, 40) : '';
  const rawBots = Number(opts.botCount ?? 0);
  const botCount = Number.isFinite(rawBots) ? Math.min(4, Math.max(0, Math.floor(rawBots))) : 0;
  const rawDiff = opts.botDifficulty ?? opts.difficulty ?? 'normal';
  const botDifficulty = rawDiff === 'easy' || rawDiff === 'hard' ? rawDiff : 'normal';

  const res = await safeAck('room:create', { name, botCount, botDifficulty });
  if (res.ok) {
    const s = useGameStore.getState();
    if (res.room) s.setRoom(res.room);
    s.setScreen('lobby');
    return res;
  }
  addToast('error', res.error || 'Не удалось создать комнату');
  return res;
}

/** Войти в комнату по id. */
export async function joinRoom(roomId) {
  const id = roomId == null ? '' : String(roomId).trim();
  if (!id) {
    addToast('error', 'Комната не найдена');
    return { ok: false, error: 'Комната не найдена' };
  }
  const res = await safeAck('room:join', { roomId: id });
  if (res.ok) {
    const s = useGameStore.getState();
    if (res.room) s.setRoom(res.room);
    s.setScreen('lobby');
    return res;
  }
  addToast('error', res.error || 'Не удалось войти в комнату');
  return res;
}

/** Покинуть комнату (лобби или матч). Локальное состояние чистим даже при обрыве связи. */
export async function leaveRoom() {
  const res = await safeAck('room:leave', {});
  if (res.ok) {
    const s = useGameStore.getState();
    const wasGameScreen = s.screen === 'game';
    s.setRoom(null);
    s.clearGame();
    if (wasGameScreen) s.setScreen('lobby');
    return res;
  }
  // Если сервер недоступен — не оставляем игрока в «мёртвой» комнате.
  if (useGameStore.getState().connection.online === false) {
    const s = useGameStore.getState();
    const wasGameScreen = s.screen === 'game';
    s.setRoom(null);
    s.clearGame();
    if (wasGameScreen) s.setScreen('lobby');
    return { ok: true, offline: true };
  }
  addToast('error', res.error || 'Не удалось выйти из комнаты');
  return res;
}

/** Изменить настройки комнаты (только хост, только waiting). */
export async function updateRoom(settings = {}) {
  const src = settings && typeof settings === 'object' ? settings : {};
  const s = useGameStore.getState();
  const current = s.room?.settings || {};
  const rawBots = Number(src.botCount ?? current.botCount ?? 0);
  const botCount = Number.isFinite(rawBots) ? Math.min(4, Math.max(0, Math.floor(rawBots))) : 0;
  const rawDiff = src.botDifficulty ?? src.difficulty ?? current.botDifficulty ?? 'normal';
  const botDifficulty = rawDiff === 'easy' || rawDiff === 'hard' ? rawDiff : 'normal';

  const res = await safeAck('room:update', { botCount, botDifficulty });
  if (res.ok) {
    const st = useGameStore.getState();
    if (res.room) st.setRoom(res.room);
    else if (st.room) {
      st.setRoom({ ...st.room, settings: { ...(st.room.settings || {}), botCount, botDifficulty } });
    }
    return res;
  }
  addToast('error', res.error || 'Не удалось изменить настройки комнаты');
  return res;
}

/** Отметить готовность (только waiting). */
export async function setReady(ready) {
  const value = !!ready;
  const res = await safeAck('room:setReady', { ready: value });
  if (res.ok) {
    const s = useGameStore.getState();
    if (res.room) {
      s.setRoom(res.room);
    } else if (s.room) {
      const selfId = s.profile?.playerId;
      const members = Array.isArray(s.room.members)
        ? s.room.members.map((m) => (m && m.playerId === selfId ? { ...m, ready: value } : m))
        : [];
      s.setRoom({ ...s.room, members });
    }
    return res;
  }
  addToast('error', res.error || 'Не удалось изменить готовность');
  return res;
}

/** Старт матча (только хост). Снапшот придёт событием `game:start`. */
export async function startRoom() {
  const res = await safeAck('room:start', {});
  if (!res.ok) addToast('error', res.error || 'Не удалось начать матч');
  return res;
}

/** Реванш (только хост, после завершения матча). Новый матч придёт событием `game:start`. */
export async function rematchRoom() {
  const res = await safeAck('room:rematch', {});
  if (!res.ok) addToast('error', res.error || 'Не удалось начать реванш');
  return res;
}

/** Вернуться из завершённого матча в лобби комнаты. */
export async function backToLobby() {
  const before = useGameStore.getState();
  const wasPlaying = before.game?.status === 'playing';
  const res = await safeAck('room:backToLobby', {});
  if (res.ok) {
    const s = useGameStore.getState();
    s.clearGame();
    if (res.room) s.setRoom(res.room);
    else if (wasPlaying) s.setRoom(null); // сервер трактует выход из идущего матча как room:leave
    s.setScreen('lobby');
    return res;
  }
  addToast('error', res.error || 'Не удалось вернуться в лобби');
  return res;
}

/** Отправить сообщение в чат комнаты (1..200 символов). */
export async function sendChat(text) {
  const clean = String(text ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  if (!clean) return { ok: false, error: 'Пустое сообщение' };
  const res = await safeAck('room:chat', { text: clean });
  if (!res.ok) addToast('error', res.error || 'Не удалось отправить сообщение');
  return res;
}
