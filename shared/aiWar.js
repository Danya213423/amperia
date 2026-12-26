/**
 * AI-WAR (Эпоха 2) — общая логика для движка, сервера, ботов и клиента.
 * Чистый ESM без зависимостей от DOM/Node.
 *
 * Что здесь:
 *  - территория ИИ (клетки x 22..27, y 11..17) и ИИ-серверы 4 стадий;
 *  - питание ИИ от сети игрока (спрос/выработка), доход ИИ;
 *  - ПВО (3 уровня скорости, 5 уровней мощности), дроны и ракеты (баллистика / Орешник);
 *  - события для 3D-эффектов (трассеры, взрывы) и снапшот для клиента;
 *  - продолжение матча после 1 000 000 (Эпоха 2).
 */
import { BUILDINGS, CITIES, getGeneratorBaseOutput } from './config.js';

export const AI_TERRITORY = { x0: 22, x1: 27, y0: 11, y1: 17 };
export const ERA2_GOAL = 5_000_000;
export const AI_UNLOCK_ERA = 4;

export const AI_STAGES = [
  {
    stage: 1,
    key: 'beggar',
    name: 'Нищая модель',
    short: 'ИИ-1',
    cost: 40_000,
    buildTime: 20,
    demandKw: 250,
    tariff: 0.5,
    color: '#8be9fd',
    desc: 'Слабая модель. Ей хватает энергии одного города — но и платит она скромно.',
  },
  {
    stage: 2,
    key: 'neuro',
    name: 'Нейросеть',
    short: 'ИИ-2',
    cost: 85_000,
    buildTime: 35,
    demandKw: 650,
    tariff: 1.0,
    color: '#63d68b',
    desc: 'Умнее и прожорливее: требует как два города, платит вдвое больше.',
  },
  {
    stage: 3,
    key: 'hyper',
    name: 'Гиперсеть',
    short: 'ИИ-3',
    cost: 170_000,
    buildTime: 55,
    demandKw: 1600,
    tariff: 2.0,
    color: '#ffc43d',
    desc: 'Промышленный интеллект. Нужна серьёзная генерация и аккумуляторы.',
  },
  {
    stage: 4,
    key: 'singularity',
    name: 'Сингулярность',
    short: 'ИИ-4',
    cost: 340_000,
    buildTime: 85,
    demandKw: 4000,
    tariff: 4.0,
    color: '#ff7a59',
    desc: 'Вершина эволюции. Питается всем, что вырабатывает твоя империя.',
  },
];

export const AA_LEVELS = [
  { level: 1, cost: 12_000, damage: 14, range: 9, cooldown: 0.55, name: 'ПВО «Щит-1»' },
  { level: 2, cost: 22_000, damage: 24, range: 10, cooldown: 0.45, name: 'ПВО «Щит-2»' },
  { level: 3, cost: 40_000, damage: 38, range: 11, cooldown: 0.38, name: 'ПВО «Щит-3»' },
  { level: 4, cost: 70_000, damage: 58, range: 12, cooldown: 0.3, name: 'ПВО «Щит-4»' },
  { level: 5, cost: 120_000, damage: 85, range: 13, cooldown: 0.24, name: 'ПВО «Щит-5»' },
];

export const AA_SPEED = {
  1: { key: 1, name: 'Спокойно', mult: 1 },
  2: { key: 2, name: 'Быстро', mult: 1.5 },
  3: { key: 3, name: 'Турбо', mult: 2.2 },
};

export const DRONE_LEVELS = [
  { level: 1, cost: 8_000, hp: 60, speed: 1.6, damage: 0.035, name: 'Дрон-разведчик' },
  { level: 2, cost: 15_000, hp: 95, speed: 1.9, damage: 0.05, name: 'Ударный дрон' },
  { level: 3, cost: 28_000, hp: 140, speed: 2.2, damage: 0.07, name: 'Дрон-охотник' },
  { level: 4, cost: 50_000, hp: 200, speed: 2.5, damage: 0.095, name: 'Тяжёлый дрон' },
  { level: 5, cost: 90_000, hp: 290, speed: 2.9, damage: 0.13, name: 'Рой-лидер' },
];

export const MISSILE_TYPES = {
  ballistic: {
    key: 'ballistic',
    name: 'Баллистическая ракета',
    cost: 25_000,
    hp: 40,
    speed: 2.0,
    factor: 0.5,
    duration: 25,
    minStage: 2,
    cooldown: 8,
    color: '#ff9f43',
    desc: 'Прилетает и режет доход города вдвое на 25 секунд. Дрон-ПВО нужен, чтобы сбить.',
  },
  oreshnik: {
    key: 'oreshnik',
    name: 'Орешник',
    cost: 120_000,
    hp: 180,
    speed: 3.2,
    factor: 0.25,
    duration: 45,
    minStage: 4,
    cooldown: 20,
    color: '#ff4d4d',
    desc: 'Самая мощная ракета. Оставляет от дохода города лишь четверть на 45 секунд.',
  },
};

