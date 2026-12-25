import * as THREE from 'three';

/** Fixed-size ring buffer of tyre marks. */
export function createSkids(scene, count = 500) {
  const geo = new THREE.PlaneGeometry(0.34, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0x0b0b0c, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), count);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0), m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let cursor = 0, last = null;
  const clear = () => { for (let i = 0; i < count; i++) mesh.setMatrixAt(i, zero); mesh.instanceMatrix.needsUpdate = true; last = null; };
  clear();
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    clear,
    update(car, active) {
      if (!active) { last = null; return; }
      const fx = Math.sin(car.heading), fz = Math.cos(car.heading), x = car.x - fx * 1.7, z = car.z - fz * 1.7;
      if (!last) { last = [x, z]; return; }
      const dx = x - last[0], dz = z - last[1], len = Math.hypot(dx, dz);
      if (len < 0.8) return;
      if (len < 8) {
        q.setFromAxisAngle(up, Math.atan2(dx, dz));
        for (const side of [-0.77, 0.77]) {
          p.set((x + last[0]) / 2 - fz * side, car.y + 0.03, (z + last[1]) / 2 + fx * side);
          mesh.setMatrixAt(cursor, m.compose(p, q, s.set(1, 1, len * 1.05)));
          cursor = (cursor + 1) % count;
        }
        mesh.instanceMatrix.needsUpdate = true;
      }
      last = [x, z];
    },
  };
}
