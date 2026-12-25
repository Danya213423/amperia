/**
 * АМПЕРИЯ — Canvas-спрайты подписей для 3D-сцены (docs/THREE.md, раздел D).
 *
 * Городские лейблы и прогресс-плашки рисуются на 2× canvas и упаковываются
 * в THREE.Sprite (depthTest:false, depthWrite:false, renderOrder 30, без raycast).
 * Текстуры индивидуальные (не shared), поэтому disposeObject() из materials.js
 * корректно освобождает их вместе со спрайтом.
 *
 * Экспорты:
 *   createCityLabel(cityDef, { locked, capacityKw, tariff, active }) -> THREE.Sprite
 *   updateCityLabel(sprite, cityDef, opts) -> sprite
 *   createProgressLabel({ title, subtitle, progress, accent, width, height }) -> THREE.Sprite
 *   updateProgressLabel(sprite, opts) -> sprite
 *   createTextBadge(text, opts) -> THREE.Sprite   (необязательный бонус)
 *   disposeLabel(sprite)                          (необязательный бонус)
 *
 * Особенности:
 *  - ключ состояния хранится в sprite.userData.key; canvas перерисовывается
 *    только когда этот ключ изменился;
 *  - после загрузки шрифтов (document.fonts) каждый ожидающий спрайт один раз
 *    перерисовывается актуальными данными;
 *  - непереданные в update* поля сохраняют прежние значения (частичное обновление).
 */
import * as THREE from 'three';
import { ERAS } from '@shared/config.js';

/* ───────────────────────────── Константы ───────────────────────────── */

const SCALE = 2; // canvas 2× от логических пикселей
const LABEL_RENDER_ORDER = 30;

const FONT_BODY = '"Manrope Variable", "Manrope", Arial, sans-serif';
const FONT_DISPLAY = '"Unbounded Variable", "Unbounded", "Manrope Variable", sans-serif';

const NBSP = '\u00A0';
const TAU = Math.PI * 2;

// Палитра подписей
const PLATE_RGB = '11, 18, 21'; // #0B1215
const PLATE_ALPHA = 0.86;
const TEXT_MAIN = '#F4F0E6';
const TEXT_SOFT = '#B9C8CB';
const TEXT_SEP = '#7E9196';
const AMBER = '#FFC43D';

// Городской лейбл: логический холст 336×88 → canvas 672×176; мир 2.36×0.618
const CITY_LW = 336;
const CITY_LH = 88;
const CITY_WORLD_W = 2.36;
const CITY_WORLD_H = (CITY_WORLD_W * CITY_LH) / CITY_LW;

// Прогресс-лейбл: логическая ширина 320, высота подстраивается под aspect(width, height)
const PROGRESS_LW = 320;
const PROGRESS_MIN_H = 70;
const PROGRESS_MAX_H = 128;

const PROGRESS_DEFAULTS = {
  title: 'Строительство',
  subtitle: '',
  progress: 0,
  accent: AMBER,
  width: 1.6,
  height: 0.42,
};

/* ───────────────────────────── Числа и цвета ───────────────────────────── */

function finiteNumber(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Целое с разрядами через неразрывный пробел: 140000 → «140 000». */
function formatInt(value) {
  const n = Math.round(finiteNumber(value, 0));
  const digits = String(Math.abs(n));
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += NBSP;
    out += digits[i];
  }
  return (n < 0 ? '-' : '') + out;
}

/** Тариф: 0.16 → «$0,16». */
function formatTariff(value) {
  const v = Math.max(0, finiteNumber(value, 0));
  return '$' + v.toFixed(2).replace('.', ',');
}

function tryParseColor(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    const n = Math.max(0, Math.min(0xffffff, Math.round(input)));
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  if (typeof input === 'string') {
    let s = input.trim();
    if (s.startsWith('#')) s = s.slice(1);
    if (/^[0-9a-f]{3}$/i.test(s)) {
      return {
        r: parseInt(s[0] + s[0], 16),
        g: parseInt(s[1] + s[1], 16),
        b: parseInt(s[2] + s[2], 16),
      };
    }
    if (/^[0-9a-f]{6}$/i.test(s) || /^[0-9a-f]{8}$/i.test(s)) {
      return {
        r: parseInt(s.slice(0, 2), 16),
        g: parseInt(s.slice(2, 4), 16),
        b: parseInt(s.slice(4, 6), 16),
      };
    }
  }
  return null;
}

function colorBytes(input, fallback = AMBER) {
  return tryParseColor(input) || tryParseColor(fallback) || { r: 255, g: 196, b: 61 };
}

