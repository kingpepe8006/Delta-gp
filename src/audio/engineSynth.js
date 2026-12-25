/** Three detuned oscillators through a low-pass, driven by RPM. Parameters are only ever ramped. */
export function createEngine(ctx, out) {
  const output = ctx.createGain();
  output.gain.value = 0;
  output.connect(out);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 900; filter.Q.value = 1.2; // a high resonance peaked the harmonics and clipped the output
  filter.connect(output);
  const voices = [['sawtooth', 1, 0.34], ['square', 0.5, 0.2], ['sawtooth', 1.503, 0.14]].map(([type, mul, vol]) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = 80 * mul; g.gain.value = vol;
    o.connect(g); g.connect(filter); o.start();
    return { o, mul };
  });
  return (car, level) => {
    const t = ctx.currentTime, f = 55 + car.rpm * 330;
    for (const { o, mul } of voices) o.frequency.setTargetAtTime(f * mul, t, 0.035);
    filter.frequency.setTargetAtTime(500 + car.rpm * 2600 + car.throttle * 900, t, 0.05);
    output.gain.setTargetAtTime(level * (0.16 + car.throttle * 0.2 + (car.boosting ? 0.06 : 0)), t, 0.06);
  };
}
