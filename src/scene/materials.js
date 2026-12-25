import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const FILES = ['asphalt', 'asphalt_patch', 'armco_green_white', 'armco_yellow_black', 'chevron', 'concrete_yellow', 'tecpro', 'tyres', 'fence', 'ashlar',
  'villa_cream', 'villa_salmon', 'net', 'highrise', 'glass', 'gold', 'crowd', 'banyan', 'palm', 'gantry', 'sponsors', 'stand_roof'];

export async function loadTextures(tier, onProgress) {
  const out = {};
  let done = 0;
  await Promise.all(FILES.map(async (name) => {
    const t = await loader.loadAsync(`textures/${tier}/${name}.webp`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    out[name] = t;
    onProgress?.(++done / FILES.length);
  }));
  return out;
}

export function canvasTexture(w, h, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Random lit-window mask used as the emissive map at night. */
const windows = (cols, rows) => canvasTexture(256, 128, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let x = 0; x < cols; x++)
    for (let y = 0; y < rows; y++) {
      if (rnd() > 0.42) continue;
      g.fillStyle = rnd() > 0.2 ? '#ffcf7a' : '#bfe0ff';
      g.fillRect((x + 0.25) * (w / cols), (y + 0.22) * (h / rows), (w / cols) * 0.5, (h / rows) * 0.55);
    }
});

export function createMaterials(tex, night) {
  const L = (map, extra = {}) => new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, ...extra });
  const plain = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, vertexColors: true, side: THREE.DoubleSide, ...extra });
  const lit = night ? { emissive: 0xffffff, emissiveMap: windows(16, 8) } : {};
  const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const kerb = canvasTexture(64, 16, (g) => { g.fillStyle = '#c4302b'; g.fillRect(0, 0, 32, 16); g.fillStyle = '#e8e6e1'; g.fillRect(32, 0, 32, 16); });
  const checker = canvasTexture(64, 64, (g) => { g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#14161a'; g.fillRect(0, 0, 32, 32); g.fillRect(32, 32, 32, 32); });
  const paving = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#b9b4aa'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) { const s = 165 + ((i * 37) % 40); g.fillStyle = `rgb(${s},${s - 4},${s - 12})`; g.fillRect((i * 53) % 128, (i * 97) % 128, 3, 3); }
    g.strokeStyle = 'rgba(70,65,58,.25)'; for (let i = 0; i <= 128; i += 32) { g.strokeRect(0, i, 128, 0); g.strokeRect(i, 0, 0, 128); }
  });
  return {
    road: L(tex.asphalt, { color: night ? 0x9aa0ad : 0xc9c9cc }),
    roadPatch: L(tex.asphalt_patch, { color: night ? 0x9aa0ad : 0xc9c9cc }),
    paint: plain(0xe9e7df, decal),
    kerb: L(kerb, decal),
    checker: L(checker, decal),
    apron: L(paving, { color: 0x9b9891 }),
    armcoG: L(tex.armco_green_white), armcoY: L(tex.armco_yellow_black), chevron: L(tex.chevron), wallY: L(tex.concrete_yellow),
    tecpro: L(tex.tecpro), tyres: L(tex.tyres), ashlar: L(tex.ashlar),
    fence: L(tex.fence, { transparent: true, opacity: 0.85, depthWrite: false }),
    flat: plain(0xffffff),
    tints: Object.fromEntries(Object.entries({ cap: 0x8d9299, roof: 0x8f8a84, steel: 0x6e7682, white: 0xf1efe8, red: 0xb8362b, concrete: 0xb7b9bc }).map(([k, v]) => [k, new THREE.Color(v)])),
    cream: L(tex.villa_cream, lit), salmon: L(tex.villa_salmon, lit), net: L(tex.net), highrise: L(tex.highrise, lit),
    glass: L(tex.glass, lit), gold: L(tex.gold, night ? { emissive: 0x8a6320, emissiveMap: tex.gold } : {}),
    terrain: plain(0xffffff, { side: THREE.FrontSide }),
    street: plain(0x55585e, decal),
    crowd: L(tex.crowd, { alphaTest: 0.45 }),
    sponsors: L(tex.sponsors, night ? { emissive: 0x666666, emissiveMap: tex.sponsors } : {}),
    standRoof: L(tex.stand_roof),
    lamp: new THREE.MeshBasicMaterial({ color: night ? 0xffe2a8 : 0xd8d8d0, vertexColors: true }),
  };
}
