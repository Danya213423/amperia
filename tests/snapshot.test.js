import { describe, it, expect } from 'vitest';
import { getPeakInfo } from '../shared/config.js';
import {
  summarizePlayer,
  buildStandings,
  buildResults,
  buildSnapshot,
  buildEmpireMap,
  buildEmpireMaps,
} from '../shared/snapshot.js';

function makePlayer(overrides = {}) {
  return {
    id: 'p1',
    name: 'Игрок',
    company: 'Вольт-Компани',
    color: '#FFC43D',
    isBot: false,
    difficulty: 'normal',
    cash: 1000,
    totalEarned: 500,
    totalSpent: 200,
    era: 1,
    researched: [true, true, false, false, false],
    buildings: {
      b1: { id: 'b1', type: 'mini', x: 10, y: 5, level: 2, targetLevel: 2, status: 'ready', timer: 0, timerTotal: 0, invested: 450 },
      b2: { id: 'b2', type: 'battery', x: 11, y: 5, level: 1, targetLevel: 1, status: 'ready', timer: 0, timerTotal: 0, invested: 400 },
      b3: { id: 'b3', type: 'transformer', x: 12, y: 5, level: 1, targetLevel: 1, status: 'ready', timer: 0, timerTotal: 0, invested: 600 },
      b4: { id: 'b4', type: 'steam', x: 13, y: 5, level: 0, targetLevel: 1, status: 'building', timer: 10, timerTotal: 20, invested: 5000 },
    },
    wires: {},
    cities: {
      novgorod: { unlocked: true, level: 1, upgrading: null, invested: 0 },
      svetlogorsk: { unlocked: true, level: 1, upgrading: null, invested: 7500 },
      mednogorsk: { unlocked: false, level: 0, upgrading: null, invested: 0 },
    },
    nextBuildingId: 5,
    nextWireId: 1,
    incomePerSec: 12.5,
    baseIncomePerSec: 10,
    deliveredKw: 80,
    potentialKw: 120,
    exitCapacityKw: 250,
    peakIncomePerSec: 18.75,
    totalKwSold: 1000,
    power: {
      potentialKw: 120,
      deliveredKw: 80,
      revenuePerSec: 12.5,
      components: [],
      warnings: [],
    },
    stats: {
      builds: 4,
      upgrades: 1,
      wiresBuilt: 3,
      wireUpgrades: 0,
      cityUpgrades: 0,
      citiesBought: 1,
      demolitions: 0,
      research: 1,
    },
    abandoned: false,
    ...overrides,
  };
}

function makeState(overrides = {}) {
  const p1 = makePlayer({ id: 'p1', name: 'Алиса', cash: 5000, totalEarned: 7000 });
  const p2 = makePlayer({
    id: 'p2',
    name: 'Борис',
    company: 'ФазаБизнес',
    color: '#4CC9F0',
    isBot: true,
    difficulty: 'hard',
    cash: 12000,
    era: 2,
    totalEarned: 15000,
    abandoned: false,
  });
  const p3 = makePlayer({ id: 'p3', name: 'Вера', cash: 100, abandoned: true });
  return {
    goal: 1_000_000,
    seed: 7,
    elapsed: 42,
    status: 'playing',
    winnerId: null,
    finishedAt: null,
    players: { p1, p2, p3 },
    feed: [
      { id: 1, t: 0, playerId: 'p1', kind: 'info', text: 'Старт' },
      { id: 2, t: 5, playerId: 'p2', kind: 'research', text: 'Паровая эра' },
    ],
    feedSeq: 3,
    ...overrides,
  };
}

