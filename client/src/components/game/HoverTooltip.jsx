import { useLayoutEffect, useRef } from 'react';
import '../../styles/game-build.css';

/**
 * DOM-тултип, следующий за курсором (для сцены Three.js).
 *
 * Пропс (контракт GamePage):
 *   info — { title, subtitle, detail, tone, clientX, clientY } | null
 *          tone: 'amber' | 'cyan' | 'muted' | 'green' (запасные: 'red', 'orange')
 *   null — компонент ничего не рендерит.
 *
 * Позиция: фиксированная, изначально clientX + 16 / clientY + 18; после измерения
 * переворота/клампится к границам вьюпорта в useLayoutEffect (до отрисовки кадра).
 * pointer-events: none, z-index: 55.
 */

const TONES = new Set(['amber', 'cyan', 'muted', 'green', 'red', 'orange']);
const OFFSET_X = 16;
const OFFSET_Y = 18;
const EDGE_PAD = 8;

export function HoverTooltip({ info }) {
  const ref = useRef(null);

  const hasInfo = Boolean(info);
  const title = info && info.title ? String(info.title) : '';
  const subtitle = info && info.subtitle ? String(info.subtitle) : '';
  const detail = info && info.detail ? String(info.detail) : '';
  const tone = info && TONES.has(info.tone) ? info.tone : 'muted';
  const cursorX = info && Number.isFinite(info.clientX) ? info.clientX : 0;
  const cursorY = info && Number.isFinite(info.clientY) ? info.clientY : 0;

  useLayoutEffect(() => {
    if (!hasInfo) return;
    const el = ref.current;
    if (!el) return;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;

    // Справа-снизу от курсора; если не влезает — переворачиваем влево/вверх.
    let left = cursorX + OFFSET_X;
    if (left + w > vw - EDGE_PAD) left = cursorX - OFFSET_X - w;
    left = Math.max(EDGE_PAD, Math.min(left, vw - EDGE_PAD - w));

    let top = cursorY + OFFSET_Y;
    if (top + h > vh - EDGE_PAD) top = cursorY - 14 - h;
    top = Math.max(EDGE_PAD, Math.min(top, vh - EDGE_PAD - h));

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  });

  if (!info) return null;

  return (
    <div
      ref={ref}
      className={`gb-hover gb-hover--${tone}`}
      role="tooltip"
      style={{ left: Math.round(cursorX + OFFSET_X), top: Math.round(cursorY + OFFSET_Y) }}
    >
      <span className="gb-hover__bar" aria-hidden="true" />
      <div className="gb-hover__body">
        {title && <div className="gb-hover__title">{title}</div>}
        {subtitle && <div className="gb-hover__subtitle">{subtitle}</div>}
        {detail && <div className="gb-hover__detail">{detail}</div>}
      </div>
    </div>
  );
}

export default HoverTooltip;
