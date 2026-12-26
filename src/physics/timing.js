import { Vehicle } from './vehicle.js';
import { AIDriver } from './ai.js';
import { Tyre } from './tyres.js';
import { clamp, wrapAngle } from '../tracks/track.js';

// ---- personal bests and ghosts (localStorage)
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
export const loadGhost = (map) => {
  const g = read(`mgp.ghost.${map}`);
  for (const k of ['best', 'last']) if (g[k] && !(Number.isFinite(g[k].t) && Array.isArray(g[k].f))) delete g[k];
  return g;
};
export const saveGhost = (map, g) => { try { localStorage.setItem(`mgp.ghost.${map}`, JSON.stringify(g)); } catch { /* storage full or blocked */ } };
export const clearRecords = (map) => { try { localStorage.removeItem(`mgp.ghost.${map}`); } catch { /* blocked */ } };
export const fmtTime = (t) => {
  if (!Number.isFinite(t)) return '--:--.---';
  const ms = Math.round(t * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};

export const MODES = {
  race: { name: 'Grand Prix', sub: '3 laps · 11 rivals' },
  timed: { name: 'Time Trial', sub: 'Flying laps against the clock' },
  practice: { name: 'Practice', sub: 'Learn the circuit, free running' },
  ghost: { name: 'Ghost Run', sub: 'Race your previous laps' },
};
const MARK = 50; // metres between delta reference points
const GHOST_DT = 0.1;

export class Session {
  constructor(track, mapId, mode, settings, laps) {
    this.track = track; this.mapId = mapId; this.mode = mode; this.laps = laps;
    this.player = new Vehicle(track);
    this.ai = [];
    this.ghost = loadGhost(mapId);
    this.events = [];
    this.restart(settings);
  }

  restart(settings) {
    const t = this.track, p = this.player;
    this.clock = 0; this.lap = 0; this.lapStart = null; this.lastLap = null; this.delta = null;
    this.usedReset = false;
    this.splits = []; this.bestSplits = this.ghost.splits || [];
    this.rec = []; this.marks = []; this.finished = false; this.wrongTime = 0; this.results = null;
    this.events.length = 0;
    this.countdown = 0; this.ai = [];
    p.tyres = new Tyre(settings.compound);
    if (this.mode === 'race') {
      const slot = (k) => ({ s: -8 - k * 7.5, d: k % 2 ? 2.6 : -2.6 });
      for (let k = 0; k < 11; k++) { const g = slot(k); this.ai.push(new AIDriver(t, k, g.s, g.d, settings.difficulty)); }
      const g = slot(11);
      this.field = [...this.ai, p];
      p.reset(g.s, g.d, 0); this.prog = g.s;
      this.countdown = 6;
    } else if (this.mode === 'practice') {
      p.reset(-12, 0, 0); this.prog = -12;
      this.countdown = 0;
    } else {
      p.reset(-190, 0, 38); this.prog = -190;
    }
    this.lastS = p.s;
  }

  get racing() { return this.countdown <= 0; }
  get lapTime() { return this.lapStart === null ? 0 : this.clock - this.lapStart; }

  step(dt, input, opts) {
    const t = this.track, p = this.player;
    if (this.countdown > 0) {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      const after = Math.ceil(this.countdown);
      if (after !== before) this.events.push(this.countdown <= 0 ? { type: 'go' } : { type: 'light', n: 6 - after });
      p.rpm = 0.25 + input.throttle * 0.55;
      return;
    }
    this.clock += dt;
    if (this.finished) input = this.#cooldown();
    p.step(dt, input, opts);

    let ds = p.s - this.lastS;
    if (ds > t.length / 2) ds -= t.length;
    if (ds < -t.length / 2) ds += t.length;
    this.lastS = p.s;
    const before = this.prog;
    this.prog += ds;
    this.#timing(before, dt);

    const field = this.field;
    for (const a of this.ai) {
      const prev = a.prog;
      a.update(dt, field, this.clock, this.prog);
      const goal = this.laps * t.length;
      if (a.finishTime === null && prev < goal && a.prog >= goal) a.finishTime = this.clock;
    }
    this.#contacts(dt);

    const f = t.at(p.s);
    const dot = Math.sin(p.heading) * f.tx + Math.cos(p.heading) * f.tz;
    this.wrongTime = dot < -0.25 && p.v > 4 ? this.wrongTime + dt : 0;
  }

  /** After the flag nobody is at the wheel: follow the racing line round and slow down. */
  #cooldown() {
    const t = this.track, p = this.player;
    const a = t.at(p.s + 8 + Math.abs(p.v) * 0.4), x = a.x - a.tz * t.line[a.i] * 0.6, z = a.z + a.tx * t.line[a.i] * 0.6;
    const err = wrapAngle(Math.atan2(x - p.x, z - p.z) - p.heading);
    const over = p.v - Math.min(30, t.speed[t.index(p.s + p.v * 0.7)] * 0.8);
    return { steer: clamp(-err * 4, -1, 1), throttle: over < -3 ? 0.4 : 0, brake: clamp(over / 8, 0, 1), boost: false, drs: false };
  }

  #timing(before, dt) {
    const t = this.track, p = this.player, L = t.length;
    if (this.finished) return;
    if (this.lapStart === null) {
      // the first lap starts at the line (a race is timed from lights out)
      if (this.mode === 'race') this.lapStart = 0;
      else if (before < 0 && this.prog >= 0) this.#beginLap();
      else if (this.prog >= 0 && this.mode === 'practice') this.#beginLap();
      return;
    }
    const lapDist = this.prog - this.lap * L;
    const sector = this.splits.length;
    if (sector < 2 && lapDist >= (L * (sector + 1)) / 3) {
      this.splits.push(this.lapTime);
      this.events.push({ type: 'sector', n: sector + 1, time: this.lapTime, ref: this.bestSplits[sector] });
    }
    const m = Math.floor(lapDist / MARK);
    if (m >= 0 && this.marks[m] === undefined) {
      this.marks[m] = this.lapTime;
      const ref = this.ghost.marks?.[m];
      if (ref !== undefined && m > 1) this.delta = this.lapTime - ref;
    }
    if (this.lapTime >= this.rec.length * GHOST_DT) this.rec.push(Math.round(p.x * 10), Math.round(p.z * 10), Math.round(p.heading * 100), Math.round(lapDist));
    if (lapDist >= L) {
      const frac = (lapDist - L) / Math.max(1e-6, this.prog - before);
      const time = this.lapTime - Math.min(1, frac) * dt;
      this.#completeLap(time);
    }
  }

  #beginLap() {
    this.lapStart = this.clock;
    this.splits = []; this.rec = []; this.marks = [];
  }

  #completeLap(time) {
    // a race's first lap starts from the grid, so it never counts as a reference lap
    const reference = !(this.mode === 'race' && this.lap === 0) && !this.usedReset;
    const best = this.ghost.best;
    const isBest = reference && (!best || time < best.t);
    if (reference) {
      const run = { t: time, f: this.rec };
      this.ghost.last = run;
      if (isBest) {
        this.ghost.best = run;
        this.ghost.marks = this.marks.slice();
        this.ghost.splits = this.splits.slice();
        this.bestSplits = this.ghost.splits;
      }
      saveGhost(this.mapId, this.ghost);
    }
    this.lastLap = time;
    this.lap++;
    this.events.push({ type: 'lap', time, best: isBest, lap: this.lap });
    this.lapStart += time;
    this.splits = []; this.rec = []; this.marks = []; this.usedReset = false;
    if (this.mode === 'race' && this.lap >= this.laps) this.#finish();
  }

  #finish() {
    this.finished = true;
    const goal = this.laps * this.track.length, mine = this.clock;
    const rows = this.ai.map((a) => ({
      name: `RIVAL ${a.n + 1}`, n: a.n,
      time: a.finishTime ?? mine + Math.max(0.3, (goal - a.prog) / 55),
    }));
    rows.push({ name: 'YOU', you: true, time: mine });
    rows.sort((a, b) => a.time - b.time);
    this.results = rows;
    this.events.push({ type: 'finish', pos: rows.findIndex((r) => r.you) + 1 });
  }

  position() {
    let pos = 1;
    for (const a of this.ai) if (a.finishTime !== null || a.prog > this.prog) pos++;
    return pos;
  }

  #contacts(dt) {
    const t = this.track, p = this.player;
    for (const a of this.ai) {
      let gap = t.wrapS(a.s - p.s);
      if (gap > t.length / 2) gap -= t.length;
      const side = a.d - p.d;
      if (Math.abs(gap) > 5 || Math.abs(side) > 1.95) continue;
      const rel = Math.abs(p.v - a.v);
      if (Math.abs(side) > 1.0 || Math.abs(gap) < 2.5) {
        const push = (1.95 - Math.abs(side)) * (side >= 0 ? 1 : -1);
        const f = t.at(p.s);
        p.x -= -f.tz * push * 0.5; p.z -= f.tx * push * 0.5;
        a.d += push * 0.5;
      } else if (gap > 0) {
        p.v = Math.min(p.v, Math.max(0, a.v - 0.6));
        a.v += 8 * dt;
      } else {
        a.v = Math.min(a.v, Math.max(0, p.v - 0.6));
      }
      if (rel > 4) p.impact = Math.max(p.impact, rel * 0.6);
    }
  }

  /** Put the car back on the centreline, facing forward. Invalidates the lap for records. */
  rescue() {
    const p = this.player, energy = p.energy;
    p.reset(p.s, 0, 0);
    p.energy = energy;
    this.usedReset = this.mode !== 'practice';
  }

  /** Pose of a recorded ghost at the current lap time. */
  ghostPose(run, out) {
    if (!run || this.lapStart === null || !run.f.length) return null;
    const idx = this.lapTime / GHOST_DT, i = Math.floor(idx), n = run.f.length / 4;
    if (i >= n - 1) return null;
    const a = i * 4, b = a + 4, k = idx - i, f = run.f;
    out.x = (f[a] + (f[b] - f[a]) * k) / 10;
    out.z = (f[a + 1] + (f[b + 1] - f[a + 1]) * k) / 10;
    const h0 = f[a + 2] / 100, h1 = f[b + 2] / 100;
    out.heading = h0 + Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)) * k;
    out.y = this.track.at(f[a + 3]).y;
    return out;
  }
}
