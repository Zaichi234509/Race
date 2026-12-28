import * as THREE from 'three';
import { Input } from './core/Input.js';
import { AudioEngine } from './core/Audio.js';
import { CameraRig } from './core/Camera.js';
import { Sky } from './world/Sky.js';
import { City } from './world/City.js';
import { Traffic } from './world/Traffic.js';
import { Atmosphere } from './world/Atmosphere.js';
import { districtAt, ROAD_LINES, LOOP_A, HALF } from './world/Layout.js';
import { buildCar, CAR_SPECS, PAINTS } from './vehicle/CarMesh.js';
import { CarPhysics } from './vehicle/CarPhysics.js';
import { RaceManager } from './race/RaceManager.js';

const $ = (id) => document.getElementById(id);

const canvas = $('stage');
const bootEl = $('boot');
const bootFill = $('bootFill');
const bootStatus = $('bootStatus');
const titleEl = $('title');
const hudEl = $('hud');
const btnPlay = $('btnPlay');
const toastEl = $('toast');

function setBoot(pct, text) {
  if (bootFill) bootFill.style.width = `${pct}%`;
  if (bootStatus) bootStatus.textContent = text;
}

let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1900);
}

// ---------------------------------------------------------------------------
// Renderer & scene
// ---------------------------------------------------------------------------
setBoot(12, 'Initializing renderer…');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 4200);
const cameraRig = new CameraRig(camera);

const input = new Input(canvas);
const audio = new AudioEngine();

setBoot(30, 'Synthesizing sky & atmosphere…');
const sky = new Sky(renderer, scene);

setBoot(55, 'Constructing Shuto / Edenfall city…');
const city = new City(scene, renderer);
scene.add(city.group);

setBoot(74, 'Spawning traffic, rain & sky dragon…');
const traffic = new Traffic(scene, 24);
const atmosphere = new Atmosphere(scene);

// ---------------------------------------------------------------------------
// Player vehicle
// ---------------------------------------------------------------------------
setBoot(86, 'Preparing Akari R…');
const carKeys = Object.keys(CAR_SPECS);
let carIndex = 0;
let paintIndex = 0;

let playerMesh = buildCar(CAR_SPECS[carKeys[carIndex]], PAINTS[paintIndex], { detailed: true });
scene.add(playerMesh);
const playerPhys = new CarPhysics(CAR_SPECS[carKeys[carIndex]], 0, 240, Math.PI);
playerPhys.syncMesh(playerMesh, 0.016);

function rebuildPlayerCar() {
  scene.remove(playerMesh);
  const spec = CAR_SPECS[carKeys[carIndex]];
  const paint = PAINTS[paintIndex];
  playerMesh = buildCar(spec, paint, { detailed: true });
  scene.add(playerMesh);
  playerPhys.setSpec(spec);
  playerPhys.syncMesh(playerMesh, 0.016);
}

// ---------------------------------------------------------------------------
// Race manager
// ---------------------------------------------------------------------------
const race = new RaceManager(scene, audio);

// ---------------------------------------------------------------------------
// Key bindings
// ---------------------------------------------------------------------------
let started = false;
let hudHidden = false;
let autopilot = false;

input.bind('KeyC', () => {
  const m = cameraRig.cycleMode();
  showToast(`Camera: ${m.name}`);
});
input.bind('KeyL', () => {
  const s = sky.cycleSky();
  showToast(`Sky: ${s}`);
});
input.bind('KeyT', () => {
  const w = sky.cycleWeather();
  showToast(`Weather: ${w}`);
});
input.bind('KeyG', () => {
  carIndex = (carIndex + 1) % carKeys.length;
  rebuildPlayerCar();
  showToast(`Car: ${CAR_SPECS[carKeys[carIndex]].name}`);
});
input.bind('KeyV', () => {
  paintIndex = (paintIndex + 1) % PAINTS.length;
  rebuildPlayerCar();
  showToast(`Paint: ${PAINTS[paintIndex].name}`);
});
input.bind('KeyR', () => {
  if (!started) return;
  race.startRace(playerPhys);
  showToast(`${race.event.name} — GET READY`);
});
input.bind('KeyQ', () => {
  const ev = race.cycleEvent();
  showToast(`Event: ${ev.name} (${ev.tier})`);
});
input.bind('KeyX', () => {
  race.exitToFreeDrive();
  showToast('Free Drive');
});
input.bind('KeyB', () => {
  playerPhys.reset(0, 240, Math.PI, 0);
  showToast('Car reset');
});
input.bind('KeyM', () => {
  const muted = audio.toggleMute ? audio.toggleMute() : false;
  showToast(muted ? 'Audio muted' : 'Audio on');
});
input.bind('KeyH', () => {
  hudHidden = !hudHidden;
  if (hudEl) hudEl.classList.toggle('hidden', hudHidden);
});
input.bind('KeyY', () => {
  autopilot = !autopilot;
  showToast(autopilot ? 'Autopilot ON' : 'Autopilot OFF');
});
input.bind('KeyU', () => {
  renderer.render(scene, camera);
  const a = document.createElement('a');
  a.download = 'shuto-edenfall.png';
  a.href = canvas.toDataURL('image/png');
  a.click();
  showToast('Screenshot saved');
});
input.bind('KeyF', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
});

