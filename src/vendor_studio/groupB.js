// Extracted from the provided Macau 2026 Group B studio (tools/extract_studios.py).
import * as THREE from 'three';

// =========================================================================
// 0. GEOMETRY MERGE & UV ATLAS UTILITIES (28-SECTOR BUCKETING)
// =========================================================================

/**
 * Remaps a BufferGeometry's UVs into a normalized sub-rectangle [u0..u1, v0..v1]
 * of a shared texture atlas (e.g., macau_atlas_group_b.webp).
 */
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

/**
 * Merges an array of BufferGeometries into one non-indexed BufferGeometry.
 * Ensures position, normal, and uv attributes exist on every input.
 */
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
 * Helper class that buckets static geometry by (sector, materialKey) and
 * merges within each sector so frustum + [-1, +5] sector culling works cleanly.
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
    if (!this.buckets.has(matKey)) {
      this.buckets.set(matKey, []);
    }
    this.buckets.get(matKey).push(g);
  }

  addBox(w, h, d, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uvRect = null) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (uvRect) remapUVRegion(g, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
    this.add(g, matKey, x, y, z, rx, ry, rz);
    g.dispose();
  }

  addCylinder(rt, rb, h, segs, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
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
      const mat = this.materialsMap[matKey];
      const mesh = new THREE.Mesh(merged, mat);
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
// 1. PROCEDURAL TEXTURE ATLASES (ZERO EXTERNAL ASSETS)
// =========================================================================

/**
 * Generates a 1024x1024 mock of `macau_atlas_group_b.webp`:
 *   - Top-Left  [u:0..0.5, v:0.5..1.0] : macau_grandstand_yellow_roof (corrugated yellow)
 *   - Top-Right [u:0.5..1.0, v:0.5..1.0]: macau_gantry_banners (Macau GP start banner)
 *   - Bot-Left  [u:0..0.5, v:0..0.5]   : macau_office_glass_facade (blue curved glass)
 *   - Bot-Right [u:0.5..1.0, v:0..0.5] : pit garage upper VIP glazing & concrete bands
 */
const ATLAS_UV = {
  YELLOW_ROOF: [0.01, 0.51, 0.49, 0.99],
  GANTRY_BANNER: [0.51, 0.51, 0.99, 0.99],
  OFFICE_GLASS: [0.01, 0.01, 0.49, 0.49],
  PIT_VIP_GLASS: [0.51, 0.01, 0.99, 0.49],
};

function createGroupBAtlasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // --- Q1 (Top-Left, y:0..512, x:0..512): Corrugated Yellow Grandstand Roof ---
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 16) {
    ctx.fillStyle = '#fde047';
    ctx.fillRect(x, 0, 6, 512);
    ctx.fillStyle = '#ca8a04';
    ctx.fillRect(x + 8, 0, 5, 512);
  }
  // Subtle seam joints across roof panels
  ctx.fillStyle = 'rgba(120, 80, 0, 0.25)';
  ctx.fillRect(0, 170, 512, 4);
  ctx.fillRect(0, 340, 512, 4);

  // --- Q2 (Top-Right, y:0..512, x:512..1024): Macau GP Gantry Banner ---
  ctx.fillStyle = '#0f2557';
  ctx.fillRect(512, 0, 512, 512);
  // Red & gold accent bars
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(512, 0, 512, 56);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(512, 56, 512, 20);
  ctx.fillRect(512, 436, 512, 20);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(512, 456, 512, 56);

  // Checkered flag blocks on left & right ends
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0f172a';
      ctx.fillRect(518 + c * 18, 90 + r * 42, 18, 42);
      ctx.fillRect(964 + c * 18, 90 + r * 42, 18, 42);
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 56px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MACAU GP', 768, 240);
  ctx.fillStyle = '#fde047';
  ctx.font = '700 34px Inter, sans-serif';
  ctx.fillText('GUIA CIRCUIT · START', 768, 315);
  ctx.fillStyle = '#93c5fd';
  ctx.font = '600 22px JetBrains Mono, monospace';
  ctx.fillText('AVENIDA DA AMIZADE · 2026', 768, 375);
  ctx.textAlign = 'left';

  // --- Q3 (Bottom-Left, y:512..1024, x:0..512): Curved Blue-Glass Office Facade ---
  const glassGrad = ctx.createLinearGradient(0, 512, 0, 1024);
  glassGrad.addColorStop(0, '#38bdf8');
  glassGrad.addColorStop(0.5, '#0284c7');
  glassGrad.addColorStop(1, '#0c4a6e');
  ctx.fillStyle = glassGrad;
  ctx.fillRect(0, 512, 512, 512);

  // Diagonal subtle sky reflection streak
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(60, 512);
  ctx.lineTo(220, 512);
  ctx.lineTo(100, 1024);
  ctx.lineTo(0, 1024);
  ctx.closePath();
  ctx.fill();

  // Horizontal floor spandrel bands & vertical mullions
  for (let y = 512; y < 1024; y += 64) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, y, 512, 14);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, y + 14, 512, 3);
  }
  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  for (let x = 0; x < 512; x += 32) {
    ctx.fillRect(x, 512, 3, 512);
  }

  // --- Q4 (Bottom-Right, y:512..1024, x:512..1024): Pit Complex Upper VIP Glazing ---
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(512, 512, 512, 512);
  // Warm interior + blue glass window strip
  const vipGrad = ctx.createLinearGradient(512, 560, 512, 860);
  vipGrad.addColorStop(0, '#38bdf8');
  vipGrad.addColorStop(0.45, '#1d4ed8');
  vipGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = vipGrad;
  ctx.fillRect(512, 580, 512, 260);
  // White architectural concrete parapet top & bottom
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(512, 512, 512, 68);
  ctx.fillRect(512, 840, 512, 184);
  // Macau GP red/yellow pit-building fascia stripe
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(512, 864, 512, 32);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(512, 896, 512, 14);
  // Window mullions
  ctx.fillStyle = '#0f172a';
  for (let x = 512; x < 1024; x += 48) {
    ctx.fillRect(x, 580, 5, 260);
  }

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
 * Asset 4: Main Yellow-Roof Grandstand
 * Stepped concrete riser tiers, vertical rear slat screen, steel columns
 * supporting a wide cantilevered bright-yellow corrugated roof, and crowd cutout rows.
 */
