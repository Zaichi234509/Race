import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  PITCH, GRID, ROAD_W, HALF, SIDEWALK, ROAD_LINES, LOOP, LOOP_HALF_W, LOOP_R,
  LOOP_H, LOOP_A, RAMP_LEN, RAMP_END, PARK_BLOCKS, BAY_Z, EDEN_FALLS,
  isParkBlock, isRampMouth,
} from './Layout.js';
import {
  makeFacadeTexture, makeShopTexture, makeNeonAtlas, makeAsphaltTexture,
  makeRoughnessTexture, makeNormalTexture, makeGlowTexture, makeWaterTexture,
  makeLabelSprite, NEON_LIST,
} from '../core/textures.js';
import { makeRng, clamp, lerp, TAU, distToSegmentXZ } from '../core/math.js';

const TILE = 24; // world metres covered by one facade texture tile

/** BoxGeometry whose UVs are scaled so textures tile in world units. */
function boxGeo(w, h, d, tile = TILE) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [
    [d, h], [d, h], [w, d], [w, d], [w, h], [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = dims[f];
    const isRoof = f === 2 || f === 3;
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      if (isRoof) {
        // Park the roof UVs on a plain dark corner of the facade tile.
        uv.setXY(i, uv.getX(i) * 0.09, uv.getY(i) * 0.09);
      } else {
        uv.setXY(i, (uv.getX(i) * fw) / tile, (uv.getY(i) * fh) / tile);
      }
    }
  }
  uv.needsUpdate = true;
  return g;
}

function planeGeo(w, h) {
  return new THREE.PlaneGeometry(w, h);
}

/** Map a plane's UVs onto a cell of the neon atlas. */
function atlasUV(geo, rect) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, rect.x + uv.getX(i) * rect.w, rect.y + uv.getY(i) * rect.h);
  }
  uv.needsUpdate = true;
  return geo;
}

export class City {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'city';
    scene.add(this.group);

    this.colliders = [];
    this.hash = new Map();
    this.HASH = 40;
    this.waterfalls = [];
    this.signLights = [];
    this.rooftopLights = [];
    this.disposables = [];
    this.quality = 1;

