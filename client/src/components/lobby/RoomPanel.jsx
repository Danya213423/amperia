/**
 * Панель текущей комнаты (центр лобби):
 * название и статус, настройки ботов (только хост и только в ожидании),
 * 4 слота участников, готовность, старт матча и выход из комнаты.
 */
import { useRef, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import BotStepper from './BotStepper.jsx';
import DifficultyControl from './DifficultyControl.jsx';
import MemberSlot from './MemberSlot.jsx';
import {
  MAX_PLAYERS_FALLBACK,
  clamp,
  difficultyHint,
  difficultyLabel,
  normalizeDifficulty,
  plural,
  statusInfo,
} from './lobbyUtils.js';

export default function RoomPanel({
  room,
  profile,
  online = false,
  connecting = false,
  leaving = false,
  onLeave,
  onUpdateRoom,
  onToggleReady,
  onStart,
}) {
  const [pendingReady, setPendingReady] = useState(false);
  const [pendingStart, setPendingStart] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCopyLink = async () => {
    if (!room?.id) return;
    let link = '';
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', room.id);
      url.hash = '';
      link = url.toString();
    } catch {
      link = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(room.id)}`;
    }
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      try {
        window.prompt('Ссылка на комнату:', link);
      } catch {
        /* ignore */
      }
    }
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };
  const pendingReadyRef = useRef(false);
  const pendingStartRef = useRef(false);
  const pendingUpdateRef = useRef(false);

  const selfId = profile?.playerId || '';
  const rawMembers = Array.isArray(room?.members) ? room.members : [];
  const members = rawMembers.filter((m) => m && typeof m === 'object');
  const humans = members.filter((m) => !m.isBot);
  const bots = members.filter((m) => m.isBot);
  const me = members.find((m) => !m.isBot && m.playerId === selfId) || null;
  const hostMember = members.find((m) => m.isHost || m.playerId === room?.hostId) || humans[0] || null;
  const isHost = Boolean(me && (me.isHost || room?.hostId === selfId));

  const maxPlayers = clamp(room?.maxPlayers ?? MAX_PLAYERS_FALLBACK, 2, 8);
  const status = room?.status === 'playing' || room?.status === 'ended' ? room.status : 'waiting';
  const waiting = status === 'waiting';
  const st = statusInfo(status);
  const roomName = room?.name || 'Комната';
  const hostName = hostMember?.name || 'Хост';

  const settings = room?.settings || {};
  const maxBots = Math.max(0, maxPlayers - humans.length);
  const botCount = clamp(settings.botCount ?? bots.length, 0, maxBots);
  const botDifficulty = normalizeDifficulty(settings.botDifficulty);

  /* Хост — первым, затем остальные люди, затем боты. */
  const ordered = [
    ...humans.sort(
      (a, b) =>
        Number(Boolean(b.isHost || b.playerId === room?.hostId)) -
        Number(Boolean(a.isHost || a.playerId === room?.hostId)),
    ),
    ...bots,
  ];

  const notReady = humans.filter((m) => m.ready !== true);
  const allReady = humans.length > 0 && notReady.length === 0;
  const notReadyNames = notReady.map((m) => m.name || 'игрок').join(', ');
  const myReady = me?.ready === true;
  const locked = !online || leaving;

  /* ── Подсказка над кнопками и доступность старта ── */
  let hintText = '';
  let hintTone = 'info';
  if (!waiting) {
    hintText =
      status === 'playing'
        ? 'Матч уже идёт — экран игры откроется автоматически.'
        : 'Матч завершён. Хост может запустить реванш на экране результатов.';
  } else if (!online) {
    hintText = connecting ? 'Подключаемся к серверу…' : 'Нет соединения с сервером — действия временно недоступны.';
  } else if (!me) {
    hintText = 'Вас нет в списке участников этой комнаты. Покиньте её и войдите заново.';
  } else if (allReady) {
    hintTone = 'ready';
    hintText = isHost ? 'Все готовы — можно начинать матч!' : 'Все готовы! Хост может начинать матч.';
  } else if (isHost) {
    hintText = `Ждём готовности: ${notReadyNames}.`;
  } else if (!myReady) {
    hintText = 'Нажмите «Я готов», когда будете готовы к старту.';
  } else {
    hintText = `Вы готовы. Ждём: ${notReadyNames}.`;
  }

  const canStart =
    online && waiting && isHost && humans.length > 0 && allReady && !pendingStart && !pendingReady && !leaving;
  let startTitle = 'Начать матч';
  if (!online) startTitle = 'Нет соединения с сервером';
  else if (!isHost) startTitle = 'Начать матч может только хост';
  else if (!waiting) startTitle = status === 'playing' ? 'Матч уже идёт' : 'Матч завершён';
  else if (!me) startTitle = 'Вас нет в списке участников';
  else if (humans.length === 0) startTitle = 'В комнате нет игроков';
  else if (!allReady) startTitle = `Не все готовы: ${notReadyNames}`;

  /* ── Действия ── */
  const handleToggleReady = async () => {
    if (!me || !online || !waiting || locked || pendingReadyRef.current) return;
    if (typeof onToggleReady !== 'function') return;
    pendingReadyRef.current = true;
    setPendingReady(true);
    try {
      await onToggleReady(!myReady);
    } catch {
      /* ошибку уже показал вызывающий код / toast */
    } finally {
      pendingReadyRef.current = false;
      setPendingReady(false);
    }
  };

  const handleStart = async () => {
    if (!canStart || pendingStartRef.current || typeof onStart !== 'function') return;
    pendingStartRef.current = true;
    setPendingStart(true);
    try {
      await onStart();
    } catch {
      /* ошибку уже показал вызывающий код / toast */
    } finally {
      pendingStartRef.current = false;
      setPendingStart(false);
    }
  };

  const handleUpdate = async (partial) => {
    if (!isHost || !online || !waiting || locked || pendingUpdateRef.current) return;
    if (typeof onUpdateRoom !== 'function') return;
    pendingUpdateRef.current = true;
    setPendingUpdate(true);
    try {
      await onUpdateRoom({ botCount, botDifficulty, ...partial });
    } catch {
      /* ошибку уже показал вызывающий код / toast */
    } finally {
      pendingUpdateRef.current = false;
      setPendingUpdate(false);
    }
  };

  const handleLeave = () => {
    if (leaving || typeof onLeave !== 'function') return;
    onLeave();
  };

  /* ── Слоты: участники + пустые места до maxPlayers ── */
  const slots = [];
  for (let i = 0; i < maxPlayers; i += 1) {
    const member = ordered[i];
    if (member) {
      slots.push(
        <MemberSlot
          key={member.playerId || `member-${i}`}
          member={member}
          selfId={selfId}
          hostId={room?.hostId}
          waiting={waiting}
        />,
      );
    } else {
      slots.push(
        <li key={`empty-${i}`} className="lobby-slot lobby-slot--empty" aria-label="Свободное место">
          <span className="lobby-slot__avatar lobby-slot__avatar--empty" aria-hidden="true">
            <Icon name="plus" size={18} />
          </span>
          <div className="lobby-slot__body">
            <div className="lobby-slot__name lobby-slot__name--empty">Свободное место</div>
            <div className="lobby-slot__company">Игрок или бот займёт его перед стартом</div>
          </div>
        </li>,
      );
    }
  }

  return (
    <section className="panel lobby-panel lobby-room" aria-labelledby="lobby-room-title">
      <header className="lobby-room__head">
        <div className="lobby-room__heading">
          <span className="lobby-panel__kicker">
            <Icon name="flag" size={13} />
            Ваш стол
          </span>
          <h1 className="lobby-room__title" id="lobby-room-title">
            {roomName}
          </h1>
          <p className="lobby-room__sub">
            <span className="lobby-room__sub-item">
              <Icon name="crown" size={14} />
              Хост: {hostName}
            </span>
            <span className="lobby-room__sub-item">
              <Icon name="users" size={14} />
              {humans.length} из {maxPlayers} человек
            </span>
            {bots.length > 0 && (
              <span className="lobby-room__sub-item">
                <Icon name="bot" size={14} />
                {bots.length} {plural(bots.length, ['бот', 'бота', 'ботов'])}
              </span>
            )}
          </p>
        </div>
        <div className="lobby-room__head-actions">
          <button
            type="button"
            className="btn btn--secondary btn--sm lobby-room__share"
            onClick={handleCopyLink}
            title="Скопировать ссылку-приглашение в комнату"
          >
            <Icon name={copiedLink ? 'check' : 'copy'} size={15} />
            {copiedLink ? 'Ссылка скопирована' : 'Пригласить друга'}
          </button>
          <span className={`lobby-status ${st.badge}`}>
            <span className="lobby-status__dot" aria-hidden="true" />
            {st.label}
          </span>
        </div>
      </header>

      {!online && (
        <div className="lobby-room__alert" role="status">
          {connecting ? (
            <span className="lobby-spinner" aria-hidden="true" />
          ) : (
            <Icon name="wifiOff" size={16} />
          )}
          <span>
            {connecting
              ? 'Подключаемся к серверу…'
              : 'Связь с сервером потеряна. Ждём переподключения — настройки и старт временно недоступны.'}
          </span>
        </div>
      )}

      {waiting &&
        (isHost ? (
          <section className="lobby-room__setup" aria-label="Настройки стола">
            <div className="lobby-room__setup-head">
              <h2 className="lobby-room__section-title">Настройки стола</h2>
              <span className="lobby-room__setup-note">
                {maxBots > 0
                  ? `Боты займут свободные места — до ${maxBots}`
                  : 'Свободных мест для ботов нет'}
              </span>
            </div>
            <div className="lobby-room__setup-grid">
              <div className="lobby-field">
                <span className="lobby-field__label">Количество ботов</span>
                <BotStepper
                  value={botCount}
                  min={0}
                  max={maxBots}
                  onChange={(next) => handleUpdate({ botCount: clamp(next, 0, maxBots) })}
                  disabled={locked || pendingUpdate}
                  label="Количество ботов в комнате"
                />
              </div>
              <div className="lobby-field">
                <span className="lobby-field__label">Сложность ботов</span>
                <DifficultyControl
                  value={botDifficulty}
                  onChange={(next) => handleUpdate({ botDifficulty: next })}
                  disabled={locked || pendingUpdate || botCount === 0}
                  label="Сложность ботов в комнате"
                />
              </div>
            </div>
            <p className="lobby-room__setup-hint">
              <Icon name="info" size={13} />
              <span>
                {botCount === 0
                  ? maxBots === 0
                    ? 'Все места заняты игроками — стартуйте, когда все будут готовы.'
                    : 'Добавьте ботов, чтобы выбрать сложность. Игроки могут присоединяться в любой момент.'
                  : `Сложность «${difficultyLabel(botDifficulty)}»: ${difficultyHint(botDifficulty)}`}
              </span>
            </p>
          </section>
        ) : (
          <div className="lobby-room__summary">
            <span className="lobby-room__summary-item">
              <Icon name="bot" size={15} />
              Боты: <b>{bots.length}</b> · {difficultyLabel(botDifficulty)}
            </span>
            <span className="lobby-room__summary-hint">{difficultyHint(botDifficulty)}</span>
          </div>
        ))}

      <section className="lobby-room__seats" aria-label="Участники комнаты">
        <div className="lobby-room__seats-head">
          <h2 className="lobby-room__section-title">За столом</h2>
          <span className="lobby-room__count num">
            {ordered.length} / {maxPlayers}
          </span>
        </div>
        <ul className="lobby-slots">{slots}</ul>
      </section>

      <div className="lobby-room__foot">
        <p className={`lobby-room__hint${hintTone === 'ready' ? ' is-ready' : ''}`} role="status">
          <Icon name={hintTone === 'ready' ? 'check' : 'info'} size={15} />
          <span>{hintText}</span>
        </p>

        <div className="lobby-room__actions">
          <button
            type="button"
            className="btn btn--ghost lobby-room__leave"
            onClick={handleLeave}
            disabled={leaving}
            title="Выйти из комнаты в список столов"
          >
            {leaving ? (
              <span className="lobby-spinner" aria-hidden="true" />
            ) : (
              <Icon name="logout" size={16} />
            )}
            {leaving ? 'Выходим…' : 'Покинуть комнату'}
          </button>

          {waiting && (
            <div className="lobby-room__cta">
              {me && (
                <button
                  type="button"
                  className={`btn btn--lg lobby-room__ready ${myReady ? 'btn--secondary' : 'btn--primary'}`}
                  onClick={handleToggleReady}
                  disabled={locked || pendingReady}
                  title={myReady ? 'Снять готовность' : 'Отметить, что вы готовы'}
                >
                  {pendingReady ? (
                    <span
                      className={`lobby-spinner${myReady ? '' : ' lobby-spinner--ink'}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <Icon name={myReady ? 'close' : 'check'} size={17} />
                  )}
                  {pendingReady ? 'Секунду…' : myReady ? 'Отменить готовность' : 'Я готов'}
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  className="btn btn--primary btn--lg lobby-room__start"
                  onClick={handleStart}
                  disabled={!canStart}
                  title={startTitle}
                >
                  {pendingStart ? (
                    <span className="lobby-spinner lobby-spinner--ink" aria-hidden="true" />
                  ) : (
                    <Icon name="play" size={17} />
                  )}
                  {pendingStart ? 'Запускаем…' : 'Начать игру'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
