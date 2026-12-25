import { clamp } from '../tracks/track.js';

export const DIFFICULTY = { rookie: 0.96, pro: 1.06, legend: 1.15 };

export class AIDriver {
  constructor(track, n, s, d, level) {
    this.track = track;
    this.n = n;
    this.s = s; this.d = d; this.v = 0;
    this.prog = s;
    this.skill = DIFFICULTY[level] * (1.035 - n * 0.008);
    this.react = 0.15 + ((n * 37) % 11) * 0.03;
    this.bias = (((n * 53) % 9) - 4) * 0.12;
    this.finishTime = null;
    this.pose = {};
    this.update(0, [], 0, 0);
  }

  update(dt, cars, raceTime, playerProg) {
    const t = this.track, i = t.index(this.s);
    const gapToPlayer = this.prog - playerProg;
    const rubber = gapToPlayer < -180 ? 1.035 : gapToPlayer > 220 ? 0.965 : 1;
    let target = t.speed[t.index(this.s + this.v * 0.12)] * this.skill * rubber;
    if (this.finishTime !== null) target = Math.min(target, 40);
    let lane = t.line[t.index(this.s + 8)] + this.bias;
    const room = t.w[i] / 2 - 1.2;

    for (const o of cars) {
      if (o === this) continue;
      let gap = t.wrapS(o.s - this.s);
      if (gap > t.length / 2) gap -= t.length;
      const side = this.d - o.d;
      if (gap > 0 && gap < 6 + this.v * 0.22 && Math.abs(side) < 2.3) {
        const pass = o.d > 0 ? o.d - 2.5 : o.d + 2.5;
        if (t.w[i] > 9.5 && Math.abs(pass) <= room && this.v > o.v * 0.9) lane = pass;
        else if (gap < 6 + Math.max(0, this.v - o.v) * 0.9) target = Math.min(target, Math.max(0, o.v - (gap < 5.6 ? 3 : 0)));
      } else if (Math.abs(gap) < 5.2 && Math.abs(side) < 2.6) {
        lane = o.d + (side >= 0 ? 2.4 : -2.4);
      }
    }

    if (raceTime >= this.react) {
      const up = Math.min(14, (880 + 180 * this.skill) / Math.max(this.v, 1)) - 0.00125 * this.v * this.v;
      this.v += clamp(target - this.v, -30 * dt, up * dt);
      if (this.v < 0) this.v = 0;
      const move = Math.min(3.2, 0.4 + this.v * 0.12) * dt;
      this.d += clamp(clamp(lane, -room, room) - this.d, -move, move);
    }
    this.d = clamp(this.d, -room, room);
    this.s = t.wrapS(this.s + this.v * dt);
    this.prog += this.v * dt;
    const p = t.at(this.s, this.d, this.pose);
    this.x = p.x; this.y = p.y; this.z = p.z; this.heading = p.heading;
  }
}
