/**
 * GREEN ARCHIPELAGO — атмосфера по эпохам: океан вокруг островов, градиентное
 * небо, туман на горизонте и энергокольца в Эпохе ИИ (4).
 * Всё на простых MeshBasicMaterial + canvas-текстурах, без тяжёлых шейдеров.
 */
import * as THREE from 'three';

const ERA_ATMO = [
  {
    sky: ['#0e3a4a', '#155a66', '#0d2a30', '#08161a'],
    glow: 'rgba(255,196,61,0.28)',
    fog: 0x0f2f35,
    fogDensity: 0.0042,
    exposure: 1.12,
    ocean: 0x0a3b4d,
    horizonName: 'Острова заката',
  },
  {
    sky: ['#3a2a18', '#5a3d1f', '#22180f', '#120c08'],
    glow: 'rgba(255,159,67,0.34)',
    fog: 0x2c1d10,
    fogDensity: 0.0048,
    exposure: 1.06,
    ocean: 0x2b2418,
  },
  {
    sky: ['#0c3144', '#125a73', '#0a2634', '#06151e'],
    glow: 'rgba(76,201,240,0.34)',
    fog: 0x0c2a38,
    fogDensity: 0.0044,
    exposure: 1.12,
    ocean: 0x0b3f56,
  },
  {
    sky: ['#0f2a22', '#1c4a35', '#0b1d17', '#050f0b'],
    glow: 'rgba(99,214,139,0.32)',
    fog: 0x0e241c,
    fogDensity: 0.0046,
    exposure: 1.1,
    ocean: 0x0c3327,
  },
  {
    sky: ['#0b1322', '#1c2e4a', '#0a1220', '#040812'],
    glow: 'rgba(255,196,61,0.36)',
    fog: 0x0b1626,
    fogDensity: 0.0042,
    exposure: 1.18,
    ocean: 0x0b1c33,
  },
];

function makeSkyTexture(pal, glow, index) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, pal[0]);
  g.addColorStop(0.36, pal[1]);
  g.addColorStop(0.68, pal[2]);
  g.addColorStop(1, pal[3]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 512);
  // Мягкое свечение у горизонта.
  const rg = ctx.createRadialGradient(32, 400, 4, 32, 400, 240);
  rg.addColorStop(0, glow);
  rg.addColorStop(0.55, glow.replace(/0\.\d+\)/, '0.08)'));
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 64, 512);
  // Звёзды/искры в верхней части (для поздних эпох ярче).
  if (index >= 2) {
    let s = 1337 + index * 97;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const stars = index === 4 ? 90 : 55;
    for (let i = 0; i < stars; i += 1) {
      ctx.fillStyle = `rgba(220,240,255,${0.12 + rnd() * 0.35})`;
      ctx.fillRect(rnd() * 64, rnd() * 300, 1.2, 1.2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = `ga-sky-${index}`;
  return tex;
}

function makeSparkleTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 46; i += 1) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const rx = 4 + Math.random() * 26;
    const ry = 1 + Math.random() * 3;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, 'rgba(220,250,255,0.55)');
    g.addColorStop(1, 'rgba(220,250,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.name = 'ga-ocean-sparkle';
  return tex;
}

/**
 * @param {THREE.Scene} scene
 * @param {object} terrain
 * @param {'high'|'low'} quality
 */
