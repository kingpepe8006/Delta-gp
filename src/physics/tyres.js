// Tyre compounds with temperature, wear, dirt and wetness. Softer rubber grips more and warms sooner
// but wears faster and falls off a cliff. Wear rates are set for a three-lap race (about 6 to 7 minutes).
export const COMPOUNDS = {
  soft: { label: 'S', color: '#ff3b3b', grip: 1.045, warm: 9, wear: 0.0027, cliff: 0.65, maxLoss: 0.15, optLo: 0.82, optHi: 1.06 },
  medium: { label: 'M', color: '#ffd12e', grip: 1, warm: 14, wear: 0.00155, cliff: 0.72, maxLoss: 0.11, optLo: 0.82, optHi: 1.06 },
  hard: { label: 'H', color: '#f2f2f2', grip: 0.968, warm: 20, wear: 0.00087, cliff: 0.8, maxLoss: 0.08, optLo: 0.82, optHi: 1.06 },
  inter: { label: 'I', color: '#39c46e', grip: 0.94, warm: 12, wear: 0.0017, cliff: 0.7, maxLoss: 0.12, optLo: 0.8, optHi: 1.02 },
  wet: { label: 'W', color: '#2e8bff', grip: 0.9, warm: 11, wear: 0.0017, cliff: 0.7, maxLoss: 0.12, optLo: 0.78, optHi: 1.0 },
};
const COLD = 0.94;        // share of peak grip straight out of the garage
const BASE_HEAT = 0.78;   // where airflow on a straight settles the temperature
const clamp01 = (x) => (x > 0 ? Math.min(1, x) : 0);

export class Tyre {
  constructor(compound, startHeat = 0) {
    this._status = { life: 1, heat: 0, dirt: 0, tempState: 'cold', isCliff: false };
    this.reset(COMPOUNDS[compound] ? compound : 'medium', startHeat);
  }

  reset(compound = this.compound, startHeat = 0) {
    this.compound = COMPOUNDS[compound] ? compound : 'medium';
    this.heat = clamp01(startHeat);
    this.wear = 0; this.dirt = 0; this.wetness = 0;
    return this;
  }

  get life() { return 1 - this.wear; }

  /** Grip share left after wear: gentle up to the cliff, then dropping quickly. */
  #worn(weight) {
    const c = COMPOUNDS[this.compound], past = clamp01((this.wear - c.cliff) / (1 - c.cliff));
    return 1 - c.maxLoss * weight * (0.5 * this.wear + 0.5 * past * past);
  }

  #thermal() {
    const c = COMPOUNDS[this.compound];
    if (this.heat < c.optLo) { const k = this.heat / c.optLo; return COLD + (1 - COLD) * k * k * (3 - 2 * k); }
    return 1 - Math.min(0.06, Math.max(0, this.heat - c.optHi) * 0.2);
  }

  #weather() {
    const w = this.wetness;
    if (this.compound === 'inter') return 1 - 0.04 * clamp01((0.35 - w) / 0.35) - 0.18 * clamp01((w - 0.75) / 0.25);
    if (this.compound === 'wet') return 1 - 0.2 * clamp01((0.7 - w) / 0.7);
    return 1 - 0.32 * w;
  }

  get latGrip() {
    const cold = this.heat < COMPOUNDS[this.compound].optLo ? this.#thermal() ** 1.2 : this.#thermal();
    return COMPOUNDS[this.compound].grip * cold * this.#weather() * this.#worn(0.9) * (1 - 0.1 * this.dirt);
  }

  get longGrip() {
    return COMPOUNDS[this.compound].grip * this.#thermal() * this.#weather() * this.#worn(1.1) * (1 - 0.07 * this.dirt);
  }

  get grip() { return (this.latGrip + this.longGrip) / 2; }

  get status() {
    const c = COMPOUNDS[this.compound], s = this._status;
    s.life = this.life; s.heat = this.heat; s.dirt = this.dirt;
    s.tempState = this.heat < c.optLo ? 'cold' : this.heat <= c.optHi ? 'optimal' : this.heat <= c.optHi + 0.15 ? 'hot' : 'overheat';
    s.isCliff = this.wear >= c.cliff;
    return s;
  }

  /** speed in m/s; load is the share of cornering grip in use (0 to 1). opts: abuse, onKerb, offTrack, wetness. */
  update(dt, speed, load, opts) {
    dt = Math.max(0, Number.isFinite(dt) ? dt : 0);
    load = clamp01(load);
    const c = COMPOUNDS[this.compound], v = Math.abs(speed) || 0, rolling = Math.min(1, v / 50);
    const abuse = clamp01(opts?.abuse);
    this.wetness = clamp01(opts?.wetness);
    const dry = this.compound === 'inter' || this.compound === 'wet' ? clamp01((0.35 - this.wetness) / 0.35) : 0;

    const target = load < 0.25 ? BASE_HEAT : 0.86 + 0.26 * load + 0.2 * dry;
    this.heat += (target - this.heat) * Math.min(1, (dt * rolling) / c.warm);
    this.heat = Math.min(1.35, this.heat + dt * abuse * 0.08);

    const stress = (opts?.onKerb ? 1.35 : 1) * (1 + Math.max(0, this.heat - c.optHi) * 2.5) * (1 + 1.5 * dry);
    this.wear = Math.min(1, this.wear + dt * c.wear * stress * (rolling * (0.6 + load * load) + abuse * 0.35));

    if (opts?.offTrack && v > 3) this.dirt = Math.min(1, this.dirt + dt * 1.5);
    else this.dirt = Math.max(0, this.dirt - (dt * Math.min(1, v / 40)) / 2.5);
  }
}
