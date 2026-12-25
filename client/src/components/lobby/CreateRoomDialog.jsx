/**
 * Диалог создания комнаты: название (2–28 символов или пусто — сервер назовёт сам),
 * количество ботов (0–3) и сложность ботов. При успехе onCreate кладёт комнату в стор.
 * Ошибки сервера показываются строкой в форме (toast уже показывает обёртка createRoom).
 */
import { useEffect, useId, useRef, useState } from 'react';
import { plural } from '../../lib/format.js';
import Icon from '../ui/Icon.jsx';
import Modal from '../ui/Modal.jsx';
import BotStepper from './BotStepper.jsx';
import DifficultyControl from './DifficultyControl.jsx';
import {
  DIFFICULTY_LABEL,
  MAX_CREATE_BOTS,
  ROOM_NAME_MAX,
  difficultyHint,
  normalizeDifficulty,
} from './lobbyUtils.js';

function cleanRoomName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ROOM_NAME_MAX);
}

export default function CreateRoomDialog({
  open = false,
  online = false,
  connecting = false,
  profile,
  onClose,
  onCreate,
}) {
  const uid = useId();
  const formId = `${uid}-create-room`;
  const nameId = `${uid}-room-name`;
  const nameHintId = `${uid}-room-name-hint`;
  const botsTitleId = `${uid}-bots-title`;

  const [name, setName] = useState('');
  const [botCount, setBotCount] = useState(0);
  const [botDifficulty, setBotDifficulty] = useState('normal');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  /* Каждое открытие — чистая форма. */
  useEffect(() => {
    if (!open) return;
    pendingRef.current = false;
    setName('');
    setBotCount(0);
    setBotDifficulty('normal');
    setError('');
    setPending(false);
  }, [open]);

  const close = () => {
    if (pendingRef.current) return;
    onClose?.();
  };

  const handleSubmit = async (event) => {
    event?.preventDefault?.();
    if (pendingRef.current) return;

    if (!online) {
      setError(
        connecting
          ? 'Подключаемся к серверу… Попробуйте через пару секунд.'
          : 'Сервер недоступен — онлайн-комнату сейчас не создать.',
      );
      return;
    }

    const clean = cleanRoomName(name);
    if (clean.length === 1) {
      setError('Название комнаты — от 2 до 28 символов или оставьте поле пустым.');
      return;
    }
    if (typeof onCreate !== 'function') {
      setError('Создание комнаты временно недоступно.');
      return;
    }

    pendingRef.current = true;
    setPending(true);
    setError('');
    try {
      const res = await onCreate({
        name: clean,
        botCount: Math.min(MAX_CREATE_BOTS, Math.max(0, Math.trunc(Number(botCount) || 0))),
        botDifficulty: normalizeDifficulty(botDifficulty),
      });
      if (res && res.ok) {
        pendingRef.current = false;
        onClose?.();
        return;
      }
      setError((res && res.error) || 'Не удалось создать комнату. Попробуйте ещё раз.');
    } catch {
      setError('Не удалось создать комнату. Попробуйте ещё раз.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const fallbackName = `Комната ${profile?.name || 'Игрока'}`;
  const diffHint =
    botCount === 0
      ? 'Добавьте хотя бы одного бота, чтобы выбрать его сложность.'
      : `Сложность «${DIFFICULTY_LABEL[normalizeDifficulty(botDifficulty)]}»: ${difficultyHint(botDifficulty)}`;

  const botsNote =
    botCount === 0
      ? 'Только люди'
      : botCount === 1
        ? '1 бот за столом'
        : `${botCount} ${plural(botCount, ['бот', 'бота', 'ботов'])} за столом`;

  return (
    <Modal
      open={open}
      onClose={close}
      title="Новая комната"
      subtitle="Назовите стол и добавьте ботов — друзья смогут присоединиться из списка комнат."
      icon="plus"
      width={560}
      className="modal--lobby-form"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost modal__foot-lead"
            onClick={close}
            disabled={pending}
          >
            Отмена
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn--primary"
            disabled={pending || !online}
            title={online ? 'Создать комнату' : connecting ? 'Подключаемся к серверу…' : 'Сервер недоступен'}
          >
            {pending ? (
              <span className="lobby-spinner lobby-spinner--ink" aria-hidden="true" />
            ) : (
              <Icon name="plus" size={16} />
            )}
            {pending ? 'Создаём…' : 'Создать комнату'}
          </button>
        </>
      }
    >
      <form id={formId} className="lobby-form" onSubmit={handleSubmit} noValidate>
        {!online && (
          <p className="lobby-form__error lobby-form__error--soft" role="status">
            {connecting ? (
              <span className="lobby-spinner" aria-hidden="true" />
            ) : (
              <Icon name="wifiOff" size={15} />
            )}
            <span>
              {connecting
                ? 'Подключаемся к серверу… Создание комнаты станет доступно через пару секунд.'
                : 'Соединение с сервером потеряно — создание комнаты временно недоступно.'}
            </span>
          </p>
        )}

        <div className="field">
          <div className="lobby-form__label-row">
            <label className="field__label" htmlFor={nameId}>
              Название комнаты
            </label>
            <span className={`lobby-form__counter${name.length >= ROOM_NAME_MAX ? ' is-max' : ''}`}>
              {name.length}/{ROOM_NAME_MAX}
            </span>
          </div>
          <input
            id={nameId}
            className="input"
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value.slice(0, ROOM_NAME_MAX));
              if (error) setError('');
            }}
            placeholder={fallbackName}
            maxLength={ROOM_NAME_MAX}
            autoComplete="off"
            disabled={pending}
            aria-describedby={nameHintId}
            aria-invalid={Boolean(error)}
          />
          <span className="field__hint" id={nameHintId}>
            От 2 до {ROOM_NAME_MAX} символов. Оставьте пустым — назовём «{fallbackName}».
          </span>
        </div>

        <div className="lobby-form__grid">
          <div className="lobby-form__box">
            <span className="lobby-field__label" id={botsTitleId}>
              Боты
            </span>
            <div className="lobby-form__box-row">
              <BotStepper
                value={botCount}
                min={0}
                max={MAX_CREATE_BOTS}
                onChange={(next) => {
                  setBotCount(next);
                  if (error) setError('');
                }}
                disabled={pending}
                label="Количество ботов в новой комнате"
              />
              <span className="lobby-form__box-note">{botsNote}</span>
            </div>
          </div>

          <div className="lobby-form__box">
            <span className="lobby-field__label">Сложность ботов</span>
            <DifficultyControl
              value={botDifficulty}
              onChange={(next) => {
                setBotDifficulty(next);
                if (error) setError('');
              }}
              disabled={pending || botCount === 0}
              label="Сложность ботов в новой комнате"
            />
          </div>
        </div>

        <p className="lobby-form__hint">
          <Icon name="info" size={14} />
          <span>{diffHint}</span>
        </p>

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
