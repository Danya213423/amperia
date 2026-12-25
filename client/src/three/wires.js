import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tileToWorld, WIRE_POLE_HEIGHT, WIRE_SAG } from './layout.js';
import { COLS, ROWS, CITY_TILES, getWirePathTiles } from '@shared/map.js';
import { getNode } from '@shared/engine.js';
import {
  SCENE_COLORS,
  createGlowTexture,
  disposeObject,
  seededRandom,
  std,
} from './materials.js';

/**
 * Слой кабелей (ЛЭП) для 3D-сцены АМПЕРИИ.
 *
 * Для каждого кабеля из player.wires строит группу `wire:<id>` в parentGroup:
 *  - 1–3 проводника (TubeGeometry по CatmullRomCurve3) с провисанием WIRE_SAG,
 *    подъёмом от центра узла и посадкой на изоляторы опор;
 *  - опоры (тёмная сталь, бетонное основание, траверсы, изоляторы) на изломах
 *    трассы и примерно каждые 3–4 клетки; высота опоры WIRE_POLE_HEIGHT;
 *  - невидимый хит-прокси (tube r≈0.115) для raycast;
 *  - 2–3 аддитивных спрайта-импульса, бегущих по кривой при наличии потока.
 *
 * Пикинг: группа, все видимые меши кабеля и хит-прокси имеют
 * `userData = { kind: 'wire', id: wireId }`. Спрайты импульсов и превью
 * имеют `raycast = () => {}` и kind 'wirePulse' / 'wirePreview'.
 */
export class WireLayer {
  /**
   * @param {THREE.Object3D} parentGroup группа сцены (мир), куда добавляются кабели
   */
  constructor(parentGroup) {
    if (!parentGroup) throw new Error('WireLayer: parentGroup is required');
    this.parent = parentGroup;

    /** @type {Map<string, object>} */
    this._wires = new Map();
    /** @type {object|null} последний player из sync (нужен setPreview) */
    this._player = null;
    /** @type {string|null} */
    this._selectedId = null;

    /** @type {object|null} */
    this._preview = null;
    /** @type {string|null} */
    this._previewKey = null;
    /** @type {{ fromNodeId: string, toTile: {x:number,y:number}, valid: boolean }|null} */
    this._previewReq = null;

    this._t = 0;
    this._disposed = false;
    this._pulseTex = null;
  }

  /* ─────────────────────────── Публичный API ─────────────────────────── */

