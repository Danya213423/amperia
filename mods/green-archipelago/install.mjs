#!/usr/bin/env node
/**
 * GREEN ARCHIPELAGO — установщик мода «Зелёный архипелаг» для игры АМПЕРИЯ.
 *
 * Что делает:
 *   1) копирует папку  mods/green-archipelago/src  →  client/src/mod/green-archipelago
 *   2) добавляет ОДНУ строку импорта в начало client/src/main.jsx
 *      (остальные файлы игры не трогаются вообще)
 *   3) пишет служебный файл .mod-green-archipelago.json
 *
 * Использование (Node.js 18+):
 *   node mods/green-archipelago/install.mjs                 установить из корня игры
 *   node mods/green-archipelago/install.mjs --check         проверить, установлен ли мод
 *   node mods/green-archipelago/install.mjs --uninstall     полностью удалить мод
 *   node mods/green-archipelago/install.mjs --dry-run       показать план без изменений
 *   node mods/green-archipelago/install.mjs --root <папка>  указать корень игры вручную
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MOD_ID = 'green-archipelago';
const MOD_NAME = 'Зелёный архипелаг';
const IMPORT_LINE = "import './mod/green-archipelago/index.js'; // GREEN-ARCHIPELAGO MOD";

const modDir = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const flags = { root: null, uninstall: false, check: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root' || a === '-r') {
      flags.root = argv[++i] || null;
    } else if (a.startsWith('--root=')) {
      flags.root = a.slice('--root='.length) || null;
    } else if (a === '--uninstall' || a === 'remove') {
      flags.uninstall = true;
    } else if (a === '--check' || a === 'status') {
      flags.check = true;
    } else if (a === '--dry-run') {
      flags.dryRun = true;
    } else if (a === '--help' || a === '-h') {
      flags.help = true;
    } else {
      console.warn(`[${MOD_ID}] Неизвестный аргумент: ${a} (см. --help)`);
    }
  }
  return flags;
}

function printHelp() {
  console.log(`${MOD_NAME} (${MOD_ID}) — установщик мода для игры АМПЕРИЯ.

Команды:
  node mods/${MOD_ID}/install.mjs                установить мод
  node mods/${MOD_ID}/install.mjs --check        проверить установку
  node mods/${MOD_ID}/install.mjs --uninstall    удалить мод
  node mods/${MOD_ID}/install.mjs --dry-run      план без изменений
  node mods/${MOD_ID}/install.mjs --root <dir>   корень игры (по умолчанию — на 2 уровня выше мода)

После установки:
  npm run build   (или npm run dev для разработки)
  перезапустить сервер: npm start  /  sudo systemctl restart amperia-game
  в браузере обновить страницу игры с Ctrl+F5.`);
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
    destDir: path.join(root, 'client', 'src', 'mod', MOD_ID),
    mainPath: path.join(root, 'client', 'src', 'main.jsx'),
    statePath: path.join(root, `.mod-${MOD_ID}.json`),
    pkgPath: path.join(root, 'package.json'),
  };
}

function validate(root) {
  const p = makePaths(root);
  if (!fs.existsSync(p.pkgPath)) fail(`В папке ${root} нет package.json. Укажите корень игры: --root "<путь к игре>"`);
  let pkg = null;
  try {
    pkg = JSON.parse(fs.readFileSync(p.pkgPath, 'utf8'));
  } catch {
    fail(`Не удалось прочитать ${p.pkgPath}`);
  }
  if (!pkg || pkg.name !== 'amperia') {
    fail(`Похоже, это не игра АМПЕРИЯ: package.json.name = "${pkg && pkg.name}". Нужен корень игры (где лежат client/, server/, shared/).`);
  }
  if (!fs.existsSync(p.mainPath)) fail(`Не найден ${p.mainPath}. Это не похоже на корень игры АМПЕРИЯ.`);
  if (!fs.existsSync(p.srcDir)) fail(`Не найдена папка исходников мода: ${p.srcDir}`);
  return p;
}

function readMain(p) {
  return fs.readFileSync(p.mainPath, 'utf8');
}

function normalizeEol(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { eol, lines: text.split(/\r?\n/) };
}

function isInstalled(p) {
  if (!fs.existsSync(p.destDir)) return false;
  if (!fs.existsSync(p.mainPath)) return false;
  return readMain(p).includes(IMPORT_LINE);
}

function install(p, dryRun) {
  if (isInstalled(p)) {
    console.log(`[${MOD_ID}] Мод уже установлен. Переустанавливаю файлы мода (это безопасно).`);
  }
  if (dryRun) {
    console.log(`\n[${MOD_ID}] ПЛАН УСТАНОВКИ (dry-run, ничего не записано):`);
    console.log(`  1. Скопировать ${countFiles(p.srcDir)} файл(ов):`);
    console.log(`     ${p.srcDir}`);
    console.log(`     → ${p.destDir}`);
    console.log(`  2. Добавить строку импорта первой строкой в ${p.mainPath}:`);
    console.log(`     ${IMPORT_LINE}`);
    console.log(`  3. Записать служебный файл ${p.statePath}`);
    return;
  }

  // 1. Копируем исходники мода атомарно: сначала во временную папку рядом, затем подменяем
  //    (если процесс прервётся на середине копирования, рабочая копия мода не останется недокопированной).
  const tmpDir = `${p.destDir}.tmp-${process.pid}`;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  copyDirRecursive(p.srcDir, tmpDir);
  fs.rmSync(p.destDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, p.destDir);

  // 2. Патчим main.jsx: ровно одна строка импорта в самом начале.
  const { eol, lines } = normalizeEol(readMain(p));
  const cleaned = lines.filter((line) => line.trim() !== IMPORT_LINE.trim());
  // Убираем ведущие пустые строки, чтобы импорт был действительно первым.
  while (cleaned.length && cleaned[0].trim() === '') cleaned.shift();
  const nextMain = [IMPORT_LINE, ...cleaned].join(eol);
  fs.writeFileSync(p.mainPath, nextMain, 'utf8');

  // 3. Служебный файл состояния.
  const state = {
    id: MOD_ID,
    version: readModVersion(),
    installedAt: new Date().toISOString(),
    importLine: IMPORT_LINE,
    source: path.relative(p.root, modDir).replace(/\\/g, '/'),
    files: [
      `client/src/mod/${MOD_ID}`,
      'client/src/main.jsx',
    ],
  };
  fs.writeFileSync(p.statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');

  console.log(`\n[${MOD_ID}] ✅ ${MOD_NAME} установлен!`);
  console.log(`  • файлы мода: ${path.relative(p.root, p.destDir)} (${countFiles(p.destDir)} шт.)`);
  console.log(`  • импорт добавлен в: ${path.relative(p.root, p.mainPath)}`);
  console.log('\nЧто делать дальше:');
  console.log('  1) Собрать клиент:        npm run build      (для разработки: npm run dev)');
  console.log('  2) Перезапустить сервер:  npm start          (на сервере: sudo systemctl restart amperia-game)');
  console.log('  3) Открыть игру и обновить страницу с Ctrl+F5.');
  console.log('  Проверить установку: node mods/green-archipelago/install.mjs --check');
  console.log('  Удалить мод:         node mods/green-archipelago/install.mjs --uninstall');
}

function uninstall(p, dryRun) {
  const installed = isInstalled(p);
  const stateExists = fs.existsSync(p.statePath);
  if (!installed && !stateExists) {
    console.log(`[${MOD_ID}] Мод не установлен — удалять нечего.`);
    return;
  }
  if (dryRun) {
    console.log(`\n[${MOD_ID}] ПЛАН УДАЛЕНИЯ (dry-run, ничего не записано):`);
    console.log(`  • удалить папку ${p.destDir}`);
    console.log(`  • убрать строку импорта из ${p.mainPath}`);
    console.log(`  • удалить ${p.statePath}`);
    return;
  }
  fs.rmSync(p.destDir, { recursive: true, force: true });
  if (fs.existsSync(p.mainPath)) {
    const { eol, lines } = normalizeEol(readMain(p));
    const cleaned = lines.filter((line) => line.trim() !== IMPORT_LINE.trim());
    fs.writeFileSync(p.mainPath, cleaned.join(eol), 'utf8');
  }
  fs.rmSync(p.statePath, { force: true });
  console.log(`[${MOD_ID}] Мод удалён. Исходники остались в mods/${MOD_ID}.`);
  console.log('Пересоберите клиент (npm run build) и перезапустите сервер, чтобы изменения вступили в силу.');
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

function check(p) {
  const installed = isInstalled(p);
  if (installed) {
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
    console.log(`[${MOD_ID}] Мод НЕ установлен в ${p.root}`);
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
  if (flags.check) {
    check(p);
  } else if (flags.uninstall) {
    uninstall(p, flags.dryRun);
  } else {
    install(p, flags.dryRun);
  }
}

main();
