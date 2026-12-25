/**
 * Тесты динамической подсказки-цели (client/src/lib/tutorial.js)
 * и безопасность WebAudio-синтезатора (client/src/lib/sound.js).
 *
 * Сценарии подсказок строятся через настоящий движок (applyAction/tickGame),
 * а поздние эпохи — через синтетические состояния, чтобы не гонять долгие матчи.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createGame, createPlayerState, applyAction, tickGame, getResearchStatus } from '@shared/engine';
import { buildSnapshot } from '@shared/snapshot';
import { CITIES, ERAS, GOAL, MAX_LEVEL, isCityNodeId } from '@shared/config';
import { getGoalHint } from '@/lib/tutorial.js';

/* ────────────────────────────── Общие хелперы ────────────────────────────── */

const P1 = { id: 'p1', name: 'Данила', company: 'Тест-Энерго', color: '#FFC43D' };
const TONES = ['amber', 'green', 'cyan', 'orange'];
const NBSP = '\u00A0';

/** Заменяет неразрывные пробелы (format.js) на обычные для удобства сравнений. */
function plain(value) {
  return String(value ?? '').replaceAll(NBSP, ' ');
}

/** Шаги подсказки с обычными пробелами в текстах. */
function stepsPlain(h) {
  return h.steps.map((s) => ({ text: plain(s.text), done: s.done }));
}

function validateHint(h) {
  expect(h, 'подсказка должна быть объектом').toBeTypeOf('object');
  expect(h).not.toBeNull();
  expect(typeof h.title).toBe('string');
  expect(h.title.length).toBeGreaterThan(0);
  expect(h.title.length).toBeLessThanOrEqual(38);
  expect(typeof h.text).toBe('string');
  expect(h.text.length).toBeGreaterThan(0);
  expect(h.text.length).toBeLessThanOrEqual(110);
  expect(TONES).toContain(h.tone);
  expect(Array.isArray(h.steps)).toBe(true);
  expect(h.steps.length).toBeGreaterThan(0);
  expect(h.steps.length).toBeLessThanOrEqual(4);
  for (const step of h.steps) {
    expect(typeof step.text).toBe('string');
    expect(step.text.length).toBeGreaterThan(0);
    expect(step.text.length).toBeLessThanOrEqual(70);
    expect(typeof step.done).toBe('boolean');
  }
  if (h.progress !== null && h.progress !== undefined) {
    expect(typeof h.progress).toBe('number');
    expect(h.progress).toBeGreaterThanOrEqual(0);
    expect(h.progress).toBeLessThanOrEqual(1);
  }
  return h;
}

function act(state, action, playerId = 'p1') {
  const res = applyAction(state, playerId, action);
  if (!res.ok) {
    throw new Error(`Действие ${action.type} не прошло: ${res.code} — ${res.error}`);
  }
  return res;
}

function hintOf(state, playerId = 'p1') {
  const snapshot = buildSnapshot(state, playerId);
  return validateHint(getGoalHint(snapshot.self, snapshot));
}

function idsOfType(player, type) {
  return Object.values(player.buildings)
    .filter((b) => b && b.type === type)
    .map((b) => b.id);
}

function freshState(cash) {
  const state = createGame({ players: [P1] });
  if (cash != null) state.players.p1.cash = cash;
  return state;
}

/** Мини-станция b1 на (20,8), достроена, но не подключена. */
function readyStationState() {
  const state = freshState();
  act(state, { type: 'build', building: 'mini', x: 20, y: 8 });
  tickGame(state, 6.1);
  return state;
}

/** Мини-станция b1 на (20,8) готова и подключена к Новгороду. */
function connectedStationState() {
  const state = readyStationState();
  act(state, { type: 'wire', a: 'b1', b: 'exit:novgorod' });
  tickGame(state, 0.2);
  return state;
}

/** Подключённая мини-станция + 2 подключённых аккумулятора (полный бонус ×4). */
function connectedWithFullBatteries() {
  const state = connectedStationState();
  act(state, { type: 'build', building: 'battery', x: 21, y: 8 }); // b2
  act(state, { type: 'build', building: 'battery', x: 21, y: 9 }); // b3
  tickGame(state, 3.1);
  act(state, { type: 'wire', a: 'b2', b: 'b1' });
  act(state, { type: 'wire', a: 'b3', b: 'b1' });
  tickGame(state, 0.2);
  return state;
}

/**
 * Полный стартовый прогон до доступного исследования «Паровой эры»:
 * 2 мини-станции, 4 аккумулятора, одна мини прокачана до V, денег хватает.
 */
