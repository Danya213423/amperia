/**
 * Вкладка «Технологии»: сводка сети, дорожная карта эпох и карточка исследования следующей эпохи.
 */
import Icon from '../../ui/Icon.jsx';
import { BUILDINGS, BUILDING_ORDER, CITIES, ERAS, GOAL } from '@shared/config.js';
import { getResearchStatus } from '@shared/engine.js';
import {
  formatKw,
  formatLevel,
  formatMoney,
  formatMultiplier,
  formatPercent,
  formatRate,
  plural,
} from '../../../lib/format.js';
import { Hint, Note, ProgressBar, clamp01, num } from './ui.jsx';

const REQ_PLURALS = {
  mini: 'Мини-станции',
  steam: 'Паровые станции',
  hydro: 'Гидростанции',
  nuclear: 'Атомные станции',
  plasma: 'Плазменные станции',
  battery: 'Аккумуляторы',
  transformer: 'Трансформаторы',
};

/** Что откроется после исследования эпохи: новые станции и город-выход. */
function describeUnlocks(eraId) {
  const stations = BUILDING_ORDER.filter(
    (type) => BUILDINGS[type]?.era === eraId && BUILDINGS[type].category === 'generator',
  ).map((type) => BUILDINGS[type].name);
  const cities = CITIES.filter((c) => c.requiresEra === eraId && c.id !== 'novgorod').map((c) => c.name);
  const list = [...stations, ...cities];
  return list.length > 0 ? `Откроются: ${list.join(', ')}.` : null;
}

