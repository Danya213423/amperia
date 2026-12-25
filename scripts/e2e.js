/**
 * АМПЕРИЯ — сквозной e2e-прогон в реальном браузере (playwright-core + установленный Chrome/Edge).
 *
 * Что проверяется:
 *  1. Лендинг: заголовок, CTA, скролл, модалки правил и настроек, отсутствие переполнения.
 *  2. Оффлайн-матч: постройка мини-станции, кабель к Новгороду, два аккумулятора (×4),
 *     доход 40 кВт / $4,8/с, энергобаланс «выработано / продано / не продано», поля соперников
 *     (мини-карты), выбор объекта, улучшение по U до II уровня (64 кВт), камера (зум, панорама, Home),
 *     4 мини-станции + 8 АКБ → перегруженная красная магистраль и флаг needsUpgrade, скрытие подсказки
 *     инструмента крестиком и её сброс в меню матча, отсутствие ошибок в консоли.
 *  3. Онлайн-лобби: создание комнаты с двумя ботами, чат, готовность, старт, постройка и кабель на сервере,
 *     выход из матча через меню.
 *  4. Финиш матча на сервере с короткой целью: оверлей победы, реванш, возврат в лобби, запись в лидерборд.
 *  5. Мобильный лендинг 390×844: отсутствие горизонтального переполнения.
 *
 * Запуск: npm run e2e (требуется предварительный npm run build и Chrome/Edge; путь можно задать CHROME_PATH).
 * Скриншоты сохраняются в docs/screenshots/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createAppServer } from '../server/src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tempDirs = [];
function makeDataDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return null;
}

const checks = [];
let currentSection = '';
function section(name) {
  currentSection = name;
  console.log(`\n── ${name} ──`);
}
function check(name, ok, detail = '') {
  const passed = Boolean(ok);
  checks.push({ section: currentSection, name, ok: passed, detail: detail ? String(detail).slice(0, 300) : '' });
  console.log(`${passed ? '  ✓' : '  ✗'} ${name}${passed || !detail ? '' : ` — ${String(detail).slice(0, 300)}`}`);
  return passed;
}
async function poll(fn, predicate, { timeout = 10000, interval = 150, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  let lastErr = null;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      lastErr = null;
      if (predicate(last)) return last;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  const suffix = lastErr ? ` (last error: ${lastErr.message})` : ` (last: ${JSON.stringify(last)?.slice(0, 220)})`;
  throw new Error(`poll timeout: ${label}${suffix}`);
}
function attachErrors(page) {
  const errors = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    errors.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err?.stack || err?.message || err}`));
  return errors;
}
function assertNoErrors(errors, label) {
  check(`${label}: нет ошибок в консоли/на странице`, errors.length === 0, errors.slice(0, 3).join(' | '));
}

/* ─────────────────────────── Вспомогательные действия в игре ─────────────────────────── */

async function getSelf(page) {
  return page.evaluate(() => {
    const st = window.__amperia?.store?.getState?.();
    const self = st?.game?.self;
    if (!self) return null;
    return {
      cash: self.cash,
      income: self.incomePerSec,
      delivered: self.deliveredKw,
      potential: self.potentialKw,
      era: self.era,
      buildings: Object.values(self.buildings || {}).map((b) => ({
        id: b.id,
        type: b.type,
        x: b.x,
        y: b.y,
        level: b.level,
        status: b.status,
        targetLevel: b.targetLevel,
      })),
      wires: Object.values(self.wires || {}).map((w) => ({
        id: w.id,
        a: w.a,
        b: w.b,
        level: w.level,
        status: w.status,
        length: w.length,
      })),
      status: st.game.status,
      mode: st.gameMode,
      standings: st.game.standings.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot })),
      goal: st.game.goal,
    };
  });
}

async function projectTile(page, x, y, height = 0.35) {
  return page.evaluate(
    ([tx, ty, th]) => {
      const cam = window.__amperia.scene.cam.camera;
      const v = cam.position.clone().set(tx - 13.5, th, ty - 8.5).project(cam);
      return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight };
    },
    [x, y, height],
  );
}

async function clickTile(page, x, y, height = 0.35) {
  const p = await projectTile(page, x, y, height);
  await page.mouse.move(p.x, p.y);
  await sleep(90);
  await page.mouse.click(p.x, p.y);
}

