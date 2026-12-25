import { describe, expect, it } from 'vitest';
import { createGame, tickGame, getNode, getUpgradeQuote } from '../shared/engine.js';
import { createBotMemory, botTick } from '../shared/ai.js';
import { buildSnapshot } from '../shared/snapshot.js';
import {
  GOAL,
  BUILDINGS,
  BOT_PROFILES,
  GENERATOR_TYPES,
  MAX_WIRE_LEVEL,
  WIRE_MAX_LENGTH,
  cityNodeId,
} from '../shared/config.js';
import {
  isCityTile,
  isTerrainBuildable,
  isWaterTile,
  tileKey,
} from '../shared/map.js';
import { simulateGame } from '../scripts/simulate.js';

/* ────────────────────────────── Вспомогательное ────────────────────────────── */

function makePlayers({ bots = 1, difficulty = 'normal', start = 0 } = {}) {
  const players = [];
  for (let i = 0; i < bots; i += 1) {
    const profile = BOT_PROFILES[(i + start) % BOT_PROFILES.length];
    players.push({
      id: `bot${i + 1}`,
      name: profile.name,
      company: profile.company,
      color: profile.color,
      isBot: true,
      difficulty,
    });
  }
  for (let i = players.length; i < 4; i += 1) {
    players.push({
      id: `idle${i + 1}`,
      name: `Наблюдатель ${i + 1}`,
      company: 'Без сети',
      color: '#F4F1E8',
      isBot: false,
      difficulty: 'normal',
    });
  }
  return players;
}

function makeGame({ difficulty = 'normal', seed = 1, bots = 1 } = {}) {
  return createGame({ players: makePlayers({ bots, difficulty }), seed });
}

/** Прокрутить симуляцию вручную (tickGame + botTick для ботов) без реальных задержек. */
function runTicks(state, botIds, seconds, dt = 0.2, onTick = null) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps && state.status === 'playing'; i += 1) {
    tickGame(state, dt);
    for (const id of botIds) {
      if (state.status !== 'playing') break;
      botTick(state, id, dt);
    }
    if (onTick) onTick(state, i);
  }
  return state;
}

function makeBuilding(id, type, x, y, level = 1) {
  return {
    id,
    type,
    x,
    y,
    level,
    targetLevel: level,
    status: 'ready',
    timer: 0,
    timerTotal: 0,
    invested: BUILDINGS[type].buildCost,
  };
}

/* ────────────────────────────────── Тесты ────────────────────────────────── */

