/**
 * EventFeed — стек последних `limit` событий матча (по умолчанию 3).
 *
 * Новые события сверху. Иконка и цветовой тон зависят от kind:
 * research (sparkles, amber), max (upgrade, amber), city (building, cyan),
 * win (trophy, amber), peak (bolt, orange), info (info, steel).
 * Появление нового элемента анимируется (fade + slide), текст обрезается
 * по 2 строкам с многоточием. Вежливый aria-live для скринридеров.
 */
import Icon from '../ui/Icon.jsx';
import '../../styles/game-top.css';

const KIND_META = {
  research: { icon: 'sparkles', tone: 'amber' },
  max: { icon: 'upgrade', tone: 'amber' },
  city: { icon: 'building', tone: 'cyan' },
  win: { icon: 'trophy', tone: 'amber' },
  peak: { icon: 'bolt', tone: 'orange' },
  info: { icon: 'info', tone: 'steel' },
};
const DEFAULT_META = KIND_META.info;
const MAX_LIMIT = 8;

export function EventFeed({ feed, limit = 3 }) {
  const limitNum = Number(limit);
  const max = Number.isFinite(limitNum) ? Math.max(0, Math.min(MAX_LIMIT, Math.trunc(limitNum))) : 3;

  const list = (Array.isArray(feed) ? feed : []).filter(
    (item) => item && typeof item === 'object' && item.text != null && String(item.text).trim() !== '',
  );

  if (max === 0 || list.length === 0) return null;

  // Последние `max` событий, новые — первыми (сверху стека).
  const items = list.slice(-max).reverse();

  return (
    <div
      className="gt-feed"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label="Лента событий"
    >
      {items.map((ev, index) => {
        const kind = Object.prototype.hasOwnProperty.call(KIND_META, ev.kind) ? ev.kind : 'info';
        const meta = KIND_META[kind] || DEFAULT_META;
        const key = ev.id != null ? String(ev.id) : `gt-ev-${ev.t ?? ''}-${index}-${String(ev.text)}`;

        return (
          <div
            key={key}
            className={`gt-feed__item gt-feed__item--${meta.tone}`}
            data-kind={kind}
          >
            <span className="gt-feed__icon" aria-hidden="true">
              <Icon name={meta.icon} size={13} strokeWidth={2.1} />
            </span>
            <span className="gt-feed__text">{String(ev.text)}</span>
          </div>
        );
      })}
    </div>
  );
}

export default EventFeed;