describe('summarizePlayer', () => {
  it('возвращает все поля сводки', () => {
    const player = makePlayer({ id: 'x1', cash: 4321 });
    const summary = summarizePlayer(player);
    expect(summary).toEqual({
      id: 'x1',
      name: 'Игрок',
      company: 'Вольт-Компани',
      color: '#FFC43D',
      isBot: false,
      difficulty: 'normal',
      cash: 4321,
      incomePerSec: 12.5,
      era: 1,
      deliveredKw: 80,
      potentialKw: 120,
      totalEarned: 500,
      buildingsCount: 4,
      citiesCount: 2,
      generatorCount: 2,
      abandoned: false,
    });
  });

  it('считает только купленные города и генераторы', () => {
    const summary = summarizePlayer(makePlayer());
    expect(summary.buildingsCount).toBe(4);
    expect(summary.citiesCount).toBe(2);
    // mini + steam; battery и transformer не генераторы
    expect(summary.generatorCount).toBe(2);
  });

  it('не падает на пустом объекте и подставляет значения по умолчанию', () => {
    const summary = summarizePlayer({});
    expect(summary).toMatchObject({
      id: '',
      name: '',
      company: '',
      isBot: false,
      difficulty: 'normal',
      cash: 0,
      incomePerSec: 0,
      era: 0,
      deliveredKw: 0,
      potentialKw: 0,
      totalEarned: 0,
      buildingsCount: 0,
      citiesCount: 0,
      generatorCount: 0,
      abandoned: false,
    });
    expect(typeof summary.color).toBe('string');
    expect(summary.color.length).toBeGreaterThan(0);
  });

  it('не падает на отсутствующих коллекциях и power', () => {
    const summary = summarizePlayer({
      id: 'p9',
      cash: 10,
      buildings: undefined,
      cities: null,
      power: { deliveredKw: 33, potentialKw: 44, revenuePerSec: 5.5 },
    });
    expect(summary.buildingsCount).toBe(0);
    expect(summary.citiesCount).toBe(0);
    expect(summary.generatorCount).toBe(0);
    expect(summary.deliveredKw).toBe(33);
    expect(summary.potentialKw).toBe(44);
    expect(summary.incomePerSec).toBe(5.5);
  });

  it('не мутирует игрока', () => {
    const player = makePlayer();
    player._ai = { plan: 'x' };
    const before = JSON.stringify(player);
    summarizePlayer(player);
    expect(JSON.stringify(player)).toBe(before);
  });
});

describe('buildStandings', () => {
  it('сортирует по cash desc и исключает abandoned', () => {
    const state = makeState();
    const standings = buildStandings(state);
    expect(standings.map((s) => s.id)).toEqual(['p2', 'p1']);
    expect(standings.every((s) => s.abandoned === false)).toBe(true);
  });

  it('при равном cash сортирует по id', () => {
    const state = makeState({
      players: {
        zeta: makePlayer({ id: 'zeta', cash: 500 }),
        alpha: makePlayer({ id: 'alpha', cash: 500 }),
        mid: makePlayer({ id: 'mid', cash: 500 }),
        rich: makePlayer({ id: 'rich', cash: 900 }),
      },
    });
    expect(buildStandings(state).map((s) => s.id)).toEqual(['rich', 'alpha', 'mid', 'zeta']);
  });

  it('возвращает пустой массив, если все abandoned', () => {
    const state = makeState({
      players: {
        p1: makePlayer({ id: 'p1', abandoned: true }),
        p2: makePlayer({ id: 'p2', abandoned: true }),
      },
    });
    expect(buildStandings(state)).toEqual([]);
  });

  it('не мутирует state.players', () => {
    const state = makeState();
    const before = Object.keys(state.players);
    buildStandings(state);
    expect(Object.keys(state.players)).toEqual(before);
    expect(state.players.p1.cash).toBe(5000);
  });
});

