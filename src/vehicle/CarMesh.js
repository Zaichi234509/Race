import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeGlowTexture } from '../core/textures.js';
import { lerp, clamp01 } from '../core/math.js';

export const PAINTS = [
  { id: 'solar', name: 'Solar', color: 0xff6a1f, accent: 0xffd08a },
  { id: 'glacier', name: 'Glacier', color: 0xdfe9f5, accent: 0x9fd8ff },
  { id: 'vermilion', name: 'Vermilion', color: 0xd8203a, accent: 0xffb0b0 },
  { id: 'aegean', name: 'Aegean', color: 0x1f6fd8, accent: 0x8fd0ff },
  { id: 'carbon', name: 'Carbon', color: 0x22262e, accent: 0x7a869a },
  { id: 'jade', name: 'Jade', color: 0x18b47a, accent: 0x9dffd8 },
];

export const CAR_SPECS = {
  akari: {
    id: 'akari',
    name: 'Akari R',
    length: 4.42,
    width: 1.88,
    height: 1.2,
    wheelbase: 2.62,
    wheelR: 0.35,
    mass: 1280,
    power: 1.0,
    grip: 1.0,
    spoiler: 0.55,
    roofY: 1.2,
  },
  kai: {
    id: 'kai',
    name: 'Kai GT',
    length: 4.86,
    width: 1.98,
    height: 1.28,
    wheelbase: 2.86,
    wheelR: 0.37,
    mass: 1520,
    power: 1.12,
    grip: 1.1,
    spoiler: 0.3,
    roofY: 1.26,
  },
};

let sharedGlow = null;
function glowTex() {
  if (!sharedGlow) sharedGlow = makeGlowTexture(128, 2.0);
  return sharedGlow;
}

/** Side profile of the body, in (length, height) space. */
function bodyShape(spec) {
  const L = spec.length;
  const H = spec.height;
  const hl = L * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hl, 0.26);
  s.lineTo(-hl, 0.62);
  s.lineTo(-hl + 0.12, 0.78);
  s.lineTo(-hl + 0.52, 0.86);          // rear deck
  s.lineTo(-hl + 0.98, H * 0.97);      // rear glass base
  s.lineTo(-hl + 1.62, H);             // roof rear
  s.lineTo(-hl + 2.42, H * 0.995);     // roof front
  s.lineTo(-hl + 3.02, H * 0.8);       // windscreen top
  s.lineTo(-hl + 3.42, H * 0.66);      // cowl
  s.lineTo(hl - 0.62, H * 0.6);        // hood
  s.lineTo(hl - 0.16, H * 0.5);        // nose top
  s.lineTo(hl, H * 0.36);              // nose tip
  s.lineTo(hl, 0.3);
  s.lineTo(hl - 0.14, 0.2);
  s.lineTo(-hl + 0.16, 0.2);
  s.closePath();
  return s;
}

function extrudeBody(spec) {
  const shape = bodyShape(spec);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: spec.width,
    bevelEnabled: true,
    bevelSize: 0.055,
    bevelThickness: 0.055,
    bevelSegments: 2,
    curveSegments: 4,
    steps: 1,
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate(spec.width * 0.5, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildWheel(spec, rimColor) {
  const g = new THREE.Group();
  const r = spec.wheelR;
  const w = 0.27;
  const tireGeo = new THREE.CylinderGeometry(r, r, w, 18, 1);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x14161b, roughness: 0.92, metalness: 0.05,
  });
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  g.add(tire);

  const rimParts = [];
  const dish = new THREE.CylinderGeometry(r * 0.66, r * 0.66, w * 1.04, 16, 1);
  dish.rotateZ(Math.PI / 2);
  rimParts.push(dish);
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.BoxGeometry(w * 1.02, r * 0.16, r * 1.16);
    spoke.rotateX((i / 5) * Math.PI * 2);
    rimParts.push(spoke);
  }
  const hub = new THREE.CylinderGeometry(r * 0.2, r * 0.2, w * 1.1, 10);
  hub.rotateZ(Math.PI / 2);
  rimParts.push(hub);
  const rimGeo = mergeGeometries(rimParts, false);
  rimParts.forEach((p) => p.dispose());
  const rimMat = new THREE.MeshStandardMaterial({
    color: rimColor, roughness: 0.28, metalness: 0.95, envMapIntensity: 1.4,
  });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  g.add(rim);

  // Brake disc glow.
  const discGeo = new THREE.CircleGeometry(r * 0.6, 14);
  discGeo.rotateY(Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    color: 0xff5a1f, transparent: true, opacity: 0, toneMapped: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.position.x = w * 0.52;
  g.add(disc);

  g.userData.disc = discMat;
  return g;
}

