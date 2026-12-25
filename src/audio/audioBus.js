import { createEngine } from './engineSynth.js';
import { createSurface } from './surfaceSynth.js';

/** Fully synthesised sound: no samples, compressor and capped master, smoothed changes only (no crackle). */
export function createAudio() {
  let ctx = null, master, sfxGain, engine, surface;
  let levels = { master: 0.8, engine: 0.8, sfx: 0.8 };

  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; };
  const apply = () => {
    if (!ctx) return;
    master.gain.setTargetAtTime(levels.master * 0.8, ctx.currentTime, 0.05);
    sfxGain.gain.setTargetAtTime(levels.sfx, ctx.currentTime, 0.05);
  };
  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC({ latencyHint: 'playback' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 6;
    comp.connect(ctx.destination);
    master = gain(0, comp);
    sfxGain = gain(0, master);
    engine = createEngine(ctx, master);
    surface = createSurface(ctx, sfxGain);
    apply();
  }

  function tone(freq, dur, vol = 0.3, type = 'sine', delay = 0) {
    if (!ctx) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(sfxGain);
    o.start(t); o.stop(t + dur + 0.05);
  }
  let lastThud = 0, lastShift = -1;
  return {
    init,
    setLevels(s) { levels = { master: s.master, engine: s.engine, sfx: s.sfx }; apply(); },
    resume() { ctx?.resume(); },
    suspend() { ctx?.suspend(); },
    drive(car, active) {
      if (!ctx) return;
      const on = active ? 1 : 0;
      engine(car, on * levels.engine);
      surface(car, on);
    },
    silence() { this.drive({ rpm: 0.2, throttle: 0, squeal: 0, v: 0 }, false); },
    thud(force) {
      if (!ctx || ctx.currentTime - lastThud < 0.18) return;
      lastThud = ctx.currentTime;
      tone(70, 0.22, Math.min(0.7, force / 25), 'triangle');
      tone(131, 0.12, Math.min(0.3, force / 60), 'square');
    },
    beep(go) { tone(go ? 880 : 440, go ? 0.7 : 0.22, 0.35, 'square'); },
    chime(best) { [660, 880, ...(best ? [1175, 1320] : [])].forEach((f, i) => tone(f, 0.25, 0.28, 'sine', i * 0.09)); },
    click() { tone(520, 0.07, 0.15, 'triangle'); },
    shift() {
      // gear changes are frequent while driving: keep the blip soft and at most one per 0.3 s
      if (!ctx || ctx.currentTime - lastShift < 0.3) return;
      lastShift = ctx.currentTime;
      tone(220, 0.05, 0.035, 'triangle');
    },
  };
}
