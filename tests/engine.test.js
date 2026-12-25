import { describe, it, expect } from 'vitest';
import {
  GOAL,
  START_CASH,
  REFUND_RATE,
  MAX_LEVEL,
  MAX_WIRE_LEVEL,
  WIRE_MAX_LENGTH,
  WIRE_BUILD_COST_PER_TILE,
  BUILDINGS,
  CITIES,
  ERAS,
  PLAYER_COLORS,
  getBuildingUpgradeCost,
  getBuildingUpgradeTime,
  getWireUpgradeCost,
  getWireUpgradeTime,
  getCityUpgradeCost,
  getCityUpgradeTime,
  getCityMaxLevel,
  getCityDef,
} from '../shared/config.js';
import { COLS, ROWS, isWaterTile } from '../shared/map.js';
import { computePower } from '../shared/power.js';
import {
  createGame,
  createPlayerState,
  applyAction,
  tickGame,
  getNode,
  getResearchStatus,
  getUpgradeQuote,
  getDemolishQuote,
  pushFeed,
} from '../shared/engine.js';

/* ────────────────────────────── Общие помощники ────────────────────────────── */

const P1 = { id: 'p1', name: 'Алиса', company: 'Вольт', color: '#FFC43D' };
const P2 = { id: 'p2', name: 'Борис', company: 'Ампер', color: '#4CC9F0' };
const HUGE_GOAL = 10_000_000;

/** Одиночная игра с заведомо недостижимой целью, чтобы тики не завершали матч. */
function makeSolo(goal = HUGE_GOAL) {
  return createGame({ players: [P1], goal });
}

function buildAt(state, playerId, building, x, y) {
  const res = applyAction(state, playerId, { type: 'build', building, x, y });
  expect(res.ok, `build ${building} @ ${x},${y}: ${res.error ?? ''}`).toBe(true);
  return res.id;
}

function wireAt(state, playerId, a, b) {
  const res = applyAction(state, playerId, { type: 'wire', a, b });
  expect(res.ok, `wire ${a} -> ${b}: ${res.error ?? ''}`).toBe(true);
  return res.id;
}

/** Положить готовое (или произвольное) здание напрямую, минуя стройку. */
function plantBuilding(player, id, type, level, status = 'ready') {
  player.buildings[id] = {
    id,
    type,
    x: 0,
    y: 0,
    level,
    targetLevel: status === 'upgrading' ? level + 1 : Math.max(1, level),
    status,
    timer: 0,
    timerTotal: 0,
    invested: 0,
  };
  return id;
}

function errorShape(res) {
  expect(res.ok).toBe(false);
  expect(typeof res.code).toBe('string');
  expect(res.code.length).toBeGreaterThan(0);
  expect(typeof res.error).toBe('string');
  expect(res.error.length).toBeGreaterThan(0);
  expect(res.error).toMatch(/[А-Яа-яЁё]/);
  expect(Object.keys(res).sort()).toEqual(['code', 'error', 'ok']);
}

/** Создать сеть «мини-станция рядом с Новгородом → выход», возвращает id здания. */
function connectMiniToNovgorod(state, playerId, x = 24, y = 8) {
  const id = buildAt(state, playerId, 'mini', x, y);
  tickGame(state, BUILDINGS.mini.buildTime);
  wireAt(state, playerId, id, 'exit:novgorod');
  return id;
}

/* ────────────────────────────── Создание игры и игрока ────────────────────────────── */

describe('createGame / createPlayerState', () => {
  it('createGame создаёт игру с игроками в порядке входа и полями контракта', () => {
    const state = createGame({ players: [P1, P2], goal: 500, seed: 42 });

    expect(Object.keys(state.players)).toEqual(['p1', 'p2']);
    expect(state.goal).toBe(500);
    expect(state.seed).toBe(42);
    expect(state.elapsed).toBe(0);
    expect(state.status).toBe('playing');
    expect(state.winnerId).toBeNull();
    expect(state.finishedAt).toBeNull();
    expect(state.feed).toEqual([]);
    expect(state.feedSeq).toBe(1);
  });

  it('createGame подставляет цель и seed по умолчанию', () => {
    const state = createGame({ players: [P1] });
    expect(state.goal).toBe(GOAL);
    expect(state.seed).toBe(1);
    expect(state.status).toBe('playing');
  });

  it('createPlayerState заполняет состояние игрока значениями по умолчанию', () => {
    const p = createPlayerState({ id: 'p1', name: 'Алиса', company: 'Вольт', color: '#FFC43D' });

    expect(p).toMatchObject({
      id: 'p1',
      name: 'Алиса',
      company: 'Вольт',
      color: '#FFC43D',
      isBot: false,
      difficulty: 'normal',
      cash: START_CASH,
      totalEarned: 0,
      totalSpent: 0,
      era: 0,
      nextBuildingId: 1,
      nextWireId: 1,
      incomePerSec: 0,
      baseIncomePerSec: 0,
      deliveredKw: 0,
      potentialKw: 0,
      exitCapacityKw: 0,
      peakIncomePerSec: 0,
      totalKwSold: 0,
      abandoned: false,
    });

    expect(p.researched).toEqual([true, false, false, false, false]);
    expect(p.buildings).toEqual({});
    expect(p.wires).toEqual({});
    expect(p.stats).toEqual({
      builds: 0,
      upgrades: 0,
      wiresBuilt: 0,
      wireUpgrades: 0,
      cityUpgrades: 0,
      citiesBought: 0,
      demolitions: 0,
      research: 0,
    });
    expect(Object.keys(p.cities)).toEqual(CITIES.map((c) => c.id));
    expect(p.cities.novgorod).toEqual({ unlocked: true, level: 1, upgrading: null, invested: 0 });
    expect(p.cities.svetlogorsk).toEqual({ unlocked: false, level: 0, upgrading: null, invested: 0 });
    expect(p.cities.mednogorsk).toEqual({ unlocked: false, level: 0, upgrading: null, invested: 0 });
    expect(p.cities.atomgrad).toEqual({ unlocked: false, level: 0, upgrading: null, invested: 0 });

    expect(p.power).toEqual(computePower(p, 0));
    expect(p.power).toMatchObject({
      potentialKw: 0,
      deliveredKw: 0,
      baseKw: 0,
      generatorCount: 0,
      batteryCount: 0,
      // Новгород куплен/открыт с самого начала, его выход даёт 250 кВт пропускной способности
      exitCapacityKw: 250,
      revenuePerSec: 0,
    });
  });

  it('createPlayerState переносит мета-данные, не копирует лишнее и не мутирует meta', () => {
    const meta = {
      id: 'bot1',
      name: 'Геннадий',
      company: 'ВольтПром',
      color: '#FF7A59',
      isBot: true,
      difficulty: 'hard',
      extra: 'не должно попасть',
    };
    const snapshot = { ...meta };
    const p = createPlayerState(meta);

    expect(p).toMatchObject({
      id: 'bot1',
      name: 'Геннадий',
      company: 'ВольтПром',
      color: '#FF7A59',
      isBot: true,
      difficulty: 'hard',
    });
    expect(p).not.toHaveProperty('extra');
    expect(meta).toEqual(snapshot);

    const d = createPlayerState({ id: 'y' });
    expect(d).toMatchObject({
      name: 'Игрок',
      company: '',
      color: PLAYER_COLORS[0],
      isBot: false,
      difficulty: 'normal',
    });
  });

  it('игроки в одной игре не разделяют вложенные объекты', () => {
    const state = createGame({ players: [P1, P2] });
    const a = state.players.p1;
    const b = state.players.p2;

    expect(a.buildings).not.toBe(b.buildings);
    expect(a.wires).not.toBe(b.wires);
    expect(a.cities).not.toBe(b.cities);
    expect(a.cities.novgorod).not.toBe(b.cities.novgorod);
    expect(a.stats).not.toBe(b.stats);
    expect(a.researched).not.toBe(b.researched);
    expect(a.power).not.toBe(b.power);

    a.cities.novgorod.level = 3;
    a.stats.builds = 5;
    a.cash = 1;
    expect(b.cities.novgorod.level).toBe(1);
    expect(b.stats.builds).toBe(0);
    expect(b.cash).toBe(START_CASH);
  });
});

/* ────────────────────────────── Действие build ────────────────────────────── */

