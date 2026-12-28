import * as THREE from 'three';
import { EVENTS, loadBestTimes, saveBestTime } from './Events.js';
import { buildCar, CAR_SPECS, PAINTS } from '../vehicle/CarMesh.js';
import { CarPhysics } from '../vehicle/CarPhysics.js';
import { clamp, formatTime } from '../core/math.js';

export class RaceManager {
  constructor(scene, audio) {
    this.scene = scene;
    this.audio = audio;
    this.eventIndex = 0;
    this.state = 'free'; // 'free' | 'countdown' | 'racing' | 'finished'
    this.gateIndex = 0;
    this.countdown = 0;
    this.lastCountInt = 0;
    this.elapsed = 0;
    this.position = 1;
    this.totalRacers = 4;
    this.bests = loadBestTimes();
    this.newBest = false;

    this.gateGroup = new THREE.Group();
    this.scene.add(this.gateGroup);
    this._buildGateMesh();

    // 3 AI rivals
    this.rivals = [];
    const rivalDefs = [
      { spec: CAR_SPECS.akari, paint: PAINTS[2], skill: 0.96, name: 'KAZE' },
      { spec: CAR_SPECS.kai, paint: PAINTS[3], skill: 0.90, name: 'SORA' },
      { spec: CAR_SPECS.akari, paint: PAINTS[5], skill: 0.84, name: 'REN' },
    ];
    for (const rd of rivalDefs) {
      const mesh = buildCar(rd.spec, rd.paint, { detailed: false });
      mesh.visible = false;
      this.scene.add(mesh);
      const phys = new CarPhysics(rd.spec, 0, 0, 0);
      this.rivals.push({ ...rd, mesh, phys, gateIndex: 0, finished: false, finishTime: 0 });
    }
  }

  get event() {
    return EVENTS[this.eventIndex];
  }

  cycleEvent() {
    this.eventIndex = (this.eventIndex + 1) % EVENTS.length;
    if (this.state !== 'free') this.startRace();
    return this.event;
  }