function playToResearchReady() {
  const state = freshState();
  act(state, { type: 'build', building: 'mini', x: 20, y: 8 }); // b1
  act(state, { type: 'build', building: 'mini', x: 20, y: 9 }); // b2
  tickGame(state, 6.1);

  act(state, { type: 'wire', a: 'b1', b: 'exit:novgorod' });
  act(state, { type: 'wire', a: 'b2', b: 'b1' });

  act(state, { type: 'build', building: 'battery', x: 21, y: 8 }); // b3
  act(state, { type: 'build', building: 'battery', x: 21, y: 9 }); // b4
  act(state, { type: 'build', building: 'battery', x: 21, y: 10 }); // b5
  act(state, { type: 'build', building: 'battery', x: 21, y: 11 }); // b6
  tickGame(state, 3.1);

  act(state, { type: 'wire', a: 'b3', b: 'b1' });
  act(state, { type: 'wire', a: 'b4', b: 'b1' });
  act(state, { type: 'wire', a: 'b5', b: 'b2' });
  act(state, { type: 'wire', a: 'b6', b: 'b2' });
  tickGame(state, 0.2);

  // Прокачиваем b1 до V уровня (5 → 7 → 10 → 14 секунд).
  for (let i = 0; i < 4; i += 1) {
    act(state, { type: 'upgrade', id: 'b1' });
    tickGame(state, 20);
  }
  tickGame(state, 0.1);

  const research = getResearchStatus(state.players.p1);
  if (!research.canResearch) {
    throw new Error(`Ожидалось доступное исследование, но cash=${state.players.p1.cash}, status=${JSON.stringify(research)}`);
  }
  return state;
}

/** Эпоха 4, плазма b1 на (20,8) готова и подключена к Новгороду. */
function maxEraPlasmaState({ cash = 500_000 } = {}) {
  const state = freshState(cash);
  const p = state.players.p1;
  p.era = 4;
  p.researched = [true, true, true, true, true];
  act(state, { type: 'build', building: 'plasma', x: 20, y: 8 }); // b1
  tickGame(state, 80.5);
  act(state, { type: 'wire', a: 'b1', b: 'exit:novgorod' });
  tickGame(state, 0.2);
  // Улучшаем кабель (150 → 400 → 1000 кВт), чтобы Новгород реально насытился.
  act(state, { type: 'upgrade', id: 'w1' });
  tickGame(state, 4.1);
  act(state, { type: 'upgrade', id: 'w1' });
  tickGame(state, 6.1);
  tickGame(state, 0.2);
  return state;
}

/* ────────────────────────────── Сценарии подсказок ────────────────────────────── */

describe('getGoalHint — базовые шаги обучения', () => {
  it('новая игра: «Постройте первую станцию» с понятными шагами', () => {
    const state = freshState();
    const h = hintOf(state);
    expect(h.title).toBe('Постройте первую станцию');
    expect(h.tone).toBe('amber');
    expect(h.icon).toBe('station');
    expect(h.progress).toBe(0);
    expect(h.steps.every((s) => s.done === false)).toBe(true);
    expect(h.steps.some((s) => /Мини-станцию/.test(s.text))).toBe(true);
    expect(h.steps.some((s) => /свободную клетку/.test(s.text))).toBe(true);
    expect(h.steps.some((s) => /6 с/.test(s.text))).toBe(true);
    expect(h.text).toContain('$250');

    // Работает и без снапшота: (PlayerState, { goal })
    const h2 = validateHint(getGoalHint(state.players.p1, { goal: GOAL }));
    expect(h2.title).toBe(h.title);
  });

  it('станция строится: «Достройте первую станцию», прогресс растёт, шаг стройки уже выполнен', () => {
    const state = freshState();
    act(state, { type: 'build', building: 'mini', x: 20, y: 8 });

    let h = hintOf(state);
    expect(h.title).toBe('Достройте первую станцию');
    expect(h.steps[0].done).toBe(true);
    expect(h.steps[1].text).toMatch(/осталось 6 с/);
    expect(h.steps[1].done).toBe(false);
    expect(h.progress).toBeCloseTo(0, 2);

    tickGame(state, 2);
    h = hintOf(state);
    expect(h.steps[1].text).toMatch(/осталось 4 с/);
    expect(h.progress).toBeCloseTo(2 / 6, 2);
  });

  it('станция готова, но не подключена: «Подключите станцию к Новгороду»', () => {
    const state = readyStationState();
    const h = hintOf(state);
    expect(h.title).toBe('Подключите станцию к Новгороду');
    expect(h.tone).toBe('cyan');
    expect(h.steps.every((s) => s.done === false)).toBe(true);
    expect(h.steps.some((s) => /Кабель/.test(s.text) && /C\)/.test(s.text))).toBe(true);
    expect(h.steps.some((s) => /станции/.test(s.text) && /Новгород/.test(s.text))).toBe(true);
    expect(h.text).toContain('Новгород');
  });

  it('станция подключена к Новгороду, но достроена другая: подключение не предлагается', () => {
    const state = connectedStationState();
    // Вторая мини ещё строится и никуда не подключена — первая уже даёт доход.
    act(state, { type: 'build', building: 'mini', x: 22, y: 8 });
    tickGame(state, 0.2);
    const h = hintOf(state);
    expect(h.title).not.toBe('Подключите станцию к Новгороду');
    expect(h.title).not.toBe('Постройте первую станцию');
  });
});

