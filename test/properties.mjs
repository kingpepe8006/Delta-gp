// Property tests: every gameplay bug fixed so far, checked over random states on both circuits.
// node test/properties.mjs            (SEED=123 RUNS=1000 to vary)
import fs from 'node:fs';
import assert from 'node:assert';

const root = new URL(process.env.ROOT ?? '../', import.meta.url);
const load = (p) => import(new URL(p, root));
const { Track, latAccel, clamp, wrapAngle } = await load('src/tracks/track.js');
const { Vehicle, DRAG, traction } = await load('src/physics/vehicle.js');
const { AIDriver } = await load('src/physics/ai.js');
const { Session, loadGhost } = await load('src/physics/timing.js');
const { DEFAULTS, loadSettings } = await load('src/config/defaults.js');

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const json = (p) => JSON.parse(fs.readFileSync(new URL(p, root)));
const TRACKS = ['macau', 'spa_francorchamps'].map((id) => {
  const dir = `public/tracks/${id}`, map = json(`${dir}/map.json`);
  const track = new Track({ ...map, track: Array.from({ length: map.sectors.length ?? map.sectors }, (_, i) => json(`${dir}/sectors/sector_${String(i).padStart(2, '0')}.json`)).flatMap((s) => s.track) });
  track.id = id;
  return track;
});

const SEED = Number(process.env.SEED ?? 1), RUNS = Number(process.env.RUNS ?? 300), DT = 1 / 120;
let seed = SEED;
const rnd = (a = 0, b = 1) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (list) => list[Math.floor(rnd(0, list.length - 1e-9))];
const level = () => pick(['rookie', 'pro', 'legend']);
const free = { manual: false };
const { idealLine, profile } = await load('src/tracks/idealLine.js');
for (const t of TRACKS) t.ideal = idealLine(t);
const pedals = (o) => ({ steer: 0, throttle: 0, brake: 0, boost: false, drs: false, ...o });
const roomAt = (t, s) => Math.max(0, t.w[t.index(s)] / 2 - 1.2);

/** A car somewhere random, pointing roughly along the road. */
function car(t, v = rnd(0, 85), s = rnd(0, t.length), d = 0) {
  const c = new Vehicle(t);
  c.reset(s, d, v);
  return c;
}
function rival(t, s, d = 0, v = 0, lvl = 'pro', n = Math.floor(rnd(0, 11))) {
  const a = new AIDriver(t, n, s, d, lvl);
  a.v = v;
  return a;
}
/** A stretch with room to pass: wider than 10 m for 80 m. */
function wide(t) {
  for (let k = 0; k < 5000; k++) {
    const s = rnd(0, t.length);
    let ok = true;
    for (let a = 0; a <= 80; a += 5) ok &&= t.w[t.index(s + a)] > 10.5;
    if (ok) return s;
  }
  return null;
}

let failed = 0, total = 0;
function prop(version, name, check, runs = RUNS) {
  total++;
  seed = SEED + total * 7919;
  for (let i = 0; i < runs; i++) {
    const t = TRACKS[i % TRACKS.length];
    try { check(t); } catch (e) {
      failed++;
      console.log(`FAIL [${version}] ${name} (${t.id}, run ${i}, SEED=${SEED}): ${e.message.split('\n')[0]}`);
      return;
    }
  }
  console.log(`ok   [${version}] ${name}`);
}

