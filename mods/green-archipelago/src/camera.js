/**
 * GREEN ARCHIPELAGO — камера для архипелага.
 *
 * Мод не патчит файлы игры: он оборачивает методы экземпляра CameraController
 * (update, _clampTarget) и перехватывает колесо мыши в capture-фазе, чтобы:
 *   - разрешить панораму/зум дальше границ основного поля (на участки соседей);
 *   - вписать в экран любой набор островов (обзор, один сосед, пара «ты + сосед»);
 * Исходные методы аккуратно восстанавливаются при выгрузке мода.
 */
import { CAMERA_DEFAULTS } from '@/three/CameraController.js';
import {
  ISLAND_HALF_X,
  ISLAND_HALF_Z,
  NEIGHBOR_SLOTS,
  SLOT_RIGHT,
  SLOT_LEFT,
  SLOT_NEAR,
} from './config.js';

const DEG = Math.PI / 180;
const BASE_HALF_X = 15.5; // 14 + panOverscan 1.5 — как в CameraController
const BASE_HALF_Z = 10.5; // 9 + panOverscan 1.5
const FIT_MIN_DISTANCE = CAMERA_DEFAULTS.minDistance; // 11
const FIT_MAX_DISTANCE = 190;
const HEIGHT_PROBE = 1.25; // верх построек/табличек, участвует в кадрировании

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function getAncestorSlots(slotKeys) {
  const set = new Set(slotKeys || []);
  const list = [];
  if (set.has('right')) list.push(SLOT_RIGHT);
  if (set.has('left')) list.push(SLOT_LEFT);
  if (set.has('near')) list.push(SLOT_NEAR);
  return list;
}

/** Расширенные границы панорамы с учётом занятых слотов соседей. */
export function computePanBounds(slotKeys) {
  let maxX = BASE_HALF_X;
  let minX = -BASE_HALF_X;
  let maxZ = BASE_HALF_Z;
  let minZ = -BASE_HALF_Z;
  for (const s of getAncestorSlots(slotKeys)) {
    maxX = Math.max(maxX, s.x + ISLAND_HALF_X);
    minX = Math.min(minX, s.x - ISLAND_HALF_X);
    maxZ = Math.max(maxZ, s.z + ISLAND_HALF_Z);
    minZ = Math.min(minZ, s.z - ISLAND_HALF_Z);
  }
  return { minX, maxX, minZ, maxZ };
}

/**
 * Геометрия кадра: target = центр bbox выбранных островов, distance — минимальная,
 * при которой все углы островов (по высоте до HEIGHT_PROBE) помещаются в экран.
 * @param {object} cam инстанс CameraController
 * @param {Array<{x:number,z:number}>} centers
 * @param {{ marginX?: number, marginY?: number, yaw?: number, bounds?: object }} [opts]
 */
export function computeFit(cam, centers, opts = {}) {
  const list = (centers || []).filter((c) => c && Number.isFinite(c.x) && Number.isFinite(c.z));
  if (!list.length) return null;

  const bounds = opts.bounds || computePanBounds([]);
  let bx0 = Infinity;
  let bx1 = -Infinity;
  let bz0 = Infinity;
  let bz1 = -Infinity;
  for (const c of list) {
    bx0 = Math.min(bx0, c.x - ISLAND_HALF_X);
    bx1 = Math.max(bx1, c.x + ISLAND_HALF_X);
    bz0 = Math.min(bz0, c.z - ISLAND_HALF_Z);
    bz1 = Math.max(bz1, c.z + ISLAND_HALF_Z);
  }
  const tx = clamp((bx0 + bx1) / 2, bounds.minX, bounds.maxX);
  const tz = clamp((bz0 + bz1) / 2, bounds.minZ, bounds.maxZ);

  const yaw = Number.isFinite(opts.yaw) ? opts.yaw : cam.desiredYaw;
  const elev = Number.isFinite(cam.elevation) ? cam.elevation : CAMERA_DEFAULTS.elevation;
  const fov = (Number.isFinite(cam.fov) ? cam.fov : CAMERA_DEFAULTS.fov) * DEG;
  const aspect = Math.max(0.4, (cam.viewW || 16) / Math.max(1, cam.viewH || 9));
  const tanHalf = Math.tan(fov / 2);
  // Поля с запасом под HUD: слева панель «Поля соперников», справа — «Технологии»,
  // сверху — таблица гонки, снизу — док строительства.
  const kx = Math.max(0.08, tanHalf * aspect * (opts.marginX ?? 0.62));
  const ky = Math.max(0.08, tanHalf * (opts.marginY ?? 0.78));

  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const se = Math.sin(elev);
  const ce = Math.cos(elev);

  // Базис камеры (как в CameraController._apply): камера смотрит из (sin yaw, cos yaw) на target.
  const fx = -ce * sy;
  const fy = -se;
  const fz = -ce * cy;
  const ux = -se * sy;
  const uy = ce;
  const uz = -se * cy;

  let need = FIT_MIN_DISTANCE;
  const corners = [];
  for (const c of list) {
    for (const dx of [-ISLAND_HALF_X, ISLAND_HALF_X]) {
      for (const dz of [-ISLAND_HALF_Z, ISLAND_HALF_Z]) {
        corners.push([c.x + dx, 0, c.z + dz]);
        corners.push([c.x + dx, HEIGHT_PROBE, c.z + dz]);
      }
    }
  }
  for (const [px, py, pz] of corners) {
    const vx = px - tx;
    const vy = py;
    const vz = pz - tz;
    const xc = vx * cy - vz * sy; // dot(V, right), right = (cos yaw, 0, -sin yaw)
    const yc = vx * ux + vy * uy + vz * uz; // dot(V, up)
    const fd = vx * fx + vy * fy + vz * fz; // dot(V, forward)
    need = Math.max(need, Math.abs(xc) / kx - fd, Math.abs(yc) / ky - fd);
  }
  const distance = clamp(Math.ceil(need), FIT_MIN_DISTANCE, FIT_MAX_DISTANCE);
  return { targetX: tx, targetZ: tz, distance, yaw };
}

