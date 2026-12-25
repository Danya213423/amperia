import { describe, expect, it } from 'vitest';
import { computePower } from '../shared/power.js';
import {
  PEAK_CYCLE,
  PEAK_DURATION,
  PEAK_MULTIPLIER,
  getCityCapacity,
  getGeneratorBaseOutput,
  getPeakInfo,
  getWireCapacity,
} from '../shared/config.js';

/* ────────────────────────── Вспомогательные билдеры ────────────────────────── */

const building = (type, level = 1, extra = {}) => ({
  type,
  level,
  status: level >= 1 ? 'ready' : 'building',
  ...extra,
});

const city = (level = 1, extra = {}) => ({
  unlocked: true,
  level,
  upgrading: null,
  invested: 0,
  ...extra,
});

const wire = (a, b, level = 1, extra = {}) => ({
  a,
  b,
  level,
  status: 'ready',
  ...extra,
});

/** Простая сеть: мини-станция + N аккумуляторов + выход в Новгород. */
function miniWithBatteries(batteryCount, { wireLevel = 1 } = {}) {
  const buildings = { b1: building('mini', 1) };
  const wires = { wExit: wire('b1', 'exit:novgorod', wireLevel) };
  for (let i = 0; i < batteryCount; i += 1) {
    const id = `b${i + 2}`;
    buildings[id] = building('battery', 1);
    wires[`wB${i + 1}`] = wire('b1', id, wireLevel);
  }
  return {
    buildings,
    wires,
    cities: { novgorod: city(1) },
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

/* ────────────────────────────────── Тесты ────────────────────────────────── */

describe('computePower — пустая сеть и базовый расчёт', () => {
  it('1. Пустая сеть: все нули, components [], предупреждений нет', () => {
    const empty = computePower({});
    expect(empty).toEqual({
      potentialKw: 0,
      deliveredKw: 0,
      baseKw: 0,
      generatorCount: 0,
      batteryCount: 0,
      effectiveBatteries: 0,
      totalBatteries: 0,
      exitCapacityKw: 0,
      baseRevenuePerSec: 0,
      peakMultiplier: 1,
      revenuePerSec: 0,
      deliveredByCity: {},
      wireLoads: {},
      components: [],
      warnings: [],
    });

    // Пустые коллекции и отсутствующие поля ведут себя так же.
    expect(computePower({ buildings: {}, wires: {}, cities: {} })).toEqual(empty);
    expect(computePower({ buildings: undefined, wires: null, cities: undefined })).toEqual(empty);

    // Даже в пик пустая сеть не приносит дохода, но множитель пика отражается.
    const atPeak = computePower({}, 75);
    expect(atPeak.peakMultiplier).toBe(PEAK_MULTIPLIER);
    expect(atPeak.revenuePerSec).toBe(0);
    expect(atPeak.components).toEqual([]);
  });

  it('2. Один мини-генератор + выход: 10 кВт → $1.2/с, полный PowerInfo и компонент', () => {
    const player = {
      buildings: { b1: building('mini', 1) },
      wires: { w1: wire('b1', 'exit:novgorod', 1) },
      cities: { novgorod: city(1) },
    };

    const result = computePower(player);

    expect(result.potentialKw).toBe(10);
    expect(result.deliveredKw).toBe(10);
    expect(result.baseKw).toBe(10);
    expect(result.generatorCount).toBe(1);
    expect(result.batteryCount).toBe(0);
    expect(result.effectiveBatteries).toBe(0);
    expect(result.totalBatteries).toBe(0);
    expect(result.exitCapacityKw).toBe(250);
    expect(result.baseRevenuePerSec).toBeCloseTo(1.2, 10);
    expect(result.peakMultiplier).toBe(1);
    expect(result.revenuePerSec).toBeCloseTo(1.2, 10);
    expect(result.deliveredByCity).toEqual({ novgorod: 10 });
    expect(result.warnings).toEqual([]);

    expect(result.components).toHaveLength(1);
    const comp = result.components[0];
    expect(comp).toMatchObject({
      id: 'c0',
      nodeIds: ['b1', 'exit:novgorod'],
      generatorIds: ['b1'],
      batteryIds: [],
      exitIds: ['exit:novgorod'],
      baseKw: 10,
      potentialKw: 10,
      capacityKw: 250,
      deliveredKw: 10,
      effectiveBatteries: 0,
      totalBatteries: 0,
    });
    expect(comp.baseRevenuePerSec).toBeCloseTo(1.2, 10);
    expect(comp.revenuePerSec).toBeCloseTo(1.2, 10);

    // 10 кВт × $0.12 = $1.2/с; ровно тот же результат при тарифе города из конфига.
    expect(result.baseRevenuePerSec).toBeCloseTo(10 * 0.12, 10);
  });
});

describe('computePower — аккумуляторы', () => {
  it('3. Один аккумулятор даёт ×2, два — ×4 (потолок на генератор)', () => {
    const one = computePower(miniWithBatteries(1));
    expect(one.potentialKw).toBe(20);
    expect(one.baseKw).toBe(10);
    expect(one.deliveredKw).toBe(20);
    expect(one.batteryCount).toBe(1);
    expect(one.effectiveBatteries).toBe(1);
    expect(one.totalBatteries).toBe(1);
    expect(one.baseRevenuePerSec).toBeCloseTo(20 * 0.12, 10);
    expect(one.deliveredByCity).toEqual({ novgorod: 20 });
    expect(one.warnings).toEqual([]);

    const two = computePower(miniWithBatteries(2));
    expect(two.potentialKw).toBe(40);
    expect(two.baseKw).toBe(10);
    expect(two.deliveredKw).toBe(40);
    expect(two.batteryCount).toBe(2);
    expect(two.effectiveBatteries).toBe(2);
    expect(two.totalBatteries).toBe(2);
    expect(two.baseRevenuePerSec).toBeCloseTo(40 * 0.12, 10);
    expect(two.deliveredByCity).toEqual({ novgorod: 40 });
    expect(two.warnings).toEqual([]);

    expect(two.components[0].potentialKw).toBe(40);
    expect(two.components[0].effectiveBatteries).toBe(2);
    expect(two.components[0].totalBatteries).toBe(2);
  });

  it('4. Нечётное число аккумуляторов: сильнейший генератор получает 2, следующий — 1', () => {
    // Паровая (50) и мини (10), три аккумулятора.
    // Паровая получает 2 (×4 = 200), мини — 1 (×2 = 20). Итого 220, а не 50 + 40 и не 200 + 40.
    const player = {
      buildings: {
        b1: building('steam', 1),
        b2: building('mini', 1),
        b3: building('battery', 1),
        b4: building('battery', 1),
        b5: building('battery', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 7),
        w2: wire('b2', 'b3', 7),
        w3: wire('b3', 'b4', 7),
        w4: wire('b4', 'b5', 7),
        w5: wire('b1', 'exit:novgorod', 7),
      },
      cities: { novgorod: city(1) },
    };

    const result = computePower(player);
    expect(result.baseKw).toBe(60);
    expect(result.potentialKw).toBe(220);
    expect(result.deliveredKw).toBe(220);
    expect(result.baseRevenuePerSec).toBeCloseTo(220 * 0.12, 10);
    expect(result.generatorCount).toBe(2);
    expect(result.batteryCount).toBe(3);
    expect(result.effectiveBatteries).toBe(3);
    expect(result.totalBatteries).toBe(3);
    expect(result.deliveredByCity).toEqual({ novgorod: 220 });
    expect(result.warnings).toEqual([]);
    expect(result.components).toHaveLength(1);
    expect(result.components[0].generatorIds).toEqual(['b1', 'b2']);
    expect(result.components[0].batteryIds).toEqual(['b3', 'b4', 'b5']);
    expect(result.components[0].potentialKw).toBe(220);
  });

  it('5. Равная базовая мощность: аккумулятор достаётся генератору с меньшим id (наблюдаемо на узком кабеле)', () => {
    // b2 и b3 — одинаковые плазменные станции (600). Аккумулятор должен уйти b2 (id меньше).
    // У b2 узкий собственный кабель к выходу (150), у b3 — широкий (level 7).
    // Если аккумулятор у b2: b2 даёт максимум 150 в выход (потолок кабеля), b3 — 600. Итого 750.
    // Если бы аккумулятор ушёл b3: b2 дал бы 150, b3 — 1200. Итого 1350.
    const player = {
      buildings: {
        b2: building('plasma', 1),
        b3: building('plasma', 1),
        b4: building('battery', 1),
      },
      wires: {
        w1: wire('b2', 'exit:atomgrad', 1), // 150 кВт
        w2: wire('b3', 'exit:atomgrad', 7), // 26 000 кВт
        w3: wire('b2', 'b4', 7), // только для связности аккумулятора
      },
      cities: { atomgrad: city(1) },
    };

    const result = computePower(player);
    expect(result.baseKw).toBe(1200);
    expect(result.potentialKw).toBe(1800);
    expect(result.deliveredKw).toBe(750);
    expect(result.deliveredByCity).toEqual({ atomgrad: 750 });
    expect(result.baseRevenuePerSec).toBeCloseTo(750 * 0.3, 10);
    expect(result.effectiveBatteries).toBe(1);
    expect(result.components[0].generatorIds).toEqual(['b2', 'b3']);
    expect(result.components[0].potentialKw).toBe(1800);
    expect(result.components[0].deliveredKw).toBe(750);
  });

  it('6. Лишние аккумуляторы: effective = min(B, 2G), warning WASTED_BATTERIES', () => {
    const withExcess = computePower(miniWithBatteries(3));
    expect(withExcess.baseKw).toBe(10);
    expect(withExcess.potentialKw).toBe(40); // только 2 из 3 работают
    expect(withExcess.deliveredKw).toBe(40);
    expect(withExcess.batteryCount).toBe(3);
    expect(withExcess.effectiveBatteries).toBe(2);
    expect(withExcess.totalBatteries).toBe(3);
    expect(withExcess.warnings).toHaveLength(1);
    expect(withExcess.warnings[0].code).toBe('WASTED_BATTERIES');
    expect(withExcess.warnings[0].text).toContain('Лишние аккумуляторы не работают');
    expect(withExcess.components[0].effectiveBatteries).toBe(2);
    expect(withExcess.components[0].totalBatteries).toBe(3);

    // Аккумуляторы без единого готового генератора — все лишние.
    const noGenerators = computePower({
      buildings: {
        b1: building('mini', 0), // ещё строится
        b2: building('battery', 1),
        b3: building('battery', 1),
      },
      wires: { w1: wire('b1', 'b2', 1), w2: wire('b1', 'b3', 1) },
      cities: {},
    });
    expect(noGenerators.generatorCount).toBe(0);
    expect(noGenerators.batteryCount).toBe(2);
    expect(noGenerators.effectiveBatteries).toBe(0);
    expect(noGenerators.totalBatteries).toBe(2);
    expect(noGenerators.potentialKw).toBe(0);
    expect(noGenerators.deliveredKw).toBe(0);
    expect(noGenerators.warnings).toHaveLength(1);
    expect(noGenerators.warnings[0].code).toBe('WASTED_BATTERIES');
    expect(noGenerators.warnings[0].text).toContain('Лишние аккумуляторы не работают');
  });
});

describe('computePower — кабели, выходы и приоритет тарифа', () => {
  it('7. Ограничение кабеля: поток режется пропускной способностью текущего уровня', () => {
    // Паровая 50 × 4 (2 аккумулятора) = 200 кВт, но кабель к Новгороду level 1 = 150 кВт.
    const make = (exitWireLevel) => ({
      buildings: {
        b1: building('steam', 1),
        b2: building('battery', 1),
        b3: building('battery', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 7),
        w2: wire('b1', 'b3', 7),
        w3: wire('b1', 'exit:novgorod', exitWireLevel, {
          status: 'upgrading',
          targetLevel: exitWireLevel + 1,
        }),
      },
      cities: { novgorod: city(1) },
    });

    expect(getWireCapacity(1)).toBe(150);
    const limited = computePower(make(1));
    expect(limited.potentialKw).toBe(200);
    expect(limited.baseKw).toBe(50);
    expect(limited.deliveredKw).toBe(150);
    expect(limited.exitCapacityKw).toBe(250);
    expect(limited.baseRevenuePerSec).toBeCloseTo(150 * 0.12, 10);
    expect(limited.deliveredByCity).toEqual({ novgorod: 150 });
    expect(limited.components[0].deliveredKw).toBe(150);
    expect(limited.components[0].capacityKw).toBe(250);

    // Во время улучшения используется текущий уровень (2 → 400 кВт), этого хватает для 200 кВт.
    const upgraded = computePower(make(2));
    expect(upgraded.potentialKw).toBe(200);
    expect(upgraded.deliveredKw).toBe(200);
    expect(upgraded.baseRevenuePerSec).toBeCloseTo(200 * 0.12, 10);
    expect(upgraded.deliveredByCity).toEqual({ novgorod: 200 });
    expect(upgraded.components[0].deliveredKw).toBe(200);
  });

  it('8. Несколько кабелей и выходов: дорогой выход заполняется первым, остаток — дешёвому', () => {
    // Плазма 600 → трансформатор (широкий кабель 400) → два выхода по узкому кабелю 150.
    // Дорогой Светлогорск ($0.16) получает 150, Новгород ($0.12) — оставшиеся 150.
    const player = {
      buildings: {
        b1: building('plasma', 1),
        b2: building('transformer', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 2), // 400
        w2: wire('b2', 'exit:novgorod', 1), // 150
        w3: wire('b2', 'exit:svetlogorsk', 1), // 150
      },
      cities: {
        novgorod: city(1),
        svetlogorsk: city(1),
      },
    };

    expect(getWireCapacity(2)).toBe(400);
    const result = computePower(player);
    expect(result.potentialKw).toBe(600);
    expect(result.baseKw).toBe(600);
    expect(result.deliveredKw).toBe(300);
    expect(result.exitCapacityKw).toBe(250 + 900);
    expect(result.deliveredByCity).toEqual({ novgorod: 150, svetlogorsk: 150 });
    expect(result.baseRevenuePerSec).toBeCloseTo(150 * 0.16 + 150 * 0.12, 10);
    expect(result.revenuePerSec).toBeCloseTo(42, 10);
    expect(result.generatorCount).toBe(1);
    expect(result.components).toHaveLength(1);
    expect(result.components[0].nodeIds).toEqual([
      'b1',
      'b2',
      'exit:novgorod',
      'exit:svetlogorsk',
    ]);
    expect(result.components[0].exitIds).toEqual(['exit:novgorod', 'exit:svetlogorsk']);
    expect(result.components[0].capacityKw).toBe(1150);
    expect(result.components[0].deliveredKw).toBe(300);
    expect(result.components[0].baseRevenuePerSec).toBeCloseTo(42, 10);
  });

  it('9. Инкрементальный max-flow: после добавления дешёвого выхода поток перемаршрутизируется по остаточным рёбрам', () => {
    // Два генератора (по 600) с узкими «входными» кабелями по 150 к узлам b3/b4.
    // b3 соединён с b5 (A) и b6 (B); b4 — только с b5 (A).
    // Дорогой выход (svetlogorsk) висит на A через кабель 150, дешёвый (novgorod) — на B через 150.
    //
    // Сначала добавляется svetlogorsk: поток 150 идёт, например, b1→b3→A→svetlogorsk.
    // Затем добавляется novgorod: прямой путь от b1 к B занят, но остаточное ребро A→b3
    // позволяет перебросить b1 на B, а b2→b4→A забирает освободившийся выход A.
    // Без корректных обратных рёбер итог был бы 150 вместо 300.
    const player = {
      buildings: {
        b1: building('plasma', 1),
        b2: building('plasma', 1),
        b3: building('transformer', 1),
        b4: building('transformer', 1),
        b5: building('transformer', 1),
        b6: building('transformer', 1),
      },
      wires: {
        w1: wire('b1', 'b3', 1),
        w2: wire('b2', 'b4', 1),
        w3: wire('b3', 'b5', 1),
        w4: wire('b3', 'b6', 1),
        w5: wire('b4', 'b5', 1),
        w6: wire('b5', 'exit:svetlogorsk', 1),
        w7: wire('b6', 'exit:novgorod', 1),
      },
      cities: {
        novgorod: city(1),
        svetlogorsk: city(1),
      },
    };

    const result = computePower(player);
    expect(result.potentialKw).toBe(1200);
    expect(result.deliveredKw).toBe(300);
    expect(result.deliveredByCity).toEqual({ novgorod: 150, svetlogorsk: 150 });
    expect(result.baseRevenuePerSec).toBeCloseTo(150 * 0.16 + 150 * 0.12, 10);
    expect(result.components).toHaveLength(1);
    expect(result.components[0].deliveredKw).toBe(300);
    expect(result.components[0].capacityKw).toBe(1150);
  });

  it('10. Полная цепочка тарифов: atomgrad → mednogorsk → svetlogorsk → novgorod', () => {
    // Плазма V (3000) × 4 (2 аккумулятора) = 12 000 кВт.
    // Суммарная ёмкость выходов: 6000 + 2500 + 900 + 250 = 9650 кВт.
    const player = {
      buildings: {
        b1: building('plasma', 5),
        b2: building('battery', 1),
        b3: building('battery', 1),
        b4: building('transformer', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 7),
        w2: wire('b1', 'b3', 7),
        w3: wire('b1', 'b4', 7),
        w4: wire('b4', 'exit:novgorod', 7),
        w5: wire('b4', 'exit:svetlogorsk', 7),
        w6: wire('b4', 'exit:mednogorsk', 7),
        w7: wire('b4', 'exit:atomgrad', 7),
      },
      cities: {
        novgorod: city(1),
        svetlogorsk: city(1),
        mednogorsk: city(1),
        atomgrad: city(1),
      },
    };

    expect(getGeneratorBaseOutput('plasma', 5)).toBe(3000);
    const result = computePower(player);
    expect(result.baseKw).toBe(3000);
    expect(result.potentialKw).toBe(12000);
    expect(result.deliveredKw).toBe(9650);
    expect(result.exitCapacityKw).toBe(9650);
    expect(result.deliveredByCity).toEqual({
      novgorod: 250,
      svetlogorsk: 900,
      mednogorsk: 2500,
      atomgrad: 6000,
    });
    const expectedRevenue = 6000 * 0.3 + 2500 * 0.22 + 900 * 0.16 + 250 * 0.12;
    expect(expectedRevenue).toBeCloseTo(2524, 6);
    expect(result.baseRevenuePerSec).toBeCloseTo(expectedRevenue, 8);
    expect(result.revenuePerSec).toBeCloseTo(expectedRevenue, 8);
    expect(result.components[0].deliveredKw).toBe(9650);
    expect(result.components[0].exitIds).toEqual([
      'exit:atomgrad',
      'exit:mednogorsk',
      'exit:novgorod',
      'exit:svetlogorsk',
    ]);
    expect(result.components[0].capacityKw).toBe(9650);
    expect(result.components[0].baseRevenuePerSec).toBeCloseTo(expectedRevenue, 8);
    expect(result.warnings).toEqual([]);
  });
});

describe('computePower — пик спроса', () => {
  it('11. Пик ×1.5 применяется к revenuePerSec и components[].revenuePerSec, но не к baseRevenuePerSec', () => {
    const player = miniWithBatteries(1); // 20 кВт × $0.12 = $2.4/с без пика
    const baseRevenue = 20 * 0.12;

    const normal = computePower(player);
    expect(normal.peakMultiplier).toBe(1);
    expect(normal.baseRevenuePerSec).toBeCloseTo(baseRevenue, 10);
    expect(normal.revenuePerSec).toBeCloseTo(baseRevenue, 10);
    expect(normal.components[0].baseRevenuePerSec).toBeCloseTo(baseRevenue, 10);
    expect(normal.components[0].revenuePerSec).toBeCloseTo(baseRevenue, 10);

    const peakStart = PEAK_CYCLE - PEAK_DURATION; // 70
    const atPeakStart = computePower(player, peakStart);
    expect(getPeakInfo(peakStart).active).toBe(true);
    expect(atPeakStart.peakMultiplier).toBe(PEAK_MULTIPLIER);
    expect(atPeakStart.potentialKw).toBe(20);
    expect(atPeakStart.deliveredKw).toBe(20);
    expect(atPeakStart.baseRevenuePerSec).toBeCloseTo(baseRevenue, 10);
    expect(atPeakStart.revenuePerSec).toBeCloseTo(baseRevenue * 1.5, 10);
    expect(atPeakStart.components[0].baseRevenuePerSec).toBeCloseTo(baseRevenue, 10);
    expect(atPeakStart.components[0].revenuePerSec).toBeCloseTo(baseRevenue * 1.5, 10);

    // Конец пика и начало следующего цикла.
    expect(computePower(player, 69.999).peakMultiplier).toBe(1);
    expect(computePower(player, 89.999).peakMultiplier).toBe(1.5);
    expect(computePower(player, 89.999).revenuePerSec).toBeCloseTo(baseRevenue * 1.5, 10);
    expect(computePower(player, PEAK_CYCLE).peakMultiplier).toBe(1);
    expect(computePower(player, PEAK_CYCLE + peakStart + 5).peakMultiplier).toBe(1.5);
    expect(computePower(player, PEAK_CYCLE * 2 + 10).peakMultiplier).toBe(1);
    expect(computePower(player, PEAK_CYCLE * 2 + peakStart).revenuePerSec).toBeCloseTo(
      baseRevenue * 1.5,
      10,
    );
  });
});

describe('computePower — компоненты и устойчивость', () => {
  it('12. Несколько компонент: аккумуляторы не помогают чужим компонентам, изолированный узел — отдельный компонент', () => {
    const player = {
      buildings: {
        b1: building('steam', 1), // 50 кВт в компоненте с аккумулятором → 100
        b2: building('battery', 1), // только в компоненте b1
        b3: building('plasma', 1), // 600 кВт, без аккумуляторов
        b5: building('transformer', 1), // изолированный узел
      },
      wires: {
        w1: wire('b1', 'b2', 1),
        w2: wire('b1', 'exit:novgorod', 1),
        w3: wire('b3', 'exit:svetlogorsk', 7),
      },
      cities: {
        novgorod: city(1),
        svetlogorsk: city(1),
      },
    };

    const result = computePower(player);

    expect(result.baseKw).toBe(650);
    expect(result.potentialKw).toBe(700);
    expect(result.deliveredKw).toBe(700);
    expect(result.generatorCount).toBe(2);
    expect(result.batteryCount).toBe(1);
    expect(result.effectiveBatteries).toBe(1);
    expect(result.totalBatteries).toBe(1);
    expect(result.exitCapacityKw).toBe(1150);
    expect(result.baseRevenuePerSec).toBeCloseTo(100 * 0.12 + 600 * 0.16, 10);
    expect(result.revenuePerSec).toBeCloseTo(12 + 96, 10);
    expect(result.deliveredByCity).toEqual({ novgorod: 100, svetlogorsk: 600 });
    expect(result.warnings).toEqual([]);

    expect(result.components.map((c) => c.id)).toEqual(['c0', 'c1', 'c2']);

    const [first, second, third] = result.components;
    expect(first).toMatchObject({
      id: 'c0',
      nodeIds: ['b1', 'b2', 'exit:novgorod'],
      generatorIds: ['b1'],
      batteryIds: ['b2'],
      exitIds: ['exit:novgorod'],
      baseKw: 50,
      potentialKw: 100,
      capacityKw: 250,
      deliveredKw: 100,
      effectiveBatteries: 1,
      totalBatteries: 1,
    });
    expect(first.baseRevenuePerSec).toBeCloseTo(12, 10);
    expect(first.revenuePerSec).toBeCloseTo(12, 10);

    expect(second).toMatchObject({
      id: 'c1',
      nodeIds: ['b3', 'exit:svetlogorsk'],
      generatorIds: ['b3'],
      batteryIds: [],
      exitIds: ['exit:svetlogorsk'],
      baseKw: 600,
      potentialKw: 600,
      capacityKw: 900,
      deliveredKw: 600,
      effectiveBatteries: 0,
      totalBatteries: 0,
    });
    expect(second.baseRevenuePerSec).toBeCloseTo(96, 10);
    expect(second.revenuePerSec).toBeCloseTo(96, 10);

    expect(third).toMatchObject({
      id: 'c2',
      nodeIds: ['b5'],
      generatorIds: [],
      batteryIds: [],
      exitIds: [],
      baseKw: 0,
      potentialKw: 0,
      capacityKw: 0,
      deliveredKw: 0,
      effectiveBatteries: 0,
      totalBatteries: 0,
    });
    expect(third.baseRevenuePerSec).toBe(0);
    expect(third.revenuePerSec).toBe(0);

    // Пик применяется к каждой компоненте отдельно и к итогу.
    const atPeak = computePower(player, 75);
    expect(atPeak.peakMultiplier).toBe(1.5);
    expect(atPeak.baseRevenuePerSec).toBeCloseTo(108, 10);
    expect(atPeak.revenuePerSec).toBeCloseTo(162, 10);
    expect(atPeak.components[0].baseRevenuePerSec).toBeCloseTo(12, 10);
    expect(atPeak.components[0].revenuePerSec).toBeCloseTo(18, 10);
    expect(atPeak.components[1].baseRevenuePerSec).toBeCloseTo(96, 10);
    expect(atPeak.components[1].revenuePerSec).toBeCloseTo(144, 10);
    expect(atPeak.components[2].revenuePerSec).toBe(0);
  });

  it('13. Незавершённые генераторы и аккумуляторы (level 0) не дают мощности; улучшаемый генератор работает на текущем уровне', () => {
    const player = {
      buildings: {
        b1: building('mini', 0, { status: 'building', timer: 3, timerTotal: 6 }),
        b2: building('battery', 0, { status: 'building', timer: 1, timerTotal: 3 }),
        b3: building('steam', 2, { status: 'upgrading', targetLevel: 3 }), // 50 × 1.6 = 80
        b4: building('battery', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 1),
        w2: wire('b2', 'b3', 1),
        w3: wire('b3', 'b4', 1),
        w4: wire('b3', 'exit:novgorod', 7),
      },
      cities: { novgorod: city(1) },
    };

    expect(getGeneratorBaseOutput('steam', 2)).toBe(80);
    const result = computePower(player);
    expect(result.baseKw).toBe(80);
    expect(result.potentialKw).toBe(160); // 80 × 2 (один готовый аккумулятор)
    expect(result.deliveredKw).toBe(160);
    expect(result.generatorCount).toBe(1);
    expect(result.batteryCount).toBe(1);
    expect(result.effectiveBatteries).toBe(1);
    expect(result.totalBatteries).toBe(1);
    expect(result.exitCapacityKw).toBe(250);
    expect(result.baseRevenuePerSec).toBeCloseTo(160 * 0.12, 10);
    expect(result.deliveredByCity).toEqual({ novgorod: 160 });
    expect(result.warnings).toEqual([]);

    expect(result.components).toHaveLength(1);
    expect(result.components[0]).toMatchObject({
      id: 'c0',
      nodeIds: ['b1', 'b2', 'b3', 'b4', 'exit:novgorod'],
      generatorIds: ['b3'],
      batteryIds: ['b4'],
      exitIds: ['exit:novgorod'],
      baseKw: 80,
      potentialKw: 160,
      deliveredKw: 160,
      effectiveBatteries: 1,
      totalBatteries: 1,
    });

    // Совсем без готовых генераторов/аккумуляторов: узлы есть, мощности и предупреждений нет.
    const onlyUnfinished = computePower({
      buildings: {
        b1: building('mini', 0),
        b2: building('battery', 0),
      },
      wires: { w1: wire('b1', 'b2', 1) },
      cities: {},
    });
    expect(onlyUnfinished.baseKw).toBe(0);
    expect(onlyUnfinished.potentialKw).toBe(0);
    expect(onlyUnfinished.deliveredKw).toBe(0);
    expect(onlyUnfinished.generatorCount).toBe(0);
    expect(onlyUnfinished.batteryCount).toBe(0);
    expect(onlyUnfinished.effectiveBatteries).toBe(0);
    expect(onlyUnfinished.totalBatteries).toBe(0);
    expect(onlyUnfinished.warnings).toEqual([]);
    expect(onlyUnfinished.components).toHaveLength(1);
    expect(onlyUnfinished.components[0]).toMatchObject({
      id: 'c0',
      nodeIds: ['b1', 'b2'],
      generatorIds: [],
      batteryIds: [],
      exitIds: [],
      baseKw: 0,
      potentialKw: 0,
      capacityKw: 0,
      deliveredKw: 0,
    });
  });

  it('14. Генераторы без выхода: мощность и потенциал есть, но продано 0; некупленный город не узел', () => {
    const player = {
      buildings: {
        b1: building('mini', 1),
        b2: building('battery', 1),
        b3: building('steam', 1),
      },
      wires: {
        w1: wire('b1', 'b2', 1),
        w2: wire('b1', 'b3', 1),
      },
      cities: {
        novgorod: { unlocked: false, level: 0, upgrading: null, invested: 0 },
        svetlogorsk: { unlocked: false, level: 0, upgrading: null, invested: 0 },
      },
    };

    const result = computePower(player);
    expect(result.baseKw).toBe(60);
    expect(result.potentialKw).toBe(110); // паровая 50 × 2 + мини 10 (аккумулятор — сильнейшему)
    expect(result.deliveredKw).toBe(0);
    expect(result.generatorCount).toBe(2);
    expect(result.batteryCount).toBe(1);
    expect(result.effectiveBatteries).toBe(1);
    expect(result.totalBatteries).toBe(1);
    expect(result.exitCapacityKw).toBe(0);
    expect(result.baseRevenuePerSec).toBe(0);
    expect(result.revenuePerSec).toBe(0);
    expect(result.deliveredByCity).toEqual({});
    expect(result.warnings).toEqual([]);

    expect(result.components).toHaveLength(1);
    expect(result.components[0]).toMatchObject({
      id: 'c0',
      nodeIds: ['b1', 'b2', 'b3'],
      generatorIds: ['b1', 'b3'],
      batteryIds: ['b2'],
      exitIds: [],
      baseKw: 60,
      potentialKw: 110,
      capacityKw: 0,
      deliveredKw: 0,
    });
    expect(result.components[0].baseRevenuePerSec).toBe(0);
  });

  it('15. Изолированные узлы, битые кабели и некупленные города: не падает, каждый узел — компонент', () => {
    const player = {
      buildings: {
        b1: building('mini', 1), // изолированный генератор
        b2: building('transformer', 1), // изолированный трансформатор
      },
      wires: {
        w1: { a: 'b1', b: 'b999', level: 1 }, // несуществующий конец
        w2: { a: 'b2', b: 'b2', level: 1 }, // петля
        w3: { a: 'b1', b: 'exit:novgorod', level: 1 }, // город не куплен
        w4: { a: 'b2', b: 'exit:mednogorsk', level: 1 }, // город не куплен
      },
      cities: {
        novgorod: { unlocked: false, level: 0, upgrading: null, invested: 0 },
        svetlogorsk: city(1), // куплен, но изолирован
      },
    };

    const result = computePower(player);
    expect(result.baseKw).toBe(10);
    expect(result.potentialKw).toBe(10);
    expect(result.deliveredKw).toBe(0);
    expect(result.generatorCount).toBe(1);
    expect(result.batteryCount).toBe(0);
    expect(result.exitCapacityKw).toBe(900);
    expect(result.baseRevenuePerSec).toBe(0);
    expect(result.revenuePerSec).toBe(0);
    expect(result.deliveredByCity).toEqual({ svetlogorsk: 0 });
    expect(result.deliveredByCity).not.toHaveProperty('novgorod');
    expect(result.deliveredByCity).not.toHaveProperty('mednogorsk');
    expect(result.warnings).toEqual([]);

    expect(result.components.map((c) => c.id)).toEqual(['c0', 'c1', 'c2']);
    const [genComp, transformerComp, exitComp] = result.components;

    expect(genComp).toMatchObject({
      id: 'c0',
      nodeIds: ['b1'],
      generatorIds: ['b1'],
      batteryIds: [],
      exitIds: [],
      baseKw: 10,
      potentialKw: 10,
      capacityKw: 0,
      deliveredKw: 0,
    });
    expect(transformerComp).toMatchObject({
      id: 'c1',
      nodeIds: ['b2'],
      generatorIds: [],
      batteryIds: [],
      exitIds: [],
      baseKw: 0,
      potentialKw: 0,
      capacityKw: 0,
      deliveredKw: 0,
    });
    expect(exitComp).toMatchObject({
      id: 'c2',
      nodeIds: ['exit:svetlogorsk'],
      generatorIds: [],
      batteryIds: [],
      exitIds: ['exit:svetlogorsk'],
      baseKw: 0,
      potentialKw: 0,
      capacityKw: 900,
      deliveredKw: 0,
    });
    expect(exitComp.baseRevenuePerSec).toBe(0);
    expect(exitComp.revenuePerSec).toBe(0);
  });

  it('16. Детерминизм: одинаковый результат при другом порядке ключей, id компонент c0.. по отсортированным узлам', () => {
    const playerA = {
      buildings: {
        b5: building('transformer', 1),
        b3: building('steam', 1),
        b1: building('mini', 1),
      },
      wires: {
        w2: wire('b3', 'exit:svetlogorsk', 7),
        w1: wire('b1', 'exit:novgorod', 1),
      },
      cities: {
        svetlogorsk: city(1),
        novgorod: city(1),
      },
    };
    const playerB = {
      buildings: {
        b1: building('mini', 1),
        b3: building('steam', 1),
        b5: building('transformer', 1),
      },
      wires: {
        w1: wire('b1', 'exit:novgorod', 1),
        w2: wire('b3', 'exit:svetlogorsk', 7),
      },
      cities: {
        novgorod: city(1),
        svetlogorsk: city(1),
      },
    };

    const resultA = computePower(playerA);
    const resultB = computePower(playerB);
    expect(resultA).toEqual(resultB);

    // Отсортированные ключи узлов: b1, b3, b5, exit:novgorod, exit:svetlogorsk.
    // c0 = {b1, exit:novgorod}, c1 = {b3, exit:svetlogorsk}, c2 = {b5}.
    expect(resultA.components.map((c) => c.id)).toEqual(['c0', 'c1', 'c2']);
    expect(resultA.components[0].nodeIds).toEqual(['b1', 'exit:novgorod']);
    expect(resultA.components[1].nodeIds).toEqual(['b3', 'exit:svetlogorsk']);
    expect(resultA.components[2].nodeIds).toEqual(['b5']);

    expect(resultA.potentialKw).toBe(60);
    expect(resultA.baseKw).toBe(60);
    expect(resultA.deliveredKw).toBe(60);
    expect(resultA.exitCapacityKw).toBe(1150);
    expect(resultA.deliveredByCity).toEqual({ novgorod: 10, svetlogorsk: 50 });
    expect(resultA.baseRevenuePerSec).toBeCloseTo(10 * 0.12 + 50 * 0.16, 10);
    expect(resultA.revenuePerSec).toBeCloseTo(9.2, 10);
    expect(resultA.components[0].baseRevenuePerSec).toBeCloseTo(1.2, 10);
    expect(resultA.components[1].baseRevenuePerSec).toBeCloseTo(8, 10);
    expect(resultA.components[2].deliveredKw).toBe(0);
  });

  it('17. Не мутирует player, устойчив к отсутствующим полям и abandoned-игроку', () => {
    const player = {
      abandoned: true,
      buildings: {
        b1: { type: 'mini', level: 1 }, // нет status/timer/invested
        b2: { type: 'battery' }, // нет level → не готов (0)
      },
      wires: { w1: { a: 'b1', b: 'exit:novgorod' } }, // нет level → уровень 1 (150 кВт)
      cities: { novgorod: { unlocked: true } }, // нет level → уровень 1 (250 кВт)
    };
    const snapshot = JSON.parse(JSON.stringify(player));
    const frozen = deepFreeze(player);

    let result;
    expect(() => {
      result = computePower(frozen);
    }).not.toThrow();

    // Объект не изменён (включая вложенные объекты).
    expect(JSON.parse(JSON.stringify(player))).toEqual(snapshot);
    expect(player).toEqual(snapshot);

    expect(result.potentialKw).toBe(10);
    expect(result.deliveredKw).toBe(10);
    expect(result.exitCapacityKw).toBe(250);
    expect(result.deliveredByCity).toEqual({ novgorod: 10 });
    expect(result.generatorCount).toBe(1);
    expect(result.batteryCount).toBe(0);
    expect(result.components[0].generatorIds).toEqual(['b1']);
    expect(result.components[0].batteryIds).toEqual([]);

    // Повторный вызов на том же замороженном объекте даёт идентичный результат.
    expect(computePower(frozen)).toEqual(result);

    // Город без зданий/кабелей и пустой объект не роняют функцию.
    expect(() => computePower({})).not.toThrow();
    expect(() =>
      computePower({ cities: { novgorod: { unlocked: true, level: 1 } } }),
    ).not.toThrow();
    const cityOnly = computePower({ cities: { novgorod: { unlocked: true, level: 1 } } });
    expect(cityOnly.potentialKw).toBe(0);
    expect(cityOnly.deliveredKw).toBe(0);
    expect(cityOnly.exitCapacityKw).toBe(getCityCapacity('novgorod', 1));
    expect(cityOnly.deliveredByCity).toEqual({ novgorod: 0 });
    expect(cityOnly.components).toHaveLength(1);
    expect(cityOnly.components[0].exitIds).toEqual(['exit:novgorod']);
  });
});

describe('computePower — нагрузка на кабели и флаг «нужно улучшение»', () => {
  it('заполненный, но не создающий дефицит кабель не помечается', () => {
    const player = miniWithBatteries(2, { wireLevel: 1 });
    const res = computePower(player);
    expect(res.deliveredKw).toBe(40);
    expect(res.wireLoads.wExit).toMatchObject({
      id: 'wExit',
      a: 'b1',
      b: 'exit:novgorod',
      capacity: getWireCapacity(1),
      flow: 40,
      saturated: false,
      needsUpgrade: false,
    });
    expect(res.wireLoads.wB1.needsUpgrade).toBe(false);
    expect(res.wireLoads.wB2.needsUpgrade).toBe(false);
    expect(res.components[0].bottleneckWireIds).toEqual([]);
  });

  it('перегруженная магистраль при нехватке кабеля становится красной (needsUpgrade)', () => {
    const player = miniWithBatteries(2, { wireLevel: 1 });
    player.buildings.b1 = building('mini', 5); // 50 кВт × 4 = 200 кВт
    const res = computePower(player);
    expect(res.potentialKw).toBe(200);
    expect(res.deliveredKw).toBe(150);
    expect(res.wireLoads.wExit).toMatchObject({
      flow: 150,
      capacity: 150,
      utilization: 1,
      saturated: true,
      needsUpgrade: true,
    });
    // Кабели к аккумуляторам не несут поток и не должны краснеть.
    expect(res.wireLoads.wB1.needsUpgrade).toBe(false);
    expect(res.wireLoads.wB2.needsUpgrade).toBe(false);
    expect(res.components[0].bottleneckWireIds).toEqual(['wExit']);
  });

  it('после улучшения кабеля флаг снимается', () => {
    const player = miniWithBatteries(2, { wireLevel: 1 });
    player.buildings.b1 = building('mini', 5);
    player.wires.wExit.level = 2; // 400 кВт
    const res = computePower(player);
    expect(res.deliveredKw).toBe(200);
    expect(res.wireLoads.wExit).toMatchObject({ flow: 200, capacity: 400, saturated: false, needsUpgrade: false });
    expect(res.components[0].bottleneckWireIds).toEqual([]);
  });

  it('если города уже заполнены, кабель не просит улучшение', () => {
    const player = miniWithBatteries(2, { wireLevel: 1 });
    player.buildings.b1 = building('steam', 3); // 120 кВт × 4 = 480 кВт
    // Новгород I: 250 кВт; кабель I: 150 кВт — он узкое место.
    let res = computePower(player);
    expect(res.deliveredKw).toBe(150);
    expect(res.exitCapacityKw).toBe(250);
    expect(res.wireLoads.wExit.needsUpgrade).toBe(true);

    // Улучшили кабель до 400 кВт: продано 250 кВт (лимит города), потенциал 480.
    player.wires.wExit.level = 2;
    res = computePower(player);
    expect(res.deliveredKw).toBe(250);
    expect(res.wireLoads.wExit).toMatchObject({ flow: 250, saturated: false, needsUpgrade: false });
    expect(res.components[0].bottleneckWireIds).toEqual([]);
  });

  it('несколько параллельных узких кабелей помечаются оба; после улучшения одного остаётся второй', () => {
    const player = {
      buildings: {
        b1: building('steam', 5), // 250 кВт × 4 = 1000 кВт с аккумуляторами
        b2: building('battery', 1),
        b3: building('battery', 1),
      },
      wires: {
        w1: wire('b1', 'exit:novgorod', 1), // 150
        w2: wire('b1', 'exit:novgorod', 1), // 150
        wb1: wire('b1', 'b2', 1),
        wb2: wire('b1', 'b3', 1),
      },
      cities: { novgorod: city(1) }, // 250
    };
    let res = computePower(player);
    expect(res.potentialKw).toBeGreaterThan(250);
    expect(res.deliveredKw).toBe(250); // город заполнен, кабели по 150 не узкое место
    expect(res.wireLoads.w1.needsUpgrade).toBe(false);
    expect(res.wireLoads.w2.needsUpgrade).toBe(false);

    // Город V (10 000 кВт) — теперь узкое место именно кабели.
    player.cities.novgorod = city(5);
    res = computePower(player);
    expect(res.deliveredKw).toBe(300);
    expect(res.wireLoads.w1).toMatchObject({ flow: 150, needsUpgrade: true });
    expect(res.wireLoads.w2).toMatchObject({ flow: 150, needsUpgrade: true });
    expect(res.components[0].bottleneckWireIds).toEqual(['w1', 'w2']);

    // Улучшили один кабель до 400: поток 400 + 150 = 550 (потенциал 1000), второй всё ещё узкое место.
    player.wires.w1.level = 2;
    res = computePower(player);
    expect(res.deliveredKw).toBe(550);
    expect(res.wireLoads.w1).toMatchObject({ flow: 400, capacity: 400, needsUpgrade: true }); // тоже загружен под завязку
    expect(res.wireLoads.w2.needsUpgrade).toBe(true);
  });

  it('без генераторов/выходов wireLoads содержит нули для валидных кабелей', () => {
    const player = {
      buildings: { b1: building('mini', 0), b2: building('battery', 1) },
      wires: { w1: wire('b1', 'b2', 1) },
      cities: {},
    };
    const res = computePower(player);
    expect(res.wireLoads.w1).toMatchObject({ flow: 0, capacity: 150, utilization: 0, saturated: false, needsUpgrade: false });
  });
});