export const AI_MAX_SERVERS = 4;
export const AI_MAX_AA = 4;
export const AI_MAX_DRONES = 6;
export const AI_MAX_MISSILES = 4;
export const AI_EVENTS_LIMIT = 30;
export const AI_SNAPSHOT_EVENTS = 20;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

function fail(code, error) {
  return { ok: false, code, error };
}

function formatMoney(amount) {
  const rounded = Math.round(Number(amount) || 0);
  return `$${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

export function isAiTerritory(x, y) {
  return x >= AI_TERRITORY.x0 && x <= AI_TERRITORY.x1 && y >= AI_TERRITORY.y0 && y <= AI_TERRITORY.y1;
}

export function isAiUnlocked(player) {
  if (!player) return false;
  return Boolean(player.era2 || player.ai?.unlocked || num(player.era, 0) >= AI_UNLOCK_ERA);
}

export function createAiState() {
  return {
    unlocked: false,
    servers: {},
    nextServerId: 1,
    aa: {},
    nextAaId: 1,
    aaSpeed: 1,
    droneLevel: 0,
    droneCooldown: 0,
    missileCooldown: 0,
    drones: [],
    missiles: [],
    sabotage: 0,
    cityStrike: null,
    aiIncomePerSec: 0,
    aiPoweredKw: 0,
    aiDemandKw: 0,
    cityMultiplier: 1,
    miniPenalty: 1,
  };
}

export function initAiWarPlayer(player) {
  if (!player || typeof player !== 'object') return null;
  if (!player.ai || typeof player.ai !== 'object') player.ai = createAiState();
  return player.ai;
}

function ensureAiWar(state) {
  if (!state.aiWar || typeof state.aiWar !== 'object') {
    state.aiWar = { seq: 1, events: [], nextDroneId: 1, nextMissileId: 1 };
  }
  if (!Array.isArray(state.aiWar.events)) state.aiWar.events = [];
  if (!Number.isFinite(state.aiWar.seq)) state.aiWar.seq = 1;
  if (!Number.isFinite(state.aiWar.nextDroneId)) state.aiWar.nextDroneId = 1;
  if (!Number.isFinite(state.aiWar.nextMissileId)) state.aiWar.nextMissileId = 1;
  return state.aiWar;
}

function pushEvent(state, event) {
  const war = ensureAiWar(state);
  const item = {
    id: `e${war.seq++}`,
    t: num(state.elapsed, 0),
    kind: event.kind || 'info',
    x: num(event.x, 0),
    y: num(event.y, 0),
    x2: num(event.x2, event.x),
    y2: num(event.y2, event.y),
    color: event.color || '#ffe066',
    ownerId: event.ownerId || null,
    targetId: event.targetId || null,
  };
  war.events.push(item);
  while (war.events.length > AI_EVENTS_LIMIT) war.events.shift();
  return item;
}

function pushFeed(state, player, kind, text) {
  if (!state.feed) state.feed = [];
  const seq = Number.isFinite(state.feedSeq) ? state.feedSeq : 1;
  state.feed.push({
    id: `f${seq}`,
    t: num(state.elapsed, 0),
    playerId: player?.id ?? null,
    kind,
    text,
  });
  state.feedSeq = seq + 1;
  while (state.feed.length > 40) state.feed.shift();
}

function allPlayers(state) {
  return Object.values(state.players || {}).filter((p) => p && !p.abandoned);
}

function occupiedTiles(state) {
  const set = new Set();
  for (const p of allPlayers(state)) {
    for (const b of Object.values(p.buildings || {})) {
      if (b && Number.isFinite(b.x) && Number.isFinite(b.y)) set.add(`${b.x},${b.y}`);
    }
    const ai = p.ai;
    if (ai) {
      for (const s of Object.values(ai.servers || {})) {
        if (s) set.add(`${s.x},${s.y}`);
      }
      for (const a of Object.values(ai.aa || {})) {
        if (a) set.add(`${a.x},${a.y}`);
      }
    }
  }
  for (const c of CITIES) set.add(`${c.x},${c.y}`);
  return set;
}

function findFreeAiTile(state) {
  const occupied = occupiedTiles(state);
  for (let y = AI_TERRITORY.y0; y <= AI_TERRITORY.y1; y += 1) {
    for (let x = AI_TERRITORY.x0; x <= AI_TERRITORY.x1; x += 1) {
      if (!occupied.has(`${x},${y}`)) return { x, y };
    }
  }
  return null;
}

function findFreeTileNear(state, cx, cy, maxRadius = 6) {
  const occupied = occupiedTiles(state);
  for (let r = 0; r <= maxRadius; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x > 27 || y < 0 || y > 17) continue;
        if (occupied.has(`${x},${y}`)) continue;
        return { x, y };
      }
    }
  }
  return findFreeAiTile(state);
}

function firstBuildingTile(player) {
  for (const b of Object.values(player?.buildings || {})) {
    if (b && Number.isFinite(b.x) && Number.isFinite(b.y)) return { x: b.x, y: b.y };
  }
  return null;
}

function bestCityTile(player) {
  let best = null;
  for (const city of CITIES) {
    const cs = player?.cities?.[city.id];
    if (!cs || !cs.unlocked) continue;
    const level = num(cs.level, 1);
    if (!best || level > best.level) best = { x: city.x, y: city.y, level, cityId: city.id };
  }
  return best || { x: CITIES[0].x, y: CITIES[0].y, level: 1, cityId: CITIES[0].id };
}

function nearestTargetTile(target, fromX, fromY) {
  let best = null;
  let bestD = Infinity;
  for (const b of Object.values(target?.buildings || {})) {
    if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
    const d = Math.hypot(b.x - fromX, b.y - fromY);
    if (d < bestD) {
      bestD = d;
      best = { x: b.x, y: b.y };
    }
  }
  if (best) return best;
  return bestCityTile(target);
}

function spawnPoint(player) {
  const ai = player?.ai;
  if (ai) {
    for (const s of Object.values(ai.servers || {})) {
      if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) return { x: s.x, y: s.y };
    }
  }
  return firstBuildingTile(player) || { x: 24, y: 14 };
}

function miniPenaltyFor(player, power) {
  let count = 0;
  let maxLevel = 0;
  let miniBaseKw = 0;
  for (const b of Object.values(player?.buildings || {})) {
    if (!b || b.type !== 'mini' || b.status !== 'ready') continue;
    const level = num(b.level, 0);
    if (level < 1) continue;
    count += 1;
    maxLevel = Math.max(maxLevel, level);
    miniBaseKw += getGeneratorBaseOutput('mini', level);
  }
  if (count <= 3 && maxLevel <= 3) return { factor: 1, share: 0, count, maxLevel };
  const factor = clamp(1 - 0.08 * Math.max(0, count - 3) - 0.12 * Math.max(0, maxLevel - 3), 0.35, 1);
  const baseKw = num(power?.baseKw, 0);
  const share = baseKw > 0 ? clamp(miniBaseKw / baseKw, 0, 1) : 0;
  return { factor, share, count, maxLevel };
}

function computeAiEconomy(player, power) {
  const ai = player.ai;
  const potential = Math.max(0, num(power?.potentialKw, 0));
  const servers = Object.values(ai.servers || {})
    .filter((s) => s && s.status === 'ready' && s.stage >= 1)
    .sort((a, b) => b.stage - a.stage || String(a.id).localeCompare(String(b.id)));
  let remaining = potential;
  let demandKw = 0;
  let poweredKw = 0;
  let income = 0;
  for (const server of servers) {
    const def = AI_STAGES[Math.min(AI_STAGES.length - 1, Math.max(0, server.stage - 1))];
    const demand = def.demandKw;
    const alloc = Math.min(demand, remaining);
    remaining -= alloc;
    demandKw += demand;
    poweredKw += alloc;
    income += alloc * def.tariff;
  }
  ai.aiDemandKw = demandKw;
  ai.aiPoweredKw = poweredKw;
  ai.aiIncomePerSec = income;
  return { income, demandKw, poweredKw };
}

function cityMultiplierFor(state, player, power) {
  const ai = player.ai;
  const mini = miniPenaltyFor(player, power);
  let mult = 1 - mini.share * (1 - mini.factor);
  ai.miniPenalty = mini.factor;
  const sabotage = clamp(num(ai.sabotage, 0), 0, 0.55);
  mult *= 1 - sabotage;
  if (ai.cityStrike && num(state.elapsed, 0) < num(ai.cityStrike.until, 0)) {
    mult *= clamp(num(ai.cityStrike.factor, 1), 0.05, 1);
  } else if (ai.cityStrike) {
    ai.cityStrike = null;
  }
  ai.cityMultiplier = mult;
  return mult;
}

function aaDef(level) {
  return AA_LEVELS[clamp(Math.round(num(level, 1)), 1, AA_LEVELS.length) - 1];
}

function aaRange(player) {
  let range = 0;
  for (const turret of Object.values(player.ai?.aa || {})) {
    if (!turret) continue;
    range = Math.max(range, aaDef(turret.level).range);
  }
  return range;
}

function applyStrike(state, target, missile) {
  const ai = target.ai;
  const until = num(state.elapsed, 0) + num(missile.duration, 20);
  const factor = clamp(num(missile.factor, 0.5), 0.05, 1);
  if (!ai.cityStrike || factor < num(ai.cityStrike.factor, 1) || until > num(ai.cityStrike.until, 0)) {
    ai.cityStrike = { factor, until, cityId: missile.cityId || null, kind: missile.kind || 'ballistic' };
  }
}

/**
 * Главный тик ИИ-войны. Вызывается из tickGame один раз за тик.
 * @returns {Record<string, {cityMultiplier:number, aiIncome:number, aiPoweredKw:number, aiDemandKw:number}>}
 */
export function tickAiWar(state, dt, powers = {}) {
  const war = ensureAiWar(state);
  const players = allPlayers(state);
  const mods = {};
  const elapsed = num(state.elapsed, 0);
  const step = clamp(num(dt, 0), 0, 0.5);

  for (const player of players) {
    const ai = initAiWarPlayer(player);
    if (!ai.unlocked && isAiUnlocked(player)) {
      ai.unlocked = true;
      pushFeed(state, player, 'ai', `<${player.name}>: открыта территория ИИ! Стройте ИИ-серверы и питайте их энергией.`);
    }
    // Таймеры серверов.
    for (const server of Object.values(ai.servers || {})) {
      if (!server || server.status === 'ready') continue;
      server.timer = Math.max(0, num(server.timer, 0) - dt);
      if (server.timer > 0) continue;
      server.timer = 0;
      server.stage = num(server.targetStage, server.stage || 1);
      server.targetStage = server.stage;
      server.status = 'ready';
      const def = AI_STAGES[clamp(server.stage - 1, 0, AI_STAGES.length - 1)];
      pushFeed(state, player, 'ai', `<${player.name}>: ИИ-сервер «${def.name}» готов!`);
    }
    ai.droneCooldown = Math.max(0, num(ai.droneCooldown, 0) - dt);
    ai.missileCooldown = Math.max(0, num(ai.missileCooldown, 0) - dt);
    ai.sabotage = Math.max(0, num(ai.sabotage, 0) - 0.012 * dt);
  }

  // Экономика ИИ и множители городов.
  for (const player of players) {
    const power = powers[player.id] || {};
    const econ = computeAiEconomy(player, power);
    const cityMultiplier = cityMultiplierFor(state, player, power);
    mods[player.id] = {
      cityMultiplier,
      aiIncome: econ.income,
      aiPoweredKw: econ.poweredKw,
      aiDemandKw: econ.demandKw,
    };
  }

  // Дроны: движение и саботаж.
  for (const player of players) {
    const ai = player.ai;
    if (!Array.isArray(ai.drones)) ai.drones = [];
    for (const drone of ai.drones) {
      if (!drone) continue;
      const target = state.players?.[drone.targetId];
      if (!target || target.abandoned) {
        drone.hp = 0;
        continue;
      }
      const tgt = nearestTargetTile(target, drone.x, drone.y);
      const dx = tgt.x - drone.x;
      const dy = tgt.y - drone.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.85) {
        const sp = num(drone.speed, 1.6) * step;
        drone.x += (dx / dist) * Math.min(sp, dist);
        drone.y += (dy / dist) * Math.min(sp, dist);
      } else {
        const tAi = initAiWarPlayer(target);
        tAi.sabotage = clamp(num(tAi.sabotage, 0) + num(drone.damage, 0.04) * step, 0, 0.55);
        drone.attackT = num(drone.attackT, 0) + step;
        if (drone.attackT >= 1.4) {
          drone.attackT = 0;
          pushEvent(state, {
            kind: 'hit',
            x: drone.x,
            y: drone.y,
            x2: tgt.x,
            y2: tgt.y,
            color: '#ff7a59',
            ownerId: player.id,
            targetId: target.id,
          });
        }
      }
    }
    ai.drones = ai.drones.filter((d) => d && num(d.hp, 0) > 0);
  }

  // Ракеты: движение и удар.
  for (const player of players) {
    const ai = player.ai;
    if (!Array.isArray(ai.missiles)) ai.missiles = [];
    for (const missile of ai.missiles) {
      if (!missile) continue;
      const target = state.players?.[missile.targetId];
      if (!target || target.abandoned) {
        missile.hp = 0;
        continue;
      }
      const dx = num(missile.toX, 0) - num(missile.x, 0);
      const dy = num(missile.toY, 0) - num(missile.y, 0);
      const dist = Math.hypot(dx, dy);
      if (dist > 0.55) {
        const sp = num(missile.speed, 2) * step;
        missile.x = num(missile.x, 0) + (dx / dist) * Math.min(sp, dist);
        missile.y = num(missile.y, 0) + (dy / dist) * Math.min(sp, dist);
      } else {
        applyStrike(state, target, missile);
        pushEvent(state, {
          kind: 'boom',
          x: missile.x,
          y: missile.y,
          x2: missile.x,
          y2: missile.y,
          color: missile.kind === 'oreshnik' ? '#ff4d4d' : '#ff9f43',
          ownerId: player.id,
          targetId: target.id,
        });
        const def = MISSILE_TYPES[missile.kind] || MISSILE_TYPES.ballistic;
        pushFeed(state, player, 'war', `<${player.name}>: ${def.name} попала по городу соперника!`);
        missile.hp = 0;
      }
    }
    ai.missiles = ai.missiles.filter((m) => m && num(m.hp, 0) > 0);
  }

  // ПВО: стреляет по ближайшим вражеским дронам и ракетам.
  for (const player of players) {
    const ai = player.ai;
    const turrets = Object.values(ai.aa || {}).filter(Boolean);
    if (!turrets.length) continue;
    const speedMult = AA_SPEED[clamp(Math.round(num(ai.aaSpeed, 1)), 1, 3)].mult;
    for (const turret of turrets) {
      turret.cooldown = Math.max(0, num(turret.cooldown, 0) - step);
      if (turret.cooldown > 0) continue;
      const def = aaDef(turret.level);
      let best = null;
      let bestD = Infinity;
      for (const enemy of players) {
        if (enemy.id === player.id) continue;
        for (const drone of enemy.ai?.drones || []) {
          if (!drone || num(drone.hp, 0) <= 0) continue;
          const d = Math.hypot(num(drone.x, 0) - turret.x, num(drone.y, 0) - turret.y);
          if (d <= def.range && d < bestD) {
            bestD = d;
            best = { kind: 'drone', unit: drone, enemy };
          }
        }
        for (const missile of enemy.ai?.missiles || []) {
          if (!missile || num(missile.hp, 0) <= 0) continue;
          const d = Math.hypot(num(missile.x, 0) - turret.x, num(missile.y, 0) - turret.y);
          if (d <= def.range && d < bestD) {
            bestD = d;
            best = { kind: 'missile', unit: missile, enemy };
          }
        }
      }
      if (!best) continue;
      best.unit.hp = num(best.unit.hp, 0) - def.damage;
      turret.cooldown = def.cooldown / speedMult;
      pushEvent(state, {
        kind: 'aa',
        x: turret.x,
        y: turret.y,
        x2: best.unit.x,
        y2: best.unit.y,
        color: '#ffe066',
        ownerId: player.id,
        targetId: best.enemy.id,
      });
      if (best.unit.hp <= 0) {
        pushEvent(state, {
          kind: 'boom',
          x: best.unit.x,
          y: best.unit.y,
          x2: best.unit.x,
          y2: best.unit.y,
          color: '#ffe066',
          ownerId: player.id,
          targetId: best.enemy.id,
        });
        const what = best.kind === 'missile' ? 'ракету' : 'дрон';
        pushFeed(state, player, 'war', `<${player.name}>: ПВО сбила ${what} соперника!`);
      }
    }
  }

  // Чистим сбитые юниты.
  for (const player of players) {
    const ai = player.ai;
    ai.drones = (ai.drones || []).filter((d) => d && num(d.hp, 0) > 0);
    ai.missiles = (ai.missiles || []).filter((m) => m && num(m.hp, 0) > 0);
  }

  // Боты включаются в ИИ-войну только в Эпохе 2, чтобы не ломать ранний баланс.
  if (state.era2) {
    for (const player of players) {
      if (!player.isBot || !isAiUnlocked(player)) continue;
      const ai = player.ai;
      const servers = Object.values(ai.servers || {});
      if (servers.length === 0 && player.cash >= AI_STAGES[0].cost * 1.2) {
        applyAiWarAction(state, player, { type: 'build_ai' });
      } else if (servers.length > 0 && player.cash >= 30_000 && num(ai.droneCooldown, 0) <= 0) {
        const leader = players
          .filter((p) => p.id !== player.id)
          .sort((a, b) => num(b.cash, 0) - num(a.cash, 0))[0];
        if (leader) applyAiWarAction(state, player, { type: 'launch_drone', targetId: leader.id });
      }
    }
  }

  return mods;
}

/**
 * Доход игрока с учётом ИИ-экономики и штрафов. Вызывается из accruePlayerIncome.
 */
export function accrueAiWarIncome(state, player, dt, power, mods) {
  const ai = initAiWarPlayer(player);
  const cityMult = mods && Number.isFinite(mods.cityMultiplier) ? mods.cityMultiplier : num(ai.cityMultiplier, 1);
  const aiIncome = mods && Number.isFinite(mods.aiIncome) ? mods.aiIncome : num(ai.aiIncomePerSec, 0);
  const cityIncome = Math.max(0, num(power?.revenuePerSec, 0)) * cityMult;
  const total = cityIncome + aiIncome;
  player.aiIncomePerSec = aiIncome;
  player.cityIncomePerSec = cityIncome;
  return total;
}

/**
 * Обработка действий ИИ-войны. Возвращает null, если действие не из этой категории.
 */
export function applyAiWarAction(state, player, action) {
  if (!action || typeof action.type !== 'string') return null;
  const type = action.type;
  if (
    type !== 'build_ai' &&
    type !== 'upgrade_ai' &&
    type !== 'build_aa' &&
    type !== 'upgrade_aa' &&
    type !== 'set_aa_speed' &&
    type !== 'upgrade_drone' &&
    type !== 'launch_drone' &&
    type !== 'launch_missile' &&
    type !== 'continue_era2'
  ) {
    return null;
  }
  if (type === 'continue_era2') return actionContinueEra2(state, player);
  const ai = initAiWarPlayer(player);
  if (!isAiUnlocked(player)) {
    return fail('AI_LOCKED', 'Сначала откройте Плазменную эру (5-я эпоха) — тогда откроется территория ИИ.');
  }
  if (type === 'build_ai') return actionBuildAi(state, player, ai);
  if (type === 'upgrade_ai') return actionUpgradeAi(player, ai, action);
  if (type === 'build_aa') return actionBuildAa(state, player, ai);
  if (type === 'upgrade_aa') return actionUpgradeAa(player, ai, action);
  if (type === 'set_aa_speed') return actionSetAaSpeed(player, ai, action);
  if (type === 'upgrade_drone') return actionUpgradeDrone(player, ai);
  if (type === 'launch_drone') return actionLaunchDrone(state, player, ai, action);
  if (type === 'launch_missile') return actionLaunchMissile(state, player, ai, action);
  return null;
}

function spend(player, cost) {
  if (num(player.cash, 0) < cost) return false;
  player.cash -= cost;
  player.totalSpent = num(player.totalSpent, 0) + cost;
  return true;
}

function actionBuildAi(state, player, ai) {
  const servers = Object.values(ai.servers || {});
  if (servers.length >= AI_MAX_SERVERS) return fail('AI_LIMIT', `Максимум ${AI_MAX_SERVERS} ИИ-сервера`);
  const def = AI_STAGES[0];
  if (num(player.cash, 0) < def.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(def.cost)}`);
  const tile = findFreeAiTile(state);
  if (!tile) return fail('NO_SPACE', 'На территории ИИ нет свободных клеток');
  spend(player, def.cost);
  const id = `ai${ai.nextServerId++}`;
  ai.servers[id] = {
    id,
    x: tile.x,
    y: tile.y,
    stage: 1,
    targetStage: 1,
    status: 'building',
    timer: def.buildTime,
    timerTotal: def.buildTime,
    invested: def.cost,
  };
  pushFeed(state, player, 'ai', `<${player.name}>: строит ИИ-сервер «${def.name}»`);
  return { ok: true, type: 'build_ai', id, cost: def.cost };
}

