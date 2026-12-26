/**
 * GREEN ARCHIPELAGO — окружение: сочный газон, мягкий свет, туман, увеличенный стол
 * и «островная» обработка террейна для участков соседей.
 *
 * Модуль аккуратно работает поверх существующего client/src/three/terrain.js:
 * не переписывает его, а настраивает публичные ручки (TERRAIN_LOOK) и материалы
 * уже созданного террейна. Если three/terrain.js в версии игры отсутствует —
 * вызывающий код просто пропускает эти шаги.
 */
import * as THREE from 'three';
import { TERRAIN_LOOK } from '@/three/terrain.js';
import { SCENE_COLORS, createGlowTexture, disposeObject, seededRandom } from '@/three/materials.js';
import { BOARD_W, BOARD_D } from './config.js';
import { createEraEnvironment } from './eraAtmosphere.js';

/** Насколько растянуть тёмную подложку-стол, чтобы она укрыла все острова. */
const TABLE_SCALE = 2.7;

/** Дальность теней солнца (была ±20/±17 — не хватало даже на один большой остров). */
const SHADOW_EXTENT = 56;

let tuned = false;

/**
 * Настраивает публичные «ручки» TERRAIN_LOOK до создания террейнов.
 * Вызывается один раз при установке мода.
 */
export function tuneTerrainLook() {
  if (tuned) return;
  tuned = true;
  const L = TERRAIN_LOOK.light;
  // Чуть светлее и мягче: газон должен читаться как трава, а не как тёмный пластик.
  L.hemisphere = 0.95;
  L.ambient = 0.44;
  L.sun = 3.2;
  L.fill = 0.62;
  L.lamp = 26;
  L.cycleSeconds = 84;

  const W = TERRAIN_LOOK.water;
  // Более бирюзовая и живая вода — хорошо смотрится на зелени.
  W.speed = 0.52;
  W.foam = 0.98;
  W.sparkle = 1.08;
  W.opacity = 0.94;
  W.deep = '#084a65';
  W.shallow = '#2bb3c2';
  W.foamColor = '#e8ffff';
  W.glow = '#a2f4f6';
  W.warm = '#ffbb70';
}

