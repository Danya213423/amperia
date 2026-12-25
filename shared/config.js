/**
 * АМПЕРИЯ — центральная конфигурация и баланс.
 * Этот файл используется и клиентом, и сервером, и ботом, и тестами.
 * Меняя числа здесь, вы меняете баланс всей игры.
 */

export const GAME_TITLE = 'АМПЕРИЯ';
export const GAME_TAGLINE = 'Энергетическая гонка';
export const GOAL = 1_000_000;
export const START_CASH = 7_500;

export const TICK_RATE = 5; // серверных тиков в секунду
export const TICK_MS = 1000 / TICK_RATE;
export const OFFLINE_TICK_MS = 100;

export const REFUND_RATE = 0.5;
export const MAX_LEVEL = 5;
export const LEVEL_MULT = [0, 1, 1.6, 2.4, 3.6, 5];

/** Каждый аккумулятор в сети даёт ×2, но не более 2 аккумуляторов на станцию. */
export const MAX_BATTERIES_PER_GENERATOR = 2;
export const BATTERY_MULTIPLIER = 2;
export const MAX_BATTERY_FACTOR = BATTERY_MULTIPLIER ** MAX_BATTERIES_PER_GENERATOR; // 4

/** Пик спроса: последние 20 секунд каждого 90-секундного цикла тариф ×1.5. */
export const PEAK_CYCLE = 90;
export const PEAK_DURATION = 20;
export const PEAK_MULTIPLIER = 1.5;

/** Кабели */
export const WIRE_MAX_LENGTH = 16;
export const WIRE_BUILD_COST_PER_TILE = 16;

export const PORTS = {
  generator: 4,
  battery: 2,
  transformer: 16,
  exit: 8,
};

/** Цвета игроков. Без фиолетового/индиго — фирменный янтарный + холодные/тёплые акценты. */
export const PLAYER_COLORS = [
  '#FFC43D', // янтарный
  '#4CC9F0', // голубой
  '#FF7A59', // коралловый
  '#63D68B', // мятный
  '#F25F8B', // розовый
  '#F4F1E8', // слоновая кость
];

export const BOT_PROFILES = [
  { name: 'Геннадий Вольтов', company: 'ВольтПром', color: '#FF7A59' },
  { name: 'Алиса Киловатт', company: 'ФазаБизнес', color: '#4CC9F0' },
  { name: 'Макс Амперов', company: 'АмперХолдинг', color: '#63D68B' },
  { name: 'Роза Фазовая', company: 'Разряд Инк.', color: '#F25F8B' },
  { name: 'Лев Трансформаторов', company: 'Сеть-Гигант', color: '#F4F1E8' },
  { name: 'Ева Реакторная', company: 'Плазма-Корп', color: '#FFC43D' },
];

/**
 * Эпохи. next era открывается исследованием: нужны станции предыдущей эпохи
 * (count — всего построено, maxed — сколько прокачано до V уровня) и плата.
 */
export const ERAS = [
  {
    id: 0,
    key: 'battery',
    name: 'Эра аккумуляторов',
    shortName: 'Аккумуляторы',
    tagline: 'Первые ватты',
    description:
      'Мини-станция, трансформатор и аккумуляторы. Каждый подключённый аккумулятор удваивает мощность станций в сети.',
    accent: '#FFC43D',
    researchCost: 0,
    requires: null,
  },
  {
    id: 1,
    key: 'steam',
    name: 'Паровая эра',
    shortName: 'Пар',
    tagline: 'Пар и турбины',
    description:
      'Паровые станции дают в разы больше мощности. Пора подключать второй город и строить надёжную магистраль.',
    accent: '#FF9F43',
    researchCost: 3_500,
    requires: [{ type: 'mini', count: 2, maxed: 1 }],
  },
  {
    id: 2,
    key: 'hydro',
    name: 'Гидроэра',
    shortName: 'Гидро',
    tagline: 'Сила реки',
    description:
      'Гидростанции строятся только на воде. Они мощные и дешёвые в обслуживании, но требуют крепких линий и новых рынков.',
    accent: '#4CC9F0',
    researchCost: 18_000,
    requires: [{ type: 'steam', count: 2, maxed: 1 }],
  },
  {
    id: 3,
    key: 'nuclear',
    name: 'Атомная эра',
    shortName: 'Атом',
    tagline: 'Энергия ядра',
    description:
      'Атомная станция — сердце вашей империи. Огромная мощность для крупнейших городов и путь к плазме.',
    accent: '#63D68B',
    researchCost: 80_000,
    requires: [{ type: 'hydro', count: 2, maxed: 1 }],
  },
  {
    id: 4,
    key: 'plasma',
    name: 'Плазменная эра',
    shortName: 'Плазма',
    tagline: 'Звёздное сердце',
    description:
      'Плазменный реактор — вершина технологий. Он способен довести вас до заветного миллиона быстрее всех.',
    accent: '#FFE08A',
    researchCost: 180_000,
    requires: [{ type: 'nuclear', count: 1, maxed: 1 }],
  },
];