export function createEraEnvironment(scene, terrain, quality = 'high') {
  const group = new THREE.Group();
  group.name = 'ga-era-env';
  const disposables = [];
  const skies = ERA_ATMO.map((p, i) => {
    const t = makeSkyTexture(p.sky, p.glow, i);
    disposables.push(t);
    return t;
  });

  // Небо/горизонт: большая сфера с градиентной текстурой (дешёвый basic-материал).
  const skyGeo = new THREE.SphereGeometry(190, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skies[0],
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.name = 'ga-sky-dome';
  sky.renderOrder = -10;
  sky.raycast = () => {};
  group.add(sky);
  disposables.push(skyGeo, skyMat);

  // Океан вокруг острова (плоскость ниже стола, чтобы не спорить с террайном).
  const oceanGeo = new THREE.PlaneGeometry(420, 420, 1, 1);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.MeshBasicMaterial({
    color: ERA_ATMO[0].ocean,
    transparent: true,
    opacity: 0.96,
    fog: true,
    depthWrite: true,
  });
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.name = 'ga-ocean';
  ocean.position.set(0, -3.25, 0);
  ocean.raycast = () => {};
  group.add(ocean);
  disposables.push(oceanGeo, oceanMat);

  // Лёгкие блики на воде: текстура с вытянутыми пятнами, медленно вращается.
  const sparkleTex = makeSparkleTexture();
  const sparkleGeo = new THREE.PlaneGeometry(420, 420, 1, 1);
  sparkleGeo.rotateX(-Math.PI / 2);
  const sparkleMat = new THREE.MeshBasicMaterial({
    map: sparkleTex,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
  const sparkle = new THREE.Mesh(sparkleGeo, sparkleMat);
  sparkle.name = 'ga-ocean-sparkle';
  sparkle.position.set(0, -3.18, 0);
  sparkle.raycast = () => {};
  group.add(sparkle);
  disposables.push(sparkleTex, sparkleGeo, sparkleMat);

  // Футуристичные энергокольца на горизонте (Эпоха ИИ).
  const rings = new THREE.Group();
  rings.name = 'ga-energy-rings';
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffc43d,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });
  const ringMat2 = new THREE.MeshBasicMaterial({
    color: 0x63d8ff,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });
  disposables.push(ringMat, ringMat2);
  const ringDefs = [
    { r: 22, tube: 0.28, x: -46, y: 15, z: -72, mat: ringMat, speed: 0.12 },
    { r: 13, tube: 0.18, x: 48, y: 17, z: -78, mat: ringMat2, speed: -0.18 },
    { r: 8, tube: 0.14, x: 5, y: 21, z: -86, mat: ringMat, speed: 0.25 },
  ];
  const ringMeshes = [];
  for (const def of ringDefs) {
    const geo = new THREE.TorusGeometry(def.r, def.tube, 6, 44);
    const mesh = new THREE.Mesh(geo, def.mat);
    mesh.position.set(def.x, def.y, def.z);
    mesh.rotation.x = Math.PI * 0.42;
    mesh.raycast = () => {};
    rings.add(mesh);
    ringMeshes.push({ mesh, def });
    disposables.push(geo);
  }
  group.add(rings);

  if (scene) scene.add(group);

  const currentColor = new THREE.Color(ERA_ATMO[0].ocean);
  const targetColor = new THREE.Color(ERA_ATMO[0].ocean);
  const currentFog = new THREE.Color(ERA_ATMO[0].fog);
  const targetFog = new THREE.Color(ERA_ATMO[0].fog);
  let currentDensity = ERA_ATMO[0].fogDensity;
  let targetDensity = ERA_ATMO[0].fogDensity;
  let currentExposure = ERA_ATMO[0].exposure;
  let targetExposure = ERA_ATMO[0].exposure;
  let eraIndex = -1;
  let ringOpacity = 0;
  let targetRingOpacity = 0;

  function setEra(raw) {
    const idx = Math.max(0, Math.min(ERA_ATMO.length - 1, Math.round(Number(raw) || 0)));
    if (idx === eraIndex) return;
    eraIndex = idx;
    const p = ERA_ATMO[idx];
    targetColor.setHex(p.ocean);
    targetFog.setHex(p.fog);
    targetDensity = p.fogDensity;
    targetExposure = p.exposure;
    targetRingOpacity = idx >= 4 ? 0.9 : 0;
    skyMat.map = skies[idx];
    skyMat.needsUpdate = true;
  }

  function update(t, dt, era, renderer) {
    setEra(era);
    const k = Math.min(1, Math.max(0, dt) * 2.2);
    currentColor.lerp(targetColor, k);
    currentFog.lerp(targetFog, k);
    oceanMat.color.copy(currentColor);
    currentDensity += (targetDensity - currentDensity) * k;
    currentExposure += (targetExposure - currentExposure) * k;
    ringOpacity += (targetRingOpacity - ringOpacity) * k;
    ringMat.opacity = ringOpacity * 0.85;
    ringMat2.opacity = ringOpacity * 0.7;
    rings.visible = ringOpacity > 0.01;
    for (const { mesh, def } of ringMeshes) {
      mesh.rotation.z += dt * def.speed;
      const pulse = 1 + Math.sin(t * 1.3 + def.x) * 0.03;
      mesh.scale.setScalar(pulse);
    }
    sparkle.rotation.y = t * 0.008;
    sparkleMat.opacity = 0.08 + Math.sin(t * 0.4) * 0.025;
    sparkleTex.offset.x = (t * 0.003) % 1;
    sparkleTex.offset.y = (t * 0.002) % 1;
    if (scene) {
      if (scene.fog && scene.fog.isFogExp2) {
        scene.fog.color.copy(currentFog);
        scene.fog.density = currentDensity;
      } else if (scene) {
        scene.fog = new THREE.FogExp2(currentFog.getHex(), currentDensity);
      }
    }
    if (renderer) renderer.toneMappingExposure = currentExposure;
    void quality;
  }

  function dispose() {
    if (group.parent) group.parent.remove(group);
    for (const d of disposables) {
      try {
        if (d && typeof d.dispose === 'function') d.dispose();
      } catch {
        /* ignore */
      }
    }
    group.clear?.();
  }

  return { group, setEra, update, dispose };
}

export { ERA_ATMO };
