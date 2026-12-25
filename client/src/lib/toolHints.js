/**
 * Скрытые пользователем подсказки об инструментах (ModeBanner).
 * Хранится в localStorage: если подсказку закрыли крестиком, она больше не появляется
 * при выборе этого инструмента (включая перезагрузку страницы), пока её не сбросят в меню матча.
 */
import { BUILDING_ORDER } from '@shared/config.js';

export const TOOL_HINTS_STORAGE_KEY = 'amperia_tool_hints_v1';
const VALID_TOOLS = new Set([...BUILDING_ORDER, 'wire', 'demolish']);

function normalize(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item === 'string' && VALID_TOOLS.has(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

export function loadDismissedToolHints() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(TOOL_HINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalize(Array.isArray(parsed) ? parsed : parsed?.dismissed);
  } catch {
    return [];
  }
}

export function saveDismissedToolHints(list) {
  const clean = normalize(list);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOOL_HINTS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    /* приватный режим — работает до перезагрузки */
  }
  return clean;
}

export function dismissToolHint(key) {
  if (!VALID_TOOLS.has(key)) return loadDismissedToolHints();
  const current = loadDismissedToolHints();
  if (current.includes(key)) return current;
  return saveDismissedToolHints([...current, key]);
}

export function resetToolHints() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TOOL_HINTS_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return [];
}

export function isToolHintDismissed(key, list) {
  return Array.isArray(list) && list.includes(key);
}