describe('Действие build', () => {
  it('строит мини-станцию: списывает деньги и создаёт здание со статусом building', () => {
    const state = makeSolo();
    const p = state.players.p1;

    const res = applyAction(state, 'p1', { type: 'build', building: 'mini', x: 10, y: 10 });

    expect(res).toEqual({ ok: true, type: 'build', id: 'b1' });
    expect(p.cash).toBe(START_CASH - 250);
    expect(p.totalSpent).toBe(250);
    expect(p.nextBuildingId).toBe(2);
    expect(p.stats.builds).toBe(1);
    expect(p.buildings.b1).toEqual({
      id: 'b1',
      type: 'mini',
      x: 10,
      y: 10,
      level: 0,
      targetLevel: 1,
      status: 'building',
      timer: 6,
      timerTotal: 6,
      invested: 250,
    });
    expect(getNode(p, 'b1')).not.toBeNull();
  });

  it('присваивает зданиям последовательные id b1, b2, b3 и списывает суммарную стоимость', () => {
    const state = makeSolo();
    const p = state.players.p1;

    expect(buildAt(state, 'p1', 'mini', 10, 10)).toBe('b1');
    expect(buildAt(state, 'p1', 'battery', 11, 10)).toBe('b2');
    expect(buildAt(state, 'p1', 'transformer', 12, 10)).toBe('b3');

    expect(p.cash).toBe(START_CASH - 250 - 400 - 600);
    expect(p.totalSpent).toBe(1250);
    expect(p.nextBuildingId).toBe(4);
    expect(p.stats.builds).toBe(3);
    expect(Object.keys(p.buildings)).toEqual(['b1', 'b2', 'b3']);
    expect(p.buildings.b2).toMatchObject({ type: 'battery', timer: 3, timerTotal: 3, invested: 400 });
    expect(p.buildings.b3).toMatchObject({ type: 'transformer', timer: 4, timerTotal: 4, invested: 600 });
  });

  it('отклоняет неизвестный тип здания', () => {
    const state = makeSolo();
    const res = applyAction(state, 'p1', { type: 'build', building: 'windmill', x: 10, y: 10 });
    errorShape(res);
    expect(res.code).toBe('UNKNOWN_BUILDING');
    expect(state.players.p1.buildings).toEqual({});
    expect(state.players.p1.cash).toBe(START_CASH);
  });

  it('успешно строит все типы зданий (свои эпоха, цена, время и лимит портов)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 4;
    p.cash = 1_000_000;

    const spots = {
      mini: [10, 10],
      battery: [11, 10],
      transformer: [12, 10],
      steam: [13, 10],
      hydro: [8, 10], // вода
      nuclear: [14, 10],
      plasma: [15, 10],
    };
    const categoryPorts = { generator: 4, storage: 2, grid: 16 };
    const expectedIds = {};
    let totalCost = 0;

    for (const type of Object.keys(BUILDINGS)) {
      const [x, y] = spots[type];
      const def = BUILDINGS[type];
      const res = applyAction(state, 'p1', { type: 'build', building: type, x, y });
      expect(res.ok, `build ${type}: ${res.error ?? ''}`).toBe(true);
      expectedIds[type] = res.id;
      totalCost += def.buildCost;

      expect(p.buildings[res.id]).toEqual({
        id: res.id,
        type,
        x,
        y,
        level: 0,
        targetLevel: 1,
        status: 'building',
        timer: def.buildTime,
        timerTotal: def.buildTime,
        invested: def.buildCost,
      });
      const node = getNode(p, res.id);
      expect(node.def).toBe(def);
      expect(node.tile).toEqual({ x, y });
      expect(node.portsTotal).toBe(categoryPorts[def.category]);
      expect(node.portsUsed).toBe(0);
    }

    expect(Object.keys(BUILDINGS)).toEqual(['mini', 'battery', 'transformer', 'steam', 'hydro', 'nuclear', 'plasma']);
    expect(Object.values(expectedIds)).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']);
    expect(Object.keys(p.buildings)).toHaveLength(7);
    expect(p.cash).toBe(1_000_000 - totalCost);
    expect(p.totalSpent).toBe(totalCost);
    expect(p.stats.builds).toBe(7);
    expect(p.nextBuildingId).toBe(8);

    // Большой тик достраивает все здания
    tickGame(state, 200);
    for (const id of Object.values(expectedIds)) {
      expect(p.buildings[id]).toMatchObject({ level: 1, status: 'ready', timer: 0 });
    }
  });

  it('требует researched-эпоху для здания', () => {
    const state = makeSolo();
    const p = state.players.p1;

    const steam = applyAction(state, 'p1', { type: 'build', building: 'steam', x: 10, y: 10 });
    errorShape(steam);
    expect(steam.code).toBe('ERA_LOCKED');
    expect(steam.error).toContain('Паровая');
    expect(p.buildings).toEqual({});
    expect(p.cash).toBe(START_CASH);

    const hydro = applyAction(state, 'p1', { type: 'build', building: 'hydro', x: 8, y: 10 });
    expect(hydro.code).toBe('ERA_LOCKED');

    // на границе эпох: era=1 открывает steam (era 1), но не hydro (era 2)
    p.era = 1;
    expect(applyAction(state, 'p1', { type: 'build', building: 'steam', x: 10, y: 10 }).ok).toBe(true);
    p.cash = 500_000;
    expect(applyAction(state, 'p1', { type: 'build', building: 'hydro', x: 8, y: 10 }).code).toBe('ERA_LOCKED');
    expect(applyAction(state, 'p1', { type: 'build', building: 'nuclear', x: 12, y: 10 }).code).toBe('ERA_LOCKED');
    expect(applyAction(state, 'p1', { type: 'build', building: 'plasma', x: 13, y: 10 }).code).toBe('ERA_LOCKED');
  });

  it('отклоняет координаты за пределами карты и нецелые значения', () => {
    const bad = [
      [-1, 0],
      [0, -1],
      [COLS, 0],
      [0, ROWS],
      [COLS, ROWS],
      [1.5, 2],
      [2, 2.5],
      ['3', 3],
      [NaN, 3],
      [undefined, 3],
    ];
    for (const [x, y] of bad) {
      const state = makeSolo();
      const res = applyAction(state, 'p1', { type: 'build', building: 'mini', x, y });
      errorShape(res);
      expect(res.code, `x=${x}, y=${y}`).toBe('OUT_OF_BOUNDS');
      expect(state.players.p1.buildings).toEqual({});
    }
  });

  it('запрещает строить на клетках городов (включая ещё не купленные)', () => {
    const state = makeSolo();
    const p = state.players.p1;

    for (const city of CITIES) {
      const res = applyAction(state, 'p1', { type: 'build', building: 'mini', x: city.x, y: city.y });
      errorShape(res);
      expect(res.code, city.id).toBe('CITY_TILE');
    }
    expect(p.buildings).toEqual({});
    expect(p.cash).toBe(START_CASH);
  });

  it('запрещает строить на занятой клетке', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'build', building: 'battery', x: 10, y: 10 });
    errorShape(res);
    expect(res.code).toBe('TILE_OCCUPIED');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('проверяет рельеф: гидростанция только на воде, остальные — только на суше', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 2;
    p.cash = 100_000;

    // аккумулятор на воде
    const onWater = applyAction(state, 'p1', { type: 'build', building: 'battery', x: 8, y: 10 });
    errorShape(onWater);
    expect(onWater.code).toBe('INVALID_TERRAIN');
    expect(isWaterTile(8, 10)).toBe(true);

    // мини-станция на воде
    const miniOnWater = applyAction(state, 'p1', { type: 'build', building: 'mini', x: 5, y: 0 });
    expect(miniOnWater.code).toBe('INVALID_TERRAIN');

    // гидростанция на суше
    const hydroOnLand = applyAction(state, 'p1', { type: 'build', building: 'hydro', x: 10, y: 10 });
    errorShape(hydroOnLand);
    expect(hydroOnLand.code).toBe('INVALID_TERRAIN');
    expect(isWaterTile(10, 10)).toBe(false);

    // гидростанция на воде — успех
    const before = p.cash;
    const res = applyAction(state, 'p1', { type: 'build', building: 'hydro', x: 8, y: 10 });
    expect(res).toEqual({ ok: true, type: 'build', id: 'b1' });
    expect(p.cash).toBe(before - BUILDINGS.hydro.buildCost);
    expect(p.totalSpent).toBe(BUILDINGS.hydro.buildCost);
    expect(p.buildings.b1).toMatchObject({
      type: 'hydro',
      x: 8,
      y: 10,
      status: 'building',
      timer: BUILDINGS.hydro.buildTime,
      timerTotal: BUILDINGS.hydro.buildTime,
      invested: BUILDINGS.hydro.buildCost,
    });

    // вторая гидростанция на той же воде — уже занято
    expect(applyAction(state, 'p1', { type: 'build', building: 'hydro', x: 8, y: 10 }).code).toBe('TILE_OCCUPIED');
  });

  it('требует достаточно денег и ничего не меняет при нехватке', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 249;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'build', building: 'mini', x: 10, y: 10 });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$250');
    expect(JSON.stringify(state)).toBe(before);
   state.players.p1.cash = 250;

    const ok = applyAction(state, 'p1', { type: 'build', building: 'mini', x: 10, y: 10 });
    expect(ok.ok).toBe(true);
    expect(p.cash).toBe(0);
  });
});

/* ────────────────────────────── Действие wire ────────────────────────────── */

describe('Действие wire', () => {
  it('создаёт кабель: длина, стоимость, поля и занятые порты', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);

    const res = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' });

    expect(res).toEqual({ ok: true, type: 'wire', id: 'w1' });
    expect(p.cash).toBe(START_CASH - 250 - WIRE_BUILD_COST_PER_TILE);
    expect(p.totalSpent).toBe(250 + 16);
    expect(p.stats.wiresBuilt).toBe(1);
    expect(p.nextWireId).toBe(2);
    expect(p.wires.w1).toEqual({
      id: 'w1',
      a: 'b1',
      b: 'exit:novgorod',
      level: 1,
      length: 1,
      status: 'ready',
      targetLevel: 1,
      timer: 0,
      timerTotal: 0,
      invested: 16,
    });
    expect(getNode(p, 'b1').portsUsed).toBe(1);
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(1);
  });

  it('разрешает кабель максимальной длины 16 и считает стоимость по манхэттену', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 12, 5); // |25-12| + |8-5| = 16

    const res = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' });
    expect(res).toEqual({ ok: true, type: 'wire', id: 'w1' });
    expect(p.wires.w1.length).toBe(WIRE_MAX_LENGTH);
    expect(p.wires.w1.length).toBe(16);
    expect(p.wires.w1.invested).toBe(16 * WIRE_BUILD_COST_PER_TILE);
    expect(p.totalSpent).toBe(250 + 256);
    expect(p.cash).toBe(START_CASH - 250 - 256);
  });

  it('отклоняет кабель длиннее 16 клеток', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10); // 15 + 2 = 17
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' });
    errorShape(res);
    expect(res.code).toBe('WIRE_TOO_LONG');
    expect(p.wires).toEqual({});
    expect(p.nextWireId).toBe(1);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('отклоняет несуществующие узлы, включая некупленный город', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);

    const missing = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'b999' });
    errorShape(missing);
    expect(missing.code).toBe('NODE_NOT_FOUND');

    const missingA = applyAction(state, 'p1', { type: 'wire', a: 'b999', b: 'b1' });
    expect(missingA.code).toBe('NODE_NOT_FOUND');

    const lockedCity = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:svetlogorsk' });
    errorShape(lockedCity);
    expect(lockedCity.code).toBe('NODE_NOT_FOUND');

    const wireToWire = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'w1' });
    expect(wireToWire.code).toBe('NODE_NOT_FOUND');
    expect(p.wires).toEqual({});
  });

  it('отклоняет соединение узла с самим собой', () => {
    const state = makeSolo();
    buildAt(state, 'p1', 'mini', 24, 8);

    const res = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'b1' });
    errorShape(res);
    expect(res.code).toBe('SAME_NODE');
    expect(state.players.p1.wires).toEqual({});
  });

  it('отклоняет дубликат пары в любом порядке', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    const before = JSON.stringify(state);

    const same = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' });
    errorShape(same);
    expect(same.code).toBe('WIRE_EXISTS');
    expect(JSON.stringify(state)).toBe(before);

    const reversed = applyAction(state, 'p1', { type: 'wire', a: 'exit:novgorod', b: 'b1' });
    errorShape(reversed);
    expect(reversed.code).toBe('WIRE_EXISTS');
    expect(JSON.stringify(state)).toBe(before);

    expect(p.wires.w1).toBeDefined();
    expect(p.nextWireId).toBe(2);
  });

  it('отклоняет кабель при отсутствии свободных портов и освобождает порт после сноса', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 10_000;
    buildAt(state, 'p1', 'transformer', 10, 10); // b1, 16 портов
    buildAt(state, 'p1', 'battery', 11, 10); // b2, 2 порта
    buildAt(state, 'p1', 'mini', 12, 10); // b3
    buildAt(state, 'p1', 'mini', 13, 10); // b4

    wireAt(state, 'p1', 'b2', 'b1'); // w1 — занимает 1-й порт батареи
    wireAt(state, 'p1', 'b2', 'b3'); // w2 — занимает 2-й порт батареи
    expect(getNode(p, 'b2').portsUsed).toBe(2);
    expect(getNode(p, 'b2').portsTotal).toBe(2);

    const before = JSON.stringify(state);
    const blocked = applyAction(state, 'p1', { type: 'wire', a: 'b2', b: 'b4' });
    errorShape(blocked);
    expect(blocked.code).toBe('NO_FREE_PORTS');
    expect(blocked.error).toContain('Аккумулятор');
    expect(JSON.stringify(state)).toBe(before);

    // Проверка занятости портов на втором конце (батарея как b)
    const blockedReversed = applyAction(state, 'p1', { type: 'wire', a: 'b4', b: 'b2' });
    expect(blockedReversed.code).toBe('NO_FREE_PORTS');

    // Сносим w1 — порт освобождается
    const demolish = applyAction(state, 'p1', { type: 'demolish', id: 'w1' });
    expect(demolish.ok).toBe(true);
    expect(getNode(p, 'b2').portsUsed).toBe(1);

    const allowed = applyAction(state, 'p1', { type: 'wire', a: 'b2', b: 'b4' });
    expect(allowed).toEqual({ ok: true, type: 'wire', id: 'w3' });
    expect(p.wires.w3.length).toBe(2); // (11,10) -> (13,10)
    expect(getNode(p, 'b2').portsUsed).toBe(2);
  });

  it('учитывает лимит портов выхода в город (8)', () => {
    const state = makeSolo();
    const p = state.players.p1;

    // 8 мини-станций вокруг Новгорода (25,8) — все клетки суши и не города
    const spots = [
      [24, 8],
      [26, 8],
      [25, 7],
      [25, 9],
      [24, 7],
      [24, 9],
      [26, 7],
      [26, 9],
    ];
    for (const [x, y] of spots) buildAt(state, 'p1', 'mini', x, y);
    for (let i = 1; i <= 8; i += 1) wireAt(state, 'p1', `b${i}`, 'exit:novgorod');

    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(8);
    expect(getNode(p, 'exit:novgorod').portsTotal).toBe(8);
    expect(p.cash).toBeGreaterThan(0);

    // Девятый узел в пределах допустимой длины кабеля, но портов у выхода нет
    buildAt(state, 'p1', 'mini', 23, 8); // b9
    const before = JSON.stringify(state);
    const noPorts = applyAction(state, 'p1', { type: 'wire', a: 'b9', b: 'exit:novgorod' });
    errorShape(noPorts);
    expect(noPorts.code).toBe('NO_FREE_PORTS');
    expect(noPorts.error).toContain('Новгород');
    expect(JSON.stringify(state)).toBe(before);

    // Освобождаем порт сносом одного из кабелей
    expect(applyAction(state, 'p1', { type: 'demolish', id: 'w8' }).ok).toBe(true);
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(7);
    const ok = applyAction(state, 'p1', { type: 'wire', a: 'b9', b: 'exit:novgorod' });
    expect(ok).toEqual({ ok: true, type: 'wire', id: 'w9' });
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(8);
  });

  it('требует деньги за кабель и ничего не меняет при нехватке', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    p.cash = 15;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$16');
    expect(JSON.stringify(state)).toBe(before);

    p.cash = 16;
    expect(applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' }).ok).toBe(true);
    expect(p.cash).toBe(0);
  });
});

