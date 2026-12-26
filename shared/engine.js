/**
 * АМПЕРИЯ — игровой движок: состояние, действия, тик.
 * Чистый ESM, без внешних зависимостей. Используется клиентом, сервером и тестами.
 */
import {
  GOAL,
  START_CASH,
  REFUND_RATE,
  MAX_LEVEL,
  MAX_WIRE_LEVEL,
  WIRE_MAX_LENGTH,
  WIRE_BUILD_COST_PER_TILE,
  PORTS,
  PLAYER_COLORS,
  ERAS,
  CITIES,
  PEAK_CYCLE,
  PEAK_DURATION,
  getEra,
  getBuildingDef,
  getCityDef,
  getBuildingUpgradeCost,
  getBuildingUpgradeTime,
  getWireUpgradeCost,
  getWireUpgradeTime,
  getCityUpgradeCost,
  getCityUpgradeTime,
  getCityMaxLevel,
  cityNodeId,
  isCityNodeId,
  cityIdFromNodeId,
} from './config.js';
import { inBounds, isCityTile, isTerrainBuildable, isWaterTile, manhattan } from './map.js';
import { computePower } from './power.js';
import {
  initAiWarPlayer,
  tickAiWar,
  accrueAiWarIncome,
  applyAiWarAction,
  isAiTerritory,
} from './aiWar.js'; // AI-WAR-PATCH

const FEED_LIMIT = 40;
const EMPTY_CITIES = {};
const PORT_KEY_BY_CATEGORY = {
  generator: 'generator',
  storage: 'battery',
  grid: 'transformer',
};

/* ────────────────────────────── Вспомогательное ────────────────────────────── */

function fail(code, error) {
  return { ok: false, code, error };
}

