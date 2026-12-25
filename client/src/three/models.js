/**
 * models.js — процедурные low-poly модели зданий и городов АМПЕРИИ.
 *
 * Экспорт:
 *   MODEL_INFO, CITY_MODEL_INFO
 *   createBuildingMesh(type, { ghost, blueprint, accent }) -> THREE.Group
 *   createCityMesh(cityId, { locked, accent }) -> THREE.Group
 *
 * Все геометрии и материалы создаются на инстанс (кэшируются внутри одного
 * построителя), чтобы disposeObject() из materials.js был безопасен.
 * Общие только текстуры свечения из createGlowTexture() (userData.shared).
 */
import * as THREE from 'three';
import {
  SCENE_COLORS,
  std,
  emissive,
  createGlowTexture,
  createCanvasTexture,
  seededRandom,
} from './materials.js';
import { CITIES, CITY_BY_ID } from '@shared/config.js';

export const MODEL_INFO = {
  mini: { labelY: 0.82, height: 0.63, footprint: [0.82, 0.74] },
  battery: { labelY: 0.86, height: 0.64, footprint: [0.82, 0.7] },
  transformer: { labelY: 0.98, height: 0.79, footprint: [0.84, 0.78] },
  steam: { labelY: 1.45, height: 1.38, footprint: [0.86, 0.82] },
  hydro: { labelY: 1.04, height: 0.83, footprint: [0.86, 0.84] },
  nuclear: { labelY: 1.02, height: 0.85, footprint: [0.86, 0.86] },
  plasma: { labelY: 1.68, height: 1.95, footprint: [0.84, 0.84] },
};

export const CITY_MODEL_INFO = {
  novgorod: { labelY: 1.22 },
  svetlogorsk: { labelY: 1.08 },
  mednogorsk: { labelY: 1.14 },
  atomgrad: { labelY: 1.24 },
};

const TAU = Math.PI * 2;
const HALF_PI = Math.PI / 2;

/* ─────────────────────────── мелкие утилиты ─────────────────────────── */

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000 + 1;
}