describe('getGoalHint — аккумуляторы', () => {
  it('сеть подключена, аккумуляторов нет: «Удвойте мощность аккумуляторами»', () => {
    const state = connectedStationState();
    const h = hintOf(state);
    expect(h.title).toBe('Удвойте мощность аккумуляторами');
    expect(h.tone).toBe('green');
    expect(h.text).toContain('×2');
    expect(h.text).toMatch(/Нужно ещё 2/);
    expect(h.steps.every((s) => s.done === false)).toBe(true);
    expect(h.steps.some((s) => /Постройте аккумулятор/.test(s.text) && /\$400/.test(s.text))).toBe(true);
    expect(h.steps.some((s) => /Подключите/.test(s.text))).toBe(true);
    expect(h.progress).toBe(0);
  });

  it('один аккумулятор в сети, второй строится: «Достройте аккумуляторы»', () => {
    const state = connectedStationState();
    act(state, { type: 'build', building: 'battery', x: 21, y: 8 }); // b2
    tickGame(state, 3.1);
    act(state, { type: 'wire', a: 'b2', b: 'b1' });
    tickGame(state, 0.2);

    // Второй аккумулятор только начал строиться.
    act(state, { type: 'build', building: 'battery', x: 21, y: 9 }); // b3
    tickGame(state, 0.5);

    let h = hintOf(state);
    expect(h.title).toBe('Достройте аккумуляторы');
    expect(h.tone).toBe('green');
    expect(h.text).toMatch(/Нужно ещё 1/);
    expect(h.steps[0].done).toBe(true);
    expect(h.steps.some((s) => /Дождитесь окончания стройки/.test(s.text) && s.done === false)).toBe(true);
    const wireStep = h.steps.find((s) => /Подключите аккумулятор кабелем/.test(s.text));
    expect(wireStep).toBeTruthy();
    expect(wireStep.done).toBe(false);
    expect(h.progress).toBeCloseTo(0.5, 5);

    // Подключаем строящийся аккумулятор кабелем, не дожидаясь конца стройки.
    act(state, { type: 'wire', a: 'b3', b: 'b1' });
    h = hintOf(state);
    expect(h.title).toBe('Достройте аккумуляторы');
    const wiredStep = h.steps.find((s) => /уже подключён/.test(s.text));
    expect(wiredStep).toBeTruthy();
    expect(wiredStep.done).toBe(true);

    // Достроили — аккумуляторная тема закрыта, идём к исследованию.
    tickGame(state, 3);
    h = hintOf(state);
    expect(h.title).not.toMatch(/аккумулятор/i);
    expect(h.title).toBe('Постройте «Мини-станция»');
  });

  it('все нужные аккумуляторы уже строятся: не просим строить ещё', () => {
    const state = connectedStationState();
    act(state, { type: 'build', building: 'battery', x: 21, y: 8 }); // b2
    act(state, { type: 'build', building: 'battery', x: 21, y: 9 }); // b3
    tickGame(state, 0.5);

    const h = hintOf(state);
    expect(h.title).toBe('Достройте аккумуляторы');
    expect(h.steps.some((s) => /Постройте аккумулятор/.test(s.text))).toBe(false);
    expect(h.steps.some((s) => /осталось 3 с/.test(s.text))).toBe(true);
  });

  it('готовые, но неподключённые аккумуляторы: «Подключите аккумуляторы»', () => {
    const state = connectedStationState();
    act(state, { type: 'build', building: 'battery', x: 21, y: 8 }); // b2
    act(state, { type: 'build', building: 'battery', x: 21, y: 9 }); // b3
    tickGame(state, 3.1);

    let h = hintOf(state);
    expect(h.title).toBe('Подключите аккумуляторы');
    expect(h.steps[0].done).toBe(true);
    expect(h.steps.some((s) => /Соедините/.test(s.text) && s.done === false)).toBe(true);
    expect(h.progress).toBe(0);

    // Подключили один — второй всё ещё ждёт кабеля.
    act(state, { type: 'wire', a: 'b2', b: 'b1' });
    tickGame(state, 0.2);
    h = hintOf(state);
    expect(h.title).toBe('Подключите аккумуляторы');
    expect(h.progress).toBeCloseTo(0.5, 5);

    // Подключили второй — тема аккумуляторов закрыта.
    act(state, { type: 'wire', a: 'b3', b: 'b1' });
    tickGame(state, 0.2);
    h = hintOf(state);
    expect(h.title).toBe('Постройте «Мини-станция»');
  });
});