function ReqRow({ done, label, value, ratio }) {
  const pct = clamp01(ratio) * 100;
  return (
    <div className={`gp-reqrow${done ? ' is-done' : ''}`}>
      <span className="gp-reqrow__mark" aria-hidden="true">
        {done ? <Icon name="check" size={11} strokeWidth={2.8} /> : null}
      </span>
      <span className="gp-reqrow__label">{label}</span>
      <span className="gp-reqrow__value">{value}</span>
      <span className="gp-reqrow__track" aria-hidden="true">
        <span className="gp-reqrow__fill" style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

function ResearchRequirements({ status }) {
  if (!Array.isArray(status.requirements) || status.requirements.length === 0) return null;
  return (
    <div className="gp-reqs">
      <p className="gp-reqs__title">Условия исследования</p>
      {status.requirements.map((req) => (
        <div key={req.type} className="gp-reqs__group">
          {req.needCount > 0 ? (
            <ReqRow
              done={req.countDone}
              label={`${REQ_PLURALS[req.type] || req.name}:`}
              value={`${req.haveCount}/${req.needCount}`}
              ratio={req.needCount > 0 ? req.haveCount / req.needCount : 1}
            />
          ) : null}
          {req.needMaxed > 0 ? (
            <ReqRow
              done={req.maxedDone}
              label="V уровень:"
              value={`${req.haveMaxed}/${req.needMaxed}`}
              ratio={req.needMaxed > 0 ? req.haveMaxed / req.needMaxed : 1}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function NetworkSummary({ player }) {
  const power = player?.power || {};
  const delivered = Math.max(0, num(power.deliveredKw ?? player?.deliveredKw, 0));
  const potential = Math.max(0, num(power.potentialKw ?? player?.potentialKw, 0));
  const exitCap = Math.max(0, num(power.exitCapacityKw ?? player?.exitCapacityKw, 0));
  const unsold = Math.max(0, potential - delivered);
  const wireLoads = power.wireLoads && typeof power.wireLoads === 'object' ? power.wireLoads : {};
  const bottleneckWires = Object.values(wireLoads).filter((w) => w && w.needsUpgrade).length;

  const efficiency = potential > 0 ? clamp01(delivered / potential) : null;
  const exitLoad = exitCap > 0 ? clamp01(delivered / exitCap) : 0;
  const exitFull = exitCap > 0 && exitLoad >= 0.98;

  const rate = Math.max(0, num(player?.incomePerSec, 0));
  const peakMult = num(power.peakMultiplier, 1);
  const peakActive = peakMult > 1;

  const warnings = Array.isArray(power.warnings) ? power.warnings.filter((w) => w && w.text) : [];

  let netHint = null;
  if (potential <= 0) {
    netHint = { tone: 'muted', icon: 'info', text: 'Постройте станцию и соедините её кабелем с городом.' };
  } else if (exitCap <= 0) {
    netHint = { tone: 'warn', icon: 'alert', text: 'Нет купленных выходов в города — энергию некуда продавать.' };
  } else if (delivered <= 0.0001) {
    netHint = { tone: 'warn', icon: 'alert', text: 'Энергия не доходит до городов — проверьте кабели.' };
  } else if (exitFull && unsold > 0.5) {
    netHint = {
      tone: 'warn',
      icon: 'trendUp',
      text: 'Выходы загружены полностью — расширяйте города или подключайте новые.',
    };
  } else if (bottleneckWires > 0 && unsold > 0.5) {
    const wireWord = plural(bottleneckWires, ['кабель перегружен', 'кабеля перегружены', 'кабелей перегружены']);
    netHint = {
      tone: 'warn',
      icon: 'cable',
      text: `Не продаётся ${formatKw(unsold)}: ${bottleneckWires} ${wireWord} (красные на карте) — улучшите.`,
    };
  }

  return (
    <section className="gp-card gp-net" aria-label="Сводка сети">
      <div className="gp-net__head">
        <h3 className="gp-section__title">Сводка сети</h3>
        <span className="gp-net__rates">
          {peakActive ? <span className="gp-rate__peak">пик {formatMultiplier(peakMult)}</span> : null}
          <span className="gp-rate" title="Текущий доход в секунду">
            {formatRate(rate)}
          </span>
        </span>
      </div>

      <div className="gp-net__grid">
        <div className="gp-netstat" title="Сколько энергии вырабатывают станции с учётом аккумуляторов">
          <span className="gp-netstat__label">
            <Icon name="target" size={12} strokeWidth={2.1} />
            Выработано
          </span>
          <span className="gp-netstat__value">{formatKw(potential)}</span>
        </div>
        <div className="gp-netstat" title="Сколько энергии реально продано городам">
          <span className="gp-netstat__label">
            <Icon name="bolt" size={12} strokeWidth={2.1} />
            Продано
          </span>
          <span className="gp-netstat__value gp-netstat__value--amber">{formatKw(delivered)}</span>
        </div>
        <div className="gp-netstat" title="Выработано, но не продано из-за узких кабелей или лимита городов">
          <span className="gp-netstat__label">
            <Icon name="alert" size={12} strokeWidth={2.1} />
            Не продано
          </span>
          <span className={`gp-netstat__value${unsold > 0.5 ? ' gp-text-red' : ''}`}>{formatKw(unsold)}</span>
        </div>
        <div className="gp-netstat" title="Доля выработанной энергии, которая дошла до городов">
          <span className="gp-netstat__label">
            <Icon name="chart" size={12} strokeWidth={2.1} />
            КПД сети
          </span>
          <span className={`gp-netstat__value${efficiency != null && efficiency >= 0.85 ? ' gp-text-green' : ''}`}>
            {efficiency == null ? '—' : formatPercent(efficiency)}
          </span>
        </div>
      </div>

      <div className="gp-net__meter">
        <div className="gp-net__meter-head">
          <span>Использование выходов · лимит {formatKw(exitCap)}</span>
          <strong>{formatPercent(exitLoad)}</strong>
        </div>
        <ProgressBar
          value={exitLoad}
          tone={exitFull ? 'amber' : 'green'}
          label={`Использование выходов: ${formatPercent(exitLoad)}`}
        />
      </div>

      {netHint ? (
        <Hint tone={netHint.tone} icon={netHint.icon}>
          {netHint.text}
        </Hint>
      ) : null}

      {warnings.map((w, index) => (
        <Note key={`${w.code || 'warn'}-${index}`} tone="warn" icon="alert">
          {w.text}
        </Note>
      ))}
    </section>
  );
}

export default function TechPanel({ player, goal, onResearch }) {
  const safePlayer = player || {};
  const eraIndex = Math.max(0, Math.min(ERAS.length - 1, Math.floor(num(safePlayer.era, 0))));
  const research = getResearchStatus(safePlayer);
  const cash = num(safePlayer.cash, 0);
  const goalValue = num(goal, GOAL) || GOAL;

  const researchHint = (() => {
    if (research.maxed) return null;
    if (!research.requirementsMet) {
      return { tone: 'warn', icon: 'alert', text: 'Сначала выполните все условия исследования.' };
    }
    if (!research.canAfford) {
      return { tone: 'warn', icon: 'coin', text: `Не хватает ${formatMoney(Math.max(0, Math.ceil(research.cost - cash)))}` };
    }
    return { tone: 'muted', icon: 'info', text: describeUnlocks(research.nextEraDef?.id) || 'Откроется новая эпоха.' };
  })();

  return (
    <>
      <NetworkSummary player={safePlayer} />

      <section className="gp-era-section" aria-label="Эпохи развития">
        <div className="gp-era-section__head">
          <h3 className="gp-section__title">Эпохи развития</h3>
          <span className="gp-era-section__count">
            {formatLevel(eraIndex + 1)} / {formatLevel(ERAS.length)}
          </span>
        </div>

        <ol className="gp-roadmap">
          {ERAS.map((eraDef, index) => {
            const status =
              index < eraIndex ? 'done' : index === eraIndex ? 'current' : index === eraIndex + 1 ? 'next' : 'future';
            return (
              <li
                key={eraDef.id ?? eraDef.key ?? index}
                className={`gp-era gp-era--${status}`}
                style={{ '--gp-era-accent': eraDef.accent || 'var(--amber)' }}
              >
                <span className="gp-era__node" aria-hidden="true">
                  {status === 'done' ? <Icon name="check" size={13} strokeWidth={2.8} /> : null}
                  {status === 'current' ? <Icon name="bolt" size={13} strokeWidth={2.2} /> : null}
                  {status === 'next' || status === 'future' ? <Icon name="lock" size={12} strokeWidth={2.1} /> : null}
                </span>

                <div className="gp-era__main">
                  {status === 'done' || status === 'future' ? (
                    <div className="gp-era__row">
                      <span className="gp-era__name">{eraDef.name}</span>
                      <span className="gp-era__tag">{status === 'done' ? 'Пройдено' : `Эпоха ${index + 1}`}</span>
                    </div>
                  ) : null}

                  {status === 'current' ? (
                    <div className="gp-era__card gp-era__card--current">
                      <p className="gp-era__eyebrow">
                        Эпоха {index + 1} из {ERAS.length} · Сейчас
                      </p>
                      <h4 className="gp-era__title">{eraDef.name}</h4>
                      {eraDef.tagline ? <p className="gp-era__tagline">{eraDef.tagline}</p> : null}
                      <p className="gp-era__desc">{eraDef.description}</p>
                    </div>
                  ) : null}

                  {status === 'next' ? (
                    <div className="gp-era__card gp-era__card--next">
                      <p className="gp-era__eyebrow">Следующая эпоха</p>
                      <h4 className="gp-era__title">{eraDef.name}</h4>

                      <ResearchRequirements status={research} />

                      <div className="gp-research__cost">
                        <span className="gp-research__cost-label">Стоимость исследования</span>
                        <span className={`gp-research__cost-value${!research.canAfford ? ' is-short' : ''}`}>
                          {formatMoney(research.cost)}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="btn btn--primary btn--sm btn--block gp-research__btn"
                        disabled={!research.canResearch}
                        onClick={() => onResearch?.()}
                      >
                        <Icon name="sparkles" size={14} strokeWidth={2} />
                        Исследовать · {formatMoney(research.cost)}
                      </button>

                      {researchHint ? (
                        <Hint tone={researchHint.tone} icon={researchHint.icon}>
                          {researchHint.text}
                        </Hint>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>

        {research.maxed ? (
          <div className="gp-final">
            <span className="gp-final__icon" aria-hidden="true">
              <Icon name="trophy" size={19} strokeWidth={2} />
            </span>
            <div className="gp-final__text">
              <p className="gp-final__title">Все технологии открыты. Вперёд к миллиону!</p>
              <p className="gp-final__sub">Цель матча — {formatMoney(goalValue)} наличными.</p>
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}
