import { PRESETS } from './presets.js';

export const DEFAULTS = {
  quality: 'balanced', fps: 60, resScale: 1, fov: 62, shake: true, master: 0.8, engine: 0.8, sfx: 0.8,
  steering: 'buttons', sensitivity: 1, autoThrottle: true, steerAssist: 2, brakeAssist: 2, manual: false,
  haptics: true, camera: 0, difficulty: 'pro', compound: 'medium', livery: 0, time: 'day', minimap: true,
};
// One menu choice sets all three driving aids. Settings can still change each one separately.
export const AIDS = {
  easy: { autoThrottle: true, steerAssist: 2, brakeAssist: 2 },
  standard: { autoThrottle: true, steerAssist: 1, brakeAssist: 1 },
  pro: { autoThrottle: false, steerAssist: 0, brakeAssist: 0 },
};
export const aidsOf = (s) => Object.keys(AIDS).find((k) => Object.entries(AIDS[k]).every(([key, v]) => s[key] === v)) ?? 'custom';

const RANGES = { resScale: [0.5, 1], fov: [50, 78], master: [0, 1], engine: [0, 1], sfx: [0, 1], sensitivity: [0.5, 1.5], camera: [0, 3], livery: [0, 7], steerAssist: [0, 2], brakeAssist: [0, 2] };
const CHOICES = { quality: Object.keys(PRESETS), fps: [30, 60], steering: ['buttons', 'slider', 'tilt'], difficulty: ['rookie', 'pro', 'legend'], compound: ['soft', 'medium', 'hard'], time: ['day', 'dusk', 'night'] };

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

export function loadSettings() {
  const raw = read('mgp.settings'), out = { ...DEFAULTS };
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const v = raw[k];
    if (typeof v !== typeof def) continue;
    if (CHOICES[k] && !CHOICES[k].includes(v)) continue;
    out[k] = RANGES[k] ? Math.min(RANGES[k][1], Math.max(RANGES[k][0], v)) : v;
  }
  return out;
}
export const saveSettings = (s) => write('mgp.settings', s);
