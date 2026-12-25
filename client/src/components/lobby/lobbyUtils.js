/**
 * Общие константы и хелперы лобби «АМПЕРИИ».
 * Чистый ESM без React — можно использовать в любом компоненте лобби.
 */
import { plural } from '../../lib/format.js';

export const MAX_PLAYERS_FALLBACK = 4;
export const MAX_CREATE_BOTS = 3;
export const ROOM_NAME_MAX = 28;
export const CHAT_MAX = 200;

/** Человекочитаемые названия сложности ботов (easy / normal / hard). */
export const DIFFICULTIES = [
  {
    id: 'easy',
    label: 'Новичок',
    hint: 'Спокойный темп: боты осторожничают и позже выходят в лидеры.',
  },
  {
    id: 'normal',
    label: 'Деловой',
    hint: 'Ровная игра: боты строят сеть в разумном темпе и не дают расслабиться.',
  },
  {
    id: 'hard',
    label: 'Магнат',
    hint: 'Жёсткая гонка: боты быстро растут, давят темпом и не прощают пауз.',
  },
];

export const DIFFICULTY_LABEL = { easy: 'Новичок', normal: 'Деловой', hard: 'Магнат' };

export function normalizeDifficulty(value) {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

export function difficultyLabel(value) {
  return DIFFICULTY_LABEL[normalizeDifficulty(value)];
}

export function difficultyHint(value) {
  const id = normalizeDifficulty(value);
  const found = DIFFICULTIES.find((item) => item.id === id);
  return found ? found.hint : '';
}

/** Статусы комнаты из контракта: waiting | playing | ended. */
export const ROOM_STATUS = {
  waiting: { label: 'Ожидание', badge: 'lobby-status--waiting' },
  playing: { label: 'Идёт игра', badge: 'lobby-status--playing' },
  ended: { label: 'Завершена', badge: 'lobby-status--ended' },
};

export function statusInfo(status) {
  return ROOM_STATUS[status] || ROOM_STATUS.waiting;
}

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** «2 игрока», «1 игрок», «5 игроков». */
export function playersLabel(n) {
  const count = Math.max(0, Math.trunc(Number(n) || 0));
  return `${count} ${plural(count, ['игрок', 'игрока', 'игроков'])}`;
}

/** «1 бот», «2 бота», «5 ботов». */
export function botsLabel(n) {
  const count = Math.max(0, Math.trunc(Number(n) || 0));
  return `${count} ${plural(count, ['бот', 'бота', 'ботов'])}`;
}

/** Первая буква имени для аватара (корректно для суррогатных пар). */
export function initialOf(name) {
  const text = String(name ?? '').trim();
  if (!text) return '?';
  return Array.from(text)[0].toUpperCase();
}

/** Допустимый hex-цвет или запасной вариант. */
export function safeColor(color, fallback = '#FFC43D') {
  const raw = typeof color === 'string' ? color.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

/** Тёмный или светлый текст поверх цветной плашки — по яркости фона. */
export function contrastText(color) {
  const raw = String(color ?? '').trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return '#0d1214';
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.56 ? '#0d1214' : '#f4f0e6';
}

/** Время сообщения чата: «14:07». */
export function formatClock(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const date = new Date(n);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** ISO-строка для <time dateTime> (или undefined, если время некорректно). */
export function isoTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const date = new Date(n);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export { plural };
