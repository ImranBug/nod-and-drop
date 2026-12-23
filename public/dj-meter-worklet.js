// The live meter's ears (see createMeter in dj-sound.js). Input 0 is the master, inputs 1 and 2 the decks after their faders.
// Per ~1 ms bin it sums each deck's click band power (1.5-5 kHz: two one-pole low-passes at 5 kHz minus two at 1.5 kHz, the same
// filter analyse() and test/dj-check.mjs use) and the master's power, and posts them every 50 bins with the frame of the first bin.
class Meter extends AudioWorkletProcessor {
  constructor() {
    super(); const f = hz => Math.exp(-2 * Math.PI * hz / sampleRate);
    this.a = f(5000); this.b = f(1500); this.per = Math.round(sampleRate / 1000); this.z = [new Float64Array(4), new Float64Array(4)];
    this.acc = [0, 0, 0]; this.cnt = 0; this.n = 0; this.f0 = 0; this.v = [0, 1, 2].map(() => new Float32Array(50));
  }
  process(inputs) {
    // Split the quantum at bin edges; each input runs its own tight loop over the piece (locals, not arrays: ~2x faster here).
    for (let i = 0; i < 128;) {
      if (this.cnt === 0 && this.n === 0) this.f0 = currentFrame + i;
      const e = Math.min(128, i + this.per - this.cnt), m = inputs[0];
      if (m.length) { const L = m[0], R = m[1] || L; let s = 0; for (let j = i; j < e; j++) s += L[j] * L[j] + R[j] * R[j]; this.acc[0] += s; }
      for (let c = 0; c < 2; c++) {
        const ch = inputs[1 + c]; if (!ch.length) continue;
        const L = ch[0], R = ch[1] || L, z = this.z[c], a = this.a, b = this.b; let p1 = z[0], p2 = z[1], q1 = z[2], q2 = z[3], s = 0;
        for (let j = i; j < e; j++) { const x = (L[j] + R[j]) / 2; p1 = x + a * (p1 - x); p2 = p1 + a * (p2 - p1); q1 = p2 + b * (q1 - p2); q2 = q1 + b * (q2 - q1); const y = p2 - q2; s += y * y; }
        z[0] = p1; z[1] = p2; z[2] = q1; z[3] = q2; this.acc[1 + c] += s;
      }
      this.cnt += e - i; i = e;
      if (this.cnt === this.per) {
        for (let c = 0; c < 3; c++) { this.v[c][this.n] = this.acc[c]; this.acc[c] = 0; }
        this.cnt = 0;
        if (++this.n === 50) { this.port.postMessage({ f0: this.f0, v: this.v }); this.v = [0, 1, 2].map(() => new Float32Array(50)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('dj-meter', Meter);
