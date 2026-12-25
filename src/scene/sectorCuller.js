/**
 * Hides scenery chunks beyond draw distance (three.js frustum-culls the rest). Distance is used rather than a
 * fixed window of sectors so that skyline and parallel legs of the circuit never pop in and out.
 */
export function createSectorCuller(root, view) {
  let frame = 0;
  return (camera) => {
    if (frame++ % 8) return;
    for (const m of root.children) {
      const s = m.isInstancedMesh ? m.boundingSphere : m.geometry?.boundingSphere;
      if (!s) continue;
      const d = Math.hypot(s.center.x - camera.position.x, s.center.z - camera.position.z) - s.radius;
      m.visible = d < view * (m.userData.far ? 1.5 : m.isInstancedMesh ? 0.55 : 1);
    }
  };
}
