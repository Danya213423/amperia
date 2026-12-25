/**
 * Правая колонка лобби: чат комнаты.
 * Автоскролл к последнему сообщению, системные/свои/чужие сообщения, группировка подряд идущих
 * сообщений одного автора, поле ввода с лимитом 200 символов и отправкой по Enter.
 */
import { useEffect, useRef, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import {
  CHAT_MAX,
  contrastText,
  formatClock,
  initialOf,
  isoTime,
  safeColor,
} from './lobbyUtils.js';

const GROUP_GAP_MS = 5 * 60 * 1000;

function isGrouped(msg, prev) {
  if (!prev || !msg) return false;
  if (msg.system || prev.system) return false;
  if (!msg.playerId || msg.playerId !== prev.playerId) return false;
  const a = Number(msg.ts);
  const b = Number(prev.ts);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
  return Math.abs(a - b) < GROUP_GAP_MS;
}

function MessageItem({ msg, prev, selfId, index }) {
  const key = msg.id != null ? String(msg.id) : `msg-${index}`;
  const time = formatClock(msg.ts);
  const dt = isoTime(msg.ts);

  if (msg.system) {
    return (
      <li className="lobby-msg lobby-msg--system">
        <span className="lobby-msg__system">
          <Icon name="info" size={13} />
          <span>{msg.text}</span>
          {time && (
            <time className="lobby-msg__system-time" dateTime={dt}>
              {time}
            </time>
          )}
        </span>
      </li>
    );
  }

  const isSelf = Boolean(selfId) && msg.playerId === selfId;
  const grouped = isGrouped(msg, prev);
  const color = safeColor(msg.color);
  const author = msg.name || 'Игрок';
  const text = typeof msg.text === 'string' ? msg.text : '';

  const classes = [
    'lobby-msg',
    isSelf ? 'lobby-msg--self' : 'lobby-msg--other',
    grouped ? 'is-grouped' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li className={classes} key={key}>
      {!isSelf && (
        <span
          className="lobby-msg__avatar"
          style={{ background: color, color: contrastText(color) }}
          aria-hidden="true"
        >
          {initialOf(author)}
        </span>
      )}
      <div className="lobby-msg__content">
        <div className="lobby-msg__meta">
          {!isSelf && (
            <span className="lobby-msg__author" style={{ color }}>
              {author}
            </span>
          )}
          {time && (
            <time className="lobby-msg__time" dateTime={dt}>
              {time}
            </time>
          )}
        </div>
        <div className="lobby-msg__bubble">
          <span className="lobby-msg__text">{text}</span>
        </div>
      </div>
    </li>
  );
}

export default function ChatPanel({ room, profile, online = false, connecting = false, onSend }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const listRef = useRef(null);
  const sendingRef = useRef(false);
  const inputRef = useRef(null);
  const roomId = room?.id || null;
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;

  const rawMessages = room && Array.isArray(room.messages) ? room.messages : [];
  const messages = rawMessages.filter(
    (m) => m && typeof m === 'object' && typeof m.text === 'string' && m.text.length > 0,
  );

  const last = messages.length ? messages[messages.length - 1] : null;
  const lastKey = last ? `${messages.length}:${last.id ?? last.ts ?? last.text}` : `empty:${roomId || 'none'}`;

  /* Смена комнаты — чистим черновик и ошибку. */
  useEffect(() => {
    setDraft('');
    setError('');
  }, [roomId]);

  /* Автоскролл вниз при новых сообщениях и при входе в комнату. */
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [lastKey, roomId]);

  const selfId = profile?.playerId || '';
  const canType = Boolean(room) && online;
  const trimmed = draft.trim();
  const canSend = canType && !sending && trimmed.length > 0 && trimmed.length <= CHAT_MAX;

  const handleSubmit = async (event) => {
    event?.preventDefault?.();
    if (!canSend || sendingRef.current) return;
    if (typeof onSend !== 'function') {
      setError('Чат временно недоступен');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError('');
    const sentRoomId = roomId;
    try {
      const res = await onSend(trimmed);
      if (res && res.ok) {
        // Если за время отправки успели перейти в другую комнату — не трогаем её черновик.
        if (roomIdRef.current === sentRoomId) setDraft('');
      } else {
        setError((res && res.error) || 'Сообщение не отправлено');
      }
    } catch {
      setError('Сообщение не отправлено');
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (roomIdRef.current === sentRoomId) inputRef.current?.focus?.({ preventScroll: true });
    }
  };

  const placeholder = !room
    ? 'Чат доступен в комнате'
    : !online
      ? connecting
        ? 'Подключаемся к серверу…'
        : 'Нет соединения с сервером'
      : 'Напишите сообщение…';

  return (
    <aside
      className={`panel lobby-panel lobby-chat${room ? '' : ' lobby-chat--idle'}`}
      aria-labelledby="lobby-chat-title"
    >
      <header className="lobby-chat__head">
        <div className="lobby-chat__heading">
          <span className="lobby-panel__kicker">
            <Icon name="send" size={13} />
            Связь
          </span>
          <h2 className="lobby-panel__title" id="lobby-chat-title">
            Чат комнаты
          </h2>
          <p className="lobby-panel__sub" title={room?.name || undefined}>
            {room ? `Комната «${room.name || 'Стол'}»` : 'Появится, когда вы войдёте в комнату'}
          </p>
        </div>
        {room && (
          <span
            className={`lobby-chat__live ${online ? 'is-on' : 'is-off'}`}
            title={online ? 'Сообщения доставляются мгновенно' : 'Нет соединения с сервером'}
          >
            <span className="lobby-chat__live-dot" aria-hidden="true" />
            {online ? 'на связи' : connecting ? 'подключение' : 'офлайн'}
          </span>
        )}
      </header>

      {room ? (
        <>
          <div
            className="lobby-chat__list scroll-thin"
            ref={listRef}
            role="log"
            aria-live="polite"
            aria-label="Сообщения чата"
            tabIndex={0}
          >
            {messages.length === 0 ? (
              <div className="lobby-chat__empty">
                <span className="lobby-chat__empty-icon" aria-hidden="true">
                  <Icon name="send" size={20} />
                </span>
                <p className="lobby-chat__empty-title">Пока тихо</p>
                <p className="lobby-chat__empty-text">
                  Поздоровайтесь или обсудите, кто первым построит плазменный реактор.
                </p>
              </div>
            ) : (
              <ul className="lobby-msgs">
                {messages.map((msg, index) => (
                  <MessageItem
                    key={msg.id != null ? String(msg.id) : `msg-${index}`}
                    msg={msg}
                    prev={index > 0 ? messages[index - 1] : null}
                    selfId={selfId}
                    index={index}
                  />
                ))}
              </ul>
            )}
          </div>

          <form className="lobby-chat__form" onSubmit={handleSubmit} noValidate>
            <div className="lobby-chat__composer">
              <input
                ref={inputRef}
                className="input lobby-chat__input"
                type="text"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value.slice(0, CHAT_MAX));
                  if (error) setError('');
                }}
                maxLength={CHAT_MAX}
                placeholder={placeholder}
                disabled={!canType}
                autoComplete="off"
                enterKeyHint="send"
                aria-label="Текст сообщения"
              />
              <button
                type="submit"
                className="btn btn--primary btn--icon lobby-chat__send"
                disabled={!canSend}
                aria-label="Отправить сообщение"
                title={online ? 'Отправить (Enter)' : 'Нет соединения с сервером'}
              >
                {sending ? (
                  <span className="lobby-spinner lobby-spinner--ink" aria-hidden="true" />
                ) : (
                  <Icon name="send" size={17} />
                )}
              </button>
            </div>
            <div className="lobby-chat__foot">
              {error ? (
                <span className="lobby-chat__error" role="alert">
                  <Icon name="alert" size={13} />
                  {error}
                </span>
              ) : !online ? (
                <span className="lobby-chat__hint lobby-chat__hint--warn">
                  {connecting ? 'Подключаемся к серверу…' : 'Чат недоступен без соединения'}
                </span>
              ) : (
                <span className="lobby-chat__hint">Enter — отправить</span>
              )}
              <span
                className={`lobby-chat__count num${
                  draft.length >= CHAT_MAX ? ' is-max' : draft.length > CHAT_MAX - 30 ? ' is-near' : ''
                }`}
                title={`${draft.length} из ${CHAT_MAX} символов`}
              >
                {draft.length}/{CHAT_MAX}
              </span>
            </div>
          </form>
        </>
      ) : (
        <div className="lobby-chat__idle">
          <span className="lobby-chat__empty-icon" aria-hidden="true">
            <Icon name="send" size={20} />
          </span>
          <p className="lobby-chat__empty-title">Чат появится в комнате</p>
          <p className="lobby-chat__empty-text">
            Войдите в комнату или создайте свою — здесь можно обсудить стратегию и пожелать
            соперникам удачи.
          </p>
          <ul className="lobby-chat__tips" aria-label="Возможности чата">
            <li>
              <Icon name="users" size={14} />
              Сообщения видят все участники стола
            </li>
            <li>
              <Icon name="clock" size={14} />
              История хранит последние 60 сообщений
            </li>
            <li>
              <Icon name="send" size={14} />
              Отправка по Enter, до {CHAT_MAX} символов
            </li>
          </ul>
        </div>
      )}
    </aside>
  );
}
