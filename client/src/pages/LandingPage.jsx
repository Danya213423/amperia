import { useCallback, useEffect, useRef, useState } from 'react';
import { GOAL, PLAYER_COLORS } from '@shared/config.js';
import { useGameStore } from '@/lib/useGameStore.js';
import { startOfflineGame } from '@/lib/offlineGame.js';
import { refreshLeaders } from '@/lib/socket.js';
import { randomCompanyName } from '@/lib/profile.js';
import { formatMoney } from '@/lib/format.js';
import Logo from '@/components/ui/Logo.jsx';
import Icon from '@/components/ui/Icon.jsx';
import HeroArt from '@/components/landing/HeroArt.jsx';
import HowItWorks from '@/components/landing/HowItWorks.jsx';
import EraShowcase from '@/components/landing/EraShowcase.jsx';
import Leaderboard from '@/components/landing/Leaderboard.jsx';
import Reveal from '@/components/landing/Reveal.jsx';
import '@/styles/landing.css';

const SWATCH_LABELS = ['Янтарный', 'Голубой', 'Коралловый', 'Мятный', 'Розовый', 'Слоновая кость'];
const COLOR_OPTIONS = PLAYER_COLORS.map((hex, i) => ({
  hex,
  label: SWATCH_LABELS[i] || `Цвет ${i + 1}`,
}));

const FACTS = [
  { value: '5', unit: 'эпох', sub: 'от первых ватт до плазмы' },
  { value: '4', unit: 'города', sub: 'свой тариф и спрос' },
  { value: '7', unit: 'станций и узлов', sub: 'от мини-станции до реактора' },
  { value: formatMoney(GOAL, { compact: true }), unit: 'цель матча', sub: 'кто первый накопил — победил' },
  { value: '30–40', unit: 'минут', sub: 'длится один матч' },
  { value: '2–4', unit: 'игрока', sub: 'онлайн или с ботами' },
];

const NAV = [
  { href: '#how', index: '01', label: 'Как играть' },
  { href: '#eras', index: '02', label: 'Эпохи' },
  { href: '#leaders', index: '03', label: 'Лидеры' },
];

const HALL_STEPS = [
  {
    index: '01',
    title: 'Создайте онлайн-комнату',
    text: 'Позовите друзей или добавьте ботов — в матче от 2 до 4 игроков.',
  },
  {
    index: '02',
    title: 'Доведите сеть до $1 000 000',
    text: 'Побеждает первый, кто накопит миллион наличными. При равенстве — у кого больше на счету.',
  },
  {
    index: '03',
    title: 'Результат сохранится',
    text: 'Победы, лучшее время и заработок попадут в таблицу и останутся в профиле.',
  },
];

