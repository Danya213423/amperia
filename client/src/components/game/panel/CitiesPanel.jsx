/**
 * Вкладка «Рынки»: карточки четырёх городов-выходов (купленные и закрытые).
 */
import Icon from '../../ui/Icon.jsx';
import {
  CITIES,
  ERAS,
  cityNodeId,
  getCityCapacity,
  getCityMaxLevel,
} from '@shared/config.js';
import { getUpgradeQuote } from '@shared/engine.js';
import {
  formatKw,
  formatLevel,
  formatMoney,
  formatPercent,
  formatTariff,
} from '../../../lib/format.js';
import {
  Badge,
  Hint,
  ProgressBar,
  TimerBlock,
  cityIconName,
  clamp01,
  num,
} from './ui.jsx';

function Arrow() {
  return (
    <span className="gp-arrow" aria-hidden="true">
      →
    </span>
  );
}

function LevelPips({ level, max, nextLevel }) {
  const total = Math.max(1, Math.floor(max));
  const pips = [];
  for (let i = 0; i < total; i += 1) {
    const on = i < level;
    const next = !on && nextLevel != null && i < nextLevel;
    pips.push(<span key={i} className={`gp-pips__pip${on ? ' is-on' : ''}${next ? ' is-next' : ''}`} />);
  }
  return (
    <span className="gp-pips" aria-hidden="true">
      {pips}
    </span>
  );
}

/* ────────────────────────────── Купленный город ────────────────────────────── */

