/**
 * GREEN ARCHIPELAGO — точка входа мода (подключается одной строкой в main.jsx).
 *
 * Мод полностью клиентский и не требует изменений сервера, движка или протокола.
 * Как он находит сцену без правок файлов игры:
 *   • main.jsx импортирует этот модуль ПЕРВЫМ, поэтому мы успеваем импортировать
 *     тот же самый модуль SceneManager (тот же инстанс в бандле Vite) и обернуть
 *     несколько методов его прототипа (_initScene, updateState, _frame, setQuality,
 *     dispose) ДО того, как GamePage создаст экземпляр;
 *   • когда экземпляр создаётся, мы получаем его в _initScene и дальше работаем
 *     с ним как с обычным объектом (terrain, world, cam, quality, _time).
 * Дополнительно поддерживается отладочный window.__amperia.scene (есть при ?e2e=1).
 *
 * Что делает мод:
 *   • перекрашивает траву и окружение основного острова (модуль environment),
 *     не заменяя и не ломая оригинальный terrain.js;
 *   • достраивает вокруг основного острова 3D-участки соседей по данным
 *     snapshot.empires (модуль slots), с водой, зданиями, ЛЭП и городами;
 *   • расширяет камеру на весь архипелаг и добавляет док «Поля соседей»
 *     (модули camera и ui).
 */
import SceneManager from '@/three/SceneManager.js';
import { NeighborPlots, safeColor } from './slots.js';
import { CameraAssistant } from './camera.js';
import { createNeighborDock } from './ui.js';
import {
  greenifyTerrain,
  tuneMainScene,
  restoreMainScene,
  updateMainLife,
  tuneTerrainLook,
} from './environment.js';
import { createGreenTopTexture } from './greenGround.js';
import { EraWave } from './eraWave.js';
import { NEIGHBOR_SLOTS, STORAGE_AUTOFIT, MOD_ID, MOD_VERSION } from './config.js';

const SLOT_LABELS = Object.fromEntries(NEIGHBOR_SLOTS.map((s) => [s.key, s.label]));

/** Экземпляры SceneManager, созданные после установки хуков прототипа. */
const createdScenes = [];
let modInstance = null;

function readAutofit() {
  try {
    const raw = window.localStorage.getItem(STORAGE_AUTOFIT);
    return raw !== '0';
  } catch {
    return true;
  }
}

function isTypingTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

function isAliveScene(sm) {
  return Boolean(sm && !sm._disposed && !sm._failed && !sm._contextLost && sm.world && sm.scene);
}

/**
 * Оборачивает методы прототипа SceneManager. Вызывается один раз при загрузке модуля,
 * то есть до первого `new SceneManager(...)` в GamePage. Файлы игры не меняются —
 * патчится только класс в памяти браузера.
 */
function hookSceneManager() {
  if (typeof window === 'undefined') return;
  const P = SceneManager && SceneManager.prototype;
  if (!P || P.__gaHooked) return;
  P.__gaHooked = true;

  const origInitScene = P._initScene;
  if (typeof origInitScene === 'function') {
    P._initScene = function gaInitScene() {
      const res = origInitScene.apply(this, arguments);
      try {
        createdScenes.push(this);
        if (createdScenes.length > 8) createdScenes.shift();
        // Привязываемся сразу, не дожидаясь опроса — так камера успевает вписаться до первых кадров.
        if (modInstance && isAliveScene(this) && modInstance.sm !== this) modInstance._attach(this);
      } catch (err) {
        console.warn('[green-archipelago] init hook:', err);
      }
      return res;
    };
  }

  const origUpdateState = P.updateState;
  if (typeof origUpdateState === 'function') {
    P.updateState = function gaUpdateState(snapshot) {
      const res = origUpdateState.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this) modInstance._onSnapshot(this, snapshot);
      } catch (err) {
        console.warn('[green-archipelago] updateState:', err);
      }
      return res;
    };
  }

  const origFrame = P._frame;
  if (typeof origFrame === 'function') {
    P._frame = function gaFrame(now) {
      const res = origFrame.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this) modInstance._tick(this, now);
      } catch (err) {
        if (!modInstance._tickWarned) {
          modInstance._tickWarned = true;
          console.warn('[green-archipelago] tick:', err);
        }
      }
      return res;
    };
  }

  const origSetQuality = P.setQuality;
  if (typeof origSetQuality === 'function') {
    P.setQuality = function gaSetQuality(q) {
      const res = origSetQuality.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this && modInstance.plots) {
          modInstance.plots.setQuality(q === 'low' ? 'low' : 'high');
        }
      } catch {
        /* ignore */
      }
      return res;
    };
  }

  const origDispose = P.dispose;
  if (typeof origDispose === 'function') {
    P.dispose = function gaDispose() {
      try {
        // Сначала полностью откатываем мод (док, камеру, участки, текстуры), потом даём
        // оригиналу освободить ресурсы сцены — так не остаётся мусора между матчами.
        if (modInstance && modInstance.sm === this) modInstance._detach();
      } catch {
        /* ignore */
      }
      return origDispose.apply(this, arguments);
    };
  }
}
hookSceneManager();

