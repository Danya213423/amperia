import * as THREE from 'three';

/**
 * Единая палитра 3D-сцены. Тёмный сине-зелёный индустриальный остров,
 * тёплый янтарный свет, медь, сталь, бирюзовая вода.
 */
export const SCENE_COLORS = {
  clear: 0x070c0e,
  fog: 0x0a1215,
  table: 0x0c1417,
  ground: 0x24393b,
  groundAlt: 0x2b4244,
  groundDark: 0x1a2a2c,
  pad: 0x30494b,
  padLine: 0x456266,
  soil: 0x1a2325,
  soilBottom: 0x0d1517,
  water: 0x1c8ea3,
  waterDeep: 0x0c4a5b,
  waterFoam: 0xa9f4ff,
  steel: 0x738489,
  steelLight: 0xa9b6b9,
  steelDark: 0x334044,
  iron: 0x222c30,
  copper: 0xc9783e,
  copperDark: 0x7d4826,
  brass: 0xd9a441,
  concrete: 0x8b9594,
  concreteDark: 0x475356,
  asphalt: 0x1f292c,
  amber: 0xffc43d,
  amberHot: 0xffa51f,
  amberSoft: 0xffe3a1,
  orange: 0xff7a45,
  red: 0xff5d4f,
  cyan: 0x57d3e0,
  green: 0x63d68b,
  white: 0xf4f0e6,
  cream: 0xe8dfc8,
  mini: 0xd58a2f,
  steam: 0xb85f3d,
  hydro: 0x2b93ad,
  nuclear: 0x5cae7d,
  plasma: 0xffcf5c,
  battery: 0x2f8fa6,
  transformer: 0xa17a3f,
};

/** HEX-строка или число → THREE.Color. */
export function toColor(value) {
  return value instanceof THREE.Color ? value : new THREE.Color(value);
}

/**
 * Текстурa свечения (radial gradient). Кэшируется; помечается userData.shared,
 * чтобы disposeObject не уничтожал общую текстуру при удалении одного объекта.
 */
const glowCache = new Map();
export function createGlowTexture(color = '#FFC43D', size = 128) {
  const key = `${color}|${size}`;
  if (glowCache.has(key)) return glowCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.22, hexToRgba(color, 0.9));
  g.addColorStop(0.55, hexToRgba(color, 0.35));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  glowCache.set(key, tex);
  return tex;
}

/** HEX → rgba() строка. Принимает '#rrggbb' или число. */
export function hexToRgba(color, alpha = 1) {
  const c = new THREE.Color(color);
  const r = Math.round(c.r * 255);
  const g = Math.round(c.g * 255);
  const b = Math.round(c.b * 255);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Создать CanvasTexture из функции рисования (ctx, width, height). */
export function createCanvasTexture(width, height, draw, { srgb = true } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Быстрый MeshStandardMaterial. */
export function std(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0.22,
    ...opts,
  });
}

/** Быстрый emissive-материал для огней/плазмы. */
export function emissive(color, intensity = 2, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.35,
    metalness: 0.1,
    ...opts,
  });
}

/** Включить тени для всех Mesh внутри объекта. */
export function applyShadows(object, cast = true, receive = false) {
  object.traverse((child) => {
    if (child.isMesh || child.isSprite) {
      if (child.isMesh) {
        child.castShadow = cast;
        child.receiveShadow = receive;
      }
    }
  });
  return object;
}

/**
 * Освободить геометрию/материалы/текстуры объекта и удалить его из родителя.
 * Общие текстуры (userData.shared) не трогаем.
 */
export function disposeObject(root, { textures = true } = {}) {
  if (!root) return;
  root.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
    for (const mat of mats) {
      for (const key of Object.keys(mat)) {
        const val = mat[key];
        if (val && val.isTexture && !val.userData?.shared && textures) val.dispose();
      }
      mat.dispose();
    }
  });
  if (root.parent) root.parent.remove(root);
}

/** Простая детерминированная «случайность» для декораций. */
export function seededRandom(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
