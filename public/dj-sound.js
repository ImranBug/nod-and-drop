// The DJ mixer's sound: one channel strip per deck (trim, isolator EQ, filter, fader, echo) and the master bus.
// The deck engine only uses the interface below (createMaster is async: await it). Every change is scheduled at `at`
// (AudioContext seconds) and eases in over `ramp` seconds. Measured by test/sound-check.mjs.
// Sources:
//  - BiquadFilterNode Q is in dB for lowpass/highpass (Butterworth = -3.01), linear for allpass:
//    https://developer.mozilla.org/en-US/docs/Web/API/BiquadFilterNode/Q
//  - Isolator: Linkwitz-Riley bands stay in phase and sum flat: https://sound-au.com/project153.htm . We use LR8
//    (48 dB/oct = 4th-order Butterworth twice) for a real kill; LP8 + HP8 = a 4th-order allpass, which the low band also
//    gets at the upper crossover so it lines up with mid + high. (LR4 leaks -36 dB mid-band on a mid kill.)
//  - BS.1770 K-weighting for any sample rate and the -70 LUFS gate: https://github.com/jiixyj/libebur128/blob/master/ebur128/ebur128.c
//  - DJM echo: 1/2, 3/4, 1/1 beat; echo out = stop feeding it and let the tail ring:
//    https://www.manualsdir.com/manuals/485530/pioneer-djm-400.html?page=10 , https://forum.djtechtools.com/t/emulating-djm-echo-using-traktors-fx/37172
//  - Lookahead limiting by peak hold + smoothing (see dj-limiter-worklet.js): https://github.com/dariosanfilippo/LimiterClass
//  - Spectral balance of commercial recordings: https://joshreiss.github.io/documents/2013/Pestana%20Ma%20Reiss%20-%20AES135.pdf

const X1 = 220, X2 = 2500, BW = -3.0103, HP0 = 2;                       // isolator crossovers (Hz); Butterworth Q in dB; filter HP at rest
const BW4 = [0.5411961, 1.3065630];                                     // linear Q of the two sections of a 4th-order Butterworth
// Loudness of a track's grooving half at the channel, LUFS. At -14 the mastered records but one play alone without reaching the master
// limiter and the Lyria ones touch it on the odd kick (at -12 every record of the crate worked it). CAP: no trim lifts a record's true
// peak past +2 dBTP, so a very dynamic one plays a little quieter instead of leaning on the limiter.
const TARGET = -14, CAP = 10 ** (2 / 20);
// "Air" for the Lyria records only (see ready): a +2 dB shelf at 12 kHz (+0.2 dB at 8 kHz, +1 at 12k, +1.8 at 16k). They fall ~9 dB from
// 10 to 16 kHz, while 0.1-10 kHz already sits on the commercial average (Pestana et al., AES 2013: ~5 dB/oct, steeper on top); the
// mastered records are 3-7 dB brighter up there and pass as they are.
export const AIR_DB = 2;
const ease = (p, v, at, ramp) => p.setTargetAtTime(v, at, Math.max(0.003, ramp / 3));
const dbGain = db => db <= -26 ? 0 : 10 ** (Math.min(6, db) / 20);    // -26 and below is a full kill

const worklets = new WeakSet();                                         // contexts that have the player and limiter worklets
const meters = new WeakMap();                                           // master input -> its meter, so each channel strip taps into it

// createMaster(ctx, {beatAt}): beatAt(t) = the master clock's beat at AudioContext time t; the meter needs it (it can also be set
// later as meter.beatAt). Returns {input, analyser, meter}.
export async function createMaster(ctx, { beatAt } = {}) {
  const input = ctx.createGain(), analyser = ctx.createAnalyser(); let limiter;
  analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.7;
  try {
    await Promise.all(['dj-limiter-worklet.js', 'dj-player-worklet.js'].map(f => ctx.audioWorklet.addModule(new URL(f, import.meta.url).href)));
    await ctx.audioWorklet.addModule(new URL('dj-meter-worklet.js', import.meta.url).href).catch(e => console.warn('dj-meter worklet unavailable:', e.message));   // optional
    limiter = new AudioWorkletNode(ctx, 'dj-limiter', { outputChannelCount: [2] }); worklets.add(ctx);
  } catch (e) {                                                          // no worklet (insecure origin): the built-in compressor as a limiter
    console.warn('dj-limiter worklet unavailable:', e.message);
    limiter = ctx.createDynamicsCompressor();
    Object.entries({ threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.12 }).forEach(([k, v]) => limiter[k].value = v);
  }
  input.connect(limiter).connect(ctx.destination); limiter.connect(analyser);
  const meter = createMeter(ctx, beatAt); if (meter.node) limiter.connect(meter.node, 0, 0); meters.set(input, meter);
  return { input, analyser, meter };
}