  /**
   * Синхронизация с состоянием игрока. Вызывается 5–10 Гц.
   * Пересобирает только новые/изменившиеся кабели (a, b, level, status и
   * занятость клеток опор зданиями), удаляет пропавшие.
   *
   * @param {object} player snapshot.self
   * @param {{ selectedId?: string|null }} [opts]
   */
  sync(player, { selectedId = null } = {}) {
    if (this._disposed) return;
    this._player = player || null;
    this._selectedId = selectedId || null;

    const wires = player && player.wires ? player.wires : null;
    if (!player || !wires) {
      for (const id of [...this._wires.keys()]) this._removeEntry(id);
      if (this._previewReq) this.setPreview(this._previewReq); // скроет превью без player
      return;
    }

    // Узлы компонент с реально доставляемой мощностью.
    const activeNodes = new Set();
    const comps = player.power && Array.isArray(player.power.components) ? player.power.components : [];
    for (const comp of comps) {
      if (!comp || !(Number(comp.deliveredKw) > 0.05) || !Array.isArray(comp.nodeIds)) continue;
      for (const nodeId of comp.nodeIds) activeNodes.add(nodeId);
    }
    // Кабели-узкие места: загружены под завязку и мешают продать доступную энергию → красные.
    const wireLoads = player.power && player.power.wireLoads && typeof player.power.wireLoads === 'object'
      ? player.power.wireLoads
      : {};

    // Клетки, занятые зданиями и городами: там опоры не ставим.
    const blocked = new Set();
    for (const c of CITY_TILES) blocked.add(`${c.x},${c.y}`);
    if (player.buildings) {
      for (const b of Object.values(player.buildings)) {
        if (b && Number.isFinite(b.x) && Number.isFinite(b.y)) blocked.add(`${b.x},${b.y}`);
      }
    }

    const seen = new Set();
    for (const [rawId, wire] of Object.entries(wires)) {
      if (!wire) continue;
      const id = wire.id || rawId;
      const nodeA = getNode(player, wire.a);
      const nodeB = getNode(player, wire.b);
      if (!nodeA || !nodeB || !nodeA.tile || !nodeB.tile) {
        this._removeEntry(id);
        continue;
      }
      if (nodeA.tile.x === nodeB.tile.x && nodeA.tile.y === nodeB.tile.y) {
        this._removeEntry(id);
        continue;
      }

      const level = normalizeLevel(wire.level);
      const status = wire.status || 'ready';
      const route = planRoute(nodeA.tile, nodeB.tile, blocked);
      const key = `${wire.a}|${wire.b}|${level}|${status}|${route.occBits}`;
      const active = activeNodes.has(wire.a) && activeNodes.has(wire.b);
      const selected = id === this._selectedId;
      const needsUpgrade = Boolean(wireLoads[id] && wireLoads[id].needsUpgrade);

      seen.add(id);
      let entry = this._wires.get(id);
      if (entry && entry.key === key) {
        // Геометрия не меняется — только состояние/анимация.
        entry.active = active;
        entry.selected = selected;
        entry.upgrading = status === 'upgrading';
        entry.needsUpgrade = needsUpgrade;
        continue;
      }

      if (entry) this._removeEntry(id, false);
      entry = this._createEntry({ id, wire, level, status, key, active, selected, needsUpgrade, route });
      this._wires.set(id, entry);
    }

    for (const id of [...this._wires.keys()]) {
      if (!seen.has(id)) this._removeEntry(id);
    }

    // Сразу применяем цвета/импульсы, не дожидаясь update().
    this._animateWires(this._t);

    // Если превью открыто, перепроверяем его по свежему player (узел мог исчезнуть).
    if (this._previewReq) this.setPreview(this._previewReq);
  }

  /**
   * Подсветить выбранный кабель (или снять выбор). Без пересборки геометрии.
   * @param {string|null} id
   */
  setSelected(id) {
    if (this._disposed) return;
    this._selectedId = id || null;
    for (const entry of this._wires.values()) {
      entry.selected = entry.id === this._selectedId;
    }
    this._animateWires(this._t);
  }

  /**
   * Превью будущего кабеля по L-трассе.
   * @param {null | { fromNodeId: string, toTile: {x:number,y:number}, valid: boolean }} preview
   */
  setPreview(preview) {
    if (this._disposed) return;
    if (!preview || !preview.fromNodeId || !preview.toTile) {
      this._hidePreview();
      return;
    }
    this._previewReq = {
      fromNodeId: preview.fromNodeId,
      toTile: { x: preview.toTile.x, y: preview.toTile.y },
      valid: Boolean(preview.valid),
    };
    const tx = Math.round(Number(preview.toTile.x));
    const ty = Math.round(Number(preview.toTile.y));
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || tx < -1 || tx > COLS || ty < -1 || ty > ROWS) {
      this._hidePreview();
      return;
    }
    const node = this._player ? getNode(this._player, preview.fromNodeId) : null;
    if (!node || !node.tile) {
      this._hidePreview();
      return;
    }
    const fx = node.tile.x;
    const fy = node.tile.y;
    const valid = Boolean(preview.valid);
    const key = `${preview.fromNodeId}|${fx},${fy}|${tx},${ty}|${valid ? 1 : 0}`;
    if (key === this._previewKey && this._preview) return;

