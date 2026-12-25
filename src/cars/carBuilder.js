import * as THREE from 'three';
import * as A from '../vendor_studio/groupA.js';
import { LIVERIES } from './liveries.js';

const matrixKey = (o) => o.matrixWorld.elements.map((v) => v.toFixed(5)).join() + o.visible;
const bakeable = (o) => o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material) && !o.material.transparent && o.material.visible !== false;
const relative = (root, o) => new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(o.matrixWorld);

/** Collapse meshes into: one paint mesh (re-tintable), one vertex-coloured mesh for plain parts, and one per textured material. */
function bake(root, meshes, livery, simple = false) {
  const paint = [], plain = [], textured = new Map();
  root.updateMatrixWorld(true);
  for (const o of meshes) {
    const geo = o.geometry.clone().applyMatrix4(relative(root, o));
    const m = o.material;
    if (m === livery) paint.push(geo);
    else if (!simple && (m.map || m.emissive?.getHex() > 0)) {
      if (!textured.has(m)) textured.set(m, []);
      textured.get(m).push(geo);
    } else plain.push({ geo, color: m.color });
  }
  const out = [];
  if (paint.length) out.push(new THREE.Mesh(A.mergeGeometriesSimple(paint), livery));
  if (plain.length) {
    const merged = A.mergeGeometriesSimple(plain.map((p) => p.geo));
    const colors = new Float32Array(merged.attributes.position.count * 3);
    let at = 0;
    for (const { geo, color } of plain) {
      const n = geo.index ? geo.index.count : geo.attributes.position.count;
      for (let i = 0; i < n; i++, at++) colors.set([color.r, color.g, color.b], at * 3);
    }
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    out.push(new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 })));
  }
  for (const [mat, list] of textured) out.push(new THREE.Mesh(A.mergeGeometriesSimple(list), mat));
  return out;
}

/** Merge the hero car's static parts; anything the studio's update() animates is left alone. */
function mergeStatic(car, livery, camera) {
  const params = { steerRad: 0, speedKmh: 0, brakeGlow: 0, smBlend: 0, smokeEnabled: false, camera };
  car.update(0.2, 1, params);
  car.root.updateMatrixWorld(true);
  const snap = new Map();
  car.root.traverse((o) => snap.set(o, matrixKey(o)));
  car.update(0.2, 1.3, { ...params, steerRad: 0.3, speedKmh: 220, brakeGlow: 1, smBlend: 1 });
  car.root.updateMatrixWorld(true);
  const still = [];
  car.root.traverse((o) => { if (bakeable(o) && !o.children.length && matrixKey(o) === snap.get(o)) still.push(o); });
  car.update(0.2, 1.4, params);
  const merged = bake(car.root, still, livery);
  still.forEach((o) => o.removeFromParent());
  car.root.add(...merged);
}

export function createGarage(renderer, scene, camera, night) {
  const shared = A.createSharedMats();
  const env = A.createProceduralEnvMap(renderer);
  scene.environment = env;
  scene.environmentIntensity = night ? 0.45 : 0.85;

  // one full-detail template, baked down to a handful of draw calls, is shared by every opponent
  const template = A.buildHero2026F1Car(A.createSharedMats());
  template.update(0.2, 1, { steerRad: 0, speedKmh: 0, brakeGlow: 0, smBlend: 0, smokeEnabled: false, camera });
  template.root.updateMatrixWorld(true);
  const solid = [];
  let templatePaint = null;
  template.root.traverse((o) => {
    if (!bakeable(o)) return;
    for (let q = o; q; q = q.parent) if (!q.visible) return;
    if (o.material.color?.getHex() === 0xc8102e) templatePaint = o.material;
    solid.push(o);
  });
  const parts = bake(template.root, solid, templatePaint, true);

  const hero = A.buildHero2026F1Car(shared);
  mergeStatic(hero, shared.liveryMat, camera);
  scene.add(hero.root);

  const rival = (color, ghost) => {
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.3 });
    const ghostMat = ghost && new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false });
    const root = new THREE.Group();
    for (const part of parts) root.add(new THREE.Mesh(part.geometry, ghost ? ghostMat : part.material === templatePaint ? paint : part.material));
    if (!ghost) {
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 5.2), shared.shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(0, 0.012, 0.12);
      root.add(shadow);
    }
    root.rotation.order = 'YXZ';
    scene.add(root);
    return { root };
  };
  hero.root.rotation.order = 'YXZ';
  return { hero, rival, setLivery: (i) => shared.liveryMat.color.setHex(LIVERIES[i][1]), colors: LIVERIES.map((l) => l[1]) };
}

/** Place a car on the road, pitched to the gradient. */
export function poseCar(root, track, pose, s) {
  const a = track.at(s + 1.7), y1 = a.y, b = track.at(s - 1.7);
  root.position.set(pose.x, pose.y + 0.02, pose.z);
  root.rotation.set(-Math.atan2(y1 - b.y, 3.4), pose.heading, 0);
}