/**
 * Здания.
 * category: generator | storage | grid
 * maxLevel: 5 у генераторов, 1 у аккумулятора и трансформатора.
 * upgradeCosts[i] / upgradeTimes[i] — переход с уровня (i+1) на (i+2).
 */
export const BUILDINGS = {
  mini: {
    key: 'mini',
    name: 'Мини-станция',
    shortName: 'Мини',
    category: 'generator',
    era: 0,
    icon: 'mini',
    description: 'Компактный генератор для старта. 10 кВт на I уровне, до 50 кВт на V.',
    baseOutput: 10,
    buildCost: 250,
    buildTime: 6,
    upgradeCosts: [200, 350, 600, 1000],
    upgradeTimes: [5, 7, 10, 14],
    waterOnly: false,
    maxLevel: 5,
  },
  battery: {
    key: 'battery',
    name: 'Аккумулятор',
    shortName: 'Аккумулятор',
    category: 'storage',
    era: 0,
    icon: 'battery',
    description:
      '×2 к мощности станций в сети. До 2 аккумуляторов на каждую станцию. Неважно, как именно они подключены.',
    baseOutput: 0,
    buildCost: 400,
    buildTime: 3,
    upgradeCosts: [],
    upgradeTimes: [],
    waterOnly: false,
    maxLevel: 1,
  },
  transformer: {
    key: 'transformer',
    name: 'Трансформатор',
    shortName: 'Трансформатор',
    category: 'grid',
    era: 0,
    icon: 'transformer',
    description: 'Узел-концентратор на 16 портов. Собирает линии и аккумуляторы в единую сеть.',
    baseOutput: 0,
    buildCost: 600,
    buildTime: 4,
    upgradeCosts: [],
    upgradeTimes: [],
    waterOnly: false,
    maxLevel: 1,
  },
  steam: {
    key: 'steam',
    name: 'Паровая станция',
    shortName: 'Паровая',
    category: 'generator',
    era: 1,
    icon: 'steam',
    description: 'Мощная турбина. 50 кВт на I уровне, до 250 кВт на V.',
    baseOutput: 50,
    buildCost: 5_000,
    buildTime: 20,
    upgradeCosts: [3_800, 6_500, 11_000, 18_000],
    upgradeTimes: [14, 20, 28, 40],
    waterOnly: false,
    maxLevel: 5,
  },
  hydro: {
    key: 'hydro',
    name: 'Гидростанция',
    shortName: 'Гидро',
    category: 'generator',
    era: 2,
    icon: 'hydro',
    description: 'Строится только на клетках реки. 90 кВт на I уровне, до 450 кВт на V.',
    baseOutput: 90,
    buildCost: 24_000,
    buildTime: 35,
    upgradeCosts: [20_000, 32_000, 52_000, 85_000],
    upgradeTimes: [24, 36, 52, 74],
    waterOnly: true,
    maxLevel: 5,
  },
  nuclear: {
    key: 'nuclear',
    name: 'Атомная станция',
    shortName: 'Атомная',
    category: 'generator',
    era: 3,
    icon: 'nuclear',
    description: 'Гигант энергетики. 220 кВт на I уровне, до 1 100 кВт на V.',
    baseOutput: 220,
    buildCost: 85_000,
    buildTime: 60,
    upgradeCosts: [65_000, 100_000, 150_000, 230_000],
    upgradeTimes: [45, 65, 90, 125],
    waterOnly: false,
    maxLevel: 5,
  },
  plasma: {
    key: 'plasma',
    name: 'Плазменная станция',
    shortName: 'Плазма',
    category: 'generator',
    era: 4,
    icon: 'plasma',
    description: 'Вершина технологий. 600 кВт на I уровне, до 3 000 кВт на V.',
    baseOutput: 600,
    buildCost: 180_000,
    buildTime: 80,
    upgradeCosts: [140_000, 220_000, 340_000, 520_000],
    upgradeTimes: [50, 75, 110, 150],
    waterOnly: false,
    maxLevel: 5,
  },
};

