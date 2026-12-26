/**
 * GREEN ARCHIPELAGO — HUD-док «Поля соседей» и клики по мини-картам.
 *
 * Док появляется в игре, когда в матче есть хотя бы один соперник:
 *   [ Обзор ]  ● Геннадий В.   ● Алиса К.   ● Макс А.
 * Клик по чипу или по карточке в панели «Поля соперников» плавно наводит
 * камеру на участок соседа; повторный клик / «Обзор» возвращает общий вид.
 * Вся вёрстка изолирована префиксом .ga- и не конфликтует со стилями игры.
 */
import { safeColor, shortRivalName } from './slots.js';

const STYLE_ID = 'ga-style';

const CSS = `
.ga-dock {
  position: fixed;
  left: 18px;
  bottom: 18px;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: min(760px, calc(100vw - 36px));
  flex-wrap: wrap;
  pointer-events: none;
  font-family: var(--font-body, "Manrope", "Segoe UI", system-ui, sans-serif);
}
.ga-dock.is-hidden { display: none; }
.ga-chip {
  --ga-c: #ffc43d;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(9, 17, 21, 0.86);
  color: #e9f1f0;
  font: 600 12px/1 var(--font-body, "Manrope", "Segoe UI", system-ui, sans-serif);
  letter-spacing: 0.01em;
  cursor: pointer;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
  transition: border-color .15s ease, box-shadow .15s ease, transform .15s ease, background .15s ease;
  white-space: nowrap;
}
.ga-chip:hover {
  border-color: rgba(255, 255, 255, 0.34);
  background: rgba(16, 28, 33, 0.94);
  transform: translateY(-1px);
}
.ga-chip:focus-visible {
  outline: 2px solid #ffc43d;
  outline-offset: 2px;
}
.ga-chip.is-active {
  border-color: var(--ga-c, #ffc43d);
  background: rgba(24, 34, 34, 0.96);
  box-shadow: 0 0 0 1px var(--ga-c, #ffc43d), 0 6px 20px rgba(0, 0, 0, 0.4);
  color: #ffffff;
}
.ga-chip__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ga-c, #ffc43d);
  box-shadow: 0 0 8px var(--ga-c, #ffc43d);
  flex: none;
}
.ga-chip__label {
  max-width: 132px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ga-chip--all, .ga-chip--main { padding: 0 11px; color: #c6d6d3; }
.ga-chip--all .ga-chip__glyph, .ga-chip--main .ga-chip__glyph { font-size: 13px; line-height: 1; color: #9fb3b0; }
.ga-chip--all.is-active, .ga-chip--main.is-active { color: #ffffff; border-color: rgba(255, 196, 61, 0.85); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35); }
.ga-chip--all.is-active .ga-chip__glyph, .ga-chip--main.is-active .ga-chip__glyph { color: #ffc43d; }
body.ga-active .rv-card { cursor: pointer; }
.ga-toast {
  position: fixed;
  left: 50%;
  bottom: 76px;
  transform: translateX(-50%);
  z-index: 31;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 196, 61, 0.5);
  background: rgba(9, 17, 21, 0.92);
  color: #ffe7b0;
  font: 600 12px/1.2 var(--font-body, "Manrope", "Segoe UI", system-ui, sans-serif);
  pointer-events: none;
  opacity: 0;
  transition: opacity .25s ease;
}
.ga-toast.is-on { opacity: 1; }
@media (max-width: 1500px) {
  .ga-chip:not(.ga-chip--all) .ga-chip__label { display: none; }
  .ga-chip { padding: 0 9px; }
}
@media (max-width: 900px) {
  .ga-dock { display: none; }
}
`;

