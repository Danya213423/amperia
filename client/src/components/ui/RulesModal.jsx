/**
 * Глобальная модалка правил «АМПЕРИИ».
 * Открывается при store.modal === 'rules' (setModal('rules')), сама читает modal/setModal из стора.
 * Все числа, ставки и условия берутся из shared/config.js, чтобы правила не расходились с балансом.
 */
import { useCallback } from 'react';
import {
  BATTERY_MULTIPLIER,
  BUILDINGS,
  BUILDING_ORDER,
  CITIES,
  ERAS,
  GOAL,
  MAX_BATTERIES_PER_GENERATOR,
  MAX_BATTERY_FACTOR,
  MAX_LEVEL,
  MAX_WIRE_LEVEL,
  PEAK_CYCLE,
  PEAK_DURATION,
  PEAK_MULTIPLIER,
  PORTS,
  REFUND_RATE,
  START_CASH,
  WIRE_BUILD_COST_PER_TILE,
  WIRE_LEVELS,
  WIRE_MAX_LENGTH,
  getGeneratorBaseOutput,
} from '@shared/config.js';
import { formatLevel, formatMoney, formatMultiplier, formatNumber, formatPercent, formatTariff, plural } from '../../lib/format.js';
import { useGameStore } from '../../lib/useGameStore.js';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';

const NBSP = '\u00A0';
const ROMAN_MAX = formatLevel(MAX_LEVEL);

/* ── Данные для секций (считаются один раз из конфига) ─────────────────────── */

const NUMBERED_BUILDINGS = BUILDING_ORDER.map((key, index) => ({
  ...BUILDINGS[key],
  number: index + 1,
}));

const ERA_BY_ID = Object.fromEntries(ERAS.map((era) => [era.id, era]));

function outputRange(def) {
  const min = formatNumber(getGeneratorBaseOutput(def.key, 1));
  const max = formatNumber(getGeneratorBaseOutput(def.key, def.maxLevel));
  return `${min}–${max}${NBSP}кВт`;
}

function requirementText(req) {
  const def = BUILDINGS[req.type];
  const name = def ? def.name : req.type;
  const base = `${req.count}${NBSP}×${NBSP}${name}`;
  if (!req.maxed) return base;
  if (req.count === 1) return `${base} (уровень ${ROMAN_MAX})`;
  return `${base}, из них ${req.maxed} — уровня ${ROMAN_MAX}`;
}

const ERA_CARDS = ERAS.map((era) => ({
  era,
  generators: BUILDING_ORDER.map((key) => BUILDINGS[key]).filter(
    (def) => def.category === 'generator' && def.era === era.id,
  ),
  city: CITIES.find((city) => city.requiresEra === era.id && city.cost > 0) || null,
}));

const CITY_ROWS = CITIES.map((city) => ({
  ...city,
  capFirst: formatNumber(city.capacities[0]),
  capLast: formatNumber(city.capacities[city.capacities.length - 1]),
  unlockLabel: city.cost > 0 ? ERA_BY_ID[city.requiresEra]?.name || '' : 'Доступен сразу',
}));

const WIRE_FIRST_LEVEL = WIRE_LEVELS[0];
const WIRE_LAST_LEVEL = WIRE_LEVELS[WIRE_LEVELS.length - 1];
const WIRE_MAX_COST = WIRE_BUILD_COST_PER_TILE * WIRE_MAX_LENGTH;
const PEAK_NORMAL_SEC = PEAK_CYCLE - PEAK_DURATION;

/* ── Мелкие компоненты ─────────────────────────────────────────────────────── */

function Kbd({ children }) {
  return <kbd className="kbd">{children}</kbd>;
}

function RuleCard({ icon, title, tag, children }) {
  return (
    <section className="rule-card">
      <header className="rule-card__head">
        <span className="rule-card__icon" aria-hidden="true">
          <Icon name={icon} size={17} />
        </span>
        <h3 className="rule-card__title">{title}</h3>
        {tag && <span className="rule-card__tag">{tag}</span>}
      </header>
      {children}
    </section>
  );
}

