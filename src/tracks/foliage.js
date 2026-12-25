import * as THREE from 'three';

/** Crossed-quad trees, instanced per area. */
export function addTrees(root, data, tex, ground, preset) {
  const quad = (w, h) => {
    const a = new THREE.PlaneGeometry(w, h); a.translate(0, h / 2, 0);
    const b = a.clone(); b.rotateY(Math.PI / 2);
    const g = new THREE.BufferGeometry();
    for (const n of ['position', 'uv', 'normal']) g.setAttribute(n, new THREE.Float32BufferAttribute([...a.toNonIndexed().attributes[n].array, ...b.toNonIndexed().attributes[n].array], a.attributes[n].itemSize));
    const nrm = g.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    return g;
  };
  const kinds = [
    { geo: quad(9.5, 6), mat: new THREE.MeshLambertMaterial({ map: tex.banyan, alphaTest: 0.5, side: THREE.DoubleSide }) },
    { geo: quad(9, 7), mat: new THREE.MeshLambertMaterial({ map: tex.palm, alphaTest: 0.5, side: THREE.DoubleSide }) },
  ];
  const cells = new Map();
  const t = data.trees;
  for (let i = 0; i < t.length; i += 4) {
    if (((i / 4) * 0.618) % 1 > preset.trees) continue;
    const k = `${t[i + 2]}|${Math.floor(t[i] / 360)}|${Math.floor(t[i + 1] / 360)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [key, list] of cells) {
    const kind = kinds[Number(key[0])];
    const mesh = new THREE.InstancedMesh(kind.geo, kind.mat, list.length);
    let n = 0;
    for (const i of list) {
      const y = ground(t[i], t[i + 1]);
      if (y < -0.5) continue;
      q.setFromAxisAngle(up, (i * 1.7) % 6.28);
      mesh.setMatrixAt(n++, m.compose(p.set(t[i], y - 0.3, t[i + 1]), q, s.setScalar(t[i + 3])));
    }
    mesh.count = n;
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
}
