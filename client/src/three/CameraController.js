/**
 * Камера и низкоуровневый ввод сцены «АМПЕРИИ».
 *
 * Отвечает за:
 *  - изометрическую перспективную камеру (yaw ≈ 45°, elevation ≈ 48°, dist ≈ 45, fov ≈ 36°);
 *  - ПКМ / СКМ перетаскивание — панорама с ограничением по границам поля;
 *  - колесо — плавный зум 11..60 (с привязкой к точке под курсором);
 *  - Q / E — плавный поворот на 45° (шаг + автоповтор при удержании), Home — сброс;
 *  - touch: пинч-зум, панорама двумя пальцами, одно-пальцевый тап;
 *  - различение клика и перетаскивания (< 5 px для мыши) и колбэки в SceneManager.
 *
 * Клавиатура GamePage (Esc, цифры, C, X, Delete, U) здесь не перехватывается.
 * Камера не знает о сцене и моделях — только Three.js-камера и DOM-canvas.
 */
import * as THREE from 'three';
import { BOARD_BOUNDS } from './layout.js';

const DEG = Math.PI / 180;

export const CAMERA_DEFAULTS = Object.freeze({
  fov: 36,
  yaw: 45 * DEG,
  elevation: 48 * DEG,
  distance: 45,
  minDistance: 11,
  maxDistance: 60,
  panOverscan: 1.5, // насколько клеток можно «нахлёст» выехать за край поля
  rotateStep: Math.PI / 4,
});

const FOV = CAMERA_DEFAULTS.fov;
const DEFAULT_YAW = CAMERA_DEFAULTS.yaw;
const ELEVATION = CAMERA_DEFAULTS.elevation;
const DEFAULT_DISTANCE = CAMERA_DEFAULTS.distance;
const MIN_DISTANCE = CAMERA_DEFAULTS.minDistance;
const MAX_DISTANCE = CAMERA_DEFAULTS.maxDistance;
const ROTATE_STEP = CAMERA_DEFAULTS.rotateStep;

const PAN_MIN_X = BOARD_BOUNDS.minX - CAMERA_DEFAULTS.panOverscan;
const PAN_MAX_X = BOARD_BOUNDS.maxX + CAMERA_DEFAULTS.panOverscan;
const PAN_MIN_Z = BOARD_BOUNDS.minZ - CAMERA_DEFAULTS.panOverscan;
const PAN_MAX_Z = BOARD_BOUNDS.maxZ + CAMERA_DEFAULTS.panOverscan;

const MOUSE_CLICK_THRESHOLD = 5; // px: движение меньше — клик, больше — перетаскивание
const TOUCH_TAP_THRESHOLD = 10; // px
const TOUCH_TAP_MAX_MS = 600;
const HOLD_DELAY = 0.38; // с: через сколько после нажатия Q/E начинается автоповтор
const HOLD_REPEAT = 0.3; // с: интервал автоповтора

const NORMAL_LAMBDA = 10; // скорость сглаживания цели (1/с)
const FLY_LAMBDA = 5.5;
const DRAG_LAMBDA = 24;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/** Экспоненциальное сглаживание, устойчивое к разному dt. */
function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function isTypingTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

export class CameraController {
  /**
   * @param {HTMLElement} domElement — canvas рендерера (события слушаются на нём)
   * @param {{
   *   onHoverMove?: (info: {clientX:number, clientY:number}) => void,
   *   onPointerLeave?: () => void,
   *   onClick?: (info: {clientX:number, clientY:number, source:'mouse'|'touch'}) => void,
   *   onRightClick?: (info: {clientX:number, clientY:number}) => void,
   *   onDragStateChange?: (dragging: boolean) => void,
   * }} [handlers]
   */
  constructor(domElement, handlers = {}) {
    this.dom = domElement;
    this.handlers = handlers || {};

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 240);
    this.fov = FOV;
    this.elevation = ELEVATION;

    // Текущие (сглаженные) и целевые параметры орбиты вокруг target.
    this.target = new THREE.Vector3(0, 0, 0);
    this.desiredTarget = new THREE.Vector3(0, 0, 0);
    this.yaw = DEFAULT_YAW;
    this.desiredYaw = DEFAULT_YAW;
    this.distance = DEFAULT_DISTANCE;
    this.desiredDistance = DEFAULT_DISTANCE;

    this.targetLambda = NORMAL_LAMBDA;
    this.yawLambda = NORMAL_LAMBDA;
    this.distanceLambda = NORMAL_LAMBDA;

    this.viewW = 1;
    this.viewH = 1;

    this._enabled = true;
    this._dragging = false;

