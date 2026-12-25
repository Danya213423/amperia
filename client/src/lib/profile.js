/**
 * Профиль игрока: localStorage `amperia_profile_v1`.
 * Чистый ESM, без React. Безопасно импортируется в SSR (localStorage трогаем только в браузере).
 */
import { PLAYER_COLORS } from '@shared/config.js';

export const PROFILE_STORAGE_KEY = 'amperia_profile_v1';

const NAME_MAX = 18;
const COMPANY_MAX = 22;
const PLAYER_COLORS_LIST = Array.isArray(PLAYER_COLORS) && PLAYER_COLORS.length ? PLAYER_COLORS : ['#FFC43D'];

const COMPANY_NAMES = [
  'Вольт-Компани',
  'Ампер-Сеть',
  'ЭнергоПоток',
  'Мегаватт-Групп',
  'Фазный Ток',
  'Разряд Индастриз',
  'Ом-Холдинг',
  'Ток-Трейд',
  'Киловатт-Сервис',
  'ЭлектроДрайв',
  'ГигаВатт',
  'Импульс-Энерго',
  'Яркий Вольт',
  'Синус-Корп',
  'Трансформатор Плюс',
  'Заряд-Групп',
  'Плазма-Тех',
  'Ватт-Мастер',
  'Электро-Максимум',
  'Сеть-Гигант',
];

/** UUID v4: crypto.randomUUID → crypto.getRandomValues → Math.random. */
export function generatePlayerId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fallthrough */
  }
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
      return (
        hex.slice(0, 4).join('') +
        '-' +
        hex.slice(4, 6).join('') +
        '-' +
        hex.slice(6, 8).join('') +
        '-' +
        hex.slice(8, 10).join('') +
        '-' +
        hex.slice(10, 16).join('')
      );
    }
  } catch {
    /* fallthrough */
  }
  const rnd = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  const variant = ['8', '9', 'a', 'b'][Math.floor(Math.random() * 4)];
  return `${rnd()}${rnd()}-${rnd()}-4${rnd().slice(1)}-${variant}${rnd().slice(1)}-${rnd()}${rnd()}${rnd()}`;
}

function isValidPlayerId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(value);
}

function randomPlayerName() {
  return `Игрок ${100 + Math.floor(Math.random() * 900)}`;
}

/** Случайное название компании (2..22 символа). */
export function randomCompanyName() {
  return COMPANY_NAMES[Math.floor(Math.random() * COMPANY_NAMES.length)];
}

/** Убирает управляющие символы, схлопывает пробелы, режет по лимиту. */
function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
    .trim();
}

function normalizeColor(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const palette = PLAYER_COLORS_LIST.find((c) => String(c).toUpperCase() === upper);
  if (palette) return palette;
  if (/^#[0-9A-F]{6}$/.test(upper)) return upper;
  if (/^#[0-9A-F]{3}$/.test(upper)) {
    return `#${upper[1]}${upper[1]}${upper[2]}${upper[2]}${upper[3]}${upper[3]}`;
  }
  return null;
}

/** Профиль по умолчанию: «Игрок NNN», «Вольт-Компани», первый цвет палитры. */
export const DEFAULT_PROFILE = Object.freeze({
  playerId: generatePlayerId(),
  name: randomPlayerName(),
  company: 'Вольт-Компани',
  color: PLAYER_COLORS_LIST[0],
});

/**
 * Приводит профиль к валидному виду. Некорректные/пустые поля берутся из `base`.
 * @param {Partial<{playerId:string,name:string,company:string,color:string}>} input
 * @param {{playerId?:string,name?:string,company?:string,color?:string}} [base]
 */
export function sanitizeProfile(input, base = DEFAULT_PROFILE) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base && typeof base === 'object' ? base : DEFAULT_PROFILE;

  let playerId = typeof src.playerId === 'string' ? src.playerId.trim() : '';
  if (!isValidPlayerId(playerId)) {
    playerId = isValidPlayerId(fb.playerId) ? fb.playerId : generatePlayerId();
  }

  let name = cleanText(src.name, NAME_MAX);
  if (name.length < 2) name = cleanText(fb.name, NAME_MAX);
  if (name.length < 2) name = randomPlayerName();

  let company = cleanText(src.company, COMPANY_MAX);
  if (company.length < 2) company = cleanText(fb.company, COMPANY_MAX);
  if (company.length < 2) company = randomCompanyName();

  let color = normalizeColor(src.color);
  if (!color) color = normalizeColor(fb.color);
  if (!color) color = PLAYER_COLORS_LIST[0];

  return { playerId, name, company, color };
}

/** Псевдоним для UI-форм: санитизация ввода профиля. */
export function sanitizeProfileInput(input, base = DEFAULT_PROFILE) {
  return sanitizeProfile(input, base);
}

/** Читает профиль из localStorage; при отсутствии создаёт и сохраняет дефолтный. */
export function loadProfile() {
  let raw = null;
  try {
    if (typeof localStorage !== 'undefined') raw = localStorage.getItem(PROFILE_STORAGE_KEY);
  } catch {
    raw = null;
  }

  if (!raw) {
    const fresh = { ...DEFAULT_PROFILE };
    saveProfile(fresh);
    return fresh;
  }

  try {
    const parsed = JSON.parse(raw);
    const clean = sanitizeProfile(parsed, DEFAULT_PROFILE);
    // Если в хранилище лежал мусор — перезапишем очищенной версией.
    if (JSON.stringify(parsed) !== JSON.stringify(clean)) saveProfile(clean);
    return clean;
  } catch {
    const fresh = { ...DEFAULT_PROFILE };
    saveProfile(fresh);
    return fresh;
  }
}

/** Сохраняет санитизированный профиль; возвращает то, что реально записано. */
export function saveProfile(profile) {
  const clean = sanitizeProfile(profile, DEFAULT_PROFILE);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    /* приватный режим / переполнение / SSR — молча */
  }
  return clean;
}