// ---------------------------------------------------------------------------
// Start button
// ---------------------------------------------------------------------------
function startGame() {
  if (started) return;
  started = true;
  titleEl?.classList.add('hidden');
  hudEl?.classList.remove('hidden');
  audio.init?.();
  showToast('Free Drive — Press R to start a race');
}
btnPlay?.addEventListener('click', startGame);
window.addEventListener('keydown', (e) => {
  if (!started && (e.code === 'Enter' || e.code === 'Space')) startGame();
});

// ---------------------------------------------------------------------------
// Touch controls (multi-touch friendly for mobile)
// ---------------------------------------------------------------------------
const touchState = { left: false, right: false, gas: false, brk: false, drift: false };
function syncTouchInput() {
  const steer = (touchState.right ? 1 : 0) - (touchState.left ? 1 : 0);
  input.setTouch?.({
    steer,
    throttle: touchState.gas ? 1 : 0,
    brake: touchState.brk ? 1 : 0,
    handbrake: touchState.drift,
  });
}
document.querySelectorAll('[data-touch]').forEach((btn) => {
  const key = btn.getAttribute('data-touch');
  if (key === 'race') {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!started) startGame();
      race.startRace(playerPhys);
      showToast(`${race.event.name} — GET READY`);
    });
    return;
  }
  if (key === 'cam') {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const m = cameraRig.cycleMode();
      showToast(`Camera: ${m.name}`);
    });
    return;
  }
  const set = (v) => {
    touchState[key] = v;
    btn.classList.toggle('active', v);
    syncTouchInput();
  };
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); set(true); });
  btn.addEventListener('pointerup', (e) => { e.preventDefault(); set(false); });
  btn.addEventListener('pointercancel', () => set(false));
  btn.addEventListener('lostpointercapture', () => set(false));
});

// ---------------------------------------------------------------------------
// Minimap renderer
// ---------------------------------------------------------------------------
const mapCanvas = $('minimap');
const mapCtx = mapCanvas ? mapCanvas.getContext('2d') : null;

function drawMinimap() {
  if (!mapCtx) return;
  const w = mapCanvas.width;
  const h = mapCanvas.height;
  const scale = w / 1020;
  const cx = w / 2;
  const cy = h / 2;

  mapCtx.clearRect(0, 0, w, h);
  mapCtx.fillStyle = 'rgba(8, 12, 22, 0.78)';
  mapCtx.fillRect(0, 0, w, h);

  // Outer expressway ring
  mapCtx.strokeStyle = 'rgba(0, 229, 255, 0.45)';
  mapCtx.lineWidth = 2.5;
  mapCtx.strokeRect(cx - LOOP_A * scale, cy - LOOP_A * scale, LOOP_A * 2 * scale, LOOP_A * 2 * scale);

  // Road grid
  mapCtx.strokeStyle = 'rgba(180, 200, 240, 0.25)';
  mapCtx.lineWidth = 1;
  for (const line of ROAD_LINES) {
    const p = cx + line * scale;
    mapCtx.beginPath();
    mapCtx.moveTo(p, cy - HALF * scale);
    mapCtx.lineTo(p, cy + HALF * scale);
    mapCtx.stroke();
    const q = cy + line * scale;
    mapCtx.beginPath();
    mapCtx.moveTo(cx - HALF * scale, q);
    mapCtx.lineTo(cx + HALF * scale, q);
    mapCtx.stroke();
  }

  // Active checkpoint gate
  if (race.state !== 'free') {
    const ev = race.event;
    const g = ev.gates[Math.min(race.gateIndex, ev.gates.length - 1)];
    mapCtx.fillStyle = '#00e5ff';
    mapCtx.beginPath();
    mapCtx.arc(cx + g.x * scale, cy + g.z * scale, 4, 0, Math.PI * 2);
    mapCtx.fill();

    // Rivals
    mapCtx.fillStyle = '#ff4d6d';
    for (const r of race.rivals) {
      mapCtx.beginPath();
      mapCtx.arc(cx + r.phys.x * scale, cy + r.phys.z * scale, 2.5, 0, Math.PI * 2);
      mapCtx.fill();
    }
  }

  // Player arrow
  const px = cx + playerPhys.x * scale;
  const py = cy + playerPhys.z * scale;
  mapCtx.save();
  mapCtx.translate(px, py);
  mapCtx.rotate(-playerPhys.heading + Math.PI);
  mapCtx.fillStyle = '#ffffff';
  mapCtx.beginPath();
  mapCtx.moveTo(0, -5);
  mapCtx.lineTo(3.5, 4);
  mapCtx.lineTo(-3.5, 4);
  mapCtx.closePath();
  mapCtx.fill();
  mapCtx.restore();
}

