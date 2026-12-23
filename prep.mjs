// The DJ's homework, done before any set: measures every record in crate/ bar by bar, scores every way to mix every pair that can meet, and
// writes public/dj-mixes.json and public/dj-records.json (both read through public/dj-mixes.js). Nothing here runs while music plays.
//   npm run prep        after adding or changing a record. Only new and changed ones are decoded (data/prep/ keeps the rest), then all pairs are
//                       scored again: 3-4 minutes for the whole crate (136 records), about 10 s for one more record. 3 threads, needs ffmpeg.
// Pairs are records that share a lane and lie within 8% in tempo: the DJ rides the tempo up to 4% off a record towards the next one, which may then be 4% off
// itself. A record without a style in its .json has no lane: it gets its own entry, no pairs.
// The grid, phrases and cues come from the engine's own analyse(), and the faders and EQ from the moves its own blend() makes, so the table
// and the page can't drift apart; when either changes, run it again.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { analyse, cuesOf, keyOf, createDecks, PERSONA, GENRES, TAIL, B as bpmKnob } from './public/dj-engine.js'; import { loudnessTrim } from './public/dj-sound.js'; import { roleOf } from './public/dj-taste.js'; import { pack } from './public/dj-mixes.js'; import { fakeContext } from './test/set-sim.mjs';

const ROOT = import.meta.dirname, CRATE = path.join(ROOT, 'crate'), CACHE = path.join(ROOT, 'data', 'prep'), OUT = path.join(ROOT, 'public', 'dj-mixes.json'), FACTS = path.join(ROOT, 'public', 'dj-records.json'), SR = 48000, THREADS = 3, AUDIO = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
// Band edges, Hz: the usual seven, cut at the mixer's isolator crossovers (220 and 2500 Hz) too, so that each band sits behind one EQ knob.
// KW: what BS.1770's K-weighting does to each (power), so that loudness is a weighted sum of the bands (within 0.3 dB of the real thing).
const BANDS = [[30, 60], [60, 150], [150, 220], [220, 500], [500, 2000], [2000, 2500], [2500, 6000], [6000, 16000]], ISO = [0, 0, 0, 1, 1, 1, 2, 2];
export const db = p => 10 * Math.log10(Math.max(p, 1e-9)), pw = d => 10 ** (d / 10);
const kw = f => { const Q = 0.7071752369554196, Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416, w = f / 1681.974450955533, x = w * w, y = (f / 38.13547087602444) ** 2; return ((1 - Vh * x) ** 2 + (Vb / Q * w) ** 2) / ((1 - x) ** 2 + (w / Q) ** 2) * y * y / ((1 - y) ** 2 + y / 0.5003270373238773 ** 2); };
const KW = BANDS.map(([u, v]) => { let s = 0; for (let i = 0; i < 50; i++) s += kw(u * (v / u) ** ((i + 0.5) / 50)) / 50; return s; });

