// Lookahead true-peak limiter for the DJ master: a safety net after the loudness trims, not a loudness maximiser.
// Detector: the peak of every channel, 4x oversampled with a windowed sinc (16 taps a phase), gives the gain needed to
// stay under the ceiling. That gain is held for the lookahead window, released exponentially, then smoothed by two
// moving averages (an S-shaped 5 ms fade), so it has fully arrived when the peak leaves the delay line: no overshoot,
// and the gain never steps, so kicks don't click or crackle.
const CEIL = 10 ** (-1 / 20), TAPS = 16, HALF = TAPS / 2, LOOK = 0.005, RELEASE = 0.08;
const PHASES = [0.25, 0.5, 0.75].map(f => Float64Array.from({ length: TAPS }, (_, j) => {
  const u = f - (j - HALF + 1);                                           // tap j holds sample m + (j - HALF + 1); we want m + f
  return (Math.sin(Math.PI * u) / (Math.PI * u)) * (0.5 + 0.5 * Math.cos(Math.PI * u / HALF));
}));

class DjLimiter extends AudioWorkletProcessor {
  constructor() {
    super();
    const B = this.B = Math.round(sampleRate * LOOK / 2); this.H = 2 * B - 1; this.D = HALF + 2 * B - 2;   // smoothing spans 2B-1 samples
    this.hist = [new Float64Array(2 * TAPS), new Float64Array(2 * TAPS)]; this.hw = 0;
    this.line = [new Float32Array(this.D), new Float32Array(this.D)]; this.lw = 0;
    this.want = new Float64Array(this.H).fill(1); this.wi = 0; this.below = -1e9; this.n = 0; this.r = 1;
    this.box = [new Float64Array(B).fill(1), new Float64Array(B).fill(1)]; this.bi = 0;
    this.rel = 1 - Math.exp(-1 / (RELEASE * sampleRate));
  }
  process(inputs, outputs) {
    const output = outputs[0], len = output[0].length, a = inputs[0][0], b = inputs[0][1] || a, B = this.B, H = this.H, b1 = this.box[0], b2 = this.box[1];
    let s1 = 0, s2 = 0; for (let k = 0; k < B; k++) { s1 += b1[k]; s2 += b2[k]; }   // re-summed every block so rounding never drifts
    for (let s = 0; s < len; s++, this.n++) {
      let peak = 0;
      for (let c = 0; c < 2; c++) {
        const v = (c ? b : a)?.[s] || 0, h = this.hist[c], o = this.hw + 1;
        h[this.hw] = h[this.hw + TAPS] = v;                                 // doubled ring: h[o .. o+TAPS-1] is oldest..newest
        let p = Math.abs(h[o + HALF - 1]);
        for (const ph of PHASES) { let y = 0; for (let j = 0; j < TAPS; j++) y += h[o + j] * ph[j]; if (y > p) p = y; else if (-y > p) p = -y; }
        if (p > peak) peak = p;
      }
      this.hw = (this.hw + 1) % TAPS;
      const w = peak > CEIL ? CEIL / peak : 1; this.want[this.wi] = w; this.wi = (this.wi + 1) % H;
      if (w < 1) this.below = this.n;
      let hold = 1; if (this.n - this.below < H) for (let k = 0; k < H; k++) if (this.want[k] < hold) hold = this.want[k];
      this.r = hold < this.r ? hold : this.r + (hold - this.r) * this.rel;
      const i = this.bi; s1 += this.r - b1[i]; b1[i] = this.r; const m1 = s1 / B; s2 += m1 - b2[i]; b2[i] = m1; this.bi = (i + 1) % B;
      const g = s2 / B, lw = this.lw;
      for (let c = 0; c < 2; c++) { const line = this.line[c], v = (c ? b : a)?.[s] || 0; output[c][s] = line[lw] * g; line[lw] = v; }
      this.lw = (lw + 1) % this.D;
    }
    return true;
  }
}
registerProcessor('dj-limiter', DjLimiter);
