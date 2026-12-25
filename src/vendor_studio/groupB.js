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
 * Applies clean cylindrical/perimeter-style UVs to an ExtrudeGeometry
 * so facade textures wrap seamlessly around curved corners.
 */
function applyFacadeUVs(geom, height, tilesAround = 6, tilesUp = 1) {
  geom.computeBoundingBox();
  const pos = geom.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  const minY = geom.boundingBox.min.y;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = (Math.atan2(z, x) + Math.PI) / (Math.PI * 2);
    const u = (angle * tilesAround) % 1;
    const v = ((y - minY) / Math.max(0.01, height)) * tilesUp;
    uv[i * 2] = u;
    uv[i * 2 + 1] = Math.min(1, Math.max(0, v % 1));
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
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
 * Generates `macau_crowd_cutout_strip` (alphaTest: 0.45, transparent: false)
 * for lightweight spectator rows across both grandstands.
 */
function createCrowdCutoutTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);

  const shirtColors = [
    '#ef4444', '#facc15', '#3b82f6', '#ffffff', '#10b981',
    '#f97316', '#e2e8f0', '#dc2626', '#0284c7', '#1e293b',
  ];
  const skinTones = ['#f5d0b5', '#e0ac69', '#c68642', '#ffdbac'];

  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let x = 8; x < 504; x += 18) {
    if (rand() < 0.12) continue; // occasional empty seat
    const jitterX = (rand() - 0.5) * 4;
    const h = 44 + rand() * 14;
    const shirt = shirtColors[Math.floor(rand() * shirtColors.length)];
    const skin = skinTones[Math.floor(rand() * skinTones.length)];
    const cx = x + jitterX;

    // Torso / shoulders
    ctx.fillStyle = shirt;
    ctx.beginPath();
    ctx.roundRect(cx - 7, 128 - h, 14, h, [5, 5, 0, 0]);
    ctx.fill();

    // Head
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(cx, 128 - h - 7, 5.2, 0, Math.PI * 2);
    ctx.fill();

    // Hair or racing cap
    ctx.fillStyle = rand() > 0.65 ? shirt : '#1e1b18';
    ctx.beginPath();
    ctx.arc(cx, 128 - h - 9, 5.2, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =========================================================================
// 2. GROUP B ASSET BUILDERS (ASSETS 3–7, ALL LAMBERT STATIC + SECTOR BUCKETED)
// =========================================================================

/**
 * Asset 3: Pit Complex & Garage Row (Avenida da Amizade)
 * Multi-bay box structure with recessed dark garage openings, glazed upper
 * race-control/VIP level, rooftop HVAC units, and pit-wall divider slab.
 */
function buildAsset3PitComplex(materialsMap) {
  const builder = new SectorMeshBuilder(0, materialsMap);

  const numBays = 10;
  const bayWidth = 4.4;
  const totalLen = numBays * bayWidth; // 44m long
  const depth = 9.5;
  const lowerH = 3.8;
  const upperH = 3.6;

  // Ground-floor concrete slab & rear garage core wall
  builder.addBox(depth, 0.25, totalLen + 1.0, 'concreteDark', 0, 0.125, 0);
  builder.addBox(depth - 1.6, lowerH, totalLen, 'pitInterior', -0.8, lowerH * 0.5 + 0.25, 0);

  // Front garage piers, recessed dark garage bays, and overhead lintel
  for (let i = 0; i <= numBays; i++) {
    const z = -totalLen * 0.5 + i * bayWidth;
    // Concrete structural pier between bays
    builder.addBox(1.8, lowerH, 0.62, 'concreteLight', depth * 0.5 - 0.9, lowerH * 0.5 + 0.25, z);
    if (i < numBays) {
      const bayZ = z + bayWidth * 0.5;
      // Recessed dark garage opening
      builder.addBox(0.2, 3.05, bayWidth - 0.65, 'garageDark', depth * 0.5 - 1.55, 1.75, bayZ);
      // Subtle rolled shutter hood at top of bay
      builder.addBox(0.45, 0.35, bayWidth - 0.65, 'steelGrey', depth * 0.5 - 1.3, 3.35, bayZ);
      // Pit bay ceiling overhang light bar
      builder.addBox(0.35, 0.08, bayWidth - 1.2, 'whiteTrim', depth * 0.5 - 0.55, 3.55, bayZ);
    }
  }

  // Canopy overhang above pit apron
  builder.addBox(2.4, 0.26, totalLen + 0.8, 'concreteLight', depth * 0.5 + 0.8, lowerH + 0.35, 0);

  // Upper Race-Control / VIP Glazed Level (UV-mapped to Q4 of atlas)
  builder.addBox(
    depth - 0.4,
    upperH,
    totalLen,
    'atlasMat',
    -0.1,
    lowerH + 0.25 + upperH * 0.5,
    0,
    0, 0, 0,
    ATLAS_UV.PIT_VIP_GLASS
  );

  // Balcony walkway + safety railing outside VIP level
  builder.addBox(1.6, 0.18, totalLen + 0.4, 'concreteLight', depth * 0.5 + 0.45, lowerH + 0.42, 0);
  builder.addBox(0.08, 0.95, totalLen + 0.4, 'steelDark', depth * 0.5 + 1.2, lowerH + 0.95, 0);

  // Rooftop parapet wall
  const roofY = lowerH + upperH + 0.25;
  builder.addBox(depth + 0.4, 0.55, 0.35, 'concreteLight', 0, roofY + 0.275, -totalLen * 0.5);
  builder.addBox(depth + 0.4, 0.55, 0.35, 'concreteLight', 0, roofY + 0.275, totalLen * 0.5);
  builder.addBox(0.35, 0.55, totalLen, 'concreteLight', depth * 0.5 + 0.05, roofY + 0.275, 0);
  builder.addBox(0.35, 0.55, totalLen, 'concreteLight', -depth * 0.5 - 0.05, roofY + 0.275, 0);

  // Rooftop HVAC units, ducts & race-control comms dishes
  for (let i = 0; i < 6; i++) {
    const hz = -totalLen * 0.4 + i * 7.2;
    builder.addBox(2.4, 1.15, 2.8, 'steelGrey', -1.2, roofY + 0.58, hz);
    builder.addCylinder(0.48, 0.48, 0.22, 10, 'steelDark', -1.2, roofY + 1.25, hz - 0.6);
    builder.addCylinder(0.48, 0.48, 0.22, 10, 'steelDark', -1.2, roofY + 1.25, hz + 0.6);
  }
  // Race-control central communications mast
  builder.addCylinder(0.12, 0.18, 4.6, 8, 'steelGrey', 1.4, roofY + 2.3, 0);
  builder.addBox(1.6, 0.14, 0.14, 'redAccent', 1.4, roofY + 4.1, 0);

  // Pit-Wall Divider Slab (separates Pit Lane from Main Straight)
  // Placed at x = +10.2m from pit building center (so pit apron + fast lane sit in between)
  const pitWallX = 10.4;
  builder.addBox(0.55, 1.15, totalLen + 4.0, 'concreteLight', pitWallX, 0.575, 0);
  builder.addBox(0.62, 0.18, totalLen + 4.0, 'yellowPaint', pitWallX, 1.12, 0);
  // Team pit-wall timing shelters (3 compact canopies along the wall)
  for (const sz of [-12, 0, 12]) {
    builder.addBox(1.35, 0.10, 4.2, 'steelDark', pitWallX - 0.45, 2.35, sz);
    builder.addBox(0.08, 1.25, 0.08, 'steelGrey', pitWallX - 0.1, 1.72, sz - 1.9);
    builder.addBox(0.08, 1.25, 0.08, 'steelGrey', pitWallX - 0.1, 1.72, sz + 1.9);
    builder.addBox(0.35, 0.45, 3.6, 'garageDark', pitWallX - 0.45, 1.45, sz);
  }

  return builder.buildGroup('Asset3_PitComplex');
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

/**
 * Asset 7: Curved Glass Race-Control Building
 * Rounded-corner blue-glass office landmark on the outside of the final turn
 * entering Avenida da Amizade.
 */
function buildAsset7CurvedGlassTower(materialsMap) {
  const builder = new SectorMeshBuilder(27, materialsMap);

  const width = 14.5;
  const depth = 11.0;
  const radius = 3.2;
  const floors = 7;
  const floorH = 3.2;
  const totalH = floors * floorH; // 22.4m tall

  // Helper to build a rounded-corner architectural footprint shape
  const makeRoundedRectShape = (w, d, r) => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hd);
    s.lineTo(hw - r, -hd);
    s.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
    s.lineTo(hw, hd - r);
    s.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
    s.lineTo(-hw + r, hd);
    s.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-hw, -hd + r);
    s.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
    return s;
  };

  // Ground podium lobby (slightly inset)
  const podiumShape = makeRoundedRectShape(width + 1.2, depth + 1.2, radius + 0.4);
  const podiumGeom = new THREE.ExtrudeGeometry(podiumShape, { depth: 3.4, bevelEnabled: false, curveSegments: 10 });
  podiumGeom.rotateX(-Math.PI / 2);
  builder.add(podiumGeom, 'concreteDark', 0, 0, 0);
  podiumGeom.dispose();

  // Main curved blue-glass curtain wall shaft (UV-mapped to Q3 of atlas)
  const shaftShape = makeRoundedRectShape(width, depth, radius);
  const shaftGeom = new THREE.ExtrudeGeometry(shaftShape, { depth: totalH, bevelEnabled: false, curveSegments: 12 });
  shaftGeom.rotateX(-Math.PI / 2);
  applyFacadeUVs(shaftGeom, totalH, 4, 2);
  remapUVRegion(shaftGeom, ATLAS_UV.OFFICE_GLASS[0], ATLAS_UV.OFFICE_GLASS[1], ATLAS_UV.OFFICE_GLASS[2], ATLAS_UV.OFFICE_GLASS[3]);
  builder.add(shaftGeom, 'atlasMat', 0, 3.2, 0);
  shaftGeom.dispose();

  // Protruding curved horizontal architectural spandrel bands per floor
  const bandShape = makeRoundedRectShape(width + 0.5, depth + 0.5, radius + 0.25);
  const bandGeom = new THREE.ExtrudeGeometry(bandShape, { depth: 0.42, bevelEnabled: false, curveSegments: 12 });
  bandGeom.rotateX(-Math.PI / 2);
  for (let f = 0; f <= floors; f++) {
    builder.add(bandGeom, 'concreteLight', 0, 3.2 + f * floorH, 0);
  }
  bandGeom.dispose();

  // Rooftop mechanical penthouse & parapet crown
  const roofY = 3.2 + totalH + 0.42;
  const crownShape = makeRoundedRectShape(width - 2.6, depth - 2.6, radius * 0.7);
  const crownGeom = new THREE.ExtrudeGeometry(crownShape, { depth: 2.2, bevelEnabled: false, curveSegments: 10 });
  crownGeom.rotateX(-Math.PI / 2);
  builder.add(crownGeom, 'steelGrey', 0, roofY, 0);
  crownGeom.dispose();

  // Rooftop mast + red aviation beacon cap
  builder.addCylinder(0.14, 0.22, 5.2, 8, 'steelGrey', 0, roofY + 2.2 + 2.6, 0);
  builder.addBox(0.32, 0.32, 0.32, 'redAccent', 0, roofY + 7.45, 0);

  return builder.buildGroup('Asset7_CurvedGlassTower');
}

// =========================================================================
// 3. AVENIDA DA AMIZADE STAGE (ASPHALT, GRID BOXES, PIT LANE)
// =========================================================================

export { remapUVRegion, applyFacadeUVs, mergeGeometriesSafe, SectorMeshBuilder, ATLAS_UV, createGroupBAtlasTexture, createCrowdCutoutTexture, buildAsset3PitComplex, buildAsset4MainYellowGrandstand, buildAsset5SecondaryGrandstand, buildAsset6StartGantry, buildAsset7CurvedGlassTower };