export const BUILDING_ORDER = ['mini', 'battery', 'transformer', 'steam', 'hydro', 'nuclear', 'plasma'];
export const GENERATOR_TYPES = ['mini', 'steam', 'hydro', 'nuclear', 'plasma'];

/**
 * Города-выходы. Каждый город — узел сети с пропускной способностью (кВт).
 * tariff — цена за кВт·ч (в игровых секундах 1 кВт при тарифе 0.12 даёт $0.12/сек).
 */
export const CITIES = [
  {
    id: 'novgorod',
    name: 'Новгород',
    subtitle: 'Домашний рынок',
    description: 'Стабильный спрос и низкий тариф. С этого выхода начинается любая империя.',
    tariff: 0.12,
    x: 25,
    y: 8,
    requiresEra: 0,
    cost: 0,
    capacities: [250, 650, 1_600, 4_000, 10_000],
    upgradeCosts: [800, 2_500, 7_000, 20_000],
    upgradeTimes: [6, 11, 18, 28],
    accent: '#FFC43D',
    icon: 'home',
  },
  {
    id: 'svetlogorsk',
    name: 'Светлогорск',
    subtitle: 'Курортный кластер',
    description: 'Платёжеспособные потребители и приятный тариф. Открывается в Паровую эру.',
    tariff: 0.16,
    x: 2,
    y: 2,
    requiresEra: 1,
    cost: 7_500,
    capacities: [900, 2_200, 5_000, 11_000, 24_000],
    upgradeCosts: [5_000, 12_000, 30_000, 70_000],
    upgradeTimes: [10, 16, 25, 38],
    accent: '#4CC9F0',
    icon: 'resort',
  },
  {
    id: 'mednogorsk',
    name: 'Медногорск',
    subtitle: 'Промышленный узел',
    description: 'Заводы и комбинаты. Большая пропускная способность и тариф повыше.',
    tariff: 0.22,
    x: 1,
    y: 11,
    requiresEra: 2,
    cost: 40_000,
    capacities: [2_500, 6_000, 14_000, 30_000, 65_000],
    upgradeCosts: [26_000, 60_000, 140_000, 300_000],
    upgradeTimes: [16, 25, 38, 55],
    accent: '#FF7A59',
    icon: 'factory',
  },
  {
    id: 'atomgrad',
    name: 'Атомград',
    subtitle: 'Наукоград будущего',
    description: 'Самый высокий тариф и огромный спрос. Для тех, кто достроил атомную эру.',
    tariff: 0.3,
    x: 21,
    y: 1,
    requiresEra: 3,
    cost: 140_000,
    capacities: [6_000, 14_000, 30_000, 65_000, 140_000],
    upgradeCosts: [90_000, 200_000, 450_000, 900_000],
    upgradeTimes: [22, 34, 50, 72],
    accent: '#63D68B',
    icon: 'future',
  },
];

export const CITY_BY_ID = Object.fromEntries(CITIES.map((c) => [c.id, c]));

/**
 * Уровни кабеля. upgradeTime — время перехода на следующий уровень (не зависит от длины).
 * Стоимость улучшения = upgradeCostPerTile × длина линии в клетках.
 */
export const WIRE_LEVELS = [
  { level: 1, capacity: 150, buildCostPerTile: WIRE_BUILD_COST_PER_TILE, upgradeCostPerTile: 12, upgradeTime: 4 },
  { level: 2, capacity: 400, upgradeCostPerTile: 24, upgradeTime: 6 },
  { level: 3, capacity: 1_000, upgradeCostPerTile: 48, upgradeTime: 9 },
  { level: 4, capacity: 2_400, upgradeCostPerTile: 95, upgradeTime: 13 },
  { level: 5, capacity: 5_500, upgradeCostPerTile: 180, upgradeTime: 18 },
  { level: 6, capacity: 12_000, upgradeCostPerTile: 340, upgradeTime: 24 },
  { level: 7, capacity: 26_000, upgradeCostPerTile: 650, upgradeTime: 32 },
];
export const MAX_WIRE_LEVEL = WIRE_LEVELS.length;