/**
 * Build a complete car. Returns a group with `userData` handles for animation.
 */
export function buildCar(spec, paint, opts = {}) {
  const detailed = opts.detailed !== false;
  const group = new THREE.Group();
  group.name = `car-${spec.id}`;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: paint.color,
    roughness: 0.24,
    metalness: 0.72,
    envMapIntensity: 1.5,
    clearcoat: 1,
  });
  // MeshPhysicalMaterial gives the wet clear-coat look; fall back gracefully.
  const phys = new THREE.MeshPhysicalMaterial({
    color: paint.color,
    roughness: 0.22,
    metalness: 0.62,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.7,
  });

  const bodyGeo = extrudeBody(spec);
  const body = new THREE.Mesh(bodyGeo, phys);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  bodyMat.dispose();

  const hl = spec.length * 0.5;

  // Glass: a slightly inset, darker shell over the cabin.
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a1420,
    roughness: 0.06,
    metalness: 0.4,
    transmission: detailed ? 0.55 : 0,
    thickness: 0.4,
    transparent: true,
    opacity: detailed ? 0.82 : 0.9,
    envMapIntensity: 2.2,
    clearcoat: 1,
  });
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-hl + 1.0, spec.height * 0.9);
  glassShape.lineTo(-hl + 1.62, spec.height * 0.985);
  glassShape.lineTo(-hl + 2.42, spec.height * 0.98);
  glassShape.lineTo(-hl + 3.0, spec.height * 0.79);
  glassShape.closePath();
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: spec.width * 0.86,
    bevelEnabled: false,
    steps: 1,
  });
  glassGeo.rotateY(-Math.PI / 2);
  glassGeo.translate((spec.width * 0.86) * 0.5, 0.0, 0);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.position.x = (spec.width - spec.width * 0.86) * 0.5;
  group.add(glass);

  // Trim: splitter, skirts, diffuser, spoiler.
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x15181f, roughness: 0.45, metalness: 0.7,
  });
  const trimParts = [];
  const splitter = new THREE.BoxGeometry(spec.width * 0.98, 0.07, 0.5);
  splitter.translate(0, 0.16, hl - 0.1);
  trimParts.push(splitter);
  for (const sx of [-1, 1]) {
    const skirt = new THREE.BoxGeometry(0.1, 0.14, spec.length * 0.52);
    skirt.translate(sx * (spec.width * 0.5 - 0.02), 0.22, 0);
    trimParts.push(skirt);
  }
  const diffuser = new THREE.BoxGeometry(spec.width * 0.9, 0.16, 0.42);
  diffuser.translate(0, 0.2, -hl + 0.14);
  trimParts.push(diffuser);
  if (spec.spoiler > 0) {
    const wing = new THREE.BoxGeometry(spec.width * 0.86, 0.06, 0.34);
    wing.translate(0, 0.86 + spec.spoiler * 0.5, -hl + 0.3);
    trimParts.push(wing);
    for (const sx of [-1, 1]) {
      const stay = new THREE.BoxGeometry(0.07, spec.spoiler * 0.55, 0.16);
      stay.translate(sx * spec.width * 0.34, 0.86 + spec.spoiler * 0.25, -hl + 0.3);
      trimParts.push(stay);
    }
  }
  const trimGeo = mergeGeometries(trimParts, false);
  trimParts.forEach((p) => p.dispose());
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.castShadow = true;
  group.add(trim);

  // Accent stripe along the flanks.
  const stripeMat = new THREE.MeshStandardMaterial({
    color: paint.accent, roughness: 0.3, metalness: 0.6,
    emissive: paint.accent, emissiveIntensity: 0.35,
  });
  const stripeGeo = new THREE.BoxGeometry(spec.width + 0.02, 0.05, spec.length * 0.42);
  stripeGeo.translate(0, 0.72, -0.1);
  const stripe = new THREE.Mesh(stripeGeo, stripeMat);
  group.add(stripe);

  // Headlights.
  const headMat = new THREE.MeshBasicMaterial({ color: 0xeaf6ff, toneMapped: false });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1a3c, toneMapped: false });
  const lampParts = [];
  for (const sx of [-1, 1]) {
    const lg = new THREE.BoxGeometry(0.42, 0.1, 0.14);
    lg.translate(sx * spec.width * 0.31, 0.66, hl - 0.06);
    lampParts.push(lg);
  }
  const headMesh = new THREE.Mesh(mergeGeometries(lampParts, false), headMat);
  lampParts.forEach((p) => p.dispose());
  group.add(headMesh);

  const tailGeo = new THREE.BoxGeometry(spec.width * 0.82, 0.09, 0.08);
  tailGeo.translate(0, 0.74, -hl + 0.02);
  const tailMesh = new THREE.Mesh(tailGeo, tailMat);
  group.add(tailMesh);

  // Headlight glow sprites.
  const glowMat = new THREE.SpriteMaterial({
    map: glowTex(), color: 0xdff0ff, blending: THREE.AdditiveBlending,
    depthWrite: false, transparent: true, opacity: 0.9,
  });
  const headGlows = [];
  for (const sx of [-1, 1]) {
    const spr = new THREE.Sprite(glowMat.clone());
    spr.scale.setScalar(1.5);
    spr.position.set(sx * spec.width * 0.31, 0.66, hl + 0.06);
    group.add(spr);
    headGlows.push(spr);
  }

  // Brake glow behind the car.
  const brakeGlowMat = new THREE.SpriteMaterial({
    map: glowTex(), color: 0xff2038, blending: THREE.AdditiveBlending,
    depthWrite: false, transparent: true, opacity: 0,
  });
  const brakeGlow = new THREE.Sprite(brakeGlowMat);
  brakeGlow.scale.set(2.6, 1.3, 1);
  brakeGlow.position.set(0, 0.74, -hl - 0.25);
  group.add(brakeGlow);

  // Underglow puddle.
  const underMat = new THREE.MeshBasicMaterial({
    map: glowTex(), color: paint.accent, transparent: true, opacity: 0.32,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const underGeo = new THREE.PlaneGeometry(spec.width * 2.4, spec.length * 1.5);
  underGeo.rotateX(-Math.PI / 2);
  const under = new THREE.Mesh(underGeo, underMat);
  under.position.y = 0.03;
  under.renderOrder = 2;
  group.add(under);

  // Wheels.
  const wheels = [];
  const wheelDefs = [
    { x: -spec.width * 0.5 + 0.06, z: spec.wheelbase * 0.5, front: true },
    { x: spec.width * 0.5 - 0.06, z: spec.wheelbase * 0.5, front: true },
    { x: -spec.width * 0.5 + 0.06, z: -spec.wheelbase * 0.5, front: false },
    { x: spec.width * 0.5 - 0.06, z: -spec.wheelbase * 0.5, front: false },
  ];
  for (const wd of wheelDefs) {
    const pivot = new THREE.Group();
    pivot.position.set(wd.x, spec.wheelR, wd.z);
    const wheel = buildWheel(spec, paint.accent);
    pivot.add(wheel);
    group.add(pivot);
    wheels.push({ pivot, wheel, front: wd.front, disc: wheel.userData.disc });
  }

  // Mirrors.
  const mirrorParts = [];
  for (const sx of [-1, 1]) {
    const mg = new THREE.BoxGeometry(0.24, 0.09, 0.1);
    mg.translate(sx * (spec.width * 0.5 + 0.1), spec.height * 0.78, -hl + 2.9);
    mirrorParts.push(mg);
  }
  const mirror = new THREE.Mesh(mergeGeometries(mirrorParts, false), trimMat);
  mirrorParts.forEach((p) => p.dispose());
  group.add(mirror);

  let interior = null;
  let driver = null;
  let steeringWheel = null;
  let spotlights = [];

  if (detailed) {
    // Cabin interior.
    interior = new THREE.Group();
    const dashMat = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.9 });
    const dash = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.86, 0.22, 0.5), dashMat);
    dash.position.set(0, spec.height * 0.62, -hl + 3.1);
    interior.add(dash);

    const seatMat = new THREE.MeshStandardMaterial({ color: 0x1b1e26, roughness: 0.95 });
    for (const sx of [-1, 1]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.16), seatMat);
      seat.position.set(sx * 0.4, spec.height * 0.62, -hl + 1.9);
      interior.add(seat);
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.5), seatMat);
      cushion.position.set(sx * 0.4, spec.height * 0.42, -hl + 2.15);
      interior.add(cushion);
    }

    // Steering wheel + driver arms.
    steeringWheel = new THREE.Group();
    steeringWheel.position.set(-0.4, spec.height * 0.68, -hl + 2.72);
    const swMat = new THREE.MeshStandardMaterial({ color: 0x0e1015, roughness: 0.7, metalness: 0.3 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.028, 6, 18), swMat);
    rim.rotation.x = -0.42;
    steeringWheel.add(rim);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 8), swMat);
    hub.rotation.x = Math.PI / 2 - 0.42;
    steeringWheel.add(hub);
    interior.add(steeringWheel);

    driver = new THREE.Group();
    driver.position.set(-0.4, spec.height * 0.44, -hl + 2.05);
    const suit = new THREE.MeshStandardMaterial({ color: 0x1d2430, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.3, 4, 8), suit);
    torso.position.y = 0.22;
    driver.add(torso);
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.135, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x0d1016, roughness: 0.25, metalness: 0.5 })
    );
    helmet.position.y = 0.52;
    driver.add(helmet);
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.128, 12, 8, 0, Math.PI * 2, 0.7, 0.9),
      new THREE.MeshStandardMaterial({
        color: 0x35e0ff, roughness: 0.1, metalness: 0.9,
        emissive: 0x0a4a5a, emissiveIntensity: 0.8,
      })
    );
    visor.position.y = 0.52;
    visor.rotation.x = 0.3;
    driver.add(visor);
    const armMat = new THREE.MeshStandardMaterial({ color: 0x232b38, roughness: 0.85 });
    const arms = [];
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.34, 3, 6), armMat);
      arm.position.set(sx * 0.2, 0.3, 0.42);
      arm.rotation.x = -1.1;
      driver.add(arm);
      arms.push(arm);
    }
    driver.userData.arms = arms;
    interior.add(driver);
    group.add(interior);

    // Real headlights so the car actually lights the road.
    for (const sx of [-1, 1]) {
      const sl = new THREE.SpotLight(0xdff0ff, 0, 90, 0.5, 0.45, 1.4);
      sl.position.set(sx * spec.width * 0.31, 0.66, hl - 0.05);
      sl.target.position.set(sx * spec.width * 0.4, -0.4, hl + 26);
      sl.castShadow = false;
      group.add(sl);
      group.add(sl.target);
      spotlights.push(sl);
    }
  }

  group.userData = {
    spec,
    paint,
    wheels,
    bodyMat: phys,
    glassMat,
    stripeMat,
    headMat,
    tailMat,
    headGlows,
    brakeGlowMat,
    underMat,
    interior,
    driver,
    steeringWheel,
    spotlights,
    detailed,
  };
  return group;
}