async function openOfflineMatch(page, baseUrl) {
  await page.goto(`${baseUrl}/?e2e=1`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.getByRole('button', { name: /Быстрая игра с ботами/i }).first().click();
  await page.waitForSelector('canvas', { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__amperia), { timeout: 12000 });
  await sleep(3300); // интро + плавный старт камеры
}

async function createOnlineRoom(page, baseUrl, { roomName, bots = 1 } = {}) {
  await page.goto(`${baseUrl}/?e2e=1`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.getByRole('button', { name: /^Играть онлайн$/ }).first().click();
  await page.waitForFunction(() => document.title.startsWith('Лобби'), { timeout: 10000 });
  await sleep(700);
  await page.getByRole('button', { name: /^Создать комнату$/ }).first().click();
  const dialog = page.locator('[role="dialog"]').last();
  await dialog.waitFor({ state: 'visible', timeout: 6000 });
  if (roomName) {
    const input = dialog.locator('input[type="text"]').first();
    await input.fill(roomName);
  }
  for (let i = 0; i < bots; i += 1) {
    await dialog.getByRole('button', { name: /Добавить одного бота/ }).click();
    await sleep(80);
  }
  await dialog.getByRole('button', { name: /^Создать комнату$/ }).click();
  await page.waitForFunction(() => Boolean(document.querySelector('.lobby-room')), { timeout: 10000 });
  await sleep(350);
}

/* ─────────────────────────────────── Сценарии ─────────────────────────────────── */

async function scenarioLanding(browser, baseUrl) {
  section('1. Лендинг (1440×900)');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = attachErrors(page);
  await page.goto(`${baseUrl}/?e2e=1`, { waitUntil: 'networkidle', timeout: 30000 });
  await sleep(1100);

  check('заголовок вкладки — «АМПЕРИЯ»', (await page.title()).includes('АМПЕРИЯ'), await page.title());
  check('h1 — «АМПЕРИЯ»', (await page.locator('h1').first().innerText()).trim() === 'АМПЕРИЯ');
  const body = await page.evaluate(() => document.body.innerText);
  check('статус сервера «Онлайн: 1»', /Онлайн:\s*1/.test(body));
  check('есть CTA «Играть онлайн»', (await page.getByRole('button', { name: /^Играть онлайн$/ }).count()) >= 1);
  check('есть CTA «Быстрая игра с ботами»', (await page.getByRole('button', { name: /Быстрая игра с бетами|Быстрая игра с ботами/i }).count()) >= 1);
  check('есть авторская SVG-иллюстрация героя', (await page.locator('.hero-art, [class*="hero-art"]').count()) >= 1);
  const dims = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    sh: document.documentElement.scrollHeight,
  }));
  check('нет горизонтального переполнения', dims.sw <= dims.cw + 1, JSON.stringify(dims));
  check('страница длиннее экрана (есть секции)', dims.sh > 2500, `${dims.sh}px`);
  await page.screenshot({ path: path.join(SHOTS, 'landing.png') });

  // Прокрутка для reveal-анимаций и полного скриншота.
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= total; y += 520) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await sleep(130);
  }
  await sleep(550);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(350);
  await page.screenshot({ path: path.join(SHOTS, 'landing-full.png'), fullPage: true });

  // Модалка правил.
  await page.getByRole('button', { name: /Открыть правила игры/i }).first().click();
  const rules = page.locator('[role="dialog"]').last();
  await rules.waitFor({ state: 'visible', timeout: 6000 });
  const rulesText = (await rules.innerText()).replace(/\s+/g, ' ');
  check('модалка правил открывается', rulesText.includes('Правила «АМПЕРИИ»') && rulesText.includes('Аккумулятор'), rulesText.slice(0, 120));
  await page.keyboard.press('Escape');
  await poll(() => page.locator('[role="dialog"]').count(), (n) => n === 0, { timeout: 4000, label: 'правила закрылись по Esc' });

  // Модалка настроек.
  await page.getByRole('button', { name: /Открыть настройки/i }).first().click();
  const settings = page.locator('[role="dialog"]').last();
  await settings.waitFor({ state: 'visible', timeout: 6000 });
  const settingsText = (await settings.innerText()).replace(/\s+/g, ' ');
  check('модалка настроек открывается', settingsText.includes('Настройки') && /Звук/i.test(settingsText) && /Громкость/i.test(settingsText), settingsText.slice(0, 120));
  await page.keyboard.press('Escape');
  await poll(() => page.locator('[role="dialog"]').count(), (n) => n === 0, { timeout: 4000, label: 'настройки закрылись по Esc' });

  assertNoErrors(errors, 'Лендинг');
  await ctx.close();
}

