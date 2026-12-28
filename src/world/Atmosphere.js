import * as THREE from 'three';
import { makeRng } from '../core/math.js';

export class Atmosphere {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this._buildRain();
    this._buildDragon();
  }

  _buildRain() {
    const count = 900;
    const rng = makeRng(9911);
    const positions = new Float32Array(count * 6); // 2 vertices per streak
    this.rainSeeds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const x = (rng() - 0.5) * 140;
      const y = rng() * 55;
      const z = (rng() - 0.5) * 140;
      const spd = 28 + rng() * 14;
      this.rainSeeds[i * 4 + 0] = x;
      this.rainSeeds[i * 4 + 1] = y;
      this.rainSeeds[i * 4 + 2] = z;
      this.rainSeeds[i * 4 + 3] = spd;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xaad8ff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(geo, mat);
    this.rainLines.frustumCulled = false;
    this.group.add(this.rainLines);
    this.rainMat = mat;
  }

  /** Giant mechanical sky dragon ("Kōryū") gliding above the towers. */
  _buildDragon() {
    const segCount = 24;
    this.dragonSegs = [];
    const group = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x1a2030, roughness: 0.35, metalness: 0.85,
      emissive: 0x004466, emissiveIntensity: 0.6,
    });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false });

    for (let i = 0; i < segCount; i++) {
      const t = i / (segCount - 1);
      const r = i === 0 ? 4.2 : (1 - t * 0.68) * 3.1;
      const seg = new THREE.Group();
      const body = new THREE.Mesh(
        i === 0 ? new THREE.ConeGeometry(r * 0.9, r * 3.2, 6) : new THREE.BoxGeometry(r * 1.4, r * 1.1, r * 2.2),
        hullMat
      );
      if (i === 0) body.rotation.x = Math.PI / 2;
      seg.add(body);

      // Glowing dorsal spine fin.
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.4, r * 1.5, r * 1.4), glowMat);
      fin.position.y = r * 0.8;
      seg.add(fin);

      group.add(seg);
      this.dragonSegs.push(seg);
    }
    this.dragon = group;
    this.group.add(group);
  }

  update(dt, time, playerPos, rain01) {
    // Update rain streaks around player.
    this.rainMat.opacity = Math.max(0, Math.min(0.42, rain01 * 0.42));
    this.rainLines.visible = rain01 > 0.04;
    if (this.rainLines.visible) {
      const pos = this.rainLines.geometry.attributes.position.array;
      const seeds = this.rainSeeds;
      const px = playerPos ? playerPos.x : 0;
      const py = playerPos ? playerPos.y : 0;
      const pz = playerPos ? playerPos.z : 0;
      const n = seeds.length / 4;
      for (let i = 0; i < n; i++) {
        let x = seeds[i * 4 + 0];
        let y = seeds[i * 4 + 1] - seeds[i * 4 + 3] * dt;
        let z = seeds[i * 4 + 2];
        if (y < -2) y += 56;
        seeds[i * 4 + 1] = y;
        const j = i * 6;
        pos[j + 0] = px + x;
        pos[j + 1] = py + y;
        pos[j + 2] = pz + z;
        pos[j + 3] = px + x + 0.15;
        pos[j + 4] = py + y + 2.4;
        pos[j + 5] = pz + z;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    // Animate sky dragon along a sweeping figure-eight above Minato / Bayside.
    const segs = this.dragonSegs;
    for (let i = 0; i < segs.length; i++) {
      const phase = time * 0.22 - i * 0.095;
      const x = Math.sin(phase) * 260;
      const z = Math.sin(phase * 2) * 150 - 60;
      const y = 112 + Math.cos(phase * 3) * 16;

      const phaseNext = phase + 0.05;
      const nx = Math.sin(phaseNext) * 260;
      const nz = Math.sin(phaseNext * 2) * 150 - 60;
      const ny = 112 + Math.cos(phaseNext * 3) * 16;

      segs[i].position.set(x, y, z);
      segs[i].lookAt(nx, ny, nz);
    }
  }
}
