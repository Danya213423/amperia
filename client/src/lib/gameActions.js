/**
 * Игровые действия, общие для онлайн- и оффлайн-режима.
 * Ошибки движка/сети показываются тостом (кроме silent/showToast:false) и всегда возвращаются вызывающему.
 */
import { useGameStore } from './useGameStore.js';
import { emitAck, rematchRoom, leaveRoom, backToLobby } from './socket.js';
import { applyOfflineAction, restartOfflineGame, stopOfflineGame } from './offlineGame.js';

function isOfflineMode() {
  const s = useGameStore.getState();
  if (s.gameMode === 'offline' || s.gameMeta?.mode === 'offline') return true;
  if (s.gameMode === 'online' || s.gameMeta?.mode === 'online') return false;
  return false;
}

/**
 * Отправить игровое действие (build / wire / upgrade / demolish / research / buy_city).
 * offline → локальный движок; online → `game:action` с ack.
 * @param {object} action
 * @param {{silent?: boolean, showToast?: boolean}} [options] silent/showToast:false — не показывать toast
 * @returns {Promise<{ok: true, type: string, [key: string]: any} | {ok: false, code?: string, error: string}>}
 */
export async function sendGameAction(action, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const silent = opts.silent === true || opts.showToast === false;

  let result;
  if (isOfflineMode()) {
    try {
      result = applyOfflineAction(action);
    } catch (err) {
      result = { ok: false, code: 'ERROR', error: err?.message || 'Не удалось выполнить действие' };
    }
  } else {
    try {
      const res = await emitAck('game:action', { action });
      result = res && typeof res === 'object' ? res : { ok: false, code: 'EMPTY_RESPONSE', error: 'Нет ответа сервера' };
    } catch (err) {
      result = { ok: false, code: 'NETWORK', error: err?.message || 'Нет соединения с сервером' };
    }
  }

  if (!result || result.ok !== true) {
    const failed = result && typeof result === 'object' ? result : { ok: false, error: 'Не удалось выполнить действие' };
    if (!silent) {
      useGameStore.getState().addToast({ type: 'error', message: failed.error || 'Не удалось выполнить действие' });
    }
    return failed;
  }
  return result;
}

/**
 * Реванш: оффлайн — перезапуск локального матча; онлайн — `room:rematch` (только хост).
 */
export async function requestRematch() {
  if (isOfflineMode()) {
    const snap = restartOfflineGame();
    return snap ? { ok: true } : { ok: false, error: 'Не удалось начать реванш' };
  }
  return rematchRoom();
}

/**
 * «Покинуть матч» из меню/оверлея: выходим из комнаты (online) или глушим локальный цикл (offline),
 * затем чистим игру/комнату и уходим на лендинг.
 */
export async function leaveMatch() {
  const offline = isOfflineMode();
  let res = { ok: true };

  if (offline) {
    stopOfflineGame();
  } else {
    try {
      const ack = await emitAck('room:leave', {});
      res = ack && typeof ack === 'object' ? ack : { ok: true };
    } catch (err) {
      // Даже если сервер не ответил, локально выходим из матча.
      res = { ok: false, error: err?.message || 'Нет соединения с сервером' };
    }
  }

  const s = useGameStore.getState();
  s.clearGame();
  s.setRoom(null);
  s.setScreen('landing');
  return res;
}

/**
 * Возврат в лобби после завершённого матча (кнопка на оверлее результатов).
 * online → `room:backToLobby`; offline → стоп + очистка + landing.
 */
export async function backToLobbyAction() {
  if (isOfflineMode()) {
    stopOfflineGame();
    const s = useGameStore.getState();
    s.clearGame();
    s.setRoom(null);
    s.setScreen('landing');
    return { ok: true };
  }
  return backToLobby();
}

/**
 * Выйти из комнаты (лобби или игры), не оставляя «хвостов» в сторе.
 */
export async function leaveRoomAction() {
  if (isOfflineMode()) {
    stopOfflineGame();
    const s = useGameStore.getState();
    s.clearGame();
    s.setRoom(null);
    s.setScreen('landing');
    return { ok: true };
  }
  return leaveRoom();
}