    /** @type {Map<number, object>} активные указатели */
    this.pointers = new Map();
    this.pinch = null;
    /** @type {Map<string, {elapsed:number, nextRepeat:number}>} зажатые Q/E */
    this.heldKeys = new Map();

    // Вспомогательные объекты для зума к курсору.
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._ground = new THREE.Vector3();

    // Стабильные ссылки на обработчики для снятия в dispose().
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerCancel = this._onPointerCancel.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onContextMenu = this._onContextMenu.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onWindowBlur = this._onWindowBlur.bind(this);

    const dom = this.dom;
    if (dom && typeof dom.addEventListener === 'function') {
      dom.addEventListener('pointerdown', this._onPointerDown);
      dom.addEventListener('pointermove', this._onPointerMove);
      dom.addEventListener('pointerup', this._onPointerUp);
      dom.addEventListener('pointercancel', this._onPointerCancel);
      dom.addEventListener('pointerleave', this._onPointerLeave);
      dom.addEventListener('wheel', this._onWheel, { passive: false });
      dom.addEventListener('contextmenu', this._onContextMenu);
      dom.style.touchAction = 'none';
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onWindowBlur);
    }

    this._apply();
  }

  /* ────────────────────────────── Публичный API ────────────────────────────── */

  /** Размер вьюпорта в CSS-пикселях. */
  setViewport(width, height) {
    this.viewW = Math.max(1, Number(width) || 1);
    this.viewH = Math.max(1, Number(height) || 1);
    this.camera.aspect = this.viewW / this.viewH;
    this.camera.updateProjectionMatrix();
  }

  /** Шаг симуляции камеры (вызывается из rAF SceneManager). */
  update(dt) {
    if (!this._enabled) return;
    const step = clamp(Number(dt) || 0, 0, 0.05);
    this._updateHeldKeys(step);

    const tLambda = this._dragging ? DRAG_LAMBDA : this.targetLambda;
    const t = this.target;
    const d = this.desiredTarget;
    t.x = damp(t.x, d.x, tLambda, step);
    t.y = damp(t.y, d.y, tLambda, step);
    t.z = damp(t.z, d.z, tLambda, step);
    this.yaw = damp(this.yaw, this.desiredYaw, this.yawLambda, step);
    this.distance = damp(this.distance, this.desiredDistance, this.distanceLambda, step);

    // Держим цель в пределах поля даже на промежуточных кадрах.
    t.x = clamp(t.x, PAN_MIN_X, PAN_MAX_X);
    t.z = clamp(t.z, PAN_MIN_Z, PAN_MAX_Z);

    // Не даём yaw «накручиваться» на многие обороты.
    const twoPi = Math.PI * 2;
    if (this.yaw > Math.PI * 2.5) {
      this.yaw -= twoPi;
      this.desiredYaw -= twoPi;
    } else if (this.yaw < -Math.PI * 2.5) {
      this.yaw += twoPi;
      this.desiredYaw += twoPi;
    }

    this._apply();
  }

  /** Плавно навести камеру на точку мира (XZ). */
  focusOn(x, z, { distance = null, lambda = FLY_LAMBDA } = {}) {
    if (!this._enabled) return;
    const nx = Number(x);
    const nz = Number(z);
    if (Number.isFinite(nx)) this.desiredTarget.x = nx;
    if (Number.isFinite(nz)) this.desiredTarget.z = nz;
    this.desiredTarget.y = 0;
    this._clampTarget(this.desiredTarget);
    if (Number.isFinite(distance)) {
      this.desiredDistance = clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
    }
    this.targetLambda = clamp(Number(lambda) || FLY_LAMBDA, 2, 30);
    this.yawLambda = 8;
    this.distanceLambda = 6;
  }

  /** Сброс к стартовому изометрическому виду (центр карты). */
  reset() {
    if (!this._enabled) return;
    this.heldKeys.clear();
    this.desiredTarget.set(0, 0, 0);
    this.desiredDistance = DEFAULT_DISTANCE;
    // Кратчайший поворот к 45° с учётом накопленных оборотов.
    const base = DEFAULT_YAW;
    this.desiredYaw = base + Math.round((this.yaw - base) / (Math.PI * 2)) * Math.PI * 2;
    this.targetLambda = 7;
    this.yawLambda = 8;
    this.distanceLambda = 7;
  }

  /** Мгновенно применить текущие параметры к Three.js-камере. */
  _apply() {
    const cosE = Math.cos(this.elevation);
    const sinE = Math.sin(this.elevation);
    const r = this.distance * cosE;
    this.camera.position.set(
      this.target.x + r * Math.sin(this.yaw),
      this.target.y + this.distance * sinE,
      this.target.z + r * Math.cos(this.yaw),
    );
    this.camera.lookAt(this.target);
  }

  dispose() {
    this._enabled = false;
    const dom = this.dom;
    if (dom && typeof dom.removeEventListener === 'function') {
      dom.removeEventListener('pointerdown', this._onPointerDown);
      dom.removeEventListener('pointermove', this._onPointerMove);
      dom.removeEventListener('pointerup', this._onPointerUp);
      dom.removeEventListener('pointercancel', this._onPointerCancel);
      dom.removeEventListener('pointerleave', this._onPointerLeave);
      dom.removeEventListener('wheel', this._onWheel);
      dom.removeEventListener('contextmenu', this._onContextMenu);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onWindowBlur);
    }
    this.pointers.clear();
    this.heldKeys.clear();
    this.pinch = null;
    this._dragging = false;
    this.dom = null;
  }

  /* ────────────────────────────── Камера: панорама / зум / поворот ────────────────────────────── */

  _clampTarget(v) {
    v.x = clamp(v.x, PAN_MIN_X, PAN_MAX_X);
    v.z = clamp(v.z, PAN_MIN_Z, PAN_MAX_Z);
    return v;
  }

  /** Сдвинуть цель камеры на dx,dy пикселей перетаскивания (как «схватить карту»). */
  _panPixels(dx, dy, lambda = NORMAL_LAMBDA) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (dx === 0 && dy === 0) return;
    this.targetLambda = clamp(lambda, 2, 30);
    const worldPerPixel =
      (2 * this.desiredDistance * Math.tan((FOV * DEG) / 2)) / Math.max(1, this.viewH);
    const yaw = this.desiredYaw;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // right = (cosY, 0, -sinY); forward (взгляд камеры по горизонтали) = (-sinY, 0, -cosY)
    const mx = -dx * cosY + dy * -sinY;
    const mz = -dx * -sinY + dy * -cosY;
    this.desiredTarget.x += mx * worldPerPixel;
    this.desiredTarget.z += mz * worldPerPixel;
    this._clampTarget(this.desiredTarget);
  }

  _rotateStep(direction) {
    this.desiredYaw += direction * ROTATE_STEP;
    this.yawLambda = NORMAL_LAMBDA;
  }

  _updateHeldKeys(step) {
    if (this.heldKeys.size === 0) return;
    for (const [code, state] of this.heldKeys) {
      state.elapsed += step;
      if (state.elapsed >= state.nextRepeat) {
        state.nextRepeat = state.elapsed + HOLD_REPEAT;
        this._rotateStep(code === 'KeyQ' ? -1 : 1);
      }
    }
  }

  /** Точка на плоскости y=0 под пикселем (px, py) относительно canvas. */
  _groundPointAt(px, py, width, height) {
    if (!(width > 0) || !(height > 0)) return null;
    const nx = (px / width) * 2 - 1;
    const ny = -(py / height) * 2 + 1;
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    this._ndc.set(nx, ny);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hit = this._raycaster.ray.intersectPlane(this._plane, this._ground);
    return hit || null;
  }

  /* ────────────────────────────── Указатели мыши / touch ────────────────────────────── */

  _isInsideDom(x, y) {
    if (!this.dom || typeof this.dom.getBoundingClientRect !== 'function') return false;
    const rect = this.dom.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  _setDragging(value) {
    const next = Boolean(value);
    if (this._dragging === next) return;
    this._dragging = next;
    const fn = this.handlers.onDragStateChange;
    if (typeof fn === 'function') {
      try {
        fn(next);
      } catch (err) {
        console.error('[CameraController] onDragStateChange failed', err);
      }
    }
  }

  _capture(pointerId) {
    try {
      if (this.dom && typeof this.dom.setPointerCapture === 'function') {
        this.dom.setPointerCapture(pointerId);
      }
    } catch {
      /* синтетические события / потерянный указатель — не критично */
    }
  }

  _release(pointerId) {
    try {
      if (this.dom && typeof this.dom.releasePointerCapture === 'function') {
        this.dom.releasePointerCapture(pointerId);
      }
    } catch {
      /* ignore */
    }
  }

  _onPointerDown(event) {
    if (!this._enabled) return;
    const pointerType = event.pointerType || 'mouse';
    const isTouch = pointerType === 'touch';

    if (!isTouch) {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      const existing = this.pointers.get(event.pointerId);
      if (existing) {
        // Второй «кнопкой» при уже зажатой первой: переводим в панораму.
        if (event.button === 1 || event.button === 2) {
          existing.mode = 'pan';
          existing.button = event.button;
          existing.startX = existing.x = event.clientX;
          existing.startY = existing.y = event.clientY;
          existing.startTime = performance.now();
          existing.moved = false;
          this._capture(event.pointerId);
          this._setDragging(true);
        }
        if (event.button === 2) event.preventDefault();
        return;
      }
      this._capture(event.pointerId);
      const state = {
        id: event.pointerId,
        pointerType,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        button: event.button,
        startTime: performance.now(),
        moved: false,
        mode: event.button === 0 ? 'click' : 'pan',
      };
      this.pointers.set(event.pointerId, state);
      if (state.mode === 'pan') this._setDragging(true);
      if (event.button === 2) event.preventDefault();
      return;
    }

    // Touch / перо
    this._capture(event.pointerId);
    const state = {
      id: event.pointerId,
      pointerType,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      button: 0,
      startTime: performance.now(),
      moved: false,
      mode: 'tap',
    };
    this.pointers.set(event.pointerId, state);

    const touchCount = this._touchPointers().length;
    if (touchCount >= 2) {
      // Любое многоточие — уже не тап.
      for (const p of this._touchPointers()) p.moved = true;
      if (touchCount === 2) this._startPinch();
    }
    if (event.preventDefault) event.preventDefault();
  }

  _touchPointers() {
    const out = [];
    for (const p of this.pointers.values()) {
      if (p.pointerType === 'touch') out.push(p);
    }
    return out;
  }

  _startPinch() {
    const pts = this._touchPointers();
    if (pts.length < 2) return;
    const [a, b] = pts;
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    this.pinch = {
      ids: new Set([a.id, b.id]),
      startDist: Math.max(1, Math.hypot(dx, dy)),
      camDist: this.desiredDistance,
      lastMidX: (a.x + b.x) / 2,
      lastMidY: (a.y + b.y) / 2,
    };
  }

  _updatePinch() {
    const pinch = this.pinch;
    if (!pinch) return;
    const pts = this._touchPointers().filter((p) => pinch.ids.has(p.id));
    if (pts.length < 2) return;
    const [a, b] = pts;
    const spread = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    this.desiredDistance = clamp(
      pinch.camDist * (pinch.startDist / spread),
      MIN_DISTANCE,
      MAX_DISTANCE,
    );
    this.distanceLambda = NORMAL_LAMBDA;
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const mdx = midX - pinch.lastMidX;
    const mdy = midY - pinch.lastMidY;
    if (mdx !== 0 || mdy !== 0) {
      this._panPixels(mdx, mdy, NORMAL_LAMBDA);
      pinch.lastMidX = midX;
      pinch.lastMidY = midY;
    }
  }

  _onPointerMove(event) {
    if (!this._enabled) return;
    const state = this.pointers.get(event.pointerId);

    if (!state) {
      // Обычное наведение мыши без нажатых кнопок.
      if (event.pointerType !== 'touch') {
        const fn = this.handlers.onHoverMove;
        if (typeof fn === 'function') fn({ clientX: event.clientX, clientY: event.clientY });
      }
      return;
    }

    const prevX = state.x;
    const prevY = state.y;
    state.x = event.clientX;
    state.y = event.clientY;

    if (state.pointerType === 'touch') {
      if (this.pinch && this.pinch.ids.has(state.id)) {
        this._updatePinch();
        return;
      }
      if (!state.moved && Math.hypot(state.x - state.startX, state.y - state.startY) >= TOUCH_TAP_THRESHOLD) {
        state.moved = true;
      }
      return;
    }

    // Мышь / перо
    const dist = Math.hypot(state.x - state.startX, state.y - state.startY);
    if (!state.moved && dist >= MOUSE_CLICK_THRESHOLD) state.moved = true;

    if (state.mode === 'pan') {
      if (state.moved) {
        const dx = state.x - prevX;
        const dy = state.y - prevY;
        if (dx !== 0 || dy !== 0) this._panPixels(dx, dy, NORMAL_LAMBDA);
      }
    }
    if (event.preventDefault) event.preventDefault();
  }

  _onPointerUp(event) {
    if (!this._enabled) return;
    const state = this.pointers.get(event.pointerId);
    if (!state) return;
    this._release(event.pointerId);
    this.pointers.delete(event.pointerId);

    if (state.pointerType === 'touch') {
      if (this.pinch) {
        this.pinch.ids.delete(state.id);
        if (this.pinch.ids.size < 2) this.pinch = null;
        // Оставшиеся пальцы после пинча не должны стать тапом.
        for (const p of this._touchPointers()) p.moved = true;
        return;
      }
      if (!state.moved && performance.now() - state.startTime < TOUCH_TAP_MAX_MS && this._touchPointers().length === 0) {
        const fn = this.handlers.onClick;
        if (typeof fn === 'function') {
          fn({ clientX: state.x, clientY: state.y, source: 'touch' });
        }
      }
      return;
    }

    const wasPan = state.mode === 'pan';
    const stillHeld = this.pointers.size > 0; // другая кнопка всё ещё зажата
    const moved = state.moved || Math.hypot(state.x - state.startX, state.y - state.startY) >= MOUSE_CLICK_THRESHOLD;

    if (!moved && !stillHeld) {
      const inside = this._isInsideDom(state.x, state.y);
      if (state.button === 2) {
        if (inside) {
          const fn = this.handlers.onRightClick;
          if (typeof fn === 'function') fn({ clientX: state.x, clientY: state.y });
        }
      } else if (state.button === 0 && inside) {
        const fn = this.handlers.onClick;
        if (typeof fn === 'function') {
          fn({ clientX: state.x, clientY: state.y, source: 'mouse' });
        }
      }
    }

    if (wasPan && !stillHeld) this._setDragging(false);

    if (!stillHeld) {
      if (this._isInsideDom(state.x, state.y)) {
        const fn = this.handlers.onHoverMove;
        if (typeof fn === 'function') fn({ clientX: state.x, clientY: state.y });
      } else {
        const fn = this.handlers.onPointerLeave;
        if (typeof fn === 'function') fn();
      }
    }
  }

  _onPointerCancel(event) {
    if (!this._enabled) return;
    const state = this.pointers.get(event.pointerId);
    if (!state) return;
    this._release(event.pointerId);
    this.pointers.delete(event.pointerId);
    if (state.pointerType === 'touch') {
      if (this.pinch) {
        this.pinch.ids.delete(state.id);
        if (this.pinch.ids.size < 2) this.pinch = null;
      }
      for (const p of this._touchPointers()) p.moved = true;
      return;
    }
    if (this.pointers.size === 0) this._setDragging(false);
  }

  _onPointerLeave() {
    if (!this._enabled) return;
    if (this.pointers.size > 0) return;
    const fn = this.handlers.onPointerLeave;
    if (typeof fn === 'function') fn();
  }

  _onWheel(event) {
    if (!this._enabled) return;
    if (event.preventDefault) event.preventDefault();
    let delta = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= 120;
    delta = clamp(delta, -240, 240);
    if (delta === 0) return;

    const prev = this.desiredDistance;
    const next = clamp(prev * Math.exp(delta * 0.0011), MIN_DISTANCE, MAX_DISTANCE);
    if (next === prev) return;

    // Зум к точке под курсором: точка на земле остаётся примерно на месте.
    if (this.dom && typeof this.dom.getBoundingClientRect === 'function') {
      const rect = this.dom.getBoundingClientRect();
      const g = this._groundPointAt(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
      if (g) {
        const ratio = next / prev;
        this.desiredTarget.x = g.x + (this.desiredTarget.x - g.x) * ratio;
        this.desiredTarget.z = g.z + (this.desiredTarget.z - g.z) * ratio;
        this._clampTarget(this.desiredTarget);
      }
    }
    this.desiredDistance = next;
    this.distanceLambda = NORMAL_LAMBDA;
  }

  _onContextMenu(event) {
    if (event.preventDefault) event.preventDefault();
    return false;
  }

  /* ────────────────────────────── Клавиатура камеры ────────────────────────────── */

  _onKeyDown(event) {
    if (!this._enabled) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;

    const code = event.code;
    if (code === 'KeyQ' || code === 'KeyE') {
      if (event.preventDefault) event.preventDefault();
      if (event.repeat) return;
      this._rotateStep(code === 'KeyQ' ? -1 : 1);
      this.heldKeys.set(code, { elapsed: 0, nextRepeat: HOLD_DELAY });
      return;
    }
    if (code === 'Home') {
      if (event.preventDefault) event.preventDefault();
      this.reset();
    }
  }

  _onKeyUp(event) {
    if (!this._enabled) return;
    const code = event.code;
    if (code === 'KeyQ' || code === 'KeyE') this.heldKeys.delete(code);
  }

  _onWindowBlur() {
    this.heldKeys.clear();
    const anyPan = this._dragging;
    this.pointers.clear();
    this.pinch = null;
    if (anyPan) this._setDragging(false);
  }
}

export default CameraController;
