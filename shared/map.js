/**
 * Карта мира: сетка 28×18, река из водных клеток и четыре выхода в города.
 * Координаты: x — слева направо (0..COLS-1), y — сверху вниз (0..ROWS-1).
 * Одна и та же карта используется движком, сервером, ботом и 3D-сценой.
 */
import { CITIES, CITY_BY_ID } from './config.js';

export const COLS = 28;
export const ROWS = 18;
export const GRID = { cols: COLS, rows: ROWS };

/** Река: для каждого ряда — две соседние водные клетки. 36 клеток под гидростанции. */
const WATER_ROWS = {
  0: [5, 6],
  1: [5, 6],
  2: [6, 7],
  3: [6, 7],
  4: [6, 7],
  5: [7, 8],
  6: [7, 8],
  7: [7, 8],
  8: [8, 9],
  9: [8, 9],
  10: [8, 9],
  11: [8, 9],
  12: [8, 9],
  13: [9, 10],
  14: [10, 11],
  15: [11, 12],
  16: [12, 13],
  17: [13, 14],
};

export const WATER_TILES = Object.entries(WATER_ROWS).flatMap(([y, xs]) =>
  xs.map((x) => ({ x: Number(x), y: Number(y) })),
);

const WATER_KEYS = new Set(WATER_TILES.map((t) => `${t.x},${t.y}`));

/** Все клетки, занятые выходами в города (включая ещё не купленные). */
export const CITY_TILES = CITIES.map((c) => ({ cityId: c.id, x: c.x, y: c.y }));

export const CITY_TILE_BY_KEY = Object.fromEntries(CITY_TILES.map((t) => [`${t.x},${t.y}`, t.cityId]));

export function tileKey(x, y) {
  return `${x},${y}`;
}

export function inBounds(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < COLS && y >= 0 && y < ROWS;
}

export function isWaterTile(x, y) {
  return WATER_KEYS.has(tileKey(x, y));
}

export function isCityTile(x, y) {
  return Boolean(CITY_TILE_BY_KEY[tileKey(x, y)]);
}

export function getCityAtTile(x, y) {
  const id = CITY_TILE_BY_KEY[tileKey(x, y)];
  return id ? CITY_BY_ID[id] : null;
}

/** Можно ли поставить здание данного типа на клетку (без учёта занятости другими зданиями). */
export function isTerrainBuildable(x, y, buildingType = 'mini') {
  if (!inBounds(x, y)) return false;
  if (isCityTile(x, y)) return false;
  const water = isWaterTile(x, y);
  const hydro = buildingType === 'hydro';
  return hydro ? water : !water;
}

/** Все клетки, доступные для строительства (для подсветки и бота). */
export function getBuildableTiles(buildingType = 'mini') {
  const out = [];
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      if (isTerrainBuildable(x, y, buildingType)) out.push({ x, y });
    }
  }
  return out;
}

export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Трасса кабеля по клеткам: сначала по горизонтали, затем по вертикали.
 * Возвращает массив точек, включая обе конечные. Длина линии = manhattan(a,b).
 */
export function getWirePathTiles(a, b) {
  const pts = [{ x: a.x, y: a.y }];
  const sx = Math.sign(b.x - a.x);
  const sy = Math.sign(b.y - a.y);
  let cx = a.x;
  let cy = a.y;
  while (cx !== b.x) {
    cx += sx;
    pts.push({ x: cx, y: cy });
  }
  while (cy !== b.y) {
    cy += sy;
    pts.push({ x: cx, y: cy });
  }
  return pts;
}

/** Позиция города по id. */
export function getCityTile(cityId) {
  const def = CITY_BY_ID[cityId];
  return def ? { x: def.x, y: def.y } : null;
}