describe('getGoalHint — исследование эпох', () => {
  it('после 2 аккумуляторов: чек-лист требований «Паровой эры»', () => {
    const state = connectedWithFullBatteries();
    const h = hintOf(state);
    expect(h.title).toBe('Постройте «Мини-станция»');
    expect(h.tone).toBe('amber');
    expect(h.text).toContain('Паровая эра');
    expect(h.text).toContain('1 из 2');
    expect(h.steps).toHaveLength(2);
    expect(h.steps[0]).toEqual({ text: 'Построить «Мини-станция»: 1 из 2', done: false });
    expect(h.steps[1]).toEqual({ text: 'Прокачать «Мини-станция» до V: 0 из 1', done: false });
    expect(h.progress).toBe(0);
  });

  it('вторая станция без аккумуляторов снова включает подсказку про аккумуляторы', () => {
    const state = connectedWithFullBatteries();
    act(state, { type: 'build', building: 'mini', x: 20, y: 9 }); // b4
    tickGame(state, 6.1);
    act(state, { type: 'wire', a: 'b4', b: 'b1' });
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).toBe('Удвойте мощность аккумуляторами');
    expect(h.text).toMatch(/Нужно ещё 2/);
  });

  it('2 станции и 4 аккумулятора: «Прокачайте „Мини-станция“ до V»', () => {
    const state = connectedWithFullBatteries();
    act(state, { type: 'build', building: 'mini', x: 20, y: 9 }); // b4
    tickGame(state, 6.1);
    act(state, { type: 'wire', a: 'b4', b: 'b1' });

    act(state, { type: 'build', building: 'battery', x: 21, y: 10 }); // b5
    act(state, { type: 'build', building: 'battery', x: 21, y: 11 }); // b6
    tickGame(state, 3.1);
    act(state, { type: 'wire', a: 'b5', b: 'b4' });
    act(state, { type: 'wire', a: 'b6', b: 'b4' });
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).toBe('Прокачайте «Мини-станция» до V');
    expect(h.tone).toBe('amber');
    expect(h.text).toContain('Паровая эра');
    expect(h.text).toContain('0 из 1');
    expect(h.steps).toEqual([
      { text: 'Построить «Мини-станция»: 2 из 2', done: true },
      { text: 'Прокачать «Мини-станция» до V: 0 из 1', done: false },
    ]);
    expect(h.progress).toBeCloseTo(0.5, 5);
  });

  it('условия выполнены и деньги есть: «Откройте „Паровая эра“» и ведём в «Технологии»', () => {
    const state = playToResearchReady();
    const h = hintOf(state);
    expect(h.title).toBe('Откройте «Паровая эра»');
    expect(h.tone).toBe('orange');
    expect(h.text).toContain('Технологии');
    expect(h.steps.length).toBeLessThanOrEqual(4);
    expect(h.steps.every((s) => s.done === false)).toBe(true);
    expect(h.steps.some((s) => /Технологии/.test(s.text))).toBe(true);
    expect(stepsPlain(h).some((s) => /Исследовать/.test(s.text) && /3 500/.test(s.text))).toBe(true);
    expect(h.steps.some((s) => /Постройте|Прокачайте/.test(s.text))).toBe(false);
  });

  it('после исследования (эпоха 1) аккумуляторы больше не навязываются', () => {
    const state = playToResearchReady();
    act(state, { type: 'research' });
    const p = state.players.p1;
    expect(p.era).toBe(1);

    // Убираем все аккумуляторы и их кабели — сеть остаётся без бонусов.
    for (const id of idsOfType(p, 'battery')) delete p.buildings[id];
    const alive = (nodeId) => Boolean(p.buildings[nodeId]) || isCityNodeId(nodeId);
    for (const [id, w] of Object.entries(p.wires)) {
      if (!alive(w.a) || !alive(w.b)) delete p.wires[id];
    }
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).not.toMatch(/аккумулятор/i);
    expect(h.steps.some((s) => /аккумулятор/i.test(s.text))).toBe(false);
    // Следующая цель — Паровая станция для Гидроэры.
    expect(h.title).toBe('Постройте «Паровая станция»');
    expect(h.text).toContain('Гидроэра');
    expect(h.tone).toBe('amber');
  });

  it('не хватает денег на исследование: «Накопите на исследование» с суммой и прогрессом', () => {
    const state = playToResearchReady();
    const p = state.players.p1;
    p.cash = 500;
    tickGame(state, 0.2);

    let h = hintOf(state);
    expect(h.title).toBe('Накопите на исследование');
    expect(h.tone).toBe('amber');
    expect(h.text).toContain('Паровая эра');
    expect(plain(h.text)).toMatch(/Не хватает \$2 9\d\d/);
    const steps = stepsPlain(h);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toEqual({ text: 'Построить «Мини-станция»: 2 из 2', done: true });
    expect(steps[1]).toEqual({ text: 'Прокачать «Мини-станция» до V: 1 из 1', done: true });
    expect(steps[2].done).toBe(false);
    expect(steps[2].text).toMatch(/^Накопите \$3 500 \(есть \$5\d\d\)$/);
    expect(h.progress).toBeGreaterThan(0.1);
    expect(h.progress).toBeLessThan(0.2);

    // Подкопил — подсказка переключается на исследование.
    p.cash = 4000;
    tickGame(state, 0.2);
    h = hintOf(state);
    expect(h.title).toBe('Откройте «Паровая эра»');
  });
});

