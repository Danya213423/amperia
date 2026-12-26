#!/usr/bin/env node
/**
 * AI-WAR (Эпоха 2: Война ИИ) — установщик мода для игры АМПЕРИЯ.
 *
 * Что делает:
 *   1) копирует mods/ai-war/src            → client/src/mod/ai-war
 *   2) копирует mods/ai-war/shared/aiWar.js → shared/aiWar.js
 *   3) аккуратно патчит shared/engine.js и shared/snapshot.js (метка // AI-WAR-PATCH)
 *   4) добавляет одну строку импорта в начало client/src/main.jsx
 *   5) пишет .mod-ai-war.json
 *
 * Команды:
 *   node mods/ai-war/install.mjs                установить
 *   node mods/ai-war/install.mjs --check        проверить
 *   node mods/ai-war/install.mjs --dry-run      показать план
 *   node mods/ai-war/install.mjs --uninstall    удалить (откатить патчи)
 *   node mods/ai-war/install.mjs --root <dir>   корень игры
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MOD_ID = 'ai-war';
const MOD_NAME = 'Эпоха 2: Война ИИ';
const IMPORT_LINE = "import './mod/ai-war/index.js'; // AI-WAR MOD";
const MARK = '// AI-WAR-PATCH';
const modDir = path.dirname(fileURLToPath(import.meta.url));

const ENGINE_IMPORT_OLD = "import { computePower } from './power.js';";
const ENGINE_IMPORT_NEW = `import { computePower } from './power.js';
import {
  initAiWarPlayer,
  tickAiWar,
  accrueAiWarIncome,
  applyAiWarAction,
  isAiTerritory,
} from './aiWar.js'; ${MARK}`;

const ENGINE_INIT_OLD = `  player.power = computePower(player, 0);
  return player;`;
const ENGINE_INIT_NEW = `  initAiWarPlayer(player); ${MARK}
  player.power = computePower(player, 0);
  return player;`;

const ENGINE_TILE_OLD = `  if (isCityTile(x, y)) return fail('CITY_TILE', 'На клетке выхода в город строить нельзя');
  const occupied = Object.values(player.buildings).some((b) => b && b.x === x && b.y === y);`;
const ENGINE_TILE_NEW = `  if (isCityTile(x, y)) return fail('CITY_TILE', 'На клетке выхода в город строить нельзя');
  if (isAiTerritory(x, y)) return fail('AI_TERRITORY', 'Это территория ИИ — здесь строят только ИИ-серверы и ПВО'); ${MARK}
  const occupied = Object.values(player.buildings).some((b) => b && b.x === x && b.y === y);`;

const ENGINE_FINISH_OLD = `  if (state.status === 'finished') return fail('GAME_FINISHED', 'Матч уже завершён');`;
const ENGINE_FINISH_NEW = `  if (state.status === 'finished' && action?.type !== 'continue_era2') return fail('GAME_FINISHED', 'Матч уже завершён'); ${MARK}`;

const ENGINE_ACTION_OLD = `  switch (action.type) {
    case 'build':`;
const ENGINE_ACTION_NEW = `  const aiWarResult = applyAiWarAction(state, player, action); ${MARK}
  if (aiWarResult) return aiWarResult;

  switch (action.type) {
    case 'build':`;

const ENGINE_ACCRUE_OLD = `function accruePlayerIncome(state, player, dt) {
  const power = computePower(player, state.elapsed) || {};
  player.power = power;

  const income = Number.isFinite(power.revenuePerSec) ? power.revenuePerSec : 0;
  const delivered = Number.isFinite(power.deliveredKw) ? power.deliveredKw : 0;

  player.incomePerSec = income;
  player.baseIncomePerSec = Number.isFinite(power.baseRevenuePerSec) ? power.baseRevenuePerSec : 0;
  player.deliveredKw = delivered;
  player.potentialKw = Number.isFinite(power.potentialKw) ? power.potentialKw : 0;
  player.exitCapacityKw = Number.isFinite(power.exitCapacityKw) ? power.exitCapacityKw : 0;
  const previousPeak = Number.isFinite(player.peakIncomePerSec) ? player.peakIncomePerSec : 0;
  player.peakIncomePerSec = Math.max(previousPeak, income);

  const earned = income * dt;
  player.cash += earned;
  player.totalEarned += earned;
  player.totalKwSold += delivered * dt;
}`;
const ENGINE_ACCRUE_NEW = `function accruePlayerIncome(state, player, dt, power, aiMods) {
  const p = power || computePower(player, state.elapsed) || {};
  player.power = p;

  const delivered = Number.isFinite(p.deliveredKw) ? p.deliveredKw : 0;
  const income = accrueAiWarIncome(state, player, dt, p, aiMods); ${MARK}

  player.incomePerSec = income;
  player.baseIncomePerSec = Number.isFinite(p.baseRevenuePerSec) ? p.baseRevenuePerSec : 0;
  player.deliveredKw = delivered;
  player.potentialKw = Number.isFinite(p.potentialKw) ? p.potentialKw : 0;
  player.exitCapacityKw = Number.isFinite(p.exitCapacityKw) ? p.exitCapacityKw : 0;
  const previousPeak = Number.isFinite(player.peakIncomePerSec) ? player.peakIncomePerSec : 0;
  player.peakIncomePerSec = Math.max(previousPeak, income);

  const earned = income * dt;
  player.cash += earned;
  player.totalEarned += earned;
  player.totalKwSold += delivered * dt;
}`;

const ENGINE_TICK_OLD = `  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    advancePlayerTimers(state, player, dt);
    accruePlayerIncome(state, player, dt);
  }`;
const ENGINE_TICK_NEW = `  const powers = {}; ${MARK}: считаем энергию один раз за тик
  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    advancePlayerTimers(state, player, dt);
    powers[player.id] = computePower(player, state.elapsed) || {};
  }
  const aiMods = tickAiWar(state, dt, powers) || {};
  for (const player of Object.values(state.players || {})) {
    if (!player || player.abandoned) continue;
    accruePlayerIncome(state, player, dt, powers[player.id], aiMods[player.id]);
  }`;

const SNAP_IMPORT_OLD = "import { CITIES, getPeakInfo, GENERATOR_TYPES } from './config.js';";
const SNAP_IMPORT_NEW = `import { CITIES, getPeakInfo, GENERATOR_TYPES } from './config.js';
import { buildAiWarSnapshot } from './aiWar.js'; ${MARK}`;

const SNAP_FIELD_OLD = `    feed,
    results: status === 'finished' ? buildResults(s) : null,
    serverTime: opts?.serverTime ?? Date.now(),
  };
}`;
const SNAP_FIELD_NEW = `    feed,
    results: status === 'finished' ? buildResults(s) : null,
    aiWar: buildAiWarSnapshot(s, selfId), ${MARK}
    serverTime: opts?.serverTime ?? Date.now(),
  };
}`;

const ROOM_AFTER_OLD = `    state.seed = state.seed ?? seed;`;
const ROOM_AFTER_NEW = `    state.seed = state.seed ?? seed;
    state.aiWar = { ...(state.aiWar || {}), clientResolve: true }; ${MARK}: бой ИИ считается на ПК цели`;

const ENGINE_PATCHES = [
  [ENGINE_IMPORT_OLD, ENGINE_IMPORT_NEW],
  [ENGINE_INIT_OLD, ENGINE_INIT_NEW],
  [ENGINE_TILE_OLD, ENGINE_TILE_NEW],
  [ENGINE_FINISH_OLD, ENGINE_FINISH_NEW],
  [ENGINE_ACTION_OLD, ENGINE_ACTION_NEW],
  [ENGINE_ACCRUE_OLD, ENGINE_ACCRUE_NEW],
  [ENGINE_TICK_OLD, ENGINE_TICK_NEW],
];
const SNAP_PATCHES = [
  [SNAP_IMPORT_OLD, SNAP_IMPORT_NEW],
  [SNAP_FIELD_OLD, SNAP_FIELD_NEW],
];
const ROOM_PATCHES = [[ROOM_AFTER_OLD, ROOM_AFTER_NEW]];

function parseArgs(argv) {
  const flags = { root: null, uninstall: false, check: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root' || a === '-r') flags.root = argv[++i] || null;
    else if (a.startsWith('--root=')) flags.root = a.slice('--root='.length) || null;
    else if (a === '--uninstall' || a === 'remove') flags.uninstall = true;
    else if (a === '--check' || a === 'status') flags.check = true;
    else if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else console.warn(`[${MOD_ID}] Неизвестный аргумент: ${a}`);
  }
  return flags;
}

function printHelp() {
  console.log(`${MOD_NAME} (${MOD_ID}) — установщик мода для игры АМПЕРИЯ.

Команды:
  node mods/${MOD_ID}/install.mjs                установить мод
  node mods/${MOD_ID}/install.mjs --check        проверить установку
  node mods/${MOD_ID}/install.mjs --uninstall    удалить мод и откатить патчи
  node mods/${MOD_ID}/install.mjs --dry-run      план без изменений
  node mods/${MOD_ID}/install.mjs --root <dir>   корень игры

После установки:
  npm run build && npm start   (или npm run dev)
  обновить страницу игры с Ctrl+F5`);
}

function fail(message) {
  console.error(`\n[${MOD_ID}] ОШИБКА: ${message}\n`);
  process.exit(1);
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

function countFiles(dir) {
  let n = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) n += countFiles(p);
    else if (entry.isFile()) n += 1;
  }
  return n;
}

function makePaths(root) {
  return {
    root,
    srcDir: path.join(modDir, 'src'),
    sharedSrc: path.join(modDir, 'shared', 'aiWar.js'),
    destDir: path.join(root, 'client', 'src', 'mod', MOD_ID),
    sharedDest: path.join(root, 'shared', 'aiWar.js'),
    enginePath: path.join(root, 'shared', 'engine.js'),
    snapshotPath: path.join(root, 'shared', 'snapshot.js'),
    roomsPath: path.join(root, 'server', 'src', 'rooms.js'),
    mainPath: path.join(root, 'client', 'src', 'main.jsx'),
    statePath: path.join(root, `.mod-${MOD_ID}.json`),
    pkgPath: path.join(root, 'package.json'),
  };
}

function validate(root) {
  const p = makePaths(root);
  if (!fs.existsSync(p.pkgPath)) fail(`В папке ${root} нет package.json. Укажите корень игры: --root "<путь>"`);
  let pkg = null;
  try {
    pkg = JSON.parse(fs.readFileSync(p.pkgPath, 'utf8'));
  } catch {
    fail(`Не удалось прочитать ${p.pkgPath}`);
  }
  if (!pkg || pkg.name !== 'amperia') fail(`Это не игра АМПЕРИЯ (package.json.name = "${pkg && pkg.name}")`);
  if (!fs.existsSync(p.mainPath)) fail(`Не найден ${p.mainPath}`);
  if (!fs.existsSync(p.srcDir)) fail(`Не найдена папка исходников мода: ${p.srcDir}`);
  if (!fs.existsSync(p.sharedSrc)) fail(`Не найден ${p.sharedSrc}`);
  if (!fs.existsSync(p.enginePath)) fail(`Не найден ${p.enginePath}`);
  if (!fs.existsSync(p.snapshotPath)) fail('snapshot.js not found');
  if (!fs.existsSync(p.roomsPath)) fail('rooms.js not found');
  return p;
}

function applyPatches(filePath, patches, dryRun) {
  let text = fs.readFileSync(filePath, 'utf8');
  let changed = 0;
  for (const [oldStr, newStr] of patches) {
    if (text.includes(newStr)) continue;
    if (!text.includes(oldStr)) {
      fail(`Не найден ожидаемый фрагмент в ${path.basename(filePath)}. Возможно, версия игры отличается — патч не применён.`);
    }
    text = text.replace(oldStr, newStr);
    changed += 1;
  }
  if (changed && !dryRun) fs.writeFileSync(filePath, text, 'utf8');
  return changed;
}

function revertPatches(filePath, patches, dryRun) {
  if (!fs.existsSync(filePath)) return 0;
  let text = fs.readFileSync(filePath, 'utf8');
  let changed = 0;
  for (const [oldStr, newStr] of patches) {
    if (!text.includes(newStr)) continue;
    text = text.replace(newStr, oldStr);
    changed += 1;
  }
  if (changed && !dryRun) fs.writeFileSync(filePath, text, 'utf8');
  return changed;
}

function normalizeEol(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { eol, lines: text.split(/\r?\n/) };
}

function isInstalled(p) {
  if (!fs.existsSync(p.destDir)) return false;
  if (!fs.existsSync(p.mainPath)) return false;
  return fs.readFileSync(p.mainPath, 'utf8').includes(IMPORT_LINE);
}

function readModVersion() {
  try {
    const cfg = fs.readFileSync(path.join(modDir, 'src', 'config.js'), 'utf8');
    const m = cfg.match(/MOD_VERSION\s*=\s*['"]([^'"]+)['"]/);
    return m ? m[1] : 'unknown';
  } catch {
    return 'unknown';
  }
}

function install(p, dryRun) {
  if (isInstalled(p)) console.log(`[${MOD_ID}] Мод уже установлен. Переустанавливаю файлы и проверяю патчи.`);
  if (dryRun) {
    console.log(`\n[${MOD_ID}] ПЛАН УСТАНОВКИ (dry-run, ничего не записано):`);
    console.log(`  1. Скопировать ${countFiles(p.srcDir)} файл(ов) в ${p.destDir}`);
    console.log(`  2. Скопировать shared/aiWar.js → ${p.sharedDest}`);
    console.log(`  3. Патчи: shared/engine.js (${ENGINE_PATCHES.length} мест), shared/snapshot.js (${SNAP_PATCHES.length} мест)`);
    console.log(`  4. Добавить импорт в ${p.mainPath}: ${IMPORT_LINE}`);
    console.log(`  5. Записать ${p.statePath}`);
    return;
  }

  // 1. Клиентские файлы мода.
  const tmpDir = `${p.destDir}.tmp-${process.pid}`;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  copyDirRecursive(p.srcDir, tmpDir);
  fs.rmSync(p.destDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, p.destDir);

  // 2. Общая логика.
  fs.copyFileSync(p.sharedSrc, p.sharedDest);

  // 3. Патчи движка и снапшота.
  const engChanged = applyPatches(p.enginePath, ENGINE_PATCHES, false);
  const snapChanged = applyPatches(p.snapshotPath, SNAP_PATCHES, false);
  applyPatches(p.roomsPath, ROOM_PATCHES, false);

  // 4. Импорт в main.jsx.
  const { eol, lines } = normalizeEol(fs.readFileSync(p.mainPath, 'utf8'));
  const cleaned = lines.filter((line) => line.trim() !== IMPORT_LINE.trim());
  while (cleaned.length && cleaned[0].trim() === '') cleaned.shift();
  fs.writeFileSync(p.mainPath, [IMPORT_LINE, ...cleaned].join(eol), 'utf8');

  // 5. Состояние.
  const state = {
    id: MOD_ID,
    version: readModVersion(),
    installedAt: new Date().toISOString(),
    importLine: IMPORT_LINE,
    source: path.relative(p.root, modDir).replace(/\\/g, '/'),
    files: [`client/src/mod/${MOD_ID}`, 'shared/aiWar.js', 'shared/engine.js', 'shared/snapshot.js', 'client/src/main.jsx'],
  };
  fs.writeFileSync(p.statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');

  console.log(`\n[${MOD_ID}] ✅ ${MOD_NAME} установлен!`);
  console.log(`  • файлы мода: client/src/mod/${MOD_ID} (${countFiles(p.destDir)} шт.)`);
  console.log(`  • общая логика: shared/aiWar.js`);
  console.log(`  • патчи: engine.js (${engChanged} новых), snapshot.js (${snapChanged} новых)`);
  console.log('\nЧто дальше:');
  console.log('  1) npm run build   (или npm run dev)');
  console.log('  2) перезапустить сервер: npm start');
  console.log('  3) открыть игру и обновить Ctrl+F5');
  console.log('  Проверка: node mods/ai-war/install.mjs --check');
  console.log('  Удаление: node mods/ai-war/install.mjs --uninstall');
}

function uninstall(p, dryRun) {
  const installed = isInstalled(p);
  if (!installed && !fs.existsSync(p.destDir) && !fs.existsSync(p.sharedDest)) {
    console.log(`[${MOD_ID}] Мод не установлен — удалять нечего.`);
    return;
  }
  if (dryRun) {
    console.log(`\n[${MOD_ID}] ПЛАН УДАЛЕНИЯ (dry-run):`);
    console.log(`  • удалить ${p.destDir}`);
    console.log(`  • удалить ${p.sharedDest}`);
    console.log(`  • откатить патчи shared/engine.js и shared/snapshot.js`);
    console.log(`  • убрать импорт из ${p.mainPath}`);
    console.log(`  • удалить ${p.statePath}`);
    return;
  }
  fs.rmSync(p.destDir, { recursive: true, force: true });
  fs.rmSync(p.sharedDest, { force: true });
  const eng = revertPatches(p.enginePath, ENGINE_PATCHES, false);
  const snap = revertPatches(p.snapshotPath, SNAP_PATCHES, false);
  revertPatches(p.roomsPath, ROOM_PATCHES, false);
  if (fs.existsSync(p.mainPath)) {
    const { eol, lines } = normalizeEol(fs.readFileSync(p.mainPath, 'utf8'));
    const cleaned = lines.filter((line) => line.trim() !== IMPORT_LINE.trim());
    fs.writeFileSync(p.mainPath, cleaned.join(eol), 'utf8');
  }
  fs.rmSync(p.statePath, { force: true });
  console.log(`[${MOD_ID}] Мод удалён (откачено патчей: engine ${eng}, snapshot ${snap}).`);
  console.log('Пересоберите клиент (npm run build) и перезапустите сервер.');
}

function check(p) {
  const installed = isInstalled(p);
  const enginePatched = fs.existsSync(p.enginePath) && fs.readFileSync(p.enginePath, 'utf8').includes(MARK);
  const snapPatched = fs.existsSync(p.snapshotPath) && fs.readFileSync(p.snapshotPath, 'utf8').includes(MARK);
  const roomPatched = fs.existsSync(p.roomsPath) && fs.readFileSync(p.roomsPath, 'utf8').includes(MARK);
  const sharedOk = fs.existsSync(p.sharedDest);
  if (installed && enginePatched && snapPatched && roomPatched && sharedOk) {
    console.log(`[${MOD_ID}] ✅ Мод установлен в ${p.root}`);
    if (fs.existsSync(p.statePath)) {
      try {
        const st = JSON.parse(fs.readFileSync(p.statePath, 'utf8'));
        console.log(`  версия: ${st.version || '?'}, установлен: ${st.installedAt || '?'}`);
      } catch {
        /* ignore */
      }
    }
    console.log('  Если в браузере мода нет — пересоберите клиент (npm run build) и перезапустите сервер.');
  } else {
    console.log(`[${MOD_ID}] Мод НЕ установлен полностью (client: ${installed}, engine: ${enginePatched}, snapshot: ${snapPatched}, shared: ${sharedOk})`);
    console.log(`  Установить: node mods/${MOD_ID}/install.mjs --root "${p.root}"`);
  }
}

function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    return;
  }
  const root = flags.root ? path.resolve(flags.root) : path.resolve(modDir, '..', '..');
  const p = validate(root);
  if (flags.check) check(p);
  else if (flags.uninstall) uninstall(p, flags.dryRun);
  else install(p, flags.dryRun);
}

main();
