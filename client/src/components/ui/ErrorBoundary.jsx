/**
 * ErrorBoundary — «предохранитель» интерфейса «АМПЕРИИ».
 *
 * Ловит ошибки рендера дочернего дерева и показывает тёмную заглушку «Что-то замкнуло»
 * с кнопками «Перезагрузить» и «На главную» вместо белого экрана.
 *
 * Пропсы:
 *   scope    — метка для console.error (например, 'screen:game', 'overlays').
 *   silent   — если true, при ошибке ничего не рендерит (для оверлеев: пусть пропадут
 *              тосты/модалка, но экран останется жив).
 *   children — защищаемое поддерево.
 */
import { Component } from 'react';
import { useGameStore } from '@/lib/useGameStore.js';

/* Стили только для заглушки: опираются на токены tokens.css и классы кнопок base.css. */
const FALLBACK_CSS = `
.eb {
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding: var(--sp-6, 24px);
  overflow: hidden;
  color: var(--text, #f4f0e6);
  font-family: var(--font-body, 'Manrope Variable', system-ui, sans-serif);
  background:
    radial-gradient(60% 46% at 50% 0%, rgba(255, 196, 61, 0.11), transparent 72%),
    linear-gradient(180deg, var(--bg-1, #0d1417) 0%, var(--bg-0, #080c0e) 74%);
}
.eb::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.035) 1px, transparent 1px);
  background-size: 48px 48px;
  -webkit-mask-image: radial-gradient(72% 64% at 50% 42%, #000 0%, transparent 78%);
  mask-image: radial-gradient(72% 64% at 50% 42%, #000 0%, transparent 78%);
}
.eb__card {
  position: relative;
  width: min(560px, 100%);
  padding: clamp(24px, 4vw, 40px);
  border: 1px solid var(--line-strong, rgba(255, 255, 255, 0.15));
  border-radius: var(--r-lg, 22px);
  background: var(--panel, rgba(15, 23, 27, 0.88));
  box-shadow: var(--shadow-lg, 0 28px 70px rgba(0, 0, 0, 0.5)), var(--inset-top, inset 0 1px 0 rgba(255, 255, 255, 0.06));
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  animation: eb-rise 420ms var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) both;
}
.eb__card::before {
  content: '';
  position: absolute;
  top: -1px;
  left: clamp(24px, 4vw, 40px);
  width: 64px;
  height: 2px;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--amber, #ffc43d), transparent);
}
.eb__mark {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: var(--r-md, 14px);
  border: 1px solid var(--line-amber, rgba(255, 196, 61, 0.38));
  background: var(--amber-dim, rgba(255, 196, 61, 0.13));
  color: var(--amber, #ffc43d);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.eb__eyebrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: var(--sp-5, 20px);
  font-size: 0.7rem;
  font-weight: 800;
  line-height: 1.4;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--amber, #ffc43d);
}
.eb__code {
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-xs, 6px);
  background: rgba(0, 0, 0, 0.25);
  color: var(--text-dim, #6b787d);
  font-family: var(--font-mono, ui-monospace, 'SFMono-Regular', monospace);
  font-size: 0.66rem;
  letter-spacing: 0.12em;
  white-space: nowrap;
}
.eb__title {
  margin: var(--sp-3, 12px) 0 0;
  font-family: var(--font-display, 'Unbounded Variable', sans-serif);
  font-size: clamp(1.75rem, 4.4vw, 2.5rem);
  font-weight: 700;
  line-height: 1.06;
  letter-spacing: -0.03em;
  color: var(--text, #f4f0e6);
  text-wrap: balance;
}
.eb__text {
  margin: var(--sp-3, 12px) 0 0;
  max-width: 46ch;
  font-size: var(--fs-body, 0.95rem);
  line-height: 1.6;
  color: var(--text-muted, #a3aeb2);
}
.eb__detail {
  margin: var(--sp-5, 20px) 0 0;
  padding: 10px 12px;
  max-height: 92px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-sm, 8px);
  background: rgba(0, 0, 0, 0.28);
  color: var(--text-dim, #6b787d);
  font-family: var(--font-mono, ui-monospace, 'SFMono-Regular', monospace);
  font-size: 0.74rem;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.eb__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-3, 12px);
  margin-top: var(--sp-8, 32px);
}
.eb__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2, 8px) var(--sp-4, 16px);
  margin-top: var(--sp-6, 24px);
  padding-top: var(--sp-4, 16px);
  border-top: 1px solid var(--line);
  font-size: 0.66rem;
  font-weight: 800;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-dim, #6b787d);
}
.eb__status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.eb__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--red, #ff6b5e);
  box-shadow: 0 0 0 4px var(--red-dim, rgba(255, 107, 94, 0.14));
}
@keyframes eb-rise {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (max-width: 520px) {
  .eb__actions .btn {
    flex: 1 1 100%;
  }
  .eb__eyebrow {
    align-items: flex-start;
    flex-direction: column;
  }
}
@media (prefers-reduced-motion: reduce) {
  .eb__card {
    animation: none;
  }
}
`;

function BoltIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="26"
      height="26"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 2.5 5 13.5h5.6L9.8 21.5 19 10.5h-5.9L13 2.5Z" />
    </svg>
  );
}

function ReloadIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 11a8 8 0 1 0-2.3 6.3" />
      <path d="M20 4.5V11h-6.2" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 10.8 12 3.8l8.5 7" />
      <path d="M5.5 9.6V20h13V9.6" />
      <path d="M10 20v-5.4h4V20" />
    </svg>
  );
}

function ErrorFallback({ error, onReload, onHome }) {
  const rawMessage = error && error.message ? String(error.message).trim() : '';
  const detail = rawMessage ? rawMessage.slice(0, 240) : '';

  return (
    <div className="eb" role="alert" aria-live="assertive">
      <style>{FALLBACK_CSS}</style>
      <div className="eb__card">
        <div className="eb__mark" aria-hidden="true">
          <BoltIcon />
        </div>

        <div className="eb__eyebrow">
          <span>Аварийный режим</span>
          <span className="eb__code">ERR · RENDER</span>
        </div>

        <h1 className="eb__title">Что-то замкнуло</h1>

        <p className="eb__text">
          Экран столкнулся с непредвиденной ошибкой. Перезагрузите страницу, чтобы продолжить, или
          вернитесь на главную.
        </p>

        {detail ? (
          <pre className="eb__detail" tabIndex={0} aria-label="Технические детали ошибки">
            {detail}
          </pre>
        ) : null}

        <div className="eb__actions">
          <button type="button" className="btn btn--primary btn--lg" onClick={onReload}>
            <ReloadIcon />
            Перезагрузить
          </button>
          <button type="button" className="btn btn--secondary btn--lg" onClick={onHome}>
            <HomeIcon />
            На главную
          </button>
        </div>

        <div className="eb__foot">
          <span className="eb__status">
            <span className="eb__dot" aria-hidden="true" />
            АМПЕРИЯ · контур защиты
          </span>
          <span>UI fault</span>
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.handleReload = this.handleReload.bind(this);
    this.handleHome = this.handleHome.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error: error instanceof Error ? error : new Error(String(error || 'Неизвестная ошибка')) };
  }

  componentDidCatch(error, info) {
    const scope = this.props.scope ? `:${this.props.scope}` : '';
    // Единственное место, где ошибка должна попасть в консоль разработчика.
    console.error(`[ErrorBoundary${scope}]`, error, info?.componentStack || '');
  }

  handleReload() {
    try {
      window.location.reload();
    } catch {
      /* ignore: в нестандартном окружении reload может быть недоступен */
    }
  }

  handleHome() {
    // Сбрасываем навигацию в landing до перезагрузки: даже если reload не сработает,
    // приложение вернётся на главную (стор при этом переживёт ошибку экрана).
    try {
      const store = useGameStore.getState();
      if (typeof store.setModal === 'function') store.setModal(null);
      if (typeof store.goLanding === 'function') store.goLanding();
      else if (typeof store.setScreen === 'function') store.setScreen('landing');
    } catch {
      /* стор может быть в невалидном состоянии — перезагрузка всё равно поможет */
    }
    this.handleReload();
  }

  render() {
    if (this.state.error) {
      if (this.props.silent) return null;
      return <ErrorFallback error={this.state.error} onReload={this.handleReload} onHome={this.handleHome} />;
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
