import { clamp, latAccel } from '../tracks/track.js';
import { DRAG, DRAG_STRAIGHT, traction } from './vehicle.js';
import { Tyre } from './tyres.js';

export const DIFFICULTY = { rookie: 0.96, pro: 1.06, legend: 1.15 };

const GRIP_MARGIN = 0.935;  // rivals do not model tyre warm-up or load transfer, so hold them back to match
const PASS_OFFSET = 2.5;   // lateral distance from the car being passed
const SIDE_OFFSET = 2.4;   // lateral clearance kept from a car alongside
const PASS_DEADZONE = 0.6; // |threat.d| below this = centred, so the pass side is kept by relative position
const PASS_MEMORY = 1.2;   // seconds a chosen pass side is held
const SLIPSTREAM = 0.19;   // most drag saved tucked in behind another car
const LOOKAHEAD = [25, 60, 110, 160]; // metres scanned for braking zones
const STRAIGHT = 0.0022;   // curvature below this counts as straight
const DEFEND = 1.6;        // metres of the one defensive move

// Driving styles, adapted from Crestline GP: how hard each rival brakes (m/s²), how much corner speed it
// carries, which side it prefers to pass, how far it wanders from the line, and the tyres it starts on.
const STYLES = [
  { name: 'late braker', brake: 27, corner: 1.0, side: 1, wander: 0.2, tyre: 'soft' },
  { name: 'smooth', brake: 22, corner: 1.012, side: -1, wander: 0.1, tyre: 'medium' },
  { name: 'aggressive', brake: 26, corner: 1.006, side: 1, wander: 0.45, tyre: 'soft' },
  { name: 'conservative', brake: 21, corner: 0.99, side: -1, wander: 0.15, tyre: 'hard' },
];

export class AIDriver {
  constructor(track, n, s, d, level) {
    this.track = track;
    this.n = n;
    this.s = track.wrapS(s);
    this.prog = s; // signed grid offset, kept for race progress
    this.d = d; this.v = 0;
    this.x = 0; this.y = 0; this.z = 0; this.heading = 0;
    const an = Math.abs(n);
    this.skill = (DIFFICULTY[level] ?? DIFFICULTY.pro) * Math.max(0.85, 1.035 - an * 0.008);
    this.react = 0.15 + ((an * 37) % 11) * 0.03;
    this.bias = (((an * 53) % 9) - 4) * 0.12;
    this.style = STYLES[an % STYLES.length];
    this.tyres = new Tyre(this.style.tyre, 0.45); // same blanket warmth as the player's grid set
    this.clock = an * 1.7; // offsets each rival's wander
    this.finishTime = null;
    this.pose = {};
    this.passSide = 0; // -1 / +1 while a pass direction is being held
    this.passTimer = 0;
    this.prevD = d; this.latVel = 0;
    this.energy = 1; this.drsOpen = false; this.boosting = false;
    this.throttle = 0; this.braking = 0; this.steer = 0; this.wheelSpin = 0;
    this.defendTimer = 0; this.defendHold = 0; this.defendLane = 0;
    this.mistakeTimer = 0; this.mistakeWait = 6 + (an % 7) * 2; this.lockingUp = false;
    this.seed = 1 + ((an + 1) * 7919) % 2147483646; // repeatable per-driver randomness
    this.launchGrip = 0.92 + 0.16 * this.#random();
    this._tyreOpts = { abuse: 0, wetness: 0 };
    this.update(0, [], 0, 0);
  }

