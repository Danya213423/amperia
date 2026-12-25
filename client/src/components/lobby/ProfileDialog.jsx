/**
 * Диалог редактирования профиля игрока: имя (2–18), компания (2–22) и цвет из палитры PLAYER_COLORS.
 * Живое превью показывает, как вас увидят за столом. Сохранение — через onSave (updateProfile в сторе).
 */
import { useEffect, useId, useState } from 'react';
import { PLAYER_COLORS } from '@shared/config.js';
import { randomCompanyName } from '../../lib/profile.js';
import Icon from '../ui/Icon.jsx';
import Modal from '../ui/Modal.jsx';
import { contrastText, initialOf, safeColor } from './lobbyUtils.js';

const NAME_MAX = 18;
const COMPANY_MAX = 22;
const SWATCH_LABELS = ['Янтарный', 'Голубой', 'Коралловый', 'Мятный', 'Розовый', 'Слоновая кость'];

const COLOR_OPTIONS = (Array.isArray(PLAYER_COLORS) ? PLAYER_COLORS : []).map((hex, index) => ({
  hex,
  label: SWATCH_LABELS[index] || `Цвет ${index + 1}`,
}));

function collapse(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function ProfileDialog({ open = false, profile, onClose, onSave }) {
  const uid = useId();
  const formId = `${uid}-profile-form`;
  const nameId = `${uid}-profile-name`;
  const companyId = `${uid}-profile-company`;
  const swatchGroupId = `${uid}-profile-colors`;

  const [name, setName] = useState(profile?.name || '');
  const [company, setCompany] = useState(profile?.company || '');
  const [color, setColor] = useState(() => safeColor(profile?.color));
  const [error, setError] = useState('');

  /* Каждое открытие — значения из актуального профиля. */
  useEffect(() => {
    if (!open) return;
    setName(profile?.name || '');
    setCompany(profile?.company || '');
    setColor(safeColor(profile?.color));
    setError('');
  }, [open, profile?.name, profile?.company, profile?.color]);

  const close = () => onClose?.();

  const handleRandomCompany = () => {
    const current = collapse(company).toLowerCase();
    let next = randomCompanyName();
    for (let i = 0; i < 6 && next.trim().toLowerCase() === current; i += 1) {
      next = randomCompanyName();
    }
    setCompany(next);
    if (error) setError('');
  };

  const handleSubmit = (event) => {
    event?.preventDefault?.();
    const cleanName = collapse(name);
    const cleanCompany = collapse(company);

    if (cleanName.length < 2) {
      setError('Имя — от 2 до 18 символов. Например, «Алиса Киловатт».');
      return;
    }
    if (cleanName.length > NAME_MAX) {
      setError(`Имя — не длиннее ${NAME_MAX} символов.`);
      return;
    }
    if (cleanCompany.length < 2) {
      setError('Компания — от 2 до 22 символов. Например, «Вольт-Компани».');
      return;
    }
    if (cleanCompany.length > COMPANY_MAX) {
      setError(`Компания — не длиннее ${COMPANY_MAX} символов.`);
      return;
    }

    const nextColor = safeColor(color);
    try {
      onSave?.({ name: cleanName, company: cleanCompany, color: nextColor });
    } catch {
      setError('Не удалось сохранить профиль. Попробуйте ещё раз.');
      return;
    }
    onClose?.();
  };

  const previewColor = safeColor(color);
  const previewName = collapse(name) || 'Ваше имя';
  const previewCompany = collapse(company) || 'Ваша компания';
  const selectedColor = String(color || '').toUpperCase();

  return (
    <Modal
      open={open}
      onClose={close}
      title="Профиль игрока"
      subtitle="Имя, компания и цвет видны другим игрокам в списке комнат и за столом."
      icon="user"
      width={540}
      className="modal--lobby-form"
      footer={
        <>
          <button type="button" className="btn btn--ghost modal__foot-lead" onClick={close}>
            Отмена
          </button>
          <button type="submit" form={formId} className="btn btn--primary">
            <Icon name="check" size={16} />
            Сохранить
          </button>
        </>
      }
    >
      <form id={formId} className="lobby-form" onSubmit={handleSubmit} noValidate>
        <div className="lobby-preview" aria-live="polite">
          <span className="lobby-preview__label">Превью</span>
          <span
            className="lobby-preview__avatar"
            style={{ background: previewColor, color: contrastText(previewColor) }}
            aria-hidden="true"
          >
            {initialOf(previewName)}
          </span>
          <div className="lobby-preview__text">
            <span className="lobby-preview__name">{previewName}</span>
            <span className="lobby-preview__company">{previewCompany}</span>
          </div>
        </div>

        <div className="field">
          <div className="lobby-form__label-row">
            <label className="field__label" htmlFor={nameId}>
              Имя
            </label>
            <span className={`lobby-form__counter${name.length >= NAME_MAX ? ' is-max' : ''}`}>
              {name.length}/{NAME_MAX}
            </span>
          </div>
          <input
            id={nameId}
            className="input"
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value.slice(0, NAME_MAX));
              if (error) setError('');
            }}
            placeholder="Например, Алиса Киловатт"
            maxLength={NAME_MAX}
            autoComplete="off"
            aria-invalid={Boolean(error)}
          />
          <span className="field__hint">От 2 до {NAME_MAX} символов — так вас увидят соперники.</span>
        </div>

        <div className="field">
          <div className="lobby-form__label-row">
            <label className="field__label" htmlFor={companyId}>
              Компания
            </label>
            <span className="lobby-form__label-actions">
              <span className={`lobby-form__counter${company.length >= COMPANY_MAX ? ' is-max' : ''}`}>
                {company.length}/{COMPANY_MAX}
              </span>
              <button
                type="button"
                className="lobby-form__mini"
                onClick={handleRandomCompany}
                title="Подставить случайное название компании"
              >
                <Icon name="refresh" size={12} />
                Случайная
              </button>
            </span>
          </div>
          <input
            id={companyId}
            className="input"
            type="text"
            value={company}
            onChange={(event) => {
              setCompany(event.target.value.slice(0, COMPANY_MAX));
              if (error) setError('');
            }}
            placeholder="Например, Вольт-Компани"
            maxLength={COMPANY_MAX}
            autoComplete="off"
          />
          <span className="field__hint">От 2 до {COMPANY_MAX} символов — название вашей энергокомпании.</span>
        </div>

        <fieldset className="lobby-form__fieldset">
          <legend className="field__label">Цвет игрока</legend>
          <div className="lobby-swatches" role="radiogroup" aria-label="Цвет игрока" id={swatchGroupId}>
            {COLOR_OPTIONS.map((opt) => {
              const checked = opt.hex.toUpperCase() === selectedColor;
              return (
                <label
                  key={opt.hex}
                  className={`lobby-swatch${checked ? ' is-checked' : ''}`}
                  title={opt.label}
                  style={{ '--swatch': opt.hex }}
                >
                  <input
                    type="radio"
                    name="lobby-profile-color"
                    value={opt.hex}
                    checked={checked}
                    onChange={() => {
                      setColor(opt.hex);
                      if (error) setError('');
                    }}
                    className="sr-only lobby-swatch__input"
                  />
                  <span className="lobby-swatch__dot" aria-hidden="true" />
                  <span className="sr-only">{opt.label}</span>
                </label>
              );
            })}
            <span className="lobby-swatches__hint">
              Цвет подчёркивает ваши сообщения в чате и аватар за столом.
            </span>
          </div>
        </fieldset>

        {error && (
          <p className="lobby-form__error" role="alert">
            <Icon name="alert" size={15} />
            <span>{error}</span>
          </p>
        )}
      </form>
    </Modal>
  );
}