/* ────────────────────────────── Таймеры постройки и улучшения зданий ────────────────────────────── */

describe('Таймеры и улучшение зданий', () => {
  it('стройка идёт по тикам и завершается ровно при нуле таймера', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);

    tickGame(state, 2);
    expect(p.buildings.b1).toMatchObject({ status: 'building', level: 0, targetLevel: 1, timer: 4, timerTotal: 6 });
    tickGame(state, 2);
    expect(p.buildings.b1.timer).toBe(2);
    tickGame(state, 1.5);
    expect(p.buildings.b1).toMatchObject({ status: 'building', level: 0, timer: 0.5 });
    expect(p.incomePerSec).toBe(0);
    tickGame(state, 0.5);
    expect(p.buildings.b1).toMatchObject({ status: 'ready', level: 1, targetLevel: 1, timer: 0, timerTotal: 6, invested: 250 });
    expect(state.elapsed).toBe(6);
    expect(p.cash).toBe(START_CASH - 250);
    expect(p.stats).toEqual({
      builds: 1,
      upgrades: 0,
      wiresBuilt: 0,
      wireUpgrades: 0,
      cityUpgrades: 0,
      citiesBought: 0,
      demolitions: 0,
      research: 0,
    });
  });

  it('недостроенный генератор не производит энергию до завершения стройки', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');

    tickGame(state, 5.9);
    expect(p.buildings.b1).toMatchObject({ status: 'building', level: 0 });
    expect(p.buildings.b1.timer).toBeCloseTo(0.1, 9);
    expect(p.incomePerSec).toBe(0);
    expect(p.deliveredKw).toBe(0);
    expect(p.totalEarned).toBe(0);
    expect(p.cash).toBe(START_CASH - 250 - 16);

    tickGame(state, 0.1);
    expect(p.buildings.b1).toMatchObject({ status: 'ready', level: 1, timer: 0 });
    expect(p.incomePerSec).toBeCloseTo(1.2, 9);
    expect(p.deliveredKw).toBeCloseTo(10, 9);
    expect(p.totalEarned).toBeCloseTo(0.12, 9);
    expect(p.cash).toBeCloseTo(START_CASH - 250 - 16 + 0.12, 9);
  });

  it('большой dt завершает стройку, не уводя таймер в минус', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);

    tickGame(state, 1000);

    expect(p.buildings.b1).toMatchObject({ status: 'ready', level: 1, timer: 0 });
    expect(p.buildings.b1.timer).toBeGreaterThanOrEqual(0);

    // дальнейшие тики не поднимают уровень выше targetLevel
    tickGame(state, 1000);
    expect(p.buildings.b1).toMatchObject({ status: 'ready', level: 1, timer: 0 });
  });

  it('улучшение мини-станции: цена, таймер, BUSY и сохранение текущего уровня', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    tickGame(state, 6);
    const cashBefore = p.cash;
    const spentBefore = p.totalSpent;

    expect(getUpgradeQuote(p, 'b1')).toEqual({ ok: true, cost: 200, time: 5, currentLevel: 1, targetLevel: 2 });

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'b1', cost: 200, timer: 5 });
    expect(p.cash).toBe(cashBefore - 200);
    expect(p.totalSpent).toBe(spentBefore + 200);
    expect(p.stats.upgrades).toBe(1);
    expect(p.buildings.b1).toEqual({
      id: 'b1',
      type: 'mini',
      x: 10,
      y: 10,
      level: 1,
      targetLevel: 2,
      status: 'upgrading',
      timer: 5,
      timerTotal: 5,
      invested: 450,
    });

    // повторное улучшение во время апгрейда → BUSY, без мутаций
    expect(getUpgradeQuote(p, 'b1')).toMatchObject({
      ok: false,
      reason: 'BUSY',
      cost: null,
      time: null,
      currentLevel: 1,
      targetLevel: 2,
    });
    const beforeBusy = JSON.stringify(state);
    const busy = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    errorShape(busy);
    expect(busy.code).toBe('BUSY');
    expect(JSON.stringify(state)).toBe(beforeBusy);

    // во время улучшения сохраняется текущий уровень
    tickGame(state, 2);
    expect(p.buildings.b1).toMatchObject({ level: 1, targetLevel: 2, status: 'upgrading', timer: 3 });
    expect(p.incomePerSec).toBe(0);

    tickGame(state, 3);
    expect(p.buildings.b1).toMatchObject({
      level: 2,
      targetLevel: 2,
      status: 'ready',
      timer: 0,
      timerTotal: 5,
      invested: 450,
    });
    expect(state.feed.filter((f) => f.kind === 'max')).toHaveLength(0);
  });

  it('нельзя улучшать здание во время стройки', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);

    expect(getUpgradeQuote(p, 'b1')).toMatchObject({
      ok: false,
      reason: 'BUSY',
      cost: null,
      time: null,
      currentLevel: 0,
      targetLevel: 1,
    });
    const before = JSON.stringify(state);
    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    errorShape(res);
    expect(res.code).toBe('BUSY');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('аккумулятор и трансформатор не улучшаются (NOT_UPGRADABLE)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'battery', 10, 10); // b1
    buildAt(state, 'p1', 'transformer', 11, 10); // b2
    tickGame(state, 4); // батарея (3 c) и трансформатор (4 c) готовы

    for (const id of ['b1', 'b2']) {
      const quote = getUpgradeQuote(p, id);
      expect(quote).toMatchObject({ ok: false, reason: 'NOT_UPGRADABLE', cost: null, time: null });
      const before = JSON.stringify(state);
      const res = applyAction(state, 'p1', { type: 'upgrade', id });
      errorShape(res);
      expect(res.code).toBe('NOT_UPGRADABLE');
      expect(JSON.stringify(state)).toBe(before);
    }
  });

  it('требует деньги за улучшение здания', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    tickGame(state, 6);
    p.cash = 199;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$200');
    expect(JSON.stringify(state)).toBe(before);

    p.cash = 200;
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'b1' }).ok).toBe(true);
    expect(p.cash).toBe(0);
  });

  it('достижение V уровня генератора: feed kind=max ровно один раз, затем MAX_LEVEL', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    tickGame(state, 6);
    p.buildings.b1.level = 4;
    p.cash = 5000;

    expect(getUpgradeQuote(p, 'b1')).toEqual({
      ok: true,
      cost: getBuildingUpgradeCost('mini', 4),
      time: getBuildingUpgradeTime('mini', 4),
      currentLevel: 4,
      targetLevel: 5,
    });
    expect(getUpgradeQuote(p, 'b1')).toEqual({ ok: true, cost: 1000, time: 14, currentLevel: 4, targetLevel: 5 });

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'b1', cost: 1000, timer: 14 });
    expect(p.buildings.b1).toMatchObject({ level: 4, targetLevel: 5, status: 'upgrading', timer: 14, timerTotal: 14, invested: 1250 });
    expect(p.cash).toBe(4000);

    tickGame(state, 10);
    expect(p.buildings.b1).toMatchObject({ level: 4, targetLevel: 5, status: 'upgrading', timer: 4 });
    expect(state.feed.filter((f) => f.kind === 'max')).toHaveLength(0);

    tickGame(state, 4);
    expect(p.buildings.b1).toMatchObject({ level: 5, status: 'ready', timer: 0, targetLevel: 5 });
    const maxFeed = state.feed.filter((f) => f.kind === 'max');
    expect(maxFeed).toHaveLength(1);
    expect(maxFeed[0]).toMatchObject({ playerId: 'p1', kind: 'max', t: 20 });
    expect(maxFeed[0].text).toContain('Мини-станция');
    expect(maxFeed[0].text).toContain('V');

    // повторные тики не добавляют запись
    tickGame(state, 10);
    tickGame(state, 10);
    expect(state.feed.filter((f) => f.kind === 'max')).toHaveLength(1);
    expect(p.buildings.b1.level).toBe(5);

    // максимальный уровень
    expect(getUpgradeQuote(p, 'b1')).toMatchObject({
      ok: false,
      reason: 'MAX_LEVEL',
      cost: null,
      time: null,
      currentLevel: 5,
    });
    const before = JSON.stringify(state);
    const maxed = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
    errorShape(maxed);
    expect(maxed.code).toBe('MAX_LEVEL');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('все четыре улучшения мини-станции проходят последовательно (цены и времена из конфига)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    tickGame(state, 6);

    for (let level = 1; level < MAX_LEVEL; level += 1) {
      const cost = getBuildingUpgradeCost('mini', level);
      const time = getBuildingUpgradeTime('mini', level);
      const cashBefore = p.cash;
      const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b1' });
      expect(res).toEqual({ ok: true, type: 'upgrade', id: 'b1', cost, timer: time });
      expect(p.cash).toBe(cashBefore - cost);
      expect(p.buildings.b1).toMatchObject({ level, targetLevel: level + 1, status: 'upgrading', timer: time, timerTotal: time });
      // дробим таймер на две части, чтобы проверить сохранение уровня
      tickGame(state, time / 2);
      expect(p.buildings.b1.level).toBe(level);
      expect(p.buildings.b1.status).toBe('upgrading');
      tickGame(state, time - time / 2);
      expect(p.buildings.b1).toMatchObject({ level: level + 1, status: 'ready', timer: 0 });
    }

    expect(p.buildings.b1.level).toBe(5);
    expect(p.stats.upgrades).toBe(4);
    expect(p.cash).toBe(START_CASH - 250 - 200 - 350 - 600 - 1000);
    expect(p.totalSpent).toBe(250 + 200 + 350 + 600 + 1000);
    expect(p.buildings.b1.invested).toBe(250 + 200 + 350 + 600 + 1000);
    expect(state.feed.filter((f) => f.kind === 'max')).toHaveLength(1);
  });

  it('улучшение несуществующего объекта → NOT_FOUND; getUpgradeQuote(null) → null', () => {
    const state = makeSolo();
    const p = state.players.p1;

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'b777' });
    errorShape(res);
    expect(res.code).toBe('NOT_FOUND');

    expect(getUpgradeQuote(p, 'b777')).toEqual({ ok: false, reason: 'NOT_FOUND', cost: null, time: null });
    expect(getUpgradeQuote(p, 'w777')).toEqual({ ok: false, reason: 'NOT_FOUND', cost: null, time: null });
    expect(getUpgradeQuote(p, 'exit:svetlogorsk')).toEqual({ ok: false, reason: 'NOT_FOUND', cost: null, time: null });
    expect(getUpgradeQuote(p, 'exit:atlantis')).toEqual({ ok: false, reason: 'NOT_FOUND', cost: null, time: null });
    expect(getUpgradeQuote(p, null)).toBeNull();
    expect(getUpgradeQuote(p, undefined)).toBeNull();
    expect(getUpgradeQuote(p, '')).toBeNull();
    expect(getUpgradeQuote(null, 'b1')).toBeNull();
  });
});

/* ────────────────────────────── Улучшение кабелей ────────────────────────────── */

