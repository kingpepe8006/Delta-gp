// Extracted from the provided Macau 2026 Group E studio (tools/extract_studios.py).
import * as THREE from 'three';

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

// =========================================================================
// 3. SAN FRANCISCO HILL / LISBOA SIGHTLINE ROAD & HILLSIDE TERRACE STAGE
// =========================================================================

export { createGroupEAtlasTexture, buildAsset18GrandLisboaLandmark };