// ---------- what a record does, bar by bar ----------
// Power spectrum of one Hann-windowed frame, the mean of L and R, scaled so that the bins of a band add up to its mean square.
function fftPlan(N) {
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2), rev = new Uint32Array(N), bits = Math.log2(N), re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), c = 1 / (2 * N * win.reduce((s, v) => s + v * v, 0));
  return (L, R, at, out) => {
    for (let i = 0; i < N; i++) { const j = at + i, k = rev[i], ok = j >= 0 && j < L.length; re[k] = ok ? L[j] * win[i] : 0; im[k] = ok ? R[j] * win[i] : 0; }
    for (let len = 2; len <= N; len <<= 1) { const h = len >> 1, st = N / len; for (let s = 0; s < N; s += len) for (let k = 0, t = 0; k < h; k++, t += st) { const a = s + k, b = a + h, xr = re[b] * cos[t] - im[b] * sin[t], xi = re[b] * sin[t] + im[b] * cos[t]; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
    out[0] = 0; for (let k = 1; k < N / 2; k++) out[k] = c * (re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2);
  };
}
const median = (a, n) => { for (let i = 1; i < n; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; } a[j + 1] = v; } return a[n >> 1]; };
export const FOLD = 192;                                            // time steps per bar of the hat pattern: 9 ms each at 140 BPM
// Per bar: b8, the level in each band (dB, before the trim); ton, the level of what is pitched at 300-3000 Hz: leads, arps, stabs, pads and voices, with
// drums, hats, noise and the dense harmonics of a bass note left out; ch, its notes (36 bins from C, 0-99); on and hat, onsets per beat over the
// whole range and over 6 kHz. Per 8 bars from the phrase: fold, when in the bar the hats hit. Per record: low16 and hf16, bass level and hat
// onsets on the 16 sixteenths of the bar.
export function features(L, R, { bpm, first, bars, phrase }, sr = SR) {
  const bar = 240 / bpm, posOf = i => (i / sr - first) / bar + 1e-9, barOf = i => Math.floor(posOf(i)), grid = n => Array.from({ length: bars }, () => new Float64Array(n)), inside = b => b >= 0 && b < bars;
  const lv = grid(8), ch = grid(36), ton = new Float64Array(bars);
  { // under 220 Hz: at 3 kHz, 171 ms frames, so that sub and bass are told apart
    const D = sr / 3000, T = 8 * D + 1, m = Math.floor(L.length / D), h = Float64Array.from({ length: T }, (_, i) => { const x = (i - (T - 1) / 2) / D; return (x ? Math.sin(Math.PI * x * 0.6) / (Math.PI * x) : 0.6) * (0.5 + 0.5 * Math.cos(2 * Math.PI * (i - (T - 1) / 2) / T)); }), g = h.reduce((a, b) => a + b, 0);
    const lo = [L, R].map(x => { const y = new Float32Array(m); for (let i = 0; i < m; i++) { let s = 0; const a = i * D - (T - 1) / 2; for (let j = 0; j < T; j++) { const q = a + j; if (q >= 0 && q < x.length) s += h[j] * x[q]; } y[i] = s / g; } return y; });
    const f = fftPlan(512), p = new Float64Array(256), hz = 3000 / 512, n = new Uint32Array(bars);
    for (let c = 0; c < m; c += 64) { const b = barOf(c * D); if (!inside(b)) continue; f(lo[0], lo[1], c - 256, p); n[b]++; for (let i = 6; i * hz < 220; i++) lv[b][i * hz < 60 ? 0 : i * hz < 150 ? 1 : 2] += p[i]; }
    for (let b = 0; b < bars; b++) for (let w = 0; w < 3; w++) lv[b][w] /= n[b] || 1;
  }
  { // above: 85 ms frames every 21 ms. Pitched: a bin whose median over 7 frames stands 4 dB over the 18th lowest of the 25 bins around it.
    const N = 4096, H = 1024, f = fftPlan(N), hz = sr / N, p0 = Math.floor(190 / hz) - 13, K = Math.ceil(3010 / hz) + 13 - p0, spec = Array.from({ length: 7 }, () => new Float64Array(N / 2)), m7 = new Float64Array(7), h = new Float64Array(K), n = Math.floor(L.length / H), nm = new Uint32Array(bars);
    const idx = Int8Array.from({ length: N / 2 }, (_, i) => BANDS.findIndex(([u, v]) => i * hz >= Math.max(u, 220) && i * hz < v)), top = Math.min(N / 2, Math.ceil(16000 / hz));
    for (let t = 0; t < n + 3; t++) {
      const s = spec[t % 7]; if (t < n) f(L, R, t * H - N / 2, s); else s.fill(0);
      const b0 = barOf(t * H); if (t < n && inside(b0)) { nm[b0]++; for (let i = 1; i < top; i++) if (idx[i] >= 0) lv[b0][idx[i]] += s[i]; }
      const c = t - 3, b = c < 0 ? -1 : barOf(c * H); if (!inside(b)) continue;
      const S = spec[c % 7]; for (let i = 0; i < K; i++) { for (let j = 0; j < 7; j++) m7[j] = spec[j][p0 + i]; h[i] = median(m7, 7); }
      for (let i = 12; i < K - 12; i++) {
        const v = h[i], fr = (p0 + i) * hz; if (v < 1e-10) continue;
        let above = 0; for (let j = 0; j < 25; j++) above += 2.5 * S[p0 + i - 12 + j] < v; if (above < 18) continue;
        if (fr >= 300 && fr < 3000) ton[b] += Math.min(v, S[p0 + i] * 2);
        if (fr >= 200 && fr < 2000 && v > h[i - 1] && v >= h[i + 1] && h[i - 1] > 0 && h[i + 1] > 0) {
          const A = Math.log(h[i - 1]), B = Math.log(v), C = Math.log(h[i + 1]), pc = 12 * Math.log2((p0 + i + 0.5 * (A - C) / (A - 2 * B + C)) * hz / 440) + 9;   // semitones from C
          ch[b][((Math.floor(3 * (pc + 0.5)) % 36) + 36) % 36] += Math.sqrt(h[i - 1] + v + h[i + 1]);
        }
      }
    }
    for (let b = 0; b < bars; b++) { const q = nm[b] || 1; for (let w = 3; w < 8; w++) lv[b][w] /= q; ton[b] /= q; }
  }
  const on = new Float64Array(bars), hat = new Float64Array(bars), low16 = new Float64Array(16), hf16 = new Float64Array(16), fold = Array.from({ length: Math.ceil((bars - phrase) / 8) }, () => new Float64Array(FOLD));
  { // onsets: rises in 24 log bands, 200 Hz-16 kHz, 21 ms frames every 11 ms
    const N = 1024, H = 512, f = fftPlan(N), p = new Float64Array(N / 2), hz = sr / N, nb = 24, HF = 19, idx = Int8Array.from({ length: N / 2 }, (_, i) => { const w = Math.floor(nb * Math.log(i * hz / 200) / Math.log(80)); return w >= 0 && w < nb ? w : -1; });
    const n = Math.floor(L.length / H), all = new Float64Array(n), hf = new Float64Array(n); let prev = new Float64Array(nb), cur = new Float64Array(nb);
    for (let t = 0; t < n; t++) {
      f(L, R, t * H - N / 2, p); cur.fill(0); for (let i = 1; i < N / 2; i++) if (idx[i] >= 0) cur[idx[i]] += p[i];
      for (let j = 0; j < nb; j++) { cur[j] = Math.log10(cur[j] + 1e-7); const d = t ? Math.max(0, cur[j] - prev[j]) : 0; all[t] += 10 * d / nb; if (j >= HF) hf[t] += 10 * d / (nb - HF); } [prev, cur] = [cur, prev];
      const q = posOf(t * H), b = Math.floor(q), x = q - b; if (!inside(b)) continue; low16[Math.floor(16 * x)] += p[2] + p[3] + p[4]; hf16[Math.floor(16 * x + 0.5) % 16] += hf[t];
      const F = fold[Math.floor((b - phrase) / 8)], u = x * FOLD, i = Math.floor(u); if (F) { F[i % FOLD] += hf[t] * (1 - u + i); F[(i + 1) % FOLD] += hf[t] * (u - i); }
    }
    for (const [o, out] of [[all, on], [hf, hat]]) for (let t = 4; t < n - 4; t++) {                    // a peak over +-43 ms, 1.5 dB over the mean of the 0.34 s around it
      let mx = true, m = 0, c = 0; for (let j = -4; j <= 4 && mx; j++) if (o[t + j] > o[t] || (j < 0 && o[t + j] === o[t])) mx = false; if (!mx) continue;
      for (let j = -16; j <= 16; j++) if (t + j >= 0 && t + j < n) { m += o[t + j]; c++; } const b = barOf(t * H); if (o[t] >= m / c + 1.5 && inside(b)) out[b] += 0.25;
    }
  }
  const r1 = v => Math.round(10 * Math.max(-90, db(v))) / 10, to99 = a => { const m = Math.max(...a); return Array.from(a, v => m > 0 ? Math.round(99 * v / m) : 0); };
  return { b8: lv.map(p => Array.from(p, r1)), ton: Array.from(ton, r1), ch: ch.map(to99), on: Array.from(on), hat: Array.from(hat), fold: fold.map(to99), low16: to99(low16), hf16: to99(hf16) };
}
export function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 }), n = raw.length >> 3, v = new Float32Array(raw.buffer, raw.byteOffset, 2 * n), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = v[2 * i]; R[i] = v[2 * i + 1]; } return [L, R];
}
// One record: what the page would measure (grid, cues, trim) and the features above.
function measure({ file, hint }) {
  const chans = decode(path.join(CRATE, file)), an = analyse(chans, SR, hint), gain = loudnessTrim({ sampleRate: SR, length: chans[0].length, numberOfChannels: 2, getChannelData: c => chans[c] });
  return { an: { ...an, ...pack(an) }, gain, trim: +(20 * Math.log10(gain)).toFixed(2), ...features(...chans, an) };
}
// The crate as the server lists it, and what each record's measurements hang on: its file, its asked tempo and the code that measures.
export const CODE = createHash('sha1').update([analyse, cuesOf, keyOf, features, measure].join('') + fs.readFileSync(path.join(ROOT, 'public', 'dj-sound.js'))).digest('hex').slice(0, 8);
const sidecar = (dir, id) => { try { return JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8')) ?? {}; } catch (e) { if (e.code !== 'ENOENT') console.error(`crate/${id}.json can't be read, so this record counts as one without details: ${e.message}`); return {}; } };   // as the server does
export function crate(dir = CRATE) {
  const files = fs.readdirSync(dir);
  return files.filter(f => AUDIO.test(f)).sort().map(file => {
    const id = file.replace(AUDIO, ''), meta = sidecar(dir, id), st = fs.statSync(path.join(dir, file)), hint = meta.measured?.bpm || meta.bpm || 128;
    return { ...meta, id, file, hint, size: st.size, mtime: Math.round(st.mtimeMs), key: [st.size, Math.floor(st.mtimeMs / 1000), hint, CODE].join(' '), cache: path.join(CACHE, id + '.json') };
  });
}
// dj-records.json, for dress() in dj-mixes.js. code: what they were measured with (a test compares it: change analyse() and prep has to run again).
export const facts = ms => ({ code: CODE, records: Object.fromEntries(ms.map(([t, { an, gain }]) => [t.id, { size: t.size, mtime: t.mtime, bpm: t.hint, trim: gain, an }])) });
const cached = t => { try { const c = JSON.parse(fs.readFileSync(t.cache, 'utf8')); return c.key === t.key ? c : null; } catch { return null; } };

// ---------- what the mixer does to both, bar by bar ----------
// The moves of the engine's own blend() for a length and a family (RECIPE), taken from a run of the real decks on two blank records without sound:
// [{ deck: 'A'|'B', what, from, to, at, dur }], in beats from the start of the mix.
// drop: of a drop mix instead (breakSwap()), that many bars before the drop.
async function blendMoves(L, genre, drop) {
  const { ctx, clock, P } = fakeContext(), was = PERSONA.general, flat = new Float32Array(400).fill(1), warn = console.warn; console.warn = () => {}; PERSONA.general = { ...was, blend: L, play: drop ? 0.5 : 0, cut: 0 };
  const at = 240, cues = { intro: 0, groove: 0, breaks: drop ? [[at - drop, at]] : [], breakStart: drop ? at - drop : null, breakLen: drop || 0, drop: drop ? at : null, fills: [], outro: 400 }, book = drop ? { track: () => ({ bars: 400, first: 0, phrase: 0, stay: 0 }), options: () => [], drops: () => [[at - drop, 0, drop, 99]] } : null;
  const rec = id => ({ id, title: id, genre, lanes: {}, bpm: 128, point: {}, trim: 1, buffer: P, an: { bpm: 128, first: 0, bars: 400, phrase: 0, groove: 0, dur: 750, energy: flat, low: flat, bass: flat, peaks: flat, key: {}, cues } });
  const eng = await createDecks(ctx, { persona: 'general', rnd: () => 0.99, load: async () => P, book }); await eng.start(rec('a')); await eng.cue(rec('b'));
  let ev, t = 0; const on = () => { clock.t = t; eng.run(t + 1.2); t += 0.5; }; while (t < 600 && !(ev = eng.events.find(e => e.type === (drop ? 'swap' : 'blend')))) on(); for (const end = t + 240 * L / 128 + 10; t < end;) on();
  const seen = new Map(), Q = 4 * Math.round(eng.beat(ev.at).pos / 4), pos = s => eng.beat(s).pos - Q; PERSONA.general = was; console.warn = warn;
  for (let u = ev.at - 20; u < t; u += 3) for (const m of eng.moves(u)) if (/^(fader|eq\d|filter)$/.test(m.what) && m.phase !== 'tidy') seen.set(m.id, { deck: 'AB'[m.deck], what: m.what, from: m.from, to: m.to, at: pos(m.at + u), dur: pos(m.at + u + m.dur) - pos(m.at + u) });
  return [...seen.values()].filter(m => m.at > -32).sort((p, q) => p.at - q.at);
}
// What those moves do to each band's power, per bar of the mix and the 16 after it, on either deck. The knobs ease as dj-sound.js eases them (a third
// of the move), the filter is its second-order high-pass read at the middle of each band.
const MID = BANDS.map(([u, v]) => Math.sqrt(u * v)), AFTER = 16;
export function gains(moves, L) {
  const g = { A: [], B: [] }, dt = 1 / 16, spb = 60 / 130;
  for (const D of 'AB') {
    const ms = moves.filter(m => m.deck === D), eq = [1, 1, 1], to = [1, 1, 1], tau = [1, 1, 1]; let fader = null, i = 0, f = 0, f1 = 0, q = 0, q1 = 0, tf = 1;
    for (let k = -8; k < L + AFTER; k++) {
      const acc = new Float64Array(8);
      for (let s = 0; s < 64; s++) {
        const beat = 4 * k + (s + 0.5) * dt;
        for (; i < ms.length && ms[i].at + (ms[i].what === 'eq0' && ms[i].dur < 0.6 && ms[i].at > 0 ? ms[i].dur - 0.05 : 0) <= beat; i++) {   // (a hard swap sounds on the downbeat, in 40 ms, at the end of the hand's move)
          const m = ms[i], e = +m.what[2], t = Math.max(0.003, m.dur * spb / 3) / spb;
          if (m.what === 'fader') fader = m; else if (m.what === 'filter') { f1 = m.to > 0 ? 12 * Math.log2(30 * 300 ** m.to / 2) : 0; q1 = m.to > 0 ? 7 * Math.min(1, m.to * 3) : 0; tf = t; } else { to[e] = m.to <= -26 ? 0 : 10 ** (m.to / 20); tau[e] = m.dur < 0.6 && e === 0 ? 0.03 : t; }
        }
        for (let e = 0; e < 3; e++) eq[e] = to[e] + (eq[e] - to[e]) * Math.exp(-dt / tau[e]); const x = Math.exp(-dt / tf); f = f1 + (f - f1) * x; q = q1 + (q - q1) * x;
        const F = fader ? fader.from + (fader.to - fader.from) * Math.min(1, (beat - fader.at) / fader.dur) : +(D === 'A'), fc = 2 * 2 ** (f / 12), Q = 10 ** ((q - 3.0103) / 20);
        for (let b = 0; b < 8; b++) { const r = (MID[b] / fc) ** 2; acc[b] += (F * eq[ISO[b]]) ** 2 * r * r / ((1 - r) ** 2 + r / Q ** 2) / 64; }
      }
      if (k >= 0) g[D].push(acc);
    }
  }
  return { L, ...g };
}
export const LENS = [8, 16, 32], BUILDS = [8, 16, 24, 32];           // bars of a blend, and of b's build under a's break in a drop mix
// schedules()(L, B's genre), or (L, '', build) for a drop mix: the family decides how the basses swap. Families with the same moves share one object, and so the sums made with it.
export function schedules() {
  const by = new Map(), same = new Map();
  return async (L, genre, drop) => { const k = `${L} ${genre} ${drop}`; if (!by.has(k)) { const m = await blendMoves(L, genre, drop), id = JSON.stringify(m.map(x => [x.deck, x.what, x.to, x.at.toFixed(2), x.dur.toFixed(2)])); if (!same.has(id)) same.set(id, { ...gains(m, L), drop }); by.set(k, same.get(id)); } return by.get(k); };
}

// ---------- what a mix costs ----------
// Weights out of 100 (research/auto-dj.md §5b; starting values, not learned). soft(): every cost grows smoothly, half of it at `half`, because
// choices tuned to a threshold land just under it and don't sound better.
export const WEIGHTS = { level: 20, low: 18, arrival: 18, lead: 14, timbre: 10, rhythm: 8, harmony: 6, mud: 6 };
const soft = (x, half) => x > 0 ? x * x / (x * x + half * half) : 0, pct = (a, q) => Float64Array.from(a).sort()[Math.min(a.length - 1, Math.floor(q * a.length))];
const VEC = 10, SD = [3, 3, 4, 3, 3, 4, 4, 5, 7, 0.8];                // timbre: the 8 bands against the bar's loudness, the pitched part, onsets per beat; SD: their usual spread (dB)
// A measured record, ready to score: power per band at the channel, its own groove level and bass (G, GL: the 70th percentile of its bars, dB), and
// per bar how much changes there, 4 bars against the 4 before (nov: anything; rise: what is added, its bassline above all).
export function record(meta, m) {
  const { an } = m, n = an.bars, p = new Float64Array(n * 8), lk = new Float64Array(n), lo = new Float64Array(n), vec = new Float64Array(n * VEC), nov = new Float64Array(n + 1), rise = new Float64Array(n + 1);
  for (let b = 0; b < n; b++) {
    for (let i = 0; i < 8; i++) { p[b * 8 + i] = pw(m.b8[b][i] + m.trim); lk[b] += KW[i] * p[b * 8 + i]; if (i < 3) lo[b] += p[b * 8 + i]; }
  }
  const G = db(pct(lk, 0.7)), GL = db(pct(lo, 0.7));
  for (let b = 0; b < n; b++) { for (let i = 0; i < 8; i++) vec[b * VEC + i] = Math.max(-40, db(p[b * 8 + i]) - G); vec[b * VEC + 8] = Math.max(-40, m.ton[b] + m.trim - G); vec[b * VEC + 9] = m.on[b]; }
  for (let b = 4; b <= n - 4; b++) {
    let any = 0, up = 0; for (let i = 0; i < VEC; i++) { let d = 0; for (let j = 0; j < 4; j++) d += (vec[(b + j) * VEC + i] - vec[(b - 1 - j) * VEC + i]) / 4 / SD[i]; d = Math.max(-4, Math.min(4, d)); any += d * d / VEC; if (d > 0) up += d * d / VEC; }
    let x = 0, y = 0; for (let j = 0; j < 4; j++) { x += lo[b + j]; y += lo[b - 1 - j]; } const bass = Math.min(12, db(x) - Math.max(db(y), GL - 12));
    nov[b] = soft(Math.sqrt(any), 1); rise[b] = Math.max(soft(Math.sqrt(up), 1), soft(bass, 4));
  }
  const notes = new Float64Array(36); let lead = 0; for (let b = 0; b < n; b++) { const w = heard(m.ton[b] + m.trim - G); lead += w / n; for (let i = 0; i < 36; i++) notes[i] += w * m.ch[b][i]; }   // the notes of the whole record, and how much of it has a lead
  return { ...meta, ...m, bars: n, bpm: an.bpm, p, lk, lo, vec, nov, rise, G, GL, notes, lead, memo: { A: new Map(), B: new Map() } };
}
// One deck's part of a mix that starts on its bar s, after its faders and EQ: loudness, bass, low mids (power) and pitched part (dB) per bar, its
// notes while they are heard, its hats in the middle half, and its timbre just outside the mix.
function side(t, D, s, S) {
  let m = t.memo[D].get(S); if (!m) t.memo[D].set(S, m = []); if (m[s]) return m[s];
  const { L } = S, n = L + AFTER, r = { lk: new Float64Array(n), lo: new Float64Array(n), mud: new Float64Array(L), ton: new Float64Array(L).fill(-90), ch: new Float64Array(36), hat: new Float64Array(FOLD), hats: 0, vec: new Float64Array(VEC) };
  for (let k = 0; k < n && s + k < t.bars; k++) {
    const g = S[D][k], o = (s + k) * 8; for (let i = 0; i < 8; i++) { const v = t.p[o + i] * g[i]; r.lk[k] += KW[i] * v; if (i < 3) r.lo[k] += v; }
    if (k >= L) continue; r.mud[k] = t.p[o + 3] * g[3]; r.ton[k] = t.ton[s + k] + t.trim + db(g[4]); const w = heard(r.ton[k] - t.G); for (let i = 0; i < 36; i++) r.ch[i] += w * t.ch[s + k][i];
    if (k >= L / 4 && k < 3 * L / 4) r.hats += (t.p[o + 6] + t.p[o + 7]) / (L / 2);
  }
  for (let q = Math.floor((s + L / 4 - t.an.phrase) / 8); q <= Math.floor((s + 3 * L / 4 - 1 - t.an.phrase) / 8); q++) if (t.fold[q]) for (let i = 0; i < FOLD; i++) r.hat[i] += t.fold[q][i];
  const mean = r.hat.reduce((a, b) => a + b, 0) / FOLD; let len = 0; for (let i = 0; i < FOLD; i++) { r.hat[i] -= mean; len += r.hat[i] ** 2; } for (let i = 0; i < FOLD; i++) r.hat[i] /= Math.sqrt(len) || 1;
  const v0 = Math.max(0, Math.min(t.bars - 8, D === 'B' ? s + L : (S.drop && t.an.cues.breaks.find(([x, e]) => s >= x && s < e)?.[0] || s) - 8));   // (a drop mix starts in a's break: a as it was before that)
  for (let b = v0; b < v0 + 8; b++) for (let i = 0; i < VEC; i++) r.vec[i] += t.vec[b * VEC + i] / 8 / SD[i];
  r.by4 = Float64Array.from({ length: n }, (_, k) => k < 3 ? 0 : (r.lk[k - 3] + r.lk[k - 2] + r.lk[k - 1] + r.lk[k]) / 4);   // 4 bars up to k
  r.lk8 = db(t.lk.slice(v0, v0 + 8).reduce((a, b) => a + b, 0) / 8); return m[s] = r;
}
// How much of a lead a pitched part at this level is (dB against the groove): half at -20, none at -30. A record's own lead sits around -14.
const heard = x => 1 / (1 + Math.exp(-(x + 20) / 2.5));
const STEP = 1;                                                     // the usual change of timbre between two records of one style (the crate's median)
const or = (...c) => 1 - c.reduce((p, v) => p * (1 - v), 1), off = (t, b) => { const d = (((b - t.an.phrase) % 8) + 8) % 8; return Math.min(d, 8 - d) / 4; };
// How far from in tune two sets of notes are at a's and b's tempo, 0..1: how "no shift" compares with the other 11 shifts of b against a. Where the
// tempos leave them more than 0.3 of a semitone apart no key helps: a poor fit at least.
const clash = (x, y, a, b) => {
  const r = 36 * Math.log2(a.bpm / b.bpm), i0 = Math.floor(r), f = r - i0; let here = 0, lo = Infinity, hi = 0;
  for (let s = 0; s < 12; s++) { let v = 0; for (let i = 0; i < 36; i++) if (x[i]) v += x[i] * ((1 - f) * y[(i - i0 - 3 * s + 108) % 36] + f * y[(i - i0 - 1 - 3 * s + 108) % 36]); if (!s) here = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return Math.max(hi > lo ? (hi - here) / (hi - lo) : 0, Math.abs(r / 3 - Math.round(r / 3)) > 0.3 ? 0.75 : 0);
};
// The mix of a (from its bar out) and b (from its bar cue): { score: 0..100, cost: each term 0..1 }. Any two bars will do, also bad ones.
// In a drop mix a's own break plays until the drop, so level and bass count from there.
export function score(a, b, out, cue, S, W = WEIGHTS) {
  const A = side(a, 'A', out, S), B = side(b, 'B', cue, S), { L, drop: from = 0 } = S, swap = from || L / 2, G = (a.G + b.G) / 2, gl = pw((a.GL + b.GL) / 2), c = {};
  let least = Infinity, one = Infinity, gone = 0, both = 0, leads = 0, mud = 0;
  for (let k = 0; k < L + AFTER; k++) {
    if (k > from + 2 && k < L + 8) least = Math.min(least, A.by4[k] + B.by4[k]);
    if (k > from && k < L + 8) one = Math.min(one, A.lk[k] + B.lk[k]);
    const x = A.lo[k], y = B.lo[k]; gone += (k < from ? 0 : k < L + 8 ? 1 : 0.5) * soft(-3 - db((x + y) / gl), 4); if (k >= L) continue;
    both += Math.max(x, y) > gl / 16 ? Math.min(x, y) / Math.max(x, y) : 0; leads += heard(Math.min(A.ton[k], B.ton[k]) - G);
    const u = A.mud[k], v = B.mud[k]; if (Math.max(u, v) > 0) mud += Math.min(u, v) / Math.max(u, v) / L;
  }
  // Level held: the quietest 4 bars from the first to 8 past the mix, and the quietest single one (a record's own stop for a bar is a hole there); where b
  // lands, on its own; half as bad, a step between before and after (A4, B1).
  c.level = or(soft(G - db(least) - 0.5, 2.5), 0.8 * soft(G - db(one) - 2, 3), soft(b.G - B.lk8 - 0.5, 2), 0.5 * soft(Math.abs(B.lk8 - A.lk8) - 1, 3));
  c.low = or(soft(gone, 2), soft(both, 1.5));                       // bars without bass, up to 16 past the mix, or with two
  // Arrival (A2, A5): half for what b brings in on the bass swap, half for a section of a that ends there or with the mix.
  c.arrival = 1 - b.rise[cue + swap] / 2 - Math.max(a.nov[out + swap], a.nov[out + L]) / 2;
  c.lead = soft(leads, 5);                                          // bars with two leads (B3): each counts by the level of the quieter one
  c.harmony = leads > 0.3 ? clash(A.ch, B.ch, a, b) * c.lead : 0;    // their notes
  let d = 0, h = 0; for (let i = 0; i < VEC; i++) d += (A.vec[i] - B.vec[i]) ** 2 / VEC; for (let i = 0; i < FOLD; i++) h += A.hat[i] * B.hat[i];
  d = Math.sqrt(d) - STEP; c.timbre = soft(d > 0 ? d : -d / 2, STEP); c.rhythm = Math.min(1, 1 - h) * heard(Math.min(db(A.hats), db(B.hats)) - G); c.mud = mud;
  // And plain points: 5 per 1% of tempo change over 2%, up to 20 for either record off its phrase line, 1 per 8 bars of b's start skipped after 16. A drop mix lands
  // on two sections' starts, on a phrase line or not; there the start skipped counts from b's middle on, twice, so that little of a record is wasted.
  let cost = 5 * Math.max(0, 100 * Math.abs(a.bpm / b.bpm - 1) - 2) + (from ? Math.max(0, cue - b.bars / 2) / 4 : 20 * (off(a, out) + off(b, cue)) + Math.max(0, cue - 16) / 8); for (const k in W) cost += W[k] * c[k];
  return { score: 100 - cost, cost: c };
}
// The loudness (power) of every bar of that mix and the 16 after it, as predicted: what a render is checked against.
export const loud = (a, b, out, cue, S) => side(a, 'A', out, S).lk.map((v, k) => v + side(b, 'B', cue, S).lk[k]);

// ---------- the table ----------
export const shares = (a, b) => ['psy', 'techno', 'house', 'melodic', 'trance'].some(k => [a, b].every(t => /core|edge/.test(roleOf(t, k))));
export const meets = (a, b) => a !== b && !a.beatless && !b.beatless && shares(a, b) && Math.abs(a.bpm / b.bpm - 1) <= 0.08;
// Where a may go for an L-bar mix: the engine's outBar() rules. A phrase line, by its outro, 4+ bars before its end, not in a break nor in the 8 bars
// before one, unless the basses swap on the break's first bar (A5). Where b may come in: its phrase lines up to the middle, 32+ bars left and, in all but
// short records, 96 before its outro, so that it's worth bringing in.
const lines = (an, to) => { const r = []; for (let b = an.phrase; b <= to; b += 8) r.push(b); return r; };
const exits = (an, L) => lines(an, Math.min(an.bars - 4 - L, an.cues.outro)).filter(o => !an.cues.breaks.some(([s, e]) => o >= s - 8 && o < e && o + L / 2 !== s));
export const ins = ({ an }, L) => lines(an, Math.min(an.bars / 2, an.bars - L - 32, Math.max(an.phrase + 16, an.cues.outro - 96)));
// A1: no exit nobody asked for before the main drop and 16 more bars have played; where no 32-bar mix is left after that, before the first break of 8+
// bars is over plus those 16; with no such break, before 40% of the groove.
export const stayOf = an => { const { bars, groove, cues } = an, br = cues.breaks.find(([s, e]) => s >= groove && e - s >= 8), last = exits(an, 32).at(-1) ?? exits(an, 8).at(-1) ?? 0; return cues.drop != null && cues.drop + 16 <= last ? cues.drop + 16 : Math.min(last, Math.round(br ? br[1] + 16 : groove + 0.4 * (bars - groove))); };
// For a key press it may go earlier: from 30% of its groove on.
export const outs = ({ an }, L) => { const from = Math.min(stayOf(an), an.groove + 0.3 * (an.bars - an.groove)); return exits(an, L).filter(o => o >= from); };
// Every option of a pair: for each length and each 32-bar stretch of a (counted from its stay bar, so that asked and unasked exits never share one) the best bars.
export function options(a, b, S) {
  const best = new Map(), stay = exits(a.an, 8).find(o => o >= stayOf(a.an)) ?? 0;
  for (const L of LENS) for (const o of outs(a, L)) for (const i of ins(b, L)) { const { score: v } = score(a, b, o, i, S[L]), k = `${L} ${Math.floor((o - stay) / 32)}`; if (!(best.get(k)?.[3] >= v)) best.set(k, [o, i, L, v]); }
  return [...best.values()];
}

// The drop mixes of a pair (breakSwap() in the engine): b's build runs, without its lows, under the end of a break of a, and b's drop, or its groove after a
// lowless start, lands where a's would have. For each break of a the best one, [out, in, bars to the drop, score]. b has 72+ bars left before its outro.
export function drops(a, b, S) {
  const long = ([s, e]) => e - s >= 8, { groove, cues } = b.an, to = [[0, groove], ...cues.breaks].filter(([s, e]) => long([s, e]) && e + 72 <= cues.outro);
  return a.an.cues.breaks.filter(x => long(x) && x[1] + 12 <= a.bars).flatMap(([s, e]) => {
    const all = to.flatMap(([u, v]) => BUILDS.filter(k => k <= Math.min(e - s, v - u)).map(k => { const { score: x, cost } = score(a, b, e - k, v - k, S[k]); return [e - k, v - k, k, cost.level > 0.3 || cost.low > 0.3 ? 0 : x - (u ? 0 : 12)]; }));   // its groove, not a drop of its own: 12 points less
    return all.length ? [all.reduce((p, q) => (q[3] > p[3] ? q : p))] : [];
  }).filter(o => o[3] >= CLEAN).map(o => [...o.slice(0, 3), Math.round(o[3])]);
}
const CLEAN = 65;

// What each record is like next to the others: e, its energy from 1 to 10 among the records it can meet; top, how loud and busy it is over 6 kHz, 0..1
// over the whole crate; knobs, the three of the style map that these numbers can tell (tempo; brightness, r = 0.6 with the styles' own points; hats,
// 0.4), spread over the crate as the styles' points are. The others (acid, pads, mood, swing, ...) could not be told apart honestly.
export function entries(R) {
  const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1), spread = v => { const m = mean(v), s = Math.sqrt(mean(v.map(x => (x - m) ** 2))) || 1; return [m, s]; }, z = v => { const [m, s] = spread(v); return v.map(x => Math.max(-2, Math.min(2, (x - m) / s))); };
  const beats = R.filter(t => !t.beatless), F = beats.map(t => {
    const g = [...t.lk.keys()].filter(b => db(t.lk[b]) > t.G - 3), lv = (...ix) => db(mean(g.map(b => ix.reduce((s, i) => s + t.p[b * 8 + i], 0)))) - t.G, per = k => mean(g.map(b => t[k][b]));
    return { bpm: t.bpm, bright: lv(4, 5) + lv(6, 7) / 2, low: lv(0, 1, 2), air: lv(7), on: per('on'), hat: per('hat') };
  }), Z = Object.fromEntries(Object.keys(F[0] || {}).map(k => [k, z(F.map(f => f[k]))]));
  // Tempo and brightness count full, bass half and density a quarter: on their own those two didn't follow the energy tags given by hand.
  const force = beats.map((_, i) => Z.bpm[i] + Z.bright[i] + Z.low[i] / 2 + Z.on[i] / 4), tops = beats.map((_, i) => Z.air[i] + Z.hat[i] / 2), below = (v, i, ix) => ix.reduce((s, j) => s + (v[j] < v[i] ? 1 : v[j] === v[i] ? 0.5 : 0), 0) / (ix.length || 1), every = [...beats.keys()];
  const knob = (k, zs) => { const [m, s] = spread(beats.map(t => (GENRES[t.genre] || GENRES.Techno)[k])); return zs.map(x => +Math.max(0, Math.min(1, m + s * x)).toFixed(2)); }, bright = knob('bright', Z.bright), hats = knob('hats', z(tops));
  return Object.fromEntries(R.map(t => {
    const i = beats.indexOf(t), others = every.filter(j => j !== i), meet = others.filter(j => shares(beats[j], t)), an = { bars: t.bars, first: +t.an.first.toFixed(4), phrase: t.an.phrase, stay: stayOf(t.an) };
    return [t.id, i < 0 ? { ...an, e: 1, top: 0, knobs: {} } : { ...an, e: +(1 + 9 * below(force, i, meet.length > 2 ? meet : others)).toFixed(1), top: +below(tops, i, others).toFixed(2), knobs: { bpm: +Math.max(0, Math.min(1, bpmKnob(t.bpm))).toFixed(3), bright: bright[i], hats: hats[i] } }];
  }));
}
// How far from in tune two whole records are, 0..1; null when one of them has too few notes to tell. The same both ways round.
export const misfit = (a, b) => (Math.min(a.lead, b.lead) < 0.1 ? null : clash(a.notes, b.notes, a, b));
export async function table(R) {
  const S = schedules(), D = {}, mixes = {}, land = {}; for (const k of BUILDS) D[k] = await S(k + TAIL, '', k);
  for (const b of R) { const s = {}; for (const L of LENS) s[L] = await S(L, b.genre); for (const a of R) if (meets(a, b)) { const d = drops(a, b, D); if (d.length) (land[a.id] ??= {})[b.id] = d; (mixes[a.id] ??= {})[b.id] = options(a, b, s).sort((x, y) => x[2] - y[2] || x[0] - y[0]).map(([o, i, L, v]) => [o, i, L, Math.max(0, Math.round(v))]); } }
  // tune: a line for each record, a digit (0 in tune, 9 not) for each one before it; '-': not known, or too far apart in tempo to be blended.
  const tracks = entries(R), order = Object.keys(tracks).map(id => R.find(t => t.id === id)), tune = order.map((a, i) => order.slice(0, i).map(b => { const v = a.beatless || b.beatless || Math.abs(a.bpm / b.bpm - 1) > 0.08 ? null : misfit(a, b); return v == null ? '-' : Math.round(9 * v); }).join(''));
  return { v: 1, tracks, mixes, drops: land, tune };
}

if (!isMainThread && workerData?.prep) {
  for (const t of workerData.prep) { const t0 = Date.now(); let said = ''; try { fs.writeFileSync(t.cache, JSON.stringify({ key: t.key, ...measure(t) })); } catch (e) { said = `left out, it can't be read: ${e.message.split('\n')[0]} `; } parentPort.postMessage(`${t.id} ${said}(${((Date.now() - t0) / 1000).toFixed(0)} s)`); }
} else if (process.argv[1] === import.meta.filename) {
  fs.mkdirSync(CACHE, { recursive: true });
  const all = crate(), todo = all.filter(t => !cached(t)).sort((a, b) => fs.statSync(path.join(CRATE, b.file)).size - fs.statSync(path.join(CRATE, a.file)).size), t0 = Date.now(); let done = 0;
  await Promise.all(Array.from({ length: Math.min(THREADS, todo.length) }, (_, i) => new Promise((ok, no) => { const w = new Worker(import.meta.filename, { workerData: { prep: todo.filter((_, j) => j % THREADS === i) } }); w.on('message', m => console.log(`${++done}/${todo.length} ${m}`)); w.on('error', no); w.on('exit', ok); })));
  const t1 = Date.now(), ms = all.flatMap(t => { const m = cached(t); return m ? [[t, m]] : []; }), T = await table(ms.map(([t, m]) => record(t, m))), n = Object.values(T.mixes).flatMap(Object.values); fs.writeFileSync(OUT, JSON.stringify(T)); fs.writeFileSync(FACTS, JSON.stringify(facts(ms)));
  for (const [t, m] of ms) if (m.an.bars < 48) console.log(`${t.id}: too short to mix (${m.an.bars} bars, 48 or more are needed), so the DJ leaves it out`);
  console.log(`${all.length} records, ${todo.length} measured in ${((t1 - t0) / 1000).toFixed(0)} s; ${n.length} pairs, ${n.flat().length} mixes scored in ${((Date.now() - t1) / 1000).toFixed(0)} s: ${path.relative(ROOT, OUT)}, ${(fs.statSync(OUT).size / 1e6).toFixed(2)} MB`);
}