describe('Улучшение кабелей', () => {
  it('улучшает кабель: цена зависит от длины, таймер, BUSY и сохранение уровня', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    const cashBefore = p.cash;

    expect(getUpgradeQuote(p, 'w1')).toEqual({
      ok: true,
      cost: getWireUpgradeCost(1, 1),
      time: getWireUpgradeTime(1),
      currentLevel: 1,
      targetLevel: 2,
    });
    expect(getUpgradeQuote(p, 'w1')).toEqual({ ok: true, cost: 12, time: 4, currentLevel: 1, targetLevel: 2 });

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'w1', cost: 12, timer: 4 });
    expect(p.cash).toBe(cashBefore - 12);
    expect(p.totalSpent).toBe(250 + 16 + 12);
    expect(p.stats.wireUpgrades).toBe(1);
    expect(p.wires.w1).toEqual({
      id: 'w1',
      a: 'b1',
      b: 'exit:novgorod',
      level: 1,
      length: 1,
      status: 'upgrading',
      targetLevel: 2,
      timer: 4,
      timerTotal: 4,
      invested: 28,
    });

    expect(getUpgradeQuote(p, 'w1')).toMatchObject({
      ok: false,
      reason: 'BUSY',
      cost: null,
      time: null,
      currentLevel: 1,
      targetLevel: 2,
    });
    const before = JSON.stringify(state);
    const busy = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    errorShape(busy);
    expect(busy.code).toBe('BUSY');
    expect(JSON.stringify(state)).toBe(before);

    tickGame(state, 1);
    expect(p.wires.w1).toMatchObject({ level: 1, targetLevel: 2, status: 'upgrading', timer: 3 });
    tickGame(state, 3);
    expect(p.wires.w1).toMatchObject({ level: 2, targetLevel: 2, status: 'ready', timer: 0, timerTotal: 4, invested: 28 });
  });

  it('стоимость улучшения длинного кабеля = цена за клетку × длина', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 12, 5);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    expect(p.wires.w1.length).toBe(16);

    expect(getUpgradeQuote(p, 'w1')).toEqual({
      ok: true,
      cost: getWireUpgradeCost(1, 16),
      time: getWireUpgradeTime(1),
      currentLevel: 1,
      targetLevel: 2,
    });
    expect(getUpgradeQuote(p, 'w1').cost).toBe(12 * 16);

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'w1', cost: 192, timer: 4 });
    expect(p.wires.w1.invested).toBe(256 + 192);
    expect(p.cash).toBe(START_CASH - 250 - 256 - 192);
  });

  it('кабель доходит до 7 уровня и дальше не улучшается (MAX_LEVEL)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    p.wires.w1.level = 6;
    p.cash = 5000;

    expect(getUpgradeQuote(p, 'w1')).toEqual({
      ok: true,
      cost: getWireUpgradeCost(6, 1),
      time: getWireUpgradeTime(6),
      currentLevel: 6,
      targetLevel: 7,
    });
    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'w1', cost: 340, timer: 24 });
    expect(p.wires.w1).toMatchObject({ level: 6, targetLevel: 7, status: 'upgrading', timer: 24, timerTotal: 24 });
    tickGame(state, 24);
    expect(p.wires.w1).toMatchObject({ level: MAX_WIRE_LEVEL, status: 'ready', timer: 0 });
    expect(MAX_WIRE_LEVEL).toBe(7);

    const before = JSON.stringify(state);
    const maxed = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    errorShape(maxed);
    expect(maxed.code).toBe('MAX_LEVEL');
    expect(getUpgradeQuote(p, 'w1')).toMatchObject({
      ok: false,
      reason: 'MAX_LEVEL',
      cost: null,
      time: null,
      currentLevel: 7,
    });
    expect(JSON.stringify(state)).toBe(before);
  });

  it('требует деньги за улучшение кабеля', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    p.cash = 11;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'w1' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$12');
    expect(JSON.stringify(state)).toBe(before);
  });
});

/* ────────────────────────────── Улучшение городов ────────────────────────────── */

describe('Улучшение городов', () => {
  it('улучшает Новгород: цена, таймер, upgrading-объект, BUSY и завершение', () => {
    const state = makeSolo();
    const p = state.players.p1;

    expect(getUpgradeQuote(p, 'exit:novgorod')).toEqual({ ok: true, cost: 800, time: 6, currentLevel: 1, targetLevel: 2 });

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:novgorod' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'exit:novgorod', cost: 800, timer: 6 });
    expect(p.cash).toBe(START_CASH - 800);
    expect(p.totalSpent).toBe(800);
    expect(p.stats.cityUpgrades).toBe(1);
    expect(p.cities.novgorod).toEqual({
      unlocked: true,
      level: 1,
      upgrading: { toLevel: 2, timer: 6, timerTotal: 6, cost: 800 },
      invested: 800,
    });

    expect(getUpgradeQuote(p, 'exit:novgorod')).toMatchObject({
      ok: false,
      reason: 'BUSY',
      cost: null,
      time: null,
      currentLevel: 1,
      targetLevel: 2,
    });
    const before = JSON.stringify(state);
    const busy = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:novgorod' });
    errorShape(busy);
    expect(busy.code).toBe('BUSY');
    expect(JSON.stringify(state)).toBe(before);

    tickGame(state, 4);
    expect(p.cities.novgorod.level).toBe(1);
    expect(p.cities.novgorod.upgrading).toEqual({ toLevel: 2, timer: 2, timerTotal: 6, cost: 800 });
    expect(p.exitCapacityKw).toBe(250);

    tickGame(state, 2);
    expect(p.cities.novgorod).toEqual({ unlocked: true, level: 2, upgrading: null, invested: 800 });
    expect(p.exitCapacityKw).toBe(650);
    expect(getUpgradeQuote(p, 'exit:novgorod')).toEqual({ ok: true, cost: 2500, time: 11, currentLevel: 2, targetLevel: 3 });
  });

  it('город доходит до V уровня и дальше не улучшается (MAX_LEVEL)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 100_000;
    p.cities.novgorod.level = 4;
    p.cities.novgorod.invested = 0;

    const cost = getCityUpgradeCost('novgorod', 4);
    const time = getCityUpgradeTime('novgorod', 4);
    expect(cost).toBe(20_000);
    expect(time).toBe(28);
    expect(getUpgradeQuote(p, 'exit:novgorod')).toEqual({ ok: true, cost, time, currentLevel: 4, targetLevel: 5 });

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:novgorod' });
    expect(res).toEqual({ ok: true, type: 'upgrade', id: 'exit:novgorod', cost, timer: time });
    expect(p.cash).toBe(80_000);
    expect(p.cities.novgorod.upgrading).toEqual({ toLevel: 5, timer: 28, timerTotal: 28, cost: 20_000 });

    tickGame(state, 28);
    expect(p.cities.novgorod).toEqual({ unlocked: true, level: 5, upgrading: null, invested: 20_000 });
    expect(p.cities.novgorod.level).toBe(getCityMaxLevel('novgorod'));
    expect(p.exitCapacityKw).toBe(10_000);

    const before = JSON.stringify(state);
    expect(getUpgradeQuote(p, 'exit:novgorod')).toMatchObject({
      ok: false,
      reason: 'MAX_LEVEL',
      cost: null,
      time: null,
      currentLevel: 5,
    });
    const maxed = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:novgorod' });
    errorShape(maxed);
    expect(maxed.code).toBe('MAX_LEVEL');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('нельзя улучшить некупленный город', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 3;
    p.cash = 500_000;

    expect(getUpgradeQuote(p, 'exit:svetlogorsk')).toEqual({ ok: false, reason: 'NOT_FOUND', cost: null, time: null });
    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:svetlogorsk' });
    errorShape(res);
    expect(res.code).toBe('NOT_FOUND');
    expect(p.stats.cityUpgrades).toBe(0);
    expect(p.cities.svetlogorsk).toEqual({ unlocked: false, level: 0, upgrading: null, invested: 0 });
  });

  it('требует деньги за улучшение города', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 799;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'upgrade', id: 'exit:novgorod' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$800');
    expect(JSON.stringify(state)).toBe(before);
  });
});

/* ────────────────────────────── Снос ────────────────────────────── */

describe('Действие demolish и getDemolishQuote', () => {
  it('снос улучшенного здания удаляет инцидентные кабели и возвращает 50% всех вложений', () => {
    const state = makeSolo();
    const p = state.players.p1;

    buildAt(state, 'p1', 'mini', 10, 10); // b1: 250
    tickGame(state, 6);
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'b1' }).ok).toBe(true); // +200
    tickGame(state, 5);
    expect(p.buildings.b1).toMatchObject({ level: 2, status: 'ready', invested: 450 });

    buildAt(state, 'p1', 'battery', 11, 10); // b2: 400
    wireAt(state, 'p1', 'b1', 'b2'); // w1: 16
    wireAt(state, 'p1', 'b2', 'exit:novgorod'); // w2: длина 16 → 256

    expect(p.wires.w1.length).toBe(1);
    expect(p.wires.w2.length).toBe(16);
    expect(p.wires.w1.invested).toBe(16);
    expect(p.wires.w2.invested).toBe(256);

    const expectedRefund = Math.round(450 * REFUND_RATE) + Math.round(16 * REFUND_RATE);
    expect(expectedRefund).toBe(233);
    expect(getDemolishQuote(p, 'b1')).toEqual({ ok: true, refund: expectedRefund, removedWires: ['w1'] });

    const cashBefore = p.cash;
    const spentBefore = p.totalSpent;
    const res = applyAction(state, 'p1', { type: 'demolish', id: 'b1' });

    expect(res).toEqual({ ok: true, type: 'demolish', id: 'b1', refund: 233, removedWires: ['w1'] });
    expect(p.cash).toBe(cashBefore + 233);
    expect(p.totalSpent).toBe(spentBefore);
    expect(p.stats.demolitions).toBe(1);
    expect(p.buildings.b1).toBeUndefined();
    expect(p.wires.w1).toBeUndefined();
    expect(Object.keys(p.wires)).toEqual(['w2']);
    expect(p.buildings.b2).toBeDefined();
    expect(getNode(p, 'b2').portsUsed).toBe(1);
    expect(getNode(p, 'b1')).toBeNull();
    expect(p.nextBuildingId).toBe(3);
    expect(p.nextWireId).toBe(3);
  });

  it('снос здания с двумя кабелями возвращает 50% за здание и каждый кабель', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10); // b1: 250
    tickGame(state, 6);
    buildAt(state, 'p1', 'battery', 11, 10); // b2: 400
    buildAt(state, 'p1', 'battery', 10, 11); // b3: 400 (соседняя клетка суши)
    wireAt(state, 'p1', 'b1', 'b2'); // w1: 16
    wireAt(state, 'p1', 'b1', 'b3'); // w2: 16

    const quote = getDemolishQuote(p, 'b1');
    expect(quote).toEqual({ ok: true, refund: 125 + 8 + 8, removedWires: ['w1', 'w2'] });

    const cashBefore = p.cash;
    const res = applyAction(state, 'p1', { type: 'demolish', id: 'b1' });
    expect(res).toEqual({ ok: true, type: 'demolish', id: 'b1', refund: 141, removedWires: ['w1', 'w2'] });
    expect(p.cash).toBe(cashBefore + 141);
    expect(Object.keys(p.buildings)).toEqual(['b2', 'b3']);
    expect(p.wires).toEqual({});
    expect(p.stats.demolitions).toBe(1);
    expect(getNode(p, 'b2').portsUsed).toBe(0);
    expect(getNode(p, 'b3').portsUsed).toBe(0);
  });

  it('снос кабеля возвращает 50% его стоимости', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 12, 5);
    wireAt(state, 'p1', 'b1', 'exit:novgorod'); // w1: 256
    expect(p.wires.w1.invested).toBe(256);

    expect(getDemolishQuote(p, 'w1')).toEqual({ ok: true, refund: 128, removedWires: [] });

    const cashBefore = p.cash;
    const spentBefore = p.totalSpent;
    const res = applyAction(state, 'p1', { type: 'demolish', id: 'w1' });
    expect(res).toEqual({ ok: true, type: 'demolish', id: 'w1', refund: 128, removedWires: [] });
    expect(p.cash).toBe(cashBefore + 128);
    expect(p.totalSpent).toBe(spentBefore);
    expect(p.wires).toEqual({});
    expect(p.buildings.b1).toBeDefined();
    expect(p.stats.demolitions).toBe(1);
    expect(getNode(p, 'b1').portsUsed).toBe(0);
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(0);
  });

  it('снос во время стройки разрешён и возвращает 50% вложений', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);

    expect(getDemolishQuote(p, 'b1')).toEqual({ ok: true, refund: 125, removedWires: [] });
    const res = applyAction(state, 'p1', { type: 'demolish', id: 'b1' });

    expect(res).toEqual({ ok: true, type: 'demolish', id: 'b1', refund: 125, removedWires: [] });
    expect(p.cash).toBe(START_CASH - 250 + 125);
    expect(p.buildings).toEqual({});
    expect(p.stats.demolitions).toBe(1);
    expect(p.stats.builds).toBe(1);

    // недостроенное здание больше не «завершается»
    tickGame(state, 100);
    expect(p.buildings).toEqual({});
    expect(p.incomePerSec).toBe(0);
  });

  it('снос во время улучшения разрешён и возвращает 50% от вложений вместе с улучшением', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    tickGame(state, 6);
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'b1' }).ok).toBe(true);

    expect(getDemolishQuote(p, 'b1')).toEqual({ ok: true, refund: Math.round(450 * REFUND_RATE), removedWires: [] });
    const res = applyAction(state, 'p1', { type: 'demolish', id: 'b1' });
    expect(res).toEqual({ ok: true, type: 'demolish', id: 'b1', refund: 225, removedWires: [] });
    expect(p.cash).toBe(START_CASH - 250 - 200 + 225);
    expect(p.buildings).toEqual({});
    expect(state.feed.filter((f) => f.kind === 'max')).toHaveLength(0);
  });

  it('города сносить нельзя (CITY_CANNOT_DEMOLISH / reason CITY)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    const before = JSON.stringify(state);

    for (const city of CITIES) {
      const id = `exit:${city.id}`;
      expect(getDemolishQuote(p, id)).toEqual({ ok: false, reason: 'CITY' });
      const res = applyAction(state, 'p1', { type: 'demolish', id });
      errorShape(res);
      expect(res.code).toBe('CITY_CANNOT_DEMOLISH');
      expect(JSON.stringify(state)).toBe(before);
    }
    expect(p.stats.demolitions).toBe(0);
  });

  it('getDemolishQuote и demolish для неизвестного объекта → NOT_FOUND', () => {
    const state = makeSolo();
    const p = state.players.p1;
    const before = JSON.stringify(state);

    for (const id of ['b999', 'w999', 'exit:atlantis', '', null, undefined, 123]) {
      expect(getDemolishQuote(p, id)).toEqual({ ok: false, reason: 'NOT_FOUND' });
      if (typeof id === 'string') {
        const res = applyAction(state, 'p1', { type: 'demolish', id });
        errorShape(res);
        expect(res.code).toBe('NOT_FOUND');
      }
    }
    expect(JSON.stringify(state)).toBe(before);
  });
});

