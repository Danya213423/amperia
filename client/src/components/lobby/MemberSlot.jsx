/**
 * Слот участника за столом: человек или бот.
 * Показывает аватар/инициал, имя, компанию, бейджи «Хост» / «Бот» / «Вы» и готовность.
 */
import Icon from '../ui/Icon.jsx';
import { contrastText, initialOf, safeColor } from './lobbyUtils.js';

export default function MemberSlot({ member, selfId, hostId, waiting = true }) {
  if (!member) return null;

  const isBot = Boolean(member.isBot);
  const isSelf = !isBot && member.playerId === selfId;
  const isHost = Boolean(member.isHost) || (!isBot && member.playerId === hostId);
  const offline = !isBot && member.online === false;
  const ready = isBot ? true : member.ready === true;

  const color = isBot ? '#8FA0A6' : safeColor(member.color);
  const name = member.name || (isBot ? 'Бот' : 'Игрок');
  const company = member.company || (isBot ? 'Управляется ИИ' : 'Компания не указана');

  let statusMod = 'off';
  let statusLabel = 'Не готов';
  if (offline) {
    statusMod = 'offline';
    statusLabel = 'Не в сети';
  } else if (ready) {
    statusMod = 'on';
    statusLabel = 'Готов';
  }

  const classes = [
    'lobby-slot',
    'lobby-slot--filled',
    isSelf ? 'is-self' : '',
    isBot ? 'is-bot' : '',
    offline ? 'is-offline' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li className={classes}>
      <span
        className={`lobby-slot__avatar${isBot ? ' lobby-slot__avatar--bot' : ''}`}
        style={isBot ? undefined : { background: color, color: contrastText(color) }}
        aria-hidden="true"
      >
        {isBot ? <Icon name="bot" size={20} /> : initialOf(name)}
      </span>

      <div className="lobby-slot__body">
        <div className="lobby-slot__name" title={name}>
          {name}
        </div>
        <div className="lobby-slot__company" title={company}>
          {company}
        </div>
        {(isHost || isBot || isSelf || waiting) && (
          <div className="lobby-slot__tags">
            {isHost && (
              <span className="lobby-tag lobby-tag--host">
                <Icon name="crown" size={11} />
                Хост
              </span>
            )}
            {isBot && (
              <span className="lobby-tag lobby-tag--bot">
                <Icon name="bot" size={11} />
                Бот
              </span>
            )}
            {isSelf && <span className="lobby-tag lobby-tag--you">Вы</span>}
            {waiting && (
              <span className={`lobby-ready lobby-ready--${statusMod}`}>
                <span className="lobby-ready__dot" aria-hidden="true" />
                {statusLabel}
              </span>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
