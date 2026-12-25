/**
 * Левая колонка лобби: список онлайн-комнат.
 * Карточки комнат (название, хост, статус, состав, сложность, «Войти»),
 * кнопка создания комнаты, обновление списка, пустые состояния и скелетон загрузки.
 */
import Icon from '../ui/Icon.jsx';
import {
  MAX_CREATE_BOTS,
  MAX_PLAYERS_FALLBACK,
  botsLabel,
  clamp,
  difficultyHint,
  difficultyLabel,
  normalizeDifficulty,
  plural,
  statusInfo,
} from './lobbyUtils.js';

/** Приводит сводку комнаты с сервера к безопасному виду. */
function normalizeSummary(raw, index) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const maxPlayers = clamp(r.maxPlayers ?? MAX_PLAYERS_FALLBACK, 2, 8);
  const humans = clamp(r.humans ?? 0, 0, maxPlayers);
  const bots = clamp(r.bots ?? 0, 0, Math.max(0, maxPlayers - humans));
  const total = clamp(r.total ?? humans + bots, humans + bots, maxPlayers);
  return {
    id: r.id != null ? String(r.id) : `room-${index}`,
    name: (typeof r.name === 'string' && r.name.trim()) || 'Комната',
    hostName: (typeof r.hostName === 'string' && r.hostName.trim()) || 'Хост',
    status: r.status === 'playing' || r.status === 'ended' ? r.status : 'waiting',
    humans,
    bots,
    total,
    maxPlayers,
    botDifficulty: normalizeDifficulty(r.botDifficulty),
    createdAt: Number(r.createdAt) || 0,
  };
}

/** Открытые комнаты — выше; внутри группы — сначала где есть места, затем новые. */
function sortRooms(list) {
  return [...list].sort((a, b) => {
    const wa = a.status === 'waiting' ? 0 : 1;
    const wb = b.status === 'waiting' ? 0 : 1;
    if (wa !== wb) return wa - wb;
    const fa = a.total >= a.maxPlayers ? 1 : 0;
    const fb = b.total >= b.maxPlayers ? 1 : 0;
    if (fa !== fb) return fa - fb;
    return b.createdAt - a.createdAt;
  });
}

function roomJoinState(r, { online, connecting, joiningId, myRoomId }) {
  const isMine = Boolean(myRoomId) && r.id === myRoomId;
  const full = r.total >= r.maxPlayers;
  const waiting = r.status === 'waiting';
  const joining = joiningId === r.id;

  let canJoin = online && waiting && !full && !isMine && !joiningId;
  let label = 'Войти';
  let title = `Войти в комнату «${r.name}»`;

  if (isMine) {
    canJoin = false;
    label = 'Вы здесь';
    title = 'Вы уже в этой комнате';
  } else if (joining) {
    canJoin = false;
    label = 'Входим…';
    title = 'Подключаемся к комнате…';
  } else if (!online) {
    canJoin = false;
    title = connecting ? 'Подключаемся к серверу…' : 'Нет соединения с сервером';
  } else if (!waiting) {
    canJoin = false;
    label = r.status === 'playing' ? 'Идёт матч' : 'Завершён';
    title = r.status === 'playing' ? 'Матч уже идёт — присоединиться нельзя' : 'Матч завершён';
  } else if (full) {
    canJoin = false;
    label = 'Мест нет';
    title = 'Комната заполнена';
  } else if (joiningId) {
    canJoin = false;
    title = 'Сначала завершите вход в другую комнату';
  }

  return { isMine, full, joining, canJoin, label, title };
}

function RoomCard({ room, online, connecting, joiningId, myRoomId, onJoin }) {
  const r = room;
  const state = roomJoinState(r, { online, connecting, joiningId, myRoomId });
  const st = statusInfo(r.status);

  const classes = [
    'lobby-roomcard',
    state.isMine ? 'is-mine' : '',
    state.canJoin ? 'is-open' : 'is-closed',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li className={classes}>
      <div className="lobby-roomcard__top">
        <h3 className="lobby-roomcard__name" title={r.name}>
          {r.name}
        </h3>
        <span className={`lobby-status ${st.badge}`}>
          <span className="lobby-status__dot" aria-hidden="true" />
          {st.label}
        </span>
      </div>

      <div className="lobby-roomcard__meta">
        <span className="lobby-roomcard__host" title={`Хост: ${r.hostName}`}>
          <Icon name="crown" size={13} />
          <span>{r.hostName}</span>
        </span>
        <span
          className={`lobby-roomcard__diff lobby-roomcard__diff--${r.botDifficulty}`}
          title={difficultyHint(r.botDifficulty)}
        >
          <span className="lobby-roomcard__diff-dot" aria-hidden="true" />
          {difficultyLabel(r.botDifficulty)}
        </span>
      </div>

      <div className="lobby-roomcard__bottom">
        <span
          className="lobby-roomcard__seats"
          title={`Людей: ${r.humans}, ботов: ${r.bots} из ${r.maxPlayers}`}
        >
          <span className="lobby-pips" aria-hidden="true">
            {Array.from({ length: r.maxPlayers }).map((_, i) => (
              <span
                key={i}
                className={`lobby-pips__pip${
                  i < r.humans ? ' is-human' : i < r.total ? ' is-bot' : ''
                }`}
              />
            ))}
          </span>
          <span className="lobby-roomcard__seats-text">
            {r.humans} {plural(r.humans, ['игрок', 'игрока', 'игроков'])}
            {r.bots > 0 ? ` · ${botsLabel(r.bots)}` : ''}
          </span>
        </span>

        <button
          type="button"
          className="btn btn--secondary btn--sm lobby-roomcard__join"
          onClick={() => onJoin?.(r.id)}
          disabled={!state.canJoin}
          title={state.title}
        >
          {state.joining ? <span className="lobby-spinner" aria-hidden="true" /> : null}
          {state.label}
        </button>
      </div>
    </li>
  );
}

