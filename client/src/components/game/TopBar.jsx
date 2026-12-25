/**
 * TopBar — верхняя панель HUD матча «АМПЕРИЯ».
 *
 * Слева (одна стеклянная капсула): логотип (не кликабельный), разделитель,
 * бейдж текущей эпохи (цвет ERAS[era].accent), таймер матча, индикатор пика спроса.
 * Справа: карточка денег (наличные, доход, прогресс до цели, мощность) и
 * круглые кнопки-иконки (помощь, звук, меню).
 *
 * Центр панели пуст: там абсолютно позиционируется RaceBar (GamePage).
 * Контейнер панели — pointer-events: none, интерактивные элементы — auto.
 */
import { ERAS, GOAL, PEAK_DURATION, PEAK_MULTIPLIER, getEra, getPeakInfo } from '@shared/config.js';
import {
  formatKw,
  formatMoney,
  formatMoneyCompact,
  formatMultiplier,
  formatPercent,
  formatRate,
  formatTime,
} from '../../lib/format.js';
import Icon from '../ui/Icon.jsx';
import Logo from '../ui/Logo.jsx';
import '../../styles/game-top.css';

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

/** «$1,0 млн» → «$1 млн»: убираем лишний ноль у ровной суммы цели. */
function shortGoal(goal) {
  return formatMoneyCompact(goal).replace(/,0([\u00A0\s])(млн|млрд)/, '$1$2');
}