/** Very cheap car for ambient traffic: one merged mesh per body colour. */
export function buildTrafficCarGeometry(spec) {
  const parts = [];
  const push = (g) => parts.push(g.index ? g.toNonIndexed() : g);
  push(extrudeBody(spec));
  const cabin = new THREE.BoxGeometry(spec.width * 0.8, spec.height * 0.42, spec.length * 0.42);
  cabin.translate(0, spec.height * 0.86, -spec.length * 0.06);
  push(cabin);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wg = new THREE.CylinderGeometry(spec.wheelR, spec.wheelR, 0.24, 8);
      wg.rotateZ(Math.PI / 2);
      wg.translate(sx * (spec.width * 0.5 - 0.04), spec.wheelR, sz * spec.wheelbase * 0.5);
      push(wg);
    }
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Head/taillight quads for traffic, merged into one additive mesh. */
export function buildTrafficLightGeometry(spec) {
  const hl = spec.length * 0.5;
  const parts = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.PlaneGeometry(0.34, 0.12);
    g.translate(sx * spec.width * 0.3, 0.62, hl + 0.02);
    parts.push(g);
    const g2 = new THREE.PlaneGeometry(0.3, 0.1);
    g2.rotateY(Math.PI);
    g2.translate(sx * spec.width * 0.3, 0.68, -hl - 0.02);
    parts.push(g2);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