describe('getGoalHint — проверьте цепь', () => {
  it('сеть формально связана, но поток нулевой: «Проверьте цепь»', () => {
    const p = createPlayerState(P1);
    p.buildings.b1 = {
      id: 'b1',
      type: 'mini',
      x: 20,
      y: 8,
      level: 1,
      targetLevel: 1,
      status: 'ready',
      timer: 0,
      timerTotal: 0,
      invested: 250,
    };
    // Вторая станция ещё строится — подсказка должна предложить дождаться стройки.
    p.buildings.b2 = {
      id: 'b2',
      type: 'mini',
      x: 20,
      y: 10,
      level: 0,
      targetLevel: 1,
      status: 'building',
      timer: 4,
      timerTotal: 6,
      invested: 250,
    };
    p.wires.w1 = {
      id: 'w1',
      a: 'b1',
      b: 'exit:novgorod',
      level: 1,
      length: 5,
      status: 'ready',
      targetLevel: 1,
      timer: 0,
      timerTotal: 0,
      invested: 80,
    };
    // Нулевая ёмкость выхода → компонента «генератор + выход» есть, а потока нет.
    p.cities.novgorod = { unlocked: true, level: 0, upgrading: null, invested: 0 };

    const snapshot = { goal: GOAL, elapsed: 12, status: 'playing', self: p };
    const h = validateHint(getGoalHint(p, snapshot));
    expect(h.title).toBe('Проверьте цепь');
    expect(h.tone).toBe('orange');
    expect(h.icon).toBe('warn');
    expect(h.steps[0].text).toMatch(/Дождитесь окончания стройки станции \(осталось 4 с\)/);
    expect(h.steps[0].done).toBe(false);
    expect(h.steps.some((s) => /Улучшите кабель/.test(s.text) && s.done === false)).toBe(true);
    expect(h.text).toMatch(/стройку|кабель/);
  });

  it('без строящихся станций шаг про стройку отмечен выполненным', () => {
    const p = createPlayerState(P1);
    p.buildings.b1 = {
      id: 'b1',
      type: 'mini',
      x: 20,
      y: 8,
      level: 1,
      targetLevel: 1,
      status: 'ready',
      timer: 0,
      timerTotal: 0,
      invested: 250,
    };
    p.wires.w1 = {
      id: 'w1',
      a: 'b1',
      b: 'exit:novgorod',
      level: 1,
      length: 5,
      status: 'ready',
      targetLevel: 1,
      timer: 0,
      timerTotal: 0,
      invested: 80,
    };
    p.cities.novgorod = { unlocked: true, level: 0, upgrading: null, invested: 0 };

    const h = validateHint(getGoalHint(p, { goal: GOAL, elapsed: 0 }));
    expect(h.title).toBe('Проверьте цепь');
    expect(h.steps[0]).toEqual({ text: 'Стройка станции завершена', done: true });
  });
});

describe('getGoalHint — новые рынки и гонка за миллионом', () => {
  it('эпоха 4, Новгород загружен на 100%: предлагаем Светлогорск', () => {
    const state = maxEraPlasmaState({ cash: 500_000 });
    const h = hintOf(state);
    expect(h.title).toBe('Новый рынок: Светлогорск');
    expect(h.tone).toBe('cyan');
    expect(h.text).toContain('Светлогорск');
    expect(h.text).toMatch(/загружена на 100%/);
    const steps = stepsPlain(h);
    expect(steps.some((s) => /Города/.test(s.text))).toBe(true);
    expect(steps.some((s) => s.text === 'Купите город за $7 500' && s.done === false)).toBe(true);
    expect(steps.some((s) => /кабель/.test(s.text) && /Светлогорск/.test(s.text))).toBe(true);
    expect(h.progress).toBe(1);
  });

  it('после покупки Светлогорска и при достатке денег: предлагаем Медногорск', () => {
    const state = maxEraPlasmaState({ cash: 500_000 });
    act(state, { type: 'buy_city', city: 'svetlogorsk' });
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).toBe('Новый рынок: Медногорск');
    expect(h.text).toContain('Медногорск');
    expect(plain(h.text)).toContain('$40 000');
    expect(h.text).not.toMatch(/загружена/);
    expect(stepsPlain(h).some((s) => s.text === 'Купите город за $40 000')).toBe(true);
  });

  it('города не по карману и ёмкости хватает: переходим к «Гонке за миллионом»', () => {
    const state = maxEraPlasmaState({ cash: 500_000 });
    act(state, { type: 'buy_city', city: 'svetlogorsk' });
    const p = state.players.p1;
    p.cash = 1000;
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).toBe('Гонка за миллионом');
    expect(h.tone).toBe('amber');
    expect(h.icon).toBe('goal');
    expect(h.text).toMatch(/^До цели \$/);
    expect(h.steps[1]).toEqual({ text: 'Улучшите плазменную станцию до V уровня', done: false });
    const steps = stepsPlain(h);
    expect(steps[2]).toEqual({ text: 'Купите и подключите Медногорск ($40 000)', done: false });
    expect(steps[0].text).toMatch(/^Накопите \$99[89] \d{3} до цели$/);
    expect(steps[0].done).toBe(false);
    expect(h.progress).toBeGreaterThan(0);
    expect(h.progress).toBeLessThan(0.01);
  });

  it('эпоха 4 без плазмы: «Гонка за миллионом» советует построить плазменную станцию', () => {
    const state = freshState(50_000);
    const p = state.players.p1;
    p.era = 4;
    p.researched = [true, true, true, true, true];
    // Все города уже куплены (уровень 1), иначе подсказка звала бы покупать город.
    for (const city of CITIES) {
      p.cities[city.id] = { unlocked: true, level: 1, upgrading: null, invested: 0 };
    }
    act(state, { type: 'build', building: 'mini', x: 20, y: 8 }); // b1
    tickGame(state, 6.1);
    act(state, { type: 'wire', a: 'b1', b: 'exit:novgorod' });
    tickGame(state, 0.2);

    const h = hintOf(state);
    expect(h.title).toBe('Гонка за миллионом');
    expect(h.text).toContain('Постройте плазменную станцию');
    expect(h.text).toMatch(/^До цели \$/);
    const steps = stepsPlain(h);
    expect(steps[0].done).toBe(false);
    expect(steps[0].text).toMatch(/^Накопите \$9[45]\d \d{3} до цели$/);
    expect(steps[1]).toEqual({ text: 'Постройте плазменную станцию ($180 000)', done: false });
    expect(steps[2]).toEqual({ text: 'Улучшайте города и кабели под нагрузку', done: false });
    expect(h.progress).toBeGreaterThan(0.04);
    expect(h.progress).toBeLessThan(0.06);
  });

  it('продвинутая империя: плазма V, все города V — остаётся только накопить остаток', () => {
    const state = maxEraPlasmaState({ cash: 500_000 });
    const p = state.players.p1;
    p.buildings.b1.level = MAX_LEVEL;
    p.buildings.b1.targetLevel = MAX_LEVEL;
    for (const city of CITIES) {
      p.cities[city.id] = { unlocked: true, level: MAX_LEVEL, upgrading: null, invested: 0 };
    }
    p.cash = 900_000;
    tickGame(state, 0.1);

    const h = hintOf(state);
    expect(h.title).toBe('Гонка за миллионом');
    expect(h.tone).toBe('amber');
    expect(h.text).toContain('плазму');
    expect(h.progress).toBeGreaterThan(0.89);
    expect(h.progress).toBeLessThan(0.93);
    expect(stepsPlain(h)).toHaveLength(3);
    expect(h.steps[0].done).toBe(false);
    expect(stepsPlain(h)[0].text).toMatch(/^Накопите \$99 \d{3} до цели$/);
    expect(h.steps[1]).toEqual({ text: 'Плазменные станции уже на V уровне', done: true });
    expect(h.steps[2]).toEqual({ text: 'Города и кабели уже на максимуме', done: true });
  });

  it('все эпохи открыты, но сеть не подключена: сначала всё равно подключаем станцию', () => {
    const state = freshState(500_000);
    const p = state.players.p1;
    p.era = 4;
    p.researched = [true, true, true, true, true];
    act(state, { type: 'build', building: 'plasma', x: 20, y: 8 });
    tickGame(state, 80.5);

    const h = hintOf(state);
    expect(h.title).toBe('Подключите станцию к Новгороду');
  });
});