  _buildGateMesh() {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.72,
      toneMapped: false,
    });
    const pillarGeo = new THREE.BoxGeometry(0.6, 9, 0.6);
    const barGeo = new THREE.BoxGeometry(16.8, 0.7, 0.7);
    const left = new THREE.Mesh(pillarGeo, mat);
    left.position.set(-8.1, 4.5, 0);
    const right = new THREE.Mesh(pillarGeo, mat);
    right.position.set(8.1, 4.5, 0);
    const top = new THREE.Mesh(barGeo, mat);
    top.position.set(0, 9.0, 0);

    const beamGeo = new THREE.PlaneGeometry(15.6, 8.6);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0, 4.3, 0);

    this.gateGroup.add(left, right, top, beam);
    this.gateGroup.visible = false;
    this.gateMat = mat;
    this.beamMat = beamMat;
  }

  startRace(playerPhys) {
    const ev = this.event;
    this.state = 'countdown';
    this.gateIndex = 1; // start at gate[0], drive to gate[1]
    this.countdown = 3.2;
    this.lastCountInt = 4;
    this.elapsed = 0;
    this.newBest = false;

    const g0 = ev.gates[0];
    const g1 = ev.gates[1];
    const heading = Math.atan2(g1.x - g0.x, g1.z - g0.z);

    if (playerPhys) {
      playerPhys.reset(g0.x, g0.z, heading, g0.y);
    }

    // Line up rivals slightly behind / beside
    const rx = Math.cos(heading);
    const rz = -Math.sin(heading);
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const offsets = [
      { s: -3.2, b: -5.5 },
      { s: 3.2, b: -5.5 },
      { s: -3.2, b: -11.5 },
    ];
    this.rivals.forEach((r, i) => {
      const o = offsets[i];
      r.phys.reset(
        g0.x + rx * o.s + fx * o.b,
        g0.z + rz * o.s + fz * o.b,
        heading,
        g0.y
      );
      r.gateIndex = 1;
      r.finished = false;
      r.finishTime = 0;
      r.mesh.visible = true;
      r.phys.syncMesh(r.mesh, 0.016);
    });

    this._positionGate();
    this.gateGroup.visible = true;
  }

  exitToFreeDrive() {
    this.state = 'free';
    this.gateGroup.visible = false;
    for (const r of this.rivals) r.mesh.visible = false;
  }

  _positionGate() {
    const ev = this.event;
    const idx = clamp(this.gateIndex, 0, ev.gates.length - 1);
    const g = ev.gates[idx];
    const prev = ev.gates[Math.max(0, idx - 1)];
    const heading = Math.atan2(g.x - prev.x, g.z - prev.z);
    this.gateGroup.position.set(g.x, g.y, g.z);
    this.gateGroup.rotation.y = heading;

    const isFinish = idx === ev.gates.length - 1;
    const color = isFinish ? 0xff2a85 : 0x00e5ff;
    this.gateMat.color.setHex(color);
    this.beamMat.color.setHex(color);
  }

  update(dt, time, playerPhys, city, wetness) {
    if (this.state === 'free') return;

    // Pulse gate glow.
    const pulse = 0.62 + Math.sin(time * 5.0) * 0.16;
    this.gateMat.opacity = pulse;

    if (this.state === 'countdown') {
      this.countdown -= dt;
      const ci = Math.ceil(this.countdown);
      if (ci < this.lastCountInt && ci > 0) {
        this.lastCountInt = ci;
        if (this.audio) this.audio.beep('tick');
      }
      if (this.countdown <= 0) {
        this.state = 'racing';
        if (this.audio) this.audio.beep('go');
      }
      return;
    }

    if (this.state === 'racing') {
      this.elapsed += dt;
      const ev = this.event;
      const g = ev.gates[this.gateIndex];
      const dx = playerPhys.x - g.x;
      const dz = playerPhys.z - g.z;
      if (Math.hypot(dx, dz) < 11.5 && Math.abs(playerPhys.y - g.y) < 5) {
        if (this.audio) this.audio.blip(this.gateIndex === ev.gates.length - 1 ? 880 : 660, 0.08);
        this.gateIndex++;
        if (this.gateIndex >= ev.gates.length) {
          this.state = 'finished';
          this.gateGroup.visible = false;
          this.newBest = saveBestTime(ev.id, this.elapsed);
          this.bests = loadBestTimes();
        } else {
          this._positionGate();
        }
      }
    }

    // Update AI rivals.
    const ev = this.event;
    for (const r of this.rivals) {
      if (this.state === 'racing' && !r.finished) {
        const tgt = ev.gates[Math.min(r.gateIndex, ev.gates.length - 1)];
        const ddx = tgt.x - r.phys.x;
        const ddz = tgt.z - r.phys.z;
        const dist = Math.hypot(ddx, ddz);
        const wantHeading = Math.atan2(ddx, ddz);
        let diff = wantHeading - r.phys.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        const steer = clamp(diff * 2.2, -1, 1);
        const throttle = Math.abs(diff) > 0.7 ? 0.55 : r.skill;
        const brake = Math.abs(diff) > 1.2 && r.phys.speedAbs > 18 ? 0.4 : 0;

        r.phys.step(dt, { steer, throttle, brake, handbrake: false }, city, wetness);
        if (dist < 13) {
          r.gateIndex++;
          if (r.gateIndex >= ev.gates.length) {
            r.finished = true;
            r.finishTime = this.elapsed;
          }
        }
      } else {
        r.phys.step(dt, { steer: 0, throttle: 0, brake: 0.4, handbrake: false }, city, wetness);
      }
      r.phys.syncMesh(r.mesh, dt);
    }

    // Compute live position.
    if (this.state === 'racing') {
      const playerProg = this._progress(playerPhys, this.gateIndex);
      let pos = 1;
      for (const r of this.rivals) {
        if (r.finished || this._progress(r.phys, r.gateIndex) > playerProg) pos++;
      }
      this.position = pos;
    }
  }

  _progress(phys, gateIdx) {
    const ev = this.event;
    if (gateIdx >= ev.gates.length) return ev.gates.length * 10000;
    const g = ev.gates[gateIdx];
    const d = Math.hypot(phys.x - g.x, phys.z - g.z);
    return gateIdx * 1000 - d;
  }

  getHudState() {
    const ev = this.event;
    const best = this.bests[ev.id];
    return {
      state: this.state,
      eventName: ev.name,
      tier: ev.tier,
      gate: Math.min(this.gateIndex, ev.gates.length - 1),
      totalGates: ev.gates.length - 1,
      countdown: Math.max(0, Math.ceil(this.countdown)),
      timeText: formatTime(this.elapsed),
      bestText: best ? formatTime(best) : '--:--.--',
      position: this.position,
      totalRacers: this.totalRacers,
      newBest: this.newBest,
    };
  }
}
