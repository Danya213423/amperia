import Icon from '@/components/ui/Icon.jsx';
import { GOAL } from '@shared/config.js';
import { formatMoney } from '@/lib/format.js';
import Reveal from './Reveal.jsx';

const CHAIN = [
  {
    icon: 'mini',
    tone: 'amber',
    name: 'Станция',
    sub: 'Мини-станция · 10–50 кВт',
    tag: 'от $250',
  },
  {
    icon: 'battery',
    tone: 'amber',
    name: 'Аккумулятор',
    sub: '×2 к мощности станции',
    tag: 'до 2 на станцию',
  },
  {
    icon: 'transformer',
    tone: 'cyan',
    name: 'Трансформатор',
    sub: '16 портов для линий',
    tag: 'узел сети',
  },
  {
    icon: 'city',
    tone: 'green',
    name: 'Город',
    sub: 'Новгород · тариф $0,12/кВт·ч',
    tag: 'доход',
  },
];

const LINKS = ['×2 мощности', '×2 → ×4', 'кабель 150 кВт'];

const STEPS = [
  {
    icon: 'mini',
    title: 'Постройте станцию',
    text: 'Поставьте мини-станцию на свободную клетку и дождитесь конца стройки. Станция даёт базовую мощность, а улучшения поднимают её до V уровня.',
  },
  {
    icon: 'cable',
    title: 'Протяните кабель',
    text: 'Соедините станцию с выходом в город. Линия до 16 клеток стоит $16 за клетку, а её пропускная способность ограничивает поток энергии.',
  },
  {
    icon: 'battery',
    title: 'Подключите аккумуляторы',
    text: 'Каждый готовый аккумулятор в сети станции удваивает её мощность. Два на станцию дают ×4 — но не больше двух на один генератор.',
  },
  {
    icon: 'upgrade',
    title: 'Прокачивайте и расширяйтесь',
    text: `Улучшайте станции, кабели и города, исследуйте пять эпох и открывайте новые рынки. Кто первым соберёт ${formatMoney(GOAL)} наличными — победил.`,
  },
];

export default function HowItWorks() {
  return (
    <section id="how" className="landing-section landing-how" aria-labelledby="landing-how-title">
      <div className="landing-container">
        <div className="landing-how__head">
          <Reveal className="landing-how__intro">
            <span className="eyebrow">Как играть</span>
            <h2 id="landing-how-title" className="landing-how__title">
              От первой станции
              <br />
              до <span className="landing-how__title-accent">своей империи</span>
            </h2>
          </Reveal>
          <Reveal className="landing-how__lead" delay={90}>
            <p>
              Четыре действия — и сеть начинает приносить деньги. Экономика честная: больше мощности, выше тариф,
              короче путь к миллиону.
            </p>
            <p className="landing-how__peak">
              <span className="badge badge--amber">
                <Icon name="bolt" size={12} />
                Пик спроса ×1,5
              </span>
              <span>Последние 20 секунд каждого 90-секундного цикла тариф умножается на 1,5.</span>
            </p>
          </Reveal>
        </div>

        <div className="landing-how__grid">
          {/* Мини-схема энергосети */}
          <Reveal className="landing-chain-wrap" delay={60}>
            <div className="panel landing-chain">
              <div className="landing-chain__head">
                <span className="landing-chain__title">Схема энергосети</span>
                <span className="badge badge--muted">
                  <Icon name="bolt" size={11} />
                  1 кВт → $0,12/с
                </span>
              </div>

              <ol className="landing-chain__list">
                {CHAIN.map((node, i) => (
                  <li key={node.name} className="landing-chain__item">
                    <div className="landing-chain__node">
                      <span className={`landing-chain__icon landing-chain__icon--${node.tone}`}>
                        <Icon name={node.icon} size={22} />
                      </span>
                      <span className="landing-chain__text">
                        <strong>{node.name}</strong>
                        <small>{node.sub}</small>
                      </span>
                      <span className="landing-chain__tag">{node.tag}</span>
                    </div>
                    {i < CHAIN.length - 1 && (
                      <div className="landing-chain__link" aria-hidden="true">
                        <span className="landing-chain__cable" />
                        <span className="landing-chain__link-label">{LINKS[i]}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ol>

              <p className="landing-chain__note">
                <Icon name="info" size={14} />
                <span>Топология внутри сети не важна: важно, чтобы генераторы, аккумуляторы и выходы были связаны кабелями.</span>
              </p>
            </div>
          </Reveal>

          {/* Шаги */}
          <ol className="landing-steps">
            {STEPS.map((step, i) => (
              <Reveal as="li" key={step.title} className="landing-step" delay={i * 70}>
                <span className="landing-step__num" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="landing-step__glyph" aria-hidden="true">
                  <Icon name={step.icon} size={22} />
                </span>
                <div className="landing-step__body">
                  <h3 className="landing-step__title">{step.title}</h3>
                  <p className="landing-step__text">{step.text}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