function toHex({ r, g, b }) {
  const h = (v) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Любой HEX/число → нормализованный '#rrggbb' (для ключей кэша и rgba). */
function normalizeColor(input, fallback = AMBER) {
  return toHex(colorBytes(input, fallback));
}

/** '#rrggbb' (или число) → 'rgba(r, g, b, a)' в sRGB-байтах. */
function rgba(color, alpha = 1) {
  const { r, g, b } = colorBytes(color);
  const a = clamp01(finiteNumber(alpha, 1));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Линейное смешение двух цветов: t=0 → a, t=1 → b. */
function mixHex(a, b, t = 0.5) {
  const ca = colorBytes(a);
  const cb = colorBytes(b);
  const k = clamp01(finiteNumber(t, 0.5));
  return toHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
  });
}

/* ───────────────────────────── Canvas-хелперы ───────────────────────────── */

function roundRectPath(ctx, x, y, w, h, r) {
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

function fontBody(weight, size) {
  return `${weight} ${size}px ${FONT_BODY}`;
}

function fontDisplay(weight, size) {
  return `${weight} ${size}px ${FONT_DISPLAY}`;
}

/** Обрезать строку многоточием под ширину maxWidth (шрифт уже установлен в ctx). */
function truncateToWidth(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  if (ctx.measureText(ellipsis).width > maxWidth) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = text.slice(0, mid).trimEnd() + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo <= 0 ? ellipsis : text.slice(0, lo).trimEnd() + ellipsis;
}

/**
 * Подобрать размер шрифта под maxWidth (не меньше minSize), при необходимости
 * обрезать многоточием. После вызова ctx.font соответствует выбранному размеру.
 */
function fitLine(ctx, text, { weight = 600, size = 20, family = FONT_BODY, maxWidth = Infinity, minSize = 11 } = {}) {
  const source = String(text ?? '');
  const limit = Math.max(1, finiteNumber(maxWidth, 10000));
  let fs = Math.max(1, finiteNumber(size, 20));
  const min = Math.max(1, Math.min(minSize, fs));

  ctx.font = `${weight} ${fs}px ${family}`;
  let width = ctx.measureText(source).width;
  if (width > limit && width > 0) {
    fs = Math.max(min, fs * (limit / width));
    ctx.font = `${weight} ${fs}px ${family}`;
    width = ctx.measureText(source).width;
  }
  let out = source;
  if (width > limit) {
    out = truncateToWidth(ctx, source, limit);
    width = ctx.measureText(out).width;
  }
  return { text: out, size: fs, width };
}

/**
 * Разложить разноцветную строку (части с собственным цветом/жирностью) в одну
 * линию. Если строка шире maxWidth — пропорционально уменьшает кегль (до minSize).
 */
function layoutRich(ctx, parts, { size, weight = 600, family = FONT_BODY, minSize = 12, maxWidth = Infinity } = {}) {
  const base = Math.max(1, finiteNumber(size, 20));
  const min = Math.max(1, Math.min(minSize, base));
  const build = (s) =>
    parts.map((p) => {
      const pSize = s * (p.scale ?? 1);
      const pWeight = p.weight ?? weight;
      ctx.font = `${pWeight} ${pSize}px ${family}`;
      return {
        text: p.text,
        color: p.color,
        weight: pWeight,
        size: pSize,
        family,
        w: ctx.measureText(p.text).width,
      };
    });

  let s = base;
  let laid = build(s);
  let total = laid.reduce((sum, p) => sum + p.w, 0);
  if (total > maxWidth && total > 0 && Number.isFinite(maxWidth)) {
    s = Math.max(min, base * (maxWidth / total));
    laid = build(s);
    total = laid.reduce((sum, p) => sum + p.w, 0);
  }
  return { parts: laid, width: total, size: s };
}

function drawRich(ctx, laid, x, y) {
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  let cx = x;
  for (const p of laid.parts) {
    ctx.font = `${p.weight} ${p.size}px ${p.family}`;
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, cx, y);
    cx += p.w;
  }
  ctx.textAlign = prevAlign;
  return cx;
}

/**
 * Тёмная полупрозрачная плашка #0B1215 (alpha 0.86) с мягкой тенью, бликом,
 * нижним затемнением и тонкой рамкой (сплошной или пунктирной).
 */
function drawPlate(
  ctx,
  x,
  y,
  w,
  h,
  r,
  { accent = AMBER, alpha = PLATE_ALPHA, borderAlpha = 0.5, lineWidth = 1.5, dashed = false } = {},
) {
  // 1. Тень + заливка
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = `rgba(${PLATE_RGB}, ${alpha})`;
  ctx.fill();
  ctx.restore();

  // 2. Блик сверху и лёгкое затемнение снизу (внутри плашки)
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const sheen = ctx.createLinearGradient(0, y, 0, y + h);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.085)');
  sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  const shade = ctx.createLinearGradient(0, y + h * 0.6, 0, y + h);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.2)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  // 3. Рамка
  ctx.save();
  const inset = lineWidth / 2;
  roundRectPath(ctx, x + inset, y + inset, w - lineWidth, h - lineWidth, Math.max(0.5, r - inset));
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = rgba(accent, borderAlpha);
  if (dashed) {
    ctx.setLineDash([5, 4]);
    ctx.lineCap = 'round';
  }
  ctx.stroke();
  ctx.restore();
}

