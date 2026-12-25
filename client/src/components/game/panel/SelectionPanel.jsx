/**
 * Панель выбранного объекта: шапка (иконка, название, статус, закрытие)
 * и тело, зависящее от типа: здание / кабель / город.
 */
import Icon from '../../ui/Icon.jsx';
import { getCityMaxLevel } from '@shared/config.js';
import { formatLevel } from '../../../lib/format.js';
import BuildingBody from './BuildingPanel.jsx';
import WirePanel from './WirePanel.jsx';
import CityPanel from './CityPanel.jsx';
import { Badge, cityIconName, getBatteryStatus, num } from './ui.jsx';

function describeHeader(target, player) {
  if (target.kind === 'building') {
    const { node } = target;
    const { def, data } = node;
    const category = def.category;

    if (category === 'generator') {
      const level = num(data.level, 0);
      const maxLevel = num(def.maxLevel, 5);
      let badge;
      if (data.status === 'building') {
        badge = { tone: 'amber', icon: 'clock', label: 'Строится' };
      } else if (data.status === 'upgrading') {
        badge = {
          tone: 'amber',
          icon: 'upgrade',
          label: `Улучшается до ${formatLevel(num(data.targetLevel, level + 1))}`,
        };
      } else {
        badge = {
          tone: 'amber',
          icon: level >= maxLevel ? 'star' : null,
          label: `Уровень ${formatLevel(level)}`,
        };
      }
      return { kicker: 'Генератор', title: def.name, icon: def.icon, badge };
    }

    if (category === 'storage') {
      const status = getBatteryStatus(player, data);
      let badge;
      if (!status.ready) {
        badge = { tone: 'amber', icon: 'clock', label: 'Строится' };
      } else if (!status.hasComponent) {
        badge = { tone: 'green', icon: 'check', label: 'Готов' };
      } else if (status.state === 'working') {
        badge = { tone: 'green', icon: 'check', label: 'Работает' };
      } else if (status.state === 'excess') {
        badge = { tone: 'amber', icon: 'alert', label: 'Лишний' };
      } else {
        badge = { tone: 'amber', icon: 'alert', label: 'Не подключён к станциям' };
      }
      return { kicker: 'Накопитель', title: def.name, icon: def.icon, badge };
    }

    const badge =
      data.status === 'building'
        ? { tone: 'amber', icon: 'clock', label: 'Строится' }
        : data.status === 'upgrading'
          ? { tone: 'amber', icon: 'upgrade', label: 'Улучшается' }
          : { tone: 'green', icon: 'check', label: 'Готов' };
    return { kicker: 'Узел сети', title: def.name, icon: def.icon, badge };
  }

  if (target.kind === 'wire') {
    const { wire } = target;
    const level = Math.max(1, num(wire.level, 1));
    const upgrading = wire.status === 'upgrading';
    const badge = upgrading
      ? { tone: 'amber', icon: 'upgrade', label: `До уровня ${formatLevel(num(wire.targetLevel, level + 1))}` }
      : { tone: 'green', icon: 'check', label: 'Готов' };
    return {
      kicker: `Кабель · уровень ${formatLevel(level)}`,
      title: 'Кабель',
      icon: 'cable',
      badge,
    };
  }

  // Город-выход
  const { def, city, unlocked } = target;
  const kicker = `Рынок · ${def.subtitle}`;

  if (!unlocked) {
    const era = num(player?.era, 0);
    const eraOk = era >= num(def.requiresEra, 0);
    const badge = eraOk
      ? { tone: 'amber', icon: 'unlock', label: 'Доступен' }
      : { tone: 'muted', icon: 'lock', label: 'Закрыт' };
    return { kicker, title: def.name, icon: cityIconName(def), badge, cityTone: 'locked' };
  }

  const level = Math.max(1, num(city?.level, 1));
  const upgrading = city?.upgrading || null;
  const maxLevel = getCityMaxLevel(def.id) || 5;
  const badge = upgrading
    ? {
        tone: 'amber',
        icon: 'upgrade',
        label: `Расширение до ${formatLevel(num(upgrading.toLevel, level + 1))}`,
      }
    : { tone: 'amber', icon: level >= maxLevel ? 'star' : null, label: `Уровень ${formatLevel(level)}` };

  return {
    kicker,
    title: def.name,
    icon: cityIconName(def),
    badge,
    cityTone: 'unlocked',
    accent: def.accent,
  };
}

export default function SelectionPanel({ player, target, onClose, onUpgrade, onDemolish, onBuyCity, onFocusCity }) {
  if (!target) return null;
  const head = describeHeader(target, player);
  const isFocusableCity = target.kind === 'city' && target.unlocked;

  const iconClass = [
    'gp-head__icon',
    head.accent && head.cityTone !== 'locked' ? 'gp-head__icon--accent' : '',
    head.cityTone === 'locked' ? 'gp-head__icon--locked' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const iconStyle = head.accent && head.cityTone !== 'locked' ? { color: head.accent } : undefined;

  return (
    <div className="gp-selection">
      <header className="gp-head">
        <span className={iconClass} style={iconStyle}>
          <Icon name={head.icon} size={22} />
        </span>

        <div className="gp-head__main">
          <p className="gp-head__kicker">{head.kicker}</p>
          <div className="gp-head__title-row">
            <h2 className="gp-head__title">{head.title}</h2>
            {head.badge ? (
              <Badge tone={head.badge.tone} icon={head.badge.icon}>
                {head.badge.label}
              </Badge>
            ) : null}
          </div>
          {isFocusableCity ? (
            <button
              type="button"
              className="btn btn--secondary btn--xs gp-head__focus"
              onClick={() => onFocusCity?.(target.cityId)}
            >
              <Icon name="target" size={13} strokeWidth={2} />
              Показать на карте
            </button>
          ) : null}
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--icon btn--sm gp-head__close"
          onClick={() => onClose?.()}
          aria-label="Закрыть выделение"
          title="Закрыть (Esc)"
        >
          <Icon name="close" size={16} strokeWidth={2.2} />
        </button>
      </header>

      <div
        className="gp-panel__scroll scroll-thin gp-stack gp-body"
        role="region"
        aria-label="Параметры выбранного объекта"
        tabIndex={0}
      >
        {target.kind === 'building' ? (
          <BuildingBody player={player} target={target} onUpgrade={onUpgrade} onDemolish={onDemolish} />
        ) : null}
        {target.kind === 'wire' ? (
          <WirePanel player={player} target={target} onUpgrade={onUpgrade} onDemolish={onDemolish} />
        ) : null}
        {target.kind === 'city' ? (
          <CityPanel player={player} target={target} onUpgrade={onUpgrade} onBuyCity={onBuyCity} />
        ) : null}
      </div>
    </div>
  );
}
