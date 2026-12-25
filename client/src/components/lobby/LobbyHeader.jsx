/**
 * Шапка лобби: логотип (выход из комнаты + на главную), индикатор соединения,
 * чип профиля (редактирование) и кнопки «Правила», «Настройки», «На главную».
 */
import { Logo } from '../ui/Logo.jsx';
import Icon from '../ui/Icon.jsx';
import { contrastText, initialOf, safeColor } from './lobbyUtils.js';

const CONN_LABEL = {
  online: 'Онлайн',
  connecting: 'Подключение…',
  offline: 'Сервер недоступен',
};

export default function LobbyHeader({
  connection,
  profile,
  leaving = false,
  onBrandClick,
  onEditProfile,
  onRules,
  onSettings,
  onHome,
}) {
  const online = !!connection?.online;
  const connecting = !online && !!connection?.connecting;
  const state = online ? 'online' : connecting ? 'connecting' : 'offline';
  const onlineCount = Math.max(0, Number(connection?.onlineCount) || 0);
  const connText = state === 'online' && onlineCount > 0 ? `Онлайн · ${onlineCount}` : CONN_LABEL[state];
  const connTitle =
    state === 'online'
      ? onlineCount > 0
        ? `Соединение с сервером установлено. Сейчас в сети: ${onlineCount}`
        : 'Соединение с сервером установлено'
      : state === 'connecting'
        ? 'Подключаемся к серверу…'
        : connection?.error || 'Сервер недоступен — онлайн-лобби временно не работает';

  const name = profile?.name || 'Игрок';
  const company = profile?.company || 'Компания не указана';
  const color = safeColor(profile?.color);

  return (
    <header className="lobby-header">
      <div className="lobby-header__inner">
        <button
          type="button"
          className="lobby-brand"
          onClick={onBrandClick}
          disabled={leaving}
          aria-label="АМПЕРИЯ — на главную"
          title={leaving ? 'Выходим…' : 'На главную'}
        >
          <Logo as="span" size="sm" />
        </button>

        <div
          className={`lobby-conn lobby-conn--${state}`}
          role="status"
          aria-live="polite"
          title={connTitle}
        >
          <span className="lobby-conn__dot" aria-hidden="true" />
          <span className="lobby-conn__text">{connText}</span>
        </div>

        <button
          type="button"
          className="lobby-profile"
          onClick={onEditProfile}
          title="Изменить имя, компанию и цвет"
          aria-label={`Профиль: ${name}, ${company}. Изменить профиль`}
        >
          <span
            className="lobby-profile__avatar"
            style={{ backgroundColor: color, color: contrastText(color) }}
            aria-hidden="true"
          >
            {initialOf(name)}
          </span>
          <span className="lobby-profile__text">
            <span className="lobby-profile__name">{name}</span>
            <span className="lobby-profile__company">{company}</span>
          </span>
          <Icon name="edit" size={14} className="lobby-profile__edit" />
        </button>

        <nav className="lobby-header__actions" aria-label="Меню лобби">
          <button
            type="button"
            className="btn btn--ghost btn--sm lobby-hbtn"
            onClick={onRules}
            title="Правила игры"
            aria-label="Правила игры"
          >
            <Icon name="help" size={16} />
            <span className="lobby-hbtn__label">Правила</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm lobby-hbtn"
            onClick={onSettings}
            title="Настройки"
            aria-label="Настройки"
          >
            <Icon name="settings" size={16} />
            <span className="lobby-hbtn__label">Настройки</span>
          </button>
          <span className="lobby-header__sep" aria-hidden="true" />
          <button
            type="button"
            className="btn btn--secondary btn--sm lobby-hbtn lobby-hbtn--home"
            onClick={onHome}
            disabled={leaving}
            title="На главную"
            aria-label="На главную"
          >
            <Icon name="home" size={16} />
            <span className="lobby-hbtn__label">На главную</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