// ---- rival AI (1.3.0)
prop('1.3.0', 'a centred car ahead never makes the pass side flicker', (t) => {
  const s = wide(t); if (s === null) return;
  const me = rival(t, s, rnd(-1, 1), 60), slow = rival(t, s + rnd(12, 20), 0, 30);
  let side = 0, flips = 0;
  for (let k = 0; k < 60; k++) {
    slow.d = rnd(-0.5, 0.5); slow.s = t.wrapS(me.s + 14); me.v = 60;
    me.update(DT, [me, slow], 10, me.prog);
    if (me.passSide && side && me.passSide !== side) flips++;
    side = me.passSide || side;
  }
  assert(flips === 0, `${flips} side changes`);
});
prop('1.3.0', 'a car alongside is given room, even with a slower car ahead', (t) => {
  const s = wide(t); if (s === null) return;
  const sign = pick([-1, 1]), me = rival(t, s, 0, 40), beside = rival(t, s + rnd(-1, 1), sign * rnd(0.8, 2), 40), ahead = rival(t, s + 10, -sign * rnd(0, 1), 25);
  const before = Math.abs(me.d - beside.d);
  for (let k = 0; k < 30; k++) {
    beside.s = me.s; ahead.s = t.wrapS(me.s + 10); me.v = 40;
    me.update(DT, [me, beside, ahead], 10, me.prog);
  }
  assert(Math.abs(me.d - beside.d) > before, 'moved toward the car alongside');
});
prop('1.3.0', 'a pass never picks a lane that is occupied', (t) => {
  const s = wide(t); if (s === null) return;
  const me = rival(t, s, 0, 55), slow = rival(t, s + 14, 0, 30);
  const blockers = [-2.5, 2.5].map((d) => rival(t, s + rnd(5.5, 6.9), d, 55));
  me.update(DT, [me, slow, ...blockers], 10, me.prog);
  assert(me.passSide === 0, 'started a pass into a blocked lane');
});
prop('1.3.0', 'a rival never drives through a stopped car in its lane', (t) => {
  const s = rnd(0, t.length), me = rival(t, s, 0, rnd(20, 80), level()), stopped = rival(t, s + 200, 0, 0);
  for (let k = 0; k < 2400; k++) {
    stopped.d = me.d;
    me.update(DT, [me, stopped], 10, me.prog);
    let gap = t.wrapS(stopped.s - me.s); if (gap > t.length / 2) gap -= t.length;
    if (Math.abs(me.d - stopped.d) < 1.8) assert(gap > 2, `gap ${gap.toFixed(1)} m at ${me.v.toFixed(1)} m/s`);
    stopped.s = t.wrapS(s + 200);
  }
}, 40);
prop('1.3.0', 'rubber-banding changes smoothly with the gap and stops after the finish', (t) => {
  const s = rnd(0, t.length), gap = rnd(-400, 400);
  const after = (g, finished) => { const a = rival(t, s, 0, 30, 'pro', 2); a.prog = 1000; a.finishTime = finished; a.update(0.1, [a], 10, 1000 - g); return a.v; };
  assert(Math.abs(after(gap, null) - after(gap + 1, null)) < 0.05, 'speed stepped with a 1 m gap change');
  assert.strictEqual(after(gap, 100), after(0, 100));
});
prop('1.3.0', 'a stopped rival does not slide sideways', (t) => {
  const a = rival(t, rnd(0, t.length), rnd(-2, 2), 0), wall = rival(t, a.s + 5.4, a.d, 0), d = a.d;
  for (let k = 0; k < 20; k++) a.update(0.1, [a, wall], 10, a.prog);
  assert(a.v === 0 && Math.abs(a.d - d) < 1e-6, `moved ${(a.d - d).toFixed(3)} m at ${a.v} m/s`);
});
prop('1.3.0', 'rivals stay on the road, finite, at any frame time', (t) => {
  const cars = Array.from({ length: 6 }, () => rival(t, rnd(0, 60), rnd(-6, 6), rnd(0, 89), level()));
  for (let k = 0; k < 300; k++) {
    const dt = pick([0, DT, 1 / 30, 0.5, 5, -1]);
    for (const a of cars) {
      const prog = a.prog, v = a.v;
      a.update(dt, cars, 10, rnd(-300, 300));
      assert(Number.isFinite(a.x + a.z + a.v + a.d + a.heading), 'non-finite');
      assert(Math.abs(a.d) <= roomAt(t, a.s) + 1e-6, 'off the road');
      assert(a.v >= 0 && a.v < 120, `speed ${a.v}`);
      assert(a.prog - prog <= Math.max(v, a.v) * 0.1 + 1e-6, 'teleported');
    }
  }
}, 30);
prop('1.3.0', 'drag at very high speed slows a rival without breaking it', (t) => {
  const a = rival(t, rnd(0, t.length), 0, rnd(150, 400), level());
  const v = a.v;
  a.update(0.05, [a], 10, a.prog);
  assert(Number.isFinite(a.v) && a.v >= 0 && a.v <= v, `${v} -> ${a.v}`);
});
prop('1.3.0', 'any start position and unknown difficulty are accepted', (t) => {
  const s = rnd(-5, 5) * t.length, a = new AIDriver(t, 1, s, 0, 'nonsense');
  assert(a.s >= 0 && a.s < t.length);
  assert.strictEqual(a.skill, new AIDriver(t, 1, s, 0, 'pro').skill);
});

