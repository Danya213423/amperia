/**
 * 3D-модели ИИ-войны: ИИ-серверы 4 стадий, ПВО, дроны, ракеты, трассеры и взрывы.
 * Всё собрано из примитивов Three.js, геометрии и материалы переиспользуются.
 */
import * as THREE from 'three';
import { AI_STAGES, AA_LEVELS, DRONE_LEVELS, MISSILE_TYPES } from '@shared/aiWar.js';

const geoCache = new Map();
const matCache = new Map();

function geo(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

function mat(color, opts = {}) {
  const key = `${color}|${opts.emissive || ''}|${opts.ei || 0}|${opts.metal ?? 0.35}|${opts.rough ?? 0.55}|${opts.opacity ?? 1}|${opts.transparent ? 1 : 0}`;
  if (!matCache.has(key)) {
    matCache.set(
      key,
      new THREE.MeshStandardMaterial({
        color,
        emissive: opts.emissive || '#000000',
        emissiveIntensity: opts.ei ?? 0,
        metalness: opts.metal ?? 0.35,
        roughness: opts.rough ?? 0.55,
        transparent: Boolean(opts.transparent),
        opacity: opts.opacity ?? 1,
      }),
    );
  }
  return matCache.get(key);
}

function box(parent, w, h, d, x, y, z, material, ry = 0) {
  const m = new THREE.Mesh(geo(`b:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d)), material);
  m.position.set(x, y, z);
  if (ry) m.rotation.y = ry;
  parent.add(m);
  return m;
}

function cyl(parent, rt, rb, h, seg, x, y, z, material, rx = 0, rz = 0) {
  const m = new THREE.Mesh(geo(`c:${rt}:${rb}:${h}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg)), material);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.rotation.z = rz;
  parent.add(m);
  return m;
}