class GreenArchipelagoMod {
  constructor() {
    this.sm = null; // привязанный SceneManager
    this.plots = null;
    this.camera = null;
    this.dock = null;
    this._mainLook = null;

    this.rivals = []; // [{id,name,company,color,slotKey,slotLabel,...}]
    this.cardOrder = [];
    this.activeTarget = 'all';
    this._lastSlotSig = '';
    this._lastNow = 0;
    this._pollTimer = 0;
    this._autofit = readAutofit();
    this._disposed = false;
    this._tickWarned = false;
    this._listeners = [];

    tuneTerrainLook();
    this._bindGlobalKeys();
    this._pollTimer = window.setInterval(() => this._pollScene(), 250);
    this._pollScene();
    this._exposeDebug();
  }

  /* ───────────────────────────── Поиск сцены ───────────────────────────── */

  _pollScene() {
    if (this._disposed || this.sm) return;
    // 1. Сцены, перехваченные хуком прототипа SceneManager.
    for (let i = createdScenes.length - 1; i >= 0; i--) {
      const sm = createdScenes[i];
      if (isAliveScene(sm)) {
        this._attach(sm);
        return;
      }
    }
    // 2. Отладочный хук игры (window.__amperia есть при ?e2e=1) — на случай другой сборки.
    try {
      const dbg = window.__amperia;
      const sm = dbg && dbg.scene;
      if (isAliveScene(sm)) this._attach(sm);
    } catch {
      /* ignore */
    }
  }

  _attach(sm) {
    if (this._disposed || !isAliveScene(sm)) return;
    if (this.sm === sm) return;
    if (this.sm) this._detach();

    this.sm = sm;
    this.activeTarget = 'all';
    this._lastSlotSig = '';
    this._lastNow = 0;
    this._tickWarned = false;
    this._era = 0;
    this._eraReady = false;
    this.wave = new EraWave();

    // 1. Зелёное окружение основного острова.
    try {
      const terrain = sm.terrain;
      if (terrain && terrain.group) {
        greenifyTerrain(terrain, { seed: 7, tilePx: 100, variant: 'main', makeTexture: createGreenTopTexture });
      }
      this._mainLook = tuneMainScene(sm);
    } catch (err) {
      console.warn('[green-archipelago] не удалось перекрасить основной остров:', err);
    }

    // 2. Участки соседей (добавляются в this.sm.world).
    try {
      this.plots = new NeighborPlots({ world: sm.world, quality: sm.quality || 'high' });
    } catch (err) {
      console.warn('[green-archipelago] не удалось создать участки соседей:', err);
      this.plots = null;
    }

    // 3. Камера.
    try {
      this.camera = new CameraAssistant({
        getCam: () => this.sm && this.sm.cam,
        getSlotKeys: () => this.rivals.map((r) => r.slotKey).filter(Boolean),
      });
      this.camera.ensureInstalled();
    } catch (err) {
      console.warn('[green-archipelago] камера:', err);
      this.camera = null;
    }

    // 4. HUD-док «Поля соседей».
    try {
      this.dock = createNeighborDock({ onSelect: (target) => this.select(target) });
    } catch (err) {
      console.warn('[green-archipelago] док:', err);
      this.dock = null;
    }

    // 5. Если снапшот уже успел прийти до привязки — синхронизируемся сразу.
    try {
      const st = window.__amperia && window.__amperia.store && window.__amperia.store.getState
        ? window.__amperia.store.getState()
        : null;
      const snap = st && st.game ? st.game : sm._lastSnapshot || null;
      if (snap) this._onSnapshot(sm, snap);
    } catch {
      /* ignore */
    }
  }

