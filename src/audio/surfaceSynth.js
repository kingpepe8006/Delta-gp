/** Tyre squeal, wind, barrier scrape and the kerb rumble (sine with a sine LFO). */
export function createSurface(ctx, out) {
  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; };
  const kerbGain = gain(0, out);
  const kerbOsc = ctx.createOscillator(), lfo = ctx.createOscillator(), trem = gain(0.5, kerbGain), depth = ctx.createGain();
  kerbOsc.type = 'sine'; kerbOsc.frequency.value = 68; lfo.type = 'sine'; lfo.frequency.value = 24; depth.gain.value = 0.5;
  lfo.connect(depth); depth.connect(trem.gain); kerbOsc.connect(trem); kerbOsc.start(); lfo.start();

  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const loop = (type, freq, q) => {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = gain(0, out);
    src.buffer = noise; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q;
    src.connect(f); f.connect(g); src.start();
    return g;
  };
  const squeal = loop('bandpass', 1500, 7), wind = loop('lowpass', 500, 0.7);
  return (car, on) => {
    const t = ctx.currentTime;
    squeal.gain.setTargetAtTime(on * Math.min(1, car.squeal) * 0.22, t, 0.06);
    wind.gain.setTargetAtTime(on * Math.min(1, Math.abs(car.v) / 89) ** 2 * 0.3 + (car.scrape ? on * 0.35 : 0), t, 0.08);
    kerbGain.gain.setTargetAtTime(on && car.onKerb && Math.abs(car.v) > 8 ? 0.5 : 0, t, 0.03);
  };
}
