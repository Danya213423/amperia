/**
 * Примитивы правой панели игры «АМПЕРИЯ» и общие вычисления для её секций.
 * Все CSS-классы — с префиксом gp- (см. client/src/styles/game-panel.css).
 */
import Icon from '../../ui/Icon.jsx';
import {
  BATTERY_MULTIPLIER,
  MAX_BATTERIES_PER_GENERATOR,
  MAX_BATTERY_FACTOR,
  cityIdFromNodeId,
  getCityDef,
  getGeneratorBaseOutput,
  isCityNodeId,
} from '@shared/config.js';
import { getDemolishQuote, getNode, getUpgradeQuote } from '@shared/engine.js';
import { formatDuration, formatLevel, formatMoney, plural } from '../../../lib/format.js';

/* ────────────────────────────── Числа и сеть ────────────────────────────── */

export function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp01(value) {
  const n = num(value, 0);
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

/** Компонента сети, в которую входит узел (здание или выход в город). */
export function findComponent(power, nodeId) {
  const list = power?.components;
  if (!Array.isArray(list) || !nodeId) return null;
  return list.find((c) => c && Array.isArray(c.nodeIds) && c.nodeIds.includes(nodeId)) || null;
}

/** Текст предупреждения о лишних аккумуляторах именно для этой компоненты. */
export function getComponentWarning(power, comp) {
  if (!comp) return null;
  const genCount = Array.isArray(comp.generatorIds) ? comp.generatorIds.length : 0;
  const total = num(comp.totalBatteries, Array.isArray(comp.batteryIds) ? comp.batteryIds.length : 0);
  const limit = MAX_BATTERIES_PER_GENERATOR * genCount;
  if (total <= limit) return null;

  const warnings = Array.isArray(power?.warnings) ? power.warnings : [];
  const exact = warnings.find(
    (w) =>
      w &&
      w.code === 'WASTED_BATTERIES' &&
      typeof w.text === 'string' &&
      w.text.includes(`из ${total}`) &&
      w.text.includes(`генераторов: ${genCount}`),
  );
  if (exact) return exact.text;

  const fallback = warnings.find((w) => w && w.code === 'WASTED_BATTERIES' && typeof w.text === 'string');
  if (fallback) return fallback.text;

  const excess = total - limit;
  return `Лишние аккумуляторы не работают: ${excess} шт. из ${total} не используются (генераторов: ${genCount}, максимум: ${limit})`;
}

/**
 * Какой бонус получает конкретная станция в своей компоненте.
 * Повторяет правило shared/power.js: генераторы сортируются по базовой мощности (убыв.),
 * i-й получает 2 аккумулятора, если effective >= 2i+2, иначе 1, если effective >= 2i+1.
 * Для строящейся станции (level 0) считается прогноз после запуска.
 */
export function computeGeneratorFactor(player, comp, building) {
  const level = num(building?.level, 0);
  const isReady = level >= 1;
  const empty = {
    hasComponent: false,
    prospective: !isReady,
    isReady,
    assigned: 0,
    mult: 1,
    genCount: 0,
    totalBatteries: 0,
    limit: 0,
    effective: 0,
  };
  if (!comp || !building) return empty;

  const readyGenerators = (Array.isArray(comp.generatorIds) ? comp.generatorIds : [])
    .map((gid) => {
      const b = player?.buildings?.[gid];
      const base = b ? getGeneratorBaseOutput(b.type, num(b.level, 0)) : 0;
      return { id: gid, base };
    })
    .filter((g) => g.base > 0);

  const totalBatteries = num(comp.totalBatteries, Array.isArray(comp.batteryIds) ? comp.batteryIds.length : 0);
  const limit = MAX_BATTERIES_PER_GENERATOR * readyGenerators.length;

  const list = readyGenerators.slice();
  if (!isReady) {
    const base = getGeneratorBaseOutput(building.type, Math.max(1, num(building.targetLevel, 1)));
    if (base > 0) list.push({ id: building.id, base });
  }
  list.sort((a, b) => b.base - a.base || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const index = list.findIndex((g) => g.id === building.id);
  if (index < 0) {
    return { ...empty, hasComponent: true, genCount: readyGenerators.length, totalBatteries, limit, effective: num(comp.effectiveBatteries, 0) };
  }

  const effective = isReady
    ? num(comp.effectiveBatteries, 0)
    : Math.min(totalBatteries, MAX_BATTERIES_PER_GENERATOR * list.length);
  let assigned = 0;
  if (effective >= 2 * index + 2) assigned = 2;
  else if (effective >= 2 * index + 1) assigned = 1;

  return {
    hasComponent: true,
    prospective: !isReady,
    isReady,
    assigned,
    mult: BATTERY_MULTIPLIER ** assigned,
    genCount: readyGenerators.length,
    totalBatteries,
    limit,
    effective: num(comp.effectiveBatteries, 0),
  };
}

/**
 * Статус аккумулятора в сети:
 * working — работает (есть готовые станции и аккумулятор в пределах лимита 2×генераторов);
 * idle — в компоненте нет готовых генераторов;
 * excess — аккумуляторов в компоненте больше лимита (лишний);
 * building — ещё строится (для него state — прогноз после постройки).
 */
export function getBatteryStatus(player, building) {
  const comp = findComponent(player?.power, building?.id);
  const ready = building?.status === 'ready' && num(building?.level, 0) >= 1;
  if (!comp) {
    return {
      ready,
      hasComponent: false,
      state: ready ? 'working' : 'building',
      genCount: 0,
      total: 0,
      limit: 0,
      prospectiveTotal: 0,
      excess: false,
      warning: null,
    };
  }

  const genCount = Array.isArray(comp.generatorIds) ? comp.generatorIds.length : 0;
  const total = num(comp.totalBatteries, Array.isArray(comp.batteryIds) ? comp.batteryIds.length : 0);
  const limit = MAX_BATTERIES_PER_GENERATOR * genCount;
  const warning = getComponentWarning(player?.power, comp);

  if (!ready) {
    const prospectiveTotal = total + 1;
    const state = genCount <= 0 ? 'idle' : prospectiveTotal > limit ? 'excess' : 'working';
    return {
      ready,
      hasComponent: true,
      state,
      genCount,
      total,
      limit,
      prospectiveTotal,
      excess: prospectiveTotal > limit,
      warning,
    };
  }

  const state = genCount <= 0 ? 'idle' : total > limit ? 'excess' : 'working';
  return {
    ready,
    hasComponent: true,
    state,
    genCount,
    total,
    limit,
    prospectiveTotal: total,
    excess: total > limit,
    warning,
  };
}

/* ────────────────────────────── Имена и иконки ────────────────────────────── */

const CITY_ICONS = {
  home: 'home',
  resort: 'sparkles',
  factory: 'building',
  future: 'star',
};

/** Иконка города из Icon.jsx (в конфиге встречаются имена resort/factory/future). */
export function cityIconName(def) {
  if (!def) return 'city';
  return CITY_ICONS[def.icon] || 'city';
}

/** Название узла-конца кабеля: здание или купленный город. */
export function getEndpointName(player, nodeId) {
  const node = getNode(player, nodeId);
  if (!node) return nodeId || '—';
  if (node.kind === 'exit') return node.def?.name || 'Город';
  return node.def?.name || nodeId || '—';
}

/**
 * Разбор selectedId в цель для SelectionPanel.
 * Поддерживает: id здания ('b1'), id кабеля ('w1'), 'exit:<cityId>' (в т.ч. ещё не купленный город).
 * null — объект не найден (например, только что снесён).
 */
export function resolveSelection(player, selectedId) {
  if (!player || typeof selectedId !== 'string' || !selectedId) return null;

  if (isCityNodeId(selectedId)) {
    const cityId = cityIdFromNodeId(selectedId);
    const def = getCityDef(cityId);
    if (!def) return null;
    const city = player.cities?.[cityId] || null;
    const unlocked = Boolean(city?.unlocked);
    const node = unlocked ? getNode(player, selectedId) : null;
    if (unlocked && !node) return null;
    return { kind: 'city', cityId, def, city, unlocked, node };
  }

  const wire = player.wires?.[selectedId];
  if (wire) return { kind: 'wire', id: selectedId, wire };

  const node = getNode(player, selectedId);
  if (!node) return null;
  if (node.kind === 'exit') {
    return { kind: 'city', cityId: node.cityId, def: node.def, city: node.data, unlocked: true, node };
  }
  if (node.kind === 'building') return { kind: 'building', id: selectedId, node };
  return null;
}

/* ────────────────────────────── Примитивы ────────────────────────────── */

export function Badge({ tone = 'plain', icon, children, className = '' }) {
  const toneClass = tone && tone !== 'plain' ? ` badge--${tone}` : '';
  return (
    <span className={`badge gp-badge${toneClass}${className ? ` ${className}` : ''}`}>
      {icon ? <Icon name={icon} size={11} strokeWidth={2.4} /> : null}
      {children}
    </span>
  );
}

export function ProgressBar({ value, tone = 'amber', label, className = '' }) {
  const pct = clamp01(value);
  return (
    <div
      className={`gp-progress${className ? ` ${className}` : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct * 100)}
      aria-label={label}
    >
      <div className={`gp-progress__fill gp-progress__fill--${tone}`} style={{ width: `${pct * 100}%` }} />
    </div>
  );
}

/** Блок прогресса стройки/улучшения/расширения с подписью «Осталось …». */
export function TimerBlock({ label, timer, timerTotal, icon = 'clock' }) {
  const left = Math.max(0, num(timer, 0));
  const total = Math.max(0, num(timerTotal, 0));
  const progress = total > 0 ? clamp01(1 - left / total) : 0;
  const pct = Math.round(progress * 100);
  return (
    <div className="gp-timer">
      <div className="gp-timer__head">
        <span className="gp-timer__label">
          <Icon name={icon} size={13} strokeWidth={2.2} />
          {label}
        </span>
        <span className="gp-timer__left">Осталось {formatDuration(left)}</span>
      </div>
      <ProgressBar value={progress} label={`${label}: ${pct}%`} />
    </div>
  );
}

export function Note({ tone = 'muted', icon = 'info', title, children }) {
  return (
    <div className={`gp-note gp-note--${tone}`}>
      <Icon name={icon} size={15} strokeWidth={2} />
      <div className="gp-note__body">
        {title ? <strong className="gp-note__title">{title}</strong> : null}
        {children}
      </div>
    </div>
  );
}

export function Hint({ tone = 'muted', icon, children }) {
  return (
    <p className={`gp-hint gp-hint--${tone}`}>
      {icon ? <Icon name={icon} size={13} strokeWidth={2.1} /> : null}
      <span>{children}</span>
    </p>
  );
}

export function Stats({ title, children }) {
  return (
    <div className="gp-section">
      {title ? <h3 className="gp-section__title">{title}</h3> : null}
      <div className="gp-stats">{children}</div>
    </div>
  );
}

export function Stat({ label, children }) {
  return (
    <div className="gp-stat">
      <span className="gp-stat__label">{label}</span>
      <span className="gp-stat__value">{children}</span>
    </div>
  );
}

export function Meter({ label, value, ratio, hint, tone = 'amber', ariaLabel, className = '' }) {
  return (
    <div className={`gp-meter${className ? ` ${className}` : ''}`}>
      <div className="gp-meter__head">
        <span className="gp-meter__label">{label}</span>
        <span className="gp-meter__value">{value}</span>
      </div>
      <ProgressBar value={ratio} tone={tone} label={ariaLabel || label} />
      {hint ? <p className="gp-meter__foot">{hint}</p> : null}
    </div>
  );
}

export function ActionButton({
  variant = 'primary',
  icon,
  title,
  meta,
  disabled = false,
  onClick,
  className = '',
  ariaLabel,
}) {
  return (
    <button
      type="button"
      className={`btn btn--${variant} btn--sm btn--block gp-action${className ? ` ${className}` : ''}`}
      disabled={Boolean(disabled)}
      onClick={onClick}
      aria-label={ariaLabel}
    >
      <span className="gp-action__title">
        {icon ? <Icon name={icon} size={14} strokeWidth={2.1} /> : null}
        {title}
      </span>
      {meta ? <span className="gp-action__meta">{meta}</span> : null}
    </button>
  );
}

/**
 * Кнопка улучшения здания / кабеля / города ('exit:<cityId>') по данным getUpgradeQuote.
 * Сама объясняет, почему действие недоступно (макс. уровень, идёт улучшение, не хватает денег).
 */
export function UpgradeBlock({
  player,
  targetId,
  verb = 'Улучшить',
  busyLabel = 'Идёт улучшение',
  maxLabel = 'Максимальный уровень',
  icon = 'upgrade',
  onUpgrade,
}) {
  const quote = getUpgradeQuote(player, targetId);
  if (!quote) return null;
  const cash = num(player?.cash, 0);

  if (!quote.ok) {
    if (quote.reason === 'MAX_LEVEL') {
      return (
        <div className="gp-upgrade">
          <ActionButton variant="secondary" icon="check" title={maxLabel} disabled />
          <Hint tone="muted">Достигнут максимальный уровень.</Hint>
        </div>
      );
    }
    if (quote.reason === 'BUSY') {
      return (
        <div className="gp-upgrade">
          <ActionButton variant="secondary" icon="clock" title={busyLabel} disabled />
          <Hint tone="muted">{busyLabel} — дождитесь завершения.</Hint>
        </div>
      );
    }
    return null;
  }

  const cost = num(quote.cost, 0);
  const time = num(quote.time, 0);
  const missing = Math.max(0, Math.ceil(cost - cash));
  const canAfford = cash >= cost;

  return (
    <div className="gp-upgrade">
      <ActionButton
        variant="primary"
        icon={icon}
        title={`${verb} до ${formatLevel(quote.targetLevel)}`}
        meta={`${formatMoney(cost)} · ${formatDuration(time)}`}
        disabled={!canAfford}
        onClick={() => onUpgrade?.(targetId)}
      />
      {!canAfford ? (
        <Hint tone="warn" icon="coin">
          Не хватает {formatMoney(missing)}
        </Hint>
      ) : null}
    </div>
  );
}

/** Кнопка сноса здания/кабеля по данным getDemolishQuote + предупреждение о снимаемых кабелях. */
export function DemolishControl({ player, targetId, onDemolish }) {
  const quote = getDemolishQuote(player, targetId);
  if (!quote?.ok) return null;
  const wires = Array.isArray(quote.removedWires) ? quote.removedWires : [];
  return (
    <div className="gp-upgrade gp-demolish">
      <ActionButton
        variant="danger"
        icon="trash"
        title={`Снести · вернуть ${formatMoney(num(quote.refund, 0))}`}
        onClick={() => onDemolish?.(targetId)}
      />
      {wires.length > 0 ? (
        <Hint tone="danger" icon="alert">
          Подключённые кабели тоже снимутся: {wires.length} {plural(wires.length, ['кабель', 'кабеля', 'кабелей'])}. Их возврат уже учтён в сумме.
        </Hint>
      ) : null}
    </div>
  );
}
