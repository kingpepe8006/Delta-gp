// Extracted from the provided Macau 2026 Group E studio (tools/extract_studios.py).
import * as THREE from 'three';


// =========================================================================
// 0. GEOMETRY MERGE, UV ATLAS & SPLINE RETAINING-WALL UTILITIES
// =========================================================================
const _worldUp = new THREE.Vector3(0, 1, 0);

function remapUVRegion(geom, u0, v0, u1, v1) {
  const uv = geom.getAttribute('uv');
  if (!uv) return geom;
  const du = u1 - u0;
  const dv = v1 - v0;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
  }
  uv.needsUpdate = true;
  return geom;
}

function mergeGeometriesSafe(geoms) {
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
 * Sweeps a 2D closed CCW profile [[rightOffset, upOffset], ...] along a 3D curve
 * using world-up stabilized frames, resetting U per tileSegs for clean atlas mapping.
 */
function createAtlasSweptProfile(curve, segments, profilePts, uvRect, tileSegs = 4) {
  const tangent = new THREE.Vector3();
  const right = new THREE.Vector3();
  const localUp = new THREE.Vector3();
  const center = new THREE.Vector3();

  const rings = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, center);
    curve.getTangentAt(t, tangent).normalize();
    right.crossVectors(tangent, _worldUp).normalize();
    localUp.crossVectors(right, tangent).normalize();

    const ring = [];
    for (let p = 0; p < profilePts.length; p++) {
      const [rx, ry] = profilePts[p];
      ring.push([
        center.x + right.x * rx + localUp.x * ry,
        center.y + right.y * rx + localUp.y * ry,
        center.z + right.z * rx + localUp.z * ry,
      ]);
    }
    rings.push(ring);
  }

  const nPts = profilePts.length;
  const positions = [];
  const uvs = [];

  const pushVert = (rIdx, pIdx, uVal) => {
    const pt = rings[rIdx][pIdx % nPts];
    positions.push(pt[0], pt[1], pt[2]);
    uvs.push(uVal, pIdx / nPts);
  };

  for (let r = 0; r < segments; r++) {
    const u0 = (r % tileSegs) / tileSegs;
    const u1 = ((r % tileSegs) + 1) / tileSegs;
    for (let i = 0; i < nPts; i++) {
      const next = (i + 1) % nPts;
      pushVert(r, i, u0);
      pushVert(r + 1, i, u1);
      pushVert(r, next, u0);

      pushVert(r, next, u0);
      pushVert(r + 1, i, u1);
      pushVert(r + 1, next, u1);
    }
  }

  // Cap both ends
  const addCap = (rIdx, reverse) => {
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < nPts; i++) {
      cx += rings[rIdx][i][0];
      cy += rings[rIdx][i][1];
      cz += rings[rIdx][i][2];
    }
    cx /= nPts; cy /= nPts; cz /= nPts;
    for (let i = 0; i < nPts; i++) {
      const next = (i + 1) % nPts;
      positions.push(cx, cy, cz);
      uvs.push(0.5, 0.5);
      if (reverse) {
        pushVert(rIdx, next, 0.5);
        pushVert(rIdx, i, 0.5);
      } else {
        pushVert(rIdx, i, 0.5);
        pushVert(rIdx, next, 0.5);
      }
    }
  };
  addCap(0, false);
  addCap(segments, true);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  if (uvRect) remapUVRegion(geom, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
  return geom;
}

/**
 * 28-sector bucketed static geometry merger for a single sector.
 */
class SectorMeshBuilder {
  constructor(sectorIndex, materialsMap) {
    this.sectorIndex = sectorIndex;
    this.materialsMap = materialsMap;
    this.buckets = new Map();
  }

  add(geom, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geom.clone();
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    if (x || y || z) g.translate(x, y, z);
    if (!this.buckets.has(matKey)) this.buckets.set(matKey, []);
    this.buckets.get(matKey).push(g);
  }

