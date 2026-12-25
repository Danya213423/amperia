import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BUILDING_ORDER, BUILDINGS, ERAS, REFUND_RATE } from '@shared/config';
import Icon from '../ui/Icon';
import { formatMoney, formatMoneyCompact } from '../../lib/format';
import '../../styles/game-build.css';

/**
 * Нижний док строительства: 7 карточек зданий (BUILDING_ORDER) + «Кабель» и «Снос».
 *
 * Пропсы (контракт GamePage):
 *   tool         — активный инструмент: null | ключ здания | 'wire' | 'demolish'
 *   onSelectTool — (nextTool | null) => void; повторный клик по активному инструменту снимает его (null)
 *   self         — PlayerState (нужны self.era и self.cash)
 *   disabled     — матч завершён: все кнопки disabled
 *
 * Док позиционирует себя сам: absolute, по центру у нижнего края (нужен positioned-предок —
 * корень игрового экрана). Тултип рендерится порталом в document.body, поэтому его не режут
 * overflow-контейнеры и backdrop-filter.
 */

const REFUND_PERCENT = Math.round(REFUND_RATE * 100);

const SERVICE_TOOLS = [
  {
    key: 'wire',
    icon: 'cable',
    label: 'Кабель',
    hotkey: 'C',
    hint: 'соединить',
    accent: '#57D3E0',
    title: 'Кабель',
    description:
      'Соединяет два объекта сети: станции, аккумуляторы, трансформаторы и города. Два клика по узлам — и линия готова.',
    note: 'До 16 клеток по прямой · $16 за клетку',
  },
  {
    key: 'demolish',
    icon: 'demolish',
    label: 'Снос',
    hotkey: 'X',
    hint: `возврат ${REFUND_PERCENT}%`,
    accent: '#FF6B5E',
    title: 'Снос',
    description:
      'Убирает выбранное здание или кабель. Вместе со зданием сносятся все подключённые к нему кабели.',
    note: `Возврат ${REFUND_PERCENT}% всех вложений`,
  },
];

const NOTICEABLE_TONES = new Set(['amber', 'cyan', 'red', 'muted']);

/** Акцент иконки: генераторы — цвет эпохи, аккумулятор — циан, трансформатор — сталь. */
function accentFor(def) {
  if (def.category === 'generator') {
    const era = ERAS[def.era];
    return (era && era.accent) || '#FFC43D';
  }
  if (def.key === 'battery') return '#57D3E0';
  if (def.key === 'transformer') return '#B4C2C6';
  return '#FFC43D';
}

/** Полное описание для тултипа карточки (здание или сервисный инструмент). */
function describeTool(key, self) {
  const def = BUILDINGS[key];
  const eraIndex = (self && self.era) || 0;
  const cash = (self && self.cash) || 0;

  if (def) {
    const locked = eraIndex < def.era;
    const short = !locked && cash < def.buildCost;
    const era = ERAS[def.era] || ERAS[0];
    const compact = formatMoneyCompact(def.buildCost);
    const full = formatMoney(def.buildCost);
    const hotkey = String(BUILDING_ORDER.indexOf(key) + 1);

    const notes = [];
    if (def.waterOnly) {
      notes.push({ text: 'Только на клетках реки', tone: 'cyan' });
    } else if (def.key === 'battery') {
      notes.push({ text: '×2 к мощности, до 2 на станцию', tone: 'amber' });
    } else if (def.key === 'transformer') {
      notes.push({ text: '16 портов · узел-концентратор сети', tone: 'amber' });
    }

    return {
      kind: 'building',
      icon: def.icon,
      title: def.name,
      era,
      accent: accentFor(def),
      description: def.description,
      price: compact,
      fullPrice: full !== compact ? full : null,
      hotkey,
      notes,
      locked: locked ? `Откроется в эре «${era.name}»` : null,
      short: short ? `Не хватает ${formatMoneyCompact(def.buildCost - cash)}` : null,
    };
  }

  const svc = SERVICE_TOOLS.find((item) => item.key === key);
  if (!svc) return null;

  return {
    kind: 'service',
    icon: svc.icon,
    title: svc.title,
    era: null,
    accent: svc.accent,
    description: svc.description,
    price: null,
    fullPrice: null,
    hotkey: svc.hotkey,
    notes: [{ text: svc.note, tone: svc.key === 'demolish' ? 'red' : 'cyan' }],
    locked: null,
    short: null,
  };
}

