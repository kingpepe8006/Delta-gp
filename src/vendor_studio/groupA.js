// Extracted from the provided Macau 2026 Group A studio (tools/extract_studios.py).
import * as THREE from 'three';


// =========================================================================
// 0. PRE-ALLOCATED SCRATCH MATH (ZERO PER-FRAME ALLOCATION)
// =========================================================================
const _vA = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _vScale = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Aligns a unit-height cylinder/strut mesh (height 1 along local +Y)
 * between two 3D points pA and pB without allocating any objects.
 */
function alignStrut(mesh, pA, pB, thicknessX = 1, thicknessZ = 1) {
  _vDir.subVectors(pB, pA);
  const len = _vDir.length();
  if (len < 1e-5) {
    mesh.scale.set(0, 0, 0);
    return;
  }
  mesh.position.addVectors(pA, pB).multiplyScalar(0.5);
  _vDir.normalize();
  _quat.setFromUnitVectors(_vUp, _vDir);
  mesh.quaternion.copy(_quat);
  mesh.scale.set(thicknessX, len, thicknessZ);
}

/**
 * Merges an array of BufferGeometries into one non-indexed BufferGeometry
 * with position, normal, and uv attributes.
 */
function mergeGeometriesSimple(geoms) {
  let totalVerts = 0;
  const prepared = geoms.map((src) => {
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    totalVerts += g.getAttribute('position').count;
    return g;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of prepared) {
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    positions.set(pos.array, offset * 3);
    normals.set(nrm.array, offset * 3);
    uvs.set(uv.array, offset * 2);
    offset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * Generates a squircle cross-section ring in the XY plane at depth z.
 * Points wind CCW when viewed from +Z toward -Z.
 */
function makeSquircleRing(z, rx, ry, yCenter, power = 2.4, nPts = 18, topFlat = 0) {
  const ring = [];
  const exp = 2 / power;
  for (let i = 0; i < nPts; i++) {
    const ang = (i / nPts) * Math.PI * 2;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const x = Math.sign(c) * Math.pow(Math.abs(c), exp) * rx;
    let y = Math.sign(s) * Math.pow(Math.abs(s), exp) * ry;
    if (topFlat > 0 && y > 0) {
      y *= 1 - topFlat * (y / ry);
    }
    ring.push([x, yCenter + y, z]);
  }
  return ring;
}

/**
 * Creates a lofted BufferGeometry from an array of equal-length cross-section rings.
 * Winding produces outward-facing normals when rings advance along +Z (with CCW XY rings)
 * or along +X (with airfoil rings).
 */
function createLoftedGeometry(rings, closedRing = true, capEnds = true) {
  if (!rings || rings.length < 2) {
    throw new Error('createLoftedGeometry requires at least 2 cross-section rings.');
  }
  const nRings = rings.length;
  const nPts = rings[0].length;
  for (let r = 1; r < nRings; r++) {
    if (rings[r].length !== nPts) {
      throw new Error(`createLoftedGeometry: ring ${r} has ${rings[r].length} points, expected ${nPts}.`);
    }
  }

  const positions = [];
  const uvs = [];

  const pushVert = (ringIdx, ptIdx) => {
    const p = rings[ringIdx][ptIdx % nPts];
    positions.push(p[0], p[1], p[2]);
    uvs.push(ptIdx / nPts, ringIdx / Math.max(1, nRings - 1));
  };

  const segCount = closedRing ? nPts : nPts - 1;
  for (let r = 0; r < nRings - 1; r++) {
    for (let i = 0; i < segCount; i++) {
      const next = (i + 1) % nPts;
      // Triangle 1: (r, i) -> (r, next) -> (r+1, i) [outward]
      pushVert(r, i);
      pushVert(r, next);
      pushVert(r + 1, i);
      // Triangle 2: (r, next) -> (r+1, next) -> (r+1, i) [outward]
      pushVert(r, next);
      pushVert(r + 1, next);
      pushVert(r + 1, i);
    }
  }

  if (capEnds && closedRing) {
    // Rear cap (ring 0, outward normal -Z / -X)
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < nPts; i++) {
      cx += rings[0][i][0];
      cy += rings[0][i][1];
      cz += rings[0][i][2];
    }
    cx /= nPts; cy /= nPts; cz /= nPts;
    for (let i = 0; i < nPts; i++) {
      const next = (i + 1) % nPts;
      positions.push(cx, cy, cz);
      uvs.push(0.5, 0);
      pushVert(0, next);
      pushVert(0, i);
    }

    // Front cap (last ring, outward normal +Z / +X)
    const last = nRings - 1;
    cx = 0; cy = 0; cz = 0;
    for (let i = 0; i < nPts; i++) {
      cx += rings[last][i][0];
      cy += rings[last][i][1];
      cz += rings[last][i][2];
    }
    cx /= nPts; cy /= nPts; cz /= nPts;
    for (let i = 0; i < nPts; i++) {
      const next = (i + 1) % nPts;
      positions.push(cx, cy, cz);
      uvs.push(0.5, 1);
      pushVert(last, i);
      pushVert(last, next);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a swept, cambered airfoil wing blade along the X axis (-halfSpan to +halfSpan).
 */
function createAirfoilBlade(
  halfSpan,
  chord,
  thickness,
  sweepZ = 0,
  camber = 0.015,
  dihedralY = 0,
  pitchRad = 0,
  spanSegs = 12,
  profilePts = 12
) {
  const rings = [];
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);

  for (let s = 0; s <= spanSegs; s++) {
    const u = (s / spanSegs) * 2 - 1; // -1 .. +1
    const absU = Math.abs(u);
    const x = u * halfSpan;
    const localChord = chord * (1 - 0.14 * absU);
    const zOff = -sweepZ * absU;
    const yOff = dihedralY * absU;

    const ring = [];
    for (let pi = 0; pi < profilePts; pi++) {
      const ang = (pi / profilePts) * Math.PI * 2;
      const pzLocal = Math.cos(ang) * 0.5 * localChord; // +Z leading, -Z trailing
      const pyRaw = -Math.sin(ang) * thickness * 0.5;   // -Y as ang increases -> outward normal
      const camb = (1 - Math.pow((2 * pzLocal) / localChord, 2)) * camber;
      const pyLocal = pyRaw + camb;

      // Pitch rotation around X axis
      const rotY = pyLocal * cosP - pzLocal * sinP;
      const rotZ = pyLocal * sinP + pzLocal * cosP;
      ring.push([x, yOff + rotY, zOff + rotZ]);
    }
    rings.push(ring);
  }
  return createLoftedGeometry(rings, true, true);
}

/**
 * Traverses a Group to count total triangles and static/dynamic mesh draw calls.
 */
function measureAsset(root) {
  let tris = 0;
  let meshes = 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.userData && obj.userData.isParticlePool) return;
    meshes += 1;
    const g = obj.geometry;
    if (g) {
      if (g.index) {
        tris += g.index.count / 3;
      } else if (g.attributes.position) {
        tris += g.attributes.position.count / 3;
      }
    }
  });
  return { tris: Math.round(tris), meshes };
}

// =========================================================================
// 1. PROCEDURAL TEXTURES & STUDIO ENVIRONMENT (ZERO EXTERNAL ASSETS)
// =========================================================================

/**
 * Generates a 1024x1024 mock of `macau_f1_car_atlas.webp` and copies it
 * to the Atlas Preview canvas in the UI.
 */
function createMacauCarAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // Q1 (top-left): SF-26 Scarlet Livery + Racing Number & Stripe
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#f4f4f6';
  ctx.fillRect(0, 190, 512, 34);
  ctx.fillStyle = '#ffd100';
  ctx.fillRect(0, 224, 512, 16);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 120px Inter, sans-serif';
  ctx.fillText('26', 64, 155);
  ctx.fillStyle = '#111827';
  ctx.font = '700 32px Inter, sans-serif';
  ctx.fillText('MACAU GP · GUIA', 64, 330);

  // Q2 (top-right): Twill Carbon Weave
  ctx.fillStyle = '#15181e';
  ctx.fillRect(512, 0, 512, 512);
  for (let y = 0; y < 512; y += 16) {
    for (let x = 512; x < 1024; x += 16) {
      const odd = ((x + y) / 16) % 2 === 0;
      ctx.fillStyle = odd ? '#232833' : '#101318';
      ctx.fillRect(x, y, 14, 14);
    }
  }

  // Q3 (bottom-left): Steering Wheel Telemetry LCD Screen (UV [0..0.5, 0..0.5])
  ctx.fillStyle = '#070b12';
  ctx.fillRect(0, 512, 512, 512);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 530, 476, 476);

  // Top status bar on LCD
  ctx.fillStyle = '#10b981';
  ctx.fillRect(36, 550, 180, 44);
  ctx.fillStyle = '#04120c';
  ctx.font = '800 28px JetBrains Mono, monospace';
  ctx.fillText('AERO: SM', 50, 582);

  ctx.fillStyle = '#e11d48';
  ctx.fillRect(296, 550, 180, 44);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('SOC 88%', 318, 582);

  // Big gear indicator
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 170px JetBrains Mono, monospace';
  ctx.fillText('7', 196, 790);

  // Delta & speed telemetry
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 42px JetBrains Mono, monospace';
  ctx.fillText('312 KPH', 48, 895);
  ctx.fillStyle = '#22c55e';
  ctx.fillText('-0.24', 320, 895);

  // Tyre temp mini blocks
  const temps = [
    [48, 925, '#f59e0b', 'FL 94'],
    [162, 925, '#f59e0b', 'FR 96'],
    [276, 925, '#ef4444', 'RL 102'],
    [390, 925, '#ef4444', 'RR 101'],
  ];
  ctx.font = '700 20px JetBrains Mono, monospace';
  for (const [tx, ty, col, txt] of temps) {
    ctx.fillStyle = col;
    ctx.fillRect(tx, ty, 94, 48);
    ctx.fillStyle = '#090c10';
    ctx.fillText(txt, tx + 10, ty + 31);
  }

  // Q4 (bottom-right): Wing Sponsor & Safety Bands
  ctx.fillStyle = '#181c24';
  ctx.fillRect(512, 512, 512, 512);
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(512, 540, 512, 90);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 48px Inter, sans-serif';
  ctx.fillText('SCUDERIA 26', 560, 602);
  ctx.fillStyle = '#ffd100';
  ctx.fillRect(512, 660, 512, 42);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(512, 740, 512, 60);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(512, 820, 512, 60);

  // Copy into UI preview canvas
  const prevCanvas = document.getElementById('atlas-preview-canvas');
  if (prevCanvas) {
    const pctx = prevCanvas.getContext('2d');
    pctx.drawImage(canvas, 0, 0, prevCanvas.width, prevCanvas.height);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCarbonBumpTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#606060';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#a8a8a8' : '#303030';
      ctx.fillRect(x, y, 7, 7);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 18);
  return tex;
}

function createBlobShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 512);
  const grad = ctx.createRadialGradient(128, 256, 20, 128, 256, 124);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.85)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.85, 'rgba(0, 0, 0, 0.16)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.save();
  ctx.scale(1, 2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.restore();
  return new THREE.CanvasTexture(c);
}

function createSmokeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0, 'rgba(220, 226, 236, 0.85)');
  g.addColorStop(0.45, 'rgba(180, 190, 205, 0.42)');
  g.addColorStop(1, 'rgba(140, 150, 165, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/**
 * Generates a lightweight procedural studio softbox environment map via PMREMGenerator
 * so the glossy PBR Hero car shows crisp showroom highlights without external HDR files.
 */
function createProceduralEnvMap(renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x101520);

  const stripMat1 = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const stripMat2 = new THREE.MeshBasicMaterial({ color: 0xbfd8ff });
  const stripMat3 = new THREE.MeshBasicMaterial({ color: 0xffedd5 });

  const topStrip = new THREE.Mesh(new THREE.PlaneGeometry(14, 3), stripMat1);
  topStrip.position.set(0, 6, 0);
  topStrip.rotation.x = Math.PI / 2;
  envScene.add(topStrip);

  const leftStrip = new THREE.Mesh(new THREE.PlaneGeometry(12, 2.2), stripMat2);
  leftStrip.position.set(-7, 2.8, 0);
  leftStrip.rotation.y = Math.PI / 2;
  envScene.add(leftStrip);

  const rightStrip = new THREE.Mesh(new THREE.PlaneGeometry(12, 2.2), stripMat3);
  rightStrip.position.set(7, 2.8, 0);
  rightStrip.rotation.y = -Math.PI / 2;
  envScene.add(rightStrip);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

// =========================================================================
// 2. ASSET 1 — HERO 2026-SPEC F1 CAR (SF-26 SILHOUETTE)
// =========================================================================
function buildHero2026F1Car(sharedMats) {
  const root = new THREE.Group();
  root.name = 'Hero2026F1Car';

  const {
    liveryMat,
    whiteTrimMat,
    yellowAccentMat,
    carbonMat,
    gunmetalMat,
    tyreMat,
    wheelCoverMat,
    redStripeMat,
    helmetMat,
    visorMat,
    lcdMat,
    ledRedMat,
    shadowMat,
    smokeTex,
  } = sharedMats;

  const allMaterialsForWireframe = new Set([
    liveryMat,
    whiteTrimMat,
    yellowAccentMat,
    carbonMat,
    gunmetalMat,
    tyreMat,
    wheelCoverMat,
    helmetMat,
  ]);

  const addMesh = (geom, mat, parent = root, name = '') => {
    const m = new THREE.Mesh(geom, mat);
    if (name) m.name = name;
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  };

  // ---- 1. MONOCOQUE, NOSE CONE & COCKPIT ----
  const noseRings = [
    makeSquircleRing(-1.45, 0.14, 0.14, 0.34, 2.2, 18),        // gearbox rear
    makeSquircleRing(-0.75, 0.25, 0.24, 0.37, 2.4, 18, 0.06),  // engine waist
    makeSquircleRing(0.05, 0.31, 0.26, 0.35, 2.8, 18, 0.05),   // cockpit mid
    makeSquircleRing(0.85, 0.29, 0.21, 0.33, 3.0, 18, 0.02),   // front bulkhead
    makeSquircleRing(1.42, 0.20, 0.13, 0.28, 2.8, 18),         // nose mid-rear
    makeSquircleRing(1.98, 0.125, 0.085, 0.21, 2.6, 18),       // nose mid-front
    makeSquircleRing(2.38, 0.075, 0.052, 0.16, 2.4, 18),       // nose taper
    makeSquircleRing(2.50, 0.048, 0.036, 0.145, 2.2, 18),      // nose tip
  ];
  addMesh(createLoftedGeometry(noseRings, true, true), liveryMat, root, 'MonocoqueNose');

  // Dark cockpit recess tub
  const cockpitRecess = addMesh(new THREE.BoxGeometry(0.42, 0.22, 0.88), carbonMat, root, 'CockpitRecess');
  cockpitRecess.position.set(0, 0.50, 0.18);

  // White & yellow SF-26 nose stripe accents
  const noseStripe = addMesh(new THREE.BoxGeometry(0.11, 0.012, 1.35), whiteTrimMat, root, 'NoseStripe');
  noseStripe.position.set(0, 0.365, 1.62);
  noseStripe.rotation.x = 0.175;

  const noseYellow = addMesh(new THREE.BoxGeometry(0.05, 0.014, 1.15), yellowAccentMat, root, 'NoseYellow');
  noseYellow.position.set(0, 0.372, 1.60);
  noseYellow.rotation.x = 0.175;

  // ---- 2. FLAT CARBON FLOOR PLANK, EDGE FENCES & DIFFUSER STRAKES ----
  const floorPlank = addMesh(new THREE.BoxGeometry(1.74, 0.038, 2.75), carbonMat, root, 'FloorPlank');
  floorPlank.position.set(0, 0.092, -0.25);

  const floorBib = addMesh(new THREE.BoxGeometry(0.46, 0.035, 0.52), carbonMat, root, 'FloorTtray');
  floorBib.position.set(0, 0.095, 1.26);

  // Outer floor edge fences + white accent trim
  for (const s of [-1, 1]) {
    const edgeWing = addMesh(new THREE.BoxGeometry(0.055, 0.075, 2.35), carbonMat, root);
    edgeWing.position.set(s * 0.885, 0.125, -0.22);

    const edgeAccent = addMesh(new THREE.BoxGeometry(0.016, 0.022, 2.25), whiteTrimMat, root);
    edgeAccent.position.set(s * 0.916, 0.145, -0.22);

    // Front floor Venturi inlet fences
    for (let f = 0; f < 3; f++) {
      const fence = addMesh(new THREE.BoxGeometry(0.018, 0.14, 0.42), carbonMat, root);
      fence.position.set(s * (0.42 + f * 0.18), 0.16, 1.02 - f * 0.04);
      fence.rotation.y = s * -0.18;
    }
  }

  // Rear diffuser ramp & vertical strakes
  const diffRamp = addMesh(new THREE.BoxGeometry(1.12, 0.04, 0.72), carbonMat, root, 'DiffuserRamp');
  diffRamp.position.set(0, 0.18, -1.86);
  diffRamp.rotation.x = 0.24;

  for (const xStrake of [-0.46, -0.22, 0.22, 0.46]) {
    const strake = addMesh(new THREE.BoxGeometry(0.02, 0.19, 0.62), carbonMat, root);
    strake.position.set(xStrake, 0.175, -1.88);
  }

  // ---- 3. FRONT WING & ACTIVE AERO FLAP (3-ELEMENT SWEPT) ----
  const frontWingGroup = new THREE.Group();
  frontWingGroup.name = 'FrontWingGroup';
  frontWingGroup.position.set(0, 0.105, 2.32);
  root.add(frontWingGroup);

  // Element 1: Mainplane (swept)
  addMesh(createAirfoilBlade(0.89, 0.24, 0.026, 0.11, 0.014, 0.018, 0.05), carbonMat, frontWingGroup, 'FW_Main');
  // Element 2: Mid flap
  const fwMid = addMesh(createAirfoilBlade(0.87, 0.16, 0.020, 0.10, 0.012, 0.024, 0.16), liveryMat, frontWingGroup, 'FW_Mid');
  fwMid.position.set(0, 0.045, -0.14);

  // Element 3: Articulated upper active-aero flap (pivots flat in SM)
  const frontActiveFlap = new THREE.Group();
  frontActiveFlap.name = 'frontActiveFlap';
  frontActiveFlap.position.set(0, 0.085, -0.24);
  frontWingGroup.add(frontActiveFlap);
  const fwUpper = addMesh(createAirfoilBlade(0.85, 0.14, 0.018, 0.09, 0.010, 0.028, 0.30), liveryMat, frontActiveFlap, 'FW_UpperActive');
  fwUpper.position.set(0, 0.022, -0.055);
  const fwUpperEdge = addMesh(new THREE.BoxGeometry(1.66, 0.012, 0.022), whiteTrimMat, frontActiveFlap);
  fwUpperEdge.position.set(0, 0.046, -0.115);

  // Front wing endplates & diveplanes
  for (const s of [-1, 1]) {
    const ep = addMesh(new THREE.BoxGeometry(0.022, 0.26, 0.50), liveryMat, frontWingGroup);
    ep.position.set(s * 0.90, 0.11, -0.15);
    ep.rotation.z = s * -0.12;
    const dive = addMesh(new THREE.BoxGeometry(0.065, 0.014, 0.24), carbonMat, frontWingGroup);
    dive.position.set(s * 0.935, 0.12, -0.10);
    dive.rotation.x = 0.22;
  }

  // ---- 4. SIDEPODS, ENGINE COVER, AIRBOX & SHARK FIN ----
  for (const s of [-1, 1]) {
    const spRings = [
      makeSquircleRing(-1.42, 0.12, 0.11, 0.29, 2.4, 18),        // Rear coke-bottle exit
      makeSquircleRing(-0.92, 0.24, 0.18, 0.34, 2.8, 18, 0.02),  // Rearward downwash taper
      makeSquircleRing(-0.22, 0.33, 0.23, 0.38, 3.0, 18, 0.03),  // Mid sidepod maximum shoulder
      makeSquircleRing(0.45, 0.30, 0.20, 0.42, 3.2, 18, 0.04),   // Front undercut shoulder
      makeSquircleRing(0.76, 0.24, 0.12, 0.46, 3.0, 18, 0.02),   // Overbite cooling inlet lip
    ];
    // Translate ring outward (do not negate x so CCW winding stays outward on both sides)
    const shiftedRings = spRings.map((r, idx) =>
      r.map(([x, y, z]) => {
        const xBase = [0.22, 0.38, 0.47, 0.45, 0.42][idx];
        return [s * xBase + x * 0.92, y, z];
      })
    );
    addMesh(createLoftedGeometry(shiftedRings, true, true), liveryMat, root, s > 0 ? 'SidepodL' : 'SidepodR');

    // Dark recessed horizontal cooling inlet
    const inlet = addMesh(new THREE.BoxGeometry(0.38, 0.11, 0.12), carbonMat, root);
    inlet.position.set(s * 0.44, 0.45, 0.72);
    inlet.rotation.x = 0.08;

    // White trim sweep along sidepod shoulder
    const spTrim = addMesh(new THREE.BoxGeometry(0.06, 0.018, 1.32), whiteTrimMat, root);
    spTrim.position.set(s * 0.56, 0.59, -0.02);
    spTrim.rotation.x = -0.11;
    spTrim.rotation.y = s * -0.09;

    // Angled dark louvered cooling gills along upper deck
    for (let g = 0; g < 6; g++) {
      const gill = addMesh(new THREE.BoxGeometry(0.14, 0.014, 0.026), carbonMat, root);
      gill.position.set(s * (0.45 - g * 0.02), 0.575 - g * 0.024, 0.26 - g * 0.14);
      gill.rotation.set(0.12, s * 0.35, 0);
    }
  }

  // Engine cover spine & overhead roll-hoop airbox scoop
  const coverRings = [
    makeSquircleRing(-1.45, 0.06, 0.12, 0.52, 2.2, 14),
    makeSquircleRing(-0.92, 0.14, 0.22, 0.62, 2.4, 14),
    makeSquircleRing(-0.42, 0.18, 0.24, 0.71, 2.2, 14, 0.05),
    makeSquircleRing(-0.18, 0.16, 0.18, 0.80, 1.9, 14, 0.06), // Roll-hoop peak
  ];
  addMesh(createLoftedGeometry(coverRings, true, true), liveryMat, root, 'EngineCover');

  // Dark hollowed roll-hoop airbox intake facing forward
  const airboxHole = addMesh(new THREE.CylinderGeometry(0.085, 0.072, 0.09, 3), carbonMat, root, 'AirboxIntake');
  airboxHole.position.set(0, 0.835, -0.165);
  airboxHole.rotation.set(Math.PI / 2, 0, Math.PI);

  // T-cam pod above roll-hoop
  const tCamBar = addMesh(new THREE.BoxGeometry(0.30, 0.022, 0.045), carbonMat, root, 'TCamBar');
  tCamBar.position.set(0, 0.99, -0.22);
  const tCamStalk = addMesh(new THREE.BoxGeometry(0.028, 0.085, 0.055), yellowAccentMat, root);
  tCamStalk.position.set(0, 0.95, -0.22);

  // Crisp central rear shark fin blade
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.24, 0.88);
  finShape.lineTo(-1.46, 0.69);
  finShape.lineTo(-1.46, 0.50);
  finShape.lineTo(-0.24, 0.62);
  finShape.closePath();
  const finGeom = new THREE.ExtrudeGeometry(finShape, { depth: 0.016, bevelEnabled: false });
  finGeom.rotateY(Math.PI / 2);
  const sharkFin = addMesh(finGeom, liveryMat, root, 'SharkFin');
  sharkFin.position.set(-0.008, 0, 0);

  // ---- 5. HALO, WING MIRRORS, HELMET & STEERING WHEEL ----
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.30, 0.61, -0.14),
    new THREE.Vector3(-0.31, 0.69, 0.16),
    new THREE.Vector3(-0.20, 0.72, 0.44),
    new THREE.Vector3(0.0, 0.71, 0.56),
    new THREE.Vector3(0.20, 0.72, 0.44),
    new THREE.Vector3(0.31, 0.69, 0.16),
    new THREE.Vector3(0.30, 0.61, -0.14),
  ]);
  addMesh(new THREE.TubeGeometry(haloCurve, 28, 0.026, 10, false), carbonMat, root, 'HaloArch');

  const haloPillar = addMesh(new THREE.BoxGeometry(0.038, 0.24, 0.11), carbonMat, root, 'HaloPillar');
  haloPillar.position.set(0, 0.61, 0.63);
  haloPillar.rotation.x = 0.52;

  // Rectangular wing mirrors with dual stays
  for (const s of [-1, 1]) {
    const mHousing = addMesh(new THREE.BoxGeometry(0.16, 0.055, 0.085), liveryMat, root);
    mHousing.position.set(s * 0.50, 0.65, 0.56);
    mHousing.rotation.y = s * -0.18;
    const mLowerVane = addMesh(new THREE.BoxGeometry(0.20, 0.012, 0.035), carbonMat, root);
    mLowerVane.position.set(s * 0.40, 0.625, 0.56);
    const mVertStalk = addMesh(new THREE.BoxGeometry(0.014, 0.09, 0.032), carbonMat, root);
    mVertStalk.position.set(s * 0.46, 0.59, 0.56);
  }

  // Oval driver helmet with glossy dark visor
  const helmet = addMesh(new THREE.SphereGeometry(0.128, 18, 14), helmetMat, root, 'DriverHelmet');
  helmet.position.set(0, 0.66, 0.08);
  helmet.scale.set(0.92, 1.0, 1.15);
  const visor = addMesh(new THREE.SphereGeometry(0.132, 16, 10, -0.75, 1.5, 1.12, 0.55), visorMat, root, 'HelmetVisor');
  visor.position.set(0, 0.665, 0.105);
  visor.scale.set(0.92, 0.96, 1.05);

  // Steering Wheel Group (rotates smoothly with steering input)
  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.name = 'SteeringWheel';
  steeringWheelGroup.position.set(0, 0.54, 0.48);
  steeringWheelGroup.rotation.x = -0.35;
  root.add(steeringWheelGroup);

  addMesh(new THREE.BoxGeometry(0.24, 0.125, 0.022), carbonMat, steeringWheelGroup, 'SWBody');
  for (const s of [-1, 1]) {
    const grip = addMesh(new THREE.CylinderGeometry(0.018, 0.018, 0.115, 8), tyreMat, steeringWheelGroup);
    grip.position.set(s * 0.112, 0, 0);
  }
  // LCD telemetry screen mapped to Atlas Quadrant 3 (bottom-left)
  const lcdGeom = new THREE.PlaneGeometry(0.125, 0.082);
  const lcdUv = lcdGeom.getAttribute('uv');
  for (let i = 0; i < lcdUv.count; i++) {
    lcdUv.setXY(i, lcdUv.getX(i) * 0.5, lcdUv.getY(i) * 0.5);
  }
  const lcdMesh = addMesh(lcdGeom, lcdMat, steeringWheelGroup, 'SW_LCD');
  lcdMesh.position.set(0, -0.008, -0.013);
  lcdMesh.rotation.y = Math.PI;

  // 9-LED top shift strip (3 green, 3 red, 3 blue)
  const shiftLeds = [];
  for (let i = 0; i < 9; i++) {
    const colorHex = i < 3 ? 0x22c55e : i < 6 ? 0xef4444 : 0x3b82f6;
    const m = new THREE.MeshBasicMaterial({ color: 0x111827 });
    const led = addMesh(new THREE.BoxGeometry(0.012, 0.010, 0.006), m, steeringWheelGroup);
    led.position.set(0.056 - i * 0.014, 0.048, -0.013);
    shiftLeds.push({ mat: m, activeColor: new THREE.Color(colorHex) });
  }

  // ---- 6. 2026 NARROW WHEELS, BRAKE DISCS & WAKE DEFLECTORS ----
  const buildTyreGeometry = (width, radius) => {
    const hw = width * 0.5;
    const pts = [
      new THREE.Vector2(radius * 0.56, -hw),
      new THREE.Vector2(radius * 0.90, -hw),
      new THREE.Vector2(radius * 0.985, -hw * 0.86),
      new THREE.Vector2(radius, -hw * 0.62),
      new THREE.Vector2(radius, hw * 0.62),
      new THREE.Vector2(radius * 0.985, hw * 0.86),
      new THREE.Vector2(radius * 0.90, hw),
      new THREE.Vector2(radius * 0.56, hw),
    ];
    const g = new THREE.LatheGeometry(pts, 28);
    g.rotateZ(Math.PI / 2);
    return g;
  };

  const frontTyreGeom = buildTyreGeometry(0.275, 0.352);
  const rearTyreGeom = buildTyreGeometry(0.375, 0.360);

  const wheelsSpin = [];
  const frontSteerPivots = [];
  const brakeGlowMats = [];
  const brakeHaloMats = [];
  const steeringArmLocals = [];

  const wheelSpecs = [
    { name: 'FL', x: 0.815, y: 0.352, z: 1.70, w: 0.275, r: 0.352, front: true, side: 1 },
    { name: 'FR', x: -0.815, y: 0.352, z: 1.70, w: 0.275, r: 0.352, front: true, side: -1 },
    { name: 'RL', x: 0.765, y: 0.360, z: -1.70, w: 0.375, r: 0.360, front: false, side: 1 },
    { name: 'RR', x: -0.765, y: 0.360, z: -1.70, w: 0.375, r: 0.360, front: false, side: -1 },
  ];

  for (const spec of wheelSpecs) {
    const pivot = new THREE.Group();
    pivot.name = `WheelPivot_${spec.name}`;
    pivot.position.set(spec.x, spec.y, spec.z);
    root.add(pivot);

    const spinGroup = new THREE.Group();
    pivot.add(spinGroup);
    wheelsSpin.push({ group: spinGroup, radius: spec.r });

    addMesh(spec.front ? frontTyreGeom : rearTyreGeom, tyreMat, spinGroup, `Tyre_${spec.name}`);

    const stripe = addMesh(new THREE.TorusGeometry(spec.r * 0.76, 0.0085, 8, 28), redStripeMat, spinGroup);
    stripe.rotation.y = Math.PI / 2;
    stripe.position.set(spec.side * (spec.w * 0.502), 0, 0);

    const cover = addMesh(new THREE.CylinderGeometry(spec.r * 0.59, spec.r * 0.59, 0.02, 22), wheelCoverMat, spinGroup);
    cover.rotation.z = Math.PI / 2;
    cover.position.set(spec.side * (spec.w * 0.43), 0, 0);

    const nut = addMesh(new THREE.CylinderGeometry(0.036, 0.042, 0.04, 12), gunmetalMat, spinGroup);
    nut.rotation.z = Math.PI / 2;
    nut.position.set(spec.side * (spec.w * 0.48), 0, 0);

    const duct = addMesh(new THREE.CylinderGeometry(spec.r * 0.46, spec.r * 0.46, spec.w * 0.48, 16), carbonMat, pivot);
    duct.rotation.z = Math.PI / 2;
    duct.position.set(-spec.side * (spec.w * 0.28), 0, 0);

    const bMat = new THREE.MeshStandardMaterial({
      color: 0x22252c,
      emissive: 0xff4500,
      emissiveIntensity: 0.0,
      roughness: 0.5,
      metalness: 0.4,
    });
    const bDisc = addMesh(new THREE.TorusGeometry(spec.r * 0.36, 0.028, 10, 22), bMat, pivot);
    bDisc.rotation.y = Math.PI / 2;
    bDisc.position.set(-spec.side * (spec.w * 0.14), 0, 0);
    brakeGlowMats.push(bMat);

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xff6b1a,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const haloDisc = addMesh(new THREE.RingGeometry(spec.r * 0.26, spec.r * 0.48, 20), haloMat, pivot);
    haloDisc.rotation.y = Math.PI / 2;
    haloDisc.position.set(-spec.side * (spec.w * 0.16), 0, 0);
    brakeHaloMats.push(haloMat);

    if (spec.front) {
      frontSteerPivots.push(pivot);
      const defCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-spec.side * (spec.w * 0.55), 0.04, 0.24),
        new THREE.Vector3(-spec.side * (spec.w * 0.58), 0.29, 0.14),
        new THREE.Vector3(-spec.side * (spec.w * 0.56), 0.39, -0.05),
        new THREE.Vector3(-spec.side * (spec.w * 0.54), 0.26, -0.22),
      ]);
      addMesh(new THREE.TubeGeometry(defCurve, 14, 0.022, 6, false), carbonMat, pivot, `WakeDeflector_${spec.name}`);

      steeringArmLocals.push({
        pivot,
        side: spec.side,
        localPt: new THREE.Vector3(-spec.side * 0.18, 0.02, -0.14),
        rackPt: new THREE.Vector3(spec.side * 0.17, 0.36, 1.54),
      });
    }
  }

  // ---- 7. EXPOSED SUSPENSION RIG (DOUBLE-WISHBONE, PUSHROD & DYNAMIC TIE-ROD) ----
  const unitStrutGeom = new THREE.CylinderGeometry(0.011, 0.011, 1.0, 6);
  const tieRodMeshes = [];

  for (const s of [1, -1]) {
    const upFrontHub = new THREE.Vector3(s * 0.67, 0.45, 1.70);
    const lowFrontHub = new THREE.Vector3(s * 0.67, 0.24, 1.70);

    const wf1 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wf1, new THREE.Vector3(s * 0.15, 0.43, 1.94), upFrontHub, 1.4, 0.7);
    const wf2 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wf2, new THREE.Vector3(s * 0.18, 0.44, 1.48), upFrontHub, 1.4, 0.7);
    const wf3 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wf3, new THREE.Vector3(s * 0.14, 0.22, 1.90), lowFrontHub, 1.5, 0.8);
    const wf4 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wf4, new THREE.Vector3(s * 0.19, 0.23, 1.48), lowFrontHub, 1.5, 0.8);
    const fp = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(fp, new THREE.Vector3(s * 0.17, 0.46, 1.66), lowFrontHub, 0.9, 0.9);

    const tr = addMesh(unitStrutGeom, whiteTrimMat, root, s > 0 ? 'TieRodL' : 'TieRodR');
    tieRodMeshes.push(tr);

    const upRearHub = new THREE.Vector3(s * 0.58, 0.45, -1.70);
    const lowRearHub = new THREE.Vector3(s * 0.58, 0.25, -1.70);
    const wr1 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wr1, new THREE.Vector3(s * 0.14, 0.41, -1.42), upRearHub, 1.5, 0.75);
    const wr2 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wr2, new THREE.Vector3(s * 0.12, 0.40, -1.90), upRearHub, 1.5, 0.75);
    const wr3 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wr3, new THREE.Vector3(s * 0.16, 0.21, -1.45), lowRearHub, 1.5, 0.8);
    const wr4 = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(wr4, new THREE.Vector3(s * 0.14, 0.22, -1.90), lowRearHub, 1.5, 0.8);
    const rp = addMesh(unitStrutGeom, gunmetalMat, root); alignStrut(rp, new THREE.Vector3(s * 0.15, 0.22, -1.62), upRearHub, 0.9, 0.9);
  }

  // ---- 8. REAR WING, SWAN-NECK PYLONS, EXHAUST & RAIN LED ----
  const rearWingGroup = new THREE.Group();
  rearWingGroup.position.set(0, 0.79, -2.02);
  root.add(rearWingGroup);

  for (const s of [-1, 1]) {
    const snCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.048, -0.34, 0.28),
      new THREE.Vector3(s * 0.048, -0.05, 0.16),
      new THREE.Vector3(s * 0.048, 0.11, 0.06),
      new THREE.Vector3(s * 0.048, 0.02, -0.02),
    ]);
    addMesh(new THREE.TubeGeometry(snCurve, 12, 0.014, 6, false), carbonMat, rearWingGroup);
  }

  addMesh(createAirfoilBlade(0.49, 0.24, 0.032, 0.0, 0.012, 0.02, 0.18), carbonMat, rearWingGroup, 'RearMainplane');

  const rearActiveFlap = new THREE.Group();
  rearActiveFlap.name = 'rearActiveFlap';
  rearActiveFlap.position.set(0, 0.105, -0.085);
  rearWingGroup.add(rearActiveFlap);
  const rwFlap = addMesh(createAirfoilBlade(0.485, 0.18, 0.024, 0.0, 0.008, 0.018, 0.36), liveryMat, rearActiveFlap, 'RearDRSFlap');
  rwFlap.position.set(0, 0.045, -0.065);

  for (const s of [-1, 1]) {
    const rep = addMesh(new THREE.BoxGeometry(0.022, 0.38, 0.42), liveryMat, rearWingGroup);
    rep.position.set(s * 0.498, -0.01, -0.04);
    const ledStrip = addMesh(new THREE.BoxGeometry(0.016, 0.26, 0.014), ledRedMat, rearWingGroup);
    ledStrip.position.set(s * 0.498, -0.02, -0.252);
  }

  const beam1 = addMesh(createAirfoilBlade(0.42, 0.12, 0.022, 0, 0.008, 0.015, 0.20), carbonMat, root);
  beam1.position.set(0, 0.38, -2.02);
  const beam2 = addMesh(createAirfoilBlade(0.42, 0.11, 0.020, 0, 0.008, 0.015, 0.30), carbonMat, root);
  beam2.position.set(0, 0.44, -2.10);

  const exhaust = addMesh(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 14, 1, true), gunmetalMat, root, 'ExhaustPipe');
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.34, -1.96);
  for (const s of [-1, 1]) {
    const wg = addMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 10, 1, true), gunmetalMat, root);
    wg.rotation.x = Math.PI / 2;
    wg.position.set(s * 0.085, 0.31, -1.98);
  }

  const rainLedMat = new THREE.MeshBasicMaterial({ color: 0xff0022 });
  const rainLed = addMesh(new THREE.BoxGeometry(0.042, 0.095, 0.016), rainLedMat, root, 'RainLED');
  rainLed.position.set(0, 0.295, -2.28);

  // Ground-hugging dark blob shadow quad
  const shadowQuad = addMesh(new THREE.PlaneGeometry(2.35, 5.45), shadowMat, root, 'BlobShadow');
  shadowQuad.rotation.x = -Math.PI / 2;
  shadowQuad.position.set(0, 0.004, 0.12);

  // ---- 9. INSTANCED SMOKE POOL (48 puffs, zero-scale initialized) ----
  const SMOKE_COUNT = 48;
  const smokeGeom = new THREE.PlaneGeometry(0.55, 0.55);
  const smokeMat = new THREE.MeshBasicMaterial({
    map: smokeTex,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const smokeMesh = new THREE.InstancedMesh(smokeGeom, smokeMat, SMOKE_COUNT);
  smokeMesh.name = 'SmokePool';
  smokeMesh.castShadow = false;
  smokeMesh.receiveShadow = false;
  smokeMesh.userData.isParticlePool = true;
  for (let i = 0; i < SMOKE_COUNT; i++) {
    smokeMesh.setMatrixAt(i, _zeroMat);
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
  root.add(smokeMesh);

  const smokeState = Array.from({ length: SMOKE_COUNT }, () => ({
    active: false, life: 0, maxLife: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.3,
  }));
  let smokeCursor = 0;
  let smokeSpawnTimer = 0;

  // ---- 10. INSTANCED KERB SPARK BURST POOL (64 sparks, zero-scale initialized) ----
  const SPARK_COUNT = 64;
  const sparkGeom = new THREE.BoxGeometry(0.014, 0.014, 0.22);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkMesh = new THREE.InstancedMesh(sparkGeom, sparkMat, SPARK_COUNT);
  sparkMesh.name = 'SparkPool';
  sparkMesh.castShadow = false;
  sparkMesh.receiveShadow = false;
  sparkMesh.userData.isParticlePool = true;
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkMesh.setMatrixAt(i, _zeroMat);
  }
  sparkMesh.instanceMatrix.needsUpdate = true;
  root.add(sparkMesh);

  const sparkState = Array.from({ length: SPARK_COUNT }, () => ({
    active: false, life: 0, maxLife: 0.5, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
  }));
  let sparkCursor = 0;

  const triggerSparkBurst = () => {
    for (let i = 0; i < 40; i++) {
      const idx = sparkCursor % SPARK_COUNT;
      sparkCursor++;
      const sp = sparkState[idx];
      sp.active = true;
      sp.life = 0;
      sp.maxLife = 0.28 + Math.random() * 0.42;
      sp.x = (Math.random() - 0.5) * 0.38;
      sp.y = 0.06;
      sp.z = -1.62 + (Math.random() - 0.5) * 0.2;
      sp.vx = (Math.random() - 0.5) * 2.8;
      sp.vy = 0.6 + Math.random() * 2.2;
      sp.vz = -(3.8 + Math.random() * 4.5);
    }
  };

  const update = (dt, elapsed, params) => {
    const { steerRad, speedKmh, brakeGlow, smBlend, smokeEnabled, camera } = params;

    frontActiveFlap.rotation.x = -smBlend * 0.32;
    rearActiveFlap.rotation.x = -smBlend * 0.62;

    for (let i = 0; i < frontSteerPivots.length; i++) {
      frontSteerPivots[i].rotation.y = steerRad;
    }
    steeringWheelGroup.rotation.z = -steerRad * 2.2;

    // Zero-alloc dynamic steering tie-rod alignment
    for (let i = 0; i < steeringArmLocals.length; i++) {
      const info = steeringArmLocals[i];
      _vA.copy(info.localPt);
      info.pivot.localToWorld(_vA);
      root.worldToLocal(_vA);
      alignStrut(tieRodMeshes[i], info.rackPt, _vA, 0.72, 0.72);
    }

    const speedMs = speedKmh / 3.6;
    for (let i = 0; i < wheelsSpin.length; i++) {
      const w = wheelsSpin[i];
      w.group.rotation.x += (speedMs / w.radius) * dt;
    }

    const rpmRatio = Math.min(1, speedKmh / 320);
    const litCount = Math.round(rpmRatio * 9);
    for (let i = 0; i < shiftLeds.length; i++) {
      if (i < litCount) {
        shiftLeds[i].mat.color.copy(shiftLeds[i].activeColor);
      } else {
        shiftLeds[i].mat.color.setHex(0x111827);
      }
    }

    for (let i = 0; i < brakeGlowMats.length; i++) {
      brakeGlowMats[i].emissiveIntensity = brakeGlow * 3.2;
      brakeHaloMats[i].opacity = brakeGlow * 0.55;
    }

    const blinkFreq = speedKmh > 10 ? 7.5 : 2.5;
    const on = Math.sin(elapsed * blinkFreq * Math.PI) > 0;
    rainLedMat.color.setHex(on ? 0xff1133 : 0x220006);

    if (smokeEnabled && speedKmh > 25) {
      smokeSpawnTimer += dt * (speedKmh / 90);
      while (smokeSpawnTimer >= 0.06) {
        smokeSpawnTimer -= 0.06;
        const idx = smokeCursor % SMOKE_COUNT;
        smokeCursor++;
        const p = smokeState[idx];
        const side = idx % 2 === 0 ? 1 : -1;
        p.active = true;
        p.life = 0;
        p.maxLife = 0.75 + Math.random() * 0.45;
        p.x = side * (0.48 + Math.random() * 0.25);
        p.y = 0.14 + Math.random() * 0.12;
        p.z = -2.25;
        p.vx = side * (0.25 + Math.random() * 0.35);
        p.vy = 0.18 + Math.random() * 0.22;
        p.vz = -(2.2 + (speedKmh / 340) * 3.8);
        p.size = 0.35 + Math.random() * 0.25;
      }
    }

    for (let i = 0; i < SMOKE_COUNT; i++) {
      const p = smokeState[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        smokeMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const k = p.life / p.maxLife;
      const sc = p.size * (0.7 + k * 2.1) * (1 - k * 0.35);
      _vPos.set(p.x, p.y, p.z);
      _vScale.set(sc, sc, sc);
      _mat4.compose(_vPos, camera.quaternion, _vScale);
      smokeMesh.setMatrixAt(i, _mat4);
    }
    smokeMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < SPARK_COUNT; i++) {
      const sp = sparkState[i];
      if (!sp.active) continue;
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        sp.active = false;
        sparkMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      sp.vy -= 9.8 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      if (sp.y < 0.015) {
        sp.y = 0.015;
        sp.vy = Math.abs(sp.vy) * 0.42;
        sp.vx *= 0.86;
      }
      const fade = 1 - sp.life / sp.maxLife;
      _vPos.set(sp.x, sp.y, sp.z);
      _vDir.set(sp.vx, sp.vy, sp.vz).normalize();
      _quat.setFromUnitVectors(_vUp, _vDir);
      _vScale.set(fade, fade * 1.4, fade);
      _mat4.compose(_vPos, _quat, _vScale);
      sparkMesh.setMatrixAt(i, _mat4);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
  };

  return { root, update, triggerSparkBurst, materials: allMaterialsForWireframe };
}

// =========================================================================
// 3. ASSET 2 — MULTI-LOD AI RIVAL F1 CAR (MERGED CHASSIS + 4 WHEELS)
// =========================================================================
function buildAIRivalF1Car(sharedMats) {
  const root = new THREE.Group();
  root.name = 'AIRivalF1Car';

  const { liveryMat, tyreMat, shadowMat } = sharedMats;
  const rivalBlueMat = liveryMat.clone();
  rivalBlueMat.color.setHex(0x0284c7);

  const geoms = [];
  const pushBox = (w, h, d, x, y, z, rx = 0, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    geoms.push(g);
  };

  const noseG = new THREE.CylinderGeometry(0.06, 0.28, 2.55, 8);
  noseG.rotateX(Math.PI / 2);
  noseG.scale(1.0, 0.65, 1.0);
  noseG.translate(0, 0.27, 1.25);
  geoms.push(noseG);
  pushBox(0.56, 0.34, 1.75, 0, 0.36, -0.35);

  pushBox(1.80, 0.05, 3.05, 0, 0.10, -0.15);
  pushBox(0.46, 0.28, 1.65, 0.48, 0.32, -0.12);
  pushBox(0.46, 0.28, 1.65, -0.48, 0.32, -0.12);

  pushBox(0.24, 0.36, 1.15, 0, 0.65, -0.68, -0.14);
  pushBox(0.025, 0.28, 1.05, 0, 0.66, -1.18);

  const haloG = new THREE.TorusGeometry(0.29, 0.032, 6, 12, Math.PI);
  haloG.rotateX(Math.PI / 2);
  haloG.translate(0, 0.65, 0.18);
  geoms.push(haloG);

  pushBox(1.82, 0.045, 0.36, 0, 0.12, 2.26, 0.06);
  pushBox(0.03, 0.22, 0.44, 0.90, 0.19, 2.24);
  pushBox(0.03, 0.22, 0.44, -0.90, 0.19, 2.24);

  pushBox(0.98, 0.05, 0.28, 0, 0.84, -2.02, 0.14);
  pushBox(0.03, 0.38, 0.36, 0.49, 0.78, -2.02);
  pushBox(0.03, 0.38, 0.36, -0.49, 0.78, -2.02);
  pushBox(0.06, 0.56, 0.14, 0, 0.56, -1.94);

  const mergedChassisGeom = mergeGeometriesSimple(geoms);
  geoms.forEach((g) => g.dispose());
  const chassisMesh = new THREE.Mesh(mergedChassisGeom, liveryMat);
  chassisMesh.name = 'AI_MergedChassis';
  chassisMesh.castShadow = false;
  chassisMesh.receiveShadow = false;
  root.add(chassisMesh);

  const wheels = [];
  const fWheelG = new THREE.CylinderGeometry(0.352, 0.352, 0.275, 14);
  fWheelG.rotateZ(Math.PI / 2);
  const rWheelG = new THREE.CylinderGeometry(0.360, 0.360, 0.375, 14);
  rWheelG.rotateZ(Math.PI / 2);
  const coords = [
    [0.815, 0.352, 1.70, fWheelG, 0.352],
    [-0.815, 0.352, 1.70, fWheelG, 0.352],
    [0.765, 0.360, -1.70, rWheelG, 0.360],
    [-0.765, 0.360, -1.70, rWheelG, 0.360],
  ];
  for (const [x, y, z, g, r] of coords) {
    const wm = new THREE.Mesh(g, tyreMat);
    wm.position.set(x, y, z);
    wm.castShadow = false;
    wm.receiveShadow = false;
    root.add(wm);
    wheels.push({ mesh: wm, radius: r });
  }

  const shadowQuad = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 5.2), shadowMat);
  shadowQuad.rotation.x = -Math.PI / 2;
  shadowQuad.position.set(0, 0.004, 0.12);
  shadowQuad.castShadow = false;
  shadowQuad.receiveShadow = false;
  root.add(shadowQuad);

  const setRivalTint = (useTint) => {
    chassisMesh.material = useTint ? rivalBlueMat : liveryMat;
  };

  const update = (dt, speedKmh) => {
    const speedMs = speedKmh / 3.6;
    for (let i = 0; i < wheels.length; i++) {
      wheels[i].mesh.rotation.x += (speedMs / wheels[i].radius) * dt;
    }
  };

  return { root, update, setRivalTint, materials: new Set([liveryMat, rivalBlueMat, tyreMat]) };
}