// Where a kick's front sits against the beats. e holds power per ~1 ms bin (the click band, 1.5-5 kHz, the attack you hear, as
// analyse() sets grids); around each beat bin in ks it is summed in a 4-bin window for d = -100..+100 bins. The front is where the
// rise to the peak crosses half (with sub-bin interpolation); q = peak / the floor before it (3 or more: a clear kick); pk = peak per beat.
// steady = 3 of 4 single beats have their own front within 4 ms of the beats around them (a slow drift still counts as steady). In a
// break the loudest click is swung percussion that lands anywhere in +-100 ms: q can be high there, but there is no kick to time.
// mask: for a ring buffer of 2^n bins pass 2^n - 1. Shared by the live meter and the offline checks (test/dj-check.mjs, test/ear.mjs).
export function kickFront(e, ks, mask = -1) {
  const all = new Float64Array(201), front = p => {
    let pk = 0; for (let i = 1; i < 201; i++) if (p[i] > p[pk]) pk = i;
    let lo = pk; for (let i = pk; i >= 0; i--) if (p[i] < p[lo]) lo = i;
    const half = (p[pk] + p[lo]) / 2; let h = pk; while (h > lo && p[h - 1] >= half) h--;
    return { off: h - 100 - (h > lo ? (p[h] - half) / (p[h] - p[h - 1] || 1) : 0), q: p[lo] > 0 ? p[pk] / p[lo] : p[pk] > 0 ? 1e9 : 0, pk: p[pk] / (ks.length || 1) };
  };
  const offs = ks.map(k => { const p = new Float64Array(201); for (let d = -100; d <= 100; d++) { let s = 0; for (let w = -2; w < 2; w++) s += e[(k + d + w) & mask]; p[d + 100] = s; all[d + 100] += s; } return front(p).off; });
  const mid = i => { const a = offs.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y); return a[a.length >> 1]; };
  return { ...front(all), steady: ks.length > 0 && offs.filter((v, i) => Math.abs(v - mid(i)) <= 4).length >= 0.75 * ks.length };
}