  #random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** Sharpest curvature (signed) between s+from and s+to. */
  #bend(from, to) {
    const t = this.track;
    let k = 0;
    for (let a = from; a <= to; a += 15) {
      const c = t.k[t.index(t.wrapS(this.s + a))];
      if (Math.abs(c) > Math.abs(k)) k = c;
    }
    return k;
  }

  update(dt, cars, raceTime, playerProg, wetness = 0) {
    dt = Math.min(Math.max(dt, 0), 0.1); // a frame hiccup must not teleport the car
    const t = this.track, L = t.length;
    const i = t.index(this.s);
    const room = Math.max(0, t.w[i] / 2 - 1.2);
    this.passTimer = Math.max(0, this.passTimer - dt);
    this.defendTimer = Math.max(0, this.defendTimer - dt);
    this.defendHold = Math.max(0, this.defendHold - dt);
    this.mistakeTimer = Math.max(0, this.mistakeTimer - dt);
    this.mistakeWait = Math.max(0, this.mistakeWait - dt);
    this.clock += dt;
    const load = Math.min(1, Math.abs(t.k[i]) * this.v * this.v / latAccel(this.v));
    this._tyreOpts.abuse = this.lockingUp && this.mistakeTimer > 0 ? 0.6 : 0;
    this._tyreOpts.wetness = wetness;
    this.tyres.update(dt, this.v, load, this._tyreOpts);

    // Rubber-banding ramps linearly across the thresholds, so the car never surges when it hovers near one.
    let rubber = 1;
    if (this.finishTime === null && this.prog >= 150) { // no help on the run to the first corner
      const gapToPlayer = this.prog - playerProg;
      rubber = 1 + 0.035 * clamp((-gapToPlayer - 160) / 40, 0, 1) - 0.035 * clamp((gapToPlayer - 200) / 40, 0, 1);
    }

    // harder braking with downforce, less of it on tired or cold tyres
    const effectiveBrake = this.style.brake * (0.76 + 0.00008 * this.v * this.v) * Math.sqrt(this.tyres.longGrip);
    const pace = this.skill * rubber * GRIP_MARGIN * this.style.corner * Math.sqrt(this.tyres.latGrip);
    let target = t.speed[t.index(t.wrapS(this.s + this.v * 0.12))] * pace;
    for (const dist of LOOKAHEAD) {
      const ahead = t.speed[t.index(t.wrapS(this.s + dist))] * pace;
      target = Math.min(target, Math.sqrt(ahead * ahead + 2 * effectiveBrake * dist));
    }
    if (this.finishTime !== null) target = Math.min(target, 40);
    // the weave fades out in real corners and on narrow road
    const calm = t.w[i] < 10 ? 0 : 1 - clamp((Math.abs(t.k[i]) - 0.004) / 0.006, 0, 1);
    let lane = t.line[t.index(t.wrapS(this.s + 8))] + this.bias + Math.sin(this.clock * 0.3) * this.style.wander * calm;
    let tow = 0; // drag saved by following closely

    // One pass over the traffic. Tracks the closest forward threat, the braking limit from every car
    // in the braking zone, and the side-by-side neighbours that need lateral clearance.
    let threat = null, threatGap = Infinity, brakeTarget = Infinity;
    let chaser = null, attack = false, defend = false, pressured = false;
    let avoidSum = 0, avoidN = 0;
    for (const o of cars) {
      if (o === this) continue;
      let gap = t.wrapS(o.s - this.s);
      if (gap > L / 2) gap -= L;
      const side = this.d - o.d;
      if (gap > 4.5 && gap < 36 && Math.abs(side) < 2.9) tow = Math.max(tow, (1 - Math.abs(gap - 14) / 24) * (1 - Math.abs(side) / 2.9) * SLIPSTREAM);
      const dv = Math.max(0, this.v - o.v);
      // planned with the low-speed figure: downforce braking fades as the car slows, so today's would be too late
      const stopDist = dv * dv / (2 * this.style.brake * 0.76 * Math.sqrt(this.tyres.longGrip));
      if (gap > 4 && gap < 35 && Math.abs(side) < 3.2) attack = true;
      if (gap < -4 && gap > -25) defend = true;
      if (gap < 0 && gap > -12) pressured = true;
      if (gap < -4 && gap > -28 && o.v > this.v + 1.5) chaser = o;
      if (gap > 0 && gap < 6 + this.v * 0.22 + stopDist && Math.abs(side) < 2.3 && gap < threatGap) {
        threat = o; threatGap = gap;
      }
      if (gap > 0 && gap < 6 + stopDist && Math.abs(side) < 2.1) {
        brakeTarget = Math.min(brakeTarget, Math.max(0, o.v - (gap < 5.6 ? 3 : 0)));
      }
      if (Math.abs(gap) < 5.2 && Math.abs(side) < 2.6) {
        avoidSum += o.d + (side >= 0 ? SIDE_OFFSET : -SIDE_OFFSET);
        avoidN++;
      }
    }
    target = Math.min(target, brakeTarget);

    // Side-by-side clearance takes priority over passing. Otherwise try to pass the closest threat.
    if (avoidN > 0) {
      lane = avoidSum / avoidN;
      this.passTimer = 0;
    } else if (threat) {
      const passLane = this.#passLane(threat, cars, room, t.w[i]);
      if (passLane !== null) lane = passLane;
    } else if (chaser && this.defendTimer === 0 && (this.style.name === 'aggressive' || this.style.name === 'late braker')) {
      // one move toward the inside of the next corner, then hold it: never a weave
      const k = this.#bend(20, 110);
      if (Math.abs(k) > 0.006) {
        const cand = clamp(lane - Math.sign(k) * DEFEND, -room, room);
        if (this.#laneClear(cand, cars)) { this.defendLane = cand; this.defendHold = 2; this.defendTimer = 3.5; }
      }
    }
    if (avoidN === 0 && !threat && this.defendHold > 0) lane = this.defendLane;

    // an occasional small mistake under pressure or on worn tyres
    if (this.mistakeWait === 0 && this.finishTime === null && (pressured || this.tyres.wear > 0.55) && this.v > 25) {
      this.mistakeTimer = 0.45;
      this.mistakeWait = 12 + this.#random() * 10;
      this.lockingUp = this.#random() < 0.5;
    }
    if (this.mistakeTimer > 0) {
      if (this.lockingUp) target *= 0.94;
      else lane += Math.sign(this.#bend(0, 30)) * 0.85; // run wide: toward the outside
    }

    const straight = Math.abs(this.#bend(0, 75)) < STRAIGHT;
    let throttle = 0, braking = 0;
    this.boosting = false;
    this.drsOpen = false;
    if (raceTime >= this.react) {
      const slowing = target < this.v - 0.5;
      this.drsOpen = straight && this.v > 30 && !slowing;
      this.boosting = straight && !slowing && this.energy > 0.25 && (attack || defend);
      // the same traction, power and drag as the player, with a small edge or deficit for skill
      const launch = raceTime < this.react + 1.6 ? this.launchGrip : 1;
      const power = (820 + 180 * this.skill) * (this.boosting ? 1.18 : 1);
      const slope = (t.at(t.wrapS(this.s + 2), 0, this.pose).y - t.at(t.wrapS(this.s - 2), 0, this.pose).y) / 4;
      const rawUp = Math.min(traction(this.v) * launch, power / Math.max(this.v, 1))
        - (this.drsOpen ? DRAG_STRAIGHT : DRAG) * (1 - tow) * this.v * this.v - 9.81 * clamp(slope, -0.25, 0.25);
      const up = Math.max(-30, rawUp); // aero drag at high speed must not invert the clamp bounds
      const change = clamp(target - this.v, -effectiveBrake * dt, up * dt);
      this.v += change;
      if (this.v < 0) this.v = 0;
      if (dt > 0) {
        braking = clamp(-change / dt / effectiveBrake, 0, 1);
        throttle = braking > 0.1 ? 0 : clamp((target - this.v) / 3 + 0.5, 0, 1);
      }
      // Lateral speed fades to zero as the car stops, so a stationary car does not crab sideways.
      const latMax = Math.min(3.2, 0.4 + this.v * 0.12) * clamp(this.v, 0, 1);
      this.d += clamp(clamp(lane, -room, room) - this.d, -latMax * dt, latMax * dt);
    }
    if (this.boosting) this.energy = Math.max(0, this.energy - dt * 0.13);
    else if (dt > 0) this.energy = Math.min(1, this.energy + dt * (braking > 0.1 ? 0.18 : throttle < 0.1 ? 0.06 : 0.012));

    this.s = t.wrapS(this.s + this.v * dt);
    this.prog += this.v * dt;
    // Clamp against the segment the car is now on, right before the pose is computed.
    const roomNow = Math.max(0, t.w[t.index(this.s)] / 2 - 1.2);
    this.d = clamp(this.d, -roomNow, roomNow);
    if (dt > 0) {
      const blend = Math.min(1, dt * 8);
      this.latVel += ((this.d - this.prevD) / dt - this.latVel) * blend;
      this.throttle += (throttle - this.throttle) * blend;
      this.braking += (braking - this.braking) * blend;
      this.steer += (clamp(this.latVel / 2.5, -1, 1) - this.steer) * blend;
    }
    this.prevD = this.d;
    this.wheelSpin += (this.v / 0.36) * dt;
    const p = t.at(this.s, this.d, this.pose);
    this.x = p.x; this.y = p.y; this.z = p.z;
    // Point the nose where the car is going. Moving right (+d) is a clockwise, so negative, turn.
    this.heading = p.heading - clamp(Math.atan2(this.latVel, Math.max(this.v, 6)), -0.16, 0.16);
  }

  /** Returns the lateral lane for a pass around `threat`, or null if no clear lane exists. */
  #passLane(threat, cars, room, width) {
    if (width <= 9.5 || this.v <= threat.v * 0.9) return null;
    // no new move into a tight corner without a big speed advantage
    if (this.passTimer === 0 && this.v <= threat.v * 1.15 && Math.abs(this.track.k[this.track.index(this.track.wrapS(this.s + 20))]) > 0.018) return null;
    let gap = this.track.wrapS(threat.s - this.s);
    if (gap > this.track.length / 2) gap -= this.track.length;
    const window = gap + 6 + Math.max(0, this.v - threat.v) * 0.45;
    let dir;
    if (this.passTimer > 0 && this.passSide !== 0) dir = this.passSide; // hold the chosen side briefly
    else if (Math.abs(threat.d) > PASS_DEADZONE) dir = threat.d > 0 ? -1 : 1; // pass on the side away from the threat's offset
    else dir = Math.abs(this.d - threat.d) < 0.2 ? this.style.side : this.d < threat.d ? -1 : 1; // centred threat: keep side, or take the preferred one
    for (let attempt = 0; attempt < 2; attempt++) {
      const sgn = attempt === 0 ? dir : -dir; // fall back to the opposite side
      const cand = threat.d + sgn * PASS_OFFSET;
      if (Math.abs(cand) > room) continue;
      if (!this.#laneClear(cand, cars, window, threat)) continue;
      this.passSide = sgn;
      this.passTimer = PASS_MEMORY;
      return cand;
    }
    return null;
  }

  /** True when no other car sits in the candidate lane within the passing window. */
  #laneClear(cand, cars, aheadWindow = 7, skip = null) {
    const L = this.track.length;
    for (const k of cars) {
      if (k === this || k === skip) continue;
      let g = this.track.wrapS(k.s - this.s);
      if (g > L / 2) g -= L;
      if (g > -7 && g < Math.max(7, aheadWindow) && Math.abs(k.d - cand) < SIDE_OFFSET) return false;
    }
    return true;
  }
}
