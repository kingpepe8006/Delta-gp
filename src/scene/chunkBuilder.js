import * as THREE from 'three';

const CELL = 420;
/** Accumulates triangles into spatial chunks per material, then emits merged static meshes. */
export class ChunkBuilder {
  constructor(materials, cell = CELL) { this.materials = materials; this.cell = cell; this.buckets = new Map(); }

  #bucket(mat, x, z) {
    const key = `${mat}|${Math.floor(x / this.cell)}|${Math.floor(z / this.cell)}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { mat, p: [], u: [], c: [] }));
    return b;
  }

  tri(mat, a, b, c, ua, ub, uc, col = [1, 1, 1]) {
    // untextured materials share one vertex-coloured material to save draw calls
    const tint = this.materials.tints[mat];
    if (tint) { col = [col[0] * tint.r, col[1] * tint.g, col[2] * tint.b]; mat = 'flat'; }
    const k = this.#bucket(mat, a[0], a[2]);
    k.p.push(...a, ...b, ...c);
    k.u.push(...ua, ...ub, ...uc);
    k.c.push(...col, ...col, ...col);
  }

  /** a-b bottom edge, c-d top edge (a under d, b under c). */
  quad(mat, a, b, c, d, uv = [0, 0, 1, 1], col) {
    const [u0, v0, u1, v1] = uv;
    this.tri(mat, a, b, c, [u0, v0], [u1, v0], [u1, v1], col);
    this.tri(mat, a, c, d, [u0, v0], [u1, v1], [u0, v1], col);
  }

  build(parent, far = false) {
    for (const { mat, p, u, c } of this.buckets.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.materials[mat]);
      m.matrixAutoUpdate = false;
      m.userData.far = far;
      parent.add(m);
    }
    this.buckets.clear();
  }
}

/** Bake already-placed static groups into as few meshes as possible (grouped by material and area). */
export function collapse(root, groups) {
  const buckets = new Map();
  for (const g of groups) {
    g.updateMatrixWorld(true);
    g.traverse((o) => {
      if (!o.isMesh) return;
      const e = o.matrixWorld.elements, m = o.material;
      const simple = !m.map && !m.transparent && !m.emissiveMap;
      const key = `${simple ? 'plain' : m.uuid}|${Math.floor(e[12] / CELL)}|${Math.floor(e[14] / CELL)}`;
      if (!buckets.has(key)) buckets.set(key, { mat: simple ? null : m, list: [] });
      buckets.get(key).list.push(o);
    });
  }
  const plain = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const { mat, list } of buckets.values()) {
    const pos = [], nrm = [], uv = [], col = [];
    for (const o of list) {
      const geo = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const n = geo.attributes.position.count, c = o.material.color;
      for (let i = 0; i < n; i++) {
        pos.push(geo.attributes.position.getX(i), geo.attributes.position.getY(i), geo.attributes.position.getZ(i));
        nrm.push(geo.attributes.normal.getX(i), geo.attributes.normal.getY(i), geo.attributes.normal.getZ(i));
        uv.push(geo.attributes.uv?.getX(i) ?? 0, geo.attributes.uv?.getY(i) ?? 0);
        if (!mat) col.push(c.r, c.g, c.b);
      }
      geo.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (!mat) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat || plain);
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
}
