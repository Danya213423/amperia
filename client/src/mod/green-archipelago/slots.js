/**
 * GREEN ARCHIPELAGO — 3D-участки соседей вокруг основного острова.
 *
 * Данные берутся из тех же снапшотов, что и мини-карты HUD:
 *   snapshot.standings — имя, компания, цвет, доход;
 *   snapshot.empires[id] = { buildings: [{x,y,type,level,status}], wires: [{x1,y1,x2,y2,level,status}], exits: [{id,level}] }.
 *
 * Каждый сосед получает собственный парящий остров-клон террейна (с зелёным
 * газоном), на котором в реальном времени строятся его станции, аккумуляторы,
 * кабели с опорами и купленные города. Рендер полностью на клиенте — сервер
 * и правила игры не меняются.
 */
import * as THREE from 'three';
import { createTerrain } from '@/three/terrain.js';
import { createBuildingMesh, createCityMesh } from '@/three/models.js';
import { WireLayer } from '@/three/wires.js';
import { tileToWorld } from '@/three/layout.js';
import { BUILDINGS, CITIES } from '@shared/config.js';
import { disposeObject } from '@/three/materials.js';
import { createGreenTopTexture } from './greenGround.js';
import { greenifyTerrain, stripToIsland, createSlotAura, tuneTerrainLook } from './environment.js';
import { NEIGHBOR_SLOTS, DEFAULT_ACCENT, ISLAND_HALF_X, ISLAND_HALF_Z } from './config.js';
import { createEraTopTexture } from './eraGround.js';

// AI-WAR-NET: остров ИИ появляется на ПК игрока и при нехватке места раздвигает соседей.
export const AI_ISLAND_DEF = { key: 'ai', label: 'Остров ИИ', x: 16, z: -20 };
const PUSH_MARGIN_X = 2.4;
const PUSH_MARGIN_Z = 2.4;

const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

export function safeColor(color) {
  return typeof color === 'string' && SAFE_COLOR.test(color) ? color : DEFAULT_ACCENT;
}

function hashString(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

/** Короткое имя для чипа/бейджа: «Геннадий Вольтов» → «Геннадий В.». */
export function shortRivalName(name) {
  const text = String(name || '').trim();
  if (!text) return 'Соперник';
  const parts = text.split(/\s+/);
  if (parts.length > 1 && /^[A-Za-zА-Яа-яЁё]/.test(parts[1])) {
    return `${parts[0]} ${parts[1][0].toUpperCase()}.`;
  }
  return text;
}

function truncate(text, max) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Спрайт-табличка над участком: имя, компания и цвет игрока. */
function makeBadge(rival) {
  const W = 512;
  const H = 168;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const color = safeColor(rival.color);
  const name = truncate(rival.name || 'Соперник', 22);
  const company = truncate(rival.company || 'соперник', 30);

  ctx.clearRect(0, 0, W, H);
  // Тень-подложка.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = 'rgba(9,19,23,0.86)';
  const x = 14;
  const y = 14;
  const w = W - 28;
  const h = H - 34;
  const r = 30;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Цветная рамка и полоска слева.
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.stroke();

  // Точка-индикатор цвета.
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + 34, y + 44, 13, 0, Math.PI * 2);
  ctx.fill();

  // Имя.
  ctx.fillStyle = '#f3f7f5';
  ctx.font = '700 40px "Manrope", "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, x + 58, y + 46, w - 78);

  // Компания + подпись «участок соседа».
  ctx.fillStyle = 'rgba(190,214,208,0.92)';
  ctx.font = '600 25px "Manrope", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(company, x + 26, y + 98, w - 150);

  ctx.fillStyle = color;
  ctx.font = '700 19px "Manrope", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('СОСЕД', x + w - 24, y + 98);
  ctx.textAlign = 'left';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'ga-neighbor-badge';
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    fog: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.7, 1.54, 1);
  sprite.position.set(0, 2.15, -8.35);
  sprite.renderOrder = 12;
  sprite.raycast = () => {};
  sprite.userData.kind = 'gaNeighborBadge';
  return { sprite, tex, mat };
}

