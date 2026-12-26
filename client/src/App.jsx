/**
 * Корневой компонент «АМПЕРИИ».
 *
 * Отвечает за:
 *  - выбор активного экрана (landing / lobby / game) по Zustand-стору;
 *  - глобальные оверлеи: RulesModal, SettingsModal, ToastHost;
 *  - склейку стора с сокетом (первичная инициализация, синхронизация профиля) и звуком (settings);
 *  - title/scroll/body-класс при смене экрана;
 *  - изоляцию ошибок рендера через ErrorBoundary.
 *
 * Сами экраны и оверлеи живут в своих файлах и читают стор самостоятельно.
 */
import { useEffect } from 'react';
import { useGameStore } from '@/lib/useGameStore.js';
import { getSocket, initSocket, refreshHealth, refreshLeaders } from '@/lib/socket.js';
import { setSoundEnabled, setSoundVolume } from '@/lib/sound.js';

import ErrorBoundary from '@/components/ui/ErrorBoundary.jsx';
import RulesModal from '@/components/ui/RulesModal.jsx';
import SettingsModal from '@/components/ui/SettingsModal.jsx';
import ToastHost from '@/components/ui/ToastHost.jsx';

import * as LandingPageModule from '@/pages/LandingPage.jsx';
import * as LobbyPageModule from '@/pages/LobbyPage.jsx';
import * as GamePageModule from '@/pages/GamePage.jsx';

/* ─────────────────────────── Конфигурация экранов ─────────────────────────── */

const SCREEN_TITLES = {
  landing: 'АМПЕРИЯ — энергетическая гонка',
  lobby: 'Лобби — АМПЕРИЯ',
  game: 'Матч — АМПЕРИЯ',
};

/** Достаёт компонент экрана из модуля: поддерживает и default-, и именованный экспорт. */
function pickComponent(mod, name) {
  if (!mod) return null;
  if (mod.default != null) return mod.default;
  return mod[name] ?? null;
}

const SCREENS = {
  landing: pickComponent(LandingPageModule, 'LandingPage'),
  lobby: pickComponent(LobbyPageModule, 'LobbyPage'),
  game: pickComponent(GamePageModule, 'GamePage'),
};

function MissingScreen({ screen }) {
  throw new Error(`Экран «${screen}» не найден`);
}

/* ─────────────────────────── Вспомогательные функции ─────────────────────────── */

function scrollToTop() {
  try {
    // behavior: 'instant' — чтобы не растягивать прокрутку из-за scroll-behavior: smooth в base.css.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    try {
      window.scrollTo(0, 0);
    } catch {
      /* ignore: окружение без window.scrollTo (тесты/SSR) */
    }
  }
}

/** Уходят ли в сеть только поля профиля, которые ждёт серверный обработчик profile:hello. */
function helloPayload(profile) {
  return {
    playerId: profile.playerId,
    name: profile.name,
    company: profile.company,
    color: profile.color,
  };
}

// Первичное фоновое обновление лидерборда/health — один раз за жизнь страницы
// (StrictMode в dev вызывает эффекты дважды, повторный запрос не нужен).
let bootRequestsSent = false;

/* ─────────────────────────── Компонент ─────────────────────────── */

export function App() {
  const screen = useGameStore((s) => s.screen);
  const modal = useGameStore((s) => s.modal);
  const goLobby = useGameStore((s) => s.goLobby);

  // Если пришли по ссылке-приглашению (?room=...), сразу открываем лобби.
  useEffect(() => {
    if (screen !== 'landing') return;
    try {
      const roomId = new URLSearchParams(window.location.search).get('room');
      if (roomId) goLobby();
    } catch {
      /* ignore */
    }
  }, [screen, goLobby]);

  // 1. Сокет + первичные данные. initSocket идемпотентен (см. socket.js), поэтому
  //    повторный вызов из StrictMode безопасен; соединение не закрываем при размонтировании,
  //    чтобы StrictMode-цикл mount → unmount → mount не рвал сокет.
  useEffect(() => {
    initSocket(() => useGameStore.getState().profile);

    if (bootRequestsSent) return;
    bootRequestsSent = true;
    // refreshLeaders/refreshHealth никогда не reject-ят, но на всякий случай глушим всё.
    Promise.resolve()
      .then(() => Promise.allSettled([refreshLeaders(), refreshHealth()]))
      .catch(() => {});
  }, []);

  // 2. Изменение профиля (имя/компания/цвет) при живом сокете — сообщаем серверу.
  //    Первичный profile:hello отправляет сам socket.js на событие connect, поэтому
  //    на монтирование ничего не шлём.
  useEffect(() => {
    let prev = useGameStore.getState().profile;

    return useGameStore.subscribe((state) => {
      const next = state.profile;
      if (!next || next === prev) return;

      const changed =
        !prev ||
        prev.playerId !== next.playerId ||
        prev.name !== next.name ||
        prev.company !== next.company ||
        prev.color !== next.color;
      prev = next;
      if (!changed) return;

      const sock = getSocket();
      if (!sock || !sock.connected) return; // после реконнекта актуальный профиль отправит socket.js

      try {
        sock.emit('profile:hello', helloPayload(next), () => {});
      } catch {
        /* сокет закрылся между проверкой и emit — не роняем интерфейс */
      }
    });
  }, []);

  // 3. Настройки → звук. Применяем текущие значения сразу и на каждое изменение settings.
  useEffect(() => {
    const applySound = (settings) => {
      if (!settings) return;
      try {
        setSoundEnabled(settings.sound !== false);
        setSoundVolume(settings.volume);
      } catch {
        /* звук не критичен для работы приложения */
      }
    };

    applySound(useGameStore.getState().settings);

    return useGameStore.subscribe((state, prevState) => {
      if (state.settings === prevState.settings) return;
      applySound(state.settings);
    });
  }, []);

  // 4. Заголовок вкладки, класс на body и прокрутка вверх при смене экрана.
  useEffect(() => {
    document.title = SCREEN_TITLES[screen] || SCREEN_TITLES.landing;

    const body = document.body;
    body.classList.toggle('screen-landing', screen === 'landing');
    body.classList.toggle('screen-lobby', screen === 'lobby');
    body.classList.toggle('screen-game', screen === 'game');

    if (screen !== 'game') scrollToTop();

    return () => {
      body.classList.remove('screen-landing', 'screen-lobby', 'screen-game');
    };
  }, [screen]);

  const resolvedScreen = SCREENS[screen] ? screen : 'landing';
  const Page = SCREENS[resolvedScreen];

  return (
    <>
      <div className="app-shell" data-screen={resolvedScreen} data-modal={modal || undefined}>
        {/* key={resolvedScreen}: ошибка одного экрана не «залипает» при переходе на другой */}
        <ErrorBoundary key={resolvedScreen} scope={`screen:${resolvedScreen}`}>
          {Page ? <Page /> : <MissingScreen screen={resolvedScreen} />}
        </ErrorBoundary>
      </div>

      {/* Оверлеи изолированы: сбой модалки или тоста не должен ронять экран */}
      <ErrorBoundary scope="modals" silent>
        <RulesModal />
        <SettingsModal />
      </ErrorBoundary>

      <ErrorBoundary scope="toasts" silent>
        <ToastHost />
      </ErrorBoundary>
    </>
  );
}

export default App;
