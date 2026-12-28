import * as THREE from 'three';
import { canvas2d, makeRng, fbm2, clamp01, lerp } from './math.js';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
export const NEON = {
  magenta: '#ff2e88',
  pink: '#ff7ad9',
  cyan: '#00e5ff',
  azure: '#4aa8ff',
  violet: '#8b5cff',
  amber: '#ffb347',
  gold: '#ffd76a',
  jade: '#39ff9e',
  red: '#ff4040',
  ice: '#dff3ff',
};
export const NEON_LIST = Object.values(NEON);

const KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
const KANJI = '龍神雷神風水火木金土日月星雲霧雨夜光速影夢幻都市東京大阪京都';

function pickStr(rng, set, n) {
  let s = '';
  for (let i = 0; i < n; i++) s += set[Math.floor(rng() * set.length)];
  return s;
}

// ---------------------------------------------------------------------------
// Building facades
// ---------------------------------------------------------------------------

/**
 * One facade tile: dark concrete with a grid of windows, some lit.
 * Used as both `map` and `emissiveMap` so unlit areas stay dark while lit
 * windows glow.
 */
export function makeFacadeTexture(seed, hue) {
  const rng = makeRng(seed);
  const W = 256;
  const H = 256;
  const [c, ctx] = canvas2d(W, H);

  // Concrete base with subtle vertical streaks.
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#191c26');
  base.addColorStop(0.5, '#12141c');
  base.addColorStop(1, '#0b0d13');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(${rng.int(20, 60)},${rng.int(24, 66)},${rng.int(34, 84)},${rng.range(0.05, 0.22)})`;
    const x = rng() * W;
    ctx.fillRect(x, 0, rng.range(0.6, 2.4), H);
  }
  // Horizontal floor slabs.
  const floors = rng.int(5, 8);
  const fh = H / floors;
  for (let f = 0; f <= floors; f++) {
    ctx.fillStyle = 'rgba(6,7,11,0.85)';
    ctx.fillRect(0, f * fh - 1.5, W, 3);
  }

  // Windows.
  const cols = rng.int(4, 7);
  const cw = W / cols;
  const litColor = hue || rng.pick(NEON_LIST);
  for (let f = 0; f < floors; f++) {
    for (let col = 0; col < cols; col++) {
      const pad = cw * 0.16;
      const x = col * cw + pad;
      const y = f * fh + fh * 0.22;
      const w = cw - pad * 2;
      const h = fh * 0.5;
      const lit = rng() < 0.44;
      if (lit) {
        const tint = rng() < 0.72 ? litColor : rng.pick(NEON_LIST);
        ctx.save();
        ctx.shadowColor = tint;
        ctx.shadowBlur = 9;
        ctx.fillStyle = tint;
        ctx.globalAlpha = rng.range(0.55, 1);
        ctx.fillRect(x, y, w, h);
        ctx.restore();
        // Hot core.
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillRect(x + w * 0.18, y + h * 0.2, w * 0.64, h * 0.6);
      } else {
        ctx.fillStyle = 'rgba(10,13,20,0.95)';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(60,80,110,0.10)';
        ctx.fillRect(x, y, w, h * 0.25);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Roof / podium texture used on the tops and street-level shopfronts. */
export function makeShopTexture(seed, hue) {
  const rng = makeRng(seed);
  const [c, ctx] = canvas2d(256, 128);
  ctx.fillStyle = '#0d0f16';
  ctx.fillRect(0, 0, 256, 128);
  const color = hue || rng.pick(NEON_LIST);
  // Awning band.
  ctx.fillStyle = '#141824';
  ctx.fillRect(0, 0, 256, 34);
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.fillStyle = color;
  ctx.fillRect(6, 8, 244, 16);
  ctx.restore();
  // Glowing shop window.
  const g = ctx.createLinearGradient(0, 44, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0.02)');
  ctx.fillStyle = g;
  ctx.fillRect(10, 44, 236, 74);
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 44, 236, 74);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = `rgba(0,0,0,0.55)`;
    ctx.fillRect(10 + i * 60 + 56, 44, 4, 74);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Neon sign atlas
// ---------------------------------------------------------------------------

/**
 * Packs a set of neon sign designs into one atlas so every sign in the city
 * can share a single draw call.
 */
export function makeNeonAtlas() {
  const rng = makeRng(90210);
  const CELL = 256;
  const COLS = 4;
  const ROWS = 4;
  const [c, ctx] = canvas2d(CELL * COLS, CELL * ROWS);
  ctx.clearRect(0, 0, c.width, c.height);

  const rects = {};

  const drawCell = (i, name, painter) => {
    const cx = (i % COLS) * CELL;
    const cy = Math.floor(i / COLS) * CELL;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.rect(0, 0, CELL, CELL);
    ctx.clip();
    painter(ctx, rng);
    ctx.restore();
    rects[name] = { x: cx / c.width, y: 1 - (cy + CELL) / c.height, w: CELL / c.width, h: CELL / c.height };
  };

  const neonText = (ctx, text, color, size, x, y, blur = 18) => {
    ctx.save();
    ctx.font = `700 ${size}px "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = blur * 0.4;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  const verticalText = (ctx, text, color, size, x, y) => {
    ctx.save();
    ctx.font = `700 ${size}px "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.fillStyle = color;
    const step = size * 1.12;
    for (let i = 0; i < text.length; i++) ctx.fillText(text[i], x, y + (i - (text.length - 1) / 2) * step);
    ctx.restore();
  };

  drawCell(0, 'ramen', (ctx, rng) => {
    ctx.fillStyle = '#120a10';
    roundRectPath(ctx, 18, 18, 220, 220, 22);
    ctx.fill();
    ctx.strokeStyle = NEON.red;
    ctx.lineWidth = 5;
    ctx.shadowColor = NEON.red;
    ctx.shadowBlur = 22;
    roundRectPath(ctx, 18, 18, 220, 220, 22);
    ctx.stroke();
    neonText(ctx, '拉麺', NEON.red, 78, 128, 108);
    neonText(ctx, 'RAMEN', NEON.gold, 30, 128, 182);
  });

  drawCell(1, 'hotel', (ctx, rng) => {
    ctx.fillStyle = '#0a1016';
    roundRectPath(ctx, 40, 14, 176, 228, 16);
    ctx.fill();
    verticalText(ctx, 'ホテル', NEON.cyan, 52, 128, 128);
    ctx.strokeStyle = NEON.cyan;
    ctx.lineWidth = 3;
    ctx.shadowColor = NEON.cyan;
    ctx.shadowBlur = 16;
    roundRectPath(ctx, 40, 14, 176, 228, 16);
    ctx.stroke();
  });

  drawCell(2, 'bar', (ctx, rng) => {
    ctx.fillStyle = '#150a18';
    roundRectPath(ctx, 14, 60, 228, 136, 14);
    ctx.fill();
    neonText(ctx, 'BAR', NEON.magenta, 74, 128, 118);
    neonText(ctx, 'OPEN 24H', NEON.pink, 24, 128, 172);
  });

  drawCell(3, 'arrow', (ctx, rng) => {
    ctx.save();
    ctx.strokeStyle = NEON.cyan;
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.shadowColor = NEON.cyan;
    ctx.shadowBlur = 26;
    ctx.beginPath();
    ctx.moveTo(52, 128);
    ctx.lineTo(190, 128);
    ctx.moveTo(140, 78);
    ctx.lineTo(196, 128);
    ctx.lineTo(140, 178);
    ctx.stroke();
    ctx.restore();
  });

  drawCell(4, 'kanji', (ctx, rng) => {
    const col = rng.pick([NEON.violet, NEON.jade, NEON.amber]);
    neonText(ctx, pickStr(rng, KANJI, 2), col, 96, 128, 128);
  });

  drawCell(5, 'kana', (ctx, rng) => {
    const col = rng.pick(NEON_LIST);
    neonText(ctx, pickStr(rng, KANA, 3), col, 62, 128, 118);
    neonText(ctx, pickStr(rng, KANA, 3), col, 62, 128, 186);
  });

  drawCell(6, 'circle', (ctx, rng) => {
    const col = rng.pick(NEON_LIST);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 24;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 128, 78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(128, 128, 56, 0.4, 4.2);
    ctx.stroke();
    ctx.restore();
    neonText(ctx, '龍', col, 66, 128, 130);
  });

  drawCell(7, 'tower', (ctx, rng) => {
    const col = NEON.ice;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 20;
    ctx.lineWidth = 6;
    for (let i = 0; i < 5; i++) {
      const y = 46 + i * 40;
      ctx.beginPath();
      ctx.moveTo(64, y);
      ctx.lineTo(192, y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(128, 20);
    ctx.lineTo(128, 236);
    ctx.stroke();
    ctx.restore();
  });

  drawCell(8, 'neon24', (ctx, rng) => {
    ctx.fillStyle = '#08130f';
    roundRectPath(ctx, 16, 76, 224, 104, 12);
    ctx.fill();
    neonText(ctx, '24', NEON.jade, 68, 76, 128);
    neonText(ctx, 'HRS', NEON.ice, 34, 172, 118);
  });

  drawCell(9, 'sushi', (ctx, rng) => {
    neonText(ctx, '寿司', NEON.amber, 84, 128, 112);
    neonText(ctx, 'SUSHI', NEON.gold, 28, 128, 180);
  });

  drawCell(10, 'cross', (ctx, rng) => {
    const col = NEON.magenta;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 24;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(70, 70);
    ctx.lineTo(186, 186);
    ctx.moveTo(186, 70);
    ctx.lineTo(70, 186);
    ctx.stroke();
    ctx.restore();
  });

  drawCell(11, 'wave', (ctx, rng) => {
    const col = NEON.azure;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 20;
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let x = 20; x <= 236; x += 4) {
      const y = 128 + Math.sin((x / 236) * Math.PI * 3) * 52;
      if (x === 20) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  });

  drawCell(12, 'gate', (ctx, rng) => {
    const col = NEON.violet;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 22;
    ctx.lineWidth = 9;
    roundRectPath(ctx, 34, 46, 188, 164, 10);
    ctx.stroke();
    ctx.restore();
    neonText(ctx, '門', col, 72, 128, 128);
  });

  drawCell(13, 'electric', (ctx, rng) => {
    const col = NEON.gold;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 24;
    ctx.lineWidth = 12;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(150, 24);
    ctx.lineTo(86, 138);
    ctx.lineTo(140, 138);
    ctx.lineTo(104, 232);
    ctx.lineTo(184, 108);
    ctx.lineTo(128, 108);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  });

  drawCell(14, 'moon', (ctx, rng) => {
    const col = NEON.ice;
    ctx.save();
    ctx.fillStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 26;
    ctx.beginPath();
    ctx.arc(128, 128, 74, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(160, 108, 66, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  drawCell(15, 'koi', (ctx, rng) => {
    const col = NEON.red;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 22;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 128, 70, 0.6, 5.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(178, 168);
    ctx.lineTo(206, 196);
    ctx.moveTo(178, 168);
    ctx.lineTo(206, 140);
    ctx.stroke();
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { texture: tex, rects };
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Ground / road surfaces
// ---------------------------------------------------------------------------

export function makeAsphaltTexture(seed = 7) {
  const rng = makeRng(seed);
  const S = 512;
  const [c, ctx] = canvas2d(S, S);
  const img = ctx.createImageData(S, S);
  const noise = fbm2(rng, S, S, 4);
  for (let i = 0; i < S * S; i++) {
    const n = noise[i];
    const v = 14 + n * 26 + (rng() - 0.5) * 12;
    img.data[i * 4] = v * 0.85;
    img.data[i * 4 + 1] = v * 0.9;
    img.data[i * 4 + 2] = v * 1.15;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Cracks / patches.
  ctx.globalAlpha = 0.35;
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = `rgba(${rng.int(6, 20)},${rng.int(6, 20)},${rng.int(8, 26)},1)`;
    ctx.lineWidth = rng.range(0.6, 2.2);
    ctx.beginPath();
    let x = rng() * S;
    let y = rng() * S;
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += rng.range(-70, 70);
      y += rng.range(-70, 70);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function makeRoughnessTexture(seed = 11) {
  const rng = makeRng(seed);
  const S = 256;
  const [c, ctx] = canvas2d(S, S);
  const img = ctx.createImageData(S, S);
  const noise = fbm2(rng, S, S, 5);
  for (let i = 0; i < S * S; i++) {
    // Puddles: broad low-roughness patches.
    const p = clamp01((noise[i] - 0.52) * 3.4);
    const v = 255 * (1 - p * 0.82);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function makeNormalTexture(seed = 23) {
  const rng = makeRng(seed);
  const S = 256;
  const h = fbm2(rng, S, S, 4);
  const [c, ctx] = canvas2d(S, S);
  const img = ctx.createImageData(S, S);
  const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 3.0;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 3.0;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len) * 0.5 * 255 + 127;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
// Sprites
// ---------------------------------------------------------------------------

export function makeGlowTexture(size = 128, power = 2.2) {
  const [c, ctx] = canvas2d(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    g.addColorStop(t, `rgba(255,255,255,${Math.pow(1 - t, power)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeSmokeTexture(size = 128) {
  const rng = makeRng(4242);
  const [c, ctx] = canvas2d(size, size);
  const img = ctx.createImageData(size, size);
  const noise = fbm2(rng, size, size, 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - size / 2) / (size / 2);
      const dy = (y - size / 2) / (size / 2);
      const r = Math.hypot(dx, dy);
      const fall = clamp01(1 - r);
      const v = Math.pow(fall, 1.6) * (0.55 + noise[y * size + x] * 0.9);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 235;
      img.data[i + 3] = clamp01(v) * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeRainTexture(w = 16, h = 64) {
  const [c, ctx] = canvas2d(w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.45, 'rgba(220,240,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(w * 0.35, 0, w * 0.3, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeWaterTexture(seed = 5) {
  const rng = makeRng(seed);
  const S = 256;
  const [c, ctx] = canvas2d(S, S);
  const img = ctx.createImageData(S, S);
  const n = fbm2(rng, S, S, 5);
  for (let i = 0; i < S * S; i++) {
    const v = n[i];
    img.data[i * 4] = 10 + v * 30;
    img.data[i * 4 + 1] = 26 + v * 60;
    img.data[i * 4 + 2] = 44 + v * 90;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Sky (equirectangular, also used as the environment map)
// ---------------------------------------------------------------------------

/**
 * Draws a sky for a preset. `preset` comes from world/Sky.js.
 * Returns a canvas that can be used as an equirect env map.
 */
export function makeSkyCanvas(preset) {
  const W = 1024;
  const H = 512;
  const [c, ctx] = canvas2d(W, H);
  const rng = makeRng(preset.seed ?? 3);

  // Vertical gradient (top -> horizon -> below horizon).
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, preset.zenith);
  g.addColorStop(preset.horizonStop * 0.72, preset.mid);
  g.addColorStop(preset.horizonStop, preset.horizon);
  g.addColorStop(preset.horizonStop + 0.02, preset.below);
  g.addColorStop(1, preset.ground);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Horizon glow band around the sun azimuth.
  const sunX = ((preset.sunAzimuth ?? 0.5) % 1) * W;
  const hg = ctx.createRadialGradient(sunX, H * preset.horizonStop, 0, sunX, H * preset.horizonStop, W * 0.42);
  hg.addColorStop(0, preset.sunGlow);
  hg.addColorStop(0.35, preset.sunGlow2 ?? preset.sunGlow);
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, W, H);

  // Stars for night skies.
  if (preset.stars > 0) {
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < preset.stars * 900; i++) {
      const x = rng() * W;
      const y = rng() * H * preset.horizonStop * 0.92;
      const a = rng() * 0.8 + 0.1;
      const s = rng() < 0.06 ? rng.range(1.4, 2.4) : rng.range(0.4, 1.1);
      ctx.fillStyle = `rgba(${rng.int(200, 255)},${rng.int(210, 255)},255,${a})`;
      ctx.beginPath();
      ctx.arc(x, y, s, 0, Math.PI * 2);
      ctx.fill();
    }
    // A few clouds catching neon light.
    for (let i = 0; i < 26; i++) {
      const x = rng() * W;
      const y = rng() * H * preset.horizonStop * 0.8;
      const rw = rng.range(60, 220);
      const rh = rng.range(10, 34);
      const cg = ctx.createRadialGradient(x, y, 0, x, y, rw);
      cg.addColorStop(0, `rgba(120,90,160,${rng.range(0.05, 0.16)})`);
      cg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = cg;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, rh / rw);
      ctx.beginPath();
      ctx.arc(0, 0, rw, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // City glow along the horizon.
  ctx.globalCompositeOperation = 'lighter';
  const cityGlow = ctx.createLinearGradient(0, H * preset.horizonStop - 60, 0, H * preset.horizonStop + 30);
  cityGlow.addColorStop(0, 'rgba(0,0,0,0)');
  cityGlow.addColorStop(0.7, preset.cityGlow);
  cityGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = cityGlow;
  ctx.fillRect(0, H * preset.horizonStop - 60, W, 90);
  ctx.globalCompositeOperation = 'source-over';

  return c;
}

export function makeSkyTexture(preset) {
  const tex = new THREE.CanvasTexture(makeSkyCanvas(preset));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A tiny label sprite (district names on the map / world). */
export function makeLabelSprite(text, color = '#dff3ff', bg = 'rgba(6,8,16,0.72)') {
  const pad = 18;
  const [measure, mctx] = canvas2d(4, 4);
  mctx.font = '600 44px system-ui, sans-serif';
  const w = Math.ceil(mctx.measureText(text).width) + pad * 2;
  const h = 72;
  const [c, ctx] = canvas2d(w, h);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.font = '600 44px system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { texture: tex, aspect: w / h };
}
