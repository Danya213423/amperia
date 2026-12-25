/**
 * АМПЕРИЯ — JSON-хранилище профилей и лидерборда.
 *
 * Профили и статистика живут в памяти процесса, а на диск попадают в
 * `DATA_DIR/store.json` атомарно (tmp + rename) с дебаунсом ~1 c.
 * При завершении матча / SIGINT / SIGTERM / stop() вызывается flush().
 */
import fs from 'node:fs';
import path from 'node:path';
import { PLAYER_COLORS } from '../../shared/config.js';
import { DEFAULTS, LIMITS } from './protocol.js';

const COLOR_CANON = new Map(PLAYER_COLORS.map((c) => [c.toUpperCase(), c]));
const STORE_VERSION = 1;

/* ─────────────────────────── Санитизация строк ─────────────────────────── */

/** Убирает управляющие символы, схлопывает пробелы и обрезает строку. */
export function cleanText(value, maxLength = 200) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

export function sanitizePlayerId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (!id || id.length > LIMITS.PLAYER_ID_MAX) return null;
  return /^[A-Za-z0-9_.:-]+$/.test(id) ? id : null;
}

export function sanitizeDisplayName(value, { min = LIMITS.NAME_MIN, max = LIMITS.NAME_MAX } = {}) {
  const text = cleanText(value, max);
  if (text.length < min) return null;
  return text;
}

export function sanitizeCompany(value) {
  return sanitizeDisplayName(value, { min: LIMITS.COMPANY_MIN, max: LIMITS.COMPANY_MAX });
}

/** Только цвета из PLAYER_COLORS (приводим к канону) или корректный hex #RRGGBB. */
export function sanitizeColor(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const canon = COLOR_CANON.get(raw.toUpperCase());
  if (canon) return canon;
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
  return null;
}

export function sanitizeRoomName(value, fallback = 'Комната') {
  const fb = cleanText(fallback, LIMITS.ROOM_NAME_MAX) || 'Комната';
  const text = cleanText(value, LIMITS.ROOM_NAME_MAX);
  return text.length >= LIMITS.ROOM_NAME_MIN ? text : fb;
}

export function sanitizeChatText(value) {
  const text = cleanText(value, LIMITS.CHAT_MAX);
  return text.length > 0 ? text : null;
}

/* ─────────────────────────── Профиль ─────────────────────────── */

export const DEFAULT_COLOR = PLAYER_COLORS[0] || '#FFC43D';

function createProfile(playerId, now) {
  return {
    playerId,
    name: DEFAULTS.PLAYER_NAME,
    company: DEFAULTS.COMPANY,
    color: DEFAULT_COLOR,
    createdAt: now,
    updatedAt: now,
    games: 0,
    wins: 0,
    bestTimeSec: null,
    bestCash: 0,
    totalEarned: 0,
  };
}

function cloneProfile(profile) {
  return profile ? { ...profile } : null;
}