/* ────────────────────────────── Исследования ────────────────────────────── */

describe('Исследование эпох и getResearchStatus', () => {
  it('getResearchStatus для стартового игрока описывает условия паровой эпохи', () => {
    const p = createPlayerState(P1);
    const status = getResearchStatus(p);

    expect(status.nextEra).toBe(1);
    expect(status.nextEraDef).toBe(ERAS[1]);
    expect(status.maxed).toBe(false);
    expect(status.cost).toBe(ERAS[1].researchCost);
    expect(status.cost).toBe(3500);
    expect(status.canAfford).toBe(true);
    expect(status.requirementsMet).toBe(false);
    expect(status.canResearch).toBe(false);
    expect(status.requirements).toHaveLength(1);
    expect(status.requirements[0]).toEqual({
      type: 'mini',
      name: 'Мини-станция',
      needCount: 2,
      haveCount: 0,
      needMaxed: 1,
      haveMaxed: 0,
      countDone: false,
      maxedDone: false,
      done: false,
    });
  });

  it('research без выполнения условий → REQUIREMENTS_NOT_MET с перечислением нехватки', () => {
    const state = makeSolo();
    const p = state.players.p1;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(res.error).toContain('Мини-станция');
    expect(res.error).toContain('0 из 2');
    expect(res.error).toContain('0 из 1');
    expect(JSON.stringify(state)).toBe(before);
    expect(p.era).toBe(0);
    expect(p.researched).toEqual([true, false, false, false, false]);
    expect(p.stats.research).toBe(0);
    expect(state.feed).toEqual([]);
  });

  it('research: двух мини-станций без V уровня недостаточно (условие maxed)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    buildAt(state, 'p1', 'mini', 11, 10);
    tickGame(state, 6);
    // level 1 у обеих, но цель могла измениться из-за дохода? дохода нет
    p.cash = 7500;

    const status = getResearchStatus(p);
    expect(status.requirements[0]).toMatchObject({
      type: 'mini',
      haveCount: 2,
      haveMaxed: 0,
      needCount: 2,
      needMaxed: 1,
      countDone: true,
      maxedDone: false,
      done: false,
    });
    expect(status.requirementsMet).toBe(false);
    expect(status.canResearch).toBe(false);

    const before = JSON.stringify(state);
    const res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(res.error).toContain('V уровня');
    expect(res.error).toContain('0 из 1');
    expect(res.error).not.toContain('построено');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('research: одной прокачанной мини-станции недостаточно (условие count)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    plantBuilding(p, 'b1', 'mini', 5); // level 5, ready
    p.cash = 7500;

    const status = getResearchStatus(p);
    expect(status.requirements[0]).toMatchObject({
      haveCount: 1,
      haveMaxed: 1,
      needCount: 2,
      needMaxed: 1,
      countDone: false,
      maxedDone: true,
      done: false,
    });
    expect(status.requirementsMet).toBe(false);

    const res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(res.error).toContain('построено 1 из 2');
    expect(res.error).not.toContain('V уровня');
    expect(p.era).toBe(0);
  });

  it('research: здания в процессе стройки/улучшения считаются по текущему level', () => {
    const state = makeSolo();
    const p = state.players.p1;

    // Две мини-станции: одна «строится», но с level 5 (искусственно), вторая level 4 с targetLevel 5 (улучшается)
    plantBuilding(p, 'b1', 'mini', 5, 'building');
    plantBuilding(p, 'b2', 'mini', 4, 'upgrading');
    p.cash = 10_000;

    let status = getResearchStatus(p);
    expect(status.requirements[0]).toMatchObject({ haveCount: 2, haveMaxed: 1, countDone: true, maxedDone: true, done: true });
    expect(status.requirementsMet).toBe(true);
    expect(status.canResearch).toBe(true);

    // Если у второй targetLevel=5, но level=4 — она НЕ считается maxed
    p.buildings.b1.level = 4;
    p.buildings.b1.status = 'upgrading';
    p.buildings.b1.targetLevel = 5;
    status = getResearchStatus(p);
    expect(status.requirements[0]).toMatchObject({ haveCount: 2, haveMaxed: 0, maxedDone: false });
    expect(status.canResearch).toBe(false);
  });

  it('research: при нехватке денег → NOT_ENOUGH_CASH и никаких изменений', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    buildAt(state, 'p1', 'mini', 11, 10);
    p.buildings.b1.level = 5; // условия выполнены, но денег мало
    p.cash = 3499;

    const status = getResearchStatus(p);
    expect(status.requirementsMet).toBe(true);
    expect(status.canAfford).toBe(false);
    expect(status.cost).toBe(3500);
    expect(status.canResearch).toBe(false);

    const before = JSON.stringify(state);
    const res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$3 500');
    expect(JSON.stringify(state)).toBe(before);
    expect(p.era).toBe(0);
    expect(p.researched[1]).toBe(false);
    expect(p.stats.research).toBe(0);
    expect(state.feed).toEqual([]);
  });

  it('research: если не выполнены условия и не хватает денег — сначала сообщается об условиях', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 0;

    const res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(p.cash).toBe(0);
    expect(p.era).toBe(0);
  });

  it('research: успешное исследование списывает деньги, меняет эпоху, researched, stats и пишет feed', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    buildAt(state, 'p1', 'mini', 11, 10);
    p.buildings.b1.level = MAX_LEVEL;

    expect(getResearchStatus(p).canResearch).toBe(true);
    const res = applyAction(state, 'p1', { type: 'research' });

    expect(res).toEqual({ ok: true, type: 'research', era: 1, cost: 3500 });
    expect(p.era).toBe(1);
    expect(p.researched).toEqual([true, true, false, false, false]);
    expect(p.cash).toBe(START_CASH - 500 - 3500);
    expect(p.totalSpent).toBe(500 + 3500);
    expect(p.stats.research).toBe(1);
    expect(state.feed).toHaveLength(1);
    expect(state.feed[0]).toMatchObject({ playerId: 'p1', kind: 'research', t: state.elapsed });
    expect(state.feed[0].text).toContain('Алиса');
    expect(state.feed[0].text).toContain(ERAS[1].name);
    expect(state.feed[0].id).toBe('f1');
    expect(state.feedSeq).toBe(2);
  });

  it('research: последовательное открытие всех эпох, учёт требований каждой эпохи и максимум', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 500_000;

    // Эпоха 0 → 1: 2 мини, одна V уровня
    plantBuilding(p, 'b1', 'mini', 5);
    plantBuilding(p, 'b2', 'mini', 1);
    let res = applyAction(state, 'p1', { type: 'research' });
    expect(res).toEqual({ ok: true, type: 'research', era: 1, cost: ERAS[1].researchCost });
    expect(p.era).toBe(1);

    // Эпоха 1 → 2: 2 паровых, одна V уровня
    let status = getResearchStatus(p);
    expect(status.nextEra).toBe(2);
    expect(status.nextEraDef).toBe(ERAS[2]);
    expect(status.cost).toBe(18_000);
    expect(status.requirements).toHaveLength(1);
    expect(status.requirements[0]).toMatchObject({
      type: 'steam',
      name: BUILDINGS.steam.name,
      needCount: 2,
      haveCount: 0,
      needMaxed: 1,
      haveMaxed: 0,
      done: false,
    });
    expect(status.canResearch).toBe(false);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(res.error).toContain(BUILDINGS.steam.name);

    plantBuilding(p, 'b10', 'steam', 5);
    plantBuilding(p, 'b11', 'steam', 2);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res).toEqual({ ok: true, type: 'research', era: 2, cost: 18_000 });
    expect(p.era).toBe(2);

    // Эпоха 2 → 3: 2 гидро, одна V уровня
    status = getResearchStatus(p);
    expect(status.nextEra).toBe(3);
    expect(status.requirements[0]).toMatchObject({ type: 'hydro', needCount: 2, needMaxed: 1, done: false });
    expect(status.cost).toBe(80_000);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    expect(res.error).toContain(BUILDINGS.hydro.name);

    plantBuilding(p, 'b12', 'hydro', 5);
    plantBuilding(p, 'b13', 'hydro', 1);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res).toEqual({ ok: true, type: 'research', era: 3, cost: 80_000 });
    expect(p.era).toBe(3);

    // Эпоха 3 → 4: 1 атомная V уровня
    status = getResearchStatus(p);
    expect(status.nextEra).toBe(4);
    expect(status.requirements[0]).toMatchObject({ type: 'nuclear', needCount: 1, haveCount: 0, needMaxed: 1, haveMaxed: 0, done: false });
    expect(status.cost).toBe(180_000);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res.code).toBe('REQUIREMENTS_NOT_MET');
    plantBuilding(p, 'b14', 'nuclear', 4);
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res.code).toBe('REQUIREMENTS_NOT_MET'); // level 4, не 5
    p.buildings.b14.level = 5;
    res = applyAction(state, 'p1', { type: 'research' });
    expect(res).toEqual({ ok: true, type: 'research', era: 4, cost: 180_000 });
    expect(p.era).toBe(4);
    expect(p.researched).toEqual([true, true, true, true, true]);
    expect(p.stats.research).toBe(4);
    expect(p.cash).toBe(500_000 - 3500 - 18_000 - 80_000 - 180_000);
    expect(p.totalSpent).toBe(3500 + 18_000 + 80_000 + 180_000);

    // Максимум
    status = getResearchStatus(p);
    expect(status).toEqual({
      nextEra: null,
      nextEraDef: null,
      maxed: true,
      requirements: [],
      requirementsMet: true,
      cost: 0,
      canAfford: true,
      canResearch: false,
    });
    const before = JSON.stringify(state);
    res = applyAction(state, 'p1', { type: 'research' });
    errorShape(res);
    expect(res.code).toBe('ALL_ERAS_RESEARCHED');
    expect(res.error).toBe('Все эпохи уже открыты');
    expect(JSON.stringify(state)).toBe(before);

    const feeds = state.feed.filter((f) => f.kind === 'research');
    expect(feeds).toHaveLength(4);
    expect(feeds.map((f) => f.text)).toEqual([
      expect.stringContaining(ERAS[1].name),
      expect.stringContaining(ERAS[2].name),
      expect.stringContaining(ERAS[3].name),
      expect.stringContaining(ERAS[4].name),
    ]);
  });
});

/* ────────────────────────────── Покупка городов ────────────────────────────── */

