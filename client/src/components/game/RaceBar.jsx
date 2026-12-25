/**
 * RaceBar — компактная «гонка» до $1 млн по standings (до 4 игроков).
 *
 * Строка игрока: место/корона лидера · инициал в цвете игрока · имя (у себя — метка «Вы»),
 * тонкая полоса прогресса (cash / goal) цвета игрока · процент прохождения цели.
 * Свой ряд подсвечен рамкой, лидер — короной, при status="finished" — бейдж «Победитель».
 */
import { GOAL } from '@shared/config.js';
import { formatMoney, formatMoneyCompact, formatPercent, formatRate } from '../../lib/format.js';
import Icon from '../ui/Icon.jsx';
import '../../styles/game-top.css';

const MAX_ROWS = 4;
const FALLBACK_COLOR = '#FFC43D';

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

/** «$1,0 млн» → «$1 млн»: убираем лишний ноль у ровной суммы цели. */
function shortGoal(goal) {
  return formatMoneyCompact(goal).replace(/,0([\u00A0\s])(млн|млрд)/, '$1$2');
}

/** Процент прохождения цели целым числом: 0.126 → «13%». */
function percentInt(progress) {
  return formatPercent(Math.round(clamp01(progress) * 100), { fraction: false });
}

/** Первый видимый символ имени — для аватара-инициала. */
function initialOf(name) {
  const s = String(name ?? '').trim();
  if (!s) return '?';
  return Array.from(s)[0].toUpperCase();
}

export function RaceBar({ standings, selfId, goal = GOAL, status = 'playing' }) {
  const raw = (Array.isArray(standings) ? standings : [])
    .filter((p) => p && typeof p === 'object')
    .slice(0, MAX_ROWS);

  if (raw.length === 0) return null;

  // Контракт гарантирует сортировку по cash desc; сортируем копию ещё раз для устойчивости
  // (сортировка стабильна, поэтому равные суммы сохраняют исходный порядок).
  const rows = [...raw].sort((a, b) => (Number(b.cash) || 0) - (Number(a.cash) || 0));

  const total = Number(goal) > 0 ? Number(goal) : GOAL;
  const finished = status === 'finished';
  const goalLabel = shortGoal(total);

  return (
    <aside
      className={`gt-race${finished ? ' gt-race--finished' : ''}`}
      aria-label={`Гонка до ${goalLabel}`}
    >
      <div className="gt-race__head">
        <span className="gt-race__title">
          <Icon name="flag" size={12} strokeWidth={2.1} />
          Гонка до {goalLabel}
        </span>
        {finished ? (
          <span className="gt-race__winner-badge">
            <Icon name="trophy" size={11} strokeWidth={2.1} />
            Победитель
          </span>
        ) : null}
      </div>

      <ol className="gt-race__list">
        {rows.map((p, i) => {
          const place = i + 1;
          const isSelf = selfId != null && p.id === selfId;
          const isLeader = place === 1;
          const isWinner = finished && isLeader;
          const cash = Math.max(0, Number(p.cash) || 0);
          const income = Number(p.incomePerSec) || 0;
          const color = typeof p.color === 'string' && p.color ? p.color : FALLBACK_COLOR;
          const name = String(p.name || 'Игрок');
          const progress = clamp01(cash / total);
          const pct = percentInt(progress);
          const title = `${name}${p.isBot ? ' (бот)' : ''}: ${formatMoney(cash)} из ${formatMoney(total)} · ${pct} · ${formatRate(income)}${isWinner ? ' · победитель' : ''}`;

          return (
            <li
              key={p.id ?? `gt-row-${place}`}
              className={[
                'gt-race__row',
                isLeader ? 'gt-race__row--leader' : '',
                isSelf ? 'gt-race__row--self' : '',
                isWinner ? 'gt-race__row--winner' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ '--gt-pc': color }}
              title={title}
              aria-current={isSelf ? 'true' : undefined}
            >
              <span
                className={`gt-race__lead${isLeader ? ' gt-race__lead--crown' : ''}`}
                aria-hidden="true"
              >
                {isLeader ? (
                  <Icon name="crown" size={13} strokeWidth={1.9} />
                ) : (
                  <span className="gt-race__rank num">{place}</span>
                )}
              </span>

              <span className="gt-race__avatar" aria-hidden="true">
                {initialOf(name)}
              </span>

              <span className="gt-race__name">
                {isSelf ? <span className="gt-race__you">Вы</span> : null}
                <span className="gt-race__name-text">{name}</span>
              </span>

              <span
                className="gt-race__track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                aria-label={`Прогресс: ${isSelf ? 'вы' : name}`}
              >
                <span
                  className="gt-race__fill"
                  style={{ width: `${(progress * 100).toFixed(2)}%` }}
                />
              </span>

              <span className="gt-race__value num" title={formatMoney(cash)}>
                {pct}
              </span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

export default RaceBar;