// ---- handling (1.0.1, 1.2.0, 2.1.0)
const intoWall = (t, v, angle, s = rnd(0, t.length), inset = 0.76) => {
  const side = pick([-1, 1]), c = car(t, v, s);
  const f = t.at(s);
  c.reset(s, side * (f.w / 2 - inset), v);
  c.heading = wrapAngle(f.heading - side * angle);
  return c;
};
prop('1.2.0', 'one collision costs speed once, not on every tick', (t) => {
  const c = intoWall(t, rnd(30, 70), rnd(0.3, 0.9));
  let drops = 0;
  for (let k = 0; k < 8; k++) {
    const v = c.v;
    c.step(DT, pedals({ throttle: 1 }), free);
    if (v - c.v > v * 0.04) drops++;
  }
  assert(drops <= 1, `${drops} big speed losses`);
});
prop('1.2.0', 'wall heading correction does not depend on the frame rate', (t) => {
  // gentle contact, so the once-per-hit speed penalty stays out of the comparison
  const s = rnd(0, t.length); if (Math.abs(t.k[t.index(s)]) > 0.002) return;
  const a = intoWall(t, rnd(10, 20), rnd(0.1, 0.25), s, 0.7501), b = car(t);
  Object.assign(b, { ...a, loc: {}, frame: {}, tyres: b.tyres });
  a.step(1 / 120, pedals({}), free);
  a.step(1 / 120, pedals({}), free);
  b.step(1 / 60, pedals({}), free);
  assert(Math.abs(wrapAngle(a.heading - b.heading)) < 0.012, `differs by ${wrapAngle(a.heading - b.heading).toFixed(3)} rad`);
});
prop('1.2.0', 'steering fades smoothly with brake pressure', (t) => {
  const s = rnd(0, t.length), v = rnd(30, 80), b = rnd(0, 0.99);
  const turn = (brake) => { const c = car(t, v, s); c.steer = 1; const h = c.heading; c.step(DT, pedals({ steer: 1, brake }), free); return wrapAngle(c.heading - h); };
  assert(Math.abs(turn(b) - turn(b + 0.01)) < Math.abs(turn(0)) * 0.03, `step at brake ${b.toFixed(2)}`);
});
prop('1.2.0', 'the car can turn a hairpin but never tighter than 4.8 m radius', (t) => {
  const c = car(t, rnd(3, 20)), h = c.heading;
  c.steer = 1;
  c.step(DT, pedals({ steer: 1 }), free);
  const yaw = Math.abs(wrapAngle(c.heading - h)) / DT;
  if (Math.abs(c.d) < 1) assert(yaw <= Math.abs(c.v) / 4.8 + 0.01 && (Math.abs(c.v) > 8 || yaw > Math.abs(c.v) / 6), `yaw ${yaw.toFixed(2)} at ${c.v.toFixed(1)}`);
});
prop('1.2.0', 'steering never adds grip beyond the tyres', (t) => {
  const c = car(t, rnd(15, 89)), steer = pick([-1, 1]);
  c.heading = wrapAngle(c.heading + rnd(-1.4, 1.4)); c.steer = steer;
  const h = c.heading, v = c.v;
  c.step(DT, pedals({ steer }), free);
  if (Math.abs(c.d) < 1) assert(Math.abs(wrapAngle(c.heading - h)) / DT <= (latAccel(v) * 1.05) / Math.max(v, 6) + 0.01);
});
prop('1.2.0', 'traction is only cut while actually rubbing the wall', (t) => {
  const s = rnd(0, t.length), v = rnd(10, 40);
  const a = car(t, v, s), b = car(t, v, s);
  b.wallTime = 0.12; // touched the wall a moment ago, but clear now
  for (const c of [a, b]) c.step(DT, pedals({ throttle: 1 }), free);
  assert(Math.abs(a.v - b.v) < 1e-9);
});
prop('1.2.0', 'reverse needs the brake held at a standstill', (t) => {
  const c = car(t, rnd(0, 30));
  let stoppedFor = 0;
  for (let k = 0; k < 700; k++) {
    stoppedFor = c.v === 0 ? stoppedFor + DT : 0;
    c.step(DT, pedals({ brake: 1 }), free);
    if (c.v < 0) { assert(stoppedFor > 0.3 || k === 0, `reversed after ${stoppedFor.toFixed(2)} s`); return; }
  }
}, 100);
prop('1.2.0', 'the car still steers under full braking', (t) => {
  const c = car(t, rnd(15, 85)), h = c.heading;
  c.steer = 1;
  c.step(DT, pedals({ steer: 1, brake: 1 }), free);
  if (Math.abs(c.d) < 1) assert(Math.abs(wrapAngle(c.heading - h)) > 0.0005);
});
prop('1.2.0', 'lifting off at speed slows the car', (t) => {
  const c = car(t, rnd(30, 88)), v = c.v;
  c.gear = 6; c.step(DT, pedals({}), free);
  assert(v - c.v > DRAG * v * v * DT, 'no engine braking');
});
prop('1.2.0', 'the car only slides near the grip limit', (t) => {
  const c = car(t, rnd(15, 85));
  for (let k = 0; k < 30; k++) c.step(DT, pedals({ throttle: 0.5 }), free);
  assert(Math.abs(c.slip) < 1e-6 || c.load > 0.8, `slip ${c.slip} at load ${c.load}`);
});
prop('1.0.1', 'nothing the player does can leave the circuit', (t) => {
  const c = car(t, rnd(0, 89)), opts = free;
  let input = pedals({});
  for (let k = 0; k < 1200; k++) {
    if (k % 60 === 0) input = pedals({ steer: rnd(-1, 1), throttle: pick([0, 1]), brake: pick([0, 0, 0, 1]), boost: rnd() < 0.5, drs: rnd() < 0.5 });
    c.step(DT, input, opts);
    assert(Number.isFinite(c.x + c.z + c.v + c.heading), 'non-finite');
    assert(Math.abs(c.d) <= t.at(c.s).w / 2, 'left the road');
  }
}, 60);
prop('2.1.0', 'rivals get no more than 8% extra launch grip, plus the hill', (t) => {
  const a = rival(t, rnd(0, t.length), 0, rnd(0, 40), 'legend');
  const v = a.v;
  a.update(DT, [a], 10, a.prog);
  assert(a.v - v <= (traction(v) * 1.08 + 9.81 * 0.25) * DT + 1e-9);
});

