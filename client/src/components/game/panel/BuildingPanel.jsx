/**
 * Тело SelectionPanel для зданий: генератор, аккумулятор, трансформатор.
 */
import {
  BATTERY_MULTIPLIER,
  MAX_BATTERIES_PER_GENERATOR,
  MAX_BATTERY_FACTOR,
  MAX_LEVEL,
  getGeneratorBaseOutput,
} from '@shared/config.js';
import { formatKw, formatLevel } from '../../../lib/format.js';
import {
  DemolishControl,
  Meter,
  Note,
  ProgressBar,
  Stat,
  Stats,
  TimerBlock,
  UpgradeBlock,
  clamp01,
  computeGeneratorFactor,
  findComponent,
  getBatteryStatus,
  getComponentWarning,
  num,
} from './ui.jsx';

function Arrow() {
  return (
    <span className="gp-arrow" aria-hidden="true">
      →
    </span>
  );
}

/* ────────────────────────────── Генератор ────────────────────────────── */

function generatorCaption(level, factor) {
  if (level < 1) return 'После запуска станция получит бонус от аккумуляторов своей сети.';
  if (factor.assigned >= MAX_BATTERIES_PER_GENERATOR) {
    return 'Станция получает 2 аккумулятора — максимальный бонус ×4.';
  }
  if (factor.assigned === 1) return 'Станции достался 1 аккумулятор из 2 — добавьте ещё один в сеть.';
  if (factor.genCount <= 0) return 'В компоненте пока нет готовых станций.';
  return 'Станции не досталось аккумуляторов — добавьте их в сеть.';
}

function GeneratorBody({ player, node, onUpgrade, onDemolish }) {
  const { data: building, def } = node;
  const buildingId = node.id;
  const level = num(building.level, 0);
  const maxLevel = num(def.maxLevel, MAX_LEVEL);
  const isBuilding = building.status === 'building';
  const isUpgrading = building.status === 'upgrading';

  const power = player?.power || null;
  const comp = findComponent(power, buildingId);
  const warning = getComponentWarning(power, comp);
  const factor = computeGeneratorFactor(player, comp, building);

  const baseNow = level >= 1 ? getGeneratorBaseOutput(def.key, level) : 0;
  const baseNext =
    level >= 1
      ? level < maxLevel
        ? getGeneratorBaseOutput(def.key, level + 1)
        : null
      : getGeneratorBaseOutput(def.key, Math.max(1, num(building.targetLevel, 1)));
  const currentOutput = level >= 1 ? baseNow * factor.mult : 0;

  const progress = building.status === 'ready'
    ? null
    : {
        label: isBuilding
          ? 'Идёт строительство'
          : `Идёт улучшение до ${formatLevel(num(building.targetLevel, level + 1))}`,
        timer: building.timer,
        timerTotal: building.timerTotal,
      };

  return (
    <>
      {progress ? (
        <TimerBlock
          label={progress.label}
          timer={progress.timer}
          timerTotal={progress.timerTotal}
          icon={isBuilding ? 'clock' : 'upgrade'}
        />
      ) : null}

      <p className="gp-desc">{def.description}</p>

      <Stats title="Паспорт станции">
        <Stat label="Мощность">
          {level < 1 ? (
            <>
              <span className="gp-stat__strong gp-text-amber">Строится</span>
              <span className="gp-stat__sub">→ {formatKw(baseNext)}</span>
            </>
          ) : baseNext != null ? (
            <>
              <span className="gp-stat__strong gp-text-amber">{formatKw(baseNow)}</span>
              <Arrow />
              <span className="gp-stat__strong">{formatKw(baseNext)}</span>
            </>
          ) : (
            <>
              <span className="gp-stat__strong gp-text-amber">{formatKw(baseNow)}</span>
              <span className="gp-tag">макс.</span>
            </>
          )}
        </Stat>

        {level >= 1 && factor.hasComponent ? (
          <Stat label="Отдача станции">
            <span className="gp-stat__strong">{formatKw(currentOutput)}</span>
            <span className="gp-stat__sub">с бонусом ×{factor.mult}</span>
          </Stat>
        ) : null}

        {factor.hasComponent ? (
          <>
            <Stat label={factor.prospective ? 'Множитель после запуска' : 'Множитель станции'}>
              <span className="gp-stat__strong gp-text-amber">×{factor.mult}</span>
              <span className="gp-stat__sub">/ ×{MAX_BATTERY_FACTOR}</span>
            </Stat>
            <Stat label="Аккумуляторы в сети">
              <span className={`gp-stat__strong${factor.totalBatteries > factor.limit ? ' gp-text-amber' : ''}`}>
                {factor.totalBatteries}
              </span>
              <span className="gp-stat__sub">из {factor.limit}</span>
            </Stat>
          </>
        ) : null}
      </Stats>

      {factor.hasComponent ? <p className="gp-caption">{generatorCaption(level, factor)}</p> : null}

      {warning ? (
        <Note tone="warn" icon="alert">
          {warning}
        </Note>
      ) : null}

      <div className="gp-actions">
        <UpgradeBlock
          player={player}
          targetId={buildingId}
          verb="Улучшить"
          busyLabel={isBuilding ? 'Идёт строительство' : 'Идёт улучшение'}
          onUpgrade={onUpgrade}
        />
        <DemolishControl player={player} targetId={buildingId} onDemolish={onDemolish} />
      </div>
    </>
  );
}

/* ────────────────────────────── Аккумулятор ────────────────────────────── */