describe('shared/ai.js — бот', () => {
  it('память создаётся лениво в player._ai, сериализуема и не попадает в снапшот', () => {
    const state = createGame({
      players: [
        { id: 'bot1', name: 'Тест', company: 'Тест-Энерго', color: '#FFC43D', isBot: true, difficulty: 'normal' },
      ],
      seed: 1,
    });
    const player = state.players.bot1;
    expect(player._ai).toBeUndefined();

    botTick(state, 'bot1', 0.2);
    expect(player._ai).toBeTruthy();
    expect(player._ai.difficulty).toBe('normal');
    expect(player._ai.actions).toBeGreaterThanOrEqual(1);
    expect(player._ai.failures).toBe(0);
    expect(() => JSON.stringify(player._ai)).not.toThrow();

    // createBotMemory возвращает независимый JSON-объект.
    const mem = createBotMemory(player, state);
    expect(mem).toMatchObject({ difficulty: 'normal', actions: 0, failures: 0 });
    expect(mem.blocked).toEqual({});
    expect(() => JSON.stringify(mem)).not.toThrow();

    // Снапшот вырезает _ai.
    const snap = buildSnapshot(state, 'bot1');
    expect(snap.self._ai).toBeUndefined();
    expect(snap.self.cash).toBeGreaterThan(0);
    const serialized = JSON.stringify(snap);
    expect(serialized).not.toContain('"_ai"');
    expect(serialized).not.toContain('thinkTimer');

    // Действия бота через движок уже видны в состоянии.
    expect(Object.keys(player.buildings).length).toBeGreaterThanOrEqual(1);
    expect(state.elapsed).toBe(0);
    tickGame(state, 1);
    expect(state.elapsed).toBeCloseTo(1, 5);
  });

  it('старт: хаб в (12,8), кабель к Новгороду, мини-станция и 2 аккумулятора рядом', () => {
    const state = makeGame({ difficulty: 'normal', seed: 1 });
    const p = state.players.bot1;
    runTicks(state, ['bot1'], 30, 0.2);

    const buildings = Object.values(p.buildings);
    const hub = buildings.find((b) => b.type === 'transformer');
    expect(hub).toBeTruthy();
    expect({ x: hub.x, y: hub.y }).toEqual({ x: 12, y: 8 });

    const minis = buildings.filter((b) => b.type === 'mini');
    expect(minis.length).toBeGreaterThanOrEqual(1);
    // Первая мини-станция — в слоте (11,8).
    expect({ x: minis[0].x, y: minis[0].y }).toEqual({ x: 11, y: 8 });

    const batteries = buildings.filter((b) => b.type === 'battery');
    expect(batteries.length).toBeGreaterThanOrEqual(2);

    const wires = Object.values(p.wires);
    const hubWiredTo = (nodeId) =>
      wires.some(
        (w) => (w.a === hub.id && w.b === nodeId) || (w.b === hub.id && w.a === nodeId),
      );

    // Хаб подключён к Новгороду.
    expect(hubWiredTo(cityNodeId('novgorod'))).toBe(true);

    // Каждая мини-станция подключена к хабу, каждая батарея — к генератору рядом.
    for (const mini of minis) expect(hubWiredTo(mini.id)).toBe(true);
    for (const bat of batteries) {
      const distToMini = Math.min(
        ...minis.map((m) => Math.abs(m.x - bat.x) + Math.abs(m.y - bat.y)),
      );
      expect(distToMini).toBeLessThanOrEqual(2);
      const wired = wires.some((w) => w.a === bat.id || w.b === bat.id);
      expect(wired).toBe(true);
    }

    // Сеть уже приносит доход, ошибок нет.
    expect(p.incomePerSec).toBeGreaterThan(0);
    expect(p.deliveredKw).toBeGreaterThan(0);
    expect(p._ai.failures).toBe(0);
    expect(p._ai.lastError).toBeNull();
    expect(p.cash).toBeGreaterThan(0);
  });

  it(
    'одиночная игра (normal): $1M, все эпохи до плазмы, станции, аккумуляторы и города',
    () => {
      const res = simulateGame({
        bots: 1,
        difficulty: 'normal',
        seed: 1,
        dt: 0.2,
        quiet: true,
        maxMinutes: 70,
      });

      expect(res.timedOut).toBe(false);
      expect(res.status).toBe('finished');
      expect(res.winnerId).toBe('bot1');
      // Матч укладывается в разумное время (цель баланса 28–42 мин).
      expect(res.finishedAt).toBeGreaterThan(15 * 60);
      expect(res.finishedAt).toBeLessThan(50 * 60);

      const bot = res.players.find((x) => x.id === 'bot1');
      expect(bot.cash).toBeGreaterThanOrEqual(GOAL);
      expect(bot.botFailures).toBe(0);
      expect(bot.botLastError).toBeNull();
      expect(bot.botActions).toBeGreaterThan(60);
      expect(bot.era).toBe(4);
      expect(Number.isFinite(bot.totalEarned)).toBe(true);
      expect(bot.totalEarned).toBeGreaterThan(bot.totalSpent);

      const p = res.state.players.bot1;

      // Все эпохи исследованы по порядку, вехи зафиксированы.
      const eraTimes = [];
      for (let e = 1; e <= 4; e += 1) {
        expect(p.researched[e]).toBe(true);
        expect(bot.milestones.eras[e]).toBeGreaterThan(0);
        expect(bot.milestones.eras[e]).toBeLessThan(res.finishedAt);
        eraTimes.push(bot.milestones.eras[e]);
      }
      for (let i = 1; i < eraTimes.length; i += 1) {
        expect(eraTimes[i]).toBeGreaterThan(eraTimes[i - 1]);
      }
      expect(p.era).toBe(4);
      expect(p.stats.research).toBe(4);

      // Все четыре города куплены и прокачаны.
      for (const cityId of ['novgorod', 'svetlogorsk', 'mednogorsk', 'atomgrad']) {
        expect(p.cities[cityId].unlocked).toBe(true);
        expect(p.cities[cityId].level).toBeGreaterThanOrEqual(1);
        if (cityId !== 'novgorod') {
          expect(bot.milestones.cities[cityId]).toBeGreaterThan(0);
          expect(bot.milestones.cities[cityId]).toBeLessThan(res.finishedAt);
        }
      }
      expect(p.stats.citiesBought).toBe(3);

      // Построены: трансформатор, мини, аккумуляторы, пар, гидро, атом, плазма.
      const buildings = Object.values(p.buildings);
      const types = new Set(buildings.map((b) => b.type));
      for (const t of ['transformer', 'mini', 'battery', 'steam', 'hydro', 'nuclear', 'plasma']) {
        expect(types.has(t)).toBe(true);
      }

      const gens = buildings.filter((b) => GENERATOR_TYPES.includes(b.type));
      const byType = (t) => gens.filter((g) => g.type === t);
      expect(byType('mini').length).toBeGreaterThanOrEqual(2);
      expect(byType('steam').length).toBeGreaterThanOrEqual(2);
      expect(byType('hydro').length).toBeGreaterThanOrEqual(2);
      expect(byType('nuclear').length).toBeGreaterThanOrEqual(1);
      expect(byType('plasma').length).toBeGreaterThanOrEqual(1);

      // Гидростанции — только на воде.
      for (const h of byType('hydro')) {
        expect(isWaterTile(h.x, h.y)).toBe(true);
        expect(h.status).toBe('ready');
      }

      // На каждый генератор приходится по 2 аккумулятора.
      const batteries = buildings.filter((b) => b.type === 'battery');
      expect(batteries.length).toBe(gens.length * 2);

      // Для исследования прокачаны до V мини, пар, гидро и атом.
      for (const t of ['mini', 'steam', 'hydro', 'nuclear']) {
        expect(byType(t).some((g) => g.level >= 5)).toBe(true);
      }

      // Сеть работает, потерь батарей нет.
      expect(p.deliveredKw).toBeGreaterThan(5000);
      expect(p.incomePerSec).toBeGreaterThan(1000);
      expect(p.power.warnings.some((w) => w.code === 'WASTED_BATTERIES')).toBe(false);

      // Никаких сносов и NaN.
      expect(p.stats.demolitions).toBe(0);
      expect(Number.isFinite(p.cash)).toBe(true);
      expect(p.cash).toBeGreaterThanOrEqual(GOAL);
      expect(p.totalSpent).toBeGreaterThan(0);
      expect(p.totalSpent).toBeLessThan(p.totalEarned + p.cash);

      // Память бота не течёт в снапшот и после матча.
      const snap = buildSnapshot(res.state, 'bot1');
      expect(snap.self._ai).toBeUndefined();
      expect(JSON.stringify(snap)).not.toContain('"_ai"');
    },
    45000,
  );

  it(
    'матч 4 normal-ботов завершается; все действия валидны и согласованы с движком',
    () => {
      const res = simulateGame({
        bots: 4,
        difficulty: 'normal',
        seed: 11,
        dt: 0.2,
        quiet: true,
        maxMinutes: 75,
      });

      expect(res.timedOut).toBe(false);
      expect(res.status).toBe('finished');
      expect(res.winnerId).toBeTruthy();
      expect(res.finishedAt).toBeGreaterThan(15 * 60);
      expect(res.finishedAt).toBeLessThan(55 * 60);

      // Все 4 места — боты.
      expect(res.players.length).toBe(4);
      const winner = res.players.find((x) => x.id === res.winnerId);
      expect(winner).toBeTruthy();
      expect(winner.cash).toBeGreaterThanOrEqual(GOAL);

      for (const bot of res.players) {
        expect(bot.isBot).toBe(true);
        expect(bot.botFailures).toBe(0);
        expect(bot.botLastError).toBeNull();
        expect(bot.era).toBe(4);
        expect(bot.citiesCount).toBe(4);
        expect(bot.generators).toBeGreaterThanOrEqual(8);
        expect(Number.isFinite(bot.cash)).toBe(true);
        expect(Number.isFinite(bot.incomePerSec)).toBe(true);
        expect(bot.totalEarned).toBeGreaterThan(0);
        expect(bot.totalSpent).toBeGreaterThan(0);
        // К моменту победы остальные боты тоже близки к цели (могут пересечь
        // $1M в том же тике — тогда победитель выбирается по большему cash).
        expect(bot.cash).toBeGreaterThan(GOAL / 2);
      }

      const state = res.state;
      expect(state.status).toBe('finished');
      expect(state.feed.some((f) => f.kind === 'win')).toBe(true);

      for (const p of Object.values(state.players)) {
        expect(p.cash).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(p.cash)).toBe(true);
        expect(Number.isFinite(p.totalEarned)).toBe(true);
        expect(p.totalEarned).toBeGreaterThanOrEqual(0);
        expect(p.stats.demolitions).toBe(0);

        // Здания: уникальные клетки, корректная местность, валидные уровни/статусы.
        const tiles = new Set();
        for (const b of Object.values(p.buildings)) {
          expect(isCityTile(b.x, b.y)).toBe(false);
          expect(tiles.has(tileKey(b.x, b.y))).toBe(false);
          tiles.add(tileKey(b.x, b.y));
          expect(isTerrainBuildable(b.x, b.y, b.type)).toBe(true);
          expect(['building', 'upgrading', 'ready']).toContain(b.status);
          expect(b.level).toBeGreaterThanOrEqual(0);
          expect(b.level).toBeLessThanOrEqual(BUILDINGS[b.type].maxLevel);
          expect(b.invested).toBeGreaterThan(0);
          expect(getNode(p, b.id)).toBeTruthy();
        }

        // Кабели: оба конца существуют, длина 1..16, уровень 1..7, уникальные пары.
        const pairs = new Set();
        for (const w of Object.values(p.wires)) {
          const na = getNode(p, w.a);
          const nb = getNode(p, w.b);
          expect(na).toBeTruthy();
          expect(nb).toBeTruthy();
          expect(w.a).not.toBe(w.b);
          const pair = w.a < w.b ? `${w.a}|${w.b}` : `${w.b}|${w.a}`;
          expect(pairs.has(pair)).toBe(false);
          pairs.add(pair);
          expect(w.length).toBeGreaterThanOrEqual(1);
          expect(w.length).toBeLessThanOrEqual(WIRE_MAX_LENGTH);
          expect(w.level).toBeGreaterThanOrEqual(1);
          expect(w.level).toBeLessThanOrEqual(MAX_WIRE_LEVEL);
          expect(w.length).toBe(
            Math.abs(na.tile.x - nb.tile.x) + Math.abs(na.tile.y - nb.tile.y),
          );
          expect(getUpgradeQuote(p, w.id)).toBeTruthy();
        }

        // Порты не переполнены.
        for (const id of Object.keys(p.buildings)) {
          const node = getNode(p, id);
          expect(node.portsUsed).toBeLessThanOrEqual(node.portsTotal);
        }
        for (const cityId of ['novgorod', 'svetlogorsk', 'mednogorsk', 'atomgrad']) {
          const node = getNode(p, cityNodeId(cityId));
          expect(node).toBeTruthy();
          expect(node.portsUsed).toBeLessThanOrEqual(node.portsTotal);
        }

        // Снапшот каждого игрока чистый.
        const snap = buildSnapshot(state, p.id);
        expect(snap.self._ai).toBeUndefined();
        expect(snap.results).toBeTruthy();
        expect(snap.results.length).toBe(4);
      }
    },
    60000,
  );

  it('нет зависаний при нехватке денег: копит, не спамит ошибками и продолжает после пополнения', () => {
    // (а) Ноль денег и нулевой доход: бот не совершает действий и не падает.
    const state = makeGame({ difficulty: 'normal', seed: 1 });
    const p = state.players.bot1;
    p.cash = 0;
    runTicks(state, ['bot1'], 120, 0.2);
    expect(p._ai.actions).toBe(0);
    expect(p._ai.failures).toBe(0);
    expect(p.cash).toBe(0);
    expect(Object.keys(p.buildings).length).toBe(0);

    // Дали денег — бот оживает и строит.
    p.cash = 2000;
    runTicks(state, ['bot1'], 20, 0.2);
    expect(p._ai.actions).toBeGreaterThan(3);
    expect(p._ai.failures).toBe(0);
    expect(Object.values(p.buildings).some((b) => b.type === 'transformer')).toBe(true);

    // (б) Деньги обнулились посреди игры, но есть доход: бот копит и продолжает.
    const state2 = makeGame({ difficulty: 'normal', seed: 2 });
    const p2 = state2.players.bot1;
    runTicks(state2, ['bot1'], 60, 0.2);
    const actionsBefore = p2._ai.actions;
    expect(actionsBefore).toBeGreaterThan(5);
    expect(p2.incomePerSec).toBeGreaterThan(0);

    p2.cash = 5;
    runTicks(state2, ['bot1'], 120, 0.2);
    expect(p2._ai.failures).toBe(0);
    expect(p2._ai.lastError).toBeNull();
    expect(p2.cash).toBeGreaterThanOrEqual(0);
    expect(p2._ai.actions).toBeGreaterThan(actionsBefore + 3);
    expect(p2.incomePerSec).toBeGreaterThan(0);
  });

  it('занятые клетки: хаб и генераторы ставятся на ближайшие свободные альтернативы', () => {
    const state = makeGame({ difficulty: 'normal', seed: 3 });
    const p = state.players.bot1;

    // Занимаем (12,8), все слоты мини и их батарей «своими» постройками.
    const blocked = [
      ['preA', 'transformer', 11, 8],
      ['preB', 'transformer', 13, 8],
      ['preC', 'transformer', 12, 7],
      ['preD', 'transformer', 10, 8],
      ['preE', 'transformer', 11, 9],
      ['preF', 'battery', 12, 8],
    ];
    for (const [id, type, x, y] of blocked) p.buildings[id] = makeBuilding(id, type, x, y, 1);
    // «preF» блокирует (12,8); preA..preE — слоты и соседние клетки.
    const blockedTiles = new Set(blocked.map(([, , x, y]) => tileKey(x, y)));

    runTicks(state, ['bot1'], 60, 0.2);

    expect(p._ai.failures).toBe(0);
    expect(p._ai.lastError).toBeNull();
    expect(p._ai.actions).toBeGreaterThanOrEqual(6);

    // Хаб выбран не в (12,8) (клетка занята), а среди существующих трансформаторов.
    const transformers = Object.values(p.buildings).filter((b) => b.type === 'transformer');
    expect(transformers.some((t) => t.x === 12 && t.y === 8)).toBe(false);
    expect(transformers.length).toBeGreaterThanOrEqual(5);

    // Новые мини-станции не встали на занятые/зарезервированные клетки.
    const newMinis = Object.values(p.buildings).filter(
      (b) => b.type === 'mini' && !String(b.id).startsWith('pre'),
    );
    expect(newMinis.length).toBeGreaterThanOrEqual(1);
    for (const m of newMinis) {
      expect(blockedTiles.has(tileKey(m.x, m.y))).toBe(false);
      expect(isTerrainBuildable(m.x, m.y, 'mini')).toBe(true);
      // Каждая новая мини-станция подключена к сети и получает аккумуляторы.
      const wired = Object.values(p.wires).some((w) => w.a === m.id || w.b === m.id);
      expect(wired).toBe(true);
    }

    // Батареи не встали на занятые клетки и не дублируются.
    const tiles = new Set();
    for (const b of Object.values(p.buildings)) {
      expect(tiles.has(tileKey(b.x, b.y))).toBe(false);
      tiles.add(tileKey(b.x, b.y));
      expect(isTerrainBuildable(b.x, b.y, b.type)).toBe(true);
    }

    // Доход появился, несмотря на занятые клетки.
    expect(p.incomePerSec).toBeGreaterThan(0);
  });

  it(
    'сложность: easy реже принимает решения, hard чаще; easy медленнее normal, hard быстрее',
    () => {
      // Темп действий за первые 24 секунды.
      const actions = {};
      for (const d of ['easy', 'normal', 'hard']) {
        const state = makeGame({ difficulty: d, seed: 1 });
        runTicks(state, ['bot1'], 24, 0.2);
        actions[d] = state.players.bot1._ai.actions;
      }
      expect(actions.easy).toBeLessThan(actions.normal);
      expect(actions.normal).toBeLessThan(actions.hard);
      expect(actions.hard).toBeGreaterThan(actions.easy * 2);

      // Итоговое время матча: hard < normal < easy; все доходят до плазмы.
      const times = {};
      for (const d of ['easy', 'normal', 'hard']) {
        const res = simulateGame({
          bots: 1,
          difficulty: d,
          seed: 1,
          dt: 0.2,
          quiet: true,
          maxMinutes: 80,
        });
        expect(res.timedOut).toBe(false);
        expect(res.status).toBe('finished');
        const p = res.state.players.bot1;
        expect(p.era).toBe(4);
        expect(p.researched[4]).toBe(true);
        expect(p._ai.failures).toBe(0);
        times[d] = res.finishedAt;
      }
      expect(times.hard).toBeLessThan(times.normal);
      expect(times.normal).toBeLessThan(times.easy);
      // Разница заметная (несколько десятков секунд минимум).
      expect(times.normal - times.hard).toBeGreaterThan(30);
      expect(times.easy - times.normal).toBeGreaterThan(30);
    },
    45000,
  );
});
