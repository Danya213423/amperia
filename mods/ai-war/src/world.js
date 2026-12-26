/**
 * 3D-мир ИИ-войны: серверы, ПВО, дроны, ракеты, трассеры и взрывы.
 * Живёт в sm.world, синхронизируется со снапшотом aiWar (5 Гц) и анимируется в _frame.
 */
import * as THREE from 'three';
import { tileToWorld } from '@/three/layout.js';
import { AI_STAGES, AA_LEVELS, DRONE_LEVELS } from '@shared/aiWar.js';
import {
  createAiServerModel,
  createAaTurretModel,
  createDroneModel,
  createMissileModel,
  createTracerMesh,
  createExplosionMesh,
  disposeObject,
} from './models.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

function stageColor(stage) {
  return AI_STAGES[Math.max(0, Math.min(AI_STAGES.length - 1, (stage || 1) - 1))].color;
}

export class AiWarWorld {
  constructor({ world, quality = 'high', onResolve = null } = {}) {
    this.world = world;
    this.quality = quality === 'low' ? 'low' : 'high';
    this.onResolve = typeof onResolve === 'function' ? onResolve : null;
    this.clientResolve = false;
    this.selfId = null;
    this._selfAa = [];
    this._selfAaSpeed = 1;
    this._aaCooldowns = [];
    this._resolvedSig = new Set();
    this.group = new THREE.Group();
    this.group.name = 'ai-war';
    if (world) world.add(this.group);

    this.serversGroup = new THREE.Group();
    this.aaGroup = new THREE.Group();
    this.unitsGroup = new THREE.Group();
    this.fxGroup = new THREE.Group();
    this.group.add(this.serversGroup, this.aaGroup, this.unitsGroup, this.fxGroup);

    this.servers = new Map();
    this.aa = new Map();
    this.drones = new Map();
    this.missiles = new Map();
    this.tracers = [];
    this.explosions = [];
    this.seenEvents = new Set();
    this._eventSig = '';
    this._disposed = false;
  }

  setQuality(q) {
    this.quality = q === 'low' ? 'low' : 'high';
  }

  _clearMap(map, parent) {
    for (const entry of map.values()) {
      parent.remove(entry.mesh);
      disposeObject(entry.mesh);
    }
    map.clear();
  }

  clear() {
    this._clearMap(this.servers, this.serversGroup);
    this._clearMap(this.aa, this.aaGroup);
    this._clearMap(this.drones, this.unitsGroup);
    this._clearMap(this.missiles, this.unitsGroup);
    for (const t of this.tracers) {
      this.fxGroup.remove(t.mesh);
      disposeObject(t.mesh);
    }
    this.tracers = [];
    for (const e of this.explosions) {
      this.fxGroup.remove(e.mesh);
      disposeObject(e.mesh);
    }
    this.explosions = [];
    this.seenEvents.clear();
    this._eventSig = '';
    this._selfAa = [];
    this._aaCooldowns = [];
    this._resolvedSig.clear();
  }

  _finishLocal(droneOrMissile, kind, outcome, x, y) {
    const key = `${kind}:${droneOrMissile.ownerId}:${droneOrMissile.id}`;
    if (this._resolvedSig.has(key)) return;
    this._resolvedSig.add(key);
    try {
      if (this.onResolve) {
        this.onResolve({
          type: 'resolve_attack',
          ownerId: droneOrMissile.ownerId,
          unitKind: kind,
          unitId: droneOrMissile.id,
          outcome,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
        });
      }
    } catch {
      /* ignore */
    }
  }