/* ───────────────────────────── Векторные иконки ───────────────────────────── */

/** Маленькая молния (янтарная, с мягким свечением). h — полная высота в логических px. */
function drawBolt(ctx, cx, cy, h, color = AMBER) {
  ctx.save();
  // Свечение
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, h * 0.95);
  glow.addColorStop(0, rgba(color, 0.42));
  glow.addColorStop(0.55, rgba(color, 0.15));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, h * 0.95, 0, TAU);
  ctx.fill();

  // Силуэт
  const pts = [
    [0.1, -0.5],
    [-0.32, 0.07],
    [-0.05, 0.07],
    [-0.12, 0.5],
    [0.32, -0.08],
    [0.05, -0.08],
  ];
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const px = cx + pts[i][0] * h;
    const py = cy + pts[i][1] * h;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.6, h * 0.11);
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = mixHex(color, '#FFFFFF', 0.35);
  ctx.fill();
  ctx.restore();
}

/** Векторный замок: дужка + корпус с замочной скважиной. size — полная высота. */
function drawLock(ctx, cx, cy, color, size = 20) {
  const bodyW = size * 0.74;
  const bodyH = size * 0.52;
  const bx = cx - bodyW / 2;
  const by = cy - size * 0.06;
  const shackleR = bodyW * 0.31;
  const shackleCy = by + size * 0.02 - shackleR;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Дужка
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.8, size * 0.115);
  ctx.beginPath();
  ctx.moveTo(cx - shackleR, by + 1.5);
  ctx.lineTo(cx - shackleR, shackleCy);
  ctx.arc(cx, shackleCy, shackleR, Math.PI, 0, false);
  ctx.lineTo(cx + shackleR, by + 1.5);
  ctx.stroke();

  // Корпус
  roundRectPath(ctx, bx, by, bodyW, bodyH, size * 0.14);
  ctx.fillStyle = color;
  ctx.fill();

  // Замочная скважина
  const kr = size * 0.075;
  const ky = by + bodyH * 0.4;
  ctx.fillStyle = 'rgba(11, 18, 21, 0.92)';
  ctx.beginPath();
  ctx.arc(cx, ky, kr, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - kr * 0.6, ky);
  ctx.lineTo(cx + kr * 0.6, ky);
  ctx.lineTo(cx + kr * 1.0, ky + kr * 2.1);
  ctx.lineTo(cx - kr * 1.0, ky + kr * 2.1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ───────────────────────────── Общий конструктор спрайта ───────────────────────────── */

function createLabelSprite({ labelType, name, logicalW, logicalH, worldW, worldH, canvasWidth, canvasHeight }) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(canvasWidth));
  canvas.height = Math.max(1, Math.round(canvasHeight));
  const ctx = canvas.getContext('2d');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
    // Подписи — как UI-слой поверх сцены: не тонируются ACES и не растворяются в тумане.
    toneMapped: false,
    fog: false,
  });
  material.name = `label:${labelType}`;

  const sprite = new THREE.Sprite(material);
  sprite.name = name || `label:${labelType}`;
  sprite.scale.set(worldW, worldH, 1);
  sprite.renderOrder = LABEL_RENDER_ORDER;
  sprite.raycast = () => {};

  sprite.userData = {
    kind: 'label',
    labelType,
    canvas,
    ctx,
    texture,
    logicalW,
    logicalH,
    key: '',
  };
  return sprite;
}

/* ───────────────────────────── Ожидание шрифтов ───────────────────────────── */

const pendingFontSprites = new Set();
let fontsHookStarted = false;
let fontsResolved = false;

function waitForLabelFonts() {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  const jobs = [];
  try {
    if (typeof document.fonts.load === 'function') {
      // Явно просим нужные начертания (кириллица + латиница + цифры), чтобы
      // canvas не остался на fallback-шрифте, даже если в DOM их ещё не видно.
      jobs.push(Promise.resolve(document.fonts.load('700 30px "Unbounded Variable"', 'АБВГДЁ abc')).catch(() => {}));
      jobs.push(Promise.resolve(document.fonts.load('600 22px "Manrope Variable"', 'АБВГДЁ abc')).catch(() => {}));
      jobs.push(Promise.resolve(document.fonts.load('800 22px "Manrope Variable"', '0123%')).catch(() => {}));
    }
  } catch {
    /* ignore */
  }
  jobs.push(Promise.resolve(document.fonts.ready).catch(() => {}));
  return Promise.all(jobs);
}