  /** Откат всех изменений мода (вызывается из прототипа dispose до оригинального dispose). */
  _detach() {
    const sm = this.sm;
    if (!sm && !this.plots && !this.dock) return;
    this.sm = null;

    if (sm && this._mainLook) {
      try {
        restoreMainScene(sm, this._mainLook);
      } catch {
        /* ignore */
      }
    }
    this._mainLook = null;

    if (this.camera) {
      try {
        this.camera.uninstall();
      } catch {
        /* ignore */
      }
      this.camera = null;
    }
    if (this.plots) {
      try {
        this.plots.dispose();
      } catch {
        /* ignore */
      }
      this.plots = null;
    }
    if (this.dock) {
      try {
        this.dock.destroy();
      } catch {
        /* ignore */
      }
      this.dock = null;
    }
    try {
      document.body.classList.remove('ga-active');
    } catch {
      /* ignore */
    }
    this.rivals = [];
    this.cardOrder = [];
    this.activeTarget = 'all';
    this._lastSlotSig = '';
    this._lastNow = 0;
    this._eraReady = false;
    try {
      this.wave?.dispose();
    } catch {
      /* ignore */
    }
  }

  /* ───────────────────────────── Кадр ───────────────────────────── */

  _tick(sm, now) {
    if (!this.plots) return;
    const rawDt = this._lastNow ? (now - this._lastNow) / 1000 : 1 / 60;
    this._lastNow = now;
    const dt = Math.min(0.05, Math.max(0, Number.isFinite(rawDt) ? rawDt : 1 / 60));
    const time = sm._time || 0;
    this.plots.tick(time, dt);
    if (this.wave) this.wave.update(dt);
    if (this._mainLook) {
      updateMainLife(this._mainLook.life, time, dt, this._era || 0, sm && sm.renderer, this._mainLook.eraEnv);
    }
  }

  /* ───────────────────────────── Снапшоты ───────────────────────────── */

  _onSnapshot(sm, snapshot) {
    if (!this.plots || this.sm !== sm) return;
    sm._lastSnapshot = snapshot || null;
    const res = this.plots.sync(snapshot || null);
    this.rivals = res.rivals || [];
    this.cardOrder = res.cardOrder || [];
    const nextEra = snapshot && snapshot.self ? Math.max(0, Math.min(4, Math.round(Number(snapshot.self.era) || 0))) : 0;
    const prevEra = this._era;
    const hadEra = this._eraReady;
    this._era = nextEra;
    this._eraReady = true;
    if (this.plots && typeof this.plots.setEra === 'function') this.plots.setEra(nextEra);
    if (hadEra && nextEra > prevEra && sm && sm.terrain && sm.world) {
      // Переход в новую эпоху: 3D-волна по карте + смена пола на металл.
      this.wave.play({ world: sm.world, terrain: sm.terrain, fromEra: prevEra, toEra: nextEra, duration: 1.8 });
    } else if (hadEra && nextEra !== prevEra && sm && sm.terrain) {
      this.wave.play({ world: sm.world, terrain: sm.terrain, fromEra: prevEra, toEra: nextEra, duration: 1.2 });
    }

    const slotKeys = this.rivals.map((r) => r.slotKey).filter(Boolean);

    if (this.activeTarget !== 'all' && !this.rivals.some((r) => r.id === this.activeTarget)) {
      this.activeTarget = 'all';
    }

    if (!slotKeys.length) {
      if (this.dock) this.dock.setVisible(false);
      document.body.classList.remove('ga-active');
      this._lastSlotSig = '';
      this._refreshDock();
      return;
    }

    if (this.dock) this.dock.setVisible(true);
    document.body.classList.add('ga-active');

    const sig = slotKeys.join(',');
    if (sig !== this._lastSlotSig) {
      const first = !this._lastSlotSig;
      this._lastSlotSig = sig;
      if (this._autofit && this.camera) {
        // По умолчанию камера остаётся на НАШЕМ поле; весь архипелаг — по кнопке
        // «Обзор», клику по чипу соседа или клавише V.
        this.activeTarget = 'main';
        try {
          this.camera.fit(['main']);
        } catch (err) {
          console.warn('[green-archipelago] autofit:', err);
        }
      } else if (first) {
        this._refreshDock();
      }
    }
    this._refreshDock();
  }

  _refreshDock() {
    if (!this.dock) return;
    this.dock.update({
      rivals: this.rivals.map((r) => ({
        id: r.id,
        name: r.name,
        company: r.company,
        color: safeColor(r.color),
        slotKey: r.slotKey,
        slotLabel: SLOT_LABELS[r.slotKey] || '',
      })),
      cardOrder: this.cardOrder,
      activeTarget: this.activeTarget,
    });
  }

  /* ───────────────────────────── Выбор цели ───────────────────────────── */

