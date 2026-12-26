// The fastest way round: a line of lateral offsets, with the speed the car can carry along it.
// This is not the shortest path. Hugging every inside edge saves some metres but makes the corners
// tighter; on both circuits the line with the least curvature is many seconds a lap quicker.
import { TOP_SPEED, latAccel } from './track.js';
import { DRAG, traction, brakeForce } from '../physics/vehicle.js';

const WALL_GAP = 1.4;  // metres kept from the barrier to the middle of the car
const POWER = 1080;    // W/kg

/** Least-curvature offsets inside the road, relaxed from coarse to fine spacing. */
function relax(t) {
  const N = t.N, o = new Float32Array(N);
  const room = Float32Array.from(t.w, (w, i) => Math.max(0, Math.min(w, t.road[i]) / 2 - WALL_GAP));
  const px = Float32Array.from(t.x), pz = Float32Array.from(t.z);
  for (const [step, sweeps] of [[16, 300], [8, 300], [4, 250], [2, 200], [1, 150]]) {
    for (let it = 0; it < sweeps; it++) {
      for (let i = 0; i < N; i++) {
        const a = (i - 2 * step + 2 * N) % N, b = (i - step + N) % N, c = (i + step) % N, d = (i + 2 * step) % N;
        const x = (4 * (px[b] + px[c]) - px[a] - px[d]) / 6, z = (4 * (pz[b] + pz[c]) - pz[a] - pz[d]) / 6;
        const want = -(x - t.x[i]) * t.tz[i] + (z - t.z[i]) * t.tx[i];
        o[i] = Math.max(-room[i], Math.min(room[i], want));
        px[i] = t.x[i] - t.tz[i] * o[i]; pz[i] = t.z[i] + t.tx[i] * o[i];
      }
    }
  }
  return { offset: o, x: px, z: pz };
}

/** Speed at every point (corner limit, then braking and acceleration limits) and the resulting lap time. */
export function profile({ x, z }) {
  const N = x.length, v = new Float32Array(N), seg = new Float32Array(N);
  for (let i = 0; i < N; i++) seg[i] = Math.hypot(x[(i + 1) % N] - x[i], z[(i + 1) % N] - z[i]);
  for (let i = 0; i < N; i++) {
    const a = (i - 3 + N) % N, c = (i + 3) % N;
    const ab = Math.hypot(x[i] - x[a], z[i] - z[a]), bc = Math.hypot(x[c] - x[i], z[c] - z[i]), ca = Math.hypot(x[c] - x[a], z[c] - z[a]);
    const k = (2 * Math.abs((x[i] - x[a]) * (z[c] - z[a]) - (z[i] - z[a]) * (x[c] - x[a]))) / (ab * bc * ca || 1);
    v[i] = k > 0.0027 ? Math.min(TOP_SPEED, Math.sqrt((0.92 * latAccel(0)) / (k - 0.0025))) : TOP_SPEED;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = N - 1; i >= 0; i--) {
      const next = v[(i + 1) % N];
      v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * 0.85 * brakeForce(next) * seg[i]));
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, s = v[i];
      const a = Math.max(0, Math.min(traction(s), POWER / Math.max(s, 1)) - DRAG * s * s);
      v[j] = Math.min(v[j], Math.sqrt(s * s + 2 * a * seg[i]));
    }
  }
  let time = 0, length = 0;
  for (let i = 0; i < N; i++) { time += seg[i] / Math.max(10, (v[i] + v[(i + 1) % N]) / 2); length += seg[i]; }
  return { v, time, length };
}

export function idealLine(t) {
  const line = relax(t);
  return { ...line, ...profile(line) };
}