  sync(aiWar) {
    if (this._disposed) return;
    if (!aiWar) {
      this.clear();
      return;
    }
    const players = [];
    if (aiWar.self) players.push(aiWar.self);
    for (const r of Object.values(aiWar.rivals || {})) if (r) players.push(r);

    this.clientResolve = Boolean(aiWar.clientResolve);
    this.selfId = aiWar.self ? aiWar.self.id : null;
    this._selfAa = aiWar.self && Array.isArray(aiWar.self.aa) ? aiWar.self.aa : [];
    this._selfAaSpeed = aiWar.self ? Number(aiWar.self.aaSpeed) || 1 : 1;
    while (this._aaCooldowns.length < this._selfAa.length) this._aaCooldowns.push(0);
    if (this._aaCooldowns.length > this._selfAa.length) this._aaCooldowns.length = this._selfAa.length;

    const wantServers = new Set();
    const wantAa = new Set();
    const wantDrones = new Set();
    const wantMissiles = new Set();

    for (const p of players) {
      const ownerColor = p.color || '#8be9fd';
      for (const s of p.servers || []) {
        const key = `${p.id}:${s.id}`;
        wantServers.add(key);
        const stage = s.status === 'ready' ? s.stage : s.targetStage || s.stage || 1;
        let entry = this.servers.get(key);
        if (!entry || entry.stage !== stage) {
          if (entry) {
            this.serversGroup.remove(entry.mesh);
            disposeObject(entry.mesh);
          }
          const mesh = createAiServerModel(stage, stageColor(stage));
          mesh.position.copy(tileToWorld(s.x, s.y, 0, tmpA));
          this.serversGroup.add(mesh);
          entry = { mesh, stage, building: s.status !== 'ready', phase: Math.random() * Math.PI * 2 };
          this.servers.set(key, entry);
        }
        entry.building = s.status !== 'ready';
        entry.mesh.position.copy(tileToWorld(s.x, s.y, 0, tmpA));
      }

      for (const a of p.aa || []) {
        const key = `${p.id}:${a.id}`;
        wantAa.add(key);
        const level = a.level || 1;
        let entry = this.aa.get(key);
        if (!entry || entry.level !== level) {
          if (entry) {
            this.aaGroup.remove(entry.mesh);
            disposeObject(entry.mesh);
          }
          const mesh = createAaTurretModel(level);
          mesh.position.copy(tileToWorld(a.x, a.y, 0, tmpA));
          this.aaGroup.add(mesh);
          entry = { mesh, level, phase: Math.random() * Math.PI * 2 };
          this.aa.set(key, entry);
        }
        entry.mesh.position.copy(tileToWorld(a.x, a.y, 0, tmpA));
      }

      for (const d of p.drones || []) {
        const key = `${p.id}:${d.id}`;
        wantDrones.add(key);
        const level = d.level || 1;
        let entry = this.drones.get(key);
        if (!entry || entry.level !== level) {
          if (entry) {
            this.unitsGroup.remove(entry.mesh);
            disposeObject(entry.mesh);
          }
          const mesh = createDroneModel(level, ownerColor);
          const pos = tileToWorld(d.x, d.y, 1.9, tmpA);
          mesh.position.copy(pos);
          this.unitsGroup.add(mesh);
          entry = { mesh, level, target: pos.clone(), phase: Math.random() * Math.PI * 2, meta: d, local: null, resolved: false };
          this.drones.set(key, entry);
        }
        entry.meta = d;
        const incoming = this.clientResolve && this.selfId && d.targetId === this.selfId;
        if (incoming && !entry.local && !entry.resolved) {
          entry.local = {
            x: Number.isFinite(Number(d.fromX)) ? Number(d.fromX) : Number(d.x) || 0,
            y: Number.isFinite(Number(d.fromY)) ? Number(d.fromY) : Number(d.y) || 0,
            hp: Number.isFinite(Number(d.hp)) ? Number(d.hp) : 100,
            maxHp: Number.isFinite(Number(d.maxHp)) ? Number(d.maxHp) : 100,
            speed: Number(d.speed) || 1.6,
            damage: Number(d.damage) || 0.04,
            level: Number(d.level) || 1,
            attackT: 0,
          };
          entry.target.copy(tileToWorld(entry.local.x, entry.local.y, 1.9, tmpB));
        } else if (!incoming) {
          entry.local = null;
          entry.target.copy(tileToWorld(d.x, d.y, 1.9, tmpB));
        }
      }

      for (const m of p.missiles || []) {
        const key = `${p.id}:${m.id}`;
        wantMissiles.add(key);
        const kind = m.kind || 'ballistic';
        let entry = this.missiles.get(key);
        if (!entry || entry.kind !== kind) {
          if (entry) {
            this.unitsGroup.remove(entry.mesh);
            disposeObject(entry.mesh);
          }
          const mesh = createMissileModel(kind);
          const pos = tileToWorld(m.x, m.y, 2.3, tmpA);
          mesh.position.copy(pos);
          this.unitsGroup.add(mesh);
          entry = { mesh, kind, target: pos.clone(), to: pos.clone(), phase: Math.random() * Math.PI * 2, meta: m, local: null, resolved: false };
          this.missiles.set(key, entry);
        }
        entry.meta = m;
        entry.to.copy(tileToWorld(m.toX, m.toY, 0.4, tmpB));
        const incoming = this.clientResolve && this.selfId && m.targetId === this.selfId;
        if (incoming && !entry.local && !entry.resolved) {
          entry.local = {
            x: Number.isFinite(Number(m.fromX)) ? Number(m.fromX) : Number(m.x) || 0,
            y: Number.isFinite(Number(m.fromY)) ? Number(m.fromY) : Number(m.y) || 0,
            toX: Number(m.toX) || 0,
            toY: Number(m.toY) || 0,
            hp: Number.isFinite(Number(m.hp)) ? Number(m.hp) : 40,
            maxHp: Number.isFinite(Number(m.maxHp)) ? Number(m.maxHp) : 40,
            speed: Number(m.speed) || 2,
          };
          entry.target.copy(tileToWorld(entry.local.x, entry.local.y, 2.3, tmpB));
        } else if (!incoming) {
          entry.local = null;
          entry.target.copy(tileToWorld(m.x, m.y, 2.3, tmpB));
        }
      }
    }

    for (const [key, entry] of this.servers) {
      if (wantServers.has(key)) continue;
      this.serversGroup.remove(entry.mesh);
      disposeObject(entry.mesh);
      this.servers.delete(key);
    }
    for (const [key, entry] of this.aa) {
      if (wantAa.has(key)) continue;
      this.aaGroup.remove(entry.mesh);
      disposeObject(entry.mesh);
      this.aa.delete(key);
    }
    for (const [key, entry] of this.drones) {
      if (wantDrones.has(key)) continue;
      this.unitsGroup.remove(entry.mesh);
      disposeObject(entry.mesh);
      this.drones.delete(key);
    }
    for (const [key, entry] of this.missiles) {
      if (wantMissiles.has(key)) continue;
      this.unitsGroup.remove(entry.mesh);
      disposeObject(entry.mesh);
      this.missiles.delete(key);
    }

    // События: трассеры ПВО и взрывы.
    const events = aiWar.events || [];
    const sig = events.map((e) => e.id).join(',');
    if (sig !== this._eventSig) {
      this._eventSig = sig;
      for (const ev of events) {
        if (!ev || this.seenEvents.has(ev.id)) continue;
        this.seenEvents.add(ev.id);
        if (ev.kind === 'aa') this._spawnTracer(ev);
        else if (ev.kind === 'boom') this._spawnExplosion(ev.x, ev.y, ev.color || '#ff9f43', 1.0);
        else if (ev.kind === 'hit') this._spawnExplosion(ev.x, ev.y, ev.color || '#ff7a59', 0.45);
        else if (ev.kind === 'launch') this._spawnExplosion(ev.x, ev.y, ev.color || '#8be9fd', 0.35);
      }
      if (this.seenEvents.size > 160) {
        const keep = new Set(events.map((e) => e.id));
        for (const id of this.seenEvents) if (!keep.has(id)) this.seenEvents.delete(id);
      }
    }
  }