export class NeighborPlots {
  /**
   * @param {{ world: THREE.Object3D, quality?: 'high'|'low' }} opts
   */
  constructor({ world, quality = 'high' }) {
    tuneTerrainLook();
    this.world = world;
    this.quality = quality === 'low' ? 'low' : 'high';
    this.root = new THREE.Group();
    this.root.name = 'ga-neighbors';
    if (world) world.add(this.root);
    /** @type {Map<string, object>} key слота → состояние */
    this.slots = new Map();
    /** @type {Map<string, string>} id игрока → ключ слота */
    this.byPlayer = new Map();
    this.rivals = [];
    this._disposed = false;
    this._warned = new Set();
    this.era = 0;
    this.aiActive = false;
    this.aiSlot = null;
    this._layoutAnimating = false;
  }

  _warnOnce(key, err) {
    if (this._warned.has(key)) return;
    this._warned.add(key);
    console.warn(`[green-archipelago] ${key}:`, err);
  }

  _slotByKey(key) {
    return this.slots.get(key) || null;
  }

  _applySlotEra(slot, era) {
    if (!slot || !slot.terrain) return;
    const e = Math.max(0, Math.min(4, Math.round(Number(era) || 0)));
    if (slot.eraTex === e) return;
    const group = slot.terrain.group;
    if (!group) return;
    let top = null;
    for (const c of group.children || []) {
      if (c && (c.name === 'ga-terrain-top-mesh' || c.name === 'terrain-top') && c.material) {
        top = c;
        break;
      }
    }
    if (!top || !top.material) return;
    try {
      const mat = top.material;
      const old = mat.map;
      const tex = createEraTopTexture({
        era: e,
        seed: slot.terrainSeed ?? 7,
        tilePx: slot.isAi ? 100 : 72,
        variant: slot.isAi ? 'main' : 'neighbor',
      });
      mat.map = tex;
      mat.color.set(0xffffff);
      mat.roughness = e >= 3 ? 0.52 : e === 0 ? 0.88 : 0.7;
      mat.metalness = e >= 3 ? 0.42 : e === 0 ? 0.02 : 0.16;
      mat.needsUpdate = true;
      slot.eraTex = e;
      if (old && old !== tex) old.dispose?.();
    } catch (err) {
      this._warnOnce('slotEra', err);
    }
  }

  /** Смена эпох на всех островах (соседи и остров ИИ). */
  setEra(era) {
    const e = Math.max(0, Math.min(4, Math.round(Number(era) || 0)));
    if (this.era === e) return;
    this.era = e;
    for (const slot of this.slots.values()) this._applySlotEra(slot, e);
  }

  /** Остров ИИ: появляется при открытии ИИ-эры / Эпохи 2, раздвигая соседей. */
  _syncAiIsland(snapshot) {
    const aiWar = snapshot && snapshot.aiWar;
    const self = snapshot && snapshot.self;
    let active = false;
    if (aiWar) {
      const anyRival = Object.values(aiWar.rivals || {}).some(
        (r) => r && (r.unlocked || (r.servers || []).length || (r.drones || []).length || (r.missiles || []).length),
      );
      active = Boolean(
        aiWar.era2 ||
          (aiWar.self && (aiWar.self.unlocked || (aiWar.self.servers || []).length)) ||
          anyRival ||
          (self && Number(self.era) >= 4),
      );
    }
    if (active === this.aiActive) return;
    this.aiActive = active;
    if (active) {
      const rival = { id: 'ai-island', name: 'Остров ИИ', color: '#8be9fd' };
      let slot = this.slots.get(AI_ISLAND_DEF.key);
      if (!slot) slot = this._ensureSlot(AI_ISLAND_DEF, rival);
      slot.isAi = true;
      slot.baseX = AI_ISLAND_DEF.x;
      slot.baseZ = AI_ISLAND_DEF.z;
      slot.fromX = AI_ISLAND_DEF.x;
      slot.fromZ = AI_ISLAND_DEF.z;
      slot.toX = AI_ISLAND_DEF.x;
      slot.toZ = AI_ISLAND_DEF.z;
      slot.shiftT = 1;
      slot.shiftDelay = 0;
      slot.appearT = 0;
      slot.group.visible = true;
      slot.group.position.set(AI_ISLAND_DEF.x, -12, AI_ISLAND_DEF.z);
      slot.group.scale.setScalar(0.001);
      this.aiSlot = slot;
      this._applySlotEra(slot, this.era);
      this._arrangeAroundAi(AI_ISLAND_DEF);
    } else {
      const slot = this.slots.get(AI_ISLAND_DEF.key);
      if (slot) {
        slot.appearT = 1;
        slot.rivalId = null;
        this._clearSlot(slot);
        slot.group.visible = false;
        slot.group.scale.setScalar(1);
        slot.group.position.set(slot.baseX, 0, slot.baseZ);
      }
      this.aiSlot = null;
      this._arrangeAroundAi(null);
    }
    this._layoutAnimating = true;
  }