    this._disposePreview();
    this._previewKey = key;
    this._preview = this._buildPreview({ x: fx, y: fy }, { x: tx, y: ty }, valid);

    // Сразу выставляем маркеры/прозрачность на текущем времени.
    this._animatePreview(this._t);
  }

  /**
   * Анимация: импульсы, пульсация улучшения/выбора, превью.
   * @param {number} t секунды
   * @param {number} [_dt]
   */
  update(t, dt) {
    if (this._disposed) return;
    const time = Number.isFinite(t) ? t : this._t;
    this._t = time;
    this._animateWires(time);
    this._animatePreview(time);
  }

  /** Удалить все кабели и превью, освободить ресурсы. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const entry of this._wires.values()) disposeGroup(entry.group);
    this._wires.clear();
    if (this._preview) disposeGroup(this._preview.group);
    this._preview = null;
    this._previewKey = null;
    this._previewReq = null;
    this._player = null;
    this._selectedId = null;
  }

  /* ─────────────────────────── Сборка кабеля ─────────────────────────── */

  _getPulseTexture() {
    if (!this._pulseTex) this._pulseTex = createGlowTexture(PULSE_TEX_HEX);
    return this._pulseTex;
  }

  _removeEntry(id, removeFromMap = true) {
    const entry = this._wires.get(id);
    if (!entry) return;
    if (removeFromMap) this._wires.delete(id);
    disposeGroup(entry.group);
  }

  _createEntry({ id, wire, level, status, key, active, selected, needsUpgrade = false, route }) {
    const { path, n, poles, tileA, tileB } = route;
    const group = new THREE.Group();
    group.name = `wire:${id}`;
    group.userData = { kind: 'wire', id };

    const wireUserData = { kind: 'wire', id };

    // Уровень 1–3: 1 жила, 4–5: 2 жилы, 6–7: 3 жилы. Толщина растёт с уровнем.
    const offsets =
      level >= 6 ? [-0.12, 0, 0.12] : level >= 4 ? [-0.085, 0.085] : [0];
    const radius = 0.017 + 0.0042 * (level - 1);

    const anchors = buildAnchors(path, poles);

    /* ── Опоры (тёмная сталь, траверсы, изоляторы) ── */
    if (poles.length > 0) {
      const maxAbs = offsets.reduce((m, o) => Math.max(m, Math.abs(o)), 0);
      const armHalf = Math.max(0.115, maxAbs + 0.085);
      const parts = { base: [], shaft: [], arm: [], insulator: [] };
      for (const a of anchors) {
        if (!a.isNode) addPoleParts(parts, a, armHalf, offsets);
      }

      const shaftMat = std(0x334247, { roughness: 0.5, metalness: 0.62 });
      const armMat = std(0x5a6a6e, { roughness: 0.46, metalness: 0.6 });
      const insMat = std(0xe3dcc7, { roughness: 0.32, metalness: 0.04 });
      const baseMat = std(0x3f4c4e, { roughness: 0.86, metalness: 0.06 });

      const addMerged = (list, mat, castShadow) => {
        const geo = mergeParts(list);
        if (!geo) return;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = wireUserData;
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        group.add(mesh);
      };
      addMerged(parts.base, baseMat, true);
      addMerged(parts.shaft, shaftMat, true);
      addMerged(parts.arm, armMat, true);
      addMerged(parts.insulator, insMat, false);
    }

    /* ── Проводники (гладкие трубки по кривым с провисанием) ── */
    const cableMat = new THREE.MeshStandardMaterial({
      color: COL_CABLE_IDLE.clone(),
      roughness: 0.42,
      metalness: 0.55,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });

    const tubularSegments = Math.max(16, Math.min(112, Math.round(n * 7 + poles.length * 3 + 6)));
    const curves = [];
    for (let k = 0; k < offsets.length; k += 1) {
      const pts = buildConductorPoints(anchors, offsets[k]);
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
      curves.push(curve);
      const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, 6, false);
      const mesh = new THREE.Mesh(geo, cableMat);
      mesh.userData = wireUserData;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
    }
    const flowCurve = curves[Math.floor(curves.length / 2)];

    /* ── Невидимый хит-прокси для raycast ── */
    const proxyMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    const proxyGeo = new THREE.TubeGeometry(
      flowCurve,
      Math.max(10, Math.min(60, n * 4 + 6)),
      0.115,
      4,
      false,
    );
    const proxy = new THREE.Mesh(proxyGeo, proxyMat);
    proxy.renderOrder = -1;
    proxy.userData = wireUserData;
    proxy.castShadow = false;
    proxy.receiveShadow = false;
    group.add(proxy);

    /* ── Импульсы потока (аддитивные спрайты) ── */
    const pulseCount = level >= 4 ? 3 : 2;
    const pulseMat = new THREE.SpriteMaterial({
      map: this._getPulseTexture(),
      color: 0xfff4d6,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const seed = hashString(String(id));
    const seedPhase = (seed % 6283) / 1000;
    const pulses = [];
    for (let p = 0; p < pulseCount; p += 1) {
      const rnd = seededRandom(((seed + p * 7919 + 13) >>> 0) || 1);
      const phase = (rnd() + p / pulseCount) % 1;
      const speed = Math.min(0.5, 0.32 + level * 0.008 + rnd() * 0.1);
      const baseSize = (0.28 + level * 0.02) * (0.9 + rnd() * 0.2);
      const sprite = new THREE.Sprite(pulseMat);
      sprite.scale.set(baseSize, baseSize, 1);
      sprite.visible = false;
      sprite.renderOrder = 12;
      sprite.raycast = () => {};
      sprite.userData = { kind: 'wirePulse' };
      let u0 = (phase + this._t * speed) % 1;
      if (u0 < 0) u0 += 1;
      flowCurve.getPointAt(u0, sprite.position);
      group.add(sprite);
      pulses.push({ sprite, phase, speed, baseSize });
    }

    this.parent.add(group);

    return {
      id,
      key,
      group,
      level,
      status,
      upgrading: status === 'upgrading',
      active,
      selected,
      needsUpgrade,
      cableMat,
      pulseMat,
      pulses,
      curve: flowCurve,
      proxy,
      seedPhase,
    };
  }

  /* ─────────────────────────── Анимация ─────────────────────────── */

  _animateWires(t) {
    for (const e of this._wires.values()) {
      const mat = e.cableMat;
      const levelK = (e.level - 1) / 6;

      if (e.needsUpgrade) {
        // Кабель-узкое место: горит красным и пульсирует — просит улучшения.
        const k = 0.5 + 0.5 * Math.sin(t * 5.6 + e.seedPhase * 2.0);
        mat.color.copy(COL_CABLE_OVERLOAD);
        mat.emissive.copy(COL_EMISSIVE_OVERLOAD);
        mat.emissiveIntensity = 1.2 + 0.85 * k;
        e.pulseMat.color.setHex(PULSE_OVERLOAD_HEX);
      } else if (e.selected) {
        // Выбранный кабель — ярко-янтарный с лёгкой пульсацией.
        e.pulseMat.color.setHex(PULSE_NORMAL_HEX);
        mat.color.copy(COL_SELECTED);
        mat.emissive.copy(COL_EMISSIVE_SELECTED);
        mat.emissiveIntensity = 1.55 + 0.35 * Math.sin(t * 4.6 + e.seedPhase * 2.0);
      } else if (e.upgrading) {
        // Улучшение — пульсация янтарным/зелёным.
        e.pulseMat.color.setHex(PULSE_NORMAL_HEX);
        const k = 0.5 + 0.5 * Math.sin(t * 4.2 + e.seedPhase * 2.0);
        mat.color.copy(COL_CABLE_ACTIVE).lerp(COL_CABLE_UPGRADE, 0.2 + 0.65 * k);
        mat.emissive.copy(COL_EMISSIVE_AMBER).lerp(COL_EMISSIVE_GREEN, k);
        mat.emissiveIntensity = 0.72 + 0.6 * k;
      } else if (e.active) {
        // Под напряжением — тёплый медный отблеск, ярче с уровнем.
        e.pulseMat.color.setHex(PULSE_NORMAL_HEX);
        mat.color.copy(COL_CABLE_ACTIVE);
        mat.emissive.copy(COL_EMISSIVE_ACTIVE);
        mat.emissiveIntensity = 0.38 + 0.34 * levelK;
      } else {
        // Без потока — тёмный кабель.
        e.pulseMat.color.setHex(PULSE_NORMAL_HEX);
        mat.color.copy(COL_CABLE_IDLE);
        mat.emissive.copy(COL_EMISSIVE_IDLE);
        mat.emissiveIntensity = 0;
      }

      const showPulses = e.active && e.pulses.length > 0;
      e.pulseMat.opacity = 0.8 + 0.14 * Math.sin(t * 5.2 + e.seedPhase * 3.0);
      for (const p of e.pulses) {
        if (!showPulses) {
          p.sprite.visible = false;
          continue;
        }
        p.sprite.visible = true;
        let u = (t * p.speed + p.phase) % 1;
        if (u < 0) u += 1;
        e.curve.getPointAt(u, p.sprite.position);
        const sc = p.baseSize * (0.9 + 0.12 * Math.sin(t * 7.0 + p.phase * 12.0));
        p.sprite.scale.set(sc, sc, 1);
      }
    }
  }

  _animatePreview(t) {
    const pv = this._preview;
    if (!pv) return;
    const pulse = Math.sin(t * 4.4);
    pv.dotMat.opacity = 0.82 + 0.14 * pulse;
    if (pv.tubeMat) pv.tubeMat.opacity = 0.36 + 0.14 * Math.sin(t * 4.4 + 0.8);

    if (pv.curve) {
      for (const d of pv.dots) {
        let u = (t * 0.55 + d.offset) % 1;
        if (u < 0) u += 1;
        pv.curve.getPointAt(u, d.sprite.position);
      }
      if (pv.endSprite) pv.curve.getPointAt(1, pv.endSprite.position);
    }
    if (pv.endSprite) {
      const s = pv.endBase * (1 + 0.14 * Math.sin(t * 5.2));
      pv.endSprite.scale.set(s, s, 1);
    }
  }

  /* ─────────────────────────── Превью ─────────────────────────── */

  _hidePreview() {
    this._previewKey = null;
    this._previewReq = null;
    this._disposePreview();
  }

  _disposePreview() {
    if (this._preview) {
      disposeGroup(this._preview.group);
      this._preview = null;
    }
  }

  _buildPreview(fromTile, toTile, valid) {
    const group = new THREE.Group();
    group.name = 'wire:preview';
    group.userData = { kind: 'wirePreview' };

    const color = valid ? SCENE_COLORS.amber : SCENE_COLORS.red;
    const glowTex = createGlowTexture(valid ? PULSE_TEX_HEX : PREVIEW_RED_HEX);
    const dotMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    const path = getWirePathTiles(fromTile, toTile);
    const n = path.length - 1;
    let curve = null;
    let tubeMat = null;
    const dots = [];

    if (n >= 1) {
      const p0 = tileToWorld(fromTile.x, fromTile.y, POLE_Y);
      const p1 = tileToWorld(toTile.x, toTile.y, POLE_Y);
      const anchors = [
        { idx: 0, x: p0.x, z: p0.z, nx: 0, nz: 0, isNode: true },
        { idx: n, x: p1.x, z: p1.z, nx: 0, nz: 0, isNode: true },
      ];
      curve = new THREE.CatmullRomCurve3(buildConductorPoints(anchors, 0), false, 'centripetal', 0.5);

      tubeMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const tubeGeo = new THREE.TubeGeometry(
        curve,
        Math.max(14, Math.min(140, Math.round(n * 8) + 8)),
        0.032,
        6,
        false,
      );
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      tube.renderOrder = 6;
      tube.raycast = () => {};
      tube.userData = { kind: 'wirePreview' };
      group.add(tube);

      const count = Math.max(4, Math.min(16, Math.round(n / 0.8) + 1));
      for (let i = 0; i < count; i += 1) {
        const sprite = new THREE.Sprite(dotMat);
        const size = 0.17 + (i % 2) * 0.035;
        sprite.scale.set(size, size, 1);
        sprite.renderOrder = 8;
        sprite.raycast = () => {};
        sprite.userData = { kind: 'wirePreview' };
        const offset = i / count;
        curve.getPointAt(offset, sprite.position);
        group.add(sprite);
        dots.push({ sprite, offset });
      }
    }

    // Маркер цели (в т.ч. для вырожденного маршрута from === to).
    const endBase = valid ? 0.6 : 0.52;
    const endSprite = new THREE.Sprite(dotMat);
    endSprite.scale.set(endBase, endBase, 1);
    if (curve) curve.getPointAt(1, endSprite.position);
    else endSprite.position.copy(tileToWorld(toTile.x, toTile.y, NODE_ATTACH_Y));
    endSprite.renderOrder = 9;
    endSprite.raycast = () => {};
    endSprite.userData = { kind: 'wirePreview' };
    group.add(endSprite);

    this.parent.add(group);
    return { group, curve, tubeMat, dotMat, dots, endSprite, endBase, n, valid };
  }
}

