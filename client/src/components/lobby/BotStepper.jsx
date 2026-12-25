/**
 * Степпер количества ботов: [−] N [+].
 * Используется в форме создания комнаты и в настройках комнаты (только хост).
 */
import Icon from '../ui/Icon.jsx';

export default function BotStepper({
  value = 0,
  min = 0,
  max = 3,
  onChange,
  disabled = false,
  label = 'Количество ботов',
}) {
  const current = Math.min(max, Math.max(min, Number(value) || 0));
  const canDec = !disabled && current > min;
  const canInc = !disabled && current < max;

  return (
    <div
      className={`lobby-stepper${disabled ? ' is-disabled' : ''}`}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        className="lobby-stepper__btn"
        onClick={() => canDec && onChange?.(current - 1)}
        disabled={!canDec}
        aria-label="Убрать одного бота"
        title="Убрать бота"
      >
        <Icon name="minus" size={16} strokeWidth={2.4} />
      </button>
      <span className="lobby-stepper__value" aria-live="polite" aria-atomic="true">
        {current}
      </span>
      <button
        type="button"
        className="lobby-stepper__btn"
        onClick={() => canInc && onChange?.(current + 1)}
        disabled={!canInc}
        aria-label="Добавить одного бота"
        title="Добавить бота"
      >
        <Icon name="plus" size={16} strokeWidth={2.4} />
      </button>
    </div>
  );
}
