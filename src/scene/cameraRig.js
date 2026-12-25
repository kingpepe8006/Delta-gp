import { wrapAngle, clamp } from '../tracks/track.js';

export const CAMERAS = ['Chase', 'Far Chase', 'T-Cam', 'Hood'];
const RIG = [[6.3, 2.5, 9, 0.75], [9.5, 3.8, 10, 0.7], [0.55, 1.28, 14, 0.75], [-0.85, 0.98, 14, 0.7]]; // back, height, look ahead, look height

export class CameraRig {
  constructor(camera) { this.camera = camera; this.yaw = null; this.loc = {}; this.idx = -1; this.shake = 0; }

  snap() { this.yaw = null; this.idx = -1; }

  update(dt, track, car, mode, lookBack, settings, impact) {
    const [back, height, ahead, lookY] = RIG[mode];
    const c = this.camera, onboard = mode >= 2;
    if (this.yaw === null || onboard) this.yaw = car.heading;
    else this.yaw += wrapAngle(car.heading - this.yaw) * Math.min(1, dt * 7);
    const yaw = this.yaw + (lookBack ? Math.PI : 0);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const dist = lookBack && onboard ? -back : back;
    let x = car.x - fx * dist, z = car.z - fz * dist, y = car.y + height;
    if (!onboard) {
      // keep the chase camera inside the barriers
      const l = track.locate(x, z, car.idx ?? this.idx, this.loc);
      this.idx = l.i;
      const f = track.at(l.s), lim = f.w / 2 + 0.1;
      if (Math.abs(l.d) > lim) {
        const e = (Math.abs(l.d) - lim) * Math.sign(l.d);
        x += f.tz * e; z -= f.tx * e;
      }
      y = Math.max(y, f.y + 1.3);
    }
    this.shake = Math.max(this.shake - dt * 3, clamp(impact / 25, 0, 0.6));
    const speed = Math.abs(car.v || 0);
    const jit = settings.shake ? this.shake * 0.25 + (speed > 60 ? (speed - 60) * 0.0004 : 0) : 0;
    c.position.set(x + (Math.random() - 0.5) * jit, y + (Math.random() - 0.5) * jit, z + (Math.random() - 0.5) * jit);
    const slope = (track.at(car.s + 8).y - track.at(car.s - 2).y) * 0.8;
    // frame the car above the telemetry panel
    const w = window.innerWidth, h = window.innerHeight;
    if (onboard) c.clearViewOffset(); else c.setViewOffset(w, h, 0, h * 0.17, w, h);
    c.lookAt(car.x + fx * ahead, car.y + lookY + (lookBack ? 0 : slope), car.z + fz * ahead);
    // settings.fov is the vertical field of view on a 16:9 screen; keep horizontal coverage on wider phones
    const want = settings.fov * clamp(1.78 / c.aspect, 0.8, 1.6) + clamp(speed / 89, 0, 1) * 9;
    if (Math.abs(want - c.fov) > 0.05) { c.fov += (want - c.fov) * Math.min(1, dt * 6); c.updateProjectionMatrix(); }
  }
}
