/**
 * АМПЕРИЯ — менеджер комнат, онлайн-матчей, чата и серверного игрового цикла.
 *
 * Вся логика матча — в shared/engine.js (createGame/applyAction/tickGame),
 * боты — в shared/ai.js (botTick), снапшоты/итоги — в shared/snapshot.js.
 * Здесь только комнаты, сокеты, один общий setInterval и запись результатов.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { BOT_PROFILES, GOAL, TICK_MS } from '../../shared/config.js';
import { createGame, applyAction, tickGame } from '../../shared/engine.js';
import { buildSnapshot, buildResults } from '../../shared/snapshot.js';
import * as ai from '../../shared/ai.js';
import { EVENTS, LIMITS, DIFFICULTIES, DEFAULT_DIFFICULTY, normalizeDifficulty } from './protocol.js';
import {
  sanitizePlayerId,
  sanitizeRoomName,
  sanitizeChatText,
} from './store.js';

const ROOM_CHANNEL = (id) => `room:${id}`;
const GAME_TICK_MIN = 0.05;
const GAME_TICK_MAX = 0.5;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeBotCount(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

/** Ошибка-ответ ack. */
function fail(error, extra = null) {
  return extra ? { ok: false, error, ...extra } : { ok: false, error };
}

export class RoomManager {
  /**
   * @param {object} opts
   * @param {import('socket.io').Server} opts.io
   * @param {import('./store.js').ProfileStore} opts.store
   * @param {number} [opts.goal=GOAL] цель матча (для тестов можно короче)
   * @param {number} [opts.tickMs=TICK_MS] период общего тика
   * @param {number} [opts.maxRooms=LIMITS.MAX_ROOMS]
   * @param {Console|object} [opts.logger]
   */
  constructor({
    io,
    store,
    goal = GOAL,
    tickMs = TICK_MS,
    maxRooms = LIMITS.MAX_ROOMS,
    maxPlayers = LIMITS.MAX_PLAYERS,
    logger = console,
  } = {}) {
    if (!io) throw new Error('RoomManager: io is required');
    if (!store) throw new Error('RoomManager: store is required');
    this.io = io;
    this.store = store;
    this.goal = typeof goal === 'number' && Number.isFinite(goal) && goal > 0 ? goal : GOAL;
    this.tickMs = Math.max(10, Number(tickMs) || TICK_MS);
    this.maxRooms = Math.max(1, Number(maxRooms) || LIMITS.MAX_ROOMS);
    this.maxPlayers = clamp(Math.trunc(Number(maxPlayers) || LIMITS.MAX_PLAYERS), 2, 8);
    this.logger = logger;

    /** @type {Map<string, object>} */
    this.rooms = new Map();
    /** @type {Map<string, import('socket.io').Socket>} playerId → актуальный сокет */
    this.playerSockets = new Map();
    /** @type {Map<string, number>} playerId → время последнего чата */
    this.lastChatAt = new Map();

    this._tickTimer = null;
    this._cleanupTimer = null;
    this._attached = false;
    this._messageSeq = 0;
    this._roomSeq = 0;
    this._lastErrorAt = 0;
  }

  /* ─────────────────────────── жизненный цикл ─────────────────────────── */

  attach() {
    if (this._attached) return;
    this._attached = true;
    this.io.on('connection', (socket) => this._onConnection(socket));
  }

  start() {
    if (this._tickTimer) return;
    this._tickTimer = setInterval(() => {
      try {
        this._tick();
      } catch (err) {
        this._error('tick failed', err);
      }
    }, this.tickMs);
    this._cleanupTimer = setInterval(() => {
      try {
        this._cleanup();
      } catch (err) {
        this._error('cleanup failed', err);
      }
    }, LIMITS.CLEANUP_INTERVAL_MS);
    this._cleanupTimer.unref?.();
  }