  addBox(w, h, d, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uvRect = null) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (uvRect) remapUVRegion(g, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
    this.add(g, matKey, x, y, z, rx, ry, rz);
    g.dispose();
  }

  addCylinder(rt, rb, h, segs, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uvRect = null) {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    if (uvRect) remapUVRegion(g, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
    this.add(g, matKey, x, y, z, rx, ry, rz);
    g.dispose();
  }

  buildGroup(name) {
    const group = new THREE.Group();
    group.name = name;
    group.userData.sector = this.sectorIndex;
    for (const [matKey, geomList] of this.buckets.entries()) {
      if (geomList.length === 0) continue;
      const merged = mergeGeometriesSafe(geomList);
      geomList.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.materialsMap[matKey]);
      mesh.name = `${name}_S${this.sectorIndex}_${matKey}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.sector = this.sectorIndex;
      mesh.userData.matKey = matKey;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

// =========================================================================
// 1. PROCEDURAL TEXTURE ATLAS (`macau_atlas_group_e.webp` + SCAFFOLD NET)
// =========================================================================
// 2 columns x 3 rows atlas (note: Canvas y=0 is top => UV v=1.0)
const ATLAS_UV = {
  GRAND_LISBOA:    [0.01, 0.675, 0.49, 0.99],  // Row 1 Left  (y: 0..341)
  ASHLAR_WALL:     [0.51, 0.675, 0.99, 0.99],  // Row 1 Right (y: 0..341)
  COLONIAL_SALMON: [0.01, 0.34,  0.49, 0.655], // Row 2 Left  (y: 341..682)
  COLONIAL_CREAM:  [0.51, 0.34,  0.99, 0.655], // Row 2 Right (y: 341..682)
  HIGHRISE_A:      [0.01, 0.01,  0.32, 0.325], // Row 3 Left  (x: 0..341)
  HIGHRISE_B:      [0.34, 0.01,  0.65, 0.325], // Row 3 Mid   (x: 341..682)
  HIGHRISE_C:      [0.67, 0.01,  0.99, 0.325], // Row 3 Right (x: 682..1024)
};

function createGroupEAtlasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // --- Row 1 Left (0..512, 0..341): macau_grand_lisboa_gold ---
  const goldGrad = ctx.createLinearGradient(0, 0, 512, 341);
  goldGrad.addColorStop(0, '#fde047');
  goldGrad.addColorStop(0.35, '#eab308');
  goldGrad.addColorStop(0.7, '#ca8a04');
  goldGrad.addColorStop(1, '#fef08a');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 0, 512, 341);
  // Horizontal glass curtain floor bands & vertical golden ribs
  for (let y = 0; y < 341; y += 22) {
    ctx.fillStyle = 'rgba(120, 53, 15, 0.42)';
    ctx.fillRect(0, y, 512, 6);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(0, y + 6, 512, 3);
  }
  ctx.fillStyle = 'rgba(254, 240, 138, 0.55)';
  for (let x = 0; x < 512; x += 42) {
    ctx.fillRect(x, 0, 5, 341);
  }

  // --- Row 1 Right (512..1024, 0..341): macau_ashlar_retaining_wall ---
  ctx.fillStyle = '#6b7280';
  ctx.fillRect(512, 0, 512, 341);
  const stoneShades = ['#78716c', '#8a8279', '#67615a', '#968f84', '#57534e'];
  const rowH = 38;
  let sIdx = 0;
  for (let r = 0; r < 9; r++) {
    const y = r * rowH;
    const offset = (r % 2) * 44;
    for (let x = 512 - offset; x < 1024; x += 88) {
      ctx.fillStyle = stoneShades[(sIdx++) % stoneShades.length];
      ctx.fillRect(Math.max(512, x + 3), y + 3, 82, rowH - 6);
      // Subtle top bevel highlight
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(Math.max(512, x + 3), y + 3, 82, 4);
    }
  }
  // Mossy subtropical moisture streak near bottom
  ctx.fillStyle = 'rgba(34, 84, 61, 0.26)';
  ctx.fillRect(512, 275, 512, 66);

  // --- Row 2 Left (0..512, 341..682): macau_colonial_salmon_facade ---
  ctx.fillStyle = '#e88b72';
  ctx.fillRect(0, 341, 512, 341);
  // White Portuguese pilasters & cornice bands
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 341, 512, 22);
  ctx.fillRect(0, 502, 512, 18);
  ctx.fillRect(0, 660, 512, 22);
  for (let x = 0; x <= 512; x += 128) {
    ctx.fillRect(x - 8, 341, 16, 341);
  }
  // Baked colonial recessed shuttered windows (2 rows x 4 cols)
  for (const wy of [384, 540]) {
    for (let c = 0; c < 4; c++) {
      const wx = 34 + c * 128;
      // White architrave trim
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(wx - 6, wy - 6, 72, 102);
      // Dark window reveal
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(wx, wy, 60, 90);
      // Heritage green louvered shutters flanking
      ctx.fillStyle = '#166534';
      ctx.fillRect(wx - 16, wy, 14, 90);
      ctx.fillRect(wx + 62, wy, 14, 90);
      // White window mullions
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(wx + 28, wy, 4, 90);
      ctx.fillRect(wx, wy + 42, 60, 4);
    }
  }

  // --- Row 2 Right (512..1024, 341..682): macau_colonial_cream_villa ---
  ctx.fillStyle = '#f5e6c4';
  ctx.fillRect(512, 341, 512, 341);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(512, 341, 512, 20);
  ctx.fillRect(512, 504, 512, 16);
  // Arched Portuguese veranda windows
  for (const wy of [386, 540]) {
    for (let c = 0; c < 4; c++) {
      const wx = 546 + c * 124;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(wx - 6, wy - 6, 68, 98);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(wx, wy, 56, 86);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(wx - 14, wy, 12, 86);
      ctx.fillRect(wx + 58, wy, 12, 86);
      // Balcony railing bar at bottom
      ctx.fillStyle = '#334155';
      ctx.fillRect(wx - 14, wy + 62, 84, 5);
    }
  }

  // --- Row 3 (0..1024, 682..1024): macau_highrise_atlas (3 Distinct Residential Facades) ---
  const drawHighriseSheet = (x0, w, baseCol, accentCol, winCol) => {
    ctx.fillStyle = baseCol;
    ctx.fillRect(x0, 682, w, 342);
    // Subtle vertical concrete ribs
    ctx.fillStyle = accentCol;
    for (let x = x0; x < x0 + w; x += 68) {
      ctx.fillRect(x, 682, 8, 342);
    }
    // Dense Macau apartment window + AC condenser unit grid
    for (let y = 694; y < 1016; y += 22) {
      for (let x = x0 + 12; x < x0 + w - 12; x += 26) {
        ctx.fillStyle = winCol;
        ctx.fillRect(x, y, 16, 12);
        // Tiny light grey AC box under half the windows
        if (((x + y) % 3) === 0) {
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(x + 2, y + 13, 8, 5);
        }
      }
    }
  };
  drawHighriseSheet(0, 341, '#d6cfc2', '#b8afa0', '#2b3a4a');     // Warm beige concrete tower
  drawHighriseSheet(341, 341, '#cbd5e1', '#94a3b8', '#1e3a5f');   // Cool grey/blue modern tower
  drawHighriseSheet(682, 342, '#e2c4b4', '#c59d88', '#27303f');   // Pastel peach Macau residential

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

/**
 * Generates `macau_construction_net_green` with iconic Macau green safety
 * mesh + bamboo scaffolding lattice for alphaTest: 0.45 quads.
 */
function createConstructionNetTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Dense woven green safety mesh pattern (checkerboard stipple so alphaTest: 0.45 reads cleanly)
  ctx.fillStyle = '#15803d';
  for (let y = 0; y < 256; y += 8) {
    ctx.fillRect(0, y, 256, 5);
  }
  ctx.fillStyle = '#16a34a';
  for (let x = 0; x < 256; x += 8) {
    ctx.fillRect(x, 0, 5, 256);
  }

  // Authentic Macau tan bamboo scaffolding poles behind/across the net
  ctx.fillStyle = '#b48a5a';
  for (let y = 16; y < 256; y += 48) {
    ctx.fillRect(0, y, 256, 5);
  }
  for (let x = 24; x < 256; x += 48) {
    ctx.fillRect(x, 0, 5, 256);
  }
  // Subtle diagonal bamboo brace
  ctx.strokeStyle = '#a17648';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(256, 0);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =========================================================================
// 2. GROUP E ASSET BUILDERS (ASSETS 18–22, ALL LAMBERT STATIC + SECTOR BUCKETED)
// =========================================================================

/**
 * Asset 18: Grand Lisboa & Hotel Lisboa Landmark Silhouette (Sector 5)
 * Tapered golden lotus-petal tower perched behind the classic circular ribbed
 * gold/amber base of Hotel Lisboa, placed straight down the Lisboa sightline.
 */
function buildAsset18GrandLisboaLandmark(materialsMap) {
  const builder = new SectorMeshBuilder(5, materialsMap);

  // ---- Part A: Classic Hotel Lisboa (Foreground, z = -12) ----
  const hlZ = -12.0;
  // Wide white/cream circular podium base
  builder.addCylinder(13.5, 14.2, 5.2, 18, 'creamStucco', 0, 2.6, hlZ);
  // Iconic cylindrical ribbed gold/amber casino cage drum
  builder.addCylinder(10.8, 11.4, 14.5, 18, 'atlasMat', 0, 12.2, hlZ, 0, 0, 0, ATLAS_UV.GRAND_LISBOA);
  // Decorative vertical amber/gold fins around the circular Hotel Lisboa drum
  const ribs = 16;
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * Math.PI * 2;
    const rx = Math.cos(a) * 11.3;
    const rz = hlZ + Math.sin(a) * 11.3;
    builder.addBox(0.55, 15.0, 0.85, 'lisboaGold', rx, 12.4, rz, 0, -a, 0);
  }
  // Crown ring & birdcage roof dome atop Hotel Lisboa
  builder.addCylinder(11.6, 11.2, 1.4, 18, 'lisboaAmber', 0, 20.0, hlZ);
  builder.addCylinder(6.5, 10.6, 5.8, 16, 'lisboaGold', 0, 23.6, hlZ);
  builder.addCylinder(1.2, 6.2, 2.4, 14, 'lisboaAmber', 0, 27.6, hlZ);

  // ---- Part B: Grand Lisboa Lotus-Petal Tower (Background, z = +10) ----
  const glZ = 10.0;
  // Spherical golden LED egg podium base
  const eggG = new THREE.SphereGeometry(12.2, 16, 12);
  eggG.scale(1.0, 0.86, 1.0);
  remapUVRegion(eggG, ATLAS_UV.GRAND_LISBOA[0], ATLAS_UV.GRAND_LISBOA[1], ATLAS_UV.GRAND_LISBOA[2], ATLAS_UV.GRAND_LISBOA[3]);
  builder.add(eggG, 'atlasMat', 0, 9.2, glZ);
  eggG.dispose();

  // Golden horizontal equator rings on the spherical podium
  builder.addCylinder(12.5, 12.5, 0.75, 16, 'lisboaAmber', 0, 9.2, glZ);
  builder.addCylinder(11.2, 11.2, 0.65, 16, 'lisboaGold', 0, 13.8, glZ);

  // Tapered Golden Lotus-Petal Skyscraper Shaft (flares outward then tapers sharply to crown)
  // Tier 1: Lower stem
  builder.addCylinder(7.6, 6.2, 14.0, 8, 'atlasMat', 0, 24.0, glZ, 0, Math.PI / 8, 0, ATLAS_UV.GRAND_LISBOA);
  // Tier 2: Expanding lotus belly
  builder.addCylinder(12.4, 7.6, 18.0, 8, 'atlasMat', 0, 40.0, glZ, 0, Math.PI / 8, 0, ATLAS_UV.GRAND_LISBOA);
  // Tier 3: Iconic lotus-petal upper flare & taper
  builder.addCylinder(8.2, 12.4, 24.0, 8, 'atlasMat', 0, 61.0, glZ, 0, Math.PI / 8, 0, ATLAS_UV.GRAND_LISBOA);
  // Tier 4: Crown petal taper
  builder.addCylinder(2.6, 8.2, 16.0, 8, 'lisboaGold', 0, 81.0, glZ, 0, Math.PI / 8, 0);

  // Sculpted radiating lotus-petal fins around the upper tower silhouette
  const petals = 8;
  for (let i = 0; i < petals; i++) {
    const ang = (i / petals) * Math.PI * 2;
    const px = Math.cos(ang) * 9.8;
    const pz = glZ + Math.sin(ang) * 9.8;
    // Outward-leaning golden petal blade
    builder.addBox(1.1, 34.0, 5.4, 'lisboaGold', px, 52.0, pz, 0, -ang, 0.14);
    // Upper inner petal crest
    const px2 = Math.cos(ang) * 5.6;
    const pz2 = glZ + Math.sin(ang) * 5.6;
    builder.addBox(0.85, 22.0, 3.6, 'lisboaAmber', px2, 74.0, pz2, 0, -ang, -0.18);
  }

  // Tall iconic Grand Lisboa spire needle
  builder.addCylinder(0.28, 1.45, 22.0, 8, 'lisboaGold', 0, 99.0, glZ);

  return builder.buildGroup('Asset18_GrandLisboaLandmark');
}

/**
 * Asset 19: Portuguese Colonial Barracks / Villa Block (Sector 8)
 * Low-rise salmon & cream stucco buildings with hipped terracotta roofs,
 * baked window reveals, and balcony trims along San Francisco Hill / Police Bend.
 */
function buildAsset19ColonialVillas(materialsMap) {
  const builder = new SectorMeshBuilder(8, materialsMap);

  // Helper for hipped terracotta roof
  const addHippedRoof = (w, d, h, x, y, z, ry = 0) => {
    // 4-sided pyramid cone rotated 45 deg forms a crisp hipped roof
    const r = Math.SQRT1_2; // radius so rotated square side == 1.0
    const g = new THREE.ConeGeometry(r, h, 4);
    g.rotateY(Math.PI / 4);
    g.scale(w + 0.9, 1.0, d + 0.9);
    builder.add(g, 'terracottaRoof', x, y + h * 0.5, z, 0, ry, 0);
    g.dispose();
    // Roof ridge cap beam
    builder.addBox(w * 0.45, 0.24, 0.32, 'terracottaDark', x, y + h - 0.08, z, 0, ry, 0);
  };

  // ---- Building A: San Francisco Hill Salmon Stucco Barracks ----
  const bx = -14.5;
  const by = 5.4; // Perched atop the hillside retaining terrace
  const bz = -16.0;
  const bW = 16.0;
  const bH = 8.4;
  const bD = 9.2;

  // Stone plinth base
  builder.addBox(bW + 0.6, 1.1, bD + 0.6, 'stoneTrim', bx, by + 0.55, bz);
  // Main salmon stucco body (UV-mapped to macau_colonial_salmon_facade)
  builder.addBox(bW, bH, bD, 'atlasMat', bx, by + 1.1 + bH * 0.5, bz, 0, 0, 0, ATLAS_UV.COLONIAL_SALMON);
  // White Portuguese projecting cornice & mid-floor belt course
  builder.addBox(bW + 0.5, 0.38, bD + 0.5, 'whiteTrim', bx, by + 1.1 + bH, bz);
  builder.addBox(bW + 0.35, 0.26, bD + 0.35, 'whiteTrim', bx, by + 1.1 + bH * 0.5, bz);

  // Ground-floor arched veranda colonnade piers facing the track (+X)
  for (let i = 0; i < 5; i++) {
    const pz = bz - bD * 0.42 + i * (bD * 0.21);
    builder.addBox(0.55, bH * 0.5, 0.55, 'whiteTrim', bx + bW * 0.5 + 0.6, by + 1.1 + bH * 0.25, pz);
  }
  // Upper balcony deck & wrought-iron dark railing
  builder.addBox(1.4, 0.22, bD - 0.4, 'whiteTrim', bx + bW * 0.5 + 0.55, by + 1.1 + bH * 0.5, bz);
  builder.addBox(0.08, 0.95, bD - 0.5, 'ironDark', bx + bW * 0.5 + 1.18, by + 1.1 + bH * 0.5 + 0.52, bz);

  // Hipped terracotta roof
  addHippedRoof(bW, bD, 3.2, bx, by + 1.1 + bH + 0.15, bz);

  // ---- Building B: Police Bend Cream Colonial Villa ----
  const vx = -14.0;
  const vy = 5.4;
  const vz = 8.5;
  const vW = 12.4;
  const vH = 7.4;
  const vD = 10.6;

  builder.addBox(vW + 0.5, 0.9, vD + 0.5, 'stoneTrim', vx, vy + 0.45, vz);
  builder.addBox(vW, vH, vD, 'atlasMat', vx, vy + 0.9 + vH * 0.5, vz, 0, 0, 0, ATLAS_UV.COLONIAL_CREAM);
  builder.addBox(vW + 0.45, 0.35, vD + 0.45, 'whiteTrim', vx, vy + 0.9 + vH, vz);
  // Corner quoins & Juliet balcony trims facing the street
  builder.addBox(1.1, 0.24, 5.2, 'whiteTrim', vx + vW * 0.5 + 0.45, vy + 0.9 + vH * 0.48, vz);
  builder.addBox(0.08, 0.88, 5.1, 'ironDark', vx + vW * 0.5 + 0.95, vy + 0.9 + vH * 0.48 + 0.48, vz);
  addHippedRoof(vW, vD, 2.9, vx, vy + 0.9 + vH + 0.15, vz);

  return builder.buildGroup('Asset19_ColonialVillas');
}

/**
 * Asset 20: Cut-Stone Ashlar Retaining Wall Spline (Sector 9)
 * Tall slightly battered curving wall mesh hugging the uphill left side
 * of Maternity / Solitude Esses so terrain never gaps behind barriers.
 */
function buildAsset20AshlarRetainingWall(curve, materialsMap) {
  const builder = new SectorMeshBuilder(9, materialsMap);

  // Slightly battered retaining wall profile in (right, up) plane:
  // Sunk -0.20m into the road/skirt edge, rises to +5.6m, leaning back 0.65m into hillside.
  const wallProfile = [
    [-2.20, -0.20], // Rear buried footing
    [0.40,  -0.20], // Front road-side sunken toe
    [0.12,   2.80], // Battered mid-face
    [-0.25,  5.55], // Battered top lip
    [-0.12,  5.72], // Overhanging granite coping stone
    [-2.20,  5.72], // Rear terrace join
  ];
  const wallGeom = createAtlasSweptProfile(curve, 32, wallProfile, ATLAS_UV.ASHLAR_WALL, 4);
  builder.add(wallGeom, 'atlasMat');
  wallGeom.dispose();

  // Periodic stone buttress pilasters & drainage weep-hole trims along the curve
  const p = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const right = new THREE.Vector3();
  const buttressCount = 9;
  for (let i = 0; i < buttressCount; i++) {
    const t = (i + 0.5) / buttressCount;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan).normalize();
    right.crossVectors(tan, _worldUp).normalize();
    const yaw = Math.atan2(tan.x, tan.z);
    const bp = p.clone().addScaledVector(right, 0.22);
    builder.addBox(0.55, 5.65, 0.85, 'stoneTrim', bp.x, 2.65, bp.z, 0, yaw, -0.09);
  }

  // Low heritage stone parapet along top of retaining wall
  const parapetProfile = [
    [-0.55, 5.70],
    [-0.14, 5.70],
    [-0.14, 6.45],
    [-0.55, 6.45],
  ];
  const parapetGeom = createAtlasSweptProfile(curve, 32, parapetProfile, null, 4);
  builder.add(parapetGeom, 'stoneTrim');
  parapetGeom.dispose();

  return builder.buildGroup('Asset20_AshlarRetainingWall');
}

/**
 * Asset 21: High-Rise Residential Tower Kit — 3 Variations (Sector 10)
 * Ultra-low-poly box silhouettes (flat roof, stepped penthouse, recessed side wing)
 * UV-mapped directly into macau_highrise_atlas so ALL 9 towers merge into 1 draw call!
 */
function buildAsset21HighRiseKit(materialsMap) {
  const builder = new SectorMeshBuilder(10, materialsMap);

  const towerSpecs = [
    // [x, z, w, h, d, variant (0=flat, 1=stepped, 2=recessed wing), uvRect, ry]
    [20, -24, 11.5, 34, 10.5, 0, ATLAS_UV.HIGHRISE_A, 0.08],
    [34, -18, 12.0, 44, 11.0, 1, ATLAS_UV.HIGHRISE_B, -0.05],
    [22,  -4, 11.0, 38, 11.0, 2, ATLAS_UV.HIGHRISE_C, 0.12],
    [36,   4, 13.0, 48, 10.5, 1, ATLAS_UV.HIGHRISE_A, 0.0],
    [24,  18, 10.5, 32, 10.0, 0, ATLAS_UV.HIGHRISE_B, -0.10],
    [38,  24, 12.5, 41, 11.5, 2, ATLAS_UV.HIGHRISE_C, 0.05],
    [-34, -10, 12.5, 42, 11.0, 1, ATLAS_UV.HIGHRISE_B, 0.14],
    [-36,  14, 11.5, 36, 10.5, 2, ATLAS_UV.HIGHRISE_A, -0.08],
    [-28,  34, 13.0, 46, 11.5, 0, ATLAS_UV.HIGHRISE_C, 0.04],
  ];

  for (const [x, z, w, h, d, variant, uvRect, ry] of towerSpecs) {
    if (variant === 0) {
      // Variation 0: Classic Macau Flat-Roof Residential Slab + Rooftop Water Tank
      builder.addBox(w, h, d, 'atlasMat', x, h * 0.5, z, 0, ry, 0, uvRect);
      builder.addBox(w * 0.42, 2.4, d * 0.42, 'atlasMat', x, h + 1.2, z, 0, ry, 0, uvRect);
    } else if (variant === 1) {
      // Variation 1: Stepped Penthouse Tower
      builder.addBox(w, h * 0.78, d, 'atlasMat', x, h * 0.39, z, 0, ry, 0, uvRect);
      builder.addBox(w * 0.72, h * 0.22, d * 0.76, 'atlasMat', x, h * 0.78 + h * 0.11, z, 0, ry, 0, uvRect);
      builder.addBox(w * 0.36, 2.6, d * 0.38, 'atlasMat', x, h + 1.3, z, 0, ry, 0, uvRect);
    } else {
      // Variation 2: Recessed Side-Wing L-Profile Tower
      builder.addBox(w * 0.65, h, d, 'atlasMat', x - w * 0.16, h * 0.5, z, 0, ry, 0, uvRect);
      builder.addBox(w * 0.48, h * 0.86, d * 0.72, 'atlasMat', x + w * 0.26, h * 0.43, z + d * 0.12, 0, ry, 0, uvRect);
    }
  }

  // Because every box uses 'atlasMat' inside Sector 10, all 9 towers merge into ONE mesh (1 draw call)!
  return builder.buildGroup('Asset21_HighRiseKit');
}

/**
 * Asset 22: Scaffolded Construction Tower Variant (Sector 10)
 * Raw concrete box tower wrapped in a thin slightly offset green bamboo-scaffolding
 * mesh shell (`macau_construction_net_green`, alphaTest: 0.45).
 */
function buildAsset22ScaffoldTower(x, z, materialsMap) {
  const builder = new SectorMeshBuilder(10, materialsMap);

  const w = 11.4;
  const h = 34.0;
  const d = 10.6;

  // Inner unfinished raw concrete core tower + exposed top floor columns
  builder.addBox(w, h, d, 'rawConcrete', x, h * 0.5, z);
  for (const cx of [-w * 0.42, 0, w * 0.42]) {
    for (const cz of [-d * 0.42, d * 0.42]) {
      builder.addBox(0.55, 3.2, 0.55, 'rawConcrete', x + cx, h + 1.6, z + cz);
    }
  }
  // Top concrete formwork slab
  builder.addBox(w + 0.2, 0.45, d + 0.2, 'rawConcrete', x, h + 3.2, z);

  // Thin slightly offset Green Construction Net Shell (+0.48m offset on all 4 sides)
  const netOffset = 0.48;
  const netH = h + 2.4;
  const netW = w + netOffset * 2;
  const netD = d + netOffset * 2;

  const addNetFace = (fw, fh, fx, fy, fz, ry) => {
    const g = new THREE.PlaneGeometry(fw, fh);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * (fw * 0.28), uv.getY(i) * (fh * 0.28));
    }
    builder.add(g, 'scaffoldNetMat', fx, fy, fz, 0, ry, 0);
    g.dispose();
  };

  addNetFace(netW, netH, x, netH * 0.5 + 1.2, z + netD * 0.5, 0);
  addNetFace(netW, netH, x, netH * 0.5 + 1.2, z - netD * 0.5, Math.PI);
  addNetFace(netD, netH, x + netW * 0.5, netH * 0.5 + 1.2, z, Math.PI / 2);
  addNetFace(netD, netH, x - netW * 0.5, netH * 0.5 + 1.2, z, -Math.PI / 2);

  // Exterior bamboo/steel corner vertical frame poles & safety catch-fan skirt
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      builder.addCylinder(0.12, 0.12, netH + 2.2, 6, 'bambooPole', x + sx * (netW * 0.5 + 0.06), (netH + 2.2) * 0.5, z + sz * (netD * 0.5 + 0.06));
    }
  }
  // Angled protective debris catch-fan apron around 2nd floor
  builder.addBox(netW + 1.8, 0.18, 1.4, 'scaffoldGreenSolid', x, 5.2, z + netD * 0.5 + 0.6, 0.45, 0, 0);
  builder.addBox(netW + 1.8, 0.18, 1.4, 'scaffoldGreenSolid', x, 5.2, z - netD * 0.5 - 0.6, -0.45, 0, 0);
  builder.addBox(1.4, 0.18, netD + 1.8, 'scaffoldGreenSolid', x + netW * 0.5 + 0.6, 5.2, z, 0, 0, -0.45);
  builder.addBox(1.4, 0.18, netD + 1.8, 'scaffoldGreenSolid', x - netW * 0.5 - 0.6, 5.2, z, 0, 0, 0.45);

  // Compact yellow rooftop construction tower crane mast & jib
  builder.addBox(1.1, 11.5, 1.1, 'craneYellow', x + 1.5, h + 3.2 + 5.75, z);
  builder.addBox(16.5, 0.95, 0.95, 'craneYellow', x + 5.5, h + 13.8, z, 0, 0.35, 0);

  return builder.buildGroup('Asset22_ScaffoldTower');
}

// =========================================================================
// 3. SAN FRANCISCO HILL / LISBOA SIGHTLINE ROAD & HILLSIDE TERRACE STAGE
// =========================================================================

export { remapUVRegion, mergeGeometriesSafe, createAtlasSweptProfile, SectorMeshBuilder, ATLAS_UV, createGroupEAtlasTexture, createConstructionNetTexture, buildAsset18GrandLisboaLandmark, buildAsset19ColonialVillas, buildAsset20AshlarRetainingWall, buildAsset21HighRiseKit, buildAsset22ScaffoldTower };
