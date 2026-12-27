import { Vehicle } from './vehicle.js';
import { AIDriver } from './ai.js';
import { Tyre } from './tyres.js';
import { clamp, wrapAngle } from '../tracks/track.js';

// ---- personal bests and ghosts (localStorage)
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
export const loadGhost = (map) => {
  const g = read(`mgp.ghost.${map}`);
  for (const k of ['best', 'last']) if (g[k] && !(Number.isFinite(g[k].t) && Array.isArray(g[k].f) && g[k].f.every(Number.isFinite))) delete g[k];
  for (const k of ['marks', 'splits']) if (g[k] && !Array.isArray(g[k])) delete g[k];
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
const REC_CAP = 2400; // ghost samples: four minutes

export class Session {
  constructor(track, mapId, mode, settings, laps) {
    this.track = track; this.mapId = mapId; this.mode = mode; this.laps = laps;
    this.player = new Vehicle(track);
    this.ai = [];
    this.ghost = loadGhost(mapId);
    this.events = [];
    // scratch objects, so a step allocates nothing
    this._frame = {}; this._gFrame = {};
    this._aero = { tow: 0, dirty: 0, wetness: 0 };
    this.radar = { left: Infinity, right: Infinity, behind: Infinity };
    this._intervals = { ahead: null, behind: null };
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
    this.sessionBestSplits = []; this.sectorStart = 0; this.fastestLap = null;
    this.ghostTimer = 0; this.tapTimer = 0; this.hold = 0; this.lights = 0;
    this._lastPos = null; this._posWait = 0; this._wrongEmitted = false; this._tyreWarned = false;
    this.radar.left = this.radar.right = this.radar.behind = Infinity;
    // grid tyres come off blankets; flying starts are already up to temperature
    p.tyres = new Tyre(settings.compound, this.mode === 'race' ? 0.45 : this.mode === 'practice' ? 0.5 : 0.92);
    if (this.mode === 'race') {
      const slot = (k) => ({ s: -8 - k * 7.5, d: k % 2 ? 2.6 : -2.6 });
      for (let k = 0; k < 11; k++) { const g = slot(k); this.ai.push(new AIDriver(t, k, g.s, g.d, settings.difficulty)); }
      const g = slot(11);
      this.field = [...this.ai, p];
      p.reset(g.s, g.d, 0); this.prog = g.s;
      // five lights a second apart, then an unpredictable 0.2 to 1 s before they go out
      this.hold = 0.2 + Math.random() * 0.8;
      this.countdown = 5 + this.hold;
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
    dt = Math.min(Math.max(dt, 0), 0.1); // a tab switch must not skip the lights or teleport cars
    const t = this.track, p = this.player;
    if (this.countdown > 0) {
      this.countdown -= dt;
      // revs climb while the pedal is down and fall when it is lifted, so the launch can be timed
      const want = 0.25 + input.throttle * 0.75;
      p.rpm += Math.max(-1.2 * dt, Math.min(0.7 * dt, want - p.rpm));
      if (this.countdown <= 0) { this.events.push({ type: 'go' }); this.#launch(); return; }
      const lit = Math.max(0, Math.min(5, 5 - Math.ceil(this.countdown - this.hold)));
      if (lit > this.lights) { this.lights = lit; this.events.push({ type: 'light', n: lit }); }
      return;
    }
    this.clock += dt;
    this.ghostTimer = Math.max(0, this.ghostTimer - dt);
    this.tapTimer = Math.max(0, this.tapTimer - dt);
    if (this.finished) input = this.#cooldown();
    this.#air(opts);
    p.step(dt, input, opts, this._aero);

    let ds = p.s - this.lastS;
    if (ds > t.length / 2) ds -= t.length;
    if (ds < -t.length / 2) ds += t.length;
    this.lastS = p.s;
    const before = this.prog;
    this.prog += ds;
    this.#timing(before, dt);

    const field = this.field, goal = this.laps * t.length;
    for (const a of this.ai) {
      const prev = a.prog;
      a.update(dt, field, this.clock, this.prog, this._aero.wetness);
      if (a.finishTime === null && prev < goal && a.prog >= goal) a.finishTime = this.clock;
    }
    this.#contacts(dt);
    this.#racecraft(dt);
  }

  #launch() {
    const p = this.player, rpm = p.rpm;
    let rating = 'good';
    if (rpm >= 0.68 && rpm <= 0.82) { p.applyLaunch(1.12, 1.0, 0); rating = 'perfect'; }
    else if (rpm > 0.88) { p.applyLaunch(0.82, 0.8, 0.85); rating = 'wheelspin'; }
    else if (rpm < 0.55) { p.applyLaunch(0.85, 0.6, 0); rating = 'bog'; }
    this.events.push({ type: 'launch', rating });
  }

  /** Slipstream, dirty air and the blind-spot radar, from where the rivals are. */
  #air(opts) {
    const t = this.track, p = this.player, aero = this._aero, radar = this.radar;
    aero.tow = 0; aero.dirty = 0; aero.wetness = opts?.wetness || 0;
    radar.left = radar.right = radar.behind = Infinity;
    for (const a of this.ai) {
      let gap = t.wrapS(a.s - p.s);
      if (gap > t.length / 2) gap -= t.length;
      const side = a.d - p.d, off = Math.abs(side);
      if (gap > 4.5 && gap < 36 && off < 2.9) aero.tow = Math.max(aero.tow, (1 - Math.abs(gap - 14) / 24) * (1 - off / 2.9) * 0.19);
      if (gap > 3 && gap < 22 && off < 3.2) aero.dirty = Math.max(aero.dirty, (1 - (gap - 3) / 19) * (1 - off / 3.2));
      if (Math.abs(gap) <= 7) {
        const clear = Math.max(0, off - 1.9);
        if (side < 0) radar.left = Math.min(radar.left, clear); else radar.right = Math.min(radar.right, clear);
      }
      if (gap < 0 && gap >= -18) radar.behind = Math.min(radar.behind, Math.max(0, -gap - 5));
    }
  }

  /** Events for the things a driver should hear about. */
  #racecraft(dt) {
    const t = this.track, p = this.player;
    const f = t.at(p.s, 0, this._frame);
    const dot = Math.sin(p.heading) * f.tx + Math.cos(p.heading) * f.tz;
    this.wrongTime = dot < -0.25 && p.v > 4 ? this.wrongTime + dt : 0;
    const wrong = this.wrongTime > 1.5;
    if (wrong !== this._wrongEmitted) { this._wrongEmitted = wrong; this.events.push({ type: 'wrongWay', active: wrong }); }
    if (!this._tyreWarned && p.tyres.status.isCliff) { this._tyreWarned = true; this.events.push({ type: 'tyreWarn', wear: p.tyres.wear }); }
    if (this.mode !== 'race' || this.finished || this.clock <= 2) return;
    const pos = this.position();
    this._posWait = Math.max(0, this._posWait - dt);
    if (this._lastPos === null) this._lastPos = pos;
    else if (pos !== this._lastPos && this._posWait === 0) {
      this.events.push({ type: 'overtake', from: this._lastPos, to: pos });
      this._lastPos = pos;
      this._posWait = 0.5; // wheel to wheel, the order can flicker every frame
    }
  }

  /** Time gaps in seconds to the cars directly ahead and behind (null if none). Reuses one object. */
  intervals() {
    let ahead = Infinity, behind = Infinity;
    for (const a of this.ai) {
      const gap = a.prog - this.prog;
      if (gap >= 0) ahead = Math.min(ahead, gap); else behind = Math.min(behind, -gap);
    }
    const speed = Math.max(20, Math.abs(this.player.v), this.clock > 0 ? this.prog / this.clock : 0);
    this._intervals.ahead = ahead === Infinity ? null : ahead / speed;
    this._intervals.behind = behind === Infinity ? null : behind / speed;
    return this._intervals;
  }

  /** After the flag nobody is at the wheel: follow the racing line round and slow down. */
  #cooldown() {
    const t = this.track, p = this.player;
    const a = t.at(t.wrapS(p.s + 8 + Math.abs(p.v) * 0.4), 0, this._frame), x = a.x - a.tz * t.line[a.i] * 0.6, z = a.z + a.tx * t.line[a.i] * 0.6;
    const err = wrapAngle(Math.atan2(x - p.x, z - p.z) - p.heading);
    const over = p.v - Math.min(30, t.speed[t.index(t.wrapS(p.s + p.v * 0.7))] * 0.8);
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
      this.#sector(sector, this.lapTime);
    }
    const m = Math.floor(lapDist / MARK);
    if (m >= 0) {
      if (this.marks[m] === undefined) this.marks[m] = this.lapTime;
      const from = this.ghost.marks?.[m], to = this.ghost.marks?.[m + 1];
      if (from !== undefined && to !== undefined && m > 0) this.delta = this.lapTime - (from + (to - from) * (lapDist / MARK - m));
    }
    if (this.rec.length < REC_CAP * 4 && this.lapTime >= (this.rec.length / 4) * GHOST_DT) this.rec.push(Math.round(p.x * 10), Math.round(p.z * 10), Math.round(p.heading * 100), Math.round(lapDist));
    if (lapDist >= L) {
      const frac = (lapDist - L) / Math.max(1e-6, this.prog - before);
      const time = this.lapTime - Math.min(1, frac) * dt;
      this.#completeLap(time);
    }
  }

  /** A race's first lap starts from the grid, and a rescued lap is void: neither sets records. */
  get #clean() { return !(this.mode === 'race' && this.lap === 0) && !this.usedReset; }

  /** end is the time into the lap at which the sector finished. */
  #sector(n, end) {
    const sectorTime = end - (n ? this.splits[n - 1] : 0);
    const best = this.bestSplits; // end-of-sector times of the best lap on record
    const mine = n < 2 ? (best[n] === undefined ? undefined : best[n] - (best[n - 1] ?? 0))
      : this.ghost.best && best[1] !== undefined ? this.ghost.best.t - best[1] : undefined;
    const session = this.sessionBestSplits[n];
    const quicker = session === undefined || sectorTime < session;
    // purple: beats this session and the record; green: best this session; yellow: slower
    const color = !quicker ? 'yellow' : mine === undefined || sectorTime < mine ? 'purple' : 'green';
    if (this.#clean && quicker) this.sessionBestSplits[n] = sectorTime;
    this.events.push({ type: 'sector', n: n + 1, time: end, ref: n < 2 ? best[n] : this.ghost.best?.t, sectorTime, color });
  }

  #beginLap() {
    this.lapStart = this.clock;
    this.splits = []; this.rec = []; this.marks = [];
  }

  #completeLap(time) {
    const reference = this.#clean;
    if (this.splits.length === 2) this.#sector(2, time);
    if (reference && (this.fastestLap === null || time < this.fastestLap)) this.fastestLap = time;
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
    else if (this.mode === 'race' && this.lap === this.laps - 1) this.events.push({ type: 'finalLap' });
  }

  #finish() {
    this.finished = true;
    const goal = this.laps * this.track.length, mine = this.clock;
    const rows = this.ai.map((a) => ({
      name: `RIVAL ${a.n + 1}`, n: a.n,
      time: a.finishTime ?? mine + Math.max(0.25, (goal - a.prog) / Math.max(20, a.prog / Math.max(1, mine))),
    }));
    rows.push({ name: 'YOU', you: true, time: mine });
    rows.sort((a, b) => a.time - b.time);
    this.results = rows;
    this.events.push({ type: 'finish', pos: rows.findIndex((r) => r.you) + 1 });
  }

  position() {
    if (this.finished && this.results) return this.results.findIndex((r) => r.you) + 1;
    let pos = 1;
    for (const a of this.ai) if (a.finishTime !== null || a.prog > this.prog) pos++;
    return pos;
  }

  /** Keep a rival inside the walls after a shove and refresh where it is drawn. */
  #shove(a, by) {
    const t = this.track, room = Math.max(0, t.w[t.index(a.s)] / 2 - 1.2);
    a.d = Math.max(-room, Math.min(room, a.d + by));
    const at = t.at(a.s, a.d, a.pose);
    a.x = at.x; a.y = at.y; a.z = at.z;
  }

  #contacts(dt) {
    const t = this.track, p = this.player, ai = this.ai;
    for (const a of ai) {
      if (this.ghostTimer > 0) break; // just rescued: nobody can touch the car
      let gap = t.wrapS(a.s - p.s);
      if (gap > t.length / 2) gap -= t.length;
      const side = a.d - p.d;
      if (Math.abs(gap) > 5 || Math.abs(side) > 1.95) continue;
      const rel = Math.abs(p.v - a.v);
      if (Math.abs(side) > 1.0 || Math.abs(gap) < 2.5) {
        const push = (1.95 - Math.abs(side)) * (side >= 0 ? 1 : -1);
        const f = t.at(p.s, 0, this._frame);
        const lim = f.w / 2 - 0.75, d = Math.max(-lim, Math.min(lim, p.d - push * 0.5));
        p.x += -f.tz * (d - p.d); p.z += f.tx * (d - p.d); p.d = d;
        // one twitch per tap, not one per tick, or a long touch would spin the car
        if (this.tapTimer === 0) p.heading = wrapAngle(p.heading + clamp(push * 0.04, -0.06, 0.06));
        this.tapTimer = 0.4;
        this.#shove(a, push * 0.5);
      } else if (gap > 0) {
        p.v = Math.min(p.v, Math.max(0, a.v - 0.6));
        a.v += 8 * dt;
      } else {
        a.v = Math.min(a.v, Math.max(0, p.v - 0.6));
      }
      if (rel > 4) p.impact = Math.max(p.impact, rel * 0.6);
    }
    // rivals cannot drive through each other either
    for (let i = 0; i < ai.length; i++) {
      for (let j = i + 1; j < ai.length; j++) {
        const a = ai[i], b = ai[j];
        let gap = b.s - a.s;
        if (gap > t.length / 2) gap -= t.length; else if (gap < -t.length / 2) gap += t.length;
        const side = b.d - a.d;
        if (Math.abs(gap) >= 4.6 || Math.abs(side) >= 1.9) continue;
        const push = (1.9 - Math.abs(side)) * (side >= 0 ? 0.5 : -0.5) * Math.min(1, dt * 12);
        this.#shove(a, -push);
        this.#shove(b, push);
      }
    }
  }

  /** Put the car back on the centreline, facing forward. Invalidates the lap for records. */
  rescue() {
    const p = this.player, energy = p.energy;
    // the first of middle, left or right with no rival within 12 m in it
    const t = this.track, room = Math.max(0, t.w[t.index(p.s)] / 2 - 1.2);
    let lane = 0, clearest = -1;
    for (const offset of [0, -2.5, 2.5]) {
      const d = Math.max(-room, Math.min(room, offset));
      let space = Infinity;
      for (const a of this.ai) {
        let gap = t.wrapS(a.s - p.s);
        if (gap > t.length / 2) gap -= t.length;
        if (Math.abs(gap) <= 12) space = Math.min(space, Math.abs(a.d - d));
      }
      if (space > clearest) { clearest = space; lane = d; }
      if (space >= 2.4) break;
    }
    p.reset(p.s, lane, 0);
    p.energy = energy;
    this.ghostTimer = 2.5;
    this.wrongTime = 0;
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
    const s = f[a + 3] + (f[b + 3] - f[a + 3]) * k;
    out.y = this.track.at(this.track.wrapS(s), 0, this._gFrame).y;
    return out;
  }
}
