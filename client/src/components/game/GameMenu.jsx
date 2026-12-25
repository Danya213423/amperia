/**
 * GameMenu — меню паузы во время матча (открывается по Esc / кнопке меню в TopBar).
 *
 * Контракт:
 *   <GameMenu open={menuOpen} onClose={fn} onLeave={fn} mode={gameMode} elapsed={game?.elapsed ?? 0} />
 * - Рендерится через общий `Modal` (`{ open, onClose, title, subtitle, width, children, footer }`).
 * - Настройки (звук, громкость, качество, подсказки) читает/пишет через `settings` / `updateSettings`.
 * - «Правила игры»: закрывает меню и вызывает `setModal('rules')`.
 * - «Покинуть матч»: первый клик — подтверждение, «Выйти» — вызывает `onLeave()` (выход обрабатывает GamePage).
 * - `onClose` и `onLeave` опциональны; в онлайн-режиме показывается пояснение, что матч продолжится без вас.
 */
import { useEffect, useRef, useState } from 'react';
import Modal from '@/components/ui/Modal.jsx';
import Icon from '@/components/ui/Icon.jsx';
import useGameStore from '@/lib/useGameStore.js';
import { formatTime } from '@/lib/format.js';
import '@/styles/game-feedback.css';

const QUALITY_OPTIONS = [
  { value: 'high', label: 'Высокое' },
  { value: 'low', label: 'Низкое' },
];

const SHORTCUTS = [
  { keys: ['ПКМ'], label: 'двигать камеру' },
  { keys: ['Колесо'], label: 'зум' },
  { keys: ['Q', 'E'], label: 'поворот камеры' },
  { keys: ['Home'], label: 'сброс камеры' },
  { keys: ['1', '–', '7'], label: 'инструменты' },
  { keys: ['C'], label: 'кабель' },
  { keys: ['X'], label: 'снос' },
  { keys: ['Esc'], label: 'отмена' },
  { keys: ['U'], label: 'улучшить выбранное' },
  { keys: ['Delete'], label: 'снести выбранное' },
];

const SEG_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

