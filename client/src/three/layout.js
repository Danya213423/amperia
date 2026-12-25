import * as THREE from 'three';
import { COLS, ROWS, inBounds } from '@shared/map.js';

/** Размер одной клетки в мировых единицах. */
export const TILE = 1;
export const BOARD_W = COLS * TILE;
export const BOARD_D = ROWS * TILE;
export const BOARD_H = 1.4; // толщина «острова» (вниз от y=0)
export const WIRE_POLE_HEIGHT = 1.35;
export const WIRE_SAG = 0.16;

/** Центр клетки (x,y) в мировых координатах. y мира — вверх. */
export function tileToWorld(x, y, height = 0, target = new THREE.Vector3()) {
  return target.set(x - (COLS - 1) / 2, height, y - (ROWS - 1) / 2);
}

/** Центр клетки в XZ (без создания вектора). */
export function tileToXZ(x, y) {
  return { x: x - (COLS - 1) / 2, z: y - (ROWS - 1) / 2 };
}

/** Мировая точка (x,z) → ближайшая клетка. */
export function worldToTile(wx, wz) {
  const gx = Math.round(wx + (COLS - 1) / 2);
  const gy = Math.round(wz + (ROWS - 1) / 2);
  return { x: gx, y: gy, inBounds: inBounds(gx, gy) };
}

/** Точка на земле (y≈0) → клетка или null, если вне поля. */
export function groundPointToTile(point) {
  if (!point) return null;
  const t = worldToTile(point.x, point.z);
  return t.inBounds ? { x: t.x, y: t.y } : null;
}

/** Границы поля в мировых координатах (для ограничения камеры). */
export const BOARD_BOUNDS = {
  minX: -(COLS * TILE) / 2,
  maxX: (COLS * TILE) / 2,
  minZ: -(ROWS * TILE) / 2,
  maxZ: (ROWS * TILE) / 2,
};

/** Центр поля. */
export function boardCenter(height = 0) {
  return new THREE.Vector3(0, height, 0);
}

/** Расстояние между клетками по манхэттену. */
export function tileDistance(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
