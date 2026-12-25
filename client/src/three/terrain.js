/**
 * terrain.js — окружение сцены «АМПЕРИЯ»: парящий остров-диорама 28×18 на тёмном столе,
 * CanvasTexture поля (клетки, «пятачки» под застройку, площади городов, русло),
 * анимированная река (SDF-маска + шейдер), низкополигональный декор, дальние силуэты
 * (опоры ЛЭП, горы) и свет с лёгким циклом сумерек.
 *
 * Контракт (docs/THREE.md, раздел A):
 *   createTerrain(scene, { quality = 'high' } = {}) -> { group, update(t, dt), setQuality(q), dispose() }
 *
 * Всё создаётся процедурно (без внешних ассетов). Настройка внешнего вида — TERRAIN_LOOK ниже.
 */
import * as THREE from 'three';
import { COLS, ROWS, WATER_TILES, isWaterTile, isCityTile } from '@shared/map.js';
import { CITIES } from '@shared/config.js';
import { BOARD_W, BOARD_D } from './layout.js';
import { SCENE_COLORS, createCanvasTexture, createGlowTexture, seededRandom } from './materials.js';

/**
 * Публичные «ручки» внешнего вида. Меняйте значения и перезагружайте сцену.
 *  light.*  — интенсивности (физические единицы three r155+), цикл сумерек в секундах;
 *  water.*  — скорость течения (клеток/с), пена, блики, прозрачность и палитра.
 */
export const TERRAIN_LOOK = {
  light: {
    hemisphere: 0.74, // небо/земля — общий заполняющий свет
    ambient: 0.32, // ровная подсветка тёмных участков
    sun: 3.05, // тёплый ключевой directional (тени)
    fill: 0.5, // холодный контр-свет без теней
    lamp: 30, // янтарная «лампа» у юго-восточного края стола (кд)
    cycleSeconds: 64, // период плавного цикла день ↔ сумерки
  },
  water: {
    speed: 0.62, // скорость течения (клеток в секунду)
    foam: 0.9, // яркость/количество пены у берегов (0..1.2)
    sparkle: 1.0, // сила бликов и каустики
    opacity: 0.95, // плотность воды (1 — непрозрачная)
    deep: '#052f42', // глубина русла
    shallow: '#128aa3', // отмели и светлые струи
    foamColor: '#c9f1f2', // пена
    glow: '#6fe0ea', // блики/каустика
    warm: '#ffab55', // тёплый отсвет сумерек на воде
  },
};

// ───────────────────────────── Геометрия острова ─────────────────────────────

const FIELD_HX = BOARD_W / 2; // 14
const FIELD_HZ = BOARD_D / 2; // 9
const CORNER_R = 0.42; // радиус скругления углов поля
const WATER_Y = 0.028;
const TABLE_Y = -2.55;
const TABLE_SIZE = 64;
const TILE_PX = 100; // пикселей на клетку в CanvasTexture поля

const SDF_RANGE = 2.6; // диапазон знакового расстояния в маске воды (клетки)

// ───────────────────────────── Мелкие утилиты ─────────────────────────────