function SkeletonCard() {
  return (
    <li className="lobby-roomcard lobby-roomcard--skeleton" aria-hidden="true">
      <span className="lobby-sk lobby-sk--title" />
      <span className="lobby-sk lobby-sk--meta" />
      <span className="lobby-sk lobby-sk--bottom" />
    </li>
  );
}

export default function RoomList({
  rooms,
  roomId = null,
  online = false,
  connecting = false,
  loading = false,
  joiningId = null,
  onRefresh,
  onCreate,
  onJoin,
}) {
  const rawList = Array.isArray(rooms) ? rooms : [];
  const list = sortRooms(rawList.map(normalizeSummary));
  const hasRooms = list.length > 0;

  const createTitle = online
    ? 'Создать новую комнату'
    : connecting
      ? 'Подключаемся к серверу…'
      : 'Сервер недоступен — комнату сейчас не создать';

  let body;
  if (hasRooms) {
    body = (
      <ul className="lobby-room-list" aria-label="Список комнат">
        {list.map((r) => (
          <RoomCard
            key={r.id}
            room={r}
            online={online}
            connecting={connecting}
            joiningId={joiningId}
            myRoomId={roomId}
            onJoin={onJoin}
          />
        ))}
      </ul>
    );
  } else if (loading) {
    body = (
      <ul className="lobby-room-list" aria-label="Загружаем комнаты">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </ul>
    );
  } else if (connecting) {
    body = (
      <div className="lobby-empty" role="status">
        <span className="lobby-empty__icon lobby-empty__icon--spin" aria-hidden="true">
          <span className="lobby-spinner" />
        </span>
        <p className="lobby-empty__title">Ищем комнаты…</p>
        <p className="lobby-empty__text">Подключаемся к серверу — список появится через пару секунд.</p>
      </div>
    );
  } else if (!online) {
    body = (
      <div className="lobby-empty lobby-empty--offline">
        <span className="lobby-empty__icon" aria-hidden="true">
          <Icon name="wifiOff" size={22} />
        </span>
        <p className="lobby-empty__title">Комнаты недоступны</p>
        <p className="lobby-empty__text">
          Сервер не отвечает. Запустите быструю игру с ботами — она работает без сети.
        </p>
      </div>
    );
  } else {
    body = (
      <div className="lobby-empty">
        <span className="lobby-empty__icon" aria-hidden="true">
          <Icon name="users" size={22} />
        </span>
        <p className="lobby-empty__title">Пока никого</p>
        <p className="lobby-empty__text">
          Создайте первую комнату — друзья или боты присоединятся к столу. До {MAX_CREATE_BOTS} ботов
          можно добавить сразу.
        </p>
      </div>
    );
  }

  let footTone = 'online';
  let footText = 'Список обновляется автоматически';
  if (connecting) {
    footTone = 'connecting';
    footText = 'Подключаемся к серверу…';
  } else if (!online) {
    footTone = 'offline';
    footText = 'Онлайн-столы недоступны без сервера';
  }

  return (
    <aside className="panel lobby-panel lobby-rooms" aria-labelledby="lobby-rooms-title">
      <header className="lobby-rooms__head">
        <div className="lobby-rooms__heading">
          <span className="lobby-panel__kicker">
            <Icon name="list" size={13} />
            Столы
          </span>
          <h2 className="lobby-panel__title" id="lobby-rooms-title">
            Комнаты
            <span className="lobby-panel__count num" title="Комнат в лобби">
              {list.length}
            </span>
          </h2>
        </div>
        <button
          type="button"
          className="lobby-iconbtn"
          onClick={onRefresh}
          disabled={!online || loading}
          aria-label="Обновить список комнат"
          title={online ? 'Обновить список комнат' : 'Нет соединения с сервером'}
        >
          <Icon name="refresh" size={16} className={loading ? 'is-spinning' : ''} />
        </button>
      </header>

      <button
        type="button"
        className="btn btn--primary btn--block lobby-rooms__create"
        onClick={onCreate}
        disabled={!online}
        title={createTitle}
      >
        <Icon name="plus" size={17} strokeWidth={2.4} />
        Создать комнату
      </button>

      <div className="lobby-rooms__body scroll-thin">{body}</div>

      <footer className={`lobby-rooms__foot lobby-rooms__foot--${footTone}`}>
        <span className="lobby-rooms__foot-dot" aria-hidden="true" />
        <span>{footText}</span>
      </footer>
    </aside>
  );
}
