import { TOP_SPEED, latAccel, wrapAngle, clamp } from '../tracks/track.js';

const GEARS = [0, 24, 34, 45, 55, 65, 74, 82, 92]; // upper speed (m/s) of each gear

export class Vehicle {
  constructor(track) {
    this.track = track;
    this.loc = {}; this.frame = {};
    this.reset(0, 0, 0);
  }

  reset(s, d, speed) {
    const f = this.track.at(s, d);
    Object.assign(this, { x: f.x, z: f.z, y: f.y, heading: f.heading, v: speed, steer: 0, slip: 0, idx: f.i, s: this.track.wrapS(s), d,
      wallTime: 0, gear: 1, rpm: 0.2, energy: 1, impact: 0, scrape: false, onKerb: false, squeal: 0, drsOpen: false, braking: 0, throttle: 0, boosting: false });
  }

  drsAllowed() {
    const t = this.track;
    for (let a = 0; a <= 90; a += 15) if (Math.abs(t.k[t.index(this.s + a)]) > 0.0022) return false;
    return true;
  }

  /** Fixed-timestep update. input: {steer,throttle,brake,boost,drs,shiftUp,shiftDown} */
  step(dt, input, opts) {
    const t = this.track;
    let { throttle, brake } = input;
    const rate = Math.abs(input.steer) > Math.abs(this.steer) && input.steer * this.steer >= 0 ? 3.6 : 7;
    this.steer += clamp(input.steer - this.steer, -rate * dt, rate * dt);
    const v = this.v, av = Math.abs(v);

    if (opts.brakeAssist > 0 && v > 8) {
      const margin = opts.brakeAssist === 2 ? 0.97 : 1.07;
      const target = t.speed[t.index(this.s + v * 0.22)] * margin;
      if (v > target) { brake = Math.max(brake, clamp((v - target) / 5, 0, 1)); throttle = 0; }
    }

    if (opts.manual) {
      if (input.shiftUp && this.gear < 8) this.gear++;
      if (input.shiftDown && this.gear > 1) this.gear--;
    } else {
      if (this.gear < 8 && av > GEARS[this.gear] * 0.97) this.gear++;
      else if (this.gear > 1 && av < GEARS[this.gear - 1] * 0.9) this.gear--;
    }
    const lo = GEARS[this.gear - 1] * 0.62, hi = GEARS[this.gear];
    this.rpm += (clamp(0.22 + 0.78 * ((av - lo) / (hi - lo)), 0.18, 1.02) - this.rpm) * Math.min(1, dt * 14);

    if (input.drs && !this.drsOpen && this.drsAllowed() && v > 25) this.drsOpen = true;
    if (this.drsOpen && (brake > 0.1 || !this.drsAllowed())) this.drsOpen = false;

    this.boosting = input.boost && this.energy > 0.01 && throttle > 0 && v > 5;
    if (this.boosting) this.energy = Math.max(0, this.energy - dt * 0.13);
    else this.energy = Math.min(1, this.energy + dt * (brake > 0.1 && v > 20 ? 0.18 : 0.012));

    let a = 0;
    if (v >= -0.05) {
      let drive = Math.min(14.5, 1000 / Math.max(av, 1)) * throttle;
      if (this.boosting) drive += Math.min(5, 210 / Math.max(av, 1));
      if (opts.manual && av >= hi) drive = 0; // rev limiter
      if (this.wallTime > 0) drive *= 0.35; // rubbing the barrier scrubs traction
      a = drive - (this.drsOpen ? 0.001 : 0.00128) * v * v - (v > 0.1 ? 0.5 : 0);
      a -= brake * (27 + 0.0028 * v * v);
    }
    let nv = v + a * dt;
    if (brake > 0.5 && v < 0.6 && throttle < 0.1) nv = Math.max(-9, v - 7 * dt); // reverse
    else if (v >= 0 && nv < 0) nv = 0;
    else if (v < 0) nv = Math.min(0, v + (throttle > 0 ? 18 : 5) * dt);
    this.v = clamp(nv, -9, TOP_SPEED + 6);
    this.braking = brake; this.throttle = throttle;

    // yaw: limited by minimum turning radius at low speed and tyre grip at high speed
    const maxYaw = Math.min(av / 6.2, latAccel(av) / Math.max(av, 6));
    let yaw = -this.steer * maxYaw * (v < 0 ? -1 : 1) * (brake > 0.6 && av > 40 ? 0.86 : 1);

    const ahead = t.at(this.s + clamp(av * 0.28, 5, 24), 0, this.frame);
    if (opts.steerAssist > 0 && v > 2) {
      const tx = ahead.x + -ahead.tz * t.line[ahead.i] * 0.6 - this.x, tz = ahead.z + ahead.tx * t.line[ahead.i] * 0.6 - this.z;
      const err = wrapAngle(Math.atan2(tx, tz) - this.heading);
      if (Math.abs(err) < 1.6) {
        const k = [0, 0.45, 0.9][opts.steerAssist] * (1 - Math.abs(this.steer) * 0.65);
        yaw += clamp(err * 3.2, -maxYaw, maxYaw) * k;
      }
    }
    yaw = clamp(yaw, -maxYaw * 1.15, maxYaw * 1.15);
    this.heading = wrapAngle(this.heading + yaw * dt);

    const load = (av * Math.abs(yaw)) / latAccel(av);
    this.squeal = av > 14 ? clamp((load - 0.78) * 4, 0, 1) + (brake > 0.85 && av > 25 ? 0.4 : 0) : 0;
    this.slip += ((yaw * clamp(load, 0, 1) * 0.07) - this.slip) * Math.min(1, dt * 8);

    this.x += Math.sin(this.heading) * this.v * dt;
    this.z += Math.cos(this.heading) * this.v * dt;
    this.#constrain(dt);
  }

