// Headless gameplay test: node test/sim.mjs
import fs from 'node:fs';
import assert from 'node:assert';
import { Track, wrapAngle, clamp } from '../src/tracks/track.js';
import { Session, fmtTime } from '../src/physics/timing.js';
import { DEFAULTS } from '../src/config/defaults.js';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const json = (p) => JSON.parse(fs.readFileSync(new URL(`../public/tracks/macau/${p}`, import.meta.url)));
const map = json('map.json');
const sectors = Array.from({ length: map.sectors }, (_, i) => json(`sectors/sector_${String(i).padStart(2, '0')}.json`));
const track = new Track({ ...map, track: sectors.flatMap((s) => s.track) });
const DT = 1 / 120;
const idle = { steer: 0, throttle: 1, brake: 0, boost: false, drs: false };

function pilot(p) {
  const a = track.at(p.s + clamp(p.v * 0.3, 7, 28));
  const i = a.i, x = a.x - a.tz * track.line[i], z = a.z + a.tx * track.line[i];
  const err = wrapAngle(Math.atan2(x - p.x, z - p.z) - p.heading);
  return { ...idle, steer: clamp(-err * 3, -1, 1), boost: true, drs: true };
}

function run(mode, controls, opts, seconds, stopWhen) {
  const s = new Session(track, 'macau', mode, { ...DEFAULTS, ...opts }, 3);
  const stats = { s, laps: [], walls: 0, minV: 999, maxV: 0, stuck: 0 };
  let still = 0;
  for (let k = 0; k < seconds / DT; k++) {
    s.step(DT, typeof controls === 'function' ? controls(s.player) : controls, { ...DEFAULTS, ...opts });
    const p = s.player;
    assert(Number.isFinite(p.x + p.z + p.v + p.heading), 'non-finite state');
    assert(Math.abs(p.d) <= track.at(p.s).w / 2, 'car left the road');
    if (p.impact > 3) stats.walls++;
    if (s.racing && s.clock > 8) { stats.minV = Math.min(stats.minV, p.v); stats.maxV = Math.max(stats.maxV, p.v); }
    still = s.racing && Math.abs(p.v) < 1 ? still + DT : 0;
    stats.stuck = Math.max(stats.stuck, still);
    for (const e of s.events.splice(0)) if (e.type === 'lap') stats.laps.push(e.time);
    if (stopWhen?.(s)) break;
  }
  return stats;
}
const show = (name, r) => console.log(name.padEnd(26), 'laps', r.laps.map(fmtTime).join(' '), '| wall hits', r.walls, '| kmh', Math.round(r.minV * 3.6), '-', Math.round(r.maxV * 3.6), '| stuck', r.stuck.toFixed(1), 's');

console.log('length', track.length.toFixed(0));
const t = run('timed', pilot, { brakeAssist: 2, steerAssist: 1 }, 600, (s) => s.lap >= 2); show('time trial (pilot)', t);
assert(t.laps.length >= 2 && t.stuck < 2);
assert(t.s.ghost.best && t.s.ghost.last, 'ghost saved');
console.log('ghost bytes', store.get('mgp.ghost.macau').length);
const g = run('ghost', pilot, { brakeAssist: 2 }, 300, (s) => s.lap >= 1); show('ghost run', g);
assert(g.laps.length === 1);
show('touch player: no steering', run('timed', idle, { brakeAssist: 2, steerAssist: 2 }, 400, (s) => s.lap >= 1));
const braking = (margin) => (p) => { const c = pilot(p), v = track.speed[track.index(p.s + p.v * 0.2)] * margin; return p.v > v ? { ...c, throttle: 0, brake: clamp((p.v - v) / 5, 0, 1), boost: false } : c; };
for (const m of [1.0, 1.15, 1.3]) show(`skilled driver x${m}`, run('practice', braking(m), { brakeAssist: 0, steerAssist: 0 }, 250, (s) => s.lap >= 1));
show('assists off, pilot', run('practice', pilot, { brakeAssist: 0, steerAssist: 0 }, 200, (s) => s.lap >= 1));
for (const difficulty of ['rookie', 'pro', 'legend']) {
  const r = run('race', pilot, { brakeAssist: 1, difficulty }, 800, (s) => s.finished);
  show(`race ${difficulty}`, r);
  assert(r.s.finished, 'race finished');
  console.log('   finishing P' + (r.s.results.findIndex((x) => x.you) + 1), 'rival times', r.s.ai.map((a) => (a.finishTime ? a.finishTime.toFixed(0) : 'dnf@' + (a.prog / track.length).toFixed(2))).join(' '));
}
// full-throttle into walls with random steering must never escape the circuit
let seed = 3;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let steer = 0, n = 0;
show('chaos', run('practice', () => { if (n++ % 90 === 0) steer = rnd() * 2 - 1; return { ...idle, steer, brake: rnd() < 0.02 ? 1 : 0, boost: true }; }, { brakeAssist: 0, steerAssist: 0 }, 400));
console.log('OK');