/** Короткий обратный отсчёт: 34 → «0:34», 70 → «1:10». */
function countdown(sec) {
  const total = Math.max(0, Math.ceil(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function TopBar({ snapshot, self, settings, onToggleSound, onOpenMenu, onOpenHelp }) {
  const me = self || snapshot?.self || {};
  const elapsed = Number(snapshot?.elapsed) || 0;
  const goal = Number(snapshot?.goal) > 0 ? Number(snapshot.goal) : GOAL;

  // ── Эпоха ────────────────────────────────────────────────────────────────
  const eraIndex = Math.max(0, Math.min(ERAS.length - 1, Math.trunc(Number(me.era) || 0)));
  const era = getEra(eraIndex) || ERAS[0];
  const eraAccent = era?.accent || 'var(--amber)';

  // ── Пик спроса ───────────────────────────────────────────────────────────
  const peak = snapshot?.peak && typeof snapshot.peak === 'object' ? snapshot.peak : getPeakInfo(elapsed);
  const peakActive = Boolean(peak?.active);
  const peakMult = Number(peak?.multiplier) > 0 ? Number(peak.multiplier) : PEAK_MULTIPLIER;
  const peakLeft = countdown(peak?.secondsLeft);
  const peakMultText = formatMultiplier(peakMult);

  // ── Деньги и цель ────────────────────────────────────────────────────────
  const cash = Number(me.cash) || 0;
  const income = Number(me.incomePerSec) || 0;
  const baseIncomeNum = Number(me.baseIncomePerSec);
  const baseIncome =
    me.baseIncomePerSec != null && Number.isFinite(baseIncomeNum) ? baseIncomeNum : income;
  const progress = clamp01(cash / goal);
  const progressPct = progress * 100;
  const progressLabel = formatPercent(progress, { fraction: true });
  const goalLabel = shortGoal(goal);
  const moneyTitle = `Наличные: ${formatMoney(cash)} из ${formatMoney(goal)}. ${
    peakActive
      ? `Доход с учётом пика ${peakMultText}: ${formatRate(income)} (базовый: ${formatRate(baseIncome)})`
      : `Базовый доход: ${formatRate(baseIncome)}`
  }`;

  const moneyStr = formatMoney(cash);
  const hasCur = moneyStr.startsWith('$');
  const cur = hasCur ? '$' : '';
  const digits = hasCur ? moneyStr.slice(1) : moneyStr;

  // ── Мощность ─────────────────────────────────────────────────────────────
  const deliveredKw = Number(me.deliveredKw) || 0;
  const potentialKw = Number(me.potentialKw) || 0;
  const unsoldKw = Math.max(0, potentialKw - deliveredKw);

  // ── Звук ─────────────────────────────────────────────────────────────────
  const soundOn = settings?.sound !== false;

  return (
    <header
      className={`gt-topbar${peakActive ? ' gt-topbar--peak' : ''}`}
      aria-label="Панель матча"
    >
      {/* Левая группа: логотип · эпоха · таймер · пик */}
      <div className="gt-topbar__left">
        <div className="gt-cluster">
          <div className="gt-cluster__logo">
            <Logo size="sm" />
          </div>
          <span className="gt-vdiv" aria-hidden="true" />

          <div
            className="gt-era"
            style={{ '--gt-era': eraAccent }}
            title={`Эпоха: ${era.name}`}
          >
            <span className="gt-era__glyph" aria-hidden="true">
              <Icon name="bolt" size={12} strokeWidth={2.2} />
            </span>
            <span className="gt-era__name gt-era__name--full">{era.name}</span>
            <span className="gt-era__name gt-era__name--short">{era.shortName || era.name}</span>
          </div>

          <div className="gt-timer" title="Время матча">
            <Icon name="clock" size={14} strokeWidth={2} />
            <span className="sr-only">Время матча </span>
            <span className="gt-timer__value num">{formatTime(elapsed)}</span>
          </div>

          {peakActive ? (
            <div
              className="gt-peak gt-peak--hot"
              title={`Пик спроса! Тариф ${peakMultText}. До конца пика ${peakLeft}`}
            >
              <Icon name="bolt" size={13} strokeWidth={2.3} />
              <span className="gt-peak__text num">
                ПИК {peakMultText} · {peakLeft}
              </span>
            </div>
          ) : (
            <div
              className="gt-peak gt-peak--idle"
              title={`Пик спроса: тариф ${formatMultiplier(PEAK_MULTIPLIER)} на ${PEAK_DURATION} секунд. Начнётся через ${peakLeft}`}
            >
              <span className="gt-peak__dot" aria-hidden="true" />
              <span className="gt-peak__text num">Пик через {peakLeft}</span>
            </div>
          )}
        </div>
      </div>

      {/* Центр пуст — здесь абсолютно позиционируется RaceBar */}
      <div className="gt-topbar__center" aria-hidden="true" />

      {/* Правая группа: деньги + кнопки */}
      <div className="gt-topbar__right">
        <div className={`gt-money${peakActive ? ' gt-money--peak' : ''}`} title={moneyTitle}>
          <div className="gt-money__main">
            <span className="gt-money__cash num">
              {cur ? <span className="gt-money__cur">{cur}</span> : null}
              <span>{digits}</span>
            </span>
            <span className="gt-money__rate-row">
              <span className={`gt-money__rate num${peakActive ? ' is-peak' : ''}`}>
                +{formatRate(income)}
              </span>
              <span className="gt-money__note">
                {peakActive ? 'с учётом пика' : 'базовый доход'}
              </span>
            </span>
          </div>

          <div className="gt-goal">
            <div
              className="gt-goal__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPct)}
              aria-label={`Прогресс до цели ${goalLabel}`}
            >
              <span
                className="gt-goal__fill"
                style={{ width: `${Math.min(100, progressPct).toFixed(2)}%` }}
              />
            </div>
            <div className="gt-goal__meta">
              <span className="gt-goal__pct num">{progressLabel}</span>
              <span className="gt-goal__to">до {goalLabel}</span>
            </div>
          </div>

          <div className="gt-money__kw" aria-label="Энергобаланс: выработка и продажи">
            <span
              className="gt-kw gt-kw--gen"
              title={`Выработано энергии: ${formatKw(potentialKw)} (с учётом аккумуляторов)`}
            >
              <Icon name="target" size={11} strokeWidth={2.1} className="gt-kw__ic gt-kw__ic--pot" />
              <span className="gt-kw__val num">{formatKw(potentialKw)}</span>
              <span className="gt-kw__cap">выработано</span>
            </span>
            <span
              className={`gt-kw gt-kw--sold${unsoldKw > 0.5 ? ' gt-kw--warn' : ''}`}
              title={
                unsoldKw > 0.5
                  ? `Продано: ${formatKw(deliveredKw)} из ${formatKw(potentialKw)}. Не продано ${formatKw(unsoldKw)} кВт — проверьте красные кабели и лимиты городов.`
                  : `Продано энергии: ${formatKw(deliveredKw)}`
              }
            >
              <Icon name="bolt" size={11} strokeWidth={2.2} className="gt-kw__ic gt-kw__ic--net" />
              <span className="gt-kw__val num">{formatKw(deliveredKw)}</span>
              <span className="gt-kw__cap">продано</span>
            </span>
          </div>
        </div>

        <div className="gt-actions" role="group" aria-label="Управление матчем">
          <button
            type="button"
            className="btn btn--ghost btn--icon gt-iconbtn"
            aria-label="Как играть"
            title="Как играть"
            onClick={() => onOpenHelp?.()}
          >
            <Icon name="help" size={19} />
          </button>
          <button
            type="button"
            className={`btn btn--ghost btn--icon gt-iconbtn${soundOn ? '' : ' is-off'}`}
            aria-label="Звук"
            aria-pressed={soundOn}
            title={soundOn ? 'Звук включён — выключить' : 'Звук выключен — включить'}
            onClick={() => onToggleSound?.()}
          >
            <Icon name={soundOn ? 'volume' : 'volumeOff'} size={19} />
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--icon gt-iconbtn"
            aria-label="Меню матча"
            title="Меню матча"
            onClick={() => onOpenMenu?.()}
          >
            <Icon name="menu" size={19} />
          </button>
        </div>
      </div>
    </header>
  );
}

export default TopBar;