function sphere(parent, r, seg, x, y, z, material) {
  const m = new THREE.Mesh(geo(`s:${r}:${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(6, Math.floor(seg * 0.7)))), material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function cone(parent, r, h, seg, x, y, z, material, rx = 0, rz = 0) {
  const m = new THREE.Mesh(geo(`k:${r}:${h}:${seg}`, () => new THREE.ConeGeometry(r, h, seg)), material);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.rotation.z = rz;
  parent.add(m);
  return m;
}

function torus(parent, r, tube, x, y, z, material, rx = Math.PI / 2) {
  const m = new THREE.Mesh(geo(`t:${r}:${tube}`, () => new THREE.TorusGeometry(r, tube, 8, 24)), material);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  parent.add(m);
  return m;
}

const DARK = '#1b2430';
const METAL = '#3a4a5e';
const LIGHT = '#9fb3c8';

/* ─────────────────────────── ИИ-сервер ─────────────────────────── */

export function createAiServerModel(stage = 1, accent = '#8be9fd') {
  const s = Math.max(1, Math.min(AI_STAGES.length, Math.round(stage || 1)));
  const def = AI_STAGES[s - 1];
  const color = accent || def.color;
  const g = new THREE.Group();
  g.name = `ai-server-${s}`;

  const dark = mat(DARK, { metal: 0.5, rough: 0.45 });
  const metal = mat(METAL, { metal: 0.7, rough: 0.35 });
  const light = mat(LIGHT, { metal: 0.4, rough: 0.4 });
  const glow = mat(color, { emissive: color, ei: 1.6, metal: 0.1, rough: 0.25 });
  const glowSoft = mat(color, { emissive: color, ei: 0.55, metal: 0.2, rough: 0.4 });

  // Общий фундамент.
  cyl(g, 0.46, 0.54, 0.12, 10, 0, 0.06, 0, dark);
  cyl(g, 0.34, 0.42, 0.1, 8, 0, 0.17, 0, metal);

  const core = new THREE.Group();
  core.position.y = 0.2;
  g.add(core);

  if (s === 1) {
    // Нищая модель: лачужка с антенной и одним тусклым глазком.
    box(core, 0.5, 0.34, 0.42, 0, 0.17, 0, metal);
    box(core, 0.56, 0.06, 0.48, 0, 0.37, 0, dark);
    box(core, 0.16, 0.12, 0.04, 0, 0.2, 0.22, glowSoft);
    cyl(core, 0.015, 0.015, 0.42, 5, 0.16, 0.58, -0.1, light);
    sphere(core, 0.045, 8, 0.16, 0.82, -0.1, glow);
    box(core, 0.08, 0.08, 0.08, -0.18, 0.44, 0.12, dark);
  } else if (s === 2) {
    // Нейросеть: стойка с двумя светящимися модулями и радаром.
    box(core, 0.52, 0.62, 0.44, 0, 0.31, 0, metal);
    box(core, 0.58, 0.07, 0.5, 0, 0.65, 0, dark);
    for (let i = 0; i < 3; i += 1) {
      box(core, 0.34, 0.07, 0.04, 0, 0.16 + i * 0.15, 0.23, i === 1 ? glow : glowSoft);
    }
    cyl(core, 0.03, 0.03, 0.5, 6, -0.2, 0.9, -0.12, light);
    const dish = new THREE.Group();
    dish.position.set(-0.2, 1.12, -0.12);
    dish.rotation.x = -0.5;
    core.add(dish);
    cyl(dish, 0.2, 0.06, 0.08, 10, 0, 0, 0, light, Math.PI / 2);
    sphere(dish, 0.04, 8, 0, 0.06, 0.02, glow);
    g.userData.spin = [dish];
  } else if (s === 3) {
    // Гиперсеть: две башни, кольцо и парящее ядро.
    box(core, 0.62, 0.12, 0.52, 0, 0.06, 0, dark);
    box(core, 0.18, 0.72, 0.18, -0.22, 0.44, 0, metal);
    box(core, 0.18, 0.72, 0.18, 0.22, 0.44, 0, metal);
    box(core, 0.56, 0.08, 0.2, 0, 0.82, 0, dark);
    for (let i = 0; i < 4; i += 1) {
      box(core, 0.05, 0.1, 0.05, -0.22, 0.3 + i * 0.14, 0.1, glowSoft);
      box(core, 0.05, 0.1, 0.05, 0.22, 0.3 + i * 0.14, 0.1, glowSoft);
    }
    const ring = torus(core, 0.34, 0.025, 0, 0.62, 0, glow);
    ring.rotation.x = 0.35;
    const ring2 = torus(core, 0.26, 0.02, 0, 0.62, 0, glowSoft);
    ring2.rotation.x = -0.5;
    const orb = sphere(core, 0.13, 12, 0, 0.62, 0, glow);
    g.userData.spin = [ring, ring2];
    g.userData.pulse = [orb];
  } else {
    // Сингулярность: парящее ядро в кольцах, шпили и лучи.
    cyl(core, 0.4, 0.5, 0.14, 12, 0, 0.07, 0, dark);
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const px = Math.cos(a) * 0.34;
      const pz = Math.sin(a) * 0.34;
      box(core, 0.1, 0.5, 0.1, px, 0.35, pz, metal, -a);
      sphere(core, 0.05, 8, px, 0.62, pz, glow);
    }
    const orb = sphere(core, 0.2, 16, 0, 0.95, 0, glow);
    const ringA = torus(core, 0.42, 0.03, 0, 0.95, 0, glow);
    ringA.rotation.x = 0.5;
    const ringB = torus(core, 0.34, 0.025, 0, 0.95, 0, glowSoft);
    ringB.rotation.x = -0.7;
    ringB.rotation.y = 0.6;
    const ringC = torus(core, 0.5, 0.02, 0, 0.95, 0, glowSoft);
    ringC.rotation.x = 1.2;
    cyl(core, 0.02, 0.02, 0.7, 6, 0, 1.35, 0, light);
    sphere(core, 0.06, 8, 0, 1.72, 0, glow);
    g.userData.spin = [ringA, ringB, ringC];
    g.userData.pulse = [orb];
  }

  // Цветная аура-кольцо на земле.
  const aura = torus(g, 0.56, 0.025, 0, 0.03, 0, glowSoft);
  aura.rotation.x = Math.PI / 2;
  g.userData.aura = aura;
  g.userData.core = core;
  g.userData.stage = s;
  g.userData.color = color;
  return g;
}

/* ─────────────────────────── ПВО ─────────────────────────── */

export function createAaTurretModel(level = 1) {
  const lv = Math.max(1, Math.min(AA_LEVELS.length, Math.round(level || 1)));
  const g = new THREE.Group();
  g.name = `aa-${lv}`;
  const dark = mat(DARK, { metal: 0.5, rough: 0.45 });
  const metal = mat(METAL, { metal: 0.7, rough: 0.35 });
  const yellow = mat('#ffe066', { emissive: '#ffe066', ei: 1.2, metal: 0.2, rough: 0.3 });
  const green = mat('#63d68b', { emissive: '#63d68b', ei: 0.8, metal: 0.2, rough: 0.3 });

  cyl(g, 0.34, 0.42, 0.12, 8, 0, 0.06, 0, dark);
  cyl(g, 0.22, 0.28, 0.16, 8, 0, 0.2, 0, metal);

  const head = new THREE.Group();
  head.position.y = 0.34;
  g.add(head);
  box(head, 0.34, 0.2, 0.34, 0, 0.1, 0, metal);
  box(head, 0.26, 0.08, 0.26, 0, 0.24, 0, dark);

  const barrels = lv >= 4 ? 4 : lv >= 2 ? 2 : 1;
  const barrelLen = 0.42 + lv * 0.05;
  for (let i = 0; i < barrels; i += 1) {
    const ox = barrels === 1 ? 0 : (i - (barrels - 1) / 2) * 0.11;
    const b = cyl(head, 0.035, 0.045, barrelLen, 6, ox, 0.16, 0.26 + barrelLen / 2, i % 2 ? yellow : metal, Math.PI / 2);
    b.rotation.x = Math.PI / 2;
  }
  // Радарная тарелка.
  const dish = new THREE.Group();
  dish.position.set(0, 0.34, -0.1);
  dish.rotation.x = -0.6;
  head.add(dish);
  cyl(dish, 0.16 + lv * 0.012, 0.04, 0.06, 10, 0, 0, 0, green, Math.PI / 2);
  sphere(dish, 0.035, 8, 0, 0.05, 0.02, yellow);

  // Броня по бокам с ростом уровня.
  if (lv >= 3) {
    box(head, 0.08, 0.16, 0.3, -0.22, 0.1, 0, dark);
    box(head, 0.08, 0.16, 0.3, 0.22, 0.1, 0, dark);
  }
  if (lv >= 5) {
    box(head, 0.4, 0.06, 0.4, 0, 0.3, 0, yellow);
  }

  g.userData.head = head;
  g.userData.dish = dish;
  g.userData.level = lv;
  return g;
}

/* ─────────────────────────── Дрон ─────────────────────────── */

export function createDroneModel(level = 1, accent = '#8be9fd') {
  const lv = Math.max(1, Math.min(DRONE_LEVELS.length, Math.round(level || 1)));
  const g = new THREE.Group();
  g.name = `drone-${lv}`;
  const dark = mat(DARK, { metal: 0.6, rough: 0.35 });
  const metal = mat(METAL, { metal: 0.7, rough: 0.3 });
  const glow = mat(accent, { emissive: accent, ei: 1.4, metal: 0.1, rough: 0.3 });
  const red = mat('#ff4d4d', { emissive: '#ff4d4d', ei: 1.8, metal: 0.1, rough: 0.25 });

  const scale = 0.85 + lv * 0.06;
  g.scale.setScalar(scale);
  const body = new THREE.Group();
  g.add(body);

  // Корпус.
  box(body, 0.26, 0.1, 0.34, 0, 0, 0, metal);
  box(body, 0.18, 0.06, 0.2, 0, 0.07, 0.02, dark);
  sphere(body, 0.055, 8, 0, 0.02, 0.19, red);
  if (lv >= 3) {
    box(body, 0.34, 0.05, 0.22, 0, -0.02, -0.02, dark);
  }
  if (lv >= 5) {
    box(body, 0.1, 0.08, 0.42, 0, 0.02, 0, glow);
  }

  const rotors = [];
  const arms = [
    [-0.2, -0.2],
    [0.2, -0.2],
    [-0.2, 0.2],
    [0.2, 0.2],
  ];
  for (const [ax, az] of arms) {
    box(body, 0.04, 0.03, 0.04, ax * 0.55, 0.02, az * 0.55, dark);
    const rotor = new THREE.Group();
    rotor.position.set(ax, 0.08, az);
    body.add(rotor);
    cyl(rotor, 0.015, 0.015, 0.06, 5, 0, -0.03, 0, metal);
    const blade = box(rotor, 0.24, 0.012, 0.035, 0, 0.01, 0, glow);
    const blade2 = box(rotor, 0.035, 0.012, 0.24, 0, 0.01, 0, glow);
    rotor.userData.blades = [blade, blade2];
    rotors.push(rotor);
  }
  g.userData.body = body;
  g.userData.rotors = rotors;
  g.userData.level = lv;
  return g;
}

/* ─────────────────────────── Ракета ─────────────────────────── */

export function createMissileModel(kind = 'ballistic') {
  const def = MISSILE_TYPES[kind] || MISSILE_TYPES.ballistic;
  const g = new THREE.Group();
  g.name = `missile-${def.key}`;
  const dark = mat(DARK, { metal: 0.6, rough: 0.35 });
  const metal = mat(METAL, { metal: 0.75, rough: 0.3 });
  const glow = mat(def.color, { emissive: def.color, ei: 1.8, metal: 0.1, rough: 0.25 });
  const flame = mat('#ffb347', { emissive: '#ffb347', ei: 2.4, metal: 0, rough: 0.2, transparent: true, opacity: 0.9 });

  const big = def.key === 'oreshnik';
  const len = big ? 0.9 : 0.62;
  const rad = big ? 0.11 : 0.075;
  // Нос смотрит в +Z (по направлению полёта).
  cyl(g, rad * 0.55, rad, len, 8, 0, 0, 0, metal, Math.PI / 2);
  cone(g, rad * 0.55, big ? 0.28 : 0.2, 8, 0, 0, len / 2 + (big ? 0.14 : 0.1), glow, Math.PI / 2);
  // Стабилизаторы.
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    const fin = box(g, 0.03, big ? 0.24 : 0.16, big ? 0.26 : 0.18, Math.cos(a) * rad * 1.5, Math.sin(a) * rad * 1.5, -len / 2 + 0.12, dark);
    fin.rotation.z = a;
  }
  if (big) {
    // Орешник: разделяющиеся блоки и красные полосы.
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2;
      cyl(g, 0.035, 0.035, 0.34, 6, Math.cos(a) * 0.15, Math.sin(a) * 0.15, -0.12, dark, Math.PI / 2);
      sphere(g, 0.04, 6, Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0.06, glow);
    }
    torus(g, rad * 1.15, 0.018, 0, 0, 0.08, glow, Math.PI / 2);
  } else {
    torus(g, rad * 1.1, 0.014, 0, 0, 0.05, glow, Math.PI / 2);
  }
  // Пламя.
  const flameMesh = cone(g, rad * 0.8, big ? 0.55 : 0.4, 8, 0, 0, -len / 2 - (big ? 0.26 : 0.18), flame, -Math.PI / 2);
  g.userData.flame = flameMesh;
  g.userData.kind = def.key;
  return g;
}

/* ─────────────────────────── Эффекты ─────────────────────────── */

export function createTracerMesh(color = '#ffe066') {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false });
  const mesh = new THREE.Mesh(geo('tracer', () => new THREE.CylinderGeometry(0.025, 0.025, 1, 5)), material);
  mesh.userData.ownMaterial = true;
  return mesh;
}

export function createExplosionMesh(color = '#ff9f43') {
  const g = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
  const sphereMesh = new THREE.Mesh(geo('boom-s', () => new THREE.SphereGeometry(0.5, 10, 8)), material);
  const ringMaterial = new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.85, depthWrite: false });
  const ring = new THREE.Mesh(geo('boom-r', () => new THREE.TorusGeometry(0.6, 0.05, 6, 20)), ringMaterial);
  ring.rotation.x = Math.PI / 2;
  g.add(sphereMesh, ring);
  g.userData.materials = [material, ringMaterial];
  g.userData.sphere = sphereMesh;
  g.userData.ring = ring;
  return g;
}

export function disposeObject(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.userData?.ownMaterial && obj.material) {
      obj.material.dispose?.();
    }
    if (obj.userData?.materials) {
      for (const m of obj.userData.materials) m.dispose?.();
    }
  });
}
