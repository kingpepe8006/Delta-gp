const $ = (id) => document.getElementById(id);
const OPTIONS = [
  ['quality', 'Graphics', [['saver', 'Battery saver'], ['balanced', 'Balanced'], ['high', 'High']]],
  ['fps', 'Frame rate cap', [[30, '30 FPS'], [60, '60 FPS']]],
  ['resScale', 'Resolution scale', [0.5, 1, 0.05]],
  ['fov', 'Field of view', [50, 78, 1]],
  ['shake', 'Camera shake'], ['minimap', 'Minimap'],
  ['steering', 'Steering', [['buttons', 'Buttons'], ['slider', 'Slider'], ['tilt', 'Tilt']]],
  ['sensitivity', 'Steering sensitivity', [0.5, 1.5, 0.05]],
  ['autoThrottle', 'Auto throttle'],
  ['steerAssist', 'Steering assist', [[0, 'Off'], [1, 'Medium'], [2, 'High']]],
  ['brakeAssist', 'Braking assist', [[0, 'Off'], [1, 'Medium'], [2, 'High']]],
  ['manual', 'Manual gears'], ['haptics', 'Vibration'],
  ['master', 'Master volume', [0, 1, 0.05]], ['engine', 'Engine volume', [0, 1, 0.05]], ['sfx', 'Effects volume', [0, 1, 0.05]],
];

export function buildSettings(settings, onChange) {
  const host = $('opts');
  host.innerHTML = '';
  for (const [key, label, spec] of OPTIONS) {
    const row = document.createElement('div');
    row.className = 'opt';
    row.innerHTML = `<span>${label}</span>`;
    let el;
    if (!spec) {
      el = document.createElement('select');
      el.innerHTML = '<option value="1">On</option><option value="0">Off</option>';
      el.value = settings[key] ? '1' : '0';
      el.onchange = () => onChange(key, el.value === '1');
    } else if (Array.isArray(spec[0])) {
      el = document.createElement('select');
      el.innerHTML = spec.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
      el.value = String(settings[key]);
      el.onchange = () => onChange(key, typeof spec[0][0] === 'number' ? +el.value : el.value);
    } else {
      el = document.createElement('input');
      el.type = 'range';
      [el.min, el.max, el.step] = spec;
      el.value = settings[key];
      el.oninput = () => onChange(key, +el.value);
    }
    el.setAttribute('aria-label', label);
    row.appendChild(el);
    host.appendChild(row);
  }
}