  /** Если остров ИИ занял место — раздвигаем соседей (анимация на ПК игрока). */
  _arrangeAroundAi(aiDef) {
    const minDX = 2 * ISLAND_HALF_X + PUSH_MARGIN_X;
    const minDZ = 2 * ISLAND_HALF_Z + PUSH_MARGIN_Z;
    let order = 0;
    for (const slot of this.slots.values()) {
      if (slot.isAi) continue;
      if (!slot.rivalId) continue;
      let tx = slot.baseX;
      let tz = slot.baseZ;
      if (aiDef) {
        const dx = tx - aiDef.x;
        const dz = tz - aiDef.z;
        if (Math.abs(dx) < minDX && Math.abs(dz) < minDZ) {
          const penX = minDX - Math.abs(dx);
          const penZ = minDZ - Math.abs(dz);
          if (penX <= penZ) tx = aiDef.x + Math.sign(dx || 1) * minDX;
          else tz = aiDef.z + Math.sign(dz || 1) * minDZ;
        }
      }
      const curX = slot.group.position.x;
      const curZ = slot.group.position.z;
      if (Math.abs(curX - tx) < 0.01 && Math.abs(curZ - tz) < 0.01 && slot.shiftT >= 1) continue;
      slot.fromX = curX;
      slot.fromZ = curZ;
      slot.toX = tx;
      slot.toZ = tz;
      slot.shiftT = 0;
      slot.shiftDelay = 0.15 + order * 0.12;
      slot.shiftDur = 0.95;
      order += 1;
      this._layoutAnimating = true;
    }
  }

  /** Обновление анимаций разъезда/появления островов. */
  _tickLayout(slot, dt) {
    // Появление острова ИИ: всплывает снизу с масштабом.
    if (slot.isAi && slot.appearT < 1) {
      slot.appearT = Math.min(1, slot.appearT + dt / 0.95);
      const t = slot.appearT;
      const back = 1 + 0.12 * Math.sin(Math.PI * t) * (1 - t) * 6;
      const e = t * t * (3 - 2 * t);
      slot.group.scale.setScalar(Math.max(0.001, e * back));
      slot.group.position.y = (1 - e) * -12;
      if (t >= 1) {
        slot.group.scale.setScalar(1);
        slot.group.position.y = 0;
      }
    } else if (slot.isAi) {
      const pulse = 1 + Math.sin((slot._shiftClock || 0) * 1.6) * 0.012;
      slot.group.scale.setScalar(pulse);
    }
    // Разъезд соседей.
    if (slot.shiftT < 1) {
      if (slot.shiftDelay > 0) {
        slot.shiftDelay = Math.max(0, slot.shiftDelay - dt);
      } else {
        slot.shiftT = Math.min(1, slot.shiftT + dt / Math.max(0.2, slot.shiftDur || 1));
        const t = slot.shiftT;
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        // лёгкий подъём в середине движения
        const hop = Math.sin(Math.PI * t) * 0.9;
        slot.group.position.x = slot.fromX + (slot.toX - slot.fromX) * e;
        slot.group.position.z = slot.fromZ + (slot.toZ - slot.fromZ) * e;
        slot.group.position.y = hop;
        if (t >= 1) {
          slot.group.position.x = slot.toX;
          slot.group.position.z = slot.toZ;
          slot.group.position.y = 0;
        }
      }
    }
  }