describe('Действие buy_city', () => {
  it('требует эпоху для покупки города', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 1_000_000;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });
    errorShape(res);
    expect(res.code).toBe('CITY_ERA_LOCKED');
    expect(res.error).toContain('Светлогорск');
    expect(JSON.stringify(state)).toBe(before);

    p.era = 1;
    // era=1 открывает svetlogorsk, но не mednogorsk (era 2) и не atomgrad (era 3)
    const medno = applyAction(state, 'p1', { type: 'buy_city', city: 'mednogorsk' });
    errorShape(medno);
    expect(medno.code).toBe('CITY_ERA_LOCKED');
    const atom = applyAction(state, 'p1', { type: 'buy_city', city: 'atomgrad' });
    expect(atom.code).toBe('CITY_ERA_LOCKED');

    p.era = 2;
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'mednogorsk' }).ok).toBe(true);
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'atomgrad' }).code).toBe('CITY_ERA_LOCKED');
    p.era = 3;
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'atomgrad' }).ok).toBe(true);
  });

  it('требует деньги за город и ничего не меняет при нехватке', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 1;
    p.cash = 7499;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });
    errorShape(res);
    expect(res.code).toBe('NOT_ENOUGH_CASH');
    expect(res.error).toContain('$7 500');
    expect(JSON.stringify(state)).toBe(before);

    p.cash = 7500;
    const ok = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });
    expect(ok.ok).toBe(true);
    expect(p.cash).toBe(0);
  });

  it('покупает Светлогорск: списание, состояние города, выход в сети, stats и feed', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 1;
    p.cash = 10_000;
    expect(getNode(p, 'exit:svetlogorsk')).toBeNull();

    const res = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });

    expect(res).toEqual({ ok: true, type: 'buy_city', city: 'svetlogorsk', nodeId: 'exit:svetlogorsk', cost: 7500 });
    expect(p.cash).toBe(2500);
    expect(p.totalSpent).toBe(7500);
    expect(p.stats.citiesBought).toBe(1);
    expect(p.cities.svetlogorsk).toEqual({ unlocked: true, level: 1, upgrading: null, invested: 7500 });

    const node = getNode(p, 'exit:svetlogorsk');
    expect(node).toMatchObject({
      kind: 'exit',
      id: 'exit:svetlogorsk',
      cityId: 'svetlogorsk',
      tile: { x: 2, y: 2 },
      portsTotal: 8,
      portsUsed: 0,
    });
    expect(node.def).toBe(getCityDef('svetlogorsk'));
    expect(node.data).toBe(p.cities.svetlogorsk);

    expect(state.feed).toHaveLength(1);
    expect(state.feed[0]).toMatchObject({ playerId: 'p1', kind: 'city', t: 0 });
    expect(state.feed[0].text).toContain('Светлогорск');
    expect(state.feed[0].text).toContain('Алиса');
  });

  it('повторная покупка города и покупка Новгорода → CITY_ALREADY_BOUGHT', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 1;
    p.cash = 100_000;
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' }).ok).toBe(true);
    const before = JSON.stringify(state);

    const again = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });
    errorShape(again);
    expect(again.code).toBe('CITY_ALREADY_BOUGHT');
    expect(JSON.stringify(state)).toBe(before);

    const novgorod = applyAction(state, 'p1', { type: 'buy_city', city: 'novgorod' });
    errorShape(novgorod);
    expect(novgorod.code).toBe('CITY_ALREADY_BOUGHT');
    expect(JSON.stringify(state)).toBe(before);
    expect(p.stats.citiesBought).toBe(1);
  });

  it('неизвестный город → CITY_NOT_FOUND', () => {
    const state = makeSolo();
    const p = state.players.p1;
    const before = JSON.stringify(state);

    for (const city of ['atlantis', '', undefined, null, 'Novgorod']) {
      const res = applyAction(state, 'p1', { type: 'buy_city', city });
      errorShape(res);
      expect(res.code).toBe('CITY_NOT_FOUND');
    }
    expect(JSON.stringify(state)).toBe(before);
  });

  it('купленный город можно соединить кабелем и улучшить', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.era = 1;
    p.cash = 100_000;
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' }).ok).toBe(true);
    buildAt(state, 'p1', 'mini', 3, 2);

    const wire = applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:svetlogorsk' });
    expect(wire).toEqual({ ok: true, type: 'wire', id: 'w1' });
    expect(getNode(p, 'exit:svetlogorsk').portsUsed).toBe(1);

    expect(getUpgradeQuote(p, 'exit:svetlogorsk')).toEqual({ ok: true, cost: 5000, time: 10, currentLevel: 1, targetLevel: 2 });
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'exit:svetlogorsk' })).toEqual({
      ok: true,
      type: 'upgrade',
      id: 'exit:svetlogorsk',
      cost: 5000,
      timer: 10,
    });
    tickGame(state, 10);
    expect(p.cities.svetlogorsk).toEqual({ unlocked: true, level: 2, upgrading: null, invested: 12_500 });
  });
});

/* ────────────────────────────── Тик игры: таймеры, доход, пик, победа ────────────────────────────── */

describe('tickGame: общие правила', () => {
  it('при status !== playing ничего не делает', () => {
    const state = makeSolo();
    state.status = 'finished';
    state.winnerId = 'p1';
    state.finishedAt = 12;
    const before = JSON.stringify(state);

    expect(tickGame(state, 10)).toBe(state);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('при dt <= 0, NaN или undefined ничего не делает', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);
    const before = JSON.stringify(state);

    for (const dt of [0, -0.5, -100, NaN, undefined, '1']) {
      expect(tickGame(state, dt)).toBe(state);
      expect(JSON.stringify(state)).toBe(before);
    }
    expect(p.buildings.b1.timer).toBe(6);
    expect(state.elapsed).toBe(0);
  });

  it('начисляет доход, обновляет поля мощности и учитывает пик спроса', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8); // b1
    tickGame(state, 6); // стройка завершена, но сеть ещё не соединена
    expect(p.buildings.b1).toMatchObject({ status: 'ready', level: 1 });
    expect(p.cash).toBe(START_CASH - 250);
    expect(p.incomePerSec).toBe(0);
    expect(p.totalEarned).toBe(0);

    expect(applyAction(state, 'p1', { type: 'wire', a: 'b1', b: 'exit:novgorod' }).ok).toBe(true);
    expect(p.cash).toBe(START_CASH - 250 - 16);

    // Обычный тик вне пика: 10 кВт × $0.12 = $1.2/с
    tickGame(state, 1);
    expect(state.elapsed).toBe(7);
    expect(p.incomePerSec).toBeCloseTo(1.2, 10);
    expect(p.baseIncomePerSec).toBeCloseTo(1.2, 10);
    expect(p.deliveredKw).toBeCloseTo(10, 10);
    expect(p.potentialKw).toBeCloseTo(10, 10);
    expect(p.exitCapacityKw).toBe(250);
    expect(p.peakIncomePerSec).toBeCloseTo(1.2, 10);
    expect(p.cash).toBeCloseTo(START_CASH - 250 - 16 + 1.2, 10);
    expect(p.totalEarned).toBeCloseTo(1.2, 10);
    expect(p.totalKwSold).toBeCloseTo(10, 10);
    expect(p.totalSpent).toBe(266);
    expect(p.power).toEqual(computePower(p, 7));
    expect(p.power.revenuePerSec).toBeCloseTo(1.2, 10);
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(0);

    // Пик начинается на 70-й секунде цикла
    state.elapsed = 69.5;
    const cashBeforePeak = p.cash;
    tickGame(state, 0.5); // elapsed = 70
    expect(state.elapsed).toBe(70);
    expect(p.incomePerSec).toBeCloseTo(1.8, 10);
    expect(p.baseIncomePerSec).toBeCloseTo(1.2, 10);
    expect(p.peakIncomePerSec).toBeCloseTo(1.8, 10);
    expect(p.cash - cashBeforePeak).toBeCloseTo(0.9, 10);
    expect(p.totalEarned).toBeCloseTo(1.2 + 0.9, 10);
    expect(p.totalKwSold).toBeCloseTo(10 + 5, 10);

    const peakFeed = state.feed.filter((f) => f.kind === 'peak');
    expect(peakFeed).toHaveLength(1);
    expect(peakFeed[0]).toMatchObject({
      playerId: null,
      kind: 'peak',
      text: 'Пик спроса! Тариф ×1.5 на 20 секунд',
      t: 70,
    });

    // Пик продолжается — новых записей нет
    tickGame(state, 0.5); // elapsed 70.5
    expect(p.cash - cashBeforePeak).toBeCloseTo(1.8, 10);
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);

    // После пика доход возвращается к базовому, peakIncomePerSec хранит максимум
    state.elapsed = 95;
    tickGame(state, 1);
    expect(p.incomePerSec).toBeCloseTo(1.2, 10);
    expect(p.peakIncomePerSec).toBeCloseTo(1.8, 10);
    expect(p.cash - cashBeforePeak).toBeCloseTo(1.8 + 1.2, 10);
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
  });

  it('feed о пике спроса: один раз за пик, повторно через цикл, ловится при большом dt', () => {
    const state = makeSolo();
    tickGame(state, 69.5);
    expect(state.elapsed).toBe(69.5);
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(0);

    tickGame(state, 0.5); // 70
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
    tickGame(state, 19.5); // 89.5 — всё ещё пик
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
    tickGame(state, 0.5); // 90 — пик закончился
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
    tickGame(state, 69.5); // 159.5
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
    tickGame(state, 0.5); // 160 — второй пик
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(2);
    expect(state.feed.filter((f) => f.kind === 'peak')[1]).toMatchObject({ t: 160, playerId: null });
    tickGame(state, 1); // 161
    expect(state.feed.filter((f) => f.kind === 'peak')).toHaveLength(2);

    // Большой dt, перепрыгивающий через начало пика (70), тоже фиксируется
    const jumped = makeSolo();
    tickGame(jumped, 75);
    const feeds = jumped.feed.filter((f) => f.kind === 'peak');
    expect(feeds).toHaveLength(1);
    expect(feeds[0].t).toBe(75);
    expect(feeds[0].text).toBe('Пик спроса! Тариф ×1.5 на 20 секунд');

    // Большой dt, перепрыгивающий сразу два пика (0 → 250), даёт одну запись
    const twoPeaks = makeSolo();
    tickGame(twoPeaks, 250);
    expect(twoPeaks.feed.filter((f) => f.kind === 'peak')).toHaveLength(1);
  });

  it('несколько игроков получают доход независимо в одном тике', () => {
    const state = createGame({ players: [P1, P2], goal: HUGE_GOAL });
    const a = state.players.p1;
    const b = state.players.p2;

    // p1: мини-станция (10 кВт) → Новгород (тариф 0.12) = 1.2/с
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    // p2: только трансформатор, без генераторов и кабелей
    buildAt(state, 'p2', 'transformer', 10, 10);

    tickGame(state, 6); // обе стройки завершаются; p1 зарабатывает 1.2 × 6 = 7.2
    expect(a.cash).toBeCloseTo(START_CASH - 250 - 16 + 7.2, 9);
    expect(a.totalEarned).toBeCloseTo(7.2, 9);
    expect(b.cash).toBe(START_CASH - 600);
    expect(b.totalEarned).toBe(0);

    const aCash = a.cash;
    const aEarned = a.totalEarned;
    const bCash = b.cash;

    tickGame(state, 2);
    // p1 зарабатывает 1.2 * 2 = 2.4, p2 — 0
    expect(a.cash - aCash).toBeCloseTo(2.4, 9);
    expect(a.totalEarned - aEarned).toBeCloseTo(2.4, 9);
    expect(a.incomePerSec).toBeCloseTo(1.2, 9);
    expect(a.power.revenuePerSec).toBeCloseTo(1.2, 9);
    expect(b.cash).toBe(bCash);
    expect(b.incomePerSec).toBe(0);
    expect(b.totalEarned).toBe(0);
    expect(b.power.potentialKw).toBe(0);
    expect(b.incomePerSec).toBe(0);
  });
});

/* ────────────────────────────── Победа ────────────────────────────── */