async function scenarioOffline(browser, baseUrl) {
  section('2. Оффлайн-матч: стройка, кабели, аккумуляторы, улучшение, камера');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = attachErrors(page);
  await openOfflineMatch(page, baseUrl);

  let s = await getSelf(page);
  check('матч запущен в оффлайн-режиме', s && s.mode === 'offline', JSON.stringify(s && { mode: s.mode }));
  check('стартовые условия: $7 500, 0 построек, 4 игрока', s.cash === 7500 && s.buildings.length === 0 && s.standings.length === 4, JSON.stringify({ cash: s.cash, b: s.buildings.length, p: s.standings.length }));

  // 1) Мини-станция на (19,11).
  await page.keyboard.press('Digit1');
  await sleep(180);
  await clickTile(page, 19, 11, 0.45);
  s = await poll(() => getSelf(page), (v) => v.buildings.length === 1, { timeout: 4000, label: 'мини-станция построена' });
  const mini = s.buildings[0];
  check('мини-станция поставлена на (19,11)', mini.type === 'mini' && mini.x === 19 && mini.y === 11 && mini.status === 'building', JSON.stringify(mini));
  check('списано $250 за мини-станцию', Math.abs(s.cash - 7250) <= 3, `cash=${s.cash}`);
  const miniId = mini.id;

  // 2) Кабель мини → Новгород (9 клеток = $144).
  await page.keyboard.press('KeyC');
  await sleep(200);
  await clickTile(page, 19, 11, 0.45);
  await sleep(220);
  await clickTile(page, 25, 8, 0.05);
  s = await poll(() => getSelf(page), (v) => v.wires.some((w) => w.b === 'exit:novgorod' || w.a === 'exit:novgorod'), { timeout: 4500, label: 'кабель к Новгороду' });
  const trunkWire = s.wires.find((w) => w.b === 'exit:novgorod' || w.a === 'exit:novgorod');
  check('кабель мини → Новгород создан (длина 9)', trunkWire && trunkWire.length === 9, JSON.stringify(trunkWire));
  check('списано $144 за кабель (9 × $16)', Math.abs(s.cash - 7106) <= 4, `cash=${s.cash}`);

  // 3) Аккумулятор №1 на (18,11) + кабель к мини.
  await page.keyboard.press('Digit2');
  await sleep(180);
  await clickTile(page, 18, 11, 0.2);
  s = await poll(() => getSelf(page), (v) => v.buildings.length === 2, { timeout: 4000, label: 'аккумулятор №1' });
  await page.keyboard.press('KeyC');
  await sleep(180);
  await clickTile(page, 18, 11, 0.2);
  await sleep(200);
  await clickTile(page, 19, 11, 0.45);
  s = await poll(() => getSelf(page), (v) => v.wires.length === 2, { timeout: 4500, label: 'кабель аккумулятор №1 → мини' });

  // 4) Аккумулятор №2 на (19,12) + кабель к мини.
  await page.keyboard.press('Digit2');
  await sleep(180);
  await clickTile(page, 19, 12, 0.2);
  s = await poll(() => getSelf(page), (v) => v.buildings.length === 3, { timeout: 4000, label: 'аккумулятор №2' });
  await page.keyboard.press('KeyC');
  await sleep(180);
  await clickTile(page, 19, 12, 0.2);
  await sleep(200);
  await clickTile(page, 19, 11, 0.45);
  s = await poll(() => getSelf(page), (v) => v.wires.length === 3, { timeout: 4500, label: 'кабель аккумулятор №2 → мини' });

  // 5) Дожидаемся готовности: 10 кВт × 2 × 2 = 40 кВт, доход $4,8/с.
  s = await poll(() => getSelf(page), (v) => v.delivered === 40 && v.buildings.every((b) => b.status === 'ready'), { timeout: 12000, label: 'сеть 40 кВт' });
  check('два аккумулятора дают ×4: 40 кВт в сеть', s.delivered === 40 && s.potential === 40, JSON.stringify({ d: s.delivered, p: s.potential }));
  check('доход $4,8/с (40 кВт × $0,12)', Math.abs(s.income - 4.8) < 0.06, `income=${s.income}`);

  // Энергобаланс: явно видно, сколько выработано и сколько продано.
  const energyTop = (await page.locator('.gt-money__kw').innerText()).replace(/\s+/g, ' ');
  check('в HUD видно «выработано» и «продано» (40 кВт / 40 кВт)', /40\s*кВт\s*выработано/i.test(energyTop) && /40\s*кВт\s*продано/i.test(energyTop), energyTop);
  const netSummary = (await page.locator('.gp-net').innerText()).replace(/\s+/g, ' ');
  check('сводка сети показывает «Выработано», «Продано», «Не продано»', /Выработано/i.test(netSummary) && /Продано/i.test(netSummary) && /Не продано/i.test(netSummary), netSummary.slice(0, 180));

  // Поля соперников: мини-карты троих ботов с их постройками и кабелями.
  const rivalCount = await page.locator('.rv-card').count();
  const rivalMaps = await page.locator('.rv-card .rv-map').count();
  const rivalInfo = await poll(
    () => page.evaluate(() => Array.from(document.querySelectorAll('.rv-card')).map((c) => ({
      name: c.querySelector('.rv-card__name')?.textContent || '',
      buildings: c.querySelectorAll('.rv-map__buildings rect').length,
      wires: c.querySelectorAll('.rv-map__wires path').length,
      cities: c.querySelectorAll('.rv-map__cities rect').length,
    }))),
    (list) => list.length === 3 && list.some((r) => r.buildings > 0),
    { timeout: 6000, label: 'мини-карты соперников заполняются' },
  );
  check('панель «Поля соперников» показывает 3 мини-карты', rivalCount === 3 && rivalMaps === 3, JSON.stringify({ rivalCount, rivalMaps }));
  check('на мини-картах соперников видны их здания, кабели и города', rivalInfo.every((r) => r.buildings > 0 && r.cities === 4) && rivalInfo.some((r) => r.wires > 0), JSON.stringify(rivalInfo));

  const tutorialText = await page.locator('.tutorial-card').innerText().catch(() => '');
  check('карточка цели обновилась на исследование/развитие', /Мини-станц|Паров|эпох/i.test(tutorialText), tutorialText.replace(/\s+/g, ' ').slice(0, 120));
  await page.screenshot({ path: path.join(SHOTS, 'game.png') });

  // 6) Выбор станции и улучшение по U.
  await page.keyboard.press('Escape'); // снять инструмент «Кабель»
  await sleep(250);
  await clickTile(page, 19, 11, 0.45);
  await poll(() => page.locator('.gp-panel').innerText(), (t) => /Мини-станция/.test(t) && /Улучшить до II/.test(t), { timeout: 5000, label: 'панель выбранной мини-станции' });
  check('клик по станции открывает панель выбора с улучшением', true);
  await page.screenshot({ path: path.join(SHOTS, 'game-build.png') });

  await page.keyboard.press('KeyU');
  s = await poll(() => getSelf(page), (v) => v.buildings.find((b) => b.id === miniId)?.status === 'upgrading', { timeout: 4000, label: 'улучшение началось' });
  check('U запускает улучшение до II уровня', s.buildings.find((b) => b.id === miniId)?.targetLevel === 2);
  s = await poll(() => getSelf(page), (v) => {
    const b = v.buildings.find((x) => x.id === miniId);
    return b && b.level === 2 && b.status === 'ready';
  }, { timeout: 9000, label: 'улучшение завершено' });
  s = await poll(() => getSelf(page), (v) => v.delivered === 64, { timeout: 3000, label: 'мощность 64 кВт' });
  check('после улучшения: 64 кВт и доход $7,68/с', s.delivered === 64 && Math.abs(s.income - 7.68) < 0.08, JSON.stringify({ d: s.delivered, income: s.income }));

  // 7) Камера: зум колесом, панорама ПКМ, сброс Home.
  const cam0 = await page.evaluate(() => window.__amperia.scene.cam.distance);
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -400);
  await poll(() => page.evaluate(() => window.__amperia.scene.cam.distance), (d) => d < cam0 - 0.5, { timeout: 4000, label: 'зум колесом' });
  check('колесо приближает камеру', true);
  await page.mouse.wheel(0, 400);
  await sleep(500);
  const targetBefore = await page.evaluate(() => window.__amperia.scene.cam.target.toArray());
  await page.mouse.move(720, 450);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(630, 400, { steps: 7 });
  await page.mouse.up({ button: 'right' });
  await poll(() => page.evaluate(() => window.__amperia.scene.cam.target.toArray()), (t) => Math.hypot(t[0] - targetBefore[0], t[2] - targetBefore[2]) > 0.25, { timeout: 4000, label: 'панорама ПКМ' });
  check('ПКМ-перетаскивание двигает камеру', true);
  await page.keyboard.press('Home');
  await poll(() => page.evaluate(() => window.__amperia.scene.cam.target.toArray()), (t) => Math.abs(t[0]) < 0.15 && Math.abs(t[2]) < 0.15, { timeout: 4000, label: 'Home сбрасывает камеру' });
  check('Home возвращает камеру к центру', true);

  // 8) Перегруженная магистраль: 3 дополнительные мини-станции + 6 АКБ.
  //    Итог: 184 кВт выработано, 150 кВт продано, 34 кВт не продаётся — кабель в Новгород красный.
  const press = async (code) => {
    await page.keyboard.press(code);
    await sleep(170);
  };
  const buildAt = async (code, x, y, h = 0.25) => {
    await press(code);
    await clickTile(page, x, y, h);
    await sleep(180);
  };
  const wirePair = async (x1, y1, x2, y2) => {
    await press('KeyC');
    await clickTile(page, x1, y1, 0.35);
    await sleep(160);
    await clickTile(page, x2, y2, 0.35);
    await sleep(230);
  };

  // mini2 (20,11) + 2 АКБ
  await buildAt('Digit1', 20, 11, 0.45);
  await wirePair(20, 11, 19, 11);
  await buildAt('Digit2', 21, 11, 0.2);
  await wirePair(21, 11, 20, 11);
  await buildAt('Digit2', 20, 12, 0.2);
  await wirePair(20, 12, 20, 11);
  // mini3 (21,13) + 2 АКБ
  await buildAt('Digit1', 21, 13, 0.45);
  await wirePair(21, 13, 20, 11);
  await buildAt('Digit2', 22, 13, 0.2);
  await wirePair(22, 13, 21, 13);
  await buildAt('Digit2', 21, 14, 0.2);
  await wirePair(21, 14, 21, 13);
  // mini4 (19,14) + 2 АКБ
  await buildAt('Digit1', 19, 14, 0.45);
  await wirePair(19, 14, 21, 13);
  await buildAt('Digit2', 18, 14, 0.2);
  await wirePair(18, 14, 19, 14);
  await buildAt('Digit2', 19, 15, 0.2);
  await wirePair(19, 15, 19, 14);

  s = await poll(
    () => getSelf(page),
    (v) => v.buildings.length === 12 && v.buildings.every((b) => b.status === 'ready') && v.potential === 184 && v.delivered === 150,
    { timeout: 18000, label: 'перегруз магистрали: 184 кВт выработано, 150 продано' },
  );
  check('4 мини-станции (одна II ур.) + 8 АКБ: 184 кВт выработано, 150 кВт продано', s.potential === 184 && s.delivered === 150, JSON.stringify({ p: s.potential, d: s.delivered }));
  check('34 кВт не продаётся из-за узкой магистрали', s.potential - s.delivered === 34);

  const overload = await poll(
    () => page.evaluate(() => {
      const p = window.__amperia.store.getState().game.self;
      const wl = p.power?.wireLoads || {};
      const trunk = Object.values(wl).find((l) => l && (l.a === 'exit:novgorod' || l.b === 'exit:novgorod'));
      const entries = window.__amperia.scene?.wires?._wires
        ? Array.from(window.__amperia.scene.wires._wires.values()).map((e) => ({
            id: e.id,
            needsUpgrade: Boolean(e.needsUpgrade),
            color: e.cableMat?.color?.getHexString?.() || '',
            r: e.cableMat?.color?.r ?? 0,
            g: e.cableMat?.color?.g ?? 0,
            b: e.cableMat?.color?.b ?? 0,
          }))
        : [];
      return { trunk: trunk || null, entries };
    }),
    (v) => v.trunk && v.trunk.needsUpgrade && v.entries.some((e) => e.needsUpgrade),
    { timeout: 5000, label: 'флаг needsUpgrade у магистрали' },
  );
  const isRed = (e) => e.needsUpgrade && e.r > 0.5 && e.g < 0.2;
  const normalWires = overload.entries.filter((e) => !e.needsUpgrade && e.color && e.color !== '4a4038');
  check(
    'магистраль к Новгороду помечена «нужно улучшение» (150 / 150 кВт)',
    overload.trunk && overload.trunk.needsUpgrade && overload.trunk.saturated && Math.round(overload.trunk.flow) === 150,
    JSON.stringify(overload.trunk),
  );
  check(
    'перегруженный кабель в 3D-сцене красный, остальные кабели — нет',
    overload.entries.some(isRed) && normalWires.length > 0 && normalWires.every((e) => !isRed(e)),
    JSON.stringify(overload.entries.filter((e) => e.needsUpgrade).concat(normalWires.slice(0, 2))),
  );
  await sleep(350);
  const energyWarn = (await page.locator('.gt-money__kw').innerText()).replace(/\s+/g, ' ');
  const warnChips = await page.locator('.gt-money__kw .gt-kw--warn').count();
  check('HUD выделяет неполные продажи: 184 кВт выработано / 150 кВт продано', /184\s*кВт\s*выработано/i.test(energyWarn) && /150\s*кВт\s+продано/i.test(energyWarn) && warnChips === 1, `${energyWarn} | warn=${warnChips}`);
  const netWarn = (await page.locator('.gp-net').innerText()).replace(/\s+/g, ' ');
  check('сводка сети объясняет перегруз: «Не продано 34 кВт» и красный кабель', /Не продано/i.test(netWarn) && /34\s*кВт/.test(netWarn) && /кабель\s+перегружен/i.test(netWarn), netWarn.slice(0, 250));

  // Снимаем инструмент «Кабель» и делаем кадр с красной магистралью.
  await press('Escape');
  await sleep(200);
  const focusPoint = await projectTile(page, 22, 10, 0.2);
  await page.mouse.move(focusPoint.x, focusPoint.y);
  for (let i = 0; i < 4; i += 1) {
    await page.mouse.wheel(0, -220);
    await sleep(90);
  }
  await page.mouse.move(720, 60);
  await sleep(1200);
  await page.screenshot({ path: path.join(SHOTS, 'game-overload.png') });
  await press('Home');
  await poll(() => page.evaluate(() => window.__amperia.scene.cam.target.toArray()), (t) => Math.abs(t[0]) < 0.15 && Math.abs(t[2]) < 0.15, { timeout: 4000, label: 'Home перед меню' });
  await sleep(500);

  // 9) Меню матча (ничего не выбрано).
  await press('Escape');
  const menu = page.getByRole('dialog', { name: /Меню матча/i }).last();
  await menu.waitFor({ state: 'visible', timeout: 5000 });
  check('Esc без инструмента открывает меню матча', (await menu.innerText()).includes('Настройки, управление и выход из матча'));
  const resetInMenu = menu.getByRole('button', { name: /Показать снова/ });
  check('в меню есть сброс скрытых подсказок (пока неактивен)', (await resetInMenu.count()) === 1 && (await resetInMenu.isDisabled()));
  await page.screenshot({ path: path.join(SHOTS, 'game-menu.png') });
  await page.keyboard.press('Escape');
  await poll(() => page.locator('[role="dialog"]').count(), (n) => n === 0, { timeout: 4000, label: 'меню закрыто' });

  // 10) Подсказки инструментов: закрыл крестиком → больше не показывается; сброс в меню возвращает.
  await press('Digit3');
  await sleep(250);
  const hintBefore = (await page.locator('.gb-banner').innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('подсказка инструмента появляется при выборе', /Стройка:\s*Трансформатор/i.test(hintBefore), hintBefore.slice(0, 100));
  await page.locator('.gb-banner__dismiss').click();
  await sleep(320);
  check('крестик скрывает подсказку инструмента (инструмент остаётся активным)', (await page.locator('.gb-banner').count()) === 0);
  const hintSaved = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('amperia_tool_hints_v1') || '[]');
    } catch {
      return null;
    }
  });
  check('скрытая подсказка сохраняется в localStorage', Array.isArray(hintSaved) && hintSaved.includes('transformer'), JSON.stringify(hintSaved));
  await press('Escape'); // снять инструмент
  await press('Digit3');
  await sleep(280);
  check('повторный выбор инструмента не показывает скрытую подсказку', (await page.locator('.gb-banner').count()) === 0);
  await press('Escape'); // снять инструмент
  await press('Escape'); // открыть меню
  await menu.waitFor({ state: 'visible', timeout: 5000 });
  const resetNow = menu.getByRole('button', { name: /Показать снова/ });
  check('после скрытия подсказки кнопка сброса активна', (await resetNow.count()) === 1 && !(await resetNow.isDisabled()));
  await resetNow.click();
  await sleep(250);
  await menu.getByRole('button', { name: /Продолжить игру/ }).click();
  await poll(() => page.locator('[role="dialog"]').count(), (n) => n === 0, { timeout: 4000, label: 'меню закрыто после сброса' });
  await press('Digit3');
  await sleep(280);
  const hintAfter = (await page.locator('.gb-banner').innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('после сброса подсказка снова показывается', /Стройка:\s*Трансформатор/i.test(hintAfter), hintAfter.slice(0, 100));
  await press('Escape'); // снять инструмент
  await sleep(200);

  assertNoErrors(errors, 'Оффлайн-матч');
  await ctx.close();
}

