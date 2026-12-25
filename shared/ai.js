/**
 * АМПЕРИЯ — бот (раздел 8 контракта).
 *
 * Бот играет честно: только `applyAction` через движок, без читов и прямых
 * изменений экономики. Вся память хранится в `player._ai` (создаётся лениво;
 * `shared/snapshot.js` вырезает `_`-поля, поэтому в снапшоты она не попадает).
 *
 * Стратегия:
 *   1. Хаб-трансформатор в (12,8) — единственная клетка, с которой все четыре
 *      города в пределах WIRE_MAX_LENGTH = 16. Кабель хаба к Новгороду.
 *   2. Слоты генераторов вокруг хаба: мини ×3, пар ×2, гидро ×2 (на воде),
 *      атом ×1, плазма ×1. Каждому генератору — 2 аккумулятора на соседних
 *      клетках и кабель к хабу. При занятой клетке ищется ближайшая свободная.
 *   3. Экономика: доход = max-flow по городам (сначала дорогие тарифы).
 *      Каждый шаг бот сравнивает окупаемость вложений:
 *        - постройка/улучшение генератора (с учётом ×4 от двух аккумуляторов),
 *        - покупка/улучшение города (прирост дохода при текущей мощности),
 *        - исследования и обязательные для них станции получают приоритет.
 *   4. Сначала закрываются «обязательства»: кабели генератор→хаб, батареи,
 *      достаточная пропускная способность линий. Потом — рост.
 *   5. В конце матча бот перестаёт вкладываться, если вложение не ускоряет
 *      достижение $1M (сравнение времени до цели с вложением и без).
 *
 * Сложность влияет только на скорость принятия решений (thinkInterval /
 * actionDelay), осторожность трат (буферы) и приоритеты — без бонусов.
 */
import {
  GOAL,
  CITIES,
  BUILDINGS,
  GENERATOR_TYPES,
  WIRE_LEVELS,
  MAX_WIRE_LEVEL,
  WIRE_MAX_LENGTH,
  WIRE_BUILD_COST_PER_TILE,
  PEAK_CYCLE,
  PEAK_DURATION,
  PEAK_MULTIPLIER,
  MAX_BATTERY_FACTOR,
  isCityNodeId,
  cityNodeId,
  cityIdFromNodeId,
  getGeneratorBaseOutput,
  getBuildingUpgradeCost,
  getCityUpgradeCost,
  getCityCapacity,
  getCityMaxLevel,
  getWireCapacity,
  getWireUpgradeCost,
} from './config.js';
import {
  COLS,
  ROWS,
  inBounds,
  isTerrainBuildable,
  manhattan,
  tileKey,
  getCityTile,
} from './map.js';
import { applyAction, getNode, getResearchStatus } from './engine.js';

const MEMORY_VERSION = 1;
const AVG_PEAK_MULT = 1 + (PEAK_DURATION * (PEAK_MULTIPLIER - 1)) / PEAK_CYCLE; // 1.111…
const BATTERY_COST = BUILDINGS.battery.buildCost;
const HUB_DEF = BUILDINGS.transformer;

/** Единственная клетка, откуда все 4 города в пределах 16 клеток. */
const HUB_SLOT = { x: 12, y: 8 };

/**
 * Слоты генераторов и их аккумуляторов. Координаты подобраны вокруг хаба (12,8):
 * все генераторы в 1–5 клетках от хаба (дешёвые улучшения линий), батареи — на
 * соседних/ближайших сухопутных клетках, гидро — на воде реки.
 */
const SLOTS = {
  mini: [
    { g: { x: 11, y: 8 }, b: [{ x: 10, y: 8 }, { x: 11, y: 9 }] },
    { g: { x: 13, y: 8 }, b: [{ x: 14, y: 8 }, { x: 13, y: 9 }] },
    { g: { x: 12, y: 7 }, b: [{ x: 11, y: 7 }, { x: 12, y: 6 }] },
  ],
  steam: [
    { g: { x: 13, y: 7 }, b: [{ x: 13, y: 6 }, { x: 14, y: 7 }] },
    { g: { x: 14, y: 9 }, b: [{ x: 15, y: 9 }, { x: 14, y: 10 }] },
  ],
  hydro: [
    { g: { x: 9, y: 8 }, b: [{ x: 9, y: 7 }, { x: 10, y: 7 }] },
    { g: { x: 9, y: 9 }, b: [{ x: 10, y: 9 }, { x: 10, y: 10 }] },
  ],
  nuclear: [{ g: { x: 15, y: 8 }, b: [{ x: 16, y: 8 }, { x: 15, y: 7 }] }],
  plasma: [{ g: { x: 14, y: 11 }, b: [{ x: 13, y: 11 }, { x: 14, y: 12 }] }],
};

const RESERVED_TILES = new Set();
for (const type of GENERATOR_TYPES) {
  for (const slot of SLOTS[type] || []) {
    RESERVED_TILES.add(tileKey(slot.g.x, slot.g.y));
    for (const b of slot.b) RESERVED_TILES.add(tileKey(b.x, b.y));
  }
}