// ---- saved data (1.0.1 ghost fix and after)
prop('1.0.1', 'corrupt saved settings fall back to valid values', () => {
  const junk = () => pick([null, -1e9, 1e9, 'x', '', {}, [], true, 0.5]);
  store.set('mgp.settings', rnd() < 0.1 ? '{broken' : JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, junk()]))));
  const s = loadSettings();
  for (const k of Object.keys(DEFAULTS)) assert.strictEqual(typeof s[k], typeof DEFAULTS[k], k);
  assert(['soft', 'medium', 'hard'].includes(s.compound));
  store.clear();
});
prop('1.0.1', 'a corrupt ghost is discarded', () => {
  store.set('mgp.ghost.x', JSON.stringify({ best: pick([{ t: 'x', f: [] }, { t: 1 }, 5, 'no']), last: { t: 1, f: 'no' } }));
  const g = loadGhost('x');
  assert(!g.best && !g.last);
  store.clear();
});

// ---- no driving aids, practice line (2.3.0)
prop('2.3.0', 'the car only does what the player does', (t) => {
  const s = rnd(0, t.length), c = car(t, rnd(10, 85), s), h = c.heading, v = c.v;
  c.step(DT, pedals({}), free);
  if (Math.abs(c.d) < 1) assert(Math.abs(wrapAngle(c.heading - h)) < 1e-9 && c.v <= v + 9.81 * 0.25 * DT && c.braking === 0, 'steered, sped up or braked by itself');
});
prop('2.3.0', 'aid settings saved by older versions are ignored', () => {
  store.set('mgp.settings', JSON.stringify({ autoThrottle: true, steerAssist: 2, brakeAssist: 2 }));
  assert.deepStrictEqual(loadSettings(), DEFAULTS);
  store.clear();
}, 1);
prop('2.3.0', 'the practice line stays on the tarmac', (t) => {
  const i = Math.floor(rnd(0, t.N));
  assert(Math.abs(t.ideal.offset[i]) <= Math.min(t.w[i], t.road[i]) / 2 - 1.3, `offset ${t.ideal.offset[i]} on road ${t.road[i]}`);
});
prop('2.3.0', 'the practice line is a quicker lap than the centre of the road', (t) => {
  assert(t.ideal.time < profile(t).time * 0.95, `${t.ideal.time.toFixed(1)} s vs ${profile(t).time.toFixed(1)} s`);
}, TRACKS.length);
prop('2.3.0', 'a car following the practice line and its red zones completes a lap', (t) => {
  const line = t.ideal, c = car(t, 0, 0);
  let prog = 0, last = c.s, hits = 0, was = false;
  for (let k = 0; k < 300 / DT && prog < t.length; k++) {
    const i = t.index(c.s + 5 + c.v * 0.25), e = wrapAngle(Math.atan2(line.x[i] - c.x, line.z[i] - c.z) - c.heading);
    const v = line.v[t.index(c.s + c.v * 0.2)] * 0.95;
    c.step(DT, pedals({ steer: clamp(-e * 5, -1, 1), throttle: c.v > v ? 0 : 1, brake: clamp((c.v - v) / 4, 0, 1) }), free);
    let ds = c.s - last; if (ds < -t.length / 2) ds += t.length; if (ds > t.length / 2) ds -= t.length; last = c.s; prog += ds;
    if (c.impact > 8 && !was) hits++;
    was = c.impact > 8;
  }
  assert(prog >= t.length && hits < 5, `${(prog / t.length * 100).toFixed(0)}% done, ${hits} hard hits`);
}, TRACKS.length);
prop('2.3.0', 'after the finish the car slows without driving into the barriers', (t) => {
  const s = new Session(t, t.id, 'practice', DEFAULTS, 3);
  s.player.reset(0, rnd(-3, 3), rnd(30, 80)); // the finish line; results cover the screen about 3 s later
  s.lastS = s.player.s; s.finished = true;
  let hard = 0;
  for (let k = 0; k < 4 / DT; k++) { s.step(DT, pedals({}), DEFAULTS); if (s.player.impact > 8) hard++; }
  assert(hard === 0 && s.player.v < 60, `${hard} hard hits, ${s.player.v.toFixed(0)} m/s`);
}, 20);