function buildAsset4MainYellowGrandstand(materialsMap) {
  const builder = new SectorMeshBuilder(0, materialsMap);
  const crowdGroup = new THREE.Group();
  crowdGroup.name = 'MainGrandstand_Crowd';

  const standLen = 38.0;
  const tiers = 11;
  const tierRun = 0.85;
  const tierRise = 0.46;
  const baseElev = 1.1; // raised front viewing deck above trackside barrier

  // Front concrete retaining facade & entry portals
  builder.addBox(0.6, baseElev + 0.9, standLen, 'concreteLight', -tiers * tierRun * 0.5 - 0.3, (baseElev + 0.9) * 0.5, 0);
  builder.addBox(0.15, 0.25, standLen, 'yellowPaint', -tiers * tierRun * 0.5 - 0.58, baseElev + 0.72, 0);

  // Stepped concrete riser tiers + yellow safety nosing + crowd strips
  const startX = -tiers * tierRun * 0.5;
  const crowdGeoms = [];
  for (let t = 0; t < tiers; t++) {
    const tx = startX + t * tierRun + tierRun * 0.5;
    const ty = baseElev + t * tierRise;
    // Solid concrete riser block
    builder.addBox(tierRun + 0.06, tierRise + 0.12, standLen, 'concreteDark', tx, ty, 0);
    // Bench seat strip
    builder.addBox(0.36, 0.12, standLen - 0.4, t % 2 === 0 ? 'redAccent' : 'whiteTrim', tx + 0.12, ty + tierRise * 0.5 + 0.08, 0);

    // Crowd cutout row (facing -X toward the track)
    const cg = new THREE.PlaneGeometry(standLen - 1.2, 1.05);
    cg.rotateY(-Math.PI / 2);
    // Repeat UVs horizontally along the 37m stand
    const uv = cg.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, uv.getX(i) * 5.0 + (t * 0.37));
    }
    cg.translate(tx + 0.08, ty + tierRise * 0.5 + 0.54, 0);
    crowdGeoms.push(cg);
  }

  // Under-stand structural slab & angled raker beams
  const backX = startX + tiers * tierRun;
  const backY = baseElev + tiers * tierRise;
  builder.addBox(tiers * tierRun, 0.45, standLen, 'concreteDark', 0, baseElev * 0.5, 0);

  // Side cheek walls
  for (const s of [-1, 1]) {
    builder.addBox(tiers * tierRun + 0.8, backY * 0.72, 0.45, 'concreteLight', 0.2, backY * 0.36, s * (standLen * 0.5 + 0.2));
  }

  // Vertical rear slat screen & rear columns
  const numBays = 8;
  const colSpacing = standLen / numBays;
  const roofH = backY + 3.6;

  for (let i = 0; i <= numBays; i++) {
    const cz = -standLen * 0.5 + i * colSpacing;
    // Rear primary steel column
    builder.addBox(0.34, roofH, 0.34, 'steelGrey', backX + 0.35, roofH * 0.5, cz);
    // Diagonal knee brace supporting the cantilever
    builder.addBox(0.22, 4.4, 0.22, 'steelGrey', backX - 1.25, roofH - 1.55, cz, 0, 0, 0.68);
    // Cantilevered steel roof rafter spanning forward over the entire stand
    builder.addBox(tiers * tierRun + 4.2, 0.32, 0.24, 'steelDark', -0.65, roofH + 0.42, cz, 0, 0, -0.09);
  }

  // Vertical rear sun/wind slat screen louvers
  const numSlats = 36;
  for (let s = 0; s < numSlats; s++) {
    const sz = -standLen * 0.49 + (s / (numSlats - 1)) * (standLen * 0.98);
    builder.addBox(0.14, roofH - baseElev, 0.16, 'steelGrey', backX + 0.62, (roofH + baseElev) * 0.5, sz);
  }

  // Wide Cantilevered Bright-Yellow Corrugated Roof (UV-mapped to Q1 of atlas)
  builder.addBox(
    tiers * tierRun + 4.8,
    0.26,
    standLen + 1.4,
    'atlasMat',
    -0.75,
    roofH + 0.72,
    0,
    0, 0, -0.09,
    ATLAS_UV.YELLOW_ROOF
  );
  // Yellow front fascia trim along roof lip
  builder.addBox(0.28, 0.62, standLen + 1.4, 'yellowPaint', startX - 2.35, roofH + 0.88, 0);

  const group = builder.buildGroup('Asset4_MainYellowGrandstand');

  // Attach merged crowd cutout mesh (kept togglable in UI)
  const mergedCrowd = mergeGeometriesSafe(crowdGeoms);
  crowdGeoms.forEach((g) => g.dispose());
  const crowdMesh = new THREE.Mesh(mergedCrowd, materialsMap.crowdMat);
  crowdMesh.name = 'Asset4_CrowdCutouts';
  crowdMesh.castShadow = false;
  crowdMesh.receiveShadow = false;
  crowdGroup.add(crowdMesh);
  group.add(crowdGroup);

  return { group, crowdMesh };
}

