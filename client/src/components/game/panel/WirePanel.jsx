/**
 * Тело SelectionPanel для кабеля: пропускная способность, длина, концы, улучшение и снос.
 */
import { MAX_WIRE_LEVEL, getWireCapacity } from '@shared/config.js';
import { formatKw, formatLevel, plural } from '../../../lib/format.js';
import { DemolishControl, Note, Stat, Stats, TimerBlock, UpgradeBlock, getEndpointName, num } from './ui.jsx';

export default function WirePanel({ player, target, onUpgrade, onDemolish }) {
  const wire = target?.wire;
  if (!wire) return null;

  const level = Math.max(1, num(wire.level, 1));
  const upgrading = wire.status === 'upgrading';
  const targetLevel = num(wire.targetLevel, level + 1);
  const nextLevel = upgrading ? targetLevel : level < MAX_WIRE_LEVEL ? level + 1 : null;

  const currentCapacity = getWireCapacity(level);
  const nextCapacity = nextLevel != null && nextLevel > level ? getWireCapacity(nextLevel) : null;

  const length = Math.max(0, num(wire.length, 0));
  const nameA = getEndpointName(player, wire.a);
  const nameB = getEndpointName(player, wire.b);
  const load = player?.power?.wireLoads?.[wire.id] || null;
  const overloaded = Boolean(load && load.needsUpgrade);

  return (
    <>
      {overloaded ? (
        <Note tone="danger" icon="alert" title="Кабель перегружен — нужно улучшение">
          {`Сейчас проходит ${formatKw(Math.round(load.flow))} из ${formatKw(currentCapacity)}. `}
          {level < MAX_WIRE_LEVEL
            ? 'Часть энергии не доходит до городов. Улучшите кабель, чтобы продавать больше.'
            : 'Кабель уже максимального уровня — добавьте параллельную линию или расширьте город.'}
        </Note>
      ) : null}

      {upgrading ? (
        <TimerBlock
          label={`Идёт улучшение до ${formatLevel(targetLevel)}`}
          timer={wire.timer}
          timerTotal={wire.timerTotal}
          icon="upgrade"
        />
      ) : null}

      <div className="gp-highlight">
        <span className="gp-highlight__label">Пропускная способность</span>
        <span className="gp-highlight__value">
          <span>{formatKw(currentCapacity)}</span>
          {nextCapacity != null ? (
            <>
              <span className="gp-arrow" aria-hidden="true">
                →
              </span>
              <span className="gp-highlight__next">{formatKw(nextCapacity)}</span>
            </>
          ) : (
            <span className="gp-tag">макс.</span>
          )}
        </span>
      </div>

      <Stats title="Линия">
        <Stat label="Длина">
          <span className="gp-stat__strong">
            {length} {plural(length, ['клетка', 'клетки', 'клеток'])}
          </span>
        </Stat>
        <Stat label="Соединяет">
          <span className="gp-wire-ends">
            {nameA}
            <span className="gp-arrow" aria-hidden="true">
              ↔
            </span>
            {nameB}
          </span>
        </Stat>
      </Stats>

      <p className="gp-caption">
        {upgrading
          ? 'После улучшения пропускная способность линии вырастет — поток по кабелю увеличится.'
          : level < MAX_WIRE_LEVEL
            ? 'Кабель передаёт поток в обе стороны. Улучшение поднимает пропускную способность линии.'
            : 'Кабель максимального уровня — самая мощная магистраль сети.'}
      </p>

      <div className="gp-actions">
        <UpgradeBlock
          player={player}
          targetId={wire.id}
          verb="Улучшить"
          busyLabel="Идёт улучшение"
          onUpgrade={onUpgrade}
        />
        <DemolishControl player={player} targetId={wire.id} onDemolish={onDemolish} />
      </div>
    </>
  );
}
