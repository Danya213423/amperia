/**
 * ToastHost — глобальный слой уведомлений (toasts из Zustand-стора).
 *
 * Контракт: `<ToastHost />` без пропсов.
 * - На лендинге/в лобби — справа сверху (top: 84px; right: 20px).
 * - В игре (`screen === 'game'`) — по центру снизу над билд-баром (bottom: 126px).
 * - Авто-скрытие делает стор (`addToast` → setTimeout → `dismissToast`); здесь только
 *   полоса-таймер (CSS-анимация от 100% к 0% за `toast.ttl` мс) и кнопка закрытия.
 * - Контейнер `pointer-events: none`, сами тосты — `pointer-events: auto`.
 */
import Icon from '@/components/ui/Icon.jsx';
import useGameStore from '@/lib/useGameStore.js';
import '@/styles/game-feedback.css';

const TYPE_META = {
  info: { tone: 'cyan', icon: 'info', strokeWidth: 1.9 },
  success: { tone: 'green', icon: 'check', strokeWidth: 2.6 },
  error: { tone: 'red', icon: 'alert', strokeWidth: 1.9 },
  warning: { tone: 'amber', icon: 'alert', strokeWidth: 1.9 },
};

const FALLBACK_TTL = 3500;

export function ToastHost() {
  const toasts = useGameStore((s) => s.toasts);
  const dismissToast = useGameStore((s) => s.dismissToast);
  const screen = useGameStore((s) => s.screen);

  const list = Array.isArray(toasts) ? toasts : [];
  const inGame = screen === 'game';

  return (
    <div
      className={`gf-toasts${inGame ? ' gf-toasts--game' : ''}`}
      aria-live="polite"
      aria-atomic="false"
      aria-relevant="additions text"
    >
      {list.map((toast) => {
        if (!toast) return null;
        const type = TYPE_META[toast.type] ? toast.type : 'info';
        const meta = TYPE_META[type];

        const title = toast.title ? String(toast.title) : '';
        const message = toast.message ? String(toast.message) : '';
        if (!title && !message) return null;

        const rawTtl = Number(toast.ttl);
        const hasTimer = Number.isFinite(rawTtl) && rawTtl > 0;
        // Если ttl не задан/некорректный — полоса не рисуется (стор сам скроет тост по умолчанию).
        const ttl = hasTimer ? rawTtl : FALLBACK_TTL;

        return (
          <div
            key={toast.id}
            className={`gf-toast gf-t--${meta.tone} gf-toast--${type}`}
            role="status"
            style={hasTimer ? { '--toast-ttl': `${ttl}ms` } : undefined}
          >
            <span className="gf-toast__icon" aria-hidden="true">
              <Icon name={meta.icon} size={15} strokeWidth={meta.strokeWidth} />
            </span>

            <div className="gf-toast__content">
              {title ? <div className="gf-toast__title">{title}</div> : null}
              {message ? <div className="gf-toast__msg">{message}</div> : null}
            </div>

            <button
              type="button"
              className="gf-toast__close"
              onClick={() => dismissToast?.(toast.id)}
              aria-label="Закрыть уведомление"
              title="Закрыть"
            >
              <Icon name="close" size={13} strokeWidth={2.2} />
            </button>

            {hasTimer ? <span className="gf-toast__timer" aria-hidden="true" /> : null}
          </div>
        );
      })}
    </div>
  );
}

export default ToastHost;