// The live meter: display and log only, nothing reacts to it (a false alarm that ended a mix would itself be a sudden change).
// dj-meter-worklet.js measures, per ~1 ms, each deck's click band after its fader and the master's power. Once per bar this folds
// the last 2 bars of each deck on the master beat: spreadMs = how far apart the two decks' kick fronts sit (null unless both decks
// are audible, within 20 dB of each other, and have a clear, steady kick); flam = a spread over 5 ms; jumpDb = the master's last second
// against the second before; fronts = each deck's front against the beat in ms (null without a clear, steady kick).
// meter.on(fn) calls fn({bar, at, spreadMs, flam, jumpDb, fronts}) once per bar; meter.last holds the latest. Free, no AI.
export function createMeter(ctx, beatAt) {
  const fns = [], meter = { last: null, beatAt, on: fn => fns.push(fn), deck() {} };
  let node; try { node = meter.node = new AudioWorkletNode(ctx, 'dj-meter', { numberOfInputs: 3, numberOfOutputs: 0 }); } catch { return meter; }   // no worklet: no meter
  const sr = ctx.sampleRate, per = Math.round(sr / 1000), N = 1 << 14, M = N - 1, ring = [0, 1, 2].map(() => new Float32Array(N));   // ~16 s per ring
  let base = null, end = 0, decks = 0, done = null;
  meter.deck = src => { if (decks < 2) src.connect(node, 0, 1 + decks++); };          // called by createChannel
  const bin = t => Math.round((t * sr - base) / per), at = (b, near) => {              // the time of master beat b (Newton, exact within one tempo)
    let t = near; for (let i = 0; i < 3; i++) { const r = (meter.beatAt(t + 0.01) - meter.beatAt(t - 0.01)) / 0.02; t += (b - meter.beatAt(t)) / (r || 1); } return t; };
  const power = (a, b) => { let s = 0; for (let k = bin(a); k < bin(b); k++) s += ring[0][k & M]; return s; };
  node.port.onmessage = ({ data: { f0, v } }) => {
    if (base == null) base = f0;
    const g0 = Math.round((f0 - base) / per); for (let i = 0; i < 3; i++) for (let j = 0; j < v[i].length; j++) ring[i][(g0 + j) & M] = v[i][j];
    end = g0 + v[0].length; if (!meter.beatAt) return;
    const tEnd = (base + end * per) / sr - 0.11, bar = Math.floor(meter.beatAt(tEnd) / 4) - 1;   // the last bar with 110 ms of audio after it
    if (bar < 0 || bar === done) return; done = bar;
    const beats = []; let t = tEnd; for (let b = 4 * bar + 3; b >= 4 * bar - 4; b--) beats.push(t = at(b, t));
    const ks = beats.map(bin).filter(k => k >= 102 && k + 101 < end && k + 102 > end - N), [A, B] = [1, 2].map(i => kickFront(ring[i], ks, M));
    const kick = x => ks.length >= 4 && x.q >= 3 && x.steady, both = kick(A) && kick(B) && Math.min(A.pk, B.pk) >= 0.01 * Math.max(A.pk, B.pk), ms = per / sr * 1000;
    const T = at(4 * bar + 4, beats[0]), p1 = power(T - 1, T), p0 = power(T - 2, T - 1), spreadMs = both ? +(Math.abs(A.off - B.off) * ms).toFixed(1) : null;
    meter.last = { bar, at: T, spreadMs, flam: spreadMs > 5, jumpDb: p1 > 1e-6 && p0 > 1e-6 ? +(10 * Math.log10(p1 / p0)).toFixed(1) : 0, fronts: [A, B].map(x => kick(x) ? x.off * ms : null) };
    for (const f of fns) f(meter.last);
  };
  return meter;
}

