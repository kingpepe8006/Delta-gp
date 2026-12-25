import { MAPS } from '../tracks/registry.js';
import { MODES, fmtTime, loadGhost } from '../physics/timing.js';
import { LIVERIES } from '../cars/liveries.js';
import { icon, paintIcons } from './icons.js';
import { aidsOf } from '../config/defaults.js';

const $ = (id) => document.getElementById(id);
const MODE_ICON = { race: 'flag', timed: 'stopwatch', practice: 'wheel', ghost: 'ghost' };

export function showScreen(id) {
  for (const s of ['loading', 'menu', 'hud', 'pause', 'results', 'records', 'settings']) $(s).classList.toggle('on', s === id || (id === 'pause' && s === 'hud'));
}
export const overlay = (id, on) => $(id).classList.toggle('on', on);

export function buildMenu(settings, mapId, actions) {
  $('maps').innerHTML = MAPS.map((m) => `<button data-map="${m.id}" class="${m.id === mapId ? 'sel' : ''}">${icon('flag')}<span>${m.city} · ${m.name}</span></button>`).join('');
  $('liveries').innerHTML = LIVERIES.map(([n, c], i) => `<button data-livery="${i}" aria-label="${n}" title="${n}" style="--c:#${c.toString(16).padStart(6, '0')}"></button>`).join('');
  $('modes').innerHTML = Object.entries(MODES).map(([k, m]) => `
    <button data-mode="${k}" class="mode${k === 'race' ? ' primary' : ''}">
      <span class="mi">${icon(MODE_ICON[k])}</span>
      <span><b>${m.name}</b><small>${m.sub}</small></span>
      ${k === 'race' ? `<span class="badge">${icon('trophy')}</span>` : ''}
    </button>`).join('');
  paintIcons(document);

  const mark = () => {
    document.querySelectorAll('[data-livery]').forEach((b) => b.classList.toggle('sel', +b.dataset.livery === settings.livery));
    document.querySelectorAll('[data-set]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.classList.toggle('sel', String(g.dataset.set === 'aids' ? aidsOf(settings) : settings[g.dataset.set]) === b.dataset.v)));
  };
  mark();
  buildMenu.refresh = mark;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.ctl) return;
    actions.click();
    const d = b.dataset;
    if (d.mode) actions.start(d.mode);
    else if (d.map && d.map !== mapId) actions.map(d.map);
    else if (d.livery !== undefined) { actions.set('livery', +d.livery); mark(); }
    else if (d.v !== undefined) { actions.set(b.parentElement.dataset.set, d.v); mark(); }
    else if (d.act) actions[d.act]();
  });
}

export function showRecords(mapId) {
  const g = loadGhost(mapId);
  $('rectext').innerHTML = g.best
    ? `<span class="stat"><small>Best lap</small><b>${fmtTime(g.best.t)}</b></span><span class="stat"><small>Last lap</small><b>${fmtTime(g.last?.t)}</b></span>`
    : 'No laps recorded yet. Finish a lap to set a time and a ghost.';
  overlay('records', true);
}

export function showResults(results, total) {
  const pos = results.findIndex((r) => r.you) + 1;
  $('restitle').textContent = pos === 1 ? 'You win the Grand Prix!' : `Finished P${pos} · ${fmtTime(total)}`;
  const lead = results[0].time;
  $('standings').innerHTML = results.map((r, i) => `<li class="${r.you ? 'you' : ''}"><span class="pos">${i + 1}</span>${r.name}<span class="gap">${i ? `+${(r.time - lead).toFixed(2)}s` : fmtTime(r.time)}</span></li>`).join('');
  showScreen('results');
}
