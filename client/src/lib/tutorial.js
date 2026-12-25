/**
 * АМПЕРИЯ — динамическая подсказка-цель для TutorialCard.
 *
 * Чистый ESM без DOM/React. Единственная точка входа — `getGoalHint(self, snapshot)`.
 * Возвращает:
 *   {
 *     title: string,            // ≤ 38 символов
 *     text: string,             // ≤ 110 символов
 *     steps: [{ text, done }],  // ≤ 4 шагов, каждый ≤ 70 символов
 *     tone: 'amber'|'green'|'cyan'|'orange',
 *     icon: string,             // 'station'|'wire'|'battery'|'warn'|'research'|'city'|'goal'|'trophy'|'flag'
 *     progress: number | null,  // 0..1 для прогресс-бара (может быть null)
 *   }
 *
 * Приоритеты:
 *   1. Нет готовых генераторов → построить/достроить первую станцию.
 *   2. Генераторы есть, но ни одна компонента сети не содержит генератор и выход → подключить к Новгороду.
 *   3. Сеть подключена, но мощность не доходит (deliveredKw <= 0) → «Проверьте цепь».
 *   4. Эра 0, не хватает аккумуляторов (меньше 2 на готовый генератор) → «Удвойте мощность аккумуляторами».
 *      В эпохах 1+ аккумуляторы не навязываем — идём к исследованию/развитию.
 *   5. Доступно исследование → «Откройте {эпоха}» (вкладка «Технологии»).
 *   6. Условия исследования не выполнены / не хватает денег → ближайший шаг и чек-лист требований.
 *   7. Все эпохи открыты и есть доступный непокупной город (сеть загружена или хватает денег) → новый рынок.
 *   8. Иначе → «Гонка за миллионом»: накопить остаток, плазма, города.
 *
 * Функция никогда не бросает исключений и осмысленна даже на неполных данных.
 */
import {
  CITIES,
  GOAL,
  MAX_BATTERIES_PER_GENERATOR,
  MAX_LEVEL,
  getBuildingDef,
  getCityCapacity,
} from '@shared/config.js';
import { getResearchStatus } from '@shared/engine.js';
import { computePower } from '@shared/power.js';
import { formatKw, formatMoney, formatPercent, formatRate, formatTariff } from './format.js';

const TONES = ['amber', 'green', 'cyan', 'orange'];
const MAX_TITLE = 38;
const MAX_TEXT = 110;
const MAX_STEPS = 4;
const MAX_STEP = 70;

/* ────────────────────────────── Мелкие хелперы ────────────────────────────── */