function BatteryBody({ player, node, onDemolish }) {
  const { data: building, def } = node;
  const buildingId = node.id;
  const status = getBatteryStatus(player, building);

  let note = null;
  if (!status.ready) {
    if (!status.hasComponent || status.state === 'working') {
      note = {
        tone: 'info',
        icon: 'info',
        text: 'После постройки аккумулятор начнёт удваивать мощность станций в сети.',
      };
    } else if (status.state === 'excess') {
      note = {
        tone: 'warn',
        icon: 'alert',
        text: `После постройки аккумулятор станет лишним: станций — ${status.genCount}, аккумуляторов будет ${status.prospectiveTotal} при максимуме ${status.limit}.`,
      };
    } else {
      note = {
        tone: 'warn',
        icon: 'alert',
        text: 'После постройки аккумулятор не заработает: в его компоненте нет готовых станций.',
      };
    }
  } else if (status.state === 'idle') {
    note = {
      tone: 'warn',
      icon: 'alert',
      text: 'В этой части сети нет работающих станций. Соедините аккумулятор кабелем с генератором.',
    };
  } else if (status.state === 'excess') {
    note = {
      tone: 'warn',
      icon: 'alert',
      text:
        status.warning ||
        `Аккумулятор лишний: станций — ${status.genCount}, аккумуляторов — ${status.total} при максимуме ${status.limit}.`,
    };
  }

  return (
    <>
      {building.status === 'building' ? (
        <TimerBlock label="Идёт строительство" timer={building.timer} timerTotal={building.timerTotal} icon="clock" />
      ) : null}

      <p className="gp-desc">{def.description}</p>

      <Stats title="Бонус и сеть">
        <Stat label="Бонус">
          <span className="gp-stat__strong gp-text-amber">×{BATTERY_MULTIPLIER}</span>
          <span className="gp-stat__sub">к мощности станций</span>
        </Stat>
        {status.hasComponent ? (
          <>
            <Stat label="Генераторов в сети">
              <span className="gp-stat__strong">{status.genCount}</span>
            </Stat>
            <Stat label="Аккумуляторов в сети">
              <span className={`gp-stat__strong${status.state === 'excess' ? ' gp-text-amber' : ''}`}>
                {status.total}
              </span>
              <span className="gp-stat__sub">из {status.limit}</span>
            </Stat>
          </>
        ) : null}
      </Stats>

      {note ? (
        <Note tone={note.tone} icon={note.icon}>
          {note.text}
        </Note>
      ) : null}

      <div className="gp-actions">
        <DemolishControl player={player} targetId={buildingId} onDemolish={onDemolish} />
      </div>
    </>
  );
}

/* ────────────────────────────── Трансформатор ────────────────────────────── */

function TransformerBody({ player, node, onDemolish }) {
  const { data: building, def } = node;
  const buildingId = node.id;
  const power = player?.power || null;
  const comp = findComponent(power, buildingId);
  const warning = getComponentWarning(power, comp);

  const portsUsed = num(node.portsUsed, 0);
  const portsTotal = num(node.portsTotal, 0);
  const portsFree = Math.max(0, portsTotal - portsUsed);
  const portsRatio = portsTotal > 0 ? clamp01(portsUsed / portsTotal) : 0;
  const portsFull = portsTotal > 0 && portsUsed >= portsTotal;

  const delivered = comp ? num(comp.deliveredKw, 0) : 0;
  const potential = comp ? num(comp.potentialKw, 0) : 0;
  const ratio = potential > 0 ? clamp01(delivered / potential) : 0;

  return (
    <>
      {building.status === 'building' ? (
        <TimerBlock label="Идёт строительство" timer={building.timer} timerTotal={building.timerTotal} icon="clock" />
      ) : null}

      <p className="gp-desc">{def.description}</p>

      <Stats title="Узел сети">
        <Stat label="Порты">
          <span className={`gp-stat__strong${portsFull ? ' gp-text-amber' : ''}`}>
            {portsUsed} / {portsTotal}
          </span>
          <span className="gp-stat__sub">{portsFull ? 'свободных нет' : `свободно ${portsFree}`}</span>
        </Stat>
      </Stats>

      <div className="gp-meter gp-meter--slim">
        <ProgressBar
          value={portsRatio}
          tone={portsFull ? 'amber' : 'cyan'}
          label={`Занято портов: ${portsUsed} из ${portsTotal}`}
        />
      </div>

      <Meter
        label="Мощность компоненты"
        value={
          comp ? (
            <>
              {formatKw(delivered)} <span className="gp-meter__of">/ {formatKw(potential)}</span>
            </>
          ) : (
            '—'
          )
        }
        ratio={ratio}
        tone={delivered > 0 ? 'amber' : 'soft'}
        hint={comp ? 'Продано / потенциал энергии в этой компоненте сети.' : 'Нет данных о компоненте сети.'}
        ariaLabel={`Мощность компоненты: продано ${formatKw(delivered)} из ${formatKw(potential)}`}
      />

      {warning ? (
        <Note tone="warn" icon="alert">
          {warning}
        </Note>
      ) : null}

      <div className="gp-actions">
        <DemolishControl player={player} targetId={buildingId} onDemolish={onDemolish} />
      </div>
    </>
  );
}

/* ────────────────────────────── Переключатель по категории ────────────────────────────── */

export default function BuildingPanel({ player, target, onUpgrade, onDemolish }) {
  const node = target?.node;
  const category = node?.def?.category;
  if (!node) return null;

  if (category === 'generator') {
    return <GeneratorBody player={player} node={node} onUpgrade={onUpgrade} onDemolish={onDemolish} />;
  }
  if (category === 'storage') {
    return <BatteryBody player={player} node={node} onDemolish={onDemolish} />;
  }
  return <TransformerBody player={player} node={node} onDemolish={onDemolish} />;
}
