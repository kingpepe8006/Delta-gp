// The practice driving line painted on the road: green to stay on the power, red to brake.
import * as THREE from 'three';

const HALF = 0.28;
const GO = [0.1, 0.9, 0.35], BRAKE = [1, 0.12, 0.1];

export function createRacingLine(scene, track, line) {
  const N = track.N, pos = new Float32Array(N * 6), col = new Float32Array(N * 6), index = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, p = (i - 1 + N) % N;
    const dx = line.x[j] - line.x[p], dz = line.z[j] - line.z[p], l = Math.hypot(dx, dz) || 1;
    const rx = (-dz / l) * HALF, rz = (dx / l) * HALF, y = track.y[i] + 0.07;
    pos.set([line.x[i] - rx, y, line.z[i] - rz, line.x[i] + rx, y, line.z[i] + rz], i * 6);
    const braking = line.v[(i + 3) % N] < line.v[i] - 0.6;
    col.set([...(braking ? BRAKE : GO), ...(braking ? BRAKE : GO)], i * 6);
    index.push(i * 2, i * 2 + 1, j * 2, i * 2 + 1, j * 2 + 1, j * 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
}
