/**
 * SceneManager — владелец 3D-сцены «АМПЕРИИ» (раздел E docs/THREE.md).
 *
 * Отвечает за:
 *  - WebGL-рендерер, сцену, туман, свет/окружение (через createTerrain), rAF-цикл;
 *  - синхронизацию зданий, городов, кабелей, подписей и прогресс-баров со снапшотом;
 *  - режимы взаимодействия (стройка / кабель / снос / выбор), ghost-модель и подсветки;
 *  - рейкастинг узлов/кабелей и клеток, клики, tooltip (onHover), onInvalid, onCancel;
 *  - плавный перелёт камеры focusNode/focusTile/resetCamera, resize, quality, dispose.
 *
 * Сцена ничего не знает о React: наружу торчат только колбэки из конструктора.
 * Все слушатели и rAF снимаются в dispose(); глобальных синглтонов нет.
 */
import * as THREE from 'three';
import {
  CITIES,
  CITY_BY_ID,
  BUILDINGS,
  MAX_LEVEL,
  getBuildingDef,
  getCityCapacity,
  getCityMaxLevel,
  getEra,
  getGeneratorBaseOutput,
  getWireCapacity,
  isCityNodeId,
  cityIdFromNodeId,
} from '@shared/config.js';
import { isTerrainBuildable, getWirePathTiles } from '@shared/map.js';
import { getNode } from '@shared/engine.js';
import { tileToWorld, groundPointToTile, BOARD_W, BOARD_D, WIRE_POLE_HEIGHT } from './layout.js';
import { SCENE_COLORS, disposeObject } from './materials.js';
import { createTerrain } from './terrain.js';
import { createBuildingMesh, createCityMesh, MODEL_INFO } from './models.js';
import { WireLayer } from './wires.js';
import {
  createCityLabel,
  updateCityLabel,
  createProgressLabel,
  updateProgressLabel,
  disposeLabel,
} from './labels.js';
import { CameraController } from './CameraController.js';

/* ────────────────────────────── Константы и утилиты ────────────────────────────── */

const NBSP = '\u00A0';
const POP_DURATION = 0.25;
const ACTIVE_COMPONENT_KW = 0.05;

const COL = {
  amber: 0xffc43d,
  green: 0x63d68b,
  red: 0xff6b5e,
  cyan: 0x57d3e0,
  white: 0xf4f0e6,
};
const HEX = {
  amber: '#FFC43D',
  cyan: '#57D3E0',
  green: '#63D68B',
  red: '#FF6B5E',
};
const GHOST_OK = '#63D68B';
const GHOST_BAD = '#FF6B5E';

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const CITY_TONES = {
  novgorod: 'amber',
  svetlogorsk: 'cyan',
  mednogorsk: 'amber',
  atomgrad: 'green',
};

const BUILDING_TOOLS = new Set(Object.keys(BUILDINGS));
const EMPTY_PLAYER = Object.freeze({
  era: 0,
  buildings: {},
  wires: {},
  cities: {},
  power: { components: [] },
});

const NOOP = () => {};

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function numberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isBuildingTool(tool) {
  return typeof tool === 'string' && BUILDING_TOOLS.has(tool);
}

function progressOf(timer, timerTotal) {
  const total = Number(timerTotal);
  if (!(total > 0)) return 0;
  return clamp01(1 - (Number(timer) || 0) / total);
}

function roman(level) {
  const n = Math.round(Number(level) || 0);
  return ROMAN[n] || String(n);
}

function fmtInt(value) {
  const n = Math.round(Number.isFinite(Number(value)) ? Number(value) : 0);
  const sign = n < 0 ? '\u2212' : '';
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

function fmtMoney(value) {
  return `$${fmtInt(value)}`;
}

function fmtTariff(tariff) {
  const v = Number.isFinite(Number(tariff)) ? Number(tariff) : 0;
  return `$${v.toFixed(2).replace('.', ',')}`;
}

function fmtKw(value) {
  const n = Math.round((Number.isFinite(Number(value)) ? Number(value) : 0) * 10) / 10;
  const text = Number.isInteger(n) ? fmtInt(n) : fmtInt(Math.trunc(n)) + ',' + Math.round((Math.abs(n) - Math.floor(Math.abs(n))) * 10);
  return `${text}${NBSP}кВт`;
}

function fmtTime(seconds) {
  const total = Math.max(0, Math.ceil(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Пружинистое замедление для pop-анимации (0 → 1 с лёгким перелётом). */
function easeOutBack(x, s = 1.7) {
  const t = clamp01(x);
  const u = t - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
}

/* ────────────────────────────── Процедурные текстуры/геометрия подсветок ────────────────────────────── */

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** Белая полупрозрачная плитка-рамка; тонируется цветом материала. */
function createTileMarkerTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  const pad = 12;
  const len = size - pad * 2;
  roundRectPath(ctx, pad, pad, len, len, 44);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fill();
  ctx.lineWidth = 11;
  ctx.strokeStyle = 'rgba(255,255,255,0.96)';
  ctx.stroke();
  roundRectPath(ctx, pad + 21, pad + 21, len - 42, len - 42, 26);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.34)';
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createRingMesh(inner, outer, color, opacity) {
  const geo = new THREE.RingGeometry(inner, outer, 64);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.raycast = NOOP;
  return mesh;
}

function collectGhostMaterials(group) {
  const list = [];
  const seen = new Set();
  const fromModel = group.userData && group.userData.ghostMaterials;
  if (Array.isArray(fromModel)) {
    for (const mat of fromModel) {
      if (mat && !seen.has(mat)) {
        seen.add(mat);
        list.push(mat);
      }
    }
  }
  group.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (mat && !seen.has(mat)) {
        seen.add(mat);
        list.push(mat);
      }
    }
  });
  return list;
}

/* ────────────────────────────── SceneManager ────────────────────────────── */