  /** Создаёт (или переиспользует) остров-слот и все его слои. */
  _ensureSlot(def, rival) {
    let slot = this.slots.get(def.key);
    if (slot) return slot;

    const group = new THREE.Group();
    group.name = `ga-slot-${def.key}`;
    group.position.set(def.x, 0, def.z);
    this.root.add(group);

    // 1. Террейн-остров с зелёным газоном.
    let terrain = null;
    try {
      terrain = createTerrain(null, { quality: this.quality });
      const seed = hashString(rival.id) % 100000;
      greenifyTerrain(terrain, { seed, tilePx: 72, variant: 'neighbor', makeTexture: createGreenTopTexture });
      stripToIsland(terrain);
      group.add(terrain.group);
    } catch (err) {
      this._warnOnce('slotTerrain', err);
      terrain = null;
    }

    // 2. Аура в цвет игрока.
    let aura = null;
    try {
      aura = createSlotAura(safeColor(rival.color));
      group.add(aura.group);
    } catch (err) {
      this._warnOnce('slotAura', err);
      aura = null;
    }

    // 3. Кабели (переиспользуем настоящий WireLayer: опоры, провисание, импульсы).
    const wireGroup = new THREE.Group();
    wireGroup.name = 'ga-slot-wires';
    group.add(wireGroup);
    let wireLayer = null;
    try {
      wireLayer = new WireLayer(wireGroup);
    } catch (err) {
      this._warnOnce('slotWires', err);
      wireLayer = null;
    }

    // 4. Модели зданий и городов.
    const modelsGroup = new THREE.Group();
    modelsGroup.name = 'ga-slot-models';
    group.add(modelsGroup);

    // 5. Табличка с именем.
    let badge = null;
    try {
      badge = makeBadge(rival);
      group.add(badge.sprite);
    } catch (err) {
      this._warnOnce('slotBadge', err);
      badge = null;
    }

    slot = {
      key: def.key,
      def,
      isAi: def.key === AI_ISLAND_DEF.key,
      rivalId: null,
      color: safeColor(rival.color),
      group,
      terrain,
      aura,
      wireGroup,
      wireLayer,
      modelsGroup,
      badge,
      buildings: new Map(),
      cities: new Map(),
      _pulsePhase: this.slots.size * 1.7,
      _fakePlayer: null,
      _wireSig: '',
      terrainSeed: hashString(rival.id) % 100000,
      baseX: def.x,
      baseZ: def.z,
      fromX: null,
      fromZ: null,
      toX: def.x,
      toZ: def.z,
      shiftT: 1,
      shiftDelay: 0,
      shiftDur: 1.0,
      appearT: 1,
      eraTex: null,
    };
    this.slots.set(def.key, slot);
    this._applySlotEra(slot, this.era);
    return slot;
  }

  _updateSlotIdentity(slot, rival) {
    if (slot.isAi) return;
    const color = safeColor(rival.color);
    const identityChanged = slot.rivalId !== rival.id || slot.color !== color;
    slot.rivalId = rival.id;
    if (!identityChanged) return;
    slot.color = color;

    // Аура перекрашивается.
    if (slot.aura) {
      try {
        const old = slot.aura;
        slot.group.remove(old.group);
        disposeObject(old.group);
        if (old.borderTex) old.borderTex.dispose();
      } catch {
        /* ignore */
      }
      try {
        slot.aura = createSlotAura(color);
        slot.group.add(slot.aura.group);
      } catch (err) {
        this._warnOnce('slotAuraRecolor', err);
        slot.aura = null;
      }
    }

    // Табличка перерисовывается.
    if (slot.badge) {
      try {
        slot.group.remove(slot.badge.sprite);
        if (slot.badge.tex) slot.badge.tex.dispose();
        if (slot.badge.mat) slot.badge.mat.dispose();
      } catch {
        /* ignore */
      }
      try {
        slot.badge = makeBadge(rival);
        slot.group.add(slot.badge.sprite);
      } catch (err) {
        this._warnOnce('slotBadgeRecolor', err);
        slot.badge = null;
      }
    }

    // Модели пересоздадим при следующей синхронизации (цвет акцента мог измениться).
    for (const e of slot.buildings.values()) {
      try {
        disposeObject(e.group);
      } catch {
        /* ignore */
      }
    }
    slot.buildings.clear();
    for (const e of slot.cities.values()) {
      try {
        disposeObject(e.group);
      } catch {
        /* ignore */
      }
    }
    slot.cities.clear();
    slot._wireSig = '';
  }