  stop() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
    if (this._cleanupTimer) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
  }

  roomCount() {
    return this.rooms.size;
  }

  count() {
    return this.rooms.size;
  }

  onlineCount() {
    let n = 0;
    for (const socket of this.playerSockets.values()) {
      if (socket && socket.connected) n += 1;
    }
    return n;
  }

  _error(message, err) {
    const now = Date.now();
    if (now - this._lastErrorAt < 1500) return;
    this._lastErrorAt = now;
    const detail = err && err.stack ? err.stack : err;
    if (detail !== undefined) this.logger?.error?.(`[rooms] ${message}`, detail);
    else this.logger?.error?.(`[rooms] ${message}`);
  }

  /* ─────────────────────────── сокеты ─────────────────────────── */

  _onConnection(socket) {
    socket.data.playerId = null;
    socket.data.roomId = null;
    socket.data.lastChatAt = 0;

    // Приветственные данные лобби, чтобы клиент сразу видел список комнат.
    try {
      socket.emit(EVENTS.LOBBY_ROOMS, this.lobbyRooms());
      socket.emit(EVENTS.LOBBY_STATS, { online: this.onlineCount(), rooms: this.rooms.size });
    } catch {
      /* ignore */
    }

    this._register(socket, EVENTS.PROFILE_HELLO, (payload, respond) =>
      this._handleHello(socket, payload, respond),
    );
    this._register(socket, EVENTS.LOBBY_LIST, (payload, respond) =>
      respond({ ok: true, rooms: this.lobbyRooms() }),
    );
    this._register(socket, EVENTS.LOBBY_PING, (payload, respond) =>
      respond({ ok: true, ts: Date.now() }),
    );
    this._register(socket, EVENTS.ROOM_CREATE, (payload, respond) =>
      this._handleCreate(socket, payload, respond),
    );
    this._register(socket, EVENTS.ROOM_JOIN, (payload, respond) =>
      this._handleJoin(socket, payload, respond),
    );
    this._register(socket, EVENTS.ROOM_LEAVE, (payload, respond) =>
      this._handleLeave(socket, respond),
    );
    this._register(socket, EVENTS.ROOM_UPDATE, (payload, respond) =>
      this._handleUpdate(socket, payload, respond),
    );
    this._register(socket, EVENTS.ROOM_SET_READY, (payload, respond) =>
      this._handleSetReady(socket, payload, respond),
    );
    this._register(socket, EVENTS.ROOM_START, (payload, respond) =>
      this._handleStart(socket, respond),
    );
    this._register(socket, EVENTS.ROOM_REMATCH, (payload, respond) =>
      this._handleRematch(socket, respond),
    );
    this._register(socket, EVENTS.ROOM_BACK_TO_LOBBY, (payload, respond) =>
      this._handleBackToLobby(socket, respond),
    );
    this._register(socket, EVENTS.ROOM_CHAT, (payload, respond) =>
      this._handleChat(socket, payload, respond),
    );
    this._register(socket, EVENTS.GAME_ACTION, (payload, respond) =>
      this._handleAction(socket, payload, respond),
    );

    socket.on('disconnect', () => {
      try {
        this._onDisconnect(socket);
      } catch (err) {
        this._error('disconnect failed', err);
      }
    });
    socket.on('error', (err) => {
      this._error('socket error', err);
    });
  }

  /**
   * Безопасная регистрация обработчика: ack-колбэк вызывается ровно один раз
   * при любом исходе (включая исключения), payload может отсутствовать.
   */
  _register(socket, event, handler) {
    socket.on(event, (...args) => {
      let ack = null;
      if (args.length && typeof args[args.length - 1] === 'function') {
        ack = args.pop();
      }
      const rawPayload = args.length ? args[0] : undefined;
      const payload =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? rawPayload
          : {};
      let responded = false;
      const respond = (response) => {
        if (responded) return;
        responded = true;
        if (!ack) return;
        try {
          ack(response);
        } catch (err) {
          this._error(`ack callback threw for ${event}`, err);
        }
      };
      try {
        const out = handler(payload, respond);
        if (out && typeof out.then === 'function') {
          out.catch((err) => {
            this._error(`handler ${event} failed`, err);
            respond(fail('Внутренняя ошибка сервера'));
          });
        }
      } catch (err) {
        this._error(`handler ${event} failed`, err);
        respond(fail('Внутренняя ошибка сервера'));
      }
    });
  }

  /* ─────────────────────────── вспомогательное ─────────────────────────── */

  humanMembers(room) {
    return room.members.filter((m) => !m.isBot);
  }

  findRoomByPlayer(playerId) {
    if (!playerId) return null;
    for (const room of this.rooms.values()) {
      if (room.members.some((m) => !m.isBot && m.playerId === playerId)) return room;
    }
    return null;
  }

  _memberOf(room, playerId) {
    return room.members.find((m) => !m.isBot && m.playerId === playerId) || null;
  }

  _context(socket) {
    const playerId = socket.data.playerId;
    if (!playerId) return { error: fail('Сначала представьтесь: profile:hello') };
    const room = this.findRoomByPlayer(playerId);
    const roomId = socket.data.roomId;
    if (!room && roomId) socket.data.roomId = null;
    if (!room) return { playerId, room: null, member: null };
    const member = this._memberOf(room, playerId);
    return { playerId, room, member };
  }

  _memberSocket(member) {
    if (!member || member.isBot || !member.online) return null;
    const sock = this.playerSockets.get(member.playerId);
    if (sock && sock.connected) return sock;
    if (member.socketId) {
      const s = this.io.sockets.sockets.get(member.socketId);
      if (s && s.connected) return s;
    }
    return null;
  }

  _emitRoomState(room) {
    if (!this.rooms.has(room.id)) return;
    try {
      this.io.to(ROOM_CHANNEL(room.id)).emit(EVENTS.ROOM_STATE, this.publicRoom(room));
    } catch (err) {
      this._error('emit room:state failed', err);
    }
  }

  _broadcastLobby() {
    try {
      this.io.emit(EVENTS.LOBBY_ROOMS, this.lobbyRooms());
    } catch (err) {
      this._error('emit lobby:rooms failed', err);
    }
  }

  _broadcastStats() {
    try {
      this.io.emit(EVENTS.LOBBY_STATS, {
        online: this.onlineCount(),
        rooms: this.rooms.size,
      });
    } catch (err) {
      this._error('emit lobby:stats failed', err);
    }
  }

  _summary(room) {
    const humans = this.humanMembers(room);
    const host = room.members.find((m) => m.playerId === room.hostId) || humans[0] || null;
    return {
      id: room.id,
      name: room.name,
      hostName: host ? host.name : '',
      status: room.status,
      humans: humans.length,
      bots: room.members.length - humans.length,
      total: room.members.length,
      maxPlayers: room.maxPlayers,
      botDifficulty: room.settings.botDifficulty,
      createdAt: room.createdAt,
    };
  }

  lobbyRooms() {
    return [...this.rooms.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((room) => this._summary(room));
  }

  publicRoom(room) {
    return {
      id: room.id,
      name: room.name,
      hostId: room.hostId,
      status: room.status,
      maxPlayers: room.maxPlayers,
      settings: {
        botCount: room.settings.botCount,
        botDifficulty: room.settings.botDifficulty,
      },
      members: room.members.map((m) => ({
        playerId: m.playerId,
        name: m.name,
        company: m.company,
        color: m.color,
        isBot: m.isBot,
        isHost: m.isHost,
        ready: m.ready,
        online: m.online,
      })),
      messages: room.messages.map((msg) => ({ ...msg })),
      createdAt: room.createdAt,
      gameId: room.gameId,
    };
  }

  _newRoomId() {
    let id = '';
    do {
      this._roomSeq += 1;
      id = `r_${randomBytes(5).toString('hex')}${this._roomSeq.toString(36)}`;
    } while (this.rooms.has(id));
    return id;
  }

  _newSeed(prev = null) {
    let seed = randomInt(1, 2_147_483_646);
    if (seed === prev) seed = (seed % 2_000_000_000) + 1;
    return seed;
  }

  /* ─────────────────────────── боты ─────────────────────────── */

  _syncBots(room, botCount, difficulty) {
    const humans = room.members.filter((m) => !m.isBot);
    const oldBots = room.members.filter((m) => m.isBot);
    const maxBots = Math.max(0, room.maxPlayers - humans.length);
    const want = clamp(botCount, 0, maxBots);
    const bots = oldBots.slice(0, want);
    for (const bot of bots) bot.difficulty = difficulty;

    const usedColors = new Set(
      [...humans, ...bots].map((m) => String(m.color || '').toUpperCase()),
    );
    const usedNames = new Set([...humans, ...bots].map((m) => m.name));
    const usedIds = new Set(room.members.map((m) => m.playerId));

    while (bots.length < want) {
      let candidates = BOT_PROFILES.filter(
        (p) => !usedNames.has(p.name) && !usedColors.has(String(p.color).toUpperCase()),
      );
      if (!candidates.length) candidates = BOT_PROFILES.filter((p) => !usedNames.has(p.name));
      const bp = candidates[0] || BOT_PROFILES[bots.length % BOT_PROFILES.length];
      let n = 1;
      while (usedIds.has(`bot:${n}`)) n += 1;
      const id = `bot:${n}`;
      usedIds.add(id);
      usedNames.add(bp.name);
      usedColors.add(String(bp.color).toUpperCase());
      bots.push({
        playerId: id,
        name: bp.name,
        company: bp.company,
        color: bp.color,
        isBot: true,
        difficulty,
        isHost: false,
        ready: true,
        online: true,
        socketId: null,
      });
    }

    room.members = [...humans, ...bots];
    room.settings = { botCount: bots.length, botDifficulty: difficulty };
  }

  /* ─────────────────────────── обработчики: профиль ─────────────────────────── */

  _handleHello(socket, payload, respond) {
    const playerId = sanitizePlayerId(payload.playerId);
    if (!playerId) {
      return respond(fail('Некорректный идентификатор игрока (playerId)'));
    }

    let profile;
    try {
      profile = this.store.getOrCreate({
        playerId,
        name: payload.name,
        company: payload.company,
        color: payload.color,
      });
    } catch (err) {
      this._error('profile:hello store failed', err);
      return respond(fail('Не удалось сохранить профиль'));
    }

    // Тот же сокет сменил игрока — аккуратно отвязываем прежнего.
    if (socket.data.playerId && socket.data.playerId !== playerId) {
      const oldPid = socket.data.playerId;
      if (this.playerSockets.get(oldPid) === socket) this.playerSockets.delete(oldPid);
      this._leaveRoom(socket, { reconnectable: true });
      socket.data.playerId = null;
    }

    // Новый сокет с тем же playerId вытесняет старый.
    const previous = this.playerSockets.get(playerId);
    if (previous && previous.id !== socket.id) {
      previous.data.playerId = null;
      previous.data.roomId = null;
      try {
        previous.emit(EVENTS.SERVER_ERROR, {
          message: 'Игра открыта в другом окне. Это соединение закрыто.',
        });
      } catch {
        /* ignore */
      }
      try {
        previous.disconnect(true);
      } catch {
        /* ignore */
      }
    }

    this.playerSockets.set(playerId, socket);
    socket.data.playerId = playerId;

    const room = this.findRoomByPlayer(playerId);
    if (!room) {
      socket.data.roomId = null;
      respond({ ok: true, profile, room: null, game: null });
      this._broadcastStats();
      return;
    }

    const member = this._memberOf(room, playerId);
    if (!member) {
      socket.data.roomId = null;
      respond({ ok: true, profile, room: null, game: null });
      this._broadcastStats();
      return;
    }

    // Переподключение / повторный hello участника комнаты.
    member.online = true;
    member.socketId = socket.id;
    member.name = profile.name;
    member.company = profile.company;
    member.color = profile.color;
    room.emptySince = null;
    room.updatedAt = Date.now();
    socket.data.roomId = room.id;
    socket.join(ROOM_CHANNEL(room.id));

    // Синхронизируем идентичность в идущем матче (имя/компания/цвет).
    const gp = room.game?.players?.[playerId];
    if (gp) {
      gp.name = profile.name;
      gp.company = profile.company;
      gp.color = profile.color;
    }

    if (room.status === 'waiting' || !room.game) {
      respond({
        ok: true,
        profile,
        room: this.publicRoom(room),
        game: null,
        screen: 'lobby',
      });
      this._emitRoomState(room);
      this._broadcastLobby();
      this._broadcastStats();
      return;
    }

    const gamePayload = this._safeGameStart(room, playerId);
    if (!gamePayload) {
      respond({
        ok: true,
        profile,
        room: this.publicRoom(room),
        game: null,
        screen: 'lobby',
      });
      this._emitRoomState(room);
      this._broadcastStats();
      return;
    }

    respond({
      ok: true,
      profile,
      room: this.publicRoom(room),
      game: gamePayload,
      screen: 'game',
    });

    // Повторно шлём game:start (при reconnect/после обновления страницы).
    try {
      socket.emit(EVENTS.GAME_START, gamePayload);
    } catch (err) {
      this._error('hello game:start failed', err);
    }
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _onDisconnect(socket) {
    const pid = socket.data.playerId;
    if (!pid) return;
    if (this.playerSockets.get(pid) === socket) this.playerSockets.delete(pid);
    this._leaveRoom(socket, { reconnectable: true });
    socket.data.playerId = null;
    this._broadcastStats();
  }

  /* ─────────────────────────── обработчики: лобби/комнаты ─────────────────────────── */

  _handleCreate(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    if (this.findRoomByPlayer(playerId)) {
      return respond(fail('Вы уже находитесь в комнате'));
    }
    if (this.rooms.size >= this.maxRooms) {
      return respond(fail('Достигнут лимит комнат. Попробуйте позже'));
    }
    const profile = this.store.getProfile(playerId);
    if (!profile) return respond(fail('Профиль не найден. Выполните profile:hello'));

    const botCount = clamp(
      normalizeBotCount(payload.botCount, 0),
      0,
      Math.min(LIMITS.MAX_BOTS, this.maxPlayers - 1),
    );
    const botDifficulty = normalizeDifficulty(payload.botDifficulty) || DEFAULT_DIFFICULTY;
    const name = sanitizeRoomName(payload.name, `Комната ${profile.name}`);
    const now = Date.now();

    const room = {
      id: this._newRoomId(),
      name,
      hostId: playerId,
      status: 'waiting',
      maxPlayers: this.maxPlayers,
      settings: { botCount: 0, botDifficulty },
      members: [
        {
          playerId,
          name: profile.name,
          company: profile.company,
          color: profile.color,
          isBot: false,
          isHost: true,
          ready: false,
          online: true,
          socketId: socket.id,
        },
      ],
      messages: [],
      createdAt: now,
      updatedAt: now,
      gameId: null,
      seed: null,
      game: null,
      recorded: false,
      startedAt: null,
      finishedAt: null,
      emptySince: null,
      lastTickAt: 0,
    };
    this._syncBots(room, botCount, botDifficulty);
    this.rooms.set(room.id, room);
    socket.data.roomId = room.id;
    socket.join(ROOM_CHANNEL(room.id));

    respond({ ok: true, room: this.publicRoom(room) });
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _handleJoin(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    const room = roomId ? this.rooms.get(roomId) : null;
    if (!room) return respond(fail('Комната не найдена'));

    const existing = this._memberOf(room, playerId);
    if (existing) {
      // Повторный вход/переподключение в ту же комнату.
      existing.online = true;
      existing.socketId = socket.id;
      socket.data.roomId = room.id;
      socket.join(ROOM_CHANNEL(room.id));
      respond({ ok: true, room: this.publicRoom(room) });
      this._emitRoomState(room);
      this._broadcastLobby();
      this._broadcastStats();
      return;
    }

    if (this.findRoomByPlayer(playerId)) {
      return respond(fail('Вы уже находитесь в другой комнате'));
    }
    if (room.status !== 'waiting') {
      return respond(fail(room.status === 'ended' ? 'Матч уже завершён' : 'Матч уже начался'));
    }
    if (room.members.length >= room.maxPlayers) {
      return respond(fail('Комната заполнена'));
    }
    const profile = this.store.getProfile(playerId);
    if (!profile) return respond(fail('Профиль не найден. Выполните profile:hello'));

    const now = Date.now();
    room.members.push({
      playerId,
      name: profile.name,
      company: profile.company,
      color: profile.color,
      isBot: false,
      isHost: false,
      ready: false,
      online: true,
      socketId: socket.id,
    });
    room.updatedAt = now;
    room.emptySince = null;
    socket.data.roomId = room.id;
    socket.join(ROOM_CHANNEL(room.id));

    respond({ ok: true, room: this.publicRoom(room) });
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _handleLeave(socket, respond) {
    const room = this._locateRoom(socket);
    if (room) this._leaveRoom(socket, { reconnectable: false });
    respond({ ok: true });
  }

  _handleUpdate(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond(fail('Вы не в комнате'));
    if (room.hostId !== playerId) return respond(fail('Только хозяин комнаты может менять настройки'));
    if (room.status !== 'waiting') return respond(fail('Настройки можно менять только в лобби'));

    const humans = this.humanMembers(room).length;
    const maxBots = Math.max(0, room.maxPlayers - humans);

    let botCount = room.settings.botCount;
    if (payload.botCount !== undefined) {
      const raw = Number(payload.botCount);
      if (!Number.isFinite(raw)) return respond(fail('Некорректное количество ботов'));
      botCount = clamp(Math.trunc(raw), 0, maxBots);
    }

    let difficulty = room.settings.botDifficulty;
    if (payload.botDifficulty !== undefined) {
      const parsed = normalizeDifficulty(payload.botDifficulty);
      if (!parsed) return respond(fail('Некорректная сложность ботов'));
      difficulty = parsed;
    }

    this._syncBots(room, botCount, difficulty);
    room.updatedAt = Date.now();
    respond({ ok: true, room: this.publicRoom(room) });
    this._emitRoomState(room);
    this._broadcastLobby();
  }

  _handleSetReady(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond(fail('Вы не в комнате'));
    if (room.status !== 'waiting') return respond(fail('Готовность доступна только в лобби'));
    const member = this._memberOf(room, playerId);
    if (!member) return respond(fail('Вы не в комнате'));

    member.ready = payload.ready === true;
    room.updatedAt = Date.now();
    respond({ ok: true });
    this._emitRoomState(room);
  }

  _handleStart(socket, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond(fail('Вы не в комнате'));
    if (room.hostId !== playerId) return respond(fail('Только хозяин комнаты может начать матч'));
    if (room.status !== 'waiting') return respond(fail('Матч уже идёт или завершён'));

    const humans = this.humanMembers(room);
    if (!humans.length) return respond(fail('В комнате нет игроков'));
    if (!humans.every((m) => m.ready === true)) {
      return respond(fail('Не все игроки готовы'));
    }

    if (!this._startMatch(room)) {
      return respond(fail('Не удалось создать матч. Попробуйте ещё раз'));
    }

    respond({ ok: true });
    this._sendGameStartToHumans(room, humans);
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _handleRematch(socket, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond(fail('Вы не в комнате'));
    if (room.hostId !== playerId) return respond(fail('Только хозяин комнаты может начать реванш'));
    if (room.status !== 'ended') {
      return respond(fail('Реванш доступен только после окончания матча'));
    }
    const humans = this.humanMembers(room);
    if (!humans.length) return respond(fail('В комнате нет игроков'));

    if (!this._startMatch(room)) {
      return respond(fail('Не удалось создать матч. Попробуйте ещё раз'));
    }

    respond({ ok: true });
    this._sendGameStartToHumans(room, humans);
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _handleBackToLobby(socket, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond({ ok: true });

    // Матч уже завершился в движке, но тик ещё не успел оформить комнату.
    if (room.status === 'playing' && room.game?.status === 'finished') {
      this._finishMatch(room);
    }

    if (room.status === 'ended') {
      room.status = 'waiting';
      room.game = null;
      room.seed = null;
      room.gameId = null;
      room.finishedAt = null;
      room.startedAt = null;
      room.recorded = false;
      room.updatedAt = Date.now();
      for (const m of room.members) {
        if (m.isBot) {
          m.ready = true;
        } else {
          m.ready = false;
        }
      }
      respond({ ok: true });
      this._emitRoomState(room);
      this._broadcastLobby();
      this._broadcastStats();
      return;
    }

    if (room.status === 'playing') {
      // Игра ещё идёт — выходим из матча, как room:leave.
      this._leaveRoom(socket, { reconnectable: false });
      respond({ ok: true });
      return;
    }

    // waiting — уже в лобби
    respond({ ok: true });
  }

  _handleChat(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) return respond(fail('Сначала представьтесь: profile:hello'));
    const room = this.findRoomByPlayer(playerId);
    if (!room) return respond(fail('Вы не в комнате'));
    const member = this._memberOf(room, playerId);
    if (!member) return respond(fail('Вы не в комнате'));

    const now = Date.now();
    const last = this.lastChatAt.get(playerId) || 0;
    if (now - last < LIMITS.CHAT_COOLDOWN_MS) {
      return respond(fail('Слишком часто: подождите полсекунды'));
    }
    const text = sanitizeChatText(payload.text);
    if (!text) return respond(fail('Сообщение пустое или слишком длинное'));

    this.lastChatAt.set(playerId, now);
    this._messageSeq += 1;
    const message = {
      id: `m_${this._messageSeq}`,
      playerId,
      name: member.name,
      color: member.color,
      text,
      ts: now,
      system: false,
    };
    room.messages.push(message);
    if (room.messages.length > LIMITS.MESSAGES_MAX) {
      room.messages.splice(0, room.messages.length - LIMITS.MESSAGES_MAX);
    }
    room.updatedAt = now;

    try {
      this.io.to(ROOM_CHANNEL(room.id)).emit(EVENTS.ROOM_CHAT, { ...message });
    } catch (err) {
      this._error('emit room:chat failed', err);
    }
    respond({ ok: true });
  }

  /* ─────────────────────────── обработчики: игра ─────────────────────────── */

  _handleAction(socket, payload, respond) {
    const playerId = socket.data.playerId;
    if (!playerId) {
      return respond({ ok: false, code: 'NO_PLAYER', error: 'Сначала представьтесь: profile:hello' });
    }
    const room = this.findRoomByPlayer(playerId);
    if (!room || !room.game || room.status === 'waiting') {
      return respond({ ok: false, code: 'NOT_IN_GAME', error: 'Вы не в матче' });
    }
    const member = this._memberOf(room, playerId);
    if (!member) {
      return respond({ ok: false, code: 'NOT_IN_GAME', error: 'Вы не в матче' });
    }
    if (room.status === 'ended' || room.game.status === 'finished') {
      if (room.status !== 'ended') this._finishMatch(room);
      return respond({ ok: false, code: 'GAME_FINISHED', error: 'Матч уже завершён' });
    }
    if (room.status !== 'playing') {
      return respond({ ok: false, code: 'NOT_IN_GAME', error: 'Матч не идёт' });
    }

    const action = payload.action;
    if (!action || typeof action !== 'object' || Array.isArray(action)) {
      return respond({ ok: false, code: 'BAD_ACTION', error: 'Некорректное действие' });
    }

    let result;
    try {
      result = applyAction(room.game, playerId, action);
    } catch (err) {
      this._error('applyAction failed', err);
      return respond({ ok: false, code: 'BAD_ACTION', error: 'Некорректное действие' });
    }
    if (!result || typeof result !== 'object') {
      result = { ok: false, code: 'BAD_ACTION', error: 'Некорректное действие' };
    } else if (result.ok !== true) {
      result = { code: 'ACTION_FAILED', ...result, ok: false, error: result.error || 'Действие недоступно' };
    }

    respond(result);

    if (result.ok && room.game && room.game.status === 'finished') {
      this._finishMatch(room);
    }
  }

  /* ─────────────────────────── выход / удаление ─────────────────────────── */

  _locateRoom(socket) {
    const roomId = socket.data.roomId;
    if (roomId && this.rooms.has(roomId)) return this.rooms.get(roomId);
    if (socket.data.playerId) return this.findRoomByPlayer(socket.data.playerId);
    return null;
  }

  _transferHost(room) {
    const humans = this.humanMembers(room);
    const current = humans.find((m) => m.playerId === room.hostId);
    for (const m of room.members) m.isHost = false;
    if (current) {
      current.isHost = true;
      return;
    }
    if (humans.length) {
      humans[0].isHost = true;
      room.hostId = humans[0].playerId;
    } else {
      room.hostId = null;
    }
  }

  /**
   * Выход из комнаты.
   * reconnectable=true — дисконнект: в матче игрок остаётся (не abandoned),
   *   комната удаляется только если в playing не осталось online-людей.
   * reconnectable=false — явный room:leave: в матче игрок помечается abandoned
   *   и удаляется из комнаты; пустая комната удаляется.
   */
  _leaveRoom(socket, { reconnectable = false } = {}) {
    const room = this._locateRoom(socket);
    const pid = socket.data.playerId;
    if (socket.data.roomId) {
      try {
        socket.leave(ROOM_CHANNEL(socket.data.roomId));
      } catch {
        /* ignore */
      }
      socket.data.roomId = null;
    }
    if (!room || !pid) return;
    const member = this._memberOf(room, pid);
    if (!member) return;

    member.online = false;
    member.socketId = null;

    if (room.status === 'playing' && room.game?.status === 'finished') {
      this._finishMatch(room);
    }

    if (room.status === 'playing') {
      if (reconnectable) {
        // Дисконнект: игрок остаётся в матче.
        const humans = this.humanMembers(room);
        if (!humans.some((m) => m.online)) {
          this._deleteRoom(room);
          return;
        }
        room.updatedAt = Date.now();
        this._emitRoomState(room);
        this._broadcastLobby();
        this._broadcastStats();
        return;
      }
      // Явный выход из идущего матча — abandoned.
      const gp = room.game?.players?.[pid];
      if (gp) gp.abandoned = true;
      room.members = room.members.filter((m) => m !== member);
      room.updatedAt = Date.now();
      this._transferHost(room);
      const humansLeft = this.humanMembers(room);
      if (!humansLeft.length) {
        this._deleteRoom(room);
        return;
      }
      this._emitRoomState(room);
      this._emitSnapshots(room);
      this._broadcastLobby();
      this._broadcastStats();
      return;
    }

    // waiting / ended
    if (reconnectable) {
      const humans = this.humanMembers(room);
      if (!humans.some((m) => m.online)) room.emptySince = Date.now();
      room.updatedAt = Date.now();
      this._emitRoomState(room);
      this._broadcastLobby();
      this._broadcastStats();
      return;
    }

    // Явный выход из лобби/экрана итогов — удаляем участника.
    room.members = room.members.filter((m) => m !== member);
    room.updatedAt = Date.now();
    this._transferHost(room);
    if (!this.humanMembers(room).length) {
      this._deleteRoom(room);
      return;
    }
    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  _deleteRoom(room) {
    if (!room || !this.rooms.has(room.id)) return;
    this.rooms.delete(room.id);
    // Отсоединяем оставшиеся сокеты (если комната удалена принудительно/по TTL).
    for (const member of this.humanMembers(room)) {
      const sock = this.playerSockets.get(member.playerId);
      if (sock && sock.connected && sock.data.roomId === room.id) {
        try {
          sock.leave(ROOM_CHANNEL(room.id));
        } catch {
          /* ignore */
        }
        sock.data.roomId = null;
      }
    }
    this._broadcastLobby();
    this._broadcastStats();
  }

  /* ─────────────────────────── матч ─────────────────────────── */

  _startMatch(room) {
    // Освежаем имена/компании/цвета людей из профилей.
    for (const member of room.members) {
      if (member.isBot) continue;
      const profile = this.store.getProfile(member.playerId);
      if (profile) {
        member.name = profile.name;
        member.company = profile.company;
        member.color = profile.color;
      }
    }

    const players = room.members.map((m) =>
      m.isBot
        ? {
            id: m.playerId,
            name: m.name,
            company: m.company,
            color: m.color,
            isBot: true,
            difficulty: m.difficulty || room.settings.botDifficulty,
          }
        : {
            id: m.playerId,
            name: m.name,
            company: m.company,
            color: m.color,
            isBot: false,
            difficulty: 'normal',
          },
    );

    const seed = this._newSeed(room.seed);
    let state;
    try {
      state = createGame({ players, goal: this.goal, seed });
    } catch (err) {
      this._error('createGame failed', err);
      return false;
    }
    if (!state || typeof state !== 'object' || !state.players) {
      this._error('createGame returned invalid state');
      return false;
    }
    state.seed = state.seed ?? seed;
    state.aiWar = { ...(state.aiWar || {}), clientResolve: true }; // AI-WAR-PATCH: бой ИИ считается на ПК цели

    // Память ботов (если движок не создал её сам).
    for (const player of Object.values(state.players)) {
      if (!player || !player.isBot) continue;
      try {
        if (!player._ai && typeof ai.createBotMemory === 'function') {
          player._ai = ai.createBotMemory(player, state);
        }
      } catch (err) {
        this._error('createBotMemory failed', err);
      }
    }

    const now = Date.now();
    room.seed = seed;
    room.game = state;
    room.status = 'playing';
    room.gameId = randomUUID();
    room.startedAt = now;
    room.finishedAt = null;
    room.updatedAt = now;
    room.recorded = false;
    room.emptySince = null;
    room.lastTickAt = performance.now();
    for (const m of room.members) m.ready = Boolean(m.isBot);
    return true;
  }

  _safeSnapshot(room, playerId) {
    if (!room.game) return null;
    try {
      return buildSnapshot(room.game, playerId, { serverTime: Date.now() });
    } catch (err) {
      this._error('buildSnapshot failed', err);
      return null;
    }
  }

  _safeGameStart(room, playerId) {
    const snapshot = this._safeSnapshot(room, playerId);
    if (!snapshot) return null;
    return { roomId: room.id, seed: room.seed, mode: 'online', ...snapshot };
  }

  _sendGameStartToHumans(room, humans = this.humanMembers(room)) {
    for (const member of humans) {
      if (!member.online) continue;
      const sock = this._memberSocket(member);
      if (!sock) continue;
      const payload = this._safeGameStart(room, member.playerId);
      if (!payload) continue;
      try {
        sock.emit(EVENTS.GAME_START, payload);
      } catch (err) {
        this._error('emit game:start failed', err);
      }
    }
  }

  _emitSnapshots(room) {
    if (!room.game || !this.rooms.has(room.id)) return;
    for (const member of this.humanMembers(room)) {
      const sock = this._memberSocket(member);
      if (!sock) continue;
      const snapshot = this._safeSnapshot(room, member.playerId);
      if (!snapshot) continue;
      try {
        sock.emit(EVENTS.GAME_SNAPSHOT, { roomId: room.id, ...snapshot });
      } catch (err) {
        this._error('emit game:snapshot failed', err);
      }
    }
  }

  /** Завершение матча: статус ended, однократная запись результатов, финальные снапшоты. */
  _finishMatch(room) {
    if (!room || !room.game || room.status === 'ended') return;
    const state = room.game;
    room.status = 'ended';
    room.finishedAt = Date.now();
    room.updatedAt = Date.now();

    let results = [];
    try {
      results = buildResults(state);
    } catch (err) {
      this._error('buildResults failed', err);
      results = [];
    }
    if (!Array.isArray(results)) results = [];

    if (!room.recorded) {
      room.recorded = true;
      try {
        const entries = results
          .filter((entry) => entry && !entry.isBot)
          .map((entry) => ({
            ...entry,
            playerId: entry.playerId ?? entry.id,
            abandoned: entry.abandoned === true,
          }));
        this.store.recordGameResults({
          winnerId: state.winnerId ?? null,
          timeSec: typeof state.finishedAt === 'number' ? state.finishedAt : state.elapsed || 0,
          results: entries,
        });
        // Итоги матча сохраняем на диск сразу, не дожидаясь дебаунса.
        try {
          this.store.flush?.();
        } catch {
          /* ignore */
        }
      } catch (err) {
        this._error('recordGameResults failed', err);
      }
    }

    const humans = this.humanMembers(room);
    const now = Date.now();
    for (const member of humans) {
      const sock = this._memberSocket(member);
      if (!sock) continue;
      const snapshot = this._safeSnapshot(room, member.playerId);
      if (snapshot) {
        try {
          sock.emit(EVENTS.GAME_SNAPSHOT, { roomId: room.id, ...snapshot });
        } catch (err) {
          this._error('emit final snapshot failed', err);
        }
      }
      try {
        sock.emit(EVENTS.GAME_FINISHED, {
          roomId: room.id,
          winnerId: state.winnerId ?? null,
          results,
          serverTime: now,
        });
      } catch (err) {
        this._error('emit game:finished failed', err);
      }
    }

    this._emitRoomState(room);
    this._broadcastLobby();
    this._broadcastStats();
  }

  /* ─────────────────────────── серверный тик ─────────────────────────── */

  _tick() {
    if (!this.rooms.size) return;
    const now = performance.now();
    for (const room of [...this.rooms.values()]) {
      if (!this.rooms.has(room.id)) continue;
      if (room.status !== 'playing' || !room.game) continue;
      this._tickRoom(room, now);
    }
  }

  _tickRoom(room, now) {
    const last = room.lastTickAt || now;
    const rawDt = (now - last) / 1000;
    room.lastTickAt = now;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : GAME_TICK_MIN, GAME_TICK_MIN, GAME_TICK_MAX);
    const state = room.game;

    if (state.status === 'finished') {
      this._finishMatch(room);
      return;
    }

    try {
      tickGame(state, dt);
    } catch (err) {
      this._error('tickGame failed', err);
    }

    if (!this.rooms.has(room.id) || room.status !== 'playing') return;

    if (state.status === 'finished') {
      this._finishMatch(room);
      return;
    }

    for (const [botId, player] of Object.entries(state.players || {})) {
      if (!player || !player.isBot || player.abandoned) continue;
      try {
        ai.botTick(state, botId, dt);
      } catch (err) {
        this._error('botTick failed', err);
      }
    }

    if (!this.rooms.has(room.id) || room.status !== 'playing') return;

    if (state.status === 'finished') {
      this._finishMatch(room);
      return;
    }

    this._emitSnapshots(room);
  }

  /* ─────────────────────────── очистка ─────────────────────────── */

  _cleanup() {
    const now = Date.now();
    let removed = false;
    for (const room of [...this.rooms.values()]) {
      const humans = this.humanMembers(room);
      const anyOnline = humans.some((m) => m.online);
      const tooOld = now - room.createdAt > LIMITS.ROOM_TTL_MS;
      const emptyFor = now - (room.emptySince || room.updatedAt || room.createdAt);
      const emptyTooLong = !anyOnline && emptyFor > LIMITS.ROOM_EMPTY_TTL_MS;
      if (!tooOld && !emptyTooLong) continue;
      this.rooms.delete(room.id);
      removed = true;
      for (const member of humans) {
        const sock = this.playerSockets.get(member.playerId);
        if (sock && sock.connected && sock.data.roomId === room.id) {
          try {
            sock.leave(ROOM_CHANNEL(room.id));
          } catch {
            /* ignore */
          }
          sock.data.roomId = null;
          try {
            sock.emit(EVENTS.TOAST, { message: 'Комната закрыта' });
          } catch {
            /* ignore */
          }
        }
      }
    }
    if (removed) {
      this._broadcastLobby();
      this._broadcastStats();
    }
  }
}

export default RoomManager;