/** Центры островов по списку целей: 'main' | 'right' | 'left' | 'near'. */
export function centersForTargets(targets) {
  const out = [];
  for (const t of targets || []) {
    if (t === 'main') {
      out.push({ x: 0, z: 0 });
    } else {
      const def = NEIGHBOR_SLOTS.find((s) => s.key === t);
      if (def) out.push({ x: def.x, z: def.z });
    }
  }
  return out;
}

/**
 * Ассистент камеры: оборачивает cam-методы, следит за колесом и умеет вписывать виды.
 */
export class CameraAssistant {
  /**
   * @param {{ getCam: () => any, getSlotKeys: () => string[] }} opts
   */
  constructor({ getCam, getSlotKeys }) {
    this.getCam = getCam;
    this.getSlotKeys = getSlotKeys || (() => []);
    this._installed = new WeakSet();
    this._wheelHandler = null;
    this._onWheelBound = (e) => this._onWheel(e);
  }

  /** Установить обёртки на текущий cam (идемпотентно). */
  ensureInstalled() {
    const cam = this.getCam ? this.getCam() : null;
    if (!cam || !cam.camera || this._installed.has(cam)) return cam;
    this._installed.add(cam);

    cam.__gaOrigUpdate = cam.update.bind(cam);
    cam.__gaOrigClampTarget = cam._clampTarget.bind(cam);
    cam.__gaMaxDistance = CAMERA_DEFAULTS.maxDistance;
    cam.__gaOrigPanPixels = cam._panPixels ? cam._panPixels.bind(cam) : null;

    cam._clampTarget = (v) => {
      const b = computePanBounds(this.getSlotKeys());
      v.x = clamp(v.x, b.minX, b.maxX);
      v.z = clamp(v.z, b.minZ, b.maxZ);
      return v;
    };

    // Полностью заменяем update, а не вызываем оригинал + доводку: оригинальный
    // update каждый кадр зажимает target в старые границы [−15.5..15.5], из-за чего
    // при взгляде на соседа target дёргался между старым и новым clamp (тряска).
    // Здесь та же логика сглаживания, что и в CameraController.update, но с
    // расширенными границами панорамы архипелага.
    cam.update = (dt) => {
      if (!cam._enabled) return;
      const step = clamp(Number(dt) || 0, 0, 0.05);
      if (typeof cam._updateHeldKeys === 'function') cam._updateHeldKeys(step);

      const tLambda = cam._dragging ? 24 : Number(cam.targetLambda) || 10;
      const t = cam.target;
      const d = cam.desiredTarget;
      const kt = 1 - Math.exp(-tLambda * step);
      t.x += (d.x - t.x) * kt;
      t.y += (d.y - t.y) * kt;
      t.z += (d.z - t.z) * kt;

      const ky = 1 - Math.exp(-(Number(cam.yawLambda) || 10) * step);
      cam.yaw += (cam.desiredYaw - cam.yaw) * ky;
      const kd = 1 - Math.exp(-(Number(cam.distanceLambda) || 10) * step);
      cam.distance += (cam.desiredDistance - cam.distance) * kd;

      // Держим цель в пределах архипелага (а не только основного поля).
      const b = computePanBounds(this.getSlotKeys());
      d.x = clamp(d.x, b.minX, b.maxX);
      d.z = clamp(d.z, b.minZ, b.maxZ);
      t.x = clamp(t.x, b.minX, b.maxX);
      t.z = clamp(t.z, b.minZ, b.maxZ);

      const twoPi = Math.PI * 2;
      if (cam.yaw > Math.PI * 2.5) {
        cam.yaw -= twoPi;
        cam.desiredYaw -= twoPi;
      } else if (cam.yaw < -Math.PI * 2.5) {
        cam.yaw += twoPi;
        cam.desiredYaw += twoPi;
      }
      cam._apply();
    };

    if (!this._wheelHandler) {
      this._wheelHandler = (e) => this._onWheelBound(e);
      window.addEventListener('wheel', this._wheelHandler, { capture: true, passive: false });
    }
    return cam;
  }

