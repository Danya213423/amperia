#!/usr/bin/env node
/**
 * AI-WAR — визуальная проверка мода в headless Chrome/Edge.
 * Поднимает локальный сервер на 3148 с временной папкой данных, открывает оффлайн-матч,
 * вызывает демо-снапшот (все 4 стадии ИИ-серверов, ПВО, дрон, ракета) и делает скриншоты.
 *
 *   node mods/ai-war/tools/check.mjs
 *   node mods/ai-war/tools/check.mjs --shots <папка>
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

const PORT = 3148;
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

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-check-'));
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
  if (!ok) throw new Error('сервер не поднялся');
  const exe = findChrome();
  if (!exe) throw new Error('не найден Chrome/Edge (задайте CHROME_PATH)');
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // В оффлайн-проверке мы намеренно рвём socket.io — браузер пишет ERR_FAILED.
    if (/ERR_FAILED|Failed to load resource/i.test(text)) return;
    errors.push(text);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.route('**/socket.io/**', (route) => route.abort());
  try {
    await page.routeWebSocket(/socket\.io/, (ws) => ws.close());
  } catch {
    /* ignore */
  }
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 30000 });
  const quickBtn = page.getByRole('button', { name: /Быстрая игра с ботами/i }).first();
  await quickBtn.waitFor({ state: 'visible', timeout: 20000 });
  await sleep(400);
  await quickBtn.click({ noWaitAfter: true, timeout: 15000 });

  const tWait = Date.now();
  let attached = false;
  while (Date.now() - tWait < 60000) {
    await sleep(400);
    attached = await page.evaluate(() => {
      try {
        const md = window.__amperiaMods && window.__amperiaMods['ai-war'];
        return Boolean(md && md.scene && md.ui);
      } catch {
        return false;
      }
    });
    if (attached) break;
  }
  console.log('ATTACH:', attached, 'after', Date.now() - tWait, 'ms');
  if (!attached) throw new Error('мод не привязался к сцене за 60 с');
  await sleep(2500);

  const hint = await page.evaluate(() => document.querySelector('.aiw-hint')?.textContent || '');
  console.log('HINT:', hint);
  if (!/Плазменной эре/i.test(hint)) {
    console.log('ОШИБКА: нет подсказки про Плазменную эру');
    exitCode = 1;
  }

  // Демо-снапшот: все модели.
  const demo = await page.evaluate(() => {
    const md = window.__amperiaMods['ai-war'];
    md.preview();
    const w = md.world;
    return {
      servers: w.servers.size,
      aa: w.aa.size,
      drones: w.drones.size,
      missiles: w.missiles.size,
      panelVisible: getComputedStyle(document.querySelector('.aiw-root')).display !== 'none',
      bodyVisible: getComputedStyle(document.querySelector('.aiw-content')).display !== 'none',
      title: document.querySelector('.aiw-title')?.textContent,
    };
  });
  console.log('DEMO:', JSON.stringify(demo));
  const posDbg = await page.evaluate(() => {
    const w = window.__amperiaMods['ai-war'].world;
    const out = {};
    for (const [k, v] of w.servers) out[k] = v.mesh.position.toArray().map((n) => +n.toFixed(2));
    const first = w.servers.get('preview:ai1')?.mesh;
    return {
      parent: Boolean(w.group.parent),
      visible: w.group.visible,
      inWorld: w.group.parent === window.__amperiaMods['ai-war'].scene.world,
      serversGroupInGroup: w.group.children.includes(w.serversGroup),
      firstVisible: first?.visible,
      firstChildren: first?.children?.length,
      firstWorld: first?.getWorldPosition?.(new (first.position.constructor)())?.toArray?.().map((n) => +n.toFixed(2)),
      servers: out,
    };
  });
  console.log('POS:', JSON.stringify(posDbg));
  if (demo.servers !== 5 || demo.aa !== 3 || demo.drones !== 1 || demo.missiles !== 1 || !demo.panelVisible || !demo.bodyVisible) {
    console.log('ОШИБКА: не все модели/панель отрисованы');
    exitCode = 1;
  }
  await sleep(1200);
  await page.screenshot({ path: path.join(shotsDir, '01-ai-war-panel.png') });

  // Приближаем камеру к территории ИИ для крупного кадра моделей.
  await page.evaluate(() => {
    const md = window.__amperiaMods['ai-war'];
    const c = md.scene.cam;
    if (c) {
      c.desiredTarget?.set?.(9.5, 0, 6.5);
      c.target?.set?.(9.5, 0, 6.5);
      c.desiredDistance = 15;
      c.distance = 15;
      c._apply?.();
    }
    const style = document.createElement('style');
    style.id = 'aiw-check-hide-ui';
    style.textContent = '.game-hud,.aiw-root,.ga-dock{display:none!important}';
    document.head.append(style);
  });
  await sleep(2600);
  const camDbg = await page.evaluate(() => {
    const c = window.__amperiaMods['ai-war'].scene.cam;
    return { target: c.target.toArray().map((v) => +v.toFixed(2)), desired: c.desiredTarget.toArray().map((v) => +v.toFixed(2)), dist: +c.distance.toFixed(1) };
  });
  console.log('CAM:', JSON.stringify(camDbg));
  await page.screenshot({ path: path.join(shotsDir, '02-ai-war-models.png') });

  console.log('CONSOLE ERRORS:', errors.length ? errors.join(' | ') : 'нет');
  if (errors.length) exitCode = 1;
} catch (err) {
  console.error('CHECK FAILED:', err.message);
  exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  try {
    server.kill();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
process.exit(exitCode);