describe('getGoalHint — завершённый матч', () => {
  it('победа (реальный движок): «Победа!»', () => {
    const state = freshState(GOAL);
    tickGame(state, 0.1);
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe('p1');

    const h = hintOf(state);
    expect(h.title).toBe('Победа!');
    expect(h.tone).toBe('green');
    expect(h.progress).toBe(1);
    expect(stepsPlain(h).some((s) => s.done && /\$1 000 000/.test(s.text))).toBe(true);
  });

  it('поражение: «Матч завершён» со ссылкой на реванш', () => {
    const self = createPlayerState(P1);
    const snap = {
      goal: GOAL,
      elapsed: 2400,
      status: 'finished',
      winnerId: 'bot-1',
      self,
    };
    const h = validateHint(getGoalHint(self, snap));
    expect(h.title).toBe('Матч завершён');
    expect(h.tone).toBe('orange');
    expect(stepsPlain(h).some((s) => /реванш/i.test(s.text))).toBe(true);
  });
});

describe('getGoalHint — устойчивость и границы', () => {
  it('никогда не падает и возвращает валидную подсказку на неполных данных', () => {
    const cases = [
      [undefined, undefined],
      [null, null],
      [{}, {}],
      [{ buildings: null, wires: 'oops', cities: 42, era: 'x', cash: NaN }, null],
      [null, { self: { id: 'p9', cash: 100 } }],
      [{ cash: 500 }, { goal: 500_000, elapsed: 10, status: 'playing' }],
      [{ buildings: { b1: { type: 'mini', x: 0, y: 0, level: 'bad' } } }, {}],
      [{ buildings: { b1: { type: 'unknown' } }, wires: { w1: null }, power: null }, { goal: 'nope' }],
      [
        {
          buildings: { b1: { type: 'mini', x: 1, y: 1, level: 1, status: 'ready' } },
          wires: { w1: { a: 'b1', b: 'exit:novgorod' } },
        },
        { elapsed: -5 },
      ],
      [{ buildings: [], wires: [], cities: [], era: 99, cash: 2_000_000 }, { goal: -1, status: 'weird' }],
      [{ era: 4, buildings: { b1: { type: 'plasma', level: 5 } }, cities: { novgorod: { unlocked: true, level: 5 } } }, { goal: GOAL }],
    ];

    for (const [self, snap] of cases) {
      const h = validateHint(getGoalHint(self, snap));
      expect(h.tone).toBeTruthy();
    }
  });

  it('пустой self без снапшота: осмысленная стартовая подсказка', () => {
    const h = validateHint(getGoalHint({}, null));
    expect(h.title).toBe('Постройте первую станцию');
  });

  it('дружелюбная перегрузка: getGoalHint(снапшот) без второго аргумента', () => {
    const snap = buildSnapshot(freshState(), 'p1');
    const h = validateHint(getGoalHint(snap));
    expect(h.title).toBe('Постройте первую станцию');
  });

  it('неполный self с готовой станцией и городом в снапшоте: использует snapshot.self', () => {
    const self = createPlayerState(P1);
    self.buildings.b1 = {
      id: 'b1',
      type: 'mini',
      x: 20,
      y: 8,
      level: 1,
      targetLevel: 1,
      status: 'ready',
      timer: 0,
      timerTotal: 0,
      invested: 250,
    };
    const h = validateHint(getGoalHint(null, { goal: GOAL, elapsed: 0, self }));
    expect(h.title).toBe('Подключите станцию к Новгороду');
  });

  it('названия эпох в подсказке исследования соответствуют ERAS', () => {
    const state = playToResearchReady();
    const next = ERAS[1];
    const h = hintOf(state);
    expect(h.title).toBe(`Откройте «${next.name}»`);
    expect(h.title.length).toBeLessThanOrEqual(38);
  });
});

