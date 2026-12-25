import { BUILDINGS, CITIES, ERAS } from '@shared/config.js';
import { formatMoney, plural } from '@/lib/format.js';
import Icon from '@/components/ui/Icon.jsx';
import Reveal from './Reveal.jsx';

function stationWord(name, count) {
  const lower = String(name || '').toLowerCase();
  return lower.replace(/я$/, plural(count, ['я', 'и', 'й']));
}

function requirementText(era) {
  if (!Array.isArray(era.requires) || era.requires.length === 0) return null;
  return era.requires
    .map((req) => {
      const def = BUILDINGS[req.type];
      const base = `${req.count} ${stationWord(def?.name || req.type, req.count)}`;
      if (!req.maxed) return base;
      if (req.maxed >= req.count) return `${base} до уровня\u00A0V`;
      return `${base}, ${req.maxed === 1 ? 'одну' : req.maxed} — до уровня\u00A0V`;
    })
    .join(' · ');
}

const ERA_CARDS = ERAS.map((era, index) => {
  const generators = Object.values(BUILDINGS).filter((b) => b.era === era.id && b.category === 'generator');
  const generator = generators[0] || null;
  const city = CITIES.find((c) => c.requiresEra === era.id) || null;
  return {
    era,
    index,
    generator,
    city,
    requirement: requirementText(era),
    unlocks: [generator?.name, city ? `${city.name} · ${city.subtitle.toLowerCase()}` : null].filter(Boolean).join(' · '),
  };
});

export default function EraShowcase() {
  return (
    <section id="eras" className="landing-section landing-eras" aria-labelledby="landing-eras-title">
      <div className="landing-container">
        <div className="landing-eras__head">
          <Reveal className="landing-eras__intro">
            <span className="eyebrow">Эпохи</span>
            <h2 id="landing-eras-title" className="landing-eras__title">
              Пять эпох.
              <br />
              <span className="landing-eras__title-accent">Одна империя.</span>
            </h2>
          </Reveal>
          <Reveal className="landing-eras__lead" delay={90}>
            <p>
              Каждая эпоха — новая станция, новый город и более высокий тариф. Исследование идёт по очереди: сначала
              постройте и прокачайте станции предыдущей эпохи, затем заплатите за технологию.
            </p>
            <span className="landing-eras__hint">
              Листайте вбок
              <Icon name="arrowRight" size={14} />
            </span>
          </Reveal>
        </div>

        <Reveal delay={60}>
          <ol className="landing-eras__track">
            {ERA_CARDS.map(({ era, index, generator, city, requirement, unlocks }) => (
              <li key={era.id} className="landing-era" style={{ '--era-accent': era.accent }}>
                <div className="landing-era__rail" aria-hidden="true">
                  <span className="landing-era__node" />
                </div>
                <div className="landing-era__inner">
                  <div className="landing-era__top">
                    <span className="landing-era__num" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="landing-era__glyph" aria-hidden="true">
                      <Icon name={generator?.icon || 'bolt'} size={22} />
                    </span>
                  </div>

                  <span className="landing-era__tagline">{era.tagline}</span>
                  <h3 className="landing-era__name">{era.name}</h3>
                  <p className="landing-era__desc">{era.description}</p>

                  <dl className="landing-era__meta">
                    <div className="landing-era__meta-row">
                      <dt>Исследование</dt>
                      <dd className="landing-era__cost">
                        {era.researchCost > 0 ? formatMoney(era.researchCost) : 'Стартовая эпоха'}
                      </dd>
                    </div>
                    <div className="landing-era__meta-row">
                      <dt>Условие</dt>
                      <dd>{requirement || 'Доступна с первого хода'}</dd>
                    </div>
                    <div className="landing-era__meta-row">
                      <dt>Открывает</dt>
                      <dd>{unlocks || '—'}</dd>
                    </div>
                  </dl>
                  {city && (
                    <span className="landing-era__city">
                      <Icon name="city" size={13} />
                      {city.name}
                      <span className="landing-era__city-tariff">${city.tariff.toFixed(2).replace('.', ',')}/кВт·ч</span>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Reveal>
      </div>
    </section>
  );
}
