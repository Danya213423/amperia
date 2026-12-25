/**
 * Форматирование чисел/времени для русского интерфейса.
 * Чистый ESM, без React и без зависимостей от DOM.
 * Везде, где нужен пробел-разделитель, используется неразрывный пробел (U+00A0).
 */

const NBSP = '\u00A0';

function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Вставляет неразрывные пробелы между разрядами: '1000000' → '1 000 000'. */
function groupThousands(intString) {
  const s = String(intString);
  if (s.length <= 3) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += NBSP;
    out += s[i];
  }
  return out;
}

/** Число с фиксированным количеством знаков, русская запятая, разряды через NBSP. */
function fixedNumber(value, decimals) {
  const n = toNumber(value);
  const abs = Math.abs(n);
  const fixed = abs.toFixed(decimals);
  const dot = fixed.indexOf('.');
  const intPart = dot === -1 ? fixed : fixed.slice(0, dot);
  const fracPart = dot === -1 ? '' : fixed.slice(dot + 1);
  let out = groupThousands(intPart);
  if (fracPart) out += ',' + fracPart;
  if (n < 0 && Number(fixed) !== 0) out = '-' + out;
  return out;
}

/** Убирает хвостовые нули дробной части: '1,50' → '1,5', '2,00' → '2'. */
function trimDecimals(str) {
  if (!str.includes(',')) return str;
  return str.replace(/(,\d*?)0+$/, '$1').replace(/,$/, '');
}

/** '12,0' → '12'. */
function trimTrailingZero(str) {
  return str.endsWith(',0') ? str.slice(0, -2) : str;
}

/** Компактная запись положительной величины: 1 000 000 → '1,0 млн', 7 500 → '7,5 тыс.'. */
function compactMagnitude(abs) {
  if (abs >= 999_950_000) {
    return fixedNumber(abs / 1_000_000_000, 1) + NBSP + 'млрд';
  }
  if (abs >= 999_500) {
    return fixedNumber(abs / 1_000_000, 1) + NBSP + 'млн';
  }
  if (abs >= 1_000) {
    const thousands = abs / 1_000;
    const decimals = thousands >= 100 ? 0 : 1;
    let s = fixedNumber(thousands, decimals);
    if (decimals === 1) s = trimTrailingZero(s);
    return s + NBSP + 'тыс.';
  }
  return groupThousands(String(Math.round(abs)));
}

/**
 * Деньги: `$1 000 000` или компактно `$1,0 млн` / `$250 тыс.`.
 * @param {number} n
 * @param {{compact?: boolean}} [options]
 */