/** Градиентный фон сцены: глубокая бирюза сверху → тёплые сумерки снизу. */
function createBackdropTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#0b3340');
  g.addColorStop(0.38, '#0c2228');
  g.addColorStop(0.72, '#0d1d1d');
  g.addColorStop(1, '#16261f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 512);
  // Тёплый отсвет у нижнего края (закатное солнце).
  const rg = ctx.createRadialGradient(48, 470, 4, 48, 470, 260);
  rg.addColorStop(0, 'rgba(255,180,92,0.30)');
  rg.addColorStop(0.5, 'rgba(255,150,70,0.10)');
  rg.addColorStop(1, 'rgba(255,150,70,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 64, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'ga-backdrop';
  return tex;
}

/**
 * Глобальная атмосфера: фон, туман, экспозиция.
 * @param {THREE.Scene} scene
 * @param {THREE.WebGLRenderer} renderer
 */
export function applyAtmosphere(scene, renderer) {
  if (scene) {
    try {
      scene.background = createBackdropTexture();
    } catch {
      scene.background = new THREE.Color(0x0a1d20);
    }
    // Туман стал заметно реже: дальние острова-соседи должны оставаться чёткими.
    scene.fog = new THREE.FogExp2(0x0d2224, 0.0052);
  }
  if (renderer) {
    renderer.toneMappingExposure = 1.1;
  }
}

function findChild(group, name) {
  if (!group) return null;
  for (const c of group.children) {
    if (c && c.name === name) return c;
  }
  return null;
}

/**
 * Главная «зелёная» метаморфоза террейна:
 *  - верхняя CanvasTexture заменяется на сочный газон (createGreenTopTexture);
 *  - листва и кусты становятся ярче и теплее;
 *  - бортик острова (slab) светлеет и зеленеет;
 *  - дальние горы получают зеленоватый оттенок.
 *
 * @param {object} terrain результат createTerrain()
 * @param {{ seed?: number, tilePx?: number, variant?: 'main' | 'neighbor', makeTexture: Function }} opts
 */
export function greenifyTerrain(terrain, { seed = 7, tilePx = 100, variant = 'main', makeTexture }) {
  const group = terrain && terrain.group;
  if (!group || typeof makeTexture !== 'function') return false;
  let changed = false;

  // 0. Вода: в оригинальном шейдере маска русла считается от МИРОВЫХ координат
  // (vXZ = wp.xz), поэтому на сдвинутом острове-слоне вода не рисуется. Переводим
  // шейдер на локальные координаты острова — на основном острове (в центре мира)
  // результат тот же, а на участках соседей появляется настоящая анимированная река.
  const waterMesh = findChild(group, 'terrain-water');
  if (waterMesh && waterMesh.material && typeof waterMesh.material.vertexShader === 'string') {
    const wm = waterMesh.material;
    if (wm.vertexShader.includes('vXZ = wp.xz;')) {
      wm.vertexShader = wm.vertexShader.replace('vXZ = wp.xz;', 'vXZ = position.xz;');
      wm.needsUpdate = true;
    }
  }

  // 1. Верхняя поверхность → газон.
  const topMesh = findChild(group, 'terrain-top');
  if (topMesh && topMesh.material) {
    const mat = topMesh.material;
    const oldMap = mat.map;
    const tex = makeTexture({ seed, tilePx, variant });
    tex.anisotropy = 8;
    mat.map = tex;
    mat.color.set(0xffffff);
    mat.roughness = 0.88;
    mat.metalness = 0.02;
    mat.needsUpdate = true;
    if (oldMap && oldMap !== tex) oldMap.dispose();
    topMesh.name = 'ga-terrain-top-mesh';
    changed = true;
  }

  // 2. Листва: поднимаем яркость и добавляем чуть больше солнечной зелени.
  const foliageNames = ['terrain-conifers', 'terrain-broadleaves', 'terrain-bushes', 'terrain-tufts'];
  for (const name of foliageNames) {
    const mesh = findChild(group, name);
    if (mesh && mesh.material) {
      mesh.material.color.setRGB(1.32, 1.42, 1.12);
      mesh.material.emissive = new THREE.Color(0x0c2a12);
      mesh.material.emissiveIntensity = 0.22;
      mesh.material.needsUpdate = true;
    }
  }

  // 3. Бортик острова: светлее и «мшистее».
  const slab = findChild(group, 'terrain-slab');
  if (slab && slab.material) {
    slab.material.color.setRGB(1.22, 1.34, 1.12);
    slab.material.needsUpdate = true;
  }

  // 4. Скальная грань: чуть зеленее, чтобы не спорила с газоном.
  const rock = findChild(group, 'terrain-rock');
  if (rock && rock.material) {
    rock.material.color.setRGB(1.08, 1.2, 1.08);
    rock.material.needsUpdate = true;
  }

  // 5. Горы на заднем плане: лёгкий зелёно-бирюзовый оттенок.
  const mountains = findChild(group, 'terrain-mountains');
  if (mountains && mountains.material) {
    mountains.material.color.setRGB(1.12, 1.32, 1.18);
    mountains.material.needsUpdate = true;
  }

  // 6. Камыш и камни у воды — теплее и светлее.
  const reeds = findChild(group, 'terrain-reeds');
  if (reeds && reeds.material) {
    reeds.material.color.setRGB(1.28, 1.36, 1.04);
    reeds.material.needsUpdate = true;
  }

  return changed;
}

/**
 * Достраивает окружение основного острова: растягивает стол под соседей,
 * расширяет тени солнца, слегка увеличивает янтарное свечение под островом.
 * Вызывается один раз для главного террейна.
 */
export function decorateMainTerrain(terrain, renderer) {
  const group = terrain && terrain.group;
  if (!group) return;

  const table = findChild(group, 'terrain-table');
  if (table) table.scale.set(TABLE_SCALE, 1, TABLE_SCALE);

  const glow = findChild(group, 'terrain-table-glow');
  if (glow) {
    glow.scale.set(1.55, 1, 1.55);
    if (glow.material) glow.material.opacity = 0.16;
  }

  const sun = findChild(group, 'ga-sun') || findShadowSun(group);
  if (sun && sun.shadow && sun.shadow.camera) {
    sun.name = 'ga-sun';
    const sc = sun.shadow.camera;
    sc.left = -SHADOW_EXTENT;
    sc.right = SHADOW_EXTENT;
    sc.top = SHADOW_EXTENT;
    sc.bottom = -SHADOW_EXTENT;
    sc.far = Math.max(sc.far || 72, 120);
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 2.6;
  }

  // Мягкий заполняющий свет со стороны соседних островов.
  const hemi = findHemisphere(group);
  if (hemi) {
    hemi.color.set(0xa9ecf2);
    hemi.groundColor.set(0x2c4a34);
  }

  if (renderer) renderer.toneMappingExposure = 1.1;
  void BOARD_W;
  void BOARD_D;
}

function findShadowSun(group) {
  for (const c of group.children) {
    if (c && c.isDirectionalLight && c.castShadow) return c;
  }
  return null;
}

function findHemisphere(group) {
  for (const c of group.children) {
    if (c && c.isHemisphereLight) return c;
  }
  return null;
}

const ISLAND_REMOVE = new Set([
  'terrain-table',
  'terrain-table-glow',
  'terrain-motes',
  'terrain-pylons',
  'terrain-pylon-beacons',
  'terrain-mountains',
]);

/**
 * Превращает полноценный террейн (с солнцем, столом и горами) в чистый остров:
 * убирает свет, стол, пылинки, опоры и горы — всё это нужно только один раз,
 * для главного острова. Освобождает ресурсы убранных объектов.
 *
 * @param {object} terrain
 * @returns {THREE.Group|null} группа-остров (та же terrain.group)
 */
export function stripToIsland(terrain) {
  const group = terrain && terrain.group;
  if (!group) return null;
  const toRemove = [];
  for (const child of [...group.children]) {
    if (!child) continue;
    if (child.isLight) {
      toRemove.push(child);
      continue;
    }
    if (ISLAND_REMOVE.has(child.name)) toRemove.push(child);
  }
  for (const obj of toRemove) {
    group.remove(obj);
    try {
      if (obj.isLight) {
        if (obj.shadow) {
          if (obj.shadow.map) {
            obj.shadow.map.dispose();
            obj.shadow.map = null;
          }
          if (typeof obj.shadow.dispose === 'function') obj.shadow.dispose();
        }
        if (typeof obj.dispose === 'function') obj.dispose();
      } else {
        disposeObject(obj);
      }
    } catch {
      /* не критично */
    }
  }
  return group;
}

/**
 * Простой декор вокруг острова соседа: мягкое цветное свечение-ореол под островом
 * в цвет игрока + «буёк»-маячок. Возвращает группу для добавления в слот.
 */
export function createSlotAura(color = '#FFC43D') {
  const g = new THREE.Group();
  g.name = 'ga-slot-aura';

  // Мягкий цветной ореол на столе под островом.
  const glowMat = new THREE.MeshBasicMaterial({
    map: createGlowTexture(color, 256),
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const glowGeo = new THREE.PlaneGeometry(44, 34);
  glowGeo.rotateX(-Math.PI / 2);
  const glow = new THREE.Mesh(glowGeo, glowMat);
  glow.position.set(0, -2.53, 0);
  glow.renderOrder = 1;
  glow.raycast = () => {};
  g.add(glow);

  // Светящаяся рамка-обводка вокруг острова в цвет игрока (плоскость с CanvasTexture).
  const borderTex = createBorderTexture(color);
  const ringMat = new THREE.MeshBasicMaterial({
    map: borderTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const ringGeo = new THREE.PlaneGeometry(31.2, 21.0);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(0, -1.05, 0);
  ring.renderOrder = 2;
  ring.raycast = () => {};
  g.add(ring);

  return { group: g, glowMat, ringMat, borderTex };
}

/** Текстура светящейся рамки со скруглёнными углами в цвет игрока. */
function createBorderTexture(color) {
  const w = 512;
  const h = Math.round((w * 21.0) / 31.2); // 345
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const m = 10;
  const r = 34;
  const rr = (inset) => {
    const x = m + inset;
    const y = m + inset;
    const ww = w - (m + inset) * 2;
    const hh = h - (m + inset) * 2;
    const rad = Math.max(4, r - inset * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + ww - rad, y);
    ctx.quadraticCurveTo(x + ww, y, x + ww, y + rad);
    ctx.lineTo(x + ww, y + hh - rad);
    ctx.quadraticCurveTo(x + ww, y + hh, x + ww - rad, y + hh);
    ctx.lineTo(x + rad, y + hh);
    ctx.quadraticCurveTo(x, y + hh, x, y + hh - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  };
  ctx.strokeStyle = color;
  ctx.join = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 14;
  rr(0);
  ctx.stroke();
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = 4;
  rr(0);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'ga-slot-border';
  return tex;
}

/** Детерминированный цвет-«переливашка» для декора (не используется в физике). */
export function pickAccent(seed = 1) {
  const rng = seededRandom(seed * 31 + 7);
  const colors = ['#FFC43D', '#4CC9F0', '#FF7A59', '#63D68B', '#C9A0FF'];
  return colors[Math.floor(rng() * colors.length)];
}

export { SCENE_COLORS };

/* ───────────────────── Живое окружение главного острова ───────────────────── */

/** Мягкая круглая текстура для светлячков и лепестков. */
function createSoftDotTexture(core = '#fff6c8', edge = 'rgba(255,214,110,0)') {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, core);
  g.addColorStop(0.6, 'rgba(255,220,130,0.35)');
  g.addColorStop(1, edge);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'ga-soft-dot';
  return tex;
}

/**
 * Создаёт живность и атмосферу главного острова: светлячки, летающая пыльца
 * и бабочки над кромкой газона. Всё анимируется вручную в update(t, dt).
 */
function createMainLife(terrain, quality) {
  const rng = seededRandom(0x6a11);
  const group = new THREE.Group();
  group.name = 'ga-main-life';
  const disposables = [];
  const high = quality !== 'low';

  // 1. Светлячки (тёплые жёлто-зелёные искорки, медленно кружат над полянами).
  const fireflyCount = high ? 54 : 26;
  const fireflyBase = new Float32Array(fireflyCount * 3);
  const fireflyPhase = new Float32Array(fireflyCount * 3);
  const fireflyPos = new Float32Array(fireflyCount * 3);
  for (let i = 0; i < fireflyCount; i++) {
    // селим по периметру и у реки, чтобы не мешали читать центр поля
    const edgeBias = i % 3 === 0;
    const x = (rng() * 2 - 1) * (edgeBias ? 14.2 : 12.5);
    const z = (rng() * 2 - 1) * (edgeBias ? 8.6 : 7.4);
    fireflyBase[i * 3] = x;
    fireflyBase[i * 3 + 1] = 0.55 + rng() * 2.3;
    fireflyBase[i * 3 + 2] = z;
    fireflyPhase[i * 3] = rng() * Math.PI * 2;
    fireflyPhase[i * 3 + 1] = 0.4 + rng() * 0.9;
    fireflyPhase[i * 3 + 2] = rng() * Math.PI * 2;
  }
  const fireflyGeo = new THREE.BufferGeometry();
  fireflyGeo.setAttribute('position', new THREE.BufferAttribute(fireflyPos, 3));
  const fireflyTex = createSoftDotTexture('#fff2a0');
  const fireflyMat = new THREE.PointsMaterial({
    map: fireflyTex,
    color: 0xffe680,
    size: 0.42,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const fireflies = new THREE.Points(fireflyGeo, fireflyMat);
  fireflies.name = 'ga-fireflies';
  fireflies.frustumCulled = false;
  fireflies.raycast = () => {};
  group.add(fireflies);
  disposables.push(fireflyGeo, fireflyTex, fireflyMat);

  // 2. Летающая пыльца/лепестки: лёгкие светлые точки, плывущие по ветру.
  const pollenCount = high ? 90 : 40;
  const pollenBase = new Float32Array(pollenCount * 3);
  const pollenPos = new Float32Array(pollenCount * 3);
  const pollenDrift = new Float32Array(pollenCount * 3);
  for (let i = 0; i < pollenCount; i++) {
    pollenBase[i * 3] = rng() * 32 - 16;
    pollenBase[i * 3 + 1] = 0.25 + rng() * 4.4;
    pollenBase[i * 3 + 2] = rng() * 22 - 11;
    pollenDrift[i * 3] = 0.25 + rng() * 0.55; // скорость по X
    pollenDrift[i * 3 + 1] = rng() * Math.PI * 2; // фаза покачивания
    pollenDrift[i * 3 + 2] = 0.15 + rng() * 0.35; // скорость по Z
  }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPos, 3));
  const pollenTex = createSoftDotTexture('rgba(255,255,235,0.95)', 'rgba(255,255,235,0)');
  const pollenMat = new THREE.PointsMaterial({
    map: pollenTex,
    color: 0xf2ffe0,
    size: 0.2,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const pollen = new THREE.Points(pollenGeo, pollenMat);
  pollen.name = 'ga-pollen';
  pollen.frustumCulled = false;
  pollen.raycast = () => {};
  group.add(pollen);
  disposables.push(pollenGeo, pollenTex, pollenMat);

  // 3. Бабочки: маленькие тёплые искорки, порхающие по эллипсам у кромки газона.
  const butterflies = [];
  const butterflyTex = createSoftDotTexture('rgba(255,236,170,0.95)', 'rgba(255,190,90,0)');
  disposables.push(butterflyTex);
  const bColors = [
    [1.0, 0.86, 0.42],
    [1.0, 0.7, 0.55],
    [0.8, 0.92, 1.0],
    [0.98, 0.95, 0.72],
    [1.0, 0.78, 0.9],
  ];
  const bCount = high ? 9 : 4;
  for (let i = 0; i < bCount; i++) {
    const mat = new THREE.SpriteMaterial({
      map: butterflyTex,
      color: new THREE.Color().setRGB(...bColors[i % bColors.length]),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    });
    const sp = new THREE.Sprite(mat);
    const s = 0.3 + rng() * 0.14;
    sp.scale.set(s * 1.5, s, 1);
    sp.renderOrder = 8;
    sp.raycast = () => {};
    sp.name = `ga-butterfly-${i}`;
    group.add(sp);
    butterflies.push({
      sprite: sp,
      mat,
      cx: (rng() * 2 - 1) * 9.5,
      cz: (rng() * 2 - 1) * 5.5,
      rx: 1.4 + rng() * 2.4,
      rz: 0.9 + rng() * 1.7,
      speed: 0.35 + rng() * 0.5,
      phase: rng() * Math.PI * 2,
      baseY: 1.3 + rng() * 1.6,
      dir: rng() > 0.5 ? 1 : -1,
      flap: 5 + rng() * 4,
      scale: s,
    });
    disposables.push(mat);
  }

  let energy = 0; // 0 — день, 1 — ночь (для яркости светлячков)
  return {
    group,
    disposables,
    high,
    update(t, dt, isNight) {
      if (typeof isNight === 'number') energy += (isNight - energy) * Math.min(1, dt * 0.8);

      // Светлячки: круговые блуждания + мерцание.
      for (let i = 0; i < fireflyCount; i++) {
        const k = i * 3;
        const ph = fireflyPhase[k];
        const sp = fireflyPhase[k + 1];
        const ph2 = fireflyPhase[k + 2];
        const x = fireflyBase[k] + Math.sin(t * sp * 0.42 + ph) * 1.7 + Math.sin(t * 0.9 + ph2) * 0.4;
        const y = fireflyBase[k + 1] + Math.sin(t * sp * 0.7 + ph2) * 0.55;
        const z = fireflyBase[k + 2] + Math.cos(t * sp * 0.38 + ph2) * 1.5 + Math.cos(t * 0.7 + ph) * 0.4;
        fireflyPos[k] = x;
        fireflyPos[k + 1] = y;
        fireflyPos[k + 2] = z;
      }
      fireflyGeo.attributes.position.needsUpdate = true;
      fireflyMat.opacity = 0.42 + 0.48 * energy + 0.08 * Math.sin(t * 2.3);

      // Пыльца: равномерный дрейф по ветру с заворачиванием за границы.
      for (let i = 0; i < pollenCount; i++) {
        const k = i * 3;
        let x = pollenBase[k] + t * pollenDrift[k];
        let z = pollenBase[k + 2] + t * pollenDrift[k + 2];
        x = (((x + 16) % 32) + 32) % 32 - 16;
        z = (((z + 11) % 22) + 22) % 22 - 11;
        pollenPos[k] = x + Math.sin(t * 0.8 + pollenDrift[k + 1]) * 0.35;
        pollenPos[k + 1] = pollenBase[k + 1] + Math.sin(t * 0.6 + pollenDrift[k + 1] * 1.7) * 0.4;
        pollenPos[k + 2] = z + Math.cos(t * 0.5 + pollenDrift[k + 1]) * 0.25;
      }
      pollenGeo.attributes.position.needsUpdate = true;
      pollenMat.opacity = 0.3 + 0.25 * (1 - energy);

      // Бабочки.
      for (const b of butterflies) {
        const a = t * b.speed * b.dir + b.phase;
        const x = b.cx + Math.cos(a) * b.rx + Math.sin(a * 2.3) * 0.35;
        const z = b.cz + Math.sin(a) * b.rz + Math.cos(a * 1.9) * 0.3;
        const y = b.baseY + Math.sin(t * 1.7 + b.phase) * 0.42;
        b.sprite.position.set(x, y, z);
        const flap = 0.55 + 0.45 * Math.abs(Math.sin(t * b.flap + b.phase));
        b.sprite.scale.set(b.scale * 1.5 * flap, b.scale * (0.75 + 0.25 * flap), 1);
        b.mat.opacity = 0.35 + 0.6 * (1 - energy);
      }
    },
  };
}

/**
 * Превращает сцену в «Зелёный архипелаг»: атмосфера, увеличенный стол, широкая
 * карта теней, живой газон и мелкая живность. Возвращает снимок исходных
 * значений для restoreMainScene().
 *
 * @param {object} sm экземпляр SceneManager
 */
export function tuneMainScene(sm) {
  const saved = {
    background: null,
    fog: null,
    exposure: 1,
    life: null,
    table: null,
    tableScale: null,
    glow: null,
    glowScale: null,
    eraEnv: null,
  };
  if (!sm) return saved;
  const scene = sm.scene;
  const renderer = sm.renderer;
  const terrain = sm.terrain;
  if (scene) {
    saved.background = scene.background;
    saved.fog = scene.fog;
  }
  if (renderer) saved.exposure = renderer.toneMappingExposure;

  applyAtmosphere(scene, renderer);
  decorateMainTerrain(terrain, renderer);

  // Запоминаем исходные масштабы, чтобы вернуть их при выгрузке мода.
  const group = terrain && terrain.group;
  if (group) {
    const table = findChild(group, 'terrain-table');
    const glow = findChild(group, 'terrain-table-glow');
    if (table) saved.tableScale = table.scale.clone();
    if (glow) saved.glowScale = glow.scale.clone();
    saved.table = table;
    saved.glow = glow;

    const sun = findChild(group, 'ga-sun');
    if (sun && sun.shadow) {
      const high = sm.quality !== 'low';
      const size = high ? 2048 : 1024;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) {
          sun.shadow.map.dispose();
          sun.shadow.map = null;
        }
      }
      // Пересчёт карты теней на новую область, иначе первый кадр будет без теней.
      if (renderer && renderer.shadowMap) renderer.shadowMap.needsUpdate = true;
      sun.shadow.needsUpdate = true;
    }

    try {
      saved.life = createMainLife(terrain, sm.quality || 'high');
      group.add(saved.life.group);
    } catch (err) {
      console.warn('[green-archipelago] life init:', err);
      saved.life = null;
    }
  }
  try {
    saved.eraEnv = createEraEnvironment(sm.scene, terrain, sm.quality || 'high');
  } catch (err) {
    console.warn('[green-archipelago] era env init:', err);
    saved.eraEnv = null;
  }
  return saved;
}

/** Покадровое обновление живности главного острова (вызывается из тика мода). */
export function updateMainLife(life, t, dt, era = 0, renderer = null, eraEnv = null) {
  if (eraEnv && typeof eraEnv.update === 'function') {
    eraEnv.update(t, dt, era, renderer);
  }
  if (!life || typeof life.update !== 'function') return;
  // Мягкие «сумерки» с тем же периодом, что и цикл освещения террейна (84 с):
  // светлячки и бабочки то разгораются, то почти гаснут.
  const cycle = 84;
  const wave = 0.5 - 0.5 * Math.cos((t / cycle) * Math.PI * 2);
  const night = 0.55 + 0.4 * wave;
  life.update(t, dt, night);
}

/** Возвращает сцене исходный вид (при выгрузке мода / смене сцены). */
export function restoreMainScene(sm, saved) {
  if (!sm || !saved) return;
  try {
    if (saved.eraEnv) {
      saved.eraEnv.dispose();
      saved.eraEnv = null;
    }
  } catch {
    /* ignore */
  }
  try {
    if (saved.life) {
      const g = saved.life.group;
      if (g.parent) g.parent.remove(g);
      for (const d of saved.life.disposables || []) {
        try {
          if (d && typeof d.dispose === 'function') d.dispose();
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  try {
    if (saved.table && saved.tableScale) saved.table.scale.copy(saved.tableScale);
    if (saved.glow && saved.glowScale) saved.glow.scale.copy(saved.glowScale);
  } catch {
    /* ignore */
  }
  try {
    if (sm.scene) {
      if (saved.background !== undefined) sm.scene.background = saved.background;
      if (saved.fog !== undefined) sm.scene.fog = saved.fog;
    }
    if (sm.renderer && Number.isFinite(saved.exposure)) sm.renderer.toneMappingExposure = saved.exposure;
  } catch {
    /* ignore */
  }
}
