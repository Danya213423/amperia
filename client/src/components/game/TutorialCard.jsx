/**
 * TutorialCard — компактная glass-карточка текущей цели матча (слева сверху под TopBar).
 *
 * Контракт: `<TutorialCard snapshot={game} self={self} />`.
 * - Сама не позиционируется абсолютно: корневой класс `tutorial-card` (width: 300px),
 *   обёртку-позиционер делает GamePage.
 * - Текст цели берёт из `getGoalHint(self, snapshot)` (`@/lib/tutorial.js`).
 * - Не рендерится, если матч завершён (`snapshot.status === 'finished'`), если выключены
 *   подсказки (`settings.showHints === false`) или если подсказка пустая.
 * - Сворачивание локальное (useState): остаются eyebrow, заголовок, прогресс и кнопка-шеврон.
 */
import { useId, useMemo, useState } from 'react';
import { getGoalHint } from '@/lib/tutorial.js';
import Icon, { ICON_NAMES } from '@/components/ui/Icon.jsx';
import useGameStore from '@/lib/useGameStore.js';
import '@/styles/game-feedback.css';

/**
 * Тон подсказки → CSS-ключ тона + иконка по умолчанию.
 * getGoalHint возвращает tone: 'amber' | 'green' | 'cyan' | 'orange'.
 */
const TONE_META = {
  amber: { key: 'amber', icon: 'target' },
  green: { key: 'green', icon: 'trendUp' },
  cyan: { key: 'cyan', icon: 'info' },
  orange: { key: 'orange', icon: 'flame' },
  // Синонимы на случай расширения палитры тонов.
  gold: { key: 'amber', icon: 'target' },
  yellow: { key: 'amber', icon: 'target' },
  warning: { key: 'amber', icon: 'alert' },
  warn: { key: 'amber', icon: 'alert' },
  info: { key: 'cyan', icon: 'info' },
  blue: { key: 'cyan', icon: 'info' },
  teal: { key: 'cyan', icon: 'info' },
  success: { key: 'green', icon: 'check' },
  ok: { key: 'green', icon: 'check' },
  red: { key: 'red', icon: 'alert' },
  danger: { key: 'red', icon: 'alert' },
  error: { key: 'red', icon: 'alert' },
};

/**
 * Имена иконок из getGoalHint (station/wire/battery/warn/research/city/goal/trophy/flag)
 * не совпадают с набором Icon.jsx — переводим их в доступные глифы.
 */
const HINT_ICON_ALIASES = {
  station: 'mini',
  powerplant: 'mini',
  plant: 'mini',
  generator: 'mini',
  wire: 'cable',
  grid: 'cable',
  warn: 'alert',
  warning: 'alert',
  research: 'sparkles',
  era: 'sparkles',
  goal: 'target',
  money: 'coin',
  cash: 'coin',
  city: 'city',
  battery: 'battery',
  trophy: 'trophy',
  flag: 'flag',
};

function resolveIcon(rawIcon, fallback) {
  const key = typeof rawIcon === 'string' ? rawIcon.trim().toLowerCase() : '';
  if (!key) return fallback;
  if (ICON_NAMES.includes(key)) return key;
  return HINT_ICON_ALIASES[key] || fallback;
}

/** Приводит шаги к виду [{ text, done }], отбрасывая пустые. */
function normalizeSteps(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (item == null) continue;
    if (typeof item === 'string') {
      const text = item.trim();
      if (text) out.push({ text, done: false });
      continue;
    }
    if (typeof item === 'object') {
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (text) out.push({ text, done: item.done === true });
    }
  }
  return out;
}

