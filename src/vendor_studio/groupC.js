// Extracted from the provided Macau 2026 Group C studio (tools/extract_studios.py).
import * as THREE from 'three';

// =========================================================================
// 0. GEOMETRY MERGE, UV ATLAS & SWEPT-DECK UTILITIES
// =========================================================================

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
 * Builds a 28-sector bucketed static geometry merger for a single sector.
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

  addCylinder(rt, rb, h, segs, matKey, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uvRect = null) {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    if (uvRect) remapUVRegion(g, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
    this.add(g, matKey, x, y, z, rx, ry, rz);
    g.dispose();
  }

  /**
   * Adds a rectangular strut connecting point A to point B cleanly.
   */
  addStrut(pA, pB, thickness, matKey) {
    const dir = new THREE.Vector3().subVectors(pB, pA);
    const len = dir.length();
    if (len < 1e-4) return;
    const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
    const g = new THREE.BoxGeometry(thickness, len, thickness);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    g.translate(mid.x, mid.y, mid.z);
    if (!this.buckets.has(matKey)) this.buckets.set(matKey, []);
    this.buckets.get(matKey).push(g);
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
// 1. PROCEDURAL TEXTURE ATLAS (`macau_atlas_group_c.webp` MOCK)
// =========================================================================
const ATLAS_UV = {
  LISBOA_BANNER: [0.01, 0.51, 0.49, 0.99],
  BRIDGE_GLAZING: [0.51, 0.51, 0.99, 0.99],
  CONCRETE_DECK: [0.01, 0.01, 0.49, 0.49],
  STEEL_TRUSS: [0.51, 0.01, 0.99, 0.49],
};

function createGroupCAtlasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // --- Q1 (Top-Left, x:0..512, y:0..512): Lisboa Post-Corner Yellow/Blue Sponsor Arch Banner ---
  const archGrad = ctx.createLinearGradient(0, 0, 512, 0);
  archGrad.addColorStop(0, '#0f2b6b');
  archGrad.addColorStop(0.5, '#1d4ed8');
  archGrad.addColorStop(1, '#0f2b6b');
  ctx.fillStyle = archGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Bold Macau Yellow top & bottom racing chevrons
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 512, 86);
  ctx.fillRect(0, 426, 512, 86);
  ctx.fillStyle = '#0f172a';
  for (let x = -40; x < 540; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 28, 0);
    ctx.lineTo(x + 6, 86);
    ctx.lineTo(x - 22, 86);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 54px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LISBOA BEND', 256, 238);
  ctx.fillStyle = '#fde047';
  ctx.font = '800 38px Inter, sans-serif';
  ctx.fillText('MACAU GRAND PRIX', 256, 315);
  ctx.fillStyle = '#93c5fd';
  ctx.font = '700 22px JetBrains Mono, monospace';
  ctx.fillText('GUIA CIRCUIT · SECTOR 05', 256, 378);
  ctx.textAlign = 'left';

  // --- Q2 (Top-Right, x:512..1024, y:0..512): Covered Footbridge Glazed/Louvered Side Cladding ---
  const glazeGrad = ctx.createLinearGradient(512, 0, 512, 512);
  glazeGrad.addColorStop(0, '#bae6fd');
  glazeGrad.addColorStop(0.5, '#38bdf8');
  glazeGrad.addColorStop(1, '#0c4a6e');
  ctx.fillStyle = glazeGrad;
  ctx.fillRect(512, 0, 512, 512);
  // Horizontal aluminum mullions & bottom kick panel
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(512, 0, 512, 52);
  ctx.fillRect(512, 372, 512, 140);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(512, 368, 512, 10);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
  for (let x = 512; x < 1024; x += 48) {
    ctx.fillRect(x, 52, 6, 316);
  }
  // Subtle diagonal reflection
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath();
  ctx.moveTo(600, 52);
  ctx.lineTo(740, 52);
  ctx.lineTo(640, 368);
  ctx.lineTo(520, 368);
  ctx.closePath();
  ctx.fill();

  // --- Q3 (Bottom-Left, x:0..512, y:512..1024): Weathered Architectural Concrete Deck ---
  ctx.fillStyle = '#cfd4dc';
  ctx.fillRect(0, 512, 512, 512);
  for (let i = 0; i < 4500; i++) {
    const s = 178 + Math.floor(Math.random() * 44);
    ctx.fillStyle = `rgb(${s},${s + 1},${s + 3})`;
    ctx.fillRect(Math.random() * 512, 512 + Math.random() * 512, 3, 3);
  }
  // Subtle expansion joints & weathering streaks
  ctx.fillStyle = 'rgba(71, 85, 105, 0.35)';
  for (let x = 64; x < 512; x += 128) {
    ctx.fillRect(x, 512, 4, 512);
  }
  ctx.fillStyle = 'rgba(51, 65, 85, 0.16)';
  ctx.fillRect(0, 960, 512, 64);

  // --- Q4 (Bottom-Right, x:512..1024, y:512..1024): Corrugated Footbridge Roof & Braced Steel ---
  ctx.fillStyle = '#64748b';
  ctx.fillRect(512, 512, 512, 512);
  for (let x = 512; x < 1024; x += 20) {
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(x, 512, 8, 512);
    ctx.fillStyle = '#475569';
    ctx.fillRect(x + 10, 512, 6, 512);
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
 * Asset 9: Steel-Truss Covered Pedestrian Footbridge (Sector 1)
 * Rectangular enclosed overpass with side girder bracing and thin stair
 * approaches across Avenida da Amizade and final straight.
 */
function buildAsset9TrussFootbridge(materialsMap) {
  const builder = new SectorMeshBuilder(1, materialsMap);

  const span = 18.6;
  const halfSpan = span * 0.5;
  const deckY = 5.75;
  const boxH = 2.95;
  const boxD = 3.20;
  const halfD = boxD * 0.5;

  // Floor deck slab & corrugated overhanging roof (UV-mapped to Q4)
  builder.addBox(span + 1.2, 0.34, boxD + 0.2, 'concreteDark', 0, deckY, 0);
  builder.addBox(span + 1.8, 0.22, boxD + 0.9, 'atlasMat', 0, deckY + boxH + 0.12, 0, 0, 0, 0, ATLAS_UV.STEEL_TRUSS);

  // Enclosed glazed/louvered side cladding panels (UV-mapped to Q2)
  builder.addBox(span - 0.4, boxH - 0.32, 0.08, 'atlasMat', 0, deckY + boxH * 0.5, halfD - 0.14, 0, 0, 0, ATLAS_UV.BRIDGE_GLAZING);
  builder.addBox(span - 0.4, boxH - 0.32, 0.08, 'atlasMat', 0, deckY + boxH * 0.5, -halfD + 0.14, 0, Math.PI, 0, ATLAS_UV.BRIDGE_GLAZING);

  // External Steel Side Girder Truss Framing (top/bottom chords + verticals + Warren diagonals)
  for (const dz of [-halfD, halfD]) {
    // Horizontal chords
    builder.addBox(span + 0.8, 0.22, 0.22, 'steelBlue', 0, deckY + 0.14, dz);
    builder.addBox(span + 0.8, 0.22, 0.22, 'steelBlue', 0, deckY + boxH - 0.06, dz);

    const bays = 8;
    const bayW = span / bays;
    for (let i = 0; i <= bays; i++) {
      const x = -halfSpan + i * bayW;
      // Vertical truss post
      builder.addBox(0.16, boxH, 0.16, 'steelBlue', x, deckY + boxH * 0.5, dz);
      if (i < bays) {
        const xNext = x + bayW;
        const yBot = deckY + 0.18;
        const yTop = deckY + boxH - 0.10;
        // Alternating Warren diagonal girder struts
        if (i % 2 === 0) {
          builder.addStrut(new THREE.Vector3(x, yBot, dz), new THREE.Vector3(xNext, yTop, dz), 0.12, 'steelGrey');
        } else {
          builder.addStrut(new THREE.Vector3(x, yTop, dz), new THREE.Vector3(xNext, yBot, dz), 0.12, 'steelGrey');
        }
      }
    }
  }

  // Roof cross-girders connecting front & back trusses
  for (let i = 0; i <= 8; i++) {
    const x = -halfSpan + i * (span / 8);
    builder.addBox(0.14, 0.16, boxD, 'steelDark', x, deckY + boxH - 0.08, 0);
  }

  // Support portal columns + thin stair approaches on both ends
  for (const s of [-1, 1]) {
    const px = s * (halfSpan - 0.35);
    // Twin steel support columns + concrete plinths
    for (const dz of [-halfD + 0.25, halfD - 0.25]) {
      builder.addBox(0.65, 0.55, 0.65, 'concreteLight', px, 0.275, dz);
      builder.addBox(0.32, deckY, 0.32, 'steelBlue', px, deckY * 0.5, dz);
    }
    // Cross-brace between support legs
    builder.addBox(0.22, 0.24, boxD - 0.5, 'steelBlue', px, deckY * 0.55, 0);

    // Upper stair landing platform
    const landX = s * (halfSpan + 1.45);
    builder.addBox(2.4, 0.26, boxD, 'concreteDark', landX, deckY, 0);
    builder.addBox(2.6, 0.18, boxD + 0.4, 'steelGrey', landX, deckY + boxH + 0.08, 0);
    // Landing corner posts
    for (const dz of [-halfD + 0.15, halfD - 0.15]) {
      builder.addBox(0.16, deckY + boxH, 0.16, 'steelGrey', landX + s * 1.1, (deckY + boxH) * 0.5, dz);
    }

    // Thin inclined stair approach running parallel to Avenida da Amizade
    const stairRun = 9.2;
    const stairRise = deckY;
    const pitch = Math.atan2(stairRise, stairRun);
    const diag = Math.hypot(stairRun, stairRise);
    const szMid = -(halfD * 0.5 + stairRun * 0.5);

    // Thin steel stringer deck
    builder.addBox(1.85, 0.22, diag, 'steelGrey', landX, stairRise * 0.5, szMid, pitch, 0, 0);
    // Intermediate steel support trestle under mid-stair
    builder.addBox(0.16, stairRise * 0.52, 0.16, 'steelDark', landX - 0.78, stairRise * 0.26, szMid);
    builder.addBox(0.16, stairRise * 0.52, 0.16, 'steelDark', landX + 0.78, stairRise * 0.26, szMid);
    // Thin stair handrails
    for (const hs of [-1, 1]) {
      builder.addBox(0.08, 0.08, diag, 'railMetal', landX + hs * 0.88, stairRise * 0.5 + 0.96, szMid, pitch, 0, 0);
      builder.addBox(0.06, 0.06, diag, 'railMetal', landX + hs * 0.88, stairRise * 0.5 + 0.48, szMid, pitch, 0, 0);
    }
  }

  return builder.buildGroup('Asset9_TrussFootbridge');
}

/**
 * Asset 10: Lisboa Post-Corner Sponsor Arch (Sector 5)
 * Wide yellow/blue steel gantry arch positioned immediately past the
 * Lisboa braking apex.
 */
function buildAsset10LisboaSponsorArch(materialsMap) {
  const builder = new SectorMeshBuilder(5, materialsMap);

  const span = 18.0; // Wide arch straddling the Lisboa exit road + runoff
  const halfSpan = span * 0.5;
  const clearH = 5.65;
  const beamH = 1.85;
  const beamD = 1.25;

  // Splayed royal-blue steel portal legs & concrete plinths
  for (const s of [-1, 1]) {
    const baseX = s * (halfSpan + 0.65);
    const topX = s * (halfSpan - 0.35);

    // Heavy concrete safety plinth
    builder.addBox(1.75, 0.85, 2.3, 'concreteLight', baseX, 0.425, 0);
    builder.addBox(1.82, 0.18, 2.36, 'yellowPaint', baseX, 0.82, 0);

    // Twin angled blue box-section leg columns
    for (const dz of [-0.52, 0.52]) {
      builder.addStrut(
        new THREE.Vector3(baseX, 0.85, dz),
        new THREE.Vector3(topX, clearH + beamH * 0.7, dz),
        0.36,
        'lisboaBlue'
      );
    }
    // Horizontal leg cross-ties
    for (const ly of [2.1, 3.6, 5.0]) {
      const t = (ly - 0.85) / (clearH + beamH * 0.7 - 0.85);
      const lx = THREE.MathUtils.lerp(baseX, topX, t);
      builder.addBox(0.24, 0.18, 1.15, 'yellowPaint', lx, ly, 0);
    }

    // Angled yellow steel arch haunch knees framing the overhead portal
    builder.addStrut(
      new THREE.Vector3(topX, clearH - 1.35, 0),
      new THREE.Vector3(s * (halfSpan - 2.35), clearH + 0.25, 0),
      0.42,
      'yellowPaint'
    );
  }

  // Main Overhead Steel Gantry Core Box (royal blue + bright yellow crown & underside)
  builder.addBox(span - 0.2, beamH, beamD, 'lisboaBlue', 0, clearH + beamH * 0.5, 0);
  // Iconic bright-yellow arched top fascia & lower lip
  builder.addBox(span + 0.9, 0.34, beamD + 0.28, 'yellowPaint', 0, clearH + beamH + 0.14, 0);
  builder.addBox(span - 1.8, 0.24, beamD + 0.18, 'yellowPaint', 0, clearH - 0.06, 0);
  // Raised central crest accent (classic Macau arch silhouette)
  builder.addBox(span * 0.48, 0.55, beamD + 0.12, 'yellowPaint', 0, clearH + beamH + 0.48, 0);
  builder.addBox(span * 0.42, 0.32, beamD + 0.20, 'lisboaBlue', 0, clearH + beamH + 0.50, 0);

  // Double-sided Lisboa Sponsor Banner Planes (UV-mapped to Q1 of atlas)
  builder.addBox(
    span - 2.0,
    beamH * 0.88,
    0.08,
    'atlasMat',
    0,
    clearH + beamH * 0.5,
    beamD * 0.5 + 0.06,
    0, 0, 0,
    ATLAS_UV.LISBOA_BANNER
  );
  builder.addBox(
    span - 2.0,
    beamH * 0.88,
    0.08,
    'atlasMat',
    0,
    clearH + beamH * 0.5,
    -beamD * 0.5 - 0.06,
    0, Math.PI, 0,
    ATLAS_UV.LISBOA_BANNER
  );

  // Subtle trackside spot-light hoods mounted along the arch underside
  for (const lx of [-5.2, -1.8, 1.8, 5.2]) {
    builder.addBox(0.42, 0.16, 0.32, 'steelDark', lx, clearH - 0.20, 0);
  }

  return builder.buildGroup('Asset10_LisboaSponsorArch');
}

// =========================================================================
// 3. MACAU CORRIDOR ROAD STAGE (AVENIDA → RESERVOIR SWEEP → LISBOA APEX)
// =========================================================================

export { createGroupCAtlasTexture, buildAsset9TrussFootbridge, buildAsset10LisboaSponsorArch };