// A deck player that resamples with a windowed sinc (dj-player-worklet.js) instead of the source node's linear interpolation.
// Same contract as an AudioBufferSourceNode: .playbackRate (AudioParam), .start(when, offset), .stop(when), .onended, .connect().
// One difference: a start that arrives late keeps to the beat grid (skips ahead) and fades in over 2 ms instead of clicking.
// Needs createMaster(ctx) to have finished first; without worklets it falls back to a plain source node.
// The record reaches the player through processorOptions, which copies it. A copy of 4.5 minutes is ~100 MB, unpacked on the
// audio thread while it renders: measured live, every deck start then dropped one 21 ms output buffer. With cross-origin isolation
// (server.mjs sends COOP/COEP) the samples go once into shared memory and every player reads them in place.
const shared = new WeakMap();                                           // AudioBuffer -> its channels in a SharedArrayBuffer
// That memory is used again for the next records: the audio thread keeps hold of what a player read long after it has ended, and left to
// itself the page grew by about 150 MB per record played. Blocks come in steps of 3 minutes and the smallest one that fits is taken, so that
// records of any length share a handful of them.
const spare = [];
export function giveBack(buffer) { const ch = shared.get(buffer); if (ch) { shared.delete(buffer); spare.push(...ch.map(x => x.buffer)); spare.sort((a, b) => a.byteLength - b.byteLength); } }
// The engine calls this once per record, as it loads: real records run 8 minutes (about 200 MB), and copying one in a single go held
// the page for about 50 ms. A slice at a time instead; what comes back reads like the AudioBuffer, which can then be let go.
export async function share(buffer, ctx) {
  if (!globalThis.crossOriginIsolated || !worklets.has(ctx)) return buffer;
  const { sampleRate, length, duration, numberOfChannels } = buffer, ch = [];
  for (let c = 0; c < numberOfChannels; c++) {
    const i = spare.findIndex(s => s.byteLength >= length * 4), a = new Float32Array(i < 0 ? new SharedArrayBuffer(4 * Math.ceil(length / sampleRate / 180) * 180 * sampleRate) : spare.splice(i, 1)[0], 0, length), x = buffer.getChannelData(c); ch.push(a);
    for (let i = 0; i < length; i += 1 << 20) { a.set(x.subarray(i, i + (1 << 20)), i); await new Promise(r => setTimeout(r)); }
  }
  const light = { sampleRate, length, duration, numberOfChannels, getChannelData: c => ch[c] }; shared.set(light, ch); return light;
}
function samples(buffer) {
  const ch = [...Array(buffer.numberOfChannels)].map((_, c) => buffer.getChannelData(c));
  if (!globalThis.crossOriginIsolated) return ch;                       // ponytail: copied per play; isolation (COOP/COEP) removes the copy
  if (!shared.has(buffer)) shared.set(buffer, ch.map(x => { const a = new Float32Array(new SharedArrayBuffer(x.length * 4)); a.set(x); return a; }));
  return shared.get(buffer);
}
export function createPlayer(ctx, buffer) {
  if (!worklets.has(ctx)) { const s = ctx.createBufferSource(); s.buffer = buffer; return s; }
  const node = new AudioWorkletNode(ctx, 'dj-player', { numberOfInputs: 0, outputChannelCount: [buffer.numberOfChannels],
    processorOptions: { rate: buffer.sampleRate, data: samples(buffer) } });
  const set = (name, v) => { const hi = Math.fround(v); node.parameters.get(name + 'Fine').value = v - hi; node.parameters.get(name).value = hi; };
  node.port.onmessage = () => { node.port.onmessage = null; node.port.close(); node.onended?.(new Event('ended')); node.dispatchEvent(new Event('ended')); };
  return Object.assign(node, {
    buffer, playbackRate: node.parameters.get('playbackRate'),
    start(when = 0, offset = 0) { set('offset', Math.max(0, offset)); set('start', Math.max(0, when)); },
    stop(when = 0) { set('stop', Math.max(0, when)); },
  });
}

