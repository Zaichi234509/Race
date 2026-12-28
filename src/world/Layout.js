import * as THREE from 'three';
import { clamp, lerp, wrap } from '../core/math.js';

// ---------------------------------------------------------------------------
// City metrics (1 unit == 1 metre)
// ---------------------------------------------------------------------------
export const PITCH = 80; // distance between parallel streets
export const GRID = 9; // blocks per side
export const ROAD_W = 18; // carriageway width
export const HALF = (GRID * PITCH) / 2; // 360 -> streets run -360..360
export const SIDEWALK = 0.22;

// Streets sit at -360 + i*80  ->  ...,-120,-40,40,120,...
// Blocks are centred at        ->  ...,-80,0,80,...
export const ROAD_LINES = [];
for (let i = 0; i <= GRID; i++) ROAD_LINES.push(-HALF + i * PITCH);

// ---------------------------------------------------------------------------
// Elevated expressway
// A closed ring that circles the city *outside* the street grid, joined to it
// by four straight approach ramps. Because the deck never shares footprint
// with a street, "which surface am I on" is always unambiguous.
// ---------------------------------------------------------------------------
export const LOOP_A = 430;
export const LOOP_B = 430;
export const LOOP_R = 90;
export const LOOP_H = 8;
export const LOOP_HALF_W = 8.5;
/** Where a ramp meets the deck: the inner edge of the carriageway. */
export const RAMP_END = LOOP_A - LOOP_HALF_W; // 421.5
export const RAMP_LEN = RAMP_END - HALF; // 61.5 m of run for 8 m of rise

export const DISTRICTS = [
  { id: 'aoba', name: 'Aoba', jp: '青葉', color: '#7dd3fc' },
  { id: 'sakuragi', name: 'Sakuragi', jp: '桜木', color: '#ff9ecb' },
  { id: 'minato', name: 'Minato', jp: '湊', color: '#8b5cff' },
  { id: 'bayside', name: 'Bayside', jp: '湾岸', color: '#39ff9e' },
  { id: 'kosei', name: 'Kōsei', jp: '彗星', color: '#ffb347' },
];

export function districtAt(x, z) {
  if (z < -180) return 'bayside';
  if (x > 180 && z >= -180) return 'kosei';
  if (z > 180) return 'sakuragi';
  if (x < -180) return 'aoba';
  return 'minato';
}

// ---------------------------------------------------------------------------
// Ring centreline
// ---------------------------------------------------------------------------

function buildLoopSamples() {
  const pts = [];
  const push = (x, z) => pts.push(new THREE.Vector2(x, z));
  const arc = (cx, cz, r, a0, a1, steps) => {
    for (let i = 0; i <= steps; i++) {
      const a = lerp(a0, a1, i / steps);
      push(cx + Math.cos(a) * r, cz + Math.sin(a) * r);
    }
  };
  const straight = (x0, z0, x1, z1, steps) => {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      push(lerp(x0, x1, t), lerp(z0, z1, t));
    }
  };
  const A = LOOP_A;
  const B = LOOP_B;
  const R = LOOP_R;
  const SS = 40;
  const AS = 20;

  straight(0, B, -(A - R), B, SS);
  arc(-(A - R), B - R, R, Math.PI / 2, Math.PI, AS);
  straight(-(A - R), B - R, -(A - R), -(B - R), SS);
  arc(-(A - R), -(B - R), R, Math.PI, Math.PI * 1.5, AS);
  straight(-(A - R), -B, A - R, -B, SS);
  arc(A - R, -(B - R), R, Math.PI * 1.5, Math.PI * 2, AS);
  straight(A - R, -(B - R), A - R, B - R, SS);
  arc(A - R, B - R, R, 0, Math.PI / 2, AS);
  straight(A - R, B, 0, B, SS);

  if (pts.length > 1) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (a.distanceTo(b) < 1e-4) pts.pop();
  }

  const cum = new Float32Array(pts.length + 1);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    cum[i + 1] = cum[i] + p.distanceTo(q);
  }
  return { pts, cum, total: cum[pts.length], count: pts.length };
}

export const LOOP = buildLoopSamples();

