/**
 * GamePage — единственный владелец игрового экрана «АМПЕРИИ» (docs/UI.md).
 *
 * Отвечает за:
 *  - монтирование SceneManager в контейнер и его синхронизацию со стором
 *    (updateState / setInteraction / setQuality / focus / resetCamera);
 *  - локальное UI-состояние матча: tool, selectedId, wireSourceId, panelTab,
 *    hoverInfo, menuOpen, intro, sceneError;
 *  - все действия игрока (стройка, кабели, улучшение, снос, исследование, покупка города),
 *    звуки, горячие клавиши (event.code), меню, реванш и выход;
 *  - HUD-раскладку (TopBar, RaceBar, TutorialCard, EventFeed, RightPanel, BuildBar,
 *    ModeBanner, HoverTooltip), IntroBanner, GameMenu, GameOverOverlay и заглушки
 *    загрузки / ошибки WebGL.
 *
 * Сцена создаётся один раз; колбэки SceneManager стабильны и читают актуальные
 * значения через refs, поэтому перерисовки React не пересоздают рендерер.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BUILDING_ORDER, BUILDINGS } from '@shared/config.js';
import { useGameStore } from '@/lib/useGameStore.js';
import {
  sendGameAction,
  requestRematch,
  leaveMatch,
  backToLobbyAction,
} from '@/lib/gameActions.js';
import { playSound } from '@/lib/sound.js';
import {
  dismissToolHint,
  loadDismissedToolHints,
  resetToolHints,
} from '@/lib/toolHints.js';
import { SceneManager } from '@/three/SceneManager.js';
import TopBar from '@/components/game/TopBar.jsx';
import RaceBar from '@/components/game/RaceBar.jsx';
import EventFeed from '@/components/game/EventFeed.jsx';
import TutorialCard from '@/components/game/TutorialCard.jsx';
import RivalFields from '@/components/game/RivalFields.jsx';
import RightPanel from '@/components/game/RightPanel.jsx';
import BuildBar from '@/components/game/BuildBar.jsx';
import ModeBanner from '@/components/game/ModeBanner.jsx';
import HoverTooltip from '@/components/game/HoverTooltip.jsx';
import IntroBanner from '@/components/game/IntroBanner.jsx';
import GameMenu from '@/components/game/GameMenu.jsx';
import GameOverOverlay from '@/components/game/GameOverOverlay.jsx';
import Icon from '@/components/ui/Icon.jsx';
import '@/styles/game.css';

const BUILDING_TOOLS = new Set(BUILDING_ORDER);
const SCENE_FALLBACK_ERROR = 'Не удалось запустить 3D-сцену. Обновите браузер или включите аппаратное ускорение.';
const SCENE_ERROR_TITLE = 'Не удалось запустить 3D-сцену';

/** Фокус в поле ввода / редактируемом элементе — горячие клавиши игры не срабатывают. */
function isTypingTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) return true;
  return false;
}

/** Числовой номер записи ленты (id вида «f12») или NaN. */
function feedSeq(item) {
  const raw = item && item.id != null ? String(item.id) : '';
  const match = raw.match(/(\d+)/);
  return match ? Number(match[1]) : NaN;
}

