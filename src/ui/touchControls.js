import { clamp } from '../tracks/track.js';

/** Touch, tilt, keyboard and gamepad merged into one control state. */
export function createInput(settings, hooks) {
  const keys = new Set(), touches = new Map();
  let slider = 0, tilt = 0, tiltZero = null, tiltRaw = 0, padPrev = [];
  const pulse = { shiftUp: false, shiftDown: false };
  const state = { steer: 0, throttle: 0, brake: 0, boost: false, drs: false, shiftUp: false, shiftDown: false, lookBack: false };
  const buzz = (ms) => settings.haptics && navigator.vibrate?.(ms);

  const hit = (x, y) => document.elementFromPoint(x, y)?.closest('[data-ctl]');
  const press = (id, x, y) => {
    const el = hit(x, y), prev = touches.get(id);
    const ctl = prev?.ctl === 'slider' ? 'slider' : el?.dataset.ctl;
    if (ctl === 'slider') {
      const box = document.querySelector('[data-ctl=slider]').getBoundingClientRect();
      slider = clamp(((x - box.left) / box.width) * 2 - 1, -1, 1);
      document.getElementById('knob').style.left = `${(slider + 1) * 50}%`;
    }
    if (ctl && prev?.ctl !== ctl) {
      buzz(8);
      if (ctl === 'up') pulse.shiftUp = true;
      if (ctl === 'down') pulse.shiftDown = true;
      if (['camera', 'pause', 'reset'].includes(ctl)) hooks[ctl]();
    }
    touches.set(id, { ctl });
    paint();
  };
  const release = (id) => {
    if (touches.get(id)?.ctl === 'slider') { slider = 0; document.getElementById('knob').style.left = '50%'; }
    touches.delete(id);
    paint();
  };
  const held = (name) => { for (const t of touches.values()) if (t.ctl === name) return true; return false; };
  const paint = () => document.querySelectorAll('#controls [data-ctl]').forEach((el) => el.classList.toggle('on', held(el.dataset.ctl)));

  const layer = document.getElementById('controls');
  layer.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-ctl]');
    if (!el) return;
    e.preventDefault();
    press(e.pointerId, e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', (e) => touches.has(e.pointerId) && press(e.pointerId, e.clientX, e.clientY));
  window.addEventListener('pointerup', (e) => release(e.pointerId));
  window.addEventListener('pointercancel', (e) => release(e.pointerId));

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'KeyC') hooks.camera();
    if (e.code === 'KeyR') hooks.reset();
    if (e.code === 'Escape' || e.code === 'KeyP') hooks.pause();
    if (e.code === 'KeyE') pulse.shiftUp = true;
    if (e.code === 'KeyQ') pulse.shiftDown = true;
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); touches.clear(); paint(); });

  window.addEventListener('deviceorientation', (e) => {
    if (e.beta === null || e.gamma === null) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 90;
    tiltRaw = angle === 90 ? e.beta : angle === 270 || angle === -90 ? -e.beta : e.gamma;
    if (tiltZero === null) tiltZero = tiltRaw;
    tilt = clamp((tiltRaw - tiltZero) / 24, -1, 1);
  });

  const any = (...codes) => codes.some((c) => keys.has(c));
  return {
    state,
    calibrate() { tiltZero = null; tilt = 0; },
    clear() { keys.clear(); touches.clear(); slider = 0; paint(); },
    buzz,
    read() {
      let steer = (held('right') || any('ArrowRight', 'KeyD') ? 1 : 0) - (held('left') || any('ArrowLeft', 'KeyA') ? 1 : 0);
      if (settings.steering === 'slider' && slider) steer = slider;
      if (settings.steering === 'tilt' && !steer) steer = tilt;
      let throttle = held('gas') || any('ArrowUp', 'KeyW') ? 1 : 0;
      let brake = held('brake') || any('ArrowDown', 'KeyS') ? 1 : 0;
      let boost = held('boost') || any('ShiftLeft', 'ShiftRight');
      let drs = held('drs') || any('Space');
      let look = held('look') || any('KeyB');
      const pad = [...(navigator.getGamepads?.() || [])].find((p) => p?.connected);
      if (pad) {
        const down = (i) => !!pad.buttons[i]?.pressed;
        if (Math.abs(pad.axes[0]) > 0.08) steer = pad.axes[0];
        throttle = Math.max(throttle, pad.buttons[7]?.value || 0);
        brake = Math.max(brake, pad.buttons[6]?.value || 0);
        boost ||= down(0); drs ||= down(2); look ||= down(3);
        if (down(5) && !padPrev[5]) pulse.shiftUp = true;
        if (down(4) && !padPrev[4]) pulse.shiftDown = true;
        if (down(9) && !padPrev[9]) hooks.pause();
        if (down(8) && !padPrev[8]) hooks.camera();
        padPrev = pad.buttons.map((b) => b.pressed);
      }
      if (settings.autoThrottle && !brake) throttle = 1;
      state.steer = clamp(steer * settings.sensitivity, -1, 1);
      state.throttle = throttle; state.brake = brake; state.boost = boost; state.drs = drs; state.lookBack = look;
      state.shiftUp = pulse.shiftUp; state.shiftDown = pulse.shiftDown;
      pulse.shiftUp = pulse.shiftDown = false;
      return state;
    },
  };
}
