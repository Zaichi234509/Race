import { LOOP_A } from '../world/Layout.js';

/**
 * Four street-race events inspired by SHUTO / EDENFALL.
 * Road lines sit at: -320, -240, -160, -80, 0, 80, 160, 240, 320.
 * Outer expressway ring sits at +-LOOP_A (430) with height 8.
 */
export const EVENTS = [
  {
    id: 'neon-sprint',
    name: 'Neon Sprint',
    tier: 'ROOKIE',
    lengthKm: 1.09,
    gates: [
      { x: 0, z: 240, y: 0 },
      { x: 0, z: 160, y: 0 },
      { x: 80, z: 160, y: 0 },
      { x: 80, z: 80, y: 0 },
      { x: 160, z: 80, y: 0 },
      { x: 160, z: -80, y: 0 },
    ],
  },
  {
    id: 'tower-run',
    name: 'Tower Run',
    tier: 'CLUB',
    lengthKm: 2.29,
    gates: [
      { x: -160, z: 240, y: 0 },
      { x: -160, z: 80, y: 0 },
      { x: -80, z: 80, y: 0 },
      { x: -80, z: -80, y: 0 },
      { x: 0, z: -80, y: 0 },
      { x: 80, z: -80, y: 0 },
      { x: 160, z: -80, y: 0 },
      { x: 160, z: 80, y: 0 },
      { x: 160, z: 240, y: 0 },
      { x: 0, z: 240, y: 0 },
    ],
  },
  {
    id: 'shio-circuit',
    name: 'Shio Circuit',
    tier: 'ENDURANCE',
    lengthKm: 3.12,
    gates: [
      { x: -240, z: 240, y: 0 },
      { x: -240, z: 0, y: 0 },
      { x: -240, z: -240, y: 0 },
      { x: 0, z: -240, y: 0 },
      { x: 240, z: -240, y: 0 },
      { x: 240, z: 0, y: 0 },
      { x: 240, z: 240, y: 0 },
      { x: 80, z: 240, y: 0 },
      { x: -80, z: 240, y: 0 },
      { x: -240, z: 240, y: 0 },
    ],
  },
  {
    id: 'outer-loop',
    name: 'Outer Loop',
    tier: 'PRO',
    lengthKm: 3.60,
    gates: [
      { x: 0, z: LOOP_A, y: 8 },
      { x: 280, z: LOOP_A, y: 8 },
      { x: LOOP_A, z: 280, y: 8 },
      { x: LOOP_A, z: 0, y: 8 },
      { x: LOOP_A, z: -280, y: 8 },
      { x: 280, z: -LOOP_A, y: 8 },
      { x: 0, z: -LOOP_A, y: 8 },
      { x: -280, z: -LOOP_A, y: 8 },
      { x: -LOOP_A, z: -280, y: 8 },
      { x: -LOOP_A, z: 0, y: 8 },
      { x: -LOOP_A, z: 280, y: 8 },
      { x: -280, z: LOOP_A, y: 8 },
      { x: 0, z: LOOP_A, y: 8 },
    ],
  },
];

const STORAGE_KEY = 'shuto_edenfall_bests_v1';

export function loadBestTimes() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

export function saveBestTime(eventId, seconds) {
  const bests = loadBestTimes();
  if (!bests[eventId] || seconds < bests[eventId]) {
    bests[eventId] = seconds;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bests));
    } catch {
      // ignore storage quota errors
    }
    return true;
  }
  return false;
}
