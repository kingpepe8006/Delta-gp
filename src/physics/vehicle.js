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
    this._slopeA = {}; this._slopeB = {};
    this._tyreOpts = { abuse: 0, onKerb: false, offTrack: false, wetness: 0 };
    this.reset(0, 0, 0);
  }

  reset(s, d, speed) {
    const f = this.track.at(s, d);
    Object.assign(this, { x: f.x, z: f.z, y: f.y, heading: f.heading, v: speed, steer: 0, slip: 0, idx: f.i, s: this.track.wrapS(s), d,
      load: 0, wallTime: 0, revHold: 0, gear: 1, rpm: 0.2, energy: 1, impact: 0, scrape: false, onKerb: false, squeal: 0, drsOpen: false, braking: 0, throttle: 0, boosting: false,
      peakImpact: 0, lockup: 0, wheelspin: 0, tow: 0, dirtyAir: 0, exhaustFlash: 0, wheelSpin: 0, lonG: 0, latG: 0, ersHarvesting: false,
      shiftCut: 0, shiftWait: 0, launchMult: 1, launchTimer: 0 });
    // a flying start spawns in the right gear with matching revs
    while (this.gear < 8 && Math.abs(speed) > GEARS[this.gear] * 0.92) this.gear++;
    if (speed) this.rpm = this.#revs(Math.abs(speed));
  }

  #revs(av) {
    const lo = GEARS[this.gear - 1] * 0.62, hi = GEARS[this.gear];
    return clamp(0.22 + 0.78 * ((av - lo) / (hi - lo)), 0.18, 1.02);
  }

  /** Scales rear traction for a moment at lights-out; wheelspinBurst lights up the rear tyres. */
  applyLaunch(mult, duration, wheelspinBurst = 0) {
    this.launchMult = mult; this.launchTimer = duration;
    this.wheelspin = Math.max(this.wheelspin, clamp(wheelspinBurst, 0, 1));
  }

  /** Hardest wall hit since the last call. */
  consumeImpact() {
    const peak = this.peakImpact;
    this.peakImpact = 0;
    return peak;
  }

  drsAllowed() {
    const t = this.track;
    for (let a = 0; a <= 90; a += 15) if (Math.abs(t.k[t.index(t.wrapS(this.s + a))]) > 0.0022) return false;
    return true;
  }

  /** Fixed-timestep update. input: {steer,throttle,brake,boost,drs,shiftUp,shiftDown}; aero: {tow,dirty,wetness} */
  step(dt, input, opts = {}, aero = null) {
    dt = clamp(dt, 0, 0.05);
    const t = this.track, tyres = this.tyres;
    const { throttle, brake } = input;
    const v = this.v, av = Math.abs(v);
    this.tow = aero?.tow || 0; this.dirtyAir = aero?.dirty || 0;
    const wetness = aero?.wetness || 0;

    // Steering: gentle round the centre, quicker for hairpins, damped above ~55 m/s, quickest against a slide.
    const want = Math.sign(input.steer) * Math.abs(input.steer) ** 1.18;
    const agility = clamp(1.25 - (av - 15) * 0.4 / 40, 0.85, 1.25);
    let rate = (Math.abs(want) > Math.abs(this.steer) && want * this.steer >= 0 ? 3.6 : 7) * agility;
    if (want * this.slip > 0 && Math.abs(this.slip) > 0.01) rate *= 1.3; // slip is opposite in sign to the steer that caused it
    this.steer += clamp(want - this.steer, -rate * dt, rate * dt);

    this.shiftCut = Math.max(0, this.shiftCut - dt);
    this.shiftWait = Math.max(0, this.shiftWait - dt);
    this.exhaustFlash = Math.max(0, this.exhaustFlash - dt * 6);
    const was = this.gear;
    if (opts.manual) {
      if (this.shiftWait === 0) {
        if (input.shiftUp && this.gear < 8) this.gear++;
        else if (input.shiftDown && this.gear > 1 && av <= GEARS[this.gear - 1] * 1.06) this.gear--; // no over-revving
        if (this.gear !== was) this.shiftWait = 0.12;
      }
    } else {
      if (this.gear < 8 && av > GEARS[this.gear] * 0.97) this.gear++;
      else if (this.gear > 1 && av < GEARS[this.gear - 1] * 0.9) this.gear--;
    }
    if (this.gear > was) this.shiftCut = 0.04;
    else if (this.gear < was) this.exhaustFlash = 1;
    const hi = GEARS[this.gear];
    this.rpm += (this.#revs(av) - this.rpm) * Math.min(1, dt * 14);

    if (input.drs && !this.drsOpen && this.drsAllowed() && v > 25) this.drsOpen = true;
    if (this.drsOpen && (brake > 0.1 || Math.abs(this.steer) > 0.35 || this.load > 0.72 || !this.drsAllowed())) this.drsOpen = false;

    this.boosting = input.boost && this.energy > 0.01 && throttle > 0 && v > 5;
    this.ersHarvesting = false;
    if (this.boosting) this.energy = Math.max(0, this.energy - dt * 0.13);
    else {
      // Recharge: braking, lifting off, part throttle, and clipping at the end of long straights
      const regen = v <= 20 ? 0.012 : brake > 0.1 ? 0.18 : throttle < 0.1 ? 0.06 : throttle < 0.9 ? 0.03 : v > 85 ? 0.025 : 0.012;
      this.ersHarvesting = regen > 0.04 && this.energy < 0.99;
      this.energy = Math.min(1, this.energy + dt * regen);
    }

    // Friction circle: whatever cornering is using is not available for braking or traction.
    const cornering = Math.min(1, this.load);
    const longGrip = tyres.longGrip;

    // Brakes lock when stamped on while the tyres have little to spare: turning, or slow with little downforce.
    const locking = brake > 0.85 && av > 12 && (cornering > 0.45 || (av < 30 && longGrip < 0.97));
    if (locking) this.lockup = Math.min(1, this.lockup + dt * 2.5);
    else if (brake < 0.8) this.lockup = Math.max(0, this.lockup - dt * 6);
    else this.lockup = Math.max(0, this.lockup - dt * 2);

    // Longitudinal acceleration (m/s²)
    let a = 0, spinning = false;
    this.launchTimer = Math.max(0, this.launchTimer - dt);
    const launch = this.launchTimer > 0 ? this.launchMult : 1;
    if (v >= -0.05) {
      const deploy = 1 - 0.55 * smooth(av, 78, 95); // electric power tapers at high speed unless boosting
      const power = ICE + ELECTRIC * (this.boosting ? 1.25 : deploy);
      const grip = traction(av) * longGrip * launch * Math.sqrt(1 - 0.5 * cornering * cornering) + (this.boosting ? 1.5 : 0);
      const asked = (power / Math.max(av, 1)) * throttle;
      let drive = Math.min(grip * throttle, asked);
      // Wheelspin needs more than a pressed pedal: a loaded or worn tyre, a kerb, or a botched launch.
      spinning = throttle > 0.9 && asked > grip && av > 1 && av < 36 && (cornering > 0.55 || this.onKerb || tyres.wear > 0.55);
      if (opts.manual && av >= hi) drive = 0; // rev limiter
      if (this.shiftCut > 0) drive *= 0.3;
      if (this.scrape) drive *= 0.6; // barrier rubbing only costs traction while the car is actually scraping
      drive *= 1 - 0.1 * this.wheelspin;
      a = drive - (this.drsOpen ? DRAG_STRAIGHT : DRAG) * (1 - this.tow) * v * v - (v > 0.1 ? 0.5 : 0);
      // engine braking: lifting off at speed with high rpm slows the car noticeably
      if (v > 0.1) a -= (1 - throttle) * clamp((av - 20) / 50, 0, 1) * (0.6 + 1 * this.rpm);
      a -= brake * brakeForce(av) * longGrip * (1 - 0.12 * this.lockup) * Math.sqrt(1 - 0.55 * cornering * cornering);
    }
    this.wheelspin = spinning ? Math.min(1, this.wheelspin + dt * 2) : Math.max(0, this.wheelspin - dt * 2.5);

    // Hills: climbing loads the engine, descending stretches the braking zone. A parked car stays put.
    const yA = t.at(t.wrapS(this.s + 2), 0, this._slopeA).y, yB = t.at(t.wrapS(this.s - 2), 0, this._slopeB).y;
    if (av > 0.5 || throttle > 0) a -= 9.81 * clamp((yA - yB) / 4, -0.25, 0.25) * (v < 0 ? 0 : 1);

    // Grip budget (m/s²). Mechanical grip at low speed, downforce adds grip with v². Straight Mode and a
    // car close ahead take some of the downforce away. A rubbered-in line grips a little better.
    const downforce = (latAccel(av) - latAccel(0)) * (this.drsOpen ? 0.82 : 1) * (1 - 0.06 * this.dirtyAir);
    const offLine = Math.abs(this.d - t.line[this.idx]);
    const surface = 1.015 - 0.04 * smooth(offLine, 0.6, 4);
    const grip = (latAccel(0) + downforce) * tyres.latGrip * surface;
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
    this.lonG = a / 9.81;
    this.wheelSpin += (this.v / 0.36) * dt;

    // Yaw: limited by the minimum turning radius (4.8 m) at low speed and by the grip budget at speed.
    const maxYaw = Math.min(av / 4.8, lat / Math.max(av, 6));
    // Light braking loads the front and helps turn-in; heavy braking costs steering. Both ramp in smoothly.
    const brakeGrip = 1 + 0.04 * smooth(brake, 0.05, 0.3) * (1 - smooth(brake, 0.3, 0.6)) - 0.14 * smooth(brake, 0.45, 0.95) * smooth(av, 25, 55);
    const yaw = -this.steer * maxYaw * brakeGrip * (1 - 0.15 * this.lockup) * (v < 0 ? -1 : 1);

    this.heading = wrapAngle(this.heading + yaw * dt);
    this.latG = (av * yaw) / 9.81;

    const load = (av * Math.abs(yaw)) / lat;
    this.load = load;
    this.squeal = av > 14 ? clamp((load - 0.78) * 4, 0, 1) + (brake > 0.85 && av > 25 ? 0.4 : 0) : 0;
    if (av > 8) this.squeal = Math.min(1.4, this.squeal + 0.5 * this.lockup + 0.5 * this.wheelspin);
    // Slip builds only near the grip limit: the travel direction lags the nose by up to ~3.4°.
    // an unloaded rear under braking starts to slide a little earlier
    const edge = clamp((load - 0.8 + 0.12 * smooth(brake, 0.5, 1)) / 0.2, 0, 1);
    this.slip += (Math.sign(yaw) * (edge * 0.06 + this.wheelspin * 0.025) - this.slip) * Math.min(1, dt * 8);

    const travel = this.heading - this.slip;
    this.x += Math.sin(travel) * this.v * dt;
    this.z += Math.cos(travel) * this.v * dt;
    this.#constrain(dt);

    const o = this._tyreOpts, half = this.frame.w / 2;
    o.abuse = Math.max(this.lockup, this.wheelspin, clamp((this.load - 0.88) / 0.12, 0, 1) * 0.5);
    o.onKerb = this.onKerb; o.offTrack = Math.abs(this.d) > half - 0.9; o.wetness = wetness;
    tyres.update(dt, Math.abs(this.v), Math.min(1, this.load), o);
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
        // A shallow brush (into < 0.15) costs much less than a proper hit.
        if (fresh && this.impact > 8) this.v *= 1 - clamp(Math.abs(err) * 1.6 + into * into * 0.35, 0, 0.45) * clamp(into / 0.15, 0.35, 1);
      }
      this.wallTime = 0.12;
      this.scrape = Math.abs(this.v) > 6;
      if (this.scrape) this.v -= Math.sign(this.v) * (9 + Math.abs(this.v) * 0.12) * dt;
    }
    this.peakImpact = Math.max(this.peakImpact, this.impact);
    // look a few metres either side, so exit kerbs still rumble as the corner opens out
    const k = Math.max(Math.abs(t.k[t.index(t.wrapS(this.s - 6))]), Math.abs(t.k[this.idx]), Math.abs(t.k[t.index(t.wrapS(this.s + 6))]));
    this.onKerb = k > 0.016 && Math.abs(this.d) > f.w / 2 - 1.7;
  }
}