/** Детерминированный «шум» [0..1) по числу — без Math.random в рантайме. */
function hash01(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const clampNum = (v, a, b) => Math.min(b, Math.max(a, v));
const noRaycast = () => {};

/* ─────────────────────────── построитель модели ─────────────────────────── */

function createBuilder(seed = 1) {
  const group = new THREE.Group();
  const geoCache = new Map();
  const matCache = new Map();
  const rand = seededRandom(seed);
  const anim = {
    rotors: [],
    pulses: [],
    glows: [],
    windows: [],
    puffs: [],
    flows: [],
    orbits: [],
    custom: [],
  };

  function geometry(key, make) {
    let g = geoCache.get(key);
    if (!g) {
      g = make();
      geoCache.set(key, g);
    }
    return g;
  }

  function attach(geom, mat, x = 0, y = 0, z = 0, opts = {}) {
    const m = new THREE.Mesh(geom, mat);
    m.position.set(x, y, z);
    if (opts.rx !== undefined) m.rotation.x = opts.rx;
    if (opts.ry !== undefined) m.rotation.y = opts.ry;
    if (opts.rz !== undefined) m.rotation.z = opts.rz;
    if (opts.sx !== undefined || opts.sy !== undefined || opts.sz !== undefined) {
      m.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    }
    m.castShadow = opts.cast !== false;
    m.receiveShadow = opts.recv === true;
    (opts.parent || group).add(m);
    return m;
  }

  const b = {
    group,
    anim,
    rand,
    accent: '#FFC43D',
    locked: false,
    trimMat: null,
    lampMat: null,

    /* материалы (кэш на инстанс) */
    mat(color, opts = {}) {
      const key = `M|${color}|${JSON.stringify(opts)}`;
      let m = matCache.get(key);
      if (!m) {
        m = std(color, opts);
        matCache.set(key, m);
      }
      return m;
    },
    emi(color, intensity = 1.8, opts = {}) {
      const key = `E|${color}|${intensity}|${JSON.stringify(opts)}`;
      let m = matCache.get(key);
      if (!m) {
        m = emissive(color, intensity, opts);
        matCache.set(key, m);
      }
      return m;
    },
    /** Уникальный emissive-материал (для пульсации, не разделяемый с другими). */
    emiU(color, intensity = 1.8, opts = {}) {
      return emissive(color, intensity, opts);
    },

    /* геометрии (кэш на инстанс) */
    box(w, h, d, mat, x = 0, y = 0, z = 0, opts = {}) {
      const g = geometry(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
      return attach(g, mat, x, y, z, opts);
    },
    cyl(rTop, rBot, h, seg, mat, x = 0, y = 0, z = 0, opts = {}) {
      const open = !!opts.open;
      const g = geometry(
        `cyl|${rTop}|${rBot}|${h}|${seg}|${open ? 1 : 0}`,
        () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open),
      );
      return attach(g, mat, x, y, z, opts);
    },
    sphere(r, mat, x = 0, y = 0, z = 0, opts = {}) {
      const ws = opts.ws ?? 12;
      const hs = opts.hs ?? 8;
      const theta = opts.theta ?? Math.PI;
      const g = geometry(
        `sph|${r}|${ws}|${hs}|${theta}`,
        () => new THREE.SphereGeometry(r, ws, hs, 0, TAU, 0, theta),
      );
      return attach(g, mat, x, y, z, opts);
    },
    cone(r, h, seg, mat, x = 0, y = 0, z = 0, opts = {}) {
      const g = geometry(`cone|${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
      return attach(g, mat, x, y, z, opts);
    },
    torus(R, tube, mat, x = 0, y = 0, z = 0, opts = {}) {
      const rs = opts.rs ?? 6;
      const ts = opts.ts ?? 20;
      const arc = opts.arc ?? TAU;
      const g = geometry(
        `tor|${R}|${tube}|${rs}|${ts}|${arc}`,
        () => new THREE.TorusGeometry(R, tube, rs, ts, arc),
      );
      return attach(g, mat, x, y, z, opts);
    },
    lathe(points, seg, mat, x = 0, y = 0, z = 0, opts = {}) {
      const key = `lat|${seg}|${points.map((p) => `${p[0]},${p[1]}`).join(';')}`;
      const g = geometry(key, () => {
        const pts = points.map((p) => new THREE.Vector2(p[0], p[1]));
        return new THREE.LatheGeometry(pts, seg);
      });
      return attach(g, mat, x, y, z, opts);
    },
    plane(w, h, mat, x = 0, y = 0, z = 0, opts = {}) {
      const g = geometry(`pln|${w}|${h}`, () => new THREE.PlaneGeometry(w, h));
      return attach(g, mat, x, y, z, opts);
    },
    circle(r, seg, mat, x = 0, y = 0, z = 0, opts = {}) {
      const g = geometry(`cir|${r}|${seg}`, () => new THREE.CircleGeometry(r, seg));
      return attach(g, mat, x, y, z, opts);
    },
    octa(r, mat, x = 0, y = 0, z = 0, opts = {}) {
      const g = geometry(`oct|${r}`, () => new THREE.OctahedronGeometry(r, 0));
      return attach(g, mat, x, y, z, opts);
    },
    tube(points, radius, mat, opts = {}) {
      const pts = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
      const g = new THREE.TubeGeometry(curve, opts.ts ?? 16, radius, opts.rs ?? 6, false);
      return attach(g, mat, 0, 0, 0, opts);
    },

    /* спрайт свечения / пара (своя SpriteMaterial на спрайт) */
    sprite(color, opts = {}) {
      const map = createGlowTexture(color, opts.texSize ?? 64);
      const additive = opts.additive !== false;
      const mat = new THREE.SpriteMaterial({
        map,
        color: 0xffffff,
        transparent: true,
        opacity: opts.opacity ?? 0.5,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: !additive,
      });
      const sp = new THREE.Sprite(mat);
      const size = opts.size ?? 0.2;
      sp.scale.set(opts.sx ?? size, opts.sy ?? size, 1);
      sp.castShadow = false;
      sp.receiveShadow = false;
      sp.raycast = noRaycast;
      sp.renderOrder = opts.renderOrder ?? (additive ? 7 : 4);
      (opts.parent || group).add(sp);
      return sp;
    },

    /* регистрация анимаций */
    addRotor(obj, axis, speed, opts = {}) {
      anim.rotors.push({ obj, axis, speed, dir: opts.dir ?? 1 });
      return obj;
    },
    addPulse(mat, o = {}) {
      anim.pulses.push({
        mat,
        base: o.base ?? mat.emissiveIntensity ?? 1.5,
        speed: o.speed ?? 2,
        phase: o.phase ?? 0,
        floor: o.floor ?? 0.4,
        pow: o.pow ?? 1,
        energy: o.energy !== false,
        lvl: o.lvl !== false,
        upgrade: o.upgrade !== false,
      });
      return mat;
    },
    addGlow(sp, o = {}) {
      anim.glows.push({
        sp,
        base: o.base ?? sp.material.opacity,
        speed: o.speed ?? 2,
        phase: o.phase ?? 0,
        floor: o.floor ?? 0.35,
        pow: o.pow ?? 1,
        energy: o.energy !== false,
        upgrade: o.upgrade !== false,
        scale: o.scale ?? 0,
        sx: sp.scale.x,
        sy: sp.scale.y,
      });
      return sp;
    },
    addWindow(mat, o = {}) {
      anim.windows.push({
        mat,
        base: o.base ?? mat.emissiveIntensity,
        speed: o.speed ?? 1.8,
        phase: o.phase ?? 0,
        amp: o.amp ?? 0.14,
        lvl: o.lvl !== false,
        upgrade: o.upgrade !== false,
      });
      return mat;
    },
    addFlow(tex, speed = 0.9) {
      anim.flows.push({ tex, speed });
      return tex;
    },
    addOrbit(sp, o = {}) {
      anim.orbits.push({
        sp,
        cx: o.cx ?? 0,
        cz: o.cz ?? 0,
        radius: o.radius ?? 0.3,
        radAmp: o.radAmp ?? 0,
        radSpeed: o.radSpeed ?? 1.2,
        height: o.height ?? 0.8,
        bob: o.bob ?? 0,
        bobSpeed: o.bobSpeed ?? 1.5,
        speed: o.speed ?? 1,
        phase: o.phase ?? 0,
        size: o.size ?? 0,
        opacity: o.opacity ?? 0.8,
        upgrade: o.upgrade !== false,
      });
      return sp;
    },
    addPuff(o = {}) {
      const count = o.count ?? 5;
      const parts = [];
      for (let i = 0; i < count; i += 1) {
        const sp = b.sprite(o.color ?? '#DCEFF2', {
          size: o.size ?? 0.22,
          opacity: 0,
          additive: !!o.additive,
          texSize: o.texSize ?? 64,
          parent: o.parent || null,
        });
        sp.position.set(o.x ?? 0, o.y ?? 0, o.z ?? 0);
        parts.push({
          sp,
          ang: rand() * TAU,
          phase: i / count + rand() * 0.3,
          speedK: 0.78 + rand() * 0.44,
          sizeK: 0.8 + rand() * 0.45,
          radK: 0.45 + rand() * 0.75,
        });
      }
      const em = {
        parts,
        x: o.x ?? 0,
        y: o.y ?? 0,
        z: o.z ?? 0,
        rise: o.rise ?? 0.5,
        driftX: o.driftX ?? 0.05,
        driftZ: o.driftZ ?? 0.02,
        speed: o.speed ?? 0.2,
        size: o.size ?? 0.22,
        grow: o.grow ?? 1.7,
        opacity: o.opacity ?? 0.4,
        spread: o.spread ?? 0.04,
        wobble: o.wobble ?? 0.025,
      };
      anim.puffs.push(em);
      return em;
    },
    onTick(fn) {
      anim.custom.push(fn);
      return fn;
    },
  };

  return b;
}

/* ─────────────────────────── анимационный раннер ─────────────────────────── */

function runAnim(anim, t, d, env) {
  const { power, energy, spinK, lvlK, upPulse } = env;

  for (let i = 0; i < anim.rotors.length; i += 1) {
    const r = anim.rotors[i];
    r.obj.rotation[r.axis] += r.speed * d * spinK * lvlK * r.dir;
  }

  for (let i = 0; i < anim.pulses.length; i += 1) {
    const p = anim.pulses[i];
    const w = 0.5 + 0.5 * Math.sin(t * p.speed + p.phase);
    const k = p.pow !== 1 ? Math.pow(w, p.pow) : w;
    let v = p.base * (p.floor + (1 - p.floor) * k);
    if (p.energy) v *= energy;
    if (p.lvl) v *= lvlK;
    if (p.upgrade) v *= upPulse;
    p.mat.emissiveIntensity = v;
  }

  for (let i = 0; i < anim.glows.length; i += 1) {
    const g = anim.glows[i];
    const w = 0.5 + 0.5 * Math.sin(t * g.speed + g.phase);
    const k = g.pow !== 1 ? Math.pow(w, g.pow) : w;
    let op = g.base * (g.floor + (1 - g.floor) * k);
    if (g.energy) op *= energy;
    if (g.upgrade) op *= upPulse;
    g.sp.material.opacity = op;
    if (g.scale) {
      const sc = 1 + g.scale * (k - 0.5);
      g.sp.scale.set(g.sx * sc, g.sy * sc, 1);
    }
  }

  for (let i = 0; i < anim.windows.length; i += 1) {
    const w = anim.windows[i];
    const flick = 1 - w.amp * (0.5 + 0.5 * Math.sin(t * w.speed + w.phase));
    let v = w.base * flick * energy;
    if (w.lvl) v *= lvlK;
    if (w.upgrade) v *= upPulse;
    w.mat.emissiveIntensity = v;
  }

  const tt = t * (0.55 + 0.45 * power);
  for (let i = 0; i < anim.puffs.length; i += 1) {
    const em = anim.puffs[i];
    for (let j = 0; j < em.parts.length; j += 1) {
      const part = em.parts[j];
      let ph = (tt * em.speed * part.speedK + part.phase) % 1;
      if (ph < 0) ph += 1;
      const r = em.spread * (0.35 + ph * 1.25) * part.radK;
      const sp = part.sp;
      const px = em.x + em.driftX * ph + Math.cos(part.ang) * r + Math.sin(tt * 1.3 + part.ang) * em.wobble * ph;
      const pz = em.z + em.driftZ * ph + Math.sin(part.ang) * r + Math.cos(tt * 1.1 + part.ang) * em.wobble * ph;
      sp.position.set(px, em.y + em.rise * ph, pz);
      const sc = em.size * part.sizeK * (0.55 + em.grow * ph);
      sp.scale.set(sc, sc, 1);
      const fade = Math.sin(Math.PI * ph);
      sp.material.opacity = em.opacity * Math.pow(fade, 0.85) * (0.5 + 0.5 * power);
    }
  }

  for (let i = 0; i < anim.flows.length; i += 1) {
    const f = anim.flows[i];
    if (!f.tex) continue;
    f.tex.offset.y = ((t * f.speed) % 1 + 1) % 1;
    if (f.wobble) f.tex.offset.x = Math.sin(t * 0.9 + (f.phase || 0)) * f.wobble;
  }

  for (let i = 0; i < anim.orbits.length; i += 1) {
    const o = anim.orbits[i];
    const ang = t * o.speed * (0.35 + 0.65 * power) + o.phase;
    const rr = o.radius + o.radAmp * Math.sin(t * o.radSpeed + o.phase * 2);
    const yy = o.height + o.bob * Math.sin(t * o.bobSpeed + o.phase);
    o.sp.position.set(o.cx + Math.cos(ang) * rr, yy, o.cz + Math.sin(ang) * rr);
    if (o.size) {
      const s = o.size * (0.85 + 0.25 * Math.sin(t * 2.3 + o.phase));
      o.sp.scale.set(s, s, 1);
    }
    o.sp.material.opacity = o.opacity * energy * (0.35 + 0.65 * power) * (o.upgrade ? upPulse : 1);
  }

  for (let i = 0; i < anim.custom.length; i += 1) {
    anim.custom[i](t, d, env);
  }
}

function createBuildingTick(anim) {
  let power = 1;
  return function tick(t, dt, ctx) {
    const d = Number.isFinite(dt) ? clampNum(dt, 0, 0.1) : 0.016;
    const c = ctx && typeof ctx === 'object' ? ctx : {};
    let target;
    if (c.active === undefined && c.delivering === undefined) target = 1;
    else target = c.active || c.delivering ? 1 : 0;
    power += (target - power) * Math.min(1, d * 2.6);
    if (power < 0.0005) power = 0;
    const lvl = clampNum(Number(c.level) || 1, 1, 5);
    const upgrading = c.status === 'upgrading';
    runAnim(anim, t, d, {
      t,
      d,
      power,
      energy: 0.3 + 0.7 * power,
      spinK: 0.1 + 0.9 * power,
      lvlK: 0.94 + (lvl - 1) * 0.03,
      upgrading,
      upPulse: upgrading ? 0.78 + 0.22 * Math.sin(t * 6.4) : 1,
      level: lvl,
    });
  };
}

function createCityTick(anim, locked) {
  return function tick(t, dt, ctx) {
    const d = Number.isFinite(dt) ? clampNum(dt, 0, 0.1) : 0.016;
    const c = ctx && typeof ctx === 'object' ? ctx : {};
    const lvl = clampNum(Number(c.level) || 1, 1, 5);
    const upgrading = c.status === 'upgrading';
    runAnim(anim, t, d, {
      t,
      d,
      power: locked ? 0.4 : 1,
      energy: 1,
      spinK: upgrading ? 1.15 : 0.7,
      lvlK: locked ? 0.85 : 0.94 + (lvl - 1) * 0.03,
      upgrading,
      upPulse: upgrading ? 0.8 + 0.2 * Math.sin(t * 5.6) : 1,
      level: lvl,
      locked,
    });
  };
}

/* ─────────────────────────── ghost / blueprint ─────────────────────────── */

function applyGhost(group, accent) {
  const mat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    roughness: 0.35,
    metalness: 0.05,
    side: THREE.FrontSide,
  });
  mat.name = 'ghost';
  const hidden = [];
  const replaced = [];
  group.traverse((o) => {
    if (o.isMesh) {
      replaced.push(o);
    } else if (o.isSprite || o.isLine || o.isPoints) {
      hidden.push(o);
    }
  });
  for (const o of replaced) {
    const old = o.material;
    o.material = mat;
    if (old && old !== mat) {
      if (Array.isArray(old)) old.forEach((m) => m && m.dispose && m.dispose());
      else if (old.dispose) old.dispose();
    }
    o.castShadow = false;
    o.receiveShadow = false;
    o.renderOrder = 5;
  }
  for (const o of hidden) o.visible = false;
  group.userData.ghostMaterials = [mat];
  return mat;
}

function applyBlueprint(group) {
  const fill = new THREE.MeshStandardMaterial({
    color: 0x57d3e0,
    emissive: 0x57d3e0,
    emissiveIntensity: 0.5,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    roughness: 0.45,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  fill.name = 'blueprint';
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xffc43d,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  lineMat.name = 'blueprintEdges';
  const meshes = [];
  const hidden = [];
  group.traverse((o) => {
    if (o.isMesh) meshes.push(o);
    else if (o.isSprite || o.isLine || o.isPoints) hidden.push(o);
  });
  for (const o of meshes) {
    const old = o.material;
    o.material = fill;
    if (old && old !== fill) {
      if (Array.isArray(old)) old.forEach((m) => m && m.dispose && m.dispose());
      else if (old.dispose) old.dispose();
    }
    o.castShadow = false;
    o.receiveShadow = false;
    o.renderOrder = 4;
    let edges = null;
    try {
      edges = new THREE.EdgesGeometry(o.geometry, 36);
    } catch (err) {
      edges = null;
    }
    if (edges) {
      const seg = new THREE.LineSegments(edges, lineMat);
      seg.raycast = noRaycast;
      seg.renderOrder = 6;
      o.add(seg);
    }
  }
  for (const o of hidden) o.visible = false;
  group.userData.blueprint = true;
  group.userData.blueprintMaterials = [fill, lineMat];
}

/* ─────────────────────────── общие вспомогательные билдеры ─────────────────────────── */

/**
 * Гиперболоидная охлаждающая башня (LatheGeometry) с опоясывающими рёбрами,
 * тёмным устьем, маячками и паром (спрайты).
 */
function addCoolingTower(b, o) {
  const C = SCENE_COLORS;
  const {
    x = 0,
    z = 0,
    baseY = 0,
    height = 1.0,
    baseR = 0.22,
    seg = 18,
    color = 0x9aa6a4,
    legs = 10,
    puffs = 5,
    puffColor = '#DCEFF2',
    puffSize = 0.22,
    puffRise = 0.55,
    puffOpacity = 0.4,
    puffSpeed = 0.17,
    puffDriftX = 0.07,
    puffDriftZ = 0.03,
    beacon = true,
    beaconColor = '#FF6B5E',
  } = o;

  const towerMat = b.mat(color, { roughness: 0.86, metalness: 0.08, side: THREE.DoubleSide });
  const darkMat = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.05 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const iron = b.mat(C.iron, { roughness: 0.85, metalness: 0.2 });

  // профиль гиперболоида: [радиус/базовый, высота/полная]
  const profile = [
    [1.0, 0.0],
    [0.985, 0.06],
    [0.86, 0.24],
    [0.67, 0.46],
    [0.585, 0.66],
    [0.615, 0.82],
    [0.7, 0.94],
    [0.745, 1.0],
    [0.765, 1.03],
  ];
  const pts = profile.map(([r, t]) => [baseR * r, height * t]);
  const topY = baseY + height * 1.03;
  const rimR = baseR * 0.765;

  b.lathe(pts, seg, towerMat, x, baseY, z, { recv: true });
  // бетонный опорный пояс у основания
  b.cyl(baseR * 1.03, baseR * 1.05, 0.07, seg, darkMat, x, baseY + 0.035, z, { recv: true });
  // наклонные контрфорсы по кругу
  const legCount = Math.max(0, legs);
  for (let i = 0; i < legCount; i += 1) {
    const a = (i / legCount) * TAU + 0.2;
    const rr = baseR * 1.0;
    b.box(baseR * 0.11, 0.14, baseR * 0.085, darkMat, x + Math.cos(a) * rr, baseY + 0.11, z + Math.sin(a) * rr, {
      ry: -a,
      cast: true,
    });
  }
  // тёмное устье и стальное кольцо
  b.cyl(rimR * 0.975, rimR * 0.975, 0.022, seg, iron, x, topY - 0.012, z, { cast: false });
  b.torus(rimR, Math.max(0.01, baseR * 0.045), steelDark, x, topY, z, { rx: HALF_PI, rs: 6, ts: 28 });
  // маячки на кромке
  if (beacon) {
    const bMat = b.emiU(beaconColor, 2.0);
    b.addPulse(bMat, { base: 2.0, speed: 2.4, phase: 0.5, floor: 0.12, pow: 3, energy: false, lvl: false, upgrade: false });
    for (const a of [Math.PI * 0.25, Math.PI * 1.25]) {
      const bx = x + Math.cos(a) * rimR;
      const bz = z + Math.sin(a) * rimR;
      b.sphere(0.016, bMat, bx, topY + 0.022, bz, { ws: 8, hs: 6, cast: false });
    }
  }
  if (puffs > 0) {
    b.addPuff({
      count: puffs,
      color: puffColor,
      x,
      y: topY + 0.02,
      z,
      rise: puffRise,
      driftX: puffDriftX,
      driftZ: puffDriftZ,
      speed: puffSpeed,
      size: puffSize,
      grow: 1.7,
      opacity: puffOpacity,
      additive: false,
      spread: baseR * 0.42,
      texSize: 64,
      wobble: 0.035,
    });
  }
  return { topY, rimR };
}

/** Оконный проём на плоской стене дома (parent — группа дома, локальные координаты). */
function addWindow(b, parent, face, o) {
  const { x = 0, y = 0, z = 0, w = 0.05, h = 0.07, mat, frame = null, thick = 0.014 } = o;
  if (!mat) return null;
  if (face === 'front') {
    if (frame) {
      b.box(1, 1, 1, frame, x, y, z + 0.002, { parent, sx: w + 0.022, sy: h + 0.022, sz: 0.012, cast: false });
    }
    return b.box(1, 1, 1, mat, x, y, z + 0.009, { parent, sx: w, sy: h, sz: thick, cast: false });
  }
  if (frame) {
    b.box(1, 1, 1, frame, x + 0.002, y, z, { parent, sx: 0.012, sy: h + 0.022, sz: w + 0.022, cast: false });
  }
  return b.box(1, 1, 1, mat, x + 0.009, y, z, { parent, sx: thick, sy: h, sz: w, cast: false });
}

/** Дом с крышей (шатровой/плоской) и светящимися окнами на +Z и +X фасадах. */
function addHouse(b, parent, o) {
  const {
    x = 0,
    z = 0,
    w = 0.18,
    d = 0.16,
    h = 0.36,
    base = 0,
    rot = 0,
    body,
    roof,
    plinth = null,
    frame = null,
    roofType = 'hip',
    roofH = 0.15,
    winMats = [],
    winMat = null,
    cols = 2,
    side = 1,
    floors = 1,
    lit = 1,
    trim = null,
    trimY,
    roofUnit = false,
    winOffset = 0,
  } = o;

  const hg = new THREE.Group();
  hg.position.set(x, base, z);
  hg.rotation.y = rot;
  parent.add(hg);

  if (plinth) {
    b.box(w + 0.03, 0.045, d + 0.03, plinth, 0, 0.0225, 0, { parent: hg, recv: true });
  }
  b.box(w, h, d, body, 0, h / 2, 0, { parent: hg, recv: true });

  if (roofType === 'hip') {
    const k = 1 / 0.70710678;
    b.cone(1, 1, 4, roof, 0, h + roofH / 2, 0, {
      ry: Math.PI / 4,
      sx: (w / 2 + 0.035) * k,
      sy: roofH,
      sz: (d / 2 + 0.035) * k,
      parent: hg,
    });
  } else if (roofType === 'flat') {
    b.box(w + 0.05, 0.042, d + 0.05, roof, 0, h + 0.021, 0, { parent: hg, recv: true });
    if (roofUnit) {
      b.box(w * 0.32, 0.06, d * 0.3, roof, w * 0.16, h + 0.072, -d * 0.14, { parent: hg });
      b.box(w * 0.12, 0.035, w * 0.12, b.mat(SCENE_COLORS.steelDark, { roughness: 0.5, metalness: 0.6 }), -w * 0.2, h + 0.06, d * 0.16, { parent: hg, cast: false });
    }
  }

  if (trim) {
    const ty = trimY !== undefined ? trimY : h - 0.03;
    b.box(w + 0.016, 0.02, d + 0.016, trim, 0, ty, 0, { parent: hg, cast: false });
  }

  if (winMats.length || winMat) {
    const usable = Math.max(0.08, h - 0.1);
    const fh = usable / floors;
    const wh = Math.min(0.085, fh * 0.52);
    const ww = Math.min(0.062, (w / cols) * 0.46);
    const pick = (idx) => {
      if (winMat) return winMat;
      return winMats[idx % winMats.length];
    };
    for (let f = 0; f < floors; f += 1) {
      const wy = 0.055 + usable * ((f + 0.5) / floors);
      for (let c = 0; c < cols; c += 1) {
        const idx = winOffset + f * cols + c;
        if (lit < 1 && hash01(idx * 7.3 + 1.7) > lit) continue;
        const wx = -w / 2 + w * ((c + 0.5) / cols);
        addWindow(b, hg, 'front', { x: wx, y: wy, z: d / 2, w: ww, h: wh, mat: pick(idx), frame });
      }
      if (side) {
        const n = Math.max(1, Math.round(side));
        for (let s = 0; s < n; s += 1) {
          const idx = winOffset + 11 + f * n + s;
          if (lit < 1 && hash01(idx * 5.1 + 0.3) > lit) continue;
          const wz = -d / 2 + d * ((s + 0.5) / n);
          addWindow(b, hg, 'side', { x: w / 2, y: wy, z: wz, w: ww, h: wh, mat: pick(idx), frame });
        }
      }
    }
  }
  return hg;
}

/** Детерминированная canvas-текстура потока воды (бегущие по V светлые струи). */
function createStreakTexture(seed, repeatX = 2, repeatY = 1.5, streaks = 22) {
  const rnd = seededRandom(seed);
  const tex = createCanvasTexture(64, 128, (c, w, h) => {
    c.fillStyle = '#1c93a6';
    c.fillRect(0, 0, w, h);
    // мягкие продольные полосы (периодичны по V)
    for (let i = 0; i < 4; i += 1) {
      const x = rnd() * w;
      const wd = 5 + rnd() * 10;
      c.fillStyle = `rgba(70, 190, 208, ${(0.18 + rnd() * 0.14).toFixed(3)})`;
      c.fillRect(x - wd / 2, 0, wd, h);
    }
    // светлые струи-штрихи, заворачиваются по V для бесшовной анимации
    for (let i = 0; i < streaks; i += 1) {
      const x = rnd() * w;
      const y0 = rnd() * h;
      const len = 14 + rnd() * 44;
      const lw = 0.8 + rnd() * 3.2;
      const alpha = 0.12 + rnd() * 0.52;
      const wob = (rnd() - 0.5) * 9;
      const x2 = (x + w / 2) % w;
      c.lineCap = 'round';
      c.lineWidth = lw;
      for (const off of [-h, 0, h]) {
        c.strokeStyle = `rgba(214, 250, 255, ${alpha.toFixed(3)})`;
        c.beginPath();
        c.moveTo(x, y0 + off);
        c.quadraticCurveTo(x + wob, y0 + off + len * 0.5, x, y0 + off + len);
        c.stroke();
        c.strokeStyle = `rgba(214, 250, 255, ${(alpha * 0.7).toFixed(3)})`;
        c.beginPath();
        c.moveTo(x2, y0 + off + 8);
        c.quadraticCurveTo(x2 + wob * 0.7, y0 + off + 8 + len * 0.5, x2, y0 + off + 8 + len);
        c.stroke();
      }
    }
    // пенные «барашки» (короткие горизонтальные мазки)
    for (let i = 0; i < 12; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      c.fillStyle = `rgba(232, 252, 255, ${(0.18 + rnd() * 0.3).toFixed(3)})`;
      c.beginPath();
      c.ellipse(x, y, 2 + rnd() * 4, 0.8 + rnd() * 1.4, 0, 0, TAU);
      c.fill();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/** Материал анимированной воды: карта + emissiveMap из одной текстуры. */
function createWaterMaterial(tex, o = {}) {
  return new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    color: o.color ?? 0xd6fbff,
    emissive: o.emissive ?? 0x39b9cc,
    emissiveIntensity: o.emissiveIntensity ?? 0.95,
    roughness: 0.28,
    metalness: 0.08,
    transparent: true,
    opacity: o.opacity ?? 0.93,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

/* ═════════════════════════════ ЗДАНИЯ ═════════════════════════════ */

/* ── mini — мини-станция: бетонная плита, янтарный кожух, бак, труба, маховик ── */
function buildMini(b) {
  const C = SCENE_COLORS;
  const concrete = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.05 });
  const concreteLight = b.mat(C.concrete, { roughness: 0.84, metalness: 0.06 });
  const steel = b.mat(C.steel, { roughness: 0.45, metalness: 0.65 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const housing = b.mat(C.mini, { roughness: 0.48, metalness: 0.38 });
  const housingDark = b.mat(0x9c5a1f, { roughness: 0.55, metalness: 0.35 });
  const copper = b.mat(C.copper, { roughness: 0.4, metalness: 0.7 });
  const cream = b.mat(C.cream, { roughness: 0.6, metalness: 0.15 });
  const brass = b.mat(C.brass, { roughness: 0.45, metalness: 0.6 });

  // бетонная плита-основание
  b.box(0.82, 0.07, 0.74, concrete, 0, 0.035, 0, { recv: true });
  b.box(0.76, 0.022, 0.68, concreteLight, 0, 0.076, 0, { recv: true });
  b.box(0.62, 0.012, 0.026, brass, 0, 0.093, 0.325, { cast: false });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.cyl(0.016, 0.016, 0.02, 6, steelDark, sx * 0.35, 0.098, sz * 0.30, { cast: false });
    }
  }

  // светящиеся акценты (уникальные материалы для пульсации)
  const stripeMat = b.emiU(C.amberHot, 1.8);
  b.addPulse(stripeMat, { base: 1.8, speed: 1.9, phase: 0.3, floor: 0.55 });
  const beaconMat = b.emiU(C.amber, 2.5);
  b.addPulse(beaconMat, { base: 2.5, speed: 3.2, phase: 0.6, floor: 0.22, pow: 1.4 });
  const gaugeMat = b.emi('#FFE2A8', 0.95, { color: '#3a3226', roughness: 0.4 });

  // стальная рама-поддон и кожух генератора
  b.box(0.48, 0.045, 0.38, steelDark, -0.10, 0.11, 0.02, { recv: true });
  b.box(0.44, 0.28, 0.34, housing, -0.10, 0.272, 0.02, { recv: true });
  b.box(0.47, 0.045, 0.37, steelDark, -0.10, 0.4345, 0.02);

  // передняя панель: жалюзи вентиляции, пульт, янтарная полоса
  for (let i = 0; i < 4; i += 1) {
    b.box(0.20, 0.018, 0.016, iron, -0.175, 0.20 + i * 0.035, 0.194, { cast: false });
  }
  b.box(0.40, 0.028, 0.014, housingDark, -0.10, 0.155, 0.192, { cast: false });
  b.box(0.012, 0.26, 0.34, housingDark, 0.124, 0.272, 0.02, { cast: false });
  b.box(0.11, 0.13, 0.018, steelDark, 0.055, 0.30, 0.196, { cast: false });
  b.circle(0.03, 14, gaugeMat, 0.055, 0.327, 0.207, { cast: false });
  b.torus(0.032, 0.006, steel, 0.055, 0.327, 0.207, { rs: 5, ts: 14, cast: false });
  b.box(0.018, 0.018, 0.012, stripeMat, 0.033, 0.262, 0.208, { cast: false });
  b.box(0.018, 0.018, 0.012, b.emi(C.green, 1.4), 0.077, 0.262, 0.208, { cast: false });
  // янтарная полоса вдоль низа кожуха (перед + бок)
  b.box(0.415, 0.026, 0.012, stripeMat, -0.10, 0.148, 0.193, { cast: false });
  b.box(0.012, 0.026, 0.32, stripeMat, 0.122, 0.148, 0.02, { cast: false });

  // топливный бак-цилиндр сзади
  b.cyl(0.095, 0.095, 0.40, 14, cream, -0.13, 0.215, -0.27, { rz: HALF_PI });
  b.cyl(0.099, 0.099, 0.03, 14, copper, -0.25, 0.215, -0.27, { rz: HALF_PI });
  b.cyl(0.099, 0.099, 0.03, 14, copper, -0.01, 0.215, -0.27, { rz: HALF_PI });
  for (const sx of [-0.24, -0.02]) {
    b.box(0.04, 0.10, 0.16, steelDark, sx, 0.137, -0.27, { recv: true });
  }
  b.cyl(0.025, 0.025, 0.028, 8, brass, -0.13, 0.318, -0.27, { cast: false });
  // бак-указатель уровня
  b.box(0.11, 0.016, 0.012, stripeMat, -0.13, 0.245, -0.172, { cast: false });

  // вращающийся маховик на +X торце кожуха
  const axle = new THREE.Group();
  axle.position.set(0.155, 0.30, 0.0);
  axle.rotation.z = -HALF_PI;
  b.group.add(axle);
  const spin = new THREE.Group();
  axle.add(spin);
  b.torus(0.105, 0.022, steelDark, 0, 0, 0, { parent: spin, rx: HALF_PI, rs: 6, ts: 18 });
  b.cyl(0.085, 0.085, 0.032, 16, housingDark, 0, 0, 0, { parent: spin });
  for (let i = 0; i < 4; i += 1) {
    b.box(0.19, 0.022, 0.03, steel, 0, 0.026, 0, { parent: spin, ry: (i * Math.PI) / 4 });
  }
  b.cyl(0.032, 0.032, 0.075, 10, copper, 0, 0.02, 0, { parent: spin });
  b.cyl(0.018, 0.018, 0.022, 8, brass, 0, 0.066, 0, { parent: spin });
  b.addRotor(spin, 'y', 2.6);

  // вентилятор на крыше в кольцевом кожухе
  b.torus(0.10, 0.022, steel, -0.14, 0.47, 0.0, { rx: HALF_PI, rs: 6, ts: 18 });
  b.cyl(0.088, 0.088, 0.008, 16, iron, -0.14, 0.461, 0.0, { cast: false });
  const fan = new THREE.Group();
  fan.position.set(-0.14, 0.468, 0.0);
  b.group.add(fan);
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2;
    b.box(0.078, 0.012, 0.044, steel, Math.cos(a) * 0.057, 0, Math.sin(a) * 0.057, { parent: fan, ry: -a });
  }
  b.cyl(0.022, 0.022, 0.03, 8, steelDark, 0, 0.002, 0, { parent: fan });
  b.addRotor(fan, 'y', 9.5);

  // дымовая труба с зонтом и дымком
  b.cyl(0.05, 0.05, 0.05, 10, steelDark, 0.29, 0.112, -0.22, { recv: true });
  b.cyl(0.03, 0.03, 0.45, 10, steel, 0.29, 0.36, -0.22);
  b.cyl(0.037, 0.037, 0.03, 10, copper, 0.29, 0.31, -0.22, { cast: false });
  b.cyl(0.037, 0.037, 0.03, 10, steelDark, 0.29, 0.47, -0.22, { cast: false });
  b.cone(0.056, 0.05, 10, steelDark, 0.29, 0.605, -0.22);
  b.addPuff({
    count: 4,
    color: '#A8B8BB',
    x: 0.29,
    y: 0.6,
    z: -0.22,
    rise: 0.36,
    driftX: 0.05,
    driftZ: 0.03,
    speed: 0.42,
    size: 0.1,
    grow: 1.8,
    opacity: 0.3,
    additive: false,
    spread: 0.02,
    texSize: 64,
  });

  // проблесковый маячок на крыше
  b.cyl(0.024, 0.028, 0.03, 8, steelDark, 0.06, 0.472, 0.13, { cast: false });
  b.sphere(0.028, beaconMat, 0.06, 0.497, 0.13, { ws: 10, hs: 6, cast: false });
  const beaconGlow = b.sprite(C.amber, { size: 0.22, opacity: 0.4 });
  beaconGlow.position.set(0.06, 0.505, 0.13);
  b.addGlow(beaconGlow, { base: 0.4, speed: 3.2, phase: 0.6, floor: 0.16, pow: 1.4, scale: 0.3 });

  // розеточный блок на переднем крае плиты
  b.box(0.10, 0.09, 0.07, steel, 0.3, 0.132, 0.28);
  b.box(0.034, 0.02, 0.012, stripeMat, 0.3, 0.152, 0.318, { cast: false });
}

/* ── battery — накопитель: стальная платформа, 4 ячейки со светящимися полосами ── */
function buildBattery(b) {
  const C = SCENE_COLORS;
  const steel = b.mat(C.steel, { roughness: 0.46, metalness: 0.62 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const steelLight = b.mat(C.steelLight, { roughness: 0.42, metalness: 0.65 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const copper = b.mat(C.copper, { roughness: 0.38, metalness: 0.72 });
  const cellBody = b.mat(C.battery, { roughness: 0.42, metalness: 0.48 });
  const cellDark = b.mat(0x1f5d70, { roughness: 0.46, metalness: 0.5 });

  // стальная платформа
  b.box(0.82, 0.055, 0.70, steelDark, 0, 0.0275, 0, { recv: true });
  b.box(0.76, 0.022, 0.64, steel, 0, 0.066, 0, { recv: true });
  for (const sz of [-0.27, 0.27]) b.box(0.72, 0.018, 0.025, iron, 0, 0.086, sz, { cast: false });
  for (const sx of [-0.365, 0.365]) {
    b.box(0.035, 0.05, 0.60, iron, sx, 0.03, 0, { cast: false });
  }

  // 4 аккумуляторные ячейки 2×2
  const cells = [
    [-0.155, -0.14, 0.4],
    [0.155, -0.14, 1.9],
    [-0.155, 0.14, 3.4],
    [0.155, 0.14, 4.9],
  ];
  const amberMats = [];
  const cyanMats = [];
  for (let i = 0; i < cells.length; i += 1) {
    const [cx, cz, phase] = cells[i];
    const amber = b.emiU(C.amber, 2.0);
    b.addPulse(amber, { base: 2.0, speed: 2.3, phase, floor: 0.32 });
    const cyan = b.emiU(C.cyan, 1.8);
    b.addPulse(cyan, { base: 1.8, speed: 2.3, phase: phase + 0.9, floor: 0.3 });
    amberMats.push(amber);
    cyanMats.push(cyan);

    // основание-стакан
    b.cyl(0.108, 0.112, 0.04, 16, steelDark, cx, 0.097, cz, { recv: true });
    // корпус ячейки (тёмный стальной низ + цветной корпус)
    b.cyl(0.098, 0.098, 0.40, 16, cellBody, cx, 0.277, cz, { recv: true });
    b.cyl(0.1, 0.1, 0.055, 16, cellDark, cx, 0.115, cz, { cast: false });
    // светящиеся пояса: янтарь / циан / янтарь
    b.cyl(0.1025, 0.1025, 0.03, 16, amber, cx, 0.205, cz, { cast: false });
    b.cyl(0.1025, 0.1025, 0.036, 16, cyan, cx, 0.285, cz, { cast: false });
    b.cyl(0.1025, 0.1025, 0.03, 16, amber, cx, 0.365, cz, { cast: false });
    // верхняя крышка, клемма
    b.cyl(0.09, 0.1, 0.042, 16, steelDark, cx, 0.497, cz);
    b.cyl(0.046, 0.05, 0.026, 10, steelLight, cx, 0.528, cz, { cast: false });
    b.cyl(0.02, 0.02, 0.07, 8, copper, cx, 0.552, cz);
    b.sphere(0.027, copper, cx, 0.596, cz, { ws: 8, hs: 6 });
  }

  // центральная стойка-контроллер между ячейками
  b.box(0.08, 0.46, 0.08, steelDark, 0, 0.307, 0, { recv: true });
  b.box(0.085, 0.03, 0.085, steel, 0, 0.54, 0, { cast: false });
  const monMat = b.emiU(C.cyan, 1.6);
  b.addPulse(monMat, { base: 1.6, speed: 1.7, phase: 0.5, floor: 0.6 });
  b.box(0.048, 0.034, 0.012, monMat, 0, 0.505, 0.044, { cast: false });
  b.box(0.036, 0.012, 0.012, amberMats[0], 0, 0.462, 0.044, { cast: false });

  // медные шины между клеммами
  for (const sz of [-0.14, 0.14]) {
    b.box(0.36, 0.022, 0.035, copper, 0, 0.596, sz);
  }
  b.box(0.035, 0.022, 0.34, copper, 0, 0.612, 0);
  for (const sz of [-0.14, 0.14]) {
    for (const sx of [-0.155, 0.155]) {
      b.cyl(0.012, 0.012, 0.026, 6, steelLight, sx, 0.618, sz, { cast: false });
    }
  }

  // передний блок контроля
  b.box(0.38, 0.15, 0.07, steelDark, 0, 0.152, 0.30, { recv: true });
  b.box(0.40, 0.022, 0.08, steel, 0, 0.234, 0.30);
  b.box(0.20, 0.07, 0.012, iron, -0.045, 0.155, 0.337, { cast: false });
  // светящиеся уровни заряда
  const bars = [0.022, 0.032, 0.044, 0.05];
  for (let i = 0; i < 4; i += 1) {
    b.box(0.024, bars[i], 0.01, i < 2 ? cyanMats[i] : amberMats[i], -0.115 + i * 0.042, 0.132 + bars[i] / 2, 0.345, { cast: false });
  }
  // индикаторы справа
  const ledGreen = b.emiU(C.green, 1.7);
  b.addPulse(ledGreen, { base: 1.7, speed: 2.8, phase: 0.2, floor: 0.35 });
  b.sphere(0.014, ledGreen, 0.12, 0.19, 0.34, { ws: 8, hs: 6, cast: false });
  b.sphere(0.014, amberMats[3], 0.12, 0.152, 0.34, { ws: 8, hs: 6, cast: false });
  b.cyl(0.016, 0.016, 0.02, 8, steelLight, 0.158, 0.153, 0.34, { rx: HALF_PI, cast: false });

  // мягкое циановое свечение над накопителем
  const halo = b.sprite(C.cyan, { size: 0.3, opacity: 0.26 });
  halo.position.set(0, 0.64, 0);
  b.addGlow(halo, { base: 0.26, speed: 2.2, phase: 0.4, floor: 0.28, scale: 0.2 });
}

/* ── transformer — три медные катушки, сердечник, изоляторы, радиатор, пульс ── */
function buildTransformer(b) {
  const C = SCENE_COLORS;
  const concrete = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const steel = b.mat(C.steel, { roughness: 0.48, metalness: 0.6 });
  const steelLight = b.mat(C.steelLight, { roughness: 0.44, metalness: 0.62 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const ceramic = b.mat(0xe6e0d0, { roughness: 0.5, metalness: 0.08 });
  const copper = b.mat(C.copper, { roughness: 0.38, metalness: 0.72 });
  const copperDark = b.mat(C.copperDark, { roughness: 0.5, metalness: 0.6, emissive: 0x3a1c0c, emissiveIntensity: 0.25 });
  const coilMat = b.mat(C.copper, { roughness: 0.36, metalness: 0.72, emissive: 0x7a3c16, emissiveIntensity: 0.35 });
  b.addPulse(coilMat, { base: 0.35, speed: 2.0, phase: 0.4, floor: 0.45 });

  // основание
  b.box(0.84, 0.065, 0.78, concrete, 0, 0.0325, 0, { recv: true });
  b.box(0.78, 0.02, 0.72, steelDark, 0, 0.075, 0, { recv: true });

  // главный бак-сердечник
  b.box(0.60, 0.34, 0.36, steel, 0, 0.255, -0.17, { recv: true });
  b.box(0.64, 0.035, 0.40, steelDark, 0, 0.4425, -0.17);
  // рёбра жёсткости на баке (верх/низ)
  b.box(0.62, 0.028, 0.38, steelLight, 0, 0.405, -0.17, { cast: false });
  b.box(0.62, 0.028, 0.38, steelLight, 0, 0.115, -0.17, { cast: false });

  // три медные катушки с рёбрами
  const coilX = [-0.17, 0, 0.17];
  for (let i = 0; i < 3; i += 1) {
    const cx = coilX[i];
    const cz = 0.135;
    b.cyl(0.066, 0.066, 0.34, 14, coilMat, cx, 0.265, cz, { recv: true });
    for (let k = 0; k < 4; k += 1) {
      b.torus(0.071 + (k % 2) * 0.004, 0.016, k % 2 ? copperDark : copper, cx, 0.145 + k * 0.08, cz, {
        rx: HALF_PI,
        rs: 6,
        ts: 16,
      });
    }
    b.cyl(0.078, 0.078, 0.03, 14, steelDark, cx, 0.102, cz);
    b.cyl(0.078, 0.078, 0.03, 14, steelDark, cx, 0.428, cz);
  }
  // нижнее и верхнее ярмо
  b.box(0.56, 0.05, 0.13, steelDark, 0, 0.11, 0.135, { recv: true });
  b.box(0.56, 0.055, 0.13, steelDark, 0, 0.462, 0.135);
  for (const cx of coilX) {
    b.cyl(0.018, 0.018, 0.022, 8, steelLight, cx, 0.5, 0.135, { cast: false });
  }
  // пульсирующая янтарная шина на переднем ярме
  const energyMat = b.emiU(C.amber, 2.0);
  b.addPulse(energyMat, { base: 2.0, speed: 2.6, phase: 0.2, floor: 0.34 });
  b.box(0.50, 0.026, 0.018, energyMat, 0, 0.112, 0.203, { cast: false });
  b.box(0.056, 0.026, 0.018, energyMat, 0, 0.112, 0.198, { cast: false });

  // медные выводы от катушек к вводам
  for (const cx of coilX) {
    b.tube(
      [
        [cx, 0.445, 0.14],
        [cx, 0.505, 0.06],
        [cx * 0.98, 0.505, -0.07],
        [cx, 0.47, -0.15],
      ],
      0.013,
      copperDark,
      { ts: 14, rs: 5, cast: false },
    );
  }

  // радиаторная батарея на +X стороне
  for (let i = 0; i < 5; i += 1) {
    b.box(0.09, 0.26, 0.03, steelDark, 0.355, 0.26, -0.30 + i * 0.065, { recv: true });
  }
  b.cyl(0.018, 0.018, 0.34, 8, copperDark, 0.36, 0.385, -0.17, { rx: HALF_PI });
  b.cyl(0.018, 0.018, 0.34, 8, copperDark, 0.36, 0.135, -0.17, { rx: HALF_PI });

  // консерватор (расширительный бак) на крышке сзади
  b.cyl(0.05, 0.05, 0.44, 14, steelLight, 0, 0.525, -0.3, { rz: HALF_PI });
  b.cyl(0.055, 0.055, 0.026, 14, copperDark, -0.2, 0.525, -0.3, { rz: HALF_PI, cast: false });
  b.cyl(0.055, 0.055, 0.026, 14, copperDark, 0.2, 0.525, -0.3, { rz: HALF_PI, cast: false });
  for (const sx of [-0.14, 0.14]) b.box(0.03, 0.035, 0.09, steelDark, sx, 0.477, -0.3, { cast: false });

  // керамические вводы-изоляторы (LatheGeometry, ребристые юбки)
  const insProfile = [
    [0.026, 0.0],
    [0.05, 0.012],
    [0.062, 0.03],
    [0.03, 0.042],
    [0.056, 0.072],
    [0.03, 0.088],
    [0.05, 0.116],
    [0.028, 0.132],
    [0.044, 0.16],
    [0.024, 0.176],
    [0.036, 0.2],
    [0.02, 0.215],
    [0.019, 0.25],
  ];
  for (let i = 0; i < 3; i += 1) {
    const cx = coilX[i];
    b.lathe(insProfile, 10, ceramic, cx, 0.46, -0.17, { recv: false });
    b.cyl(0.026, 0.026, 0.04, 8, copper, cx, 0.726, -0.17);
    b.sphere(0.024, copper, cx, 0.755, -0.17, { ws: 8, hs: 6 });
    const tipGlow = b.sprite(C.amber, { size: 0.19, opacity: 0.34 });
    tipGlow.position.set(cx, 0.76, -0.17);
    b.addGlow(tipGlow, { base: 0.34, speed: 2.6, phase: i * 1.1, floor: 0.25, scale: 0.25 });
  }

  // шкаф управления слева-спереди
  b.box(0.15, 0.18, 0.10, steel, -0.33, 0.175, 0.29, { recv: true });
  b.box(0.16, 0.022, 0.11, steelDark, -0.33, 0.272, 0.29);
  const panelMat = b.emiU(C.cyan, 1.5);
  b.addPulse(panelMat, { base: 1.5, speed: 1.8, phase: 0.9, floor: 0.6 });
  b.box(0.09, 0.032, 0.012, panelMat, -0.33, 0.205, 0.345, { cast: false });
  b.box(0.03, 0.03, 0.012, energyMat, -0.345, 0.155, 0.345, { cast: false });
  b.box(0.03, 0.03, 0.012, b.emi(C.green, 1.4), -0.30, 0.155, 0.345, { cast: false });
  b.cyl(0.012, 0.012, 0.12, 6, copperDark, -0.33, 0.34, 0.29, { cast: false });
}

/* ── steam — турбинный цех, гиперболоидная башня с паром, дымовая труба ── */
function buildSteam(b) {
  const C = SCENE_COLORS;
  const padMat = b.mat(C.asphalt, { roughness: 0.92, metalness: 0.08 });
  const concreteDark = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const concreteLight = b.mat(C.concrete, { roughness: 0.84, metalness: 0.08 });
  const brick = b.mat(C.steam, { roughness: 0.82, metalness: 0.1 });
  const brickDark = b.mat(0x8f4630, { roughness: 0.85, metalness: 0.1 });
  const roofMat = b.mat(C.steelDark, { roughness: 0.52, metalness: 0.55 });
  const steel = b.mat(C.steel, { roughness: 0.46, metalness: 0.62 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const copper = b.mat(C.copper, { roughness: 0.38, metalness: 0.72 });
  const copperDark = b.mat(C.copperDark, { roughness: 0.5, metalness: 0.6 });
  const cream = b.mat(C.cream, { roughness: 0.6, metalness: 0.1 });
  const stackMat = b.mat(0x8f8f88, { roughness: 0.85, metalness: 0.1 });

  // бетонная площадка
  b.box(0.84, 0.06, 0.82, padMat, 0, 0.03, 0, { recv: true });
  b.box(0.84, 0.018, 0.05, concreteLight, 0, 0.066, 0.385, { cast: false });

  // ── турбинный цех (x −0.06…0.42, z −0.03…0.37, верх стен 0.36)
  const hx = 0.18;
  const hz = 0.17;
  b.box(0.50, 0.07, 0.42, concreteDark, hx, 0.095, hz, { recv: true });
  b.box(0.48, 0.30, 0.40, brick, hx, 0.21, hz, { recv: true });
  b.box(0.52, 0.032, 0.44, roofMat, hx, 0.372, hz);

  // двускатная крыша
  const roofAngle = 0.507;
  b.box(0.54, 0.03, 0.265, roofMat, hx, 0.4405, hz + 0.1125, { rx: roofAngle });
  b.box(0.54, 0.03, 0.265, roofMat, hx, 0.4405, hz - 0.1125, { rx: -roofAngle });
  b.box(0.56, 0.035, 0.06, copper, hx, 0.512, hz);

  // торец-фронтон на +X (треугольник)
  const tri = new THREE.Shape();
  tri.moveTo(-0.20, 0);
  tri.lineTo(0.20, 0);
  tri.lineTo(0, 0.125);
  tri.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(tri, { depth: 0.024, bevelEnabled: false });
  const gable = new THREE.Mesh(gableGeo, brick);
  gable.position.set(0.405, 0.372, hz);
  gable.rotation.y = HALF_PI;
  gable.castShadow = true;
  b.group.add(gable);

  // окна и дверь цеха
  const winMat = b.emiU('#FFD27A', 1.75, { color: '#4a3418', roughness: 0.45, metalness: 0.05 });
  b.addWindow(winMat, { base: 1.75, speed: 1.9, phase: 0.3, amp: 0.13 });
  const winXs = [0.0, 0.09, 0.18, 0.27];
  for (const wx of winXs) {
    b.box(0.082, 0.146, 0.012, steelDark, wx, 0.255, 0.374, { cast: false });
    b.box(0.058, 0.12, 0.014, winMat, wx, 0.255, 0.379, { cast: false });
    b.box(0.062, 0.01, 0.016, steelDark, wx, 0.255, 0.38, { cast: false });
  }
  const sideZs = [0.05, 0.17, 0.29];
  for (const wz of sideZs) {
    b.box(0.012, 0.146, 0.082, steelDark, 0.424, 0.255, wz, { cast: false });
    b.box(0.014, 0.12, 0.058, winMat, 0.428, 0.255, wz, { cast: false });
    b.box(0.016, 0.01, 0.062, steelDark, 0.429, 0.255, wz, { cast: false });
  }
  // дверь с фонарём
  b.box(0.092, 0.19, 0.012, steelDark, 0.365, 0.168, 0.375, { cast: false });
  b.box(0.072, 0.17, 0.014, iron, 0.365, 0.166, 0.381, { cast: false });
  b.box(0.02, 0.05, 0.016, steel, 0.39, 0.17, 0.386, { cast: false });
  const lampMat = b.emiU(C.amber, 2.0);
  b.addPulse(lampMat, { base: 2.0, speed: 2.3, phase: 0.6, floor: 0.4 });
  b.box(0.062, 0.026, 0.016, lampMat, 0.365, 0.3, 0.381, { cast: false });

  // круглое окно во фронтоне
  const gableWin = b.circle(0.032, 14, winMat, 0.432, 0.405, hz, { ry: HALF_PI, cast: false });
  gableWin.renderOrder = 1;
  b.circle(0.043, 14, steelDark, 0.4285, 0.405, hz, { ry: HALF_PI, cast: false });

  // зенитные фонари на скате
  const skyMat = b.emiU('#FFCB70', 1.15, { color: '#3d2c16', roughness: 0.45 });
  b.addPulse(skyMat, { base: 1.15, speed: 1.5, phase: 0.2, floor: 0.72 });
  for (const sx of [0.045, 0.18, 0.315]) {
    b.box(0.085, 0.026, 0.10, skyMat, sx, 0.462, hz + 0.1125, { rx: roofAngle, cast: false });
  }

  // паропроводы на фасаде
  b.cyl(0.02, 0.02, 0.46, 8, copper, hx, 0.338, 0.386, { rz: HALF_PI });
  b.cyl(0.016, 0.016, 0.25, 8, copper, -0.02, 0.21, 0.386);
  b.cyl(0.013, 0.013, 0.09, 8, copperDark, 0.30, 0.305, 0.386);
  b.torus(0.034, 0.01, copperDark, 0.30, 0.30, 0.394, { rs: 5, ts: 14, cast: false });
  b.cyl(0.022, 0.022, 0.03, 8, copperDark, 0.30, 0.338, 0.386, { rx: HALF_PI, cast: false });

  // ── дымовая труба сзади справа
  b.cyl(0.072, 0.08, 0.10, 10, concreteDark, 0.33, 0.11, -0.27, { recv: true });
  b.cyl(0.042, 0.058, 0.85, 12, stackMat, 0.33, 0.525, -0.27, { recv: true });
  b.torus(0.047, 0.011, cream, 0.33, 0.80, -0.27, { rx: HALF_PI, rs: 5, ts: 14, cast: false });
  b.torus(0.0445, 0.011, cream, 0.33, 0.87, -0.27, { rx: HALF_PI, rs: 5, ts: 14, cast: false });
  b.torus(0.042, 0.012, copper, 0.33, 0.952, -0.27, { rx: HALF_PI, rs: 5, ts: 14 });
  b.addPuff({
    count: 4,
    color: '#A9B6B8',
    x: 0.33,
    y: 0.955,
    z: -0.27,
    rise: 0.42,
    driftX: 0.08,
    driftZ: 0.04,
    speed: 0.3,
    size: 0.12,
    grow: 1.8,
    opacity: 0.32,
    additive: false,
    spread: 0.025,
    texSize: 64,
  });
  // труба от дымовой трубы к крыше цеха
  b.tube(
    [
      [0.34, 0.66, -0.27],
      [0.35, 0.62, -0.16],
      [0.34, 0.56, -0.02],
      [0.32, 0.5, 0.1],
    ],
    0.028,
    copper,
    { ts: 18, rs: 6 },
  );

  // ── охлаждающая башня (сзади слева) с паром
  addCoolingTower(b, {
    x: -0.22,
    z: -0.2,
    baseY: 0.06,
    height: 1.24,
    baseR: 0.21,
    seg: 18,
    color: 0x9aa6a4,
    legs: 10,
    puffs: 6,
    puffColor: '#DCEFF2',
    puffSize: 0.25,
    puffRise: 0.62,
    puffOpacity: 0.44,
    puffSpeed: 0.16,
    puffDriftX: 0.09,
    puffDriftZ: 0.04,
  });
  // пароподводящая труба от башни к цеху
  b.tube(
    [
      [-0.11, 0.16, -0.04],
      [-0.07, 0.14, -0.005],
      [-0.035, 0.125, 0.025],
    ],
    0.03,
    copper,
    { ts: 12, rs: 6 },
  );

  // насосный узел на переднем крае площадки
  b.box(0.16, 0.13, 0.14, steelDark, -0.23, 0.125, 0.29, { recv: true });
  b.cyl(0.045, 0.045, 0.05, 10, steel, -0.23, 0.215, 0.29);
  b.cyl(0.02, 0.02, 0.03, 8, copper, -0.23, 0.255, 0.29);
  const pumpLed = b.emiU(C.cyan, 1.5);
  b.addPulse(pumpLed, { base: 1.5, speed: 2.0, phase: 0.9, floor: 0.55 });
  b.box(0.07, 0.025, 0.012, pumpLed, -0.23, 0.155, 0.366, { cast: false });
  b.box(0.06, 0.02, 0.012, copperDark, -0.23, 0.115, 0.366, { cast: false });
}

/* ── hydro — плотина на воде, поток, машинный зал с турбиной-колесом ── */
function buildHydro(b) {
  const C = SCENE_COLORS;
  const concrete = b.mat(C.concrete, { roughness: 0.86, metalness: 0.08 });
  const concreteDark = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const concreteLight = b.mat(0x9aa5a2, { roughness: 0.84, metalness: 0.08 });
  const steel = b.mat(C.steel, { roughness: 0.46, metalness: 0.62 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const steelLight = b.mat(C.steelLight, { roughness: 0.42, metalness: 0.65 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const cream = b.mat(C.cream, { roughness: 0.78, metalness: 0.08 });
  const teal = b.mat(C.hydro, { roughness: 0.48, metalness: 0.35 });
  const copper = b.mat(C.copper, { roughness: 0.38, metalness: 0.72 });
  const copperDark = b.mat(C.copperDark, { roughness: 0.5, metalness: 0.6 });
  const brass = b.mat(C.brass, { roughness: 0.45, metalness: 0.6 });

  // основание-плита (частично в воде)
  b.box(0.84, 0.08, 0.80, concreteDark, 0, 0.04, 0, { recv: true });
  b.box(0.86, 0.02, 0.82, b.mat(C.asphalt, { roughness: 0.95 }), 0, 0.01, 0, { recv: true });

  // ── бетонная плотина сзади
  b.box(0.84, 0.36, 0.16, concrete, 0, 0.26, -0.32, { recv: true });
  b.box(0.84, 0.014, 0.012, concreteDark, 0, 0.26, -0.238, { cast: false });
  b.box(0.84, 0.014, 0.012, concreteDark, 0, 0.35, -0.238, { cast: false });
  b.box(0.84, 0.035, 0.2, concreteLight, 0, 0.4575, -0.31, { recv: true });
  // ограждение гребня
  for (const px of [-0.38, -0.19, 0, 0.19, 0.38]) {
    b.box(0.022, 0.08, 0.022, steelDark, px, 0.515, -0.228, { cast: false });
  }
  b.box(0.82, 0.018, 0.018, steelDark, 0, 0.557, -0.228, { cast: false });
  b.box(0.82, 0.012, 0.012, steel, 0, 0.518, -0.228, { cast: false });

  // ── затвор и портальный кран над водосливом
  b.box(0.036, 0.285, 0.04, steelDark, -0.37, 0.6175, -0.27);
  b.box(0.036, 0.285, 0.04, steelDark, 0.01, 0.6175, -0.27);
  b.box(0.44, 0.045, 0.06, steelDark, -0.18, 0.76, -0.27);
  b.cyl(0.045, 0.045, 0.12, 10, copper, -0.18, 0.705, -0.27, { rz: HALF_PI });
  for (const cx of [-0.225, -0.135]) {
    b.box(0.012, 0.19, 0.012, steelLight, cx, 0.575, -0.27, { cast: false });
  }
  b.box(0.36, 0.15, 0.03, steelDark, -0.18, 0.39, -0.226);
  b.box(0.022, 0.15, 0.02, steel, -0.27, 0.39, -0.206, { cast: false });
  b.box(0.022, 0.15, 0.02, steel, -0.09, 0.39, -0.206, { cast: false });
  b.box(0.37, 0.025, 0.035, copper, -0.18, 0.47, -0.226);

  // светильники крана
  const lampMat = b.emiU(C.amber, 2.1);
  b.addPulse(lampMat, { base: 2.1, speed: 2.6, phase: 0.3, floor: 0.35 });
  for (const lx of [-0.37, 0.01]) {
    b.sphere(0.024, lampMat, lx, 0.8, -0.27, { ws: 8, hs: 6, cast: false });
    const gl = b.sprite(C.amber, { size: 0.24, opacity: 0.3 });
    gl.position.set(lx, 0.8, -0.27);
    b.addGlow(gl, { base: 0.32, speed: 2.6, phase: lx * 4, floor: 0.28, scale: 0.2 });
  }
  b.sphere(0.022, lampMat, -0.18, 0.805, -0.27, { ws: 8, hs: 6, cast: false });

  // ── вода: наклонный поток по водосливу
  const sheetTex = createStreakTexture(9101, 2.1, 1.5, 24);
  const sheetMat = createWaterMaterial(sheetTex, {
    color: 0xd8fbff,
    emissive: 0x3cc2d6,
    emissiveIntensity: 1.0,
    opacity: 0.93,
  });
  const sheet = b.plane(0.34, 0.646, sheetMat, -0.18, 0.284, 0.0475, { rx: -HALF_PI + 0.621, cast: false });
  sheet.renderOrder = 3;
  sheet.raycast = noRaycast;
  b.addFlow(sheetTex, 0.95);
  // пенный гребень на кромке
  const foamMat = b.emiU('#D9FBFF', 1.4, { color: '#7fd6e2', roughness: 0.3, metalness: 0.05 });
  b.addPulse(foamMat, { base: 1.4, speed: 3.1, phase: 0.2, floor: 0.62 });
  b.box(0.34, 0.018, 0.032, foamMat, -0.18, 0.463, -0.214, { cast: false });

  // боковые стенки и промежуточные быки водослива
  for (const wx of [-0.375, 0.015]) {
    b.box(0.04, 0.06, 0.66, concrete, wx, 0.3, 0.05, { rx: 0.621, recv: true });
  }
  for (const wx of [-0.235, -0.125]) {
    b.box(0.026, 0.05, 0.64, concreteDark, wx, 0.3, 0.05, { rx: 0.621 });
  }

  // ── нижний плёс (пенистый поток у подножия)
  const poolTex = createStreakTexture(9107, 2.4, 0.8, 18);
  const poolMat = createWaterMaterial(poolTex, {
    color: 0xcaf6fc,
    emissive: 0x37b5c9,
    emissiveIntensity: 0.85,
    opacity: 0.9,
  });
  const pool = b.plane(0.36, 0.28, poolMat, -0.18, 0.086, 0.29, { rx: -HALF_PI, cast: false });
  pool.renderOrder = 2;
  pool.raycast = noRaycast;
  b.addFlow(poolTex, 1.55);

  // клочья пены в нижнем плёсе
  const foam = [];
  const foamDefs = [
    [-0.31, 0.115, 0.29, 0.15, 0.0],
    [-0.235, 0.135, 0.325, 0.19, 1.3],
    [-0.16, 0.115, 0.285, 0.15, 2.4],
    [-0.085, 0.135, 0.32, 0.17, 3.5],
    [-0.2, 0.16, 0.355, 0.21, 4.6],
  ];
  for (const [fx, fy, fz, fs, ph] of foamDefs) {
    const sp = b.sprite('#DFFBFF', { size: fs, opacity: 0.45, additive: false, texSize: 48, renderOrder: 5 });
    sp.position.set(fx, fy, fz);
    foam.push({ sp, x: fx, y: fy, z: fz, s: fs, ph });
  }
  b.onTick((t, d, env) => {
    const k = 0.45 + 0.55 * env.power;
    for (let i = 0; i < foam.length; i += 1) {
      const f = foam[i];
      const wave = Math.sin(t * 2.7 + f.ph);
      const sc = f.s * (0.84 + 0.22 * Math.sin(t * 3.0 + f.ph * 1.4));
      f.sp.scale.set(sc, sc, 1);
      f.sp.position.set(f.x + 0.018 * Math.sin(t * 1.3 + f.ph), f.y + 0.014 * Math.sin(t * 2.2 + f.ph), f.z + 0.012 * Math.sin(t * 1.7 + f.ph * 0.7));
      f.sp.material.opacity = 0.42 * (0.62 + 0.38 * wave) * k;
    }
  });

  // ── машинный зал справа (x 0.06…0.42, z −0.22…0.20, верх стен 0.44)
  b.box(0.36, 0.36, 0.42, cream, 0.24, 0.26, -0.01, { recv: true });
  b.box(0.38, 0.07, 0.44, concreteDark, 0.24, 0.115, -0.01, { recv: true });
  for (const tx of [0.06, 0.42]) {
    for (const tz of [-0.22, 0.2]) {
      b.box(0.032, 0.36, 0.032, teal, tx, 0.26, tz);
    }
  }
  b.box(0.40, 0.045, 0.46, steelDark, 0.24, 0.4625, -0.01, { recv: true });
  b.box(0.10, 0.05, 0.12, steelDark, 0.29, 0.51, -0.1);
  b.cyl(0.028, 0.032, 0.06, 8, steel, 0.29, 0.555, -0.1);

  const cyanStrip = b.emiU(C.cyan, 1.7);
  b.addPulse(cyanStrip, { base: 1.7, speed: 1.9, phase: 0.5, floor: 0.55 });
  b.box(0.36, 0.022, 0.022, cyanStrip, 0.24, 0.436, 0.212, { cast: false });

  // тёмный проём турбинного отсека
  b.box(0.26, 0.24, 0.016, iron, 0.24, 0.27, 0.207, { cast: false });
  b.box(0.3, 0.024, 0.036, steelDark, 0.24, 0.402, 0.212, { cast: false });
  b.box(0.3, 0.024, 0.036, steelDark, 0.24, 0.138, 0.212, { cast: false });
  b.box(0.026, 0.29, 0.036, steelDark, 0.112, 0.27, 0.212, { cast: false });
  b.box(0.026, 0.29, 0.036, steelDark, 0.368, 0.27, 0.212, { cast: false });
  for (const lx of [0.135, 0.345]) {
    b.sphere(0.015, cyanStrip, lx, 0.414, 0.222, { ws: 8, hs: 6, cast: false });
  }

  // вращающееся водяное колесо-турбина
  const wheel = new THREE.Group();
  wheel.position.set(0.24, 0.27, 0.228);
  b.group.add(wheel);
  for (const wz of [-0.022, 0.022]) {
    b.torus(0.112, 0.016, copper, 0, 0, wz, { parent: wheel, rs: 6, ts: 20 });
  }
  for (let i = 0; i < 4; i += 1) {
    b.box(0.205, 0.018, 0.022, steelDark, 0, 0, 0, { parent: wheel, rz: (i * Math.PI) / 4 });
  }
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    b.box(0.062, 0.026, 0.064, teal, Math.cos(a) * 0.105, Math.sin(a) * 0.105, 0, { parent: wheel, rz: a + HALF_PI });
  }
  b.cyl(0.034, 0.034, 0.078, 12, copperDark, 0, 0, 0, { parent: wheel, rx: HALF_PI });
  b.cyl(0.018, 0.018, 0.02, 8, brass, 0, 0, 0.05, { parent: wheel, rx: HALF_PI });
  b.addRotor(wheel, 'z', 2.3, { dir: -1 });

  // тёплые окна на боковом фасаде +X
  const winMat = b.emiU('#FFD27A', 1.8, { color: '#4a3418', roughness: 0.45, metalness: 0.05 });
  b.addWindow(winMat, { base: 1.8, speed: 1.9, phase: 0.7, amp: 0.13 });
  for (const wz of [-0.12, -0.01, 0.10]) {
    b.box(0.010, 0.12, 0.078, steelDark, 0.424, 0.30, wz, { cast: false });
    b.box(0.014, 0.095, 0.055, winMat, 0.428, 0.30, wz, { cast: false });
    b.box(0.016, 0.01, 0.06, steelDark, 0.429, 0.30, wz, { cast: false });
  }

  // антенна с маячком на крыше
  b.cyl(0.008, 0.008, 0.13, 6, steelDark, 0.38, 0.55, 0.14);
  b.sphere(0.02, lampMat, 0.38, 0.625, 0.14, { ws: 8, hs: 6, cast: false });
  const roofGlow = b.sprite(C.amber, { size: 0.2, opacity: 0.28 });
  roofGlow.position.set(0.38, 0.625, 0.14);
  b.addGlow(roofGlow, { base: 0.28, speed: 2.6, phase: 0.3, floor: 0.28, scale: 0.2 });

  // водовод от плотины к машинному залу
  b.tube(
    [
      [-0.02, 0.3, -0.19],
      [0.02, 0.3, -0.14],
      [0.055, 0.28, -0.1],
    ],
    0.032,
    copper,
    { ts: 10, rs: 6 },
  );
  b.torus(0.038, 0.012, copperDark, 0.025, 0.3, -0.15, { rx: HALF_PI, cast: false });
}

/* ── nuclear — купол реактора, две охлаждающие башни с паром, зелёно-янтарные огни ── */
function buildNuclear(b) {
  const C = SCENE_COLORS;
  const concrete = b.mat(C.concrete, { roughness: 0.86, metalness: 0.08 });
  const concreteDark = b.mat(C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const steelLight = b.mat(C.steelLight, { roughness: 0.42, metalness: 0.65 });
  const iron = b.mat(C.iron, { roughness: 0.62, metalness: 0.5 });
  const creamSteel = b.mat(0xdfe2da, { roughness: 0.5, metalness: 0.3 });
  const domeMat = b.mat(0xe9ebe3, { roughness: 0.45, metalness: 0.28 });
  const auxWall = b.mat(0xc8cfc9, { roughness: 0.75, metalness: 0.15 });
  const ribMat = b.mat(0x6f7f82, { roughness: 0.6, metalness: 0.35 });
  const copper = b.mat(C.copper, { roughness: 0.38, metalness: 0.72 });
  const amberPaint = b.mat(C.amber, { roughness: 0.55, metalness: 0.2 });

  // площадка
  b.box(0.86, 0.055, 0.86, concreteDark, 0, 0.0275, 0, { recv: true });
  b.box(0.80, 0.022, 0.80, concrete, 0, 0.064, 0, { recv: true });
  const baseY = 0.075;

  // ── герметичный корпус реактора с куполом
  const cx = -0.14;
  const cz = 0.09;
  b.cyl(0.215, 0.222, 0.05, 18, concreteDark, cx, baseY + 0.025, cz, { recv: true });
  b.cyl(0.188, 0.198, 0.3, 18, creamSteel, cx, baseY + 0.15, cz, { recv: true });
  b.sphere(0.19, domeMat, cx, baseY + 0.3, cz, { ws: 18, hs: 9, theta: HALF_PI });
  for (let k = 0; k < 8; k += 1) {
    const a = (k * Math.PI) / 4 + Math.PI / 8;
    b.box(0.026, 0.29, 0.03, ribMat, cx + Math.cos(a) * 0.198, baseY + 0.15, cz + Math.sin(a) * 0.198, {
      ry: HALF_PI - a,
    });
  }
  // зелёное светящееся кольцо под куполом
  const bandMat = b.emiU(C.nuclear, 1.6);
  b.addPulse(bandMat, { base: 1.6, speed: 1.8, phase: 0.4, floor: 0.5 });
  b.torus(0.193, 0.01, bandMat, cx, baseY + 0.297, cz, { rx: HALF_PI, rs: 6, ts: 28, cast: false });

  // тёплые окна на цилиндре (в видимой четверти +X/+Z)
  const winMat = b.emiU('#FFD58A', 1.65, { color: '#3d2c16', roughness: 0.45, metalness: 0.05 });
  b.addWindow(winMat, { base: 1.65, speed: 2.0, phase: 0.9, amp: 0.13 });
  for (const a of [0.2, 0.75, 1.3]) {
    const wy = baseY + 0.18;
    b.box(1, 1, 1, steelDark, cx + Math.cos(a) * 0.194, wy, cz + Math.sin(a) * 0.194, {
      sx: 0.082,
      sy: 0.112,
      sz: 0.012,
      ry: HALF_PI - a,
      cast: false,
    });
    b.box(1, 1, 1, winMat, cx + Math.cos(a) * 0.2, wy, cz + Math.sin(a) * 0.2, {
      sx: 0.06,
      sy: 0.09,
      sz: 0.014,
      ry: HALF_PI - a,
      cast: false,
    });
  }
  // верхний вентиль купола + проблесковый маячок
  b.cyl(0.04, 0.05, 0.035, 10, steelDark, cx, baseY + 0.503, cz);
  b.cone(0.058, 0.03, 10, steelDark, cx, baseY + 0.535, cz);
  const beaconMat = b.emiU(C.amberHot, 2.2);
  b.addPulse(beaconMat, { base: 2.2, speed: 2.4, phase: 0.4, floor: 0.16, pow: 2 });
  b.sphere(0.02, beaconMat, cx, baseY + 0.566, cz, { ws: 8, hs: 6, cast: false });
  const domGlow = b.sprite(C.orange, { size: 0.24, opacity: 0.34 });
  domGlow.position.set(cx, baseY + 0.57, cz);
  b.addGlow(domGlow, { base: 0.34, speed: 2.4, phase: 0.4, floor: 0.18, pow: 2, scale: 0.25 });

  // ── вспомогательный энергоблок (x 0.14…0.40, z 0.14…0.40)
  const ax = 0.27;
  const az = 0.27;
  b.box(0.26, 0.22, 0.26, auxWall, ax, baseY + 0.11, az, { recv: true });
  b.box(0.29, 0.035, 0.28, steelDark, ax, baseY + 0.2375, az, { recv: true });
  const auxSkyMat = b.emiU(C.nuclear, 1.1, { color: '#1d2a22', roughness: 0.5 });
  b.addPulse(auxSkyMat, { base: 1.1, speed: 1.6, phase: 0.2, floor: 0.6 });
  b.box(0.10, 0.025, 0.08, auxSkyMat, 0.21, baseY + 0.268, az, { cast: false });
  b.cyl(0.03, 0.035, 0.05, 8, steelDark, 0.34, baseY + 0.28, 0.22);
  b.box(0.08, 0.03, 0.08, steelDark, 0.3, baseY + 0.27, 0.34, { cast: false });

  // окна энергоблока (фронт +Z и бок +X)
  for (const wx of [0.19, 0.265]) {
    b.box(0.08, 0.112, 0.012, steelDark, wx, 0.205, 0.404, { cast: false });
    b.box(0.058, 0.088, 0.014, winMat, wx, 0.205, 0.41, { cast: false });
    b.box(0.062, 0.01, 0.016, steelDark, wx, 0.205, 0.411, { cast: false });
  }
  for (const wz of [0.2, 0.31]) {
    b.box(0.012, 0.112, 0.08, steelDark, 0.404, 0.205, wz, { cast: false });
    b.box(0.014, 0.088, 0.058, winMat, 0.41, 0.205, wz, { cast: false });
    b.box(0.016, 0.01, 0.062, steelDark, 0.411, 0.205, wz, { cast: false });
  }
  // дверь
  b.box(0.062, 0.152, 0.012, steelDark, 0.352, 0.16, 0.404, { cast: false });
  b.box(0.046, 0.135, 0.014, iron, 0.352, 0.157, 0.41, { cast: false });
  // предупреждающие полосы
  b.box(0.25, 0.03, 0.014, iron, ax, 0.105, 0.403, { cast: false });
  for (let i = 0; i < 5; i += 1) {
    b.box(0.028, 0.03, 0.016, amberPaint, 0.175 + i * 0.047, 0.105, 0.405, { cast: false });
  }
  b.box(0.24, 0.018, 0.012, bandMat, ax, 0.134, 0.404, { cast: false });

  // ── две охлаждающие башни с паром
  addCoolingTower(b, {
    x: -0.21,
    z: -0.28,
    baseY,
    height: 0.74,
    baseR: 0.145,
    seg: 14,
    color: 0xa6b1ae,
    legs: 8,
    puffs: 4,
    puffSize: 0.17,
    puffRise: 0.42,
    puffOpacity: 0.4,
    puffSpeed: 0.2,
    puffDriftX: 0.06,
    puffDriftZ: 0.03,
    beacon: false,
  });
  addCoolingTower(b, {
    x: 0.14,
    z: -0.29,
    baseY,
    height: 0.65,
    baseR: 0.132,
    seg: 14,
    color: 0xa6b1ae,
    legs: 8,
    puffs: 4,
    puffSize: 0.15,
    puffRise: 0.38,
    puffOpacity: 0.38,
    puffSpeed: 0.22,
    puffDriftX: 0.055,
    puffDriftZ: 0.03,
    beacon: false,
  });

  // ── трубопроводы
  b.tube(
    [
      [0.03, 0.21, 0.1],
      [0.08, 0.21, 0.16],
      [0.135, 0.21, 0.22],
    ],
    0.028,
    copper,
    { ts: 12, rs: 6 },
  );
  b.tube(
    [
      [-0.18, 0.17, -0.02],
      [-0.21, 0.13, -0.09],
      [-0.21, 0.11, -0.16],
    ],
    0.032,
    copper,
    { ts: 12, rs: 6 },
  );
  b.tube(
    [
      [0.24, 0.12, 0.14],
      [0.21, 0.1, 0.0],
      [0.15, 0.1, -0.155],
    ],
    0.026,
    copper,
    { ts: 14, rs: 6 },
  );
  b.torus(0.036, 0.012, steelLight, 0.13, 0.21, 0.21, { rs: 5, ts: 12, cast: false });

  // трансформаторный шкаф у энергоблока
  b.box(0.11, 0.14, 0.10, steelDark, 0.36, 0.145, 0.06, { recv: true });
  b.box(0.12, 0.02, 0.11, steelLight, 0.36, 0.222, 0.06);
  b.box(0.05, 0.02, 0.012, bandMat, 0.36, 0.165, 0.114, { cast: false });
}

/* ── plasma — токамак: светящийся тор, катушки, орбитальные частицы, луч ── */
function buildPlasma(b) {
  const C = SCENE_COLORS;
  const baseDark = b.mat(C.steelDark, { roughness: 0.6, metalness: 0.5, flatShading: true });
  const tier2 = b.mat(0x3d4c52, { roughness: 0.45, metalness: 0.65, flatShading: true });
  const pedestalMat = b.mat(0x2b3a40, { roughness: 0.5, metalness: 0.6 });
  const steel = b.mat(C.steel, { roughness: 0.42, metalness: 0.66 });
  const steelDark = b.mat(C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const steelLight = b.mat(C.steelLight, { roughness: 0.4, metalness: 0.68 });
  const copper = b.mat(C.copper, { roughness: 0.35, metalness: 0.72 });
  const brass = b.mat(C.brass, { roughness: 0.4, metalness: 0.65 });
  const colMat = b.mat(0x33454c, { roughness: 0.48, metalness: 0.62 });

  // ступенчатое восьмигранное основание
  b.cyl(0.42, 0.42, 0.07, 8, baseDark, 0, 0.035, 0, { ry: Math.PI / 8, recv: true });
  b.cyl(0.35, 0.355, 0.055, 8, tier2, 0, 0.0975, 0, { ry: Math.PI / 8, recv: true });

  // янтарные сегменты по кромке второй ступени
  const rimMat = b.emiU(C.amber, 1.7);
  b.addPulse(rimMat, { base: 1.7, speed: 2.0, phase: 0.3, floor: 0.42 });
  for (let k = 0; k < 8; k += 1) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    b.box(0.072, 0.018, 0.03, rimMat, Math.cos(a) * 0.35, 0.112, Math.sin(a) * 0.35, {
      ry: -(a + HALF_PI),
      cast: false,
    });
  }

  // пьедестал и внешнее опорное кольцо на стойках
  b.cyl(0.29, 0.315, 0.1, 16, pedestalMat, 0, 0.175, 0, { recv: true });
  b.torus(0.352, 0.017, steel, 0, 0.245, 0, { rx: HALF_PI, rs: 6, ts: 28 });
  for (let k = 0; k < 8; k += 1) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    b.cyl(0.016, 0.018, 0.12, 6, steelDark, Math.cos(a) * 0.352, 0.185, Math.sin(a) * 0.352, { cast: false });
  }

  // центральная колонна с медными катушками
  b.cyl(0.072, 0.08, 0.73, 12, colMat, 0, 0.49, 0, { recv: true });
  for (const cy of [0.3, 0.44, 0.58, 0.7, 0.82]) {
    b.cyl(0.088, 0.088, 0.036, 14, copper, 0, cy, 0, { recv: false });
  }
  b.cyl(0.098, 0.09, 0.036, 12, steelDark, 0, 0.873, 0, { cast: false });

  // раскалённый эмиттер на вершине колонны
  const coreMat = b.emiU('#FFC24A', 2.6, { roughness: 0.3, metalness: 0.1 });
  b.cyl(0.05, 0.06, 0.032, 12, coreMat, 0, 0.905, 0, { cast: false });
  const coreGlow = b.sprite('#FFD76A', { size: 0.34, opacity: 0.5 });
  coreGlow.position.set(0, 0.95, 0);
  b.addGlow(coreGlow, { base: 0.5, speed: 3.0, phase: 0.2, floor: 0.45, scale: 0.25 });

  // плазменный тор (вращается вокруг оси Y)
  const torusPivot = new THREE.Group();
  torusPivot.position.set(0, 0.44, 0);
  b.group.add(torusPivot);
  const plasmaMat = b.emiU('#FF9E2E', 2.3, {
    color: '#FFC24A',
    flatShading: true,
    roughness: 0.32,
    metalness: 0.2,
  });
  b.torus(0.205, 0.06, plasmaMat, 0, 0, 0, { parent: torusPivot, rx: HALF_PI, rs: 10, ts: 34 });
  b.addRotor(torusPivot, 'y', 0.55);

  // медные тороидальные катушки вокруг плазмы
  const coilMat = b.mat(C.copper, { roughness: 0.35, metalness: 0.72, emissive: 0x7a3e1c, emissiveIntensity: 0.25 });
  b.addPulse(coilMat, { base: 0.3, speed: 2.2, phase: 0.3, floor: 0.4 });
  for (let k = 0; k < 10; k += 1) {
    const a = (k * TAU) / 10 + 0.15;
    b.torus(0.09, 0.016, coilMat, Math.cos(a) * 0.205, 0.44, Math.sin(a) * 0.205, {
      ry: -a,
      rs: 6,
      ts: 14,
    });
  }

  // орбитальные частицы вокруг колонны
  for (let k = 0; k < 6; k += 1) {
    const ph = (k * TAU) / 6;
    const sp = b.sprite('#FFD76A', { size: 0.11, opacity: 0.85, additive: true, texSize: 48 });
    sp.position.set(Math.cos(ph) * 0.27, 0.83, Math.sin(ph) * 0.27);
    b.addOrbit(sp, {
      radius: 0.27,
      radAmp: 0.055,
      radSpeed: 1.3,
      height: 0.83,
      bob: 0.12,
      bobSpeed: 1.6,
      speed: 1.15,
      phase: ph,
      size: 0.11,
      opacity: 0.85,
    });
  }

  // парящие янтарные кольца над тором
  const ringMat = b.emiU(C.amber, 1.6);
  b.addPulse(ringMat, { base: 1.6, speed: 2.3, phase: 0.7, floor: 0.5 });
  const tilt = new THREE.Group();
  tilt.position.set(0, 0.93, 0);
  tilt.rotation.x = 0.16;
  tilt.rotation.z = 0.12;
  b.group.add(tilt);
  const ringSpin = new THREE.Group();
  tilt.add(ringSpin);
  b.torus(0.135, 0.008, ringMat, 0, 0, 0, { parent: ringSpin, rx: HALF_PI, rs: 6, ts: 24, cast: false });
  b.torus(0.1, 0.007, ringMat, 0, 0.065, 0, { parent: ringSpin, rx: HALF_PI, rs: 6, ts: 20, cast: false });
  b.sphere(0.017, brass, 0.135, 0, 0, { parent: ringSpin, ws: 8, hs: 6, cast: false });
  b.sphere(0.017, brass, -0.135, 0, 0, { parent: ringSpin, ws: 8, hs: 6, cast: false });
  b.addRotor(ringSpin, 'y', 1.35);

  // луч вверх: аддитивный конус + вытянутый спрайт-ореол
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffd98a,
    transparent: true,
    opacity: 0.2,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beam = b.cyl(0.085, 0.035, 1.05, 12, beamMat, 0, 1.43, 0, { open: true, cast: false });
  beam.renderOrder = 6;
  beam.raycast = noRaycast;
  const beamHalo = b.sprite('#FFC43D', { sx: 0.6, sy: 2.3, size: 0.6, opacity: 0.28, additive: true, texSize: 128 });
  beamHalo.position.set(0, 1.55, 0);
  b.addGlow(beamHalo, { base: 0.28, speed: 2.0, phase: 0.2, floor: 0.6, scale: 0.12 });

  // приборные модули на кромке основания
  const cyanMat = b.emiU(C.cyan, 1.5);
  b.addPulse(cyanMat, { base: 1.5, speed: 1.8, phase: 0.4, floor: 0.55 });
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4]) {
    b.box(0.12, 0.1, 0.085, steelDark, Math.cos(a) * 0.36, 0.12, Math.sin(a) * 0.36, { ry: -a, recv: true });
    b.box(0.012, 0.03, 0.06, cyanMat, Math.cos(a) * 0.422, 0.125, Math.sin(a) * 0.422, { ry: -a, cast: false });
  }

  // «дыхание» плазмы, пульсация эмиттера и луча
  b.onTick((t, d, env) => {
    const p = env.power;
    const k = env.lvlK;
    const up = env.upPulse;
    const e = 0.3 + 0.7 * p;
    const wave = 0.5 + 0.5 * Math.sin(t * 2.4);
    const shimmer = 0.86 + 0.14 * Math.sin(t * 7.1 + 0.6);
    plasmaMat.emissiveIntensity = (1.6 + 1.0 * wave + 0.35 * Math.sin(t * 6.8)) * e * k * up * shimmer;
    torusPivot.scale.setScalar(1 + 0.016 * Math.sin(t * 2.4) * (0.4 + 0.6 * p));
    coreMat.emissiveIntensity = (2.1 + 0.7 * Math.sin(t * 3.1)) * e * up;
    beamMat.opacity = (0.07 + 0.16 * p) * (0.84 + 0.16 * Math.sin(t * 3.6)) * up;
  });
}

/* ═════════════════════════════ ГОРОДА ═════════════════════════════ */

/** Смещение скайлайна от центра клетки к краю карты (по модулю ≤ 0.45). */
const CITY_SHIFT = {
  novgorod: { x: 0.25, z: -0.03 },
  svetlogorsk: { x: -0.28, z: -0.2 },
  mednogorsk: { x: -0.28, z: 0.08 },
  atomgrad: { x: 0.06, z: -0.26 },
};

/** Тёплые окна города (2 фазы мерцания) или тёмные стёкла с редкими огнями для locked. */
function cityWindowSetup(b) {
  if (b.locked) {
    const glass = b.mat(0x142329, { roughness: 0.25, metalness: 0.5 });
    const dimWin = b.emi('#C99450', 0.42, { color: '#2a2015', roughness: 0.5 });
    return { winMats: [glass, glass, glass, dimWin], glass, winA: glass, winB: dimWin };
  }
  const winA = b.emi('#FFD27A', 1.55, { color: '#4a3418', roughness: 0.45, metalness: 0.05 });
  const winB = b.emi('#FFBF5C', 1.35, { color: '#43301a', roughness: 0.42 });
  b.addWindow(winA, { speed: 1.7, phase: 0.4, amp: 0.14 });
  b.addWindow(winB, { speed: 2.3, phase: 2.1, amp: 0.18 });
  return { winMats: [winA, winB], glass: null, winA, winB };
}

/** Акцентные материалы города: тонкие светящиеся полосы и уличные фонари. */
function cityAccentMats(b) {
  const L = b.locked;
  const acc = b.accent || '#FFC43D';
  const trimMat = b.emiU(acc, L ? 0.45 : 1.05, { color: L ? '#1b2528' : '#2a2c28', roughness: 0.45 });
  b.addPulse(trimMat, { base: L ? 0.45 : 1.05, speed: 1.6, phase: 0.2, floor: 0.68, energy: false, lvl: false });
  b.trimMat = trimMat;
  const lampMat = b.emiU(SCENE_COLORS.amber, L ? 0.7 : 2.0);
  b.addPulse(lampMat, { base: L ? 0.7 : 2.0, speed: 2.1, phase: 1.2, floor: 0.35, energy: false, lvl: false });
  b.lampMat = lampMat;
}

/** Городская подстанция (узел-выход) — стоит у центра клетки, к ней подходят кабели. */
function addSubstation(b, x = 0, z = 0) {
  const L = b.locked;
  const C = SCENE_COLORS;
  const acc = b.accent || '#FFC43D';
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  b.group.add(g);

  const padMat = b.mat(L ? 0x1f2a2d : C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const bodyMat = b.mat(L ? 0x2c3a3e : C.steel, { roughness: 0.5, metalness: 0.6 });
  const darkMat = b.mat(L ? 0x1c2629 : C.steelDark, { roughness: 0.55, metalness: 0.55 });
  const cerMat = b.mat(L ? 0x3a474b : C.cream, { roughness: 0.55, metalness: 0.1 });
  const copMat = b.mat(L ? 0x5a4a3a : C.copper, { roughness: 0.4, metalness: 0.7 });

  b.box(0.26, 0.05, 0.22, padMat, 0, 0.025, 0, { parent: g, recv: true });
  b.box(0.19, 0.2, 0.15, bodyMat, 0, 0.15, 0, { parent: g, recv: true });
  b.box(0.21, 0.03, 0.17, darkMat, 0, 0.265, 0, { parent: g });
  for (let i = 0; i < 3; i += 1) {
    b.box(0.02, 0.12, 0.015, darkMat, -0.11, 0.15, -0.045 + i * 0.045, { parent: g, cast: false });
  }
  // передняя панель с акцентной индикацией
  b.box(0.13, 0.08, 0.014, darkMat, 0, 0.165, 0.082, { parent: g, cast: false });
  const accMat = b.emiU(acc, L ? 0.6 : 1.5, { color: '#232a2a', roughness: 0.45 });
  b.addPulse(accMat, { base: L ? 0.6 : 1.5, speed: 2.4, phase: 0.4, floor: 0.55, energy: false, lvl: false });
  b.box(0.09, 0.025, 0.01, accMat, 0, 0.18, 0.091, { parent: g, cast: false });
  b.box(0.06, 0.016, 0.01, accMat, -0.015, 0.146, 0.091, { parent: g, cast: false });
  // три керамических ввода с медными колпачками
  for (let i = 0; i < 3; i += 1) {
    const bx = -0.06 + i * 0.06;
    b.cyl(0.024, 0.03, 0.05, 8, cerMat, bx, 0.305, -0.02, { parent: g });
    b.cyl(0.018, 0.02, 0.04, 8, copMat, bx, 0.348, -0.02, { parent: g, cast: false });
    b.sphere(0.018, copMat, bx, 0.372, -0.02, { parent: g, ws: 8, hs: 6, cast: false });
  }
  b.box(0.15, 0.018, 0.02, copMat, 0, 0.288, 0.055, { parent: g });
  const glow = b.sprite(acc, { size: 0.22, opacity: L ? 0.13 : 0.32, additive: true, parent: g });
  glow.position.set(0, 0.33, 0.07);
  b.addGlow(glow, { base: L ? 0.13 : 0.32, speed: 2.4, phase: 0.4, floor: 0.4, energy: false, scale: 0.15 });
  return g;
}

/** Ворота-арка города с гербом-кристаллом (unlocked) или замком (locked). */
function addGate(b, { x, z, ry = Math.PI / 4, width = 0.3 }) {
  const L = b.locked;
  const C = SCENE_COLORS;
  const acc = b.accent || '#FFC43D';
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  b.group.add(g);

  const baseMat = b.mat(L ? 0x1d282b : C.concreteDark, { roughness: 0.9, metalness: 0.06 });
  const postMat = b.mat(L ? 0x2c393d : C.concrete, { roughness: 0.75, metalness: 0.15 });
  const steel = b.mat(L ? 0x1b2528 : C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const gold = b.mat(L ? 0x4a4f4a : C.copper, { roughness: 0.4, metalness: 0.7 });

  b.box(width + 0.14, 0.045, 0.1, baseMat, 0, 0.0225, 0, { parent: g, recv: true });
  const hw = width / 2;
  for (const s of [-1, 1]) {
    b.box(0.055, 0.4, 0.07, postMat, s * hw, 0.245, 0, { parent: g, recv: true });
    b.box(0.078, 0.03, 0.09, steel, s * hw, 0.045, 0, { parent: g });
    b.cyl(0.03, 0.034, 0.03, 8, steel, s * hw, 0.46, 0, { parent: g, cast: false });
  }
  b.box(width + 0.13, 0.075, 0.085, steel, 0, 0.415, 0, { parent: g });
  b.box(width + 0.05, 0.022, 0.095, gold, 0, 0.458, 0, { parent: g });
  b.cyl(0.085, 0.085, 0.022, 16, baseMat, 0, 0.415, 0.045, { parent: g, rx: HALF_PI, cast: false });

  const lampMat = b.emiU(acc, L ? 0.65 : 1.75, { color: '#232a2a', roughness: 0.45 });
  b.addPulse(lampMat, { base: L ? 0.65 : 1.75, speed: 2.0, phase: 0.8, floor: 0.55, energy: false, lvl: false });
  b.box(width * 0.5, 0.022, 0.022, lampMat, 0, 0.364, 0.048, { parent: g, cast: false });
  for (const s of [-1, 1]) {
    b.sphere(0.03, lampMat, s * hw, 0.492, 0, { parent: g, ws: 10, hs: 6, cast: false });
    const glow = b.sprite(acc, { size: 0.2, opacity: L ? 0.09 : 0.3, additive: true, parent: g });
    glow.position.set(s * hw, 0.495, 0);
    b.addGlow(glow, { base: L ? 0.09 : 0.3, speed: 2.0, phase: 0.8 + s * 0.4, floor: 0.3, energy: false, scale: 0.2 });
  }

  if (L) {
    // навесной замок на арке
    const lockMat = b.emiU('#FFB84D', 1.0, { color: '#2a2218', roughness: 0.45, metalness: 0.3 });
    b.addPulse(lockMat, { base: 1.0, speed: 2.2, phase: 0.3, floor: 0.5, energy: false, lvl: false });
    b.box(0.088, 0.072, 0.032, lockMat, 0, 0.4, 0.072, { parent: g, cast: false });
    b.torus(0.03, 0.011, lockMat, 0, 0.435, 0.072, { parent: g, arc: Math.PI, rs: 6, ts: 12, cast: false });
    b.box(0.014, 0.032, 0.012, baseMat, 0, 0.398, 0.09, { parent: g, cast: false });
    const lglow = b.sprite('#FFB84D', { size: 0.2, opacity: 0.12, additive: true, parent: g });
    lglow.position.set(0, 0.42, 0.1);
    b.addGlow(lglow, { base: 0.12, speed: 2.2, phase: 0.3, floor: 0.4, energy: false, scale: 0.15 });
  } else {
    // светящийся кристалл-герб
    b.octa(0.05, lampMat, 0, 0.415, 0.08, { parent: g, sz: 0.55, cast: false });
    const eglow = b.sprite(acc, { size: 0.22, opacity: 0.28, additive: true, parent: g });
    eglow.position.set(0, 0.415, 0.11);
    b.addGlow(eglow, { base: 0.28, speed: 1.8, phase: 1.1, floor: 0.35, energy: false, scale: 0.2 });
  }
  return g;
}

/** Уличный фонарь города. */
function addLamp(b, x, z, height = 0.26) {
  const L = b.locked;
  const steelDark = b.mat(L ? 0x172124 : SCENE_COLORS.steelDark, { roughness: 0.5, metalness: 0.6 });
  b.cyl(0.026, 0.03, 0.024, 6, steelDark, x, 0.012, z);
  b.cyl(0.011, 0.015, height, 6, steelDark, x, height / 2 + 0.02, z);
  b.box(0.05, 0.02, 0.05, steelDark, x, height + 0.03, z, { cast: false });
  b.sphere(0.022, b.lampMat, x, height + 0.052, z, { ws: 8, hs: 6, cast: false });
  const glow = b.sprite(SCENE_COLORS.amber, { size: 0.22, opacity: L ? 0.1 : 0.3 });
  glow.position.set(x, height + 0.055, z);
  b.addGlow(glow, { base: L ? 0.1 : 0.3, speed: 2.1, phase: x * 7 + z * 5, floor: 0.28, energy: false, scale: 0.15 });
}

/** Низкополигональная ёлка. */
function addTree(b, parent, x, z, scale = 1) {
  const L = b.locked;
  const trunk = b.mat(L ? 0x1b2426 : 0x4b3a2a, { roughness: 0.9, metalness: 0.05 });
  const leaves = b.mat(L ? 0x1e2c2c : 0x2f5d4a, { roughness: 0.86, metalness: 0.05, flatShading: true });
  b.cyl(0.014 * scale, 0.02 * scale, 0.08 * scale, 6, trunk, x, 0.04 * scale, z, { parent });
  b.cone(0.07 * scale, 0.17 * scale, 7, leaves, x, 0.15 * scale, z, { parent });
  b.cone(0.052 * scale, 0.13 * scale, 7, leaves, x, 0.245 * scale, z, { parent });
}

/* ── Новгород — уютный город с ратушей-часовой башней ── */
function buildNovgorod(b) {
  const L = b.locked;
  const C = SCENE_COLORS;
  cityAccentMats(b);
  const w = cityWindowSetup(b);
  const trimMat = b.trimMat;
  const winMats = w.winMats;

  const wallCream = b.mat(L ? 0x313d40 : 0xd8cdb8, { roughness: 0.86, metalness: 0.1 });
  const wallSand = b.mat(L ? 0x374448 : 0xc2a67e, { roughness: 0.86, metalness: 0.1 });
  const wallBlue = b.mat(L ? 0x2c393d : 0x86999d, { roughness: 0.8, metalness: 0.2 });
  const roofRed = b.mat(L ? 0x1d2629 : 0x7d3f2e, { roughness: 0.72, metalness: 0.18 });
  const roofSlate = b.mat(L ? 0x1a2326 : 0x3a494e, { roughness: 0.68, metalness: 0.25 });
  const plinth = b.mat(L ? 0x1a2427 : 0x4d5a5d, { roughness: 0.9, metalness: 0.08 });
  const frame = b.mat(L ? 0x182225 : 0x2b3538, { roughness: 0.6, metalness: 0.4 });
  const copper = b.mat(L ? 0x4a4234 : C.copper, { roughness: 0.4, metalness: 0.7 });
  const doorMat = L ? w.glass : b.mat(0x5a3a22, { roughness: 0.5, metalness: 0.1 });

  const sky = new THREE.Group();
  sky.position.set(CITY_SHIFT.novgorod.x, 0, CITY_SHIFT.novgorod.z);
  b.group.add(sky);

  // ратуша с часовой башней
  const th = new THREE.Group();
  th.position.set(-0.12, 0, -0.18);
  sky.add(th);
  b.box(0.2, 0.045, 0.19, plinth, 0, 0.0225, 0, { parent: th, recv: true });
  b.box(0.19, 0.44, 0.17, wallCream, 0, 0.22, 0, { parent: th, recv: true });
  b.box(0.205, 0.02, 0.185, trimMat, 0, 0.425, 0, { parent: th, cast: false });
  b.box(0.135, 0.22, 0.125, wallCream, 0, 0.555, 0, { parent: th, recv: true });
  b.box(0.152, 0.022, 0.142, plinth, 0, 0.666, 0, { parent: th });
  b.cone(1, 1, 4, roofRed, 0, 0.801, 0, {
    ry: Math.PI / 4,
    sx: 0.131,
    sy: 0.27,
    sz: 0.117,
    parent: th,
  });
  b.cyl(0.008, 0.008, 0.085, 6, copper, 0, 0.978, 0, { parent: th, cast: false });
  b.sphere(0.02, b.lampMat, 0, 1.035, 0, { parent: th, ws: 8, hs: 6, cast: false });
  const thGlow = b.sprite(C.amber, { size: 0.2, opacity: L ? 0.1 : 0.3, parent: th });
  thGlow.position.set(0, 1.035, 0);
  b.addGlow(thGlow, { base: L ? 0.1 : 0.3, speed: 2.1, phase: 1.2, floor: 0.35, energy: false, scale: 0.2 });

  // циферблаты на башне (спереди и сбоку)
  const clockMat = b.emi(L ? '#5b6a68' : '#FFE2A8', L ? 0.35 : 1.3, { color: '#3a3324', roughness: 0.4 });
  b.circle(0.043, 16, clockMat, 0, 0.555, 0.0645, { parent: th, cast: false });
  b.box(0.008, 0.026, 0.006, frame, 0.004, 0.563, 0.069, { parent: th, rz: -0.5, cast: false });
  b.box(0.022, 0.007, 0.006, frame, 0.011, 0.551, 0.069, { parent: th, cast: false });
  b.circle(0.043, 16, clockMat, 0.0695, 0.555, 0, { parent: th, ry: HALF_PI, cast: false });
  b.box(0.006, 0.026, 0.008, frame, 0.074, 0.563, 0.004, { parent: th, rx: 0.5, cast: false });
  b.box(0.006, 0.007, 0.022, frame, 0.074, 0.551, 0.011, { parent: th, cast: false });

  // дверь и окна ратуши
  b.box(0.075, 0.13, 0.014, frame, 0, 0.09, 0.0875, { parent: th, cast: false });
  b.box(0.058, 0.115, 0.016, doorMat, 0, 0.085, 0.091, { parent: th, cast: false });
  b.box(0.05, 0.022, 0.014, b.lampMat, 0, 0.172, 0.092, { parent: th, cast: false });
  addWindow(b, th, 'front', { x: -0.06, y: 0.25, z: 0.085, w: 0.045, h: 0.085, mat: winMats[0], frame });
  addWindow(b, th, 'front', { x: 0.06, y: 0.25, z: 0.085, w: 0.045, h: 0.085, mat: winMats[1], frame });
  addWindow(b, th, 'side', { x: 0.095, y: 0.25, z: 0, w: 0.045, h: 0.085, mat: winMats[0], frame });
  addWindow(b, th, 'front', { x: 0, y: 0.482, z: 0.0625, w: 0.024, h: 0.05, mat: winMats[1] });

  // дома вокруг ратуши
  const lit = L ? 0.82 : 1;
  addHouse(b, sky, { x: 0.08, z: -0.05, w: 0.18, d: 0.16, h: 0.36, floors: 2, cols: 2, side: 1, body: wallCream, roof: roofRed, roofH: 0.15, rot: -0.08, plinth, frame, winMats, lit, winOffset: 0 });
  addHouse(b, sky, { x: 0.3, z: -0.13, w: 0.17, d: 0.15, h: 0.31, floors: 2, cols: 2, side: 1, body: wallSand, roof: roofSlate, roofH: 0.13, rot: 0.1, plinth, frame, winMats, lit, winOffset: 5 });
  addHouse(b, sky, { x: 0.08, z: -0.33, w: 0.18, d: 0.15, h: 0.4, floors: 2, cols: 2, side: 1, body: wallBlue, roof: roofRed, roofH: 0.14, rot: 0.05, plinth, frame, winMats, lit, winOffset: 9 });
  addHouse(b, sky, { x: 0.26, z: -0.31, w: 0.16, d: 0.15, h: 0.46, floors: 3, cols: 2, side: 1, body: wallCream, roof: roofRed, roofH: 0.16, rot: -0.06, plinth, frame, winMats, lit: L ? 0.82 : 0.95, winOffset: 13 });

  addSubstation(b, 0, 0.04);
  addGate(b, { x: 0.37, z: 0.11, ry: 0.705, width: 0.3 });
  addLamp(b, 0.17, -0.04);
  addLamp(b, -0.08, 0.19);
}

/* ── Светлогорск — курорт: маяк с вращающимся лучом, отель, ротонда, коттеджи ── */
function buildSvetlogorsk(b) {
  const L = b.locked;
  const C = SCENE_COLORS;
  cityAccentMats(b);
  const w = cityWindowSetup(b);
  const trimMat = b.trimMat;
  const winMats = w.winMats;

  const wallWhite = b.mat(L ? 0x344245 : 0xe9e3d5, { roughness: 0.82, metalness: 0.08 });
  const wallAqua = b.mat(L ? 0x2d3c40 : 0xb9d6d9, { roughness: 0.82, metalness: 0.1 });
  const wallSand = b.mat(L ? 0x3a4649 : 0xd6c3a0, { roughness: 0.84, metalness: 0.08 });
  const roofTeal = b.mat(L ? 0x1c292d : 0x2f7f8f, { roughness: 0.68, metalness: 0.22 });
  const roofCopper = b.mat(L ? 0x2a2622 : 0x9a5a3c, { roughness: 0.62, metalness: 0.3 });
  const plinth = b.mat(L ? 0x1a2427 : 0x56686b, { roughness: 0.9, metalness: 0.08 });
  const frame = b.mat(L ? 0x182225 : 0x2b3538, { roughness: 0.6, metalness: 0.4 });
  const steelDark = b.mat(L ? 0x172124 : C.steelDark, { roughness: 0.5, metalness: 0.6 });
  const tealPaint = b.mat(L ? 0x2c3c40 : 0x3fb7cf, { roughness: 0.5, metalness: 0.3 });
  const copper = b.mat(L ? 0x4a4234 : C.copper, { roughness: 0.4, metalness: 0.7 });
  const cream = b.mat(L ? 0x334144 : 0xe6dfd0, { roughness: 0.7, metalness: 0.1 });

  const sky = new THREE.Group();
  sky.position.set(CITY_SHIFT.svetlogorsk.x, 0, CITY_SHIFT.svetlogorsk.z);
  b.group.add(sky);

  // ── маяк
  const lh = new THREE.Group();
  lh.position.set(-0.24, 0, -0.23);
  sky.add(lh);
  b.cyl(0.085, 0.096, 0.06, 12, plinth, 0, 0.03, 0, { parent: lh, recv: true });
  b.cyl(0.042, 0.062, 0.62, 12, wallWhite, 0, 0.37, 0, { parent: lh, recv: true });
  b.cyl(0.0575, 0.0585, 0.055, 12, tealPaint, 0, 0.26, 0, { parent: lh, cast: false });
  b.cyl(0.0505, 0.0515, 0.055, 12, tealPaint, 0, 0.48, 0, { parent: lh, cast: false });
  b.cyl(0.07, 0.062, 0.03, 12, steelDark, 0, 0.695, 0, { parent: lh });
  b.torus(0.066, 0.007, steelDark, 0, 0.738, 0, { parent: lh, rx: HALF_PI, rs: 4, ts: 14, cast: false });
  b.cyl(0.034, 0.034, 0.085, 10, wallWhite, 0, 0.705, 0, { parent: lh, cast: false });
  const lanternMat = b.emiU('#FFE7AE', L ? 0.5 : 1.9, { color: '#4a3a1c', roughness: 0.4 });
  b.addPulse(lanternMat, { base: L ? 0.5 : 1.9, speed: 1.8, phase: 0.4, floor: 0.72, energy: false, lvl: false });
  b.cyl(0.038, 0.04, 0.085, 10, lanternMat, 0, 0.752, 0, { parent: lh, cast: false });
  b.cone(0.062, 0.085, 10, roofTeal, 0, 0.837, 0, { parent: lh });
  b.sphere(0.014, copper, 0, 0.888, 0, { parent: lh, ws: 8, hs: 6, cast: false });
  const lhGlow = b.sprite('#FFE3A1', { size: 0.24, opacity: L ? 0.08 : 0.34, parent: lh });
  lhGlow.position.set(0, 0.752, 0);
  b.addGlow(lhGlow, { base: L ? 0.08 : 0.34, speed: 1.8, phase: 0.4, floor: 0.6, energy: false, scale: 0.15 });
  // маленькие окна на башне маяка
  if (!L) {
    b.box(0.03, 0.045, 0.012, winMats[0], 0, 0.36, 0.053, { parent: lh, cast: false });
    b.box(0.012, 0.045, 0.03, winMats[1], 0.05, 0.57, 0.0, { parent: lh, cast: false });
  }
  if (!L) {
    const beamPivot = new THREE.Group();
    beamPivot.position.set(0, 0.752, 0);
    lh.add(beamPivot);
    const beamA = b.sprite('#FFE3A1', { sx: 0.3, sy: 0.1, size: 0.3, opacity: 0.28, additive: true, parent: beamPivot });
    beamA.position.set(0.15, 0, 0);
    const beamB = b.sprite('#FFE3A1', { sx: 0.24, sy: 0.085, size: 0.24, opacity: 0.22, additive: true, parent: beamPivot });
    beamB.position.set(-0.12, 0, 0);
    b.onTick((t, d, env) => {
      beamPivot.rotation.y = t * 0.95;
      beamA.material.opacity = 0.26 * (0.8 + 0.2 * Math.sin(t * 2.4));
      beamB.material.opacity = 0.2 * (0.8 + 0.2 * Math.sin(t * 2.4 + 1.2));
    });
  }

  // ── отель (3 этажа) + крыльцо
  addHouse(b, sky, { x: 0.0, z: -0.05, w: 0.24, d: 0.18, h: 0.5, floors: 3, cols: 3, side: 1, body: wallWhite, roof: roofCopper, roofH: 0.15, rot: 0.04, plinth, frame, winMats, trim: trimMat, trimY: 0.455, winOffset: 0 });
  b.box(0.06, 0.13, 0.016, frame, 0.0, 0.11, 0.046, { parent: sky, cast: false });
  b.box(0.046, 0.115, 0.018, w.glass || roofCopper, 0.0, 0.108, 0.05, { parent: sky, cast: false });
  b.box(0.12, 0.022, 0.055, roofCopper, 0.0, 0.19, 0.068, { parent: sky });
  b.sphere(0.016, b.lampMat, -0.07, 0.175, 0.058, { parent: sky, ws: 8, hs: 6, cast: false });
  b.sphere(0.016, b.lampMat, 0.07, 0.175, 0.058, { parent: sky, ws: 8, hs: 6, cast: false });

  // ── коттеджи и гостевой дом
  const lit = L ? 0.82 : 1;
  addHouse(b, sky, { x: 0.22, z: -0.1, w: 0.17, d: 0.16, h: 0.34, floors: 2, cols: 2, side: 1, body: wallAqua, roof: roofTeal, roofH: 0.13, rot: 0.08, plinth, frame, winMats, trim: trimMat, lit, winOffset: 3 });
  addHouse(b, sky, { x: 0.05, z: -0.26, w: 0.16, d: 0.14, h: 0.27, floors: 2, cols: 2, side: 1, body: wallWhite, roof: roofTeal, roofH: 0.12, rot: -0.05, plinth, frame, winMats, lit, winOffset: 7 });
  addHouse(b, sky, { x: 0.26, z: -0.3, w: 0.15, d: 0.14, h: 0.29, floors: 2, cols: 2, side: 1, body: wallSand, roof: roofCopper, roofH: 0.12, rot: 0.06, plinth, frame, winMats, trim: trimMat, lit, winOffset: 11 });

  // ── ротонда-павильон
  const rt = new THREE.Group();
  rt.position.set(-0.21, 0, 0.0);
  sky.add(rt);
  b.cyl(0.086, 0.094, 0.05, 14, plinth, 0, 0.025, 0, { parent: rt, recv: true });
  b.cyl(0.08, 0.084, 0.2, 14, wallWhite, 0, 0.15, 0, { parent: rt, recv: true });
  for (const a of [0.2, 0.7, 1.2]) {
    b.cyl(0.012, 0.014, 0.2, 6, cream, Math.cos(a) * 0.088, 0.15, Math.sin(a) * 0.088, { parent: rt, cast: false });
  }
  b.sphere(0.082, roofTeal, 0, 0.25, 0, { parent: rt, theta: HALF_PI, ws: 14, hs: 6 });
  b.cyl(0.012, 0.012, 0.05, 6, copper, 0, 0.352, 0, { parent: rt, cast: false });
  b.sphere(0.018, copper, 0, 0.385, 0, { parent: rt, ws: 8, hs: 6, cast: false });
  b.torus(0.088, 0.01, trimMat, 0, 0.255, 0, { parent: rt, rx: HALF_PI, rs: 5, ts: 20, cast: false });
  b.box(0.04, 0.09, 0.014, winMats[0], 0, 0.15, 0.082, { parent: rt, cast: false });
  b.box(0.016, 0.05, 0.014, winMats[1], 0.062, 0.17, 0.058, { parent: rt, ry: -0.8, cast: false });

  addSubstation(b, 0.08, 0.1);
  addGate(b, { x: -0.24, z: 0.16, ry: 0.885, width: 0.3 });
  addLamp(b, 0.24, 0.04);
  addLamp(b, -0.02, 0.32);
  addTree(b, sky, -0.08, -0.06, 0.9);
  addTree(b, b.group, 0.17, -0.18, 0.85);
}

/* ── Медногорск — промышленный узел: завод с пилообразной крышей, трубы, водонапорка ── */
function buildMednogorsk(b) {
  const L = b.locked;
  const C = SCENE_COLORS;
  cityAccentMats(b);
  const w = cityWindowSetup(b);
  const trimMat = b.trimMat;
  const winMats = w.winMats;

  const wallBrick = b.mat(L ? 0x342f2d : 0xb85f3d, { roughness: 0.85, metalness: 0.1 });
  const wallBrickDark = b.mat(L ? 0x2b3032 : 0x8f4630, { roughness: 0.86, metalness: 0.1 });
  const wallConcrete = b.mat(L ? 0x333e41 : 0xb9b3a4, { roughness: 0.84, metalness: 0.1 });
  const wallCream = b.mat(L ? 0x374347 : 0xd2c3a4, { roughness: 0.85, metalness: 0.1 });
  const roofDark = b.mat(L ? 0x1b2427 : 0x2c383c, { roughness: 0.55, metalness: 0.5 });
  const plinth = b.mat(L ? 0x192326 : 0x3d4a4d, { roughness: 0.9, metalness: 0.08 });
  const frame = b.mat(L ? 0x172124 : 0x2b3538, { roughness: 0.6, metalness: 0.4 });
  const copper = b.mat(L ? 0x4a4234 : C.copper, { roughness: 0.4, metalness: 0.7 });
  const copperDark = b.mat(L ? 0x3b342c : C.copperDark, { roughness: 0.5, metalness: 0.6 });
  const cream = b.mat(L ? 0x394548 : C.cream, { roughness: 0.6, metalness: 0.1 });

  const sky = new THREE.Group();
  sky.position.set(CITY_SHIFT.mednogorsk.x, 0, CITY_SHIFT.mednogorsk.z);
  b.group.add(sky);

  // ── заводской корпус
  const fac = new THREE.Group();
  fac.position.set(-0.12, 0, -0.17);
  sky.add(fac);
  b.box(0.32, 0.055, 0.22, plinth, 0, 0.0275, 0, { parent: fac, recv: true });
  b.box(0.3, 0.34, 0.2, wallBrick, 0, 0.17, 0, { parent: fac, recv: true });
  b.box(0.33, 0.035, 0.23, roofDark, 0, 0.3575, 0, { parent: fac });
  const skyMat = b.emiU('#FFD27A', L ? 0.45 : 1.1, { color: '#3d2c16', roughness: 0.45, metalness: 0.05 });
  b.addPulse(skyMat, { base: L ? 0.45 : 1.1, speed: 1.5, phase: 0.2, floor: 0.72 });
  for (const tx of [-0.1, 0.0, 0.1]) {
    b.box(0.115, 0.024, 0.2, roofDark, tx, 0.408, 0, { parent: fac, rz: -0.52 });
    b.box(0.022, 0.075, 0.17, skyMat, tx + 0.052, 0.418, 0, { parent: fac, cast: false });
  }
  // окна цеха (фронт +Z и бок +X)
  const wxs = [-0.1, -0.03, 0.04, 0.11];
  for (let i = 0; i < wxs.length; i += 1) {
    const wx = wxs[i];
    b.box(1, 1, 1, frame, wx, 0.21, 0.103, { parent: fac, sx: 0.072, sy: 0.124, sz: 0.012, cast: false });
    b.box(1, 1, 1, winMats[i % 2], wx, 0.21, 0.109, { parent: fac, sx: 0.05, sy: 0.1, sz: 0.014, cast: false });
    b.box(0.052, 0.01, 0.016, frame, wx, 0.21, 0.11, { parent: fac, cast: false });
  }
  for (const wz of [-0.045, 0.04]) {
    b.box(1, 1, 1, frame, 0.152, 0.21, wz, { parent: fac, sx: 0.012, sy: 0.124, sz: 0.072, cast: false });
    b.box(1, 1, 1, winMats[1], 0.157, 0.21, wz, { parent: fac, sx: 0.014, sy: 0.1, sz: 0.05, cast: false });
  }
  // печь-горн с пульсирующим жаром
  b.box(0.08, 0.135, 0.014, frame, -0.115, 0.105, 0.103, { parent: fac, cast: false });
  const furnaceMat = b.emiU('#FF8A3C', L ? 0.6 : 1.9, { color: '#3a1e0e', roughness: 0.45 });
  b.addPulse(furnaceMat, { base: L ? 0.6 : 1.9, speed: 3.3, phase: 0.5, floor: 0.38 });
  b.box(0.052, 0.06, 0.014, furnaceMat, -0.115, 0.1, 0.109, { parent: fac, cast: false });
  // медный трубопровод с вентилями над окнами
  b.cyl(0.016, 0.016, 0.3, 8, copper, 0, 0.3, 0.112, { parent: fac, rz: HALF_PI });
  for (const vx of [-0.07, 0.07]) {
    b.torus(0.026, 0.008, copperDark, vx, 0.3, 0.116, { parent: fac, rs: 5, ts: 12, cast: false });
  }

  // ── две дымовые трубы (в координатах sky)
  const stackPos = [
    [-0.18, -0.32, 0.86, 0.05, 0.034],
    [-0.05, -0.33, 0.66, 0.042, 0.028],
  ];
  for (let i = 0; i < stackPos.length; i += 1) {
    const [sx, sz, sh, rb, rt] = stackPos[i];
    b.cyl(rb * 1.35, rb * 1.5, 0.08, 10, plinth, sx, 0.04, sz, { parent: sky, recv: true });
    b.cyl(rt, rb, sh, 10, i === 0 ? wallBrickDark : wallConcrete, sx, 0.08 + sh / 2, sz, { parent: sky, recv: true });
    const top = 0.08 + sh;
    b.torus(rb * 0.74, 0.011, cream, sx, top - 0.13, sz, { parent: sky, rx: HALF_PI, rs: 5, ts: 14, cast: false });
    b.torus(rt * 1.04, 0.012, copper, sx, top + 0.006, sz, { parent: sky, rx: HALF_PI, rs: 5, ts: 14 });
    if (!L) {
      const wx = CITY_SHIFT.mednogorsk.x + sx;
      const wz = CITY_SHIFT.mednogorsk.z + sz;
      b.addPuff({
        count: i === 0 ? 4 : 3,
        color: i === 0 ? '#B7C3C5' : '#A9B2B2',
        x: wx,
        y: top + 0.02,
        z: wz,
        rise: i === 0 ? 0.42 : 0.32,
        driftX: i === 0 ? 0.16 : 0.12,
        driftZ: 0.06,
        speed: i === 0 ? 0.27 : 0.33,
        size: i === 0 ? 0.14 : 0.11,
        grow: 1.9,
        opacity: i === 0 ? 0.34 : 0.28,
        additive: false,
        spread: 0.03,
        texSize: 64,
      });
    }
  }
  // труба от трубы к крыше цеха
  b.tube(
    [
      [-0.05, 0.5, -0.33],
      [-0.06, 0.46, -0.26],
      [-0.08, 0.41, -0.2],
    ],
    0.022,
    copper,
    { parent: sky, ts: 12, rs: 5 },
  );

  // ── водонапорная башня
  const wt = new THREE.Group();
  wt.position.set(0.14, 0, -0.3);
  sky.add(wt);
  b.cyl(0.045, 0.06, 0.08, 8, plinth, 0, 0.04, 0, { parent: wt, recv: true });
  b.cyl(0.024, 0.034, 0.3, 8, roofDark, 0, 0.2, 0, { parent: wt });
  b.box(0.2, 0.014, 0.014, frame, 0, 0.2, 0.005, { parent: wt, rz: 0.52, cast: false });
  b.box(0.2, 0.014, 0.014, frame, 0, 0.2, 0.005, { parent: wt, rz: -0.52, cast: false });
  b.cyl(0.078, 0.078, 0.14, 12, wallConcrete, 0, 0.42, 0, { parent: wt, recv: true });
  b.cyl(0.081, 0.081, 0.022, 12, copper, 0, 0.37, 0, { parent: wt, cast: false });
  b.cyl(0.081, 0.081, 0.022, 12, copper, 0, 0.47, 0, { parent: wt, cast: false });
  b.cone(0.088, 0.06, 12, roofDark, 0, 0.52, 0, { parent: wt });
  b.sphere(0.014, copper, 0, 0.558, 0, { parent: wt, ws: 8, hs: 6, cast: false });

  // ── жилые дома
  const lit = L ? 0.82 : 1;
  addHouse(b, sky, { x: 0.13, z: -0.14, w: 0.17, d: 0.16, h: 0.36, floors: 2, cols: 2, side: 1, body: wallCream, roof: roofDark, roofH: 0.13, rot: -0.06, plinth, frame, winMats, trim: trimMat, lit, winOffset: 2 });
  addHouse(b, sky, { x: 0.34, z: -0.31, w: 0.16, d: 0.14, h: 0.3, floors: 2, cols: 2, side: 1, body: wallBrick, roof: roofDark, roofH: 0.12, rot: 0.07, plinth, frame, winMats, lit, winOffset: 7 });
  addHouse(b, sky, { x: -0.02, z: 0.03, w: 0.16, d: 0.14, h: 0.34, floors: 2, cols: 2, side: 1, body: wallConcrete, roof: roofDark, roofH: 0.12, rot: 0.04, plinth, frame, winMats, trim: trimMat, lit, winOffset: 11 });
  addHouse(b, sky, { x: -0.22, z: 0.1, w: 0.15, d: 0.14, h: 0.28, floors: 2, cols: 2, side: 1, body: wallBrickDark, roof: roofDark, roofH: 0.11, rot: -0.05, plinth, frame, winMats, lit, winOffset: 15 });

  addSubstation(b, 0.1, -0.04);
  addGate(b, { x: -0.03, z: 0.31, ry: 0.685, width: 0.3 });
  addLamp(b, -0.06, 0.22);
  addLamp(b, -0.16, 0.26);
}

/* ── Атомград — наукоград: круглая башня с маячком и гало, обсерватория, чистые дома ── */
function buildAtomgrad(b) {
  const L = b.locked;
  const C = SCENE_COLORS;
  const acc = b.accent;
  cityAccentMats(b);
  const w = cityWindowSetup(b);
  const trimMat = b.trimMat;
  const winMats = w.winMats;

  const wallWhite = b.mat(L ? 0x334144 : 0xe6e8e2, { roughness: 0.68, metalness: 0.18 });
  const wallPale = b.mat(L ? 0x2e3b3f : 0xc7d5d2, { roughness: 0.7, metalness: 0.2 });
  const wallBlue = b.mat(L ? 0x2b383c : 0x92a8ae, { roughness: 0.66, metalness: 0.25 });
  const roofTeal = b.mat(L ? 0x1c292c : 0x2f7c88, { roughness: 0.55, metalness: 0.35 });
  const roofFlat = b.mat(L ? 0x1b2427 : 0x3a4a50, { roughness: 0.55, metalness: 0.45 });
  const plinth = b.mat(L ? 0x1a2528 : 0x4f6165, { roughness: 0.9, metalness: 0.08 });
  const frame = b.mat(L ? 0x172124 : 0x2b3538, { roughness: 0.6, metalness: 0.4 });
  const copper = b.mat(L ? 0x4a4238 : C.copper, { roughness: 0.4, metalness: 0.7 });
  const domeMat = b.mat(L ? 0x263338 : 0x93aeb4, { roughness: 0.42, metalness: 0.45 });

  const sky = new THREE.Group();
  sky.position.set(CITY_SHIFT.atomgrad.x, 0, CITY_SHIFT.atomgrad.z);
  b.group.add(sky);

  // ── главная круглая башня
  const tw = new THREE.Group();
  tw.position.set(-0.06, 0, -0.1);
  sky.add(tw);
  b.cyl(0.115, 0.12, 0.045, 14, plinth, 0, 0.0225, 0, { parent: tw, recv: true });
  b.cyl(0.1, 0.108, 0.5, 14, wallWhite, 0, 0.25, 0, { parent: tw, recv: true });
  b.torus(0.103, 0.012, trimMat, 0, 0.5, 0, { parent: tw, rx: HALF_PI, rs: 6, ts: 22, cast: false });
  b.cyl(0.066, 0.074, 0.3, 12, wallWhite, 0, 0.65, 0, { parent: tw, recv: true });
  b.torus(0.08, 0.009, trimMat, 0, 0.8, 0, { parent: tw, rx: HALF_PI, rs: 5, ts: 18, cast: false });
  b.cyl(0.075, 0.072, 0.03, 12, roofFlat, 0, 0.815, 0, { parent: tw, cast: false });
  b.cyl(0.008, 0.01, 0.2, 6, roofFlat, 0, 0.93, 0, { parent: tw, cast: false });
  b.sphere(0.02, b.lampMat, 0, 1.04, 0, { parent: tw, ws: 8, hs: 6, cast: false });
  const twGlow = b.sprite(acc, { size: 0.22, opacity: L ? 0.08 : 0.32, parent: tw });
  twGlow.position.set(0, 1.04, 0);
  b.addGlow(twGlow, { base: L ? 0.08 : 0.32, speed: 2.1, phase: 1.2, floor: 0.32, energy: false, scale: 0.2 });

  // окна на цилиндре башни
  const rows = [
    { y: 0.24, angles: [0.25, 0.8, 1.35], r: 0.109, w: 0.05, h: 0.078 },
    { y: 0.38, angles: [0.5, 1.1], r: 0.107, w: 0.05, h: 0.078 },
    { y: 0.62, angles: [0.5, 1.1], r: 0.074, w: 0.03, h: 0.085 },
  ];
  let wi = 0;
  for (const row of rows) {
    for (const a of row.angles) {
      b.box(1, 1, 1, winMats[wi % 2], Math.cos(a) * row.r, row.y, Math.sin(a) * row.r, {
        parent: tw,
        sx: row.w,
        sy: row.h,
        sz: 0.012,
        ry: HALF_PI - a,
        cast: false,
      });
      wi += 1;
    }
  }

  // парящее гало вокруг шпиля (только у открытого города)
  if (!L) {
    const ringMat = b.emiU(acc, 1.45, { color: '#1f2c27', roughness: 0.4 });
    b.addPulse(ringMat, { base: 1.45, speed: 2.0, phase: 0.6, floor: 0.5, energy: false, lvl: false });
    const tilt = new THREE.Group();
    tilt.position.set(0, 0.9, 0);
    tilt.rotation.x = 0.22;
    tilt.rotation.z = 0.14;
    tw.add(tilt);
    const ringSpin = new THREE.Group();
    tilt.add(ringSpin);
    b.torus(0.165, 0.008, ringMat, 0, 0, 0, { parent: ringSpin, rx: HALF_PI, rs: 5, ts: 22, cast: false });
    b.sphere(0.017, ringMat, 0.165, 0, 0, { parent: ringSpin, ws: 8, hs: 6, cast: false });
    b.sphere(0.017, ringMat, -0.165, 0, 0, { parent: ringSpin, ws: 8, hs: 6, cast: false });
    b.addRotor(ringSpin, 'y', 1.15);
  }

  // ── обсерватория с куполом и телескопом
  const dg = new THREE.Group();
  dg.position.set(-0.28, 0, -0.22);
  sky.add(dg);
  b.cyl(0.094, 0.1, 0.16, 14, wallPale, 0, 0.08, 0, { parent: dg, recv: true });
  b.sphere(0.096, domeMat, 0, 0.16, 0, { parent: dg, theta: HALF_PI, ws: 14, hs: 7 });
  b.torus(0.098, 0.009, trimMat, 0, 0.163, 0, { parent: dg, rx: HALF_PI, rs: 5, ts: 20, cast: false });
  b.box(0.04, 0.018, 0.12, roofFlat, 0.01, 0.25, 0.015, { parent: dg, ry: 0.5, cast: false });
  b.cyl(0.022, 0.026, 0.16, 8, roofFlat, 0.035, 0.285, 0.05, { parent: dg, rx: -0.9, ry: 0.45 });
  b.box(0.04, 0.08, 0.014, winMats[0], 0, 0.105, 0.098, { parent: dg, cast: false });

  // ── дома наукограда
  const lit = L ? 0.82 : 1;
  addHouse(b, sky, { x: 0.14, z: -0.1, w: 0.17, d: 0.16, h: 0.46, floors: 3, cols: 2, side: 1, body: wallWhite, roof: roofFlat, roofType: 'flat', roofUnit: true, trim: trimMat, trimY: 0.415, rot: 0.04, plinth, frame, winMats, lit, winOffset: 1 });
  addHouse(b, sky, { x: 0.28, z: -0.26, w: 0.15, d: 0.15, h: 0.36, floors: 2, cols: 2, side: 1, body: wallPale, roof: roofTeal, roofH: 0.14, rot: -0.06, plinth, frame, winMats, trim: trimMat, lit, winOffset: 6 });
  addHouse(b, sky, { x: 0.1, z: -0.27, w: 0.15, d: 0.14, h: 0.28, floors: 2, cols: 2, side: 1, body: wallWhite, roof: roofFlat, roofType: 'flat', trim: trimMat, trimY: 0.24, rot: 0.05, plinth, frame, winMats, lit, winOffset: 10 });
  addHouse(b, sky, { x: -0.1, z: -0.3, w: 0.14, d: 0.12, h: 0.26, floors: 2, cols: 2, side: 0, body: wallBlue, roof: roofTeal, roofH: 0.12, rot: -0.04, plinth, frame, winMats, lit, winOffset: 14 });
  addHouse(b, sky, { x: 0.12, z: 0.05, w: 0.12, d: 0.13, h: 0.3, floors: 2, cols: 2, side: 1, body: wallPale, roof: roofFlat, roofType: 'flat', trim: trimMat, trimY: 0.26, rot: 0.03, plinth, frame, winMats, lit, winOffset: 17 });

  addSubstation(b, -0.08, 0.08);
  addGate(b, { x: 0.28, z: -0.06, ry: 0.845, width: 0.3 });
  addLamp(b, 0.26, 0.12);
  addLamp(b, -0.04, 0.22);
  addTree(b, b.group, -0.14, -0.1, 0.9);
  addTree(b, b.group, 0.4, 0.03, 0.85);
}

/* ═════════════════════════════ ЭКСПОРТ ═════════════════════════════ */

const BUILDERS = {
  mini: buildMini,
  battery: buildBattery,
  transformer: buildTransformer,
  steam: buildSteam,
  hydro: buildHydro,
  nuclear: buildNuclear,
  plasma: buildPlasma,
};

const CITY_BUILDERS = {
  novgorod: buildNovgorod,
  svetlogorsk: buildSvetlogorsk,
  mednogorsk: buildMednogorsk,
  atomgrad: buildAtomgrad,
};

/**
 * Процедурная модель здания.
 * origin — центр клетки на y=0; footprint ≤ 0.86×0.86, высота 0.6–1.6 (plasma выше с лучом).
 * ghost: полупрозрачная голограмма, group.userData.ghostMaterials = [материал(ы)] для перекраски.
 * blueprint: полупрозрачный «чертёж» (циан + янтарные рёбра), без теней.
 */
export function createBuildingMesh(type, { ghost = false, blueprint = false, accent = '#FFC43D' } = {}) {
  const key = BUILDERS[type] ? type : 'mini';
  const variant = ghost ? 'ghost' : blueprint ? 'blueprint' : 'normal';
  const b = createBuilder(hashString(`b:${key}`) + (variant === 'normal' ? 17 : variant === 'blueprint' ? 43 : 91));
  b.accent = accent || '#FFC43D';
  BUILDERS[key](b);

  const group = b.group;
  const info = MODEL_INFO[key];
  group.userData = {
    kind: 'buildingModel',
    type: key,
    labelY: info.labelY,
    tick: () => {},
  };

  if (ghost) {
    applyGhost(group, b.accent);
  } else if (blueprint) {
    applyBlueprint(group);
  } else {
    group.userData.tick = createBuildingTick(b.anim);
  }
  return group;
}

/**
 * Модель города-выхода: подстанция у центра клетки, ворота с гербом/замком,
 * фонари и мини-скайлайн (4–6 домиков + городская доминанта), смещённый к краю карты.
 */
export function createCityMesh(cityId, { locked = false, accent } = {}) {
  const def = CITY_BY_ID[cityId] || CITIES[0];
  const id = def.id || cityId;
  const acc = accent || def.accent || '#FFC43D';
  const isLocked = !!locked;
  const b = createBuilder(hashString(`c:${id}`) + (isLocked ? 131 : 211));
  b.accent = acc;
  b.locked = isLocked;
  (CITY_BUILDERS[id] || buildNovgorod)(b);

  const group = b.group;
  const labelY = (CITY_MODEL_INFO[id] && CITY_MODEL_INFO[id].labelY) || 1.12;
  group.userData = {
    kind: 'cityModel',
    cityId: id,
    locked: isLocked,
    labelY,
    tick: createCityTick(b.anim, isLocked),
  };
  return group;
}
