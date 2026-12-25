// Add a new circuit: run tools/extract_sectors.py (docs/ADDING_A_MAP.md), add circuits/<id>.js and list it here.
import macau from './circuits/macau.js';
import spa from './circuits/spa_francorchamps.js';

export const MAPS = [macau, spa];

const getJSON = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} failed to load (${res.status})`);
  return res.json();
};

/** Load the map header and all of its sector files, merged back into one circuit. */
export async function loadMap(id, tier) {
  const circuit = MAPS.find((m) => m.id === id);
  if (circuit.load) return circuit.load(getJSON, tier);
  const data = await getJSON(`tracks/${id}/map.json`);
  const sectors = await Promise.all(Array.from({ length: data.sectors }, (_, i) =>
    getJSON(`tracks/${id}/sectors/sector_${String(i).padStart(2, '0')}.json`)));
  for (const key of ['track', 'near', 'far', 'roads', 'trees']) data[key] = sectors.flatMap((s) => s[key]);
  return data;
}