/**
 * Asset 5: Secondary Modular Grandstand (Lisboa / Reservoir)
 * Compact 6-tier stand module for harbor, Reservoir, and secondary viewing zones.
 */
function buildAsset5SecondaryGrandstand(materialsMap) {
  const builder = new SectorMeshBuilder(1, materialsMap);
  const standLen = 18.0;
  const tiers = 6;
  const tierRun = 0.82;
  const tierRise = 0.44;
  const baseElev = 0.85;
  const startX = -tiers * tierRun * 0.5;

  // Tubular steel under-frame scaffold legs
  for (let i = 0; i <= 4; i++) {
    const z = -standLen * 0.48 + (i / 4) * (standLen * 0.96);
    builder.addBox(0.16, baseElev + 0.2, 0.16, 'steelDark', startX, (baseElev + 0.2) * 0.5, z);
    builder.addBox(0.16, baseElev + tiers * tierRise, 0.16, 'steelDark', startX + tiers * tierRun, (baseElev + tiers * tierRise) * 0.5, z);
    // Diagonal cross-brace
    builder.addBox(tiers * tierRun, 0.12, 0.12, 'steelGrey', 0, baseElev + 0.6, z, 0, 0, 0.35);
  }

  // Front barrier kick-plate
  builder.addBox(0.18, 1.05, standLen, 'steelGrey', startX - 0.12, baseElev + 0.4, 0);
  builder.addBox(0.22, 0.22, standLen, 'redAccent', startX - 0.14, baseElev + 0.85, 0);

  // 6 stepped tiers + crowd strips
  const crowdGeoms = [];
  for (let t = 0; t < tiers; t++) {
    const tx = startX + t * tierRun + tierRun * 0.5;
    const ty = baseElev + t * tierRise;
    builder.addBox(tierRun + 0.04, 0.24, standLen, 'concreteDark', tx, ty, 0);
    builder.addBox(0.32, 0.10, standLen - 0.3, 'whiteTrim', tx + 0.12, ty + 0.22, 0);

    const cg = new THREE.PlaneGeometry(standLen - 0.8, 0.98);
    cg.rotateY(-Math.PI / 2);
    const uv = cg.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, uv.getX(i) * 2.5 + t * 0.43);
    }
    cg.translate(tx + 0.08, ty + 0.68, 0);
    crowdGeoms.push(cg);
  }

  // Rear & side safety railings
  const backX = startX + tiers * tierRun;
  const backY = baseElev + tiers * tierRise;
  builder.addBox(0.12, 1.05, standLen, 'steelGrey', backX + 0.08, backY + 0.5, 0);
  for (const s of [-1, 1]) {
    builder.addBox(tiers * tierRun, 0.12, 0.12, 'steelGrey', 0, baseElev + tiers * tierRise * 0.5 + 0.85, s * (standLen * 0.5), 0, 0, 0.48);
  }

  const group = builder.buildGroup('Asset5_SecondaryGrandstand');

  const mergedCrowd = mergeGeometriesSafe(crowdGeoms);
  crowdGeoms.forEach((g) => g.dispose());
  const crowdMesh = new THREE.Mesh(mergedCrowd, materialsMap.crowdMat);
  crowdMesh.name = 'Asset5_CrowdCutouts';
  crowdMesh.castShadow = false;
  crowdMesh.receiveShadow = false;
  group.add(crowdMesh);

  return { group, crowdMesh };
}

