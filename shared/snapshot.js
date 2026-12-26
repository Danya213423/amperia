/**
 * АМПЕРИЯ — снапшоты состояния для клиента и сервера.
 * Чистые функции: не мутируют state/player, возвращают JSON-сериализуемые объекты.
 */
import { CITIES, getPeakInfo, GENERATOR_TYPES } from './config.js';
import { buildAiWarSnapshot } from './aiWar.js'; // AI-WAR-PATCH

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

/**
 * Компактная карта владений игрока для мини-карт соперников:
 * здания, кабели и купленные выходы. Без служебных полей и `_ai`.
 */
export function buildEmpireMap(player) {
  const p = isObject(player) ? player : {};
  const buildings = isObject(p.buildings) ? p.buildings : {};
  const wires = isObject(p.wires) ? p.wires : {};
  const cities = isObject(p.cities) ? p.cities : {};

  const mapBuildings = [];
  for (const b of Object.values(buildings)) {
    if (!isObject(b) || typeof b.type !== 'string') continue;
    const x = Number(b.x);
    const y = Number(b.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const level = Number(b.level);
    mapBuildings.push({
      type: b.type,
      x: Math.trunc(x),
      y: Math.trunc(y),
      level: Number.isFinite(level) ? Math.max(0, Math.trunc(level)) : 0,
      status: typeof b.status === 'string' ? b.status : 'ready',
    });
  }

  const mapWires = [];
  const cityTiles = new Map(CITIES.map((c) => [c.id, { x: c.x, y: c.y }]));
  const tileOf = (nodeId) => {
    if (typeof nodeId !== 'string') return null;
    if (nodeId.startsWith('exit:')) return cityTiles.get(nodeId.slice(5)) || null;
    const b = buildings[nodeId];
    if (!isObject(b)) return null;
    const x = Number(b.x);
    const y = Number(b.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x: Math.trunc(x), y: Math.trunc(y) } : null;
  };
  for (const w of Object.values(wires)) {
    if (!isObject(w) || typeof w.a !== 'string' || typeof w.b !== 'string') continue;
    const ta = tileOf(w.a);
    const tb = tileOf(w.b);
    if (!ta || !tb) continue;
    const level = Number(w.level);
    mapWires.push({
      x1: ta.x,
      y1: ta.y,
      x2: tb.x,
      y2: tb.y,
      level: Number.isFinite(level) ? Math.max(1, Math.trunc(level)) : 1,
      ...(typeof w.status === 'string' ? { status: w.status } : {}),
    });
  }

  const exits = [];
  for (const [cityId, cs] of Object.entries(cities)) {
    if (isObject(cs) && cs.unlocked) {
      const level = Number(cs.level);
      exits.push({ id: cityId, level: Number.isFinite(level) ? Math.max(1, Math.trunc(level)) : 1 });
    }
  }

  return { buildings: mapBuildings, wires: mapWires, exits };
}

/** Карты владений всех активных игроков: { [playerId]: { buildings, wires, exits } }. */
export function buildEmpireMaps(state) {
  const players = isObject(state) && isObject(state.players) ? state.players : {};
  const out = {};
  for (const [id, player] of Object.entries(players)) {
    if (!isObject(player) || player.abandoned) continue;
    out[id] = buildEmpireMap(player);
  }
  return out;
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
    empires: buildEmpireMaps(s),
    feed,
    results: status === 'finished' ? buildResults(s) : null,
    aiWar: buildAiWarSnapshot(s, selfId), // AI-WAR-PATCH
    serverTime: opts?.serverTime ?? Date.now(),
  };
}
