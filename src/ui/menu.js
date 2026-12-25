import { MAPS } from '../tracks/registry.js';
import { MODES, fmtTime, loadGhost } from '../physics/timing.js';
import { LIVERIES } from '../cars/liveries.js';

const $ = (id) => document.getElementById(id);
export function showScreen(id) {
  for (const s of ['loading', 'menu', 'hud', 'pause', 'results', 'records', 'settings']) $(s).classList.toggle('on', s === id || (id === 'pause' && s === 'hud'));
}
export const overlay = (id, on) => $(id).classList.toggle('on', on);

export function buildMenu(settings, mapId, actions) {
  $('maps').innerHTML = MAPS.map((m) => `<button data-map="${m.id}" class="${m.id === mapId ? 'sel' : ''}">${m.city} · ${m.name}</button>`).join('');
  $('liveries').innerHTML = LIVERIES.map(([n, c], i) => `<button data-livery="${i}" aria-label="${n}" style="background:#${c.toString(16).padStart(6, '0')}"></button>`).join('');
  $('modes').innerHTML = Object.entries(MODES).map(([k, m]) => `<button data-mode="${k}">${m.name}<small>${m.sub}</small></button>`).join('');
  const mark = () => {
    document.querySelectorAll('[data-livery]').forEach((b) => b.classList.toggle('sel', +b.dataset.livery === settings.livery));
    document.querySelectorAll('[data-set]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.classList.toggle('sel', settings[g.dataset.set] === b.dataset.v)));
  };
  mark();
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
  $('rectext').innerHTML = g.best ? `Best lap: <b>${fmtTime(g.best.t)}</b><br>Last lap: <b>${fmtTime(g.last?.t)}</b>` : 'No laps recorded yet. Finish a lap to set a time and a ghost.';
  overlay('records', true);
}

export function showResults(results, total) {
  const pos = results.findIndex((r) => r.you) + 1;
  $('restitle').textContent = pos === 1 ? 'You win the Grand Prix!' : `Finished P${pos} · ${fmtTime(total)}`;
  const lead = results[0].time;
  $('standings').innerHTML = results.map((r, i) => `<li class="${r.you ? 'you' : ''}">${r.name}<span>${i ? `+${(r.time - lead).toFixed(2)}s` : fmtTime(r.time)}</span></li>`).join('');
  showScreen('results');
}
