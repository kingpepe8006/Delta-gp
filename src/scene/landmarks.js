import * as THREE from 'three';
import { ChunkBuilder, collapse } from './chunkBuilder.js';
import { box } from '../tracks/builder.js';
import * as B from '../vendor_studio/groupB.js';
import * as C from '../vendor_studio/groupC.js';
import * as E from '../vendor_studio/groupE.js';

const lam = (color, extra) => new THREE.MeshLambertMaterial({ color, ...extra });
const palette = (colors) => Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, lam(v)]));

export function addLandmarks(root, mats, tex, track, data, ground, { night, preset }) {
  const lit = (m) => (night ? { emissive: 0x777777, emissiveMap: m } : {});
  const atlasB = B.createGroupBAtlasTexture(), atlasC = C.createGroupCAtlasTexture(), atlasE = E.createGroupEAtlasTexture();
  const mB = {
    atlasMat: lam(0xffffff, { map: atlasB, ...lit(atlasB) }),
    ...palette({ concreteLight: 0xd6d9df, concreteDark: 0x6b7280, pitInterior: 0x374151, garageDark: 0x161a22, steelGrey: 0x94a3b8, steelDark: 0x334155, yellowPaint: 0xfacc15, redAccent: 0xdc2626, whiteTrim: 0xf1f5f9 }),
    crowdMat: lam(0xffffff, { map: tex.crowd, alphaTest: 0.45, side: THREE.DoubleSide }),
  };
  const mC = {
    atlasMat: lam(0xffffff, { map: atlasC, ...lit(atlasC) }),
    ...palette({ concreteLight: 0xd6dae0, concreteDark: 0x6b7280, steelGrey: 0x94a3b8, steelDark: 0x334155, steelBlue: 0x2563eb, lisboaBlue: 0x1d4ed8, yellowPaint: 0xfacc15, railMetal: 0xcbd5e1 }),
  };
  const mE = {
    atlasMat: lam(0xffffff, { map: atlasE, ...(night ? { emissive: 0xaa8844, emissiveMap: atlasE } : {}) }),
    ...palette({ lisboaGold: 0xfacc15, lisboaAmber: 0xd97706, creamStucco: 0xf3ead8, terracottaRoof: 0xb94a31, terracottaDark: 0x8c3522, whiteTrim: 0xf8fafc, stoneTrim: 0x8c857b, ironDark: 0x1e293b, rawConcrete: 0x94a3b8, bambooPole: 0xb48a5a, scaffoldGreenSolid: 0x15803d, craneYellow: 0xeab308, scaffoldNetMat: 0x2f8f5b }),
  };

  // every object is collapsed into as few draw calls as possible
  const statics = [];
  const flatten = (obj) => (obj && obj.isObject3D ? obj : obj.group);
  const place = (obj, x, y, z, yaw, scale = [1, 1, 1], dynamic = false) => {
    const g = flatten(obj);
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    g.scale.set(...scale);
    g.updateMatrixWorld(true);
    if (dynamic) root.add(g);
    else statics.push(g);
    return g;
  };
  const atTrack = (obj, s, d, scale, flip = false, dynamic = false) => {
    const f = track.at(s, d);
    return place(obj, f.x, f.y, f.z, f.heading + (flip ? Math.PI : 0), scale, dynamic);
  };

  // start / finish: gantry, main grandstand, secondary stand
  const gantry = B.buildAsset6StartGantry(mB);
  const w0 = track.at(2).w;
  atTrack(gantry, 2, 0, [(w0 + 2.4) / 16.4, 1, 1], false, true);
  const stand = (s, side, build) => {
    const w = track.at(s).w;
    // studio stands face -x when unrotated (i.e. they belong on the left of the track)
    atTrack(build(mB), s, side * (w / 2 + 8.5), [1, 1, 1], side > 0);
  };
  stand(-30, -1, B.buildAsset4MainYellowGrandstand);
  stand(24, -1, B.buildAsset5SecondaryGrandstand);
  stand(-58, 1, B.buildAsset5SecondaryGrandstand);
  const lisboa = track.sections.find((c) => c.name === 'Lisboa Bend')?.s ?? 0;
  stand(lisboa - 45, -1, B.buildAsset5SecondaryGrandstand);
  stand(lisboa - 75, -1, B.buildAsset5SecondaryGrandstand);

  // overhead structures, stretched to the local road width
  const over = (build, s, clear) => {
    const g = flatten(build(mC));
    const size = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
    const sx = Math.max(1, (track.at(s).w + clear) / Math.min(size.x, 18));
    atTrack(g, s, 0, [sx, 1, 1]);
  };
  over(C.buildAsset10LisboaSponsorArch, lisboa - 110, 4);
  over(C.buildAsset9TrussFootbridge, track.length * 0.035 + 150, 5);
  over(C.buildAsset9TrussFootbridge, track.length * 0.93, 5);

  // Hotel Lisboa + Grand Lisboa lotus tower
  const gl = data.landmarks.grandLisboa;
  place(E.buildAsset18GrandLisboaLandmark(mE), gl[0], Math.max(0, ground(...gl)), gl[1], Math.PI * 0.25, [2.4, 3.2, 2.4]);

  collapse(root, statics);

  const b = new ChunkBuilder(mats);
  // Guia Fortress and lighthouse on the summit
  const [lx, lz] = data.landmarks.lighthouse, ly = ground(lx, lz);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    box(b, 'white', lx + Math.cos(a) * 24, ly + 1.5, lz + Math.sin(a) * 24, 10, 5, 2, -a + Math.PI / 2);
  }
  const column = (mat, x, y, z, r0, r1, height, sides = 14, color) => {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, c = ((i + 1) / sides) * Math.PI * 2;
      b.quad(mat, [x + Math.cos(a) * r0, y, z + Math.sin(a) * r0], [x + Math.cos(c) * r0, y, z + Math.sin(c) * r0],
        [x + Math.cos(c) * r1, y + height, z + Math.sin(c) * r1], [x + Math.cos(a) * r1, y + height, z + Math.sin(a) * r1], [0, 0, 1, 1], color);
    }
  };
  column('white', lx, ly, lz, 5, 3.6, 15);
  column('red', lx, ly + 15, lz, 4.4, 4.4, 1);
  column('lamp', lx, ly + 16, lz, 2.4, 2.4, 3);
  column('red', lx, ly + 19, lz, 3, 0.2, 2.6);
  box(b, 'white', lx + 12, ly + 3.5, lz + 4, 14, 7, 8);
  box(b, 'red', lx + 12, ly + 7.4, lz + 4, 15, 0.9, 9);
  // Macau Tower on the southern skyline
  const [tx, tz] = data.landmarks.macauTower;
  column('concrete', tx, 0, tz, 15, 8, 200);
  column('concrete', tx, 200, tz, 9, 24, 14);
  column('glass', tx, 214, tz, 24, 24, 16);
  column('concrete', tx, 230, tz, 24, 6, 12);
  column('steel', tx, 242, tz, 2.5, 0.8, 96, 6);
  b.build(root, true);

  // crowds along the fences of the fast sections
  if (preset.crowd) {
    const cb = new ChunkBuilder(mats);
    for (let s = -300; s < 260; s += 8) {
      const f = track.at(s), g = track.at(s + 8);
      for (const side of [1, -1]) {
        if (side < 0 && s > -60 && s < 50) continue;
        const d0 = side * (f.w / 2 + 6), d1 = side * (g.w / 2 + 6);
        const a = track.at(s, d0), c = track.at(s + 8, d1);
        cb.quad('crowd', [a.x, a.y + 0.4, a.z], [c.x, c.y + 0.4, c.z], [c.x, c.y + 2.6, c.z], [a.x, a.y + 2.6, a.z], [0, 0, 0.45, 1]);
        cb.quad('steel', [a.x, a.y - 0.1, a.z], [c.x, c.y - 0.1, c.z], [c.x, c.y + 0.4, c.z], [a.x, a.y + 0.4, a.z]);
      }
    }
    cb.build(root);
  }
  return { setStartLights: gantry.setLightsState };
}