function KeyRow({ label, children }) {
  return (
    <li className="rules-key">
      <span className="rules-key__label">{label}</span>
      <span className="rules-key__keys">{children}</span>
    </li>
  );
}

/* ── Компонент ─────────────────────────────────────────────────────────────── */

export function RulesModal() {
  const modal = useGameStore((s) => s.modal);
  const setModal = useGameStore((s) => s.setModal);

  const close = useCallback(() => {
    if (typeof setModal === 'function') setModal(null);
  }, [setModal]);

  if (modal !== 'rules') return null;

  return (
    <Modal
      open
      onClose={close}
      title="Правила «АМПЕРИИ»"
      subtitle="Как устроена энергосеть, откуда берётся доход и что сделать, чтобы первым заработать миллион."
      icon="help"
      width={1060}
      className="modal--rules"
      footer={
        <>
          <span className="modal__foot-note">
            <Kbd>Esc</Kbd> закрыть правила
          </span>
          <button type="button" className="btn btn--primary btn--lg" onClick={close}>
            <Icon name="bolt" size={17} />
            Понятно, в бой!
          </button>
        </>
      }
    >
      <div className="rules">
        {/* ── Цель ── */}
        <section className="rules-hero" aria-labelledby="rules-goal-title">
          <div className="rules-hero__text">
            <span className="eyebrow">Цель игры</span>
            <p className="rules-hero__goal">
              <strong className="rules-hero__sum num" id="rules-goal-title">
                {formatMoney(GOAL)}
              </strong>
              <span className="rules-hero__cap">наличными на счету</span>
            </p>
            <p className="rules-hero__lead">
              Вы — энергетическая компания. Стройте станции, соединяйте их кабелями и продавайте
              энергию городам. Кто первым накопит миллион наличных, тот забирает рынок.
            </p>
          </div>
          <ul className="rules-hero__stats">
            <li>
              <span>Старт</span>
              <strong className="num">{formatMoney(START_CASH)}</strong>
            </li>
            <li>
              <span>Городов</span>
              <strong className="num">{CITIES.length}</strong>
            </li>
            <li>
              <span>Эпох</span>
              <strong className="num">{ERAS.length}</strong>
            </li>
            <li>
              <span>Пик спроса</span>
              <strong className="num">{formatMultiplier(PEAK_MULTIPLIER)}</strong>
            </li>
          </ul>
        </section>

        {/* ── Механика: слева стройка/аккумуляторы/пик, справа города/трансформатор/снос/победа ── */}
        <div className="rules__cols">
          <div className="rules__col">
            <RuleCard icon="cursor" title="Как строить и соединять" tag="ЛКМ · ПКМ">
              <ol className="rules-steps">
                <li>
                  <span className="rules-steps__num" aria-hidden="true">
                    1
                  </span>
                  <p>
                    <b>Постройте станцию.</b> Выберите здание в панели (клавиши <Kbd>1</Kbd>–
                    <Kbd>7</Kbd>) и кликните ЛКМ по свободной клетке. Гидростанция ставится только
                    на клетки реки. Стройка и улучшение идут во времени.
                  </p>
                </li>
                <li>
                  <span className="rules-steps__num" aria-hidden="true">
                    2
                  </span>
                  <p>
                    <b>Соедините узлы кабелем</b> (клавиша <Kbd>C</Kbd>): ЛКМ по первому узлу, затем
                    по второму. ПКМ — отменить выбор. Кабель идёт по L-образной трассе, стоит{' '}
                    <b>{formatMoney(WIRE_BUILD_COST_PER_TILE)} за клетку</b> и тянется максимум на{' '}
                    <b>
                      {WIRE_MAX_LENGTH} {plural(WIRE_MAX_LENGTH, ['клетка', 'клетки', 'клеток'])}
                    </b>{' '}
                    (до {formatMoney(WIRE_MAX_COST)}).
                  </p>
                </li>
                <li>
                  <span className="rules-steps__num" aria-hidden="true">
                    3
                  </span>
                  <p>
                    <b>Продавайте энергию.</b> Ток идёт только внутри одной сети: станции,
                    аккумуляторы и выход в город должны быть связаны кабелями. Подключите выход к
                    своей сети — и доход пойдёт на счёт.
                  </p>
                </li>
              </ol>

              <ul className="rules-builds" aria-label={`Здания на клавишах 1–${NUMBERED_BUILDINGS.length}`}>
                {NUMBERED_BUILDINGS.map((def) => (
                  <li className="rules-build" key={def.key}>
                    <Kbd>{def.number}</Kbd>
                    <Icon name={def.icon} size={14} />
                    {def.shortName}
                  </li>
                ))}
              </ul>

              <div className="rules-ports" aria-label="Порты узлов сети">
                <div className="rules-port">
                  <strong className="num">{PORTS.generator}</strong>
                  <span>портов у генератора</span>
                </div>
                <div className="rules-port">
                  <strong className="num">{PORTS.battery}</strong>
                  <span>у аккумулятора</span>
                </div>
                <div className="rules-port">
                  <strong className="num">{PORTS.transformer}</strong>
                  <span>у трансформатора</span>
                </div>
                <div className="rules-port">
                  <strong className="num">{PORTS.exit}</strong>
                  <span>у выхода в город</span>
                </div>
              </div>

              <p className="rule-card__fine">
                Каждый кабель занимает по одному порту на обоих концах. Кабели улучшаются до{' '}
                {formatLevel(MAX_WIRE_LEVEL)} уровня: пропускная способность растёт с{' '}
                {formatNumber(WIRE_FIRST_LEVEL.capacity)} до {formatNumber(WIRE_LAST_LEVEL.capacity)}{NBSP}кВт.
              </p>
            </RuleCard>

            <RuleCard icon="battery" title="Аккумуляторы" tag={`${formatMultiplier(BATTERY_MULTIPLIER)} / ${formatMultiplier(MAX_BATTERY_FACTOR)}`}>
              <p className="rule-card__text">
                Каждый работающий аккумулятор <b>удваивает мощность станций</b> в своей сети: один
                даёт {formatMultiplier(BATTERY_MULTIPLIER)}, два — {formatMultiplier(MAX_BATTERY_FACTOR)}.
                Неважно, к какому именно генератору он подключён, — важно лишь, что аккумулятор и
                станции в одной сети.
              </p>
              <div className="rules-mult">
                <div className="rules-mult__item">
                  <span className="rules-mult__lbl">1 аккумулятор</span>
                  <span className="rules-mult__val">{formatMultiplier(BATTERY_MULTIPLIER)}</span>
                </div>
                <div className="rules-mult__item">
                  <span className="rules-mult__lbl">2 аккумулятора</span>
                  <span className="rules-mult__val">{formatMultiplier(MAX_BATTERY_FACTOR)}</span>
                </div>
                <div className="rules-mult__item rules-mult__item--warn">
                  <span className="rules-mult__lbl">сверх {MAX_BATTERIES_PER_GENERATOR} на станцию</span>
                  <span className="rules-mult__val rules-mult__val--muted">не работают</span>
                </div>
              </div>
              <p className="rules-note">
                <Icon name="info" size={15} />
                <span>
                  В сети работает не больше <b>min(B, {MAX_BATTERIES_PER_GENERATOR} × G)</b>{' '}
                  аккумуляторов, где G — станции, B — аккумуляторы. Бонусы получают самые мощные
                  станции: сначала по два аккумулятора самой сильной, затем следующей. Излишки не
                  дают ничего — не покупайте их впрок.
                </span>
              </p>
            </RuleCard>

            <RuleCard icon="trendUp" title="Пик спроса" tag={`${PEAK_DURATION} с каждые ${PEAK_CYCLE} с`}>
              <p className="rule-card__text">
                Последние <b>{PEAK_DURATION} секунд</b> каждого {PEAK_CYCLE}-секундного цикла все
                продажи идут по тарифу{' '}
                <b>{formatMultiplier(PEAK_MULTIPLIER)}</b>. Это лучшее время, чтобы сеть работала на
                полную мощность. Первый пик начинается на {PEAK_NORMAL_SEC}-й секунде матча.
              </p>
              <div className="rules-peak" aria-hidden="true">
                <div className="rules-peak__bar">
                  <span className="rules-peak__slot rules-peak__slot--normal" style={{ flexGrow: PEAK_NORMAL_SEC }}>
                    {PEAK_NORMAL_SEC} с · обычный тариф
                  </span>
                  <span className="rules-peak__slot rules-peak__slot--hot" style={{ flexGrow: PEAK_DURATION }}>
                    {PEAK_DURATION} с · {formatMultiplier(PEAK_MULTIPLIER)}
                  </span>
                </div>
              </div>
            </RuleCard>
          </div>

          <div className="rules__col">
            <RuleCard icon="city" title="Города и выходы" tag="тарифы и лимиты">
              <p className="rule-card__text">
                Город — это выход в энергосети: у него свой <b>тариф</b> и <b>лимит мощности</b>.
                Энергия сначала продаётся в город с самым высоким тарифом; если сеть выдаёт больше,
                чем город может принять, излишки не продаются.
              </p>
              <div className="rules-table-wrap">
                <table className="rules-table">
                  <thead>
                    <tr>
                      <th scope="col">Город</th>
                      <th scope="col">Тариф</th>
                      <th scope="col">Лимит, кВт</th>
                      <th scope="col">Цена</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CITY_ROWS.map((city) => (
                      <tr key={city.id}>
                        <td>
                          <span className="rules-city">
                            <span
                              className="rules-city__dot"
                              style={{ background: city.accent, boxShadow: `0 0 10px ${city.accent}66` }}
                              aria-hidden="true"
                            />
                            <span className="rules-city__name">
                              {city.name}
                              <small>{city.subtitle}</small>
                            </span>
                          </span>
                        </td>
                        <td className="rules-table__tariff num">{formatTariff(city.tariff)}</td>
                        <td className="rules-table__cap num">
                          {city.capFirst}
                          <span> → {city.capLast}</span>
                        </td>
                        <td className="rules-table__price">
                          <span className="num">{city.cost > 0 ? formatMoney(city.cost) : 'Бесплатно'}</span>
                          <small>{city.unlockLabel}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="rule-card__fine">
                Лимит указан для I → V уровня города. Новый город покупается после исследования
                нужной эпохи и становится выходом с {PORTS.exit} портами — его ещё нужно подключить
                кабелем. Сносить города нельзя.
              </p>
            </RuleCard>

            <RuleCard icon="transformer" title="Трансформатор" tag={`${PORTS.transformer} портов`}>
              <p className="rule-card__text">
                Узел-концентратор на <b>{PORTS.transformer} портов</b>. Собирает несколько станций,
                аккумуляторов и линий в одну сеть. Сам энергию не производит, зато снимает тесноту
                портов: у генератора их всего {PORTS.generator}, у аккумулятора — {PORTS.battery}.
              </p>
            </RuleCard>

            <RuleCard icon="demolish" title="Снос и возврат" tag={`возврат ${formatPercent(REFUND_RATE)}`}>
              <p className="rule-card__text">
                Инструмент «Снос» (<Kbd>X</Kbd>) или <Kbd>Delete</Kbd> для выбранного объекта.
                Возвращается <b>{formatPercent(REFUND_RATE)} всех вложений</b> — постройки и
                улучшений. При сносе здания удаляются и все его кабели (тоже с возвратом{' '}
                {formatPercent(REFUND_RATE)}). Начатую стройку или улучшение можно только снести.
              </p>
            </RuleCard>

            <RuleCard icon="trophy" title="Победа и рейтинг" tag={formatMoney(GOAL)}>
              <p className="rule-card__text">
                Побеждает первый, у кого <b>наличные</b> достигли <b>{formatMoney(GOAL)}</b>. Если
                миллион одновременно взяли несколько игроков, побеждает тот, у кого больше денег на
                счету. Во время матча места идут по наличным, после финала — итоговая таблица; в
                онлайне победы, лучшее время и доход попадают в общую таблицу лидеров.
              </p>
            </RuleCard>
          </div>
        </div>

        {/* ── Эпохи и управление ── */}
        <div className="rules__cols rules__cols--bottom">
          <RuleCard icon="flag" title="Эпохи и исследования">
            <p className="rule-card__text rules-lead">
              Исследование открывает станции следующей эпохи и новый город. Сначала выполните
              условие по станциям текущей эпохи, затем оплатите исследование — оно начнётся сразу.
            </p>
            <ol className="eras">
              {ERA_CARDS.map(({ era, generators, city }) => (
                <li className="era-item" key={era.id} style={{ '--era-accent': era.accent }}>
                  <span
                    className="era-item__icon"
                    aria-hidden="true"
                    style={{
                      color: era.accent,
                      background: `${era.accent}1c`,
                      borderColor: `${era.accent}55`,
                    }}
                  >
                    <Icon name={generators[0]?.icon || 'bolt'} size={17} />
                  </span>
                  <div className="era-item__body">
                    <div className="era-item__head">
                      <h4 className="era-item__name">{era.name}</h4>
                      <span
                        className={`era-item__cost num${era.researchCost > 0 ? '' : ' era-item__cost--start'}`}
                      >
                        {era.researchCost > 0 ? formatMoney(era.researchCost) : 'Старт'}
                      </span>
                    </div>
                    <p className="era-item__stations">
                      {generators.map((def) => `${def.name} · ${outputRange(def)}`).join(' / ')}
                    </p>
                    {era.requires && era.requires.length > 0 && (
                      <p className="era-item__req">
                        Условие: {era.requires.map(requirementText).join('; ')}
                      </p>
                    )}
                    {city && (
                      <p className="era-item__unlock">
                        <Icon name="city" size={13} />
                        Открывает город {city.name} — {formatMoney(city.cost)}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </RuleCard>

          <RuleCard icon="mouse" title="Управление и клавиши">
            <p className="rules-subhead">Камера и мышь</p>
            <ul className="rules-keys">
              <KeyRow label="Выбрать объект">
                <Kbd>ЛКМ</Kbd>
              </KeyRow>
              <KeyRow label="Двигать камеру">
                <Kbd>ПКМ</Kbd>
                <span className="rules-key__text">+ перетаскивание</span>
              </KeyRow>
              <KeyRow label="Приблизить / отдалить">
                <Kbd>Колесо</Kbd>
              </KeyRow>
              <KeyRow label="Повернуть камеру">
                <Kbd>Q</Kbd>
                <Kbd>E</Kbd>
              </KeyRow>
              <KeyRow label="Вернуть камеру к центру карты">
                <Kbd>Home</Kbd>
              </KeyRow>
            </ul>

            <p className="rules-subhead">Горячие клавиши</p>
            <ul className="rules-keys">
              <KeyRow label="Выбрать здание из панели">
                <Kbd>1</Kbd>
                <span className="rules-key__text">–</span>
                <Kbd>7</Kbd>
              </KeyRow>
              <KeyRow label="Кабель">
                <Kbd>C</Kbd>
              </KeyRow>
              <KeyRow label="Снос">
                <Kbd>X</Kbd>
              </KeyRow>
              <KeyRow label="Отменить выбор / закрыть окно">
                <Kbd>Esc</Kbd>
              </KeyRow>
              <KeyRow label="Снести выбранное">
                <Kbd>Delete</Kbd>
              </KeyRow>
              <KeyRow label="Улучшить выбранное">
                <Kbd>U</Kbd>
              </KeyRow>
            </ul>
          </RuleCard>
        </div>
      </div>
    </Modal>
  );
}

export default RulesModal;
