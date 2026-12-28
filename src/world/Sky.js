import * as THREE from 'three';
import { makeSkyTexture, makeGlowTexture } from '../core/textures.js';
import { clamp01, lerp, damp, TAU } from '../core/math.js';

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export const SKIES = [
  {
    id: 'afterglow',
    name: 'Afterglow',
    zenith: '#141a3a',
    mid: '#3b2a63',
    horizon: '#c2567a',
    horizonStop: 0.5,
    below: '#2a1c33',
    ground: '#0a0a12',
    sunGlow: 'rgba(255,150,90,0.55)',
    sunGlow2: 'rgba(255,90,140,0.22)',
    cityGlow: 'rgba(255,120,90,0.18)',
    stars: 0.15,
    seed: 11,
    sunAzimuth: 0.28,
    sunElevation: 0.1,
    sunColor: 0xffb27a,
    sunIntensity: 1.5,
    hemiSky: 0x5a6ea8,
    hemiGround: 0x2a1c26,
    hemiIntensity: 0.55,
    fogColor: 0x2a2036,
    fogDensity: 0.0032,
    ambient: 0.22,
    exposure: 1.05,
    envIntensity: 0.9,
  },
  {
    id: 'bluehour',
    name: 'Blue Hour',
    zenith: '#050a1c',
    mid: '#0d1c3e',
    horizon: '#1d3f6e',
    horizonStop: 0.5,
    below: '#0a1220',
    ground: '#05070d',
    sunGlow: 'rgba(90,150,255,0.30)',
    sunGlow2: 'rgba(60,90,200,0.14)',
    cityGlow: 'rgba(80,140,255,0.16)',
    stars: 0.5,
    seed: 23,
    sunAzimuth: 0.72,
    sunElevation: -0.05,
    sunColor: 0x9fc4ff,
    sunIntensity: 0.55,
    hemiSky: 0x2a4a80,
    hemiGround: 0x141a26,
    hemiIntensity: 0.5,
    fogColor: 0x101a2e,
    fogDensity: 0.0042,
    ambient: 0.2,
    exposure: 1.0,
    envIntensity: 1.0,
  },
  {
    id: 'nightfall',
    name: 'Nightfall',
    zenith: '#02030a',
    mid: '#070b1a',
    horizon: '#141a33',
    horizonStop: 0.5,
    below: '#080a14',
    ground: '#03040a',
    sunGlow: 'rgba(150,180,255,0.18)',
    sunGlow2: 'rgba(90,110,200,0.08)',
    cityGlow: 'rgba(255,60,150,0.14)',
    stars: 1.0,
    seed: 37,
    sunAzimuth: 0.5,
    sunElevation: 0.42,
    sunColor: 0xc8d8ff,
    sunIntensity: 0.32,
    hemiSky: 0x1a2440,
    hemiGround: 0x0a0c14,
    hemiIntensity: 0.42,
    fogColor: 0x080b16,
    fogDensity: 0.0052,
    ambient: 0.16,
    exposure: 1.12,
    envIntensity: 1.1,
  },
  {
    id: 'sunrise',
    name: 'Sunrise',
    zenith: '#2a3f74',
    mid: '#6f7fb0',
    horizon: '#ffc9a0',
    horizonStop: 0.5,
    below: '#4a4058',
    ground: '#1a1a26',
    sunGlow: 'rgba(255,220,170,0.6)',
    sunGlow2: 'rgba(255,170,150,0.25)',
    cityGlow: 'rgba(255,200,160,0.2)',
    stars: 0,
    seed: 53,
    sunAzimuth: 0.86,
    sunElevation: 0.16,
    sunColor: 0xffe0b8,
    sunIntensity: 2.1,
    hemiSky: 0x9fb4e0,
    hemiGround: 0x4a4258,
    hemiIntensity: 0.85,
    fogColor: 0x8a90b8,
    fogDensity: 0.0038,
    ambient: 0.35,
    exposure: 0.95,
    envIntensity: 1.0,
  },
];