export function createNeighborDock({ onSelect }) {
  // Идемпотентно: если старая копия осталась — убираем.
  const old = document.getElementById(STYLE_ID);
  if (old) old.remove();
  const oldDock = document.querySelector('.ga-dock');
  if (oldDock) oldDock.remove();

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);

  const dock = document.createElement('div');
  dock.className = 'ga-dock is-hidden';
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', 'Поля соседей: обзор и переход к участку');
  document.body.appendChild(dock);

  let toastEl = null;
  let toastTimer = 0;
  let lastKey = '';
  let lastActive = '';
  let currentCardOrder = [];
  let destroyed = false;

  const showToast = (text) => {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'ga-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('is-on');
    }, 2400);
  };

  const handleDockClick = (e) => {
    const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('.ga-chip') : null;
    if (!btn || !dock.contains(btn)) return;
    const target = btn.getAttribute('data-ga-target');
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof onSelect === 'function') onSelect(target);
  };
  dock.addEventListener('click', handleDockClick);

  // Клик по карточке в панели «Поля соперников» → переход к участку соседа.
  const handleDocClick = (e) => {
    if (destroyed) return;
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (dock.contains(t)) return;
    const card = t.closest('.rv-card');
    if (!card) return;
    const cards = Array.from(document.querySelectorAll('.rv-card'));
    const index = cards.indexOf(card);
    if (index < 0) return;
    const id = currentCardOrder[index];
    if (!id) return;
    if (typeof onSelect === 'function') onSelect(id);
  };
  document.addEventListener('click', handleDocClick, true);

  function rebuild(rivals) {
    dock.textContent = '';
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'ga-chip ga-chip--main';
    main.setAttribute('data-ga-target', 'main');
    main.title = 'Показать моё поле (0)';
    main.setAttribute('aria-label', 'Моё поле: показать мой остров');
    const mainGlyph = document.createElement('span');
    mainGlyph.className = 'ga-chip__glyph';
    mainGlyph.setAttribute('aria-hidden', 'true');
    mainGlyph.textContent = '⌂';
    const mainLabel = document.createElement('span');
    mainLabel.className = 'ga-chip__label';
    mainLabel.textContent = 'Моё поле';
    main.append(mainGlyph, mainLabel);
    dock.appendChild(main);

    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'ga-chip ga-chip--all';
    all.setAttribute('data-ga-target', 'all');
    all.title = 'Показать весь архипелаг (V)';
    all.setAttribute('aria-label', 'Обзор: показать все поля');
    const glyph = document.createElement('span');
    glyph.className = 'ga-chip__glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = '◎';
    const allLabel = document.createElement('span');
    allLabel.className = 'ga-chip__label';
    allLabel.textContent = 'Обзор';
    all.append(glyph, allLabel);
    dock.appendChild(all);

    for (const r of rivals) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ga-chip';
      btn.setAttribute('data-ga-target', r.id);
      const color = safeColor(r.color);
      btn.style.setProperty('--ga-c', color);
      const label = shortRivalName(r.name);
      btn.title = `${r.name || 'Соперник'}${r.company ? ` — ${r.company}` : ''} · участок ${r.slotLabel || ''} (клик — навести камеру)`;
      btn.setAttribute('aria-label', `Показать участок: ${label}`);
      const dot = document.createElement('span');
      dot.className = 'ga-chip__dot';
      dot.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'ga-chip__label';
      text.textContent = label;
      btn.append(dot, text);
      dock.appendChild(btn);
    }
  }

  function applyActive(activeTarget) {
    for (const btn of dock.querySelectorAll('.ga-chip')) {
      const isActive = btn.getAttribute('data-ga-target') === activeTarget;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  return {
    /**
     * @param {{ rivals: Array<{id:string,name:string,color:string,slotLabel?:string}>, cardOrder: string[], activeTarget?: string }} state
     */
    update(state) {
      if (destroyed) return;
      const rivals = Array.isArray(state && state.rivals) ? state.rivals : [];
      const cardOrder = Array.isArray(state && state.cardOrder) ? state.cardOrder : [];
      const activeTarget = (state && state.activeTarget) || 'all';
      currentCardOrder = cardOrder;
      const key = rivals.map((r) => `${r.id}|${r.name || ''}|${r.color || ''}|${r.slotLabel || ''}`).join('~');
      if (key !== lastKey) {
        lastKey = key;
        rebuild(rivals);
      }
      if (activeTarget !== lastActive) {
        lastActive = activeTarget;
        applyActive(activeTarget);
      }
    },

    setVisible(visible) {
      if (destroyed) return;
      dock.classList.toggle('is-hidden', !visible);
    },

    toast(text) {
      if (!destroyed) showToast(text);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      dock.removeEventListener('click', handleDockClick);
      document.removeEventListener('click', handleDocClick, true);
      dock.remove();
      style.remove();
      if (toastEl) toastEl.remove();
      if (toastTimer) clearTimeout(toastTimer);
      toastEl = null;
      currentCardOrder = [];
    },

    get element() {
      return dock;
    },
  };
}

export default createNeighborDock;