// =========================================================================
// 4. BOOTSTRAP STUDIO SCENE, STAGE, UI & ANIMATION LOOP
// =========================================================================
export function createSharedMats() {
  const atlasTex = createMacauCarAtlas();
  const carbonBump = createCarbonBumpTexture();
  const shadowTex = createBlobShadowTexture();
  const smokeTex = createSmokeTexture();

  const sharedMats = {
    liveryMat: new THREE.MeshStandardMaterial({
      color: 0xc8102e,
      roughness: 0.22,
      metalness: 0.28,
      envMapIntensity: 1.2,
    }),
    whiteTrimMat: new THREE.MeshStandardMaterial({
      color: 0xf4f4f6,
      roughness: 0.28,
      metalness: 0.1,
    }),
    yellowAccentMat: new THREE.MeshStandardMaterial({
      color: 0xffd100,
      roughness: 0.3,
      metalness: 0.2,
    }),
    carbonMat: new THREE.MeshStandardMaterial({
      color: 0x1b1e24,
      roughness: 0.62,
      metalness: 0.22,
      bumpMap: carbonBump,
      bumpScale: 0.008,
    }),
    gunmetalMat: new THREE.MeshStandardMaterial({
      color: 0x2b3038,
      roughness: 0.42,
      metalness: 0.72,
    }),
    tyreMat: new THREE.MeshStandardMaterial({
      color: 0x18191c,
      roughness: 0.86,
      metalness: 0.04,
    }),
    wheelCoverMat: new THREE.MeshStandardMaterial({
      color: 0x20242c,
      roughness: 0.45,
      metalness: 0.45,
    }),
    redStripeMat: new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    helmetMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.18, metalness: 0.25 }),
    visorMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.9 }),
    lcdMat: new THREE.MeshBasicMaterial({ map: atlasTex }),
    ledRedMat: new THREE.MeshBasicMaterial({ color: 0xff1e3c }),
    shadowMat: new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
    smokeTex,
  };

  return sharedMats;
}
export { alignStrut, mergeGeometriesSimple, makeSquircleRing, createLoftedGeometry, createAirfoilBlade, measureAsset, createMacauCarAtlas, createCarbonBumpTexture, createBlobShadowTexture, createSmokeTexture, createProceduralEnvMap, buildHero2026F1Car, buildAIRivalF1Car };