// ---- tilt steering (2.3.1)
const { tiltSteer } = await load('src/ui/tilt.js');
/** deviceorientation angles for a phone turned `roll` degrees right and leaned back `lean` degrees. */
function held(roll, lean, angle) {
  const r = (roll * Math.PI) / 180, l = (lean * Math.PI) / 180, a = (angle * Math.PI) / 180;
  const right = -Math.sin(r) * Math.cos(l), top = Math.cos(r) * Math.cos(l), z = Math.sin(l);
  const x = right * Math.cos(a) + top * Math.sin(a), y = -right * Math.sin(a) + top * Math.cos(a);
  return [(Math.asin(clamp(y, -1, 1)) * 180) / Math.PI, (Math.atan2(-x, z) * 180) / Math.PI, angle];
}
prop('2.3.1', 'a level phone drives straight however far it is leaned back', () => {
  assert.strictEqual(Math.abs(tiltSteer(...held(rnd(-1.5, 1.5), rnd(0, 89), pick([0, 90, 180, 270])))), 0);
});
prop('2.3.1', 'turning the phone like a wheel steers that way, equally on both sides', () => {
  const roll = rnd(5, 60), lean = rnd(0, 60), angle = pick([90, 270]);
  const r = tiltSteer(...held(roll, lean, angle)), l = tiltSteer(...held(-roll, lean, angle));
  assert(r > 0 && Math.abs(r + l) < 1e-9, `right ${r}, left ${l}`);
  assert(tiltSteer(...held(roll + 1, lean, angle)) >= r, 'more turn gave less steering');
});
prop('2.3.1', 'tilt steering never jumps', () => {
  const roll = rnd(-40, 40), lean = rnd(0, 89), angle = pick([90, 270]);
  assert(Math.abs(tiltSteer(...held(roll, lean, angle)) - tiltSteer(...held(roll + 0.5, lean + 0.5, angle))) < 0.06);
});