  _spawnTracer(ev) {
    const mesh = createTracerMesh(ev.color || '#ffe066');
    const a = tileToWorld(ev.x, ev.y, 1.25, tmpA).clone();
    const b = tileToWorld(ev.x2, ev.y2, 1.25, tmpB).clone();
    const dir = b.clone().sub(a);
    const len = Math.max(0.05, dir.length());
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    mesh.scale.set(1, len, 1);
    this.fxGroup.add(mesh);
    this.tracers.push({ mesh, life: 0.16, maxLife: 0.16 });
  }

  _spawnExplosion(tx, ty, color, size = 1) {
    const mesh = createExplosionMesh(color);
    mesh.position.copy(tileToWorld(tx, ty, 1.0, tmpA));
    mesh.scale.setScalar(0.25 * size);
    this.fxGroup.add(mesh);
    this.explosions.push({ mesh, life: 0.55, maxLife: 0.55, size });
  }

  /**
   * AI-WAR-NET: локальный расчёт полёта вражеских дронов/ракет к нашей базе,
   * стрельбы нашей ПВО и попаданий. На сервер уходит только итог (см. _finishLocal).
   */
  _updateLocalBattle(step) {
    const targets = [];
    for (const entry of this.drones.values()) {
      if (entry.local && !entry.resolved) targets.push({ kind: 'drone', entry, u: entry.local });
    }
    for (const entry of this.missiles.values()) {
      if (entry.local && !entry.resolved) targets.push({ kind: 'missile', entry, u: entry.local });
    }

    // 1. Полёт к нашей базе и попадание.
    for (const tgt of targets) {
      const { u, entry, kind } = tgt;
      if (kind === 'drone') {
        const meta = entry.meta || {};
        const tx = Number.isFinite(Number(meta.toX)) ? Number(meta.toX) : u.x;
        const ty = Number.isFinite(Number(meta.toY)) ? Number(meta.toY) : u.y;
        const dx = tx - u.x;
        const dy = ty - u.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.85) {
          const sp = u.speed * step;
          u.x += (dx / dist) * Math.min(sp, dist);
          u.y += (dy / dist) * Math.min(sp, dist);
        } else {
          u.attackT += step;
          if (u.attackT >= 1.4) {
            entry.resolved = true;
            entry.target.copy(tileToWorld(u.x, u.y, 1.9, tmpB));
            this._spawnExplosion(u.x, u.y, '#ff7a59', 0.55);
            this._finishLocal({ ownerId: meta.ownerId || meta._ownerId, id: meta.id }, 'drone', 'hit', u.x, u.y);
          }
        }
        entry.target.copy(tileToWorld(u.x, u.y, 1.9, tmpB));
      } else {
        const dx = u.toX - u.x;
        const dy = u.toY - u.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.55) {
          const sp = u.speed * step;
          u.x += (dx / dist) * Math.min(sp, dist);
          u.y += (dy / dist) * Math.min(sp, dist);
        } else {
          entry.resolved = true;
          entry.target.copy(tileToWorld(u.toX, u.toY, 0.4, tmpB));
          entry.to.copy(tileToWorld(u.toX, u.toY, 0.4, tmpB));
          const meta = entry.meta || {};
          this._spawnExplosion(u.toX, u.toY, meta.kind === 'oreshnik' ? '#ff4d4d' : '#ff9f43', 1.0);
          this._finishLocal({ ownerId: meta.ownerId || meta._ownerId, id: meta.id }, 'missile', 'hit', u.toX, u.toY);
        }
        entry.target.copy(tileToWorld(u.x, u.y, 2.3, tmpB));
      }
    }

    // 2. Наша ПВО стреляет по подлетающим юнитам.
    const speedKey = Math.max(1, Math.min(3, Math.round(this._selfAaSpeed || 1)));
    const speedMult = speedKey === 3 ? 2.2 : speedKey === 2 ? 1.5 : 1;
    for (let i = 0; i < this._selfAa.length; i += 1) {
      const turret = this._selfAa[i];
      if (!turret) continue;
      this._aaCooldowns[i] = Math.max(0, (this._aaCooldowns[i] || 0) - step);
      if (this._aaCooldowns[i] > 0) continue;
      const def = AA_LEVELS[Math.max(0, Math.min(AA_LEVELS.length - 1, (Number(turret.level) || 1) - 1))];
      let best = null;
      let bestD = Infinity;
      for (const tgt of targets) {
        if (tgt.entry.resolved || tgt.u.hp <= 0) continue;
        const d = Math.hypot(tgt.u.x - turret.x, tgt.u.y - turret.y);
        if (d <= def.range && d < bestD) {
          bestD = d;
          best = tgt;
        }
      }
      if (!best) continue;
      best.u.hp -= def.damage;
      this._aaCooldowns[i] = def.cooldown / speedMult;
      this._spawnTracer({ x: turret.x, y: turret.y, x2: best.u.x, y2: best.u.y, color: '#ffe066' });
      if (best.u.hp <= 0) {
        best.entry.resolved = true;
        this._spawnExplosion(best.u.x, best.u.y, '#ffe066', 0.8);
        const meta = best.entry.meta || {};
        this._finishLocal({ ownerId: meta.ownerId || meta._ownerId, id: meta.id }, best.kind, 'intercepted', best.u.x, best.u.y);
      }
    }
  }

  update(dt, time) {
    if (this._disposed) return;
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    const t = Number(time) || 0;
    if (this.clientResolve) this._updateLocalBattle(step);

    for (const entry of this.servers.values()) {
      const mesh = entry.mesh;
      const ud = mesh.userData;
      const core = ud.core;
      if (core) {
        core.position.y = 0.2 + Math.sin(t * 1.8 + entry.phase) * 0.025;
        core.rotation.y += step * (0.15 + (ud.stage || 1) * 0.08);
      }
      if (ud.spin) {
        for (let i = 0; i < ud.spin.length; i += 1) {
          ud.spin[i].rotation.z += step * (0.7 + i * 0.35) * (i % 2 ? -1 : 1);
        }
      }
      if (ud.pulse) {
        const k = 1 + Math.sin(t * 3.2 + entry.phase) * 0.12;
        for (const p of ud.pulse) p.scale.setScalar(k);
      }
      if (ud.aura) {
        const k = 1 + Math.sin(t * 2.2 + entry.phase) * 0.06;
        ud.aura.scale.set(k, k, 1);
      }
      if (entry.building) {
        const k = 0.86 + Math.sin(t * 6 + entry.phase) * 0.04;
        mesh.scale.set(k, 0.9 + Math.sin(t * 6 + entry.phase) * 0.05, k);
      } else if (mesh.scale.x !== 1) {
        mesh.scale.setScalar(1);
      }
    }

    for (const entry of this.aa.values()) {
      const ud = entry.mesh.userData;
      if (ud.head) ud.head.rotation.y = Math.sin(t * 0.7 + entry.phase) * 1.4;
      if (ud.dish) ud.dish.rotation.y += step * 1.6;
    }

    for (const entry of this.drones.values()) {
      const mesh = entry.mesh;
      mesh.position.lerp(entry.target, Math.min(1, step * 8));
      mesh.position.y += Math.sin(t * 4 + entry.phase) * 0.002;
      mesh.rotation.y += step * 0.8;
      const ud = mesh.userData;
      if (ud.rotors) {
        for (const r of ud.rotors) r.rotation.y += step * 28;
      }
      if (ud.body) ud.body.rotation.z = Math.sin(t * 2.4 + entry.phase) * 0.08;
    }

    for (const entry of this.missiles.values()) {
      const mesh = entry.mesh;
      mesh.position.lerp(entry.target, Math.min(1, step * 10));
      const dir = tmpDir.copy(entry.target).sub(mesh.position);
      if (dir.lengthSq() > 0.0001) {
        mesh.lookAt(entry.target);
      } else {
        mesh.lookAt(entry.to);
      }
      const ud = mesh.userData;
      if (ud.flame) {
        const k = 0.8 + Math.sin(t * 30 + entry.phase) * 0.25;
        ud.flame.scale.set(k, 1, k);
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i -= 1) {
      const tr = this.tracers[i];
      tr.life -= step;
      if (tr.life <= 0) {
        this.fxGroup.remove(tr.mesh);
        disposeObject(tr.mesh);
        this.tracers.splice(i, 1);
        continue;
      }
      tr.mesh.material.opacity = Math.max(0, tr.life / tr.maxLife);
    }

    for (let i = this.explosions.length - 1; i >= 0; i -= 1) {
      const ex = this.explosions[i];
      ex.life -= step;
      if (ex.life <= 0) {
        this.fxGroup.remove(ex.mesh);
        disposeObject(ex.mesh);
        this.explosions.splice(i, 1);
        continue;
      }
      const p = 1 - ex.life / ex.maxLife;
      const scale = (0.25 + p * 1.4) * ex.size;
      ex.mesh.scale.setScalar(scale);
      const fade = Math.max(0, 1 - p);
      for (const m of ex.mesh.userData.materials || []) m.opacity = fade * 0.9;
      if (ex.mesh.userData.ring) ex.mesh.userData.ring.rotation.z += step * 4;
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear?.();
  }
}

export default AiWarWorld;