/** Nearest point on the ring centreline, with an optional search hint. */
export function nearestOnLoop(x, z, hint = -1) {
  const { pts, count, cum, total } = LOOP;
  let bestI = 0;
  let bestD = Infinity;
  const W = 36;
  const from = hint >= 0 ? hint - W : 0;
  const span = hint >= 0 ? W * 2 : count;
  for (let k = 0; k <= span; k++) {
    const i = ((from + k) % count + count) % count;
    const p = pts[i];
    const dx = p.x - x;
    const dz = p.y - z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  const p = pts[bestI];
  const dist = Math.sqrt(bestD);
  const q = pts[(bestI + 1) % count];
  const tx = q.x - p.x;
  const tz = q.y - p.y;
  const tl = Math.hypot(tx, tz) || 1;
  return {
    index: bestI,
    dist,
    s: cum[bestI] / total,
    x: p.x,
    z: p.y,
    nx: dist > 1e-4 ? (x - p.x) / dist : 0,
    nz: dist > 1e-4 ? (z - p.y) / dist : 0,
    tx: tx / tl,
    tz: tz / tl,
  };
}

/** Position and tangent on the ring at normalised arc position s. */
export function loopPointAtS(s) {
  const { pts, cum, total, count } = LOOP;
  const target = wrap(s, 1) * total;
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const i = clamp(lo - 1, 0, count - 1);
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (target - cum[i]) / seg;
  const a = pts[i];
  const b = pts[(i + 1) % count];
  const x = lerp(a.x, b.x, t);
  const z = lerp(a.y, b.y, t);
  const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return {
    x,
    z,
    h: LOOP_H,
    tx: (b.x - a.x) / tl,
    tz: (b.y - a.y) / tl,
    index: i,
  };
}

// ---------------------------------------------------------------------------
// Approach ramps
// ---------------------------------------------------------------------------

const RAMPS = [
  { axis: 'z', sign: 1, from: HALF, to: LOOP_A },
  { axis: 'z', sign: -1, from: -HALF, to: -LOOP_A },
  { axis: 'x', sign: 1, from: HALF, to: LOOP_A },
  { axis: 'x', sign: -1, from: -HALF, to: -LOOP_A },
];

/** Height contributed by an approach ramp, or null when off every ramp. */
export function rampHeight(x, z) {
  const hw = LOOP_HALF_W;
  // North / south ramps run along Z at x ~ 0.
  if (Math.abs(x) <= hw && Math.abs(z) >= HALF && Math.abs(z) <= RAMP_END) {
    return LOOP_H * clamp((Math.abs(z) - HALF) / RAMP_LEN, 0, 1);
  }
  // East / west ramps run along X at z ~ 0.
  if (Math.abs(z) <= hw && Math.abs(x) >= HALF && Math.abs(x) <= RAMP_END) {
    return LOOP_H * clamp((Math.abs(x) - HALF) / RAMP_LEN, 0, 1);
  }
  return null;
}

/** True at one of the four places where a ramp meets the ring. */
export function isRampMouth(x, z) {
  const near = LOOP_HALF_W + 1.5;
  if (Math.abs(x) < near && Math.abs(z) > HALF - 2) return true;
  if (Math.abs(z) < near && Math.abs(x) > HALF - 2) return true;
  return false;
}

/** True when the point is on an approach ramp. */
export function onRamp(x, z) {
  return rampHeight(x, z) !== null;
}

// ---------------------------------------------------------------------------
// Surface resolution
// ---------------------------------------------------------------------------

/**
 * Height of the drivable surface the car is standing on, plus which one it is.
 * Picks the highest surface that is not more than `stepUp` above the car, so a
 * car on the ground never snaps onto an overpass it is driving under.
 */
export function surfaceAt(x, z, y, hint = -1, stepUp = 0.6) {
  const limit = y + stepUp;
  let height = 0;
  let onDeck = false;
  let loopIndex = hint;
  let loopDist = Infinity;

  const info = nearestOnLoop(x, z, hint);
  loopIndex = info.index;
  loopDist = info.dist;
  if (info.dist <= LOOP_HALF_W && LOOP_H <= limit) {
    height = LOOP_H;
    onDeck = true;
  }

  const rh = rampHeight(x, z);
  if (rh !== null && rh <= limit && rh > height) {
    height = rh;
    onDeck = true;
  }

  return { height, onDeck, loopIndex, loopDist };
}

/** Deck height at a point regardless of the car's altitude (null if off-deck). */
export function deckHeightAt(x, z) {
  const info = nearestOnLoop(x, z);
  if (info.dist <= LOOP_HALF_W) return { h: LOOP_H, info };
  const rh = rampHeight(x, z);
  if (rh !== null) return { h: rh, info: null };
  return null;
}

// ---------------------------------------------------------------------------
// Street grid helpers
// ---------------------------------------------------------------------------

/** Distance to the nearest street centreline (either axis). */
export function roadDist(x, z) {
  const mod = (v) => {
    const m = wrap(v + HALF, PITCH);
    return Math.min(m, PITCH - m);
  };
  return Math.min(mod(x), mod(z));
}

export function isOnRoad(x, z) {
  return roadDist(x, z) <= ROAD_W * 0.5 + 0.5;
}

export function snapToRoad(v) {
  return Math.round((v + HALF) / PITCH) * PITCH - HALF;
}

export function blockIndex(v) {
  return clamp(Math.floor((v + HALF) / PITCH), 0, GRID - 1);
}

/** Centre of the block containing a point (blocks are centred on multiples of PITCH). */
export function nearestBlockCenter(v) {
  return Math.round(v / PITCH) * PITCH;
}

export function blockCenter(x, z) {
  return { x: nearestBlockCenter(x), z: nearestBlockCenter(z) };
}

/** Intersection nodes of the street grid, used by ambient traffic. */
export const NODES = [];
for (let i = 0; i <= GRID; i++) {
  for (let j = 0; j <= GRID; j++) {
    NODES.push({ x: -HALF + i * PITCH, z: -HALF + j * PITCH, i, j });
  }
}

export function nodeAt(i, j) {
  if (i < 0 || j < 0 || i > GRID || j > GRID) return null;
  return NODES[i * (GRID + 1) + j];
}

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------

/** Four blocks reserved as parks / plazas. */
export const PARK_BLOCKS = [
  { x: 160, z: 160, kind: 'eden' },
  { x: -160, z: 160, kind: 'park' },
  { x: -160, z: -160, kind: 'park' },
  { x: 160, z: -160, kind: 'park' },
];

/** Water: the bay runs along the south edge of the map. */
export const BAY_Z = -475;

export function isParkBlock(x, z) {
  for (const p of PARK_BLOCKS) {
    if (Math.abs(x - p.x) < PITCH * 0.5 && Math.abs(z - p.z) < PITCH * 0.5) return p;
  }
  return null;
}

/** Landmark used for the "Home" teleport and the opening shot. */
export const EDEN_FALLS = { x: -250, z: -400, height: 74 };
