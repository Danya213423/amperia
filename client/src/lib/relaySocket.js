/**
 * P2P-релей для GitHub Pages: один из игроков (хост комнаты) держит авторитетную
 * симуляцию в браузере, остальные обмениваются компактными JSON-событиями через
 * публичный MQTT-over-WebSocket брокер. Socket.IO-подобный адаптер для socket.js.
 */
import { createGame, applyAction, tickGame } from '@shared/engine.js';
import * as ai from '@shared/ai.js';
import { buildSnapshot } from '@shared/snapshot.js';
import { BOT_PROFILES, GOAL, TICK_MS } from '@shared/config.js';
import { MqttLite } from './mqttLite.js';

const ROOM_PREFIX = 'amperia/v1/room/';
const LOBBY_PREFIX = 'amperia/v1/rooms/';
const MAX_PLAYERS = 4;
const MAX_ROOM_LIST_AGE_MS = 45_000;
const ROOM_HEARTBEAT_MS = 12_000;
const ACK_TIMEOUT_MS = 8000;

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function clean(value, max = 80) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function safeColor(value, fallback = '#FFC43D') {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
}

function safeId(value) {
  const s = String(value ?? '').trim().slice(0, 64);
  return /^[a-zA-Z0-9_\-:.]+$/.test(s) ? s : '';
}