export function GameMenu({
  open = false,
  onClose,
  onLeave,
  mode = null,
  elapsed = 0,
  dismissedHintCount = 0,
  onResetToolHints,
}) {
  const settings = useGameStore((s) => s.settings);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const setModal = useGameStore((s) => s.setModal);

  const [confirmLeave, setConfirmLeave] = useState(false);
  const segRefs = useRef({});

  const isOnline = mode === 'online';
  const isOffline = mode === 'offline';
  const modeLabel = isOnline ? 'Онлайн-матч' : isOffline ? 'Оффлайн-матч' : 'Матч';
  const modeIcon = isOnline ? 'wifi' : isOffline ? 'bot' : 'bolt';

  const sound = settings?.sound !== false;
  const rawVolume = Number(settings?.volume);
  const volume = Number.isFinite(rawVolume) ? Math.min(1, Math.max(0, rawVolume)) : 0.7;
  const quality = settings?.quality === 'low' ? 'low' : 'high';
  const showHints = settings?.showHints !== false;
  const volumePct = Math.round(volume * 100);

  const timeText = formatTime(elapsed);

  // При закрытии меню сбрасываем незавершённое подтверждение выхода.
  useEffect(() => {
    if (!open) setConfirmLeave(false);
  }, [open]);

  const update = (partial) => {
    if (typeof updateSettings === 'function') updateSettings(partial);
  };

  const handleClose = () => {
    if (typeof onClose === 'function') onClose();
  };

  const handleRules = () => {
    handleClose();
    if (typeof setModal === 'function') setModal('rules');
  };

  const handleConfirmLeave = () => {
    setConfirmLeave(false);
    if (typeof onLeave === 'function') onLeave();
  };

  const handleSegKeyDown = (event) => {
    if (!SEG_KEYS.includes(event.key)) return;
    event.preventDefault();
    const next = quality === 'high' ? 'low' : 'high';
    update({ quality: next });
    const node = segRefs.current[next];
    if (node && typeof node.focus === 'function') node.focus();
  };

  const footer = (
    <button type="button" className="btn btn--primary gf-menu__continue" onClick={handleClose}>
      <Icon name="play" size={15} />
      Продолжить игру
    </button>
  );

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Меню матча"
      subtitle="Настройки, управление и выход из матча"
      icon="menu"
      width={580}
      footer={footer}
    >
      <div className="gf-menu">
        {/* Текущий матч: режим + время */}
        <div className="gf-menu__status">
          <span className={`gf-menu__mode gf-menu__mode--${isOnline ? 'online' : 'offline'}`}>
            <Icon name={modeIcon} size={14} />
            {modeLabel}
          </span>
          <span className="gf-menu__time">
            <span className="gf-menu__time-label">Время матча</span>
            <Icon name="clock" size={14} />
            <span className="gf-menu__time-val num">{timeText}</span>
          </span>
        </div>

        {/* Настройки игры */}
        <section className="gf-menu__sec" aria-labelledby="gf-menu-settings-title">
          <h3 className="gf-menu__sec-title" id="gf-menu-settings-title">
            Настройки игры
          </h3>

          <div className="gf-menu__panel">
            <div className="gf-menu__row">
              <div className="gf-menu__row-main">
                <span className="gf-menu__row-label" id="gf-menu-sound-label">
                  Звук
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sound}
                aria-labelledby="gf-menu-sound-label"
                className="gf-switch"
                onClick={() => update({ sound: !sound })}
              />
            </div>

            <div className={`gf-menu__row${sound ? '' : ' is-disabled'}`}>
              <div className="gf-menu__row-main">
                <label className="gf-menu__row-label" htmlFor="gf-menu-volume">
                  Громкость
                </label>
              </div>
              <div className="gf-menu__row-ctrl">
                <input
                  id="gf-menu-volume"
                  type="range"
                  className="gf-range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  disabled={!sound}
                  onChange={(e) => update({ volume: Number(e.target.value) })}
                  aria-valuetext={`${volumePct}%`}
                  style={{ '--gf-range': `${volumePct}%` }}
                />
                <span className="gf-menu__val num" aria-hidden="true">
                  {volumePct}%
                </span>
              </div>
            </div>

            <div className="gf-menu__row">
              <div className="gf-menu__row-main">
                <span className="gf-menu__row-label" id="gf-menu-quality-label">
                  Качество графики
                </span>
              </div>
              <div
                className="gf-seg"
                role="radiogroup"
                aria-labelledby="gf-menu-quality-label"
                onKeyDown={handleSegKeyDown}
              >
                {QUALITY_OPTIONS.map((opt) => {
                  const active = quality === opt.value;
                  return (
                    <button
                      key={opt.value}
                      ref={(node) => {
                        segRefs.current[opt.value] = node;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      className="gf-seg__btn"
                      onClick={() => update({ quality: opt.value })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="gf-menu__row">
              <div className="gf-menu__row-main">
                <span className="gf-menu__row-label" id="gf-menu-hints-label">
                  Подсказки
                </span>
                <span className="gf-menu__row-hint">Карточка текущей цели на карте</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showHints}
                aria-labelledby="gf-menu-hints-label"
                className="gf-switch"
                onClick={() => update({ showHints: !showHints })}
              />
            </div>

            {typeof onResetToolHints === 'function' ? (
              <div className="gf-menu__row">
                <div className="gf-menu__row-main">
                  <span className="gf-menu__row-label" id="gf-menu-tool-hints-label">
                    Подсказки инструментов
                  </span>
                  <span className="gf-menu__row-hint">
                    {dismissedHintCount > 0
                      ? `Скрыто: ${dismissedHintCount}. Закрытые подсказки не показываются снова.`
                      : 'Закрытые крестиком подсказки не показываются снова.'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={onResetToolHints}
                  disabled={!(dismissedHintCount > 0)}
                  title="Снова показывать подсказки выбранных инструментов"
                >
                  Показать снова
                </button>
              </div>
            ) : null}
          </div>
        </section>

        {/* Управление */}
        <section className="gf-menu__sec" aria-labelledby="gf-menu-keys-title">
          <h3 className="gf-menu__sec-title" id="gf-menu-keys-title">
            Управление
          </h3>
          <ul className="gf-menu__keys">
            {SHORTCUTS.map((item) => (
              <li key={item.label} className="gf-menu__key">
                <span className="gf-menu__keyset">
                  {item.keys.map((k, i) =>
                    k === '–' ? (
                      <span key={`dash-${i}`} className="gf-menu__dash" aria-hidden="true">
                        –
                      </span>
                    ) : (
                      <kbd key={k} className="kbd">
                        {k}
                      </kbd>
                    ),
                  )}
                </span>
                <span className="gf-menu__key-label">{item.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Правила */}
        <button type="button" className="btn btn--secondary gf-menu__rules" onClick={handleRules}>
          <Icon name="help" size={16} />
          <span>Правила игры</span>
          <Icon name="arrowRight" size={15} className="gf-menu__rules-arrow" />
        </button>

        {/* Опасная зона: выход из матча */}
        <div className={`gf-menu__danger${confirmLeave ? ' is-confirming' : ''}`}>
          {!confirmLeave ? (
            <>
              <div className="gf-menu__danger-text">
                <span className="gf-menu__danger-title">Покинуть матч</span>
                <span className="gf-menu__danger-sub">
                  {isOnline
                    ? 'Вы выйдете из комнаты. Матч продолжится без вас — результат не попадёт в итоговую таблицу.'
                    : 'Матч остановится, прогресс не сохранится.'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => setConfirmLeave(true)}
              >
                <Icon name="logout" size={15} />
                Покинуть матч
              </button>
            </>
          ) : (
            <>
              <div className="gf-menu__confirm" role="alert">
                <span className="gf-menu__confirm-icon" aria-hidden="true">
                  <Icon name="alert" size={18} />
                </span>
                <div className="gf-menu__confirm-text">
                  <div className="gf-menu__confirm-title">Точно выйти?</div>
                  <p>
                    Прогресс матча не сохранится.
                    {isOnline ? ' Матч продолжится без вас.' : ''}
                  </p>
                </div>
              </div>
              <div className="gf-menu__confirm-actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => setConfirmLeave(false)}
                  autoFocus
                >
                  Остаться
                </button>
                <button type="button" className="btn btn--danger btn--sm" onClick={handleConfirmLeave}>
                  <Icon name="logout" size={14} />
                  Выйти
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default GameMenu;