function hexRgb(hex) {
  const v = typeof hex === 'number' ? hex : parseInt(String(hex).replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
function rgba(hex, a) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
function pick(rng, arr) {
  return arr[(rng() * arr.length) | 0];
}

/** Матрица из позиции/эйлера/масштаба. */
function mat4(px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
}

/** Контур скруглённого прямоугольника (в плоскости XZ) с фиксированным числом точек. */
function ringPoints(hx, hz, r, cornerSegs, sideSegs) {
  const n = 4 * (cornerSegs + sideSegs);
  const x = new Float32Array(n);
  const z = new Float32Array(n);
  const nx = new Float32Array(n);
  const nz = new Float32Array(n);
  let i = 0;
  const rr = Math.max(0.0001, Math.min(r, hx, hz));
  const corners = [
    [hx - rr, -(hz - rr), -Math.PI / 2, 0],
    [hx - rr, hz - rr, 0, Math.PI / 2],
    [-(hx - rr), hz - rr, Math.PI / 2, Math.PI],
    [-(hx - rr), -(hz - rr), Math.PI, Math.PI * 1.5],
  ];
  for (let c = 0; c < 4; c++) {
    const [cx, cz, a0, a1] = corners[c];
    for (let k = 0; k < cornerSegs; k++) {
      const a = a0 + ((a1 - a0) * k) / cornerSegs;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      x[i] = cx + rr * ca;
      z[i] = cz + rr * sa;
      nx[i] = ca;
      nz[i] = sa;
      i++;
    }
    const na = corners[(c + 1) % 4];
    const sx0 = cx + rr * Math.cos(a1);
    const sz0 = cz + rr * Math.sin(a1);
    const ex0 = na[0] + rr * Math.cos(na[2]);
    const ez0 = na[1] + rr * Math.sin(na[2]);
    const ddx = ex0 - sx0;
    const ddz = ez0 - sz0;
    const dl = Math.hypot(ddx, ddz) || 1;
    const nnx = ddz / dl;
    const nnz = -ddx / dl;
    for (let k = 0; k < sideSegs; k++) {
      const t = k / sideSegs;
      x[i] = sx0 + ddx * t;
      z[i] = sz0 + ddz * t;
      nx[i] = nnx;
      nz[i] = nnz;
      i++;
    }
  }
  return { n, x, z, nx, nz };
}

/** Сэмплер по периметру скруглённого прямоугольника (по длине дуги). */
function roundedSampler(hx, hz, r) {
  const rp = ringPoints(hx, hz, r, 8, 1);
  const n = rp.n;
  const cum = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(rp.x[j] - rp.x[i], rp.z[j] - rp.z[i]);
  }
  const total = cum[n];
  return {
    perimeter: total,
    at(s, out = {}) {
      const d = ((s % total) + total) % total;
      let i = 0;
      while (i < n - 1 && cum[i + 1] < d) i++;
      const j = (i + 1) % n;
      const seg = cum[i + 1] - cum[i] || 1e-6;
      const t = (d - cum[i]) / seg;
      out.x = rp.x[i] + (rp.x[j] - rp.x[i]) * t;
      out.z = rp.z[i] + (rp.z[j] - rp.z[i]) * t;
      let nx = rp.nx[i] + (rp.nx[j] - rp.nx[i]) * t;
      let nz = rp.nz[i] + (rp.nz[j] - rp.nz[i]) * t;
      const l = Math.hypot(nx, nz) || 1;
      out.nx = nx / l;
      out.nz = nz / l;
      return out;
    },
  };
}

/**
 * Гладкий лофт набора скруглённых колец (сверху вниз) с вершинными цветами.
 * rings: [{ hx, hz, r, y, color }]
 */
function smoothLoft(rings, cs, ss, { rng, colorJitter = 0.07 }) {
  const n = 4 * (cs + ss);
  const pos = [];
  const col = [];
  const idx = [];
  for (const rd of rings) {
    const rp = ringPoints(rd.hx, rd.hz, rd.r, cs, ss);
    const base = new THREE.Color(rd.color);
    for (let k = 0; k < n; k++) {
      pos.push(rp.x[k], rd.y, rp.z[k]);
      const j = 1 + (rng() - 0.5) * 2 * colorJitter;
      col.push(base.r * j, base.g * j, base.b * j);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const a = i * n;
    const b = (i + 1) * n;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      idx.push(a + k, a + k2, b + k, a + k2, b + k2, b + k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Гранёный (low-poly) лофт скальной части с «шумом» по нормали и цветом на грань.
 * rings: [{ hx, hz, r, y, color, jitter, yJitter }]
 */
function facetedLoft(rings, cs, ss, { rng, colorJitter = 0.16, capColor = null, capDrop = 0.03 }) {
  const n = 4 * (cs + ss);
  const pts = rings.map((rd) => {
    const rp = ringPoints(rd.hx, rd.hz, rd.r, cs, ss);
    const base = new THREE.Color(rd.color);
    const out = {
      x: new Float32Array(n),
      y: new Float32Array(n),
      z: new Float32Array(n),
      col: base,
    };
    for (let k = 0; k < n; k++) {
      const jr = (rng() - 0.5) * 2 * (rd.jitter || 0);
      const jy = (rng() - 0.5) * 2 * (rd.yJitter || 0);
      out.x[k] = rp.x[k] + rp.nx[k] * jr;
      out.z[k] = rp.z[k] + rp.nz[k] * jr;
      out.y[k] = rd.y + jy;
    }
    return out;
  });
  const pos = [];
  const col = [];
  const pushTri = (p0, p1, p2, c0, c1, c2) => {
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    const j = 1 + (rng() - 0.5) * 2 * colorJitter;
    const r = ((c0.r + c1.r + c2.r) / 3) * j;
    const g = ((c0.g + c1.g + c2.g) / 3) * j;
    const b = ((c0.b + c1.b + c2.b) / 3) * j;
    for (let q = 0; q < 3; q++) col.push(r, g, b);
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const T = pts[i];
    const B = pts[i + 1];
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const A = [T.x[k], T.y[k], T.z[k]];
      const Bp = [T.x[k2], T.y[k2], T.z[k2]];
      const C = [B.x[k], B.y[k], B.z[k]];
      const D = [B.x[k2], B.y[k2], B.z[k2]];
      pushTri(A, Bp, C, T.col, T.col, B.col);
      pushTri(Bp, D, C, T.col, B.col, B.col);
    }
  }
  // нижняя крышка (тёмная, плоская) — чтобы остров был замкнут снизу
  const last = pts[pts.length - 1];
  let cy = 0;
  for (let k = 0; k < n; k++) cy += last.y[k];
  cy = cy / n - capDrop;
  const cc = new THREE.Color(capColor || rings[rings.length - 1].color);
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    pushTri([0, cy, 0], [last.x[k], last.y[k], last.z[k]], [last.x[k2], last.y[k2], last.z[k2]], cc, cc, cc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Верхняя крышка поля (скруглённый прямоугольник) с UV под CanvasTexture. */
function roundedCap(hx, hz, r, cs, ss, y) {
  const rp = ringPoints(hx, hz, r, cs, ss);
  const n = rp.n;
  const pos = [0, y, 0];
  const nor = [0, 1, 0];
  const uvs = [(0 + FIELD_HX) / BOARD_W, 1 - (0 + FIELD_HZ) / BOARD_D];
  for (let k = 0; k < n; k++) {
    pos.push(rp.x[k], y, rp.z[k]);
    nor.push(0, 1, 0);
    // canvas: x → вправо (мир +X), верх canvas = север (мир −Z), flipY=true
    uvs.push((rp.x[k] + FIELD_HX) / BOARD_W, 1 - (rp.z[k] + FIELD_HZ) / BOARD_D);
  }
  const idx = [];
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    idx.push(0, 1 + k2, 1 + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── Русло реки (граница) ─────────────────────────────

/**
 * Обходит объединение водных клеток: замкнутые контуры (в координатах сетки)
 * и ориентированные рёбра границы (вода — справа по ходу, суша — слева).
 */
function traceWater() {
  const edgeMap = new Map();
  const addEdge = (x0, y0, x1, y1) => {
    const boardEdge =
      (x0 === 0 && x1 === 0) || (x0 === COLS && x1 === COLS) || (y0 === 0 && y1 === 0) || (y0 === ROWS && y1 === ROWS);
    edgeMap.set(`${x0},${y0}`, { x0, y0, x1, y1, boardEdge });
  };
  for (const t of WATER_TILES) {
    const { x, y } = t;
    if (!isWaterTile(x, y - 1)) addEdge(x, y, x + 1, y); // верхняя сторона → на восток
    if (!isWaterTile(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // правая → на юг
    if (!isWaterTile(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1); // нижняя → на запад
    if (!isWaterTile(x - 1, y)) addEdge(x, y + 1, x, y); // левая → на север
  }
  const used = new Set();
  const loops = [];
  const edges = [];
  for (const key of edgeMap.keys()) {
    if (used.has(key)) continue;
    const loop = [];
    let cur = edgeMap.get(key);
    let guard = 0;
    while (cur && !used.has(`${cur.x0},${cur.y0}`) && guard++ < 4000) {
      used.add(`${cur.x0},${cur.y0}`);
      loop.push([cur.x0, cur.y0]);
      edges.push(cur);
      cur = edgeMap.get(`${cur.x1},${cur.y1}`);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return { loops, edges };
}

// ───────────────────────────── CanvasTexture поля ─────────────────────────────

function rrPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/**
 * Рисует верхнюю карту острова 2800×1800 (100 px на клетку):
 * трава/грунт с вариациями, тонкая сетка, «пятачки» под застройку,
 * площади городов, русло с влажными берегами, галькой и камышом.
 */
function drawTopSurface(ctx, W, H) {
  const PX = W / COLS;
  const PY = H / ROWS;
  const rng = seededRandom(0x51a7e1);
  const { loops, edges } = traceWater();

  // 1) База: тёмный сине-зелёный градиент
  const base = ctx.createLinearGradient(0, 0, W, H);
  base.addColorStop(0, '#223f3a');
  base.addColorStop(0.5, '#294942');
  base.addColorStop(1, '#1c3532');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // Крупные мягкие тональные пятна (тёплый мох / прохладная бирюза / тени)
  const washes = [
    [0.22, 0.16, 0.62, 'rgba(146,164,98,0.11)'],
    [0.78, 0.66, 0.58, 'rgba(48,132,146,0.09)'],
    [0.88, 0.12, 0.46, 'rgba(6,18,18,0.24)'],
    [0.12, 0.88, 0.5, 'rgba(6,18,18,0.24)'],
    [0.55, 0.38, 0.42, 'rgba(96,142,110,0.09)'],
  ];
  for (const [fx, fy, fr, col] of washes) {
    const cx = fx * W;
    const cy = fy * H;
    const rad = fr * W;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, col);
    g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // 2) Органические пятна мха, влажной земли и травы
  const patches = [
    ['#3f6450', 0.13],
    ['#102422', 0.18],
    ['#33584c', 0.12],
    ['#4d6a42', 0.09],
    ['#0d1f1f', 0.16],
    ['#2c5452', 0.11],
    ['#5b7550', 0.065],
    ['#6b6a42', 0.045],
  ];
  for (let i = 0; i < 560; i++) {
    const big = i < 44;
    const cx = rng() * W;
    const cy = rng() * H;
    const rad = big ? 240 + rng() * 460 : 24 + rng() * 115;
    const [hx, a] = patches[(rng() * patches.length) | 0];
    const alpha = a * (0.55 + rng() * 0.65);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, rgba(hx, alpha));
    g.addColorStop(0.55, rgba(hx, alpha * 0.55));
    g.addColorStop(1, rgba(hx, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // 3) Едва заметные «горизонтали» рельефа
  ctx.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const cx = rng() * W;
    const cy = rng() * H;
    const r0 = 50 + rng() * 120;
    const n = 10 + ((rng() * 6) | 0);
    const ph1 = rng() * 6.28;
    const ph2 = rng() * 6.28;
    const stretch = 0.65 + rng() * 0.8;
    const rot = rng() * Math.PI;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(stretch, 1);
    ctx.beginPath();
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r0 * (1 + 0.13 * Math.sin(a * 3 + ph1) + 0.08 * Math.sin(a * 5 + ph2));
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = i % 2 ? 'rgba(168,205,190,0.055)' : 'rgba(6,16,18,0.09)';
    ctx.stroke();
    ctx.restore();
  }

  // 4) Мелкая фактура: крапинки и травинки
  for (let i = 0; i < 12000; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const light = rng() < 0.5;
    if (rng() < 0.62) {
      const s = 1.2 + rng() * 2.2;
      ctx.fillStyle = light ? `rgba(170,205,190,${0.03 + rng() * 0.07})` : `rgba(4,12,14,${0.05 + rng() * 0.1})`;
      ctx.fillRect(x, y, s, s);
    } else {
      const len = 4 + rng() * 7;
      const ang = -Math.PI / 2 + (rng() - 0.5) * 1.6;
      ctx.strokeStyle = light ? `rgba(140,180,155,${0.05 + rng() * 0.08})` : `rgba(6,16,18,${0.06 + rng() * 0.1})`;
      ctx.lineWidth = 1 + rng() * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
  }

  // 5) Тонкая сетка клеток (тёмная линия + светлая фаска)
  for (let i = 1; i < COLS; i++) {
    const x = i * PX;
    ctx.strokeStyle = 'rgba(4,12,12,0.3)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(205,232,214,0.05)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + 2.3, 0);
    ctx.lineTo(x + 2.3, H);
    ctx.stroke();
  }
  for (let j = 1; j < ROWS; j++) {
    const y = j * PY;
    ctx.strokeStyle = 'rgba(4,12,12,0.3)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(205,232,214,0.05)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, y + 2.3);
    ctx.lineTo(W, y + 2.3);
    ctx.stroke();
  }

  // 6) «Пятачки» под застройку на всех сухопутных клетках, кроме городов.
  // Они намеренно матовые и полупрозрачные: сквозь них просвечивает грунт,
  // поэтому поле читается как диорама, а не как шахматная доска.
  const padHalf = 38.5;
  const padRad = 15;
  const drawPad = (cx, cy) => {
    // лёгкая тень-подложка (почти без смещения)
    rrPath(ctx, cx - padHalf - 3, cy - padHalf - 1, (padHalf + 3) * 2, (padHalf + 3) * 2, padRad + 3);
    ctx.fillStyle = 'rgba(3,9,10,0.16)';
    ctx.fill();
    // тело плиты: полупрозрачный градиент, грунт просвечивает
    const g = ctx.createLinearGradient(cx, cy - padHalf, cx, cy + padHalf);
    g.addColorStop(0, 'rgba(78,104,88,0.55)');
    g.addColorStop(0.55, 'rgba(64,91,79,0.55)');
    g.addColorStop(1, 'rgba(54,80,73,0.57)');
    rrPath(ctx, cx - padHalf, cy - padHalf, padHalf * 2, padHalf * 2, padRad);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(7,17,16,0.42)';
    ctx.stroke();
    // тонкая светлая фаска
    rrPath(ctx, cx - padHalf + 1.5, cy - padHalf + 1.5, (padHalf - 1.5) * 2, (padHalf - 1.5) * 2, padRad - 1.3);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(196,222,200,0.10)';
    ctx.stroke();
    // внутренняя рамка
    rrPath(ctx, cx - padHalf + 8.5, cy - padHalf + 8.5, (padHalf - 8.5) * 2, (padHalf - 8.5) * 2, padRad - 5);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(190,216,196,0.085)';
    ctx.stroke();
    // уголки-«засечки»
    ctx.strokeStyle = 'rgba(196,224,204,0.2)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const i0 = padHalf - 11;
    const arm = 8;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * (i0 - arm), cy + sy * i0);
        ctx.lineTo(cx + sx * i0, cy + sy * i0);
        ctx.lineTo(cx + sx * i0, cy + sy * (i0 - arm));
        ctx.stroke();
      }
    }
    // центральная метка
    ctx.beginPath();
    ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = 'rgba(200,226,208,0.16)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(220,240,226,0.18)';
    ctx.fill();
  };
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (isWaterTile(x, y) || isCityTile(x, y)) continue;
      drawPad((x + 0.5) * PX, (y + 0.5) * PY);
    }
  }

  // 7) Площади городов (акцентные, под модель города)
  const cityByTile = new Map();
  for (const c of CITIES) cityByTile.set(`${c.x},${c.y}`, c);
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const city = cityByTile.get(`${x},${y}`);
      if (!city) continue;
      const accent = city.accent || '#FFC43D';
      const cx = (x + 0.5) * PX;
      const cy = (y + 0.5) * PY;
      const half = 45;
      const rad = 18;
      // акцентное свечение вокруг
      const halo = ctx.createRadialGradient(cx, cy, 12, cx, cy, 80);
      halo.addColorStop(0, rgba(accent, 0.17));
      halo.addColorStop(0.6, rgba(accent, 0.06));
      halo.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(cx - 80, cy - 80, 160, 160);
      // тень и мостовая
      rrPath(ctx, cx - half - 4, cy - half - 1, (half + 4) * 2, (half + 4) * 2, rad + 3);
      ctx.fillStyle = 'rgba(3,9,11,0.2)';
      ctx.fill();
      const g = ctx.createLinearGradient(cx, cy - half, cx, cy + half);
      g.addColorStop(0, '#243b3f');
      g.addColorStop(0.55, '#1c3034');
      g.addColorStop(1, '#15272b');
      rrPath(ctx, cx - half, cy - half, half * 2, half * 2, rad);
      ctx.fillStyle = g;
      ctx.fill();
      // диагональная штриховка внутри
      ctx.save();
      rrPath(ctx, cx - half, cy - half, half * 2, half * 2, rad);
      ctx.clip();
      ctx.strokeStyle = rgba(accent, 0.075);
      ctx.lineWidth = 1.4;
      for (let d = -110; d <= 110; d += 11) {
        ctx.beginPath();
        ctx.moveTo(cx + d, cy - 60);
        ctx.lineTo(cx + d + 120, cy + 60);
        ctx.stroke();
      }
      ctx.restore();
      // акцентная рамка + пунктирная внутренняя
      rrPath(ctx, cx - half, cy - half, half * 2, half * 2, rad);
      ctx.lineWidth = 3;
      ctx.strokeStyle = rgba(accent, 0.62);
      ctx.stroke();
      rrPath(ctx, cx - half + 7, cy - half + 7, (half - 7) * 2, (half - 7) * 2, rad - 5);
      ctx.save();
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = rgba(accent, 0.3);
      ctx.stroke();
      ctx.restore();
      // кольца и риски
      ctx.beginPath();
      ctx.arc(cx, cy, 31, 0, Math.PI * 2);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = rgba(accent, 0.26);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 21, 0, Math.PI * 2);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = rgba(accent, 0.14);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(accent, 0.32);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 36, cy + Math.sin(a) * 36);
        ctx.lineTo(cx + Math.cos(a) * 40.5, cy + Math.sin(a) * 40.5);
        ctx.stroke();
      }
      // угловые скобы
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = rgba(accent, 0.85);
      const ci = half - 13;
      const arm = 12;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(cx + sx * (ci - arm), cy + sy * ci);
          ctx.lineTo(cx + sx * ci, cy + sy * ci);
          ctx.lineTo(cx + sx * ci, cy + sy * (ci - arm));
          ctx.stroke();
        }
      }
      // центральный ромб
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6);
      ctx.lineTo(cx + 6, cy);
      ctx.lineTo(cx, cy + 6);
      ctx.lineTo(cx - 6, cy);
      ctx.closePath();
      ctx.fillStyle = rgba(accent, 0.2);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = rgba(accent, 0.55);
      ctx.stroke();
    }
  }

  // 8) Река: влажные берега, русло, подводные детали
  const path = new Path2D();
  for (const loop of loops) {
    loop.forEach(([u, v], i) => {
      const px = u * PX;
      const py = v * PY;
      if (i === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    });
    path.closePath();
  }
  // многослойная «влажная» кайма вокруг русла (тёмная земля → мокрая глина → ил)
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const bankPasses = [
    [50, 'rgba(14,25,25,0.15)'],
    [36, 'rgba(10,20,21,0.26)'],
    [24, 'rgba(24,25,22,0.4)'],
    [13, 'rgba(7,12,14,0.58)'],
  ];
  for (const [lw, st] of bankPasses) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = st;
    ctx.stroke(path);
  }
  ctx.restore();
  // тёмное русло
  ctx.fillStyle = '#0a202a';
  ctx.fill(path);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(4,10,13,0.5)';
  ctx.stroke(path);
  ctx.restore();
  // глубина и подводные камни (видны сквозь полупрозрачную воду)
  ctx.save();
  ctx.clip(path);
  for (let i = 0; i < 30; i++) {
    const t = pick(rng, WATER_TILES);
    const cx = (t.x + 0.5) * PX + (rng() - 0.5) * 70;
    const cy = (t.y + 0.5) * PY + (rng() - 0.5) * 70;
    const rad = 40 + rng() * 90;
    const light = rng() < 0.55;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, light ? 'rgba(26,92,108,0.34)' : 'rgba(3,10,15,0.42)');
    g.addColorStop(1, light ? 'rgba(26,92,108,0)' : 'rgba(3,10,15,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < 90; i++) {
    const t = pick(rng, WATER_TILES);
    const px = (t.x + 0.08 + rng() * 0.84) * PX;
    const py = (t.y + 0.08 + rng() * 0.84) * PY;
    const rx = 3 + rng() * 7;
    const ry = rx * (0.5 + rng() * 0.35);
    const rot = rng() * Math.PI;
    ctx.fillStyle = rng() < 0.5 ? 'rgba(7,18,24,0.55)' : 'rgba(34,64,72,0.5)';
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(120,185,195,0.1)';
    ctx.beginPath();
    ctx.ellipse(px - rx * 0.2, py - ry * 0.25, rx * 0.55, ry * 0.45, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 9) Галька, валунчики и камыш на берегах (только со стороны суши, вне границ поля)
  const pebbleCols = ['#55666a', '#46585c', '#647477', '#3a4b4f', '#6f7d7a', '#4d6062', '#2f4145'];
  const bladeCols = ['rgba(88,126,98,0.55)', 'rgba(66,104,92,0.55)', 'rgba(110,136,100,0.45)', 'rgba(50,86,80,0.55)'];
  for (const e of edges) {
    if (e.boardEdge) continue;
    const x0 = e.x0 * PX;
    const y0 = e.y0 * PY;
    const x1 = e.x1 * PX;
    const y1 = e.y1 * PY;
    const dx = x1 - x0;
    const dy = y1 - y0;
    // единичная нормаль наружу (на сушу) в пикселях: для ребра (ox, oz) это (oz, -ox)
    const outX = e.y1 - e.y0;
    const outY = -(e.x1 - e.x0);
    const steps = 8;
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.1 + rng() * 0.8) / steps;
      const bx = x0 + dx * t;
      const by = y0 + dy * t;
      // галька
      if (rng() < 0.62) {
        const r = 2.2 + rng() * 4.4 + (rng() < 0.1 ? 3 : 0);
        const off = 4 + rng() * 20 + r;
        const px = bx + outX * off;
        const py = by + outY * off;
        const rx = r * (0.85 + rng() * 0.5);
        const ry = r * (0.62 + rng() * 0.3);
        const rot = rng() * Math.PI;
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.beginPath();
        ctx.ellipse(px + 1.4, py + 2.2, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(pick(rng, pebbleCols), 0.94);
        ctx.beginPath();
        ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(225,240,236,0.16)';
        ctx.beginPath();
        ctx.ellipse(px - rx * 0.25, py - ry * 0.3, rx * 0.52, ry * 0.42, rot, 0, Math.PI * 2);
        ctx.fill();
      }
      // пучок камыша/осоки
      if (rng() < 0.34) {
        const off = 5 + rng() * 10;
        const bx2 = bx + outX * off;
        const by2 = by + outY * off;
        const blades = 5 + ((rng() * 4) | 0);
        const baseAng = Math.atan2(outY, outX);
        ctx.lineCap = 'round';
        for (let b = 0; b < blades; b++) {
          const a = baseAng + (rng() - 0.5) * 2.1;
          const l = 8 + rng() * 13;
          ctx.strokeStyle = pick(rng, bladeCols);
          ctx.lineWidth = 1.3 + rng() * 0.8;
          ctx.beginPath();
          ctx.moveTo(bx2 + (rng() - 0.5) * 5, by2 + (rng() - 0.5) * 5);
          ctx.lineTo(bx2 + Math.cos(a) * l, by2 + Math.sin(a) * l);
          ctx.stroke();
          if (rng() < 0.11) {
            // «свечка» рогоза
            const tx = bx2 + Math.cos(a) * l;
            const ty = by2 + Math.sin(a) * l;
            ctx.fillStyle = 'rgba(102,74,48,0.72)';
            ctx.beginPath();
            ctx.ellipse(tx, ty, 2.1, 4, a + Math.PI / 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  // 10) Затемнение кромки (стык с бортиком) и лёгкий световой градиент диорамы
  const edge = 54;
  const edgeShade = (x, y, w, h, gx0, gy0, gx1, gy1, c0, c1) => {
    const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  };
  const dark = 'rgba(5,11,13,0)';
  edgeShade(0, 0, W, edge, 0, 0, 0, edge, 'rgba(5,11,13,0.42)', dark);
  edgeShade(0, H - edge, W, edge, 0, H, 0, H - edge, 'rgba(5,11,13,0.42)', dark);
  edgeShade(0, 0, edge, H, 0, 0, edge, 0, 'rgba(5,11,13,0.38)', dark);
  edgeShade(W - edge, 0, edge, H, W, 0, W - edge, 0, 'rgba(5,11,13,0.38)', dark);
  // углы
  for (const [cx, cy] of [
    [0, 0],
    [W, 0],
    [0, H],
    [W, H],
  ]) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 190);
    g.addColorStop(0, 'rgba(4,9,11,0.4)');
    g.addColorStop(1, 'rgba(4,9,11,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 190, cy - 190, 380, 380);
  }
  // тёплый закатный отсвет с юго-запада (солнце) и холодный — с северо-востока
  let g = ctx.createLinearGradient(0, H, W * 0.55, H * 0.35);
  g.addColorStop(0, 'rgba(255,214,160,0.075)');
  g.addColorStop(0.6, 'rgba(255,214,160,0.02)');
  g.addColorStop(1, 'rgba(255,214,160,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  g = ctx.createLinearGradient(W, 0, W * 0.45, H * 0.65);
  g.addColorStop(0, 'rgba(70,150,180,0.06)');
  g.addColorStop(1, 'rgba(70,150,180,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// ───────────────────────────── Текстура стола ─────────────────────────────

function drawTableTexture(ctx, W, H) {
  const c = W / 2;
  const ppu = W / TABLE_SIZE; // пикселей на мировую единицу
  const g0 = ctx.createRadialGradient(c, c, 0, c, c, W * 0.72);
  g0.addColorStop(0, '#0f1b20');
  g0.addColorStop(0.45, '#0a1317');
  g0.addColorStop(1, '#05090c');
  ctx.fillStyle = g0;
  ctx.fillRect(0, 0, W, H);

  const rng = seededRandom(0x7ab1e);
  for (let i = 0; i < 26; i++) {
    const cx = rng() * W;
    const cy = rng() * H;
    const rad = 90 + rng() * 240;
    const light = rng() < 0.5;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, light ? 'rgba(46,92,102,0.07)' : 'rgba(0,0,0,0.2)');
    g.addColorStop(1, light ? 'rgba(46,92,102,0)' : 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Мягкая сетка стола: шаг 2 юнита, «магистрали» каждые 8
  for (let k = -32; k <= 32; k += 2) {
    const p = c + k * ppu;
    const major = k % 8 === 0;
    ctx.strokeStyle = major ? 'rgba(124,170,184,0.16)' : 'rgba(108,150,164,0.062)';
    ctx.lineWidth = major ? 2 : 1.1;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, H);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(W, p);
    ctx.stroke();
  }
  // узлы сетки — маленькие крестики
  ctx.strokeStyle = 'rgba(150,195,205,0.14)';
  ctx.lineWidth = 1.4;
  for (let kx = -32; kx <= 32; kx += 8) {
    for (let kz = -32; kz <= 32; kz += 8) {
      const px = c + kx * ppu;
      const pz = c + kz * ppu;
      ctx.beginPath();
      ctx.moveTo(px - 5, pz);
      ctx.lineTo(px + 5, pz);
      ctx.moveTo(px, pz - 5);
      ctx.lineTo(px, pz + 5);
      ctx.stroke();
    }
  }

  // Янтарные отсветы под островом
  const glow = (fx, fy, fr, rgb, a) => {
    const cx = fx * W;
    const cy = fy * H;
    const rad = fr * W;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(0.55, `rgba(${rgb},${a * 0.45})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  };
  glow(0.5, 0.53, 0.3, '255,160,60', 0.13);
  glow(0.6, 0.58, 0.16, '255,148,50', 0.1);
  glow(0.39, 0.45, 0.15, '255,176,80', 0.075);
  glow(0.33, 0.6, 0.28, '52,140,160', 0.055);

  // Мягкая тень под островом
  ctx.save();
  ctx.translate(c + 0.8 * ppu, c + 0.5 * ppu);
  ctx.scale(1, 0.7);
  const sg = ctx.createRadialGradient(0, 0, 5.25 * ppu, 0, 0, 22 * ppu);
  sg.addColorStop(0, 'rgba(0,0,0,0.72)');
  sg.addColorStop(0.68, 'rgba(0,0,0,0.42)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(0, 0, 22 * ppu, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ───────────────────────────── Вода: SDF-маска и шейдер ─────────────────────────────

/**
 * Запекает знаковое расстояние до водных клеток в R-канал DataTexture (8 текселей/клетку).
 * Текстура с запасом в 1 клетку со всех сторон, чтобы русло у края поля не «закруглялось»
 * и вода доходила до бортика; сильное размытие скругляет ступеньки сетки.
 */
const MASK_PAD = 1; // клеток запаса с каждой стороны
const MASK_PPT = 8; // текселей на клетку
function buildWaterMask() {
  const W = (COLS + MASK_PAD * 2) * MASK_PPT;
  const H = (ROWS + MASK_PAD * 2) * MASK_PPT;
  const raw = new Float32Array(W * H);
  for (let iy = 0; iy < H; iy++) {
    const py = (iy + 0.5) / MASK_PPT - MASK_PAD; // координата в клетках (0..ROWS)
    for (let ix = 0; ix < W; ix++) {
      const px = (ix + 0.5) / MASK_PPT - MASK_PAD;
      let sdf = -1e9;
      for (const t of WATER_TILES) {
        const inside = Math.min(px - t.x, t.x + 1 - px, py - t.y, t.y + 1 - py);
        let s;
        if (inside >= 0) {
          s = inside;
        } else {
          const dx = Math.max(t.x - px, px - (t.x + 1), 0);
          const dz = Math.max(t.y - py, py - (t.y + 1), 0);
          s = -Math.hypot(dx, dz);
        }
        if (s > sdf) sdf = s;
      }
      raw[iy * W + ix] = sdf;
    }
  }
  // сепарабельное гауссово размытие — скругляет ступеньки русла
  const blur = (src, horizontal) => {
    const dst = new Float32Array(W * H);
    const radius = 4;
    const sigma = 1.9;
    const coef = [];
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      coef.push(w);
      sum += w;
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let acc = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = horizontal ? Math.min(W - 1, Math.max(0, x + k)) : x;
          const sy = horizontal ? y : Math.min(H - 1, Math.max(0, y + k));
          acc += src[sy * W + sx] * coef[k + radius];
        }
        dst[y * W + x] = acc / sum;
      }
    }
    return dst;
  };
  const field = blur(blur(raw, true), false);
  const data = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const v = Math.max(0, Math.min(1, field[i] / SDF_RANGE + 0.5));
    data[i] = Math.round(v * 255);
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.name = 'terrain-water-mask';
  tex.needsUpdate = true;
  return tex;
}

const WATER_VERT = /* glsl */ `
  varying vec2 vXZ;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vXZ = wp.xz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uDusk;
  uniform float uQuality;
  uniform float uSpeed;
  uniform float uFoamAmt;
  uniform float uSparkle;
  uniform float uOpacity;
  uniform sampler2D uMask;
  uniform vec2 uFlow;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uFoam;
  uniform vec3 uGlow;
  uniform vec3 uWarm;
  varying vec2 vXZ;
  #include <fog_pars_fragment>

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm3(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      s += a * vnoise(p);
      p = p * 2.07 + vec2(13.7, 7.1);
      a *= 0.5;
    }
    return s / 0.875;
  }
  float fbm4(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(11.3, 5.9);
      a *= 0.5;
    }
    return s / 0.9375;
  }

  void main() {
    // SDF-маска русла (с запасом в 1 клетку) + лёгкое «волнистое» смещение,
    // превращающее ступеньки сетки в живую линию берега
    vec2 wobble = vec2(
      vnoise(vXZ * 2.15 + vec2(3.1, 7.7)),
      vnoise(vXZ * 2.15 + vec2(11.3, 2.9))
    ) - 0.5;
    vec2 maskUv = ((vXZ - vec2(${(-FIELD_HX).toFixed(1)}, ${(-FIELD_HZ).toFixed(1)}))
      + vec2(${MASK_PAD.toFixed(1)}, ${MASK_PAD.toFixed(1)}) + wobble * 0.18)
      / vec2(${(COLS + MASK_PAD * 2).toFixed(1)}, ${(ROWS + MASK_PAD * 2).toFixed(1)});
    float m = texture2D(uMask, maskUv).r;
    float d = (m - 0.5) * ${SDF_RANGE.toFixed(1)};
    float body = smoothstep(-0.012, 0.045, d);
    if (body < 0.004) discard;

    float t = uTime * uSpeed;
    vec2 fl = normalize(uFlow);
    vec2 cr = vec2(-fl.y, fl.x);
    float along = dot(vXZ, fl);
    float across = dot(vXZ, cr);

    // поток, искривляющий струи
    float swirl = fbm3(vec2(across * 1.15 + 2.0, along * 0.65 - t * 0.36)) - 0.5;
    float swirl2 = vnoise(vec2(across * 2.6 - 1.5, along * 1.3 - t * 0.72)) - 0.5;
    vec2 fuv = vec2(across * 1.55 + swirl * 1.35, along * 0.95 - t);
    float n1 = fbm4(fuv);
    float n2 = vnoise(vec2(across * 4.6 + swirl2 * 1.6, along * 2.3 - t * 1.7));
    float n3 = 0.5;
    if (uQuality > 0.5) n3 = vnoise(vec2(across * 10.5 - swirl2 * 2.0, along * 5.2 - t * 2.6));

    // цвет: глубокий тил в центре, светлые струи и отмели у берегов
    float core = smoothstep(0.03, 0.7, d);
    vec3 col = mix(uShallow, uDeep, clamp(core * 1.04, 0.0, 1.0));
    float stream = smoothstep(0.48, 0.85, n1);
    col = mix(col, uShallow * 1.24 + uGlow * 0.07, stream * 0.41 * (1.0 - core * 0.45));

    // каустика и рябь
    float vein = 1.0 - abs(n1 * 2.0 - 1.0) * 2.6;
    vein = pow(clamp(vein, 0.0, 1.0), 3.0);
    float rip = smoothstep(0.62, 0.9, n2) * smoothstep(0.45, 0.8, n1 + 0.12);
    col += uGlow * vein * 0.26 * (0.45 + 0.55 * (1.0 - core)) * uSparkle;
    col += uGlow * rip * 0.2 * uSparkle;

    // искры бликов (только high)
    if (uQuality > 0.5) {
      float sp = vnoise(vec2(across * 30.0 + t * 0.5, along * 13.0 - t * 3.4));
      col += uGlow * smoothstep(0.84, 0.96, sp) * smoothstep(0.5, 0.8, n2) * 0.52 * uSparkle;
      col += uGlow * (1.0 - abs(n3 * 2.0 - 1.0)) * 0.045 * smoothstep(0.05, 0.3, d) * uSparkle;
    }

    // тёплый отсвет сумерек
    col += uWarm * uDusk * (0.05 + 0.08 * smoothstep(0.4, 0.85, n1));

    // пена у берегов: узкая кружевная полоса + тонкий яркий прибой у самой кромки
    float wob = (vnoise(vXZ * 3.4 + vec2(along * 0.4, -t * 0.9)) - 0.5) * 0.1;
    float dd = d + wob;
    float band = smoothstep(0.13, 0.012, dd);
    float streak = fbm3(vec2(across * 7.0 + swirl * 1.4, along * 1.6 - t * 1.5));
    float lace = smoothstep(0.46, 0.78, streak + (0.12 - clamp(dd, 0.0, 0.18)) * 3.0);
    float rim = smoothstep(0.028, 0.0, dd) * 0.62;
    float foam = band * lace * 0.75 + rim;
    if (uQuality > 0.5) {
      float fleck = vnoise(vec2(across * 8.5 + swirl, along * 2.3 - t * 1.3));
      foam += smoothstep(0.9, 0.97, fleck) * smoothstep(0.25, 0.5, d) * 0.32;
    }
    foam = clamp(foam * uFoamAmt, 0.0, 1.0);
    col = mix(col, uFoam, foam * 0.82);

    // холодный блик на скользящих углах
    vec3 V = normalize(cameraPosition - vec3(vXZ.x, ${WATER_Y.toFixed(3)}, vXZ.y));
    float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.5);
    col += uShallow * fres * 0.14;

    float alpha = body * mix(uOpacity, 1.0, smoothstep(0.0, 0.1, d));
    gl_FragColor = vec4(col, alpha);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// ───────────────────────────── Декор: шаблоны и расстановка ─────────────────────────────

/** Аккумулятор неиндексированной геометрии с вершинными цветами (расходует входные геометрии). */
class GeoBuilder {
  constructor(seed = 1) {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.rng = seededRandom(seed);
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._nm = new THREE.Matrix3();
    this._c = new THREE.Color();
  }
  add(geo, matrix, color, { faceVary = 0, varyRng = null } = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    this._nm.getNormalMatrix(matrix);
    const c = color instanceof THREE.Color ? color : this._c.set(color).clone();
    const rng = varyRng || this.rng;
    let k = 1;
    for (let i = 0; i < p.count; i++) {
      if (faceVary > 0 && i % 3 === 0) k = 1 + (rng() - 0.5) * 2 * faceVary;
      const v = this._v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      this.pos.push(v.x, v.y, v.z);
      const nn = this._n.fromBufferAttribute(n, i).applyMatrix3(this._nm).normalize();
      this.nor.push(nn.x, nn.y, nn.z);
      this.col.push(c.r * k, c.g * k, c.b * k);
    }
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Хвойное дерево (ствол + три яруса конусов), высота ≈ 0.71. */
function makeConifer(seed) {
  const b = new GeoBuilder(seed);
  const rng = b.rng;
  b.add(new THREE.CylinderGeometry(0.034, 0.052, 0.2, 5, 1, true), mat4(0, 0.1, 0), '#3a2b21', { faceVary: 0.12, varyRng: rng });
  b.add(new THREE.ConeGeometry(0.2, 0.32, 6, 1, true), mat4(0, 0.3, 0, 0, 0.3, 0), '#1c433d', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.ConeGeometry(0.155, 0.28, 6, 1, true), mat4(0, 0.455, 0, 0, 1.1, 0), '#245148', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.ConeGeometry(0.105, 0.24, 6, 1, true), mat4(0, 0.59, 0, 0, 2.0, 0), '#2e6252', { faceVary: 0.14, varyRng: rng });
  return b.build();
}

/** Лиственное дерево (ствол + три низкополигональных «облака»), высота ≈ 0.61. */
function makeBroadleaf(seed) {
  const b = new GeoBuilder(seed);
  const rng = b.rng;
  b.add(new THREE.CylinderGeometry(0.03, 0.05, 0.24, 5, 1, true), mat4(0, 0.12, 0), '#3d2e23', { faceVary: 0.12, varyRng: rng });
  b.add(new THREE.IcosahedronGeometry(0.17, 0), mat4(0, 0.38, 0, 0.3, 0.5, 0.2, 1, 0.86, 1), '#2b5849', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.IcosahedronGeometry(0.125, 0), mat4(0.08, 0.5, 0.025, 0.9, 1.2, 0.4, 1, 0.9, 1), '#3a6d56', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.IcosahedronGeometry(0.1, 0), mat4(-0.09, 0.45, -0.035, 1.7, 0.3, 1.0, 1, 0.94, 1), '#27524b', { faceVary: 0.16, varyRng: rng });
  return b.build();
}

/** Куст (3 икосаэдра), высота ≈ 0.17. */
function makeBush(seed) {
  const b = new GeoBuilder(seed);
  const rng = b.rng;
  b.add(new THREE.IcosahedronGeometry(0.1, 0), mat4(0, 0.068, 0, 0.2, 0.4, 0.1, 1, 0.76, 1), '#2a5648', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.IcosahedronGeometry(0.072, 0), mat4(0.08, 0.052, 0.03, 0.9, 0.1, 0.3, 1, 0.8, 1), '#38684f', { faceVary: 0.16, varyRng: rng });
  b.add(new THREE.IcosahedronGeometry(0.062, 0), mat4(-0.066, 0.046, 0.034, 0.4, 1.2, 0.7, 1, 0.8, 1), '#224a43', { faceVary: 0.16, varyRng: rng });
  return b.build();
}

/** Пучок камыша (тростник + пара «свечек»), высота ≈ 0.28. */
function makeReeds(seed) {
  const b = new GeoBuilder(seed);
  const rng = seededRandom(seed);
  const greens = ['#466a4e', '#55775a', '#3b5d4a', '#617f58'];
  for (let i = 0; i < 7; i++) {
    const a = rng() * Math.PI * 2;
    const r = rng() * 0.05;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r;
    const h = 0.15 + rng() * 0.13;
    const leanX = (rng() - 0.5) * 0.5;
    const leanZ = (rng() - 0.5) * 0.5;
    b.add(new THREE.ConeGeometry(0.012 + rng() * 0.006, h, 3, 1, true), mat4(bx, h * 0.5, bz, leanX, rng() * 3, leanZ), pick(rng, greens), { faceVary: 0.12, varyRng: rng });
    if (i < 2) {
      const tx = bx + Math.sin(leanZ) * h * 0.82;
      const tz = bz + Math.sin(leanX) * h * 0.82;
      b.add(new THREE.CylinderGeometry(0.016, 0.017, 0.07, 5, 1, false), mat4(tx, h * 0.86, tz, leanX * 0.3, 0, leanZ * 0.3), '#4e3a27', { faceVary: 0.1, varyRng: rng });
    }
  }
  return b.build();
}

/** Декоративная опора ЛЭП (решётчатая, с траверсами и изоляторами) + маячки. */
function buildPylon(builder, beaconBuilder, { x, z, baseY, scale = 1, rot = 0, seed = 1 }) {
  const rng = seededRandom(seed);
  const place = mat4(x, baseY, z, 0, rot, 0, scale);
  const P = (px, py, pz) => new THREE.Vector3(px, py, pz).applyMatrix4(place);
  const cols = ['#1a292e', '#24363c', '#2d4046'];
  const addStrut = (a, b, r0, r1, color) => {
    const A = P(a[0], a[1], a[2]);
    const B = P(b[0], b[1], b[2]);
    const dir = new THREE.Vector3().subVectors(B, A);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(A, B).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
    builder.add(new THREE.CylinderGeometry(Math.max(r1 * scale, 0.004), Math.max(r0 * scale, 0.004), len, 5, 1, true), m, color, { faceVary: 0.14, varyRng: rng });
  };
  const HB = 6.15;
  const w = (y) => 0.62 + (0.16 - 0.62) * (y / HB);
  const signs = [-1, 1];
  for (const sx of signs) {
    for (const sz of signs) {
      addStrut([sx * w(0), 0, sz * w(0)], [sx * w(HB), HB, sz * w(HB)], 0.06, 0.03, cols[0]);
    }
  }
  const levels = [1.25, 2.5, 3.75, 4.95, HB];
  for (const y of levels) {
    const ww = w(y);
    addStrut([-ww, y, ww], [ww, y, ww], 0.024, 0.024, cols[1]);
    addStrut([-ww, y, -ww], [ww, y, -ww], 0.024, 0.024, cols[1]);
    addStrut([ww, y, -ww], [ww, y, ww], 0.024, 0.024, cols[1]);
    addStrut([-ww, y, -ww], [-ww, y, ww], 0.024, 0.024, cols[1]);
  }
  const panelBottoms = [0, ...levels.slice(0, 3)];
  panelBottoms.forEach((y0, pi) => {
    const y1 = levels[pi];
    const a = w(y0);
    const b = w(y1);
    const f = pi % 2 === 0 ? 1 : -1;
    addStrut([a, y0, f * a], [b, y1, -f * b], 0.016, 0.016, cols[2]);
    addStrut([-a, y0, -f * a], [-b, y1, f * b], 0.016, 0.016, cols[2]);
    addStrut([f * a, y0, a], [-f * b, y1, b], 0.016, 0.016, cols[2]);
    addStrut([-f * a, y0, -a], [f * b, y1, -b], 0.016, 0.016, cols[2]);
  });
  const arms = [
    { y: 3.95, L: 1.25, n: 5 },
    { y: 4.85, L: 1.0, n: 4 },
    { y: 5.65, L: 0.72, n: 3 },
  ];
  const beaconPts = [];
  for (const arm of arms) {
    const { y, L, n } = arm;
    addStrut([-L, y, 0], [L, y, 0], 0.045, 0.045, cols[1]);
    // подкосы траверсы к стволу
    addStrut([-w(y + 0.42), y + 0.42, 0], [-L * 0.86, y, 0], 0.02, 0.02, cols[2]);
    addStrut([w(y + 0.42), y + 0.42, 0], [L * 0.86, y, 0], 0.02, 0.02, cols[2]);
    for (let i = 0; i < n; i++) {
      const xi = -L + (2 * L * i) / (n - 1);
      addStrut([xi, y - 0.02, 0], [xi, y - 0.34, 0], 0.032, 0.026, '#8ea4a8');
    }
    beaconPts.push([-L, y - 0.38, 0], [L, y - 0.38, 0]);
  }
  addStrut([0, HB, 0], [0, HB + 0.95, 0], 0.036, 0.008, cols[0]);
  beaconPts.push([0, HB + 0.95, 0]);
  for (const bp of beaconPts) {
    const m = new THREE.Matrix4().multiplyMatrices(place, mat4(bp[0], bp[1], bp[2], 0, 0, 0, 0.075));
    beaconBuilder.add(new THREE.OctahedronGeometry(1, 0), m, '#ffcf6a', { faceVary: 0.05, varyRng: rng });
  }
}

/** Дальний горный силуэт (низкополигональный конус с «рваными» рёбрами). */
function buildMountain(builder, { x, z, baseY, radius, height, squash = 1, rot = 0, seed = 1, color = '#16272d' }) {
  const rng = seededRandom(seed);
  const geo = new THREE.ConeGeometry(radius, height, 7, 2, true);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const ang = Math.atan2(pz, px);
    const lvl = (py + height / 2) / height;
    const disp = 1 + 0.16 * Math.sin(ang * 3 + seed * 1.7) + 0.09 * Math.sin(ang * 5 + lvl * 4.2 + seed * 2.3);
    pos.setXYZ(i, px * disp, py + Math.sin(ang * 4 + seed * 3.1) * 0.07 * height * (0.4 + lvl), pz * disp);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  builder.add(geo, mat4(x, baseY + height / 2 - 0.05, z, 0, rot, 0, 1, 1, squash), color, { faceVary: 0.24, varyRng: rng });
}

/** Пучок травы для бортика (5 тонких лепестков-конусов), высота ≈ 0.14. */
function makeTuft(seed) {
  const b = new GeoBuilder(seed);
  const rng = seededRandom(seed);
  const cols = ['#3d6a4c', '#4e7a52', '#325d49', '#5c7f54', '#46704b'];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.8;
    const r = 0.018 + rng() * 0.022;
    const h = 0.085 + rng() * 0.075;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r;
    const lean = 0.25 + rng() * 0.35;
    b.add(
      new THREE.ConeGeometry(0.02 + rng() * 0.01, h, 3, 1, true),
      mat4(bx + Math.cos(a) * h * 0.2, h * 0.46, bz + Math.sin(a) * h * 0.2, Math.sin(a) * lean, rng() * 3, -Math.cos(a) * lean),
      pick(rng, cols),
      { faceVary: 0.12, varyRng: rng },
    );
  }
  return b.build();
}

/** Расстановка декора на внешнем бортике (вне игровых клеток). */
function buildRimDecor() {
  const rng = seededRandom(0xc0ffee);
  const REF = 0.5; // опорный контур (середина бортика)
  const sampler = roundedSampler(FIELD_HX + REF, FIELD_HZ + REF, CORNER_R + REF);
  const refHx = FIELD_HX + REF;
  const refHz = FIELD_HZ + REF;
  const refR = CORNER_R + REF;
  const conifers = [];
  const broadleaves = [];
  const bushes = [];
  const rocks = [];
  const tufts = [];
  const tintsTree = [
    [1, 1, 1],
    [1, 1, 1],
    [0.9, 0.98, 1.04],
    [1.06, 1.02, 0.92],
    [1.14, 1.04, 0.84],
  ];
  const tintsBush = [
    [1, 1, 1],
    [1, 1, 1],
    [1, 1, 1],
    [1.16, 1.04, 0.78],
    [0.86, 0.98, 1.08],
    [1.08, 1.02, 0.88],
  ];
  const rockCols = ['#3c4d51', '#465a5e', '#2f3f44', '#526468', '#38494c'];
  const at = (s, d) => {
    const p = sampler.at(s);
    return { x: p.x + p.nx * (d - REF), z: p.z + p.nz * (d - REF) };
  };
  const addTree = (s, d, kind, sc) => {
    const p = at(s, d);
    const item = { x: p.x, y: 0.0, z: p.z, s: sc, ry: rng() * Math.PI * 2, tint: pick(rng, tintsTree) };
    if (kind === 'c') conifers.push(item);
    else broadleaves.push(item);
  };
  const addBush = (s, d, sc) => {
    const p = at(s, d);
    bushes.push({
      x: p.x,
      y: 0.012,
      z: p.z,
      sx: sc,
      sy: sc * (0.85 + rng() * 0.3),
      sz: sc,
      ry: rng() * Math.PI * 2,
      tint: pick(rng, tintsBush),
    });
  };
  const addRock = (s, d, sc) => {
    const p = at(s, d);
    const sy = sc * (0.55 + rng() * 0.35);
    rocks.push({
      x: p.x,
      y: 0.012 + sy * 0.32,
      z: p.z,
      sx: sc * (0.8 + rng() * 0.5),
      sy,
      sz: sc * (0.8 + rng() * 0.5),
      rx: (rng() - 0.5) * 0.5,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.5,
      color: pick(rng, rockCols),
    });
  };

  // Угловые «рощи»: по углам поля
  const cc = (Math.PI * refR) / 2;
  const Lx = 2 * (refHz - refR);
  const Lz = 2 * (refHx - refR);
  const cornerS = [refR * Math.PI * 0.25, cc + Lx + refR * Math.PI * 0.25, 2 * cc + Lx + Lz + refR * Math.PI * 0.25, 3 * cc + 2 * Lx + Lz + refR * Math.PI * 0.25];
  cornerS.forEach((s0, i) => {
    const dir = i % 2 === 0 ? 1 : -1;
    addTree(s0 + (rng() - 0.5) * 0.7, 0.55 + rng() * 0.1, rng() < 0.52 ? 'c' : 'b', 0.9 + rng() * 0.1);
    addTree(s0 + dir * (0.62 + rng() * 0.45), 0.54 + rng() * 0.1, rng() < 0.5 ? 'c' : 'b', 0.78 + rng() * 0.14);
    if (rng() < 0.65) addTree(s0 - dir * (0.68 + rng() * 0.45), 0.54 + rng() * 0.1, rng() < 0.5 ? 'c' : 'b', 0.76 + rng() * 0.14);
    addBush(s0 - dir * (0.35 + rng() * 0.35), 0.3 + rng() * 0.22, 0.9 + rng() * 0.35);
    addBush(s0 + dir * (0.2 + rng() * 0.35), 0.36 + rng() * 0.24, 0.8 + rng() * 0.35);
    addRock(s0 + dir * (0.25 + rng() * 0.35), 0.3 + rng() * 0.28, 0.09 + rng() * 0.09);
  });

  // Стороны: деревья, кусты, валуны с «дыханием» пустых промежутков
  const sideRanges = [
    [cc, cc + Lx],
    [2 * cc + Lx, 2 * cc + Lx + Lz],
    [3 * cc + Lx + Lz, 3 * cc + 2 * Lx + Lz],
    [4 * cc + 2 * Lx + Lz, 4 * cc + 2 * Lx + 2 * Lz],
  ];
  for (const [s0, s1] of sideRanges) {
    let s = s0 + 0.35 + rng() * 0.6;
    while (s < s1 - 0.45) {
      const roll = rng();
      if (roll < 0.3) {
        addTree(s, 0.54 + rng() * 0.11, rng() < 0.54 ? 'c' : 'b', 0.78 + rng() * 0.2);
        if (rng() < 0.65) addBush(s + (rng() - 0.5) * 0.6, 0.3 + rng() * 0.24, 0.82 + rng() * 0.38);
        if (rng() < 0.35) addRock(s + (rng() - 0.5) * 0.7, 0.34 + rng() * 0.28, 0.07 + rng() * 0.08);
      } else if (roll < 0.58) {
        addBush(s, 0.3 + rng() * 0.32, 0.84 + rng() * 0.42);
        if (rng() < 0.6) addBush(s + (rng() - 0.5) * 0.5, 0.34 + rng() * 0.28, 0.72 + rng() * 0.34);
        if (rng() < 0.5) addRock(s + (rng() - 0.5) * 0.55, 0.34 + rng() * 0.3, 0.07 + rng() * 0.1);
      } else if (roll < 0.82) {
        addRock(s, 0.28 + rng() * 0.34, 0.08 + rng() * 0.12);
        if (rng() < 0.4) addRock(s + (rng() - 0.5) * 0.45, 0.34 + rng() * 0.28, 0.055 + rng() * 0.06);
      }
      s += 0.46 + rng() * 0.86;
    }
  }

  // Травяные пучки по всему бортику (заполняют промежутки между кустами и камнями)
  const tintsGrass = [
    [1, 1, 1],
    [1, 1, 1],
    [0.9, 1.0, 0.95],
    [1.1, 1.05, 0.85],
    [0.85, 1.0, 1.05],
  ];
  let st = 0.15 + rng() * 0.35;
  while (st < sampler.perimeter - 0.15) {
    if (rng() < 0.82) {
      const d = 0.13 + rng() * 0.56;
      const q = at(st, d);
      tufts.push({ x: q.x, y: 0.012, z: q.z, s: 0.72 + rng() * 0.62, ry: rng() * Math.PI * 2, tint: pick(rng, tintsGrass) });
    }
    st += 0.24 + rng() * 0.4;
  }
  return { conifers, broadleaves, bushes, rocks, tufts };
}

/** Камни и камыш вдоль берегов реки (снаружи водных клеток, на суше). */
function buildBankDecor(edges) {
  const rng = seededRandom(0xba4c);
  const rocks = [];
  const reeds = [];
  const rockCols = ['#33474b', '#3f5357', '#2a3c40', '#4a5d60', '#283a3d', '#3a4e52'];
  const STEPS = 3;
  for (const e of edges) {
    if (e.boardEdge) continue;
    const x0 = e.x0 - FIELD_HX;
    const z0 = e.y0 - FIELD_HZ;
    const dx = e.x1 - e.x0;
    const dz = e.y1 - e.y0;
    const nx = dz; // наружу, на сушу
    const nz = -dx;
    for (let k = 0; k < STEPS; k++) {
      const t = (k + 0.12 + rng() * 0.76) / STEPS;
      const bx = x0 + dx * t;
      const bz = z0 + dz * t;
      if (rng() < 0.5) {
        const r = 0.032 + rng() * 0.038;
        const off = 0.05 + rng() * 0.055 + r * 0.5;
        const sy = r * (0.62 + rng() * 0.28);
        rocks.push({
          x: bx + nx * off,
          y: sy * 0.32,
          z: bz + nz * off,
          sx: r * (0.95 + rng() * 0.35),
          sy,
          sz: r * (0.95 + rng() * 0.35),
          rx: (rng() - 0.5) * 0.5,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.5,
          color: pick(rng, rockCols),
        });
      }
      if (rng() < 0.22) {
        const off = 0.06 + rng() * 0.06;
        reeds.push({ x: bx + nx * off, y: 0.0, z: bz + nz * off, s: 0.88 + rng() * 0.45, ry: rng() * Math.PI * 2 });
      }
    }
  }
  return { rocks, reeds };
}

/** InstancedMesh из списка описаний { x,y,z, s|sx/sy/sz, rx,ry,rz, color|tint }. */
function makeInstanced(geo, material, items, { cast = true, receive = true } = {}) {
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  items.forEach((it, i) => {
    e.set(it.rx || 0, it.ry || 0, it.rz || 0);
    q.setFromEuler(e);
    p.set(it.x, it.y, it.z);
    const base = it.s ?? 1;
    s.set(it.sx ?? base, it.sy ?? base, it.sz ?? base);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (it.color !== undefined) mesh.setColorAt(i, c.set(it.color));
    else if (it.tint) mesh.setColorAt(i, c.setRGB(it.tint[0], it.tint[1], it.tint[2]));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.computeBoundingSphere();
  return mesh;
}

// ───────────────────────────── Основная фабрика ─────────────────────────────

export function createTerrain(scene, { quality = 'high' } = {}) {
  let q = quality === 'low' ? 'low' : 'high';
  let disposed = false;
  const L = TERRAIN_LOOK.light;
  const WLook = TERRAIN_LOOK.water;

  const group = new THREE.Group();
  group.name = 'terrain';
  if (scene) scene.add(group);

  const noPick = (obj) => {
    if (obj) obj.raycast = () => {};
    return obj;
  };
  const add = (obj) => {
    group.add(obj);
    return obj;
  };

  // ── 1. Верхняя карта поля (CanvasTexture 2800×1800) ─────────────────────────
  const topTexture = createCanvasTexture(COLS * TILE_PX, ROWS * TILE_PX, drawTopSurface);
  topTexture.name = 'terrain-top';
  topTexture.anisotropy = q === 'high' ? 8 : 2;

  const slabCs = 6;
  const slabSs = 12;
  const topGeo = roundedCap(FIELD_HX, FIELD_HZ, CORNER_R, slabCs, slabSs, 0);
  const topMat = new THREE.MeshStandardMaterial({ map: topTexture, roughness: 0.93, metalness: 0.02, color: 0xffffff });
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.name = 'terrain-top';
  topMesh.receiveShadow = true;
  add(topMesh); // оставляем доступным для raycast (естественная плоскость земли)

  // ── 2. Тело острова: гладкий бортик/фаска/почва + гранёная скала ─────────────
  const slabRng = seededRandom(0x5ab1);
  const smoothRingDefs = [
    { hx: 14.0, hz: 9.0, r: 0.42, y: 0.0, color: '#1b3331' },
    { hx: 14.055, hz: 9.055, r: 0.455, y: 0.02, color: '#25453d' },
    { hx: 14.24, hz: 9.24, r: 0.59, y: 0.032, color: '#2b4e43' },
    { hx: 14.52, hz: 9.52, r: 0.78, y: 0.03, color: '#27473f' },
    { hx: 14.72, hz: 9.72, r: 0.91, y: 0.01, color: '#1f3a36' },
    { hx: 14.83, hz: 9.83, r: 0.98, y: -0.045, color: '#1d312b' },
    { hx: 14.895, hz: 9.895, r: 1.02, y: -0.135, color: '#283b30' },
    { hx: 14.875, hz: 9.875, r: 1.01, y: -0.235, color: '#192823' },
    { hx: 14.795, hz: 9.795, r: 0.96, y: -0.315, color: '#0d1716' },
    { hx: 14.83, hz: 9.83, r: 0.975, y: -0.375, color: '#1c2a23' },
    { hx: 14.865, hz: 9.865, r: 0.99, y: -0.56, color: '#243026' },
    { hx: 14.85, hz: 9.85, r: 0.985, y: -0.72, color: '#1a251f' },
    { hx: 14.78, hz: 9.78, r: 0.95, y: -0.79, color: '#0e1818' },
  ];
  const smoothGeo = smoothLoft(smoothRingDefs, slabCs, slabSs, { rng: slabRng, colorJitter: 0.09 });
  const slabMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.03 });
  const smoothMesh = new THREE.Mesh(smoothGeo, slabMat);
  smoothMesh.name = 'terrain-slab';
  smoothMesh.castShadow = true;
  smoothMesh.receiveShadow = true;
  add(noPick(smoothMesh));

  const rockRingDefs = [
    { hx: 14.78, hz: 9.78, r: 0.95, y: -0.79, color: '#101a1c', jitter: 0, yJitter: 0 },
    { hx: 14.69, hz: 9.69, r: 0.93, y: -0.88, color: '#1e2e33', jitter: 0.045, yJitter: 0.018 },
    { hx: 14.45, hz: 9.45, r: 0.9, y: -1.09, color: '#263a40', jitter: 0.07, yJitter: 0.03 },
    { hx: 14.06, hz: 9.06, r: 0.86, y: -1.32, color: '#1c2e34', jitter: 0.075, yJitter: 0.028 },
    { hx: 13.32, hz: 8.32, r: 0.78, y: -1.49, color: '#15252b', jitter: 0.055, yJitter: 0.02 },
    { hx: 12.1, hz: 7.1, r: 0.66, y: -1.57, color: '#0f1c20', jitter: 0.035, yJitter: 0.012 },
  ];
  const rockGeo = facetedLoft(rockRingDefs, slabCs, slabSs, { rng: slabRng, colorJitter: 0.16, capColor: '#0a1315' });
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.06 });
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.name = 'terrain-rock';
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  add(noPick(rockMesh));

  // ── 3. Кристаллы-жилы на скальной грани (янтарное свечение у основания) ────
  const crystalRng = seededRandom(0xc4a5);
  const crystalItems = [];
  const crystalCols = ['#ffc35a', '#ffb04a', '#ffd27a', '#ff9f3e'];
  for (let i = 0; i < 22; i++) {
    const cy = -1.23 + crystalRng() * 0.27; // от -1.23 до -0.96
    const u = (cy + 1.26) / 0.29;
    const hx = 14.16 + (14.575 - 14.16) * u;
    const hz = 9.16 + (9.575 - 9.16) * u;
    const r = 0.87 + (0.916 - 0.87) * u;
    const smp = roundedSampler(hx, hz, r);
    const p = smp.at(crystalRng() * smp.perimeter);
    const s = 0.072 + crystalRng() * 0.05;
    crystalItems.push({
      x: p.x - p.nx * 0.03,
      y: cy,
      z: p.z - p.nz * 0.03,
      sx: s * 0.72,
      sy: s * 1.3,
      sz: s * 0.72,
      rx: (crystalRng() - 0.5) * 0.5,
      ry: crystalRng() * Math.PI * 2,
      rz: (crystalRng() - 0.5) * 0.5,
      color: pick(crystalRng, crystalCols),
    });
  }
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: SCENE_COLORS.amberHot,
    emissiveIntensity: 2.2,
    roughness: 0.35,
    metalness: 0.1,
  });
  const crystalMesh = makeInstanced(new THREE.OctahedronGeometry(1, 0), crystalMat, crystalItems, { cast: false, receive: false });
  crystalMesh.name = 'terrain-crystals';
  add(noPick(crystalMesh));

  // ── 4. Вода: шейдер + SDF-маска русла ───────────────────────────────────────
  const maskTexture = buildWaterMask();
  const waterUniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uDusk: { value: 0 },
      uQuality: { value: q === 'high' ? 1 : 0 },
      uSpeed: { value: WLook.speed },
      uFoamAmt: { value: WLook.foam },
      uSparkle: { value: WLook.sparkle },
      uOpacity: { value: WLook.opacity },
      uFlow: { value: new THREE.Vector2(0.2, 0.98).normalize() },
      uDeep: { value: new THREE.Color(WLook.deep) },
      uShallow: { value: new THREE.Color(WLook.shallow) },
      uFoam: { value: new THREE.Color(WLook.foamColor) },
      uGlow: { value: new THREE.Color(WLook.glow) },
      uWarm: { value: new THREE.Color(WLook.warm) },
      uMask: { value: null },
    },
  ]);
  waterUniforms.uMask.value = maskTexture;
  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  const wtX = WATER_TILES.map((t) => t.x);
  const wtY = WATER_TILES.map((t) => t.y);
  // квад воды — ровно по границам водных клеток (+2 см), чтобы русло доходило до бортика
  const wMargin = 0.02;
  const wxMin = Math.min(...wtX) - FIELD_HX - wMargin;
  const wxMax = Math.max(...wtX) + 1 - FIELD_HX + wMargin;
  const wzMin = Math.min(...wtY) - FIELD_HZ - wMargin;
  const wzMax = Math.max(...wtY) + 1 - FIELD_HZ + wMargin;
  const waterGeo = new THREE.PlaneGeometry(wxMax - wxMin, wzMax - wzMin, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'terrain-water';
  waterMesh.position.set((wxMin + wxMax) / 2, WATER_Y, (wzMin + wzMax) / 2);
  waterMesh.renderOrder = 2;
  add(waterMesh);

  // ── 5. Декор: камень/камыш у воды и лес/кусты/валуны на бортике ─────────────
  const waterBorder = traceWater();
  const bank = buildBankDecor(waterBorder.edges);
  const rim = buildRimDecor();

  const rockInstMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.04, flatShading: true });
  const rockBaseGeo = new THREE.DodecahedronGeometry(1, 0);

  const bankRockMesh = makeInstanced(rockBaseGeo, rockInstMat, bank.rocks, { cast: true, receive: true });
  bankRockMesh.name = 'terrain-bank-rocks';
  add(noPick(bankRockMesh));

  const foliageMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02, flatShading: true });

  const reedMesh = makeInstanced(makeReeds(0x4eed), foliageMat, bank.reeds, { cast: true, receive: true });
  reedMesh.name = 'terrain-reeds';
  add(noPick(reedMesh));

  const coniferMesh = makeInstanced(makeConifer(0xc0a1), foliageMat, rim.conifers, { cast: true, receive: true });
  coniferMesh.name = 'terrain-conifers';
  add(noPick(coniferMesh));

  const broadleafMesh = makeInstanced(makeBroadleaf(0xb40a), foliageMat, rim.broadleaves, { cast: true, receive: true });
  broadleafMesh.name = 'terrain-broadleaves';
  add(noPick(broadleafMesh));

  const bushMesh = makeInstanced(makeBush(0xb054), foliageMat, rim.bushes, { cast: true, receive: true });
  bushMesh.name = 'terrain-bushes';
  add(noPick(bushMesh));

  const rimRockMesh = makeInstanced(rockBaseGeo, rockInstMat, rim.rocks, { cast: true, receive: true });
  rimRockMesh.name = 'terrain-rim-rocks';
  add(noPick(rimRockMesh));

  const tuftMesh = makeInstanced(makeTuft(0x7f17), foliageMat, rim.tufts, { cast: false, receive: true });
  tuftMesh.name = 'terrain-tufts';
  add(noPick(tuftMesh));

  // ── 6. Дальний план: две опоры ЛЭП и горные силуэты ─────────────────────────
  const farBuilder = new GeoBuilder(0xfa4);
  const pylonBuilder = new GeoBuilder(0x9710);
  const beaconBuilder = new GeoBuilder(0xbeac);
  buildPylon(pylonBuilder, beaconBuilder, { x: -8.2, z: -14.6, baseY: TABLE_Y, scale: 1.0, rot: 0.35, seed: 11 });
  buildPylon(pylonBuilder, beaconBuilder, { x: 1.6, z: -16.6, baseY: TABLE_Y, scale: 0.84, rot: -0.25, seed: 23 });
  buildMountain(farBuilder, { x: -19.5, z: -18.5, baseY: TABLE_Y, radius: 7.6, height: 8.8, squash: 0.85, rot: 0.4, seed: 3, color: '#172a31' });
  buildMountain(farBuilder, { x: -8.5, z: -24.5, baseY: TABLE_Y, radius: 6.4, height: 7.2, squash: 0.9, rot: 1.1, seed: 5, color: '#13232a' });
  buildMountain(farBuilder, { x: -26.5, z: -11.5, baseY: TABLE_Y, radius: 4.6, height: 5.0, squash: 0.9, rot: 2.0, seed: 7, color: '#152830' });

  const pylonGeo = pylonBuilder.build();
  const pylonMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.42 });
  const pylonsMesh = new THREE.Mesh(pylonGeo, pylonMat);
  pylonsMesh.name = 'terrain-pylons';
  add(noPick(pylonsMesh));

  const beaconGeo = beaconBuilder.build();
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffcf6a,
    emissive: SCENE_COLORS.amberHot,
    emissiveIntensity: 2.0,
    roughness: 0.4,
    metalness: 0.1,
  });
  const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
  beaconMesh.name = 'terrain-pylon-beacons';
  add(noPick(beaconMesh));

  const mountainGeo = farBuilder.build();
  const mountainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.0, flatShading: true });
  const mountainsMesh = new THREE.Mesh(mountainGeo, mountainMat);
  mountainsMesh.name = 'terrain-mountains';
  add(noPick(mountainsMesh));

  // ── 7. Тёмный стол под островом: текстура с сеткой и янтарными отсветами ────
  const tableTexture = createCanvasTexture(1024, 1024, drawTableTexture);
  tableTexture.name = 'terrain-table';
  tableTexture.anisotropy = q === 'high' ? 4 : 1;
  const tableMat = new THREE.MeshStandardMaterial({ map: tableTexture, roughness: 0.82, metalness: 0.05, color: 0xffffff });
  const tableGeo = new THREE.PlaneGeometry(TABLE_SIZE, TABLE_SIZE, 1, 1);
  tableGeo.rotateX(-Math.PI / 2);
  const tableMesh = new THREE.Mesh(tableGeo, tableMat);
  tableMesh.name = 'terrain-table';
  tableMesh.position.set(0, TABLE_Y, 0);
  tableMesh.receiveShadow = true;
  add(noPick(tableMesh));

  const glowMat = new THREE.MeshBasicMaterial({
    map: createGlowTexture('#FFB04A', 256),
    color: 0xffb45c,
    transparent: true,
    opacity: 0.2,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const glowGeo = new THREE.PlaneGeometry(44, 33);
  glowGeo.rotateX(-Math.PI / 2);
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.name = 'terrain-table-glow';
  glowMesh.position.set(0.6, TABLE_Y + 0.012, 0.4);
  glowMesh.renderOrder = 1;
  add(noPick(glowMesh));

  // ── 8. Пылинки-угольки, медленно взлетающие над диорамой ───────────────────
  const moteCount = 34;
  const moteRng = seededRandom(0x30ae5);
  const moteSeeds = [];
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    moteSeeds.push({
      x: (moteRng() - 0.5) * 30,
      z: (moteRng() - 0.5) * 20,
      y0: moteRng() * 5.8,
      speed: 0.12 + moteRng() * 0.22,
      amp: 0.25 + moteRng() * 0.45,
      freq: 0.25 + moteRng() * 0.5,
      ph: moteRng() * Math.PI * 2,
    });
  }
  const moteGeo = new THREE.BufferGeometry();
  const moteAttr = new THREE.BufferAttribute(motePos, 3);
  moteAttr.setUsage(THREE.DynamicDrawUsage);
  moteGeo.setAttribute('position', moteAttr);
  moteGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.5, 0), 28);
  const moteMat = new THREE.PointsMaterial({
    map: createGlowTexture('#FFD08A', 64),
    color: 0xffd08a,
    size: 0.22,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const motePoints = new THREE.Points(moteGeo, moteMat);
  motePoints.name = 'terrain-motes';
  motePoints.frustumCulled = false;
  add(noPick(motePoints));

  const updateMotes = (time) => {
    const span = 5.8;
    for (let i = 0; i < moteCount; i++) {
      const s = moteSeeds[i];
      const yy = (s.y0 + time * s.speed) % span;
      motePos[i * 3] = s.x + Math.sin(time * s.freq + s.ph) * s.amp;
      motePos[i * 3 + 1] = -0.9 + yy;
      motePos[i * 3 + 2] = s.z + Math.cos(time * s.freq * 0.8 + s.ph * 1.3) * s.amp;
    }
    moteAttr.needsUpdate = true;
  };
  updateMotes(0);

  // ── 9. Свет: hemisphere + ambient + тёплый sun с тенями + холодный fill + лампа
  const hemi = new THREE.HemisphereLight(0x97d8ea, 0x22302c, L.hemisphere);
  hemi.position.set(0, 12, 0);
  add(hemi);

  const ambient = new THREE.AmbientLight(0xa9c6ce, L.ambient);
  add(ambient);

  const sun = new THREE.DirectionalLight(0xffe3bd, L.sun);
  sun.position.set(-12, 24, 10);
  sun.target.position.set(0, 0, 0.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(q === 'high' ? 2048 : 1024, q === 'high' ? 2048 : 1024);
  const sc = sun.shadow.camera;
  sc.left = -20;
  sc.right = 20;
  sc.top = 17;
  sc.bottom = -17;
  sc.near = 2;
  sc.far = 72;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  add(sun);
  add(sun.target);

  const fill = new THREE.DirectionalLight(0x7cc6f7, L.fill);
  fill.position.set(14, 10, -12);
  add(fill);

  const lamp = new THREE.PointLight(0xffa64a, L.lamp, 32, 2);
  lamp.position.set(6.5, 0.9, 12.2);
  add(lamp);

  // Палитра сумерек (интерполяция без аллокаций в update)
  const colSunDay = new THREE.Color('#ffe3bd');
  const colSunDusk = new THREE.Color('#ffb877');
  const colSkyDay = new THREE.Color('#97d8ea');
  const colSkyDusk = new THREE.Color('#82b8de');
  const colFillDay = new THREE.Color('#7cc6f7');
  const colFillDusk = new THREE.Color('#6ea8ea');

  // ── 10. Качество ────────────────────────────────────────────────────────────
  function applyQuality(next) {
    const high = next !== 'low';
    const size = high ? 2048 : 1024;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    }
    waterMat.uniforms.uQuality.value = high ? 1 : 0;
    const topAniso = high ? 8 : 2;
    if (topTexture.anisotropy !== topAniso) {
      topTexture.anisotropy = topAniso;
      topTexture.needsUpdate = true;
    }
    const tableAniso = high ? 4 : 1;
    if (tableTexture.anisotropy !== tableAniso) {
      tableTexture.anisotropy = tableAniso;
      tableTexture.needsUpdate = true;
    }
    bankRockMesh.castShadow = high;
    reedMesh.castShadow = high;
    bushMesh.castShadow = high;
    rimRockMesh.castShadow = high;
    glowMesh.visible = high;
    moteGeo.setDrawRange(0, high ? moteCount : Math.floor(moteCount / 2));
    moteMat.opacity = high ? 0.5 : 0.42;
  }
  applyQuality(q);

  // ── 11. update: вода, сумерки, пульс кристаллов/маячков, пылинки ─────────────
  function update(t, dt) {
    if (disposed) return;
    const time = Number.isFinite(t) ? t : 0;
    // вода
    waterMat.uniforms.uTime.value = time;
    // плавный цикл сумерек: dusk = 0 — день, 1 — сумерки
    const phase = (time / L.cycleSeconds) * Math.PI * 2;
    const dusk = 0.5 - 0.5 * Math.cos(phase);
    sun.intensity = L.sun * (0.93 + 0.14 * dusk);
    sun.color.lerpColors(colSunDay, colSunDusk, dusk);
    hemi.intensity = L.hemisphere * (0.94 + 0.12 * (1 - dusk));
    hemi.color.lerpColors(colSkyDay, colSkyDusk, dusk);
    ambient.intensity = L.ambient * (0.95 + 0.1 * dusk);
    fill.intensity = L.fill * (1.06 - 0.14 * dusk);
    fill.color.lerpColors(colFillDay, colFillDusk, dusk);
    lamp.intensity = L.lamp * (0.9 + 0.08 * Math.sin(phase * 2 + 0.6) + 0.06 * dusk);
    // вода и огни вторят сумеркам
    waterMat.uniforms.uDusk.value = dusk;
    crystalMat.emissiveIntensity = 2.1 + 0.55 * Math.sin(time * 1.7) + 0.4 * dusk;
    beaconMat.emissiveIntensity = 1.8 + 0.7 * Math.sin(time * 2.1 + 1.0);
    updateMotes(time);
    void dt;
  }

  // ── 12. dispose ─────────────────────────────────────────────────────────────
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.traverse((o) => {
      if (o.isMesh || o.isPoints || o.isSprite) {
        if (o.geometry) o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) {
          for (const key of Object.keys(m)) {
            const v = m[key];
            if (v && v.isTexture && !v.userData?.shared) v.dispose();
          }
          m.dispose();
        }
      }
      if (o.isLight) {
        if (o.shadow) {
          if (o.shadow.map) {
            o.shadow.map.dispose();
            o.shadow.map = null;
          }
          if (typeof o.shadow.dispose === 'function') o.shadow.dispose();
        }
        if (typeof o.dispose === 'function') o.dispose();
      }
    });
    if (maskTexture) maskTexture.dispose();
    if (group.parent) group.parent.remove(group);
    group.clear();
  }

  return {
    group,
    update,
    setQuality(next) {
      if (disposed) return;
      const qq = next === 'low' ? 'low' : 'high';
      if (qq === q) return;
      q = qq;
      applyQuality(q);
    },
    dispose,
  };
}
