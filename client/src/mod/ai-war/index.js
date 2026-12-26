/**
 * AI-WAR (Эпоха 2: Война ИИ) — клиентский мод.
 * Подключается одной строкой импорта в client/src/main.jsx и оборачивает SceneManager,
 * как и «Зелёный архипелаг»: ничего в существующих файлах игры не патчит.
 */
import SceneManager from '@/three/SceneManager.js';
import { sendGameAction } from '@/lib/gameActions.js';
import { AiWarWorld } from './world.js';
import { createAiWarUi } from './ui.js';
import { MOD_ID, MOD_VERSION } from './config.js';

const createdScenes = [];
let modInstance = null;

function isAliveScene(sm) {
  return Boolean(sm && !sm._disposed && !sm._failed && !sm._contextLost && sm.world && sm.scene);
}

/** Демо-снапшот для визуальной проверки моделей (вызывается из консоли: __amperiaMods['ai-war'].preview()). */
function buildPreviewSnapshot() {
  const servers = [
    { id: 'ai1', x: 23, y: 12, stage: 1, targetStage: 1, status: 'ready', timer: 0 },
    { id: 'ai2', x: 24, y: 12, stage: 2, targetStage: 2, status: 'ready', timer: 0 },
    { id: 'ai3', x: 25, y: 12, stage: 3, targetStage: 3, status: 'ready', timer: 0 },
    { id: 'ai4', x: 26, y: 12, stage: 4, targetStage: 4, status: 'ready', timer: 0 },
  ];
  const aa = [
    { id: 'aa1', x: 23, y: 14, level: 2 },
    { id: 'aa2', x: 25, y: 14, level: 4 },
  ];
  const self = {
    id: 'preview',
    name: 'Ты',
    color: '#FFC43D',
    unlocked: true,
    servers,
    aa,
    aaSpeed: 2,
    droneLevel: 3,
    droneCooldown: 0,
    missileCooldown: 0,
    sabotage: 0,
    drones: [{ id: 'd1', x: 20, y: 10, level: 3, hp: 70, maxHp: 70, targetId: 'bot-1' }],
    missiles: [{ id: 'm1', kind: 'ballistic', x: 18, y: 9, toX: 10, toY: 8, hp: 50, maxHp: 50, targetId: 'bot-1' }],
    aiIncomePerSec: 1250,
    aiPoweredKw: 2000,
    aiDemandKw: 2000,
    cityMultiplier: 1,
  };
  const rival = {
    id: 'bot-1',
    name: 'Бот',
    color: '#4CC9F0',
    unlocked: true,
    servers: [{ id: 'ai1', x: 4, y: 12, stage: 2, targetStage: 2, status: 'ready', timer: 0 }],
    aa: [{ id: 'aa1', x: 5, y: 13, level: 1 }],
    aaSpeed: 1,
    droneLevel: 0,
    drones: [],
    missiles: [],
    aiIncomePerSec: 0,
    aiPoweredKw: 0,
    aiDemandKw: 0,
    cityMultiplier: 1,
  };
  return {
    goal: 5_000_000,
    elapsed: 600,
    status: 'playing',
    winnerId: null,
    self: { id: 'preview', cash: 500_000, era: 4 },
    feed: [{ id: 'f1', kind: 'war', text: 'Демо-режим: показаны все модели ИИ-войны' }],
    aiWar: {
      era2: true,
      goal: 5_000_000,
      self,
      rivals: { 'bot-1': rival },
      events: [
        { id: 'e1', kind: 'aa', x: 23, y: 14, x2: 20, y2: 10, color: '#ffe066' },
        { id: 'e2', kind: 'boom', x: 18, y: 9, color: '#ff9f43' },
      ],
    },
  };
}

function hookSceneManager() {
  if (typeof window === 'undefined') return;
  const P = SceneManager && SceneManager.prototype;
  if (!P || P.__aiwHooked) return;
  P.__aiwHooked = true;

  const origInitScene = P._initScene;
  if (typeof origInitScene === 'function') {
    P._initScene = function aiwInitScene() {
      const res = origInitScene.apply(this, arguments);
      try {
        createdScenes.push(this);
        if (createdScenes.length > 8) createdScenes.shift();
        if (modInstance && isAliveScene(this) && modInstance.sm !== this) modInstance._attach(this);
      } catch (err) {
        console.warn('[ai-war] init hook:', err);
      }
      return res;
    };
  }

  const origUpdateState = P.updateState;
  if (typeof origUpdateState === 'function') {
    P.updateState = function aiwUpdateState(snapshot) {
      const res = origUpdateState.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this) modInstance._onSnapshot(snapshot);
      } catch (err) {
        if (!modInstance._snapWarned) {
          modInstance._snapWarned = true;
          console.warn('[ai-war] updateState:', err);
        }
      }
      return res;
    };
  }

  const origFrame = P._frame;
  if (typeof origFrame === 'function') {
    P._frame = function aiwFrame(now) {
      const res = origFrame.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this) modInstance._tick(this, now);
      } catch (err) {
        if (!modInstance._tickWarned) {
          modInstance._tickWarned = true;
          console.warn('[ai-war] tick:', err);
        }
      }
      return res;
    };
  }

  const origSetQuality = P.setQuality;
  if (typeof origSetQuality === 'function') {
    P.setQuality = function aiwSetQuality(q) {
      const res = origSetQuality.apply(this, arguments);
      try {
        if (modInstance && modInstance.sm === this && modInstance.world) modInstance.world.setQuality(q);
      } catch {
        /* ignore */
      }
      return res;
    };
  }

  const origDispose = P.dispose;
  if (typeof origDispose === 'function') {
    P.dispose = function aiwDispose() {
      try {
        if (modInstance && modInstance.sm === this) modInstance._detach();
      } catch {
        /* ignore */
      }
      return origDispose.apply(this, arguments);
    };
  }
}
hookSceneManager();