  _clearSlot(slot) {
    slot.rivalId = null;
    for (const e of slot.buildings.values()) {
      try {
        disposeObject(e.group);
      } catch {
        /* ignore */
      }
    }
    slot.buildings.clear();
    for (const e of slot.cities.values()) {
      try {
        disposeObject(e.group);
      } catch {
        /* ignore */
      }
    }
    slot.cities.clear();
    if (slot.wireLayer) {
      try {
        slot.wireLayer.sync(null, { selectedId: null });
      } catch {
        /* ignore */
      }
    }
    slot._fakePlayer = null;
    slot._wireSig = '';
  }

  /**
   * Синхронизация со снапшотом матча. Вызывается из SceneManager.updateState.
   * @param {object|null} snapshot
   * @returns {{ rivals: Array<object>, cardOrder: string[] }} соперники в порядке слотов
   */
  sync(snapshot) {
    if (this._disposed) return { rivals: [], cardOrder: [] };
    const selfId = snapshot && snapshot.self ? snapshot.self.id : null;
    const standings = snapshot && Array.isArray(snapshot.standings) ? snapshot.standings : [];
    const empires = snapshot && snapshot.empires && typeof snapshot.empires === 'object' ? snapshot.empires : {};
    const rivalsAll = standings.filter((p) => p && p.id && p.id !== selfId && !p.abandoned);
    try {
      this._syncAiIsland(snapshot);
    } catch (err) {
      this._warnOnce('syncAiIsland', err);
    }

    // Освобождаем слоты ушедших игроков.
    const active = new Set(rivalsAll.map((r) => r.id));
    for (const [pid, key] of [...this.byPlayer]) {
      if (!active.has(pid)) {
        this.byPlayer.delete(pid);
        const slot = this._slotByKey(key);
        if (slot) this._clearSlot(slot);
      }
    }

    // Рассаживаем новых соперников по свободным участкам (справа → слева → спереди).
    const claimed = new Set(this.byPlayer.values());
    for (const rival of rivalsAll) {
      if (this.byPlayer.has(rival.id)) continue;
      const def = NEIGHBOR_SLOTS.find((d) => !claimed.has(d.key));
      if (!def) break;
      claimed.add(def.key);
      this.byPlayer.set(rival.id, def.key);
    }

    for (const rival of rivalsAll) {
      const key = this.byPlayer.get(rival.id);
      if (!key) continue;
      const def = NEIGHBOR_SLOTS.find((s) => s.key === key);
      if (!def) continue;
      try {
        let slot = this._ensureSlot(def, rival);
        this._updateSlotIdentity(slot, rival);
        if (!slot) continue;
        this._syncSlot(slot, rival, empires[rival.id] || null);
      } catch (err) {
        this._warnOnce(`syncSlot:${key}:${rival.id}`, err);
      }
    }

    // Список соперников в порядке слотов (справа → слева → спереди).
    const ordered = [];
    for (const def of NEIGHBOR_SLOTS) {
      const slot = this._slotByKey(def.key);
      if (!slot || !slot.rivalId) continue;
      const rival = rivalsAll.find((r) => r.id === slot.rivalId);
      if (rival) ordered.push({ ...rival, slotKey: def.key });
    }
    this.rivals = ordered;
    return { rivals: ordered, cardOrder: rivalsAll.map((r) => r.id) };
  }

