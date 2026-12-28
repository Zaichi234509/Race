import * as THREE from 'three';
import { ROAD_LINES, HALF } from './Layout.js';
import { buildTrafficCarGeometry, buildTrafficLightGeometry, CAR_SPECS } from '../vehicle/CarMesh.js';
import { makeRng } from '../core/math.js';

export class Traffic {
  constructor(scene, count = 24) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    const rng = makeRng(4207);
    const bodyGeo = buildTrafficCarGeometry(CAR_SPECS.kai);
    const lightGeo = buildTrafficLightGeometry(CAR_SPECS.kai);

    const colors = [0x1b2230, 0x2c3446, 0x3b2434, 0x1e3545, 0x3c4352];
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xeef6ff, toneMapped: false });

    this.cars = [];
    for (let i = 0; i < count; i++) {
      const axisX = i % 2 === 0;
      const line = ROAD_LINES[Math.floor(rng() * ROAD_LINES.length)];
      const dir = rng() > 0.5 ? 1 : -1;
      const laneOffset = dir * 4.2;
      const pos = (rng() * 2 - 1) * (HALF - 30);
      const speed = 11 + rng() * 9;

      const mat = new THREE.MeshStandardMaterial({
        color: colors[i % colors.length],
        roughness: 0.35,
        metalness: 0.65,
      });
      const mesh = new THREE.Mesh(bodyGeo, mat);
      const lights = new THREE.Mesh(lightGeo, lightMat);
      mesh.add(lights);

      const x = axisX ? pos : line + laneOffset;
      const z = axisX ? line - laneOffset : pos;
      const heading = axisX ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (dir > 0 ? 0 : Math.PI);
      mesh.position.set(x, 0, z);
      mesh.rotation.y = heading;
      this.group.add(mesh);

      this.cars.push({ mesh, axisX, line, dir, laneOffset, pos, speed });
    }
  }

  update(dt) {
    const limit = HALF - 16;
    for (const c of this.cars) {
      c.pos += c.dir * c.speed * dt;
      if (c.pos > limit) c.pos = -limit;
      if (c.pos < -limit) c.pos = limit;
      if (c.axisX) c.mesh.position.set(c.pos, 0, c.line - c.laneOffset);
      else c.mesh.position.set(c.line + c.laneOffset, 0, c.pos);
    }
  }
}