async function scenarioOnline(browser, baseUrl) {
  section('3. Онлайн-лобби и матч (создание комнаты, боты, чат, старт, стройка, выход)');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = attachErrors(page);

  await page.goto(`${baseUrl}/?e2e=1`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.getByRole('button', { name: /^Играть онлайн$/ }).first().click();
  await page.waitForFunction(() => document.title.startsWith('Лобби'), { timeout: 8000 });
  await sleep(800);
  check('переход на экран лобби', (await page.title()) === 'Лобби — АМПЕРИЯ', await page.title());
  await page.screenshot({ path: path.join(SHOTS, 'lobby.png') });

  await page.getByRole('button', { name: /^Создать комнату$/ }).first().click();
  const dialog = page.locator('[role="dialog"]').last();
  await dialog.waitFor({ state: 'visible', timeout: 5000 });
  await dialog.locator('input[type="text"]').first().fill('E2E Забег');
  await dialog.getByRole('button', { name: /Добавить одного бота/ }).click();
  await dialog.getByRole('button', { name: /Добавить одного бота/ }).click();
  await dialog.getByRole('button', { name: /^Создать комнату$/ }).click();
  await page.waitForFunction(() => Boolean(document.querySelector('.lobby-room')), { timeout: 8000 });
  await sleep(500);
  const roomText = (await page.locator('.lobby-room').innerText()).replace(/\s+/g, ' ');
  check('комната «E2E Забег» создана с двумя ботами', roomText.includes('E2E Забег') && /2\s*бота/.test(roomText), roomText.slice(0, 160));
  await page.screenshot({ path: path.join(SHOTS, 'lobby-room.png') });

  const chatInput = page.locator('.lobby-chat__input');
  await chatInput.fill('Привет, соперники!');
  await chatInput.press('Enter');
  await poll(() => page.locator('.lobby-chat').innerText(), (t) => t.includes('Привет, соперники!'), { timeout: 5000, label: 'сообщение в чате' });
  check('чат комнаты доставляет сообщение', true);

  await page.getByRole('button', { name: /^Я готов$/ }).click();
  await page.getByRole('button', { name: /Отменить готовность/ }).waitFor({ state: 'visible', timeout: 5000 });
  const startBtn = page.getByRole('button', { name: /^Начать игру$/ });
  check('кнопка «Начать игру» активна после готовности', !(await startBtn.isDisabled()));
  await startBtn.click();
  await page.waitForSelector('canvas', { timeout: 12000 });
  await page.waitForFunction(() => Boolean(window.__amperia), { timeout: 12000 });
  await sleep(2600);

  let s = await getSelf(page);
  check('онлайн-матч стартовал (режим online)', s && s.mode === 'online', JSON.stringify(s && { mode: s.mode }));
  check('в гонке 3 участника (я + 2 бота)', s.standings.length === 3 && s.standings.filter((p) => p.isBot).length === 2, JSON.stringify(s.standings));
  check('цель матча по умолчанию — $1 000 000', s.goal === 1_000_000, `goal=${s.goal}`);
  const onlineEnergy = (await page.locator('.gt-money__kw').innerText()).replace(/\s+/g, ' ');
  check('онлайн: энергобаланс показывает выработку и продажи', /выработано/i.test(onlineEnergy) && /продано/i.test(onlineEnergy), onlineEnergy);
  const onlineRivals = await poll(
    () => page.evaluate(() => Array.from(document.querySelectorAll('.rv-card')).map((c) => ({
      name: c.querySelector('.rv-card__name')?.textContent || '',
      buildings: c.querySelectorAll('.rv-map__buildings rect').length,
      wires: c.querySelectorAll('.rv-map__wires path').length,
    }))),
    (list) => list.length === 2 && list.some((r) => r.buildings > 0),
    { timeout: 7000, label: 'онлайн: мини-карты ботов' },
  );
  check('онлайн: поля обоих ботов видны на мини-картах', onlineRivals.length === 2 && onlineRivals.every((r) => r.buildings > 0), JSON.stringify(onlineRivals));

  // Онлайн-стройка: действие уходит на сервер и возвращается снапшотом.
  await page.keyboard.press('Digit1');
  await sleep(180);
  await clickTile(page, 20, 10, 0.45);
  s = await poll(() => getSelf(page), (v) => v.buildings.length === 1, { timeout: 5000, label: 'онлайн: мини-станция на сервере' });
  check('онлайн: мини-станция построена сервером', s.buildings[0].type === 'mini' && Math.abs(s.cash - 7250) <= 3, JSON.stringify({ b: s.buildings[0], cash: s.cash }));
  await page.keyboard.press('KeyC');
  await sleep(180);
  await clickTile(page, 20, 10, 0.45);
  await sleep(220);
  await clickTile(page, 25, 8, 0.05);
  s = await poll(() => getSelf(page), (v) => v.wires.length === 1, { timeout: 5000, label: 'онлайн: кабель к Новгороду' });
  check('онлайн: кабель к Новгороду создан сервером', s.wires[0].length === 7 && Math.abs(s.cash - 7138) <= 6, JSON.stringify({ w: s.wires[0], cash: s.cash }));

  // Выход из матча через меню.
  await page.getByRole('button', { name: /Меню матча/i }).first().click();
  const menu = page.locator('[role="dialog"]').last();
  await menu.waitFor({ state: 'visible', timeout: 5000 });
  await menu.getByRole('button', { name: /^Покинуть матч$/ }).click();
  await menu.getByRole('button', { name: /^Выйти$/ }).click();
  await page.waitForFunction(() => document.title.startsWith('АМПЕРИЯ'), { timeout: 8000 });
  await sleep(500);
  check('выход из онлайн-матча возвращает на лендинг', (await page.title()).startsWith('АМПЕРИЯ'), await page.title());

  assertNoErrors(errors, 'Онлайн-лобби и матч');
  await ctx.close();
}

async function scenarioFinish(browser, baseUrl) {
  section('4. Финиш матча, оверлей победы, реванш, возврат в лобби (короткая цель $7 400)');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = attachErrors(page);

  await createOnlineRoom(page, baseUrl, { bots: 1 });
  await page.getByRole('button', { name: /^Я готов$/ }).click();
  await page.getByRole('button', { name: /Отменить готовность/ }).waitFor({ state: 'visible', timeout: 5000 });
  await page.getByRole('button', { name: /^Начать игру$/ }).click();
  const overlay = page.locator('.go-overlay');
  await overlay.waitFor({ state: 'visible', timeout: 12000 });
  const overlayText = (await overlay.innerText()).replace(/\s+/g, ' ');
  check('оверлей победы появился', overlayText.includes('ПОБЕДА') && overlayText.includes('ВЫ ПОБЕДИЛИ'), overlayText.slice(0, 120));
  check('оверлей использует цель матча ($7 400)', overlayText.includes('$7 400'), overlayText.match(/Цель[^.]{0,40}/)?.[0]);
  await page.screenshot({ path: path.join(SHOTS, 'game-over-e2e.png') });

  const rematch = page.getByRole('button', { name: /^Реванш$/ }).last();
  check('у хоста есть кнопка «Реванш»', (await rematch.count()) === 1);
  await rematch.click();
  await sleep(350);
  await overlay.waitFor({ state: 'visible', timeout: 8000 });
  await sleep(500);
  check('реванш запускает новый матч (оверлей снова появляется)', (await page.locator('.go-overlay').count()) === 1);

  await page.getByRole('button', { name: /^В лобби$/ }).last().click();
  await page.waitForFunction(() => document.title.startsWith('Лобби'), { timeout: 8000 });
  await sleep(600);
  check('возврат в лобби после матча', (await page.title()) === 'Лобби — АМПЕРИЯ', await page.title());
  check('в лобби видна комната', (await page.locator('.lobby-room').count()) === 1);

  const leaders = await page.evaluate(async () => {
    const res = await fetch('/api/leaderboard');
    return res.json();
  });
  check('результат записан в лидерборд', Array.isArray(leaders.leaders) && leaders.leaders.length >= 1 && leaders.leaders[0].wins >= 1, JSON.stringify(leaders.leaders?.[0] || null));

  assertNoErrors(errors, 'Финиш матча');
  await ctx.close();
}

async function scenarioMobile(browser, baseUrl) {
  section('5. Мобильный лендинг (390×844)');
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const errors = attachErrors(page);
  await page.goto(`${baseUrl}/?e2e=1`, { waitUntil: 'networkidle', timeout: 30000 });
  await sleep(1000);
  const dims = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    sh: document.documentElement.scrollHeight,
  }));
  check('мобильный лендинг без горизонтального переполнения', dims.sw <= dims.cw + 1, JSON.stringify(dims));
  check('hero и CTA видны на мобильном', (await page.locator('h1').first().isVisible()) && (await page.getByRole('button', { name: /Быстрая игра с ботами/i }).first().isVisible()));
  await page.screenshot({ path: path.join(SHOTS, 'mobile-landing.png') });
  assertNoErrors(errors, 'Мобильный лендинг');
  await ctx.close();
}