/**
 * Asset 6: Start/Finish Dual Truss Gantry & 5-Light Pod
 * Steel box-truss bridge spanning Avenida da Amizade with double banner planes,
 * five suspended black 2-lamp start-light pods, and green/red emissive lenses.
 * Note: Lens meshes are kept separate from static merged geometry for live updates.
 */
function buildAsset6StartGantry(materialsMap) {
  const builder = new SectorMeshBuilder(0, materialsMap);
  const span = 16.4; // spans cleanly over 12m track + barriers
  const halfSpan = span * 0.5;
  const bridgeY = 6.2;
  const trussH = 1.45;
  const trussD = 1.35;

  // Left & right vertical box-truss support towers
  for (const s of [-1, 1]) {
    const tx = s * halfSpan;
    // Concrete foundation plinth
    builder.addBox(1.4, 0.75, 2.2, 'concreteLight', tx, 0.375, 0);
    // 4 vertical corner chords
    for (const cx of [-0.45, 0.45]) {
      for (const cz of [-0.65, 0.65]) {
        builder.addBox(0.16, bridgeY + trussH, 0.16, 'steelGrey', tx + cx, (bridgeY + trussH) * 0.5, cz);
      }
    }
    // Horizontal & diagonal tower bracing
    for (let y = 1.2; y < bridgeY + trussH; y += 1.5) {
      builder.addBox(1.0, 0.10, 0.10, 'steelDark', tx, y, -0.65);
      builder.addBox(1.0, 0.10, 0.10, 'steelDark', tx, y, 0.65);
      builder.addBox(0.10, 0.10, 1.35, 'steelDark', tx - 0.45, y, 0);
      builder.addBox(0.10, 0.10, 1.35, 'steelDark', tx + 0.45, y, 0);
    }
  }

  // Dual overhead horizontal steel box-truss beams (top & bottom chords)
  for (const dy of [0, trussH]) {
    for (const dz of [-trussD * 0.5, trussD * 0.5]) {
      builder.addBox(span + 0.9, 0.16, 0.16, 'steelGrey', 0, bridgeY + dy, dz);
    }
  }
  // Cross-bracing bays along overhead span
  const bays = 10;
  const bayW = span / bays;
  for (let i = 0; i <= bays; i++) {
    const x = -halfSpan + i * bayW;
    builder.addBox(0.10, trussH, 0.10, 'steelDark', x, bridgeY + trussH * 0.5, -trussD * 0.5);
    builder.addBox(0.10, trussH, 0.10, 'steelDark', x, bridgeY + trussH * 0.5, trussD * 0.5);
    builder.addBox(0.10, 0.10, trussD, 'steelDark', x, bridgeY, 0);
    builder.addBox(0.10, 0.10, trussD, 'steelDark', x, bridgeY + trussH, 0);
    if (i < bays) {
      const mx = x + bayW * 0.5;
      const sign = i % 2 === 0 ? 1 : -1;
      builder.addBox(bayW * 1.18, 0.08, 0.08, 'steelDark', mx, bridgeY + trussH * 0.5, -trussD * 0.5, 0, 0, sign * 0.68);
      builder.addBox(bayW * 1.18, 0.08, 0.08, 'steelDark', mx, bridgeY + trussH * 0.5, trussD * 0.5, 0, 0, -sign * 0.68);
    }
  }

  // Double-sided overhead Macau GP Sponsor Banner Planes (Q2 of atlas)
  builder.addBox(span - 1.2, trussH * 0.92, 0.08, 'atlasMat', 0, bridgeY + trussH * 0.5, trussD * 0.5 + 0.08, 0, 0, 0, ATLAS_UV.GANTRY_BANNER);
  builder.addBox(span - 1.2, trussH * 0.92, 0.08, 'atlasMat', 0, bridgeY + trussH * 0.5, -trussD * 0.5 - 0.08, 0, Math.PI, 0, ATLAS_UV.GANTRY_BANNER);

  // Five suspended black 2-lamp start-light pods (static housings)
  const podY = bridgeY - 0.62;
  const podSpacing = 1.15;
  const podXPositions = [-2, -1, 0, 1, 2].map((i) => i * podSpacing);

  for (const px of podXPositions) {
    // Vertical hanger stalk
    builder.addBox(0.08, 0.55, 0.08, 'steelDark', px, bridgeY - 0.22, 0);
    // Main black pod housing + sun visor hood
    builder.addBox(0.42, 0.86, 0.34, 'garageDark', px, podY, 0);
    builder.addBox(0.46, 0.08, 0.22, 'steelDark', px, podY + 0.42, -0.22);
  }

  const group = builder.buildGroup('Asset6_StartGantry');

  // Dynamic Emissive Lenses (kept separate from static merge!)
  // Each of the 5 pods has 2 vertical lenses (facing -Z toward the grid AND +Z for rear viewing)
  const lensGeom = new THREE.CircleGeometry(0.115, 14);
  const podPairs = [];
  for (let i = 0; i < 5; i++) {
    const px = podXPositions[i];
    const redMat = new THREE.MeshBasicMaterial({ color: 0x22080a });
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x062012 });

    // Lower pair = Red Start Lamps; Upper pair = Green/SC Lamps
    for (const zDir of [-1, 1]) {
      const zPos = zDir * 0.178;
      const rotY = zDir < 0 ? Math.PI : 0;

      const topLens = new THREE.Mesh(lensGeom, greenMat);
      topLens.position.set(px, podY + 0.19, zPos);
      topLens.rotation.y = rotY;
      group.add(topLens);

      const botLens = new THREE.Mesh(lensGeom, redMat);
      botLens.position.set(px, podY - 0.19, zPos);
      botLens.rotation.y = rotY;
      group.add(botLens);
    }
    podPairs.push({ redMat, greenMat });
  }

  const setLightsState = (redCount, greenOn) => {
    for (let i = 0; i < 5; i++) {
      podPairs[i].redMat.color.setHex(i < redCount ? 0xff1122 : 0x22080a);
      podPairs[i].greenMat.color.setHex(greenOn ? 0x10ff66 : 0x062012);
    }
  };

  return { group, setLightsState };
}

// =========================================================================
// 3. AVENIDA DA AMIZADE STAGE (ASPHALT, GRID BOXES, PIT LANE)
// =========================================================================

export { createGroupBAtlasTexture, buildAsset4MainYellowGrandstand, buildAsset5SecondaryGrandstand, buildAsset6StartGantry };
