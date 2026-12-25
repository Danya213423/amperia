/**
 * Сегментированный переключатель сложности ботов: Новичок / Деловой / Магнат.
 * easy → normal → hard. Используется в форме создания и в настройках комнаты.
 */
import { DIFFICULTIES, normalizeDifficulty } from './lobbyUtils.js';

export default function DifficultyControl({
  value = 'normal',
  onChange,
  disabled = false,
  label = 'Сложность ботов',
}) {
  const current = normalizeDifficulty(value);

  return (
    <div
      className={`lobby-seg${disabled ? ' is-disabled' : ''}`}
      role="group"
      aria-label={label}
    >
      {DIFFICULTIES.map((item) => {
        const active = item.id === current;
        return (
          <button
            key={item.id}
            type="button"
            className={`lobby-seg__btn${active ? ' is-active' : ''}`}
            aria-pressed={active}
            disabled={disabled}
            title={item.hint}
            onClick={() => {
              if (disabled || active) return;
              onChange?.(item.id);
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