export function createChannel(ctx, dest) {
  const gain = v => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const bq = (type, f, q = BW) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
  const path = (...nodes) => nodes.reduce((a, b) => (a.connect(b), b));
  const input = gain(1), sum = gain(1), bands = [gain(1), gain(1), gain(1)];
  const lr8 = (type, f) => [...BW4, ...BW4].map(q => bq(type, f, 20 * Math.log10(q)));
  path(input, ...lr8('lowpass', X1), ...BW4.map(q => bq('allpass', X2, q)), bands[0], sum);
  const above = path(input, ...lr8('highpass', X1));
  path(above, ...lr8('lowpass', X2), bands[1], sum);
  path(above, ...lr8('highpass', X2), bands[2], sum);
  // Filter: at rest the low-pass sits at 95% of Nyquist and the high-pass at 2 Hz, both flat within 0.01 dB from 20 Hz to 16 kHz;
  // the knob moves them by detune. (Parking the low-pass on Nyquist makes Chrome swap in a pass-through: a click at the centre.)
  const nyq = ctx.sampleRate * 0.475, lp = bq('lowpass', nyq), hp = bq('highpass', HP0), fader = gain(0), meter = ctx.createAnalyser();
  path(sum, lp, hp, fader, dest); fader.connect(meter); meter.fftSize = 512; meters.get(dest)?.deck(fader);   // the live meter hears each deck after its fader
  // Echo, fed after the fader like a DJM beat FX: pull the fader and the tail rings on, thinner and darker every repeat.
  const send = gain(0), delay = ctx.createDelay(4), fb = gain(0.6), wet = gain(1), tone = bq('lowpass', 7000);
  delay.delayTime.value = 0.35;
  path(fader, send, delay, bq('highpass', 300), tone, wet, dest); path(tone, fb, delay);
  let quietAt = 0;                                                       // when the echo line is silent again
  const buf = new Float32Array(512), ch = {
    input, trim: input.gain, fader: fader.gain, eqDb: [0, 0, 0], filterValue: 0,
    // from: a long turn from that many dB, its power in a straight line, so that a turn down on one deck and the same up on the other add up to a steady level.
    eq(band, db, at = ctx.currentTime, ramp = 0.03, from = null) {
      ch.eqDb[band] = db; const p = bands[band].gain, a = dbGain(from ?? 0) ** 2, b = dbGain(db) ** 2; if (from == null) return ease(p, dbGain(db), at, ramp);
      p.setValueAtTime(Math.sqrt(a), at); for (let i = 1; i <= 16; i++) p.linearRampToValueAtTime(Math.sqrt(a + (b - a) * i / 16), at + ramp * i / 16);
    },
    hold(band, at) { const p = bands[band].gain; (p.cancelAndHoldAtTime || p.cancelScheduledValues).call(p, at); },
    filter(v, at = ctx.currentTime, ramp = 0.05) {                       // -1 low-pass (down to 70 Hz) .. 0 off .. +1 high-pass (up to 9 kHz)
      v = Math.max(-1, Math.min(1, v)); ch.filterValue = v;
      const a = Math.abs(v), res = BW + 7 * Math.min(1, a * 3);          // gentle resonance (+4 dB) fades in over the first third of the knob
      ease(lp.detune, v < 0 ? 1200 * Math.log2(20000 * (70 / 20000) ** a / nyq) : 0, at, ramp);
      ease(hp.detune, v > 0 ? 1200 * Math.log2(30 * 300 ** a / HP0) : 0, at, ramp);
      ease(lp.Q, v < 0 ? res : BW, at, ramp); ease(hp.Q, v > 0 ? res : BW, at, ramp);
    },
    // 3/4-beat repeats; feedback = how much of each repeat the next one keeps (0.3: the tail is gone about 2 repeats after a cut).
    echo(amount, at = ctx.currentTime, beat = 0.5, ramp = 0.02, feedback = 0.6) {   // a silent line takes a new time at once,
      const d = delay.delayTime; if (amount > 0) ease(fb.gain, feedback, at, ramp);   // under a ringing tail it glides like tape (a jump would click)
      if (at > quietAt) { d.cancelScheduledValues(at); d.setValueAtTime(beat * 0.75, at); } else ease(d, beat * 0.75, at, 1.5);
      quietAt = amount > 0 ? Infinity : at + ramp + 8; ease(send.gain, amount, at, ramp);
    },
    level() { meter.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.min(1, Math.sqrt(s / buf.length) * 3); },
    disconnect() {                                                       // a quick fade instead of a click; the echo tail rings out first
      const t = ctx.currentTime, p = fader.gain; (p.cancelAndHoldAtTime || p.cancelScheduledValues).call(p, t); p.setTargetAtTime(0, t, 0.005);
      setTimeout(() => fader.disconnect(), 100); setTimeout(() => { wet.disconnect(); fb.disconnect(); }, 10000);
    },
  };
  return ch;
}