function actionUpgradeAi(player, ai, action) {
  const server = ai.servers?.[action.id];
  if (!server) return fail('NOT_FOUND', 'ИИ-сервер не найден');
  if (server.status !== 'ready') return fail('BUSY', 'Сервер ещё строится или улучшается');
  if (server.stage >= AI_STAGES.length) return fail('MAX_LEVEL', 'Сервер уже максимального уровня');
  const next = AI_STAGES[server.stage];
  if (num(player.cash, 0) < next.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(next.cost)}`);
  spend(player, next.cost);
  server.targetStage = server.stage + 1;
  server.status = 'upgrading';
  server.timer = next.buildTime;
  server.timerTotal = next.buildTime;
  server.invested = num(server.invested, 0) + next.cost;
  return { ok: true, type: 'upgrade_ai', id: server.id, cost: next.cost, timer: next.buildTime };
}

function actionBuildAa(state, player, ai) {
  const turrets = Object.values(ai.aa || {});
  if (turrets.length >= AI_MAX_AA) return fail('AA_LIMIT', `Максимум ${AI_MAX_AA} установки ПВО`);
  const def = AA_LEVELS[0];
  if (num(player.cash, 0) < def.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(def.cost)}`);
  const anchor = firstBuildingTile(player) || { x: 24, y: 14 };
  const tile = findFreeTileNear(state, anchor.x, anchor.y, 7);
  if (!tile) return fail('NO_SPACE', 'Нет свободной клетки для ПВО');
  spend(player, def.cost);
  const id = `aa${ai.nextAaId++}`;
  ai.aa[id] = { id, x: tile.x, y: tile.y, level: 1, cooldown: 0 };
  pushFeed(state, player, 'ai', `<${player.name}>: развёрнута ${def.name}`);
  return { ok: true, type: 'build_aa', id, cost: def.cost };
}