  select(target) {
    if (!this.sm || !this.camera) return;
    const slotKeys = this.rivals.map((r) => r.slotKey).filter(Boolean);
    if (!slotKeys.length) return;

    let next = target;
    if (next !== 'all' && next !== 'main' && !this.rivals.some((r) => r.id === next)) next = 'all';
    if (next === this.activeTarget) {
      if (next === 'main' || next === 'all') return;
      next = 'all';
    }

    this.activeTarget = next;
    try {
      if (next === 'main') {
        this.camera.fit(['main']);
      } else if (next === 'all') {
        this.camera.fit(['main', ...slotKeys]);
      } else {
        const rival = this.rivals.find((r) => r.id === next);
        this.camera.fit([rival.slotKey]);
      }
    } catch (err) {
      console.warn('[green-archipelago] fit:', err);
    }
    this._refreshDock();
  }

  cycle() {
    const ids = ['main', 'all', ...this.rivals.map((r) => r.id)];
    if (ids.length <= 1 || !this.camera) return;
    const idx = Math.max(0, ids.indexOf(this.activeTarget));
    const next = ids[(idx + 1) % ids.length];
    this.activeTarget = next;
    const slotKeys = this.rivals.map((r) => r.slotKey).filter(Boolean);
    try {
      if (next === 'main') this.camera.fit(['main']);
      else if (next === 'all') this.camera.fit(['main', ...slotKeys]);
      else {
        const rival = this.rivals.find((r) => r.id === next);
        if (rival) this.camera.fit([rival.slotKey]);
      }
    } catch {
      /* ignore */
    }
    this._refreshDock();
  }

  _bindGlobalKeys() {
    this._keyHandler = (event) => {
      if (this._disposed || !this.sm || !this.rivals.length) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('.modal-backdrop')) return;
      const code = event.code;
      if (code === 'KeyV' || code === 'Tab') {
        event.preventDefault();
        this.cycle();
      } else if (code === 'Digit0' || code === 'Numpad0') {
        if (this.activeTarget !== 'main') {
          event.preventDefault();
          this.select('main');
        }
      }
    };
    window.addEventListener('keydown', this._keyHandler);
    this._listeners.push(() => window.removeEventListener('keydown', this._keyHandler));
  }

  /* ───────────────────────────── Отладка ───────────────────────────── */

  _exposeDebug() {
    try {
      const api = window.__amperiaMods || (window.__amperiaMods = {});
      api[MOD_ID] = {
        version: MOD_VERSION,
        get attached() {
          return Boolean(this._mod && this._mod.sm);
        },
        get scene() {
          return this._mod ? this._mod.sm : null;
        },
        get state() {
          return this._mod ? this._mod.debugState() : null;
        },
        select: (t) => this.select(t),
        fitAll: () => {
          const keys = this.rivals.map((r) => r.slotKey).filter(Boolean);
          if (keys.length && this.camera) this.camera.fit(['main', ...keys]);
        },
        _mod: this,
      };
    } catch {
      /* ignore */
    }
  }

  debugState() {
    return {
      attached: Boolean(this.sm),
      activeTarget: this.activeTarget,
      autofit: this._autofit,
      rivals: this.rivals.map((r) => ({ id: r.id, name: r.name, color: r.color, slotKey: r.slotKey })),
      slots: this.plots
        ? Array.from(this.plots.slots.values()).map((s) => ({
            key: s.key,
            rivalId: s.rivalId,
            buildings: s.buildings.size,
            cities: s.cities.size,
            wires: s.wireLayer && s.wireLayer._wires ? s.wireLayer._wires.size : 0,
          }))
        : [],
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    if (this._pollTimer) window.clearInterval(this._pollTimer);
    this._pollTimer = 0;
    for (const off of this._listeners.splice(0)) {
      try {
        off();
      } catch {
        /* ignore */
      }
    }
    this._detach();
    try {
      if (window.__amperiaMods && window.__amperiaMods[MOD_ID]) delete window.__amperiaMods[MOD_ID];
    } catch {
      /* ignore */
    }
  }
}

function boot() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (window.__amperiaMods && window.__amperiaMods[MOD_ID] && window.__amperiaMods[MOD_ID]._mod) {
    // повторный импорт (HMR) — пересоздаём
    try {
      window.__amperiaMods[MOD_ID]._mod.dispose();
    } catch {
      /* ignore */
    }
  }
  modInstance = new GreenArchipelagoMod();
  return modInstance;
}

const modInstanceFinal = boot();

export { modInstanceFinal as modInstance };
export default modInstanceFinal;