describe('buildResults', () => {
  it('возвращает пустой массив для незавершённой игры', () => {
    expect(buildResults(makeState({ status: 'playing' }))).toEqual([]);
  });

  it('для finished: placement, stats, won, без abandoned, по cash desc', () => {
    const state = makeState({ status: 'finished', winnerId: 'p2', finishedAt: 42 });
    const results = buildResults(state);
    expect(results).toHaveLength(2);
    expect(results.map((r) => r.id)).toEqual(['p2', 'p1']);
    expect(results.map((r) => r.placement)).toEqual([1, 2]);
    expect(results.map((r) => r.won)).toEqual([true, false]);
    expect(results[0]).toMatchObject({
      placement: 1,
      id: 'p2',
      name: 'Борис',
      cash: 12000,
      won: true,
      stats: {
        builds: 4,
        upgrades: 1,
        wiresBuilt: 3,
        wireUpgrades: 0,
        cityUpgrades: 0,
        citiesBought: 1,
        demolitions: 0,
        research: 1,
      },
    });
    expect(results[0]).not.toHaveProperty('abandoned', true);
    expect(results[1].won).toBe(false);
    // нет abandoned-игрока p3
    expect(results.some((r) => r.id === 'p3')).toBe(false);
  });

  it('ставит winnerId первым, даже если по cash он не лидер', () => {
    const state = makeState({ status: 'finished', winnerId: 'p1' });
    const results = buildResults(state);
    expect(results.map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(results.map((r) => r.placement)).toEqual([1, 2]);
    expect(results[0].won).toBe(true);
    expect(results[1].won).toBe(false);
  });

  it('устойчив к отсутствию stats', () => {
    const state = makeState({
      status: 'finished',
      winnerId: 'p1',
      players: {
        p1: { id: 'p1', name: 'А', cash: 10, stats: undefined },
      },
    });
    const [first] = buildResults(state);
    expect(first.stats).toEqual({
      builds: 0,
      upgrades: 0,
      wiresBuilt: 0,
      wireUpgrades: 0,
      cityUpgrades: 0,
      citiesBought: 0,
      demolitions: 0,
      research: 0,
    });
    expect(first.won).toBe(true);
  });
});

describe('buildSnapshot', () => {
  it('для playing: результаты null, peak, standings, feed, self', () => {
    const state = makeState({ elapsed: 75 });
    const before = Date.now();
    const snapshot = buildSnapshot(state, 'p1');
    const after = Date.now();

    expect(snapshot.goal).toBe(1_000_000);
    expect(snapshot.elapsed).toBe(75);
    expect(snapshot.status).toBe('playing');
    expect(snapshot.winnerId).toBeNull();
    expect(snapshot.finishedAt).toBeNull();
    expect(snapshot.results).toBeNull();
    expect(snapshot.peak).toEqual(getPeakInfo(75));
    expect(snapshot.peak.active).toBe(true);
    expect(snapshot.peak.multiplier).toBe(1.5);
    expect(snapshot.standings.map((s) => s.id)).toEqual(['p2', 'p1']);
    expect(snapshot.feed).toEqual(state.feed);
    expect(snapshot.self.id).toBe('p1');
    expect(snapshot.self.cash).toBe(5000);
    expect(snapshot.serverTime).toBeGreaterThanOrEqual(before);
    expect(snapshot.serverTime).toBeLessThanOrEqual(after);
  });

  it('использует opts.serverTime, если передан', () => {
    const snapshot = buildSnapshot(makeState(), 'p1', { serverTime: 123456789 });
    expect(snapshot.serverTime).toBe(123456789);
  });

  it('peak не активен вне пикового окна', () => {
    const snapshot = buildSnapshot(makeState({ elapsed: 10 }), 'p1');
    expect(snapshot.peak.active).toBe(false);
    expect(snapshot.peak.multiplier).toBe(1);
    expect(snapshot.peak.duration).toBe(20);
    expect(snapshot.peak.cycle).toBe(90);
  });

  it('для finished: results — массив, победитель первый', () => {
    const state = makeState({ status: 'finished', winnerId: 'p1', finishedAt: 42 });
    const snapshot = buildSnapshot(state, 'p1', { serverTime: 1 });
    expect(snapshot.status).toBe('finished');
    expect(snapshot.winnerId).toBe('p1');
    expect(snapshot.finishedAt).toBe(42);
    expect(Array.isArray(snapshot.results)).toBe(true);
    expect(snapshot.results).toHaveLength(2);
    expect(snapshot.results[0].id).toBe('p1');
    expect(snapshot.results[0].placement).toBe(1);
    expect(snapshot.results[0].won).toBe(true);
    expect(snapshot.results[1].id).toBe('p2');
    expect(snapshot.results[1].won).toBe(false);
  });

  it('self — глубокий JSON-клон без _ai и скрытых полей', () => {
    const state = makeState();
    state.players.p1._ai = {
      plan: 'build',
      think: 1.5,
      fn: () => 42,
      circular: null,
    };
    state.players.p1._ai.circular = state.players.p1._ai;
    state.players.p1.buildings.b1._hidden = 'secret';
    state.players.p1.power.warnings = [{ code: 'WASTED_BATTERIES', text: 'Лишние' }];

    const snapshot = buildSnapshot(state, 'p1', { serverTime: 1 });
    const self = snapshot.self;

    expect(self).not.toBe(state.players.p1);
    expect(self).not.toHaveProperty('_ai');
    expect(self.buildings.b1).not.toHaveProperty('_hidden');
    expect(self._ai).toBeUndefined();

    // self полностью сериализуется и переживает JSON round-trip без потерь
    const json = JSON.stringify(self);
    expect(json).not.toContain('_ai');
    expect(JSON.parse(json)).toEqual(self);

    // вложенные объекты — тоже клоны
    expect(self.buildings).not.toBe(state.players.p1.buildings);
    expect(self.buildings.b1).not.toBe(state.players.p1.buildings.b1);
    expect(self.power).toEqual(state.players.p1.power);
    expect(self.stats).toEqual(state.players.p1.stats);

    // оригинал не пострадал: _ai и его цикл на месте
    expect(state.players.p1._ai.plan).toBe('build');
    expect(state.players.p1._ai.circular).toBe(state.players.p1._ai);
    expect(state.players.p1.buildings.b1._hidden).toBe('secret');
  });

  it('self не мутируется и не разделяет ссылки с оригиналом', () => {
    const state = makeState();
    const before = JSON.stringify(state.players.p1);
    const snapshot = buildSnapshot(state, 'p1', { serverTime: 1 });
    expect(JSON.stringify(state.players.p1)).toBe(before);

    snapshot.self.cash = 999999;
    snapshot.self.buildings.b1.level = 5;
    snapshot.self.cities.novgorod.unlocked = false;
    snapshot.self.stats.builds = 999;
    snapshot.feed[0].text = 'изменено';

    expect(state.players.p1.cash).toBe(5000);
    expect(state.players.p1.buildings.b1.level).toBe(2);
    expect(state.players.p1.cities.novgorod.unlocked).toBe(true);
    expect(state.players.p1.stats.builds).toBe(4);
    expect(state.feed[0].text).toBe('Старт');
  });

  it('self не ломает оригинальный state при замороженных объектах', () => {
    const state = makeState();
    const deepFreeze = (obj) => {
      if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        for (const value of Object.values(obj)) deepFreeze(value);
      }
      return obj;
    };
    deepFreeze(state);
    const snapshot = buildSnapshot(state, 'p1', { serverTime: 1 });
    expect(snapshot.self.id).toBe('p1');
    expect(snapshot.standings).toHaveLength(2);
  });

  it('feed отсутствует → пустой массив', () => {
    const state = makeState({ feed: undefined });
    const snapshot = buildSnapshot(state, 'p2', { serverTime: 1 });
    expect(snapshot.feed).toEqual([]);
    expect(snapshot.self.id).toBe('p2');
  });

  it('неизвестный selfId → self null, снапшот не падает', () => {
    const snapshot = buildSnapshot(makeState(), 'nobody', { serverTime: 1 });
    expect(snapshot.self).toBeNull();
    expect(snapshot.standings).toHaveLength(2);
  });

  it('подставляет значения по умолчанию для минимального state', () => {
    const snapshot = buildSnapshot({}, 'p1', { serverTime: 5 });
    expect(snapshot).toMatchObject({
      goal: 1_000_000,
      elapsed: 0,
      status: 'playing',
      winnerId: null,
      finishedAt: null,
      self: null,
      standings: [],
      feed: [],
      results: null,
      serverTime: 5,
    });
    expect(snapshot.peak).toEqual(getPeakInfo(0));
  });
});