  /** Снять обёртки (при выгрузке мода или перед dispose). */
  uninstall() {
    if (this._wheelHandler) {
      window.removeEventListener('wheel', this._wheelHandler, { capture: true });
      this._wheelHandler = null;
    }
    const cam = this.getCam ? this.getCam() : null;
    if (cam && this._installed.has(cam)) {
      if (cam.__gaOrigUpdate) cam.update = cam.__gaOrigUpdate;
      if (cam.__gaOrigClampTarget) cam._clampTarget = cam.__gaOrigClampTarget;
      cam.__gaMaxDistance = null;
      this._installed.delete(cam);
    }
  }

  /** Максимальная дистанция зума: 60 без соседей, до 190 с архипелагом. */
  _maxDistance(slotKeys) {
    const has = slotKeys && slotKeys.length > 0;
    return has ? 190 : CAMERA_DEFAULTS.maxDistance;
  }

  _onWheel(event) {
    const cam = this.getCam ? this.getCam() : null;
    if (!cam || !cam._enabled || !cam.dom) return;
    if (event.target !== cam.dom) return;
    if (event.ctrlKey) return; // ctrl+wheel — масштаб страницы, не трогаем

    let delta = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= 120;
    delta = clamp(delta, -240, 240);
    if (delta === 0) return;

    const slotKeys = this.getSlotKeys();
    const maxDist = this._maxDistance(slotKeys);
    // Не перехватываем, если зум всё равно упрётся в старый предел 60 без соседей.
    if (!slotKeys.length) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    const prev = cam.desiredDistance;
    let next = clamp(prev * Math.exp(delta * 0.0011), CAMERA_DEFAULTS.minDistance, maxDist);
    // Плавно подтягиваем предел вниз, если все соседи ушли.
    if (prev > maxDist) next = maxDist;
    if (next === prev) return;

    if (typeof cam._groundPointAt === 'function' && cam.dom && typeof cam.dom.getBoundingClientRect === 'function') {
      const rect = cam.dom.getBoundingClientRect();
      const g = cam._groundPointAt(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
      if (g) {
        const ratio = next / prev;
        cam.desiredTarget.x = g.x + (cam.desiredTarget.x - g.x) * ratio;
        cam.desiredTarget.z = g.z + (cam.desiredTarget.z - g.z) * ratio;
        cam._clampTarget(cam.desiredTarget);
      }
    }
    cam.desiredDistance = next;
    cam.distanceLambda = 10;
  }

  /**
   * Плавно вписать в кадр выбранные цели.
   * @param {string[]} targets 'main' | 'right' | 'left' | 'near'
   * @param {{ forceYaw?: number, immediate?: boolean, marginX?: number, marginY?: number }} [opts]
   */
  fit(targets, opts = {}) {
    const cam = this.ensureInstalled();
    if (!cam || !cam._enabled) return null;
    const centers = centersForTargets(targets);
    if (!centers.length) return null;
    const bounds = computePanBounds(this.getSlotKeys());
    // Если предыдущая дистанция большая — возвращаем базовый изометрический угол.
    const baseYaw = CAMERA_DEFAULTS.yaw;
    const yawNow = cam.desiredYaw;
    const yawAligned = Math.abs(Math.sin(yawNow - baseYaw)) < 1e-6 && Math.abs(Math.cos(yawNow - baseYaw)) > 0.5;
    const yaw = Number.isFinite(opts.forceYaw) ? opts.forceYaw : yawAligned ? yawNow : baseYaw;
    const fit = computeFit(cam, centers, { ...opts, yaw, bounds });
    if (!fit) return null;

    cam.desiredTarget.set(fit.targetX, 0, fit.targetZ);
    cam.desiredDistance = fit.distance;
    const twoPi = Math.PI * 2;
    cam.desiredYaw = yaw + Math.round((cam.yaw - yaw) / twoPi) * twoPi;
    cam.targetLambda = 6.5;
    cam.yawLambda = 7;
    cam.distanceLambda = 6.5;
    if (opts.immediate) {
      cam.target.copy(cam.desiredTarget);
      cam.distance = cam.desiredDistance;
      cam.yaw = cam.desiredYaw;
      cam._apply();
    }
    return fit;
  }
}

export default CameraAssistant;
