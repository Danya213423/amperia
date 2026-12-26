/**
 * GREEN ARCHIPELAGO — покрытие острова по эпохам (0..4).
 *
 * Эпоха 0 — зелёный газон (как раньше);
 * 1 — тёплая земля/паркет паровой эпохи;
 * 2 — бетонные плиты гидроэпохи;
 * 3 — асфальт/металл атомной эпохи;
 * 4 — стальные плиты с заклёпками и энергетическими швами (финал).
 *
 * Всё рисуется на canvas 2D, поэтому не зависит от тяжёлых шейдеров.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '@shared/map.js';
import { createGreenTopTexture } from './greenGround.js';

export const ERA_THEMES = [
  {
    id: 0,
    key: 'meadow',
    label: 'Зелёные луга',
    base: ['#1c3c23', '#17351f', '#122c1b'],
  },
  {
    id: 1,
    key: 'steam',
    label: 'Паровые угодья',
    base: ['#4a3a22', '#3d301d', '#2f2617'],
    plate: ['#6b5634', '#5d4a2c', '#7a623a', '#524227'],
    seam: 'rgba(255,196,61,0.20)',
    shadow: 'rgba(20,12,4,0.35)',
    hi: 'rgba(255,213,140,0.16)',
    specks: ['rgba(255,220,150,0.10)', 'rgba(24,14,4,0.16)'],
  },
  {
    id: 2,
    key: 'hydro',
    label: 'Гидробетон',
    base: ['#17262e', '#132028', '#0e1a21'],
    plate: ['#33474f', '#2b3d45', '#3b525b', '#27373e'],
    seam: 'rgba(76,201,240,0.26)',
    shadow: 'rgba(2,10,16,0.42)',
    hi: 'rgba(170,235,255,0.14)',
    specks: ['rgba(180,230,250,0.08)', 'rgba(0,8,14,0.18)'],
  },
  {
    id: 3,
    key: 'nuclear',
    label: 'Атомные платформы',
    base: ['#16201b', '#121a16', '#0d1511'],
    plate: ['#2c3a30', '#243129', '#34463a', '#1f2b24'],
    seam: 'rgba(99,214,139,0.30)',
    shadow: 'rgba(0,10,4,0.46)',
    hi: 'rgba(170,255,190,0.13)',
    specks: ['rgba(160,255,190,0.07)', 'rgba(0,10,4,0.2)'],
    hazard: true,
  },
  {
    id: 4,
    key: 'steel',
    label: 'Стальные плиты',
    base: ['#151c26', '#111722', '#0c111a'],
    plate: ['#3a4656', '#303b4a', '#46566a', '#28323f'],
    seam: 'rgba(255,196,61,0.34)',
    shadow: 'rgba(0,4,10,0.52)',
    hi: 'rgba(215,235,255,0.20)',
    specks: ['rgba(220,240,255,0.07)', 'rgba(0,4,10,0.22)'],
    rivets: true,
    glow: true,
  },
];

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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

function paintEraPlates(ctx, w, h, theme, { seed, variant }) {
  const rng = makeRng(seed * 613 + theme.id * 97 + (variant === 'neighbor' ? 41 : 7));
  const cw = w / COLS;
  const ch = h / ROWS;
  const cell = Math.min(cw, ch);
  const s = Math.max(1, cell / 100);

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Фон.
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, theme.base[0]);
  bg.addColorStop(0.5, theme.base[1]);
  bg.addColorStop(1, theme.base[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Плитки: каждая клетка — отдельная плита со своим оттенком.
  for (let gy = 0; gy < ROWS; gy += 1) {
    for (let gx = 0; gx < COLS; gx += 1) {
      const x = gx * cw;
      const y = gy * ch;
      const col = theme.plate[Math.floor(rng() * theme.plate.length)];
      const gap = cw * 0.035;
      ctx.save();
      // Тень под плитой.
      ctx.fillStyle = theme.shadow;
      roundRect(ctx, x + gap * 0.6, y + gap * 0.9, cw - gap * 1.2, ch - gap * 1.2, cw * 0.075);
      ctx.fill();
      // Сама плита.
      ctx.fillStyle = col;
      roundRect(ctx, x + gap, y + gap, cw - gap * 2, ch - gap * 2, cw * 0.07);
      ctx.fill();
      // Верхний световой кант.
      ctx.strokeStyle = theme.hi;
      ctx.lineWidth = Math.max(1, cw * 0.018);
      ctx.beginPath();
      ctx.moveTo(x + gap * 2.4, y + gap * 1.9);
      ctx.lineTo(x + cw - gap * 2.4, y + gap * 1.9);
      ctx.stroke();
      // Шов.
      ctx.strokeStyle = theme.seam;
      ctx.lineWidth = Math.max(1, cw * 0.014);
      roundRect(ctx, x + gap, y + gap, cw - gap * 2, ch - gap * 2, cw * 0.07);
      ctx.stroke();

      // Мелкие детали внутри плиты.
      const nSpecks = theme.rivets ? 3 : 2;
      for (let i = 0; i < nSpecks; i += 1) {
        const sx = x + gap * 2 + rng() * (cw - gap * 5);
        const sy = y + gap * 2 + rng() * (ch - gap * 5);
        if (theme.rivets && i < 2) {
          // Заклёпки по углам.
          const rx = i === 0 ? x + gap * 2.1 : x + cw - gap * 2.1;
          const ry = i === 0 ? y + gap * 2.1 : y + ch - gap * 2.1;
          ctx.fillStyle = 'rgba(8,12,18,0.55)';
          ctx.beginPath();
          ctx.arc(rx, ry, Math.max(1.4, cw * 0.026), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(230,242,255,0.35)';
          ctx.beginPath();
          ctx.arc(rx - cw * 0.008, ry - cw * 0.008, Math.max(1, cw * 0.012), 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = i % 2 === 0 ? theme.specks[0] : theme.specks[1];
          ctx.fillRect(sx, sy, cw * 0.035 + rng() * cw * 0.03, cw * 0.02 + rng() * cw * 0.02);
        }
      }

      // Атомная эпоха: предупреждающие полосы на части плит.
      if (theme.hazard && ((gx + gy) % 7 === 0)) {
        ctx.save();
        roundRect(ctx, x + gap, y + gap, cw - gap * 2, ch - gap * 2, cw * 0.07);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,196,61,0.22)';
        ctx.lineWidth = cw * 0.12;
        for (let k = -2; k < 3; k += 1) {
          ctx.beginPath();
          ctx.moveTo(x + k * cw * 0.42, y + ch);
          ctx.lineTo(x + k * cw * 0.42 + cw * 0.5, y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Стальная эпоха: светящиеся энергетические жилки на части плит.
      if (theme.glow && (gx * 3 + gy * 5 + seed) % 11 === 0) {
        ctx.strokeStyle = 'rgba(255,196,61,0.50)';
        ctx.lineWidth = Math.max(1.2, cw * 0.03);
        ctx.beginPath();
        ctx.moveTo(x + cw * 0.5, y + gap * 2.4);
        ctx.lineTo(x + cw * 0.5, y + ch * 0.5);
        ctx.lineTo(x + cw - gap * 2.4, y + ch * 0.5);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,236,180,0.25)';
        ctx.lineWidth = Math.max(0.8, cw * 0.014);
        ctx.stroke();
      }

      // Гидроэпоха: блик воды в швах.
      if (theme.id === 2 && (gx + gy) % 5 === 0) {
        const g = ctx.createLinearGradient(x, y + ch * 0.5, x + cw, y + ch * 0.5);
        g.addColorStop(0, 'rgba(76,201,240,0)');
        g.addColorStop(0.5, 'rgba(120,225,255,0.22)');
        g.addColorStop(1, 'rgba(76,201,240,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + gap, y + ch * 0.5 - cw * 0.02, cw - gap * 2, cw * 0.04);
      }

      ctx.restore();
    }
  }

  // Общая зернистость.
  const specks = Math.floor((w * h) / 3000);
  for (let i = 0; i < specks; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? theme.specks[0] : theme.specks[1];
    ctx.fillRect(rng() * w, rng() * h, 1.4 * s + rng() * 1.6 * s, 1.4 * s + rng() * 1.4 * s);
  }

  // Затемнение краёв (мягкая рамка).
  const E = 0.42 * cell;
  let eg = ctx.createLinearGradient(0, 0, 0, E);
  eg.addColorStop(0, theme.shadow);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, w, E);
  eg = ctx.createLinearGradient(0, h, 0, h - E);
  eg.addColorStop(0, theme.shadow);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, h - E, w, E);
  eg = ctx.createLinearGradient(0, 0, E, 0);
  eg.addColorStop(0, theme.shadow);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, E, h);
  eg = ctx.createLinearGradient(w, 0, w - E, 0);
  eg.addColorStop(0, theme.shadow);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.fillRect(w - E, 0, E, h);

  // Тонкая рамка поля.
  ctx.strokeStyle = theme.seam;
  ctx.lineWidth = 3 * s;
  ctx.strokeRect(2 * s, 2 * s, w - 4 * s, h - 4 * s);

  ctx.restore();
}

/**
 * Текстура верха острова для эпохи.
 * @param {{ era?: number, seed?: number, tilePx?: number, variant?: 'main'|'neighbor' }} opts
 */
export function createEraTopTexture({ era = 0, seed = 7, tilePx = 100, variant = 'main' } = {}) {
  const e = Math.max(0, Math.min(ERA_THEMES.length - 1, Math.round(Number(era) || 0)));
  if (e === 0) {
    const tex = createGreenTopTexture({ seed, tilePx, variant });
    tex.name = 'ga-era-top-0';
    return tex;
  }
  const w = Math.round(COLS * tilePx);
  const h = Math.round(ROWS * tilePx);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  paintEraPlates(ctx, w, h, ERA_THEMES[e], { seed, variant });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = `ga-era-top-${e}`;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export default createEraTopTexture;
