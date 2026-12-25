import { clamp, latAccel } from '../tracks/track.js';
import { DRAG, traction } from './vehicle.js';
import { Tyre } from './tyres.js';

export const DIFFICULTY = { rookie: 0.96, pro: 1.06, legend: 1.15 };

const GRIP_MARGIN = 0.935;  // rivals do not model tyre warm-up or load transfer, so hold them back to match
const PASS_OFFSET = 2.5;   // lateral distance from the car being passed
const SIDE_OFFSET = 2.4;   // lateral clearance kept from a car alongside
const PASS_DEADZONE = 0.6; // |threat.d| below this = centred, so the pass side is kept by relative position
const PASS_MEMORY = 1.2;   // seconds a chosen pass side is held
const SLIPSTREAM = 0.19;   // most drag saved tucked in behind another car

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
    this.tyres = new Tyre(this.style.tyre);
    this.clock = an * 1.7; // offsets each rival's wander
    this.finishTime = null;
    this.pose = {};
    this.passSide = 0; // -1 / +1 while a pass direction is being held
    this.passTimer = 0;
    this.update(0, [], 0, 0);
  }

  update(dt, cars, raceTime, playerProg) {
    dt = Math.min(Math.max(dt, 0), 0.1); // a frame hiccup must not teleport the car
    const t = this.track, L = t.length;
    const i = t.index(this.s);
    const room = Math.max(0, t.w[i] / 2 - 1.2);
    this.passTimer = Math.max(0, this.passTimer - dt);
    this.clock += dt;
    const load = Math.min(1, Math.abs(t.k[i]) * this.v * this.v / latAccel(this.v));
    this.tyres.update(dt, this.v, load);

    // Rubber-banding ramps linearly across the thresholds, so the car never surges when it hovers near one.
    let rubber = 1;
    if (this.finishTime === null) {
      const gapToPlayer = this.prog - playerProg;
      rubber = 1 + 0.035 * clamp((-gapToPlayer - 160) / 40, 0, 1) - 0.035 * clamp((gapToPlayer - 200) / 40, 0, 1);
    }

    let target = t.speed[t.index(t.wrapS(this.s + this.v * 0.12))] * this.skill * rubber * GRIP_MARGIN
      * this.style.corner * Math.sqrt(this.tyres.grip);
    if (this.finishTime !== null) target = Math.min(target, 40);
    let lane = t.line[t.index(t.wrapS(this.s + 8))] + this.bias + Math.sin(this.clock * 0.3) * this.style.wander;
    let tow = 0; // drag saved by following closely

    // One pass over the traffic. Tracks the closest forward threat, the braking limit from every car
    // in the braking zone, and the side-by-side neighbours that need lateral clearance.
    let threat = null, threatGap = Infinity, brakeTarget = Infinity;
    let avoidSum = 0, avoidN = 0;
    for (const o of cars) {
      if (o === this) continue;
      let gap = t.wrapS(o.s - this.s);
      if (gap > L / 2) gap -= L;
      const side = this.d - o.d;
      if (gap > 4.5 && gap < 36 && Math.abs(side) < 2.9) tow = Math.max(tow, (1 - Math.abs(gap - 14) / 24) * (1 - Math.abs(side) / 2.9) * SLIPSTREAM);
      const dv = Math.max(0, this.v - o.v);
      const stopDist = dv * dv / (2 * this.style.brake); // distance needed to shed dv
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
      const passLane = this.#passLane(threat, cars, room, t.w[i], dt);
      if (passLane !== null) lane = passLane;
    }

    if (raceTime >= this.react) {
      // the same traction, power and drag as the player, with a small edge or deficit for skill
      const rawUp = Math.min(traction(this.v), (820 + 180 * this.skill) / Math.max(this.v, 1)) - DRAG * (1 - tow) * this.v * this.v;
      const up = Math.max(-30, rawUp); // aero drag at high speed must not invert the clamp bounds
      this.v += clamp(target - this.v, -this.style.brake * dt, up * dt);
      if (this.v < 0) this.v = 0;
      // Lateral speed fades to zero as the car stops, so a stationary car does not crab sideways.
      const latMax = Math.min(3.2, 0.4 + this.v * 0.12) * clamp(this.v, 0, 1);
      this.d += clamp(clamp(lane, -room, room) - this.d, -latMax * dt, latMax * dt);
    }

    this.s = t.wrapS(this.s + this.v * dt);
    this.prog += this.v * dt;
    // Clamp against the segment the car is now on, right before the pose is computed.
    const roomNow = Math.max(0, t.w[t.index(this.s)] / 2 - 1.2);
    this.d = clamp(this.d, -roomNow, roomNow);
    const p = t.at(this.s, this.d, this.pose);
    this.x = p.x; this.y = p.y; this.z = p.z; this.heading = p.heading;
  }

  /** Returns the lateral lane for a pass around `threat`, or null if no clear lane exists. */
  #passLane(threat, cars, room, width, dt) {
    if (width <= 9.5 || this.v <= threat.v * 0.9) return null;
    let dir;
    if (this.passTimer > 0 && this.passSide !== 0) dir = this.passSide; // hold the chosen side briefly
    else if (Math.abs(threat.d) > PASS_DEADZONE) dir = threat.d > 0 ? -1 : 1; // pass on the side away from the threat's offset
    else dir = Math.abs(this.d - threat.d) < 0.2 ? this.style.side : this.d < threat.d ? -1 : 1; // centred threat: keep side, or take the preferred one
    for (let attempt = 0; attempt < 2; attempt++) {
      const sgn = attempt === 0 ? dir : -dir; // fall back to the opposite side
      const cand = threat.d + sgn * PASS_OFFSET;
      if (Math.abs(cand) > room) continue;
      if (!this.#laneClear(cand, cars)) continue;
      this.passSide = sgn;
      this.passTimer = PASS_MEMORY;
      return cand;
    }
    return null;
  }

  /** True when no other car sits in the candidate lane within the passing window. */
  #laneClear(cand, cars) {
    const L = this.track.length;
    for (const k of cars) {
      if (k === this) continue;
      let g = this.track.wrapS(k.s - this.s);
      if (g > L / 2) g -= L;
      if (Math.abs(g) < 7 && Math.abs(k.d - cand) < SIDE_OFFSET) return false;
    }
    return true;
  }
}
