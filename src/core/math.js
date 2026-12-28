// Small math / helper toolkit shared by every subsystem.

export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix = lerp;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const smoothstep = (t) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
export const smootherstep = (t) => {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** Frame-rate independent exponential approach. */
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));

/** Shortest signed angular difference, result in (-PI, PI]. */
export function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export const dampAngle = (current, target, lambda, dt) =>
  current + angleDelta(current, target) * (1 - Math.exp(-lambda * dt));

export const wrap = (v, m) => ((v % m) + m) % m;

/** Deterministic 32-bit PRNG (mulberry32). */
export function makeRng(seed = 1337) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + rng() * (hi - lo);
  rng.int = (lo, hi) => Math.floor(rng.range(lo, hi + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];
  rng.chance = (p) => rng() < p;
  rng.sign = () => (rng() < 0.5 ? -1 : 1);
  return rng;
}

/** Format seconds as m:ss.mmm */
export function formatTime(seconds) {
  if (!isFinite(seconds) || seconds < 0) return '--:--.---';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatClock(seconds) {
  if (!isFinite(seconds) || seconds < 0) return '0:00.0';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/** Distance from point to segment in the XZ plane. */
export function distToSegmentXZ(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const denom = abx * abx + abz * abz;
  let t = denom > 1e-9 ? (apx * abx + apz * abz) / denom : 0;
  t = clamp01(t);
  const dx = px - (ax + abx * t);
  const dz = pz - (az + abz * t);
  return { dist: Math.hypot(dx, dz), t, cx: ax + abx * t, cz: az + abz * t };
}

/** Circle vs axis-aligned box overlap test in XZ. Returns push-out vector. */
export function circleVsAABB(cx, cz, r, minX, minZ, maxX, maxZ) {
  const nx = clamp(cx, minX, maxX);
  const nz = clamp(cz, minZ, maxZ);
  let dx = cx - nx;
  let dz = cz - nz;
  let d2 = dx * dx + dz * dz;
  if (d2 > r * r) return null;
  if (d2 < 1e-8) {
    // Centre is inside the box: push out along the shallowest axis.
    const left = cx - minX;
    const right = maxX - cx;
    const back = cz - minZ;
    const front = maxZ - cz;
    const m = Math.min(left, right, back, front);
    if (m === left) return { nx: -1, nz: 0, depth: left + r };
    if (m === right) return { nx: 1, nz: 0, depth: right + r };
    if (m === back) return { nx: 0, nz: -1, depth: back + r };
    return { nx: 0, nz: 1, depth: front + r };
  }
  const d = Math.sqrt(d2);
  return { nx: dx / d, nz: dz / d, depth: r - d };
}

/** Build a canvas of the given size, returning [canvas, ctx]. */
export function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  return [c, ctx];
}

/** Rounded rect path helper. */
export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Value-noise-ish fbm used for canvas textures. */
export function fbm2(rng, w, h, octaves = 4) {
  const out = new Float32Array(w * h);
  let amp = 1;
  let gw = 4;
  let gh = 4;
  for (let o = 0; o < octaves; o++) {
    const grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = rng();
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * gh;
      const y0 = Math.floor(fy) % gh;
      const y1 = (y0 + 1) % gh;
      const ty = smoothstep(fy - Math.floor(fy));
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * gw;
        const x0 = Math.floor(fx) % gw;
        const x1 = (x0 + 1) % gw;
        const tx = smoothstep(fx - Math.floor(fx));
        const a = grid[y0 * gw + x0];
        const b = grid[y0 * gw + x1];
        const c = grid[y1 * gw + x0];
        const d = grid[y1 * gw + x1];
        out[y * w + x] += amp * lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
      }
    }
    amp *= 0.5;
    gw *= 2;
    gh *= 2;
  }
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, out[i]);
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}
