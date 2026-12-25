/**
 * Центральная панель, когда игрок не в комнате:
 * приветствие, 3 правила игры в карточках, быстрый старт и баннер недоступности сервера.
 */
import { GOAL } from '@shared/config.js';
import Icon from '../ui/Icon.jsx';
import { formatMoney } from '../../lib/format.js';

const STEPS = [
  {
    n: '01',
    icon: 'mini',
    title: 'Стройте станции',
    text: 'Расставляйте генераторы и аккумуляторы: от мини-станции до плазменного реактора. Аккумуляторы удваивают мощность.',
  },
  {
    n: '02',
    icon: 'cable',
    title: 'Тяните кабели',
    text: 'Соединяйте узлы линиями до 16 клеток и продавайте ток в города. Чем выше тариф, тем больше доход в секунду.',
  },
  {
    n: '03',
    icon: 'trophy',
    title: 'Соберите миллион',
    text: `Каждые 90 секунд включается пик спроса ×1.5 на 20 секунд. Кто первым накопит ${formatMoney(GOAL)} наличными — победил.`,
  },
];

export default function WelcomePanel({
  profile,
  online = false,
  connecting = false,
  onCreate,
  onQuickPlay,
  onHowTo,
  onRetry,
}) {
  const goal = formatMoney(GOAL);
  const name = profile?.name || 'игрок';

  return (
    <section className="panel lobby-panel lobby-hero" aria-labelledby="lobby-hero-title">
      <div className="lobby-hero__decor" aria-hidden="true">
        <span className="lobby-hero__rings" />
        <span className="lobby-hero__glow" />
      </div>

      <div className="lobby-hero__content">
        {!online &&
          (connecting ? (
            <div className="lobby-banner lobby-banner--info" role="status">
              <span className="lobby-spinner" aria-hidden="true" />
              <div className="lobby-banner__text">
                <strong>Подключаемся к серверу…</strong>
                <span>Онлайн-столы появятся через пару секунд. Быстрая игра с ботами уже доступна.</span>
              </div>
            </div>
          ) : (
            <div className="lobby-banner lobby-banner--error" role="alert">
              <span className="lobby-banner__icon" aria-hidden="true">
                <Icon name="alert" size={20} />
              </span>
              <div className="lobby-banner__text">
                <strong>Сервер недоступен</strong>
                <span>Онлайн-лобби временно не работает, но одиночная игра доступна.</span>
              </div>
              <button
                type="button"
                className="btn btn--secondary btn--sm lobby-banner__retry"
                onClick={onRetry}
              >
                <Icon name="refresh" size={14} />
                Повторить
              </button>
            </div>
          ))}

        <span className="eyebrow lobby-hero__hello">Добро пожаловать, {name}</span>

        <h1 id="lobby-hero-title" className="lobby-hero__title">
          Выберите стол
          <br />
          <span className="lobby-hero__title-accent">или создайте свой</span>
        </h1>

        <p className="lobby-hero__lead">
          Сетевой тайкун электричества. Стройте станции, соединяйте их кабелями и первыми соберите{' '}
          {goal} — с друзьями за одним столом или против ботов.
        </p>

        <div className="lobby-hero__actions">
          <button
            type="button"
            className="btn btn--primary btn--lg lobby-hero__cta"
            onClick={onCreate}
            disabled={!online}
            title={
              online
                ? 'Создать комнату и позвать друзей'
                : connecting
                  ? 'Подключение к серверу…'
                  : 'Сервер недоступен — онлайн-столы временно не работают'
            }
          >
            <Icon name="plus" size={18} strokeWidth={2.4} />
            Создать комнату
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--lg"
            onClick={onQuickPlay}
            title="Одиночный матч против трёх ботов — работает и без сервера"
          >
            <Icon name="bot" size={18} />
            Быстрая игра с ботами
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--lg"
            onClick={onHowTo}
            title="Открыть правила игры"
          >
            <Icon name="help" size={18} />
            Как играть
          </button>
        </div>

        <ol className="lobby-steps" aria-label="Кратко о правилах">
          {STEPS.map((step) => (
            <li className="lobby-step" key={step.n}>
              <div className="lobby-step__top">
                <span className="lobby-step__icon" aria-hidden="true">
                  <Icon name={step.icon} size={20} />
                </span>
                <span className="lobby-step__num" aria-hidden="true">
                  {step.n}
                </span>
              </div>
              <h2 className="lobby-step__title">{step.title}</h2>
              <p className="lobby-step__text">{step.text}</p>
            </li>
          ))}
        </ol>

        <ul className="lobby-hero__meta" aria-label="Параметры матча">
          <li>
            <Icon name="target" size={15} />
            <span>Цель</span>
            <strong>{goal}</strong>
          </li>
          <li>
            <Icon name="users" size={15} />
            <span>За столом</span>
            <strong>до 4 игроков</strong>
          </li>
          <li>
            <Icon name="clock" size={15} />
            <span>Партия</span>
            <strong>30–40 минут</strong>
          </li>
        </ul>
      </div>
    </section>
  );
}