export const WEATHERS = [
  { id: 'dynamic', name: 'Dynamic', rain: -1, fogMul: 1, lightMul: 1, wetness: 0.6 },
  { id: 'clear', name: 'Clear', rain: 0, fogMul: 0.75, lightMul: 1.12, wetness: 0.35 },
  { id: 'drizzle', name: 'Drizzle', rain: 0.4, fogMul: 1.25, lightMul: 0.82, wetness: 0.8 },
  { id: 'storm', name: 'Storm', rain: 1.0, fogMul: 1.9, lightMul: 0.55, wetness: 1.0 },
];

// ---------------------------------------------------------------------------

export class Sky {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.skyIndex = 2; // Nightfall reads best with neon
    this.weatherIndex = 2; // Drizzle
    this.wetness = 0.8;
    this.rain01 = 0.4;
    this.dynamicT = 0;
    this.time = 0;

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    // Sky dome.
    this.skyMat = new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(4200, 48, 32), this.skyMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    scene.add(this.dome);

    // Sun / moon disc.
    this.glowTex = makeGlowTexture(128, 1.7);
    this.sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        fog: false,
        transparent: true,
      })
    );
    this.sunSprite.scale.setScalar(600);
    this.sunSprite.renderOrder = -999;
    scene.add(this.sunSprite);

    // Lights.
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 600;
    sc.left = -140;
    sc.right = 140;
    sc.top = 140;
    sc.bottom = -140;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0x8899cc, 0x221a26, 0.6);
    scene.add(this.hemi);

    this.ambient = new THREE.AmbientLight(0xffffff, 0.2);
    scene.add(this.ambient);

    // Neon bounce fill from the streets.
    this.fillA = new THREE.PointLight(0xff2e88, 0, 260, 2);
    this.fillB = new THREE.PointLight(0x00e5ff, 0, 260, 2);
    scene.add(this.fillA, this.fillB);

    this.fog = new THREE.FogExp2(0x080b16, 0.005);
    scene.fog = this.fog;

    this._envRT = null;
    this._cur = {
      fogColor: new THREE.Color(0x080b16),
      fogDensity: 0.005,
      sunColor: new THREE.Color(0xffffff),
      sunIntensity: 1,
      hemiSky: new THREE.Color(0x8899cc),
      hemiGround: new THREE.Color(0x221a26),
      hemiIntensity: 0.6,
      ambient: 0.2,
      exposure: 1,
      envIntensity: 1,
    };
    this._apply(true);
  }

  get sky() {
    return SKIES[this.skyIndex];
  }
  get weather() {
    return WEATHERS[this.weatherIndex];
  }

  setSky(i) {
    this.skyIndex = ((i % SKIES.length) + SKIES.length) % SKIES.length;
    this._apply(true);
  }
  cycleSky(dir = 1) {
    this.setSky(this.skyIndex + dir);
    return this.sky.name;
  }
  setWeather(i) {
    this.weatherIndex = ((i % WEATHERS.length) + WEATHERS.length) % WEATHERS.length;
    this._apply(true);
  }
  cycleWeather(dir = 1) {
    this.setWeather(this.weatherIndex + dir);
    return this.weather.name;
  }

  _apply(rebuild) {
    const s = this.sky;
    const w = this.weather;
    const lightMul = w.lightMul;
    const fogMul = w.fogMul;

    if (rebuild) {
      const tex = makeSkyTexture(s);
      if (this.skyMat.map) this.skyMat.map.dispose();
      this.skyMat.map = tex;
      this.skyMat.needsUpdate = true;

      if (this._envRT) this._envRT.dispose();
      this._envRT = this.pmrem.fromEquirectangular(tex);
      this.scene.environment = this._envRT.texture;
      this.scene.environmentIntensity = s.envIntensity;
    }

    const c = this._cur;
    c.fogColor.setHex(s.fogColor);
    c.fogDensity = s.fogDensity * fogMul;
    c.sunColor.setHex(s.sunColor);
    c.sunIntensity = s.sunIntensity * lightMul;
    c.hemiSky.setHex(s.hemiSky);
    c.hemiGround.setHex(s.hemiGround);
    c.hemiIntensity = s.hemiIntensity * lightMul;
    c.ambient = s.ambient * lightMul;
    c.exposure = s.exposure;
    c.envIntensity = s.envIntensity * (0.7 + 0.3 * lightMul);

    this.sun.color.copy(c.sunColor);
    this.sun.intensity = c.sunIntensity;
    this.hemi.color.copy(c.hemiSky);
    this.hemi.groundColor.copy(c.hemiGround);
    this.hemi.intensity = c.hemiIntensity;
    this.ambient.intensity = c.ambient;
    this.fog.color.copy(c.fogColor);
    this.fog.density = c.fogDensity;
    this.renderer.toneMappingExposure = c.exposure;
    this.scene.environmentIntensity = c.envIntensity;
    this.sunSprite.material.color.setHex(s.sunColor);
    this.sunSprite.visible = s.sunElevation > -0.02;
  }

  /** Sun direction in world space. */
  sunDirection(out = new THREE.Vector3()) {
    const s = this.sky;
    const az = (s.sunAzimuth ?? 0.5) * TAU;
    const el = s.sunElevation ?? 0.2;
    const ce = Math.cos(el);
    return out.set(Math.cos(az) * ce, Math.sin(el), Math.sin(az) * ce).normalize();
  }

  update(dt, playerPos) {
    this.time += dt;

    // Dynamic weather drifts between presets.
    if (this.weather.id === 'dynamic') {
      this.dynamicT += dt * 0.02;
      const w = (Math.sin(this.dynamicT * 1.7) + Math.sin(this.dynamicT * 0.63 + 1.3)) * 0.25 + 0.5;
      this.rain01 = clamp01(w * 1.3);
      const targetFog = lerp(0.0026, 0.0072, this.rain01);
      this.fog.density = damp(this.fog.density, targetFog, 0.6, dt);
      this.sun.intensity = damp(this.sun.intensity, this.sky.sunIntensity * lerp(1.05, 0.5, this.rain01), 0.6, dt);
      this.wetness = damp(this.wetness, 0.3 + this.rain01 * 0.7, 0.4, dt);
    } else {
      this.rain01 = this.weather.rain;
      this.wetness = damp(this.wetness, this.weather.wetness, 0.8, dt);
    }

    // Slow cloud drift.
    if (this.skyMat.map) this.skyMat.map.offset.x = (this.time * 0.0016) % 1;

    // Keep the dome and sun centred on the player.
    const dir = this.sunDirection(this._tmpDir || (this._tmpDir = new THREE.Vector3()));
    this.dome.position.copy(playerPos);
    this.sunSprite.position.copy(playerPos).addScaledVector(dir, 3000);
    this.sun.position.copy(playerPos).addScaledVector(dir, 260);
    this.sun.target.position.copy(playerPos);
    this.sun.target.updateMatrixWorld();

    // Neon bounce follows the player so the streets always feel lit.
    this.fillA.position.set(playerPos.x + 40, 14, playerPos.z + 30);
    this.fillB.position.set(playerPos.x - 45, 12, playerPos.z - 35);
    const night = this.sky.id === 'nightfall' ? 1 : this.sky.id === 'bluehour' ? 0.6 : 0.25;
    this.fillA.intensity = 900 * night;
    this.fillB.intensity = 700 * night;
  }

  dispose() {
    if (this._envRT) this._envRT.dispose();
    if (this.skyMat.map) this.skyMat.map.dispose();
    this.pmrem.dispose();
  }
}