// ---------------------------------------------------------------------------
// HUD refs
// ---------------------------------------------------------------------------
const hudSpeed = $('hudSpeed');
const hudGear = $('hudGear');
const hudRpm = $('hudRpm');
const hudDistrict = $('hudDistrict');
const hudRaceBox = $('hudRace');
const hudEvent = $('hudEvent');
const hudTimer = $('hudTimer');
const hudGate = $('hudGate');
const hudPos = $('hudPos');
const hudCount = $('hudCount');

function updateHud() {
  if (hudSpeed) hudSpeed.textContent = String(Math.round(playerPhys.kmh)).padStart(3, '0');
  if (hudGear) hudGear.textContent = playerPhys.gear === 0 ? 'R' : String(playerPhys.gear);
  if (hudRpm) hudRpm.style.width = `${Math.round(playerPhys.rpm01 * 100)}%`;

  if (hudDistrict) {
    const d = districtAt(playerPhys.x, playerPhys.z);
    hudDistrict.textContent = d ? d.name || d.id?.toUpperCase() || 'MINATO' : 'SHUTO';
  }

  const rs = race.getHudState();
  if (hudRaceBox) hudRaceBox.classList.toggle('hidden', rs.state === 'free');
  if (hudEvent) hudEvent.textContent = `${rs.eventName} · ${rs.tier}`;
  if (hudTimer) hudTimer.textContent = rs.timeText;
  if (hudGate) hudGate.textContent = `GATE ${rs.gate}/${rs.totalGates}`;
  if (hudPos) hudPos.textContent = `P${rs.position}/${rs.totalRacers}`;
  if (hudCount) {
    hudCount.classList.toggle('hidden', rs.state !== 'countdown');
    hudCount.textContent = rs.countdown > 0 ? String(rs.countdown) : 'GO!';
  }

  drawMinimap();
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

setBoot(100, 'Ready.');
setTimeout(() => {
  bootEl?.classList.add('hidden');
  titleEl?.classList.remove('hidden');
}, 280);

let lastTime = performance.now();
let elapsed = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  elapsed += dt;

  input.update?.(dt);
  const orb = input.takeOrbit?.();
  if (orb && (orb.dx || orb.dy)) cameraRig.applyOrbit(orb.dx, orb.dy);

  // Determine driving input
  let ctrl = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  if (started) {
    if (race.state === 'countdown') {
      ctrl = { steer: 0, throttle: 0, brake: 0.6, handbrake: true };
    } else if (autopilot) {
      ctrl = {
        steer: Math.sin(elapsed * 0.45) * 0.35,
        throttle: 0.52,
        brake: 0,
        handbrake: false,
      };
    } else {
      ctrl = {
        steer: input.steer ?? 0,
        throttle: input.throttle ?? 0,
        brake: input.brake ?? 0,
        handbrake: !!input.handbrake,
      };
    }
  }

  const wet = sky.wetness ?? 0.65;
  playerPhys.step(dt, ctrl, city, wet);
  playerPhys.syncMesh(playerMesh, dt);

  race.update(dt, elapsed, playerPhys, city, wet);
  traffic.update(dt);
  sky.update?.(dt, { x: playerPhys.x, y: playerPhys.y, z: playerPhys.z });
  city.update?.(dt, elapsed, { x: playerPhys.x, y: playerPhys.y, z: playerPhys.z }, sky);
  atmosphere.update(dt, elapsed, { x: playerPhys.x, y: playerPhys.y, z: playerPhys.z }, sky.rain ?? wet * 0.7);

  if (playerPhys.lastImpact > 0.1) {
    audio.impact?.(playerPhys.lastImpact);
  }
  audio.update?.({
    rpm01: playerPhys.rpm01,
    throttle: ctrl.throttle,
    speed01: Math.min(1, playerPhys.kmh / 260),
    slip01: playerPhys.slip01,
    rain01: sky.rain ?? 0.3,
    waterfall01: 0,
    active: started,
  });

  if (started) {
    cameraRig.update(dt, elapsed, playerPhys, !!input.lookBack);
  } else {
    // Cinematic slow orbit on title screen
    const a = elapsed * 0.16;
    camera.position.set(
      playerPhys.x + Math.cos(a) * 18,
      playerPhys.y + 6.5 + Math.sin(elapsed * 0.35) * 1.2,
      playerPhys.z + Math.sin(a) * 18
    );
    camera.lookAt(playerPhys.x, playerPhys.y + 1.4, playerPhys.z);
  }

  updateHud();
  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
