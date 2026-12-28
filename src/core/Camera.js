import * as THREE from 'three';
import { damp } from './math.js';

export const CAMERA_MODES = [
  { id: 'chase', name: 'Chase', dist: 7.4, height: 2.8, lookAhead: 12, fov: 62 },
  { id: 'low', name: 'Low Chase', dist: 6.2, height: 1.55, lookAhead: 14, fov: 68 },
  { id: 'bonnet', name: 'Bonnet', dist: -0.9, height: 1.15, lookAhead: 24, fov: 72 },
  { id: 'cockpit', name: 'Cockpit', dist: -0.15, height: 1.08, lookAhead: 22, fov: 70 },
  { id: 'wide', name: 'Wide', dist: 12.5, height: 5.2, lookAhead: 10, fov: 56 },
  { id: 'flight', name: 'City Flight', dist: 90, height: 65, lookAhead: 0, fov: 52 },
];

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.modeIndex = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.pos = new THREE.Vector3(0, 6, -12);
    this.look = new THREE.Vector3(0, 1, 10);
    this._targetPos = new THREE.Vector3();
    this._targetLook = new THREE.Vector3();
  }

  get mode() {
    return CAMERA_MODES[this.modeIndex];
  }

  cycleMode() {
    this.modeIndex = (this.modeIndex + 1) % CAMERA_MODES.length;
    return this.mode;
  }

  applyOrbit(dx, dy) {
    this.orbitYaw -= dx * 0.004;
    this.orbitPitch = Math.max(-0.35, Math.min(0.65, this.orbitPitch + dy * 0.003));
  }

  update(dt, time, carPhys, lookBack = false) {
    const m = this.mode;
    const fx = Math.sin(carPhys.heading);
    const fz = Math.cos(carPhys.heading);

    if (m.id === 'flight') {
      const a = time * 0.14;
      this._targetPos.set(carPhys.x + Math.cos(a) * 110, carPhys.y + 68, carPhys.z + Math.sin(a) * 110);
      this._targetLook.set(carPhys.x, carPhys.y + 12, carPhys.z);
    } else if (m.id === 'bonnet' || m.id === 'cockpit') {
      const back = lookBack ? -1 : 1;
      const offsetFwd = m.id === 'bonnet' ? 1.1 : -0.1;
      this._targetPos.set(
        carPhys.x + fx * offsetFwd,
        carPhys.y + m.height,
        carPhys.z + fz * offsetFwd
      );
      this._targetLook.set(
        carPhys.x + fx * m.lookAhead * back,
        carPhys.y + 1.0,
        carPhys.z + fz * m.lookAhead * back
      );
      this.pos.copy(this._targetPos);
      this.look.copy(this._targetLook);
    } else {
      const yaw = carPhys.heading + this.orbitYaw + (lookBack ? Math.PI : 0);
      const bx = Math.sin(yaw);
      const bz = Math.cos(yaw);
      this._targetPos.set(
        carPhys.x - bx * m.dist,
        carPhys.y + m.height + this.orbitPitch * 5,
        carPhys.z - bz * m.dist
      );
      this._targetLook.set(
        carPhys.x + bx * m.lookAhead,
        carPhys.y + 1.25,
        carPhys.z + bz * m.lookAhead
      );
      // Gradually relax orbit when driving forward.
      this.orbitYaw = damp(this.orbitYaw, 0, 1.2, dt);
      this.orbitPitch = damp(this.orbitPitch, 0, 1.2, dt);
    }

    const follow = m.id === 'bonnet' || m.id === 'cockpit' ? 60 : 8.5;
    this.pos.x = damp(this.pos.x, this._targetPos.x, follow, dt);
    this.pos.y = damp(this.pos.y, this._targetPos.y, follow, dt);
    this.pos.z = damp(this.pos.z, this._targetPos.z, follow, dt);
    this.look.x = damp(this.look.x, this._targetLook.x, follow * 1.4, dt);
    this.look.y = damp(this.look.y, this._targetLook.y, follow * 1.4, dt);
    this.look.z = damp(this.look.z, this._targetLook.z, follow * 1.4, dt);

    // Dynamic FOV boost with speed.
    const speedBoost = Math.min(14, (carPhys.kmh / 260) * 14);
    const targetFov = m.fov + (m.id === 'flight' ? 0 : speedBoost);
    this.camera.fov = damp(this.camera.fov, targetFov, 5, dt);
    this.camera.updateProjectionMatrix();

    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }
}
