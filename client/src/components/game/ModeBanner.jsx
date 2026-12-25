import { BUILDINGS } from '@shared/config';
import Icon from '../ui/Icon';
import '../../styles/game-build.css';

/**
 * Плавающая подсказка активного режима (стройка / кабель / снос).
 *
 * Пропсы (контракт GamePage):
 *   tool         — null | ключ здания | 'wire' | 'demolish'
 *   wireSourceId — первый выбранный узел в режиме кабеля (или null)
 *   onCancel     — () => void, вызывается по кнопке «Отмена (Esc)»
 *
 * Контейнер сам имеет pointer-events: none; кликабельна только кнопка отмены.
 * Позиционирует плашку GamePage (например, absolute сверху по центру под RaceBar).
 * Если инструмент не выбран — возвращает null.
 */

function getBannerModel(tool, wireSourceId) {
  if (!tool) return null;

  const def = BUILDINGS[tool];
  if (def) {
    const text = def.waterOnly
      ? 'ЛКМ — поставить на клетку реки · ПКМ — отмена'
      : 'ЛКМ — поставить на свободную клетку · ПКМ — отмена';
    return {
      tone: 'amber',
      icon: def.icon,
      step: 'build',
      title: `Стройка: ${def.name}`,
      text,
    };
  }

  if (tool === 'wire') {
    return {
      tone: 'amber',
      icon: 'cable',
      step: wireSourceId ? 'wire-2' : 'wire-1',
      title: 'Кабель',
      text: wireSourceId
        ? 'Выберите второй объект'
        : 'Выберите первый объект: станцию, аккумулятор, трансформатор или город',
      badge: wireSourceId ? 'шаг 2 из 2' : 'шаг 1 из 2',
    };
  }

  if (tool === 'demolish') {
    return {
      tone: 'red',
      icon: 'demolish',
      step: 'demolish',
      title: 'Снос',
      text: 'Выберите здание или кабель · возврат 50%',
    };
  }

  return null;
}

export function ModeBanner({ tool, wireSourceId, onCancel }) {
  const model = getBannerModel(tool, wireSourceId);
  if (!model) return null;

  return (
    <div
      className={`gb-banner gb-banner--${model.tone}`}
      role="status"
      aria-live="polite"
    >
      <span className="gb-banner__icon" aria-hidden="true">
        <Icon name={model.icon} size={17} strokeWidth={1.85} />
      </span>

      <div className="gb-banner__body" key={`${model.step}:${model.title}`}>
        <span className="gb-banner__title">{model.title}</span>
        <span className="gb-banner__text">{model.text}</span>
        {model.badge && <span className="gb-banner__badge">{model.badge}</span>}
      </div>

      <button
        type="button"
        className="gb-banner__cancel"
        onClick={onCancel}
        aria-label="Отмена (Esc)"
        title="Отмена (Esc)"
      >
        <Icon name="close" size={13} strokeWidth={2.2} />
        <span className="gb-banner__btn-text">Отмена</span>
        <kbd className="kbd gb-banner__kbd">Esc</kbd>
      </button>
    </div>
  );
}

export default ModeBanner;