  _syncSlot(slot, rival, empire) {
    const accent = safeColor(rival.color);
    const flowing = Number(rival.incomePerSec) > 0.02;

    // ── Здания ────────────────────────────────────────────────────────────
    const bList = Array.isArray(empire && empire.buildings) ? empire.buildings : [];
    const seenB = new Set();
    for (const b of bList) {
      if (!b || !BUILDINGS[b.type]) continue;
      const bx = Math.round(Number(b.x));
      const by = Math.round(Number(b.y));
      if (!Number.isFinite(bx) || !Number.isFinite(by)) continue;
      const id = `r:${bx}:${by}`;
      if (seenB.has(id)) continue;
      seenB.add(id);

      const level = Math.max(0, Math.round(Number(b.level) || 0));
      const status = b.status || 'ready';
      const blueprint = status === 'building' || level < 1;

      let entry = slot.buildings.get(id);
      if (entry && (entry.type !== b.type || entry.blueprint !== blueprint)) {
        try {
          disposeObject(entry.group);
        } catch {
          /* ignore */
        }
        slot.buildings.delete(id);
        entry = null;
      }
      if (!entry) {
        let group = null;
        try {
          group = blueprint
            ? createBuildingMesh(b.type, { blueprint: true, accent })
            : createBuildingMesh(b.type, { accent });
        } catch (err) {
          this._warnOnce(`slotModel:${b.type}`, err);
          continue;
        }
        tileToWorld(bx, by, 0, group.position);
        group.userData = group.userData || {};
        group.userData.kind = 'buildingModel';
        slot.modelsGroup.add(group);
        entry = { group, type: b.type, blueprint, tickBroken: false, level, status, active: flowing };
        slot.buildings.set(id, entry);
      }
      entry.level = level;
      entry.status = status;
      entry.active = flowing && !blueprint;
    }
    for (const [id, e] of [...slot.buildings]) {
      if (seenB.has(id)) continue;
      try {
        disposeObject(e.group);
      } catch {
        /* ignore */
      }
      slot.buildings.delete(id);
    }

    // ── Города ────────────────────────────────────────────────────────────
    const exits = Array.isArray(empire && empire.exits) ? empire.exits : [];
    const exitMap = new Map();
    for (const e of exits) {
      if (e && e.id) exitMap.set(e.id, Math.max(1, Math.round(Number(e.level) || 1)));
    }
    for (const city of CITIES) {
      const unlocked = exitMap.has(city.id);
      const locked = !unlocked;
      let entry = slot.cities.get(city.id);
      if (entry && entry.locked !== locked) {
        try {
          disposeObject(entry.group);
        } catch {
          /* ignore */
        }
        slot.cities.delete(city.id);
        entry = null;
      }
      if (!entry) {
        let group = null;
        try {
          group = createCityMesh(city.id, { locked, accent });
        } catch (err) {
          this._warnOnce(`slotCity:${city.id}`, err);
          continue;
        }
        tileToWorld(city.x, city.y, 0, group.position);
        group.userData = group.userData || {};
        group.userData.kind = 'cityModel';
        slot.modelsGroup.add(group);
        entry = { group, locked, tickBroken: false, level: 1 };
        slot.cities.set(city.id, entry);
      }
      entry.level = exitMap.get(city.id) || 1;
      entry.flowing = flowing;
    }

    // ── Кабели ────────────────────────────────────────────────────────────
    if (slot.wireLayer) {
      try {
        const built = this._buildFakePlayer(slot, empire, bList, exits, flowing);
        slot.wireLayer.sync(built, { selectedId: null });
      } catch (err) {
        this._warnOnce(`slotWireSync:${slot.key}`, err);
      }
    }
  }

  /** Собирает «фальшивого игрока» в формате, который понимает WireLayer. */
  _buildFakePlayer(slot, empire, bList, exits, flowing) {
    const buildings = {};
    const tileToNode = new Map();

    for (const b of bList) {
      if (!b || !BUILDINGS[b.type]) continue;
      const bx = Math.round(Number(b.x));
      const by = Math.round(Number(b.y));
      if (!Number.isFinite(bx) || !Number.isFinite(by)) continue;
      const id = `r:${bx}:${by}`;
      buildings[id] = {
        id,
        type: b.type,
        x: bx,
        y: by,
        level: Math.max(0, Math.round(Number(b.level) || 0)),
        status: b.status || 'ready',
      };
      tileToNode.set(`${bx},${by}`, id);
    }

    const cities = {};
    const unlockedNodes = [];
    for (const c of CITIES) {
      const ex = exits.find((e) => e && e.id === c.id);
      if (!ex) continue;
      cities[c.id] = { id: c.id, unlocked: true, level: Math.max(1, Math.round(Number(ex.level) || 1)) };
      unlockedNodes.push(`exit:${c.id}`);
      tileToNode.set(`${c.x},${c.y}`, `exit:${c.id}`);
    }

    // Энергопоток: если соперник реально зарабатывает — все готовые узлы «под напряжением».
    const activeNodes = [];
    if (flowing) {
      for (const b of Object.values(buildings)) {
        if (b.status === 'building' || b.level < 1) continue;
        activeNodes.push(b.id);
      }
      for (const n of unlockedNodes) activeNodes.push(n);
      if (!activeNodes.length) {
        // Нет зданий, но есть доход (например, только что снесли) — не подсвечиваем ничего.
      }
    }
    const power = {
      components: activeNodes.length ? [{ nodeIds: activeNodes, deliveredKw: 1 }] : [],
      wireLoads: {},
    };

    const wires = {};
    const wList = Array.isArray(empire && empire.wires) ? empire.wires : [];
    for (let i = 0; i < wList.length; i++) {
      const w = wList[i];
      if (!w) continue;
      const a = tileToNode.get(`${Math.round(Number(w.x1))},${Math.round(Number(w.y1))}`);
      const b = tileToNode.get(`${Math.round(Number(w.x2))},${Math.round(Number(w.y2))}`);
      if (!a || !b || a === b) continue;
      const id = `rw:${i}:${a}~${b}`;
      wires[id] = {
        id,
        a,
        b,
        level: Math.max(1, Math.round(Number(w.level) || 1)),
        status: w.status || 'ready',
      };
    }

    return { id: slot.rivalId || 'rival', buildings, wires, cities, power };
  }

