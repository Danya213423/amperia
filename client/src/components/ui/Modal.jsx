/**
 * Переиспользуемая модалка «АМПЕРИИ».
 *
 * Портал в document.body, закрытие по Esc и клику по подложке (не по содержимому),
 * блокировка прокрутки body, фокус на модалке при открытии и возврат фокуса при закрытии,
 * ловушка Tab внутри окна, role="dialog" + aria-modal="true".
 *
 * API:
 *   <Modal
 *     open={open}                 // если false — ничего не рендерит
 *     onClose={fn}                // Esc, клик по подложке, крестик
 *     title="Заголовок"           // строка или узел; задаёт aria-labelledby
 *     subtitle="Подзаголовок"     // строка или узел
 *     icon="settings"             // имя иконки из Icon.jsx или готовый узел
 *     width={620}                 // число (px) или CSS-длина; по умолчанию 560px из base.css
 *     footer={<button …>…</button>} // слот подвала (не рендерится, если не передан)
 *     className="modal--x"        // доп. класс на .modal
 *     closeOnBackdrop={true}      // закрывать ли по клику на подложку
 *     ariaLabel="…"               // подпись, если нет title
 *     id="…"                      // id для .modal
 *   >
 *     {children}
 *   </Modal>
 */
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import '../../styles/modals.css';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/* ── Блокировка прокрутки body (со счётчиком ссылок на случай вложенных модалок) ── */
let bodyLockCount = 0;
let bodyLockPrev = null;

function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  if (bodyLockCount === 0) {
    const body = document.body;
    const scrollbar = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    bodyLockPrev = {
      overflow: body.style.overflow,
      paddingRight: body.style.paddingRight,
    };
    if (scrollbar > 0) {
      const current = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${current + scrollbar}px`;
    }
    body.classList.add('is-locked');
  }
  bodyLockCount += 1;
}

function unlockBodyScroll() {
  if (typeof document === 'undefined') return;
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0 && bodyLockPrev) {
    const body = document.body;
    body.classList.remove('is-locked');
    body.style.overflow = bodyLockPrev.overflow;
    body.style.paddingRight = bodyLockPrev.paddingRight;
    bodyLockPrev = null;
  }
}

function getFocusable(root) {
  if (!root) return [];
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.tabIndex < 0 && el.getAttribute('tabindex') !== '0') return false;
    return Boolean(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  });
}

function toCssSize(width) {
  if (width == null || width === '') return undefined;
  return typeof width === 'number' ? `${width}px` : String(width);
}

export function Modal({
  open = false,
  onClose,
  title,
  subtitle,
  icon,
  width,
  children,
  footer,
  className = '',
  closeOnBackdrop = true,
  ariaLabel,
  id,
}) {
  const isOpen = Boolean(open);
  const canClose = typeof onClose === 'function';

  const titleId = useId();
  const modalRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const downOnBackdropRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Esc, ловушка фокуса, блокировка скролла и возврат фокуса — только пока окно открыто.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;

    const modal = modalRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    lockBodyScroll();
    if (modal) modal.focus({ preventScroll: true });

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' || event.key === 'Esc') {
        if (event.isComposing) return;
        if (typeof onCloseRef.current === 'function') {
          // Не даём Esc дойти до игровых обработчиков, пока окно открыто.
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== 'Tab' || !modal) return;

      const items = getFocusable(modal);
      if (items.length === 0) {
        event.preventDefault();
        modal.focus({ preventScroll: true });
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = modal.contains(active);

      if (event.shiftKey) {
        if (!inside || active === first || active === modal) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      unlockBodyScroll();
      if (
        previouslyFocused &&
        previouslyFocused !== document.body &&
        document.contains(previouslyFocused) &&
        typeof previouslyFocused.focus === 'function'
      ) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  const handleBackdropMouseDown = (event) => {
    downOnBackdropRef.current = event.target === event.currentTarget;
  };

  const handleBackdropClick = (event) => {
    const startedOnBackdrop = downOnBackdropRef.current;
    downOnBackdropRef.current = false;
    if (event.target !== event.currentTarget) return;
    if (!closeOnBackdrop || !startedOnBackdrop) return;
    if (typeof onCloseRef.current === 'function') onCloseRef.current();
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const hasTitle = title != null && title !== '' && title !== false;
  const hasSubtitle = subtitle != null && subtitle !== '' && subtitle !== false;
  const hasIcon = icon != null && icon !== false && icon !== '';
  const hasHead = hasTitle || hasSubtitle || hasIcon || canClose;

  const iconNode = hasIcon ? (
    typeof icon === 'string' ? (
      <Icon name={icon} size={22} />
    ) : (
      icon
    )
  ) : null;

  const modalStyle = width != null && width !== '' ? { '--modal-w': toCssSize(width) } : undefined;
  const labelProps = hasTitle
    ? { 'aria-labelledby': titleId }
    : { 'aria-label': ariaLabel || 'Диалоговое окно' };

  const footerNode = footer != null && footer !== false ? footer : null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div
        ref={modalRef}
        id={id}
        className={`modal ${className}`.trim()}
        style={modalStyle}
        role="dialog"
        aria-modal="true"
        {...labelProps}
        tabIndex={-1}
      >
        {hasHead && (
          <header className="modal__head">
            <div className="modal__head-main">
              {iconNode && (
                <span className="modal__icon" aria-hidden="true">
                  {iconNode}
                </span>
              )}
              <div className="modal__heading">
                {hasTitle && (
                  <h2 id={titleId} className="modal__title">
                    {title}
                  </h2>
                )}
                {hasSubtitle && <p className="modal__subtitle">{subtitle}</p>}
              </div>
            </div>
            {canClose && (
              <button
                type="button"
                className="modal__close"
                onClick={() => onCloseRef.current()}
                aria-label="Закрыть окно"
                title="Закрыть (Esc)"
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </header>
        )}

        <div className="modal__body">{children}</div>

        {footerNode !== null && <footer className="modal__foot">{footerNode}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export default Modal;
