/**
 * АМПЕРИЯ — HTTP + Socket.IO сервер.
 *
 * Экспортирует фабрику createAppServer({ dataDir, port, serveStatic }) →
 * { app, httpServer, io, store, rooms, start(), stop() }.
 * При прямом запуске (`node server/src/index.js`) поднимает сервер на
 * PORT || 3001, раздаёт dist и сохраняет профили при SIGINT/SIGTERM.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketServer } from 'socket.io';
import { ProfileStore, sanitizePlayerId } from './store.js';
import { RoomManager } from './rooms.js';
import { LIMITS } from './protocol.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const DEFAULT_PORT = 3001;
const SERVICE = 'amperia';

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '1.0.0';
  } catch {
    return '1.0.0';
  }
}

const VERSION = readPackageVersion();

/** Список origin'ов из CLIENT_ORIGIN (через запятую). */
function getClientOrigins() {
  return (process.env.CLIENT_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isDevLocalOrigin(origin) {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '::1' ||
      u.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

/**
 * Разрешён ли Origin для запроса к данному хосту.
 * CLIENT_ORIGIN задан → только перечисленные + same-origin.
 * CLIENT_ORIGIN не задан → same-origin + localhost/127.0.0.1 (dev).
 */
function isOriginAllowed(origin, host) {
  if (!origin) return true; // не-браузерные клиенты / curl / socket.io-client из Node
  const list = getClientOrigins();
  const sameOrigin = Boolean(host) && (() => {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  })();
  if (sameOrigin) return true;
  if (list.length) return list.includes(origin);
  return isDevLocalOrigin(origin);
}

function corsOriginOption(origin, callback) {
  if (!origin) return callback(null, true);
  const list = getClientOrigins();
  if (list.length) return callback(null, list.includes(origin));
  return callback(null, isDevLocalOrigin(origin));
}

function createNotFound() {
  return { error: 'Не найдено' };
}

/**
 * @param {object} [options]
 * @param {string} [options.dataDir] каталог для store.json (по умолчанию DATA_DIR || server/data)
 * @param {number} [options.port] порт (0 — случайный свободный; по умолчанию PORT || 3001)
 * @param {boolean} [options.serveStatic=true] раздавать ли dist и SPA-fallback
 * @param {number} [options.goal] цель матча (для тестов)
 * @param {number} [options.tickMs] период серверного тика (по умолчанию TICK_MS)
 * @param {object} [options.logger]
 */
export function createAppServer(options = {}) {
  const {
    dataDir,
    port,
    serveStatic = true,
    goal,
    tickMs,
    debounceMs,
    logger = console,
  } = options || {};

  const resolvedDataDir = dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  const store = new ProfileStore({ dataDir: resolvedDataDir, debounceMs, logger });

  let wantedPort = DEFAULT_PORT;
  if (port !== undefined && port !== null) {
    const n = Number(port);
    wantedPort = Number.isInteger(n) && n >= 0 && n <= 65535 ? n : DEFAULT_PORT;
  } else if (process.env.PORT !== undefined && process.env.PORT !== '') {
    const n = Number(process.env.PORT);
    wantedPort = Number.isInteger(n) && n >= 0 && n <= 65535 ? n : DEFAULT_PORT;
  }

  const startedAt = Date.now();
  const app = express();
  app.disable('x-powered-by');

  /* ───────────── CORS + JSON ───────────── */

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowed = origin ? isOriginAllowed(origin, req.headers.host) : true;
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      return res.status(allowed ? 204 : 403).end();
    }
    return next();
  });

  app.use(express.json({ limit: '32kb' }));

  const httpServer = http.createServer(app);
  const io = new SocketServer(httpServer, {
    cors: {
      origin: corsOriginOption,
      methods: ['GET', 'POST'],
      credentials: false,
    },
    allowRequest: (req, callback) => {
      const ok = isOriginAllowed(req.headers.origin, req.headers.host);
      callback(null, ok);
    },
    pingInterval: 20000,
    pingTimeout: 15000,
    maxHttpBufferSize: 1e6,
  });

  const rooms = new RoomManager({ io, store, goal, tickMs, logger });
  rooms.attach();

  /* ───────────── REST API ───────────── */

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: SERVICE,
      rooms: rooms.roomCount(),
      players: store.count(),
      online: rooms.onlineCount(),
      uptime: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
      version: VERSION,
    });
  });

  app.get('/api/leaderboard', (req, res) => {
    res.json({
      updatedAt: store.getUpdatedAt(),
      leaders: store.leaderboard(LIMITS.LEADERBOARD_LIMIT),
    });
  });

  app.get('/api/profile/:playerId', (req, res) => {
    const profile = store.getProfile(req.params.playerId);
    if (!profile) return res.status(404).json({ error: 'Профиль не найден' });
    return res.json(profile);
  });

  app.post('/api/profile', (req, res) => {
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!body) {
      return res.status(400).json({ error: 'Ожидается JSON-объект профиля' });
    }
    const playerId = sanitizePlayerId(body.playerId);
    if (!playerId) {
      return res.status(400).json({ error: 'Некорректный playerId' });
    }
    try {
      const profile = store.getOrCreate({
        playerId,
        name: body.name,
        company: body.company,
        color: body.color,
      });
      return res.json(profile);
    } catch (err) {
      logger?.error?.('[server] POST /api/profile failed', err);
      return res.status(500).json({ error: 'Не удалось сохранить профиль' });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json(createNotFound());
  });

  /* ───────────── статика dist + SPA fallback ───────────── */

  if (serveStatic && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR, { index: 'index.html', fallthrough: true }));
  }

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    if (serveStatic && fs.existsSync(INDEX_HTML)) {
      return res.sendFile(INDEX_HTML);
    }
    if (req.path === '/') {
      return res.status(200).json({
        ok: true,
        service: SERVICE,
        message: 'Клиент ещё не собран. Выполните npm run build и перезапустите сервер.',
      });
    }
    return res.status(404).json(createNotFound());
  });

  app.use((req, res) => {
    res.status(404).json(createNotFound());
  });

  // Ошибки Express (в т.ч. битый JSON).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Слишком большой запрос' });
    }
    if (
      err &&
      (err.type === 'entity.parse.failed' ||
        (err instanceof SyntaxError && typeof err.status === 'number' && err.status === 400))
    ) {
      return res.status(400).json({ error: 'Некорректный JSON в теле запроса' });
    }
    logger?.error?.('[server] http error', err);
    return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });

  /* ───────────── запуск / остановка ───────────── */

  let startPromise = null;
  let stopped = false;

  function start() {
    if (startPromise) return startPromise;
    startPromise = new Promise((resolve, reject) => {
      const onError = (err) => {
        httpServer.off('listening', onListening);
        startPromise = null;
        reject(err);
      };
      const onListening = () => {
        httpServer.off('error', onError);
        if (!stopped) rooms.start();
        const address = httpServer.address();
        const actualPort =
          address && typeof address === 'object' ? address.port : wantedPort;
        resolve({ port: actualPort });
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(wantedPort);
    });
    return startPromise;
  }

  async function stop() {
    stopped = true;
    rooms.stop();
    try {
      io.disconnectSockets(true);
    } catch {
      /* ignore */
    }
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        io.close(() => done());
      } catch {
        done();
      }
      if (!httpServer.listening) done();
    });
    if (httpServer.listening) {
      try {
        httpServer.closeAllConnections?.();
      } catch {
        /* ignore */
      }
      await new Promise((resolve) => {
        try {
          httpServer.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    try {
      store.flush();
    } catch (err) {
      logger?.error?.('[server] store flush failed', err);
    }
    startPromise = null;
  }

  return { app, httpServer, io, store, rooms, start, stop };
}

/* ───────────── автозапуск при прямом выполнении ───────────── */

function isMainModule() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(__filename);
  if (process.platform === 'win32') return entry.toLowerCase() === self.toLowerCase();
  return entry === self;
}

if (isMainModule()) {
  const server = createAppServer();
  let closing = false;

  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`\n[amperia] ${signal}: сохраняем профили и останавливаем сервер...`);
    try {
      await server.stop();
    } catch (err) {
      console.error('[amperia] Ошибка остановки:', err);
    }
    process.exit(0);
  };

  server
    .start()
    .then(({ port }) => {
      console.log(`[amperia] Сервер запущен: http://localhost:${port}`);
      console.log(`[amperia] Health: http://localhost:${port}/api/health`);
      console.log(`[amperia] Данные профилей: ${server.store.filePath}`);
    })
    .catch((err) => {
      console.error('[amperia] Не удалось запустить сервер:', err);
      process.exitCode = 1;
    });

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.on('beforeExit', () => {
    try {
      server.store.flush();
    } catch {
      /* ignore */
    }
  });
  process.on('uncaughtException', (err) => {
    console.error('[amperia] uncaughtException:', err);
    try {
      server.store.flush();
    } catch {
      /* ignore */
    }
  });
  process.on('unhandledRejection', (err) => {
    console.error('[amperia] unhandledRejection:', err);
  });
}

export { ProfileStore, RoomManager, VERSION, DEFAULT_PORT };
export default createAppServer;