class AiWarMod {
  constructor() {
    this.sm = null;
    this.world = null;
    this.ui = null;
    this.snapshot = null;
    this._lastNow = 0;
    this._pollTimer = 0;
    this._disposed = false;
    this._snapWarned = false;
    this._tickWarned = false;
    this._previewHold = false;
    this._pollTimer = window.setInterval(() => this._pollScene(), 250);
    this._pollScene();
    this._exposeDebug();
  }

  _pollScene() {
    if (this._disposed || this.sm) return;
    for (let i = createdScenes.length - 1; i >= 0; i -= 1) {
      const sm = createdScenes[i];
      if (isAliveScene(sm)) {
        this._attach(sm);
        return;
      }
    }
    try {
      const sm = window.__amperia?.scene;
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
    this._lastNow = 0;
    this._snapWarned = false;
    this._tickWarned = false;
    try {
      this.world = new AiWarWorld({
        world: sm.world,
        quality: sm.quality || 'high',
        onResolve: (action) => this._sendResolve(action),
      });
    } catch (err) {
      console.warn('[ai-war] world init:', err);
      this.world = null;
    }
    try {
      this.ui = createAiWarUi({
        onAction: async (action) => {
          const res = await sendGameAction(action);
          if (res && res.ok) {
            // Следующий снапшот придёт от движка; для мгновенной реакции обновим UI.
            this._refreshUi();
          }
          return res;
        },
      });
      document.body.append(this.ui.root, this.ui.era2);
      this.ui.root.style.display = 'none';
    } catch (err) {
      console.warn('[ai-war] ui init:', err);
      this.ui = null;
    }
    if (this.snapshot) this._onSnapshot(this.snapshot);
  }

  _sendResolve(action) {
    // Короткий итог клиентского расчёта (сбит/попал) уходит на сервер.
    if (!action || this._resolving) return;
    this._resolving = true;
    Promise.resolve()
      .then(() => sendGameAction(action))
      .catch(() => {})
      .finally(() => {
        this._resolving = false;
      });
  }

  _detach() {
    try {
      this.world?.dispose();
    } catch {
      /* ignore */
    }
    try {
      this.ui?.dispose();
    } catch {
      /* ignore */
    }
    this.world = null;
    this.ui = null;
    this.sm = null;
    this.snapshot = null;
  }

  _onSnapshot(snapshot, force = false) {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (this._previewHold && !force) return;
    this.snapshot = snapshot;
    if (this.world) this.world.sync(snapshot.aiWar || null);
    this._refreshUi();
  }

  _refreshUi() {
    if (!this.ui) return;
    const snap = this.snapshot;
    if (!snap) return;
    this.ui.root.style.display = '';
    this.ui.update(snap);
  }

  _tick(sm, now) {
    if (!this.world) return;
    const t = Number(now) || 0;
    let dt = this._lastNow ? (t - this._lastNow) / 1000 : 0.016;
    this._lastNow = t;
    if (!Number.isFinite(dt) || dt < 0) dt = 0.016;
    dt = Math.min(0.1, dt);
    this.world.update(dt, sm._time || t / 1000);
  }

  _exposeDebug() {
    try {
      window.__amperiaMods = window.__amperiaMods || {};
      window.__amperiaMods[MOD_ID] = {
        version: MOD_VERSION,
        get scene() {
          return modInstance?.sm || null;
        },
        get snapshot() {
          return modInstance?.snapshot || null;
        },
        get world() {
          return modInstance?.world || null;
        },
        get ui() {
          return modInstance?.ui || null;
        },
        preview() {
          if (!modInstance) return null;
          modInstance._previewHold = true;
          const fake = buildPreviewSnapshot();
          modInstance._onSnapshot(fake, true);
          return fake;
        },
        releasePreview() {
          if (modInstance) modInstance._previewHold = false;
        },
      };
    } catch {
      /* ignore */
    }
  }
}

modInstance = new AiWarMod();

export { modInstance };
export default modInstance;
