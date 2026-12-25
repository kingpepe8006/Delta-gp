// Dry tyre compounds. Softer rubber grips more and warms sooner but wears faster, so grip rises,
// peaks, then falls away. The grip ratios follow Crestline GP; wear is scaled to a 3-lap race.
export const COMPOUNDS = {
  soft: { label: 'S', grip: 1.04, warm: 14, wear: 0.00018 },
  medium: { label: 'M', grip: 1, warm: 24, wear: 0.00008 },
  hard: { label: 'H', grip: 0.965, warm: 34, wear: 0.00004 },
};
const COLD = 0.95;      // share of peak grip straight out of the garage
const MAX_WEAR = 0.14;  // the most grip a worn tyre can lose

export class Tyre {
  constructor(compound) {
    this.compound = COMPOUNDS[compound] ? compound : 'medium';
    this.heat = 0;
    this.wear = 0;
  }

  get grip() {
    return COMPOUNDS[this.compound].grip * (COLD + (1 - COLD) * this.heat) * (1 - this.wear);
  }

  /** speed in m/s; load is the share of cornering grip in use (0 to 1). */
  update(dt, speed, load) {
    const c = COMPOUNDS[this.compound], rolling = Math.min(1, Math.abs(speed) / 50);
    this.heat = Math.min(1, this.heat + (dt * rolling) / c.warm);
    this.wear = Math.min(MAX_WEAR, this.wear + dt * rolling * c.wear * (0.6 + load * load));
  }
}
