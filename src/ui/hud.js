import { fmtTime } from '../physics/timing.js';
import { COMPOUNDS } from '../physics/tyres.js';
import { updateSpeedLines } from '../effects/speedLines.js';

const $ = (id) => document.getElementById(id);

export function createHud(track) {
  const map = $('minimap'), g = map.getContext('2d');
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.N; i++) { minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]); minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]); }
  const scale = 196 / Math.max(maxX - minX, maxZ - minZ);
  const P = (x, z) => [110 + (x - (minX + maxX) / 2) * scale, 110 + (z - (minZ + maxZ) / 2) * scale];
  const outline = new Path2D();
  for (let i = 0; i <= track.N; i += 4) outline[i ? 'lineTo' : 'moveTo'](...P(track.x[i % track.N], track.z[i % track.N]));
  outline.closePath();
  $('leds').innerHTML = '<i></i>'.repeat(12);
  const leds = [...$('leds').children];
  let section = '', sectionTimer = 0, bannerTimer = 0, tick = 0;
  const set = (id, text) => { const el = $(id); if (el.textContent !== text) el.textContent = text; };

  return {
    reset() { section = ''; bannerTimer = 0; $('banner').classList.remove('on'); $('lights').style.display = 'none'; set('delta', ''); },
    banner(text, secs = 2) { set('banner', text); $('banner').classList.add('on'); bannerTimer = secs; },
    lights(n) {
      $('lights').style.display = n ? 'flex' : 'none';
      [...$('lights').children].forEach((el, i) => el.classList.toggle('lit', i < n));
    },
    update(dt, s, settings, dots) {
      const p = s.player;
      if (bannerTimer > 0 && (bannerTimer -= dt) <= 0) $('banner').classList.remove('on');
      const name = track.sectionAt(p.s);
      if (name !== section) { section = name; set('section', name); $('section').classList.add('on'); sectionTimer = 3.5; }
      if (sectionTimer > 0 && (sectionTimer -= dt) <= 0) $('section').classList.remove('on');
      if (tick++ % 2) return;
      set('speed', String(Math.round(Math.abs(p.v) * 3.6)));
      set('gear', p.v < -0.3 ? 'R' : String(p.gear));
      const lit = Math.round(((p.rpm - 0.3) / 0.7) * 12);
      leds.forEach((el, i) => { el.style.background = i < lit ? (i < 5 ? '#3ee08f' : i < 9 ? '#ffc83d' : '#4aa3ff') : '#222a3d'; });
      $('ers').style.width = `${Math.round(p.energy * 100)}%`;
      set('tyrec', COMPOUNDS[p.tyres.compound].label);
      $('tyrec').className = p.tyres.compound;
      set('tyreg', `${Math.round((p.tyres.grip / COMPOUNDS[p.tyres.compound].grip) * 100)}%`);
      const ready = p.drsAllowed();
      $('drsflag').className = p.drsOpen ? 'open' : ready ? 'ready' : '';
      set('time', fmtTime(s.finished ? s.clock : s.lapTime));
      set('lap', s.mode === 'race' ? `LAP ${Math.min(s.lap + 1, s.laps)}/${s.laps}` : s.lapStart === null ? 'ROLLING START' : `LAP ${s.lap + 1}`);
      set('best', fmtTime(s.ghost.best?.t));
      set('last', fmtTime(s.lastLap));
      if (s.delta !== null) { set('delta', `${s.delta > 0 ? '+' : '−'}${Math.abs(s.delta).toFixed(2)}`); $('delta').className = s.delta > 0 ? 'pos' : 'neg'; }
      $('posbox').style.display = s.mode === 'race' ? 'block' : 'none';
      if (s.mode === 'race') set('pos', String(s.position()));
      $('warning').style.display = s.wrongTime > 1 ? 'block' : 'none';
      $('brakecue').style.display = p.brakeCue && s.racing && !s.finished ? 'block' : 'none';
      updateSpeedLines(p.v, p.boosting);
      map.style.display = settings.minimap ? 'block' : 'none';
      if (!settings.minimap) return;
      g.clearRect(0, 0, 220, 220);
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 5; g.stroke(outline);
      g.fillStyle = '#ffc83d';
      g.beginPath(); g.arc(...P(track.x[0], track.z[0]), 4, 0, 7); g.fill();
      for (const [x, z, color, r] of dots) { g.fillStyle = color; g.beginPath(); g.arc(...P(x, z), r, 0, 7); g.fill(); }
    },
  };
}
