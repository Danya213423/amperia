/**
 * GREEN ARCHIPELAGO — конфигурация мода «Зелёный архипелаг».
 *
 * Мир игры не меняется: движок, баланс, сервер и протокол остаются прежними.
 * Мод работает только на клиенте:
 *   1) перерисовывает траву и окружение основного острова;
 *   2) строит рядом с основным островом 3D-участки соперников (до трёх),
 *      используя те же снапшоты snapshot.empires, что и мини-карты HUD.
 */
import { COLS, ROWS } from '@shared/map.js';

export const MOD_ID = 'green-archipelago';
export const MOD_VERSION = '1.0.1';

/** Размер игрового поля в мировых единицах (1 клетка = 1). */
export const BOARD_W = COLS; // 28
export const BOARD_D = ROWS; // 18

/**
 * Слоты участков вокруг основного острова.
 * Видимая плита острова чуть шире поля (бортик ~0.9), поэтому зазор между
 * плитами — около 1.4 мировых единиц.
 */
export const SLOT_RIGHT = { x: 31.4, z: 0 };
export const SLOT_LEFT = { x: -31.4, z: 0 };
export const SLOT_NEAR = { x: 0, z: 21.3 };

/** Порядок, в котором соперники занимают участки: справа → слева → спереди. */
export const NEIGHBOR_SLOTS = [
  { key: 'right', label: 'справа', ...SLOT_RIGHT },
  { key: 'left', label: 'слева', ...SLOT_LEFT },
  { key: 'near', label: 'передний план', ...SLOT_NEAR },
];

/** Полуразмеры острова с учётом бортика (для расчёта кадра камеры). */
export const ISLAND_HALF_X = 14.95;
export const ISLAND_HALF_Z = 9.95;

/** Палитра «зелёного архипелага» для нижней подложки-стола. */
export const TABLE_TINT = '#182a22';

/** Ключ localStorage, которым можно выключить автоперелёт камеры. */
export const STORAGE_AUTOFIT = 'amperia_ga_autofit_v1';

/** Цвета интерфейсных чипов/бейджей по умолчанию. */
export const DEFAULT_ACCENT = '#FFC43D';
