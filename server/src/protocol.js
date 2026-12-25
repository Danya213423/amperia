/**
 * АМПЕРИЯ — протокол Socket.IO и лимиты сервера (раздел 9 контракта).
 * Имена событий и лимиты вынесены в один модуль, чтобы rooms.js и index.js
 * не расходились в строках.
 */

export const EVENTS = {
  // клиент → сервер
  PROFILE_HELLO: 'profile:hello',
  LOBBY_LIST: 'lobby:list',
  LOBBY_PING: 'lobby:ping',
  ROOM_CREATE: 'room:create',
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_UPDATE: 'room:update',
  ROOM_SET_READY: 'room:setReady',
  ROOM_START: 'room:start',
  ROOM_REMATCH: 'room:rematch',
  ROOM_BACK_TO_LOBBY: 'room:backToLobby',
  ROOM_CHAT: 'room:chat',
  GAME_ACTION: 'game:action',

  // сервер → клиент
  LOBBY_ROOMS: 'lobby:rooms',
  LOBBY_STATS: 'lobby:stats',
  ROOM_STATE: 'room:state',
  ROOM_CHAT: 'room:chat',
  GAME_START: 'game:start',
  GAME_SNAPSHOT: 'game:snapshot',
  GAME_FINISHED: 'game:finished',
  SERVER_ERROR: 'server:error',
  TOAST: 'toast',
};

export const LIMITS = {
  MAX_ROOMS: 100,
  MAX_PLAYERS: 4,
  MAX_BOTS: 3,
  PLAYER_ID_MAX: 64,
  NAME_MIN: 2,
  NAME_MAX: 18,
  COMPANY_MIN: 2,
  COMPANY_MAX: 22,
  ROOM_NAME_MIN: 2,
  ROOM_NAME_MAX: 28,
  CHAT_MAX: 200,
  MESSAGES_MAX: 60,
  CHAT_COOLDOWN_MS: 500,
  LEADERBOARD_LIMIT: 20,
  ROOM_TTL_MS: 2 * 60 * 60 * 1000,
  ROOM_EMPTY_TTL_MS: 5 * 60 * 1000,
  CLEANUP_INTERVAL_MS: 30 * 1000,
};

export const DIFFICULTIES = ['easy', 'normal', 'hard'];
export const DEFAULT_DIFFICULTY = 'normal';

export const DEFAULTS = {
  PLAYER_NAME: 'Игрок',
  COMPANY: 'Вольт-Компани',
};

/** Нормализует сложность ботов: возвращает строку из DIFFICULTIES или null. */
export function normalizeDifficulty(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return DIFFICULTIES.includes(v) ? v : null;
}