  /** Покадровая анимация: вода, модели, кабели, пульс ауры. */
  tick(t, dt) {
    if (this._disposed) return;
    for (const slot of this.slots.values()) {
      if (!slot.rivalId && !(slot.isAi && this.aiActive)) continue;
      slot._shiftClock = t;
      this._tickLayout(slot, dt);
      if (slot.terrain) {
        try {
          slot.terrain.update(t, dt);
        } catch (err) {
          this._warnOnce(`slotTerrainUpdate:${slot.key}`, err);
          slot.terrain = null;
        }
      }
      if (slot.wireLayer) {
        try {
          slot.wireLayer.update(t, dt);
        } catch (err) {
          this._warnOnce(`slotWireUpdate:${slot.key}`, err);
          slot.wireLayer = null;
        }
      }
      for (const [id, e] of slot.buildings) {
        const ud = e.group.userData;
        const tick = ud && ud.tick;
        if (!e.tickBroken && typeof tick === 'function') {
          try {
            tick.call(ud, t, dt, {
              active: e.active,
              delivering: e.active,
              level: Math.max(1, e.level || 1),
              status: e.status || 'ready',
            });
          } catch (err) {
            e.tickBroken = true;
            this._warnOnce(`slotTick:${id}`, err);
          }
        }
      }
      for (const [id, e] of slot.cities) {
        const ud = e.group.userData;
        const tick = ud && ud.tick;
        if (!e.tickBroken && typeof tick === 'function') {
          try {
            tick.call(ud, t, dt, {
              level: Math.max(1, e.level || 1),
              status: 'ready',
              locked: e.locked,
            });
          } catch (err) {
            e.tickBroken = true;
            this._warnOnce(`slotCityTick:${id}`, err);
          }
        }
      }
      if (slot.aura) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 1.9 + slot._pulsePhase);
        slot.aura.ringMat.opacity = 0.7 + 0.3 * pulse;
        slot.aura.glowMat.opacity = 0.22 + 0.12 * pulse;
      }
    }
  }

  setQuality(q) {
    const quality = q === 'low' ? 'low' : 'high';
    this.quality = quality;
    for (const slot of this.slots.values()) {
      if (slot.terrain) {
        try {
          slot.terrain.setQuality(quality);
        } catch {
          /* ignore */
        }
      }
    }
  }

  setVisible(visible) {
    if (this.root) this.root.visible = visible !== false;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const slot of this.slots.values()) {
      try {
        if (slot.wireLayer) slot.wireLayer.dispose();
      } catch {
        /* ignore */
      }
      try {
        if (slot.badge) {
          if (slot.badge.tex) slot.badge.tex.dispose();
          if (slot.badge.mat) slot.badge.mat.dispose();
        }
      } catch {
        /* ignore */
      }
      try {
        if (slot.aura && slot.aura.borderTex) slot.aura.borderTex.dispose();
      } catch {
        /* ignore */
      }
      try {
        disposeObject(slot.group);
      } catch {
        /* ignore */
      }
    }
    this.slots.clear();
    this.byPlayer.clear();
    this.rivals = [];
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    this.root = null;
  }
}

export default NeighborPlots;
