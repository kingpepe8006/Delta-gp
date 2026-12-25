import * as THREE from 'three';
import { ChunkBuilder } from './chunkBuilder.js';
import { createSectorCuller } from './sectorCuller.js';
import { TIMES, box } from '../tracks/builder.js';

const WALL = 0.35; // wall face sits this far outside the drivable edge (the car stops 0.75 inside it)

function createMaterials(tex, night) {
  const L = (map, extra = {}) => new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, ...extra });
  const plain = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, vertexColors: true, side: THREE.DoubleSide, ...extra });
  const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const cut = { alphaTest: 0.45, transparent: false };
  return {
    road: L(tex.asphalt, { color: night ? 0xb4bac8 : 0xe4e4e8 }),
    roadPatch: L(tex.asphalt_patch, { color: night ? 0xb4bac8 : 0xe4e4e8 }),
    runoff: L(tex.runoff_green, decal),
    stripes: L(tex.kerb, decal),
    kerb: L(tex.kerb, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    paint: plain(0xe9e7df, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    armco: L(tex.armco), blocks: L(tex.blocks), concrete: L(tex.concrete), tyres: L(tex.tyres),
    stonewall: L(tex.stonewall), rock: L(tex.rock), pit: L(tex.pit), chalet: L(tex.chalet),
    sponsors: L(tex.sponsors, night ? { emissive: 0x666666, emissiveMap: tex.sponsors } : {}),
    fence: L(tex.fence, { ...cut, color: 0x8b929c }), crowd: L(tex.crowd, cut),
    gravel: L(tex.gravel), grass: L(tex.grass), terrain: L(tex.grass, { side: THREE.FrontSide }),
    spruce: L(tex.spruce, cut), birch: L(tex.birch, cut),
    flat: plain(0xffffff),
    tints: { cap: new THREE.Color(0x8d9299), steel: new THREE.Color(0x6e7682) },
  };
}

/** Merge a model into one geometry per material, converted to Lambert. */
function prepare(model) {
  const parts = new Map();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    if (!parts.has(src.uuid)) parts.set(src.uuid, { src, pos: [], nrm: [], uv: [] });
    const p = parts.get(src.uuid);
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const { position, normal, uv } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      p.pos.push(position.getX(i), position.getY(i), position.getZ(i));
      p.nrm.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      p.uv.push(uv?.getX(i) ?? 0, uv?.getY(i) ?? 0);
    }
    g.dispose();
  });
  return [...parts.values()].map(({ src, pos, nrm, uv }) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const cutout = src.transparent || src.alphaTest > 0;
    const mat = new THREE.MeshLambertMaterial({ color: src.color, map: src.map, emissive: src.emissive, emissiveMap: src.emissiveMap,
      side: cutout ? THREE.DoubleSide : src.side, alphaTest: cutout ? 0.45 : 0, transparent: false });
    return { geo, mat };
  });
}

