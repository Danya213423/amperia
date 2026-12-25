/**
 * АМПЕРИЯ — расчёт энергосети игрока и дохода (раздел 5 контракта).
 *
 * Чистая функция: не мутирует player, не зависит от движка и внешних библиотек.
 * Сеть = связные компоненты графа «здания + купленные выходы в города».
 * Внутри компонента:
 *   1) аккумуляторы распределяются по генераторам (до 2 на генератор, ×2 каждый);
 *   2) считается поток от генераторов к выходам; выходы добавляются по убыванию
 *      тарифа, после каждого добавления донаращивается max-flow (Dinic).
 *      Прирост потока × тариф = доход, проданный через этот выход.
 */
import {
  BUILDINGS,
  CITIES,
  BATTERY_MULTIPLIER,
  MAX_BATTERIES_PER_GENERATOR,
  getCityCapacity,
  getGeneratorBaseOutput,
  getPeakInfo,
  getWireCapacity,
} from './config.js';

const EPS = 1e-9;

/** Лексикографическое сравнение id (детерминированное, без локали). */
function compareIds(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Безопасное целое число с значением по умолчанию (undefined/null/NaN → fallback). */
function normalizeInt(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * Простой Dinic. Поддерживает параллельные рёбра и «неориентированные» рёбра
 * (addEdge с reverseCap = capacity). maxFlow вызывает донаращивание на текущей
 * остаточной сети, поэтому его можно звать многократно после добавления новых рёбер.
 */
class Dinic {
  constructor(size) {
    this.size = size;
    this.graph = Array.from({ length: size }, () => []);
  }

  addEdge(from, to, capacity, reverseCapacity = 0) {
    const forward = { to, rev: this.graph[to].length, cap: capacity };
    const backward = { to: from, rev: this.graph[from].length, cap: reverseCapacity };
    this.graph[from].push(forward);
    this.graph[to].push(backward);
    return forward;
  }

  /** Донаращивает поток из s в t и возвращает величину прироста. */
  maxFlow(s, t) {
    const n = this.size;
    let added = 0;

    while (true) {
      const level = new Array(n).fill(-1);
      level[s] = 0;
      const queue = [s];
      for (let qi = 0; qi < queue.length; qi += 1) {
        const v = queue[qi];
        for (const edge of this.graph[v]) {
          if (edge.cap > EPS && level[edge.to] < 0) {
            level[edge.to] = level[v] + 1;
            queue.push(edge.to);
          }
        }
      }
      if (level[t] < 0) break;

      const next = new Array(n).fill(0);

      const dfs = (v, pushed) => {
        if (v === t) return pushed;
        for (; next[v] < this.graph[v].length; next[v] += 1) {
          const edge = this.graph[v][next[v]];
          if (edge.cap > EPS && level[edge.to] === level[v] + 1) {
            const sent = dfs(edge.to, Math.min(pushed, edge.cap));
            if (sent > EPS) {
              edge.cap -= sent;
              this.graph[edge.to][edge.rev].cap += sent;
              return sent;
            }
          }
        }
        return 0;
      };

      while (true) {
        const pushed = dfs(s, Infinity);
        if (pushed <= EPS) break;
        added += pushed;
      }
    }

    return added;
  }
}

/**
 * Полный расчёт сети и дохода игрока.
 * @param {object} player — PlayerState (или его часть); не мутируется.
 * @param {number} [elapsed=0] — прошедшее время матча в секундах (для пика спроса).
 * @returns {object} PowerInfo (см. docs/CONTRACTS.md, раздел 5).
 */
export function computePower(player, elapsed = 0) {
  const source = isRecord(player) ? player : {};
  const buildings = isRecord(source.buildings) ? source.buildings : {};
  const wires = isRecord(source.wires) ? source.wires : {};
  const cityStates = isRecord(source.cities) ? source.cities : {};

  const peakMultiplier = getPeakInfo(elapsed).multiplier;

  /** @type {Map<string, {id:string, kind:'building'|'exit', cityId?:string, capacity?:number, tariff?:number}>} */
  const nodeMap = new Map();

  // Все здания игрока — узлы (включая недостроенные и изолированные).
  for (const id of Object.keys(buildings)) {
    nodeMap.set(id, { id, kind: 'building' });
  }

  // Купленные города — выходы exit:<cityId>. Некупленные (unlocked false) не узлы.
  const deliveredByCity = {};
  for (const city of CITIES) {
    const state = cityStates[city.id];
    if (!isRecord(state) || !state.unlocked) continue;
    const level = normalizeInt(state.level, 1);
    const nodeId = `exit:${city.id}`;
    nodeMap.set(nodeId, {
      id: nodeId,
      kind: 'exit',
      cityId: city.id,
      capacity: getCityCapacity(city.id, level),
      tariff: city.tariff,
    });
    deliveredByCity[city.id] = 0;
  }

  const sortedNodeIds = Array.from(nodeMap.keys()).sort(compareIds);

  // Рёбра: все кабели, у которых оба конца — существующие узлы.
  const adjacency = new Map();
  for (const id of sortedNodeIds) adjacency.set(id, []);
  const edges = [];
  /** @type {Record<string, {id:string,a:string,b:string,flow:number,capacity:number,utilization:number,saturated:boolean,needsUpgrade:boolean}>} */
  const wireLoads = {};
  for (const [wireId, wire] of Object.entries(wires)) {
    if (!isRecord(wire)) continue;
    const a = wire.a;
    const b = wire.b;
    if (typeof a !== 'string' || typeof b !== 'string' || a === b) continue;
    if (!nodeMap.has(a) || !nodeMap.has(b)) continue;
    const level = normalizeInt(wire.level, 1);
    const cap = getWireCapacity(level);
    if (!Number.isFinite(cap) || cap <= 0) continue;
    edges.push({ id: wireId, a, b, cap });
    adjacency.get(a).push(b);
    adjacency.get(b).push(a);
    wireLoads[wireId] = {
      id: wireId,
      a,
      b,
      flow: 0,
      capacity: cap,
      utilization: 0,
      saturated: false,
      needsUpgrade: false,
    };
  }

  // Компоненты связности: обход в порядке отсортированных ключей узлов.
  const visited = new Set();
  const componentNodeLists = [];
  for (const startId of sortedNodeIds) {
    if (visited.has(startId)) continue;
    const stack = [startId];
    visited.add(startId);
    const ids = [];
    while (stack.length > 0) {
      const current = stack.pop();
      ids.push(current);
      for (const neighbor of adjacency.get(current)) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          stack.push(neighbor);
        }
      }
    }
    ids.sort(compareIds);
    componentNodeLists.push(ids);
  }

  const components = [];
  const warnings = [];

  let totalPotentialKw = 0;
  let totalDeliveredKw = 0;
  let totalBaseKw = 0;
  let totalGeneratorCount = 0;
  let totalBatteryCount = 0;
  let totalEffectiveBatteries = 0;
  let totalBatteriesAll = 0;
  let totalExitCapacityKw = 0;
  let totalBaseRevenuePerSec = 0;

  const perGeneratorBatteries = MAX_BATTERIES_PER_GENERATOR;

  for (let componentIndex = 0; componentIndex < componentNodeLists.length; componentIndex += 1) {
    const nodeIds = componentNodeLists[componentIndex];
    const generatorIds = [];
    const batteryIds = [];
    const exitIds = [];
    const generators = []; // { id, base }
    const exits = []; // { id, cityId, capacity, tariff }

    for (const id of nodeIds) {
      const node = nodeMap.get(id);
      if (node.kind === 'exit') {
        exitIds.push(id);
        exits.push({
          id,
          cityId: node.cityId,
          capacity: Number.isFinite(node.capacity) ? Math.max(0, node.capacity) : 0,
          tariff: Number.isFinite(node.tariff) ? node.tariff : 0,
        });
        continue;
      }

      const building = buildings[id];
      if (!isRecord(building)) continue;
      const def = BUILDINGS[building.type];
      if (!def) continue;
      const level = normalizeInt(building.level, 0);
      if (level < 1) continue; // недостроенные/неготовые не производят и не дают бонус

      if (def.category === 'generator') {
        const base = getGeneratorBaseOutput(building.type, level);
        if (base > 0) {
          generatorIds.push(id);
          generators.push({ id, base });
        }
      } else if (def.category === 'storage') {
        batteryIds.push(id);
      }
    }

    const generatorCount = generatorIds.length;
    const batteryCount = batteryIds.length;
    const totalBatteries = batteryCount;
    const effectiveBatteries = Math.min(batteryCount, perGeneratorBatteries * generatorCount);

    // Распределение аккумуляторов: сильнейшие генераторы получают 2, затем 1.
    const orderedGenerators = generators
      .slice()
      .sort((a, b) => b.base - a.base || compareIds(a.id, b.id));

    const generatorPower = new Map();
    let baseKw = 0;
    let potentialKw = 0;
    for (let i = 0; i < orderedGenerators.length; i += 1) {
      const gen = orderedGenerators[i];
      let batteriesForGen = 0;
      if (effectiveBatteries >= 2 * i + 2) batteriesForGen = 2;
      else if (effectiveBatteries >= 2 * i + 1) batteriesForGen = 1;
      const power = gen.base * BATTERY_MULTIPLIER ** batteriesForGen;
      generatorPower.set(gen.id, power);
      baseKw += gen.base;
      potentialKw += power;
    }

    if (batteryCount > perGeneratorBatteries * generatorCount) {
      const excess = batteryCount - perGeneratorBatteries * generatorCount;
      warnings.push({
        code: 'WASTED_BATTERIES',
        text:
          `Лишние аккумуляторы не работают: ${excess} шт. из ${batteryCount} ` +
          `не используются (генераторов: ${generatorCount}, максимум: ${perGeneratorBatteries * generatorCount})`,
      });
    }

    const capacityKw = exits.reduce((sum, exit) => sum + exit.capacity, 0);

    // Инкрементальный max-flow: выходы добавляем от дорогого к дешёвому.
    let deliveredKw = 0;
    let baseRevenuePerSec = 0;
    const componentWireEdges = [];
    const bottleneckWireIds = [];

    if (exits.length > 0 && generators.length > 0) {
      const count = nodeIds.length;
      const indexOf = new Map();
      for (let i = 0; i < nodeIds.length; i += 1) indexOf.set(nodeIds[i], i);

      const superSource = count;
      const superSink = count + 1;
      const dinic = new Dinic(count + 2);

      for (const gen of generators) {
        dinic.addEdge(superSource, indexOf.get(gen.id), generatorPower.get(gen.id) || 0);
      }
      for (const edge of edges) {
        const u = indexOf.get(edge.a);
        const v = indexOf.get(edge.b);
        if (u === undefined || v === undefined) continue;
        // Неориентированный кабель: поток до cap в любую сторону.
        const forward = dinic.addEdge(u, v, edge.cap, edge.cap);
        componentWireEdges.push({ id: edge.id, cap: edge.cap, forward });
      }

      const orderedExits = exits
        .slice()
        .sort((a, b) => b.tariff - a.tariff || compareIds(a.cityId, b.cityId));

      for (const exit of orderedExits) {
        let delta = 0;
        if (exit.capacity > 0) {
          dinic.addEdge(indexOf.get(exit.id), superSink, exit.capacity);
          delta = dinic.maxFlow(superSource, superSink);
        }
        if (!Number.isFinite(delta) || delta < 0) delta = 0;
        deliveredByCity[exit.cityId] = delta;
        deliveredKw += delta;
        baseRevenuePerSec += delta * exit.tariff;
      }

      // Нагрузка на кабели: |поток| = |cap - остаток прямого ребра|.
      // Кабель «просит улучшения», если он загружен под завязку и в сети есть
      // дополнительная энергия, которую можно продать (потенциал и города позволяют),
      // но кабелей не хватает. Если города уже заполнены или потенциал продан — не флажим.
      const sellableWithCurrentCities = Math.min(potentialKw, capacityKw);
      const wireBottleneck = deliveredKw + 1e-6 < sellableWithCurrentCities;
      for (const item of componentWireEdges) {
        const flow = Math.max(0, Math.abs(item.cap - item.forward.cap));
        const utilization = item.cap > 0 ? flow / item.cap : 0;
        const saturated = item.cap > 0 && flow >= item.cap - 1e-6;
        const needsUpgrade = Boolean(wireBottleneck && saturated);
        wireLoads[item.id] = {
          id: item.id,
          a: wireLoads[item.id]?.a ?? '',
          b: wireLoads[item.id]?.b ?? '',
          flow,
          capacity: item.cap,
          utilization,
          saturated,
          needsUpgrade,
        };
        if (needsUpgrade) bottleneckWireIds.push(item.id);
      }
      bottleneckWireIds.sort(compareIds);
    }

    const component = {
      id: `c${componentIndex}`,
      nodeIds,
      generatorIds,
      batteryIds,
      exitIds,
      baseKw,
      potentialKw,
      capacityKw,
      deliveredKw,
      baseRevenuePerSec,
      revenuePerSec: baseRevenuePerSec * peakMultiplier,
      effectiveBatteries,
      totalBatteries,
      bottleneckWireIds,
    };
    components.push(component);

    totalPotentialKw += potentialKw;
    totalDeliveredKw += deliveredKw;
    totalBaseKw += baseKw;
    totalGeneratorCount += generatorCount;
    totalBatteryCount += batteryCount;
    totalEffectiveBatteries += effectiveBatteries;
    totalBatteriesAll += totalBatteries;
    totalExitCapacityKw += capacityKw;
    totalBaseRevenuePerSec += baseRevenuePerSec;
  }

  return {
    potentialKw: totalPotentialKw,
    deliveredKw: totalDeliveredKw,
    baseKw: totalBaseKw,
    generatorCount: totalGeneratorCount,
    batteryCount: totalBatteryCount,
    effectiveBatteries: totalEffectiveBatteries,
    totalBatteries: totalBatteriesAll,
    exitCapacityKw: totalExitCapacityKw,
    baseRevenuePerSec: totalBaseRevenuePerSec,
    peakMultiplier,
    revenuePerSec: totalBaseRevenuePerSec * peakMultiplier,
    deliveredByCity,
    wireLoads,
    components,
    warnings,
  };
}

export default computePower;