  /** Walls are enforced in the track frame, so the car can never tunnel through them. */
  #constrain(dt) {
    const t = this.track, loc = t.locate(this.x, this.z, this.idx, this.loc);
    this.idx = loc.i; this.s = loc.s; this.d = loc.d;
    const f = t.at(this.s, 0, this.frame);
    this.y = f.y;
    const lim = f.w / 2 - 0.75;
    this.impact = 0; this.scrape = false;
    this.wallTime = Math.max(0, (this.wallTime || 0) - dt);
    if (Math.abs(this.d) > lim) {
      const side = Math.sign(this.d), excess = Math.abs(this.d) - lim;
      this.x += f.tz * excess * side;
      this.z -= f.tx * excess * side;
      this.d = lim * side;
      const rx = -f.tz, rz = f.tx;
      const into = (Math.sin(this.heading) * rx + Math.cos(this.heading) * rz) * side * Math.sign(this.v || 1);
      if (into > 0) {
        this.impact = into * Math.abs(this.v);
        let along = f.heading;
        if (Math.abs(wrapAngle(this.heading - along)) > Math.PI / 2) along = wrapAngle(along + Math.PI);
        const turn = wrapAngle(along - this.heading) * Math.min(1, 0.16 + into * 0.7);
        this.heading = wrapAngle(this.heading + turn);
        // cornering off the wall must always cost more than braking: speed pays for every degree the wall turns you
        this.v *= Math.max(0.45, 1 - Math.abs(turn) * 2.6 - into * into * 0.5);
      }
      this.wallTime = 0.35;
      this.scrape = Math.abs(this.v) > 6;
      if (this.scrape) this.v -= Math.sign(this.v) * (9 + Math.abs(this.v) * 0.12) * dt;
    }
    const k = t.k[this.idx];
    this.onKerb = Math.abs(k) > 0.016 && Math.abs(this.d) > f.w / 2 - 1.7;
  }
}