function registerForFontRefresh(sprite) {
  if (fontsResolved) return;
  if (typeof document === 'undefined' || !document.fonts || !document.fonts.ready) {
    fontsResolved = true;
    return;
  }
  pendingFontSprites.add(sprite);
  if (fontsHookStarted) return;
  fontsHookStarted = true;

  waitForLabelFonts().then(() => {
    fontsResolved = true;
    const list = Array.from(pendingFontSprites);
    pendingFontSprites.clear();
    for (const s of list) {
      const ud = s && s.userData;
      if (!ud || ud.disposed) continue;
      // Один раз перерисовываем актуальные данные уже загруженными шрифтами.
      if (typeof ud.redraw === 'function') {
        try {
          ud.redraw();
        } catch {
          /* ignore */
        }
      }
    }
  });
}

/* ───────────────────────────── Городской лейбл ───────────────────────────── */

function normalizeCityState(cityDef, opts, prev) {
  const def = cityDef && typeof cityDef === 'object' ? cityDef : {};
  const o = opts && typeof opts === 'object' ? opts : {};
  const sourceId = String(def.id ?? def.name ?? prev?.sourceId ?? 'city');
  const sameAsPrev = !!prev && prev.sourceId === sourceId;
  const has = (key) => o[key] !== undefined && o[key] !== null;

  const locked = has('locked') ? !!o.locked : prev ? !!prev.locked : false;
  const active = !locked && (has('active') ? !!o.active : prev ? !!prev.active : false);

  const requiresEra =
    def.requiresEra !== undefined
      ? Math.max(0, Math.round(finiteNumber(def.requiresEra, 0)))
      : sameAsPrev
        ? prev.requiresEra
        : 0;
  const cost =
    def.cost !== undefined ? Math.max(0, finiteNumber(def.cost, 0)) : sameAsPrev ? prev.cost : 0;
  const eraName = requiresEra > 0 ? ERAS[requiresEra]?.name || `Эра ${requiresEra}` : '';

  const tariffRaw = has('tariff') ? o.tariff : sameAsPrev ? prev.tariffNum : def.tariff;
  const tariffNum = Math.max(0, finiteNumber(tariffRaw, 0));

  const capFallback = Array.isArray(def.capacities) && def.capacities.length ? def.capacities[0] : 0;
  const capRaw = has('capacityKw') ? o.capacityKw : sameAsPrev ? prev.capacityKw : capFallback;
  const capacityKw = Math.max(0, Math.round(finiteNumber(capRaw, 0)));

  const name = String(def.name ?? (sameAsPrev ? prev.name : 'Город'));
  const accent =
    def.accent !== undefined
      ? normalizeColor(def.accent, AMBER)
      : sameAsPrev
        ? prev.accent
        : AMBER;

  return {
    sourceId,
    name,
    accent,
    requiresEra,
    cost,
    eraName,
    locked,
    active,
    capacityKw,
    tariffNum,
    tariffText: formatTariff(tariffNum),
  };
}

function cityStateKey(s) {
  return [
    s.sourceId,
    s.name,
    s.accent,
    s.requiresEra,
    s.cost,
    s.eraName,
    s.locked ? 1 : 0,
    s.active ? 1 : 0,
    s.capacityKw,
    s.tariffText,
  ].join('\u0001');
}

/** Вторая строка закрытого города: «Закрыт · <эра>» (+ ценник) или «Купить за $…». */
function drawLockedLine(ctx, state, { mutedAccent, left, right, y }) {
  const req = state.requiresEra | 0;
  const cost = Math.max(0, finiteNumber(state.cost, 0));

  if (req > 0) {
    let textRight = right;

    // Небольшой ценник-чип справа, если у города есть стоимость.
    if (cost > 0) {
      const chipText = `$${formatInt(cost)}`;
      const chipSize = 15.5;
      ctx.font = fontBody(700, chipSize);
      const tw = ctx.measureText(chipText).width;
      const chipW = Math.ceil(tw + 18);
      const chipH = 24;
      const chipX = right - chipW;
      const chipY = y - chipH / 2;

      ctx.save();
      roundRectPath(ctx, chipX, chipY, chipW, chipH, 8);
      ctx.fillStyle = rgba(mutedAccent, 0.2);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = rgba(mutedAccent, 0.62);
      ctx.stroke();
      ctx.font = fontBody(700, chipSize);
      ctx.fillStyle = mixHex(mutedAccent, '#F7EBD2', 0.62);
      ctx.textAlign = 'center';
      ctx.fillText(chipText, chipX + chipW / 2, y + 0.5);
      ctx.restore();

      textRight = chipX - 8;
    }

    const parts = [
      { text: 'Закрыт', color: '#AEBABD', weight: 700 },
      { text: ' · ', color: '#76878B', weight: 600 },
      { text: state.eraName, color: '#94A2A5', weight: 600 },
    ];
    const laid = layoutRich(ctx, parts, {
      size: 20,
      weight: 600,
      family: FONT_BODY,
      minSize: 12.5,
      maxWidth: Math.max(40, textRight - left),
    });
    drawRich(ctx, laid, left, y + 0.5);
  } else {
    const parts = [
      { text: 'Купить за ', color: '#A8B5B8', weight: 600 },
      { text: `$${formatInt(cost)}`, color: mixHex(mutedAccent, '#F7EBD2', 0.5), weight: 700 },
    ];
    const laid = layoutRich(ctx, parts, {
      size: 20,
      weight: 600,
      family: FONT_BODY,
      minSize: 12.5,
      maxWidth: right - left,
    });
    drawRich(ctx, laid, left, y + 0.5);
  }
}

