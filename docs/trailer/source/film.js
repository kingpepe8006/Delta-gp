import * as THREE from 'three';
import { loadMap } from './src/tracks/registry.js';
import { Track } from './src/tracks/track.js';
import { buildWorld } from './src/tracks/builder.js';
import { PRESETS } from './src/config/presets.js';
import { DEFAULTS } from './src/config/defaults.js';
import { loadTextures } from './src/scene/materials.js';
import { createGarage, poseCar } from './src/cars/carBuilder.js';
import { idealLine } from './src/tracks/idealLine.js';

const W = 1280, H = 536, HH = 720;
const q = new URLSearchParams(location.search);
const mapId = q.get('map') || 'macau', time = q.get('time') || 'dusk';
const settings = { ...DEFAULTS, quality: 'high', time };
const preset = { ...PRESETS.high, dpr: 1 };
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('gl'), antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(1); renderer.setSize(W, H, false);
const camera = new THREE.PerspectiveCamera(40, W / H, 0.2, preset.view * 2.4);
const scene = new THREE.Scene();
const out = document.createElement('canvas'); out.width = W; out.height = HH;
const g = out.getContext('2d');

const tex = await loadTextures(preset.textures, () => {});
const data = await loadMap(mapId, preset.textures);
const track = new Track(data);
const world = buildWorld(scene, track, data, tex, settings, preset);
const garage = createGarage(renderer, scene, camera, time === 'night');
garage.setLivery(0);
const cars = [garage.hero];
const colors = garage.colors.filter((_, i) => i !== 0);
for (let i = 0; i < 11; i++) cars.push(garage.rival(i < 7 ? colors[i] : new THREE.Color(colors[i - 7]).offsetHSL(0.04, -0.15, 0.2).getHex()));

/** One row every ~2 m: s x y z tx tz width lineX lineZ lineSpeed */
window.exportTrack = () => {
  const line = idealLine(track), rows = [];
  for (let i = 0; i < track.N; i++) {
    rows.push([track.s[i], track.x[i], track.y[i], track.z[i], track.tx[i], track.tz[i], track.w[i], line.x[i], line.z[i], line.v[i]].map((n) => n.toFixed(3)).join(' '));
  }
  return `${track.length.toFixed(3)}\n${rows.join('\n')}\n`;
};

let clock = 0;
function text(t, y, size, alpha, spacing, color) {
  g.save(); g.globalAlpha = alpha; g.fillStyle = color;
  g.font = `italic 900 ${size}px "DejaVu Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.letterSpacing = `${spacing}px`;
  g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = 24;
  g.fillText(t, W / 2 + spacing / 2, y);
  g.restore();
}

/** f = { cam:[px,py,pz,lx,ly,lz,fov,roll], cars:[[x,y,z,heading,steer,kmh,brake,drs,s,visible]], lights, fade, flash, title, sub, ta, ty } */
window.draw = (f) => {
  const [px, py, pz, lx, ly, lz, fov, roll] = f.cam;
  camera.position.set(px, py, pz); camera.up.set(0, 1, 0); camera.lookAt(lx, ly, lz); camera.rotateZ(roll);
  camera.fov = fov; camera.updateProjectionMatrix();
  clock += 1 / 30;
  f.cars.forEach((c, i) => {
    const [x, y, z, heading, steer, kmh, brake, drs, s, visible] = c;
    const car = cars[i];
    car.root.visible = !!visible;
    if (!visible) return;
    poseCar(car.root, track, { x, y, z, heading }, s);
    if (i === 0) car.update(1 / 30, clock, { steerRad: -steer * 0.32, speedKmh: kmh, brakeGlow: brake, smBlend: drs, smokeEnabled: f.smoke > 0, camera });
  });
  world.setStartLights(f.lights, f.lights < 0);
  world.update(1 / 30, camera);
  renderer.render(scene, camera);
  const top = (HH - H) / 2;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, HH);
  g.drawImage(renderer.domElement, 0, top);
  const v = g.createRadialGradient(W / 2, HH / 2, H * 0.35, W / 2, HH / 2, W * 0.62);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.55)');
  g.fillStyle = v; g.fillRect(0, top, W, H);
  if (f.fade > 0) { g.fillStyle = `rgba(0,0,0,${f.fade})`; g.fillRect(0, top, W, H); }
  if (f.flash > 0) { g.fillStyle = `rgba(255,245,230,${f.flash})`; g.fillRect(0, top, W, H); }
  if (f.ta > 0) {
    text(f.title, f.ty, f.size, f.ta, f.size * 0.12, '#fff');
    if (f.sub) { g.save(); g.globalAlpha = f.ta; g.fillStyle = '#ff2a45'; g.fillRect(W / 2 - 90, f.ty + f.size * 0.68, 180, 4); g.restore(); text(f.sub, f.ty + f.size * 0.68 + 40, 34, f.ta, 10, '#e8e8ee'); }
  }
  return out.toDataURL('image/jpeg', 0.93);
};
window.ready = true;
