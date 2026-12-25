/**
 * АМПЕРИЯ — интеграционные тесты сервера (реальный HTTP + Socket.IO на случайном порту).
 * Запуск: npx vitest run tests/server.test.js
 */
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../server/src/index.js';
import { START_CASH, GOAL } from '../shared/config.js';
import { isTerrainBuildable } from '../shared/map.js';

/* ─────────────────────────── инфраструктура ─────────────────────────── */

const contexts = [];
const openClients = [];
let pidCounter = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function nextPid(prefix = 'player') {
  pidCounter += 1;
  return `${prefix}-${pidCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

async function launchServer(options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'amperia-server-test-'));
  const server = createAppServer({ dataDir, port: 0, serveStatic: false, ...options });
  const { port } = await server.start();
  const ctx = {
    server,
    dataDir,
    port,
    url: `http://127.0.0.1:${port}`,
    stopped: false,
    async stop() {
      if (ctx.stopped) return;
      ctx.stopped = true;
      await server.stop();
    },
    async destroy() {
      await ctx.stop();
      try {
        fs.rmSync(ctx.dataDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
  contexts.push(ctx);
  return ctx;
}

async function connect(url) {
  const socket = ioClient(url, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    timeout: 6000,
  });
  openClients.push(socket);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 6000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

function waitForEvent(socket, event, predicate = () => true, timeout = 7000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for "${event}"`));
    }, timeout);
    function handler(payload) {
      let ok = true;
      try {
        ok = predicate(payload);
      } catch {
        ok = false;
      }
      if (!ok) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 6000);
    const cb = (response) => {
      clearTimeout(timer);
      resolve(response);
    };
    if (payload === undefined) socket.emit(event, cb);
    else socket.emit(event, payload, cb);
  });
}

async function poll(fn, predicate, { timeout = 5000, interval = 30, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await fn();
    if (predicate(last)) return last;
    await sleep(interval);
  }
  throw new Error(`poll timeout (${label}): ${JSON.stringify(last)}`);
}

async function helloAs(socket, overrides = {}) {
  const profile = {
    playerId: nextPid(),
    name: 'Иван Тестов',
    company: 'Тест Энерго',
    color: '#FFC43D',
    ...overrides,
  };
  const res = await emitAck(socket, 'profile:hello', profile);
  expect(res.ok).toBe(true);
  return { profile, res };
}

async function createRoom(socket, payload = {}) {
  const res = await emitAck(socket, 'room:create', {
    name: 'Тестовая комната',
    botCount: 0,
    botDifficulty: 'normal',
    ...payload,
  });
  expect(res.ok).toBe(true);
  return res.room;
}

/** Готовит всех людей и стартует матч; возвращает game:start для каждого сокета. */
async function startMatch(hostSocket, humanSockets) {
  const waiters = humanSockets.map((s) =>
    waitForEvent(s, 'game:start', (p) => p && p.status === 'playing'),
  );
  for (const socket of humanSockets) {
    const r = await emitAck(socket, 'room:setReady', { ready: true });
    expect(r.ok).toBe(true);
  }
  const ack = await emitAck(hostSocket, 'room:start');
  expect(ack).toEqual({ ok: true });
  return Promise.all(waiters);
}

/**
 * HTTP-запрос к локальному тестовому серверу через node:http.
 * Не используем global fetch: он бросает «bad port» для некоторых случайных
 * эфемерных портов, которые ОС может выдать тестовому серверу (флейки).
 */
function httpJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(raw);
          } catch {
            body = null;
          }
          resolve({ status: res.statusCode, body, headers: res.headers });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

function pickBuildableTiles(count, exclude = []) {
  const out = [];
  for (let y = 0; y < 18 && out.length < count; y += 1) {
    for (let x = 0; x < 28 && out.length < count; x += 1) {
      if (!isTerrainBuildable(x, y, 'mini')) continue;
      if (exclude.some((t) => t.x === x && t.y === y)) continue;
      out.push({ x, y });
    }
  }
  return out;
}

afterEach(async () => {
  while (openClients.length) {
    const socket = openClients.pop();
    try {
      socket.removeAllListeners();
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }
  while (contexts.length) {
    const ctx = contexts.pop();
    try {
      await ctx.destroy();
    } catch {
      /* ignore */
    }
  }
});

/* ─────────────────────────── HTTP / REST ─────────────────────────── */

describe('HTTP API', () => {
  it('GET /api/health возвращает сводку сервера', async () => {
    const ctx = await launchServer();
    const { status, body } = await httpJson(`${ctx.url}/api/health`);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.service).toBe('amperia');
    expect(body.rooms).toBe(0);
    expect(body.players).toBe(0);
    expect(body.online).toBe(0);
    expect(typeof body.uptime).toBe('number');
    expect(body.version).toBe('1.0.0');

    // Без собранного dist на / отдаётся JSON-подсказка, а неизвестный API — 404.
    const root = await httpJson(`${ctx.url}/`);
    expect(root.status).toBe(200);
    expect(root.body.ok).toBe(true);
    expect(typeof root.body.message).toBe('string');

    const missing = await httpJson(`${ctx.url}/api/unknown`);
    expect(missing.status).toBe(404);
    expect(typeof missing.body.error).toBe('string');
  });

  it('POST/GET /api/profile создаёт, обновляет и санитизирует профиль', async () => {
    const ctx = await launchServer();
    const playerId = nextPid('rest');

    // Создание: лишние пробелы схлопываются, цвет приводится к канону.
    const created = await httpJson(`${ctx.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId,
        name: '  Анна   Вольт  ',
        company: 'Свет   Сервис',
        color: '#4cc9f0',
      }),
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      playerId,
      name: 'Анна Вольт',
      company: 'Свет Сервис',
      color: '#4CC9F0',
      games: 0,
      wins: 0,
      bestTimeSec: null,
      bestCash: 0,
      totalEarned: 0,
    });
    expect(typeof created.body.createdAt).toBe('number');
    expect(typeof created.body.updatedAt).toBe('number');

    // GET возвращает тот же профиль.
    const fetched = await httpJson(`${ctx.url}/api/profile/${playerId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body).toEqual(created.body);

    // Обновление: невалидные имя/компания/цвет игнорируются, hex принимается.
    const updated = await httpJson(`${ctx.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId, name: 'Я', company: 42, color: '#123456' }),
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Анна Вольт');
    expect(updated.body.company).toBe('Свет Сервис');
    expect(updated.body.color).toBe('#123456');

    // Длинное имя обрезается до 18 символов, цвет вне палитры/hex не меняется.
    const longName = 'ОченьДлинноеИмяИгрокаКотороеНеВлезает';
    const trimmed = await httpJson(`${ctx.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId, name: longName, color: 'purple' }),
    });
    expect(trimmed.status).toBe(200);
    expect(trimmed.body.name).toBe(longName.slice(0, 18));
    expect(trimmed.body.name.length).toBe(18);
    expect(trimmed.body.color).toBe('#123456');

    // Ошибки.
    const noId = await httpJson(`${ctx.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Без Айди' }),
    });
    expect(noId.status).toBe(400);
    expect(typeof noId.body.error).toBe('string');

    const badJson = await httpJson(`${ctx.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"playerId":',
    });
    expect(badJson.status).toBe(400);
    expect(typeof badJson.body.error).toBe('string');

    const unknown = await httpJson(`${ctx.url}/api/profile/${nextPid('ghost')}`);
    expect(unknown.status).toBe(404);
    expect(typeof unknown.body.error).toBe('string');

    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.players).toBe(1);
  });

  it('GET /api/leaderboard пуст без сыгранных матчей', async () => {
    const ctx = await launchServer();
    const { status, body } = await httpJson(`${ctx.url}/api/leaderboard`);
    expect(status).toBe(200);
    expect(Array.isArray(body.leaders)).toBe(true);
    expect(body.leaders).toHaveLength(0);
    expect(body.updatedAt).toBeNull();
  });
});

/* ─────────────────────────── Профиль и комнаты ─────────────────────────── */

describe('Socket.IO: профиль, комнаты, лобби', () => {
  it('profile:hello сохраняет профиль, room:create добавляет ботов и рассылает состояние', async () => {
    const ctx = await launchServer();
    const host = await connect(ctx.url);
    const observer = await connect(ctx.url);
    const { profile, res: helloRes } = await helloAs(host, {
      name: 'Пётр Киловатт',
      company: 'Вольт Трейд',
      color: '#63D68B',
    });
    expect(helloRes).toMatchObject({ ok: true, room: null, game: null });
    expect(helloRes.profile.playerId).toBe(profile.playerId);

    const rest = await httpJson(`${ctx.url}/api/profile/${profile.playerId}`);
    expect(rest.status).toBe(200);
    expect(rest.body.name).toBe('Пётр Киловатт');

    const lobbyListPromise = waitForEvent(
      observer,
      'lobby:rooms',
      (rooms) => Array.isArray(rooms) && rooms.length === 1,
    );
    const room = await createRoom(host, {
      name: 'Заря-1',
      botCount: 2,
      botDifficulty: 'hard',
    });

    expect(room).toMatchObject({
      name: 'Заря-1',
      hostId: profile.playerId,
      status: 'waiting',
      maxPlayers: 4,
      settings: { botCount: 2, botDifficulty: 'hard' },
      messages: [],
      gameId: null,
    });
    expect(room.members).toHaveLength(3);
    expect(room.members.filter((m) => !m.isBot)).toHaveLength(1);
    expect(room.members.find((m) => m.playerId === profile.playerId)).toMatchObject({
      name: 'Пётр Киловатт',
      company: 'Вольт Трейд',
      color: '#63D68B',
      isBot: false,
      isHost: true,
      ready: false,
      online: true,
    });
    const bots = room.members.filter((m) => m.isBot);
    expect(bots).toHaveLength(2);
    for (const bot of bots) {
      expect(bot.ready).toBe(true);
      expect(bot.isHost).toBe(false);
      expect(typeof bot.name).toBe('string');
      expect(bot.color).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(new Set(room.members.map((m) => m.color)).size).toBe(3);

    const rooms = await lobbyListPromise;
    expect(rooms[0]).toMatchObject({
      id: room.id,
      name: 'Заря-1',
      hostName: 'Пётр Киловатт',
      status: 'waiting',
      humans: 1,
      bots: 2,
      total: 3,
      maxPlayers: 4,
      botDifficulty: 'hard',
    });

    // Прямой запрос lobby:list и lobby:ping.
    const list = await emitAck(observer, 'lobby:list');
    expect(list.ok).toBe(true);
    expect(list.rooms).toHaveLength(1);
    const ping = await emitAck(observer, 'lobby:ping');
    expect(ping.ok).toBe(true);
    expect(typeof ping.ts).toBe('number');

    // room:update: только хост; количество ботов ограничено свободными слотами.
    const updated = await emitAck(host, 'room:update', { botCount: 9, botDifficulty: 'easy' });
    expect(updated.ok).toBe(true);
    expect(updated.room.settings).toEqual({ botCount: 3, botDifficulty: 'easy' });
    expect(updated.room.members).toHaveLength(4);

    const badDifficulty = await emitAck(host, 'room:update', { botDifficulty: 'nightmare' });
    expect(badDifficulty.ok).toBe(false);
    expect(typeof badDifficulty.error).toBe('string');

    const badCount = await emitAck(host, 'room:update', { botCount: 'много' });
    expect(badCount.ok).toBe(false);

    const fewer = await emitAck(host, 'room:update', { botCount: 1 });
    expect(fewer.ok).toBe(true);
    expect(fewer.room.settings.botCount).toBe(1);
    expect(fewer.room.members).toHaveLength(2);
  });

  it('room:join, готовность, старт только хостом, game:start и снапшоты', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const c = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Алиса Ампер' });
    const { profile: pb } = await helloAs(b, { name: 'Борис Вольт' });
    await helloAs(c, { name: 'Вера Ватт' });

    const room = await createRoom(a, { botCount: 0 });

    // Второй игрок входит; оба получают room:state.
    const stateA1 = waitForEvent(a, 'room:state', (r) => r.members.length === 2);
    const stateB1 = waitForEvent(b, 'room:state', (r) => r.members.length === 2);
    const joined = await emitAck(b, 'room:join', { roomId: room.id });
    expect(joined.ok).toBe(true);
    expect(joined.room.members).toHaveLength(2);
    expect(joined.room.members.find((m) => m.playerId === pb.playerId)).toMatchObject({
      isBot: false,
      isHost: false,
      ready: false,
      online: true,
    });
    await Promise.all([stateA1, stateB1]);

    // Параллельный вход в ту же комнату и повторный вход.
    const rejoin = await emitAck(b, 'room:join', { roomId: room.id });
    expect(rejoin.ok).toBe(true);

    // Не-хост не может менять настройки и начинать.
    const updByB = await emitAck(b, 'room:update', { botCount: 1 });
    expect(updByB.ok).toBe(false);
    expect(typeof updByB.error).toBe('string');

    // Хост добавляет двух ботов (всего 4 участника).
    const upd = await emitAck(a, 'room:update', { botCount: 2, botDifficulty: 'normal' });
    expect(upd.ok).toBe(true);
    expect(upd.room.members).toHaveLength(4);
    expect(upd.room.members.filter((m) => m.isBot)).toHaveLength(2);

    // Пятый участник не влезает.
    const full = await emitAck(c, 'room:join', { roomId: room.id });
    expect(full.ok).toBe(false);
    expect(typeof full.error).toBe('string');

    // Старт без готовности.
    let startRes = await emitAck(a, 'room:start');
    expect(startRes.ok).toBe(false);

    // B готов, A ещё нет.
    let res = await emitAck(b, 'room:setReady', { ready: true });
    expect(res).toEqual({ ok: true });
    startRes = await emitAck(a, 'room:start');
    expect(startRes.ok).toBe(false);

    // A готов; B (не хост) стартовать не может.
    res = await emitAck(a, 'room:setReady', { ready: true });
    expect(res).toEqual({ ok: true });
    startRes = await emitAck(b, 'room:start');
    expect(startRes.ok).toBe(false);
    expect(typeof startRes.error).toBe('string');

    // Хост стартует: оба получают game:start, затем снапшоты.
    const startWaiterA = waitForEvent(a, 'game:start', (p) => p && p.status === 'playing');
    const startWaiterB = waitForEvent(b, 'game:start', (p) => p && p.status === 'playing');
    const snapshotWaiterA = waitForEvent(
      a,
      'game:snapshot',
      (p) => p && p.status === 'playing' && p.elapsed > 0,
    );
    const snapshotWaiterB = waitForEvent(
      b,
      'game:snapshot',
      (p) => p && p.status === 'playing' && p.elapsed > 0,
    );
    res = await emitAck(a, 'room:start');
    expect(res).toEqual({ ok: true });

    const [startA, startB] = await Promise.all([startWaiterA, startWaiterB]);
    for (const [start, pid] of [
      [startA, pa.playerId],
      [startB, pb.playerId],
    ]) {
      expect(start.roomId).toBe(room.id);
      expect(start.mode).toBe('online');
      expect(typeof start.seed).toBe('number');
      expect(start.status).toBe('playing');
      expect(start.goal).toBe(GOAL);
      expect(start.self.id).toBe(pid);
      expect(start.self.isBot).toBe(false);
      expect(start.self.cash).toBe(START_CASH);
      expect(start.self.buildings).toEqual({});
      expect(start.winnerId).toBeNull();
      expect(start.results).toBeNull();
      expect(Array.isArray(start.standings)).toBe(true);
      expect(start.standings).toHaveLength(4); // 2 человека + 2 бота
      expect(start.standings.find((s) => s.id === pa.playerId).isBot).toBe(false);
      expect(typeof start.serverTime).toBe('number');
    }
    expect(startA.seed).toBe(startB.seed);

    const [snapA, snapB] = await Promise.all([snapshotWaiterA, snapshotWaiterB]);
    expect(snapA.roomId).toBe(room.id);
    expect(snapA.self.id).toBe(pa.playerId);
    expect(snapB.self.id).toBe(pb.playerId);
    expect(snapA.elapsed).toBeGreaterThan(0);
    expect(snapA.status).toBe('playing');
    expect(snapA.peak).toMatchObject({ active: false, multiplier: 1 });
    expect(snapA.self).not.toHaveProperty('_ai');

    // После старта комната playing: вход/настройки/готовность недоступны.
    const joinAfterStart = await emitAck(c, 'room:join', { roomId: room.id });
    expect(joinAfterStart.ok).toBe(false);
    const updateAfterStart = await emitAck(a, 'room:update', { botCount: 0 });
    expect(updateAfterStart.ok).toBe(false);
    const readyAfterStart = await emitAck(a, 'room:setReady', { ready: false });
    expect(readyAfterStart.ok).toBe(false);

    const list = await emitAck(c, 'lobby:list');
    expect(list.rooms).toHaveLength(1);
    expect(list.rooms[0]).toMatchObject({ id: room.id, status: 'playing', humans: 2, bots: 2 });

    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.online).toBe(3);
    expect(health.body.rooms).toBe(1);
  });

  it('room:chat рассылает сообщение, санитизирует текст и ограничивает частоту', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const outsider = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Алиса Чат' });
    const { profile: pb } = await helloAs(b, { name: 'Борис Чат' });
    await helloAs(outsider, { name: 'Чужой' });

    const room = await createRoom(a, { botCount: 1 });
    await emitAck(b, 'room:join', { roomId: room.id });

    const chatOnB = waitForEvent(b, 'room:chat', (m) => m.text === 'Привет, мир!');
    const chatOnA = waitForEvent(a, 'room:chat', (m) => m.text === 'Привет, мир!');
    let res = await emitAck(a, 'room:chat', { text: '  Привет,\n  \u0007 мир!  ' });
    expect(res).toEqual({ ok: true });
    const [msgA, msgB] = await Promise.all([chatOnA, chatOnB]);
    for (const msg of [msgA, msgB]) {
      expect(msg).toMatchObject({
        playerId: pa.playerId,
        name: 'Алиса Чат',
        color: '#FFC43D',
        text: 'Привет, мир!',
        system: false,
      });
      expect(typeof msg.id).toBe('string');
      expect(typeof msg.ts).toBe('number');
    }
    expect(msgB).toEqual(msgA);

    // Слишком часто.
    const tooFast = await emitAck(a, 'room:chat', { text: 'Второе подряд' });
    expect(tooFast.ok).toBe(false);
    expect(typeof tooFast.error).toBe('string');

    // Не участник комнаты писать не может.
    const outsiderRes = await emitAck(outsider, 'room:chat', { text: 'Я не в комнате' });
    expect(outsiderRes.ok).toBe(false);

    // Пустые и нестроковые сообщения.
    await sleep(540);
    const empty = await emitAck(b, 'room:chat', { text: '   \u0000  ' });
    expect(empty.ok).toBe(false);
    const notString = await emitAck(b, 'room:chat', { text: 12345 });
    expect(notString.ok).toBe(false);

    // Длинное сообщение обрезается до 200 символов.
    const longText = 'Э'.repeat(260);
    const longWait = waitForEvent(a, 'room:chat', (m) => m.text.length === 200);
    res = await emitAck(b, 'room:chat', { text: longText });
    expect(res).toEqual({ ok: true });
    const longMsg = await longWait;
    expect(longMsg.text).toBe('Э'.repeat(200));
    expect(longMsg.playerId).toBe(pb.playerId);

    // История сообщений хранится в комнате (порядок и содержимое).
    const state = await emitAck(b, 'room:join', { roomId: room.id });
    expect(state.ok).toBe(true);
    expect(state.room.messages.map((m) => m.text)).toEqual(['Привет, мир!', 'Э'.repeat(200)]);
  });

  it('история чата хранится в комнате и приходит в room:state при переподключении', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Алиса История' });
    const { profile: pb } = await helloAs(b, { name: 'Борис История' });
    const room = await createRoom(a);
    await emitAck(b, 'room:join', { roomId: room.id });

    const first = waitForEvent(b, 'room:chat', (m) => m.text === 'Первое сообщение');
    let res = await emitAck(a, 'room:chat', { text: 'Первое сообщение' });
    expect(res).toEqual({ ok: true });
    await first;

    await sleep(540);
    const second = waitForEvent(b, 'room:chat', (m) => m.text === 'Второе сообщение');
    res = await emitAck(a, 'room:chat', { text: 'Второе сообщение' });
    expect(res).toEqual({ ok: true });
    await second;

    // Новый сокет A с тем же playerId вытесняет старый и получает room:state с историей.
    const a2 = await connect(ctx.url);
    const evicted = waitForEvent(a, 'disconnect');
    const statePromise = waitForEvent(a2, 'room:state', (r) => r.id === room.id);
    const hello = await emitAck(a2, 'profile:hello', {
      playerId: pa.playerId,
      name: pa.name,
      company: pa.company,
      color: pa.color,
    });
    expect(hello.ok).toBe(true);
    expect(hello.room.messages.map((m) => m.text)).toEqual([
      'Первое сообщение',
      'Второе сообщение',
    ]);
    expect(hello.room.messages[0]).toMatchObject({
      playerId: pa.playerId,
      name: 'Алиса История',
      system: false,
    });
    const state = await statePromise;
    expect(state.messages.map((m) => m.text)).toEqual(['Первое сообщение', 'Второе сообщение']);
    await evicted;
    void pb;
  });
});

/* ─────────────────────────── Игровые действия ─────────────────────────── */

describe('Socket.IO: игровые действия', () => {
  it('game:action build/wire, ошибки движка и нехватка денег', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const loner = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Строитель Тест' });
    await helloAs(loner, { name: 'Наблюдатель' });

    const room = await createRoom(a, { botCount: 0 });
    await startMatch(a, [a]);

    // Валидная постройка мини-станции рядом с Новгородом (25,8).
    let res = await emitAck(a, 'game:action', {
      action: { type: 'build', building: 'mini', x: 24, y: 8 },
    });
    expect(res).toEqual({ ok: true, type: 'build', id: 'b1' });

    // Кабель к выходу Новгорода (длина 1 → $16).
    res = await emitAck(a, 'game:action', {
      action: { type: 'wire', a: 'b1', b: 'exit:novgorod' },
    });
    expect(res).toEqual({ ok: true, type: 'wire', id: 'w1' });

    const snap = await waitForEvent(
      a,
      'game:snapshot',
      (p) => p.self?.buildings?.b1 && p.self?.wires?.w1,
    );
    expect(snap.self.buildings.b1).toMatchObject({
      id: 'b1',
      type: 'mini',
      x: 24,
      y: 8,
      status: 'building',
      targetLevel: 1,
      invested: 250,
    });
    expect(snap.self.wires.w1).toMatchObject({
      id: 'w1',
      a: 'b1',
      b: 'exit:novgorod',
      length: 1,
      level: 1,
      status: 'ready',
      invested: 16,
    });
    expect(snap.self.cash).toBeCloseTo(START_CASH - 250 - 16, 3);

    // Ошибки движка.
    const cases = [
      [{ type: 'build', building: 'mini', x: 24, y: 8 }, 'TILE_OCCUPIED'],
      [{ type: 'build', building: 'mini', x: 8, y: 10 }, 'INVALID_TERRAIN'],
      [{ type: 'build', building: 'mini', x: 25, y: 8 }, 'CITY_TILE'],
      [{ type: 'build', building: 'mini', x: 99, y: 99 }, 'OUT_OF_BOUNDS'],
      [{ type: 'build', building: 'nope', x: 10, y: 10 }, 'UNKNOWN_BUILDING'],
      [{ type: 'build', building: 'steam', x: 10, y: 10 }, 'ERA_LOCKED'],
      [{ type: 'fly_to_moon' }, 'UNKNOWN_ACTION'],
      [{ type: 'wire', a: 'b1', b: 'b1' }, 'SAME_NODE'],
      [{ type: 'wire', a: 'b1', b: 'w404' }, 'NODE_NOT_FOUND'],
    ];
    for (const [action, code] of cases) {
      const r = await emitAck(a, 'game:action', { action });
      expect(r.ok).toBe(false);
      expect(r.code).toBe(code);
      expect(typeof r.error).toBe('string');
      expect(r.error.length).toBeGreaterThan(0);
    }
    const malformed = await emitAck(a, 'game:action', { action: 'build' });
    expect(malformed.ok).toBe(false);
    expect(typeof malformed.error).toBe('string');
    const noAction = await emitAck(a, 'game:action', {});
    expect(noAction.ok).toBe(false);
    const garbage = await emitAck(a, 'game:action', null);
    expect(garbage.ok).toBe(false);

    // Игрок вне матча получает отказ.
    const notInGame = await emitAck(loner, 'game:action', {
      action: { type: 'build', building: 'mini', x: 10, y: 10 },
    });
    expect(notInGame.ok).toBe(false);
    expect(typeof notInGame.error).toBe('string');

    // Тратим деньги на 28 мини-станций: 250×28 = 7000, остаётся $234.
    const tiles = pickBuildableTiles(29, [{ x: 24, y: 8 }, { x: 10, y: 10 }]);
    expect(tiles.length).toBe(29);
    for (let i = 0; i < 28; i += 1) {
      const r = await emitAck(a, 'game:action', {
        action: { type: 'build', building: 'mini', x: tiles[i].x, y: tiles[i].y },
      });
      expect(r.ok).toBe(true);
      expect(r.type).toBe('build');
    }
    const broke = await emitAck(a, 'game:action', {
      action: { type: 'build', building: 'mini', x: tiles[28].x, y: tiles[28].y },
    });
    expect(broke.ok).toBe(false);
    expect(broke.code).toBe('NOT_ENOUGH_CASH');
    expect(typeof broke.error).toBe('string');

    const finalSnap = await waitForEvent(
      a,
      'game:snapshot',
      (p) => Object.keys(p.self?.buildings || {}).length === 29,
    );
    expect(finalSnap.self.cash).toBeCloseTo(234, 3);
    expect(finalSnap.self.cash).toBeLessThan(250);
    expect(finalSnap.self.totalSpent).toBe(7250 + 16);
    expect(finalSnap.roomId).toBe(room.id);
    expect(finalSnap.status).toBe('playing');
    expect(finalSnap.self.id).toBe(pa.playerId);
  });

  it('backToLobby во время матча = выход из матча (abandoned), а не возврат в лобби', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Хозяин Матча' });
    const { profile: pb } = await helloAs(b, { name: 'Второй Игрок' });
    const room = await createRoom(a, { botCount: 0 });
    await emitAck(b, 'room:join', { roomId: room.id });
    await startMatch(a, [a, b]);

    const snapB = waitForEvent(
      b,
      'game:snapshot',
      (p) => p.standings.length === 1 && p.standings[0].id === pb.playerId,
    );
    const stateB = waitForEvent(b, 'room:state', (r) => r.members.length === 1);
    const res = await emitAck(a, 'room:backToLobby');
    expect(res).toEqual({ ok: true });
    const snap = await snapB;
    expect(snap.status).toBe('playing');
    expect(snap.self.id).toBe(pb.playerId);
    // Хост передан второму игроку; A больше не в комнате.
    const stateAfter = await stateB;
    expect(stateAfter.hostId).toBe(pb.playerId);
    expect(stateAfter.members[0]).toMatchObject({ playerId: pb.playerId, isHost: true });

    // A выбыл: действия отклоняются.
    const actionByA = await emitAck(a, 'game:action', {
      action: { type: 'build', building: 'mini', x: 10, y: 10 },
    });
    expect(actionByA.ok).toBe(false);

    const list = await emitAck(b, 'lobby:list');
    expect(list.rooms).toHaveLength(1);
    expect(list.rooms[0]).toMatchObject({ id: room.id, status: 'playing', humans: 1 });

    // B — теперь хост и единственный человек; его backToLobby удаляет комнату.
    const lobbyWait = waitForEvent(b, 'lobby:rooms', (rooms) => rooms.length === 0);
    const resB = await emitAck(b, 'room:backToLobby');
    expect(resB).toEqual({ ok: true });
    expect(await lobbyWait).toEqual([]);
    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.rooms).toBe(0);
    void pa;
  });
});

/* ─────────────────────────── Выход / переподключение ─────────────────────────── */

describe('Socket.IO: выход, дисконнект, переподключение', () => {
  it('room:leave в лобби передаёт хоста и удаляет пустую комнату', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pb } = await helloAs(b, { name: 'Наследник Хоста' });
    await helloAs(a, { name: 'Уходящий Хост' });
    const room = await createRoom(a, { botCount: 1 });
    await emitAck(b, 'room:join', { roomId: room.id });

    const stateOnB = waitForEvent(
      b,
      'room:state',
      (r) => r.id === room.id && r.members.every((m) => m.playerId !== undefined) && r.hostId === pb.playerId,
    );
    const leftA = await emitAck(a, 'room:leave');
    expect(leftA).toEqual({ ok: true });
    const state = await stateOnB;
    expect(state.hostId).toBe(pb.playerId);
    expect(state.members.find((m) => m.playerId === pb.playerId)).toMatchObject({
      isHost: true,
      ready: false,
      online: true,
    });
    expect(state.members.filter((m) => !m.isBot)).toHaveLength(1);
    expect(state.members.filter((m) => m.isBot)).toHaveLength(1);

    const list = await emitAck(b, 'lobby:list');
    expect(list.rooms).toHaveLength(1);
    expect(list.rooms[0]).toMatchObject({
      id: room.id,
      hostName: 'Наследник Хоста',
      humans: 1,
      bots: 1,
      total: 2,
      status: 'waiting',
    });

    // Повторный leave вне комнаты — идемпотентный ok.
    const again = await emitAck(a, 'room:leave');
    expect(again).toEqual({ ok: true });

    // Последний человек уходит — комната исчезает вместе с ботом.
    const lobbyEmpty = waitForEvent(b, 'lobby:rooms', (rooms) => rooms.length === 0);
    const leftB = await emitAck(b, 'room:leave');
    expect(leftB).toEqual({ ok: true });
    expect(await lobbyEmpty).toEqual([]);
    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.rooms).toBe(0);
  });

  it('дисконнект в лобби сохраняет комнату; profile:hello возвращает room/state и шлёт game:start', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Возвращенец', company: 'Ре-Коннект' });
    const room = await createRoom(a, { botCount: 1 });

    a.disconnect();
    await poll(
      async () => (await httpJson(`${ctx.url}/api/health`)).body,
      (h) => h.online === 0,
      { label: 'online=0' },
    );
    // Комната жива, пока в ней есть люди (пусть и offline).
    let list = await httpJson(`${ctx.url}/api/health`);
    expect(list.body.rooms).toBe(1);

    // Переподключаемся новым сокетом с тем же профилем.
    const a2 = await connect(ctx.url);
    const stateOnA2 = waitForEvent(a2, 'room:state', (r) => r.id === room.id);
    const hello = await emitAck(a2, 'profile:hello', {
      playerId: pa.playerId,
      name: pa.name,
      company: pa.company,
      color: pa.color,
    });
    expect(hello.ok).toBe(true);
    expect(hello.screen).toBe('lobby');
    expect(hello.game).toBeNull();
    expect(hello.room.id).toBe(room.id);
    expect(hello.room.hostId).toBe(pa.playerId);
    expect(hello.room.members.find((m) => m.playerId === pa.playerId).online).toBe(true);
    expect(hello.profile).toMatchObject({
      playerId: pa.playerId,
      name: 'Возвращенец',
      company: 'Ре-Коннект',
      color: '#FFC43D',
    });
    await stateOnA2;

    // Хост снова здесь — можно стартовать; после старта hello вернёт game.
    const startWait = waitForEvent(a2, 'game:start', (p) => p.status === 'playing');
    await emitAck(a2, 'room:setReady', { ready: true });
    const startAck = await emitAck(a2, 'room:start');
    expect(startAck).toEqual({ ok: true });
    const start = await startWait;
    expect(start.roomId).toBe(room.id);

    // Новый дисконнект во время матча: единственный человек offline → комната удаляется.
    a2.disconnect();
    const health = await poll(
      async () => (await httpJson(`${ctx.url}/api/health`)).body,
      (h) => h.rooms === 0 && h.online === 0,
      { label: 'room deleted after last human offline' },
    );
    expect(health.rooms).toBe(0);

    // Возврат после удаления комнаты — чистое лобби.
    const a3 = await connect(ctx.url);
    const back = await emitAck(a3, 'profile:hello', {
      playerId: pa.playerId,
      name: pa.name,
      company: pa.company,
      color: pa.color,
    });
    expect(back.ok).toBe(true);
    expect(back.room).toBeNull();
    expect(back.game).toBeNull();
  });

  it('в матче с двумя людьми дисконнект одного не удаляет комнату; hello возвращает game и шлёт game:start', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Хост Онлайн' });
    const { profile: pb } = await helloAs(b, { name: 'Второй Онлайн' });
    const room = await createRoom(a, { botCount: 0 });
    await emitAck(b, 'room:join', { roomId: room.id });
    await startMatch(a, [a, b]);

    // B отключается.
    b.disconnect();
    await poll(
      async () => (await httpJson(`${ctx.url}/api/health`)).body,
      (h) => h.online === 1,
      { label: 'B offline' },
    );
    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.rooms).toBe(1);

    // A продолжает получать снапшоты, B остаётся в standings (не abandoned).
    const snapA = await waitForEvent(
      a,
      'game:snapshot',
      (p) => p.elapsed > 0 && p.standings.some((s) => s.id === pb.playerId),
    );
    expect(snapA.roomId).toBe(room.id);
    expect(snapA.standings.some((s) => s.id === pb.playerId)).toBe(true);

    // B переподключается новым сокетом.
    const b2 = await connect(ctx.url);
    const startOnB2 = waitForEvent(
      b2,
      'game:start',
      (p) => p.roomId === room.id && p.status === 'playing',
    );
    const hello = await emitAck(b2, 'profile:hello', {
      playerId: pb.playerId,
      name: pb.name,
      company: pb.company,
      color: pb.color,
    });
    expect(hello.ok).toBe(true);
    expect(hello.screen).toBe('game');
    expect(hello.room.id).toBe(room.id);
    expect(hello.game).toMatchObject({ roomId: room.id, status: 'playing', mode: 'online' });
    expect(hello.game.self.id).toBe(pb.playerId);
    expect(hello.game.self.abandoned).toBe(false);
    expect(hello.game.elapsed).toBeGreaterThan(0);

    const start = await startOnB2;
    expect(start.seed).toBe(hello.game.seed);
    expect(start.self.id).toBe(pb.playerId);

    // И B снова получает снапшоты.
    const snapB2 = await waitForEvent(b2, 'game:snapshot', (p) => p.roomId === room.id);
    expect(snapB2.self.id).toBe(pb.playerId);
    expect(snapB2.self.abandoned).toBe(false);
    void pa;
  });

  it('room:leave во время матча помечает игрока abandoned и исключает из standings', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Остающийся' });
    const { profile: pb } = await helloAs(b, { name: 'Ушедший Из Матча' });
    const room = await createRoom(a, { botCount: 1 });
    await emitAck(b, 'room:join', { roomId: room.id });
    await startMatch(a, [a, b]);

    const snapAfterLeave = waitForEvent(
      a,
      'game:snapshot',
      (p) => p.standings.every((s) => s.id !== pb.playerId) && p.standings.some((s) => s.id === pa.playerId),
    );
    const leave = await emitAck(b, 'room:leave');
    expect(leave).toEqual({ ok: true });

    const snap = await snapAfterLeave;
    expect(snap.status).toBe('playing');
    expect(snap.standings.map((s) => s.id)).not.toContain(pb.playerId);
    // Само состояние игры по-прежнему содержит B с флагом abandoned.
    expect(snap.self.id).toBe(pa.playerId);

    const list = await emitAck(a, 'lobby:list');
    expect(list.rooms).toHaveLength(1);
    expect(list.rooms[0]).toMatchObject({ id: room.id, status: 'playing', humans: 1, bots: 1 });

    // B вне комнаты: действия и чат отклоняются, hello показывает чистое лобби.
    const actB = await emitAck(b, 'game:action', { action: { type: 'research' } });
    expect(actB.ok).toBe(false);
    const helloB = await emitAck(b, 'profile:hello', {
      playerId: pb.playerId,
      name: pb.name,
      company: pb.company,
      color: pb.color,
    });
    expect(helloB.ok).toBe(true);
    expect(helloB.room).toBeNull();
    expect(helloB.game).toBeNull();

    // Последний человек выходит — комната удаляется.
    await emitAck(a, 'room:leave');
    const lobby = await emitAck(a, 'lobby:list');
    expect(lobby.rooms).toHaveLength(0);
  });

  it('новый сокет с тем же playerId вытесняет старый и подхватывает комнату', async () => {
    const ctx = await launchServer();
    const s1 = await connect(ctx.url);
    const { profile: p } = await helloAs(s1, { name: 'Один Игрок' });
    const room = await createRoom(s1, { botCount: 1 });

    const s2 = await connect(ctx.url);
    const evicted = waitForEvent(s1, 'disconnect');
    const stateOnS2 = waitForEvent(s2, 'room:state', (r) => r.id === room.id);
    const hello2 = await emitAck(s2, 'profile:hello', {
      playerId: p.playerId,
      name: p.name,
      company: p.company,
      color: p.color,
    });
    expect(hello2.ok).toBe(true);
    expect(hello2.screen).toBe('lobby');
    expect(hello2.room.id).toBe(room.id);
    await evicted;
    await stateOnS2;

    await poll(
      async () => s1.connected,
      (connected) => connected === false,
      { label: 'old socket disconnected' },
    );
    await poll(
      async () => (await httpJson(`${ctx.url}/api/health`)).body,
      (h) => h.online === 1 && h.rooms === 1,
      { label: 'one online player, room kept' },
    );

    // Новый сокет — хост и может стартовать.
    const startWait = waitForEvent(s2, 'game:start', (x) => x.status === 'playing');
    const ready = await emitAck(s2, 'room:setReady', { ready: true });
    expect(ready).toEqual({ ok: true });
    const start = await emitAck(s2, 'room:start');
    expect(start).toEqual({ ok: true });
    const started = await startWait;
    expect(started.roomId).toBe(room.id);
    expect(started.self.id).toBe(p.playerId);
  });
});

/* ─────────────────────────── Надёжность / валидация ─────────────────────────── */

describe('Socket.IO: валидация и устойчивость', () => {
  it('невалидные payload не роняют сервер, все ack приходят', async () => {
    const ctx = await launchServer();
    const s = await connect(ctx.url);

    // До profile:hello комнатные события недоступны.
    for (const [event, payload] of [
      ['room:create', { name: 'Без Профиля' }],
      ['room:join', { roomId: 'nope' }],
      ['room:leave', undefined],
      ['room:update', { botCount: 1 }],
      ['room:setReady', { ready: true }],
      ['room:start', undefined],
      ['room:rematch', undefined],
      ['room:chat', { text: 'привет' }],
      ['game:action', { action: { type: 'research' } }],
    ]) {
      const res = await emitAck(s, event, payload);
      expect(res).toBeDefined();
      if (event === 'room:leave') expect(res.ok).toBe(true);
      else {
        expect(res.ok).toBe(false);
        expect(typeof res.error).toBe('string');
      }
    }

    // Плохой playerId.
    for (const bad of [
      {},
      { playerId: '' },
      { playerId: 'bad id with spaces' },
      { playerId: '<script>' },
      { playerId: 123 },
      { playerId: 'x'.repeat(100) },
    ]) {
      const res = await emitAck(s, 'profile:hello', bad);
      expect(res.ok).toBe(false);
      expect(typeof res.error).toBe('string');
    }

    // hello с мусорными полями: дефолты и санитизация.
    const pid = nextPid('dirty');
    const hello = await emitAck(s, 'profile:hello', {
      playerId: pid,
      name: '  \u0000Иван\u0007   Тест\u0001 ',
      company: null,
      color: 'lavender',
    });
    expect(hello.ok).toBe(true);
    expect(hello.profile.name).toBe('Иван Тест');
    expect(hello.profile.company).toBe('Вольт-Компани');
    expect(hello.profile.color).toBe('#FFC43D');
    expect(hello.room).toBeNull();
    expect(hello.game).toBeNull();

    // Мусорный payload создания комнаты: дефолты, без падения.
    const created = await emitAck(s, 'room:create', {
      name: 12345,
      botCount: 'abc',
      botDifficulty: 'nightmare',
    });
    expect(created.ok).toBe(true);
    expect(created.room.name).toBe('Комната Иван Тест');
    expect(created.room.settings).toEqual({ botCount: 0, botDifficulty: 'normal' });
    expect(created.room.members).toHaveLength(1);

    // join с мусором.
    const badJoin = await emitAck(s, 'room:join', { roomId: { evil: true } });
    expect(badJoin.ok).toBe(false);
    const noRoom = await emitAck(s, 'room:join', {});
    expect(noRoom.ok).toBe(false);

    // setReady с нестроковым ready → false.
    const stateReady = waitForEvent(s, 'room:state', (r) => r.members[0].ready === false);
    const ready = await emitAck(s, 'room:setReady', { ready: 'yes' });
    expect(ready).toEqual({ ok: true });
    await stateReady;

    // Чат с мусором.
    for (const payload of [{ text: 123 }, { text: null }, { text: '   ' }, { text: {} }]) {
      const res = await emitAck(s, 'room:chat', payload);
      expect(res.ok).toBe(false);
    }

    // Реванш/старт не по статусу.
    const rematch = await emitAck(s, 'room:rematch');
    expect(rematch.ok).toBe(false);
    const startNotReady = await emitAck(s, 'room:start');
    expect(startNotReady.ok).toBe(false);

    // Старт и мусорные игровые действия.
    const startWait = waitForEvent(s, 'game:start', (p) => p.status === 'playing');
    await emitAck(s, 'room:setReady', { ready: true });
    const start = await emitAck(s, 'room:start');
    expect(start).toEqual({ ok: true });
    await startWait;

    for (const payload of [
      { action: null },
      { action: [] },
      { action: 42 },
      { action: {} },
      { action: { type: 123 } },
      { action: { type: 'build', building: 'mini', x: '10', y: 10 } },
      { action: { type: 'build', building: 'mini', x: 10.5, y: 10 } },
      { action: { type: 'upgrade', id: null } },
      { action: { type: 'demolish', id: 'exit:novgorod' } },
      { action: { type: 'buy_city', city: 'unknown' } },
    ]) {
      const res = await emitAck(s, 'game:action', payload);
      expect(res.ok).toBe(false);
      expect(typeof res.error).toBe('string');
    }

    // Неизвестное событие не должно ронять соединение.
    s.emit('unknown:event', { foo: 'bar' });
    const ping = await emitAck(s, 'lobby:ping');
    expect(ping.ok).toBe(true);
    const health = await httpJson(`${ctx.url}/api/health`);
    expect(health.body.ok).toBe(true);
    expect(health.body.online).toBe(1);
    expect(health.body.rooms).toBe(1);
  });

  it('боты реально тикают в матче (botTick): бот начинает строить', async () => {
    const ctx = await launchServer();
    const a = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, { name: 'Наблюдатель за Ботом' });
    const room = await createRoom(a, { botCount: 1, botDifficulty: 'hard' });
    await startMatch(a, [a]);

    // Ждём снапшот, в котором бот потратил деньги или построил хотя бы одно здание.
    const snap = await waitForEvent(
      a,
      'game:snapshot',
      (p) => {
        const bot = (p.standings || []).find((s) => s.isBot);
        if (!bot) return false;
        return bot.cash < START_CASH - 0.5 || bot.buildingsCount > 0;
      },
      9000,
    );
    const bot = snap.standings.find((s) => s.isBot);
    expect(bot).toBeTruthy();
    expect(bot.id.startsWith('bot:')).toBe(true);
    expect(snap.roomId).toBe(room.id);
    expect(snap.self.id).toBe(pa.playerId);
  });
});

/* ─────────────────────────── Завершение матча / лидерборд / реванш ─────────────────────────── */

describe('Socket.IO: завершение матча, лидерборд, реванш, возврат в лобби', () => {
  it('полный цикл: финиш → профили/лидерборд → реванш → backToLobby → новая игра', async () => {
    // Короткая цель: стартовые $7500 ≥ goal, матч завершается на первом тике.
    const ctx = await launchServer({ goal: 100 });

    const a = await connect(ctx.url);
    const b = await connect(ctx.url);
    const { profile: pa } = await helloAs(a, {
      name: 'Алиса Победитель',
      company: 'Мегаватт',
      color: '#4CC9F0',
    });
    const { profile: pb } = await helloAs(b, {
      name: 'Борис Второй',
      company: 'Киловатт',
      color: '#FF7A59',
    });

    const room = await createRoom(a, { botCount: 1, botDifficulty: 'normal' });
    await emitAck(b, 'room:join', { roomId: room.id });

    /* ── Матч 1 ── */
    const startA = waitForEvent(a, 'game:start', (p) => p.status === 'playing');
    const startB = waitForEvent(b, 'game:start', (p) => p.status === 'playing');
    const finalA = waitForEvent(a, 'game:snapshot', (p) => p.status === 'finished', 8000);
    const finalB = waitForEvent(b, 'game:snapshot', (p) => p.status === 'finished', 8000);
    const finishedA = waitForEvent(a, 'game:finished', () => true, 8000);
    const endedRoomA = waitForEvent(a, 'room:state', (r) => r.id === room.id && r.status === 'ended');

    const [s1a, s1b] = await startMatch(a, [a, b]);
    expect(s1a.status).toBe('playing');
    expect(s1b.status).toBe('playing');
    expect(s1a.roomId).toBe(room.id);
    expect(typeof s1a.seed).toBe('number');
    await Promise.all([startA, startB]);

    const [finA, finB] = await Promise.all([finalA, finalB]);
    const finEvt = await finishedA;
    await endedRoomA;

    expect(finA.status).toBe('finished');
    expect(finA.winnerId).toBe(pa.playerId);
    expect(finA.self.id).toBe(pa.playerId);
    expect(Array.isArray(finA.results)).toBe(true);
    expect(finA.results).toHaveLength(3); // 2 человека + бот
    expect(finA.results[0]).toMatchObject({ id: pa.playerId, placement: 1, won: true });
    expect(finA.results.find((r) => r.id === pb.playerId)).toMatchObject({ won: false });
    expect(finA.results.some((r) => r.isBot)).toBe(true);
    expect(finB.results).toHaveLength(3);
    expect(finB.self.id).toBe(pb.playerId);

    expect(finEvt.roomId).toBe(room.id);
    expect(finEvt.winnerId).toBe(pa.playerId);
    expect(finEvt.results).toHaveLength(3);

    // room:state ended, lobby:list ended.
    const list1 = await emitAck(b, 'lobby:list');
    expect(list1.rooms).toHaveLength(1);
    expect(list1.rooms[0]).toMatchObject({
      id: room.id,
      status: 'ended',
      humans: 2,
      bots: 1,
      total: 3,
    });

    // Действия после финиша отклоняются.
    const afterFinish = await emitAck(a, 'game:action', {
      action: { type: 'build', building: 'mini', x: 10, y: 10 },
    });
    expect(afterFinish.ok).toBe(false);

    // Лидерборд: только люди, бот не записан; победитель первый.
    let lb = await httpJson(`${ctx.url}/api/leaderboard`);
    expect(lb.status).toBe(200);
    expect(typeof lb.body.updatedAt).toBe('number');
    expect(lb.body.leaders).toHaveLength(2);
    expect(lb.body.leaders[0]).toMatchObject({
      rank: 1,
      playerId: pa.playerId,
      name: 'Алиса Победитель',
      company: 'Мегаватт',
      color: '#4CC9F0',
      wins: 1,
      games: 1,
    });
    expect(lb.body.leaders[0].bestTimeSec).toBeGreaterThan(0);
    expect(lb.body.leaders[0].bestCash).toBeGreaterThanOrEqual(START_CASH);
    expect(lb.body.leaders[0].totalEarned).toBeGreaterThanOrEqual(0);
    expect(lb.body.leaders[1]).toMatchObject({
      rank: 2,
      playerId: pb.playerId,
      wins: 0,
      games: 1,
      bestTimeSec: null,
    });

    const profA1 = (await httpJson(`${ctx.url}/api/profile/${pa.playerId}`)).body;
    expect(profA1).toMatchObject({ games: 1, wins: 1, name: 'Алиса Победитель' });
    expect(profA1.bestTimeSec).toBeGreaterThan(0);
    const profB1 = (await httpJson(`${ctx.url}/api/profile/${pb.playerId}`)).body;
    expect(profB1).toMatchObject({ games: 1, wins: 0, bestTimeSec: null });
    const bestTime1 = profA1.bestTimeSec;

    /* ── Переподключение после финиша ── */
    a.disconnect();
    await poll(
      async () => (await httpJson(`${ctx.url}/api/health`)).body,
      (h) => h.online === 1,
      { label: 'A offline after finish' },
    );
    const a2 = await connect(ctx.url);
    const startOnA2 = waitForEvent(
      a2,
      'game:start',
      (p) => p.roomId === room.id && p.status === 'finished',
    );
    const helloA2 = await emitAck(a2, 'profile:hello', {
      playerId: pa.playerId,
      name: pa.name,
      company: pa.company,
      color: pa.color,
    });
    expect(helloA2.ok).toBe(true);
    expect(helloA2.screen).toBe('game');
    expect(helloA2.room.status).toBe('ended');
    expect(helloA2.room.hostId).toBe(pa.playerId);
    expect(helloA2.game.roomId).toBe(room.id);
    expect(helloA2.game.status).toBe('finished');
    expect(helloA2.game.results).toHaveLength(3);
    const reStart = await startOnA2;
    expect(reStart.self.id).toBe(pa.playerId);

    /* ── Реванш ── */
    const nonHostRematch = await emitAck(b, 'room:rematch');
    expect(nonHostRematch.ok).toBe(false);

    const rematchA = waitForEvent(a2, 'game:start', (p) => p.status === 'playing');
    const rematchB = waitForEvent(b, 'game:start', (p) => p.status === 'playing');
    const rematchFinalA = waitForEvent(a2, 'game:snapshot', (p) => p.status === 'finished', 8000);
    const rematchFinalB = waitForEvent(b, 'game:snapshot', (p) => p.status === 'finished', 8000);
    const rematch = await emitAck(a2, 'room:rematch');
    expect(rematch).toEqual({ ok: true });
    const [r2a, r2b] = await Promise.all([rematchA, rematchB]);
    expect(r2a.seed).not.toBe(s1a.seed);
    expect(r2a.seed).toBe(r2b.seed);
    expect(r2a.status).toBe('playing');
    expect(r2a.self.cash).toBe(START_CASH);
    expect(r2a.self.buildings).toEqual({});
    expect(r2b.self.id).toBe(pb.playerId);

    const [rf2a, rf2b] = await Promise.all([rematchFinalA, rematchFinalB]);
    expect(rf2a.status).toBe('finished');
    expect(rf2a.winnerId).toBe(pa.playerId);
    expect(rf2b.results).toHaveLength(3);
    expect(rf2a.self.id).toBe(pa.playerId);

    // Второй матч записан ровно один раз каждому человеку.
    lb = await httpJson(`${ctx.url}/api/leaderboard`);
    expect(lb.body.leaders).toHaveLength(2);
    expect(lb.body.leaders[0]).toMatchObject({ playerId: pa.playerId, wins: 2, games: 2 });
    expect(lb.body.leaders[0].bestTimeSec).toBeLessThanOrEqual(bestTime1);
    expect(lb.body.leaders[1]).toMatchObject({ playerId: pb.playerId, wins: 0, games: 2 });
    expect(lb.body.leaders[1].totalEarned).toBe(0);
    const profA2 = (await httpJson(`${ctx.url}/api/profile/${pa.playerId}`)).body;
    expect(profA2).toMatchObject({ games: 2, wins: 2 });
    const profB2 = (await httpJson(`${ctx.url}/api/profile/${pb.playerId}`)).body;
    expect(profB2).toMatchObject({ games: 2, wins: 0, bestTimeSec: null });

    /* ── Возврат в лобби ── */
    const waitStateA = waitForEvent(a2, 'room:state', (r) => r.id === room.id && r.status === 'waiting');
    const waitStateB = waitForEvent(b, 'room:state', (r) => r.id === room.id && r.status === 'waiting');
    const back = await emitAck(b, 'room:backToLobby');
    expect(back).toEqual({ ok: true });
    const [stA, stB] = await Promise.all([waitStateA, waitStateB]);
    for (const st of [stA, stB]) {
      expect(st.status).toBe('waiting');
      expect(st.gameId).toBeNull();
      expect(st.hostId).toBe(pa.playerId);
      expect(st.members).toHaveLength(3);
      const humans = st.members.filter((m) => !m.isBot);
      expect(humans).toHaveLength(2);
      for (const h of humans) expect(h.ready).toBe(false);
    }
    const list2 = await emitAck(a2, 'lobby:list');
    expect(list2.rooms[0]).toMatchObject({ id: room.id, status: 'waiting', humans: 2, bots: 1 });
    const rematchInLobby = await emitAck(a2, 'room:rematch');
    expect(rematchInLobby.ok).toBe(false);

    /* ── Игра после возврата в лобби ── */
    const notReadyStart = await emitAck(a2, 'room:start');
    expect(notReadyStart.ok).toBe(false);

    const start3A = waitForEvent(a2, 'game:start', (p) => p.status === 'playing');
    const start3B = waitForEvent(b, 'game:start', (p) => p.status === 'playing');
    const final3A = waitForEvent(a2, 'game:snapshot', (p) => p.status === 'finished', 8000);
    const [, s3b] = await startMatch(a2, [a2, b]);
    const [s3a, s3b2] = await Promise.all([start3A, start3B]);
    expect(s3a.seed).not.toBe(r2a.seed);
    expect(s3b2.seed).toBe(s3a.seed);
    expect(s3b.self.id).toBe(pb.playerId);
    const f3 = await final3A;
    expect(f3.winnerId).toBe(pa.playerId);

    lb = await httpJson(`${ctx.url}/api/leaderboard`);
    expect(lb.body.leaders[0]).toMatchObject({ playerId: pa.playerId, wins: 3, games: 3 });
    expect(lb.body.leaders[1]).toMatchObject({ playerId: pb.playerId, wins: 0, games: 3 });

    /* ── Остановка сервера сохраняет store.json (атомарно, без .tmp) ── */
    await ctx.stop();
    const storeFile = path.join(ctx.dataDir, 'store.json');
    expect(fs.existsSync(storeFile)).toBe(true);
    const saved = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    const savedA = saved.profiles.find((p) => p.playerId === pa.playerId);
    const savedB = saved.profiles.find((p) => p.playerId === pb.playerId);
    expect(savedA).toMatchObject({ games: 3, wins: 3, name: 'Алиса Победитель' });
    expect(savedA.bestTimeSec).toBeGreaterThan(0);
    expect(savedB).toMatchObject({ games: 3, wins: 0, bestTimeSec: null, totalEarned: 0 });
    expect(fs.readdirSync(ctx.dataDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('рестарт сервера на том же dataDir не теряет профили и лидерборд', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amperia-restart-test-'));
    const ctx1 = await launchServer({ dataDir, goal: 100 });
    const a = await connect(ctx1.url);
    const { profile: pa } = await helloAs(a, { name: 'Переживший Рестарт' });
    await createRoom(a, { botCount: 0 });
    const finalP = waitForEvent(a, 'game:snapshot', (p) => p.status === 'finished', 8000);
    await startMatch(a, [a]);
    await finalP;
    await ctx1.stop();
    a.disconnect();

    // Новый сервер на том же каталоге.
    const ctx2 = await launchServer({ dataDir, goal: 100 });
    const lb = await httpJson(`${ctx2.url}/api/leaderboard`);
    expect(lb.body.leaders).toHaveLength(1);
    expect(lb.body.leaders[0]).toMatchObject({
      playerId: pa.playerId,
      name: 'Переживший Рестарт',
      wins: 1,
      games: 1,
    });
    expect(typeof lb.body.updatedAt).toBe('number');
    const prof = await httpJson(`${ctx2.url}/api/profile/${pa.playerId}`);
    expect(prof.status).toBe(200);
    expect(prof.body).toMatchObject({ games: 1, wins: 1 });
  });
});