const finiteOr = (value, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Приводит загруженный из файла профиль к валидной форме. */
function normalizeStoredProfile(raw, now) {
  if (!raw || typeof raw !== 'object') return null;
  const playerId = sanitizePlayerId(raw.playerId);
  if (!playerId) return null;
  const profile = createProfile(playerId, finiteOr(raw.createdAt, now));
  profile.name = sanitizeDisplayName(raw.name) || DEFAULTS.PLAYER_NAME;
  profile.company = sanitizeCompany(raw.company) || DEFAULTS.COMPANY;
  profile.color = sanitizeColor(raw.color) || DEFAULT_COLOR;
  profile.updatedAt = finiteOr(raw.updatedAt, profile.createdAt);
  profile.games = Math.max(0, Math.trunc(finiteOr(raw.games, 0)));
  profile.wins = Math.max(0, Math.trunc(finiteOr(raw.wins, 0)));
  profile.wins = Math.min(profile.wins, profile.games);
  const bestTime = raw.bestTimeSec;
  profile.bestTimeSec =
    typeof bestTime === 'number' && Number.isFinite(bestTime) && bestTime >= 0 ? bestTime : null;
  profile.bestCash = Math.max(0, finiteOr(raw.bestCash, 0));
  profile.totalEarned = Math.max(0, finiteOr(raw.totalEarned, 0));
  return profile;
}

function compareBestTime(a, b) {
  const at = a.bestTimeSec;
  const bt = b.bestTimeSec;
  if (at == null && bt == null) return 0;
  if (at == null) return 1; // null — в конец
  if (bt == null) return -1;
  return at - bt;
}

function compareIds(a, b) {
  if (a.playerId < b.playerId) return -1;
  if (a.playerId > b.playerId) return 1;
  return 0;
}

/* ─────────────────────────── ProfileStore ─────────────────────────── */

export class ProfileStore {
  /**
   * @param {object} opts
   * @param {string} [opts.dataDir]  каталог для store.json
   * @param {string} [opts.filePath] прямой путь к файлу (перекрывает dataDir)
   * @param {number} [opts.debounceMs=1000] задержка отложенной записи
   * @param {Console|object} [opts.logger]
   */
  constructor({ dataDir, filePath, debounceMs = 1000, logger = console } = {}) {
    this.filePath =
      filePath ||
      path.join(dataDir || process.env.DATA_DIR || path.resolve('server', 'data'), 'store.json');
    this.debounceMs = Math.max(0, Number(debounceMs) || 0);
    this.logger = logger;
    this.profiles = new Map();
    this.updatedAt = null; // время последней успешной записи на диск (ms)
    this._dirty = false;
    this._timer = null;
    this._load();
  }

  /* ── загрузка / запись ── */

  _load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return;
      const data = JSON.parse(raw);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.profiles)
          ? data.profiles
          : data?.profiles && typeof data.profiles === 'object'
            ? Object.values(data.profiles)
            : [];
      const now = Date.now();
      for (const item of list) {
        const profile = normalizeStoredProfile(item, now);
        if (profile) this.profiles.set(profile.playerId, profile);
      }
      let mtime = null;
      try {
        mtime = fs.statSync(this.filePath).mtimeMs;
      } catch {
        mtime = null;
      }
      this.updatedAt = finiteOr(data?.updatedAt, finiteOr(mtime, now));
    } catch (err) {
      // Битый файл не должен ронять сервер — стартуем с пустого хранилища.
      this.logger?.warn?.(`[store] Не удалось прочитать ${this.filePath}: ${err?.message || err}`);
    }
  }

  _serialize() {
    return JSON.stringify({
      version: STORE_VERSION,
      updatedAt: Date.now(),
      profiles: [...this.profiles.values()],
    });
  }

  _writeNow() {
    if (!this._dirty) return false;
    this._dirty = false;
    const tmp = `${this.filePath}.${process.pid}.${Date.now().toString(36)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(tmp, this._serialize(), 'utf8');
      fs.renameSync(tmp, this.filePath);
      this.updatedAt = Date.now();
      return true;
    } catch (err) {
      this._dirty = true; // попробуем записать при следующем изменении/flush
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
      this.logger?.error?.(`[store] Ошибка записи ${this.filePath}: ${err?.message || err}`);
      return false;
    }
  }

  _scheduleSave() {
    this._dirty = true;
    this.updatedAt = Date.now();
    if (this._timer) return;
    if (this.debounceMs <= 0) {
      this._writeNow();
      return;
    }
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, this.debounceMs);
    this._timer.unref?.();
  }

  /** Немедленно сбрасывает отложенную запись на диск. */
  flush() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    return this._writeNow();
  }

  /** Останавливает таймеры и сбрасывает данные (вызывается при stop()). */
  close() {
    this.flush();
  }

  /* ── CRUD ── */

  /** Обновляет имя/компанию/цвет; невалидные поля игнорируются. */
  _applyIdentity(profile, { name, company, color } = {}, now) {
    let changed = false;
    const nextName = sanitizeDisplayName(name);
    if (nextName && nextName !== profile.name) {
      profile.name = nextName;
      changed = true;
    }
    const nextCompany = sanitizeCompany(company);
    if (nextCompany && nextCompany !== profile.company) {
      profile.company = nextCompany;
      changed = true;
    }
    const nextColor = sanitizeColor(color);
    if (nextColor && nextColor !== profile.color) {
      profile.color = nextColor;
      changed = true;
    }
    if (changed) profile.updatedAt = now;
    return changed;
  }

  /** Возвращает профиль (копию) или null. */
  getProfile(playerId) {
    const pid = sanitizePlayerId(playerId);
    if (!pid) return null;
    return cloneProfile(this.profiles.get(pid));
  }

  has(playerId) {
    const pid = sanitizePlayerId(playerId);
    return Boolean(pid && this.profiles.has(pid));
  }

  /** Создаёт профиль или обновляет его имя/компанию/цвет. Бросает при неверном playerId. */
  getOrCreate(input = {}) {
    const pid = sanitizePlayerId(input?.playerId);
    if (!pid) {
      const err = new Error('Некорректный идентификатор игрока');
      err.code = 'INVALID_PLAYER_ID';
      throw err;
    }
    const now = Date.now();
    let profile = this.profiles.get(pid);
    let changed = false;
    if (!profile) {
      profile = createProfile(pid, now);
      this.profiles.set(pid, profile);
      changed = true;
    }
    if (this._applyIdentity(profile, input, now)) changed = true;
    if (changed) this._scheduleSave();
    return cloneProfile(profile);
  }

  /** Алиас getOrCreate для частичного обновления. */
  updateProfile(playerId, partial = {}) {
    if (!sanitizePlayerId(playerId)) return null;
    return this.getOrCreate({ ...(partial || {}), playerId });
  }

  /**
   * Записывает итоги одного матча. Вызывать ровно один раз на матч.
   * Принимает результаты `buildResults(state)` (поле id или playerId),
   * боты и abandoned-игроки игнорируются.
   *
   * @param {object} input
   * @param {Array}  input.results  итоги матча (или players)
   * @param {string} [input.winnerId]
   * @param {number} [input.timeSec] время матча в секундах (state.finishedAt)
   * @param {number} [input.finishedAt]
   * @returns {Array} обновлённые профили (копии)
   */
  recordGameResults(input = {}) {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? input : { results: input };
    const list = Array.isArray(src.results) && src.results.length
      ? src.results
      : Array.isArray(src.players)
        ? src.players
        : [];
    const winnerId = typeof src.winnerId === 'string' ? src.winnerId : null;
    const rawTime = finiteOr(src.timeSec, finiteOr(src.finishedAt, null));
    const timeSec = rawTime != null && rawTime >= 0 ? Math.round(rawTime * 100) / 100 : null;
    const now = Date.now();
    const updated = [];
    const seen = new Set();

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      if (raw.isBot) continue;
      if (raw.abandoned) continue;
      const pid = sanitizePlayerId(raw.playerId ?? raw.id);
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);

      let profile = this.profiles.get(pid);
      if (!profile) {
        profile = createProfile(pid, now);
        this.profiles.set(pid, profile);
      }
      this._applyIdentity(profile, raw, now);

      const won = raw.won === true || (winnerId != null && pid === winnerId);

      profile.games += 1;
      if (won) {
        profile.wins += 1;
        if (timeSec != null && (profile.bestTimeSec == null || timeSec < profile.bestTimeSec)) {
          profile.bestTimeSec = timeSec;
        }
      }
      const cash = Math.max(0, finiteOr(raw.cash, 0));
      if (cash > (profile.bestCash || 0)) profile.bestCash = cash;
      const earned = Math.max(0, finiteOr(raw.totalEarned, 0));
      profile.totalEarned = Math.round(((profile.totalEarned || 0) + earned) * 100) / 100;
      profile.updatedAt = now;
      updated.push(cloneProfile(profile));
    }

    if (updated.length) this._scheduleSave();
    return updated;
  }

  /* ── лидерборд / метрики ── */

  /**
   * Топ игроков: только профили с games > 0, до `limit` штук.
   * Сортировка: wins desc → bestTimeSec asc (null в конце) → totalEarned desc.
   */
  leaderboard(limit = LIMITS.LEADERBOARD_LIMIT) {
    const max = Math.max(1, Math.min(100, Math.trunc(Number(limit) || LIMITS.LEADERBOARD_LIMIT)));
    return [...this.profiles.values()]
      .filter((p) => p.games > 0)
      .sort(
        (a, b) =>
          b.wins - a.wins ||
          compareBestTime(a, b) ||
          b.totalEarned - a.totalEarned ||
          b.bestCash - a.bestCash ||
          compareIds(a, b),
      )
      .slice(0, max)
      .map((p, index) => ({
        rank: index + 1,
        playerId: p.playerId,
        name: p.name,
        company: p.company,
        color: p.color,
        wins: p.wins,
        games: p.games,
        bestTimeSec: p.bestTimeSec,
        bestCash: p.bestCash,
        totalEarned: p.totalEarned,
      }));
  }

  count() {
    return this.profiles.size;
  }

  getUpdatedAt() {
    return this.updatedAt;
  }

  get dirty() {
    return this._dirty;
  }
}

export default ProfileStore;