// Интеграционный тест с движком добавляется автоматически, когда shared/engine.js готов.
let engine = null;
try {
  engine = await import('../shared/engine.js');
} catch {
  engine = null;
}
const hasEngine = typeof engine?.createGame === 'function';

describe.skipIf(!hasEngine)('buildSnapshot + createGame (интеграция)', () => {
  it('строит снапшот по состоянию из движка и не светит _ai', () => {
    const state = engine.createGame({
      players: [
        { id: 'p1', name: 'Алиса', company: 'Вольт', color: '#FFC43D' },
        { id: 'p2', name: 'Бот', company: 'Фаза', color: '#4CC9F0', isBot: true, difficulty: 'normal' },
      ],
      seed: 1,
    });

    const snapshot = buildSnapshot(state, 'p1', { serverTime: 1000 });
    expect(snapshot.status).toBe('playing');
    expect(snapshot.results).toBeNull();
    expect(snapshot.serverTime).toBe(1000);
    expect(snapshot.self.id).toBe('p1');
    expect(snapshot.self).not.toHaveProperty('_ai');
    expect(snapshot.standings.map((s) => s.id)).toEqual(['p1', 'p2']);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);

    const finished = buildSnapshot(
      { ...state, status: 'finished', winnerId: 'p1', finishedAt: state.elapsed },
      'p1',
      { serverTime: 2000 },
    );
    expect(Array.isArray(finished.results)).toBe(true);
    expect(finished.results[0].id).toBe('p1');
    expect(finished.results[0].won).toBe(true);
    expect(finished.results[0].placement).toBe(1);
    expect(finished.results[1].won).toBe(false);
  });
});

