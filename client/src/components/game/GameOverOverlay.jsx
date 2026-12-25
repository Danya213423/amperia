/**
 * АМПЕРИЯ — финальный оверлей матча (GameOverOverlay).
 *
 * Полноэкранный слой поверх игры: янтарное свечение, CSS-конфетти и искры,
 * подиум с итогами всех игроков, мини-статистика и действия
 * (реванш / лобби / главная). Онлайн-режим учитывает права хоста.
 *
 * API:
 *   <GameOverOverlay
 *     snapshot={game}
 *     mode={'online' | 'offline'}
 *     isHost={boolean}
 *     selfId={profile.playerId}
 *     onRematch={fn}
 *     onBackToLobby={fn}
 *     onExitToMenu={fn}
 *   />
 */
import { useEffect, useId, useMemo, useRef } from 'react';
import { ERAS } from '@shared/config.js';
import {
  formatKw,
  formatMoney,
  formatNumber,
  formatRate,
  formatTime,
  plural,
} from '../../lib/format.js';
import Icon from '../ui/Icon.jsx';
import '../../styles/game-over.css';

const DEFAULT_COLOR = '#FFC43D';
const DEFAULT_GOAL = 1_000_000;
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CONFETTI_COUNT = 32;
const CONFETTI_COLORS = [
  'var(--amber)',
  'var(--cyan)',
  'var(--orange)',
  'var(--green)',
  '#F4F0E6',
  'var(--amber-soft)',
];
const SPARK_COLORS = ['var(--amber)', 'var(--amber-soft)', '#F4F0E6'];

/* ─────────────────────────── Утилиты ─────────────────────────── */

function num(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function safeColor(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return HEX_COLOR_RE.test(raw) ? raw : DEFAULT_COLOR;
}

function clampEra(value) {
  const raw = Math.trunc(num(value));
  return Math.min(ERAS.length - 1, Math.max(0, raw));
}

function normalizeStats(stats) {
  if (!stats || typeof stats !== 'object') return null;
  return {
    builds: num(stats.builds),
    upgrades: num(stats.upgrades),
    wiresBuilt: num(stats.wiresBuilt),
    wireUpgrades: num(stats.wireUpgrades),
    cityUpgrades: num(stats.cityUpgrades),
    citiesBought: num(stats.citiesBought),
    demolitions: num(stats.demolitions),
    research: num(stats.research),
  };
}

function normalizeEntry(raw, index) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const placementRaw = Math.round(num(src.placement));
  return {
    id: src.id != null && src.id !== '' ? String(src.id) : `entry-${index + 1}`,
    name: src.name ? String(src.name) : 'Игрок',
    company: src.company ? String(src.company) : '',
    color: safeColor(src.color),
    isBot: Boolean(src.isBot),
    cash: num(src.cash),
    totalEarned: num(src.totalEarned),
    incomePerSec: num(src.incomePerSec),
    deliveredKw: num(src.deliveredKw),
    potentialKw: num(src.potentialKw),
    era: clampEra(src.era),
    stats: normalizeStats(src.stats),
    placement: placementRaw >= 1 ? placementRaw : index + 1,
    won: Boolean(src.won),
  };
}

/**
 * Приводит `snapshot.results` (или fallback `snapshot.standings`) к единому виду.
 * Победитель — по `winnerId`, затем по флагу `won`, затем первый в списке;
 * он всегда стоит первым, места идут подряд с 1.
 */
function normalizeResults(snapshot) {
  const list = [];
  const hasResults = snapshot && Array.isArray(snapshot.results) && snapshot.results.length > 0;
  const source = hasResults ? snapshot.results : snapshot && Array.isArray(snapshot.standings) ? snapshot.standings : [];

  source.forEach((raw, index) => {
    if (raw && typeof raw === 'object') list.push(normalizeEntry(raw, index));
  });

  list.sort((a, b) => a.placement - b.placement || b.cash - a.cash || a.id.localeCompare(b.id));

  const winnerId = snapshot && snapshot.winnerId != null && snapshot.winnerId !== '' ? String(snapshot.winnerId) : null;
  const winner =
    (winnerId != null ? list.find((entry) => entry.id === winnerId) : null) ||
    list.find((entry) => entry.won) ||
    list[0] ||
    null;

  let ordered = list;
  if (winner) {
    const winnerIndex = list.findIndex((entry) => entry.id === winner.id);
    if (winnerIndex > 0) {
      ordered = [list[winnerIndex], ...list.slice(0, winnerIndex), ...list.slice(winnerIndex + 1)];
    }
  }

  return ordered.map((entry, index) => ({
    ...entry,
    placement: index + 1,
    won: winner != null && entry.id === winner.id,
  }));
}

