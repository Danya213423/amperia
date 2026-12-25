/**
 * Глобальная модалка настроек «АМПЕРИИ».
 * Открывается при store.modal === 'settings' (setModal('settings')).
 * Все изменения идут через updateSettings: стор сам валидирует значения и сохраняет их в localStorage.
 */
import { useCallback, useId } from 'react';
import { DEFAULT_SETTINGS, useGameStore } from '../../lib/useGameStore.js';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';

const QUALITY_OPTIONS = [
  {
    value: 'high',
    label: 'Высокое',
    icon: 'sparkles',
    hint: 'Тени, свечение, частицы и сглаживание. Максимум атмосферы.',
  },
  {
    value: 'low',
    label: 'Низкое',
    icon: 'gpu',
    hint: 'Без теней и тяжёлых эффектов. Стабильный FPS на слабых ПК.',
  },
];

function clampVolume(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.volume;
  return Math.min(1, Math.max(0, n));
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      onClick={() => onChange(!checked)}
    >
      <span className="switch__thumb" aria-hidden="true" />
    </button>
  );
}

function SwitchRow({ icon, title, desc, checked, onChange, label }) {
  return (
    <div className={`setting-row${checked ? ' is-active' : ''}`}>
      <span className="setting-row__icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <div className="setting-row__main">
        <div className="setting-row__title">{title}</div>
        <p className="setting-row__desc">{desc}</p>
      </div>
      <div className="setting-row__control">
        <span className={`setting-row__state${checked ? ' is-on' : ''}`} aria-hidden="true">
          {checked ? 'Вкл' : 'Выкл'}
        </span>
        <Switch checked={checked} onChange={onChange} label={label} />
      </div>
    </div>
  );
}

export function SettingsModal() {
  const uid = useId();
  const modal = useGameStore((s) => s.modal);
  const storedSettings = useGameStore((s) => s.settings);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const setModal = useGameStore((s) => s.setModal);

  const close = useCallback(() => {
    if (typeof setModal === 'function') setModal(null);
  }, [setModal]);

  if (modal !== 'settings') return null;

  const settings = storedSettings || DEFAULT_SETTINGS;
  const sound = settings.sound !== false;
  const volume = clampVolume(settings.volume);
  const volumePct = Math.round(volume * 100);
  const quality = settings.quality === 'low' ? 'low' : 'high';
  const qualityHint = QUALITY_OPTIONS.find((opt) => opt.value === quality)?.hint || '';
  const showHints = settings.showHints !== false;
  const cameraShake = Boolean(settings.cameraShake);

  const update = (partial) => {
    if (typeof updateSettings === 'function') updateSettings(partial);
  };

  const isDefault =
    sound === DEFAULT_SETTINGS.sound &&
    volume === DEFAULT_SETTINGS.volume &&
    quality === DEFAULT_SETTINGS.quality &&
    showHints === DEFAULT_SETTINGS.showHints &&
    cameraShake === DEFAULT_SETTINGS.cameraShake;

  const volumeId = `${uid}-volume`;
  const qualityTitleId = `${uid}-quality`;

  return (
    <Modal
      open
      onClose={close}
      title="Настройки"
      subtitle="Звук, графика и подсказки. Изменения сохраняются автоматически."
      icon="settings"
      width={620}
      className="modal--settings"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm modal__foot-lead"
            onClick={() => update({ ...DEFAULT_SETTINGS })}
            disabled={isDefault}
          >
            <Icon name="refresh" size={15} />
            Сбросить
          </button>
          <button type="button" className="btn btn--primary" onClick={close}>
            Готово
          </button>
        </>
      }
    >
      <div className="settings">
        {/* ── Звук ── */}
        <section className="settings-group" aria-labelledby={`${uid}-sound-group`}>
          <h3 className="settings-group__title" id={`${uid}-sound-group`}>
            Звук
          </h3>

          <SwitchRow
            icon={sound ? 'volume' : 'volumeOff'}
            title="Звук игры"
            desc="Клики, стройка, сигналы пика спроса и победы."
            checked={sound}
            onChange={(next) => update({ sound: next })}
            label="Звук игры"
          />

          <div className={`setting-row setting-row--slider${sound ? '' : ' is-muted'}`}>
            <span className="setting-row__icon" aria-hidden="true">
              <Icon name="volume" size={18} />
            </span>
            <div className="setting-row__main">
              <div className="setting-range__head">
                <label className="setting-row__title" htmlFor={volumeId}>
                  Громкость
                </label>
                <output className="setting-range__value" htmlFor={volumeId}>
                  {volumePct}%
                </output>
              </div>
              <input
                id={volumeId}
                className="range"
                type="range"
                min="0"
                max="100"
                step="1"
                value={volumePct}
                disabled={!sound}
                onChange={(event) => update({ volume: Number(event.target.value) / 100 })}
                style={{ '--range-pct': `${volumePct}%` }}
                aria-label="Громкость"
                aria-valuetext={`${volumePct}%`}
              />
              {!sound && (
                <p className="setting-row__desc">Включите звук, чтобы настроить громкость.</p>
              )}
            </div>
          </div>
        </section>

        {/* ── Графика и интерфейс ── */}
        <section className="settings-group" aria-labelledby={`${uid}-graphics-group`}>
          <h3 className="settings-group__title" id={`${uid}-graphics-group`}>
            Графика и интерфейс
          </h3>

          <div className="setting-row setting-row--quality">
            <span className="setting-row__icon" aria-hidden="true">
              <Icon name="gpu" size={18} />
            </span>
            <div className="setting-row__main">
              <div className="setting-row__title" id={qualityTitleId}>
                Качество графики
              </div>
              <p className="setting-row__desc">{qualityHint}</p>
            </div>
            <div className="segmented" role="group" aria-labelledby={qualityTitleId}>
              {QUALITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="segmented__btn"
                  aria-pressed={quality === opt.value}
                  onClick={() => update({ quality: opt.value })}
                >
                  <Icon name={opt.icon} size={14} />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <SwitchRow
            icon="move"
            title="Тряска камеры"
            desc="Лёгкое дрожание обзора при пике спроса и запуске мощных станций."
            checked={cameraShake}
            onChange={(next) => update({ cameraShake: next })}
            label="Тряска камеры"
          />

          <SwitchRow
            icon="help"
            title="Подсказки новичку"
            desc="Карточка с целью и следующим шагом во время матча."
            checked={showHints}
            onChange={(next) => update({ showHints: next })}
            label="Подсказки новичку"
          />
        </section>
      </div>
    </Modal>
  );
}

export default SettingsModal;