function actionUpgradeAa(player, ai, action) {
  const turret = ai.aa?.[action.id];
  if (!turret) return fail('NOT_FOUND', 'Установка ПВО не найдена');
  if (turret.level >= AA_LEVELS.length) return fail('MAX_LEVEL', 'ПВО уже максимального уровня');
  const next = AA_LEVELS[turret.level];
  if (num(player.cash, 0) < next.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(next.cost)}`);
  spend(player, next.cost);
  turret.level += 1;
  return { ok: true, type: 'upgrade_aa', id: turret.id, level: turret.level, cost: next.cost };
}

function actionSetAaSpeed(player, ai, action) {
  const speed = clamp(Math.round(num(action.speed, 1)), 1, 3);
  ai.aaSpeed = speed;
  return { ok: true, type: 'set_aa_speed', speed };
}

function actionUpgradeDrone(player, ai) {
  const nextLevel = num(ai.droneLevel, 0) + 1;
  if (nextLevel > DRONE_LEVELS.length) return fail('MAX_LEVEL', 'Дроны уже максимального уровня');
  const def = DRONE_LEVELS[nextLevel - 1];
  if (num(player.cash, 0) < def.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(def.cost)}`);
  spend(player, def.cost);
  ai.droneLevel = nextLevel;
  return { ok: true, type: 'upgrade_drone', level: nextLevel, cost: def.cost };
}