/* ────────────────────────────── Хелперы ────────────────────────────── */

export function getEra(id) {
  return ERAS[id] || ERAS[0];
}

export function getBuildingDef(type) {
  return BUILDINGS[type] || null;
}

export function getCityDef(id) {
  return CITY_BY_ID[id] || null;
}

export function getMaxLevel(type) {
  const def = BUILDINGS[type];
  return def ? def.maxLevel : 0;
}

/** Стоимость следующего уровня здания (currentLevel 1..4 → upgradeCosts[currentLevel-1]). */
export function getBuildingUpgradeCost(type, currentLevel) {
  const def = BUILDINGS[type];
  if (!def || currentLevel >= def.maxLevel) return null;
  return def.upgradeCosts[currentLevel - 1];
}

export function getBuildingUpgradeTime(type, currentLevel) {
  const def = BUILDINGS[type];
  if (!def || currentLevel >= def.maxLevel) return null;
  return def.upgradeTimes[currentLevel - 1];
}

/** Стоимость и время улучшения кабеля с уровня wireLevel на следующий. */
export function getWireUpgradeCost(wireLevel, length) {
  if (wireLevel >= MAX_WIRE_LEVEL) return null;
  return WIRE_LEVELS[wireLevel - 1].upgradeCostPerTile * length;
}

export function getWireUpgradeTime(wireLevel) {
  if (wireLevel >= MAX_WIRE_LEVEL) return null;
  return WIRE_LEVELS[wireLevel - 1].upgradeTime;
}

export function getWireCapacity(wireLevel) {
  return WIRE_LEVELS[Math.max(1, Math.min(MAX_WIRE_LEVEL, wireLevel)) - 1].capacity;
}

export function getCityUpgradeCost(cityId, currentLevel) {
  const def = CITY_BY_ID[cityId];
  if (!def || currentLevel >= def.capacities.length) return null;
  return def.upgradeCosts[currentLevel - 1];
}

export function getCityUpgradeTime(cityId, currentLevel) {
  const def = CITY_BY_ID[cityId];
  if (!def || currentLevel >= def.capacities.length) return null;
  return def.upgradeTimes[currentLevel - 1];
}

export function getCityCapacity(cityId, level) {
  const def = CITY_BY_ID[cityId];
  if (!def || level < 1) return 0;
  return def.capacities[Math.min(level, def.capacities.length) - 1];
}

export function getCityMaxLevel(cityId) {
  const def = CITY_BY_ID[cityId];
  return def ? def.capacities.length : 0;
}

export function cityNodeId(cityId) {
  return `exit:${cityId}`;
}

export function isCityNodeId(nodeId) {
  return typeof nodeId === 'string' && nodeId.startsWith('exit:');
}

export function cityIdFromNodeId(nodeId) {
  return isCityNodeId(nodeId) ? nodeId.slice(5) : null;
}

/** Информация о пике спроса для текущего времени матча. */
export function getPeakInfo(elapsed = 0) {
  const t = Math.max(0, elapsed);
  const pos = t % PEAK_CYCLE;
  const active = pos >= PEAK_CYCLE - PEAK_DURATION;
  const secondsLeft = active ? PEAK_CYCLE - pos : PEAK_CYCLE - PEAK_DURATION - pos;
  return {
    active,
    multiplier: active ? PEAK_MULTIPLIER : 1,
    secondsLeft: Math.max(0, secondsLeft),
    cycle: PEAK_CYCLE,
    duration: PEAK_DURATION,
  };
}

/** Мощность генератора на уровне level без аккумуляторов. */
export function getGeneratorBaseOutput(type, level) {
  const def = BUILDINGS[type];
  if (!def || def.category !== 'generator' || level < 1) return 0;
  return def.baseOutput * LEVEL_MULT[Math.min(level, MAX_LEVEL)];
}