function formatMoney(amount) {
  const rounded = Math.round(Number(amount) || 0);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

function notEnoughCash(cost) {
  return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(cost)}`);
}

function getIncidentWires(player, nodeId) {
  const out = [];
  for (const [wireId, wire] of Object.entries(player.wires || {})) {
    if (wire && (wire.a === nodeId || wire.b === nodeId)) {
      out.push({ id: wire.id ?? wireId, wire });
    }
  }
  return out;
}

function countPorts(player, nodeId) {
  let count = 0;
  for (const wire of Object.values(player.wires || {})) {
    if (wire && (wire.a === nodeId || wire.b === nodeId)) count += 1;
  }
  return count;
}

function createStats() {
  return {
    builds: 0,
    upgrades: 0,
    wiresBuilt: 0,
    wireUpgrades: 0,
    cityUpgrades: 0,
    citiesBought: 0,
    demolitions: 0,
    research: 0,
  };
}

/* ────────────────────────────── Лента событий ────────────────────────────── */

/**
 * Добавить запись в ленту игры. Хранит последние 40 записей.
 * @param {object} state
 * @param {{ playerId?: string|null, kind: string, text: string }} entry
 */
export function pushFeed(state, entry = {}) {
  if (!state.feed) state.feed = [];
  const seq = Number.isFinite(state.feedSeq) ? state.feedSeq : 1;
  const item = {
    id: `f${seq}`,
    t: Number.isFinite(state.elapsed) ? state.elapsed : 0,
    playerId: entry.playerId ?? null,
    kind: entry.kind ?? 'info',
    text: entry.text ?? '',
  };
  state.feed.push(item);
  state.feedSeq = seq + 1;
  while (state.feed.length > FEED_LIMIT) state.feed.shift();
  return item;
}

/* ────────────────────────────── Создание игры ────────────────────────────── */

/** Создать состояние игрока по мета-данным. */
export function createPlayerState(meta = {}) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const player = {
    id: String(m.id ?? 'player'),
    name: m.name ?? 'Игрок',
    company: m.company ?? '',
    color: m.color ?? PLAYER_COLORS[0],
    isBot: Boolean(m.isBot ?? false),
    difficulty: m.difficulty ?? 'normal',
    cash: START_CASH,
    totalEarned: 0,
    totalSpent: 0,
    era: 0,
    researched: ERAS.map((_, index) => index === 0),
    buildings: {},
    wires: {},
    cities: Object.fromEntries(
      CITIES.map((city) => {
        const unlocked = city.id === 'novgorod';
        return [
          city.id,
          {
            unlocked,
            level: unlocked ? 1 : 0,
            upgrading: null,
            invested: 0,
          },
        ];
      }),
    ),
    nextBuildingId: 1,
    nextWireId: 1,
    incomePerSec: 0,
    baseIncomePerSec: 0,
    deliveredKw: 0,
    potentialKw: 0,
    exitCapacityKw: 0,
    peakIncomePerSec: 0,
    totalKwSold: 0,
    power: null,
    stats: createStats(),
    abandoned: false,
  };
  initAiWarPlayer(player); // AI-WAR-PATCH
  player.power = computePower(player, 0);
  return player;
}

/** Создать новую игру. `players` — массив мета-данных игроков (порядок сохраняется). */
export function createGame({ players = [], goal = GOAL, seed = 1 } = {}) {
  const list = Array.isArray(players) ? players : Object.values(players || {});
  const playerStates = {};
  for (const meta of list) {
    const player = createPlayerState(meta);
    playerStates[player.id] = player;
  }
  return {
    goal,
    seed,
    elapsed: 0,
    status: 'playing',
    winnerId: null,
    finishedAt: null,
    players: playerStates,
    feed: [],
    feedSeq: 1,
  };
}

/* ────────────────────────────── Узлы сети ────────────────────────────── */

/**
 * Информация об узле сети: здание игрока или купленный выход в город.
 * @returns {object|null}
 */
export function getNode(player, nodeId) {
  if (!player || typeof nodeId !== 'string' || !nodeId) return null;
  const buildings = player.buildings || EMPTY_CITIES;
  const building = buildings[nodeId];
  if (building) {
    const def = getBuildingDef(building.type);
    if (!def) return null;
    const portKey = PORT_KEY_BY_CATEGORY[def.category];
    return {
      kind: 'building',
      id: nodeId,
      tile: { x: building.x, y: building.y },
      data: building,
      def,
      portsTotal: portKey ? PORTS[portKey] : 0,
      portsUsed: countPorts(player, nodeId),
    };
  }
  if (isCityNodeId(nodeId)) {
    const cityId = cityIdFromNodeId(nodeId);
    const def = getCityDef(cityId);
    const city = player.cities?.[cityId];
    if (def && city && city.unlocked) {
      return {
        kind: 'exit',
        id: nodeId,
        cityId,
        tile: { x: def.x, y: def.y },
        data: city,
        def,
        portsTotal: PORTS.exit,
        portsUsed: countPorts(player, nodeId),
      };
    }
  }
  return null;
}

/* ────────────────────────────── Исследования ────────────────────────────── */

function computeRequirements(player, eraDef) {
  const requires = eraDef?.requires || [];
  const buildings = Object.values(player.buildings || {});
  return requires.map((req) => {
    const def = getBuildingDef(req.type);
    const sameType = buildings.filter((b) => b && b.type === req.type);
    const haveCount = sameType.length;
    const haveMaxed = sameType.filter((b) => (b.level || 0) >= MAX_LEVEL).length;
    const needCount = req.count ?? 0;
    const needMaxed = req.maxed ?? 0;
    const countDone = haveCount >= needCount;
    const maxedDone = haveMaxed >= needMaxed;
    return {
      type: req.type,
      name: def?.name ?? req.type,
      needCount,
      haveCount,
      needMaxed,
      haveMaxed,
      countDone,
      maxedDone,
      done: countDone && maxedDone,
    };
  });
}

/** Статус исследования следующей эпохи. */
export function getResearchStatus(player) {
  const currentEra = player?.era ?? 0;
  const nextEra = currentEra + 1;
  const nextEraDef = ERAS[nextEra] || null;
  const maxed = !nextEraDef;
  const requirements = nextEraDef ? computeRequirements(player, nextEraDef) : [];
  const requirementsMet = requirements.every((req) => req.done);
  const cost = nextEraDef ? nextEraDef.researchCost ?? 0 : 0;
  const canAfford = (player?.cash ?? 0) >= cost;
  return {
    nextEra: nextEraDef ? nextEra : null,
    nextEraDef,
    maxed,
    requirements,
    requirementsMet,
    cost,
    canAfford,
    canResearch: !maxed && requirementsMet && canAfford,
  };
}

/* ────────────────────────────── Котировки ────────────────────────────── */

/**
 * Котировка улучшения здания, кабеля или города (`exit:<cityId>`).
 * null — только для некорректного id; неизвестный объект — `{ ok:false, reason:'NOT_FOUND', ... }`.
 */
export function getUpgradeQuote(player, id) {
  if (!player || typeof id !== 'string' || !id) return null;

  const building = player.buildings?.[id];
  if (building) {
    const def = getBuildingDef(building.type);
    if (!def) return { ok: false, reason: 'NOT_FOUND', cost: null, time: null };
    const level = building.level ?? 0;
    if (def.category !== 'generator') {
      return { ok: false, reason: 'NOT_UPGRADABLE', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    if (building.status !== 'ready') {
      return {
        ok: false,
        reason: 'BUSY',
        cost: null,
        time: null,
        currentLevel: level,
        targetLevel: building.targetLevel ?? level + 1,
      };
    }
    const maxLevel = def.maxLevel ?? MAX_LEVEL;
    if (level >= maxLevel) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    const cost = getBuildingUpgradeCost(building.type, level);
    const time = getBuildingUpgradeTime(building.type, level);
    if (cost == null || time == null) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    return { ok: true, cost, time, currentLevel: level, targetLevel: level + 1 };
  }

  const wire = player.wires?.[id];
  if (wire) {
    const level = wire.level ?? 1;
    if (wire.status !== 'ready') {
      return {
        ok: false,
        reason: 'BUSY',
        cost: null,
        time: null,
        currentLevel: level,
        targetLevel: wire.targetLevel ?? level + 1,
      };
    }
    if (level >= MAX_WIRE_LEVEL) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    const cost = getWireUpgradeCost(level, wire.length ?? 0);
    const time = getWireUpgradeTime(level);
    if (cost == null || time == null) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    return { ok: true, cost, time, currentLevel: level, targetLevel: level + 1 };
  }

  if (isCityNodeId(id)) {
    const cityId = cityIdFromNodeId(id);
    const def = getCityDef(cityId);
    const city = def ? player.cities?.[cityId] : null;
    if (!def || !city || !city.unlocked) {
      return { ok: false, reason: 'NOT_FOUND', cost: null, time: null };
    }
    const level = city.level ?? 1;
    if (city.upgrading) {
      return {
        ok: false,
        reason: 'BUSY',
        cost: null,
        time: null,
        currentLevel: level,
        targetLevel: city.upgrading.toLevel ?? level + 1,
      };
    }
    const maxLevel = getCityMaxLevel(cityId);
    if (level >= maxLevel) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    const cost = getCityUpgradeCost(cityId, level);
    const time = getCityUpgradeTime(cityId, level);
    if (cost == null || time == null) {
      return { ok: false, reason: 'MAX_LEVEL', cost: null, time: null, currentLevel: level, targetLevel: null };
    }
    return { ok: true, cost, time, currentLevel: level, targetLevel: level + 1 };
  }

  return { ok: false, reason: 'NOT_FOUND', cost: null, time: null };
}

/**
 * Котировка сноса: `{ ok:true, refund, removedWires }`, `{ ok:false, reason:'CITY'|'NOT_FOUND' }`.
 */
export function getDemolishQuote(player, id) {
  if (!player || typeof id !== 'string' || !id) return { ok: false, reason: 'NOT_FOUND' };

  if (isCityNodeId(id)) {
    const cityId = cityIdFromNodeId(id);
    return getCityDef(cityId) ? { ok: false, reason: 'CITY' } : { ok: false, reason: 'NOT_FOUND' };
  }

  const building = player.buildings?.[id];
  if (building) {
    const incident = getIncidentWires(player, id);
    const buildingRefund = Math.round((building.invested || 0) * REFUND_RATE);
    const wiresRefund = incident.reduce((sum, item) => sum + Math.round((item.wire.invested || 0) * REFUND_RATE), 0);
    return {
      ok: true,
      refund: buildingRefund + wiresRefund,
      removedWires: incident.map((item) => item.id),
    };
  }

  const wire = player.wires?.[id];
  if (wire) {
    return { ok: true, refund: Math.round((wire.invested || 0) * REFUND_RATE), removedWires: [] };
  }

  return { ok: false, reason: 'NOT_FOUND' };
}

/* ────────────────────────────── Действия ────────────────────────────── */

function actionBuild(state, player, action) {
  const def = getBuildingDef(action.building);
  if (!def) return fail('UNKNOWN_BUILDING', 'Неизвестный тип здания');
  if ((player.era ?? 0) < def.era) {
    return fail(
      'ERA_LOCKED',
      `Здание «${def.name}» недоступно: сначала исследуйте эпоху «${getEra(def.era).name}»`,
    );
  }
  const { x, y } = action;
  if (!inBounds(x, y)) return fail('OUT_OF_BOUNDS', 'Нельзя строить за пределами карты');
  if (isCityTile(x, y)) return fail('CITY_TILE', 'На клетке выхода в город строить нельзя');
  if (isAiTerritory(x, y)) return fail('AI_TERRITORY', 'Это территория ИИ — здесь строят только ИИ-серверы и ПВО'); // AI-WAR-PATCH
  const occupied = Object.values(player.buildings).some((b) => b && b.x === x && b.y === y);
  if (occupied) return fail('TILE_OCCUPIED', 'Клетка уже занята другим зданием');
  if (!isTerrainBuildable(x, y, action.building)) {
    if (isWaterTile(x, y)) {
      return fail('INVALID_TERRAIN', 'На клетках реки можно строить только гидростанцию');
    }
    return fail('INVALID_TERRAIN', 'Гидростанцию можно строить только на клетках реки');
  }
  const cost = def.buildCost;
  if (player.cash < cost) return notEnoughCash(cost);

  player.cash -= cost;
  player.totalSpent += cost;
  const id = `b${player.nextBuildingId}`;
  player.nextBuildingId += 1;
  player.buildings[id] = {
    id,
    type: action.building,
    x,
    y,
    level: 0,
    targetLevel: 1,
    status: 'building',
    timer: def.buildTime,
    timerTotal: def.buildTime,
    invested: cost,
  };
  player.stats.builds += 1;
  return { ok: true, type: 'build', id };
}

function actionWire(player, action) {
  const { a, b } = action;
  const nodeA = getNode(player, a);
  if (!nodeA) return fail('NODE_NOT_FOUND', 'Первый узел сети не найден');
  const nodeB = getNode(player, b);
  if (!nodeB) return fail('NODE_NOT_FOUND', 'Второй узел сети не найден');
  if (a === b) return fail('SAME_NODE', 'Нельзя соединить узел с самим собой');

  const duplicate = Object.values(player.wires).some(
    (w) => w && ((w.a === a && w.b === b) || (w.a === b && w.b === a)),
  );
  if (duplicate) return fail('WIRE_EXISTS', 'Эти узлы уже соединены кабелем');

  const length = manhattan(nodeA.tile, nodeB.tile);
  if (length < 1) return fail('WIRE_TOO_SHORT', 'Узлы находятся на одной клетке');
  if (length > WIRE_MAX_LENGTH) {
    return fail('WIRE_TOO_LONG', `Кабель слишком длинный: максимум ${WIRE_MAX_LENGTH} клеток`);
  }

  if (nodeA.portsUsed >= nodeA.portsTotal) {
    return fail('NO_FREE_PORTS', `У узла «${nodeA.def.name}» нет свободных портов`);
  }
  if (nodeB.portsUsed >= nodeB.portsTotal) {
    return fail('NO_FREE_PORTS', `У узла «${nodeB.def.name}» нет свободных портов`);
  }

  const cost = length * WIRE_BUILD_COST_PER_TILE;
  if (player.cash < cost) return notEnoughCash(cost);

  player.cash -= cost;
  player.totalSpent += cost;
  const id = `w${player.nextWireId}`;
  player.nextWireId += 1;
  player.wires[id] = {
    id,
    a,
    b,
    level: 1,
    length,
    status: 'ready',
    targetLevel: 1,
    timer: 0,
    timerTotal: 0,
    invested: cost,
  };
  player.stats.wiresBuilt += 1;
  return { ok: true, type: 'wire', id };
}

const UPGRADE_ERRORS = {
  NOT_FOUND: 'Объект не найден',
  MAX_LEVEL: 'Достигнут максимальный уровень',
  BUSY: 'Объект уже строится или улучшается',
  NOT_UPGRADABLE: 'Это здание нельзя улучшить',
};

function actionUpgrade(player, action) {
  const { id } = action;
  const quote = getUpgradeQuote(player, id);
  if (!quote) return fail('NOT_FOUND', UPGRADE_ERRORS.NOT_FOUND);
  if (!quote.ok) return fail(quote.reason, UPGRADE_ERRORS[quote.reason] ?? 'Улучшение недоступно');
  if (player.cash < quote.cost) return notEnoughCash(quote.cost);

  const building = player.buildings[id];
  const wire = player.wires[id];
  const cityId = !building && !wire && isCityNodeId(id) ? cityIdFromNodeId(id) : null;
  const city = cityId ? player.cities?.[cityId] : null;
  if (!building && !wire && !city) return fail('NOT_FOUND', UPGRADE_ERRORS.NOT_FOUND);

  player.cash -= quote.cost;
  player.totalSpent += quote.cost;

  if (building) {
    building.status = 'upgrading';
    building.targetLevel = quote.targetLevel;
    building.timer = quote.time;
    building.timerTotal = quote.time;
    building.invested += quote.cost;
    player.stats.upgrades += 1;
  } else if (wire) {
    wire.status = 'upgrading';
    wire.targetLevel = quote.targetLevel;
    wire.timer = quote.time;
    wire.timerTotal = quote.time;
    wire.invested += quote.cost;
    player.stats.wireUpgrades += 1;
  } else {
    city.upgrading = {
      toLevel: quote.targetLevel,
      timer: quote.time,
      timerTotal: quote.time,
      cost: quote.cost,
    };
    city.invested += quote.cost;
    player.stats.cityUpgrades += 1;
  }

  return { ok: true, type: 'upgrade', id, cost: quote.cost, timer: quote.time };
}

function actionDemolish(player, action) {
  const { id } = action;
  const quote = getDemolishQuote(player, id);
  if (!quote.ok) {
    if (quote.reason === 'CITY') return fail('CITY_CANNOT_DEMOLISH', 'Города нельзя сносить');
    return fail('NOT_FOUND', 'Объект не найден');
  }

  const building = player.buildings[id];
  const wire = player.wires[id];
  if (building) {
    for (const wireId of quote.removedWires) delete player.wires[wireId];
    delete player.buildings[id];
  } else if (wire) {
    delete player.wires[id];
  } else {
    return fail('NOT_FOUND', 'Объект не найден');
  }

  player.cash += quote.refund;
  player.stats.demolitions += 1;
  return { ok: true, type: 'demolish', id, refund: quote.refund, removedWires: quote.removedWires };
}

function actionResearch(state, player) {
  const next = (player.era ?? 0) + 1;
  const eraDef = ERAS[next];
  if (!eraDef) return fail('ALL_ERAS_RESEARCHED', 'Все эпохи уже открыты');

  const requirements = computeRequirements(player, eraDef);
  if (!requirements.every((req) => req.done)) {
    const parts = [];
    for (const req of requirements) {
      if (!req.countDone) parts.push(`${req.name}: построено ${req.haveCount} из ${req.needCount}`);
      if (!req.maxedDone) parts.push(`${req.name} V уровня: ${req.haveMaxed} из ${req.needMaxed}`);
    }
    return fail('REQUIREMENTS_NOT_MET', `Не выполнены условия исследования: ${parts.join('; ')}`);
  }

  const cost = eraDef.researchCost ?? 0;
  if (player.cash < cost) return notEnoughCash(cost);

  player.cash -= cost;
  player.totalSpent += cost;
  player.era = next;
  if (!Array.isArray(player.researched)) player.researched = ERAS.map((_, index) => index === 0);
  player.researched[next] = true;
  player.stats.research += 1;
  pushFeed(state, {
    playerId: player.id,
    kind: 'research',
    text: `«${player.name}» открывает эпоху «${eraDef.name}»`,
  });
  return { ok: true, type: 'research', era: next, cost };
}

function actionBuyCity(state, player, action) {
  const cityId = action.city;
  const def = getCityDef(cityId);
  if (!def) return fail('CITY_NOT_FOUND', 'Город не найден');
  const existing = player.cities?.[cityId];
  if (existing && existing.unlocked) {
    return fail('CITY_ALREADY_BOUGHT', `Город «${def.name}» уже подключён`);
  }
  if ((player.era ?? 0) < def.requiresEra) {
    return fail(
      'CITY_ERA_LOCKED',
      `Город «${def.name}» откроется в эпоху «${getEra(def.requiresEra).name}»`,
    );
  }
  const cost = def.cost ?? 0;
  if (player.cash < cost) return notEnoughCash(cost);

  player.cash -= cost;
  player.totalSpent += cost;
  if (!player.cities) player.cities = {};
  player.cities[cityId] = { unlocked: true, level: 1, upgrading: null, invested: cost };
  player.stats.citiesBought += 1;
  pushFeed(state, {
    playerId: player.id,
    kind: 'city',
    text: `«${player.name}» подключает город ${def.name}`,
  });
  return { ok: true, type: 'buy_city', city: cityId, nodeId: cityNodeId(cityId), cost };
}

/**
 * Применить действие игрока.
 * @returns {{ ok: true, type: string, [key: string]: any } | { ok: false, code: string, error: string }}
 */
export function applyAction(state, playerId, action) {
  if (!state || typeof state !== 'object') return fail('INVALID_STATE', 'Некорректное состояние игры');
  if (state.status === 'finished' && action?.type !== 'continue_era2') return fail('GAME_FINISHED', 'Матч уже завершён'); // AI-WAR-PATCH
  const player = state.players?.[playerId];
  if (!player) return fail('PLAYER_NOT_FOUND', 'Игрок не найден');
  if (player.abandoned) return fail('PLAYER_ABANDONED', 'Игрок покинул матч');
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    return fail('INVALID_ACTION', 'Некорректное действие');
  }

  const aiWarResult = applyAiWarAction(state, player, action); // AI-WAR-PATCH
  if (aiWarResult) return aiWarResult;

  switch (action.type) {
    case 'build':
      return actionBuild(state, player, action);
    case 'wire':
      return actionWire(player, action);
    case 'upgrade':
      return actionUpgrade(player, action);
    case 'demolish':
      return actionDemolish(player, action);
    case 'research':
      return actionResearch(state, player);
    case 'buy_city':
      return actionBuyCity(state, player, action);
    default:
      return fail('UNKNOWN_ACTION', `Неизвестное действие: ${action.type}`);
  }
}

/* ────────────────────────────── Тик игры ────────────────────────────── */

function peakStarted(prev, next) {
  if (!(next > prev)) return false;
  const offset = PEAK_CYCLE - PEAK_DURATION;
  const cycle = Math.floor((prev - offset) / PEAK_CYCLE) + 1;
  const start = cycle * PEAK_CYCLE + offset;
  return start > prev && start <= next;
}

function advancePlayerTimers(state, player, dt) {
  for (const building of Object.values(player.buildings || {})) {
    if (!building || building.status === 'ready') continue;
    building.timer = Math.max(0, (building.timer || 0) - dt);
    if (building.timer > 0) continue;
    building.timer = 0;
    building.level = building.targetLevel;
    building.status = 'ready';
    const def = getBuildingDef(building.type);
    if (def && def.category === 'generator' && building.level >= MAX_LEVEL) {
      pushFeed(state, {
        playerId: player.id,
        kind: 'max',
        text: `«${player.name}»: ${def.name} достигает V уровня!`,
      });
    }
  }

  for (const wire of Object.values(player.wires || {})) {
    if (!wire || wire.status === 'ready') continue;
    wire.timer = Math.max(0, (wire.timer || 0) - dt);
    if (wire.timer > 0) continue;
    wire.timer = 0;
    wire.level = wire.targetLevel;
    wire.status = 'ready';
  }

  for (const city of Object.values(player.cities || {})) {
    if (!city || !city.upgrading) continue;
    const up = city.upgrading;
    up.timer = Math.max(0, (up.timer || 0) - dt);
    if (up.timer > 0) continue;
    city.level = up.toLevel;
    city.upgrading = null;
  }
}

function accruePlayerIncome(state, player, dt, power, aiMods) {
  const p = power || computePower(player, state.elapsed) || {};
  player.power = p;

  const delivered = Number.isFinite(p.deliveredKw) ? p.deliveredKw : 0;
  const income = accrueAiWarIncome(state, player, dt, p, aiMods); // AI-WAR-PATCH

  player.incomePerSec = income;
  player.baseIncomePerSec = Number.isFinite(p.baseRevenuePerSec) ? p.baseRevenuePerSec : 0;
  player.deliveredKw = delivered;
  player.potentialKw = Number.isFinite(p.potentialKw) ? p.potentialKw : 0;
  player.exitCapacityKw = Number.isFinite(p.exitCapacityKw) ? p.exitCapacityKw : 0;
  const previousPeak = Number.isFinite(player.peakIncomePerSec) ? player.peakIncomePerSec : 0;
  player.peakIncomePerSec = Math.max(previousPeak, income);

  const earned = income * dt;
  player.cash += earned;
  player.totalEarned += earned;
  player.totalKwSold += delivered * dt;
}

/**
 * Продвинуть игру на dt секунд. Мутирует и возвращает state.
 * При завершённой игре или dt <= 0 ничего не делает.
 */
export function tickGame(state, dt) {
  if (!state || state.status !== 'playing') return state;
  if (!(dt > 0) || !Number.isFinite(dt)) return state;

  const prevElapsed = Number.isFinite(state.elapsed) ? state.elapsed : 0;
  state.elapsed = prevElapsed + dt;

  if (peakStarted(prevElapsed, state.elapsed)) {
    pushFeed(state, { playerId: null, kind: 'peak', text: 'Пик спроса! Тариф ×1.5 на 20 секунд' });
  }

  const powers = {}; // AI-WAR-PATCH: считаем энергию один раз за тик
  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    advancePlayerTimers(state, player, dt);
    powers[player.id] = computePower(player, state.elapsed) || {};
  }
  const aiMods = tickAiWar(state, dt, powers) || {};
  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    accruePlayerIncome(state, player, dt, powers[player.id], aiMods[player.id]);
  }

  let winner = null;
  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    if (player.cash < state.goal) continue;
    if (!winner || player.cash > winner.cash) winner = player;
  }

  if (winner) {
    state.status = 'finished';
    state.winnerId = winner.id;
    state.finishedAt = state.elapsed;
    pushFeed(state, {
      playerId: winner.id,
      kind: 'win',
      text: `«${winner.name}» зарабатывает ${formatMoney(state.goal)} и побеждает!`,
    });
  }

  return state;
}