function isObj(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp01(value) {
  const n = num(value, 0);
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function arrLen(value) {
  return Array.isArray(value) ? value.length : 0;
}

function clip(value, max) {
  const s = String(value ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function makeHint(title, text, steps, tone, extra = {}) {
  const list = Array.isArray(steps) ? steps : [];
  return {
    title: clip(title, MAX_TITLE),
    text: clip(text, MAX_TEXT),
    steps: list.slice(0, MAX_STEPS).map((step) => ({
      text: clip(isObj(step) ? step.text : step, MAX_STEP),
      done: Boolean(isObj(step) ? step.done : false),
    })),
    tone: TONES.includes(tone) ? tone : 'amber',
    icon: typeof extra.icon === 'string' ? extra.icon : 'goal',
    progress:
      typeof extra.progress === 'number' && Number.isFinite(extra.progress) ? clamp01(extra.progress) : null,
  };
}

/** Оставить не более max шагов, выкидывая сначала уже выполненные. */
function capSteps(steps, max = MAX_STEPS) {
  const list = Array.isArray(steps) ? steps.filter(isObj) : [];
  if (list.length <= max) return list;
  const undone = list.filter((s) => !s.done);
  const done = list.filter((s) => s.done);
  return [...undone, ...done].slice(0, max);
}

/* ────────────────────────────── Сбор данных игрока ────────────────────────────── */

function collect(p, elapsed) {
  const buildingsRaw = isObj(p.buildings) ? p.buildings : {};
  const wiresRaw = isObj(p.wires) ? p.wires : {};
  const cityStates = isObj(p.cities) ? p.cities : {};

  const buildings = Object.values(buildingsRaw).filter(isObj);
  const wires = Object.values(wiresRaw).filter(isObj);

  const generators = []; // { b, def, level, status, ready, timer, timerTotal }
  const batteries = []; // { b, ready, timer, timerTotal }
  const transformers = [];

  for (const b of buildings) {
    const def = getBuildingDef(b.type);
    if (!def) continue;
    const level = num(b.level, 0);
    const status = typeof b.status === 'string' ? b.status : level >= 1 ? 'ready' : 'building';
    const info = {
      b,
      def,
      level,
      status,
      ready: level >= 1,
      timer: Math.max(0, num(b.timer, 0)),
      timerTotal: Math.max(0, num(b.timerTotal, 0)),
    };
    if (def.category === 'generator') generators.push(info);
    else if (def.category === 'storage') batteries.push(info);
    else if (def.category === 'grid') transformers.push(info);
  }

  let power = null;
  try {
    power = computePower(p, elapsed);
  } catch {
    power = null;
  }
  if (!isObj(power)) power = isObj(p.power) ? p.power : {};
  const components = Array.isArray(power.components) ? power.components.filter(isObj) : [];

  const readyGens = generators.filter((g) => g.ready);
  const pendingGens = generators.filter((g) => !g.ready);
  const readyBatteries = batteries.filter((b) => b.ready);
  const pendingBatteries = batteries.filter((b) => !b.ready);

  const G = readyGens.length;
  const B = Math.max(0, num(power.totalBatteries, readyBatteries.length));
  const E = Math.max(0, num(power.effectiveBatteries, 0));
  const deliveredKw = Math.max(0, num(power.deliveredKw, num(p.deliveredKw, 0)));
  const exitCap = Math.max(0, num(power.exitCapacityKw, num(p.exitCapacityKw, 0)));

  const hasConnected = components.some((c) => arrLen(c.generatorIds) > 0 && arrLen(c.exitIds) > 0);

  // Граф кабелей для проверки «подключён ли конкретный узел к станции/выходу».
  const adj = new Map();
  const addEdge = (a, b) => {
    if (typeof a !== 'string' || typeof b !== 'string' || a === b) return;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  };
  for (const w of wires) addEdge(w.a, w.b);
  const reachableFrom = (startId) => {
    const seen = new Set([startId]);
    const queue = [startId];
    for (let i = 0; i < queue.length; i += 1) {
      const cur = queue[i];
      const next = adj.get(cur);
      if (!next) continue;
      for (const nb of next) {
        if (!seen.has(nb)) {
          seen.add(nb);
          queue.push(nb);
        }
      }
    }
    return seen;
  };

  return {
    buildings,
    wires,
    cityStates,
    generators,
    batteries,
    transformers,
    readyGens,
    pendingGens,
    readyBatteries,
    pendingBatteries,
    G,
    B,
    E,
    deliveredKw,
    exitCap,
    components,
    hasConnected,
    hasAnyWires: wires.length > 0,
    reachableFrom,
  };
}

function isCityUnlocked(cityStates, cityId) {
  const st = cityStates?.[cityId];
  return Boolean(isObj(st) && st.unlocked);
}

function safeResearch(p) {
  try {
    const status = getResearchStatus(p);
    if (isObj(status)) return status;
  } catch {
    /* ignore */
  }
  return { nextEra: null, nextEraDef: null, maxed: true, requirements: [], requirementsMet: false, cost: 0, canAfford: false, canResearch: false };
}

/* ────────────────────────────── Тексты шагов требований ────────────────────────────── */

function requirementSteps(requirements) {
  const out = [];
  for (const req of Array.isArray(requirements) ? requirements : []) {
    if (!isObj(req)) continue;
    const name = req.name || getBuildingDef(req.type)?.name || req.type || 'станция';
    const needCount = num(req.needCount, 0);
    const needMaxed = num(req.needMaxed, 0);
    const haveCount = num(req.haveCount, 0);
    const haveMaxed = num(req.haveMaxed, 0);
    if (needCount > 0) {
      out.push({
        text: `Построить «${name}»: ${haveCount} из ${needCount}`,
        done: Boolean(req.countDone),
      });
    }
    if (needMaxed > 0) {
      out.push({
        text: `Прокачать «${name}» до V: ${haveMaxed} из ${needMaxed}`,
        done: Boolean(req.maxedDone),
      });
    }
  }
  return out;
}

/* ────────────────────────────── Отдельные подсказки ────────────────────────────── */

function firstStationHint() {
  const def = getBuildingDef('mini');
  const cost = num(def?.buildCost, 250);
  const time = num(def?.buildTime, 6);
  return makeHint(
    'Постройте первую станцию',
    `Мини-станция за ${formatMoney(cost)} — ваш первый доход. Возьмите её на нижней панели и поставьте на свободную клетку.`,
    [
      { text: 'Выберите «Мини-станцию» на нижней панели', done: false },
      { text: 'Поставьте её на свободную клетку', done: false },
      { text: `Дождитесь окончания стройки (${time} с)`, done: false },
    ],
    'amber',
    { icon: 'station', progress: 0 },
  );
}

function pendingStationHint(pending, data) {
  // Ближайшая к завершению станция.
  const best = pending.slice().sort((a, b) => a.timer - b.timer)[0];
  const eta = Math.max(1, Math.ceil(best.timer));
  const total = best.timerTotal > 0 ? best.timerTotal : Math.max(eta, 1);
  const progress = clamp01(1 - best.timer / total);

  // Если недостроенная станция уже соединена кабелем с купленным выходом — не просим соединять.
  let wiredToExit = false;
  try {
    const reach = data.reachableFrom(best.b.id);
    for (const nodeId of reach) {
      if (typeof nodeId !== 'string' || !nodeId.startsWith('exit:')) continue;
      const cityId = nodeId.slice(5);
      if (isCityUnlocked(data.cityStates, cityId)) {
        wiredToExit = true;
        break;
      }
    }
  } catch {
    wiredToExit = false;
  }

  const steps = [
    { text: `Поставьте «${best.def.name}» на свободную клетку`, done: true },
    { text: `Дождитесь окончания стройки (осталось ${eta} с)`, done: false },
    wiredToExit
      ? { text: 'Станция уже соединена с выходом — ждём запуск', done: true }
      : { text: 'Затем подключите её кабелем к Новгороду', done: false },
  ];

  return makeHint(
    'Достройте первую станцию',
    `${best.def.name} уже строится. Через ${eta} с она начнёт вырабатывать энергию.`,
    steps,
    'amber',
    { icon: 'station', progress },
  );
}

function connectHint(data) {
  const step2 = data.hasAnyWires
    ? 'Соедините узел сети кабелем с выходом «Новгород»'
    : 'Кликните по станции, затем по выходу «Новгород»';
  return makeHint(
    'Подключите станцию к Новгороду',
    'Станция работает, но ещё не продаёт энергию. Соедините её кабелем с выходом «Новгород».',
    [
      { text: 'Выберите инструмент «Кабель» (клавиша C)', done: false },
      { text: step2, done: false },
      { text: 'Кабель тянется до 16 клеток; длиннее — через трансформатор', done: false },
    ],
    'cyan',
    { icon: 'wire' },
  );
}

function circuitHint(data) {
  const pending = data.pendingGens;
  const steps = [];
  if (pending.length > 0) {
    const eta = Math.max(1, Math.ceil(Math.min(...pending.map((g) => g.timer))));
    steps.push({ text: `Дождитесь окончания стройки станции (осталось ${eta} с)`, done: false });
  } else {
    steps.push({ text: 'Стройка станции завершена', done: true });
  }
  steps.push({ text: 'Улучшите кабель, если его пропускной способности не хватает', done: false });
  steps.push({ text: 'Проверьте, что выход в город куплен и в той же сети', done: false });

  return makeHint(
    'Проверьте цепь',
    'Станция и город в одной сети, но мощность не доходит. Подождите стройку или улучшите кабель.',
    steps,
    'orange',
    { icon: 'warn' },
  );
}

function batteryHint(data) {
  const target = Math.max(1, MAX_BATTERIES_PER_GENERATOR * data.G);
  const needed = Math.max(1, target - data.E);
  const batteryDef = getBuildingDef('battery');
  const cost = num(batteryDef?.buildCost, 400);
  const buildTime = num(batteryDef?.buildTime, 3);

  // Готовые аккумуляторы, не подключённые ни к одной станции (в т.ч. недостроенной).
  const generatorNodeIds = data.generators.map((g) => g.b.id);
  const idleReady = data.readyBatteries.filter((bat) => {
    try {
      const reach = data.reachableFrom(bat.b.id);
      return !generatorNodeIds.some((id) => reach.has(id));
    } catch {
      return false;
    }
  });
  const pendingUnwired = data.pendingBatteries.filter((bat) => {
    try {
      const reach = data.reachableFrom(bat.b.id);
      return !generatorNodeIds.some((id) => reach.has(id));
    } catch {
      return false;
    }
  });

  const pendingCount = data.pendingBatteries.length;
  const toWire = Math.min(needed, idleReady.length);
  const toBuild = Math.max(0, needed - toWire - pendingCount);
  const progress = clamp01(target > 0 ? data.E / target : 0);
  const text = `Каждый аккумулятор в сети даёт ×2 к мощности. Нужно ещё ${needed} — по 2 на станцию.`;
  const icon = 'battery';

  if (toBuild > 0) {
    const steps = [
      {
        text:
          toBuild > 1
            ? `Постройте аккумулятор за ${formatMoney(cost)} — ещё ${toBuild} шт.`
            : `Постройте аккумулятор за ${formatMoney(cost)}`,
        done: false,
      },
      { text: 'Подключите его кабелем к сети станции', done: false },
    ];
    if (pendingCount > 0) {
      steps.push({ text: `Дождитесь стройки аккумуляторов (${buildTime} с)`, done: false });
    } else if (idleReady.length > 0) {
      steps.push({ text: 'Готовые аккумуляторы тоже подключите к сети', done: false });
    }
    return makeHint('Удвойте мощность аккумуляторами', text, steps, 'green', { icon, progress });
  }

  if (toWire > 0) {
    const steps = [
      { text: 'Аккумулятор построен', done: true },
      { text: 'Соедините его кабелем с генератором или сетью', done: false },
    ];
    if (pendingCount > 0) {
      steps.push({ text: `Дождитесь окончания стройки ещё ${pendingCount} шт. (${buildTime} с)`, done: false });
    }
    return makeHint('Подключите аккумуляторы', text, steps, 'green', { icon, progress });
  }

  if (pendingCount > 0) {
    const eta = Math.max(1, Math.ceil(Math.min(...data.pendingBatteries.map((b) => b.timer))));
    const allWired = pendingUnwired.length === 0;
    const steps = [
      { text: 'Аккумулятор построен', done: true },
      { text: `Дождитесь окончания стройки (осталось ${eta} с)`, done: false },
      allWired
        ? { text: 'Аккумулятор уже подключён кабелем к сети', done: true }
        : { text: 'Подключите аккумулятор кабелем к сети станции', done: false },
    ];
    return makeHint('Достройте аккумуляторы', text, steps, 'green', { icon, progress });
  }

  // Страховка: сюда попадать не должны, но подсказка всегда осмысленна.
  return makeHint(
    'Удвойте мощность аккумуляторами',
    text,
    [
      { text: `Постройте аккумулятор за ${formatMoney(cost)}`, done: false },
      { text: 'Подключите его кабелем к сети станции', done: false },
    ],
    'green',
    { icon, progress },
  );
}

function researchReadyHint(research) {
  const def = research.nextEraDef;
  const cost = Math.max(0, num(research.cost, 0));
  const name = def?.name || 'новая эпоха';
  const text =
    cost > 0
      ? `Условия выполнены, ${formatMoney(cost)} уже в казне. Откройте «Технологии» и исследуйте эпоху.`
      : 'Условия выполнены. Откройте вкладку «Технологии» и исследуйте новую эпоху.';
  return makeHint(
    `Откройте «${name}»`,
    text,
    [
      { text: 'Откройте панель «Технологии»', done: false },
      {
        text: cost > 0 ? `Нажмите «Исследовать» — спишется ${formatMoney(cost)}` : 'Нажмите «Исследовать» — это бесплатно',
        done: false,
      },
    ],
    'orange',
    { icon: 'research', progress: 1 },
  );
}

function researchRequirementsHint(research) {
  const def = research.nextEraDef;
  const eraName = def?.name || 'следующая эпоха';
  const reqs = Array.isArray(research.requirements) ? research.requirements.filter(isObj) : [];
  const missingCount = reqs.find((r) => !r.countDone);
  const missingMaxed = reqs.find((r) => r.countDone && !r.maxedDone) || reqs.find((r) => !r.maxedDone);
  const steps = capSteps(requirementSteps(reqs), MAX_STEPS);
  const progress = steps.length > 0 ? steps.filter((s) => s.done).length / steps.length : 0;

  if (missingCount) {
    const reqName = missingCount.name || getBuildingDef(missingCount.type)?.name || 'станцию';
    return makeHint(
      `Постройте «${reqName}»`,
      `Для эпохи «${eraName}» нужно построить «${reqName}»: ${num(missingCount.haveCount, 0)} из ${num(missingCount.needCount, 0)}.`,
      steps,
      'amber',
      { icon: 'research', progress },
    );
  }

  const reqName = missingMaxed?.name || getBuildingDef(missingMaxed?.type)?.name || 'станцию';
  return makeHint(
    `Прокачайте «${reqName}» до V`,
    `Для эпохи «${eraName}» прокачайте «${reqName}» до V уровня: ${num(missingMaxed?.haveMaxed, 0)} из ${num(missingMaxed?.needMaxed, 0)}.`,
    steps,
    'amber',
    { icon: 'research', progress },
  );
}

function researchMoneyHint(research, p) {
  const def = research.nextEraDef;
  const eraName = def?.name || 'следующая эпоха';
  const cost = Math.max(0, num(research.cost, 0));
  const cash = num(p.cash, 0);
  const short = Math.max(0, cost - cash);
  const income = Math.max(0, num(p.incomePerSec, 0));
  const text =
    `Для эпохи «${eraName}» нужно ${formatMoney(cost)}. Не хватает ${formatMoney(short)}.` +
    (income > 0 ? ` Доход: ${formatRate(income)}.` : '');
  const reqSteps = requirementSteps(research.requirements).filter((s) => s.done).slice(0, 3);
  const steps = [
    ...reqSteps,
    { text: `Накопите ${formatMoney(cost)} (есть ${formatMoney(cash)})`, done: false },
  ];
  return makeHint('Накопите на исследование', text, steps, 'amber', {
    icon: 'research',
    progress: cost > 0 ? clamp01(cash / cost) : 0,
  });
}

function cityHint(p, data, city) {
  const cost = Math.max(0, num(city.cost, 0));
  const cash = num(p.cash, 0);
  const capacityTight = data.exitCap > 0 && data.deliveredKw >= 0.8 * data.exitCap;
  const cap = getCityCapacity(city.id, 1);
  const pct = data.exitCap > 0 ? formatPercent(clamp01(data.deliveredKw / data.exitCap)) : '100%';

  let text;
  if (capacityTight) {
    text = `Сеть загружена на ${pct}. «${city.name}»: ${formatKw(cap)} и тариф ${formatTariff(city.tariff)}.`;
  } else {
    text = `«${city.name}»: ${formatKw(cap)}, тариф ${formatTariff(city.tariff)}. Цена входа — ${formatMoney(cost)}.`;
  }

  const steps = [
    { text: 'Откройте вкладку «Города» в правой панели', done: false },
    cash >= cost
      ? { text: `Купите город за ${formatMoney(cost)}`, done: false }
      : { text: `Накопите ${formatMoney(cost)} (есть ${formatMoney(cash)})`, done: false },
    {
      text: capacityTight
        ? `Проведите кабель к выходу «${city.name}»`
        : `Подключите «${city.name}» кабелем к сети`,
      done: false,
    },
  ];

  return makeHint(`Новый рынок: ${city.name}`, text, steps, 'cyan', {
    icon: 'city',
    progress: cash >= cost ? 1 : clamp01(cost > 0 ? cash / cost : 1),
  });
}

function raceHint(p, data, goal) {
  const cash = Math.max(0, num(p.cash, 0));
  const remaining = Math.max(0, goal - cash);

  if (cash >= goal) {
    return makeHint(
      'Цель достигнута!',
      `Вы накопили ${formatMoney(goal)} — миллион ваш! Осталось дождаться, когда матч засчитает победу.`,
      [
        { text: `Накопить ${formatMoney(goal)}`, done: true },
        { text: 'Дождаться победы в матче', done: false },
      ],
      'green',
      { icon: 'trophy', progress: 1 },
    );
  }

  const era = num(p.era, 0);
  const plasmaDef = getBuildingDef('plasma');
  const plasmaCost = num(plasmaDef?.buildCost, 180_000);
  const plasma = data.buildings.filter((b) => b.type === 'plasma');

  let plasmaStep;
  if (plasma.length === 0) {
    plasmaStep = { text: `Постройте плазменную станцию (${formatMoney(plasmaCost)})`, done: false };
  } else if (plasma.some((b) => num(b.level, 0) < 1)) {
    plasmaStep = { text: 'Достройте плазменную станцию', done: false };
  } else if (plasma.every((b) => num(b.level, 0) >= MAX_LEVEL)) {
    plasmaStep = { text: 'Плазменные станции уже на V уровне', done: true };
  } else {
    plasmaStep = { text: 'Улучшите плазменную станцию до V уровня', done: false };
  }

  const availableCity = CITIES.filter(
    (c) => num(c.cost, 0) > 0 && era >= num(c.requiresEra, 0) && !isCityUnlocked(data.cityStates, c.id),
  ).sort((a, b) => num(a.cost, 0) - num(b.cost, 0))[0];

  let cityStep;
  if (availableCity) {
    cityStep = {
      text: `Купите и подключите ${availableCity.name} (${formatMoney(availableCity.cost)})`,
      done: false,
    };
  } else {
    const bought = CITIES.filter((c) => isCityUnlocked(data.cityStates, c.id));
    const allMaxed = bought.every((c) => {
      const st = data.cityStates[c.id];
      const upTo = num(st?.upgrading?.toLevel, 0);
      return Math.max(num(st?.level, 1), upTo) >= MAX_LEVEL;
    });
    cityStep = allMaxed
      ? { text: 'Города и кабели уже на максимуме', done: true }
      : { text: 'Улучшайте города и кабели под нагрузку', done: false };
  }

  const steps = [
    { text: `Накопите ${formatMoney(remaining)} до цели`, done: false },
    plasmaStep,
    cityStep,
  ];

  const text =
    plasma.length === 0
      ? `До цели ${formatMoney(remaining)}. Постройте плазменную станцию — самый быстрый путь к миллиону.`
      : `До цели ${formatMoney(remaining)}. Улучшайте плазму до V, расширяйте города и каналы сбыта.`;

  return makeHint('Гонка за миллионом', text, steps, 'amber', {
    icon: 'goal',
    progress: goal > 0 ? clamp01(cash / goal) : 0,
  });
}

function finishedHint(p, snap, goal) {
  const selfId = p?.id ?? snap?.self?.id ?? null;
  const winnerId = snap?.winnerId ?? null;
  const won = selfId != null && winnerId != null && String(selfId) === String(winnerId);

  if (won) {
    return makeHint(
      'Победа!',
      `Вы первым заработали ${formatMoney(goal)} и победили. Сыграйте реванш и удержите корону.`,
      [
        { text: `Цель ${formatMoney(goal)} достигнута`, done: true },
        { text: 'Сыграйте реванш за новую империю', done: false },
      ],
      'green',
      { icon: 'trophy', progress: 1 },
    );
  }

  return makeHint(
    'Матч завершён',
    `Победил соперник. Нажмите «Реванш», чтобы первым дойти до ${formatMoney(goal)} в новой игре.`,
    [
      { text: 'Изучите итоги матча', done: true },
      { text: 'Сыграйте реванш и попробуйте снова', done: false },
    ],
    'orange',
    { icon: 'flag', progress: 0 },
  );
}

/* ────────────────────────────── Основная логика ────────────────────────────── */

function buildGoalHint(self, snapshot) {
  const snap = isObj(snapshot) ? snapshot : {};
  let p = isObj(self) ? self : null;
  if (!p && isObj(snap.self)) p = snap.self;
  if (!p) p = {};

  const goalRaw = num(snap.goal, num(isObj(snap.self) ? snap.self.goal : 0, GOAL));
  const goal = goalRaw > 0 ? goalRaw : GOAL;
  const elapsed = Math.max(0, num(snap.elapsed, 0));

  // Завершённый матч — короткая итоговая плашка.
  if (snap.status === 'finished') return finishedHint(p, snap, goal);

  const data = collect(p, elapsed);
  const era = num(p.era, 0);

  /* 1. Нет готовых генераторов → первая станция или дождаться стройки. */
  if (data.readyGens.length === 0) {
    if (data.pendingGens.length === 0) return firstStationHint();
    return pendingStationHint(data.pendingGens, data);
  }

  /* 2. Генераторы есть, но сеть не связана с купленным выходом → подключить. */
  if (!data.hasConnected) return connectHint(data);

  /* 3. Сеть связана, но мощность не доходит → проверить цепь. */
  if (data.deliveredKw <= 0) return circuitHint(data);

  /* 4. Эра 0: не хватает аккумуляторов (2 на генератор). В эпохах 1+ не навязываем. */
  if (era < 1) {
    const target = MAX_BATTERIES_PER_GENERATOR * data.G;
    if (target > 0 && data.E < target) return batteryHint(data);
  }

  /* 5–6. Исследование следующей эпохи. */
  const research = safeResearch(p);
  if (!research.maxed && research.nextEraDef) {
    if (research.canResearch) return researchReadyHint(research);
    if (!research.requirementsMet) return researchRequirementsHint(research);
    return researchMoneyHint(research, p);
  }

  /* 7. Доступный непокупной город: сеть загружена или хватает денег. */
  const nextCity = CITIES.filter(
    (c) => num(c.cost, 0) > 0 && era >= num(c.requiresEra, 0) && !isCityUnlocked(data.cityStates, c.id),
  ).sort((a, b) => num(a.requiresEra, 0) - num(b.requiresEra, 0) || num(a.cost, 0) - num(b.cost, 0))[0];

  if (nextCity) {
    const capacityTight = data.exitCap > 0 && data.deliveredKw >= 0.8 * data.exitCap;
    const canAfford = num(p.cash, 0) >= num(nextCity.cost, 0);
    if (capacityTight || canAfford) return cityHint(p, data, nextCity);
  }

  /* 8. Все эпохи открыты → гонка за миллионом. */
  return raceHint(p, data, goal);
}

/**
 * Динамическая подсказка-цель игроку.
 * @param {object|null|undefined} self — PlayerState (self из снапшота)
 * @param {object|null|undefined} snapshot — снапшот игры `{ goal, elapsed, status, winnerId, self, ... }`
 * @returns {{ title: string, text: string, steps: Array<{text: string, done: boolean}>, tone: 'amber'|'green'|'cyan'|'orange', icon: string, progress: number|null }}
 */
export function getGoalHint(self, snapshot) {
  try {
    let s = self;
    let snap = snapshot;
    // Дружелюбная перегрузка: getGoalHint(snapshot) тоже работает.
    if (!isObj(snap) && isObj(s) && isObj(s.self) && !isObj(s.buildings)) {
      snap = s;
      s = s.self;
    }
    return buildGoalHint(s, snap);
  } catch {
    const goal = Math.max(1, num(isObj(snapshot) ? snapshot.goal : 0, GOAL));
    return makeHint(
      `Цель — ${formatMoney(goal)}`,
      'Стройте станции, подключайте города и растите доход. Подсказка обновится на следующем ходу.',
      [{ text: 'Постройте станцию и подключите её кабелем к Новгороду', done: false }],
      'amber',
      { icon: 'goal', progress: 0 },
    );
  }
}

export default getGoalHint;