/* ─────────────────────────── Константы ─────────────────────────── */

const POLE_Y = WIRE_POLE_HEIGHT; // 1.35
const NODE_ATTACH_Y = 1.0; // высота выхода кабеля из центра узла
const ARM_Y = POLE_Y - 0.125; // высота траверсы (1.225)
const PULSE_TEX_HEX = '#FFD76A';
const PREVIEW_RED_HEX = '#FF5D4F';
const PULSE_NORMAL_HEX = 0xfff4d6;
const PULSE_OVERLOAD_HEX = 0xff6f57;

// Константные цвета (только читаются через copy/lerp в материалы).
const COL_CABLE_IDLE = new THREE.Color(0x4a4038);
const COL_CABLE_ACTIVE = new THREE.Color(0xa66a32);
const COL_CABLE_UPGRADE = new THREE.Color(0x3f9a68);
const COL_CABLE_OVERLOAD = new THREE.Color(0xff3b2f);
const COL_SELECTED = new THREE.Color(0xffc43d);
const COL_EMISSIVE_IDLE = new THREE.Color(0x000000);
const COL_EMISSIVE_ACTIVE = new THREE.Color(0xffb43c);
const COL_EMISSIVE_SELECTED = new THREE.Color(0xffa11f);
const COL_EMISSIVE_AMBER = new THREE.Color(0xffb43c);
const COL_EMISSIVE_GREEN = new THREE.Color(0x57e089);
const COL_EMISSIVE_OVERLOAD = new THREE.Color(0xff2d20);

