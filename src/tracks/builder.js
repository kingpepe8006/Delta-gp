import * as THREE from 'three';
import { ChunkBuilder } from '../scene/chunkBuilder.js';
import { createMaterials } from '../scene/materials.js';
import { addLandmarks } from '../scene/landmarks.js';
import { createSectorCuller } from '../scene/sectorCuller.js';
import { addTrees } from './foliage.js';

let seed = 1;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

export const TIMES = {
  day: { sky: [0x4f8fd6, 0xcfe4f5], fog: 0xc3d9ea, hemi: [0xdcecff, 0x6d6354, 1.5], sun: [0xfff2da, 1.9, 0.5, 1, 0.35], water: 0x2f6f8c },
  dusk: { sky: [0x2b2f6b, 0xffa766], fog: 0xd99a7a, hemi: [0xffc9a8, 0x4b3f52, 1.25], sun: [0xff9a4d, 1.9, -0.8, 0.32, -0.4], water: 0x5a4a6e },
  night: { sky: [0x04071a, 0x25315c], fog: 0x1a2340, hemi: [0x8fa4e0, 0x2a2430, 1.15], sun: [0x9fb4ff, 0.55, 0.3, 1, -0.5], water: 0x0c1836 },
};

export function buildWorld(scene, track, data, tex, settings, preset) {
  if (data.builder) return data.builder(scene, track, data, tex, settings, preset);
  seed = 1234;
  const night = settings.time === 'night', T = TIMES[settings.time];
  const mats = createMaterials(tex, night);
  const root = new THREE.Group();
  scene.add(root);
  const b = new ChunkBuilder(mats);

  // ---- terrain sampling
  const { x0, z0, cell, nx, nz, h } = data.terrain;
  const ground = (x, z) => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - x0) / cell)), fz = Math.min(nz - 1.001, Math.max(0, (z - z0) / cell));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    return (h[j * nx + i] * (1 - u) + h[j * nx + i + 1] * u) * (1 - v) + (h[(j + 1) * nx + i] * (1 - u) + h[(j + 1) * nx + i + 1] * u) * v;
  };

  // ---- spatial index of the circuit so scenery never intrudes on another leg of the track
  const N = track.N, grid = new Map();
  for (let i = 0; i < N; i++) {
    const k = `${Math.floor(track.x[i] / 30)},${Math.floor(track.z[i] / 30)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  const blocked = (x, z, self, margin = 0.1) => {
    const gx = Math.floor(x / 30), gz = Math.floor(z / 30);
    for (let a = gx - 1; a <= gx + 1; a++)
      for (let c = gz - 1; c <= gz + 1; c++)
        for (const i of grid.get(`${a},${c}`) || []) {
          const gap = Math.abs(i - self);
          if (Math.min(gap, N - gap) < 16) continue;
          if (Math.hypot(track.x[i] - x, track.z[i] - z) < track.w[i] / 2 + margin) return true;
        }
    return false;
  };

  const P = (i, d, dy = 0) => {
    i = ((i % N) + N) % N;
    return [track.x[i] - track.tz[i] * d, track.y[i] + dy, track.z[i] + track.tx[i] * d];
  };
  const S = (i) => (i >= N ? track.length + track.s[i - N] : track.s[i]);

  // ---- road, markings, kerbs, barriers
  for (let i = 0; i < N; i++) {
    const j = i + 1, wi = track.w[i] / 2, wj = track.w[j % N] / 2;
    const s0 = S(i), s1 = S(j), v0 = s0 / 9, v1 = s1 / 9;
    const roadMat = Math.floor(s0 / 260) % 4 === 3 ? 'roadPatch' : 'road';
    const L0 = P(i, -wi - 0.5), R0 = P(i, wi + 0.5), L1 = P(j, -wj - 0.5), R1 = P(j, wj + 0.5);
    const across = (wi * 2 + 1) / 9;
    b.tri(roadMat, L0, R0, R1, [0, v0], [across, v0], [across, v1]);
    b.tri(roadMat, L0, R1, L1, [0, v0], [across, v1], [0, v1]);
    for (const s of [-1, 1]) {
      if (!blocked(...[P(i, s * (wi - 0.25))[0], P(i, s * (wi - 0.25))[2]], i))
        b.quad('paint', P(i, s * (wi - 0.4), 0.02), P(j, s * (wj - 0.4), 0.02), P(j, s * (wj - 0.22), 0.02), P(i, s * (wi - 0.22), 0.02));
    }
    if (Math.floor(s0 / 6) % 2 === 0 && wi > 5) b.quad('paint', P(i, -0.07, 0.015), P(j, -0.07, 0.015), P(j, 0.07, 0.015), P(i, 0.07, 0.015), [0, 0, 1, 1], [0.6, 0.6, 0.6]);

    const k = track.k[i], tight = Math.abs(k) > 0.016;
    if (tight) {
      const s = Math.sign(k); // inside of the bend
      b.quad('kerb', P(i, s * (wi - 1.25), 0.035), P(j, s * (wj - 1.25), 0.035), P(j, s * (wj - 0.1), 0.07), P(i, s * (wi - 0.1), 0.07), [s0 / 2.4, 0, s1 / 2.4, 1]);
    }

    const section = Math.floor(s0 / 330) % 3;
    for (const s of [-1, 1]) {
      const o0 = s * (wi + 0.35), o1 = s * (wj + 0.35);
      const a = P(i, o0), c = P(j, o1);
      if (blocked(a[0], a[2], i) || blocked(c[0], c[2], i)) continue;
      const outside = tight && Math.sign(k) !== s;
      let mat = section === 1 ? 'armcoY' : 'armcoG', hgt = 1.1, rep = 3;
      if (outside) { mat = Math.abs(k) > 0.04 ? 'tyres' : 'chevron'; hgt = 1.15; rep = 2.4; }
      else if (section === 2 && s < 0) { mat = 'wallY'; rep = 1.6; }
      else if (s0 > track.length - 420 && s > 0) { mat = 'tecpro'; rep = 1.6; }
      b.quad(mat, P(i, o0, -0.1), P(j, o1, -0.1), P(j, o1, hgt), P(i, o0, hgt), [s0 / rep, 0, s1 / rep, 1]);
      b.quad('cap', P(i, o0, hgt), P(j, o1, hgt), P(j, o1 + s * 0.3, hgt), P(i, o0 + s * 0.3, hgt));
      b.quad('cap', P(i, o0 + s * 0.3, -0.1), P(j, o1 + s * 0.3, -0.1), P(j, o1 + s * 0.3, hgt), P(i, o0 + s * 0.3, hgt), [0, 0, 1, 1], [0.6, 0.6, 0.6]);
      // catch fence on the fast and spectator stretches; hillside walls stay open to the view
      if (s0 < 1500 || s0 > track.length - 700 || Math.floor(s0 / 240) % 3 === 0)
        b.quad('fence', P(i, o0 + s * 0.2, hgt), P(j, o1 + s * 0.2, hgt), P(j, o1 + s * 0.2, 2.9), P(i, o0 + s * 0.2, 2.9), [s0 / 2.6, 0, s1 / 2.6, 1]);
      if (i % 2 === 0 && !outside && Math.floor(s0 / 42) % 3 === 0) {
        const row = Math.floor(s0 / 126) % 4;
        const u0 = (S(i) % 14) / 14;
        const q0 = P(i, o0 - s * 0.03, 0.16), q1 = P(i + 2, s * (track.w[(i + 2) % N] / 2 + 0.32), 0.16);
        const q2 = [q1[0], q1[1] + 0.8, q1[2]], q3 = [q0[0], q0[1] + 0.8, q0[2]];
        const du = (S(Math.min(i + 2, N - 1)) - S(i)) / 14 || 0.4;
        const v = [row / 4 + 0.01, (row + 1) / 4 - 0.01];
        if (s < 0) b.quad('sponsors', q0, q1, q2, q3, [u0, v[0], u0 + du, v[1]]);
        else b.quad('sponsors', q1, q0, q3, q2, [u0, v[0], u0 + du, v[1]]);
      }
      // verge behind the barrier, then a retaining skirt down to the terrain
      const e0 = s * (wi + 3), e1 = s * (wj + 3);
      const va = P(i, e0, -0.06), vc = P(j, e1, -0.06);
      if (!blocked(va[0], va[2], i, 0.6) && !blocked(vc[0], vc[2], i, 0.6)) {
        b.quad('apron', P(i, o0, -0.06), P(j, o1, -0.06), vc, va, [s0 / 4, 0, s1 / 4, 0.7]);
        const g0 = Math.min(va[1] - 0.2, ground(va[0], va[2]) - 1), g1 = Math.min(vc[1] - 0.2, ground(vc[0], vc[2]) - 1);
        b.quad('ashlar', [va[0], g0, va[2]], [vc[0], g1, vc[2]], vc, va, [s0 / 8, 0, s1 / 8, (va[1] - g0) / 4]);
      }
      // uphill retaining walls
      const far = P(i, s * (wi + 24)), far1 = P(j, s * (wj + 24));
      const rise = ground(far[0], far[2]) - track.y[i], rise1 = ground(far1[0], far1[2]) - track.y[j % N];
      if (rise > 2.5 && rise1 > 2.5) {
        const r0 = s * (wi + 2.6), r1 = s * (wj + 2.6), m0 = P(i, r0), m1 = P(j, r1);
        if (!blocked(m0[0], m0[2], i, 2) && !blocked(m1[0], m1[2], i, 2)) {
          const t0 = Math.min(6.5, rise), t1 = Math.min(6.5, rise1);
          b.quad('ashlar', P(i, r0, -0.1), P(j, r1, -0.1), P(j, r1, t1), P(i, r0, t0), [s0 / 8, 0, s1 / 8, t0 / 4]);
          const bk0 = P(i, s * (wi + 13)), bk1 = P(j, s * (wj + 13));
          if (!blocked(bk0[0], bk0[2], i, 1) && !blocked(bk1[0], bk1[2], i, 1)) {
            bk0[1] = Math.max(ground(bk0[0], bk0[2]), track.y[i] - 1); bk1[1] = Math.max(ground(bk1[0], bk1[2]), track.y[j % N] - 1);
            b.quad('terrain', P(i, r0, t0), P(j, r1, t1), bk1, bk0, [0, 0, 1, 1], [0.09, 0.17, 0.06]);
          }
        }
      }
    }
    // street lamps
    if (i % 14 === 7) {
      const s = i % 28 === 7 ? 1 : -1, q = P(i, s * (wi + 2.2));
      if (!blocked(q[0], q[2], i, 1)) {
        box(b, 'steel', q[0], q[1] + 3.6, q[2], 0.18, 7.2, 0.18);
        const head = P(i, s * (wi + 0.9), 7.2);
        box(b, 'lamp', head[0], head[1], head[2], 0.7, 0.22, 0.7);
      }
    }
  }
  // start line and grid slots
  b.quad('checker', P(0, -track.w[0] / 2, 0.03), P(0, track.w[0] / 2, 0.03), P(1, track.w[1] / 2, 0.03), P(1, -track.w[1] / 2, 0.03), [0, 0, 10, 2]);
  for (let k = 0; k < 12; k++) {
    const f = track.at(-8 - k * 7.5 + 2.8, k % 2 ? 2.6 : -2.6), rx = -f.tz, rz = f.tx;
    const at = (side, ahead) => [f.x + rx * side + f.tx * ahead, f.y + 0.035, f.z + rz * side + f.tz * ahead];
    b.quad('paint', at(-1.2, 0), at(1.2, 0), at(1.2, 0.18), at(-1.2, 0.18));
    for (const e of [-1.2, 1.05]) b.quad('paint', at(e, -1.2), at(e + 0.15, -1.2), at(e + 0.15, 0), at(e, 0));
  }

  // ---- terrain
  const parkColor = (y, v) => [0.075 + v * 0.02 + y * 0.0002, 0.16 + v * 0.05, 0.055 + v * 0.02];
  const cityColor = (v) => [0.27 + v * 0.03, 0.255 + v * 0.03, 0.23 + v * 0.03];
  const built = new Set();
  for (const [, f] of data.near) built.add(`${Math.floor(f[0] / 45)},${Math.floor(f[1] / 45)}`);
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const q = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]].map(([a, c]) => [x0 + a * cell, h[c * nx + a], z0 + c * cell]);
      if (q.every((p) => p[1] < -2.9)) continue;
      const y = q[0][1], v = rnd(), x = q[0][0], z = q[0][2];
      const green = y > 9 || (!built.has(`${Math.floor(x / 45)},${Math.floor(z / 45)}`) && y > 7);
      const col = green ? parkColor(y, v) : cityColor(v);
      b.tri('terrain', q[0], q[1], q[2], [0, 0], [0, 1], [1, 1], col);
      b.tri('terrain', q[0], q[2], q[3], [0, 0], [1, 1], [1, 0], col);
    }

  // ---- city streets
  for (const r of data.roads) {
    for (let i = 0; i + 3 < r.length; i += 2) {
      const ax = r[i], az = r[i + 1], cx = r[i + 2], cz = r[i + 3], len = Math.hypot(cx - ax, cz - az);
      const steps = Math.ceil(len / 9), rx = (-(cz - az) / (len || 1)) * 3.4, rz = ((cx - ax) / (len || 1)) * 3.4;
      for (let k = 0; k < steps; k++) {
        const x = ax + ((cx - ax) * k) / steps, z = az + ((cz - az) * k) / steps;
        const x2 = ax + ((cx - ax) * (k + 1)) / steps, z2 = az + ((cz - az) * (k + 1)) / steps;
        const y = ground(x, z), y2 = ground(x2, z2);
        if (y < -1 || y2 < -1 || blocked(x, z, -999, 8) || blocked(x2, z2, -999, 8)) continue;
        b.quad('street', [x - rx, y + 0.25, z - rz], [x + rx, y + 0.25, z + rz], [x2 + rx, y2 + 0.25, z2 + rz], [x2 - rx, y2 + 0.25, z2 - rz]);
      }
    }
  }

  // ---- buildings
  const styles = {
    cream: { w: 17, h: 8 }, salmon: { w: 17, h: 8 }, highrise: { w: 19, h: 16 }, glass: { w: 22, h: 21 }, net: { w: 16, h: 14 }, gold: { w: 18, h: 18 },
  };
  const tints = [[1, 1, 1], [1, 0.93, 0.83], [0.84, 0.91, 1], [1, 0.85, 0.8], [0.86, 1, 0.9], [0.78, 0.78, 0.8], [1, 0.97, 0.88]];
  const extrude = (builder, height, f, mat, st, tint, roofTint) => {
    const n = f.length / 2;
    let base = Infinity, top = 0, cx = 0, cz = 0;
    const ring = [];
    for (let i = 0; i < n; i++) {
      const x = f[i * 2], z = f[i * 2 + 1];
      ring.push(new THREE.Vector2(x, z));
      base = Math.min(base, ground(x, z)); cx += x / n; cz += z / n;
    }
    base = Math.max(base, 0) - 0.5;
    top = Math.max(ground(cx, cz), base) + height;
    const floors = Math.max(1, Math.round((top - base) / st.h));
    let u = 0;
    for (let i = 0; i < n; i++) {
      const a = ring[i], c = ring[(i + 1) % n], len = a.distanceTo(c), u1 = u + Math.max(1, Math.round((len / st.w) * 4)) / 4;
      const shade = Math.abs((c.x - a.x) / (len || 1)) * 0.12 + 0.88;
      builder.quad(mat, [a.x, base, a.y], [c.x, base, c.y], [c.x, top, c.y], [a.x, top, a.y], [u, 0, u1, floors], [tint[0] * shade, tint[1] * shade, tint[2] * shade]);
      u = u1;
    }
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(ring, []))
      builder.tri('roof', [ring[i].x, top, ring[i].y], [ring[j].x, top, ring[j].y], [ring[k].x, top, ring[k].y], [0, 0], [0, 1], [1, 1], roofTint);
    return { top, cx, cz };
  };
  for (const [height, f] of data.near) {
    const r = rnd();
    let mat;
    if (height < 15) mat = r < 0.4 ? 'cream' : r < 0.75 ? 'salmon' : 'highrise';
    else if (height < 45) mat = r < 0.72 ? 'highrise' : r < 0.82 ? 'glass' : r < 0.87 ? 'net' : 'salmon';
    else mat = r < 0.45 ? 'glass' : r < 0.85 ? 'highrise' : 'gold';
    const tint = mat === 'highrise' || mat === 'glass' ? tints[(rnd() * tints.length) | 0] : [1, 1, 1];
    const roof = [[1, 1, 1], [1.35, 0.7, 0.55], [0.7, 0.75, 0.8], [1.2, 1.15, 1.05]][(rnd() * 4) | 0];
    const info = extrude(b, height, f, mat, styles[mat], tint, roof);
    if (height > 20 && rnd() < 0.6) box(b, 'concrete', info.cx, info.top + 1.2, info.cz, 3 + rnd() * 3, 2.4, 3 + rnd() * 3);
  }
  b.build(root);
  const fb = new ChunkBuilder(mats, 1000);
  for (const [height, f] of data.far) extrude(fb, height, f, rnd() < 0.7 ? 'highrise' : 'glass', styles.highrise, tints[(rnd() * tints.length) | 0], [1, 1, 1]);
  // bridges (incl. Ponte da Amizade)
  for (const r of data.bridges)
    for (let i = 0; i + 3 < r.length; i += 2) {
      const ax = r[i], az = r[i + 1], cx = r[i + 2], cz = r[i + 3], len = Math.hypot(cx - ax, cz - az) || 1;
      const rx = (-(cz - az) / len) * 6, rz = ((cx - ax) / len) * 6;
      fb.quad('concrete', [ax - rx, 14, az - rz], [ax + rx, 14, az + rz], [cx + rx, 14, cz + rz], [cx - rx, 14, cz - rz]);
      for (const s of [-1, 1]) fb.quad('concrete', [ax + s * rx, 12.5, az + s * rz], [cx + s * rx, 12.5, cz + s * rz], [cx + s * rx, 15, cz + s * rz], [ax + s * rx, 15, az + s * rz]);
      for (let d = 0; d < len; d += 70) box(fb, 'concrete', ax + ((cx - ax) * d) / len, 5, az + ((cz - az) * d) / len, 4, 18, 4);
    }
  fb.build(root, true);

  addTrees(root, data, tex, ground, preset);
  const landmarks = addLandmarks(root, mats, tex, track, data, ground, { night, preset, blocked });

  // ---- sea and sky
  const waterTex = waterTexture();
  waterTex.repeat.set(260, 260);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshLambertMaterial({ color: T.water, map: waterTex }));
  water.rotation.x = -Math.PI / 2;
  water.position.y = -0.4;
  scene.add(water);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { top: { value: new THREE.Color(T.sky[0]) }, low: { value: new THREE.Color(T.sky[1]) }, stars: { value: night ? 1 : 0 } },
      vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position.z = gl_Position.w * 0.999; }',
      fragmentShader: `uniform vec3 top; uniform vec3 low; uniform float stars; varying vec3 vp;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.99,78.23,37.72))) * 43758.55); }
        void main(){ float t = pow(clamp(vp.y * 1.6, 0.0, 1.0), 0.7); vec3 c = mix(low, top, t);
          c += stars * step(0.9975, h(floor(vp * 190.0))) * t * 0.8;
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  scene.fog = new THREE.Fog(T.fog, preset.view * 0.3, preset.view * 1.55);
  const hemi = new THREE.HemisphereLight(T.hemi[0], T.hemi[1], T.hemi[2]);
  const sun = new THREE.DirectionalLight(T.sun[0], T.sun[1]);
  sun.position.set(T.sun[2], T.sun[3], T.sun[4]);
  scene.add(hemi, sun);

  const cull = createSectorCuller(root, preset.view);
  let t = 0;
  return {
    ground,
    setStartLights: landmarks.setStartLights,
    update(dt, camera) {
      t += dt;
      waterTex.offset.set(t * 0.006, t * 0.011);
      cull(camera);
    },
  };
}

export function box(b, mat, x, y, z, w, h, d, yaw = 0, color) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const p = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const v = [p(-hw, -hh, -hd), p(hw, -hh, -hd), p(hw, -hh, hd), p(-hw, -hh, hd), p(-hw, hh, -hd), p(hw, hh, -hd), p(hw, hh, hd), p(-hw, hh, hd)];
  for (const f of [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]]) b.quad(mat, v[f[0]], v[f[1]], v[f[2]], v[f[3]], [0, 0, 1, 1], color);
}

function waterTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 420; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,.55)' : 'rgba(120,130,140,.35)';
    g.fillRect((i * 71) % 128, (i * 37 + ((i * i) % 19)) % 128, 6 + (i % 9), 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