function drawCitySprite(sprite) {
  const ud = sprite.userData;
  const { ctx, state, texture } = ud;
  const W = ud.logicalW;
  const H = ud.logicalH;

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';

  const accent = normalizeColor(state.accent, AMBER);
  const locked = !!state.locked;
  const active = !locked && !!state.active;
  const mutedAccent = mixHex(accent, '#5D6C70', 0.62);
  const frameColor = locked ? mutedAccent : accent;

  // Плашка 324×79 (логических) с тенью
  const P = { x: 6, y: 3.5, w: W - 12, h: H - 9, r: 17 };
  drawPlate(ctx, P.x, P.y, P.w, P.h, P.r, {
    accent: frameColor,
    alpha: PLATE_ALPHA,
    borderAlpha: locked ? 0.72 : active ? 0.88 : 0.5,
    lineWidth: 1.5,
    dashed: locked,
  });

  const titleY = P.y + 27.5; // центр строки названия
  const subY = P.y + 57; // центр второй строки
  const left = P.x + 20; // 26
  const right = P.x + P.w - 14; // 316

  // Акцентная полоса слева (только у открытых городов)
  if (!locked) {
    const barW = 3.5;
    const barX = P.x + 8;
    const barY = P.y + 17;
    const barH = P.h - 34;
    ctx.save();
    if (active) {
      ctx.shadowColor = rgba(accent, 0.8);
      ctx.shadowBlur = 7;
    }
    roundRectPath(ctx, barX, barY, barW, barH, barW / 2);
    const barGrad = ctx.createLinearGradient(0, barY, 0, barY + barH);
    barGrad.addColorStop(0, mixHex(accent, '#FFFFFF', 0.35));
    barGrad.addColorStop(1, accent);
    ctx.fillStyle = barGrad;
    ctx.fill();
    ctx.restore();
  }

  // Текст клипуем по внутренней области плашки — ничего не вылезет за рамку
  ctx.save();
  roundRectPath(ctx, P.x + 2, P.y + 2, P.w - 4, P.h - 4, P.r - 2);
  ctx.clip();

  // Замок у закрытого города
  if (locked) {
    drawLock(ctx, left + 7, titleY - 0.5, mixHex(accent, '#C6D0D2', 0.52), 20);
  }

  // Строка 1 — название города (Unbounded 700, 30px, с автоподгонкой)
  const titleX = locked ? left + 23 : left;
  const titleMaxW = Math.max(40, right - titleX - (active ? 27 : 0));
  const titleFit = fitLine(ctx, state.name || 'Город', {
    weight: 700,
    size: 30,
    family: FONT_DISPLAY,
    maxWidth: titleMaxW,
    minSize: 18,
  });
  ctx.fillStyle = locked ? '#BCC7C9' : TEXT_MAIN;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillText(titleFit.text, titleX, titleY + 0.5);
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Активный город — маленькая янтарная молния справа от названия
  if (active) drawBolt(ctx, right - 9, titleY, 19, AMBER);

  // Строка 2
  if (locked) {
    drawLockedLine(ctx, state, { mutedAccent, left, right, y: subY });
  } else {
    const priceColor = mixHex(accent, '#FFFFFF', 0.62);
    const parts = [
      { text: `${state.tariffText}/кВт·ч`, color: priceColor, weight: 700 },
      { text: ' · ', color: TEXT_SEP, weight: 600 },
      { text: `${formatInt(state.capacityKw)}${NBSP}кВт`, color: TEXT_SOFT, weight: 600 },
    ];
    const laid = layoutRich(ctx, parts, {
      size: 21,
      weight: 600,
      family: FONT_BODY,
      minSize: 14,
      maxWidth: right - left,
    });
    drawRich(ctx, laid, left, subY + 0.5);
  }

  ctx.restore(); // clip
  ctx.restore(); // text state

  texture.needsUpdate = true;
  ud.key = cityStateKey(state);
}

/**
 * Создать спрайт-подпись города.
 * @param {object} cityDef элемент CITIES (name, accent, tariff, capacities, requiresEra, cost, …)
 * @param {{locked?: boolean, capacityKw?: number, tariff?: number, active?: boolean}} [opts]
 * @returns {THREE.Sprite}
 */