// Gets a record's samples ready for the strip: in place, once. The isolator's bands sum flat but turn the phase two full turns at each
// crossover: a kick's body came 4-6 ms after its click, and limited masters peaked 3.5 dB higher, into the limiter. The same allpass run
// backwards over the record beforehand cancels that, so at rest a record leaves the strip as it came. air: dB of a shelf at 12 kHz.
export function ready(x, sr, air = 0) {
  if (air) {                                                             // the shelf of a BiquadFilterNode
    const A = 10 ** (air / 40), w = 2 * Math.PI * 12000 / sr, c = Math.cos(w), r = Math.sqrt(2 * A) * Math.sin(w), p = A + 1, m = A - 1, a0 = p - m * c + r;
    const b0 = A * (p + m * c + r) / a0, b1 = -2 * A * (m + p * c) / a0, b2 = A * (p + m * c - r) / a0, a1 = 2 * (m - p * c) / a0, a2 = (p - m * c - r) / a0;
    for (let i = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0; i < x.length; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  }
  // The four allpass sections in one go (one at a time took 1.7 times as long): s and t hold the last two values before, between and after them.
  const [[k0, m0], [k1, m1], [k2, m2], [k3, m3]] = [X1, X2].flatMap(f => BW4.map(q => { const w = 2 * Math.PI * f / sr, a = Math.sin(w) / (2 * q); return [(1 - a) / (1 + a), -2 * Math.cos(w) / (1 + a)]; }));
  for (let i = x.length - 1, s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0; i >= 0; i--) {
    const v = x[i], a = k0 * (v - t1) + m0 * (s0 - s1) + t0, b = k1 * (a - t2) + m1 * (s1 - s2) + t1, c = k2 * (b - t3) + m2 * (s2 - s3) + t2, d = k3 * (c - t4) + m3 * (s3 - s4) + t3;
    t0 = s0; t1 = s1; t2 = s2; t3 = s3; t4 = s4; s0 = v; s1 = a; s2 = b; s3 = c; s4 = d; x[i] = d;
  }
}

// BS.1770 K-weighting as [shelf, high-pass] biquads [b0, b1, b2, a1, a2] for any sample rate.
function kWeighting(sr) {
  let K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = 0.7071752369554196, a0 = 1 + K / Q + K * K;
  const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416;
  const shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
  return [shelf, [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];
}

// K-weighted energy (what a level meter for hearing adds up) of every 100 ms, both channels together. analyse() makes a loudness per bar of it.
export function kPower(buffer) {
  const sr = buffer.sampleRate, hop = Math.round(sr / 10), nb = Math.floor(buffer.length / hop), e = new Float64Array(nb), [s, h] = kWeighting(sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let k = 0, i = 0; k < nb; k++) {
      let acc = 0;
      for (const end = i + hop; i < end; i++) {
        const y = s[0] * x[i] + s[1] * x1 + s[2] * x2 - s[3] * y1 - s[4] * y2, z = y - 2 * y1 + y2 - h[3] * z1 - h[4] * z2;
        x2 = x1; x1 = x[i]; y2 = y1; y1 = y; z2 = z1; z1 = z; acc += z * z;
      }
      e[k] += acc * (buffer.numberOfChannels === 1 ? 2 : 1);             // a mono track plays on both speakers
    }
  }
  return e;
}

// The gain that brings a decoded track to TARGET. Loudness is K-weighted (LUFS) over 3 s windows, and only the louder
// half of them counts: that is the groove the DJ mixes on, so a long intro or breakdown doesn't make a track's drops hot.
// Then the cap. Sample peaks won't do for it: Chrome clips an MP3's overs to 1 when it decodes at the file's own rate. So the peak between
// samples counts (4x, windowed sinc), looked for only next to samples within 3 dB of the peak the gain would still allow: few, or none.
const BETWEEN = [0.25, 0.5, 0.75].map(f => Float64Array.from({ length: 16 }, (_, j) => { const u = f - (j - 7); return Math.sin(Math.PI * u) / (Math.PI * u) * (0.5 + 0.5 * Math.cos(Math.PI * u / 8.5)); }));
export function loudnessTrim(buffer) {
  const hop = Math.round(buffer.sampleRate / 10), e = kPower(buffer), nb = e.length;
  const win = [];
  for (let k = 0; k + 30 <= nb; k += 4) { let m = 0; for (let j = k; j < k + 30; j++) m += e[j]; m /= 30 * hop; if (m > 1e-7) win.push(m); }   // 1e-7 = -70 LUFS
  if (!win.length) return 1;
  win.sort((p, q) => p - q); const loud = win.slice(win.length >> 1), lufs = -0.691 + 10 * Math.log10(loud.reduce((p, q) => p + q, 0) / loud.length);
  let top = CAP / Math.min(4, Math.max(0.1, 10 ** ((TARGET - lufs) / 20)));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    for (let i = 8, b = 0; i < x.length - 8; i++) {                       // between samples i - 1 and i; b, a: how high they are
      const a = b; b = Math.abs(x[i]); if (a < 0.7 * top && b < 0.7 * top) continue; if (b > top) top = b;
      for (const h of BETWEEN) { let y = 0; for (let j = 0; j < 16; j++) y += x[i - 8 + j] * h[j]; if (y > top) top = y; else if (-y > top) top = -y; }
    }
  }
  return CAP / top;
}
