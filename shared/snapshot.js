/**
 * АМПЕРИЯ — снапшоты состояния для клиента и сервера.
 * Чистые функции: не мутируют state/player, возвращают JSON-сериализуемые объекты.
 */
import { getPeakInfo, GENERATOR_TYPES } from './config.js';

const DEFAULT_COLOR = '#FFC43D';
const DEFAULT_GOAL = 1_000_000;
const DEFAULT_STATS = {
  builds: 0,
  upgrades: 0,
  wiresBuilt: 0,
  wireUpgrades: 0,
  cityUpgrades: 0,
  citiesBought: 0,
  demolitions: 0,
  research: 0,
};

const GENERATOR_TYPE_SET = new Set(GENERATOR_TYPES);

const isObject = (value) => value !== null && typeof value === 'object';

/** Приводит значение к JSON-безопасному виду: убирает `_ai`/скрытые поля, функции, циклы. */
function cloneJsonSafe(value, stack) {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) ? value : null;
  if (type === 'bigint') return Number(value);
  if (type !== 'object') return undefined; // undefined, function, symbol

  if (value instanceof Date) return value.toISOString();

  const seen = stack || new Set();
  if (seen.has(value)) return undefined;
  seen.add(value);

  let out;
  if (Array.isArray(value)) {
    out = value.map((item) => {
      const cloned = cloneJsonSafe(item, seen);
      return cloned === undefined ? null : cloned;
    });
  } else {
    out = {};
    for (const key of Object.keys(value)) {
      // `_ai` и любые другие служебные поля не должны попадать в снапшот.
      if (key === '_ai' || key.startsWith('_')) continue;
      const cloned = cloneJsonSafe(value[key], seen);
      if (cloned !== undefined) out[key] = cloned;
    }
  }

  seen.delete(value);
  return out;
}

/** Краткая сводка по игроку для таблицы лидеров. */
export function summarizePlayer(player) {
  const p = isObject(player) ? player : {};
  const buildings = isObject(p.buildings) ? p.buildings : {};
  const cities = isObject(p.cities) ? p.cities : {};
  const power = isObject(p.power) ? p.power : {};

  let generatorCount = 0;
  for (const building of Object.values(buildings)) {
    if (isObject(building) && GENERATOR_TYPE_SET.has(building.type)) generatorCount += 1;
  }

  let citiesCount = 0;
  for (const city of Object.values(cities)) {
    if (isObject(city) && city.unlocked) citiesCount += 1;
  }

  const num = (...candidates) => {
    for (const candidate of candidates) {
      if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
    }
    return 0;
  };

  return {
    id: p.id ?? '',
    name: p.name ?? '',
    company: p.company ?? '',
    color: p.color || DEFAULT_COLOR,
    isBot: Boolean(p.isBot),
    difficulty: p.difficulty ?? 'normal',
    cash: num(p.cash),
    incomePerSec: num(p.incomePerSec, power.revenuePerSec),
    era: num(p.era),
    deliveredKw: num(p.deliveredKw, power.deliveredKw),
    potentialKw: num(p.potentialKw, power.potentialKw),
    totalEarned: num(p.totalEarned),
    buildingsCount: Object.keys(buildings).length,
    citiesCount,
    generatorCount,
    abandoned: Boolean(p.abandoned),
  };
}

/** Живые позиции: без abandoned, по cash desc, при равенстве — по id asc. */
export function buildStandings(state) {
  const players = isObject(state) && isObject(state.players) ? state.players : {};
  const list = [];
  for (const player of Object.values(players)) {
    if (!isObject(player)) continue;
    const summary = summarizePlayer(player);
    if (summary.abandoned) continue;
    list.push(summary);
  }
  list.sort((a, b) => {
    if (b.cash !== a.cash) return b.cash - a.cash;
    const aid = String(a.id);
    const bid = String(b.id);
    if (aid < bid) return -1;
    if (aid > bid) return 1;
    return 0;
  });
  return list;
}

function normalizeStats(stats) {
  const merged = { ...DEFAULT_STATS };
  if (isObject(stats)) {
    const cloned = cloneJsonSafe(stats);
    if (isObject(cloned)) Object.assign(merged, cloned);
  }
  return merged;
}

/** Итоги завершённого матча: placement, сводка, stats, won. */
export function buildResults(state) {
  if (!isObject(state) || state.status !== 'finished') return [];
  const standings = buildStandings(state);
  const winnerId = state.winnerId ?? null;

  // Победитель всегда первый, даже если сортировка по cash поставила кого-то выше.
  if (winnerId != null) {
    const index = standings.findIndex((entry) => entry.id === winnerId);
    if (index > 0) {
      const [winner] = standings.splice(index, 1);
      standings.unshift(winner);
    }
  }

  const players = isObject(state.players) ? state.players : {};
  return standings.map((summary, index) => {
    const player = isObject(players[summary.id]) ? players[summary.id] : {};
    return {
      placement: index + 1,
      ...summary,
      stats: normalizeStats(player.stats),
      won: winnerId != null && summary.id === winnerId,
    };
  });
}

/** Полный снапшот для клиента. */
export function buildSnapshot(state, selfId, opts = {}) {
  const s = isObject(state) ? state : {};
  const elapsed = typeof s.elapsed === 'number' && Number.isFinite(s.elapsed) ? s.elapsed : 0;
  const status = s.status ?? 'playing';
  const winnerId = s.winnerId ?? null;
  const players = isObject(s.players) ? s.players : {};

  let self = null;
  if (selfId != null && isObject(players[selfId])) {
    self = cloneJsonSafe(players[selfId]);
  }

  const feed = Array.isArray(s.feed) ? cloneJsonSafe(s.feed) : [];

  return {
    goal: typeof s.goal === 'number' && Number.isFinite(s.goal) ? s.goal : DEFAULT_GOAL,
    elapsed,
    status,
    winnerId,
    finishedAt: s.finishedAt ?? null,
    peak: getPeakInfo(elapsed),
    self,
    standings: buildStandings(s),
    feed,
    results: status === 'finished' ? buildResults(s) : null,
    serverTime: opts?.serverTime ?? Date.now(),
  };
}