describe('Карты владений для «Полей соперников» (empires)', () => {
  const empirePlayer = (overrides = {}) => ({
    id: 'p1',
    name: 'Рома',
    company: 'Вольт',
    color: '#FFC43D',
    ...overrides,
    buildings: {
      b1: { id: 'b1', type: 'mini', x: 10, y: 8, level: 2, status: 'ready' },
      b2: { id: 'b2', type: 'battery', x: 11, y: 8, level: 1, status: 'ready' },
      b3: { id: 'b3', type: 'steam', x: 12, y: 9, level: 0, status: 'building' },
    },
    wires: {
      w1: { id: 'w1', a: 'b1', b: 'exit:novgorod', level: 2, status: 'ready' },
      w2: { id: 'w2', a: 'b2', b: 'b1', level: 1, status: 'upgrading' },
      w3: { id: 'w3', a: 'b1', b: 'b3', level: 1, status: 'ready' },
    },
    cities: {
      novgorod: { unlocked: true, level: 2 },
      svetlogorsk: { unlocked: false, level: 0 },
      mednogorsk: { unlocked: true, level: 1 },
    },
  });

  it('buildEmpireMap отдаёт компактные здания, кабели с координатами и купленные выходы', () => {
    const map = buildEmpireMap(empirePlayer());
    expect(map.buildings).toHaveLength(3);
    expect(map.buildings[0]).toEqual({ type: 'mini', x: 10, y: 8, level: 2, status: 'ready' });
    expect(map.buildings[2]).toEqual({ type: 'steam', x: 12, y: 9, level: 0, status: 'building' });
    // Кабель к Новгороду (25,8) и кабели между зданиями.
    expect(map.wires).toEqual([
      { x1: 10, y1: 8, x2: 25, y2: 8, level: 2, status: 'ready' },
      { x1: 11, y1: 8, x2: 10, y2: 8, level: 1, status: 'upgrading' },
      { x1: 10, y1: 8, x2: 12, y2: 9, level: 1, status: 'ready' },
    ]);
    expect(map.exits).toEqual([
      { id: 'novgorod', level: 2 },
      { id: 'mednogorsk', level: 1 },
    ]);
    expect(JSON.parse(JSON.stringify(map))).toEqual(map);
  });

  it('битые/висячие кабели и abandoned-игроки не попадают в карты', () => {
    const player = empirePlayer();
    player.wires.wBroken = { id: 'wBroken', a: 'b1', b: 'b999', level: 1 };
    player.wires.wBad = { id: 'wBad', a: 'b1' };
    const map = buildEmpireMap(player);
    expect(map.wires).toHaveLength(3);

    const maps = buildEmpireMaps({
      players: {
        p1: player,
        p2: empirePlayer({ id: 'p2', abandoned: true }),
        p3: empirePlayer({ id: 'p3' }),
      },
    });
    expect(Object.keys(maps).sort()).toEqual(['p1', 'p3']);
  });

  it('buildSnapshot содержит empires для всех активных игроков и не мутирует state', () => {
    const state = {
      players: {
        p1: { ...empirePlayer(), cash: 1000, totalEarned: 0, _ai: { secret: true } },
        p2: { ...empirePlayer({ id: 'p2', name: 'Бот' }), cash: 2000, totalEarned: 0, abandoned: false },
        p3: { ...empirePlayer({ id: 'p3' }), abandoned: true },
      },
      feed: [],
      elapsed: 5,
      goal: 1_000_000,
    };
    const before = JSON.stringify(state);
    const snapshot = buildSnapshot(state, 'p1', { serverTime: 42 });
    expect(Object.keys(snapshot.empires).sort()).toEqual(['p1', 'p2']);
    expect(snapshot.empires.p2.buildings).toHaveLength(3);
    expect(JSON.stringify(snapshot.empires)).not.toContain('_ai');
    expect(JSON.stringify(snapshot.empires)).not.toContain('secret');
    expect(JSON.stringify(state)).toBe(before);
    expect(JSON.parse(JSON.stringify(snapshot.empires))).toEqual(snapshot.empires);
  });

  it('пустые/битые данные не роняют buildEmpireMap', () => {
    expect(buildEmpireMap(null)).toEqual({ buildings: [], wires: [], exits: [] });
    expect(buildEmpireMap({ buildings: 'x', wires: null, cities: 5 })).toEqual({ buildings: [], wires: [], exits: [] });
    expect(buildEmpireMaps({})).toEqual({});
    expect(buildEmpireMaps(null)).toEqual({});
  });
});
