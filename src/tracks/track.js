export const TOP_SPEED = 89;
export const latAccel = (v) => 17 + 0.0025 * v * v; // 2026 cars: about 30% less downforce
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Closed-loop centreline with arc length, curvature, speed profile and racing line. */
export class Track {
  constructor(data) {
    const t = data.track, N = (this.N = t.length);
    this.x = new Float32Array(N); this.y = new Float32Array(N); this.z = new Float32Array(N); this.w = new Float32Array(N);
    this.tx = new Float32Array(N); this.tz = new Float32Array(N); this.s = new Float32Array(N); this.seg = new Float32Array(N);
    for (let i = 0; i < N; i++) [this.x[i], this.y[i], this.z[i], this.w[i]] = t[i];
    // Spa also lists the tarmac width; the drivable width there includes painted runoff.
    this.road = Float32Array.from(t, (p) => p[4] ?? p[3]);
    let len = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      this.s[i] = len;
      this.seg[i] = Math.hypot(this.x[j] - this.x[i], this.z[j] - this.z[i]);
      len += this.seg[i];
    }
    this.length = len;
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }
    // signed curvature: positive = right-hand bend
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N, b = (i + 2) % N;
      const da = wrapAngle(Math.atan2(this.tx[b], this.tz[b]) - Math.atan2(this.tx[a], this.tz[a]));
      raw[i] = -da / (this.seg[a] * 4 || 1);
    }
    this.k = this.#blur(raw, 2);
    const near = this.#blur(this.k, 4), wide = this.#blur(this.k, 18);
    this.line = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const room = Math.max(0, this.w[i] / 2 - 1.5);
      this.line[i] = clamp((near[i] * 1.7 - wide[i] * 1.2) * 110, -1, 1) * room;
    }
    this.line = this.#blur(this.line, 4);
    this.speed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const k = Math.abs(this.k[i]) * 0.92;
      this.speed[i] = k > 0.0027 ? Math.max(13, Math.min(TOP_SPEED, Math.sqrt(17 / (k - 0.0025)))) : TOP_SPEED;
    }
    for (let p = 0; p < 2; p++)
      for (let i = N - 1; i >= 0; i--) {
        const n = this.speed[(i + 1) % N];
        this.speed[i] = Math.min(this.speed[i], Math.sqrt(n * n + 2 * 18 * this.seg[i]));
      }
    this.sections = data.sections.map(([i, name]) => ({ s: this.s[i], name }));
  }

  #blur(src, r) {
    const N = this.N, out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let v = 0;
      for (let d = -r; d <= r; d++) v += src[(i + d + N) % N];
      out[i] = v / (2 * r + 1);
    }
    return out;
  }

  wrapS(s) { const L = this.length; return ((s % L) + L) % L; }

  index(s) {
    s = this.wrapS(s);
    let lo = 0, hi = this.N - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.s[m] <= s) lo = m; else hi = m - 1; }
    return lo;
  }

  /** Interpolated frame at arc position s with lateral offset d (positive = right). */
  at(s, d = 0, out = {}) {
    s = this.wrapS(s);
    const i = this.index(s), j = (i + 1) % this.N, f = (s - this.s[i]) / (this.seg[i] || 1);
    let tx = this.tx[i] + (this.tx[j] - this.tx[i]) * f, tz = this.tz[i] + (this.tz[j] - this.tz[i]) * f;
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    out.i = i; out.tx = tx; out.tz = tz; out.heading = Math.atan2(tx, tz);
    out.x = this.x[i] + (this.x[j] - this.x[i]) * f - tz * d;
    out.z = this.z[i] + (this.z[j] - this.z[i]) * f + tx * d;
    out.y = this.y[i] + (this.y[j] - this.y[i]) * f;
    out.w = this.w[i] + (this.w[j] - this.w[i]) * f;
    return out;
  }

  /** Project a world point onto the loop, searching only near `hint` so folded-back legs never swap. */
  locate(x, z, hint = -1, out = {}) {
    const N = this.N;
    let best = 0, bd = Infinity;
    const from = hint < 0 ? 0 : -14, to = hint < 0 ? N - 1 : 14;
    for (let k = from; k <= to; k++) {
      const i = hint < 0 ? k : (hint + k + N) % N;
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const tx = this.tx[best], tz = this.tz[best], dx = x - this.x[best], dz = z - this.z[best];
    out.i = best;
    out.s = this.wrapS(this.s[best] + dx * tx + dz * tz);
    out.d = -dx * tz + dz * tx;
    return out;
  }

  sectionAt(s) {
    s = this.wrapS(s);
    let name = this.sections.length ? this.sections[this.sections.length - 1].name : '';
    for (const c of this.sections) if (c.s <= s) name = c.name;
    return name;
  }
}