    this._tmpBox = new THREE.Box3();
  }

  // -------------------------------------------------------------------------
  // Collision spatial hash
  // -------------------------------------------------------------------------
  addCollider(minX, minZ, maxX, maxZ, height = 999, tag = 'building') {
    const c = { minX, minZ, maxX, maxZ, height, tag };
    this.colliders.push(c);
    const x0 = Math.floor(minX / this.HASH);
    const x1 = Math.floor(maxX / this.HASH);
    const z0 = Math.floor(minZ / this.HASH);
    const z1 = Math.floor(maxZ / this.HASH);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const k = i * 10007 + j;
        let arr = this.hash.get(k);
        if (!arr) {
          arr = [];
          this.hash.set(k, arr);
        }
        arr.push(c);
      }
    }
    return c;
  }

  nearColliders(x, z) {
    const k = Math.floor(x / this.HASH) * 10007 + Math.floor(z / this.HASH);
    return this.hash.get(k) || null;
  }

  /** Deepest push-out for a circle against nearby static geometry. */
  collideCircle(x, z, r, y = 0) {
    const list = this.nearColliders(x, z);
    if (!list) return null;
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (y > c.height + 0.5) continue;
      const nx = clamp(x, c.minX, c.maxX);
      const nz = clamp(z, c.minZ, c.maxZ);
      let dx = x - nx;
      let dz = z - nz;
      let d2 = dx * dx + dz * dz;
      if (d2 > r * r) continue;
      let out;
      if (d2 < 1e-8) {
        const l = x - c.minX;
        const rr = c.maxX - x;
        const b = z - c.minZ;
        const f = c.maxZ - z;
        const m = Math.min(l, rr, b, f);
        if (m === l) out = { nx: -1, nz: 0, depth: l + r };
        else if (m === rr) out = { nx: 1, nz: 0, depth: rr + r };
        else if (m === b) out = { nx: 0, nz: -1, depth: b + r };
        else out = { nx: 0, nz: 1, depth: f + r };
      } else {
        const d = Math.sqrt(d2);
        out = { nx: dx / d, nz: dz / d, depth: r - d };
      }
      if (!best || out.depth > best.depth) best = out;
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Build
  // -------------------------------------------------------------------------
  build(quality = 1) {
    this.quality = quality;
    const rng = makeRng(20261213);

    this._buildGround();
    this._buildRoads();
    this._buildBay();
    this._buildBuildings(rng);
    this._buildParks(rng);
    this._buildExpressway();
    this._buildLamps(rng);
    this._buildLandmarks(rng);
    this._buildDistrictLabels();
  }

  // -- ground ----------------------------------------------------------------
  _buildGround() {
    const asphalt = makeAsphaltTexture(7);
    asphalt.repeat.set(90, 90);
    const rough = makeRoughnessTexture(11);
    rough.repeat.set(60, 60);
    const normal = makeNormalTexture(23);
    normal.repeat.set(120, 120);

    this.roadMat = new THREE.MeshStandardMaterial({
      map: asphalt,
      roughnessMap: rough,
      roughness: 0.42,
      metalness: 0.34,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      color: 0x9aa4bb,
      envMapIntensity: 1.35,
    });
    this.disposables.push(asphalt, rough, normal, this.roadMat);

    // Drivable asphalt: the city grid plus the expressway ring around it.
    const g = new THREE.PlaneGeometry(1200, 1080);
    g.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(g, this.roadMat);
    ground.position.set(0, 0, 60);
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.group.add(ground);
    this.ground = ground;

    // Darker, rougher ground far outside the play area so the horizon reads.
    const outMat = new THREE.MeshStandardMaterial({
      color: 0x14161f, roughness: 0.95, metalness: 0.1, envMapIntensity: 0.4,
    });
    const og = new THREE.PlaneGeometry(6000, 3200);
    og.rotateX(-Math.PI / 2);
    const out = new THREE.Mesh(og, outMat);
    out.position.set(0, -0.4, 1120);
    this.group.add(out);
    this.disposables.push(og, outMat);

    // Lane markings, merged into one geometry.
    const marks = [];
    const dashLen = 4.5;
    const gap = 6.5;
    const addMark = (x, z, len, wid, alongX) => {
      const g2 = new THREE.PlaneGeometry(alongX ? len : wid, alongX ? wid : len);
      g2.rotateX(-Math.PI / 2);
      g2.translate(x, 0.025, z);
      marks.push(g2);
    };
    for (const line of ROAD_LINES) {
      for (let t = -HALF; t < HALF; t += dashLen + gap) {
        addMark(line, t + dashLen * 0.5, dashLen, 0.4, false); // runs along Z
        addMark(t + dashLen * 0.5, line, dashLen, 0.4, true); // runs along X
      }
      // Solid edge lines.
      addMark(line - ROAD_W * 0.5 + 0.7, 0, HALF * 2, 0.3, false);
      addMark(line + ROAD_W * 0.5 - 0.7, 0, HALF * 2, 0.3, false);
      addMark(0, line - ROAD_W * 0.5 + 0.7, HALF * 2, 0.3, true);
      addMark(0, line + ROAD_W * 0.5 - 0.7, HALF * 2, 0.3, true);
    }
    if (marks.length) {
      const merged = mergeGeometries(marks, false);
      marks.forEach((m) => m.dispose());
      const mat = new THREE.MeshBasicMaterial({
        color: 0xdfe8ff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.renderOrder = 1;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }
  }

  // -- bay -------------------------------------------------------------------
  _buildBay() {
    const water = makeWaterTexture(5);
    water.repeat.set(24, 24);
    this.waterTex = water;
    const mat = new THREE.MeshStandardMaterial({
      map: water,
      color: 0x2a4a6e,
      roughness: 0.12,
      metalness: 0.85,
      transparent: true,
      opacity: 0.94,
      envMapIntensity: 1.6,
    });
    this.waterMat = mat;
    const g = new THREE.PlaneGeometry(6000, 2400);
    g.rotateX(-Math.PI / 2);
    const bay = new THREE.Mesh(g, mat);
    bay.position.set(0, -0.9, BAY_Z - 1200);
    this.group.add(bay);
    this.disposables.push(water, mat, g);

    // Quay wall along the shoreline.
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(1300, 3.4, 7),
      new THREE.MeshStandardMaterial({ color: 0x1a1e2a, roughness: 0.85, metalness: 0.2 })
    );
    wall.position.set(0, -0.95, BAY_Z + 3);
    wall.receiveShadow = true;
    this.group.add(wall);
    this.disposables.push(wall.geometry, wall.material);
  }

  // -- buildings -------------------------------------------------------------
  _buildBuildings(rng) {
    const VARIANTS = 4;
    const facades = [];
    for (let i = 0; i < VARIANTS; i++) {
      const hue = NEON_LIST[(i * 3 + 1) % NEON_LIST.length];
      const tex = makeFacadeTexture(100 + i * 17, hue);
      this.disposables.push(tex);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: 0xffffff,
        emissiveIntensity: 1.15,
        roughness: 0.72,
        metalness: 0.28,
        color: 0xb9c2d6,
        envMapIntensity: 0.7,
      });
      this.disposables.push(mat);
      facades.push({ tex, mat, geos: [] });
    }
    const shopGeos = [];
    const roofProps = [];
    const signGeos = [];
    const signMeta = [];
    const lightPools = [];
    const antennaTips = [];

    const atlas = makeNeonAtlas();
    this.disposables.push(atlas.texture);
    const signNames = Object.keys(atlas.rects);

    const half = PITCH * 0.5 - ROAD_W * 0.5 - 1.2; // buildable half-extent

    for (let bi = 0; bi < GRID; bi++) {
      for (let bj = 0; bj < GRID; bj++) {
        const cx = -HALF + (bi + 0.5) * PITCH;
        const cz = -HALF + (bj + 0.5) * PITCH;
        if (isParkBlock(cx, cz)) continue;

        const distC = Math.hypot(cx, cz) / (HALF * 1.35);
        const downtown = clamp(1 - distC, 0, 1);

        // Sidewalk slab for the whole block.
        const sw = boxGeo(PITCH - ROAD_W, SIDEWALK * 2, PITCH - ROAD_W, 40);
        sw.translate(cx, SIDEWALK * 0.5, cz);
        this._sidewalkGeos = this._sidewalkGeos || [];
        this._sidewalkGeos.push(sw);

        // Split the block into lots.
        const splitX = rng() < 0.62 ? 2 : 1;
        const splitZ = rng() < 0.62 ? 2 : 1;
        const lots = [];
        for (let a = 0; a < splitX; a++) {
          for (let b = 0; b < splitZ; b++) {
            const w = (half * 2) / splitX;
            const d = (half * 2) / splitZ;
            const lx = cx - half + w * (a + 0.5);
            const lz = cz - half + d * (b + 0.5);
            const inset = rng.range(1.5, 5.5);
            lots.push({
              x: lx,
              z: lz,
              w: Math.max(6, w - inset * 2),
              d: Math.max(6, d - inset * 2),
            });
          }
        }

        for (const lot of lots) {
          if (rng() < 0.06) continue; // occasional empty lot / plaza
          const tall = rng() < 0.16 + downtown * 0.3;
          let h;
          if (tall) h = rng.range(70, 90 + downtown * 110);
          else h = rng.range(14, 34 + downtown * 46);
          if (Math.abs(cx) > HALF - 40 && Math.abs(cz) > HALF - 40) h *= 0.7;

          const v = facades[rng.int(0, VARIANTS - 1)];
          const g = boxGeo(lot.w, h, lot.d);
          g.translate(lot.x, h * 0.5 + SIDEWALK, lot.z);
          v.geos.push(g);

          // Podium / shopfront band at street level.
          const ph = rng.range(5, 9);
          const pg = boxGeo(lot.w + 2.4, ph, lot.d + 2.4, 12);
          pg.translate(lot.x, ph * 0.5 + SIDEWALK, lot.z);
          shopGeos.push(pg);

          // Collider (podium footprint).
          this.addCollider(
            lot.x - (lot.w + 2.4) * 0.5,
            lot.z - (lot.d + 2.4) * 0.5,
            lot.x + (lot.w + 2.4) * 0.5,
            lot.z + (lot.d + 2.4) * 0.5,
            h + SIDEWALK
          );

          // Rooftop clutter.
          const props = rng.int(1, 3);
          for (let p = 0; p < props; p++) {
            const pw = rng.range(2, Math.max(3, lot.w * 0.3));
            const pd = rng.range(2, Math.max(3, lot.d * 0.3));
            const phh = rng.range(1.2, 3.4);
            const rg = new THREE.BoxGeometry(pw, phh, pd);
            rg.translate(
              lot.x + rng.range(-lot.w * 0.28, lot.w * 0.28),
              h + SIDEWALK + phh * 0.5,
              lot.z + rng.range(-lot.d * 0.28, lot.d * 0.28)
            );
            roofProps.push(rg);
          }
          if (h > 60 && rng() < 0.7) {
            const mastH = rng.range(6, 18);
            const mg = new THREE.CylinderGeometry(0.22, 0.4, mastH, 5);
            mg.translate(lot.x, h + SIDEWALK + mastH * 0.5, lot.z);
            roofProps.push(mg);
            antennaTips.push({ x: lot.x, y: h + SIDEWALK + mastH, z: lot.z });
          }

          // Neon signs on the street-facing faces.
          const faces = [
            { nx: 0, nz: -1, w: lot.w, x: lot.x, z: lot.z - lot.d * 0.5 - 1.3 },
            { nx: 0, nz: 1, w: lot.w, x: lot.x, z: lot.z + lot.d * 0.5 + 1.3 },
            { nx: -1, nz: 0, w: lot.d, x: lot.x - lot.w * 0.5 - 1.3, z: lot.z },
            { nx: 1, nz: 0, w: lot.d, x: lot.x + lot.w * 0.5 + 1.3, z: lot.z },
          ];
          const nSigns = h > 45 ? rng.int(2, 3) : rng.int(1, 2);
          const used = new Set();
          for (let s = 0; s < nSigns; s++) {
            const fi = rng.int(0, 3);
            if (used.has(fi)) continue;
            used.add(fi);
            const f = faces[fi];
            const name = signNames[rng.int(0, signNames.length - 1)];
            const rect = atlas.rects[name];
            const sw2 = rng.range(6, Math.min(15, Math.max(6, f.w * 0.85)));
            const sh2 = sw2 * (rect.w / rect.h) * (256 / 256);
            const y = rng.range(7, Math.min(h - 4, 30));
            const pg2 = planeGeo(sw2, sh2);
            atlasUV(pg2, rect);
            if (f.nx !== 0) pg2.rotateY(f.nx > 0 ? Math.PI / 2 : -Math.PI / 2);
            else if (f.nz < 0) pg2.rotateY(Math.PI);
            pg2.translate(f.x, y, f.z);
            signGeos.push(pg2);
            const col = new THREE.Color(NEON_LIST[rng.int(0, NEON_LIST.length - 1)]);
            signMeta.push({ x: f.x, y, z: f.z, color: col, size: sw2 });
            signLights.push({ x: f.x, y, z: f.z, color: col });

            // Light pool on the pavement below the sign.
            const pool = new THREE.PlaneGeometry(sw2 * 2.6, sw2 * 2.6);
            pool.rotateX(-Math.PI / 2);
            pool.translate(f.x + f.nx * sw2 * 0.5, 0.06, f.z + f.nz * sw2 * 0.5);
            const colAttr = new Float32Array(pool.attributes.position.count * 3);
            for (let i = 0; i < pool.attributes.position.count; i++) {
              colAttr[i * 3] = col.r;
              colAttr[i * 3 + 1] = col.g;
              colAttr[i * 3 + 2] = col.b;
            }
            pool.setAttribute('color', new THREE.BufferAttribute(colAttr, 3));
            lightPools.push(pool);
          }
        }
      }
    }

    // Sidewalks
    if (this._sidewalkGeos && this._sidewalkGeos.length) {
      const merged = mergeGeometries(this._sidewalkGeos, false);
      this._sidewalkGeos.forEach((g) => g.dispose());
      this._sidewalkGeos = null;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2b3040,
        roughness: 0.8,
        metalness: 0.15,
        envMapIntensity: 0.5,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }

    // Facades
    for (const v of facades) {
      if (!v.geos.length) continue;
      const merged = mergeGeometries(v.geos, false);
      v.geos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, v.mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged);
    }

    // Shopfronts
    if (shopGeos.length) {
      const shopTex = makeShopTexture(31, 0xff2e88);
      this.disposables.push(shopTex);
      const shopMat = new THREE.MeshStandardMaterial({
        map: shopTex,
        emissiveMap: shopTex,
        emissive: 0xffffff,
        emissiveIntensity: 1.0,
        roughness: 0.6,
        metalness: 0.3,
        color: 0x8f98ad,
      });
      this.disposables.push(shopMat);
      const merged = mergeGeometries(shopGeos, false);
      shopGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, shopMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged);
    }

    // Rooftop props
    if (roofProps.length) {
      const merged = mergeGeometries(roofProps, false);
      roofProps.forEach((g) => g.dispose());
      const mat = new THREE.MeshStandardMaterial({
        color: 0x232833,
        roughness: 0.85,
        metalness: 0.35,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }

    // Neon signs (single draw call)
    if (signGeos.length) {
      const merged = mergeGeometries(signGeos, false);
      signGeos.forEach((g) => g.dispose());
      const mat = new THREE.MeshBasicMaterial({
        map: atlas.texture,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: true,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }

    // Light pools under signs
    if (lightPools.length) {
      const merged = mergeGeometries(lightPools, false);
      lightPools.forEach((g) => g.dispose());
      const glow = makeGlowTexture(128, 2.4);
      this.disposables.push(glow);
      const mat = new THREE.MeshBasicMaterial({
        map: glow,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.5,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
      this.lightPoolMat = mat;
    }

    // Blinking aviation lights on masts
    if (antennaTips.length) {
      const tipGeo = new THREE.SphereGeometry(0.9, 6, 5);
      const tipMat = new THREE.MeshBasicMaterial({ color: 0xff3355, toneMapped: false });
      const inst = new THREE.InstancedMesh(tipGeo, tipMat, antennaTips.length);
      const m = new THREE.Matrix4();
      antennaTips.forEach((t, i) => {
        m.makeTranslation(t.x, t.y, t.z);
        inst.setMatrixAt(i, m);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.antennaInst = inst;
      this.disposables.push(tipGeo, tipMat);
    }

    this.signMeta = signMeta;
  }

  // -- parks & nature --------------------------------------------------------
  _buildParks(rng) {
    const trunkGeos = [];
    const blossomGeos = [];
    const grassGeos = [];

    const addTree = (x, z, scale = 1) => {
      const th = rng.range(4.5, 7.5) * scale;
      const tg = new THREE.CylinderGeometry(0.22 * scale, 0.42 * scale, th, 5);
      tg.translate(x, th * 0.5 + SIDEWALK, z);
      trunkGeos.push(tg);
      const blobs = rng.int(2, 4);
      for (let b = 0; b < blobs; b++) {
        const r = rng.range(1.9, 3.4) * scale;
        const bg = new THREE.IcosahedronGeometry(r, 0);
        bg.translate(
          x + rng.range(-1.5, 1.5) * scale,
          th + rng.range(-0.6, 1.4) * scale,
          z + rng.range(-1.5, 1.5) * scale
        );
        blossomGeos.push(bg);
      }
    };

    for (const p of PARK_BLOCKS) {
      // Grass / moss slab.
      const g = new THREE.BoxGeometry(PITCH - ROAD_W - 2, SIDEWALK * 2 + 0.06, PITCH - ROAD_W - 2);
      g.translate(p.x, SIDEWALK * 0.5 + 0.03, p.z);
      grassGeos.push(g);

      const n = p.kind === 'eden' ? 26 : 20;
      for (let i = 0; i < n; i++) {
        const a = rng() * TAU;
        const r = Math.sqrt(rng()) * (PITCH * 0.5 - ROAD_W * 0.5 - 4);
        addTree(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, rng.range(0.85, 1.35));
      }
    }

    // Street trees along the avenues.
    for (const line of ROAD_LINES) {
      for (let t = -HALF + 20; t < HALF; t += 40) {
        if (rng() < 0.55) continue;
        const off = ROAD_W * 0.5 + 3.2;
        const side = rng() < 0.5 ? -1 : 1;
        const x = line + side * off;
        const z = t;
        if (isParkBlock(x, z)) continue;
        addTree(x, z, rng.range(0.7, 1.0));
      }
    }

    if (grassGeos.length) {
      const merged = mergeGeometries(grassGeos, false);
      grassGeos.forEach((g) => g.dispose());
      const mat = new THREE.MeshStandardMaterial({
        color: 0x1d3b2a,
        roughness: 0.95,
        metalness: 0.0,
        emissive: 0x0a1f14,
        emissiveIntensity: 0.4,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }
    if (trunkGeos.length) {
      const merged = mergeGeometries(trunkGeos, false);
      trunkGeos.forEach((g) => g.dispose());
      const mat = new THREE.MeshStandardMaterial({ color: 0x2a1f22, roughness: 0.9 });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
    }
    if (blossomGeos.length) {
      const merged = mergeGeometries(blossomGeos, false);
      blossomGeos.forEach((g) => g.dispose());
      const mat = new THREE.MeshStandardMaterial({
        color: 0xff9ecb,
        roughness: 0.85,
        emissive: 0xff4f9e,
        emissiveIntensity: 0.55,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged, mat);
      this.blossomMat = mat;
    }
  }

  // -- elevated expressway ---------------------------------------------------
  _buildExpressway() {
    const { pts, count } = LOOP;
    const deckGeos = [];
    const sideGeos = [];
    const railGeos = [];
    const capGeos = [];
    const pillarGeos = [];

    const left = [];
    const right = [];
    for (let i = 0; i < count; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % count];
      const tx = q.x - p.x;
      const tz = q.y - p.y;
      const tl = Math.hypot(tx, tz) || 1;
      const nx = tz / tl;
      const nz = -tx / tl;
      left.push({ x: p.x + nx * LOOP_HALF_W, z: p.y + nz * LOOP_HALF_W, nx, nz });
      right.push({ x: p.x - nx * LOOP_HALF_W, z: p.y - nz * LOOP_HALF_W, nx, nz });
    }

    const quadStrip = (a, b, ya, yb, uvScale, skipFn) => {
      const pos = [];
      const uv = [];
      const idx = [];
      const n = a.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (skipFn && (skipFn(a[i]) || skipFn(a[j]))) continue;
        const A = a[i];
        const B = b[i];
        const C = b[j];
        const D = a[j];
        const base = pos.length / 3;
        pos.push(A.x, ya(A), A.z, B.x, yb(B), B.z, C.x, yb(C), C.z, D.x, ya(D), D.z);
        const v0 = (i / n) * uvScale;
        const v1 = ((i + 1) / n) * uvScale;
        uv.push(0, v0, 1, v0, 1, v1, 0, v1);
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };

    const flat = () => LOOP_H;
    const fasciaBottom = () => LOOP_H - 1.5;

    // Deck surface.
    deckGeos.push(quadStrip(left, right, flat, flat, 240));

    // Fascia down both sides.
    sideGeos.push(quadStrip(left, left, flat, fasciaBottom, 240));
    sideGeos.push(quadStrip(right, right, flat, fasciaBottom, 240));

    // Barrier rails with a gap at each ramp mouth.
    const inset = 0.55;
    const railL = left.map((p) => ({ x: p.x - p.nx * inset, z: p.z - p.nz * inset, nx: p.nx, nz: p.nz }));
    const railR = right.map((p) => ({ x: p.x - p.nx * inset, z: p.z - p.nz * inset, nx: p.nx, nz: p.nz }));
    const railTop = () => LOOP_H + 1.15;
    const railBot = () => LOOP_H + 0.05;
    const gap = (p) => isRampMouth(p.x, p.z);
    railGeos.push(quadStrip(railL, railL, railBot, railTop, 240, gap));
    railGeos.push(quadStrip(railR, railR, railBot, railTop, 240, gap));
    capGeos.push(quadStrip(railL, railL, () => LOOP_H + 1.2, () => LOOP_H + 1.2, 240, gap));
    capGeos.push(quadStrip(railR, railR, () => LOOP_H + 1.2, () => LOOP_H + 1.2, 240, gap));

    // Pillars under the deck.
    const pillarAt = [];
    for (let i = 0; i < count; i += 7) {
      const p = pts[i];
      if (isRampMouth(p.x, p.z)) continue;
      const h = LOOP_H;
      const pg = new THREE.CylinderGeometry(1.5, 2.2, h - 1.4, 8);
      pg.translate(p.x, (h - 1.4) * 0.5, p.y);
      pillarGeos.push(pg);
      const cg = new THREE.BoxGeometry(4.6, 0.9, 4.6);
      cg.translate(p.x, h - 1.9, p.y);
      pillarGeos.push(cg);
      pillarAt.push(p);
    }

    // ---- approach ramps ----------------------------------------------------
    const rampDeck = [];
    const rampSide = [];
    const rampRail = [];
    const rampCap = [];
    const w = LOOP_HALF_W;
    const dirs = [
      { ax: 'z', sg: 1 },
      { ax: 'z', sg: -1 },
      { ax: 'x', sg: 1 },
      { ax: 'x', sg: -1 },
    ];
    for (const d of dirs) {
      const along = (v) => (d.ax === 'z' ? [0, v * d.sg] : [v * d.sg, 0]);
      const across = (v) => (d.ax === 'z' ? [v, 0] : [0, v]);
      const P = (t, s) => {
        const a = along(t);
        const c = across(s);
        return { x: a[0] + c[0], z: a[1] + c[1] };
      };
      const z0 = HALF;
      const z1 = RAMP_END;
      const h0 = 0;
      const h1 = LOOP_H;
      const A = P(z0, -w);
      const B = P(z0, w);
      const C = P(z1, w);
      const D = P(z1, -w);
      // top surface
      {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([
          A.x, h0, A.z, B.x, h0, B.z, C.x, h1, C.z, D.x, h1, D.z,
        ], 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.computeVertexNormals();
        rampDeck.push(g);
      }
      // side walls
      for (const [s0, s1] of [[-w, -w], [w, w]]) {
        const E = P(z0, s0);
        const F = P(z1, s1);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([
          E.x, h0, E.z, F.x, h1, F.z, F.x, h1 - 1.2, F.z, E.x, Math.max(0, h0 - 1.2), E.z,
        ], 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.computeVertexNormals();
        rampSide.push(g);
      }
      // rails
      for (const s of [-w + 0.55, w - 0.55]) {
        const E = P(z0, s);
        const F = P(z1, s);
        for (const [ya, yb, target] of [[0.05, 1.15, rampRail], [1.2, 1.2, rampCap]]) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute([
            E.x, h0 + ya, E.z, F.x, h1 + ya, F.z, F.x, h1 + yb, F.z, E.x, h0 + yb, E.z,
          ], 3));
          g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
          g.setIndex([0, 1, 2, 0, 2, 3]);
          g.computeVertexNormals();
          target.push(g);
        }
      }
    }

    // ---- materials & meshes -------------------------------------------------
    const deckMat = new THREE.MeshStandardMaterial({
      map: this.roadMat.map,
      roughnessMap: this.roadMat.roughnessMap,
      normalMap: this.roadMat.normalMap,
      normalScale: new THREE.Vector2(0.3, 0.3),
      color: 0x9aa4bb,
      roughness: 0.4,
      metalness: 0.36,
      envMapIntensity: 1.3,
    });
    this.disposables.push(deckMat);
    const deckMesh = new THREE.Mesh(mergeGeometries([...deckGeos, ...rampDeck], false), deckMat);
    deckMesh.receiveShadow = true;
    deckMesh.castShadow = true;
    this.group.add(deckMesh);

    const sideMat = new THREE.MeshStandardMaterial({
      color: 0x232936, roughness: 0.7, metalness: 0.5, envMapIntensity: 0.8,
    });
    this.disposables.push(sideMat);
    const sideMesh = new THREE.Mesh(mergeGeometries([...sideGeos, ...rampSide], false), sideMat);
    sideMesh.castShadow = true;
    this.group.add(sideMesh);

    const railMat = new THREE.MeshStandardMaterial({
      color: 0x2e3546, roughness: 0.5, metalness: 0.7,
    });
    this.disposables.push(railMat);
    this.group.add(new THREE.Mesh(mergeGeometries(railGeos, false), railMat));

    const glowMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false });
    this.disposables.push(glowMat);
    const capMesh = new THREE.Mesh(mergeGeometries([...capGeos, ...rampCap], false), glowMat);
    this.group.add(capMesh);
    this.railGlowMat = glowMat;

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f3c, roughness: 0.85, metalness: 0.25,
    });
    this.disposables.push(pillarMat);
    const pillarMesh = new THREE.Mesh(mergeGeometries(pillarGeos, false), pillarMat);
    pillarMesh.castShadow = true;
    pillarMesh.receiveShadow = true;
    this.group.add(pillarMesh);

    // Pillars are solid at ground level.
    for (const p of pillarAt) {
      this.addCollider(p.x - 2.3, p.y - 2.3, p.x + 2.3, p.y + 2.3, LOOP_H - 1.4, 'pillar');
    }

    [...deckGeos, ...sideGeos, ...railGeos, ...capGeos, ...pillarGeos, ...rampDeck, ...rampSide, ...rampRail, ...rampCap]
      .forEach((g) => g.dispose());
  }

  // -- street lamps ----------------------------------------------------------
  _buildLamps(rng) {
    const poleGeos = [];
    const headGeos = [];
    const positions = [];
    for (const line of ROAD_LINES) {
      for (let t = -HALF + 12; t < HALF; t += 34) {
        for (const side of [-1, 1]) {
          if (rng() < 0.35) continue;
          const off = side * (ROAD_W * 0.5 + 1.6);
          // Along Z streets.
          const px = line + off;
          const pz = t;
          if (isParkBlock(px, pz)) continue;
          const pg = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 5);
          pg.translate(px, 4.25 + SIDEWALK, pz);
          poleGeos.push(pg);
          const hg = new THREE.BoxGeometry(1.5, 0.32, 0.7);
          hg.translate(px - side * 0.7, 8.5 + SIDEWALK, pz);
          headGeos.push(hg);
          positions.push({ x: px - side * 0.7, y: 8.3 + SIDEWALK, z: pz });
        }
      }
    }
    if (poleGeos.length) {
      const pm = mergeGeometries(poleGeos, false);
      poleGeos.forEach((g) => g.dispose());
      const pmat = new THREE.MeshStandardMaterial({ color: 0x1e2330, roughness: 0.7, metalness: 0.6 });
      const pmesh = new THREE.Mesh(pm, pmat);
      pmesh.castShadow = true;
      this.group.add(pmesh);
      this.disposables.push(pm, pmat);

      const hm = mergeGeometries(headGeos, false);
      headGeos.forEach((g) => g.dispose());
      const hmat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
      const hmesh = new THREE.Mesh(hm, hmat);
      this.group.add(hmesh);
      this.disposables.push(hm, hmat);
      this.lampHeadMat = hmat;
    }
    this.lampPositions = positions;
  }

  // -- landmarks -------------------------------------------------------------
  _buildLandmarks(rng) {
    // ---------------------------------------------------------------- Eden Falls
    const { x: ex, z: ez, height: eh } = EDEN_FALLS;
    const towerGeos = [];
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1);
      const w = lerp(46, 22, t);
      const d = lerp(34, 18, t);
      const y0 = (eh / tiers) * i;
      const g2 = new THREE.BoxGeometry(w, eh / tiers, d);
      g2.translate(ex, y0 + eh / tiers / 2, ez);
      towerGeos.push(g2);
      // Green terrace on each tier.
      const tg = new THREE.BoxGeometry(w + 3, 1.2, d + 3);
      tg.translate(ex, y0 + eh / tiers, ez);
      towerGeos.push(tg);
    }
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x4a5265,
      roughness: 0.5,
      metalness: 0.55,
      envMapIntensity: 1.1,
    });
    const tower = new THREE.Mesh(mergeGeometries(towerGeos, false), towerMat);
    tower.castShadow = true;
    tower.receiveShadow = true;
    this.group.add(tower);
    towerGeos.forEach((g) => g.dispose());
    this.disposables.push(tower.geometry, towerMat);
    this.addCollider(ex - 24, ez - 18, ex + 24, ez + 18, eh);

    // Waterfall sheets down the south face.
    const fallMat = new THREE.MeshBasicMaterial({
      color: 0x9fe8ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.fallMat = fallMat;
    this.disposables.push(fallMat);
    const falls = [];
    for (let i = 0; i < 6; i++) {
      const y0 = eh - i * (eh / 6);
      const w = 12 - i * 1.1;
      const fg = new THREE.PlaneGeometry(w, eh / 6);
      fg.translate(ex - 6 + i * 0.4, y0 - eh / 12, ez + 17.5 - i * 1.1);
      falls.push(fg);
    }
    const fallMesh = new THREE.Mesh(mergeGeometries(falls, false), fallMat);
    fallMesh.renderOrder = 5;
    this.group.add(fallMesh);
    falls.forEach((g) => g.dispose());
    this.disposables.push(fallMesh.geometry);
    this.waterfalls.push({ x: ex, y: 20, z: ez + 20, radius: 110 });

    // Mist + spray at the base.
    const mistGeo = new THREE.PlaneGeometry(120, 120);
    mistGeo.rotateX(-Math.PI / 2);
    mistGeo.translate(ex, 1.4, ez + 34);
    const mistMat = new THREE.MeshBasicMaterial({
      map: makeGlowTexture(128, 2.0),
      color: 0xbfe9ff,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mist = new THREE.Mesh(mistGeo, mistMat);
    this.group.add(mist);
    this.disposables.push(mistGeo, mistMat, mistMat.map);
    this.mistMesh = mist;

    // Pool the falls land in.
    const poolMat = new THREE.MeshStandardMaterial({
      color: 0x1d4a63, roughness: 0.08, metalness: 0.9, envMapIntensity: 1.8,
    });
    const poolGeo = new THREE.CircleGeometry(26, 24);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.position.set(ex, 0.06, ez + 40);
    this.group.add(pool);
    this.disposables.push(poolGeo, poolMat);

    // ---------------------------------------------------------------- Pagoda
    const px = 0;
    const pz = 0;
    const pagodaGeos = [];
    for (let i = 0; i < 5; i++) {
      const w = 24 - i * 3.4;
      const body = new THREE.BoxGeometry(w, 5.5, w);
      body.translate(px, 8 + i * 7.4, pz);
      pagodaGeos.push(body);
      const roof = new THREE.ConeGeometry(w * 0.95, 3.4, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(px, 8 + i * 7.4 + 4.4, pz);
      pagodaGeos.push(roof);
    }
    const spire = new THREE.CylinderGeometry(0.3, 0.9, 12, 6);
    spire.translate(px, 8 + 4 * 7.4 + 10, pz);
    pagodaGeos.push(spire);
    const pagMat = new THREE.MeshStandardMaterial({
      color: 0x8a2438,
      roughness: 0.7,
      metalness: 0.2,
      emissive: 0x3a0a16,
      emissiveIntensity: 0.7,
    });
    const pag = new THREE.Mesh(mergeGeometries(pagodaGeos, false), pagMat);
    pag.castShadow = true;
    this.group.add(pag);
    pagodaGeos.forEach((g) => g.dispose());
    this.disposables.push(pag.geometry, pagMat);
    this.addCollider(px - 13, pz - 13, px + 13, pz + 13, 52);

    // A ring of lanterns around the pagoda.
    const lanternGeos = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const lg = new THREE.SphereGeometry(0.85, 6, 5);
      lg.translate(px + Math.cos(a) * 26, 4.2, pz + Math.sin(a) * 26);
      lanternGeos.push(lg);
    }
    const lanternMat = new THREE.MeshBasicMaterial({ color: 0xff6a3d, toneMapped: false });
    const lanterns = new THREE.Mesh(mergeGeometries(lanternGeos, false), lanternMat);
    this.group.add(lanterns);
    lanternGeos.forEach((g) => g.dispose());
    this.disposables.push(lanterns.geometry, lanternMat);
  }

  _buildDistrictLabels() {
    this.labels = [];
    const spots = [
      { x: -240, z: 240, d: 'aoba' },
      { x: 240, z: 240, d: 'sakuragi' },
      { x: 80, z: 80, d: 'minato' },
      { x: 0, z: -420, d: 'bayside' },
      { x: 240, z: -80, d: 'kosei' },
    ];
    const names = { aoba: '青葉 AOBA', sakuragi: '桜木 SAKURAGI', minato: '湊 MINATO', bayside: '湾岸 BAYSIDE', kosei: '彗星 KŌSEI' };
    for (const s of spots) {
      const { texture, aspect } = makeLabelSprite(names[s.d], '#dff3ff');
      const mat = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
        sizeAttenuation: true,
      });
      const spr = new THREE.Sprite(mat);
      spr.scale.set(26 * aspect, 26, 1);
      spr.position.set(s.x, 34, s.z);
      this.group.add(spr);
      this.labels.push(spr);
      this.disposables.push(texture, mat);
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------
  update(dt, time, playerPos, sky) {
    // Wet road response.
    if (this.roadMat) {
      const wet = sky ? sky.wetness : 0.7;
      this.roadMat.roughness = lerp(0.62, 0.16, wet);
      this.roadMat.metalness = lerp(0.18, 0.62, wet);
      this.roadMat.envMapIntensity = lerp(0.7, 1.9, wet);
      if (this.lightPoolMat) this.lightPoolMat.opacity = lerp(0.28, 0.62, wet);
    }

    // Scrolling water.
    if (this.waterTex) {
      this.waterTex.offset.x = (time * 0.012) % 1;
      this.waterTex.offset.y = (time * 0.019) % 1;
    }
    if (this.fallMat) {
      this.fallMat.opacity = 0.4 + Math.sin(time * 3.1) * 0.08;
    }
    if (this.blossomMat) {
      this.blossomMat.emissiveIntensity = 0.45 + Math.sin(time * 0.8) * 0.1;
    }
    // Blinking mast lights.
    if (this.antennaInst) {
      this.antennaInst.visible = Math.sin(time * 2.4) > -0.2;
    }
    // Fade district labels with distance.
    if (this.labels) {
      for (const l of this.labels) {
        const d = l.position.distanceTo(playerPos);
        l.material.opacity = clamp(1.25 - d / 320, 0, 0.9);
      }
    }
  }

  setQuality(q) {
    this.quality = q;
    if (this.antennaInst) this.antennaInst.visible = q > 0;
  }

  dispose() {
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables.length = 0;
    this.scene.remove(this.group);
  }
}