/* ─────────────────────────────────── Запуск ─────────────────────────────────── */

const servers = [];
async function startServer(options) {
  const dataDir = makeDataDir('amperia-e2e-data-');
  const server = createAppServer({
    dataDir,
    port: 0,
    serveStatic: true,
    logger: { info() {}, warn() {}, error() {} },
    ...options,
  });
  const { port } = await server.start();
  servers.push(server);
  return { server, port, base: `http://127.0.0.1:${port}` };
}

const executablePath = findBrowser();
const browserOptions = { headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'] };
if (executablePath) browserOptions.executablePath = executablePath;

let browser = null;
let exitCode = 0;
try {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('Нет dist/index.html — сначала выполните npm run build');
  }
  browser = await chromium.launch(browserOptions);
  const main = await startServer({});
  const short = await startServer({ goal: 7400 });

  console.log(`АМПЕРИЯ · e2e · браузер: ${executablePath || 'встроенный Chromium'}`);
  console.log(`Основной сервер: ${main.base} · сервер короткой цели: ${short.base}`);
  await scenarioLanding(browser, main.base);
  await scenarioOffline(browser, main.base);
  await scenarioOnline(browser, main.base);
  await scenarioFinish(browser, short.base);
  await scenarioMobile(browser, main.base);
} catch (err) {
  console.error('\nE2E остановлен из-за ошибки:', err?.stack || err);
  exitCode = 1;
} finally {
  try {
    if (browser) await browser.close();
  } catch {
    /* ignore */
  }
  for (const server of servers) {
    try {
      await server.stop();
    } catch {
      /* ignore */
    }
  }
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n══ Итог e2e: ${checks.length - failed.length}/${checks.length} проверок пройдено ══`);
if (failed.length) {
  exitCode = 1;
  for (const f of failed) console.log(`  ✗ [${f.section}] ${f.name}${f.detail ? ` — ${f.detail}` : ''}`);
}
console.log(`Скриншоты: ${path.relative(ROOT, SHOTS)}`);
process.exit(exitCode);