/* ─────────────────── Детерминированное конфетти ─────────────────── */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONFETTI = (() => {
  const rand = mulberry32(0x0a11ce);
  const pieces = [];
  for (let i = 0; i < CONFETTI_COUNT; i += 1) {
    const spark = i % 5 === 0;
    const base = {
      id: i,
      spark,
      left: +(rand() * 100).toFixed(2),
      // Отрицательная задержка распределяет кусочки по экрану сразу при появлении.
      delay: -+(rand() * 4.4).toFixed(2),
      duration: +(3.3 + rand() * 2.7).toFixed(2),
      drift: Math.round((rand() - 0.5) * 220),
      spin: Math.round(240 + rand() * 760) * (rand() < 0.5 ? -1 : 1),
      opacity: +(0.68 + rand() * 0.32).toFixed(2),
    };

    if (spark) {
      const size = 8 + Math.round(rand() * 7);
      pieces.push({
        ...base,
        width: size,
        height: size,
        color: SPARK_COLORS[Math.floor(rand() * SPARK_COLORS.length)],
        radius: '0',
      });
    } else {
      const round = rand() < 0.24;
      const width = round ? 6 + Math.round(rand() * 4) : 5 + Math.round(rand() * 5);
      const height = round ? width : 10 + Math.round(rand() * 9);
      pieces.push({
        ...base,
        width,
        height,
        color: CONFETTI_COLORS[Math.floor(rand() * CONFETTI_COLORS.length)],
        radius: round ? '50%' : '1.5px',
      });
    }
  }
  return pieces;
})();

/* ─────────────────────────── Хелперы ─────────────────────────── */

function invoke(fn) {
  return () => {
    if (typeof fn !== 'function') return;
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      /* Ошибки действия показывает вызывающий код (тосты), оверлей не роняем. */
    }
  };
}

/* ─────────────────────────── Компонент ─────────────────────────── */