export function createCityLabel(cityDef, opts = {}) {
  const def = cityDef || {};
  const state = normalizeCityState(def, opts, null);
  const sprite = createLabelSprite({
    labelType: 'city',
    name: `label:city:${state.sourceId}`,
    logicalW: CITY_LW,
    logicalH: CITY_LH,
    worldW: CITY_WORLD_W,
    worldH: CITY_WORLD_H,
    canvasWidth: CITY_LW * SCALE,
    canvasHeight: CITY_LH * SCALE,
  });
  sprite.userData.cityDef = def;
  sprite.userData.cityId = state.sourceId;
  sprite.userData.state = state;
  sprite.userData.redraw = () => drawCitySprite(sprite);
  drawCitySprite(sprite);
  registerForFontRefresh(sprite);
  return sprite;
}

/**
 * Обновить подпись города. Перерисовывает canvas только если изменились данные.
 * Непереданные в opts поля сохраняют прежние значения.
 * @returns {THREE.Sprite}
 */
export function updateCityLabel(sprite, cityDef, opts = {}) {
  if (!sprite || !sprite.userData || sprite.userData.labelType !== 'city') return sprite;
  const ud = sprite.userData;
  if (ud.disposed) return sprite;
  if (cityDef) ud.cityDef = cityDef;
  const next = normalizeCityState(cityDef || ud.cityDef || {}, opts || {}, ud.state || null);
  const key = cityStateKey(next);
  if (key === ud.key) return sprite;
  ud.state = next;
  ud.cityId = next.sourceId;
  drawCitySprite(sprite);
  return sprite;
}

/* ───────────────────────────── Прогресс-лейбл ───────────────────────────── */

function normalizeProgressState(patch, prev) {
  const base = prev || PROGRESS_DEFAULTS;
  const src = patch && typeof patch === 'object' ? patch : {};
  const pick = (key) => (src[key] !== undefined && src[key] !== null ? src[key] : base[key]);

  const title = String(pick('title') ?? '');
  const subtitle = String(pick('subtitle') ?? '');
  const progress = clamp01(finiteNumber(pick('progress'), 0));
  const accent = normalizeColor(pick('accent'), AMBER);
  const width = Math.max(0.25, finiteNumber(pick('width'), PROGRESS_DEFAULTS.width));
  const height = Math.max(0.1, finiteNumber(pick('height'), PROGRESS_DEFAULTS.height));
  const percent = Math.round(progress * 100);

  return { title, subtitle, progress, percent, accent, width, height };
}

function progressStateKey(s) {
  return [s.title, s.subtitle, s.percent, s.accent, s.width, s.height].join('\u0001');
}

function progressLogicalHeight(width, height) {
  const raw = (PROGRESS_LW * height) / Math.max(0.001, width);
  return Math.max(PROGRESS_MIN_H, Math.min(PROGRESS_MAX_H, Math.round(raw)));
}

