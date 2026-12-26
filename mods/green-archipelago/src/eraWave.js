/**
 * GREEN ARCHIPELAGO — 3D-волна смены эпохи на основном острове.
 *
 * При переходе в новую эпоху по карте бежит радиальная волна: плитки по
 * очереди приподнимаются, вместе с ними визуально приподнимаются здания и
 * провода, в середине волны материал поля меняется на новый (бетон/металл/
 * сталь), затем плитки опускаются. Все временные смещения в конце сбрасываются
 * в 0, поэтому клики и координаты проводов не ломаются.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '@shared/map.js';
import { tileToWorld, worldToTile } from '@/three/layout.js';
import { ERA_THEMES, createEraTopTexture } from './eraGround.js';

const ease = (x) => x * x * (3 - 2 * x);

export class EraWave {
  constructor() {
    this.active = false;
    this._t = 0;
    this._duration = 1.7;
    this._targets = [];
    this._mesh = null;
    this._group = null;
    this._terrain = null;
    this._world = null;
    this._topMesh = null;
    this._swapped = false;
    this._toEra = 0;
    this._seed = 7;
    this._tilePx = 100;
    this._variant = 'main';
    this._tiles = [];
    this._maxR = 1;
    this._originX = COLS / 2 - 0.5;
    this._originY = ROWS / 2 - 0.5;
  }

  /** Запуск волны. */
  play({ world, terrain, fromEra = 0, toEra = 1, duration = 1.7, seed = 7, tilePx = 100, variant = 'main' }) {
    if (this.active) this._cleanup();
    if (!world || !terrain || !terrain.group) return false;
    this.active = true;
    this._t = 0;
    this._duration = Math.max(0.6, Number(duration) || 1.7);
    this._terrain = terrain;
    this._world = world;
    this._toEra = Math.max(0, Math.min(ERA_THEMES.length - 1, Math.round(Number(toEra) || 0)));
    this._seed = seed;
    this._tilePx = tilePx;
    this._variant = variant;
    this._swapped = false;
    this._swappedLate = false;
    void fromEra;
    this._targets = [];

    this._topMesh = findTopMesh(terrain.group);
    if (!this._topMesh || !this._topMesh.material) {
      this.active = false;
      return false;
    }

    // Собираем здания, города, провода (и прочие группы, которые надо приподнять).
    const addTarget = (group) => {
      if (!group || !group.position) return;
      const tile = tileOf(group);
      if (!tile) return;
      this._targets.push({ group, baseY: group.position.y, x: tile.x, y: tile.y });
    };
    const seen = new Set();
    const addUnique = (g) => {
      if (!g || seen.has(g)) return;
      seen.add(g);
      addTarget(g);
    };
    if (world.buildingsGroup) for (const c of world.buildingsGroup.children) addUnique(c);
    if (world.citiesGroup) for (const c of world.citiesGroup.children) addUnique(c);
    if (world.wireGroup) {
      for (const c of world.wireGroup.children) {
        // WireLayer: группы проводов лежат прямо в wireGroup.
        if (c && c.name && String(c.name).startsWith('wire:')) addUnique(c);
      }
    }
    // 3D-мир AI-WAR (если установлен): серверы, ПВО и юниты.
    const aiWar = world.getObjectByName ? world.getObjectByName('ai-war') : null;
    if (aiWar) {
      for (const sub of aiWar.children || []) {
        if (!sub || !sub.children) continue;
        for (const c of sub.children) {
          if (c && c.isMesh) addUnique(c);
        }
      }
    }

    // Инстанс-плитки для самой волны.
    const theme = ERA_THEMES[this._toEra];
    const geo = new THREE.BoxGeometry(0.94, 0.12, 0.94);
    const mat = new THREE.MeshStandardMaterial({
      roughness: this._toEra >= 3 ? 0.42 : 0.72,
      metalness: this._toEra >= 3 ? 0.62 : 0.16,
      vertexColors: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, COLS * ROWS);
    mesh.name = 'ga-era-wave-tiles';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    mesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    this._tiles = [];
    this._maxR = 1;
    let idx = 0;
    let seedNum = (this._seed * 977 + this._toEra * 613 + 17) >>> 0;
    const rnd = () => {
      seedNum = (seedNum * 1664525 + 1013904223) >>> 0;
      return seedNum / 4294967296;
    };
    for (let y = 0; y < ROWS; y += 1) {
      for (let x = 0; x < COLS; x += 1) {
        const dx = x - this._originX;
        const dy = y - this._originY;
        const r = Math.hypot(dx, dy);
        if (r > this._maxR) this._maxR = r;
        const cell = { x, y, r, idx };
        this._tiles.push(cell);
        tileToWorld(x, y, -0.35, dummy.position);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        const hex = theme.plate[Math.floor(rnd() * theme.plate.length)];
        color.set(hex);
        mesh.setColorAt(idx, color);
        idx += 1;
      }
    }
    mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;

    const g = new THREE.Group();
    g.name = 'ga-era-wave';
    g.add(mesh);
    this._group = g;
    this._mesh = mesh;
    this._geo = geo;
    this._mat = mat;
    world.add(g);
    return true;
  }

  _liftAt(x, y, t) {
    const cell = this._tiles[Math.floor(y) * COLS + Math.floor(x)];
    const r = cell ? cell.r : Math.hypot(x - this._originX, y - this._originY);
    const delay = (r / this._maxR) * 0.62 * this._duration;
    const window = 0.46 * this._duration;
    const u = (t - delay) / window;
    if (u <= 0 || u >= 1) return 0;
    return Math.sin(Math.PI * ease(u));
  }

  update(dt) {
    if (!this.active) return false;
    this._t += Math.max(0, Math.min(0.1, Number(dt) || 0));
    const t = this._t;
    const dur = this._duration;
    const liftMax = 0.42;

    // В середине волны меняем материал верха на новый.
    if (!this._swapped && t >= dur * 0.46) {
      this._swapped = true;
      const mat = this._topMesh.material;
      try {
        const old = mat.map;
        const tex = createEraTopTexture({ era: this._toEra, seed: this._seed, tilePx: this._tilePx, variant: this._variant });
        mat.map = tex;
        mat.color.set(0xffffff);
        mat.roughness = this._toEra >= 3 ? 0.46 : 0.74;
        mat.metalness = this._toEra >= 3 ? 0.55 : 0.22;
        mat.needsUpdate = true;
        if (old && old !== tex) old.dispose?.();
      } catch {
        /* ignore */
      }
    }

    const dummy = new THREE.Object3D();
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    const window = 0.46 * dur;
    for (const cell of this._tiles) {
      const delay = (cell.r / this._maxR) * 0.62 * dur;
      const u = (t - delay) / window;
      let lift = 0;
      let scale = 1;
      if (u > 0 && u < 1) {
        const s = Math.sin(Math.PI * ease(u));
        lift = s * liftMax;
        scale = 1 - 0.04 * (1 - s);
      } else {
        lift = -0.35;
        scale = 0.001; // скрыта под полем
      }
      tileToWorld(cell.x, cell.y, lift, dummy.position);
      dummy.scale.set(scale, 1, scale);
      dummy.updateMatrix();
      this._mesh.setMatrixAt(cell.idx, dummy.matrix);
    }
    this._mesh.instanceMatrix.needsUpdate = true;

    // Приподнимаем здания/города/провода синхронно с их плитками.
    for (const tgt of this._targets) {
      const l = this._liftAt(tgt.x, tgt.y, t);
      tgt.group.position.y = tgt.baseY + l * 0.78;
    }

    // Лёгкий рельеф всего террейна, чтобы волна читалась объёмно.
    if (this._terrain && this._terrain.group) {
      this._terrain.group.position.y = Math.sin(Math.PI * Math.min(1, Math.max(0, t / dur))) * 0.08;
    }

    if (t >= dur) {
      this._cleanup();
      return false;
    }
    return true;
  }

  _cleanup() {
    this.active = false;
    for (const tgt of this._targets) {
      try {
        tgt.group.position.y = tgt.baseY;
      } catch {
        /* ignore */
      }
    }
    this._targets = [];
    if (this._terrain && this._terrain.group) {
      try {
        this._terrain.group.position.y = 0;
      } catch {
        /* ignore */
      }
    }
    if (this._group && this._group.parent) this._group.parent.remove(this._group);
    try {
      this._geo?.dispose();
      this._mat?.dispose();
    } catch {
      /* ignore */
    }
    this._group = null;
    this._mesh = null;
    this._geo = null;
    this._mat = null;
    this._tiles = [];
    this._terrain = null;
    this._topMesh = null;
  }

  dispose() {
    if (this.active) this._cleanup();
    else this._targets = [];
  }
}

function findTopMesh(group) {
  for (const c of group.children || []) {
    if (c && (c.name === 'ga-terrain-top-mesh' || c.name === 'terrain-top') && c.material) return c;
  }
  return null;
}

function tileOf(group) {
  // Если группа стоит на клетке (x/z в пределах поля) — берём её напрямую.
  const p = group.position;
  const t = worldToTile(p.x, p.z);
  if (t.inBounds) return t;
  // Провода лежат в мировых координатах: считаем центр bbox.
  try {
    const box = new THREE.Box3().setFromObject(group);
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const wt = worldToTile(c.x, c.z);
      if (wt.inBounds) return wt;
    }
  } catch {
    /* ignore */
  }
  return { x: Math.round(COLS / 2), y: Math.round(ROWS / 2) };
}
