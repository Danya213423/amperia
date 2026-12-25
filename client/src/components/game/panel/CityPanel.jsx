/**
 * Тело SelectionPanel для города-выхода: купленный (расширение, продажи) и закрытый (покупка).
 */
import Icon from '../../ui/Icon.jsx';
import {
  ERAS,
  PEAK_MULTIPLIER,
  cityNodeId,
  getCityCapacity,
  getCityMaxLevel,
} from '@shared/config.js';
import {
  formatKw,
  formatLevel,
  formatMoney,
  formatMultiplier,
  formatPercent,
  formatTariff,
} from '../../../lib/format.js';
import {
  ActionButton,
  Hint,
  Meter,
  Note,
  Stat,
  Stats,
  TimerBlock,
  UpgradeBlock,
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

function TariffStat({ tariff }) {
  return (
    <Stat label="Тариф">
      <span className="gp-stat__strong gp-text-amber">{formatTariff(tariff)}</span>
      <span className="gp-stat__sub">в пик {formatMultiplier(PEAK_MULTIPLIER)}</span>
    </Stat>
  );
}

/* ────────────────────────────── Купленный город ────────────────────────────── */

function OwnedCity({ player, def, city, onUpgrade }) {
  const cityId = def.id;
  const level = Math.max(1, num(city?.level, 1));
  const maxLevel = getCityMaxLevel(cityId) || 5;
  const capacity = getCityCapacity(cityId, level);

  const upgrading = city?.upgrading || null;
  const upgradeTarget = upgrading ? num(upgrading.toLevel, level + 1) : null;
  const nextLevel = upgrading ? upgradeTarget : level < maxLevel ? level + 1 : null;
  const nextCapacity = nextLevel && nextLevel > level ? getCityCapacity(cityId, nextLevel) : null;

  const delivered = Math.max(0, num(player?.power?.deliveredByCity?.[cityId], 0));
  const ratio = capacity > 0 ? clamp01(delivered / capacity) : 0;
  const isFull = ratio >= 0.98 && delivered > 0;

  return (
    <>
      {upgrading ? (
        <TimerBlock
          label={`Расширение до ${formatLevel(upgradeTarget)}`}
          timer={upgrading.timer}
          timerTotal={upgrading.timerTotal}
          icon="upgrade"
        />
      ) : null}

      <p className="gp-desc">{def.description}</p>

      <Stats title="Рынок">
        <TariffStat tariff={def.tariff} />
        <Stat label="Ёмкость выхода">
          <span className="gp-stat__strong gp-text-amber">{formatKw(capacity)}</span>
          {nextCapacity != null ? (
            <>
              <Arrow />
              <span className="gp-stat__strong">{formatKw(nextCapacity)}</span>
            </>
          ) : (
            <span className="gp-tag">макс.</span>
          )}
        </Stat>
      </Stats>

      <Meter
        label="Продано в город"
        value={
          <>
            {formatKw(delivered)} <span className="gp-meter__of">из {formatKw(capacity)}</span>
          </>
        }
        ratio={ratio}
        tone={ratio >= 0.995 && delivered > 0 ? 'green' : 'amber'}
        ariaLabel={`Продано в город ${formatPercent(ratio)} от ёмкости выхода`}
        hint={
          <>
            Заполнение выхода: <strong>{formatPercent(ratio)}</strong>
            {isFull && nextLevel ? ' · выход заполнен — расширьте его' : ''}
          </>
        }
      />

      <div className="gp-actions">
        <UpgradeBlock
          player={player}
          targetId={cityNodeId(cityId)}
          verb="Расширить"
          busyLabel="Идёт расширение"
          onUpgrade={onUpgrade}
        />
      </div>

      <p className="gp-static-note">
        <Icon name="lock" size={13} strokeWidth={2} />
        Городской выход не сносится
      </p>
    </>
  );
}

/* ────────────────────────────── Закрытый город ────────────────────────────── */

function LockedCity({ player, def, onBuyCity }) {
  const cityId = def.id;
  const era = Math.max(0, Math.floor(num(player?.era, 0)));
  const cash = num(player?.cash, 0);
  const requiresEra = Math.max(0, Math.floor(num(def.requiresEra, 0)));
  const eraDef = ERAS[requiresEra] || ERAS[0];
  const eraOk = era >= requiresEra;

  const cost = Math.max(0, num(def.cost, 0));
  const canAfford = cash >= cost;
  const missing = Math.max(0, Math.ceil(cost - cash));
  const canBuy = eraOk && canAfford;

  const startCapacity = getCityCapacity(cityId, 1);
  const maxCapacity = getCityCapacity(cityId, getCityMaxLevel(cityId) || 5);

  return (
    <>
      <p className="gp-desc">{def.description}</p>

      <Stats title="Рынок">
        <TariffStat tariff={def.tariff} />
        <Stat label="Стартовая ёмкость">
          <span className="gp-stat__strong gp-text-amber">{formatKw(startCapacity)}</span>
          <span className="gp-stat__sub">до {formatKw(maxCapacity)}</span>
        </Stat>
        <Stat label="Требование">
          <span className={eraOk ? 'gp-stat__strong gp-text-green' : 'gp-stat__strong'}>{eraDef.name}</span>
        </Stat>
      </Stats>

      {!eraOk ? (
        <Note tone="warn" icon="lock" title={`Откроется в эпоху «${eraDef.name}»`}>
          Ваша эпоха: «{(ERAS[Math.min(era, ERAS.length - 1)] || ERAS[0]).name}».
        </Note>
      ) : null}

      <div className="gp-actions">
        <ActionButton
          variant="primary"
          icon={eraOk ? 'city' : 'lock'}
          title={`Купить выход · ${formatMoney(cost)}`}
          disabled={!canBuy}
          onClick={() => onBuyCity?.(cityId)}
        />

        {!eraOk ? null : !canAfford ? (
          <Hint tone="warn" icon="coin">
            Не хватает {formatMoney(missing)}
          </Hint>
        ) : (
          <Hint tone="muted" icon="info">
            После покупки выход появится на карте. Соедините его кабелем с вашей сетью — без линии город не получит энергию.
          </Hint>
        )}
      </div>
    </>
  );
}

/* ────────────────────────────── Переключатель ────────────────────────────── */

export default function CityPanel({ player, target, onUpgrade, onBuyCity }) {
  if (!target || target.kind !== 'city') return null;
  const { def, city, unlocked } = target;

  if (!unlocked) {
    return <LockedCity player={player} def={def} onBuyCity={onBuyCity} />;
  }
  return <OwnedCity player={player} def={def} city={city} onUpgrade={onUpgrade} />;
}