// ---- racecraft (2.4.0)
const { Tyre, COMPOUNDS } = await load('src/physics/tyres.js');
const race = (t) => new Session(t, t.id, 'race', { ...DEFAULTS }, 3);
prop('2.4.0', 'tyre numbers stay in range whatever happens to them', () => {
  const y = new Tyre(pick(Object.keys(COMPOUNDS)), rnd());
  const wetness = rnd();
  for (let k = 0; k < 200; k++) {
    y.update(pick([DT, 0.1, -1, NaN, 2]), rnd(-9, 100), rnd(-1, 2), { abuse: rnd(-1, 2), onKerb: rnd() < 0.3, offTrack: rnd() < 0.3, wetness });
    assert(y.wear >= 0 && y.wear <= 1 && y.heat >= 0 && y.heat <= 1.35 && y.dirt >= 0 && y.dirt <= 1);
    assert(y.grip > 0.4 && y.grip < 1.1, `grip ${y.grip}`);
  }
}, 100);
prop('2.4.0', 'rival noses point where they are moving', (t) => {
  const a = rival(t, wide(t) ?? 0, -2, 40);
  a.react = 0; a.bias = 3; a.style = { ...a.style, wander: 0 };
  for (let k = 0; k < 40; k++) a.update(DT, [a], 10, a.prog);
  const off = wrapAngle(a.heading - t.at(a.s, a.d).heading);
  if (Math.abs(a.latVel) > 0.5) assert(Math.sign(off) === -Math.sign(a.latVel), `moving ${a.latVel.toFixed(2)}, nose ${off.toFixed(3)}`);
});
prop('2.4.0', 'five lights, an unpredictable hold, and the launch follows the revs', (t) => {
  const s = race(t), lights = [];
  assert(s.countdown >= 5.2 && s.countdown <= 6);
  const hold = rnd() < 0.5;
  let rating = null;
  while (s.countdown > 0) {
    s.step(DT, pedals({ throttle: hold ? 1 : 0 }), DEFAULTS);
    for (const e of s.events.splice(0)) { if (e.type === 'light') lights.push(e.n); if (e.type === 'launch') rating = e.rating; }
  }
  assert.strictEqual(lights.join(), '1,2,3,4,5');
  assert.strictEqual(rating, hold ? 'wheelspin' : 'bog');
}, 6);
prop('2.4.0', 'the finishing position is locked at the flag', (t) => {
  const s = race(t);
  s.finished = true; s.results = [{}, {}, { you: true }];
  s.prog = rnd(-1e4, 1e4);
  assert.strictEqual(s.position(), 3);
}, 4);
prop('2.4.0', 'a side-by-side shove leaves both cars on the road without spinning the player', (t) => {
  const s = race(t), at = rnd(0, t.length), sign = pick([-1, 1]), half = t.w[t.index(at)] / 2;
  s.countdown = 0;
  s.player.reset(at, sign * (half - 0.8), 30); s.lastS = s.player.s;
  const a = s.ai[0]; s.ai = [a]; s.field = [a, s.player];
  const h = s.player.heading;
  for (let k = 0; k < 30; k++) { a.s = s.player.s; a.d = s.player.d - sign * 1.5; a.v = 30; s.step(DT, pedals({ throttle: 1 }), DEFAULTS); }
  const lim = t.at(s.player.s).w / 2 - 0.75;
  assert(Math.abs(s.player.d) <= lim + 0.01, `player at ${s.player.d.toFixed(2)}, wall limit ${lim.toFixed(2)}`);
  assert(Math.abs(wrapAngle(s.player.heading - h)) < 0.6, 'spun');
}, 60);
prop('2.4.0', 'a rescue never drops the car onto a rival', (t) => {
  const s = race(t), at = rnd(0, t.length);
  s.countdown = 0; s.player.reset(at, rnd(-3, 3), 20);
  s.ai.forEach((a, i) => { a.s = t.wrapS(at + 200 + i * 20); });
  s.ai[0].s = t.wrapS(at + rnd(-10, 10)); s.ai[0].d = 0;
  s.rescue();
  if (t.w[t.index(at)] > 8) assert(Math.abs(s.player.d - s.ai[0].d) > 1.9 && s.ghostTimer > 0);
});

console.log(`\n${total - failed}/${total} properties hold`);
process.exit(failed ? 1 : 0);