export function formatMoney(n, { compact = false } = {}) {
  const v = toNumber(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (compact) {
    if (abs < 0.5) return '$0';
    return sign + '$' + compactMagnitude(abs);
  }
  const rounded = Math.round(abs);
  return (v < 0 && rounded !== 0 ? '-' : '') + '$' + groupThousands(String(rounded));
}

/** Компактные деньги: `$1,0 млн`, `$250 тыс.`, `$7,5 тыс.`. */
export function formatMoneyCompact(n) {
  return formatMoney(n, { compact: true });
}

/** Псевдоним компактных денег (упоминается в контракте). */
export function formatMoneyShort(n) {
  return formatMoney(n, { compact: true });
}

/**
 * Мощность: `1 250 кВт`; при ≥ 10 000 — компактно `12,4 тыс. кВт`, `250 тыс. кВт`.
 */
export function formatKw(n) {
  const v = toNumber(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 999_950_000) {
    return sign + fixedNumber(abs / 1_000_000_000, 1) + NBSP + 'млрд' + NBSP + 'кВт';
  }
  if (abs >= 999_500) {
    return sign + fixedNumber(abs / 1_000_000, 1) + NBSP + 'млн' + NBSP + 'кВт';
  }
  if (abs >= 10_000) {
    const thousands = abs / 1_000;
    const decimals = thousands >= 100 ? 0 : 1;
    let s = fixedNumber(thousands, decimals);
    if (decimals === 1) s = trimTrailingZero(s);
    return sign + s + NBSP + 'тыс.' + NBSP + 'кВт';
  }
  const rounded = Math.round(abs);
  return (v < 0 && rounded !== 0 ? '-' : '') + groupThousands(String(rounded)) + NBSP + 'кВт';
}

/**
 * Всегда компактная мощность для тесных мест: 1 250 → `1,25 тыс. кВт`, 12 400 → `12,4 тыс. кВт`.
 */
export function formatKwCompact(n) {
  const v = toNumber(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 999_950_000) {
    return sign + fixedNumber(abs / 1_000_000_000, 1) + NBSP + 'млрд' + NBSP + 'кВт';
  }
  if (abs >= 999_500) {
    return sign + fixedNumber(abs / 1_000_000, 1) + NBSP + 'млн' + NBSP + 'кВт';
  }
  if (abs >= 1_000) {
    const thousands = abs / 1_000;
    const decimals = thousands >= 100 ? 0 : thousands >= 10 ? 1 : 2;
    let s = fixedNumber(thousands, decimals);
    if (decimals > 0) s = trimDecimals(s);
    return sign + s + NBSP + 'тыс.' + NBSP + 'кВт';
  }
  const rounded = Math.round(abs);
  return (v < 0 && rounded !== 0 ? '-' : '') + groupThousands(String(rounded)) + NBSP + 'кВт';
}

/**
 * Доход в секунду: `$12,4/с`, `$1,2/с`, `$0,12/с`.
 */
export function formatRate(n) {
  const v = toNumber(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  let amount;
  if (abs >= 999_500) {
    amount = sign + '$' + compactMagnitude(abs);
  } else if (abs >= 100) {
    amount = sign + '$' + groupThousands(String(Math.round(abs)));
  } else if (abs >= 10) {
    amount = sign + '$' + trimDecimals(fixedNumber(abs, 1));
  } else if (abs >= 1) {
    amount = sign + '$' + trimDecimals(fixedNumber(abs, 2));
  } else if (abs > 0) {
    let s = fixedNumber(abs, 2);
    if (s === '0,00') s = fixedNumber(abs, 3);
    if (s === '0,000') s = fixedNumber(abs, 4);
    s = trimDecimals(s);
    if (s === '0') return '$0/с';
    amount = sign + '$' + s;
  } else {
    amount = '$0';
  }
  return amount + '/с';
}

/** Время матча: `MM:SS` (минуты могут быть больше 59). */
export function formatTime(sec) {
  const total = Math.max(0, Math.floor(toNumber(sec)));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/** Тариф: `$0,12/кВт·ч`. */
export function formatTariff(t) {
  const v = toNumber(t);
  const sign = v < 0 ? '-' : '';
  return sign + '$' + fixedNumber(Math.abs(v), 2) + '/кВт·ч';
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** Уровень римскими цифрами: 1 → `I`, 5 → `V`; 0/вне диапазона → `—`. */
export function formatLevel(level) {
  const n = Math.round(toNumber(level));
  if (n >= 1 && n <= ROMAN.length) return ROMAN[n - 1];
  return '—';
}

/**
 * Проценты. По умолчанию доля 0..1 → проценты (0.82 → '82%'), но значения > 1
 * считаются уже процентами (35 → '35%'). Можно задать явно `{ fraction: true|false }`.
 */
export function formatPercent(n, options = {}) {
  const v = toNumber(n);
  const fraction = options && typeof options.fraction === 'boolean' ? options.fraction : Math.abs(v) <= 1;
  const pct = fraction ? v * 100 : v;
  const rounded = Math.round(pct);
  if (Math.abs(pct - rounded) < 0.05) return `${rounded === 0 ? 0 : rounded}%`;
  return fixedNumber(pct, 1) + '%';
}

/**
 * Русская форма слова для числа: plural(5, ['секунда','секунды','секунд']) → 'секунд'.
 */
export function plural(n, forms) {
  const list = Array.isArray(forms) ? forms : [];
  const pick = (i) => (list[i] !== undefined ? list[i] : list[list.length - 1] ?? '');
  const num = Math.abs(Math.trunc(toNumber(n)));
  const mod10 = num % 10;
  const mod100 = num % 100;
  if (mod10 === 1 && mod100 !== 11) return pick(0);
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return pick(1);
  return pick(2);
}

/** Длительность словами: 125 → `2 минуты 5 секунд`, 3600 → `1 час`. */
export function formatDuration(sec) {
  const total = Math.ceil(Math.max(0, toNumber(sec)));
  if (total < 60) {
    return `${total}${NBSP}${plural(total, ['секунда', 'секунды', 'секунд'])}`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    let out = `${hours}${NBSP}${plural(hours, ['час', 'часа', 'часов'])}`;
    if (minutes > 0) out += ` ${minutes}${NBSP}${plural(minutes, ['минута', 'минуты', 'минут'])}`;
    return out;
  }
  let out = `${minutes}${NBSP}${plural(minutes, ['минута', 'минуты', 'минут'])}`;
  if (seconds > 0) out += ` ${seconds}${NBSP}${plural(seconds, ['секунда', 'секунды', 'секунд'])}`;
  return out;
}

/** Множитель: `×2`, `×1,5`, `×4`. */
export function formatMultiplier(n) {
  const v = toNumber(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  let s = fixedNumber(abs, 2);
  s = trimDecimals(s);
  return `×${sign}${s}`;
}

/** Число с разрядами (целое, округляется) — вспомогательный хелпер для UI. */
export function formatNumber(n) {
  const v = toNumber(n);
  const rounded = Math.round(Math.abs(v));
  return (v < 0 && rounded !== 0 ? '-' : '') + groupThousands(String(rounded));
}