function drawProgressSprite(sprite) {
  const ud = sprite.userData;
  const { ctx, state, texture } = ud;
  const W = ud.logicalW;
  const H = ud.logicalH;

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';

  const accent = normalizeColor(state.accent, AMBER);

  // Плашка
  const P = { x: 4, y: 3, w: W - 8, h: H - 6, r: 16 };
  drawPlate(ctx, P.x, P.y, P.w, P.h, P.r, {
    accent,
    alpha: PLATE_ALPHA,
    borderAlpha: 0.45,
    lineWidth: 1.25,
  });

  const padX = 16;
  const left = P.x + padX;
  const right = P.x + P.w - padX;
  const innerW = right - left;

  const title = state.title.trim();
  const subtitle = state.subtitle.trim();
  const hasSub = subtitle.length > 0;
  const pctText = `${state.percent}%`;

  // Вертикальная раскладка: [заголовок] + [подзаголовок] + полоса, блок по центру плашки
  const titleSize = 20;
  const subSize = 13.5;
  const lineH = titleSize * 1.05;
  const subH = subSize * 1.1;
  const gapTitle = 2;
  const gapBar = hasSub ? 9 : 10;
  const barH = Math.max(7, Math.min(9, Math.round(H * 0.1)));
  const blockH = lineH + (hasSub ? gapTitle + subH : 0) + gapBar + barH;
  const top = P.y + (P.h - blockH) / 2;
  const titleY = top + lineH / 2;
  const subY = top + lineH + gapTitle + subH / 2;
  const barY = top + lineH + (hasSub ? gapTitle + subH : 0) + gapBar;

  // Текстовая часть
  ctx.save();
  roundRectPath(ctx, P.x + 2, P.y + 2, P.w - 4, P.h - 4, P.r - 2);
  ctx.clip();

  if (hasSub) {
    // Процент справа (акцентным цветом)
    ctx.font = fontBody(800, titleSize);
    const pctW = ctx.measureText(pctText).width;
    ctx.save();
    ctx.fillStyle = accent;
    ctx.shadowColor = rgba(accent, 0.35);
    ctx.shadowBlur = 4;
    ctx.fillText(pctText, right - pctW, titleY + 0.5);
    ctx.restore();

    // Заголовок слева
    if (title) {
      const fit = fitLine(ctx, title, {
        weight: 700,
        size: titleSize,
        family: FONT_BODY,
        maxWidth: Math.max(24, innerW - pctW - 10),
        minSize: 12,
      });
      ctx.fillStyle = TEXT_MAIN;
      ctx.fillText(fit.text, left, titleY + 0.5);
    }

    // Подзаголовок второй мелкой строкой
    const subFit = fitLine(ctx, subtitle, {
      weight: 600,
      size: subSize,
      family: FONT_BODY,
      maxWidth: innerW,
      minSize: 10.5,
    });
    ctx.fillStyle = '#A3B5B9';
    ctx.fillText(subFit.text, left, subY + 0.5);
  } else {
    // Одна строка: «Строительство · 42%» (заголовок + процент акцентом)
    const parts = [];
    if (title) {
      parts.push({ text: title, color: TEXT_MAIN, weight: 700 });
      parts.push({ text: '  ·  ', color: TEXT_SEP, weight: 600 });
    }
    parts.push({ text: pctText, color: accent, weight: 800 });
    const laid = layoutRich(ctx, parts, {
      size: titleSize,
      weight: 600,
      family: FONT_BODY,
      minSize: 12,
      maxWidth: innerW,
    });
    drawRich(ctx, laid, left, titleY + 0.5);
  }
  ctx.restore();

  // Полоса прогресса: трек
  const barX = left;
  const barW = innerW;
  ctx.save();
  roundRectPath(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.stroke();
  ctx.restore();

  // Заливка (0% — пусто, 100% — ровно во всю ширину трека)
  const p = clamp01(state.percent / 100);
  if (p > 0) {
    const fillW = Math.min(barW, Math.max(barH, barW * p));

    ctx.save();
    ctx.shadowColor = rgba(accent, 0.55);
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 0;
    roundRectPath(ctx, barX, barY, fillW, barH, barH / 2);
    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    grad.addColorStop(0, mixHex(accent, '#0B1215', 0.14));
    grad.addColorStop(0.55, accent);
    grad.addColorStop(1, mixHex(accent, '#FFFFFF', 0.3));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Верхний блик заливки
    ctx.save();
    roundRectPath(ctx, barX, barY, fillW, barH, barH / 2);
    ctx.clip();
    const hl = ctx.createLinearGradient(0, barY, 0, barY + barH);
    hl.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    hl.addColorStop(0.5, 'rgba(255, 255, 255, 0.06)');
    hl.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    ctx.fillStyle = hl;
    ctx.fillRect(barX, barY, fillW, barH);
    ctx.restore();
  }

  ctx.restore();

  texture.needsUpdate = true;
  ud.key = progressStateKey(state);
}

/**
 * Создать компактную плашку прогресса (стройка/улучшение).
 * @param {{title?: string, subtitle?: string, progress?: number, accent?: string,
 *          width?: number, height?: number}} [opts]
 *   progress 0..1; width/height — размер в мировых единицах (по умолчанию 1.6×0.42).
 * @returns {THREE.Sprite}
 */
export function createProgressLabel(opts = {}) {
  const state = normalizeProgressState(opts, null);
  const logicalH = progressLogicalHeight(state.width, state.height);
  const sprite = createLabelSprite({
    labelType: 'progress',
    name: 'label:progress',
    logicalW: PROGRESS_LW,
    logicalH,
    worldW: state.width,
    worldH: state.height,
    canvasWidth: PROGRESS_LW * SCALE,
    canvasHeight: logicalH * SCALE,
  });
  sprite.userData.state = state;
  sprite.userData.redraw = () => drawProgressSprite(sprite);
  drawProgressSprite(sprite);
  registerForFontRefresh(sprite);
  return sprite;
}

/**
 * Обновить плашку прогресса. Перерисовывает canvas только при изменении
 * title / subtitle / округлённого процента / accent (или размеров).
 * Непереданные поля сохраняют прежние значения.
 * @returns {THREE.Sprite}
 */
export function updateProgressLabel(sprite, opts = {}) {
  if (!sprite || !sprite.userData || sprite.userData.labelType !== 'progress') return sprite;
  const ud = sprite.userData;
  if (ud.disposed) return sprite;

  const next = normalizeProgressState(opts || {}, ud.state || null);
  const key = progressStateKey(next);
  if (key === ud.key) return sprite;

  // Размеры в мире могли измениться — подгоняем canvas под новый aspect.
  const logicalH = progressLogicalHeight(next.width, next.height);
  const cw = Math.round(PROGRESS_LW * SCALE);
  const ch = Math.round(logicalH * SCALE);
  if (ud.canvas.width !== cw || ud.canvas.height !== ch) {
    ud.canvas.width = cw;
    ud.canvas.height = ch;
  }
  ud.logicalH = logicalH;
  if (sprite.scale.x !== next.width || sprite.scale.y !== next.height) {
    sprite.scale.set(next.width, next.height, 1);
  }

  ud.state = next;
  drawProgressSprite(sprite);
  return sprite;
}

/* ───────────────────────────── Текстовый бейдж (опционально) ───────────────────────────── */

/**
 * Небольшая универсальная плашка с одной строкой текста (подсказки, «+$120» и т.п.).
 * Размер canvas подбирается под текст; world-высота по умолчанию 0.34 (или world-ширина
 * opts.width, тогда высота вычисляется из пропорций).
 *
 * @param {string} text
 * @param {{color?: string, accent?: string, icon?: 'bolt'|'lock'|null, height?: number,
 *          width?: number, display?: boolean, fontSize?: number}} [opts]
 * @returns {THREE.Sprite}
 */
export function createTextBadge(text, opts = {}) {
  const str = String(text ?? '');
  const o = opts && typeof opts === 'object' ? opts : {};
  const color = normalizeColor(o.color ?? TEXT_MAIN, TEXT_MAIN);
  const accent = normalizeColor(o.accent ?? AMBER, AMBER);
  const icon = o.icon === 'bolt' || o.icon === 'lock' ? o.icon : null;
  const display = !!o.display;
  const family = display ? FONT_DISPLAY : FONT_BODY;
  const weight = 700;

  const H = 58; // логическая высота бейджа
  const padX = 19;
  const iconBox = icon ? 24 : 0;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  let fontSize = Math.max(10, finiteNumber(o.fontSize, display ? 18 : 20));
  const maxTextW = 300;
  ctx.font = `${weight} ${fontSize}px ${family}`;
  let textW = ctx.measureText(str).width;
  let shown = str;
  if (textW > maxTextW && textW > 0) {
    fontSize = Math.max(11, fontSize * (maxTextW / textW));
    ctx.font = `${weight} ${fontSize}px ${family}`;
    textW = ctx.measureText(str).width;
    if (textW > maxTextW) {
      shown = truncateToWidth(ctx, str, maxTextW);
      textW = ctx.measureText(shown).width;
    }
  }

  const W = Math.max(64, Math.ceil(padX * 2 + textW + iconBox));
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';

  const P = { x: 4, y: 3, w: W - 8, h: H - 6, r: (H - 6) / 2 };
  drawPlate(ctx, P.x, P.y, P.w, P.h, P.r, {
    accent,
    alpha: PLATE_ALPHA,
    borderAlpha: 0.5,
    lineWidth: 1.5,
  });

  let cx = P.x + padX - 4;
  if (icon === 'bolt') {
    drawBolt(ctx, cx + 8, H / 2, 18, accent);
    cx += iconBox;
  } else if (icon === 'lock') {
    drawLock(ctx, cx + 8, H / 2, accent, 18);
    cx += iconBox;
  }

  ctx.font = `${weight} ${fontSize}px ${family}`;
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillText(shown, cx, H / 2 + 0.5);
  ctx.restore();

  // Мировые размеры
  const worldH = Math.max(0.05, finiteNumber(o.height, 0.34));
  const widthOpt = finiteNumber(o.width, NaN);
  let worldW;
  let worldHeight;
  if (Number.isFinite(widthOpt) && widthOpt > 0) {
    worldW = widthOpt;
    worldHeight = (worldW * H) / W;
  } else {
    worldHeight = worldH;
    worldW = (worldHeight * W) / H;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
    fog: false,
  });
  material.name = 'label:badge';

  const sprite = new THREE.Sprite(material);
  sprite.name = 'label:badge';
  sprite.scale.set(worldW, worldHeight, 1);
  sprite.renderOrder = LABEL_RENDER_ORDER;
  sprite.raycast = () => {};
  sprite.userData = {
    kind: 'label',
    labelType: 'badge',
    canvas,
    ctx,
    texture,
    logicalW: W,
    logicalH: H,
    key: `badge|${shown}|${color}|${accent}|${icon || ''}|${display ? 1 : 0}|${fontSize.toFixed(2)}|${worldW.toFixed(3)}|${worldHeight.toFixed(3)}`,
  };
  return sprite;
}

/* ───────────────────────────── Очистка (опционально) ───────────────────────────── */

/**
 * Освободить ресурсы спрайта-подписи и убрать его из родителя.
 * Не обязателен: disposeObject() из materials.js делает то же самое для одиночного
 * спрайта, т.к. текстуры лейблов не shared.
 */
export function disposeLabel(sprite) {
  if (!sprite) return;
  pendingFontSprites.delete(sprite);
  const ud = sprite.userData;
  if (ud) {
    ud.disposed = true;
    ud.redraw = null;
    if (ud.texture && typeof ud.texture.dispose === 'function') ud.texture.dispose();
  }
  if (sprite.material && typeof sprite.material.dispose === 'function') sprite.material.dispose();
  if (sprite.parent) sprite.parent.remove(sprite);
}