export function BuildBar({ tool, onSelectTool, self, disabled = false, className = '' }) {
  const era = (self && self.era) || 0;
  const cash = (self && self.cash) || 0;

  const [tip, setTip] = useState(null); // { key, x, y } — x,y в координатах вьюпорта
  const [nudgeKey, setNudgeKey] = useState(null);
  const tipRef = useRef(null);

  const tipData = tip ? describeTool(tip.key, self) : null;

  const showTip = useCallback(
    (key, el) => {
      if (disabled || !el) return;
      const rect = el.getBoundingClientRect();
      setTip({ key, x: rect.left + rect.width / 2, y: rect.top });
    },
    [disabled],
  );

  const hideTip = useCallback((key) => {
    setTip((prev) => (prev && prev.key === key ? null : prev));
  }, []);

  // Матч завершён — принудительно прячем тултип.
  useEffect(() => {
    if (disabled) setTip(null);
  }, [disabled]);

  // Прячем тултип при скролле/ресайзе, чтобы он не «отклеился» от карточки.
  const tipShown = Boolean(tip);
  useEffect(() => {
    if (!tipShown) return undefined;
    const close = () => setTip(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [tipShown]);

  // Позиционируем портал-тултип над карточкой и клампим к границам окна (до отрисовки кадра).
  useLayoutEffect(() => {
    if (!tip) return;
    const el = tipRef.current;
    if (!el) return;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 10;
    const gap = 12;

    let left = tip.x - w / 2;
    left = Math.max(pad, Math.min(left, vw - pad - w));

    let top = tip.y - h - gap;
    if (top < pad) top = Math.min(tip.y + 98, vh - pad - h);
    top = Math.max(pad, top);

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  });

  const selectBuilding = (key, locked) => {
    if (disabled) return;
    if (locked) {
      // Не выбираем инструмент: карточка «дёргается», а тултип объясняет, какая эра нужна.
      setNudgeKey(key);
      return;
    }
    if (typeof onSelectTool === 'function') {
      onSelectTool(tool === key ? null : key);
    }
  };

  const selectService = (key) => {
    if (disabled) return;
    if (typeof onSelectTool === 'function') {
      onSelectTool(tool === key ? null : key);
    }
  };

  const dockClass = ['gb-dock', disabled ? 'is-disabled' : '', className].filter(Boolean).join(' ');

  return (
    <div
      className={dockClass}
      role="toolbar"
      lang="ru"
      aria-label="Строительство и инструменты"
      aria-disabled={disabled || undefined}
    >
      <div className="gb-dock__scroll">
        <div className="gb-dock__group" role="group" aria-label="Здания">
          {BUILDING_ORDER.map((key, index) => {
            const def = BUILDINGS[key];
            if (!def) return null;
            const locked = era < def.era;
            const short = !locked && cash < def.buildCost;
            const active = tool === key;
            const accent = accentFor(def);
            const price = formatMoneyCompact(def.buildCost);
            const hotkey = String(index + 1);
            const cardClass = [
              'gb-card',
              'gb-card--building',
              active ? 'is-active' : '',
              locked ? 'is-locked' : '',
              short ? 'is-short' : '',
              nudgeKey === key ? 'is-nudged' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={key}
                type="button"
                className={cardClass}
                style={{ '--gb-accent': accent }}
                aria-pressed={active}
                aria-disabled={locked || undefined}
                aria-label={`${def.name} — ${price}${locked ? ', недоступно в эту эру' : ''}`}
                aria-describedby={tip && tip.key === key ? 'gb-build-tip' : undefined}
                disabled={disabled}
                onClick={() => selectBuilding(key, locked)}
                onMouseEnter={(event) => showTip(key, event.currentTarget)}
                onMouseLeave={() => hideTip(key)}
                onFocus={(event) => showTip(key, event.currentTarget)}
                onBlur={() => hideTip(key)}
                onAnimationEnd={(event) => {
                  if (event.animationName === 'gbShake') {
                    setNudgeKey((current) => (current === key ? null : current));
                  }
                }}
              >
                <span className="gb-card__key" aria-hidden="true">
                  {hotkey}
                </span>
                <span className="gb-card__icon" aria-hidden="true">
                  <Icon name={def.icon} size={22} strokeWidth={1.75} />
                  {locked && (
                    <span className="gb-card__lock">
                      <Icon name="lock" size={10} strokeWidth={2.4} />
                    </span>
                  )}
                </span>
                <span className="gb-card__name">{def.shortName}</span>
                <span className={`gb-card__price${short ? ' is-short' : ''}`}>{price}</span>
              </button>
            );
          })}
        </div>

        <span className="gb-dock__sep" aria-hidden="true" />

        <div className="gb-dock__group gb-dock__group--tools" role="group" aria-label="Инструменты">
          {SERVICE_TOOLS.map((svc) => {
            const active = tool === svc.key;
            const cardClass = [
              'gb-card',
              'gb-card--tool',
              `gb-card--${svc.key}`,
              active ? 'is-active' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={svc.key}
                type="button"
                className={cardClass}
                style={{ '--gb-accent': svc.accent }}
                aria-pressed={active}
                aria-label={`${svc.label} (клавиша ${svc.hotkey})`}
                aria-describedby={tip && tip.key === svc.key ? 'gb-build-tip' : undefined}
                disabled={disabled}
                onClick={() => selectService(svc.key)}
                onMouseEnter={(event) => showTip(svc.key, event.currentTarget)}
                onMouseLeave={() => hideTip(svc.key)}
                onFocus={(event) => showTip(svc.key, event.currentTarget)}
                onBlur={() => hideTip(svc.key)}
              >
                <span className="gb-card__key" aria-hidden="true">
                  {svc.hotkey}
                </span>
                <span className="gb-card__icon" aria-hidden="true">
                  <Icon name={svc.icon} size={22} strokeWidth={1.75} />
                </span>
                <span className="gb-card__name">{svc.label}</span>
                <span className="gb-card__price gb-card__price--hint">{svc.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tip &&
        tipData &&
        createPortal(
          <div
            ref={tipRef}
            id="gb-build-tip"
            role="tooltip"
            className={`gb-tip gb-tip--${tipData.kind}`}
            style={{ '--gb-accent': tipData.accent }}
          >
            <div className="gb-tip__head">
              <span className="gb-tip__icon" aria-hidden="true">
                <Icon name={tipData.icon} size={18} strokeWidth={1.8} />
              </span>
              <div className="gb-tip__heading">
                <div className="gb-tip__title">{tipData.title}</div>
                {tipData.era ? (
                  <div className="gb-tip__era">
                    <span
                      className="gb-tip__era-dot"
                      style={{ background: tipData.era.accent }}
                      aria-hidden="true"
                    />
                    {tipData.era.name}
                  </div>
                ) : (
                  <div className="gb-tip__era">Инструмент</div>
                )}
              </div>
              {tipData.price && <div className="gb-tip__price">{tipData.price}</div>}
            </div>

            <p className="gb-tip__desc">{tipData.description}</p>

            {tipData.notes.length > 0 && (
              <ul className="gb-tip__notes">
                {tipData.notes.map((note) => (
                  <li
                    key={note.text}
                    className={`gb-tip__note gb-tip__note--${
                      NOTICEABLE_TONES.has(note.tone) ? note.tone : 'amber'
                    }`}
                  >
                    {note.text}
                  </li>
                ))}
              </ul>
            )}

            {tipData.locked && (
              <div className="gb-tip__warn gb-tip__warn--lock">
                <Icon name="lock" size={13} strokeWidth={2} />
                <span>{tipData.locked}</span>
              </div>
            )}
            {tipData.short && (
              <div className="gb-tip__warn gb-tip__warn--cash">
                <Icon name="coin" size={13} strokeWidth={1.9} />
                <span>{tipData.short}</span>
              </div>
            )}

            <div className="gb-tip__foot">
              <span className="gb-tip__hint">
                {tipData.locked ? (
                  'Недоступно в эту эру'
                ) : (
                  <>
                    Нажмите
                    <kbd className="kbd gb-tip__kbd">{tipData.hotkey}</kbd>
                    или кликните
                  </>
                )}
              </span>
              {tipData.fullPrice && <span className="gb-tip__full">{tipData.fullPrice}</span>}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export default BuildBar;