describe('Победа и завершение игры', () => {
  it('игрок с cash >= goal побеждает, матч завершается, feed получает запись win', () => {
    const state = makeSolo(100);
    const p = state.players.p1;
    // сеть: 10 кВт × 0.12 = 1.2/с, без пика
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    p.cash = 99.5;
    tickGame(state, 6); // мини-станция достраивается в этом тике и сразу даёт доход: 99.5 + 7.2
    expect(p.cash).toBeCloseTo(106.7, 9);
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p1');
    expect(state.finishedAt).toBe(6);
    expect(state.elapsed).toBe(6);
    expect(p.cash).toBeGreaterThanOrEqual(100);

    const win = state.feed.find((f) => f.kind === 'win');
    expect(win).toMatchObject({ playerId: 'p1', kind: 'win', t: 6, text: '«Алиса» зарабатывает $100 и побеждает!' });
  });

  it('победа при точном равенстве cash === goal и текст с суммой из goal', () => {
    const state = createGame({ players: [P1] }); // goal = 1 000 000
    const p = state.players.p1;
    p.cash = GOAL;

    tickGame(state, 0.1);

    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p1');
    expect(state.finishedAt).toBe(0.1);
    expect(p.cash).toBe(GOAL);
    const win = state.feed.find((f) => f.kind === 'win');
    expect(win).toMatchObject({
      playerId: 'p1',
      kind: 'win',
      text: '«Алиса» зарабатывает $1 000 000 и побеждает!',
    });
  });

  it('несколько кандидатов: побеждает игрок с наибольшим cash', () => {
    const state = createGame({ players: [P1, P2], goal: 1000 });
    state.players.p1.cash = 1200;
    state.players.p2.cash = 1500;

    tickGame(state, 0.1);

    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p2');
    expect(state.finishedAt).toBe(0.1);
    const wins = state.feed.filter((f) => f.kind === 'win');
    expect(wins).toHaveLength(1);
    expect(wins[0].playerId).toBe('p2');
    expect(wins[0].text).toBe('«Борис» зарабатывает $1 000 и побеждает!');
  });

  it('несколько кандидатов с равным cash: побеждает первый в списке игроков', () => {
    const state = createGame({ players: [P1, P2], goal: 1000 });
    state.players.p1.cash = 1200;
    state.players.p2.cash = 1200;
    tickGame(state, 0.1);
    expect(state.winnerId).toBe('p1');
    expect(state.feed.filter((f) => f.kind === 'win')).toHaveLength(1);

    const reversed = createGame({ players: [P2, P1], goal: 1000 });
    expect(Object.keys(reversed.players)).toEqual(['p2', 'p1']);
    reversed.players.p1.cash = 1200;
    reversed.players.p2.cash = 1200;
    tickGame(reversed, 0.1);
    expect(reversed.winnerId).toBe('p2');
    expect(reversed.feed.filter((f) => f.kind === 'win')[0].text).toContain('Борис');
  });

  it('если никто не достиг цели — игра продолжается', () => {
    const state = createGame({ players: [P1, P2], goal: 1000 });
    state.players.p1.cash = 999.99;
    state.players.p2.cash = 1000 - 0.01;
    tickGame(state, 0.1);
    expect(state.status).toBe('playing');
    expect(state.winnerId).toBeNull();
    expect(state.finishedAt).toBeNull();
    expect(state.feed.filter((f) => f.kind === 'win')).toHaveLength(0);
  });

  it('после победы все действия возвращают GAME_FINISHED и не мутируют состояние', () => {
    const state = createGame({ players: [P1], goal: 1000 });
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    p.cash = 1000;
    tickGame(state, 0.1);
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p1');

    const before = JSON.stringify(state);
    const actions = [
      { type: 'build', building: 'battery', x: 23, y: 8 },
      { type: 'wire', a: 'b1', b: 'exit:novgorod' },
      { type: 'upgrade', id: 'b1' },
      { type: 'demolish', id: 'b1' },
      { type: 'research' },
      { type: 'buy_city', city: 'svetlogorsk' },
      { type: 'unknown' },
    ];
    for (const action of actions) {
      const res = applyAction(state, 'p1', action);
      errorShape(res);
      expect(res.code, action.type).toBe('GAME_FINISHED');
      expect(res.error).toContain('завершён');
      expect(JSON.stringify(state)).toBe(before);
    }

    // тик после финиша — no-op
    tickGame(state, 100);
    expect(JSON.stringify(state)).toBe(before);
    expect(state.elapsed).toBe(0.1);
  });

  it('победитель определяется после начисления дохода всем игрокам в тике', () => {
    const state = createGame({ players: [P1, P2], goal: HUGE_GOAL });
    // p1: 10 кВт × 0.12 × 1.5 (пик на 70 c) = 1.8/с; p2 без сети
    const p1 = state.players.p1;
    const p2 = state.players.p2;
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    tickGame(state, 6); // мини-станция достроена, матч ещё идёт (цель огромная)
    expect(state.status).toBe('playing');
    state.goal = 100;
    state.elapsed = 69; // следующий тик 1 c: 69 → 70, в конце тика начинается пик
    p1.cash = 99.5;
    p2.cash = 100.4;

    tickGame(state, 1); // elapsed = 70: пик уже активен в момент расчёта дохода
    // p1: 99.5 + 1.8 = 101.3; p2: 100.4 → побеждает p1, хотя до тика больше было у p2
    expect(p1.cash).toBeCloseTo(101.3, 9);
    expect(p2.cash).toBe(100.4);
    expect(state.winnerId).toBe('p1');
    expect(state.status).toBe('finished');
  });

  it('abandoned-игрок не получает доход, не может победить и не мешает тику', () => {
    const state = createGame({ players: [P1, P2], goal: 1_000_000 });
    const abandoned = state.players.p1;
    const active = state.players.p2;

    // У обоих игроков одинаковая сеть; после 6 c обе готовы и принесли по 7.2
    buildAt(state, 'p1', 'mini', 24, 8);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    buildAt(state, 'p2', 'mini', 24, 8);
    wireAt(state, 'p2', 'b1', 'exit:novgorod');
    tickGame(state, 6);
    expect(abandoned.totalEarned).toBeCloseTo(7.2, 9);
    expect(active.totalEarned).toBeCloseTo(7.2, 9);

    // p1 выбывает
    abandoned.abandoned = true;
    abandoned.cash = 5_000_000; // даже с огромным кэшем не должен победить
    const abandonedEarned = abandoned.totalEarned;
    const abandonedKw = abandoned.totalKwSold;
    const abandonedIncome = abandoned.incomePerSec;
    const activeEarned = active.totalEarned;

    // p2 догоняет до цели
    active.cash = 999_999.5;

    tickGame(state, 1);

    // p1 пропущен полностью: доход не начислен, поля не обновлялись, таймеры не шли
    expect(abandoned.cash).toBe(5_000_000);
    expect(abandoned.totalEarned).toBe(abandonedEarned);
    expect(abandoned.totalKwSold).toBe(abandonedKw);
    expect(abandoned.incomePerSec).toBe(abandonedIncome);

    // p2 получил доход 1.2 за 1 c и победил
    expect(active.cash).toBeCloseTo(999_999.5 + 1.2, 9);
    expect(active.totalEarned).toBeCloseTo(activeEarned + 1.2, 9);
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p2');
    expect(state.finishedAt).toBe(7);
    const wins = state.feed.filter((f) => f.kind === 'win');
    expect(wins).toHaveLength(1);
    expect(wins[0].playerId).toBe('p2');
    expect(wins[0].text).toBe('«Борис» зарабатывает $1 000 000 и побеждает!');
  });

  it('abandoned-игрок: таймеры его зданий не тикают; тик не падает на пустой/пропущенной сети', () => {
    const state = createGame({ players: [P1, P2], goal: HUGE_GOAL });
    const a = state.players.p1;
    const b = state.players.p2;
    buildAt(state, 'p1', 'mini', 10, 10); // b1, timer 6
    buildAt(state, 'p2', 'mini', 10, 10); // b1, timer 6
    a.abandoned = true;

    expect(() => tickGame(state, 2)).not.toThrow();

    expect(a.buildings.b1).toMatchObject({ status: 'building', timer: 6 });
    expect(a.cash).toBe(START_CASH - 250);
    expect(a.incomePerSec).toBe(0);
    expect(b.buildings.b1).toMatchObject({ status: 'building', timer: 4 });
    expect(b.cash).toBe(START_CASH - 250);
  });

  it('abandoned-игрок не может выполнять действия (PLAYER_ABANDONED)', () => {
    const state = createGame({ players: [P1, P2], goal: HUGE_GOAL });
    state.players.p1.abandoned = true;
    const before = JSON.stringify(state);

    const res = applyAction(state, 'p1', { type: 'build', building: 'mini', x: 10, y: 10 });
    errorShape(res);
    expect(res.code).toBe('PLAYER_ABANDONED');
    expect(JSON.stringify(state)).toBe(before);
  });
});

/* ────────────────────────────── getNode ────────────────────────────── */

describe('getNode', () => {
  it('возвращает здание с tile/data/def и лимитом портов по категории', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 100_000;
    buildAt(state, 'p1', 'transformer', 10, 10); // b1 → 16
    buildAt(state, 'p1', 'battery', 11, 10); // b2 → 2
    buildAt(state, 'p1', 'mini', 12, 10); // b3 → 4

    const transformer = getNode(p, 'b1');
    expect(transformer).toEqual({
      kind: 'building',
      id: 'b1',
      tile: { x: 10, y: 10 },
      data: p.buildings.b1,
      def: BUILDINGS.transformer,
      portsTotal: 16,
      portsUsed: 0,
    });
    expect(transformer.def).toBe(BUILDINGS.transformer);
    expect(transformer.data).toBe(p.buildings.b1);

    expect(getNode(p, 'b2')).toMatchObject({ kind: 'building', id: 'b2', tile: { x: 11, y: 10 }, portsTotal: 2, portsUsed: 0 });
    expect(getNode(p, 'b2').def).toBe(BUILDINGS.battery);
    expect(getNode(p, 'b3')).toMatchObject({ kind: 'building', id: 'b3', tile: { x: 12, y: 10 }, portsTotal: 4, portsUsed: 0 });
    expect(getNode(p, 'b3').def).toBe(BUILDINGS.mini);
  });

  it('возвращает купленный выход в город и null для некупленного', () => {
    const state = makeSolo();
    const p = state.players.p1;

    const novgorod = getNode(p, 'exit:novgorod');
    expect(novgorod).toEqual({
      kind: 'exit',
      id: 'exit:novgorod',
      cityId: 'novgorod',
      tile: { x: 25, y: 8 },
      data: p.cities.novgorod,
      def: CITIES[0],
      portsTotal: 8,
      portsUsed: 0,
    });
    expect(novgorod.data).toBe(p.cities.novgorod);
    expect(novgorod.def).toBe(getCityDef('novgorod'));

    expect(getNode(p, 'exit:svetlogorsk')).toBeNull();
    expect(getNode(p, 'exit:mednogorsk')).toBeNull();
    expect(getNode(p, 'exit:atomgrad')).toBeNull();

    p.era = 1;
    p.cash = 10_000;
    expect(applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' }).ok).toBe(true);
    const svetlo = getNode(p, 'exit:svetlogorsk');
    expect(svetlo).toMatchObject({
      kind: 'exit',
      id: 'exit:svetlogorsk',
      cityId: 'svetlogorsk',
      tile: { x: 2, y: 2 },
      portsTotal: 8,
      portsUsed: 0,
    });
    expect(svetlo.data).toBe(p.cities.svetlogorsk);
  });

  it('считает portsUsed по всем инцидентным кабелям', () => {
    const state = makeSolo();
    const p = state.players.p1;
    p.cash = 100_000;
    buildAt(state, 'p1', 'transformer', 10, 10); // b1
    buildAt(state, 'p1', 'battery', 11, 10); // b2
    buildAt(state, 'p1', 'mini', 12, 10); // b3
    buildAt(state, 'p1', 'mini', 24, 8); // b4

    wireAt(state, 'p1', 'b1', 'b2'); // w1
    wireAt(state, 'p1', 'b1', 'b3'); // w2
    wireAt(state, 'p1', 'b4', 'exit:novgorod'); // w3

    expect(getNode(p, 'b1').portsUsed).toBe(2);
    expect(getNode(p, 'b2').portsUsed).toBe(1);
    expect(getNode(p, 'b3').portsUsed).toBe(1);
    expect(getNode(p, 'b4').portsUsed).toBe(1);
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(1);

    // portsUsed не зависит от того, каким концом кабель записан в узле
    expect(p.wires.w1.a).toBe('b1');
    expect(p.wires.w3.b).toBe('exit:novgorod');

    expect(applyAction(state, 'p1', { type: 'demolish', id: 'w1' }).ok).toBe(true);
    expect(getNode(p, 'b1').portsUsed).toBe(1);
    expect(getNode(p, 'b2').portsUsed).toBe(0);

    expect(applyAction(state, 'p1', { type: 'demolish', id: 'b4' }).ok).toBe(true);
    expect(getNode(p, 'exit:novgorod').portsUsed).toBe(0);
  });

  it('возвращает null для неизвестных, некорректных id и чужих зданий', () => {
    const state = createGame({ players: [P1, P2] });
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 10, 10);

    expect(getNode(p, 'b1')).not.toBeNull();
    expect(getNode(p, 'b999')).toBeNull();
    expect(getNode(p, 'w1')).toBeNull();
    expect(getNode(p, 'exit:atlantis')).toBeNull();
    expect(getNode(p, '')).toBeNull();
    expect(getNode(p, null)).toBeNull();
    expect(getNode(p, undefined)).toBeNull();
    expect(getNode(p, 42)).toBeNull();
    expect(getNode(null, 'b1')).toBeNull();
    expect(getNode(undefined, 'b1')).toBeNull();
    expect(getNode(state.players.p2, 'b1')).toBeNull();
    expect(getNode(state.players.p2, 'exit:novgorod')).not.toBeNull(); // у каждого игрока свой Новгород
  });
});