export function TutorialCard({ snapshot, self, className = '' }) {
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = useId();
  const hintsEnabled = useGameStore((s) => s.settings?.showHints !== false);

  const hint = useMemo(() => {
    if (!hintsEnabled || !self || !snapshot || snapshot.status === 'finished') return null;
    try {
      const res = getGoalHint(self, snapshot);
      return res && typeof res === 'object' ? res : null;
    } catch {
      // Подсказка не должна ронять игровой экран.
      return null;
    }
  }, [self, snapshot, hintsEnabled]);

  if (!hintsEnabled || !snapshot || snapshot.status === 'finished' || !hint) return null;

  const title = typeof hint.title === 'string' ? hint.title.trim() : '';
  const text = typeof hint.text === 'string' ? hint.text.trim() : '';
  const steps = normalizeSteps(hint.steps);
  if (!title && !text && steps.length === 0) return null;

  const rawTone = typeof hint.tone === 'string' ? hint.tone.trim().toLowerCase() : '';
  const tone = TONE_META[rawTone] || TONE_META.amber;
  const icon = resolveIcon(hint.icon, tone.icon);

  const total = steps.length;
  const doneCount = steps.reduce((n, step) => n + (step.done ? 1 : 0), 0);
  const stepsPct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  // getGoalHint может вернуть числовой progress (0..1) — используем его для полосы,
  // если он задан; иначе заполняем полосу по доле выполненных шагов.
  const numericProgress =
    hint.progress === null || hint.progress === undefined ? NaN : Number(hint.progress);
  const hasHintProgress = Number.isFinite(numericProgress);
  const barPct = hasHintProgress ? Math.round(Math.min(1, Math.max(0, numericProgress)) * 100) : stepsPct;
  const hasBar = total > 0 || hasHintProgress;
  const progressLabel = total > 0 ? `Выполнено ${doneCount} из ${total}` : 'Прогресс цели';

  const rootClass = [
    'tutorial-card',
    'gf-tut',
    `gf-t--${tone.key}`,
    collapsed ? 'is-collapsed' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <aside className={rootClass} aria-label="Текущая цель">
      <div className="gf-tut__head">
        <span className="gf-tut__badge" aria-hidden="true">
          <Icon name={icon} size={16} strokeWidth={1.9} />
        </span>

        <div className="gf-tut__titles">
          <span className="gf-tut__eyebrow">Цель</span>
          {title ? <div className="gf-tut__title">{title}</div> : null}

          {collapsed && hasBar ? (
            <div className="gf-tut__mini">
              <span
                className="gf-tut__bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={barPct}
                aria-label={progressLabel}
              >
                <span className="gf-tut__fill" style={{ width: `${barPct}%` }} />
              </span>
              {total > 0 ? <span className="gf-tut__count">{progressLabel}</span> : null}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="gf-tut__toggle"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : bodyId}
          aria-label={collapsed ? 'Развернуть карточку цели' : 'Свернуть карточку цели'}
          title={collapsed ? 'Развернуть' : 'Свернуть'}
        >
          <Icon name="chevronDown" size={16} strokeWidth={2} />
        </button>
      </div>

      {!collapsed ? (
        <div className="gf-tut__body" id={bodyId}>
          {text ? <p className="gf-tut__text">{text}</p> : null}

          {total > 0 ? (
            <ol className="gf-tut__steps">
              {steps.map((step, i) => (
                <li key={`${i}-${step.text}`} className={`gf-tut__step${step.done ? ' is-done' : ''}`}>
                  <span className="gf-tut__mark" aria-hidden="true">
                    {step.done ? <Icon name="check" size={11} strokeWidth={3} /> : i + 1}
                  </span>
                  <span className="gf-tut__step-text">
                    <span className="sr-only">{step.done ? 'Выполнено: ' : `Шаг ${i + 1}: `}</span>
                    {step.text}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}

          {hasBar ? (
            <div className="gf-tut__progress">
              <span
                className="gf-tut__bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={barPct}
                aria-label={progressLabel}
              >
                <span className="gf-tut__fill" style={{ width: `${barPct}%` }} />
              </span>
              {total > 0 ? <span className="gf-tut__count">{progressLabel}</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

export default TutorialCard;