/* ────────────────────────────── sound.js ────────────────────────────── */

function createFakeAudio() {
  const holder = { created: 0, last: null };

  class FakeParam {
    constructor(value = 0) {
      this.value = value;
    }
    setValueAtTime(v) {
      this.value = v;
    }
    exponentialRampToValueAtTime(v) {
      this.value = v;
    }
    linearRampToValueAtTime(v) {
      this.value = v;
    }
    setTargetAtTime(v) {
      this.value = v;
    }
    cancelScheduledValues() {}
    cancelAndHoldAtTime() {}
  }

  class FakeNode {
    constructor() {
      this.targets = [];
    }
    connect(target) {
      this.targets.push(target);
      return target;
    }
    disconnect() {}
  }

  class FakeGain extends FakeNode {
    constructor() {
      super();
      this.gain = new FakeParam(1);
    }
  }

  class FakeOscillator extends FakeNode {
    constructor(inst) {
      super();
      this.frequency = new FakeParam(440);
      this.detune = new FakeParam(0);
      this.type = 'sine';
      this.started = null;
      this.stopped = null;
      inst.oscCount += 1;
    }
    start(t) {
      this.started = t;
    }
    stop(t) {
      this.stopped = t;
    }
  }

  class FakeBufferSource extends FakeNode {
    constructor(inst) {
      super();
      this.buffer = null;
      this.started = null;
      this.stopped = null;
      inst.bufferSourceCount += 1;
    }
    start(t, offset) {
      this.started = [t, offset];
    }
    stop(t) {
      this.stopped = t;
    }
  }

  class FakeBiquadFilter extends FakeNode {
    constructor() {
      super();
      this.type = 'lowpass';
      this.frequency = new FakeParam(350);
      this.Q = new FakeParam(1);
    }
  }

  class FakeCompressor extends FakeNode {
    constructor(inst) {
      super();
      this.threshold = new FakeParam(-24);
      this.knee = new FakeParam(30);
      this.ratio = new FakeParam(12);
      this.attack = new FakeParam(0.003);
      this.release = new FakeParam(0.25);
      inst.compressor = this;
      inst.compressorCreated += 1;
    }
  }

  class FakeAudioContext {
    constructor() {
      holder.created += 1;
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.state = 'suspended';
      this.destination = { fake: 'destination' };
      this.gains = [];
      this.oscCount = 0;
      this.bufferSourceCount = 0;
      this.compressorCreated = 0;
      this.compressor = null;
      holder.last = this;
    }
    createGain() {
      const node = new FakeGain();
      this.gains.push(node);
      return node;
    }
    createOscillator() {
      return new FakeOscillator(this);
    }
    createBufferSource() {
      return new FakeBufferSource(this);
    }
    createBiquadFilter() {
      return new FakeBiquadFilter();
    }
    createDynamicsCompressor() {
      return new FakeCompressor(this);
    }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { numberOfChannels: channels, length, sampleRate, getChannelData: () => data };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
  }

  holder.Ctor = FakeAudioContext;
  return holder;
}