export function LandingPage() {
  const profile = useGameStore((s) => s.profile);
  const connection = useGameStore((s) => s.connection);
  const leaders = useGameStore((s) => s.leaders);
  const updateProfile = useGameStore((s) => s.updateProfile);
  const setModal = useGameStore((s) => s.setModal);
  const goLobby = useGameStore((s) => s.goLobby);
  const addToast = useGameStore((s) => s.addToast);

  /* ── Мини-профиль ─────────────────────────────────────────────────── */
  const [name, setName] = useState(() => profile?.name || '');
  const [company, setCompany] = useState(() => profile?.company || '');
  const [startingOffline, setStartingOffline] = useState(false);
  const skipBlurRef = useRef(null);

  useEffect(() => {
    setName(profile?.name || '');
  }, [profile?.name]);

  useEffect(() => {
    setCompany(profile?.company || '');
  }, [profile?.company]);

  const commitProfileField = (field, value) => {
    const saved = updateProfile({ [field]: value });
    const next = saved && typeof saved[field] === 'string' ? saved[field] : value;
    if (field === 'name') setName(next);
    else setCompany(next);
  };

  const handleFieldBlur = (field, value) => {
    if (skipBlurRef.current === field) {
      skipBlurRef.current = null;
      return;
    }
    commitProfileField(field, value);
  };

  const handleFieldKeyDown = (field) => (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      skipBlurRef.current = field;
      const original = profile?.[field] || '';
      if (field === 'name') setName(original);
      else setCompany(original);
      event.currentTarget.blur();
    }
  };

  const handleRandomCompany = () => {
    const current = String(profile?.company || '')
      .trim()
      .toLowerCase();
    let next = randomCompanyName();
    for (let i = 0; i < 6 && String(next).trim().toLowerCase() === current; i += 1) {
      next = randomCompanyName();
    }
    const saved = updateProfile({ company: next });
    setCompany(saved?.company || next);
  };

  const selectedColor = String(profile?.color || '').toUpperCase();

  /* ── Запуск игры ──────────────────────────────────────────────────── */
  const handleOnline = () => {
    try {
      goLobby();
    } catch (err) {
      addToast({ type: 'error', message: 'Не удалось открыть лобби. Обновите страницу.' });
    }
  };

  const handleOffline = () => {
    if (startingOffline) return;
    setStartingOffline(true);
    try {
      const currentProfile = useGameStore.getState().profile || profile;
      const snapshot = startOfflineGame({
        botCount: 3,
        difficulty: 'normal',
        playerProfile: currentProfile,
      });
      if (!snapshot) {
        addToast({
          type: 'error',
          title: 'Не удалось запустить матч',
          message: 'Быстрая игра не стартовала. Попробуйте ещё раз.',
        });
        setStartingOffline(false);
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Не удалось запустить матч',
        message: 'Быстрая игра не стартовала. Попробуйте ещё раз.',
      });
      setStartingOffline(false);
    }
  };

  /* ── Лидерборд: один запрос при монтировании + кнопка ─────────────── */
  const [leadersState, setLeadersState] = useState({ loading: false, failed: false, updatedAt: null });
  const loadingLeadersRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadLeaders = useCallback(async () => {
    if (loadingLeadersRef.current) return;
    loadingLeadersRef.current = true;
    setLeadersState((prev) => ({ ...prev, loading: true, failed: false }));

    let res = null;
    try {
      res = await refreshLeaders();
    } catch {
      res = null;
    }
    loadingLeadersRef.current = false;
    if (!aliveRef.current) return;

    const ok = !!(res && res.ok);
    setLeadersState((prev) => ({
      loading: false,
      failed: !ok,
      updatedAt: ok ? res.updatedAt ?? prev.updatedAt : prev.updatedAt,
    }));
  }, []);

  useEffect(() => {
    loadLeaders();
  }, [loadLeaders]);

  /* ── Статус сервера ───────────────────────────────────────────────── */
  const online = !!connection?.online;
  const connecting = !online && !!connection?.connecting;
  const onlineCount = Number.isFinite(Number(connection?.onlineCount)) ? Math.max(0, Number(connection.onlineCount)) : 0;
  const statusClass = online ? 'is-online' : connecting ? 'is-connecting' : 'is-offline';
  const statusText = online ? `Онлайн: ${onlineCount}` : connecting ? 'Подключение…' : 'Офлайн-режим';
  const statusTitle = online
    ? `Сервер онлайн, игроков в сети: ${onlineCount}`
    : connecting
      ? 'Подключаемся к серверу…'
      : 'Сервер недоступен — доступна оффлайн-игра';

  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        Перейти к содержанию
      </a>

      {/* ═══════════════════ HERO ═══════════════════ */}
      <section id="top" className="landing-hero" aria-labelledby="landing-hero-title">
        <header className="landing-header">
          <a className="landing-header__brand" href="#top" aria-label="АМПЕРИЯ — в начало страницы">
            <Logo size="md" />
          </a>

          <nav className="landing-header__nav" aria-label="Разделы лендинга">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className="landing-header__link">
                <span className="landing-header__link-idx" aria-hidden="true">
                  {item.index}
                </span>
                {item.label}
              </a>
            ))}
          </nav>

          <span
            className={`landing-status ${statusClass}`}
            role="status"
            aria-live="polite"
            title={statusTitle}
          >
            <span className="landing-status__dot" aria-hidden="true" />
            <span className="landing-status__text">{statusText}</span>
          </span>

          <div className="landing-header__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm landing-header__rules"
              onClick={() => setModal('rules')}
              aria-label="Открыть правила игры"
            >
              <Icon name="help" size={16} />
              <span className="landing-header__rules-text">Правила</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon landing-header__icon"
              onClick={() => setModal('settings')}
              aria-label="Открыть настройки"
            >
              <Icon name="settings" size={18} />
            </button>
          </div>
        </header>

        <div className="landing-hero__body">
          <div className="landing-hero__grid">
            <div className="landing-hero__copy">
              <p className="eyebrow landing-hero__eyebrow">Энергетическая гонка · 2.5D тайкун</p>

              <h1 id="landing-hero-title" className="landing-hero__title">
                АМПЕРИЯ
              </h1>

              <p className="landing-hero__slogan">
                <span>Построй энергосеть.</span>
                <span>Обгони конкурентов.</span>
                <span>
                  <em>Заработай первый миллион.</em>
                </span>
              </p>

              <p className="landing-hero__lead">
                Стройте станции, тяните кабели, удваивайте мощность аккумуляторами и обгоняйте соперников. Побеждает
                тот, кто первым накопит <strong>{formatMoney(GOAL)}</strong> наличными.
              </p>

              <div className="landing-hero__cta">
                <button type="button" className="btn btn--primary btn--lg landing-hero__play" onClick={handleOnline}>
                  <Icon name="play" size={18} />
                  Играть онлайн
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--lg landing-hero__bots"
                  onClick={handleOffline}
                  disabled={startingOffline}
                >
                  <Icon name="bot" size={18} />
                  {startingOffline ? 'Запуск матча…' : 'Быстрая игра с ботами'}
                </button>
                <a className="btn btn--ghost btn--lg landing-hero__download" href={`${import.meta.env.BASE_URL}amperia.zip`} download="amperia.zip" title="Скачать офлайн-версию игры архивом"><Icon name="download" size={18} />Скачать игру</a>
              </div>

              <p className="landing-hero__note">
                <span>
                  <Icon name="users" size={14} /> Комнаты на 2–4 игрока
                </span>
                <span>
                  <Icon name="bot" size={14} /> 3 бота в быстром матче
                </span>
              </p>
            </div>

            <div className="landing-hero__visual">
              <HeroArt />
            </div>

            <div className="landing-hero__profile">
              <div className="landing-profile">
                <div className="landing-profile__head">
                  <span className="landing-profile__kicker">
                    <Icon name="user" size={14} />
                    Ваш профиль
                  </span>
                  <span className="landing-profile__hint">
                    <Icon name="check" size={12} />
                    сохраняется автоматически
                  </span>
                </div>

                <div className="landing-profile__fields">
                  <label className="landing-profile__field" htmlFor="landing-profile-name">
                    <span className="landing-profile__label">Имя</span>
                    <input
                      id="landing-profile-name"
                      className="input landing-profile__input"
                      type="text"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      onBlur={(event) => handleFieldBlur('name', event.target.value)}
                      onKeyDown={handleFieldKeyDown('name')}
                      maxLength={18}
                      placeholder="Игрок 482"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                    />
                  </label>

                  <label className="landing-profile__field" htmlFor="landing-profile-company">
                    <span className="landing-profile__label">Компания</span>
                    <input
                      id="landing-profile-company"
                      className="input landing-profile__input"
                      type="text"
                      value={company}
                      onChange={(event) => setCompany(event.target.value)}
                      onBlur={(event) => handleFieldBlur('company', event.target.value)}
                      onKeyDown={handleFieldKeyDown('company')}
                      maxLength={22}
                      placeholder="Вольт-Компани"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                    />
                  </label>
                </div>

                <div className="landing-profile__row">
                  <div className="landing-profile__colors" role="radiogroup" aria-label="Цвет империи на карте">
                    {COLOR_OPTIONS.map(({ hex, label }) => (
                      <label key={hex} className="landing-swatch" title={label}>
                        <input
                          type="radio"
                          name="landing-color"
                          className="landing-swatch__input sr-only"
                          value={hex}
                          checked={selectedColor === hex.toUpperCase()}
                          onChange={() => updateProfile({ color: hex })}
                        />
                        <span className="landing-swatch__dot" style={{ '--swatch': hex }} aria-hidden="true" />
                        <span className="sr-only">{label}</span>
                      </label>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="btn btn--secondary btn--sm landing-profile__random"
                    onClick={handleRandomCompany}
                  >
                    <Icon name="refresh" size={14} />
                    Случайная компания
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main id="main" className="landing__main" tabIndex={-1}>
        {/* ═══════════════════ ФАКТЫ ═══════════════════ */}
        <section className="landing-facts" aria-label="АМПЕРИЯ в цифрах">
          <div className="landing-container">
            <dl className="landing-facts__grid">
              {FACTS.map((fact, i) => (
                <Reveal as="div" key={fact.unit} className="landing-fact" delay={i * 50}>
                  <dt className="landing-fact__value">{fact.value}</dt>
                  <dd className="landing-fact__body">
                    <span className="landing-fact__unit">{fact.unit}</span>
                    <span className="landing-fact__sub">{fact.sub}</span>
                    <span className="landing-fact__idx" aria-hidden="true">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  </dd>
                </Reveal>
              ))}
            </dl>
          </div>
        </section>

        <HowItWorks />

        <EraShowcase />

        <Leaderboard
          leaders={leaders}
          online={online}
          loading={leadersState.loading}
          failed={leadersState.failed}
          updatedAt={leadersState.updatedAt}
          profile={profile}
          startingOffline={startingOffline}
          onRefresh={loadLeaders}
          onPlayOnline={handleOnline}
          onPlayOffline={handleOffline}
        />

        {/* ═══════════════════ ФИНАЛЬНЫЙ CTA ═══════════════════ */}
        <section className="landing-final" aria-labelledby="landing-final-title">
          <div className="landing-container">
            <Reveal className="landing-final__box">
              <span className="landing-final__watermark" aria-hidden="true">
                $1 000 000
              </span>
              <span className="eyebrow landing-final__eyebrow">Гонка начинается сейчас</span>
              <h2 id="landing-final-title" className="landing-final__title">
                Включите свой город.
                <br />
                <span>Заберите миллион.</span>
              </h2>
              <p className="landing-final__text">
                Один матч — 30–40 минут, пять эпох и до четырёх игроков. Соберите сеть, обгоните конкурентов и станьте
                первым миллионером АМПЕРИИ.
              </p>
              <div className="landing-final__cta">
                <button type="button" className="btn btn--primary btn--lg" onClick={handleOnline}>
                  <Icon name="play" size={18} />
                  Играть онлайн
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--lg"
                  onClick={handleOffline}
                  disabled={startingOffline}
                >
                  <Icon name="bot" size={18} />
                  {startingOffline ? 'Запуск матча…' : 'Быстрая игра с ботами'}
                </button>
              </div>
              <p className="landing-final__meta">
                <span>
                  <Icon name="clock" size={14} /> 30–40 минут
                </span>
                <span>
                  <Icon name="users" size={14} /> 2–4 игрока
                </span>
                <span>
                  <Icon name="target" size={14} /> цель — {formatMoney(GOAL)}
                </span>
              </p>
            </Reveal>
          </div>
        </section>
      </main>

      {/* ═══════════════════ ФУТЕР ═══════════════════ */}
      <footer className="landing-footer">
        <div className="landing-container">
          <div className="landing-footer__top">
            <div className="landing-footer__brand">
              <Logo size="md" />
              <p>
                Сетевая игра-тайкун об электричестве, амбициях и миллионе наличными. Постройте энергосеть — остальное
                приложится.
              </p>
            </div>

            <nav className="landing-footer__nav" aria-label="Навигация в подвале">
              <span className="landing-footer__nav-title">Разделы</span>
              <a href="#how">Как играть</a>
              <a href="#eras">Эпохи</a>
              <a href="#leaders">Лидеры</a>
              <a href="#top">Наверх</a>
            </nav>

            <div className="landing-footer__nav">
              <span className="landing-footer__nav-title">Игра</span>
              <button type="button" className="landing-footer__link" onClick={() => setModal('rules')}>
                Правила
              </button>
              <button type="button" className="landing-footer__link" onClick={() => setModal('settings')}>
                Настройки
              </button>
              <button type="button" className="landing-footer__link" onClick={handleOnline}>
                Играть онлайн
              </button>
            </div>
          </div>

          <div className="landing-footer__bottom">
            <span>© 2026 АМПЕРИЯ. Энергетическая гонка.</span>
            <span className="landing-footer__tech">Сделано на Three.js, React и Socket.IO</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
