// A deck player with a high-quality variable-rate resampler. Chrome's AudioBufferSourceNode interpolates linearly: at any
// playbackRate but 1 it leaves images at -14 dB and loses 3 dB at 15 kHz (hats turn gritty and dull). This one is a 32-tap
// Kaiser-windowed sinc (256 phases, interpolated): images under -80 dB, flat to 18 kHz, ~0.6% of a core. Contract: createPlayer.
const TAPS = 32, HALF = 16, P = 256, BETA = 7.5;
const i0 = x => { let s = 1, t = 1; for (let k = 1; k < 32; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
const KERNEL = new Float32Array((P + 1) * TAPS);                         // row p = taps for a read position p/P past a sample
for (let p = 0; p <= P; p++) {
  let sum = 0;
  for (let j = 0; j < TAPS; j++) {
    const u = j - (HALF - 1) - p / P, r = u / HALF, w = Math.abs(r) < 1 ? i0(BETA * Math.sqrt(1 - r * r)) / i0(BETA) : 0;
    sum += KERNEL[p * TAPS + j] = (u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * w;
  }
  for (let j = 0; j < TAPS; j++) KERNEL[p * TAPS + j] /= sum;            // every phase passes DC at exactly 1
}

// Start, offset and stop arrive as k-rate params (each split in a float32 part and its remainder, for sample accuracy deep
// into a set): port messages don't reach a processor while an OfflineAudioContext renders, params do.
const TIMES = ['start', 'offset', 'stop'];
class DjPlayer extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'playbackRate', defaultValue: 1, minValue: 0.25, maxValue: 4 },
      ...TIMES.flatMap(name => [{ name, defaultValue: -1, automationRate: 'k-rate' }, { name: name + 'Fine', defaultValue: 0, automationRate: 'k-rate' }])];
  }
  constructor({ processorOptions: o }) {
    super();
    this.data = o.data; this.k = o.rate / sampleRate;                      // source samples per output sample at rate 1
    this.at = Infinity; this.pos = 0; this.fade = 1; this.on = false; this.c = new Float32Array(TAPS);
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length, rate = params.playbackRate, x = this.data, now = currentFrame;
    const t = name => params[name][0] < 0 ? -1 : params[name][0] + params[name + 'Fine'][0], stop = t('stop'), end = stop < 0 ? Infinity : Math.round(stop * sampleRate);
    if (now >= end) { this.finish(); return false; }
    if (!this.on) {
      const start = t('start'), offset = t('offset');
      if (start < 0 || offset < 0) return true;
      if (this.at === Infinity) { const f = start * sampleRate; this.at = Math.ceil(f); this.pos = offset * this.k * sampleRate + (this.at - f) * this.k; }
      if (now + n <= this.at) return true;
      if (this.at < now) { this.pos += (now - this.at) * rate[0] * this.k; this.at = now; this.fade = 0; }   // started late: stay on the beat grid, fade in
      this.on = true;
    }
    const L = x[0].length, c = this.c, k = this.k, ar = rate.length > 1, srcs = out.map((_, ch) => x[Math.min(ch, x.length - 1)]);
    let pos = this.pos, fade = this.fade;                                  // locals: the hot loop runs ~4x faster in Chrome's worklet
    for (let s = Math.max(0, this.at - now); s < n; s++) {
      if (now + s >= end || pos >= L + HALF) { this.finish(); return false; }
      const i = Math.floor(pos), ph = (pos - i) * P, p0 = ph | 0, t = ph - p0, row = p0 * TAPS, b = i - HALF + 1;
      for (let j = 0; j < TAPS; j++) { const k0 = KERNEL[row + j]; c[j] = k0 + t * (KERNEL[row + TAPS + j] - k0); }
      for (let ch = 0; ch < srcs.length; ch++) {
        const src = srcs[ch]; let y = 0;
        if (b >= 0 && b + TAPS <= L) for (let j = 0; j < TAPS; j++) y += c[j] * src[b + j];
        else for (let j = 0; j < TAPS; j++) { const q = b + j; if (q >= 0 && q < L) y += c[j] * src[q]; }
        out[ch][s] = y * fade;
      }
      if (fade < 1) fade = Math.min(1, fade + 1 / 96);
      pos += (ar ? rate[s] : rate[0]) * k;
    }
    this.pos = pos; this.fade = fade;
    return true;
  }
  finish() { this.data = null; this.port.postMessage('ended'); }
}
registerProcessor('dj-player', DjPlayer);
