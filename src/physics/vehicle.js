import { TOP_SPEED, latAccel, wrapAngle, clamp } from '../tracks/track.js';
import { Tyre } from './tyres.js';

const GEARS = [0, 24, 34, 45, 55, 65, 74, 82, 92]; // upper speed (m/s) of each gear
const STEP_HZ = 120; // the fixed physics step; wall correction is scaled from it so it stays dt-independent

// 2026 car. Acceleration, braking and top speed are tuned to published reference figures; CoG height and
// tyre behaviour are estimates, because teams do not publish them.
const WHEELBASE = 3.4, COG_HEIGHT = 0.3; // metres
export const DRAG = 0.00119, DRAG_STRAIGHT = 0.001; // cornering wing setting and Straight Mode
export const traction = (v) => 10.8 + 0.0012 * v * v; // rear tyres; downforce helps as speed rises
export const brakeForce = (v) => 17 + 0.0022 * v * v;
const ICE = 540, ELECTRIC = 540; // power per unit mass (W/kg), about a 50/50 split

/** Smooth 0→1 ramp between a and b (no step-function snaps). */
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Vehicle {
  constructor(track) {
    this.track = track;
    this.loc = {}; this.frame = {};
    this.tyres = new Tyre('medium'); // kept through a rescue; a new run fits a fresh set
    this.reset(0, 0, 0);
  }

  reset(s, d, speed) {
    const f = this.track.at(s, d);
    Object.assign(this, { x: f.x, z: f.z, y: f.y, heading: f.heading, v: speed, steer: 0, slip: 0, idx: f.i, s: this.track.wrapS(s), d,
      load: 0, wallTime: 0, revHold: 0, gear: 1, rpm: 0.2, energy: 1, impact: 0, scrape: false, onKerb: false, squeal: 0, drsOpen: false, braking: 0, throttle: 0, boosting: false, brakeCue: false });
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
    const v = this.v, av = Math.abs(v);

    // Steering rate: quicker for hairpins, more damped above ~55 m/s so straights stay calm.
    const agility = clamp(1.25 - (av - 15) * 0.4 / 40, 0.85, 1.25);
    const rate = (Math.abs(input.steer) > Math.abs(this.steer) && input.steer * this.steer >= 0 ? 3.6 : 7) * agility;
    this.steer += clamp(input.steer - this.steer, -rate * dt, rate * dt);

    // With braking assist off, the HUD says when to brake, early enough for a person to react.
    this.brakeCue = !opts.brakeAssist && v > 22 && v > t.speed[t.index(this.s + v * 0.75)] * 1.02;
    if (opts.brakeAssist > 0 && v > 8) {
      const margin = opts.brakeAssist === 2 ? 0.9 : 1.07;
      const target = t.speed[t.index(this.s + v * 0.22)] * margin * Math.min(1, Math.sqrt(this.tyres.grip)); // brake earlier on poor tyres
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
    else {
      // Recharge: braking, lifting off, part throttle, and clipping at the end of long straights
      const regen = v <= 20 ? 0.012 : brake > 0.1 ? 0.18 : throttle < 0.1 ? 0.06 : throttle < 0.9 ? 0.03 : v > 85 ? 0.025 : 0.012;
      this.energy = Math.min(1, this.energy + dt * regen);
    }

    this.tyres.update(dt, av, Math.min(1, this.load));
    const tyre = this.tyres.grip;
    // Friction circle: whatever cornering is using is not available for braking or traction.
    const cornering = Math.min(1, this.load);

    // Longitudinal acceleration (m/s²)
    let a = 0;
    if (v >= -0.05) {
      const deploy = 1 - 0.55 * smooth(av, 78, 95); // electric power tapers at high speed unless boosting
      const power = ICE + ELECTRIC * (this.boosting ? 1.25 : deploy);
      const grip = traction(av) * tyre * Math.sqrt(1 - 0.5 * cornering * cornering) + (this.boosting ? 1.5 : 0);
      let drive = Math.min(grip, power / Math.max(av, 1)) * throttle;
      if (opts.manual && av >= hi) drive = 0; // rev limiter
      if (this.scrape) drive *= 0.6; // barrier rubbing only costs traction while the car is actually scraping
      a = drive - (this.drsOpen ? DRAG_STRAIGHT : DRAG) * v * v - (v > 0.1 ? 0.5 : 0);
      // engine braking: lifting off at speed with high rpm slows the car noticeably
      if (v > 0.1) a -= (1 - throttle) * clamp((av - 20) / 50, 0, 1) * (0.6 + 1 * this.rpm);
      a -= brake * brakeForce(av) * tyre * Math.sqrt(1 - 0.55 * cornering * cornering);
    }

    // Grip budget (m/s²). Mechanical grip at low speed, downforce adds grip with v²,
    // and a sliver is lost on kerbs. Longitudinal use (|a|) takes its share off the
    // lateral budget (traction circle) but never more than 15%, so steering stays alive.
    const grip = latAccel(av) * tyre; // mechanical base plus downforce, which grows with v²
    const used = clamp(Math.abs(a) / (grip * 1.4), 0, 1);
    // Load transfer: the harder the car pitches, the more unevenly the tyres share the load.
    const transfer = clamp((Math.abs(a) * COG_HEIGHT) / (WHEELBASE * 9.81), 0, 0.4);
    const lat = grip * (this.onKerb ? 0.95 : 1) * (0.82 + 0.18 * Math.sqrt(1 - used * used)) * (1 - 0.06 * transfer);

    // Longitudinal integration. Reverse engages only after holding brake at a stop, then persists while reversing.
    let nv = v + a * dt;
    const pressing = brake > 0.5 && throttle < 0.1;
    this.revHold = pressing && av <= 0.05 ? this.revHold + dt : 0;
    if (pressing && (this.revHold > 0.35 || v < -0.05)) nv = Math.max(-9, v - 7 * dt);
    else if (v >= 0 && nv < 0) nv = 0;
    else if (v < 0) nv = Math.min(0, v + (throttle > 0 ? 18 : 5) * dt);
    this.v = clamp(nv, -9, TOP_SPEED + 11);
    this.braking = brake; this.throttle = throttle;

    // Yaw: limited by the minimum turning radius (4.8 m) at low speed and by the grip budget at speed.
    const maxYaw = Math.min(av / 4.8, lat / Math.max(av, 6));
    // Light braking loads the front and helps turn-in; heavy braking costs steering. Both ramp in smoothly.
    const brakeGrip = 1 + 0.04 * smooth(brake, 0.05, 0.3) * (1 - smooth(brake, 0.3, 0.6)) - 0.14 * smooth(brake, 0.45, 0.95) * smooth(av, 25, 55);
    let yaw = -this.steer * maxYaw * brakeGrip * (v < 0 ? -1 : 1);

    const ahead = t.at(this.s + clamp(av * (opts.steerAssist === 2 ? 0.4 : 0.28), 5, 34), 0, this.frame);
    if (opts.steerAssist > 0 && v > 2) {
      const tx = ahead.x + -ahead.tz * t.line[ahead.i] * 0.6 - this.x, tz = ahead.z + ahead.tx * t.line[ahead.i] * 0.6 - this.z;
      const err = wrapAngle(Math.atan2(tx, tz) - this.heading);
      if (Math.abs(err) < 1.6) {
        const k = [0, 0.45, 2][opts.steerAssist] * (1 - Math.abs(this.steer) * 0.65);
        yaw += clamp(err * 3.2, -maxYaw, maxYaw) * k;
      }
    }
    // Assist can steer, but never beyond what the tyres can physically give.
    yaw = clamp(yaw, -maxYaw, maxYaw);
    this.heading = wrapAngle(this.heading + yaw * dt);

    const load = (av * Math.abs(yaw)) / lat;
    this.load = load;
    this.squeal = av > 14 ? clamp((load - 0.78) * 4, 0, 1) + (brake > 0.85 && av > 25 ? 0.4 : 0) : 0;
    // Slip builds only near the grip limit: the travel direction lags the nose by up to ~3.4°.
    // an unloaded rear under braking starts to slide a little earlier
    const edge = clamp((load - 0.8 + 0.12 * smooth(brake, 0.5, 1)) / 0.2, 0, 1);
    this.slip += (Math.sign(yaw) * edge * 0.06 - this.slip) * Math.min(1, dt * 8);

    const travel = this.heading - this.slip;
    this.x += Math.sin(travel) * this.v * dt;
    this.z += Math.cos(travel) * this.v * dt;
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
    const fresh = !(this.wallTime > 0); // first contact of this collision (no contact in the last 0.12 s)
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
        const err = wrapAngle(along - this.heading);
        // Steering the nose back along the wall happens every tick, scaled to dt so it stays frame-rate independent.
        const w = 1 - Math.pow(1 - Math.min(1, 0.16 + into * 0.7), dt * STEP_HZ);
        this.heading = wrapAngle(this.heading + err * w);
        // Speed is lost once per collision, and only on a hard hit. Rubbing afterwards costs speed through scrape friction alone.
        if (fresh && this.impact > 8) this.v *= 1 - clamp(Math.abs(err) * 1.6 + into * into * 0.35, 0, 0.45);
      }
      this.wallTime = 0.12;
      this.scrape = Math.abs(this.v) > 6;
      if (this.scrape) this.v -= Math.sign(this.v) * (9 + Math.abs(this.v) * 0.12) * dt;
    }
    const k = t.k[this.idx];
    this.onKerb = Math.abs(k) > 0.016 && Math.abs(this.d) > f.w / 2 - 1.7;
  }
}