/** Настройки сложности: только скорость решений и осторожность трат. */
const DIFFICULTY = {
  easy: {
    thinkInterval: 3.5, // осторожный «тяжёлый на подъём» бот
    actionDelay: 2.2,
    errorBackoff: 8,
    boost: 1.3, // приоритет обязательных для исследования станций
    researchBuffer: 2500, // запас наличных сверх стоимости исследования
    buyCityBuffer: 4000, // запас наличных при покупке города
    investBuffer: 2500, // подушка наличных перед любым вложением
    saveFactor: 0.15, // доля времени до исследования, которую можно тратить на рост
    waitWeight: 0, // не ждёт дорогих вложений — берёт, что по карману
    miniSlots: 2, // третью мини-станцию не строит
  },
  normal: {
    thinkInterval: 1.25,
    actionDelay: 0.55,
    errorBackoff: 4,
    boost: 4.0, // заметно приоритезирует станции, нужные для исследования
    researchBuffer: 400,
    buyCityBuffer: 500,
    investBuffer: 0,
    saveFactor: 0.5,
    waitWeight: 0, // берёт лучшее из доступного сейчас
    miniSlots: 3,
  },
  hard: {
    thinkInterval: 0.45,
    actionDelay: 0.18,
    errorBackoff: 2.5,
    boost: 1.5,
    researchBuffer: 0,
    buyCityBuffer: 0,
    investBuffer: 0,
    saveFactor: 0.5,
    waitWeight: 0.8, // копит под более выгодное вложение, а не хватает что подешевле
    miniSlots: 3,
  },
};

/* ────────────────────────────── Мелкие хелперы ────────────────────────────── */

