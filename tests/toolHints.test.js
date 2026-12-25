import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TOOL_HINTS_STORAGE_KEY,
  dismissToolHint,
  isToolHintDismissed,
  loadDismissedToolHints,
  resetToolHints,
  saveDismissedToolHints,
} from '../client/src/lib/toolHints.js';

function makeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

describe('toolHints — скрытие подсказок об инструментах', () => {
  let storage;

  beforeEach(() => {
    storage = makeStorage();
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('по умолчанию ничего не скрыто', () => {
    expect(loadDismissedToolHints()).toEqual([]);
  });

  it('dismissToolHint скрывает инструмент и сохраняет список', () => {
    expect(dismissToolHint('transformer')).toEqual(['transformer']);
    expect(JSON.parse(storage.getItem(TOOL_HINTS_STORAGE_KEY))).toEqual(['transformer']);
    expect(loadDismissedToolHints()).toEqual(['transformer']);
    expect(dismissToolHint('wire')).toEqual(['transformer', 'wire']);
    expect(dismissToolHint('wire')).toEqual(['transformer', 'wire']); // без дублей
    expect(isToolHintDismissed('wire', loadDismissedToolHints())).toBe(true);
    expect(isToolHintDismissed('mini', loadDismissedToolHints())).toBe(false);
  });

  it('неизвестные инструменты игнорируются', () => {
    expect(dismissToolHint('hacker')).toEqual([]);
    expect(saveDismissedToolHints(['mini', 'bad', 42, null, 'mini', 'demolish'])).toEqual(['mini', 'demolish']);
  });

  it('битый JSON и не-массив в localStorage не роняют загрузку', () => {
    storage.setItem(TOOL_HINTS_STORAGE_KEY, '{oops');
    expect(loadDismissedToolHints()).toEqual([]);
    storage.setItem(TOOL_HINTS_STORAGE_KEY, JSON.stringify({ dismissed: ['steam', 'nope'] }));
    expect(loadDismissedToolHints()).toEqual(['steam']);
    storage.setItem(TOOL_HINTS_STORAGE_KEY, JSON.stringify('string'));
    expect(loadDismissedToolHints()).toEqual([]);
  });

  it('resetToolHints очищает хранилище и возвращает пустой список', () => {
    dismissToolHint('demolish');
    dismissToolHint('plasma');
    expect(loadDismissedToolHints()).toEqual(['demolish', 'plasma']);
    expect(resetToolHints()).toEqual([]);
    expect(storage.getItem(TOOL_HINTS_STORAGE_KEY)).toBeNull();
    expect(loadDismissedToolHints()).toEqual([]);
  });

  it('работает без localStorage (SSR/приватный режим)', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadDismissedToolHints()).toEqual([]);
    expect(dismissToolHint('mini')).toEqual(['mini']);
    expect(resetToolHints()).toEqual([]);
  });
});