function actionLaunchDrone(state, player, ai, action) {
  const target = state.players?.[action.targetId];
  if (!target || target.id === player.id || target.abandoned) return fail('BAD_TARGET', 'Выберите соперника');
  const level = num(ai.droneLevel, 0);
  if (level < 1) return fail('NO_DRONES', 'Сначала прокачайте дронов');
  if ((ai.drones || []).length >= AI_MAX_DRONES) return fail('DRONE_LIMIT', `В воздухе уже ${AI_MAX_DRONES} дронов`);
  if (num(ai.droneCooldown, 0) > 0) return fail('COOLDOWN', 'Дроны ещё перезаряжаются');
  const def = DRONE_LEVELS[level - 1];
  const cost = Math.round(def.cost * 0.15);
  if (num(player.cash, 0) < cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(cost)}`);
  spend(player, cost);
  const from = spawnPoint(player);
  const to = nearestTargetTile(target, from.x, from.y);
  const id = `d${state.aiWar?.nextDroneId ?? 1}`;
  ensureAiWar(state).nextDroneId += 1;
  ai.drones.push({
    id,
    ownerId: player.id,
    targetId: target.id,
    x: from.x,
    y: from.y,
    hp: def.hp,
    maxHp: def.hp,
    level,
    speed: def.speed,
    damage: def.damage,
    attackT: 0,
  });
  ai.droneCooldown = 4;
  pushEvent(state, { kind: 'launch', x: from.x, y: from.y, x2: to.x, y2: to.y, color: '#8be9fd', ownerId: player.id, targetId: target.id });
  pushFeed(state, player, 'war', `<${player.name}>: запустил дрона по <${target.name}>`);
  return { ok: true, type: 'launch_drone', id, cost };
}

function actionLaunchMissile(state, player, ai, action) {
  const def = MISSILE_TYPES[action.kind] || MISSILE_TYPES.ballistic;
  const target = state.players?.[action.targetId];
  if (!target || target.id === player.id || target.abandoned) return fail('BAD_TARGET', 'Выберите соперника');
  const maxStage = Math.max(0, ...Object.values(ai.servers || {}).filter((s) => s && s.status === 'ready').map((s) => num(s.stage, 0)));
  if (maxStage < def.minStage) {
    return fail('NEED_STAGE', `Нужен ИИ-сервер стадии ${def.minStage} (${AI_STAGES[def.minStage - 1].name})`);
  }
  if ((ai.missiles || []).length >= AI_MAX_MISSILES) return fail('MISSILE_LIMIT', `В воздухе уже ${AI_MAX_MISSILES} ракет`);
  if (num(ai.missileCooldown, 0) > 0) return fail('COOLDOWN', 'Ракеты ещё перезаряжаются');
  if (num(player.cash, 0) < def.cost) return fail('NOT_ENOUGH_CASH', `Недостаточно средств: нужно ${formatMoney(def.cost)}`);
  spend(player, def.cost);
  const from = spawnPoint(player);
  const city = bestCityTile(target);
  const id = `m${state.aiWar?.nextMissileId ?? 1}`;
  ensureAiWar(state).nextMissileId += 1;
  ai.missiles.push({
    id,
    ownerId: player.id,
    targetId: target.id,
    kind: def.key,
    x: from.x,
    y: from.y,
    fromX: from.x,
    fromY: from.y,
    toX: city.x,
    toY: city.y,
    cityId: city.cityId,
    hp: def.hp,
    maxHp: def.hp,
    speed: def.speed,
    factor: def.factor,
    duration: def.duration,
  });
  ai.missileCooldown = def.cooldown;
  pushEvent(state, { kind: 'launch', x: from.x, y: from.y, x2: city.x, y2: city.y, color: def.color, ownerId: player.id, targetId: target.id });
  pushFeed(state, player, 'war', `<${player.name}>: запустил «${def.name}» по <${target.name}>`);
  return { ok: true, type: 'launch_missile', id, cost: def.cost };
}

function actionContinueEra2(state, player) {
  if (state.status !== 'finished') return fail('NOT_FINISHED', 'Эпоха 2 откроется после победы');
  if (state.winnerId !== player.id) return fail('NOT_WINNER', 'Продолжить может только победитель');
  if (state.era2) return fail('ALREADY_ERA2', 'Эпоха 2 уже идёт');
  state.era2 = true;
  state.status = 'playing';
  state.goal = ERA2_GOAL;
  state.winnerId = null;
  state.finishedAt = null;
  for (const p of allPlayers(state)) p.era2 = true;
  const ai = initAiWarPlayer(player);
  ai.unlocked = true;
  pushFeed(state, player, 'era2', 'ЭПОХА 2: ВОЙНА ИИ. Постройте ИИ-сервер на новой территории, подайте ему энергию и ломайте инфраструктуру соперников дронами и ракетами!');
  return { ok: true, type: 'continue_era2', goal: ERA2_GOAL };
}

/** Компактный снапшот ИИ-войны для клиента (только если она уже открыта/активна). */
export function buildAiWarSnapshot(state, selfId) {
  const players = allPlayers(state);
  const anyActive = Boolean(state?.era2) || players.some((p) => p.ai && (p.ai.unlocked || Object.keys(p.ai.servers || {}).length || (p.ai.drones || []).length || (p.ai.missiles || []).length));
  if (!anyActive) return null;

  const packPlayer = (p) => {
    const ai = p.ai || createAiState();
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      isBot: Boolean(p.isBot),
      unlocked: Boolean(ai.unlocked),
      servers: Object.values(ai.servers || {}).filter(Boolean).map((s) => ({
        id: s.id,
        x: s.x,
        y: s.y,
        stage: s.stage,
        targetStage: s.targetStage,
        status: s.status,
        timer: s.timer,
        timerTotal: s.timerTotal,
      })),
      aa: Object.values(ai.aa || {}).filter(Boolean).map((a) => ({ id: a.id, x: a.x, y: a.y, level: a.level })),
      aaSpeed: ai.aaSpeed || 1,
      droneLevel: ai.droneLevel || 0,
      drones: (ai.drones || []).filter(Boolean).map((d) => ({
        id: d.id,
        ownerId: d.ownerId,
        targetId: d.targetId,
        x: d.x,
        y: d.y,
        hp: d.hp,
        maxHp: d.maxHp,
        level: d.level,
      })),
      missiles: (ai.missiles || []).filter(Boolean).map((m) => ({
        id: m.id,
        ownerId: m.ownerId,
        targetId: m.targetId,
        kind: m.kind,
        x: m.x,
        y: m.y,
        toX: m.toX,
        toY: m.toY,
        hp: m.hp,
        maxHp: m.maxHp,
      })),
      sabotage: ai.sabotage || 0,
      cityStrike: ai.cityStrike || null,
      aiIncomePerSec: ai.aiIncomePerSec || 0,
      aiPoweredKw: ai.aiPoweredKw || 0,
      aiDemandKw: ai.aiDemandKw || 0,
      cityMultiplier: ai.cityMultiplier ?? 1,
      miniPenalty: ai.miniPenalty ?? 1,
    };
  };

  const selfPlayer = selfId != null ? state.players?.[selfId] : null;
  const rivals = {};
  for (const p of players) {
    if (p.id === selfId) continue;
    rivals[p.id] = packPlayer(p);
  }
  return {
    era2: Boolean(state.era2),
    goal: state.goal,
    self: selfPlayer ? packPlayer(selfPlayer) : null,
    rivals,
    events: (state.aiWar?.events || []).slice(-AI_SNAPSHOT_EVENTS),
  };
}

export default {
  AI_TERRITORY,
  ERA2_GOAL,
  AI_STAGES,
  AA_LEVELS,
  AA_SPEED,
  DRONE_LEVELS,
  MISSILE_TYPES,
  isAiTerritory,
  isAiUnlocked,
  initAiWarPlayer,
  tickAiWar,
  accrueAiWarIncome,
  applyAiWarAction,
  buildAiWarSnapshot,
};