/** One InstancedMesh per model part and area; every slot is used, so count equals the number of placements. */
function addModels(root, data) {
  const cells = new Map();
  for (const p of data.props) {
    const key = `${p[0]}|${Math.floor(p[1] / 420)}|${Math.floor(p[3] / 420)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  const parts = {}, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
  const small = /card|fern|marker|tire|tecpro|armco|catch|marshal/;
  for (const [key, list] of cells) {
    const name = key.split('|')[0];
    parts[name] ??= prepare(data.models[name]);
    for (const { geo, mat } of parts[name]) {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([, x, y, z, yaw, sx], i) => mesh.setMatrixAt(i, m.compose(v.set(x, y, z), q.setFromAxisAngle(up, yaw), s.set(sx, 1, 1))));
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
      mesh.userData.far = !small.test(name); // buildings and gantries stay visible further than clutter
      root.add(mesh);
    }
  }
}

/** Crossed-quad forest, instanced per area. */
function addForest(root, trees, mats, ground, preset) {
  const cross = (w, h) => {
    const pos = [], uv = [], nrm = [];
    for (const [ax, az] of [[1, 0], [0, 1]]) {
      const x = (ax * w) / 2, z = (az * w) / 2;
      for (const [sx, y, u] of [[-1, 0, 0], [1, 0, 1], [1, h, 1], [-1, 0, 0], [1, h, 1], [-1, h, 0]]) {
        pos.push(sx * x, y, sx * z); uv.push(u, y / h); nrm.push(0, 1, 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(pos.length).fill(1), 3));
    return g;
  };
  const kinds = [{ geo: cross(9, 18), mat: mats.spruce }, { geo: cross(9, 13), mat: mats.birch }];
  const cells = new Map();
  for (let i = 0; i < trees.length; i += 4) {
    if (((i / 4) * 0.618) % 1 > preset.trees) continue;
    const k = `${trees[i + 2]}|${Math.floor(trees[i] / 300)}|${Math.floor(trees[i + 1] / 300)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [key, list] of cells) {
    const kind = kinds[Number(key[0])];
    const mesh = new THREE.InstancedMesh(kind.geo, kind.mat, list.length);
    list.forEach((i, n) => {
      q.setFromAxisAngle(up, (i * 1.7) % 6.28);
      mesh.setMatrixAt(n, m.compose(p.set(trees[i], ground(trees[i], trees[i + 1]) - 0.6, trees[i + 1]), q, s.setScalar(trees[i + 3])));
    });
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    mesh.userData.far = preset.view > 800; // the tree wall is the skyline, so keep it out to the fog
    root.add(mesh);
  }
}

export function buildSpaWorld(scene, track, data, sharedTex, settings, preset) {
  const night = settings.time === 'night', T = TIMES[settings.time], tex = data.textures;
  const mats = createMaterials(tex, night);
  const root = new THREE.Group();
  scene.add(root);
  const b = new ChunkBuilder(mats);
  const roadW = data.track.map((p) => p[4]);

  const { x0, z0, cell, nx, nz, h } = data.terrain;
  const ground = (x, z) => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - x0) / cell)), fz = Math.min(nz - 1.001, Math.max(0, (z - z0) / cell));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    return (h[j * nx + i] * (1 - u) + h[j * nx + i + 1] * u) * (1 - v) + (h[(j + 1) * nx + i] * (1 - u) + h[(j + 1) * nx + i + 1] * u) * v;
  };

  const N = track.N, grid = new Map();
  for (let i = 0; i < N; i++) {
    const k = `${Math.floor(track.x[i] / 30)},${Math.floor(track.z[i] / 30)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  // true when a point intrudes on another leg of the circuit
  const blocked = (x, z, self, margin = 0.1) => {
    const gx = Math.floor(x / 30), gz = Math.floor(z / 30);
    for (let a = gx - 1; a <= gx + 1; a++)
      for (let c = gz - 1; c <= gz + 1; c++)
        for (const i of grid.get(`${a},${c}`) || []) {
          const gap = Math.abs(i - self);
          if (Math.min(gap, N - gap) >= 16 && Math.hypot(track.x[i] - x, track.z[i] - z) < track.w[i] / 2 + margin) return true;
        }
    return false;
  };
  const P = (i, d, dy = 0) => {
    i = ((i % N) + N) % N;
    return [track.x[i] - track.tz[i] * d, track.y[i] + dy, track.z[i] + track.tx[i] * d];
  };
  const S = (i) => (i >= N ? track.length + track.s[i - N] : track.s[i]);

  for (let i = 0; i < N; i++) {
    const j = i + 1, jj = j % N;
    const wi = track.w[i] / 2, wj = track.w[jj] / 2, ri = roadW[i] / 2, rj = roadW[jj] / 2;
    const s0 = S(i), s1 = S(j);
    const k = track.k[i], tight = Math.abs(k) > 0.012;

    // tarmac, painted runoff, edge lines
    const roadMat = Math.floor(s0 / 300) % 9 === 7 ? 'roadPatch' : 'road';
    b.quad(roadMat, P(i, -ri), P(i, ri), P(j, rj), P(j, -rj), [0, s0 / 10, (ri * 2) / 10, s1 / 10]);
    const raidillon = s0 > 1080 && s0 < 1320;
    for (const s of [-1, 1]) {
      if (blocked(...[P(i, s * wi)[0], P(i, s * wi)[2]], i, -1)) continue;
      const striped = raidillon && s < 0;
      b.quad(striped ? 'stripes' : 'runoff', P(i, s * ri), P(j, s * rj), P(j, s * (wj + WALL)), P(i, s * (wi + WALL)), [s0 / 6, 0, s1 / 6, 1]);
      b.quad('paint', P(i, s * (ri - 0.3), 0.02), P(j, s * (rj - 0.3), 0.02), P(j, s * (rj - 0.08), 0.02), P(i, s * (ri - 0.08), 0.02));
      if (tight) {
        const h1 = Math.sign(k) === s ? 0.06 : 0.035;
        b.quad('kerb', P(i, s * (ri - 0.5), 0.03), P(j, s * (rj - 0.5), 0.03), P(j, s * (rj + 0.8), h1), P(i, s * (ri + 0.8), h1), [s0 / 6, 0, s1 / 6, 1]);
      }
    }

    for (const s of [-1, 1]) {
      const o0 = s * (wi + WALL), o1 = s * (wj + WALL);
      const a = P(i, o0), c = P(j, o1);
      if (blocked(a[0], a[2], i) || blocked(c[0], c[2], i)) continue;
      const outside = tight && Math.sign(k) !== s;
      const pits = (s0 > 6780 || s0 < 250) && s > 0;
      let mat = 'armco', hgt = 1.1, rep = 3.4;
      if (pits) { mat = 'concrete'; rep = 2.2; hgt = 1.2; }
      else if (outside) { mat = Math.abs(k) > 0.035 ? 'tyres' : 'blocks'; hgt = 1.15; rep = 3.4; }
      b.quad(mat, P(i, o0, -0.25), P(j, o1, -0.25), P(j, o1, hgt), P(i, o0, hgt), [s0 / rep, 0, s1 / rep, 1]);
      b.quad('cap', P(i, o0, hgt), P(j, o1, hgt), P(j, o1 + s * 0.3, hgt), P(i, o0 + s * 0.3, hgt));
      b.quad(mat, P(i, o0 + s * 0.3, -0.25), P(j, o1 + s * 0.3, -0.25), P(j, o1 + s * 0.3, hgt), P(i, o0 + s * 0.3, hgt), [s0 / rep, 0, s1 / rep, 1]);
      if (Math.floor(s0 / 400) % 3 !== 2) b.quad('fence', P(i, o0 + s * 0.2, hgt), P(j, o1 + s * 0.2, hgt), P(j, o1 + s * 0.2, 3.4), P(i, o0 + s * 0.2, 3.4), [s0 / 2, 0, s1 / 2, 1]);
      // advertising boards on the inside face
      if (i % 2 === 0 && !outside && !pits && Math.floor(s0 / 56) % 4 === 0) {
        const row = Math.floor(s0 / 224) % 4, u0 = (s0 % 14) / 14, v = [row / 4 + 0.005, (row + 1) / 4 - 0.005];
        const q0 = P(i, o0 - s * 0.04, 0.1), q1 = P(i + 2, s * (track.w[(i + 2) % N] / 2 + WALL - 0.04), 0.1);
        const q2 = [q1[0], q1[1] + 0.9, q1[2]], q3 = [q0[0], q0[1] + 0.9, q0[2]];
        const du = (S(Math.min(i + 2, N - 1)) - s0) / 14 || 0.4;
        if (s < 0) b.quad('sponsors', q0, q1, q2, q3, [u0, v[0], u0 + du, v[1]]);
        else b.quad('sponsors', q1, q0, q3, q2, [u0, v[0], u0 + du, v[1]]);
      }
      // ground behind the barrier (gravel outside fast corners), then a skirt down into the terrain
      let out = outside ? 11 : 3.5;
      let e0 = P(i, s * (wi + out), -0.08), e1 = P(j, s * (wj + out), -0.08);
      if (out > 3.5 && (blocked(e0[0], e0[2], i, 1) || blocked(e1[0], e1[2], i, 1))) {
        out = 3.5; e0 = P(i, s * (wi + out), -0.08); e1 = P(j, s * (wj + out), -0.08);
      }
      if (blocked(e0[0], e0[2], i, 0.6) || blocked(e1[0], e1[2], i, 0.6)) continue;
      b.quad(out > 3.5 ? 'gravel' : 'grass', P(i, o0, -0.25), P(j, o1, -0.25), e1, e0, [s0 / 6, 0, s1 / 6, out / 6]);
      const g0 = Math.min(e0[1] - 0.2, ground(e0[0], e0[2]) - 1), g1 = Math.min(e1[1] - 0.2, ground(e1[0], e1[2]) - 1);
      b.quad('stonewall', [e0[0], g0, e0[2]], [e1[0], g1, e1[2]], e1, e0, [s0 / 8, 0, s1 / 8, Math.max(0.4, (e0[1] - g0) / 2)]);
      // rock cuttings where the hillside rises above the road
      const far = P(i, s * (wi + 26)), far1 = P(j, s * (wj + 26));
      const rise = ground(far[0], far[2]) - track.y[i], rise1 = ground(far1[0], far1[2]) - track.y[jj];
      if (out <= 3.5 && rise > 3 && rise1 > 3 && !blocked(far[0], far[2], i, 2) && !blocked(far1[0], far1[2], i, 2)) {
        const t0 = Math.min(5, rise), t1 = Math.min(5, rise1);
        b.quad('rock', e0, e1, P(j, s * (wj + 5), t1), P(i, s * (wi + 5), t0), [s0 / 9, 0, s1 / 9, t0 / 9]);
        b.quad('grass', P(i, s * (wi + 5), t0), P(j, s * (wj + 5), t1), [far1[0], ground(far1[0], far1[2]), far1[2]], [far[0], ground(far[0], far[2]), far[2]], [s0 / 8, 0, s1 / 8, 2.5]);
      }
    }
  }

  // start line and grid slots
  b.quad('paint', P(0, -roadW[0] / 2, 0.03), P(0, roadW[0] / 2, 0.03), P(1, roadW[1] / 2, 0.03), P(1, -roadW[1] / 2, 0.03));
  for (let n = 0; n < 12; n++) {
    const f = track.at(-8 - n * 7.5 + 2.8, n % 2 ? 2.6 : -2.6), rx = -f.tz, rz = f.tx;
    const at = (side, ahead) => [f.x + rx * side + f.tx * ahead, f.y + 0.035, f.z + rz * side + f.tz * ahead];
    b.quad('paint', at(-1.2, 0), at(1.2, 0), at(1.2, 0.18), at(-1.2, 0.18));
    for (const e of [-1.2, 1.05]) b.quad('paint', at(e, -1.2), at(e + 0.15, -1.2), at(e + 0.15, 0), at(e, 0));
  }

  // terrain
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const q = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]].map(([a, c]) => [x0 + a * cell, h[c * nx + a], z0 + c * cell]);
      const uv = q.map((p) => [p[0] / 12, p[2] / 12]);
      const shade = 0.82 + 0.18 * Math.sin(i * 0.7) * Math.cos(j * 0.9), col = [shade, shade, shade];
      b.tri('terrain', q[0], q[1], q[2], uv[0], uv[1], uv[2], col);
      b.tri('terrain', q[0], q[2], q[3], uv[0], uv[2], uv[3], col);
    }

  // spectators standing behind the fences at the main viewing spots
  if (preset.crowd) {
    for (const [from, to, side] of [[6860, 7040, -1], [350, 520, -1], [880, 1080, -1], [1380, 1640, -1], [3760, 3960, 1], [6650, 6760, -1]]) {
      for (let s = from; s < to; s += 8) {
        const f = track.at(s), g = track.at(s + 8), d0 = side * (f.w / 2 + 3.2), d1 = side * (g.w / 2 + 3.2);
        const a = track.at(s, d0), c = track.at(s + 8, d1);
        if (blocked(a.x, a.z, a.i, 1)) continue;
        b.quad('crowd', [a.x, a.y - 0.1, a.z], [c.x, c.y - 0.1, c.z], [c.x, c.y + 2.6, c.z], [a.x, a.y + 2.6, a.z], [s / 40, 0, (s + 8) / 40, 1]);
      }
    }
  }
  b.build(root);

  addForest(root, data.trees, mats, ground, preset);
  addModels(root, data);

  // start lights under the gantry
  const lampOff = new THREE.MeshBasicMaterial({ color: 0x2a0808 }), lampOn = new THREE.MeshBasicMaterial({ color: 0xff1f1f });
  const lampGeo = new THREE.SphereGeometry(0.28, 10, 8), line = track.at(14);
  const lamps = Array.from({ length: 5 }, (_, n) => {
    const m = new THREE.Mesh(lampGeo, lampOff), d = (n - 2) * 1.1;
    m.position.set(line.x - line.tz * d + line.tx * -1.1, line.y + 5.6, line.z + line.tx * d + line.tz * -1.1);
    root.add(m);
    return m;
  });
  const steel = new ChunkBuilder(mats);
  box(steel, 'steel', line.x - line.tx * 0.9, line.y + 5.6, line.z - line.tz * 0.9, 6, 0.9, 0.2, line.heading);
  steel.build(root);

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
  return {
    ground,
    setStartLights(n, go) { lamps.forEach((m, i) => { m.material = !go && i < n ? lampOn : lampOff; }); },
    update(dt, camera) { cull(camera); },
  };
}
