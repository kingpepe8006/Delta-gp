import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import manifest from '../../assets/manifests/spa_francorchamps.json';
import { buildSpaWorld } from '../../scene/spaWorld.js';

const two = (i) => String(i).padStart(2, '0');

async function loadTextures(tier) {
  const out = {};
  const loader = new THREE.TextureLoader();
  const dir = manifest.textureDir.replace('{tier}', tier);
  await Promise.all(manifest.textures.map(async (name) => {
    const t = await loader.loadAsync(`${dir}/${name}.webp`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    out[name] = t;
  }));
  return out;
}

/** A missing or broken model is replaced by a plain box of the same dimensions. */
async function loadModels() {
  const loader = new GLTFLoader(), models = {}, fallback = [];
  await Promise.all(Object.entries(manifest.models).map(async ([name, { min, max }]) => {
    try {
      models[name] = (await loader.loadAsync(`${manifest.modelDir}/${manifest.modelPrefix}${name}.glb`)).scene;
    } catch (err) {
      console.warn(`model ${name} replaced by a box`, err);
      const box = new THREE.Mesh(new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]), new THREE.MeshLambertMaterial({ color: 0x8d9299 }));
      box.position.set((max[0] + min[0]) / 2, (max[1] + min[1]) / 2, (max[2] + min[2]) / 2);
      models[name] = new THREE.Group().add(box);
      fallback.push(name);
    }
  }));
  return { models, fallback };
}

export default {
  id: 'spa_francorchamps', name: 'Spa-Francorchamps', city: 'Stavelot', lengthM: 7004, laps: 3,
  blurb: '7.004 km road course · Eau Rouge · Raidillon · Pouhon · Blanchimont', banner: 'banners/spa_francorchamps_banner.webp',

  async load(getJSON, tier) {
    const data = await getJSON(manifest.meta);
    const dir = manifest.meta.replace('map.json', 'sectors/');
    const [sectors, textures, { models, fallback }] = await Promise.all([
      Promise.all(Array.from({ length: data.sectors }, (_, i) => getJSON(`${dir}sector_${two(i)}.json`))),
      loadTextures(tier),
      loadModels(),
    ]);
    data.track = sectors.flatMap((s) => s.track);
    data.trees = sectors.flatMap((s) => s.trees);
    data.props = sectors.flatMap((s) => s.props);
    Object.assign(data, { textures, models, fallback, builder: buildSpaWorld });
    return data;
  },
};
