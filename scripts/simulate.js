#!/usr/bin/env node
/**
 * АМПЕРИЯ — быстрый прогон матчей ботами для проверки баланса и бота.
 *
 * Запуск:
 *   node scripts/simulate.js
 *   node scripts/simulate.js --bots 4 --difficulty normal --games 1 --seed 1 --verbose
 *
 * Опции:
 *   --bots N           число ботов (1..4, по умолчанию 4); остальные места — «спящие» игроки
 *   --difficulty D     easy | normal | hard (по умолчанию normal)
 *   --games N          число матчей (по умолчанию 1)
 *   --seed N           начальный seed; для матча i используется seed + i
 *   --dt S             шаг симуляции в секундах, 0.05..0.2 (по умолчанию 0.2)
 *   --progress S       как часто печатать прогресс при --verbose (по умолчанию 60 с)
 *   --max-minutes M    предохранитель по игровому времени (по умолчанию 180)
 *   --verbose, -v      печатать прогресс каждые 30–60 с игрового времени
 *   --help, -h         справка
 *
 * Вся симуляция идёт без реальных задержек: tickGame + botTick с шагом dt.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  CITIES,
  ERAS,
  GOAL,
  PLAYER_COLORS,
  BOT_PROFILES,
  getEra,
} from '../shared/config.js';
import { createGame, tickGame } from '../shared/engine.js';
import { createBotMemory, botTick } from '../shared/ai.js';

/* ────────────────────────────── Форматирование ────────────────────────────── */

const NBSP = '\u00A0';