export function GamePage() {
  /* ───────────────────────────── Стор ───────────────────────────── */
  const game = useGameStore((s) => s.game);
  const gameMode = useGameStore((s) => s.gameMode);
  const room = useGameStore((s) => s.room);
  const profile = useGameStore((s) => s.profile);
  const settings = useGameStore((s) => s.settings);

  const self = game && game.self ? game.self : null;
  const isHost = gameMode === 'online' && Boolean(room && profile && room.hostId === profile.playerId);
  const activeMode = gameMode || (game && game.mode) || null;

  /* ───────────────────────────── Локальное UI-состояние ───────────────────────────── */
  const [tool, setTool] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [wireSourceId, setWireSourceId] = useState(null);
  const [panelTab, setPanelTab] = useState('tech');
  const [dismissedHints, setDismissedHints] = useState(loadDismissedToolHints);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [intro, setIntro] = useState(true);
  const [introKey, setIntroKey] = useState(0);
  const [sceneError, setSceneError] = useState(null);
  const [sceneReady, setSceneReady] = useState(false);

  /* ───────────────────────────── Refs ───────────────────────────── */
  const containerRef = useRef(null);
  const sceneRef = useRef(null);

  // Актуальные значения для стабильных колбэков сцены/клавиатуры.
  const stateRef = useRef({ tool: null, selectedId: null, wireSourceId: null });
  stateRef.current.tool = tool;
  stateRef.current.selectedId = selectedId;
  stateRef.current.wireSourceId = wireSourceId;

  const gameRef = useRef(null);
  gameRef.current = game;
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;

  const handlersRef = useRef(null);

  /* ───────────────────────────── Звук и тосты ───────────────────────────── */
  const play = useCallback((name) => {
    try {
      playSound(name);
    } catch {
      /* звук не критичен для игры */
    }
  }, []);

  const toast = useCallback((payload) => {
    try {
      useGameStore.getState().addToast(payload);
    } catch {
      /* тост не критичен */
    }
  }, []);

  /* ───────────────────────────── Действия HUD ───────────────────────────── */
  const handleToggleSound = useCallback(() => {
    const st = useGameStore.getState();
    const next = !(st.settings && st.settings.sound !== false);
    st.updateSettings({ sound: next });
    if (next) {
      try {
        playSound('click');
      } catch {
        /* ignore */
      }
    }
  }, []);

  const handleOpenMenu = useCallback(() => {
    setMenuOpen(true);
  }, []);

  const handleCloseMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  const handleOpenHelp = useCallback(() => {
    try {
      const st = useGameStore.getState();
      if (typeof st.setModal === 'function') st.setModal('rules');
    } catch {
      /* ignore */
    }
  }, []);

  const handleDismissToolHint = useCallback(
    (toolKey) => {
      if (!toolKey) return;
      setDismissedHints(dismissToolHint(toolKey));
      play('click');
      toast({
        type: 'info',
        message: 'Подсказка по инструменту скрыта и больше не появится. Вернуть все подсказки можно в меню матча.',
        ttl: 3600,
      });
    },
    [play, toast],
  );

  const handleResetToolHints = useCallback(() => {
    resetToolHints();
    setDismissedHints([]);
    play('click');
    toast({
      type: 'success',
      message: 'Подсказки инструментов снова включены.',
    });
  }, [play, toast]);

  /* ───────────────────────────── Выбор инструмента / отмена ───────────────────────────── */
  const handleSelectTool = useCallback(
    (next) => {
      const cur = stateRef.current.tool;
      let value = next == null ? null : next;
      if (value !== null && !BUILDING_TOOLS.has(value) && value !== 'wire' && value !== 'demolish') return;
      // Повторный выбор активного инструмента снимает его.
      if (value === cur) value = null;
      if (value === cur) return;
      const g = gameRef.current;
      if (value !== null && g && g.status !== 'playing') return;

      play('click');
      setTool(value);
      setSelectedId(null);
      setWireSourceId(null);
      setHoverInfo(null);
    },
    [play],
  );

  const handleCancel = useCallback(
    (fromEsc = false) => {
      const { wireSourceId: src, tool: activeTool, selectedId: sel } = stateRef.current;
      if (src) {
        setWireSourceId(null);
        play('click');
        return;
      }
      if (activeTool) {
        setTool(null);
        setHoverInfo(null);
        play('click');
        return;
      }
      if (sel) {
        setSelectedId(null);
        play('click');
        return;
      }
      if (fromEsc === true && !menuOpenRef.current) setMenuOpen(true);
    },
    [play],
  );

  /* ───────────────────────────── Игровые действия ───────────────────────────── */
  const handleUpgrade = useCallback(
    async (id) => {
      if (!id) return { ok: false };
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return { ok: false };
      const res = await sendGameAction({ type: 'upgrade', id });
      if (res && res.ok) play('upgrade');
      return res;
    },
    [play],
  );

  const handleDemolish = useCallback(
    async (id) => {
      if (!id) return { ok: false };
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return { ok: false };
      const res = await sendGameAction({ type: 'demolish', id });
      if (res && res.ok) {
        play('demolish');
        setSelectedId((cur) => (cur === id ? null : cur));
        setWireSourceId((cur) => (cur === id ? null : cur));
      }
      return res;
    },
    [play],
  );

  const handleResearch = useCallback(async () => {
    const g = gameRef.current;
    if (!g || g.status !== 'playing') return { ok: false };
    const res = await sendGameAction({ type: 'research' });
    if (res && res.ok) play('research');
    return res;
  }, [play]);

  const handleBuyCity = useCallback(
    async (cityId) => {
      if (!cityId) return { ok: false };
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return { ok: false };
      const res = await sendGameAction({ type: 'buy_city', city: cityId });
      if (res && res.ok) {
        play('join');
        if (sceneRef.current) {
          try {
            sceneRef.current.focusNode(`exit:${cityId}`);
          } catch {
            /* ignore */
          }
        }
        setTool('wire');
        setWireSourceId(null);
        setSelectedId(null);
        setHoverInfo(null);
        toast({
          type: 'success',
          title: 'Город подключён',
          message: 'Соедините новый выход кабелем с вашей сетью.',
        });
      }
      return res;
    },
    [play, toast],
  );

  const handleFocusCity = useCallback((cityId) => {
    if (!cityId) return;
    try {
      sceneRef.current?.focusNode(`exit:${cityId}`);
    } catch {
      /* ignore */
    }
  }, []);

  const handleCloseSelection = useCallback(() => {
    setSelectedId(null);
  }, []);

  const handleIntroDone = useCallback(() => {
    setIntro(false);
  }, []);

  /* ───────────────────────────── Выход / реванш / лобби ───────────────────────────── */
  const handleLeave = useCallback(async () => {
    setMenuOpen(false);
    try {
      await leaveMatch();
    } catch {
      /* leaveMatch сам чистит стор и уводит на лендинг */
    }
  }, []);

  const handleRematch = useCallback(async () => {
    try {
      const res = await requestRematch();
      if (res && res.ok === false) {
        toast({ type: 'error', message: res.error || 'Не удалось начать реванш' });
      }
    } catch (err) {
      toast({ type: 'error', message: (err && err.message) || 'Не удалось начать реванш' });
    }
  }, [toast]);

  const handleBackToLobby = useCallback(async () => {
    try {
      await backToLobbyAction();
    } catch (err) {
      toast({ type: 'error', message: (err && err.message) || 'Не удалось вернуться в лобби' });
    }
  }, [toast]);

  /* ───────────────────────────── Колбэки сцены ───────────────────────────── */
  const handleTileClick = useCallback(
    async (x, y) => {
      const { tool: activeTool } = stateRef.current;
      const g = gameRef.current;
      if (!BUILDINGS[activeTool] || !g || g.status !== 'playing') return;
      const res = await sendGameAction({ type: 'build', building: activeTool, x, y });
      if (res && res.ok) play('place');
    },
    [play],
  );

  const handleNodeClick = useCallback(
    async (nodeId) => {
      if (!nodeId) return;
      const { tool: activeTool, wireSourceId: src } = stateRef.current;
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return;

      if (activeTool === 'wire') {
        if (!src) {
          setWireSourceId(nodeId);
          play('click');
          return;
        }
        if (src === nodeId) {
          setWireSourceId(null);
          play('click');
          return;
        }
        const res = await sendGameAction({ type: 'wire', a: src, b: nodeId });
        if (res && res.ok) {
          play('wire');
          setWireSourceId((cur) => (cur === src ? null : cur));
        }
        // При ошибке источник остаётся — тост уже показан sendGameAction.
        return;
      }

      if (activeTool === 'demolish') {
        await handleDemolish(nodeId);
        return;
      }

      // Режим выбора.
      setSelectedId(nodeId);
      setHoverInfo(null);
      play('click');
    },
    [handleDemolish, play],
  );

  const handleWireClick = useCallback(
    async (wireId) => {
      if (!wireId) return;
      const { tool: activeTool } = stateRef.current;
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return;

      if (activeTool === 'demolish') {
        await handleDemolish(wireId);
        return;
      }
      if (activeTool === null) {
        setSelectedId(wireId);
        setHoverInfo(null);
        play('click');
      }
    },
    [handleDemolish, play],
  );

  const handleGroundClick = useCallback(() => {
    if (stateRef.current.tool === null) setSelectedId(null);
  }, []);

  const handleHover = useCallback((info) => {
    setHoverInfo(info || null);
  }, []);

  const handleInvalid = useCallback(
    (text) => {
      if (!text) return;
      toast({ type: 'warning', message: String(text) });
      play('error');
    },
    [play, toast],
  );

  const handleSceneReady = useCallback(() => {
    setSceneReady(true);
  }, []);

  const handleSceneError = useCallback((message) => {
    const text = message ? String(message) : SCENE_FALLBACK_ERROR;
    setSceneError(text);
    // Если сцена успела создать ресурсы — освобождаем их сразу.
    const scene = sceneRef.current;
    sceneRef.current = null;
    if (scene) {
      try {
        scene.dispose();
      } catch {
        /* ignore */
      }
    }
  }, []);

  // Всегда актуальные колбэки для SceneManager (конструктор вызывается один раз).
  handlersRef.current = {
    onTileClick: handleTileClick,
    onNodeClick: handleNodeClick,
    onWireClick: handleWireClick,
    onGroundClick: handleGroundClick,
    onHover: handleHover,
    onInvalid: handleInvalid,
    onCancel: () => handleCancel(false),
    onReady: handleSceneReady,
    onError: handleSceneError,
  };

  /* ───────────────────────────── Создание сцены (один раз) ───────────────────────────── */
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let scene = null;
    try {
      scene = new SceneManager(el, {
        onTileClick: (x, y) => handlersRef.current?.onTileClick(x, y),
        onNodeClick: (nodeId) => handlersRef.current?.onNodeClick(nodeId),
        onWireClick: (wireId) => handlersRef.current?.onWireClick(wireId),
        onGroundClick: () => handlersRef.current?.onGroundClick(),
        onHover: (info) => handlersRef.current?.onHover(info),
        onInvalid: (text) => handlersRef.current?.onInvalid(text),
        onCancel: () => handlersRef.current?.onCancel(),
        onReady: () => handlersRef.current?.onReady(),
        onError: (message) => handlersRef.current?.onError(message),
      });
    } catch (err) {
      setSceneError((err && err.message) || SCENE_FALLBACK_ERROR);
      return undefined;
    }
    sceneRef.current = scene;

    // Диагностический хук для e2e-тестов (только при явном ?e2e=1 в URL).
    try {
      if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e')) {
        window.__amperia = { scene, store: useGameStore };
      }
    } catch {
      /* ignore */
    }

    // Догоняем текущее состояние стора (на случай, если снапшот пришёл до монтирования).
    try {
      const st = useGameStore.getState();
      if (st.game) scene.updateState(st.game);
      const cur = stateRef.current;
      scene.setInteraction({ tool: cur.tool, selectedId: cur.selectedId, wireSourceId: cur.wireSourceId });
      scene.setQuality(st.settings && st.settings.quality === 'low' ? 'low' : 'high');
    } catch {
      /* сцена сама сообщит об ошибке через onError */
    }

    return () => {
      if (sceneRef.current === scene) sceneRef.current = null;
      try {
        if (typeof window !== 'undefined' && window.__amperia && window.__amperia.scene === scene) {
          delete window.__amperia;
        }
      } catch {
        /* ignore */
      }
      try {
        scene.dispose();
      } catch {
        /* ignore */
      }
    };
  }, []);

  /* ───────────────────────────── Синхронизация сцены со стором/UI ───────────────────────────── */
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !game) return;
    try {
      scene.updateState(game);
    } catch {
      /* ошибки сцены не должны ронять HUD */
    }
  }, [game]);

  useEffect(() => {
    try {
      sceneRef.current?.setInteraction({ tool, selectedId, wireSourceId });
    } catch {
      /* ignore */
    }
  }, [tool, selectedId, wireSourceId]);

  useEffect(() => {
    try {
      sceneRef.current?.setQuality(settings && settings.quality === 'low' ? 'low' : 'high');
    } catch {
      /* ignore */
    }
  }, [settings && settings.quality]);

  /* ───────────────────────────── Матч завершён ───────────────────────────── */
  useEffect(() => {
    if (game && game.status === 'finished') {
      setTool(null);
      setWireSourceId(null);
      setHoverInfo(null);
      setMenuOpen(false);
    }
  }, [game && game.status]);

  /* ───────────────────────────── Реванш (finished → playing) ───────────────────────────── */
  const prevStatusRef = useRef(game ? game.status : null);
  const feedInitializedRef = useRef(false);
  const lastFeedSeqRef = useRef(null);

  useEffect(() => {
    const status = game ? game.status : null;
    const prev = prevStatusRef.current;
    if (prev === 'finished' && status === 'playing') {
      setTool(null);
      setSelectedId(null);
      setWireSourceId(null);
      setHoverInfo(null);
      setMenuOpen(false);
      setPanelTab('tech');
      setIntro(true);
      setIntroKey((k) => k + 1);
      feedInitializedRef.current = false;
      lastFeedSeqRef.current = null;
      try {
        sceneRef.current?.resetCamera();
      } catch {
        /* ignore */
      }
    }
    prevStatusRef.current = status;
  }, [game && game.status]);

  /* ───────────────────────────── Звуки новых записей ленты ───────────────────────────── */
  useEffect(() => {
    const feed = game && Array.isArray(game.feed) ? game.feed : [];
    let maxSeq = null;
    for (const item of feed) {
      const n = feedSeq(item);
      if (Number.isFinite(n) && (maxSeq === null || n > maxSeq)) maxSeq = n;
    }

    if (!feedInitializedRef.current) {
      feedInitializedRef.current = true;
      lastFeedSeqRef.current = maxSeq;
      return;
    }
    if (maxSeq === null) return;

    const prev = lastFeedSeqRef.current;
    if (prev === null || maxSeq < prev) {
      // Первый максимум или счётчик новой игры пошёл заново — просто запоминаем базу.
      lastFeedSeqRef.current = maxSeq;
      return;
    }
    if (maxSeq === prev) return;

    const fresh = feed
      .filter((item) => {
        const n = feedSeq(item);
        return Number.isFinite(n) && n > prev;
      })
      .sort((a, b) => feedSeq(a) - feedSeq(b));
    lastFeedSeqRef.current = maxSeq;

    const selfId = game && game.self ? game.self.id : null;
    for (const item of fresh) {
      if (!item) continue;
      const kind = item.kind;
      if (kind === 'research') play('research');
      else if (kind === 'city') play('join');
      else if (kind === 'max') play('upgrade');
      else if (kind === 'win') play(item.playerId != null && item.playerId === selfId ? 'win' : 'lose');
      else if (kind === 'peak') play('peak');
    }
  }, [game && game.feed, play]);

  /* ───────────────────────────── Горячие клавиши ───────────────────────────── */
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented) return;
      if (isTypingTarget(event.target)) return;

      const st = useGameStore.getState();
      if (st.modal || menuOpenRef.current) return;
      const g = st.game;
      if (!g || g.status !== 'playing') return;

      const code = event.code;
      if (code === 'Escape') {
        event.preventDefault();
        if (!event.repeat) handleCancel(true);
        return;
      }
      if (code === 'KeyC') {
        event.preventDefault();
        if (!event.repeat) handleSelectTool('wire');
        return;
      }
      if (code === 'KeyX') {
        event.preventDefault();
        if (!event.repeat) handleSelectTool('demolish');
        return;
      }
      if (code === 'KeyU') {
        event.preventDefault();
        if (event.repeat) return;
        const sel = stateRef.current.selectedId;
        if (sel) handleUpgrade(sel);
        return;
      }
      if (code === 'Delete' || code === 'Backspace') {
        event.preventDefault();
        if (event.repeat) return;
        const sel = stateRef.current.selectedId;
        if (sel && !String(sel).startsWith('exit:')) handleDemolish(sel);
        return;
      }
      if (code.startsWith('Digit')) {
        const index = Number(code.slice(5)) - 1;
        if (index >= 0 && index < BUILDING_ORDER.length) {
          event.preventDefault();
          if (!event.repeat) handleSelectTool(BUILDING_ORDER[index]);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCancel, handleSelectTool, handleUpgrade, handleDemolish]);

  /* ───────────────────────────── Отрисовка ───────────────────────────── */

  // Заглушка при ошибке WebGL / сцены: HUD не рендерим.
  if (sceneError) {
    return (
      <div className="game-page game-page--error">
        <div className="game-vignette" aria-hidden="true" />
        <div className="game-error" role="alert">
          <div className="game-error__card">
            <span className="game-error__icon" aria-hidden="true">
              <Icon name="alert" size={26} strokeWidth={1.9} />
            </span>
            <p className="eyebrow eyebrow--plain game-error__eyebrow">3D-сцена</p>
            <h1 className="game-error__title">{SCENE_ERROR_TITLE}</h1>
            <p className="game-error__text">{sceneError}</p>
            <p className="game-error__hint">
              Проверьте, что в браузере включено аппаратное ускорение и WebGL, затем перезагрузите страницу.
            </p>
            <button type="button" className="btn btn--primary btn--lg" onClick={handleLeave}>
              <Icon name="logout" size={17} />
              Выйти в меню
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showHud = Boolean(game && self);
  const showLoading = !game || !self;

  return (
    <div className="game-page">
      {/* Контейнер сцены: монтируется всегда, чтобы SceneManager создался один раз */}
      <div
        ref={containerRef}
        className={`game-canvas${sceneReady ? ' is-ready' : ''}`}
        aria-label="Игровая карта энергосети"
      />
      <div className="game-vignette" aria-hidden="true" />

      {showHud ? (
        <div className="game-hud">
          <div className="game-topbar-wrap">
            <TopBar
              snapshot={game}
              self={self}
              settings={settings}
              onToggleSound={handleToggleSound}
              onOpenMenu={handleOpenMenu}
              onOpenHelp={handleOpenHelp}
            />
          </div>

          <div className="game-racebar-wrap">
            <RaceBar standings={game.standings} selfId={self.id} goal={game.goal} status={game.status} />
            {tool !== null ? (
              <ModeBanner
                tool={tool}
                wireSourceId={wireSourceId}
                onCancel={() => handleCancel(false)}
                dismissedTools={dismissedHints}
                onDismiss={handleDismissToolHint}
              />
            ) : null}
          </div>

          <div className="game-left-col">
            <TutorialCard snapshot={game} self={self} />
            <RivalFields snapshot={game} />
            <EventFeed feed={game.feed} limit={3} />
          </div>

          <div className="game-right-col">
            <RightPanel
              snapshot={game}
              self={self}
              selectedId={selectedId}
              panelTab={panelTab}
              onTabChange={setPanelTab}
              onCloseSelection={handleCloseSelection}
              onUpgrade={handleUpgrade}
              onDemolish={handleDemolish}
              onResearch={handleResearch}
              onBuyCity={handleBuyCity}
              onFocusCity={handleFocusCity}
            />
          </div>

          <div className="game-bottom-wrap">
            <BuildBar
              tool={tool}
              onSelectTool={handleSelectTool}
              self={self}
              disabled={game.status !== 'playing'}
            />
          </div>
        </div>
      ) : null}

      <HoverTooltip info={tool === null ? hoverInfo : null} />

      {showHud && intro && game.status === 'playing' ? (
        <IntroBanner key={introKey} onDone={handleIntroDone} />
      ) : null}

      {showHud ? (
        <GameMenu
          open={menuOpen}
          onClose={handleCloseMenu}
          onLeave={handleLeave}
          mode={activeMode}
          elapsed={game.elapsed}
          dismissedHintCount={dismissedHints.length}
          onResetToolHints={handleResetToolHints}
        />
      ) : null}

      {showHud && game.status === 'finished' ? (
        <GameOverOverlay
          snapshot={game}
          mode={activeMode}
          isHost={isHost}
          selfId={self.id}
          onRematch={handleRematch}
          onBackToLobby={handleBackToLobby}
          onExitToMenu={handleLeave}
        />
      ) : null}

      {showLoading ? (
        <div className="game-loading" role="status" aria-live="polite">
          <div className="game-loading__card">
            <span className="game-loading__spin" aria-hidden="true" />
            <p className="eyebrow eyebrow--plain game-loading__eyebrow">АМПЕРИЯ</p>
            <h1 className="game-loading__title">Подключение к матчу…</h1>
            <p className="game-loading__text">Готовим энергосеть и 3D-карту. Это займёт пару секунд.</p>
            <button type="button" className="btn btn--secondary" onClick={handleLeave}>
              <Icon name="logout" size={16} />
              Выйти в меню
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default GamePage;