function compareId(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function idNum(id) {
  const m = /(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : 0;
}

function normalizeDifficulty(value) {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

/** Потенциал компонента: базы генераторов (по убыванию) и число аккумуляторов. */
function computePotential(sortedBasesDesc, batteryCount) {
  const eff = Math.min(batteryCount, 2 * sortedBasesDesc.length);
  let total = 0;
  for (let i = 0; i < sortedBasesDesc.length; i += 1) {
    let b = 0;
    if (eff >= 2 * i + 2) b = 2;
    else if (eff >= 2 * i + 1) b = 1;
    total += sortedBasesDesc[i] * 2 ** b;
  }
  return total;
}

function sortCityCaps(caps) {
  return caps
    .slice()
    .sort((a, b) => b.tariff - a.tariff || compareId(a.cityId, b.cityId));
}

function revenueAt(power, sortedCaps) {
  let rem = power;
  let rev = 0;
  for (const c of sortedCaps) {
    if (rem <= 0) break;
    const flow = Math.min(c.cap, rem);
    rev += flow * c.tariff;
    rem -= flow;
  }
  return rev;
}

function cityFlowAt(power, sortedCaps, cityId) {
  let rem = power;
  for (const c of sortedCaps) {
    const flow = Math.min(c.cap, Math.max(0, rem));
    if (c.cityId === cityId) return flow;
    rem -= flow;
  }
  return 0;
}

function wireLevelForCapacity(need) {
  if (!(need > 0)) return 1;
  for (const wl of WIRE_LEVELS) {
    if (wl.capacity + 1e-9 >= need) return wl.level;
  }
  return MAX_WIRE_LEVEL;
}

function wireUpgradeCostBetween(fromLevel, toLevel, length) {
  let cost = 0;
  for (let l = fromLevel; l < toLevel; l += 1) {
    cost += WIRE_LEVELS[l - 1].upgradeCostPerTile * length;
  }
  return cost;
}

function wireExists(player, a, b) {
  for (const w of Object.values(player.wires || {})) {
    if (!w) continue;
    if ((w.a === a && w.b === b) || (w.a === b && w.b === a)) return true;
  }
  return false;
}

function actionKey(action) {
  if (!action) return '';
  return [
    action.type,
    action.building || '',
    action.x ?? '',
    action.y ?? '',
    action.a || '',
    action.b || '',
    action.id || '',
    action.city || '',
  ].join('|');
}

function isBlocked(mem, action, elapsed) {
  const b = mem.blocked && mem.blocked[actionKey(action)];
  return Boolean(b && elapsed < b.until);
}

/* ────────────────────────────── Память бота ────────────────────────────── */

/**
 * Создать память бота. Чистый JSON-объект, кладётся в player._ai.
 * @param {object} player
 * @param {object} [state]
 */
export function createBotMemory(player, state) {
  const difficulty = normalizeDifficulty(player?.difficulty);
  // Небольшой детерминированный сдвиг фазы (id + seed), чтобы боты не действовали
  // строго синхронно в одном тике.
  const id = String(player?.id ?? '');
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 1000;
  hash = (hash * 31 + (Number(state?.seed) || 0)) % 1000;
  return {
    v: MEMORY_VERSION,
    difficulty,
    thinkTimer: (hash % 7) * 0.05,
    actionTimer: 0,
    actions: 0,
    failures: 0,
    consecutiveFailures: 0,
    lastAction: null,
    lastError: null,
    blocked: {},
    history: [],
  };
}

/* ────────────────────────────── Осмотр состояния ────────────────────────────── */

function occupancySet(player) {
  const set = new Set();
  for (const b of Object.values(player.buildings || {})) {
    if (b && typeof b === 'object') set.add(tileKey(b.x, b.y));
  }
  return set;
}

function buildView(player) {
  const rawBuildings = Object.values(player.buildings || {}).filter((b) => b && typeof b === 'object');
  const rawWires = Object.values(player.wires || {}).filter((w) => w && typeof w === 'object');
  const buildingsById = {};
  for (const b of rawBuildings) buildingsById[b.id] = b;

  const cityUnlocked = (cityId) => Boolean(player.cities?.[cityId]?.unlocked);
  const nodeExists = (id) =>
    Boolean(buildingsById[id]) ||
    (isCityNodeId(id) && cityUnlocked(cityIdFromNodeId(id)));

  const adjacency = new Map();
  const incident = new Map();
  for (const w of rawWires) {
    if (!nodeExists(w.a) || !nodeExists(w.b) || w.a === w.b) continue;
    if (!adjacency.has(w.a)) adjacency.set(w.a, []);
    if (!adjacency.has(w.b)) adjacency.set(w.b, []);
    adjacency.get(w.a).push(w.b);
    adjacency.get(w.b).push(w.a);
    if (!incident.has(w.a)) incident.set(w.a, []);
    if (!incident.has(w.b)) incident.set(w.b, []);
    incident.get(w.a).push(w);
    incident.get(w.b).push(w);
  }

  const transformers = rawBuildings
    .filter((b) => b.type === 'transformer')
    .sort((a, b) => {
      const da = Math.abs(a.x - HUB_SLOT.x) + Math.abs(a.y - HUB_SLOT.y);
      const db = Math.abs(b.x - HUB_SLOT.x) + Math.abs(b.y - HUB_SLOT.y);
      return da - db || idNum(a.id) - idNum(b.id);
    });
  const hub = transformers[0] || null;

  // Компонент хаба (все узлы, связанные с хабом кабелями).
  const comp = new Set();
  if (hub) {
    const stack = [hub.id];
    comp.add(hub.id);
    while (stack.length) {
      const cur = stack.pop();
      for (const nb of adjacency.get(cur) || []) {
        if (!comp.has(nb)) {
          comp.add(nb);
          stack.push(nb);
        }
      }
    }
  }

  const batteries = rawBuildings
    .filter((b) => b.type === 'battery')
    .sort((a, b) => idNum(a.id) - idNum(b.id));
  const batteryIdSet = new Set(batteries.map((b) => b.id));

  const gens = [];
  for (const b of rawBuildings) {
    const def = BUILDINGS[b.type];
    if (!def || def.category !== 'generator') continue;
    const level = b.level || 0;
    const status = b.status || 'ready';
    let projectedLevel = level;
    if (status === 'building') projectedLevel = Math.max(1, b.targetLevel || 1);
    else if (status === 'upgrading') projectedLevel = Math.max(level, b.targetLevel || level + 1);
    if (projectedLevel < 1) projectedLevel = 1;
    const baseCurrent = getGeneratorBaseOutput(b.type, level);
    const baseProjected = getGeneratorBaseOutput(b.type, projectedLevel);

    const inc = incident.get(b.id) || [];
    let batteryCount = 0;
    let feedWire = null;
    for (const w of inc) {
      const other = w.a === b.id ? w.b : w.a;
      if (batteryIdSet.has(other)) batteryCount += 1;
      if (hub && other === hub.id) feedWire = w;
    }

    gens.push({
      id: b.id,
      data: b,
      def,
      type: b.type,
      x: b.x,
      y: b.y,
      level,
      targetLevel: b.targetLevel ?? level,
      status,
      projectedLevel,
      baseCurrent,
      baseProjected,
      batteryCount,
      feedWire,
    });
  }
  gens.sort((a, b) => idNum(a.id) - idNum(b.id) || compareId(a.id, b.id));

  const gensByType = {};
  for (const type of GENERATOR_TYPES) gensByType[type] = [];
  for (const g of gens) gensByType[g.type].push(g);

  // Города.
  const cities = [];
  for (const def of CITIES) {
    const cs = player.cities?.[def.id];
    if (!cs || !cs.unlocked) continue;
    const level = cs.level || 1;
    const capNow = getCityCapacity(def.id, level);
    const capProj = cs.upgrading
      ? getCityCapacity(def.id, Math.max(level, cs.upgrading.toLevel || level))
      : capNow;
    const nodeId = cityNodeId(def.id);
    const inc = incident.get(nodeId) || [];
    let trunkWire = null;
    if (hub) {
      for (const w of inc) {
        const other = w.a === nodeId ? w.b : w.a;
        if (other === hub.id) trunkWire = w;
      }
    }
    cities.push({ def, state: cs, nodeId, level, capNow, capProj, trunkWire });
  }

  const capsProj = sortCityCaps(cities.map((c) => ({ cityId: c.def.id, tariff: c.def.tariff, cap: c.capProj })));
  const capsNow = sortCityCaps(cities.map((c) => ({ cityId: c.def.id, tariff: c.def.tariff, cap: c.capNow })));

  // Проектная мощность: каждый существующий генератор — на целевом уровне, с 2 АКБ (×4).
  let P = 0;
  for (const g of gens) P += g.baseProjected * MAX_BATTERY_FACTOR;

  // Текущая мощность (для приоритизации «горящих» линий).
  const currentBases = gens
    .filter((g) => g.level >= 1)
    .map((g) => g.baseCurrent)
    .sort((a, b) => b - a);
  const readyBatteries = batteries.filter((b) => (b.level || 0) >= 1).length;
  const P_now = computePotential(currentBases, readyBatteries);

  const unwiredBatteries = batteries.filter((b) => (incident.get(b.id) || []).length === 0);

  return {
    buildings: rawBuildings,
    buildingsById,
    wires: rawWires,
    incident,
    hub,
    comp,
    gens,
    gensByType,
    batteries,
    unwiredBatteries,
    cities,
    capsProj,
    capsNow,
    P,
    P_now,
  };
}

/* ────────────────────────────── Поиск клеток ────────────────────────────── */

function findHubTile(player) {
  const occupied = occupancySet(player);
  const ok = (x, y) => inBounds(x, y) && isTerrainBuildable(x, y, 'transformer') && !occupied.has(tileKey(x, y));
  if (ok(HUB_SLOT.x, HUB_SLOT.y)) return { x: HUB_SLOT.x, y: HUB_SLOT.y };

  let best = null;
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      if (!ok(x, y)) continue;
      let outOfReach = 0;
      for (const c of CITIES) {
        if (Math.abs(c.x - x) + Math.abs(c.y - y) > WIRE_MAX_LENGTH) outOfReach += 1;
      }
      const score = [outOfReach, Math.abs(x - HUB_SLOT.x) + Math.abs(y - HUB_SLOT.y), y, x];
      if (!best || compareTuple(score, best.score) < 0) best = { x, y, score };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function compareTuple(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function findGeneratorTile(player, type, slot) {
  const occupied = occupancySet(player);
  const ok = (x, y) => inBounds(x, y) && isTerrainBuildable(x, y, type) && !occupied.has(tileKey(x, y));
  if (slot && ok(slot.g.x, slot.g.y)) return { x: slot.g.x, y: slot.g.y };

  const px = slot ? slot.g.x : HUB_SLOT.x;
  const py = slot ? slot.g.y : HUB_SLOT.y;
  let best = null;
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      if (!ok(x, y)) continue;
      const reserved = RESERVED_TILES.has(tileKey(x, y)) ? 1 : 0;
      const score = [reserved, Math.abs(x - px) + Math.abs(y - py), y, x];
      if (!best || compareTuple(score, best.score) < 0) best = { x, y, score };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function findSlotAt(x, y) {
  for (const type of GENERATOR_TYPES) {
    for (const slot of SLOTS[type] || []) {
      if (slot.g.x === x && slot.g.y === y) return { type, slot };
    }
  }
  return null;
}

function findBatteryTile(player, gen) {
  const occupied = occupancySet(player);
  const ok = (x, y) => inBounds(x, y) && isTerrainBuildable(x, y, 'battery') && !occupied.has(tileKey(x, y));
  const found = findSlotAt(gen.x, gen.y);
  if (found) {
    for (const b of found.slot.b) {
      if (ok(b.x, b.y)) return { x: b.x, y: b.y };
    }
  }
  let best = null;
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      if (!ok(x, y)) continue;
      const d = Math.abs(x - gen.x) + Math.abs(y - gen.y);
      if (d < 1 || d > 8) continue;
      const reserved = RESERVED_TILES.has(tileKey(x, y)) ? 1 : 0;
      const score = [reserved, d, y, x];
      if (!best || compareTuple(score, best.score) < 0) best = { x, y, score };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Соединить узел с компонентом хаба (приоритет — сам хаб). */
function planConnection(player, view, nodeId) {
  const hub = view.hub;
  if (!hub) return null;
  const node = getNode(player, nodeId);
  if (!node || node.portsUsed >= node.portsTotal) return null;

  const targets = [];
  for (const id of view.comp) {
    if (id === nodeId) continue;
    const n = getNode(player, id);
    if (n && n.portsUsed < n.portsTotal) targets.push(n);
  }
  targets.sort((a, b) => {
    const ah = a.id === hub.id ? 0 : 1;
    const bh = b.id === hub.id ? 0 : 1;
    if (ah !== bh) return ah - bh;
    const da = manhattan(a.tile, node.tile);
    const db = manhattan(b.tile, node.tile);
    if (da !== db) return da - db;
    return compareId(a.id, b.id);
  });

  for (const t of targets) {
    const len = manhattan(node.tile, t.tile);
    if (len < 1 || len > WIRE_MAX_LENGTH) continue;
    if (wireExists(player, nodeId, t.id)) continue;
    return {
      action: { type: 'wire', a: nodeId, b: t.id },
      cost: len * WIRE_BUILD_COST_PER_TILE,
    };
  }
  return null;
}

/* ────────────────────────────── Обязательные шаги ────────────────────────────── */

/**
 * Упорядоченный список «обязательных» действий: хаб, подключение генераторов и
 * городов к хабу, привязка батарей, постройка недостающих батарей, улучшение
 * линий под нужную пропускную способность.
 * @returns {{action: object, cost: number, tag: string}[]}
 */
function listCompletions(player, view) {
  const out = [];
  const push = (action, cost, tag) => out.push({ action, cost, tag });

  // 1. Хаб.
  if (!view.hub) {
    const tile = findHubTile(player);
    if (tile) push({ type: 'build', building: 'transformer', x: tile.x, y: tile.y }, HUB_DEF.buildCost, 'hub');
    return out;
  }

  // 2. Генераторы вне компонента хаба.
  const disconnectedGens = view.gens
    .filter((g) => !view.comp.has(g.id))
    .sort((a, b) => b.baseProjected - a.baseProjected || idNum(a.id) - idNum(b.id));
  for (const g of disconnectedGens) {
    const conn = planConnection(player, view, g.id);
    if (conn) push(conn.action, conn.cost, `wire:gen:${g.id}`);
  }

  // 3. Купленные города вне компонента хаба (сначала дорогие тарифы).
  const disconnectedCities = view.cities
    .filter((c) => !view.comp.has(c.nodeId))
    .sort((a, b) => b.def.tariff - a.def.tariff || compareId(a.def.id, b.def.id));
  for (const c of disconnectedCities) {
    const conn = planConnection(player, view, c.nodeId);
    if (conn) push(conn.action, conn.cost, `wire:city:${c.def.id}`);
  }

  // 4. Неподключённые аккумуляторы — привязать к ближайшему генератору.
  for (const bat of view.unwiredBatteries) {
    let best = null;
    for (const g of view.gens) {
      if (g.batteryCount >= 2) continue;
      const n = getNode(player, g.id);
      if (!n || n.portsUsed >= n.portsTotal) continue;
      const d = Math.abs(bat.x - g.x) + Math.abs(bat.y - g.y);
      if (d < 1 || d > WIRE_MAX_LENGTH) continue;
      const score = [d, g.batteryCount, idNum(g.id)];
      if (!best || compareTuple(score, best.score) < 0) best = { g, d, score };
    }
    if (best) {
      push(
        { type: 'wire', a: best.g.id, b: bat.id },
        best.d * WIRE_BUILD_COST_PER_TILE,
        `wire:bat:${bat.id}`,
      );
    }
  }

  // 5. Недостающие аккумуляторы (по 2 на генератор).
  const needy = view.gens
    .filter((g) => g.batteryCount < 2)
    .sort((a, b) => b.baseProjected - a.baseProjected || idNum(a.id) - idNum(b.id));
  for (const g of needy) {
    const n = getNode(player, g.id);
    if (n && n.portsUsed >= n.portsTotal) continue;
    const tile = findBatteryTile(player, g);
    if (tile) {
      push({ type: 'build', building: 'battery', x: tile.x, y: tile.y }, BATTERY_COST, `battery:${g.id}`);
      break;
    }
  }

  // 6. Пропускная способность линий.
  const wireUps = [];

  for (const g of view.gens) {
    const w = g.feedWire;
    if (!w || w.status !== 'ready') continue;
    const cap = getWireCapacity(w.level);
    const need = g.baseProjected * MAX_BATTERY_FACTOR;
    if (cap + 1e-9 >= need) continue;
    const cost = getWireUpgradeCost(w.level, w.length);
    if (cost == null) continue;
    wireUps.push({
      action: { type: 'upgrade', id: w.id },
      cost,
      tag: `wire-up:gen:${g.id}`,
      blockedNow: Math.max(0, g.baseCurrent * MAX_BATTERY_FACTOR - cap),
      deficit: need - cap,
      wireId: w.id,
    });
  }

  const flowsProj = {};
  for (const c of view.cities) flowsProj[c.def.id] = cityFlowAt(view.P, view.capsProj, c.def.id);
  const flowsNow = {};
  for (const c of view.cities) flowsNow[c.def.id] = cityFlowAt(view.P_now, view.capsNow, c.def.id);

  for (const c of view.cities) {
    const w = c.trunkWire;
    if (!w || w.status !== 'ready') continue;
    const cap = getWireCapacity(w.level);
    const need = flowsProj[c.def.id] || 0;
    if (cap + 1e-9 >= need) continue;
    const cost = getWireUpgradeCost(w.level, w.length);
    if (cost == null) continue;
    wireUps.push({
      action: { type: 'upgrade', id: w.id },
      cost,
      tag: `wire-up:city:${c.def.id}`,
      blockedNow: Math.max(0, (flowsNow[c.def.id] || 0) - cap),
      deficit: need - cap,
      wireId: w.id,
    });
  }

  wireUps.sort(
    (a, b) =>
      (b.blockedNow > 0 ? 1 : 0) - (a.blockedNow > 0 ? 1 : 0) ||
      b.blockedNow - a.blockedNow ||
      b.deficit - a.deficit ||
      compareId(a.wireId, b.wireId),
  );
  for (const u of wireUps) push(u.action, u.cost, u.tag);

  return out;
}

/* ────────────────────────────── Решения о росте ────────────────────────────── */

/** Обязательные для следующего исследования станции (count / maxed). */
function nextResearchNeeds(player, view, rs) {
  const countNeed = {};
  const maxTargets = new Set();
  if (!rs || rs.maxed || !rs.nextEraDef || !Array.isArray(rs.nextEraDef.requires)) {
    return { countNeed, maxTargets };
  }
  for (const req of rs.nextEraDef.requires) {
    const list = view.gensByType[req.type] || [];
    if (list.length < (req.count || 0)) countNeed[req.type] = true;
    const maxedCount = list.filter((g) => (g.data.level || 0) >= 5).length;
    const needMaxed = req.maxed || 0;
    if (maxedCount < needMaxed) {
      const cand = list
        .filter((g) => g.projectedLevel < 5)
        .sort(
          (a, b) =>
            b.projectedLevel - a.projectedLevel ||
            b.level - a.level ||
            idNum(a.id) - idNum(b.id),
        );
      const need = needMaxed - maxedCount;
      for (let i = 0; i < need && i < cand.length; i += 1) maxTargets.add(cand[i].id);
    }
  }
  return { countNeed, maxTargets };
}

/**
 * Выбрать одно действие. Чистая функция от состояния (плюс mem для blocked).
 * @returns {object|null} действие для applyAction или null (ждать).
 */
function decide(state, player, mem, cfg) {
  const elapsed = state.elapsed || 0;
  const goal = state.goal ?? GOAL;
  const view = buildView(player);

  // ── 1. Обязательные шаги (сначала те, что по карману). ──
  const completions = listCompletions(player, view);
  if (completions.length) {
    const open = completions.filter((c) => !isBlocked(mem, c.action, elapsed));
    if (open.length) {
      const aff = open.find((c) => player.cash >= c.cost);
      if (aff) return aff.action;
      // Ждём накопления на обязательный шаг — не тратим деньги на рост.
      return null;
    }
  }

  if (!view.hub) return null;

  // ── 2. Базовые экономические показатели. ──
  const caps = view.capsProj;
  const P = view.P;
  const revNow = revenueAt(P, caps);
  const incomeAvg = Math.max(0, Number(player.baseIncomePerSec) || 0) * AVG_PEAK_MULT;
  const cash = player.cash;
  const T0 = incomeAvg > 1e-6 ? Math.max(0, goal - cash) / incomeAvg : Infinity;

  const rs = getResearchStatus(player);

  // ── 3. Исследование и режим накопления на него. ──
  let saving = false;
  let timeToResearch = Infinity;
  if (!rs.maxed && rs.requirementsMet) {
    const researchTotal = rs.cost + cfg.researchBuffer;
    if (cash >= researchTotal) {
      const researchAction = { type: 'research' };
      if (!isBlocked(mem, researchAction, elapsed)) return researchAction;
    } else {
      saving = true;
      const need = Math.max(0, researchTotal - cash);
      timeToResearch = incomeAvg > 1e-6 ? need / incomeAvg : Infinity;
    }
  }

  const needs = nextResearchNeeds(player, view, rs);

  const candidates = [];
  const addCandidate = (action, cost, gain, boost, kind, extraBuffer = 0) => {
    if (!(gain > 1e-9)) return;
    if (!(cost > 0) || !Number.isFinite(cost)) return;
    if (isBlocked(mem, action, elapsed)) return;
    let payback = cost / (gain * AVG_PEAK_MULT); // секунды до окупаемости
    if (boost > 1) payback /= boost;
    candidates.push({ action, cost, gain, payback, kind, extraBuffer, strategic: boost > 1 });
  };

  // ── 4. Кандидаты: новые генераторы. ──
  for (const type of GENERATOR_TYPES) {
    const def = BUILDINGS[type];
    if (!def || player.era < def.era) continue;
    const slots = SLOTS[type] || [];
    const list = view.gensByType[type] || [];
    const slotLimit = type === 'mini' ? Math.min(slots.length, cfg.miniSlots ?? slots.length) : slots.length;
    if (list.length >= slotLimit) continue;
    const slot = slots[list.length];
    const tile = findGeneratorTile(player, type, slot);
    if (!tile) continue;
    const len = manhattan(tile, view.hub);
    if (len < 1 || len > WIRE_MAX_LENGTH) continue;
    const wireCost = len * WIRE_BUILD_COST_PER_TILE;
    const cost = def.buildCost + 2 * BATTERY_COST + 2 * WIRE_BUILD_COST_PER_TILE + wireCost;
    const deltaP = getGeneratorBaseOutput(type, 1) * MAX_BATTERY_FACTOR;
    const gain = revenueAt(P + deltaP, caps) - revNow;
    // Первая станция новой эпохи — «пионер»: приоритет, чтобы бот реально
    // доходил до плазмы (а не только исследовал её).
    const pioneer = def.era === player.era && list.length === 0;
    const boost = needs.countNeed[type] || pioneer ? cfg.boost : 1;
    addCandidate({ type: 'build', building: type, x: tile.x, y: tile.y }, cost, gain, boost, 'gen-build');
  }

  // ── 5. Кандидаты: улучшения генераторов. ──
  for (const g of view.gens) {
    if (g.status !== 'ready') continue;
    if (g.level < 1 || g.level >= 5) continue;
    const cost = getBuildingUpgradeCost(g.type, g.level);
    if (cost == null) continue;
    const deltaBase = getGeneratorBaseOutput(g.type, g.level + 1) - getGeneratorBaseOutput(g.type, g.level);
    const deltaP = deltaBase * MAX_BATTERY_FACTOR;
    const gain = revenueAt(P + deltaP, caps) - revNow;
    const boost = needs.maxTargets.has(g.id) ? cfg.boost : 1;
    addCandidate({ type: 'upgrade', id: g.id }, cost, gain, boost, 'gen-up');
  }

  // ── 6. Кандидаты: улучшения городов. ──
  for (const c of view.cities) {
    const cs = c.state;
    if (cs.upgrading) continue;
    if (c.level >= getCityMaxLevel(c.def.id)) continue;
    const cost = getCityUpgradeCost(c.def.id, c.level);
    if (cost == null) continue;
    const newCap = getCityCapacity(c.def.id, c.level + 1);
    const newCaps = sortCityCaps(caps.map((x) => (x.cityId === c.def.id ? { ...x, cap: newCap } : x)));
    const gain = revenueAt(P, newCaps) - revNow;
    if (!(gain > 1e-9)) continue;
    let extra = 0;
    if (c.trunkWire) {
      const flowNew = cityFlowAt(P, newCaps, c.def.id);
      const needLvl = wireLevelForCapacity(flowNew);
      const curLvl =
        c.trunkWire.status === 'upgrading'
          ? Math.max(c.trunkWire.level, c.trunkWire.targetLevel || c.trunkWire.level)
          : c.trunkWire.level;
      if (needLvl > curLvl) extra = wireUpgradeCostBetween(curLvl, needLvl, c.trunkWire.length);
    }
    addCandidate({ type: 'upgrade', id: c.nodeId }, cost + extra, gain, 1, 'city-up');
  }

  // ── 7. Кандидаты: покупка городов. ──
  for (const def of CITIES) {
    const cs = player.cities?.[def.id];
    if (cs && cs.unlocked) continue;
    if (player.era < def.requiresEra) continue;
    const tile = getCityTile(def.id);
    if (!tile) continue;
    const len = manhattan({ x: view.hub.x, y: view.hub.y }, tile);
    if (len < 1 || len > WIRE_MAX_LENGTH) continue;
    const newCap = getCityCapacity(def.id, 1);
    const newCaps = sortCityCaps([...caps, { cityId: def.id, tariff: def.tariff, cap: newCap }]);
    const gain = revenueAt(P, newCaps) - revNow;
    if (!(gain > 1e-9)) continue;
    const flow = cityFlowAt(P, newCaps, def.id);
    const needLvl = wireLevelForCapacity(flow);
    const wireCost = len * WIRE_BUILD_COST_PER_TILE + wireUpgradeCostBetween(1, needLvl, len);
    addCandidate(
      { type: 'buy_city', city: def.id },
      def.cost + wireCost,
      gain,
      1,
      'city-buy',
      cfg.buyCityBuffer,
    );
  }

  // ── 8. Выбор лучшего кандидата. ──
  // score = окупаемость + waitWeight × время накопления на вложение.
  // hard умеет подождать чуть дольше ради более выгодного вложения (например,
  // город с высоким тарифом вместо дешёвой станции); easy берёт только то,
  // что по карману сейчас, и с подушкой наличных.
  const waitWeight = cfg.waitWeight || 0;
  let best = null;
  for (const cand of candidates) {
    const cushion = cand.extraBuffer + (cfg.investBuffer || 0);
    const affordable = cash >= cand.cost + cushion;

    // В режиме накопления на исследование тратим только очень быстро окупаемое.
    if (saving) {
      if (!(cand.payback <= cfg.saveFactor * timeToResearch)) continue;
    }

    // Терминальная проверка: вложение должно ускорять достижение цели.
    // Стратегические шаги (обязательные для исследования эпохи) не режем —
    // иначе бот «застревает» в старой эпохе и не доходит до плазмы.
    if (incomeAvg > 1e-6 && !cand.strategic) {
      const T1 = (goal - cash + cand.cost) / (incomeAvg + cand.gain * AVG_PEAK_MULT);
      if (T1 >= T0 - 1e-9) continue;
    }

    let score = cand.payback;
    if (waitWeight > 0) {
      let wait;
      if (affordable) wait = 0;
      else if (incomeAvg > 1e-6) wait = Math.max(0, cand.cost + cushion - cash) / incomeAvg;
      else wait = Infinity;
      score += waitWeight * wait;
    } else if (!affordable) {
      continue;
    }

    if (!best || score < best.score - 1e-9) best = { cand, score };
  }

  if (!best) return null;
  // Если лучший вариант пока не по карману — копим на него, не распыляя деньги.
  const bestCushion = best.cand.extraBuffer + (cfg.investBuffer || 0);
  if (cash < best.cand.cost + bestCushion) return null;
  return best.cand.action;
}

/* ────────────────────────────── Тик бота ────────────────────────────── */

/**
 * Продвинуть бота на dt секунд: принимает не более одного действия за вызов,
 * соблюдая интервалы сложности. Мутирует state только через applyAction.
 * @param {object} state
 * @param {string} playerId
 * @param {number} dt
 */
export function botTick(state, playerId, dt) {
  if (!state || typeof state !== 'object' || state.status !== 'playing') return;
  const players = state.players;
  const player = players && typeof players === 'object' ? players[playerId] : null;
  if (!player || player.abandoned) return;

  let mem = player._ai;
  if (!mem || typeof mem !== 'object' || mem.v !== MEMORY_VERSION) {
    mem = createBotMemory(player, state);
    player._ai = mem;
  }

  const cfg = DIFFICULTY[normalizeDifficulty(mem.difficulty)] || DIFFICULTY.normal;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  mem.thinkTimer = Math.max(0, (Number(mem.thinkTimer) || 0) - step);
  mem.actionTimer = Math.max(0, (Number(mem.actionTimer) || 0) - step);
  if (mem.thinkTimer > 0 || mem.actionTimer > 0) return;

  const elapsed = Number.isFinite(state.elapsed) ? state.elapsed : 0;

  let action = null;
  try {
    action = decide(state, player, mem, cfg);
  } catch (err) {
    // Бот никогда не должен ронять тик игры.
    mem.failures = (mem.failures || 0) + 1;
    mem.lastError = `EXCEPTION:${err && err.message ? err.message : err}`;
    const backoff = Math.min(30, cfg.errorBackoff * 2);
    mem.thinkTimer = backoff;
    mem.actionTimer = backoff;
    return;
  }

  if (!action) {
    mem.thinkTimer = cfg.thinkInterval;
    return;
  }

  const key = actionKey(action);
  let result = null;
  try {
    result = applyAction(state, playerId, action);
  } catch (err) {
    result = { ok: false, code: 'EXCEPTION', error: err && err.message ? err.message : String(err) };
  }

  if (result && result.ok) {
    mem.actions = (mem.actions || 0) + 1;
    mem.lastAction = key;
    mem.consecutiveFailures = 0;
    if (!Array.isArray(mem.history)) mem.history = [];
    mem.history.push({ t: Math.round(elapsed * 10) / 10, a: key });
    if (mem.history.length > 400) mem.history.shift();
    const blocked = mem.blocked || {};
    for (const k of Object.keys(blocked)) {
      if (blocked[k] && elapsed >= blocked[k].until) delete blocked[k];
    }
    mem.actionTimer = cfg.actionDelay;
    mem.thinkTimer = cfg.thinkInterval;
    return;
  }

  // Неудача: не спамим, блокируем действие с нарастающей паузой и ждём.
  mem.failures = (mem.failures || 0) + 1;
  mem.consecutiveFailures = (mem.consecutiveFailures || 0) + 1;
  mem.lastError = (result && result.code) || 'UNKNOWN';
  if (!mem.blocked || typeof mem.blocked !== 'object') mem.blocked = {};
  const prev = mem.blocked[key];
  const count = prev && elapsed < prev.until ? (prev.count || 1) + 1 : 1;
  const blockFor = Math.min(300, cfg.errorBackoff * 2 ** (count - 1));
  mem.blocked[key] = { until: elapsed + blockFor, count };

  const backoff = Math.min(30, cfg.errorBackoff * 2 ** Math.min(mem.consecutiveFailures - 1, 3));
  mem.actionTimer = backoff;
  mem.thinkTimer = backoff;
}

export default { createBotMemory, botTick };