export function formatMoney(n) {
  const rounded = Math.round(Number(n) || 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${sign}$${digits}`;
}

export function formatRate(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 100) return `$${v.toFixed(0)}/с`;
  return `$${v.toFixed(1).replace('.', ',')}/с`;
}

export function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pad(str, len) {
  const s = String(str);
  // Для выравнивания считаем видимую длину без неразрывных пробелов.
  const visible = s.length;
  return visible >= len ? s : s + ' '.repeat(len - visible);
}

function padLeft(str, len) {
  const s = String(str);
  return s.length >= len ? s : ' '.repeat(len - s.length) + s;
}

/* ────────────────────────────── Создание игроков ────────────────────────────── */

function normalizeDifficulty(difficulty) {
  return difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'normal';
}

export function makePlayers(bots, difficulty) {
  const d = normalizeDifficulty(difficulty);
  const count = Math.max(1, Math.min(4, Number(bots) || 4));
  const players = [];
  for (let i = 0; i < count; i += 1) {
    const profile = BOT_PROFILES[i % BOT_PROFILES.length];
    players.push({
      id: `bot${i + 1}`,
      name: profile.name,
      company: profile.company,
      color: profile.color,
      isBot: true,
      difficulty: d,
    });
  }
  for (let i = count; i < 4; i += 1) {
    players.push({
      id: `idle${i + 1}`,
      name: `Наблюдатель ${i + 1}`,
      company: 'Без сети',
      color: PLAYER_COLORS[(i + 1) % PLAYER_COLORS.length],
      isBot: false,
      difficulty: d,
    });
  }
  return players;
}

/* ────────────────────────────── Один матч ────────────────────────────── */

/**
 * Провести один матч без реальных задержек.
 * @param {object} opts
 */
export function simulateGame(opts = {}) {
  const {
    bots = 4,
    difficulty = 'normal',
    seed = 1,
    dt: dtRaw = 0.2,
    verbose = false,
    quiet = false,
    progressEvery = 60,
    maxMinutes = 180,
    players: customPlayers = null,
  } = opts;

  const dt = Math.min(0.2, Math.max(0.05, Number(dtRaw) || 0.2));
  const players = customPlayers || makePlayers(bots, difficulty);
  const state = createGame({ players, seed });
  const botIds = Object.values(state.players)
    .filter((p) => p.isBot)
    .map((p) => p.id);

  for (const id of botIds) {
    const p = state.players[id];
    if (!p._ai) p._ai = createBotMemory(p, state);
  }

  const milestones = {};
  for (const p of Object.values(state.players)) {
    milestones[p.id] = {
      eras: {},
      cities: {},
    };
  }

  const log = quiet ? () => {} : (line) => console.log(line);
  const t0 = process.hrtime.bigint();

  let nextProgress = Math.min(progressEvery, 30);
  const maxTicks = Math.ceil((maxMinutes * 60) / dt);

  for (let i = 0; i < maxTicks && state.status === 'playing'; i += 1) {
    tickGame(state, dt);

    for (const id of botIds) {
      if (state.status !== 'playing') break;
      botTick(state, id, dt);
    }

    // Вехи: эпохи и купленные города.
    for (const p of Object.values(state.players)) {
      const m = milestones[p.id];
      for (let e = 1; e < ERAS.length; e += 1) {
        if (p.era >= e && m.eras[e] == null) m.eras[e] = state.finishedAt ?? state.elapsed;
      }
      for (const c of CITIES) {
        if (p.cities && p.cities[c.id] && p.cities[c.id].unlocked && m.cities[c.id] == null) {
          m.cities[c.id] = state.finishedAt ?? state.elapsed;
        }
      }
    }

    if (verbose && state.elapsed >= nextProgress) {
      printProgress(state, nextProgress, log);
      nextProgress += progressEvery;
    }
  }

  const cpuMs = Number(process.hrtime.bigint() - t0) / 1e6;

  // Итоги по игрокам.
  const summaries = Object.values(state.players || {}).map((p) => {
    const m = milestones[p.id] || { eras: {}, cities: {} };
    const buildings = Object.values(p.buildings || {}).filter(Boolean);
    let generators = 0;
    for (const b of buildings) {
      if (['mini', 'steam', 'hydro', 'nuclear', 'plasma'].includes(b.type)) generators += 1;
    }
    const citiesCount = Object.values(p.cities || {}).filter((c) => c && c.unlocked).length;
    const ai = p._ai || {};
    return {
      id: p.id,
      name: p.name,
      company: p.company,
      isBot: Boolean(p.isBot),
      difficulty: p.difficulty,
      cash: p.cash,
      incomePerSec: p.incomePerSec,
      baseIncomePerSec: p.baseIncomePerSec,
      peakIncomePerSec: p.peakIncomePerSec,
      totalEarned: p.totalEarned,
      totalSpent: p.totalSpent,
      era: p.era,
      deliveredKw: p.deliveredKw,
      potentialKw: p.potentialKw,
      exitCapacityKw: p.exitCapacityKw,
      buildingsCount: buildings.length,
      generators,
      citiesCount,
      stats: { ...(p.stats || {}) },
      milestones: m,
      botActions: ai.actions || 0,
      botFailures: ai.failures || 0,
      botLastError: ai.lastError || null,
    };
  });

  summaries.sort((a, b) => {
    if (a.id === state.winnerId) return -1;
    if (b.id === state.winnerId) return 1;
    return b.cash - a.cash;
  });

  return {
    seed,
    dt,
    difficulty,
    bots,
    status: state.status,
    winnerId: state.winnerId,
    finishedAt: state.finishedAt,
    elapsed: state.elapsed,
    timedOut: state.status !== 'finished',
    goal: state.goal ?? GOAL,
    players: summaries,
    state,
    cpuMs,
    log,
  };
}

function printProgress(state, atTime, log) {
  log(`— ${formatTime(state.elapsed)} (веха ${formatTime(atTime)}) —`);
  for (const p of Object.values(state.players || {})) {
    if (p.abandoned) continue;
    const buildings = Object.values(p.buildings || {}).filter(Boolean);
    const gens = buildings.filter((b) =>
      ['mini', 'steam', 'hydro', 'nuclear', 'plasma'].includes(b.type),
    ).length;
    const cities = Object.values(p.cities || {}).filter((c) => c && c.unlocked).length;
    const ai = p._ai || {};
    log(
      `  ${pad(p.name, 22)} ${padLeft(formatMoney(p.cash), 11)}  ${padLeft(formatRate(p.incomePerSec), 10)}` +
        `  ${padLeft(`${Math.round(p.deliveredKw)}/${Math.round(p.potentialKw)} кВт`, 16)}` +
        `  эра ${p.era} (${getEra(p.era).shortName})` +
        `  ген. ${gens}  городов ${cities}  действий ${ai.actions || 0}` +
        `${ai.failures ? `  ОШИБОК ${ai.failures}` : ''}`,
    );
  }
}

/* ────────────────────────────── Отчёт ────────────────────────────── */

export function formatGameReport(result, index = 0, total = 1) {
  const lines = [];
  const d = result.difficulty;
  lines.push('');
  lines.push(
    `══ Игра ${index + 1}/${total} · seed=${result.seed} · боты: ${d} ×${result.bots} · шаг ${result.dt} с ══`,
  );

  const winner = result.players.find((p) => p.id === result.winnerId);
  if (winner) {
    lines.push(
      `Победитель: ${winner.name} (${winner.company}) — ${formatMoney(winner.cash)} за ${formatTime(result.finishedAt)} игрового времени`,
    );
    const parts = [];
    for (let e = 1; e < ERAS.length; e += 1) {
      const t = winner.milestones.eras[e];
      parts.push(`${ERAS[e].shortName}: ${t != null ? formatTime(t) : '—'}`);
    }
    lines.push(`  Эпохи: ${parts.join(' → ')}`);
    const cityParts = [];
    for (const c of CITIES) {
      const t = winner.milestones.cities[c.id];
      if (c.id === 'novgorod') continue;
      cityParts.push(`${c.name}: ${t != null ? formatTime(t) : '—'}`);
    }
    lines.push(`  Города: ${cityParts.join(' · ')}`);
  } else {
    lines.push(
      `Матч НЕ завершён за ${Math.round(result.maxMinutes || 180)} мин (прошло ${formatTime(result.elapsed)})`,
    );
  }

  lines.push('');
  lines.push(
    `  ${pad('#', 2)} ${pad('Игрок', 20)} ${pad('Эра', 16)} ${padLeft('Наличные', 11)} ${padLeft('Доход/с', 10)}` +
      ` ${padLeft('Заработано', 12)} ${padLeft('Вложено', 11)} ${padLeft('кВт', 10)} ${padLeft('Стройка', 8)} ${padLeft('Иссл.', 5)} ${padLeft('Действ.', 7)}`,
  );
  result.players.forEach((p, idx) => {
    const cityCount = p.citiesCount;
    lines.push(
      `  ${pad(idx + 1, 2)} ${pad(p.name, 20)} ${pad(`${p.era} ${getEra(p.era).shortName}`, 16)}` +
        ` ${padLeft(formatMoney(p.cash), 11)} ${padLeft(formatRate(p.incomePerSec), 10)}` +
        ` ${padLeft(formatMoney(p.totalEarned), 12)} ${padLeft(formatMoney(p.totalSpent), 11)}` +
        ` ${padLeft(`${Math.round(p.deliveredKw)}/${Math.round(p.potentialKw)}`, 10)}` +
        ` ${padLeft(p.buildingsCount, 8)} ${padLeft(p.stats?.research ?? 0, 5)} ${padLeft(p.botActions, 7)}` +
        `${p.botFailures ? `  ошибок: ${p.botFailures}` : ''}  городов: ${cityCount}`,
    );
  });

  if (result.players.some((p) => p.botFailures > 0)) {
    lines.push('');
    for (const p of result.players) {
      if (p.botFailures > 0) {
        lines.push(`  ! ${p.name}: неудачных действий ${p.botFailures}, последняя ошибка: ${p.botLastError}`);
      }
    }
  }

  const allCities = {};
  for (const p of result.players) {
    for (const c of CITIES) {
      const t = p.milestones.cities[c.id];
      if (t == null) continue;
      if (!allCities[c.id]) allCities[c.id] = [];
      allCities[c.id].push(`${p.name.split(' ')[0]} ${formatTime(t)}`);
    }
  }
  if (Object.keys(allCities).length) {
    lines.push('');
    lines.push(
      `  Подключение городов: ${CITIES.filter((c) => c.id !== 'novgorod' && allCities[c.id])
        .map((c) => `${c.name} — ${allCities[c.id].join(', ')}`)
        .join(' | ')}`,
    );
  }

  lines.push(`  CPU: ${(result.cpuMs / 1000).toFixed(2)} с (${result.state ? Math.round(result.elapsed / result.dt) : 0} тиков)`);
  return lines.join('\n');
}

/* ────────────────────────────── CLI ────────────────────────────── */

function parseArgs(argv) {
  const opts = {
    bots: 4,
    difficulty: 'normal',
    games: 1,
    seed: 1,
    verbose: false,
    dt: 0.2,
    progressEvery: 60,
    maxMinutes: 180,
    help: false,
  };
  const takeValue = (i) => {
    const v = argv[i + 1];
    return v !== undefined && !String(v).startsWith('--') ? v : null;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--verbose' || arg === '-v') {
      opts.verbose = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    let value;
    if (eq >= 0) value = arg.slice(eq + 1);
    else {
      value = takeValue(i);
      if (value !== null) i += 1;
    }
    if (value == null) value = '';
    if (key === 'bots') opts.bots = Math.max(1, Math.min(4, parseInt(value, 10) || 4));
    else if (key === 'difficulty') {
      const d = String(value).toLowerCase();
      if (d === 'easy' || d === 'normal' || d === 'hard') opts.difficulty = d;
    } else if (key === 'games') opts.games = Math.max(1, parseInt(value, 10) || 1);
    else if (key === 'seed') opts.seed = parseInt(value, 10) || 1;
    else if (key === 'dt') opts.dt = Math.min(0.2, Math.max(0.05, parseFloat(value) || 0.2));
    else if (key === 'progress') opts.progressEvery = Math.max(5, parseInt(value, 10) || 60);
    else if (key === 'max-minutes') opts.maxMinutes = Math.max(1, parseInt(value, 10) || 180);
  }
  return opts;
}

function printHelp() {
  console.log(
    [
      'АМПЕРИЯ — симулятор матчей ботами',
      '',
      'Использование: node scripts/simulate.js [опции]',
      '',
      '  --bots N          число ботов 1..4 (по умолчанию 4; остальные — спящие игроки)',
      '  --difficulty D    easy | normal | hard (по умолчанию normal)',
      '  --games N         число матчей (по умолчанию 1)',
      '  --seed N          seed первого матча (далее seed + i)',
      '  --dt S            шаг симуляции 0.05..0.2 с (по умолчанию 0.2)',
      '  --progress S      период прогресса при --verbose (по умолчанию 60 с)',
      '  --max-minutes M   предохранитель по игровому времени (по умолчанию 180)',
      '  --verbose, -v     печатать прогресс каждые S секунд игрового времени',
      '  --help, -h        эта справка',
    ].join('\n'),
  );
}

export function runCli(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return 0;
  }

  console.log(
    `АМПЕРИЯ · симулятор · боты=${opts.bots} × ${opts.difficulty} · матчей=${opts.games} · seed=${opts.seed} · dt=${opts.dt} с` +
      `${opts.verbose ? ` · прогресс каждые ${opts.progressEvery} с` : ''}`,
  );

  const results = [];
  const t0 = process.hrtime.bigint();
  for (let g = 0; g < opts.games; g += 1) {
    const res = simulateGame({
      bots: opts.bots,
      difficulty: opts.difficulty,
      seed: opts.seed + g,
      dt: opts.dt,
      verbose: opts.verbose,
      progressEvery: opts.progressEvery,
      maxMinutes: opts.maxMinutes,
    });
    res.maxMinutes = opts.maxMinutes;
    results.push(res);
    console.log(formatGameReport(res, g, opts.games));
  }

  if (opts.games > 1) {
    const finished = results.filter((r) => r.status === 'finished');
    const times = finished.map((r) => r.finishedAt || r.elapsed);
    const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
    const min = times.length ? Math.min(...times) : 0;
    const max = times.length ? Math.max(...times) : 0;
    const wins = {};
    for (const r of finished) {
      const w = r.players.find((p) => p.id === r.winnerId);
      if (w) wins[w.name] = (wins[w.name] || 0) + 1;
    }
    console.log('');
    console.log('══ Сводка ══');
    console.log(
      `  Завершено: ${finished.length}/${results.length} · среднее ${formatTime(avg)} · мин ${formatTime(min)} · макс ${formatTime(max)}`,
    );
    if (Object.keys(wins).length) {
      console.log(
        `  Победы: ${Object.entries(wins)
          .map(([n, c]) => `${n} — ${c}`)
          .join(', ')}`,
      );
    }
  }

  const totalCpu = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('');
  console.log(`Общее CPU: ${(totalCpu / 1000).toFixed(2)} с`);

  return results.every((r) => r.status === 'finished') ? 0 : 1;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const code = runCli();
  if (code !== 0) process.exitCode = code;
}