function OwnedCityCard({ def, city, player, delivered, cash, onUpgrade, onFocusCity }) {
  const cityId = def.id;
  const targetId = cityNodeId(cityId);
  const level = Math.max(1, num(city?.level, 1));
  const maxLevel = getCityMaxLevel(cityId) || 5;
  const capacity = getCityCapacity(cityId, level);

  const upgrading = city?.upgrading || null;
  const upgradeTarget = upgrading ? num(upgrading.toLevel, level + 1) : null;
  const nextLevel = upgrading ? upgradeTarget : level < maxLevel ? level + 1 : null;
  const nextCapacity = nextLevel && nextLevel > level ? getCityCapacity(cityId, nextLevel) : null;

  const ratio = capacity > 0 ? clamp01(delivered / capacity) : 0;
  const quote = getUpgradeQuote(player, targetId);

  let upgrade = null;
  if (quote?.ok) {
    const cost = num(quote.cost, 0);
    const canAfford = cash >= cost;
    upgrade = {
      label: `Улучшить · ${formatMoney(cost)}`,
      icon: 'upgrade',
      disabled: !canAfford,
      onClick: () => onUpgrade?.(targetId),
      hint: canAfford
        ? null
        : { tone: 'warn', icon: 'coin', text: `Не хватает ${formatMoney(Math.max(0, Math.ceil(cost - cash)))}` },
    };
  } else if (quote?.reason === 'BUSY') {
    upgrade = {
      label: `Идёт расширение до ${formatLevel(num(quote.targetLevel, nextLevel || level + 1))}`,
      icon: 'clock',
      disabled: true,
      onClick: undefined,
      hint: null,
    };
  } else if (quote?.reason === 'MAX_LEVEL') {
    upgrade = {
      label: 'Максимальный уровень',
      icon: 'check',
      disabled: true,
      onClick: undefined,
      hint: null,
    };
  }

  return (
    <article
      className={`gp-city${upgrading ? ' gp-city--busy' : ''}`}
      style={{ '--gp-city-accent': def.accent || 'var(--amber)' }}
    >
      <div className="gp-city__head">
        <span className="gp-city__icon">
          <Icon name={cityIconName(def)} size={18} />
        </span>
        <div className="gp-city__titles">
          <h3 className="gp-city__name">{def.name}</h3>
          <p className="gp-city__sub">{def.subtitle}</p>
        </div>
        <Badge tone="green" icon="check">
          Подключён
        </Badge>
      </div>

      <div className="gp-city__rows">
        <div className="gp-row">
          <span className="gp-row__label">Тариф</span>
          <span className="gp-row__value gp-text-amber">{formatTariff(def.tariff)}</span>
        </div>
        <div className="gp-row">
          <span className="gp-row__label">Ёмкость</span>
          <span className="gp-row__value">
            <strong>{formatKw(capacity)}</strong>
            {nextCapacity != null ? (
              <>
                <Arrow />
                <strong>{formatKw(nextCapacity)}</strong>
              </>
            ) : (
              <span className="gp-tag">макс.</span>
            )}
          </span>
        </div>
      </div>

      <div className="gp-meter gp-meter--tight">
        <div className="gp-meter__head">
          <span className="gp-meter__label">Продано</span>
          <span className="gp-meter__value">
            {formatKw(delivered)} <span className="gp-meter__of">из {formatKw(capacity)}</span>
          </span>
        </div>
        <ProgressBar
          value={ratio}
          tone={ratio >= 0.995 && delivered > 0 ? 'green' : 'amber'}
          label={`Продано в город ${formatPercent(ratio)} от ёмкости выхода`}
        />
        <p className="gp-meter__foot">
          Заполнение выхода: <strong>{formatPercent(ratio)}</strong>
        </p>
      </div>

      {upgrading ? (
        <TimerBlock
          label={`Расширение до ${formatLevel(upgradeTarget)}`}
          timer={upgrading.timer}
          timerTotal={upgrading.timerTotal}
          icon="upgrade"
        />
      ) : null}

      <div className="gp-city__level">
        <LevelPips level={level} max={maxLevel} nextLevel={upgrading ? upgradeTarget : null} />
        <span className="gp-city__level-text">
          Уровень {formatLevel(level)} из {formatLevel(maxLevel)}
          {upgrading ? ` → ${formatLevel(upgradeTarget)}` : ''}
        </span>
      </div>

      <div className="gp-city__actions">
        {upgrade ? (
          <button
            type="button"
            className="btn btn--primary btn--sm gp-city__upgrade"
            disabled={upgrade.disabled}
            onClick={upgrade.onClick}
          >
            <Icon name={upgrade.icon} size={14} strokeWidth={2.1} />
            {upgrade.label}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--secondary btn--icon btn--sm gp-city__focus"
          onClick={() => onFocusCity?.(cityId)}
          aria-label={`Показать ${def.name} на карте`}
          title="Показать на карте"
        >
          <Icon name="target" size={15} strokeWidth={2} />
        </button>
      </div>

      {upgrade?.hint ? (
        <Hint tone={upgrade.hint.tone} icon={upgrade.hint.icon}>
          {upgrade.hint.text}
        </Hint>
      ) : null}
    </article>
  );
}

/* ────────────────────────────── Закрытый город ────────────────────────────── */

function LockedCityCard({ def, eraIndex, cash, onBuyCity }) {
  const requiresEra = Math.max(0, Math.floor(num(def.requiresEra, 0)));
  const eraDef = ERAS[requiresEra] || ERAS[0];
  const eraOk = eraIndex >= requiresEra;

  const cost = Math.max(0, num(def.cost, 0));
  const canAfford = cash >= cost;
  const missing = Math.max(0, Math.ceil(cost - cash));
  const canBuy = eraOk && canAfford;

  const startCapacity = getCityCapacity(def.id, 1);
  const maxCapacity = getCityCapacity(def.id, getCityMaxLevel(def.id) || 5);

  return (
    <article className="gp-city gp-city--locked" style={{ '--gp-city-accent': def.accent || 'var(--amber)' }}>
      <div className="gp-city__head">
        <span className="gp-city__icon">
          <Icon name={cityIconName(def)} size={18} />
        </span>
        <div className="gp-city__titles">
          <h3 className="gp-city__name">{def.name}</h3>
          <p className="gp-city__sub">{def.subtitle}</p>
        </div>
        {eraOk ? (
          <Badge tone="amber" icon="unlock">
            Доступен
          </Badge>
        ) : (
          <Badge tone="muted" icon="lock">
            Закрыт
          </Badge>
        )}
      </div>

      <div className="gp-city__rows">
        <div className="gp-row">
          <span className="gp-row__label">Тариф</span>
          <span className="gp-row__value gp-text-amber">{formatTariff(def.tariff)}</span>
        </div>
        <div className="gp-row">
          <span className="gp-row__label">Ёмкость</span>
          <span className="gp-row__value">
            <strong>{formatKw(startCapacity)}</strong>
            <span className="gp-stat__sub">до {formatKw(maxCapacity)}</span>
          </span>
        </div>
      </div>

      <button
        type="button"
        className="btn btn--primary btn--sm btn--block gp-city__buy"
        disabled={!canBuy}
        onClick={() => onBuyCity?.(def.id)}
      >
        <Icon name={eraOk ? 'city' : 'lock'} size={14} strokeWidth={2.1} />
        Купить · {formatMoney(cost)}
      </button>

      {!eraOk ? (
        <Hint tone="warn" icon="lock">
          Откроется в эпоху «{eraDef.name}»
        </Hint>
      ) : !canAfford ? (
        <Hint tone="warn" icon="coin">
          Не хватает {formatMoney(missing)}
        </Hint>
      ) : (
        <Hint tone="muted" icon="info">
          После покупки соедините выход кабелем с сетью.
        </Hint>
      )}
    </article>
  );
}

/* ────────────────────────────── Список ────────────────────────────── */

export default function CitiesPanel({ player, onUpgrade, onBuyCity, onFocusCity }) {
  const eraIndex = Math.max(0, Math.floor(num(player?.era, 0)));
  const cash = num(player?.cash, 0);
  const deliveredByCity = player?.power?.deliveredByCity || {};

  return (
    <>
      <p className="gp-lead">
        Города покупают энергию по своему тарифу. Расширяйте выходы, чтобы продавать больше.
      </p>

      {CITIES.map((def) => {
        const city = player?.cities?.[def.id] || null;
        if (city?.unlocked) {
          return (
            <OwnedCityCard
              key={def.id}
              def={def}
              city={city}
              player={player}
              delivered={Math.max(0, num(deliveredByCity[def.id], 0))}
              cash={cash}
              onUpgrade={onUpgrade}
              onFocusCity={onFocusCity}
            />
          );
        }
        return (
          <LockedCityCard
            key={def.id}
            def={def}
            eraIndex={eraIndex}
            cash={cash}
            onBuyCity={onBuyCity}
          />
        );
      })}
    </>
  );
}