function normalizeDifficulty(value) {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

function randHex(bytes = 4) {
  try {
    const buf = new Uint8Array(bytes);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return Math.random().toString(16).slice(2, 2 + bytes * 2);
  }
}

function makeRoomId() {
  return `r_${randHex(4)}`;
}

function makeSeed() {
  try {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return (buf[0] % 2_147_483_646) + 1;
  } catch {
    return Math.floor(Math.random() * 2_147_483_646) + 1;
  }
}

function fail(error, extra = null) {
  return extra ? { ok: false, error, ...extra } : { ok: false, error };
}

export class RelaySocket {
  constructor(brokerUrl, opts = {}) {
    this.brokerUrl = brokerUrl;
    this.tickMs = opts.tickMs || TICK_MS || 100;
    this.listeners = new Map();
    this.ioListeners = new Map();
    this.io = {
      on: (event, fn) => {
        if (!this.ioListeners.has(event)) this.ioListeners.set(event, []);
        this.ioListeners.get(event).push(fn);
        return this.io;
      },
    };
    this.id = `relay_${randHex(3)}`;
    this.playerId = null;
    this.profile = null;
    this.connected = false;
    this.active = true;
    this.closed = false;
    this.mqtt = null;

    this.isHost = false;
    this.myRoomId = null;
    this._joiningRoomId = null;
    this.room = null;
    this.game = null;
    this._timer = null;
    this._lastTick = 0;
    this._heartbeatTimer = null;
    this._cleanupTimer = null;

    this.pending = new Map();
    this._reqSeq = 0;
    this._seenReq = new Set();
    this._subscribed = new Set();
    this._rooms = new Map();
    this._lastChatAt = new Map();
    this._messageSeq = 0;
  }

  /* ───────────── socket.io-совместимый интерфейс ───────────── */

  on(event, fn) {
    if (typeof fn !== 'function') return this;
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
    return this;
  }

  off(event, fn) {
    const list = this.listeners.get(event);
    if (!list) return this;
    if (!fn) this.listeners.delete(event);
    else this.listeners.set(event, list.filter((f) => f !== fn));
    return this;
  }

  removeAllListeners() {
    this.listeners.clear();
    return this;
  }

  _dispatch(event, payload) {
    const list = this.listeners.get(event) || [];
    for (const fn of list.slice()) {
      try {
        fn(payload);
      } catch (err) {
        console.warn('[relay] handler error', event, err);
      }
    }
  }

  _dispatchIo(event) {
    for (const fn of (this.ioListeners.get(event) || []).slice()) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }

  connect() {
    if (this.closed) {
      this.closed = false;
      this.active = true;
    }
    if (this.mqtt) return this;
    this.mqtt = new MqttLite(this.brokerUrl);
    this.mqtt.on('connect', () => {
      this.connected = true;
      this._dispatchIo('reconnect_attempt');
      this._dispatch('connect');
      if (!this._heartbeatTimer) this._startHeartbeat();
    });
    this.mqtt.on('close', () => {
      this.connected = false;
      this._dispatch('disconnect');
    });
    this.mqtt.on('message', (topic, text) => this._onMqttMessage(topic, text));
    this.mqtt.on('error', () => {
      if (!this.connected) {
        this._dispatch('connect_error');
      }
    });
    this.mqtt.subscribe(`${LOBBY_PREFIX}+`);
    this.mqtt.connect();
    return this;
  }

  disconnect() {
    this.active = false;
    this.closed = true;
    if (this.mqtt) {
      try {
        this.mqtt.close();
      } catch {
        /* ignore */
      }
      this.mqtt = null;
    }
    this.connected = false;
    this._stopHeartbeat();
  }

  emit(event, payload, ack) {
    const done = typeof ack === 'function' ? ack : null;
    this._handleEmit(event, payload || {})
      .then((res) => {
        if (done) done(res);
      })
      .catch((err) => {
        if (done) done({ ok: false, error: err?.message || 'Ошибка релея' });
      });
    return this;
  }

  /* ───────────── MQTT-транспорт ───────────── */

  _publish(topic, obj, opts = {}) {
    if (!this.mqtt) return false;
    return this.mqtt.publish(topic, typeof obj === 'string' ? obj : JSON.stringify(obj), opts);
  }

  _publishRoom(obj, roomId = this.myRoomId) {
    if (!roomId) return false;
    const msg = { ...obj, from: obj.from || this.playerId || this.id };
    return this._publish(`${ROOM_PREFIX}${roomId}`, msg);
  }

  _subRoom(roomId) {
    const topic = `${ROOM_PREFIX}${roomId}`;
    if (!roomId || this._subscribed.has(topic)) return;
    this._subscribed.add(topic);
    if (this.mqtt) this.mqtt.subscribe(topic);
  }

  _onMqttMessage(topic, text) {
    if (topic.startsWith(LOBBY_PREFIX)) {
      const id = topic.slice(LOBBY_PREFIX.length);
      if (!text) {
        this._rooms.delete(id);
      } else {
        try {
          const sum = JSON.parse(text);
          if (sum && typeof sum === 'object') this._rooms.set(id, sum);
        } catch {
          /* ignore */
        }
      }
      this._emitLobby();
      return;
    }
    if (!topic.startsWith(ROOM_PREFIX)) return;
    const roomId = topic.slice(ROOM_PREFIX.length);
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.k === 'q') {
      if (!this.isHost || !this.room || this.room.id !== roomId) return;
      if (!msg.from || msg.from === this.playerId) return;
      if (this._seenReq.has(msg.id)) return;
      this._seenReq.add(msg.id);
      if (this._seenReq.size > 400) this._seenReq.clear();
      Promise.resolve(this._hostRequest(msg.from, msg.event, msg.payload || {}))
        .then((res) => this._publishRoom({ k: 'r', id: msg.id, to: msg.from, res }, roomId))
        .catch((err) => {
          this._publishRoom({ k: 'r', id: msg.id, to: msg.from, res: fail(err?.message || 'Ошибка хоста') }, roomId);
        });
      return;
    }

    if (msg.k === 'r') {
      if (msg.to !== this.playerId) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      p.resolve(msg.res && typeof msg.res === 'object' ? msg.res : { ok: true });
      return;
    }

    if (msg.k === 'e') {
      if (msg.from === (this.playerId || this.id)) return;
      if (msg.to && msg.to !== this.playerId) return;
      if (msg.e === 'room:state') {
        const rid = msg.p && msg.p.id;
        const expect = this.myRoomId || this._joiningRoomId;
        if (!rid || rid !== expect) return;
        if (!this.isHost) {
          this.room = msg.p;
          if (this._joiningRoomId && rid === this._joiningRoomId) this.myRoomId = rid;
        }
      }
      this._dispatch(msg.e, msg.p);
    }
  }

  _rpc(roomId, event, payload = {}, timeout = ACK_TIMEOUT_MS) {
    return new Promise((resolve) => {
      if (!roomId) {
        resolve(fail('Нет комнаты'));
        return;
      }
      this._subRoom(roomId);
      const id = `${this.playerId || this.id}_${++this._reqSeq}`;
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        resolve(fail('Хост не ответил. Проверьте связь.'));
      }, timeout);
      this.pending.set(id, { resolve, timer });
      this._publishRoom({ k: 'q', id, from: this.playerId || this.id, event, payload }, roomId);
    });
  }

  /* ───────────── клиентские вызовы (как server) ───────────── */

  async _handleEmit(event, payload) {
    switch (event) {
      case 'profile:hello':
        return this._onHello(payload);
      case 'lobby:list': {
        const rooms = this._lobbyRooms();
        this._dispatch('lobby:rooms', rooms);
        return { ok: true, rooms };
      }
      case 'lobby:ping':
        return { ok: true };
      case 'room:create':
        return this._clientCreate(payload);
      case 'room:join':
        return this._clientJoin(payload);
      case 'room:leave':
        return this._clientLeave();
      case 'room:update':
      case 'room:setReady':
      case 'room:start':
      case 'room:rematch':
      case 'room:backToLobby':
      case 'room:chat':
      case 'game:action':
        return this._clientRoomReq(event, payload);
      default:
        return { ok: true };
    }
  }

  _onHello(payload) {
    const pid = safeId(payload.playerId) || this.playerId || safeId(this.id) || `p_${randHex(4)}`;
    this.playerId = pid;
    this.profile = {
      playerId: pid,
      name: clean(payload.name, 40) || 'Игрок',
      company: clean(payload.company, 60) || '',
      color: safeColor(payload.color),
    };
    if (this.isHost && this.room) {
      const member = this.room.members.find((m) => m.playerId === pid);
      if (member) {
        member.name = this.profile.name;
        member.company = this.profile.company;
        member.color = this.profile.color;
      }
      return { ok: true, profile: this.profile, room: this._publicRoom(this.room), game: null };
    }
    if (!this.isHost && this.myRoomId && this.room) {
      return { ok: true, profile: this.profile, room: this._publicRoom(this.room), game: null };
    }
    return { ok: true, profile: this.profile, room: null, game: null };
  }

  async _clientCreate(payload) {
    if (this.myRoomId) return fail('Вы уже в комнате');
    const res = await this._hostRequest(this.playerId, 'room:create', payload || {});
    return res;
  }

  async _clientJoin(payload) {
    const roomId = clean(payload.roomId, 64);
    if (!roomId) return fail('Не указан код комнаты');
    if (this.myRoomId) {
      if (this.myRoomId === roomId) return { ok: true, room: this._publicRoom(this.room) };
      return fail('Вы уже в другой комнате');
    }
    if (this._joiningRoomId) return fail('Подключение уже идёт');
    this._joiningRoomId = roomId;
    this._subRoom(roomId);
    const res = await this._rpc(roomId, 'room:join', { roomId, profile: this.profile });
    this._joiningRoomId = null;
    if (res && res.ok) {
      this.myRoomId = roomId;
      this.isHost = false;
      if (res.room) this.room = res.room;
    }
    return res;
  }

  async _clientLeave() {
    if (this.isHost) {
      if (this.room) this._hostRequest(this.playerId, 'room:leave', {});
      this.isHost = false;
      this.myRoomId = null;
      this.room = null;
      return { ok: true };
    }
    const roomId = this.myRoomId;
    if (roomId) {
      const res = await this._rpc(roomId, 'room:leave', {}, 2500);
      // даже если хост не ответил — выходим локально
      if (!res || !res.ok) {
        /* ignore */
      }
    }
    this.myRoomId = null;
    this._joiningRoomId = null;
    this.room = null;
    return { ok: true };
  }

  _clientRoomReq(event, payload) {
    if (!this.myRoomId && !this.isHost) return Promise.resolve(fail('Вы не в комнате'));
    if (this.isHost) return Promise.resolve(this._hostRequest(this.playerId, event, payload || {}));
    return this._rpc(this.myRoomId, event, payload || {});
  }

  /* ───────────── авторитетная комната на ПК хоста ───────────── */

  _memberOf(room, playerId) {
    return room?.members?.find((m) => m.playerId === playerId) || null;
  }

  _humanMembers(room) {
    return (room?.members || []).filter((m) => m && !m.isBot);
  }

  _publicRoom(room) {
    if (!room) return null;
    return {
      id: room.id,
      name: room.name,
      hostId: room.hostId,
      status: room.status,
      maxPlayers: room.maxPlayers,
      settings: { botCount: room.settings.botCount, botDifficulty: room.settings.botDifficulty },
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
      messages: (room.messages || []).map((m) => ({ ...m })),
      createdAt: room.createdAt,
      gameId: room.gameId,
    };
  }

  _summary(room) {
    const humans = this._humanMembers(room);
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
      ts: Date.now(),
    };
  }

  _publishSummary() {
    if (!this.isHost || !this.room) return;
    const sum = this._summary(this.room);
    this._rooms.set(sum.id, sum);
    this._publish(`${LOBBY_PREFIX}${sum.id}`, sum, { retain: true });
  }

  _lobbyRooms() {
    const now = Date.now();
    const list = [];
    for (const [id, sum] of this._rooms) {
      if (!sum || typeof sum !== 'object') continue;
      if (now - Number(sum.ts || 0) > MAX_ROOM_LIST_AGE_MS) {
        this._rooms.delete(id);
        continue;
      }
      const { ts, ...rest } = sum;
      list.push(rest);
    }
    list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return list;
  }

  _emitLobby() {
    const list = this._lobbyRooms();
    this._dispatch('lobby:rooms', list);
    this._dispatch('lobby:stats', { online: Math.max(1, list.length), rooms: list.length });
  }

  _syncBots(room, botCount, difficulty) {
    const humans = room.members.filter((m) => !m.isBot);
    const oldBots = room.members.filter((m) => m.isBot);
    const maxBots = Math.max(0, room.maxPlayers - humans.length);
    const want = clamp(botCount, 0, maxBots);
    const bots = oldBots.slice(0, want);
    for (const bot of bots) bot.difficulty = difficulty;

    const usedColors = new Set([...humans, ...bots].map((m) => String(m.color || '').toUpperCase()));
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
      });
    }
    room.members = [...humans, ...bots];
    room.settings = { botCount: bots.length, botDifficulty: difficulty };
  }

  _emitEv(event, payload, { to = null, roomId = this.room?.id } = {}) {
    if (!roomId) return;
    if (!to || to === this.playerId) {
      this._dispatch(event, payload);
      if (to === this.playerId) return;
    }
    this._publishRoom({ k: 'e', e: event, p: payload, ...(to ? { to } : {}) }, roomId);
  }

  _broadcastState() {
    if (!this.isHost || !this.room) return;
    this._emitEv('room:state', this._publicRoom(this.room));
    this._publishSummary();
  }

  _hostRequest(fromId, event, payload) {
    if (event === 'room:create') return this._hostCreate(fromId, payload);
    if (event === 'room:join') return this._hostJoin(fromId, payload);
    if (!this.room) return fail('Комната не найдена');
    if (!this._memberOf(this.room, fromId)) return fail('Вы не в комнате');
    switch (event) {
      case 'room:leave':
        return this._hostLeave(fromId);
      case 'room:update':
        return this._hostUpdate(fromId, payload);
      case 'room:setReady':
        return this._hostSetReady(fromId, payload);
      case 'room:start':
        return this._hostStart(fromId);
      case 'room:rematch':
        return this._hostRematch(fromId);
      case 'room:backToLobby':
        return this._hostBackToLobby(fromId);
      case 'room:chat':
        return this._hostChat(fromId, payload);
      case 'game:action':
        return this._hostAction(fromId, payload);
      default:
        return fail('Неизвестное действие');
    }
  }

  _hostCreate(fromId, payload) {
    if (this.room) return fail('Вы уже в комнате');
    const profile = this.profile || {};
    const botCount = clamp(Math.trunc(Number(payload.botCount) || 0), 0, MAX_PLAYERS - 1);
    const botDifficulty = normalizeDifficulty(payload.botDifficulty ?? payload.difficulty);
    let id = makeRoomId();
    while (this._rooms.has(id)) id = makeRoomId();
    const now = Date.now();
    const room = {
      id,
      name: clean(payload.name, 40) || `Комната ${profile.name || 'игрока'}`,
      hostId: fromId,
      status: 'waiting',
      maxPlayers: MAX_PLAYERS,
      settings: { botCount: 0, botDifficulty },
      members: [
        {
          playerId: fromId,
          name: profile.name || 'Хост',
          company: profile.company || '',
          color: safeColor(profile.color),
          isBot: false,
          isHost: true,
          ready: false,
          online: true,
        },
      ],
      messages: [],
      createdAt: now,
      updatedAt: now,
      gameId: null,
      seed: null,
      game: null,
      startedAt: null,
      finishedAt: null,
      lastTickAt: 0,
    };
    this._syncBots(room, botCount, botDifficulty);
    this.isHost = true;
    this.room = room;
    this.myRoomId = id;
    this.game = null;
    this._subRoom(id);
    this._publishSummary();
    this._broadcastState();
    this._emitLobby();
    return { ok: true, room: this._publicRoom(room) };
  }

  _hostJoin(fromId, payload) {
    const room = this.room;
    if (!room || room.id !== clean(payload?.roomId, 64)) return fail('Комната не найдена');
    const existing = this._memberOf(room, fromId);
    if (existing) {
      existing.online = true;
      this._broadcastState();
      return { ok: true, room: this._publicRoom(room) };
    }
    if (room.status !== 'waiting') {
      return fail(room.status === 'ended' ? 'Игра уже закончена' : 'Игра уже началась');
    }
    if (room.members.length >= room.maxPlayers) return fail('Комната заполнена');
    const p = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
    const colorPool = ['#FFC43D', '#4CC9F0', '#7CE38B', '#F472B6'];
    const used = new Set(room.members.map((m) => String(m.color || '').toUpperCase()));
    const color = safeColor(p.color, colorPool.find((c) => !used.has(c)) || '#FFC43D');
    room.members.push({
      playerId: fromId,
      name: clean(p.name, 40) || 'Игрок',
      company: clean(p.company, 60) || '',
      color,
      isBot: false,
      isHost: false,
      ready: false,
      online: true,
    });
    room.updatedAt = Date.now();
    this._broadcastState();
    this._emitLobby();
    return { ok: true, room: this._publicRoom(room) };
  }

  _dissolveRoom() {
    if (this.room) {
      const rid = this.room.id;
      this._dispatch('toast', { type: 'error', message: 'Хост закрыл комнату' });
      this._publishRoom({ k: 'e', e: 'toast', p: { type: 'error', message: 'Хост закрыл комнату' } }, rid);
      try {
        this._publish(`${LOBBY_PREFIX}${rid}`, '', { retain: true });
      } catch {
        /* ignore */
      }
      this._rooms.delete(rid);
    }
    this._stopTimer();
    this.isHost = false;
    this.room = null;
    this.game = null;
    this.myRoomId = null;
    this._emitLobby();
  }

  _hostLeave(fromId) {
    const room = this.room;
    if (!room) return { ok: true };
    if (fromId === room.hostId) {
      this._dissolveRoom();
      return { ok: true };
    }
    const member = this._memberOf(room, fromId);
    if (!member) return { ok: true };
    if (room.status === 'playing' && room.game) {
      const gp = room.game.players?.[fromId];
      if (gp) gp.abandoned = true;
    }
    room.members = room.members.filter((m) => m !== member);
    room.updatedAt = Date.now();
    const humansLeft = this._humanMembers(room);
    if (!humansLeft.length) {
      this._dissolveRoom();
      return { ok: true };
    }
    this._broadcastState();
    this._emitLobby();
    if (room.status === 'playing') this._emitSnapshots();
    return { ok: true };
  }

  _hostUpdate(fromId, payload) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    if (room.hostId !== fromId) return fail('Только хозяин комнаты может менять настройки');
    if (room.status !== 'waiting') return fail('Настройки можно менять только в лобби');
    const humans = this._humanMembers(room).length;
    const maxBots = Math.max(0, room.maxPlayers - humans);
    let botCount = room.settings.botCount;
    if (payload.botCount !== undefined) {
      const raw = Number(payload.botCount);
      if (!Number.isFinite(raw)) return fail('Некорректное количество ботов');
      botCount = clamp(Math.trunc(raw), 0, maxBots);
    }
    let difficulty = room.settings.botDifficulty;
    if (payload.botDifficulty !== undefined) difficulty = normalizeDifficulty(payload.botDifficulty);
    this._syncBots(room, botCount, difficulty);
    room.updatedAt = Date.now();
    this._broadcastState();
    this._emitLobby();
    return { ok: true, room: this._publicRoom(room) };
  }

  _hostSetReady(fromId, payload) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    if (room.status !== 'waiting') return fail('Готовность доступна только в лобби');
    const member = this._memberOf(room, fromId);
    if (!member) return fail('Вы не в комнате');
    member.ready = payload.ready === true;
    room.updatedAt = Date.now();
    this._broadcastState();
    return { ok: true };
  }

  _hostStart(fromId) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    if (room.hostId !== fromId) return fail('Только хозяин комнаты может начать матч');
    if (room.status !== 'waiting') return fail('Матч уже начался');
    const humans = this._humanMembers(room);
    if (!humans.length) return fail('В комнате нет игроков');
    if (!humans.every((m) => m.ready === true)) return fail('Не все игроки готовы');
    if (!this._startMatch()) return fail('Не удалось создать матч. Попробуйте ещё раз');
    this._broadcastState();
    this._emitLobby();
    return { ok: true };
  }

  _hostRematch(fromId) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    if (room.hostId !== fromId) return fail('Только хозяин комнаты может начать реванш');
    if (room.status !== 'ended') return fail('Реванш доступен только после окончания матча');
    const humans = this._humanMembers(room);
    if (!humans.length) return fail('В комнате нет игроков');
    if (!this._startMatch()) return fail('Не удалось создать матч. Попробуйте ещё раз');
    this._broadcastState();
    this._emitLobby();
    return { ok: true };
  }

  _hostBackToLobby(fromId) {
    const room = this.room;
    if (!room) return { ok: true };
    if (room.status === 'playing' && room.game?.status === 'finished') this._finishMatch();
    if (room.status === 'ended') {
      this._stopTimer();
      room.status = 'waiting';
      room.game = null;
      this.game = null;
      room.seed = null;
      room.gameId = null;
      room.finishedAt = null;
      room.startedAt = null;
      room.updatedAt = Date.now();
      for (const m of room.members) m.ready = Boolean(m.isBot);
      this._broadcastState();
      this._emitLobby();
      return { ok: true, room: this._publicRoom(room) };
    }
    if (room.status === 'playing') {
      return this._hostLeave(fromId);
    }
    return { ok: true, room: this._publicRoom(room) };
  }

  _hostChat(fromId, payload) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    const member = this._memberOf(room, fromId);
    if (!member) return fail('Вы не в комнате');
    const now = Date.now();
    const last = this._lastChatAt.get(fromId) || 0;
    if (now - last < 800) return fail('Слишком часто: подождите секунду');
    const text = clean(payload.text, 200);
    if (!text) return fail('Сообщение пустое или слишком длинное');
    this._lastChatAt.set(fromId, now);
    this._messageSeq += 1;
    const message = {
      id: `m_${this._messageSeq}`,
      playerId: fromId,
      name: member.name,
      color: member.color,
      text,
      ts: now,
      system: false,
    };
    room.messages.push(message);
    if (room.messages.length > 60) room.messages.splice(0, room.messages.length - 60);
    room.updatedAt = now;
    this._emitEv('room:chat', { ...message });
    return { ok: true };
  }

  _hostAction(fromId, payload) {
    const room = this.room;
    if (!room) return fail('Комната не найдена');
    if (!this._memberOf(room, fromId)) return fail('Вы не в комнате');
    if (!room.game || room.status === 'waiting') return fail('Вы не в игре');
    if (room.status === 'ended' || room.game.status === 'finished') {
      if (room.status !== 'ended') this._finishMatch();
      return fail('Игра уже закончена');
    }
    if (room.status !== 'playing') return fail('Игра не идёт');
    const action = payload.action;
    if (!action || typeof action !== 'object' || Array.isArray(action)) return fail('Некорректное действие');
    let result;
    try {
      result = applyAction(room.game, fromId, action);
    } catch (err) {
      return fail(err?.message || 'Не удалось выполнить действие');
    }
    if (!result || typeof result !== 'object') result = fail('Некорректное действие');
    else if (result.ok !== true) result = { code: 'ACTION_FAILED', ...result, ok: false, error: result.error || 'Действие невозможно' };
    if (result.ok && room.game && room.game.status === 'finished') this._finishMatch();
    return result;
  }

  /* ───────────── игровой цикл хоста ───────────── */

  _startMatch() {
    const room = this.room;
    if (!room) return false;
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
    const seed = makeSeed();
    let state;
    try {
      state = createGame({ players, goal: GOAL, seed });
    } catch (err) {
      console.warn('[relay] createGame failed', err);
      return false;
    }
    if (!state || typeof state !== 'object' || !state.players) return false;
    state.seed = state.seed ?? seed;
    state.aiWar = { ...(state.aiWar || {}), clientResolve: true };
    for (const player of Object.values(state.players)) {
      if (!player || !player.isBot) continue;
      try {
        if (!player._ai && typeof ai.createBotMemory === 'function') player._ai = ai.createBotMemory(player, state);
      } catch {
        /* ignore */
      }
    }
    const now = Date.now();
    room.seed = seed;
    room.game = state;
    room.status = 'playing';
    room.gameId = `g_${randHex(5)}`;
    room.startedAt = now;
    room.finishedAt = null;
    room.updatedAt = now;
    room.lastTickAt = nowMs();
    for (const m of room.members) m.ready = Boolean(m.isBot);
    this.game = state;
    this._stopTimer();
    this._timer = setInterval(() => this._tick(), this.tickMs);
    this._sendGameStart();
    return true;
  }

  _sendGameStart() {
    const room = this.room;
    const state = this.game;
    if (!room || !state) return;
    for (const member of this._humanMembers(room)) {
      let snap;
      try {
        snap = buildSnapshot(state, member.playerId, { serverTime: Date.now() });
      } catch (err) {
        console.warn('[relay] snapshot failed', err);
        continue;
      }
      const payload = { roomId: room.id, seed: room.seed, mode: 'online', ...snap };
      if (member.playerId === this.playerId) this._dispatch('game:start', payload);
      else this._publishRoom({ k: 'e', e: 'game:start', p: payload, to: member.playerId }, room.id);
    }
  }

  _tick() {
    const room = this.room;
    const state = this.game;
    if (!this.isHost || !room || !state || room.status !== 'playing') return;
    const now = nowMs();
    const last = room.lastTickAt || now;
    const raw = (now - last) / 1000;
    room.lastTickAt = now;
    const dt = clamp(Number.isFinite(raw) ? raw : this.tickMs / 1000, 0.05, 0.5);

    if (state.status === 'finished') {
      this._finishMatch();
      return;
    }
    try {
      tickGame(state, dt);
    } catch (err) {
      console.warn('[relay] tickGame failed', err);
    }
    if (state.status === 'finished') {
      this._finishMatch();
      return;
    }
    for (const [botId, player] of Object.entries(state.players || {})) {
      if (!player || !player.isBot || player.abandoned) continue;
      try {
        if (typeof ai.botTick === 'function') ai.botTick(state, botId, dt);
      } catch {
        /* ignore */
      }
      if (state.status === 'finished') break;
    }
    if (state.status === 'finished') {
      this._finishMatch();
      return;
    }
    this._emitSnapshots();
  }

  _emitSnapshots() {
    const room = this.room;
    const state = this.game;
    if (!this.isHost || !room || !state) return;
    if (room.status !== 'playing' && room.status !== 'ended') return;
    for (const member of this._humanMembers(room)) {
      let snap;
      try {
        snap = buildSnapshot(state, member.playerId, { serverTime: Date.now() });
      } catch (err) {
        console.warn('[relay] snapshot failed', err);
        continue;
      }
      const payload = { roomId: room.id, ...snap };
      if (member.playerId === this.playerId) this._dispatch('game:snapshot', payload);
      else this._publishRoom({ k: 'e', e: 'game:snapshot', p: payload, to: member.playerId }, room.id);
    }
  }

  _finishMatch() {
    const room = this.room;
    const state = this.game;
    if (!room || !state || room.status === 'ended') return;
    this._stopTimer();
    room.status = 'ended';
    room.finishedAt = Date.now();
    room.updatedAt = Date.now();
    this._emitSnapshots();
    this._broadcastState();
    this._emitLobby();
  }

  _stopTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  _startHeartbeat() {
    if (this._heartbeatTimer) return;
    this._heartbeatTimer = setInterval(() => {
      if (this.isHost && this.room) this._publishSummary();
      this._emitLobby();
    }, ROOM_HEARTBEAT_MS);
    this._cleanupTimer = setInterval(() => {
      if (this.isHost && this.room) this._publishSummary();
    }, 5000);
  }

  _stopHeartbeat() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._cleanupTimer) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
    this._stopTimer();
  }
}

export function createRelaySocket(brokerUrl, opts) {
  return new RelaySocket(brokerUrl, opts);
}

export default createRelaySocket;