/* ─────────────────────────── Хелперы ─────────────────────────── */

function normalizeLevel(value) {
  const n = Math.round(Number(value) || 1);
  return Math.max(1, Math.min(7, n));
}

/** Детерминированный 32-битный хеш строки (id кабеля). */
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Индексы клеток трассы, где ставим опоры: излом + примерно каждые 3–4 клетки.
 * Возвращает только внутренние индексы (1..n-1).
 */
function candidatePoleIndices(n, bendIndex) {
  const set = new Set();
  if (n <= 1) return [];
  const spans = Math.max(1, Math.round(n / 3.5));
  for (let i = 1; i < spans; i += 1) {
    const idx = Math.round((i * n) / spans);
    if (idx > 0 && idx < n) set.add(idx);
  }
  if (bendIndex > 0 && bendIndex < n) {
    for (const p of [...set]) {
      if (Math.abs(p - bendIndex) <= 1) set.delete(p);
    }
    set.add(bendIndex);
  }
  // Подчистить слишком длинные пролёты (> 4 клеток) после удаления/добавления излома.
  for (let guard = 0; guard < 8; guard += 1) {
    const sorted = [0, ...[...set].filter((v) => v > 0 && v < n).sort((a, b) => a - b), n];
    let changed = false;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      if (sorted[i + 1] - sorted[i] > 4) {
        const mid = Math.round((sorted[i] + sorted[i + 1]) / 2);
        if (mid > sorted[i] && mid < sorted[i + 1] && !set.has(mid)) {
          set.add(mid);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Прямой 4-клеточный пролёт без излома — одна опора посередине.
  if (n === 4 && set.size === 0) set.add(2);
  return [...set].filter((v) => v > 0 && v < n).sort((a, b) => a - b);
}

/**
 * План трассы: клетки L-пути, кандидаты опор и битовая строка занятости
 * клеток опор (входит в ключ пересборки).
 */
function planRoute(tileA, tileB, blocked) {
  const path = getWirePathTiles(tileA, tileB);
  const n = path.length - 1;
  const dx = Math.abs(tileB.x - tileA.x);
  const dy = Math.abs(tileB.y - tileA.y);
  const bend = dx > 0 && dy > 0 ? dx : 0;
  const candidates = candidatePoleIndices(n, bend);
  let occBits = '';
  const poles = [];
  for (const idx of candidates) {
    const occupied = blocked.has(`${path[idx].x},${path[idx].y}`);
    occBits += occupied ? '1' : '0';
    if (!occupied) poles.push(idx);
  }
  return { path, n, poles, occBits, tileA, tileB };
}

/**
 * Опорные точки трассы: узлы на концах (смещение 0) и опоры внутри.
 * Для каждой опоры normal — биссектриса перпендикуляров соседних пролётов
 * (направление траверсы); у прямых опор это просто перпендикуляр к линии.
 */
function buildAnchors(path, poles) {
  const anchors = [];
  const last = path.length - 1;
  const makeNode = (idx) => {
    const p = tileToWorld(path[idx].x, path[idx].y, POLE_Y);
    return { idx, x: p.x, z: p.z, nx: 0, nz: 0, isNode: true };
  };
  anchors.push(makeNode(0));
  for (const idx of poles) {
    const cur = tileToWorld(path[idx].x, path[idx].y, POLE_Y);
    const prev = tileToWorld(path[idx - 1].x, path[idx - 1].y, POLE_Y);
    const next = tileToWorld(path[idx + 1].x, path[idx + 1].y, POLE_Y);
    let ix = cur.x - prev.x;
    let iz = cur.z - prev.z;
    const il = Math.hypot(ix, iz) || 1;
    ix /= il;
    iz /= il;
    let ox = next.x - cur.x;
    let oz = next.z - cur.z;
    const ol = Math.hypot(ox, oz) || 1;
    ox /= ol;
    oz /= ol;
    // Правое перпендикулярное направление в XZ: (dz, -dx).
    let bx = iz + oz;
    let bz = -ix - ox;
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-4) {
      bx = oz;
      bz = -ox;
    } else {
      bx /= bl;
      bz /= bl;
    }
    anchors.push({ idx, x: cur.x, z: cur.z, nx: bx, nz: bz, isNode: false });
  }
  anchors.push(makeNode(last));
  return anchors;
}

/**
 * Точки проводника для CatmullRomCurve3.
 * Внутри пролёта: линейное XZ между опорами со смещением `lateral`,
 * провисание `WIRE_SAG` (4u(1-u)) и быстрый подъём от центра узла к высоте опоры.
 * @param {Array<object>} anchors
 * @param {number} lateral боковое смещение жилы относительно оси трассы
 */
function buildConductorPoints(anchors, lateral) {
  const pts = [];
  const STEPS = 5;
  for (let s = 0; s < anchors.length - 1; s += 1) {
    const A = anchors[s];
    const B = anchors[s + 1];
    const spanTiles = Math.max(1, B.idx - A.idx);
    const sag = WIRE_SAG * Math.min(1.2, Math.max(0.5, spanTiles / 3.5));
    const riseFrac = Math.min(0.32, 0.5 / spanTiles);
    const ax = A.x + A.nx * lateral;
    const az = A.z + A.nz * lateral;
    const bx = B.x + B.nx * lateral;
    const bz = B.z + B.nz * lateral;
    const startK = s === 0 ? 0 : 1;
    for (let k = startK; k <= STEPS; k += 1) {
      const u = k / STEPS;
      const inv = 1 - u;
      const riseA = A.isNode ? Math.max(0, 1 - u / riseFrac) ** 2 : 0;
      const riseB = B.isNode ? Math.max(0, 1 - inv / riseFrac) ** 2 : 0;
      const y = POLE_Y + (NODE_ATTACH_Y - POLE_Y) * (riseA + riseB) - sag * 4 * u * inv;
      pts.push(new THREE.Vector3(ax + (bx - ax) * u, y, az + (bz - az) * u));
    }
  }
  return pts;
}

/** Добавить геометрию одной опоры в списки деталей (локальные координаты мира). */
function addPoleParts(parts, anchor, armHalf, offsets) {
  const { x: px, z: pz, nx, nz } = anchor;

  // Бетонное основание.
  parts.base.push(new THREE.CylinderGeometry(0.078, 0.102, 0.1, 8).translate(px, 0.05, pz));
  // Стальной ствол (сужается кверху) + хомут под траверсу.
  const shaftH = POLE_Y - 0.06;
  parts.shaft.push(
    new THREE.CylinderGeometry(0.027, 0.043, shaftH, 6).translate(px, 0.06 + shaftH / 2, pz),
  );
  parts.shaft.push(new THREE.CylinderGeometry(0.052, 0.06, 0.055, 8).translate(px, ARM_Y, pz));

  // Траверса вдоль направления (nx, nz).
  const yaw = Math.atan2(-nz, nx);
  parts.arm.push(new THREE.BoxGeometry(armHalf * 2, 0.036, 0.042).rotateY(yaw).translate(px, ARM_Y, pz));

  // Изоляторы и штыри на проводниках (число = числу жил).
  for (const off of offsets) {
    const ix = px + nx * off;
    const iz = pz + nz * off;
    parts.insulator.push(
      new THREE.CylinderGeometry(0.044, 0.05, 0.022, 8).translate(ix, ARM_Y + 0.029, iz),
    );
    parts.insulator.push(
      new THREE.CylinderGeometry(0.024, 0.036, 0.06, 8).translate(ix, ARM_Y + 0.066, iz),
    );
    parts.arm.push(
      new THREE.CylinderGeometry(0.011, 0.015, 0.04, 6).translate(ix, ARM_Y + 0.114, iz),
    );
  }
}

/** Слить список геометрий в одну и освободить исходники. */
function mergeParts(parts) {
  if (!parts.length) return null;
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  return merged;
}

/**
 * Удалить группу с освобождением ресурсов.
 * Спрайты отцепляем заранее: в three они делят одну модульную геометрию,
 * которую disposeObject мог бы преждевременно освободить.
 */
function disposeGroup(group) {
  if (!group) return;
  const sprites = [];
  group.traverse((child) => {
    if (child.isSprite) sprites.push(child);
  });
  for (const sp of sprites) {
    if (sp.parent) sp.parent.remove(sp);
    if (sp.material) sp.material.dispose();
  }
  disposeObject(group);
}