export function GameOverOverlay({
  snapshot = null,
  mode = 'offline',
  isHost = false,
  selfId = null,
  onRematch,
  onBackToLobby,
  onExitToMenu,
}) {
  const overlayRef = useRef(null);
  const titleId = useId();
  const descId = useId();

  // Фокус на оверлее при появлении; Enter/Esc намеренно не перехватываем.
  useEffect(() => {
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    const el = overlayRef.current;
    if (el && typeof el.focus === 'function') {
      try {
        el.focus({ preventScroll: true });
      } catch {
        try {
          el.focus();
        } catch {
          /* ignore */
        }
      }
    }
    return () => {
      if (
        previous &&
        typeof previous.focus === 'function' &&
        previous.isConnected &&
        previous !== document.body
      ) {
        try {
          previous.focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  const results = useMemo(() => normalizeResults(snapshot), [snapshot]);
  const winner = useMemo(() => results.find((entry) => entry.won) || null, [results]);

  const selfKey = selfId != null && selfId !== '' ? String(selfId) : null;
  const selfEntry = selfKey != null ? results.find((entry) => entry.id === selfKey) || null : null;
  const isSelfWinner = Boolean(winner && selfKey != null && winner.id === selfKey);

  const isOnline = mode === 'online' || (mode == null && Boolean(snapshot && snapshot.mode === 'online'));
  const isGuestOnline = isOnline && !isHost;

  const rawGoal = snapshot ? Number(snapshot.goal) : NaN;
  const goal = Number.isFinite(rawGoal) && rawGoal > 0 ? rawGoal : DEFAULT_GOAL;
  const elapsed = snapshot ? num(snapshot.elapsed) : 0;
  const goalLabel = formatMoney(goal);

  const statTarget = selfEntry || winner;
  const statStats = statTarget ? statTarget.stats : null;
  const buildTotal = statStats ? statStats.builds + statStats.upgrades : null;
  const buildHint = statStats
    ? `${formatNumber(statStats.builds)} ${plural(statStats.builds, ['постройка', 'постройки', 'построек'])} · ${formatNumber(statStats.upgrades)} ${plural(statStats.upgrades, ['улучшение', 'улучшения', 'улучшений'])}`
    : null;
  const peakKw = statTarget ? Math.max(statTarget.potentialKw, statTarget.deliveredKw) : 0;

  // ── Тексты заголовка ──────────────────────────────────────────────
  const eyebrowText = isSelfWinner ? 'Победа' : 'Гонка завершена';
  let titleNode;
  if (isSelfWinner) {
    titleNode = (
      <>
        Вы победили<span className="go-hero__bang">!</span>
      </>
    );
  } else if (winner) {
    titleNode = winner.company ? (
      <>
        <span className="go-hero__company">{winner.company}</span> забирает миллион
      </>
    ) : (
      <>{winner.name} побеждает</>
    );
  } else {
    titleNode = 'Матч завершён';
  }

  // ── Действия ──────────────────────────────────────────────────────
  let primary;
  let secondary = null;
  if (isOnline) {
    if (isHost) {
      primary = {
        key: 'rematch',
        label: 'Реванш',
        icon: 'refresh',
        onClick: invoke(onRematch),
        enabled: typeof onRematch === 'function',
      };
      secondary = {
        key: 'lobby',
        label: 'В лобби',
        icon: 'users',
        onClick: invoke(onBackToLobby),
        enabled: typeof onBackToLobby === 'function',
      };
    } else {
      primary = {
        key: 'lobby',
        label: 'В лобби',
        icon: 'users',
        onClick: invoke(onBackToLobby),
        enabled: typeof onBackToLobby === 'function',
      };
    }
  } else {
    primary = {
      key: 'rematch',
      label: 'Реванш',
      icon: 'refresh',
      onClick: invoke(onRematch),
      enabled: typeof onRematch === 'function',
    };
    secondary = {
      key: 'menu',
      label: 'На главную',
      icon: 'home',
      onClick: invoke(onExitToMenu),
      enabled: typeof onExitToMenu === 'function',
    };
  }

  return (
    <div
      ref={overlayRef}
      className={`go-overlay ${isSelfWinner ? 'go-overlay--won' : 'go-overlay--lost'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      tabIndex={-1}
    >
      <div className="go-overlay__fx" aria-hidden="true">
        <div className="go-overlay__glow" />
      </div>

      <div className="go-confetti" aria-hidden="true">
        {CONFETTI.map((piece) => (
          <span
            key={piece.id}
            className={`go-confetti__piece${piece.spark ? ' is-spark' : ''}`}
            style={{
              left: `${piece.left}%`,
              '--go-w': `${piece.width}px`,
              '--go-h': `${piece.height}px`,
              '--go-c': piece.color,
              '--go-r': piece.radius,
              '--go-dur': `${piece.duration}s`,
              '--go-delay': `${piece.delay}s`,
              '--go-drift': `${piece.drift}px`,
              '--go-spin': `${piece.spin}deg`,
              '--go-op': piece.opacity,
            }}
          />
        ))}
      </div>

      <div className="go-overlay__scroll">
        <div className="go-card">
          <header className="go-hero">
            <div className="go-hero__medal" aria-hidden="true">
              <Icon name={isSelfWinner ? 'trophy' : 'crown'} size={22} />
            </div>

            <p className="eyebrow go-eyebrow">{eyebrowText}</p>

            <h2 id={titleId} className="go-hero__title">
              {titleNode}
            </h2>

            <p id={descId} className="go-hero__sub">
              {winner ? (
                <>
                  <span className="go-hero__who">
                    {isSelfWinner ? <span className="go-hero__you">Вы</span> : null}
                    <span className="go-hero__winner-name">{winner.name}</span>
                    {winner.company ? (
                      <>
                        <span className="go-hero__sep" aria-hidden="true">
                          ·
                        </span>
                        <span className="go-hero__winner-company">{winner.company}</span>
                      </>
                    ) : null}
                  </span>
                  <span className="go-hero__phrase">
                    {isSelfWinner ? (
                      <>
                        Цель {goalLabel} взята за{' '}
                        <strong className="go-hero__time num">{formatTime(elapsed)}</strong> — быстрее
                        всех.
                      </>
                    ) : (
                      <>
                        Первым отметку {goalLabel} достигает команда «{winner.company || winner.name}»
                        {' '}за <strong className="go-hero__time num">{formatTime(elapsed)}</strong>.
                      </>
                    )}
                  </span>
                </>
              ) : (
                <span className="go-hero__phrase">Итоги гонки недоступны.</span>
              )}
            </p>

            {selfEntry && !isSelfWinner ? (
              <p className="go-hero__self">
                <span className="go-hero__self-label">Ваш результат</span>
                <span className="go-hero__self-value num">{selfEntry.placement}-е место</span>
                <span className="go-hero__sep" aria-hidden="true">
                  ·
                </span>
                <span className="go-hero__self-value num">{formatMoney(selfEntry.cash)}</span>
              </p>
            ) : null}
          </header>

          <section className="go-board" aria-label="Итоги гонки">
            <div className="go-board__head" aria-hidden="true">
              <span className="go-board__h go-board__h--place">Место</span>
              <span className="go-board__h">Игрок</span>
              <span className="go-board__h-group">
                <span>Эпоха</span>
                <span>Доход</span>
                <span>Мощность</span>
                <span>Касса</span>
              </span>
            </div>

            {results.length > 0 ? (
              <ol className="go-board__list">
                {results.map((entry) => {
                  const era = ERAS[entry.era] || ERAS[0];
                  const isSelf = selfKey != null && entry.id === selfKey;
                  const rowClass = ['go-row', entry.won ? 'is-winner' : '', isSelf ? 'is-self' : '']
                    .filter(Boolean)
                    .join(' ');
                  const placeClass = [
                    'go-place',
                    entry.won ? 'is-gold' : '',
                    !entry.won && entry.placement === 2 ? 'is-silver' : '',
                    !entry.won && entry.placement === 3 ? 'is-bronze' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <li
                      key={`${entry.id}-${entry.placement}`}
                      className={rowClass}
                      style={{ '--go-pc': entry.color }}
                    >
                      <div className="go-row__place">
                        <span className={placeClass}>
                          <span className="go-place__num num">{entry.placement}</span>
                          {entry.won ? (
                            <span className="go-place__crown" aria-hidden="true">
                              <Icon name="crown" size={11} strokeWidth={2.1} />
                            </span>
                          ) : null}
                        </span>
                      </div>

                      <div className="go-row__player">
                        <span className="go-row__swatch" aria-hidden="true" />
                        <span className="go-row__names">
                          <span className="go-row__name">
                            <span className="go-row__name-text">{entry.name}</span>
                            {isSelf ? <span className="go-tag go-tag--self">Вы</span> : null}
                            {entry.won ? (
                              <span className="go-tag go-tag--win">
                                <Icon name="crown" size={10} strokeWidth={2.1} />
                                Победитель
                              </span>
                            ) : null}
                          </span>
                          <span className="go-row__company">{entry.company || 'Без компании'}</span>
                        </span>
                      </div>

                      <div className="go-row__metrics">
                        <div className="go-metric go-metric--era">
                          <span className="go-metric__label">Эпоха</span>
                          <span className="go-era" style={{ '--go-era-accent': era.accent }}>
                            <span className="go-era__dot" aria-hidden="true" />
                            <span className="go-era__text">{era.shortName}</span>
                          </span>
                        </div>

                        <div className="go-metric go-metric--rate">
                          <span className="go-metric__label">Доход</span>
                          <span className="go-metric__value num">{formatRate(entry.incomePerSec)}</span>
                        </div>

                        <div className="go-metric go-metric--kw">
                          <span className="go-metric__label">Мощность</span>
                          <span className="go-metric__value num">{formatKw(entry.deliveredKw)}</span>
                        </div>

                        <div className="go-metric go-metric--cash">
                          <span className="go-metric__label">Касса</span>
                          <span className="go-metric__value num">{formatMoney(entry.cash)}</span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="go-board__empty">Итоговая таблица пока пуста.</p>
            )}
          </section>

          {statTarget ? (
            <section
              className="go-stats"
              aria-label={selfEntry ? 'Ваша статистика' : 'Статистика победителя'}
            >
              <span className="go-stats__caption">
                {selfEntry ? 'Ваш забег' : 'Забег победителя'}
              </span>

              <div className="go-stat">
                <span className="go-stat__icon" aria-hidden="true">
                  <Icon name="clock" size={16} />
                </span>
                <span className="go-stat__body">
                  <span className="go-stat__label">Время гонки</span>
                  <span className="go-stat__value">{formatTime(elapsed)}</span>
                </span>
              </div>

              <div className="go-stat">
                <span className="go-stat__icon" aria-hidden="true">
                  <Icon name="bolt" size={16} />
                </span>
                <span className="go-stat__body">
                  <span className="go-stat__label">Пик мощности</span>
                  <span className="go-stat__value">{formatKw(peakKw)}</span>
                </span>
              </div>

              <div className="go-stat">
                <span className="go-stat__icon" aria-hidden="true">
                  <Icon name="building" size={16} />
                </span>
                <span className="go-stat__body">
                  <span className="go-stat__label">Постройки и улучшения</span>
                  <span className="go-stat__value">
                    {buildTotal == null ? '—' : formatNumber(buildTotal)}
                  </span>
                  {buildHint ? <span className="go-stat__hint">{buildHint}</span> : null}
                </span>
              </div>
            </section>
          ) : null}

          <footer className="go-actions">
            <div className="go-actions__row">
              <button
                type="button"
                className="btn btn--lg btn--primary go-action go-action--primary"
                onClick={primary.onClick}
                disabled={!primary.enabled}
              >
                <Icon name={primary.icon} size={18} />
                <span>{primary.label}</span>
              </button>

              {secondary ? (
                <button
                  type="button"
                  className="btn btn--lg btn--secondary go-action"
                  onClick={secondary.onClick}
                  disabled={!secondary.enabled}
                >
                  <Icon name={secondary.icon} size={18} />
                  <span>{secondary.label}</span>
                </button>
              ) : null}
            </div>

            {isGuestOnline ? (
              <p className="go-actions__hint">
                <Icon name="info" size={14} />
                <span>Хост может запустить реванш</span>
              </p>
            ) : null}
          </footer>
        </div>
      </div>
    </div>
  );
}

export default GameOverOverlay;
