#!/usr/bin/env node
/**
 * GREEN ARCHIPELAGO — визуальная проверка мода в реальном браузере (Chrome/Edge).
 * Запускает production-сервер игры на свободном порту, открывает оффлайн-матч
 * с ботами, снимает скриншоты и печатает состояние мода и ошибки консоли.
 *
 *   node mods/green-archipelago/tools/check.mjs
 *   node mods/green-archipelago/tools/check.mjs --shots <папка>
 *
 * Требуется собранный клиент (npm run build с установленным модом) и playwright-core.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const shotsIdx = args.indexOf('--shots');
const shotsDir = shotsIdx >= 0 && args[shotsIdx + 1] ? path.resolve(args[shotsIdx + 1]) : path.join(here, 'shots');
fs.mkdirSync(shotsDir, { recursive: true });

const PORT = 3147;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const cands = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  return null;
}

async function waitHealth(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  return false;
}

// Временная папка данных — в системном temp, чтобы не трогать server/data и не мусорить в репозитории.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-check-'));
const server = spawn(process.execPath, [path.join(root, 'server', 'src', 'index.js')], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', () => {});
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

let browser = null;
let exitCode = 0;
const errors = [];
try {
  const ok = await waitHealth();
  if (!ok) throw new Error('Сервер не поднялся');
  const exe = findChrome();
  if (!exe) throw new Error('Не найден Chrome/Edge (задайте CHROME_PATH)');
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  globalThis.__gaPage = page;
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  // Проверяем именно оффлайн-режим (мод работает без сервера): полностью блокируем Socket.IO
  // (HTTP и WebSocket). В оригинальной игре реконнект сокета во время оффлайн-матча сбрасывает
  // экран в лобби (applyHelloResponse не различает offline/online) — к моду это не относится.
  await page.route('**/socket.io/**', (route) => route.abort());
  try {
    await page.routeWebSocket(/socket\.io/, (ws) => ws.close());
  } catch {
    /* старая версия playwright без routeWebSocket */
  }
  // Обычный URL без ?e2e=1 — проверяем, что мод работает и без отладочного window.__amperia.
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 30000 });
  const quickBtn = page.getByRole('button', { name: /Быстрая игра с ботами/i }).first();
  await quickBtn.waitFor({ state: 'visible', timeout: 20000 });
  await sleep(400);
  await quickBtn.click({ noWaitAfter: true, timeout: 15000 });
  const tWait = Date.now();
  let attached = false;
  // В headless-режиме со SwiftShader первый кадр может собираться долго, поэтому ждём до 60 с.
  while (Date.now() - tWait < 60000) {
    await sleep(400);
    attached = await page.evaluate(() => {
      try {
        const md = window.__amperiaMods && window.__amperiaMods['green-archipelago'];
        return Boolean(md && md.attached);
      } catch {
        return false;
      }
    });
    if (attached) break;
  }
  if (process.env.GA_DEBUG) console.log('ATTACH:', attached, 'after', Date.now() - tWait, 'ms');
  if (!attached) throw new Error('Мод не привязался к сцене за 60 с');
  await sleep(6000);

  const state1 = await page.evaluate(() => window.__amperiaMods['green-archipelago'].state);
  const cam1 = await page.evaluate(() => {
    const c = window.__amperiaMods['green-archipelago'].scene.cam;
    return { target: c.target.toArray().map((v) => +v.toFixed(2)), dist: +c.distance.toFixed(1), desired: +c.desiredDistance.toFixed(1) };
  });
  console.log('STATE after start:', JSON.stringify(state1, null, 1));
  console.log('CAM after start:', JSON.stringify(cam1));
  // Ждём, пока камера доедет до цели (в headless SwiftShader кадры редкие).
  const waitSettle = async (timeoutMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const settled = await page.evaluate(() => {
        const c = window.__amperiaMods['green-archipelago'].scene.cam;
        return (
          Math.abs(c.target.x - c.desiredTarget.x) < 0.02 &&
          Math.abs(c.target.z - c.desiredTarget.z) < 0.02 &&
          Math.abs(c.distance - c.desiredDistance) < 0.05
        );
      });
      if (settled) return true;
      await sleep(200);
    }
    return false;
  };
  const sampleJitter = () =>
    page.evaluate(async () => {
      const c = window.__amperiaMods['green-archipelago'].scene.cam;
      const xs = [];
      const zs = [];
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        xs.push(c.target.x);
        zs.push(c.target.z);
      }
      const span = (a) => Math.max(...a) - Math.min(...a);
      return { spanX: +span(xs).toFixed(4), spanZ: +span(zs).toFixed(4), x: +c.target.x.toFixed(2), z: +c.target.z.toFixed(2) };
    });

  // Камера должна стоять на нашем поле (target ≈ 0) и не трястись.
  await waitSettle();
  const jitter = await sampleJitter();
  console.log('CAM jitter on main:', JSON.stringify(jitter));
  if (jitter.spanX > 0.05 || jitter.spanZ > 0.05 || Math.abs(jitter.x) > 1 || Math.abs(jitter.z) > 1) {
    console.log('ОШИБКА: камера не на нашем поле или трясётся');
    exitCode = 1;
  }
  await page.screenshot({ path: path.join(shotsDir, '01-overview.png') });

  // Клик по чипу первого соседа.
  const chip = page.locator('.ga-chip:not(.ga-chip--all):not(.ga-chip--main)').first();
  if (await chip.count()) {
    await chip.click();
    await waitSettle();
    const cam2 = await page.evaluate(() => {
      const c = window.__amperiaMods['green-archipelago'].scene.cam;
      return { target: c.target.toArray().map((v) => +v.toFixed(2)), dist: +c.distance.toFixed(1) };
    });
    console.log('CAM after neighbor chip:', JSON.stringify(cam2));
    const jitter2 = await sampleJitter();
    console.log('CAM jitter on neighbor:', JSON.stringify(jitter2));
    if (jitter2.spanX > 0.05 || jitter2.spanZ > 0.05) {
      console.log('ОШИБКА: камера трясётся на участке соседа');
      exitCode = 1;
    }
    await page.screenshot({ path: path.join(shotsDir, '02-neighbor.png') });

    const all = page.locator('.ga-chip--all');
    await all.click();
    await sleep(1800);
    await page.screenshot({ path: path.join(shotsDir, '03-overview-again.png') });
  } else {
    console.log('Чипы соседей не найдены!');
    exitCode = 1;
  }

  // Зум колесом: проверим, что дистанция может уйти дальше 60.
  await page.mouse.move(720, 480);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 120);
    await sleep(60);
  }
  await sleep(900);
  const cam3 = await page.evaluate(() => window.__amperiaMods['green-archipelago'].scene.cam.desiredDistance);
  console.log('CAM desiredDistance after wheel-out:', cam3.toFixed(2));
  await page.screenshot({ path: path.join(shotsDir, '04-zoomed-out.png') });

  // «Failed to load resource» — это намеренно заблокированный socket.io, а не ошибка мода.
  const realErrors = errors.filter((e) => !/Failed to load resource/i.test(e));
  console.log('CONSOLE ERRORS:', realErrors.length ? realErrors.slice(0, 10) : 'нет');
  if (realErrors.length) exitCode = 1;
  await ctx.close();
} catch (err) {
  console.error('CHECK FAILED:', err && err.stack ? err.stack : err);
  if (errors.length) console.error('CONSOLE ERRORS:', errors.slice(0, 12));
  try {
    if (globalThis.__gaPage) await globalThis.__gaPage.screenshot({ path: path.join(shotsDir, '_fail.png') });
  } catch {
    /* ignore */
  }
  exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
process.exit(exitCode);