export class SceneManager {
  /**
   * @param {HTMLElement} container — DOM-элемент, в который монтируется canvas
   * @param {{
   *   onTileClick?: (x:number, y:number) => void,
   *   onNodeClick?: (nodeId:string) => void,
   *   onWireClick?: (wireId:string) => void,
   *   onGroundClick?: () => void,
   *   onHover?: (info: null | {title:string, subtitle:string, detail:string, tone:string, clientX:number, clientY:number}) => void,
   *   onInvalid?: (text:string) => void,
   *   onCancel?: () => void,
   *   onReady?: () => void,
   *   onError?: (message:string) => void,
   * }} [callbacks]
   */
  constructor(container, callbacks = {}) {
    this.container = container || null;
    this.callbacks = callbacks || {};

    this._disposed = false;
    this._failed = false;
    this._ready = false;
    this._contextLost = false;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.cam = null;
    this.terrain = null;
    this.wires = null;

    this.world = null;
    this.buildingsGroup = null;
    this.citiesGroup = null;
    this.wireGroup = null;
    this.labelsGroup = null;
    this.fxGroup = null;
    this.ghostGroup = null;

    /** @type {Map<string, object>} id здания → запись визуала */
    this.buildings = new Map();
    /** @type {Map<string, object>} cityId → запись визуала */
    this.cities = new Map();
    /** @type {Map<string, {sprite: THREE.Sprite}>} ключ (id здания или exit:<city>) → прогресс-спрайт */
    this.progressLabels = new Map();
    /** @type {Map<string, string>} "x,y" → id здания (для проверки занятости клетки) */
    this.occupied = new Map();

    this.snapshot = null;
    this.self = null;
    this.player = EMPTY_PLAYER;
    this.delivering = new Set();

    this.interaction = { tool: null, selectedId: null, wireSourceId: null };
    this.quality = 'high';

    // Состояние указателя для hover/tooltip.
    this.pointer = { inside: false, x: 0, y: 0, ndcX: 0, ndcY: 0 };
    this._hoverDirty = false;
    this._dragging = false;
    this._lastHoverEmit = null;
    this._cursor = '';
    this._previewKey = null;
    this._hoverRingOpacity = 0.85;
    this._tileOpacity = 0.9;

    // Ghost-модель строящегося инструмента.
    this.ghost = null;
    this._ghostValid = null;

    // Демонтажная подсветка кабеля.
    this._demolishWire = null;
    this._demolishWireMat = null;
    this._demolishOverlayId = null;

    // Таймеры/служебное.
    this._time = 0;
    this._lastFrame = 0;
    this._raf = 0;
    this._boundResize = null;
    this._resizeObserver = null;
    this._width = 0;
    this._height = 0;
    this._terrainBroken = false;
    this._wiresBroken = false;
    this._warned = new Set();

    // Служебные объекты рейкастинга (без аллокаций на кадр).
    this.raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._groundTmp = new THREE.Vector3();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();

    if (!this.container || typeof this.container.appendChild !== 'function') {
      this._fail('WebGL недоступен: не найден контейнер сцены.');
      return;
    }

    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
        stencil: false,
      });
      if (!renderer || !renderer.getContext()) throw new Error('WebGL context is not available');
    } catch (err) {
      this._fail('WebGL недоступен: включите аппаратное ускорение или обновите браузер.');
      return;
    }
    this.renderer = renderer;

    try {
      this._initScene(renderer);
    } catch (err) {
      console.error('[SceneManager] Не удалось инициализировать сцену:', err);
      this._fail('Не удалось инициализировать 3D-сцену.');
      this.dispose();
      return;
    }

    this._lastFrame = performance.now();
    this._frame = this._frame.bind(this);
    this._raf = requestAnimationFrame(this._frame);
  }

  /* ────────────────────────────── Инициализация ────────────────────────────── */

  _initScene(renderer) {
    renderer.setClearColor(SCENE_COLORS.clear, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    // В three r188 PCFSoftShadowMap помечен deprecated (r186+) и сам переключается на PCFShadowMap,
    // поэтому сразу берём PCFShadowMap — без предупреждения в консоли и без лишней пересборки шейдеров.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.outline = 'none';
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    canvas.style.webkitUserSelect = 'none';
    canvas.style.cursor = 'default';
    canvas.setAttribute('aria-label', '3D-карта энергосети');
    if (this.container && this.container.firstChild) this.container.insertBefore(canvas, this.container.firstChild);
    else this.container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SCENE_COLORS.clear);
    this.scene.fog = new THREE.FogExp2(SCENE_COLORS.fog, 0.0125);

    // Окружение (свет, остров, река, декор). Ошибка окружения не должна ронять сцену.
    try {
      this.terrain = createTerrain(this.scene, { quality: this.quality });
    } catch (err) {
      this._warnOnce('terrainInit', err);
      this.terrain = null;
    }

    this.world = new THREE.Group();
    this.world.name = 'world';
    this.scene.add(this.world);

    this.buildingsGroup = new THREE.Group();
    this.buildingsGroup.name = 'buildings';
    this.world.add(this.buildingsGroup);

    this.citiesGroup = new THREE.Group();
    this.citiesGroup.name = 'cities';
    this.world.add(this.citiesGroup);

    this.wireGroup = new THREE.Group();
    this.wireGroup.name = 'wire-layer';
    this.world.add(this.wireGroup);

    this.labelsGroup = new THREE.Group();
    this.labelsGroup.name = 'labels';
    this.world.add(this.labelsGroup);

    try {
      this.wires = new WireLayer(this.wireGroup);
    } catch (err) {
      this._warnOnce('wiresInit', err);
      this.wires = null;
    }

    this._initFx();

    // Камера и ввод.
    this.cam = new CameraController(canvas, {
      onHoverMove: (info) => this._onHoverMove(info),
      onPointerLeave: () => this._onPointerLeave(),
      onClick: (info) => this._onClick(info),
      onRightClick: () => this._onRightClick(),
      onDragStateChange: (dragging) => this._onDragStateChange(dragging),
    });
    this.camera = this.cam.camera;

    // Ресайз.
    this._boundResize = () => this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', this._boundResize);
    window.addEventListener('orientationchange', this._boundResize);

    // Потеря WebGL-контекста.
    this._onContextLost = (event) => {
      if (event && event.preventDefault) event.preventDefault();
      this._contextLost = true;
      this._emit('onError', 'WebGL-контекст потерян. Обновите страницу.');
    };
    this._onContextRestored = () => {
      this._contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);

    this.resize();

    // Стартовая картинка: все города закрыты, пока не пришёл первый снапшот.
    this.updateState(null);
  }

  _initFx() {
    this.fxGroup = new THREE.Group();
    this.fxGroup.name = 'fx';
    this.world.add(this.fxGroup);

    // Плитка-подсветка клетки.
    this._tileTex = createTileMarkerTexture();
    this._tileMat = new THREE.MeshBasicMaterial({
      color: COL.white,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    if (this._tileTex) this._tileMat.map = this._tileTex;
    this.tileMarker = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.98), this._tileMat);
    this.tileMarker.rotation.x = -Math.PI / 2;
    this.tileMarker.position.y = 0.06;
    this.tileMarker.visible = false;
    this.tileMarker.renderOrder = 4;
    this.tileMarker.raycast = NOOP;
    this.fxGroup.add(this.tileMarker);

    // Кольцо выбранного узла (пульсирует).
    this.selectRing = new THREE.Group();
    this._selectRingMain = createRingMesh(0.45, 0.53, COL.amber, 0.9);
    this._selectRingOuter = createRingMesh(0.58, 0.607, COL.amber, 0.4);
    this._selectRingMain.renderOrder = 6;
    this._selectRingOuter.renderOrder = 6;
    this.selectRing.add(this._selectRingMain, this._selectRingOuter);
    this.selectRing.visible = false;
    this.fxGroup.add(this.selectRing);

    // Кольцо hover-узла.
    this.hoverRing = createRingMesh(0.41, 0.475, COL.cyan, 0.85);
    this.hoverRing.position.y = 0.075;
    this.hoverRing.visible = false;
    this.hoverRing.renderOrder = 7;
    this.fxGroup.add(this.hoverRing);

    // Кольцо источника кабеля.
    this.sourceRing = createRingMesh(0.45, 0.53, COL.amber, 0.9);
    this.sourceRing.visible = false;
    this.sourceRing.renderOrder = 7;
    this.fxGroup.add(this.sourceRing);

    // Красная трубка вдоль кабеля в режиме сноса.
    this._demolishWireMat = new THREE.MeshBasicMaterial({
      color: COL.red,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    // Контейнер ghost-модели.
    this.ghostGroup = new THREE.Group();
    this.ghostGroup.name = 'ghost';
    this.fxGroup.add(this.ghostGroup);
  }

  /* ────────────────────────────── Публичный API ────────────────────────────── */

  /**
   * Синхронизировать сцену со снапшотом (snapshot.self). Вызывается 5–10 раз/с,
   * поэтому существующие модели не пересоздаются без необходимости.
   * @param {object|null} snapshot
   */
  updateState(snapshot) {
    if (this._disposed || this._failed) return;
    this.snapshot = snapshot || null;
    const self = snapshot && snapshot.self && typeof snapshot.self === 'object' ? snapshot.self : null;
    this.self = self;
    const player = self || EMPTY_PLAYER;
    this.player = player;

    // Множество узлов, чьи компоненты реально передают энергию (deliveredKw > 0.05).
    const delivering = new Set();
    const components = player.power && Array.isArray(player.power.components) ? player.power.components : null;
    if (components) {
      for (const comp of components) {
        if (!comp) continue;
        if (Number(comp.deliveredKw) > ACTIVE_COMPONENT_KW && Array.isArray(comp.nodeIds)) {
          for (const nodeId of comp.nodeIds) delivering.add(nodeId);
        }
      }
    }
    this.delivering = delivering;

    this._syncBuildings(player, delivering);
    this._syncCities(player, delivering);

    if (this.wires) {
      try {
        this.wires.sync(player, { selectedId: this.interaction.selectedId || null });
      } catch (err) {
        this._warnOnce('wiresSync', err);
      }
    }
    // После sync переприменяем превью кабеля (WireLayer мог пересоздать состояние).
    this._previewKey = null;

    this._syncProgressLabels(player);
    this._syncSelection();
    this._hoverDirty = true;
  }

  /**
   * Режим взаимодействия и выделение.
   * @param {{tool?: string|null, selectedId?: string|null, wireSourceId?: string|null}} next
   */
  setInteraction(next) {
    if (this._disposed || this._failed) return;
    const n = next || {};
    const tool = n.tool == null ? null : n.tool;
    const selectedId = n.selectedId == null ? null : n.selectedId;
    const wireSourceId = n.wireSourceId == null ? null : n.wireSourceId;

    const cur = this.interaction;
    if (cur.tool === tool && cur.selectedId === selectedId && cur.wireSourceId === wireSourceId) return;

    const toolChanged = cur.tool !== tool;
    const selChanged = cur.selectedId !== selectedId;
    this.interaction = { tool, selectedId, wireSourceId };

    if (toolChanged || (isBuildingTool(tool) && !this.ghost)) {
      if (isBuildingTool(tool)) this._ensureGhost(tool);
      else this._disposeGhost();
    }

    if (selChanged) this._syncSelection();
    if (tool !== 'wire' || !wireSourceId) this._setWirePreview(null);

    // В режимах стройки/кабеля/сноса тултип не нужен.
    if (tool !== null && this._lastHoverEmit) this._emitHover(null);

    this._recomputeHover();
  }

  /** Качество графики: 'high' | 'low'. */
  setQuality(q) {
    if (this._disposed || this._failed) return;
    const quality = q === 'low' ? 'low' : 'high';
    this.quality = quality;
    const renderer = this.renderer;
    if (!renderer) return;

    const shadows = quality !== 'low';
    if (renderer.shadowMap.enabled !== shadows) {
      renderer.shadowMap.enabled = shadows;
      renderer.shadowMap.needsUpdate = true;
      // При переключении теней материалы нужно перекомпилировать.
      if (this.scene) {
        this.scene.traverse((obj) => {
          const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : null;
          if (!mats) return;
          for (const mat of mats) {
            if (mat) mat.needsUpdate = true;
          }
        });
      }
    }
    const maxRatio = quality === 'low' ? 1 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxRatio));
    if (this.terrain && !this._terrainBroken) {
      try {
        this.terrain.setQuality(quality);
      } catch (err) {
        this._warnOnce('terrainQuality', err);
      }
    }
    this.resize();
  }

  /** Плавно навести камеру на узел (здание, выход города или кабель). */
  focusNode(nodeId) {
    if (this._disposed || this._failed || !this.cam || !nodeId) return;
    const player = this.player;
    let wx = null;
    let wz = null;

    if (isCityNodeId(nodeId)) {
      const def = CITY_BY_ID[cityIdFromNodeId(nodeId)];
      if (def) {
        const v = tileToWorld(def.x, def.y, 0, this._tmpA);
        wx = v.x;
        wz = v.z;
      }
    } else if (player.wires && player.wires[nodeId]) {
      const wire = player.wires[nodeId];
      const na = getNode(player, wire.a);
      const nb = getNode(player, wire.b);
      const ta = na ? na.tile : this._nodeTile(wire.a);
      const tb = nb ? nb.tile : this._nodeTile(wire.b);
      if (ta && tb) {
        const path = getWirePathTiles(ta, tb);
        const mid = path[Math.floor(path.length / 2)] || ta;
        const v = tileToWorld(mid.x, mid.y, 0, this._tmpA);
        wx = v.x;
        wz = v.z;
      }
    } else {
      const tile = this._nodeTile(nodeId);
      if (tile) {
        const v = tileToWorld(tile.x, tile.y, 0, this._tmpA);
        wx = v.x;
        wz = v.z;
      }
    }
    if (wx == null || wz == null) return;
    this.cam.focusOn(wx, wz);
  }

  /** Плавно навести камеру на клетку. */
  focusTile(x, y) {
    if (this._disposed || this._failed || !this.cam) return;
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    const v = tileToWorld(nx, ny, 0, this._tmpA);
    this.cam.focusOn(v.x, v.z);
  }

  /** Сбросить камеру к стартовому виду. */
  resetCamera() {
    if (this._disposed || this._failed || !this.cam) return;
    this.cam.reset();
  }

  /** Пересчитать размеры рендерера под контейнер. */
  resize() {
    if (this._disposed || this._failed || !this.renderer || !this.container) return;
    const cw = this.container.clientWidth || 0;
    const ch = this.container.clientHeight || 0;
    const w = Math.max(1, Math.floor(cw || (typeof window !== 'undefined' ? window.innerWidth : 1) || 1));
    const h = Math.max(1, Math.floor(ch || (typeof window !== 'undefined' ? window.innerHeight : 1) || 1));
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this.renderer.setSize(w, h, true);
    if (this.cam) this.cam.setViewport(w, h);
  }

  /** Полностью освободить ресурсы, снять слушатели и остановить цикл. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;

    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (typeof window !== 'undefined' && this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
      window.removeEventListener('orientationchange', this._boundResize);
    }

    if (this.cam) {
      this.cam.dispose();
      this.cam = null;
    }

    if (this.wires) {
      try {
        this.wires.dispose();
      } catch (err) {
        this._warnOnce('wiresDispose', err);
      }
      this.wires = null;
    }

    if (this.terrain) {
      try {
        this.terrain.dispose();
      } catch (err) {
        this._warnOnce('terrainDispose', err);
      }
      this.terrain = null;
    }

    for (const entry of this.buildings.values()) {
      try {
        disposeObject(entry.group);
      } catch (err) {
        this._warnOnce('disposeBuilding', err);
      }
    }
    this.buildings.clear();

    for (const entry of this.cities.values()) {
      try {
        if (entry.label) this._disposeLabel(entry.label);
        disposeObject(entry.group);
      } catch (err) {
        this._warnOnce('disposeCity', err);
      }
    }
    this.cities.clear();

    for (const rec of this.progressLabels.values()) {
      this._disposeLabel(rec.sprite);
    }
    this.progressLabels.clear();

    this._disposeGhost();

    if (this._demolishWire) {
      try {
        disposeObject(this._demolishWire);
      } catch {
        /* ignore */
      }
      this._demolishWire = null;
    }
    if (this._demolishWireMat) {
      this._demolishWireMat.dispose();
      this._demolishWireMat = null;
    }
    if (this.fxGroup) {
      try {
        disposeObject(this.fxGroup);
      } catch (err) {
        this._warnOnce('disposeFx', err);
      }
      this.fxGroup = null;
    }
    if (this._tileTex) {
      this._tileTex.dispose();
      this._tileTex = null;
    }

    if (this.scene) {
      this.scene.clear();
      this.scene = null;
    }
    this.world = null;
    this.buildingsGroup = null;
    this.citiesGroup = null;
    this.wireGroup = null;
    this.labelsGroup = null;
    this.ghostGroup = null;
    this.camera = null;
    this.occupied.clear();
    this.delivering = new Set();
    this._lastHoverEmit = null;
    this._previewKey = null;

    const renderer = this.renderer;
    if (renderer) {
      const canvas = renderer.domElement;
      if (canvas) {
        if (this._onContextLost) canvas.removeEventListener('webglcontextlost', this._onContextLost);
        if (this._onContextRestored) canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      }
      try {
        renderer.dispose();
      } catch {
        /* ignore */
      }
      if (typeof renderer.forceContextLoss === 'function') {
        try {
          renderer.forceContextLoss();
        } catch {
          /* ignore */
        }
      }
    }
    this.renderer = null;
  }

  /* ────────────────────────────── Синхронизация состояния ────────────────────────────── */

  _stampBuildingPick(group, id) {
    group.traverse((child) => {
      if (!child.isMesh) return;
      if (!child.userData) child.userData = {};
      const ud = child.userData;
      if (ud.kind == null) {
        ud.kind = 'building';
        ud.id = id;
      } else if (ud.kind === 'building' && !ud.id) {
        ud.id = id;
      }
    });
  }

  _stampCityPick(group, cityId, locked) {
    const nodeId = `exit:${cityId}`;
    if (!group.userData) group.userData = {};
    group.userData.id = nodeId;
    group.userData.cityId = cityId;
    group.userData.locked = locked;
    group.traverse((child) => {
      if (!child.isMesh) return;
      if (!child.userData) child.userData = {};
      const ud = child.userData;
      if (ud.kind == null) {
        ud.kind = 'exit';
        ud.id = nodeId;
      } else if (ud.kind === 'exit' && !ud.id) {
        ud.id = nodeId;
      }
    });
  }

  _syncBuildings(player, delivering) {
    const buildings = player.buildings && typeof player.buildings === 'object' ? player.buildings : {};
    const seen = new Set();

    for (const [id, b] of Object.entries(buildings)) {
      if (!b || !BUILDINGS[b.type]) continue;
      seen.add(id);

      const status = b.status || 'ready';
      const level = Math.max(0, Math.round(numberOr(b.level, 0)));
      const blueprint = status === 'building' || level === 0;

      let entry = this.buildings.get(id);
      let makePop = false;

      if (entry && (entry.type !== b.type || entry.blueprint !== blueprint)) {
        const wasBlueprint = entry.blueprint;
        try {
          disposeObject(entry.group);
        } catch (err) {
          this._warnOnce(`disposeBuilding:${id}`, err);
        }
        this.buildings.delete(id);
        entry = null;
        // Переход «чертёж → готовое здание» — маленький pop.
        if (wasBlueprint && !blueprint) makePop = true;
      }

      if (!entry) {
        let group = null;
        try {
          group = blueprint ? createBuildingMesh(b.type, { blueprint: true }) : createBuildingMesh(b.type);
        } catch (err) {
          this._warnOnce(`model:${id}`, err);
          group = null;
        }
        if (!group) continue;
        if (!group.userData) group.userData = {};
        group.userData.id = id;
        group.userData.buildingId = id;
        group.userData.buildingType = b.type;
        this._stampBuildingPick(group, id);
        this.buildingsGroup.add(group);

        const infoY = MODEL_INFO && MODEL_INFO[b.type] ? MODEL_INFO[b.type].labelY : undefined;
        const labelY = numberOr(infoY, numberOr(group.userData.labelY, 1.5));
        entry = {
          id,
          group,
          type: b.type,
          blueprint,
          x: NaN,
          y: NaN,
          labelY,
          pop: makePop ? 0 : -1,
          ctx: null,
          tickBroken: false,
        };
        if (makePop) group.scale.setScalar(0.8);
        this.buildings.set(id, entry);
      } else {
        // Подхватываем меши, которые модель могла добавить в tick().
        this._stampBuildingPick(entry.group, id);
      }

      const bx = Number(b.x);
      const by = Number(b.y);
      if (entry.x !== bx || entry.y !== by) {
        entry.x = bx;
        entry.y = by;
        tileToWorld(bx, by, 0, entry.group.position);
      }

      const def = BUILDINGS[b.type];
      const isGenerator = def.category === 'generator';
      const isDelivering = delivering.has(id);
      let active;
      if (status === 'building' || level < 1) active = false;
      else if (isGenerator) active = getGeneratorBaseOutput(b.type, level) > 0;
      else active = isDelivering;

      const targetLevel = Math.max(level + 1, Math.round(numberOr(b.targetLevel, level + 1)));
      entry.ctx = {
        active,
        level,
        status,
        delivering: isDelivering,
        blueprint,
        type: b.type,
        targetLevel,
        progress: progressOf(b.timer, b.timerTotal),
        category: def.category,
      };
    }

    // Удаляем снесённые/исчезнувшие здания.
    for (const [id, entry] of this.buildings) {
      if (seen.has(id)) continue;
      try {
        disposeObject(entry.group);
      } catch (err) {
        this._warnOnce(`disposeBuilding:${id}`, err);
      }
      this.buildings.delete(id);
    }

    // Карта занятости клеток для ghost-подсветки.
    this.occupied.clear();
    for (const [id, entry] of this.buildings) {
      if (Number.isFinite(entry.x) && Number.isFinite(entry.y)) {
        this.occupied.set(`${entry.x},${entry.y}`, id);
      }
    }
  }

  _syncCities(player, delivering) {
    const cityStates = player.cities && typeof player.cities === 'object' ? player.cities : {};

    for (const def of CITIES) {
      const cityState = cityStates[def.id] || null;
      const locked = !(cityState && cityState.unlocked);
      const nodeId = `exit:${def.id}`;

      let entry = this.cities.get(def.id);
      const oldLabel = entry ? entry.label : null;
      let makePop = false;

      if (entry && entry.locked !== locked) {
        try {
          disposeObject(entry.group);
        } catch (err) {
          this._warnOnce(`disposeCity:${def.id}`, err);
        }
        this.cities.delete(def.id);
        if (entry.locked && !locked) makePop = true;
        entry = null;
      }

      if (!entry) {
        let group = null;
        try {
          group = createCityMesh(def.id, { locked, accent: def.accent });
        } catch (err) {
          this._warnOnce(`cityModel:${def.id}`, err);
          group = null;
        }
        if (!group) {
          if (oldLabel) this._disposeLabel(oldLabel);
          continue;
        }
        this._stampCityPick(group, def.id, locked);
        tileToWorld(def.x, def.y, 0, group.position);
        this.citiesGroup.add(group);

        const labelY = numberOr(group.userData && group.userData.labelY, locked ? 1.6 : 2.1);
        entry = {
          cityId: def.id,
          group,
          locked,
          labelY,
          pop: makePop ? 0 : -1,
          ctx: null,
          tickBroken: false,
          label: oldLabel || null,
        };
        if (makePop) group.scale.setScalar(0.8);
        this.cities.set(def.id, entry);
      } else {
        this._stampCityPick(entry.group, def.id, locked);
        entry.labelY = numberOr(entry.group.userData && entry.group.userData.labelY, entry.labelY);
      }

      const unlocked = !locked;
      const level = unlocked ? Math.max(1, Math.round(numberOr(cityState.level, 1))) : 0;
      const capacityKw = unlocked ? getCityCapacity(def.id, level) : 0;
      const upgrading = unlocked && cityState && cityState.upgrading ? cityState.upgrading : null;
      const isDelivering = unlocked && delivering.has(nodeId);
      const activeLabel = unlocked && (isDelivering || Boolean(upgrading));

      // Подпись города (показываем и для закрытых городов).
      if (!entry.label) {
        try {
          const sprite = createCityLabel(def, {
            locked,
            capacityKw,
            tariff: def.tariff,
            active: activeLabel,
          });
          if (sprite) {
            entry.label = sprite;
            this.labelsGroup.add(sprite);
          }
        } catch (err) {
          this._warnOnce(`cityLabel:${def.id}`, err);
        }
      }
      if (entry.label) {
        tileToWorld(def.x, def.y, entry.labelY + 0.35, entry.label.position);
        try {
          updateCityLabel(entry.label, def, {
            locked,
            capacityKw,
            tariff: def.tariff,
            active: activeLabel,
          });
        } catch (err) {
          this._warnOnce(`cityLabelUpdate:${def.id}`, err);
        }
      }

      entry.ctx = {
        locked,
        unlocked,
        active: isDelivering,
        level,
        status: locked ? 'locked' : upgrading ? 'upgrading' : 'ready',
        delivering: isDelivering,
        upgrading: Boolean(upgrading),
        targetLevel: upgrading ? Math.round(numberOr(upgrading.toLevel, level + 1)) : level,
        progress: upgrading ? progressOf(upgrading.timer, upgrading.timerTotal) : 0,
      };
    }
  }

  _syncProgressLabels(player) {
    const active = new Map();

    // Здания в статусе строительства/улучшения.
    const buildings = player.buildings && typeof player.buildings === 'object' ? player.buildings : {};
    for (const [id, b] of Object.entries(buildings)) {
      if (!b) continue;
      const status = b.status || 'ready';
      if (status !== 'building' && status !== 'upgrading') continue;
      const entry = this.buildings.get(id);
      if (!entry) continue;
      const progress = progressOf(b.timer, b.timerTotal);
      let title;
      let accent;
      if (status === 'building') {
        title = 'Строительство';
        accent = HEX.cyan;
      } else {
        const target = Math.max(1, Math.round(numberOr(b.targetLevel, (b.level || 0) + 1)));
        title = `Улучшение до ${roman(target)}`;
        accent = target >= MAX_LEVEL ? HEX.amber : HEX.cyan;
      }
      active.set(id, {
        title,
        progress,
        accent,
        x: entry.x,
        y: entry.y,
        height: entry.labelY + 0.3,
      });
    }

    // Города в статусе расширения.
    const cityStates = player.cities && typeof player.cities === 'object' ? player.cities : {};
    for (const def of CITIES) {
      const cs = cityStates[def.id];
      if (!cs || !cs.unlocked || !cs.upgrading) continue;
      const entry = this.cities.get(def.id);
      if (!entry) continue;
      const up = cs.upgrading;
      const target = Math.max(1, Math.round(numberOr(up.toLevel, (cs.level || 1) + 1)));
      const accent = target >= getCityMaxLevel(def.id) ? HEX.amber : def.accent || HEX.cyan;
      active.set(`exit:${def.id}`, {
        title: 'Расширение города',
        progress: progressOf(up.timer, up.timerTotal),
        accent,
        x: def.x,
        y: def.y,
        height: entry.labelY + 0.35 + 0.66,
      });
    }

    // Удаляем устаревшие.
    for (const [key, rec] of this.progressLabels) {
      if (active.has(key)) continue;
      this._disposeLabel(rec.sprite);
      this.progressLabels.delete(key);
    }

    // Создаём/обновляем актуальные.
    for (const [key, data] of active) {
      const opts = {
        title: data.title,
        subtitle: '',
        progress: data.progress,
        accent: data.accent,
        width: 1.6,
        height: 0.42,
      };
      let rec = this.progressLabels.get(key);
      if (!rec) {
        let sprite = null;
        try {
          sprite = createProgressLabel(opts);
        } catch (err) {
          this._warnOnce(`progress:${key}`, err);
          sprite = null;
        }
        if (!sprite) continue;
        this.labelsGroup.add(sprite);
        rec = { sprite };
        this.progressLabels.set(key, rec);
      } else {
        try {
          updateProgressLabel(rec.sprite, opts);
        } catch (err) {
          this._warnOnce(`progressUpdate:${key}`, err);
        }
      }
      tileToWorld(data.x, data.y, data.height, rec.sprite.position);
    }
  }

  _syncSelection() {
    const sel = this.interaction.selectedId || null;
    const player = this.player;
    let tile = null;
    let isWire = false;

    if (sel) {
      if (player.wires && player.wires[sel]) {
        isWire = true;
      } else if (isCityNodeId(sel)) {
        const def = CITY_BY_ID[cityIdFromNodeId(sel)];
        if (def) tile = { x: def.x, y: def.y };
      } else if (player.buildings && player.buildings[sel]) {
        const b = player.buildings[sel];
        tile = { x: b.x, y: b.y };
      }
    }

    if (this.wires) {
      try {
        this.wires.setSelected(isWire ? sel : null);
      } catch (err) {
        this._warnOnce('wiresSelect', err);
      }
    }

    if (tile && this.selectRing) {
      this.selectRing.visible = true;
      tileToWorld(tile.x, tile.y, 0.072, this.selectRing.position);
    } else if (this.selectRing) {
      this.selectRing.visible = false;
    }
  }

  /* ────────────────────────────── Ghost-модель и подсветки ────────────────────────────── */

  _ensureGhost(tool) {
    if (!isBuildingTool(tool)) return;
    if (this.ghost && this.ghost.type === tool) return;
    this._disposeGhost();
    let group = null;
    try {
      group = createBuildingMesh(tool, { ghost: true });
    } catch (err) {
      this._warnOnce(`ghost:${tool}`, err);
      group = null;
    }
    if (!group) return;
    group.visible = false;
    group.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.raycast = NOOP;
      }
    });
    const materials = collectGhostMaterials(group);
    this.ghostGroup.add(group);
    this.ghost = { type: tool, group, materials };
    this._ghostValid = null;
  }

  _disposeGhost() {
    if (this.ghost) {
      try {
        disposeObject(this.ghost.group);
      } catch (err) {
        this._warnOnce('ghostDispose', err);
      }
      this.ghost = null;
    }
    this._ghostValid = null;
  }

  _recolorGhost(valid) {
    if (!this.ghost) return;
    const color = valid ? GHOST_OK : GHOST_BAD;
    for (const mat of this.ghost.materials) {
      if (!mat) continue;
      if (mat.color && typeof mat.color.set === 'function') mat.color.set(color);
      if (mat.emissive && typeof mat.emissive.set === 'function') mat.emissive.set(color);
    }
  }

  _placeGhost(tile, valid) {
    if (!this.ghost) return;
    const group = this.ghost.group;
    group.visible = true;
    tileToWorld(tile.x, tile.y, 0.02, group.position);
    if (this._ghostValid !== valid) {
      this._ghostValid = valid;
      this._recolorGhost(valid);
    }
  }

  _showTileMarker(tile, color, opacity) {
    if (!this.tileMarker) return;
    this._tileOpacity = opacity;
    this.tileMarker.visible = true;
    this._tileMat.color.set(color);
    this._tileMat.opacity = opacity;
    tileToWorld(tile.x, tile.y, 0.06, this.tileMarker.position);
  }

  _showHoverRing(tile, color, opacity) {
    if (!this.hoverRing) return;
    this._hoverRingOpacity = opacity;
    this.hoverRing.visible = true;
    this.hoverRing.material.color.set(color);
    this.hoverRing.material.opacity = opacity;
    tileToWorld(tile.x, tile.y, 0.075, this.hoverRing.position);
  }

  _hideHoverVisuals() {
    if (this.hoverRing) this.hoverRing.visible = false;
    if (this.tileMarker) this.tileMarker.visible = false;
    if (this.ghost) this.ghost.group.visible = false;
    this._setDemolishOverlay(null);
  }

  _updateSourceRing() {
    if (!this.sourceRing) return;
    const tool = this.interaction.tool;
    const src = tool === 'wire' ? this.interaction.wireSourceId : null;
    if (!src) {
      this.sourceRing.visible = false;
      return;
    }
    const tile = this._nodeTile(src);
    if (!tile) {
      this.sourceRing.visible = false;
      return;
    }
    tileToWorld(tile.x, tile.y, 0.074, this.sourceRing.position);
    this.sourceRing.visible = true;
  }

  _setWirePreview(preview) {
    const key = preview
      ? `${preview.fromNodeId}|${preview.toTile.x},${preview.toTile.y}|${preview.valid ? 1 : 0}`
      : 'null';
    if (key === this._previewKey) return;
    this._previewKey = key;
    if (!this.wires) return;
    try {
      this.wires.setPreview(preview);
    } catch (err) {
      this._warnOnce('wiresPreview', err);
    }
  }

  _demolishPointsForWire(wire) {
    if (!wire) return null;
    const player = this.player;
    const na = getNode(player, wire.a);
    const nb = getNode(player, wire.b);
    const ta = na ? na.tile : this._nodeTile(wire.a);
    const tb = nb ? nb.tile : this._nodeTile(wire.b);
    if (!ta || !tb) return null;
    const path = getWirePathTiles(ta, tb);
    if (!path.length) return null;
    return path.map((t) => tileToWorld(t.x, t.y, WIRE_POLE_HEIGHT + 0.12, new THREE.Vector3()));
  }

  _setDemolishOverlay(wireId) {
    if (!wireId) {
      if (this._demolishWire) this._demolishWire.visible = false;
      this._demolishOverlayId = null;
      return;
    }
    if (this._demolishOverlayId === wireId && this._demolishWire) {
      this._demolishWire.visible = true;
      return;
    }
    const wire = this.player.wires ? this.player.wires[wireId] : null;
    const pts = this._demolishPointsForWire(wire);
    if (!pts || pts.length < 2) {
      if (this._demolishWire) this._demolishWire.visible = false;
      this._demolishOverlayId = null;
      return;
    }
    if (!this._demolishWire) {
      this._demolishWire = new THREE.Mesh(new THREE.BufferGeometry(), this._demolishWireMat);
      this._demolishWire.renderOrder = 24;
      this._demolishWire.frustumCulled = false;
      this._demolishWire.raycast = NOOP;
      this.fxGroup.add(this._demolishWire);
    } else if (this._demolishWire.geometry) {
      this._demolishWire.geometry.dispose();
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.08);
    const tubular = Math.max(8, (pts.length - 1) * 8);
    this._demolishWire.geometry = new THREE.TubeGeometry(curve, tubular, 0.06, 6, false);
    this._demolishWire.visible = true;
    this._demolishOverlayId = wireId;
  }

  /* ────────────────────────────── Ввод: указатель, клики, hover ────────────────────────────── */

  _onHoverMove(info) {
    if (this._disposed || this._failed || !info) return;
    const rect = this._canvasRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    this.pointer.inside = true;
    this.pointer.x = info.clientX;
    this.pointer.y = info.clientY;
    this.pointer.ndcX = ((info.clientX - rect.left) / w) * 2 - 1;
    this.pointer.ndcY = -((info.clientY - rect.top) / h) * 2 + 1;
    this._hoverDirty = true;
  }

  _onPointerLeave() {
    if (this._disposed || this._failed) return;
    this.pointer.inside = false;
    this._hoverDirty = true;
    this._recomputeHover();
  }

  _onDragStateChange(dragging) {
    if (this._disposed || this._failed) return;
    this._dragging = Boolean(dragging);
    if (this._dragging) {
      this._hideHoverVisuals();
      this._setWirePreview(null);
      this._emitHover(null);
      this._setCursor('grabbing');
    }
    this._hoverDirty = true;
  }

  _onClick(info) {
    if (this._disposed || this._failed || !info) return;
    const rect = this._canvasRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    const nx = ((info.clientX - rect.left) / w) * 2 - 1;
    const ny = -((info.clientY - rect.top) / h) * 2 + 1;

    const pick = this._raycastAt(nx, ny);
    const tool = this.interaction.tool;

    // Режим стройки: клик по карте (включая клик по модели) → клетка.
    if (isBuildingTool(tool)) {
      let tile = null;
      if (pick.node) tile = this._nodeTile(pick.node.id);
      if (!tile) tile = this._groundTileAt(nx, ny);
      if (tile) this._emit('onTileClick', tile.x, tile.y);
      else this._emit('onInvalid', 'Выберите клетку на карте');
      this._hoverDirty = true;
      return;
    }

    // Режим прокладки кабеля.
    if (tool === 'wire') {
      if (pick.node) {
        if (pick.node.kind === 'exit') {
          const cityId = cityIdFromNodeId(pick.node.id);
          if (!(this.player.cities && this.player.cities[cityId] && this.player.cities[cityId].unlocked)) {
            this._emit('onInvalid', 'Город ещё не подключён');
            return;
          }
        }
        this._emit('onNodeClick', pick.node.id);
      } else {
        this._emit('onInvalid', 'Кабель подключается только к зданию или выходу в город');
      }
      return;
    }

    // Режим сноса.
    if (tool === 'demolish') {
      const hit = pick.hit;
      if (!hit) return;
      if (hit.kind === 'wire') this._emit('onWireClick', hit.id);
      else this._emit('onNodeClick', hit.id);
      return;
    }

    // Режим выбора.
    const hit = pick.hit;
    if (!hit) {
      this._emit('onGroundClick');
      return;
    }
    if (hit.kind === 'wire') this._emit('onWireClick', hit.id);
    else this._emit('onNodeClick', hit.id);
  }

  _onRightClick() {
    if (this._disposed || this._failed) return;
    this._emit('onCancel');
  }

  /* ────────────────────────────── Рейкастинг ────────────────────────────── */

  _canvasRect() {
    if (!this.renderer || !this.renderer.domElement) return { left: 0, top: 0, width: this._width || 1, height: this._height || 1 };
    return this.renderer.domElement.getBoundingClientRect();
  }

  _groundTileAt(nx, ny) {
    if (!this.camera) return null;
    this._ndc.set(nx, ny);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    const point = this.raycaster.ray.intersectPlane(this._plane, this._groundTmp);
    if (!point) return null;
    // Строго в пределах прямоугольника поля (без полуклеточного «свисания»).
    if (point.x < -BOARD_W / 2 || point.x > BOARD_W / 2 || point.z < -BOARD_D / 2 || point.z > BOARD_D / 2) {
      return null;
    }
    return groundPointToTile(point);
  }

  _resolveHit(object) {
    let node = object;
    let guard = 0;
    while (node && node !== this.world && guard < 64) {
      guard += 1;
      const ud = node.userData;
      if (ud) {
        const kind = ud.kind;
        if (kind === 'building' && ud.id) return { kind: 'building', id: ud.id };
        if (kind === 'exit' && ud.id) return { kind: 'exit', id: ud.id };
        if (kind === 'wire' && ud.id) return { kind: 'wire', id: ud.id };
        if (kind === 'wirePreview') return null;
        if (kind === 'buildingModel') {
          const id = ud.buildingId || ud.id;
          if (id) return { kind: 'building', id };
        }
        if (kind === 'cityModel') {
          const id = ud.id || (ud.cityId ? `exit:${ud.cityId}` : null);
          if (id) return { kind: 'exit', id };
        }
      }
      node = node.parent;
    }
    return null;
  }

  _raycastAt(nx, ny) {
    const out = { hit: null, node: null, wire: null };
    if (!this.camera || !this.raycaster) return out;
    this._ndc.set(nx, ny);
    this.raycaster.setFromCamera(this._ndc, this.camera);

    const targets = [];
    if (this.buildingsGroup && this.buildingsGroup.children.length) targets.push(this.buildingsGroup);
    if (this.citiesGroup && this.citiesGroup.children.length) targets.push(this.citiesGroup);
    if (this.wireGroup && this.wireGroup.children.length) targets.push(this.wireGroup);
    if (!targets.length) return out;

    const hits = this.raycaster.intersectObjects(targets, true);
    const wires = this.player.wires || {};
    for (const h of hits) {
      const obj = h.object;
      if (!obj || !obj.isMesh || obj.isSprite) continue;
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      let hidden = false;
      for (const m of mats) {
        if (m && m.visible === false) {
          hidden = true;
          break;
        }
      }
      if (hidden) continue;

      const res = this._resolveHit(obj);
      if (!res) continue;
      // Не-существующие кабели (например, превью) не пикаем.
      if (res.kind === 'wire' && !wires[res.id]) continue;

      if (!out.hit) out.hit = res;
      if (res.kind === 'wire') {
        if (!out.wire) out.wire = res;
      } else if (!out.node) {
        out.node = res;
      }
      if (out.hit && out.node && out.wire) break;
    }
    return out;
  }

  /** Клетка узла по id (работает и для закрытых городов). */
  _nodeTile(nodeId) {
    if (!nodeId) return null;
    if (isCityNodeId(nodeId)) {
      const def = CITY_BY_ID[cityIdFromNodeId(nodeId)];
      return def ? { x: def.x, y: def.y } : null;
    }
    const b = this.player.buildings ? this.player.buildings[nodeId] : null;
    if (b && Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.y))) {
      return { x: Number(b.x), y: Number(b.y) };
    }
    return null;
  }

  _isWireTargetValid(src, node) {
    if (!src || !node || !node.id) return false;
    if (node.id === src) return false;
    const player = this.player;
    if (!getNode(player, src)) return false;
    if (node.kind === 'exit') {
      const cityId = cityIdFromNodeId(node.id);
      if (!(player.cities && player.cities[cityId] && player.cities[cityId].unlocked)) return false;
    } else if (!(player.buildings && player.buildings[node.id])) {
      return false;
    }
    const wires = player.wires || {};
    for (const key of Object.keys(wires)) {
      const w = wires[key];
      if (!w) continue;
      if ((w.a === src && w.b === node.id) || (w.a === node.id && w.b === src)) return false;
    }
    return true;
  }

  /* ────────────────────────────── Hover, ghost, tooltip ────────────────────────────── */

  _recomputeHover() {
    this._hoverDirty = false;
    if (this._disposed || this._failed || !this.cam) return;

    this._hideHoverVisuals();
    this._updateSourceRing();

    const tool = this.interaction.tool;
    const buildingTool = isBuildingTool(tool);
    const interactive = this.pointer.inside && !this._dragging;

    if (!interactive) {
      this._setWirePreview(null);
      this._emitHover(null);
      this._setCursor(this._dragging ? 'grabbing' : 'default');
      return;
    }

    const nx = this.pointer.ndcX;
    const ny = this.pointer.ndcY;
    const pick = this._raycastAt(nx, ny);
    const ground = this._groundTileAt(nx, ny);

    // ── Режим стройки: ghost-модель и подсветка клетки ──
    if (buildingTool) {
      let tile = pick.node ? this._nodeTile(pick.node.id) : null;
      if (!tile) tile = ground;
      if (tile) {
        const key = `${tile.x},${tile.y}`;
        const valid = isTerrainBuildable(tile.x, tile.y, tool) && !this.occupied.has(key);
        this._placeGhost(tile, valid);
        this._showTileMarker(tile, valid ? COL.green : COL.red, valid ? 0.95 : 0.95);
      }
      this._setWirePreview(null);
      this._emitHover(null);
      this._setCursor('crosshair');
      return;
    }

    // ── Режим прокладки кабеля ──
    if (tool === 'wire') {
      const src = this.interaction.wireSourceId || null;
      const node = pick.node;
      let preview = null;
      let nodeValid = false;

      if (node) {
        const tile = this._nodeTile(node.id);
        nodeValid = this._isWireTargetValid(src, node);
        if (tile) {
          this._showHoverRing(tile, nodeValid ? COL.green : COL.red, 0.95);
          if (src && node.id !== src) preview = { fromNodeId: src, toTile: tile, valid: nodeValid };
        }
      } else if (ground) {
        if (src) preview = { fromNodeId: src, toTile: ground, valid: false };
        this._showTileMarker(ground, COL.red, 0.8);
      }

      this._setWirePreview(src ? preview : null);
      this._emitHover(null);
      this._setCursor(node ? (nodeValid ? 'pointer' : 'not-allowed') : 'crosshair');
      return;
    }

    // ── Режим сноса ──
    if (tool === 'demolish') {
      this._setWirePreview(null);
      this._emitHover(null);
      const hit = pick.hit;
      if (hit && hit.kind === 'wire') {
        this._setDemolishOverlay(hit.id);
        if (ground) this._showTileMarker(ground, COL.red, 0.5);
        this._setCursor('pointer');
        return;
      }
      if (hit && pick.node) {
        const tile = this._nodeTile(pick.node.id);
        if (tile) {
          this._showHoverRing(tile, COL.red, 0.95);
          this._showTileMarker(tile, COL.red, 0.65);
        }
        this._setCursor('pointer');
        return;
      }
      if (ground) this._showTileMarker(ground, COL.red, 0.75);
      this._setCursor('default');
      return;
    }

    // ── Режим выбора (tool === null) ──
    this._setWirePreview(null);
    const hit = pick.hit;
    if (hit && hit.kind === 'wire') {
      this._emitHover(this._buildWireTooltip(hit.id));
      this._setCursor('pointer');
      return;
    }
    if (hit && pick.node) {
      const tile = this._nodeTile(hit.id);
      if (tile) this._showHoverRing(tile, COL.cyan, 0.75);
      this._emitHover(this._buildNodeTooltip(hit));
      this._setCursor('pointer');
      return;
    }
    this._emitHover(null);
    this._setCursor('grab');
  }

  _emitHover(info) {
    const last = this._lastHoverEmit;
    if (!info) {
      if (last) {
        this._lastHoverEmit = null;
        this._emit('onHover', null);
      }
      return;
    }
    const full = {
      title: info.title || '',
      subtitle: info.subtitle || '',
      detail: info.detail || '',
      tone: info.tone || 'amber',
      clientX: this.pointer.x,
      clientY: this.pointer.y,
    };
    if (
      last &&
      last.title === full.title &&
      last.subtitle === full.subtitle &&
      last.detail === full.detail &&
      last.tone === full.tone &&
      last.clientX === full.clientX &&
      last.clientY === full.clientY
    ) {
      return;
    }
    this._lastHoverEmit = full;
    this._emit('onHover', full);
  }

  _buildNodeTooltip(hit) {
    if (!hit || !hit.id || !this.self) return null;
    const player = this.player;

    if (hit.kind === 'exit' || isCityNodeId(hit.id)) {
      const cityId = cityIdFromNodeId(hit.id);
      const def = CITY_BY_ID[cityId];
      if (!def) return null;
      const cs = player.cities ? player.cities[cityId] : null;
      const unlocked = Boolean(cs && cs.unlocked);
      const isDelivering = this.delivering.has(`exit:${cityId}`);

      if (!unlocked) {
        const era = getEra(def.requiresEra);
        const eraOpen = (player.era || 0) >= def.requiresEra;
        return {
          title: def.name,
          subtitle: eraOpen
            ? `Можно подключить · ${fmtMoney(def.cost)}`
            : `Закрыт до эпохи «${era.name}»`,
          detail: `${def.subtitle} · тариф ${fmtTariff(def.tariff)}/кВт·ч`,
          tone: 'muted',
        };
      }

      const level = Math.max(1, Math.round(numberOr(cs.level, 1)));
      const cap = getCityCapacity(cityId, level);
      const up = cs.upgrading || null;
      let detail;
      if (up) {
        const toLevel = Math.max(level + 1, Math.round(numberOr(up.toLevel, level + 1)));
        detail = `Расширение до ${roman(toLevel)} · ${Math.round(progressOf(up.timer, up.timerTotal) * 100)}%`;
      } else {
        detail = `${def.subtitle} · ${isDelivering ? 'получает энергию' : 'ожидает поток'}`;
      }
      return {
        title: def.name,
        subtitle: `Уровень ${roman(level)} · ${fmtKw(cap)} · ${fmtTariff(def.tariff)}/кВт·ч`,
        detail,
        tone: isDelivering ? 'green' : CITY_TONES[cityId] || 'amber',
      };
    }

    const b = player.buildings ? player.buildings[hit.id] : null;
    if (!b) return null;
    const def = getBuildingDef(b.type);
    if (!def) return null;
    const level = Math.max(0, Math.round(numberOr(b.level, 0)));
    const status = b.status || 'ready';
    const target = Math.max(level + 1, Math.round(numberOr(b.targetLevel, level + 1)));
    const isGenerator = def.category === 'generator';
    const isDelivering = this.delivering.has(hit.id);

    if (status === 'building' || level < 1) {
      const pct = Math.round(progressOf(b.timer, b.timerTotal) * 100);
      let detail;
      if (isGenerator) {
        detail = `Осталось ${fmtTime(b.timer)} · мощность ${fmtKw(getGeneratorBaseOutput(b.type, target))}`;
      } else if (def.category === 'storage') {
        detail = `Осталось ${fmtTime(b.timer)} · ×2 к мощности станций`;
      } else {
        detail = `Осталось ${fmtTime(b.timer)} · 16 портов для кабелей`;
      }
      return { title: def.name, subtitle: `Строится · ${pct}%`, detail, tone: 'amber' };
    }

    if (status === 'upgrading') {
      const pct = Math.round(progressOf(b.timer, b.timerTotal) * 100);
      const detail = isGenerator
        ? `Мощность ${fmtKw(getGeneratorBaseOutput(b.type, level))} → ${fmtKw(getGeneratorBaseOutput(b.type, target))}`
        : `Осталось ${fmtTime(b.timer)}`;
      return { title: def.name, subtitle: `Улучшение до ${roman(target)} · ${pct}%`, detail, tone: 'amber' };
    }

    if (isGenerator) {
      return {
        title: def.name,
        subtitle: `Уровень ${roman(level)} · Генератор`,
        detail: `Мощность ${fmtKw(getGeneratorBaseOutput(b.type, level))}${
          isDelivering ? ' · подаёт в сеть' : ' · нет подачи в город'
        }`,
        tone: isDelivering ? 'green' : 'amber',
      };
    }

    if (def.category === 'storage') {
      return {
        title: def.name,
        subtitle: `Накопитель · Уровень ${roman(Math.max(1, level))}`,
        detail: `×2 к мощности станций в сети${isDelivering ? ' · участвует в сети' : ''}`,
        tone: isDelivering ? 'green' : 'cyan',
      };
    }

    const node = getNode(player, hit.id);
    const used = node ? node.portsUsed : 0;
    const total = node ? node.portsTotal : 16;
    return {
      title: def.name,
      subtitle: `Узел сети · ${used} из ${total} портов`,
      detail: isDelivering ? 'Распределяет энергию по сети' : 'Нет активного потока',
      tone: isDelivering ? 'green' : 'amber',
    };
  }

  _buildWireTooltip(wireId) {
    if (!this.self) return null;
    const w = this.player.wires ? this.player.wires[wireId] : null;
    if (!w) return null;
    const level = Math.max(1, Math.round(numberOr(w.level, 1)));
    const status = w.status || 'ready';
    const upgrading = status === 'upgrading';
    const target = Math.max(level + 1, Math.round(numberOr(w.targetLevel, level + 1)));
    const cap = getWireCapacity(level);
    const flows = this.delivering.has(w.a) && this.delivering.has(w.b);
    const load = this.player && this.player.power && this.player.power.wireLoads
      ? this.player.power.wireLoads[w.id]
      : null;
    const needsUpgrade = Boolean(load && load.needsUpgrade);

    let subtitle = `Уровень ${roman(level)} · ${fmtKw(cap)}`;
    if (upgrading) subtitle += ` → ${roman(target)}`;
    let detail;
    if (needsUpgrade) {
      const flow = Math.round(numberOr(load.flow, 0));
      detail = `Нужно улучшение: ${flow} / ${Math.round(cap)} кВт`;
    } else if (upgrading) {
      detail = `Улучшение до ${roman(target)} · ${Math.round(progressOf(w.timer, w.timerTotal) * 100)}%`;
    } else if (flows) {
      detail = 'Передаёт энергию';
    } else {
      detail = 'Без потока';
    }
    return {
      title: needsUpgrade ? 'Кабель перегружен' : 'Кабель',
      subtitle,
      detail,
      tone: needsUpgrade ? 'red' : upgrading ? 'amber' : flows ? 'green' : 'muted',
    };
  }

  /* ────────────────────────────── Цикл rAF ────────────────────────────── */

  _frame(now) {
    if (this._disposed || this._failed) return;
    this._raf = requestAnimationFrame(this._frame);

    let dt = (now - this._lastFrame) / 1000;
    if (!Number.isFinite(dt) || dt < 0) dt = 1 / 60;
    if (dt > 0.1) dt = 0.1;
    this._lastFrame = now;
    const stepDt = Math.min(dt, 0.05);
    this._time += stepDt;
    const t = this._time;

    if (this.cam) {
      try {
        this.cam.update(stepDt);
      } catch (err) {
        this._warnOnce('cameraUpdate', err);
      }
    }

    if (this._hoverDirty) {
      try {
        this._recomputeHover();
      } catch (err) {
        this._hoverDirty = false;
        this._warnOnce('hover', err);
      }
    }

    this._updateFx(t);
    this._updateModels(t, stepDt);

    if (this.wires && !this._wiresBroken) {
      try {
        this.wires.update(t, stepDt);
      } catch (err) {
        this._wiresBroken = true;
        this._warnOnce('wiresUpdate', err);
      }
    }
    if (this.terrain && !this._terrainBroken) {
      try {
        this.terrain.update(t, stepDt);
      } catch (err) {
        this._terrainBroken = true;
        this._warnOnce('terrainUpdate', err);
      }
    }

    if (this.renderer && this.scene && this.camera && !this._contextLost) {
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        this._warnOnce('render', err);
        this._failed = true;
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = 0;
        this._emit('onError', 'Не удалось отрисовать 3D-сцену. Попробуйте перезагрузить страницу.');
        return;
      }
    }

    if (!this._ready) {
      this._ready = true;
      this._emit('onReady');
    }
  }

  _updateFx(t) {
    if (this.selectRing && this.selectRing.visible) {
      const p = 0.5 + 0.5 * Math.sin(t * 3.6);
      this._selectRingMain.material.opacity = 0.62 + 0.33 * p;
      this._selectRingOuter.material.opacity = 0.14 + 0.3 * p;
      this._selectRingMain.scale.setScalar(1 + 0.03 * p);
      this._selectRingOuter.scale.setScalar(1 + 0.055 * p);
    }
    if (this.sourceRing && this.sourceRing.visible) {
      const p = 0.5 + 0.5 * Math.sin(t * 4.4);
      this.sourceRing.material.opacity = 0.55 + 0.4 * p;
      this.sourceRing.scale.setScalar(1 + 0.035 * p);
    }
    if (this.hoverRing && this.hoverRing.visible) {
      const p = 0.5 + 0.5 * Math.sin(t * 6);
      this.hoverRing.material.opacity = this._hoverRingOpacity * (0.74 + 0.26 * p);
      this.hoverRing.scale.setScalar(1 + 0.018 * p);
    }
    if (this.tileMarker && this.tileMarker.visible) {
      this._tileMat.opacity = this._tileOpacity * (0.86 + 0.14 * Math.sin(t * 5.5));
    }
    if (this._demolishWire && this._demolishWire.visible) {
      this._demolishWireMat.opacity = 0.72 + 0.26 * (0.5 + 0.5 * Math.sin(t * 7));
    }
  }

  _updateModels(t, dt) {
    for (const entry of this.buildings.values()) {
      const group = entry.group;
      const tick = group.userData && group.userData.tick;
      if (!entry.tickBroken && typeof tick === 'function') {
        try {
          // this = userData (контракт models.js), чтобы tick мог обращаться к своим полям.
          tick.call(group.userData, t, dt, entry.ctx);
        } catch (err) {
          entry.tickBroken = true;
          this._warnOnce(`tick:${entry.id}`, err);
        }
      }
      if (entry.pop >= 0) {
        entry.pop += dt;
        const p = Math.min(1, entry.pop / POP_DURATION);
        group.scale.setScalar(0.8 + 0.2 * easeOutBack(p));
        if (p >= 1) {
          entry.pop = -1;
          group.scale.setScalar(1);
        }
      }
    }

    for (const entry of this.cities.values()) {
      const group = entry.group;
      const tick = group.userData && group.userData.tick;
      if (!entry.tickBroken && typeof tick === 'function') {
        try {
          tick.call(group.userData, t, dt, entry.ctx);
        } catch (err) {
          entry.tickBroken = true;
          this._warnOnce(`cityTick:${entry.cityId}`, err);
        }
      }
      if (entry.pop >= 0) {
        entry.pop += dt;
        const p = Math.min(1, entry.pop / POP_DURATION);
        group.scale.setScalar(0.8 + 0.2 * easeOutBack(p));
        if (p >= 1) {
          entry.pop = -1;
          group.scale.setScalar(1);
        }
      }
    }
  }

  /* ────────────────────────────── Служебное ────────────────────────────── */

  /** Освободить спрайт-подпись (disposeLabel из labels.js чистит и очередь шрифтов). */
  _disposeLabel(sprite) {
    if (!sprite) return;
    try {
      if (typeof disposeLabel === 'function') disposeLabel(sprite);
      else disposeObject(sprite);
      if (sprite.parent) sprite.parent.remove(sprite);
    } catch (err) {
      this._warnOnce('disposeLabel', err);
    }
  }

  _setCursor(cursor) {
    if (!this.renderer || !this.renderer.domElement) return;
    if (this._cursor === cursor) return;
    this._cursor = cursor;
    this.renderer.domElement.style.cursor = cursor;
  }

  _fail(message) {
    this._failed = true;
    this._emit('onError', message);
  }

  _emit(name, ...args) {
    const fn = this.callbacks ? this.callbacks[name] : null;
    if (typeof fn !== 'function') return;
    try {
      fn(...args);
    } catch (err) {
      console.error(`[SceneManager] callback ${name} failed:`, err);
    }
  }

  _warnOnce(key, err) {
    if (this._warned.has(key)) return;
    this._warned.add(key);
    console.warn(`[SceneManager] ${key}:`, err);
  }
}

export default SceneManager;
