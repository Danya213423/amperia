/**
 * GREEN ARCHIPELAGO — процедурная «зелёная» текстура поля.
 *
 * Полностью заменяет старую тёмную CanvasTexture верхней поверхности острова:
 *  - сочный газон из клеток-«подушек» с шахматным подстригом (как на поле для гольфа);
 *  - травинки, клевер, мелкие цветы по кромке;
 *  - каменные площади под городами;
 *  - тёмное русло реки с галькой и песчано-пенистыми берегами.
 *
 * Никаких внешних ассетов: всё рисуется на canvas 2D.
 */
import * as THREE from 'three';
import { COLS, ROWS, WATER_TILES } from '@shared/map.js';
import { CITIES } from '@shared/config.js';

/** Детерминированный генератор [0..1). */
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Быстрый целочисленный хэш → [0..1). */
function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}

const WATER_SET = new Set(WATER_TILES.map((t) => `${t.x},${t.y}`));

export function isWaterCell(x, y) {
  return WATER_SET.has(`${x},${y}`);
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

const FLOWER_COLORS = ['#fff7d6', '#ffe27a', '#ffd6e2', '#d4e9ff', '#fff1b8', '#ffc9a8'];

/**
 * Рисует зелёное поле на canvas 2D.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {{ seed?: number, variant?: 'main' | 'neighbor' }} [opts]
 */
export function paintGreenTop(ctx, w, h, { seed = 7, variant = 'main' } = {}) {
  const rng = makeRng(seed * 977 + 13);
  const cw = w / COLS;
  const ch = h / ROWS;
  const cell = Math.min(cw, ch);
  const s = Math.max(1, cell / 100); // масштаб штрихов относительно «эталонной» клетки 100px

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // 1. Тёмная мшистая подложка (швы между клетками-подушками).
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#1c3c23');
  base.addColorStop(0.5, '#17351f');
  base.addColorStop(1, '#122c1b');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // 2. Крупные мягкие пятна: тёплые солнечные поляны и прохладные тени.
  const blotchCols = [
    [128, 190, 84],
    [58, 122, 62],
    [160, 206, 96],
    [36, 88, 54],
    [92, 156, 74],
    [22, 70, 46],
  ];
  for (let i = 0; i < 34; i++) {
    const bx = rng() * w;
    const by = rng() * h;
    const br = (0.14 + rng() * 0.34) * Math.max(w, h);
    const col = blotchCols[Math.floor(rng() * blotchCols.length)];
    const a = 0.05 + rng() * 0.1;
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`);
    g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(bx - br, by - br, br * 2, br * 2);
  }

  // 3. Диагональные «полосы покоса» — мягкий светотеневой рисунок газона.
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.62);
  const diag = Math.hypot(w, h);
  const stripeW = cell * 2.15;
  for (let i = -Math.ceil(diag / stripeW); i < Math.ceil(diag / stripeW); i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(226,255,170,0.036)' : 'rgba(0,26,8,0.045)';
    ctx.fillRect(i * stripeW, -diag, stripeW, diag * 2);
  }
  ctx.restore();

  // 4. Клетки-подушки газона.
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const water = WATER_SET.has(`${x},${y}`);
      const px = x * cw;
      const py = y * ch;
      if (water) {
        // Русло: тёмная тина (сверху всё равно ляжет шейдер воды).
        ctx.fillStyle = '#0d3134';
        ctx.fillRect(px, py, cw + 1, ch + 1);
        continue;
      }
      const edge = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
      const h1 = hash2(x, y, seed);
      const h2 = hash2(x + 17, y + 31, seed + 5);
      const checker = (x + y) & 1 ? 1 : -1;
      const hue = 103 + h1 * 17; // 103..120 — от тёплой травы к свежей зелени
      const sat = 36 + h2 * 11; // 36..47 %
      const light = 31.5 + h1 * 5.2 + checker * 1.9 - (edge ? 1.8 : 0);

      const inset = 0.05 * cell;
      const r = 0.15 * cell;
      const tw = cw - inset * 2;
      const th = ch - inset * 2;

      // Лёгкая объёмная тень под подушкой.
      ctx.fillStyle = 'rgba(4,16,8,0.34)';
      roundRect(ctx, px + inset + 0.016 * cell, py + inset + 0.03 * cell, tw, th, r);
      ctx.fill();

      // Сама подушка с мягким градиентом от светло-зелёного к насыщенному.
      const g = ctx.createLinearGradient(px, py, px + cw, py + ch);
      g.addColorStop(0, `hsl(${hue + 3} ${sat + 3}% ${light + 4.6}%)`);
      g.addColorStop(0.55, `hsl(${hue} ${sat}% ${light}%)`);
      g.addColorStop(1, `hsl(${hue - 4} ${sat - 2}% ${light - 3.2}%)`);
      ctx.fillStyle = g;
      roundRect(ctx, px + inset, py + inset, tw, th, r);
      ctx.fill();

      // Скос подушки: светлая кромка сверху-слева, тень снизу-справа.
      ctx.lineWidth = Math.max(1, 1.6 * s);
      ctx.strokeStyle = 'rgba(214,255,160,0.17)';
      roundRect(ctx, px + inset + 2 * s, py + inset + 2 * s, tw - 4 * s, th - 4 * s, r * 0.86);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(6,28,12,0.20)';
      roundRect(ctx, px + inset + 3.5 * s, py + inset + 4 * s, tw - 6 * s, th - 6 * s, r * 0.8);
      ctx.stroke();

      // Травинки: короткие штрихи в двух тонах.
      const blades = 5 + Math.floor(h2 * 4);
      ctx.lineCap = 'round';
      for (let k = 0; k < blades; k++) {
        const bxp = px + inset + (0.1 + rng() * 0.8) * tw;
        const byp = py + inset + (0.12 + rng() * 0.78) * th;
        const len = (0.03 + rng() * 0.045) * cell;
        const lean = (rng() - 0.5) * 0.5;
        ctx.strokeStyle = k % 2 === 0 ? 'rgba(14,46,20,0.30)' : 'rgba(200,240,132,0.20)';
        ctx.lineWidth = Math.max(1, (1.2 + rng() * 0.9) * s);
        ctx.beginPath();
        ctx.moveTo(bxp, byp);
        ctx.quadraticCurveTo(bxp + len * lean * 0.6, byp - len * 0.55, bxp + len * lean, byp - len);
        ctx.stroke();
      }

      // Клевер/мелкие цветы: в основном по кромке поля, редко в центре.
      const flowerChance = edge ? 0.26 : 0.025;
      if (rng() < flowerChance) {
        const count = 2 + Math.floor(rng() * 4);
        const col = FLOWER_COLORS[Math.floor(rng() * FLOWER_COLORS.length)];
        const fx = px + inset + (0.16 + rng() * 0.68) * tw;
        const fy = py + inset + (0.16 + rng() * 0.68) * th;
        for (let k = 0; k < count; k++) {
          const rDot = (0.012 + rng() * 0.016) * cell;
          const dx = (rng() - 0.5) * 0.24 * cell;
          const dy = (rng() - 0.5) * 0.2 * cell;
          ctx.fillStyle = 'rgba(10,34,14,0.35)';
          ctx.beginPath();
          ctx.arc(fx + dx + rDot * 0.5, fy + dy + rDot * 0.7, rDot * 1.05, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(fx + dx, fy + dy, rDot, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // 5. Плиты-площади под городами.
  for (const city of CITIES) {
    const cx = (city.x + 0.5) * cw;
    const cy = (city.y + 0.5) * ch;
    const R = 0.465 * cell;
    // тень по краю
    ctx.strokeStyle = 'rgba(4,18,10,0.35)';
    ctx.lineWidth = 0.06 * cell;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 0.025 * cell, 0, Math.PI * 2);
    ctx.stroke();
    const pg = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
    pg.addColorStop(0, '#e3d7b4');
    pg.addColorStop(0.65, '#c9b98f');
    pg.addColorStop(1, '#a89874');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    // кольца брусчатки
    ctx.strokeStyle = 'rgba(72,58,36,0.42)';
    ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.985, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,250,228,0.30)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(72,58,36,0.28)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.58, 0, Math.PI * 2);
    ctx.stroke();
    // радиальные швы
    ctx.strokeStyle = 'rgba(72,58,36,0.26)';
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + 0.13;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.8, cy + Math.sin(a) * R * 0.8);
      ctx.lineTo(cx + Math.cos(a) * R * 0.985, cy + Math.sin(a) * R * 0.985);
      ctx.stroke();
    }
  }

  // 6. Русло реки: галька и тёмные камни.
  for (const t of WATER_TILES) {
    const px = t.x * cw;
    const py = t.y * ch;
    for (let k = 0; k < 5; k++) {
      const sx = px + (0.12 + rng() * 0.76) * cw;
      const sy = py + (0.12 + rng() * 0.76) * ch;
      const rx = (0.05 + rng() * 0.11) * cell;
      const ry = rx * (0.55 + rng() * 0.4);
      const tone = ['#275f66', '#39787b', '#1c4c54', '#4a8c88'][Math.floor(rng() * 4)];
      ctx.fillStyle = tone;
      ctx.globalAlpha = 0.5 + rng() * 0.3;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // 7. Берега: песчаная кромка + пенная линия на стыке суши и воды.
  const bank = 0.15 * cell;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (WATER_SET.has(`${x},${y}`)) continue;
      const px = x * cw;
      const py = y * ch;
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        if (!WATER_SET.has(`${x + dx},${y + dy}`)) continue;
        ctx.save();
        if (dx === 1) {
          const g = ctx.createLinearGradient(px + cw, 0, px + cw - bank, 0);
          g.addColorStop(0, 'rgba(222,205,150,0.92)');
          g.addColorStop(1, 'rgba(200,186,128,0)');
          ctx.fillStyle = g;
          ctx.fillRect(px + cw - bank, py, bank, ch);
          ctx.fillStyle = 'rgba(236,255,246,0.55)';
          ctx.fillRect(px + cw - 3 * s, py, 3 * s, ch);
        } else if (dx === -1) {
          const g = ctx.createLinearGradient(px, 0, px + bank, 0);
          g.addColorStop(0, 'rgba(222,205,150,0.92)');
          g.addColorStop(1, 'rgba(200,186,128,0)');
          ctx.fillStyle = g;
          ctx.fillRect(px, py, bank, ch);
          ctx.fillStyle = 'rgba(236,255,246,0.55)';
          ctx.fillRect(px, py, 3 * s, ch);
        } else if (dy === 1) {
          const g = ctx.createLinearGradient(0, py + ch, 0, py + ch - bank);
          g.addColorStop(0, 'rgba(222,205,150,0.92)');
          g.addColorStop(1, 'rgba(200,186,128,0)');
          ctx.fillStyle = g;
          ctx.fillRect(px, py + ch - bank, cw, bank);
          ctx.fillStyle = 'rgba(236,255,246,0.55)';
          ctx.fillRect(px, py + ch - 3 * s, cw, 3 * s);
        } else {
          const g = ctx.createLinearGradient(0, py, 0, py + bank);
          g.addColorStop(0, 'rgba(222,205,150,0.92)');
          g.addColorStop(1, 'rgba(200,186,128,0)');
          ctx.fillStyle = g;
          ctx.fillRect(px, py, cw, bank);
          ctx.fillStyle = 'rgba(236,255,246,0.55)';
          ctx.fillRect(px, py, cw, 3 * s);
        }
        ctx.restore();
      }
    }
  }

  // 8. Микрозерно травы: редкие светлые и тёмные крапинки по всему полю.
  const specks = Math.floor((w * h) / 2400);
  for (let i = 0; i < specks; i++) {
    const x = rng() * w;
    const y = rng() * h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(232,255,178,0.075)' : 'rgba(4,24,10,0.11)';
    ctx.fillRect(x, y, 1.6 * s + rng() * 1.4 * s, 1.6 * s + rng() * 1.4 * s);
  }

  // 9. Внутренняя кромка: мягкое затемнение к бортику острова.
  const E = 0.42 * cell;
  let eg = ctx.createLinearGradient(0, 0, 0, E);
  eg.addColorStop(0, 'rgba(5,20,11,0.36)');
  eg.addColorStop(1, 'rgba(5,20,11,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, w, E);
  eg = ctx.createLinearGradient(0, h, 0, h - E);
  eg.addColorStop(0, 'rgba(5,20,11,0.42)');
  eg.addColorStop(1, 'rgba(5,20,11,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, h - E, w, E);
  eg = ctx.createLinearGradient(0, 0, E, 0);
  eg.addColorStop(0, 'rgba(5,20,11,0.36)');
  eg.addColorStop(1, 'rgba(5,20,11,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, E, h);
  eg = ctx.createLinearGradient(w, 0, w - E, 0);
  eg.addColorStop(0, 'rgba(5,20,11,0.36)');
  eg.addColorStop(1, 'rgba(5,20,11,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(w - E, 0, E, h);

  // 10. Тонкая солнечная рамка-блик по периметру газона.
  ctx.strokeStyle = variant === 'main' ? 'rgba(226,255,170,0.20)' : 'rgba(226,255,170,0.14)';
  ctx.lineWidth = 3 * s;
  ctx.strokeRect(2 * s, 2 * s, w - 4 * s, h - 4 * s);

  ctx.restore();
}

/**
 * Создаёт CanvasTexture зелёного поля (размер = клетки × tilePx).
 * @param {{ seed?: number, tilePx?: number, variant?: 'main' | 'neighbor' }} [opts]
 */
export function createGreenTopTexture({ seed = 7, tilePx = 100, variant = 'main' } = {}) {
  const w = Math.round(COLS * tilePx);
  const h = Math.round(ROWS * tilePx);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  paintGreenTop(ctx, w, h, { seed, variant });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'ga-terrain-top';
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export default createGreenTopTexture;