/* ────────────────────────────── Лента событий ────────────────────────────── */

describe('pushFeed и лента событий', () => {
  it('pushFeed добавляет запись с id, t, playerId, kind, text и увеличивает feedSeq', () => {
    const state = makeSolo();
    state.elapsed = 12.5;

    const item = pushFeed(state, { playerId: 'p1', kind: 'info', text: 'Привет' });
    expect(item).toEqual({ id: 'f1', t: 12.5, playerId: 'p1', kind: 'info', text: 'Привет' });
    expect(state.feed).toEqual([item]);
    expect(state.feedSeq).toBe(2);

    const globalItem = pushFeed(state, { kind: 'peak', text: 'Пик' });
    expect(globalItem).toEqual({ id: 'f2', t: 12.5, playerId: null, kind: 'peak', text: 'Пик' });
    expect(state.feedSeq).toBe(3);
    expect(state.feed.map((f) => f.id)).toEqual(['f1', 'f2']);
  });

  it('лента хранит не более 40 последних записей', () => {
    const state = makeSolo();
    state.elapsed = 12.5;
    for (let i = 1; i <= 45; i += 1) {
      pushFeed(state, { playerId: i % 2 ? 'p1' : null, kind: 'info', text: `событие ${i}` });
    }
    expect(state.feed).toHaveLength(40);
    expect(state.feed[0]).toEqual({ id: 'f6', t: 12.5, playerId: null, kind: 'info', text: 'событие 6' });
    expect(state.feed[39].id).toBe('f45');
    expect(state.feedSeq).toBe(46);

    const next = pushFeed(state, { kind: 'extra', text: 'ещё' });
    expect(next.id).toBe('f46');
    expect(state.feed).toHaveLength(40);
    expect(state.feed[0].id).toBe('f7');
    expect(state.feed[39].id).toBe('f46');
    expect(state.feedSeq).toBe(47);
  });

  it('записи feed имеют корректные t и playerId для событий города, максимума, исследования и победы', () => {
    const state = createGame({ players: [P1, P2], goal: HUGE_GOAL });
    const p = state.players.p1;
    const p2 = state.players.p2;
    p.cash = 200_000;

    tickGame(state, 5); // elapsed = 5
    expect(state.elapsed).toBe(5);

    // 1) V уровень мини-станции: b1 улучшается 14 c → max-feed на t = 19
    plantBuilding(p, 'b1', 'mini', 4);
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'b1' }).ok).toBe(true); // 1000, 14 c
    tickGame(state, 14); // elapsed = 19
    expect(state.feed).toHaveLength(1);
    expect(state.feed[0]).toMatchObject({ playerId: 'p1', kind: 'max', t: 19 });
    expect(state.feed[0].text).toContain('Мини-станция');

    // 2) исследование: 2 мини (b1 V уровня + b2 V уровня) → эпоха 1 на t = 19
    plantBuilding(p, 'b2', 'mini', 5);
    p.cash = 200_000;
    const research = applyAction(state, 'p1', { type: 'research' });
    expect(research).toEqual({ ok: true, type: 'research', era: 1, cost: 3500 });
    expect(p.era).toBe(1);
    expect(state.feed).toHaveLength(2);
    expect(state.feed[1]).toMatchObject({ playerId: 'p1', kind: 'research', t: 19 });
    expect(state.feed[1].text).toContain(ERAS[1].name);

    // 3) покупка города в паровую эпоху на t = 19
    p.cash = 200_000;
    const city = applyAction(state, 'p1', { type: 'buy_city', city: 'svetlogorsk' });
    expect(city).toEqual({ ok: true, type: 'buy_city', city: 'svetlogorsk', nodeId: 'exit:svetlogorsk', cost: 7500 });
    expect(state.feed).toHaveLength(3);
    expect(state.feed[2]).toMatchObject({ playerId: 'p1', kind: 'city', t: 19 });
    expect(state.feed[2].text).toContain('Светлогорск');

    // 4) победа на t = 20
    p.cash = HUGE_GOAL;
    tickGame(state, 1); // elapsed = 20
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p1');
    expect(state.feed).toHaveLength(4);
    expect(state.feed[3]).toMatchObject({ playerId: 'p1', kind: 'win', t: 20 });
    expect(state.feed[3].text).toBe('«Алиса» зарабатывает $10 000 000 и побеждает!');

    expect(state.feed.map((f) => f.kind)).toEqual(['max', 'research', 'city', 'win']);
    expect(state.feed.map((f) => f.playerId)).toEqual(['p1', 'p1', 'p1', 'p1']);
    expect(state.feed.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4']);
    expect(state.feedSeq).toBe(5);

    // p2 не получал записей (у него нет сети и событий)
    expect(p2.totalEarned).toBe(0);
  });
});

/* ────────────────────────────── Валидация действий и атомарность ошибок ────────────────────────────── */

describe('Валидация действий и атомарность ошибок', () => {
  it('некорректные действия и неизвестные игроки отклоняются понятными ошибками', () => {
    const state = makeSolo();

    const badType = applyAction(state, 'p1', { type: 'teleport', x: 1, y: 1 });
    errorShape(badType);
    expect(badType.code).toBe('UNKNOWN_ACTION');

    for (const action of [null, undefined, {}, 'build', 42, { type: 7 }]) {
      const res = applyAction(state, 'p1', action);
      errorShape(res);
      expect(res.code).toBe('INVALID_ACTION');
    }

    const noPlayer = applyAction(state, 'ghost', { type: 'research' });
    errorShape(noPlayer);
    expect(noPlayer.code).toBe('PLAYER_NOT_FOUND');

    const missingId = applyAction(state, 'p1', { type: 'upgrade' });
    errorShape(missingId);
    expect(missingId.code).toBe('NOT_FOUND');

    const missingDemolish = applyAction(state, 'p1', { type: 'demolish' });
    errorShape(missingDemolish);
    expect(missingDemolish.code).toBe('NOT_FOUND');
  });

  it('ошибочные действия не мутируют состояние (полный снимок JSON до/после)', () => {
    const state = makeSolo();
    const p = state.players.p1;
    buildAt(state, 'p1', 'mini', 24, 8);
    tickGame(state, 6);
    wireAt(state, 'p1', 'b1', 'exit:novgorod');
    p.cash = 11; // меньше любой из цен: 250, 12, 200, 800 и т.д.
    const before = JSON.stringify(state);

    const attempts = [
      [{ type: 'build', building: 'mini', x: 10, y: 10 }, 'NOT_ENOUGH_CASH'],
      [{ type: 'build', building: 'steam', x: 10, y: 10 }, 'ERA_LOCKED'],
      [{ type: 'build', building: 'nope', x: 10, y: 10 }, 'UNKNOWN_BUILDING'],
      [{ type: 'build', building: 'mini', x: 24, y: 8 }, 'TILE_OCCUPIED'],
      [{ type: 'build', building: 'mini', x: 25, y: 8 }, 'CITY_TILE'],
      [{ type: 'build', building: 'mini', x: 999, y: 0 }, 'OUT_OF_BOUNDS'],
      [{ type: 'build', building: 'mini', x: 8, y: 10 }, 'INVALID_TERRAIN'],
      [{ type: 'wire', a: 'b1', b: 'b1' }, 'SAME_NODE'],
      [{ type: 'wire', a: 'b1', b: 'exit:novgorod' }, 'WIRE_EXISTS'],
      [{ type: 'wire', a: 'b1', b: 'exit:svetlogorsk' }, 'NODE_NOT_FOUND'],
      [{ type: 'upgrade', id: 'b1' }, 'NOT_ENOUGH_CASH'],
      [{ type: 'upgrade', id: 'w1' }, 'NOT_ENOUGH_CASH'],
      [{ type: 'upgrade', id: 'exit:novgorod' }, 'NOT_ENOUGH_CASH'],
      [{ type: 'upgrade', id: 'exit:svetlogorsk' }, 'NOT_FOUND'],
      [{ type: 'upgrade', id: 'zzz' }, 'NOT_FOUND'],
      [{ type: 'demolish', id: 'exit:novgorod' }, 'CITY_CANNOT_DEMOLISH'],
      [{ type: 'demolish', id: 'w999' }, 'NOT_FOUND'],
      [{ type: 'research' }, 'REQUIREMENTS_NOT_MET'],
      [{ type: 'buy_city', city: 'svetlogorsk' }, 'CITY_ERA_LOCKED'],
      [{ type: 'buy_city', city: 'mednogorsk' }, 'CITY_ERA_LOCKED'],
      [{ type: 'buy_city', city: 'atlantis' }, 'CITY_NOT_FOUND'],
    ];

    for (const [action, expectedCode] of attempts) {
      const res = applyAction(state, 'p1', action);
      errorShape(res);
      expect(res.code, JSON.stringify(action)).toBe(expectedCode);
      expect(JSON.stringify(state), JSON.stringify(action)).toBe(before);
    }
  });

  it('после успешных действий totalSpent растёт на все траты, а totalEarned — только на доход', () => {
    const state = makeSolo();
    const p = state.players.p1;

    buildAt(state, 'p1', 'mini', 24, 8); // 250
    buildAt(state, 'p1', 'battery', 23, 8); // 400
    wireAt(state, 'p1', 'b1', 'b2'); // 16
    wireAt(state, 'p1', 'b1', 'exit:novgorod'); // 16
    tickGame(state, 6); // b1, b2 готовы; доход за 6 c: mini 10 кВт (+ 0? battery не в одном компоненте? b2 соединена с b1, значит в компоненте)
    p.cash = 100_000;
    const spentBefore = p.totalSpent; // 682
    expect(spentBefore).toBe(682);

    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'b1' }).ok).toBe(true); // 200
    expect(p.totalSpent).toBe(spentBefore + 200);
    expect(applyAction(state, 'p1', { type: 'upgrade', id: 'w1' }).ok).toBe(true); // 12
    expect(p.totalSpent).toBe(spentBefore + 200 + 12);

    // снос не увеличивает totalSpent и не уменьшает его
    const spentAfterUpgrades = p.totalSpent;
    expect(applyAction(state, 'p1', { type: 'demolish', id: 'w1' }).ok).toBe(true);
    expect(p.totalSpent).toBe(spentAfterUpgrades);

    // доход начисляется в totalEarned, но не в totalSpent
    p.cash = 0;
    const earnedBefore = p.totalEarned;
    const spentBeforeTick = p.totalSpent;
    tickGame(state, 1);
    expect(p.totalEarned).toBeGreaterThan(earnedBefore);
    expect(p.totalSpent).toBe(spentBeforeTick);
  });
});
