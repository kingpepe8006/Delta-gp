import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const pct = (v) => `${Math.round(v * 100)}%`;
const closeAll = () => document.querySelectorAll('.dd.open').forEach((d) => d.classList.remove('open'));

/** [column, section title, rows]. A row is a toggle, a choice (dropdown) or a range (slider). */
const SECTIONS = [
  [0, 'Video & graphics', [
    { key: 'quality', label: 'Graphics', icon: 'battery', choice: [['saver', 'Battery saver'], ['balanced', 'Balanced'], ['high', 'High']] },
    { key: 'resScale', label: 'Resolution scale', range: [0.5, 1, 0.05], fmt: pct },
    { key: 'shake', label: 'Camera shake', toggle: true },
  ]],
  [0, 'Controls & audio', [
    { key: 'steering', label: 'Steering', icon: 'wheel', choice: [['buttons', 'Buttons'], ['slider', 'Slider'], ['tilt', 'Tilt']] },
    { key: 'autoThrottle', label: 'Auto throttle', toggle: true },
    { key: 'brakeAssist', label: 'Braking assist', choice: [[0, 'Off'], [1, 'Medium'], [2, 'High']] },
    { key: 'haptics', label: 'Vibration', icon: 'vibrate', toggle: true },
    { key: 'engine', label: 'Engine volume', icon: 'speaker', range: [0, 1, 0.05], fmt: pct },
  ]],
  [1, 'Display', [
    { key: 'fps', label: 'Frame rate cap', icon: 'gauge', choice: [[30, '30 FPS'], [60, '60 FPS']] },
    { key: 'fov', label: 'Field of view', icon: 'camera', range: [50, 78, 1], fmt: (v) => `${v}°` },
    { key: 'minimap', label: 'Minimap', icon: 'map', toggle: true },
  ]],
  [1, 'Driving & sound', [
    { key: 'sensitivity', label: 'Steering sensitivity', icon: 'sliders', range: [0.5, 1.5, 0.05], fmt: pct },
    { key: 'steerAssist', label: 'Steering assist', choice: [[0, 'Off'], [1, 'Medium'], [2, 'High']] },
    { key: 'manual', label: 'Manual gears', toggle: true },
    { key: 'master', label: 'Master volume', icon: 'speaker', range: [0, 1, 0.05], fmt: pct },
    { key: 'sfx', label: 'Effects volume', range: [0, 1, 0.05], fmt: pct },
  ]],
];

function rowFor(row, settings, onChange) {
  const el = document.createElement('div');
  el.className = 'opt';
  const label = document.createElement('span');
  label.className = 'opt-label';
  label.innerHTML = (row.icon ? icon(row.icon) : '') + row.label;
  const ctl = document.createElement('div');
  ctl.className = 'opt-ctl';
  el.append(label, ctl);
  let v = settings[row.key];

  if (row.toggle) {
    const b = document.createElement('button');
    b.className = 'switch';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', row.label);
    const paint = () => {
      b.classList.toggle('on', !!v);
      b.setAttribute('aria-checked', String(!!v));
      b.innerHTML = `<span class="sw-state">${v ? 'ON' : 'OFF'}</span><span class="track"><i class="thumb"></i></span>`;
    };
    b.onclick = () => { v = !v; onChange(row.key, v); paint(); };
    paint();
    ctl.appendChild(b);
  } else if (row.choice) {
    const dd = document.createElement('div');
    dd.className = 'dd';
    const btn = document.createElement('button');
    btn.className = 'dd-btn';
    btn.setAttribute('aria-label', row.label);
    btn.setAttribute('aria-haspopup', 'listbox');
    const list = document.createElement('ul');
    list.className = 'dd-list';
    list.setAttribute('role', 'listbox');
    const paint = () => {
      const current = row.choice.find(([x]) => x === v) ?? row.choice[0];
      btn.innerHTML = `<span>${current[1]}</span>${icon('chev')}`;
      list.querySelectorAll('li').forEach((li, i) => li.classList.toggle('sel', row.choice[i][0] === v));
    };
    for (const [val, text] of row.choice) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.innerHTML = `<span>${text}</span><i class="radio"></i>`;
      li.onclick = () => { v = val; onChange(row.key, val); paint(); closeAll(); };
      list.appendChild(li);
    }
    btn.onclick = () => {
      const open = dd.classList.contains('open');
      closeAll();
      if (open) return;
      dd.classList.add('open');
      // The list is position:fixed so the scrolling settings body cannot clip it.
      const r = btn.getBoundingClientRect();
      const h = list.offsetHeight;
      list.style.width = `${r.width}px`;
      list.style.left = `${r.left}px`;
      list.style.top = r.bottom + 6 + h > innerHeight ? `${r.top - h - 6}px` : `${r.bottom + 6}px`;
    };
    paint();
    dd.append(btn, list);
    ctl.appendChild(dd);
  } else {
    const [min, max, step] = row.range;
    const wrap = document.createElement('div');
    wrap.className = 'range';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = min; input.max = max; input.step = step;
    input.setAttribute('aria-label', row.label);
    const out = document.createElement('output');
    const paint = () => {
      input.value = v;
      input.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
      out.textContent = row.fmt(v);
    };
    input.oninput = () => { v = +input.value; onChange(row.key, v); paint(); };
    paint();
    wrap.append(input, out);
    ctl.appendChild(wrap);
  }
  return el;
}

let outsideClick = false;
export function buildSettings(settings, onChange) {
  const host = $('opts');
  host.innerHTML = '';
  host.onscroll = closeAll;
  for (const col of [0, 1]) {
    const el = document.createElement('div');
    el.className = 'opt-col';
    for (const [c, title, rows] of SECTIONS) {
      if (c !== col) continue;
      const h = document.createElement('h3');
      h.textContent = title;
      el.appendChild(h);
      for (const row of rows) el.appendChild(rowFor(row, settings, onChange));
    }
    host.appendChild(el);
  }
  if (!outsideClick) {
    outsideClick = true;
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest?.('.dd')) closeAll(); });
  }
}