describe('sound.js — безопасный WebAudio-синтезатор', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('экспортирует полный список звуков и не требует WebAudio', async () => {
    vi.resetModules();
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);

    const sound = await import('@/lib/sound.js');
    expect(sound.SOUND_NAMES).toEqual([
      'click',
      'hover',
      'place',
      'wire',
      'upgrade',
      'demolish',
      'research',
      'cash',
      'error',
      'win',
      'lose',
      'peak',
      'join',
      'start',
    ]);
    expect(Object.isFrozen(sound.SOUND_NAMES)).toBe(true);
    expect(typeof sound.default).toBe('object');
    expect(sound.default.playSound).toBe(sound.playSound);

    // Без AudioContext всё — безопасный no-op.
    expect(sound.isSoundReady()).toBe(false);
    expect(() => sound.initSound()).not.toThrow();
    expect(sound.initSound()).toBe(false);
    for (const name of sound.SOUND_NAMES) {
      expect(sound.playSound(name)).toBe(false);
    }
    expect(sound.playSound('unknown')).toBe(false);
    expect(sound.playSound(null)).toBe(false);
    expect(sound.isSoundEnabled()).toBe(true);
    expect(sound.setSoundVolume(0.4)).toBe(0.4);
    expect(sound.setSoundEnabled(false)).toBe(false);
    expect(sound.setSoundEnabled(true)).toBe(true);
  });

  it('лениво создаёт AudioContext, играет все 14 звуков и уважает громкость/выключение', async () => {
    vi.resetModules();
    const holder = createFakeAudio();
    vi.stubGlobal('AudioContext', holder.Ctor);
    vi.stubGlobal('webkitAudioContext', undefined);

    const sound = await import('@/lib/sound.js');
    // Импорт и настройки не создают контекст.
    expect(holder.created).toBe(0);
    expect(sound.setSoundVolume(5)).toBe(1);
    expect(sound.setSoundVolume(-2)).toBe(0);
    expect(sound.setSoundVolume(0.7)).toBe(0.7);
    expect(sound.setSoundVolume('abc')).toBe(0.7);
    sound.setSoundEnabled(false);
    expect(sound.playSound('click')).toBe(false);
    expect(holder.created).toBe(0);

    // Включили и разбудили по жесту — контекст создаётся один раз.
    sound.setSoundEnabled(true);
    expect(sound.initSound()).toBe(true);
    expect(sound.initSound()).toBe(true);
    expect(holder.created).toBe(1);
    expect(sound.isSoundReady()).toBe(true);

    const inst = holder.last;
    expect(inst.state).toBe('running');
    // Мастер-гейн → компрессор → destination.
    const master = inst.gains[0];
    expect(inst.compressorCreated).toBe(1);
    expect(master.targets).toContain(inst.compressor);
    expect(inst.compressor.targets).toContain(inst.destination);
    expect(master.gain.value).toBeCloseTo(0.7, 5);

    // Каждый звук реально планирует хотя бы один голос.
    for (const name of sound.SOUND_NAMES) {
      inst.currentTime += 2;
      const before = inst.oscCount + inst.bufferSourceCount;
      expect(sound.playSound(name), `звук «${name}» должен играть`).toBe(true);
      expect(inst.oscCount + inst.bufferSourceCount, `звук «${name}» должен создать голос`).toBeGreaterThan(before);
    }
    expect(sound.playSound('unknown')).toBe(false);
    expect(sound.playSound(undefined)).toBe(false);

    // Плавная громкость меняет мастер-гейн, не пересоздавая контекст.
    inst.currentTime += 2;
    expect(sound.setSoundVolume(0.35)).toBe(0.35);
    expect(master.gain.value).toBeCloseTo(0.35, 5);
    expect(holder.created).toBe(1);

    // Выключение — мгновенная тишина и никаких новых голосов.
    inst.currentTime += 2;
    sound.setSoundEnabled(false);
    expect(sound.isSoundEnabled()).toBe(false);
    expect(master.gain.value).toBe(0);
    const oscCount = inst.oscCount;
    inst.currentTime += 2;
    for (const name of sound.SOUND_NAMES) expect(sound.playSound(name)).toBe(false);
    expect(inst.oscCount).toBe(oscCount);
    expect(sound.initSound()).toBe(false);

    // Включение возвращает громкость и звук.
    sound.setSoundEnabled(true);
    expect(master.gain.value).toBeCloseTo(0.35, 5);
    inst.currentTime += 2;
    expect(sound.playSound('click')).toBe(true);

    // Нулевая громкость = тишина без создания голосов.
    sound.setSoundVolume(0);
    const beforeZero = inst.oscCount;
    inst.currentTime += 2;
    expect(sound.playSound('click')).toBe(false);
    expect(inst.oscCount).toBe(beforeZero);
  });

  it('ограничивает частоту одинаковых звуков и полифонию, пропуская приоритетные', async () => {
    vi.resetModules();
    const holder = createFakeAudio();
    vi.stubGlobal('AudioContext', holder.Ctor);
    vi.stubGlobal('webkitAudioContext', undefined);

    const sound = await import('@/lib/sound.js');
    expect(sound.initSound()).toBe(true);
    const inst = holder.last;
    inst.currentTime = 100;

    // Частота одинаковых звуков.
    expect(sound.playSound('click')).toBe(true);
    expect(sound.playSound('click')).toBe(false); // слишком рано
    inst.currentTime += 0.1;
    expect(sound.playSound('click')).toBe(true);

    // Заполняем полифонию 8 не-приоритетными событиями одновременно.
    inst.currentTime = 200;
    const nonPriority = ['place', 'wire', 'upgrade', 'demolish', 'cash', 'join', 'click', 'hover'];
    for (const name of nonPriority) {
      expect(sound.playSound(name), `первый «${name}» проходит`).toBe(true);
    }
    // hover (0.062 с) успевает замолчать, click (0.085 с) ещё звучит.
    inst.currentTime = 200.07;
    expect(sound.playSound('hover')).toBe(true); // снова 8 активных событий
    inst.currentTime = 200.08;
    expect(sound.playSound('click')).toBe(false); // лимит полифонии
    // Приоритетный звук проходит даже при заполненной полифонии.
    expect(sound.playSound('win')).toBe(true);
  });
});
