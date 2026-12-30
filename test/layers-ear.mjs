// Decks 3 and 4 measured: does a layer sit in the mix the way four/PLAN.md section 7 asks (tests 4 to 7)? And first: do the eight spoiled layers of test 8 fail?
//   node test/layers-ear.mjs selftest              made-up record and layers, Node alone, a few seconds
//   node test/layers-ear.mjs render <dir> [--pairs a:b[:16|32[:out bar]],...] [--seeds 1,2] [--lead 72] [--tail 12] [--made] [--spoiled]
//       the real engine and the real createLayers() in headless Chromium, one render per pair and seed -> <dir>/layers-ear.json, and matched
//       excerpts for listening: <dir>/<n>-a.wav and -b.wav, the same 24 s with and without layers at one loudness, in a hidden order (key in listen.json).
//       --lead, --tail: bars before and after the mix (a lift wants 32 bars of its own record first). --made: made-up clips instead of public/dj-layers.json.
//       --spoiled: three excerpts with a spoiled layer as well, to test the listener.
// One render holds both versions: the two records, deck 3 and deck 4 come out as separate tracks, so "without" is the same sound to the sample. That the
// engine does the same with and without layers is checked on its moves and events; a spoiled layer is the rendered one, broken afterwards.
// No keys, no paid calls. Exit code 1 when anything fails.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import http from 'node:http'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { renderPage, crate, feat, offset, wav } from './dj-check.mjs'; import { levels } from './mix-check.mjs'; import { lcg, BOOK } from './set-sim.mjs'; import { features, misfit } from '../prep.mjs'; import { kPower } from '../public/dj-sound.js';

const ROOT = path.join(import.meta.dirname, '..'), SR = 48000, PUB = path.join(ROOT, 'public'), argv = process.argv.slice(2), opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d), flag = k => argv.includes(k);
const FILM = ['slow-tide', 'glass-rivers', 'loose-change', 'elastic-hour', 'basement-loop', 'micro-bloom', 'velvet-shuffle', 'mirror-lake'];
export const LIMITS = { low: 0.3, hitMid: 5, hitWorst: 10, swing: 12, band: [1, 3], voice: 5, loud: { perc: 1, hook: 2, voice: 2 }, step: 1.5, harder: 1, limit: 3, peak: -1, notes: 0.25 };
const EDGE = [0, 3, 6, 8, 11, 17, 18, 21, 24];                        // the 24 bands of levels() in the 8 of prep.mjs, near enough
const db = p => 10 * Math.log10(p + 1e-12), r1 = x => (Number.isFinite(x) ? +x.toFixed(2) : null), mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1), pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(q * (s.length - 1))] : NaN; }, med = a => pct(a, 0.5);
const plus = (a, b, g = 1) => a.map((x, c) => x.map((v, i) => v + g * b[c][i])), cut = (x, a, z) => x.map(c => c.subarray(Math.max(0, Math.round(a * SR)), Math.max(0, Math.round(z * SR)))), power = x => mean(x.map(c => c.reduce((s, v) => s + v * v, 0) / (c.length || 1)));
const lufs = x => db(mean([...kPower({ sampleRate: SR, length: x[0].length, numberOfChannels: 2, getChannelData: c => x[c] })]) / (SR / 10));

// Under 120 Hz: a Butterworth low-pass of the 8th order.
function lowpass(x, hz = 120) {
  const y = Float64Array.from(x), w = 2 * Math.PI * hz / SR;
  for (const q of [0.5098, 0.6013, 0.9, 2.5629]) { const al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al, b = (1 - c) / 2 / a0, a1 = -2 * c / a0, a2 = (1 - al) / a0; for (let i = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0; i < y.length; i++) { const v = y[i], u = b * (v + 2 * x1 + x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = u; y[i] = u; } }
  return y;
}
// The page's own limiter, run here: what comes out, and how far it pulls down (dB) in every 32 samples.
const Limiter = (() => { let C; vm.runInNewContext(fs.readFileSync(path.join(PUB, 'dj-limiter-worklet.js'), 'utf8'), { sampleRate: SR, AudioWorkletProcessor: class {}, registerProcessor: (_, c) => { C = c; }, Math, Float64Array, Float32Array }); return C; })();
function limit(x) {
  const l = new Limiter(), n = x[0].length - x[0].length % 32, out = [new Float32Array(n), new Float32Array(n)], down = new Float32Array(n / 32);
  for (let i = 0; i < n; i += 32) { l.process([x.map(c => c.subarray(i, i + 32))], [out.map(c => c.subarray(i, i + 32))]); down[i / 32] = -20 * Math.log10(l.box[1].reduce((s, v) => s + v, 0) / l.B); }
  return { out, down };
}
// Power per ms, over hz (0: all of it).
function perMs(x, hz = 0) { const o = new Float32Array(Math.floor(x[0].length / 48)), a = Math.exp(-2 * Math.PI * hz / SR); for (const c of x) for (let k = 0, i = 0, l = 0, m = 0; k < o.length; k++) for (let j = 0; j < 48; j++, i++) { let v = c[i]; if (hz) { l = v + a * (l - v); v -= l; m = v + a * (m - v); v -= m; } o[k] += v * v; } return o; }
// The front of the strongest hit within 45 ms of bin k: where its rise crosses half, in ms from k. q: the peak over the floor before it.
function front(e, k, w = 45) {
  const at = i => { const j = Math.round(i); return (e[j - 1] || 0) + (e[j] || 0) + (e[j + 1] || 0); }, p = Array.from({ length: 2 * w + 1 }, (_, i) => at(k - w + i)); let pk = 0; p.forEach((v, i) => { if (v > p[pk]) pk = i; });
  let lo = pk; for (let i = pk; i >= 0; i--) if (p[i] < p[lo]) lo = i; const half = (p[pk] + p[lo]) / 2; let h = pk; while (h > lo && p[h - 1] >= half) h--;
  return { off: h - w - (h > lo ? (p[h] - half) / (p[h] - p[h - 1] || 1) : 0), q: p[pk] / (p[lo] + 1e-12), pk: p[pk] };
}

// ---------- the measures ----------
// x: { dry: [L, R], stems: { 3: [L, R], 4: [L, R] }, t: [the time of every bar line, s], bars: [{ id, tb, phrase }] (the lead record, its bar there, its phrase line), kinds: { 3: [kind per bar], 4: }, clips: [{ id, from }] played }
// The bars in which a deck sounds, in stretches: { deck, from, to }. A rest of up to 4 bars inside is part of the phrase. (A clip that opens with a silent bar would look like a late entry.)
export function visits({ stems, t }) {
  return [3, 4].flatMap(deck => {
    const p = t.slice(0, -1).map((a, b) => power(cut(stems[deck], a + 0.03, t[b + 1] - 0.03))), floor = 1e-6 * Math.max(...p), out = [];
    p.forEach((v, b) => { if (!(v > floor && v > 1e-11)) return; const l = out.at(-1); if (l && b - l.to <= 4) l.to = b + 1; else out.push({ deck, from: b, to: b + 1 }); }); return out;
  });
}
const TESTS = {
  source({ clips }, v, say) { for (const c of clips) if (borrowed(c.from)) say('clip ' + c.id + ' comes from a borrowed record'); },
  place({ bars, all }, v, say) {
    for (const [name, b] of [['enters', v.from], ['leaves', v.to]]) { const l = bars[b]; if (l && (((l.tb - l.phrase) % 8) + 8) % 8) say(name + ' at bar ' + l.tb + ' of ' + l.id + ', off its 8-bar lines (from ' + l.phrase + ')'); }
    if (v.deck === 4 && all.some(o => o.deck === 3 && o.from === v.from)) say('decks 3 and 4 start on the same bar');
  },
  low({ dry, stems, t }, v, say, m) {                                 // 4 bars at a time, where the records have a bass
    const ch = x => [...x, x[0].map((s, i) => (s + x[1][i]) / 2)].map(c => lowpass(c)), one = cut(dry, t[v.from], t[v.to]), a = ch(one), b = ch(plus(one, cut(stems[v.deck], t[v.from], t[v.to]))), pw = (c, i, j) => { let s = 0; for (let k = i; k < Math.min(j, c.length); k++) s += c[k] * c[k]; return s / (j - i); };
    const w = []; for (let k = v.from; k + 4 <= v.to; k += 4) w.push([k, k + 4].map(q => Math.round((t[q] - t[v.from]) * SR))); const st = c => ([i, j]) => pw(c[0], i, j) + pw(c[1], i, j), mo = c => ([i, j]) => pw(c[2], i, j), full = med(w.map(st(a)));
    const d = w.filter(x => st(a)(x) > full / 100).map(x => [db(st(b)(x)) - db(st(a)(x)), db(mo(b)(x)) - db(mo(a)(x))]), worst = i => d.reduce((s, y) => (Math.abs(y[i]) > Math.abs(s) ? y[i] : s), 0);
    m.low = [r1(worst(0)), r1(worst(1))]; if (!d.length) say('no bass in the records to compare with'); for (const [i, n] of ['stereo', 'mono'].entries()) if (Math.abs(worst(i)) > LIMITS.low) say(worst(i).toFixed(2) + ' dB under 120 Hz in ' + n);
  },
  hits({ dry, stems, t, bars }, v, say, m) {                          // the layer's main hits against the lead's kick; its off sixteenths against the lead's swing, by the wider limit of layers.mjs
    const [a, z] = [Math.max(0, v.from - 1), Math.min(t.length - 1, v.to + 1)], t0 = Math.max(0, t[a] - 0.2), one = cut(dry, t0, t[z]), clk = feat(...one, SR).clk, hf = perMs(one, 6000), own = perMs(cut(stems[v.deck], t0, t[z] + 0.2));
    const at = (b, s) => t[b] + (t[b + 1] - t[b]) * s / 16 - t0, near = b => { const f = Math.max(a, Math.min(z - 4, b - 2)), T = t.slice(f, f + 5).map(s => s - t0), beats = T.slice(0, -1).flatMap((s, i) => [0, 1, 2, 3].map(q => [s + (T[i + 1] - s) * q / 4])), k = offset(clk, beats, T[0], T[4] + 1), kick = k.q >= 3 && k.steady ? k.off : 0;
      const sum = new Float32Array(121); let n = 0; for (let q = f; q < f + 4; q++) for (let s = 1; s < 16; s += 2) { const c = Math.round(at(q, s) * 1000); for (let d = -60; d <= 60; d++) sum[d + 60] += hf[c + d] || 0; n++; } const h = front(sum, 60, 40), said = CRATE()[bars[b]?.id]?.measured?.sig?.swing;
      return { kick, swing: h.q >= 3 ? h.off - kick : ((said ?? 50) - 50) / 200 * (T[1] - T[0]) * 250 }; };
    const at16 = b => { const l = near(b), h = Array.from({ length: 16 }, (_, s) => { const c = at(b, s) * 1000, f = front(own, c); return { ...f, odd: s % 2, off: f.off + Math.round(c) - c - l.kick, lead: l.swing }; }), top = Math.max(...h.map(x => x.pk)); return h.filter(x => x.q >= 4 && x.pk >= 0.03 * top).map(x => ({ ...x, main: x.pk >= 0.15 * top })); };
    // Its own swing, over the whole visit: its off sixteenths against its eighths, so that a loop that only plays off sixteenths can still be found late. Too few eighths: the lead's.
    const every = Array.from({ length: v.to - v.from }, (_, i) => at16(v.from + i)), [e, o] = [0, 1].map(k => every.flat().filter(x => x.odd === k).map(x => x.off)), swing = e.length > 7 && o.length > 7 ? med(o) - med(e) : null;
    m.hits = {}; for (const [name, i] of [['first', 0], ['last', every.length - 1]]) { const l = every[i].filter(x => x.main), d = l.map(x => x.off - (x.odd ? swing ?? x.lead : 0)), mid = med(d), worst = pct(d.map(Math.abs), 0.9), apart = swing == null || !l.some(x => x.odd) ? 0 : swing - l[0].lead; m.hits[name] = [d.length, r1(mid), r1(worst), r1(apart)]; if (Math.abs(apart) > LIMITS.swing) say('its off sixteenths ' + apart.toFixed(1) + ' ms from where the lead has them, in the ' + name + ' bar'); if (d.length < 3) { m.hits[name].push('too few hits to time'); continue; }
      if (Math.abs(mid) > LIMITS.hitMid || worst > LIMITS.hitWorst) say('hits of the ' + name + ' bar ' + mid.toFixed(1) + ' ms from the lead, the worst tenth ' + worst.toFixed(1)); }
  },
  level(x, v, say, m) {                                               // its own band and loudness where it is fully up; the way in and out with everything that sounds
    const { dry, stems, t, all } = x, edge = v.to - v.from > 8 ? 4 : 0, B = Array.from({ length: v.to - v.from }, (_, i) => v.from + i), own = b => cut(stems[v.deck], t[b], t[b + 1]), rec = b => cut(dry, t[b], t[b + 1]), hold = B.filter(b => b >= v.from + edge && b < v.to - edge), kind = v.kind;
    const mono = c => c[0].map((s, i) => (s + c[1][i]) / 2), [i, j] = [hold[0], hold.at(-1) + 1], e = [0, t[j] - t[i]], d = cut(dry, t[i], t[j]), l = cut(stems[v.deck], t[i], t[j]), w = plus(d, l), S = [l, d, w].map(c => levels(mono(c), e).s[0]);
    const tri = (s, k) => s.slice(EDGE[k], EDGE[k + 1]).reduce((p, q) => p + q, 0), Q = [...Array(8).keys()], top = Math.max(...Q.map(k => tri(S[0], k))), rise = k => db(tri(S[2], k)) - db(tri(S[1], k)), k = Q.filter(k => tri(S[0], k) > top / 10).reduce((a, b) => (rise(b) > rise(a) ? b : a));   // as in layers.mjs: of the bands it is strong in, the one it lifts most
    m.band = r1(rise(k)); m.hz = [0, 1].map(i => Math.round(30 * 400 ** (EDGE[k + i] / 24))); m.under = r1(med(hold.map(b => lufs(rec(b)) - lufs(own(b)))));
    const both = b => plus(plus(rec(b), cut(stems[3], t[b], t[b + 1])), cut(stems[4], t[b], t[b + 1])), up = b => lufs(kind === 'perc' ? plus(rec(b), own(b)) : both(b)) - lufs(rec(b)); m.loud = r1(med(hold.map(up)));
    const gain = b => (b >= 0 && b + 1 < t.length ? lufs(both(b)) - lufs(rec(b)) : 0), step = b => gain(b) - gain(b - 1); m.steps = [r1(step(v.from)), r1(step(v.to))];
    if (m.band < LIMITS.band[0] || m.band > (kind === 'voice' ? LIMITS.voice : LIMITS.band[1])) say('its band (' + m.hz.join('-') + ' Hz) rises ' + m.band + ' dB, not ' + LIMITS.band.join(' to ')); if (m.loud > LIMITS.loud[kind]) say(m.loud + ' LU louder'); for (const [q, n] of [['entry', 0], ['exit', 1]]) if (Math.abs(m.steps[n]) > LIMITS.step) say('a step of ' + m.steps[n] + ' LU at its ' + q);
  },
  notes({ dry, stems, t }, v, say, m) {                               // the notes of the phrase against those of the records under it
    if (v.deck !== 4) return; const bars = v.to - v.from, g = { bpm: 240 * bars / (t[v.to] - t[v.from]), first: 0, phrase: 0, bars }, [a, b] = [dry, stems[4]].map(x => { const f = features(...cut(x, t[v.from], t[v.to]), g), o = new Float64Array(36), top = Math.max(...f.ton); f.ch.forEach((c, i) => c.forEach((n, j) => { o[j] += n * 10 ** ((f.ton[i] - top) / 20); })); return o; });
    if (!a.some(Boolean) || !b.some(Boolean)) return say('no notes to compare: unknown counts as no'); m.notes = r1(misfit({ lead: 1, notes: a, bpm: 1 }, { lead: 1, notes: b, bpm: 1 })); if (m.notes > LIMITS.notes) say('notes clash ' + m.notes);
  },
  limiter({ dry, stems, t }, v, say, m) {
    const [a, z] = [t[v.from], t[v.to]], d = cut(dry, a, z), [one, two] = [d, plus(plus(d, cut(stems[3], a, z)), cut(stems[4], a, z))].map(limit), per = 1500, top = (x, k) => { let s = 0; for (let i = k; i < k + per && i < x.length; i++) s = Math.max(s, x[i]); return s; };   // 1500 x 32 samples: 1 s
    let more = 0, most = 0, was = 0; for (let k = 0; k < one.down.length; k += per) { const p = top(one.down, k), q = top(two.down, k); more = Math.max(more, q - p); most = Math.max(most, q); was = Math.max(was, p); } const tp = 20 * Math.log10(feat(...two.out, SR, true).tp); m.limiter = { harder: r1(more), most: r1(most), without: r1(was), peak: r1(tp) };
    if (more > LIMITS.harder) say('the limiter works ' + more.toFixed(1) + ' dB harder'); if (most > LIMITS.limit) say('the limiter pulls down ' + most.toFixed(1) + ' dB (' + was.toFixed(1) + ' without layers)'); if (tp > LIMITS.peak + 0.05) say('true peak ' + tp.toFixed(2) + ' dBTP');
  },
};
let kept; const CRATE = () => (kept ??= crate()), borrowed = from => { const id = String(from?.id ?? from?.record ?? from).split(/[:@]/)[0], r = CRATE()[id]; return !r || 'credit' in r; };   // not in the crate: not ours either
// [{ deck, from, to, kind, low, hits, ... , fails: { test: [why] } }]; only: the tests to run.
export function judge(x, only = Object.keys(TESTS)) {
  x.all ??= visits(x); return x.all.map(v => { const m = { ...v, kind: v.kind ?? x.kinds[v.deck][v.from + 1] ?? x.kinds[v.deck][v.from] ?? (v.deck === 3 ? 'perc' : 'hook') }, fails = {}; for (const k of only) TESTS[k]({ ...x }, { ...m }, why => (fails[k] ??= []).push(why), m); return { ...m, fails }; });
}

// ---------- test 8: the same layers, spoiled ----------
const map = (x, f) => ({ ...x, all: undefined, stems: { 3: f(x.stems[3], 3), 4: f(x.stems[4], 4) } }), move = (c, n) => { const o = new Float32Array(c.length); o.set(c.subarray(0, c.length - n), n); return o; };
const read = (c, p) => { const i = Math.floor(p), f = p - i; return (c[i] || 0) * (1 - f) + (c[i + 1] || 0) * f; };
const SPOIL = {                                                     // name: [the test that has to notice, the deck it is about (0: any), how]
  '15 ms late': ['hits', 0, x => map(x, s => s.map(c => move(c, 0.015 * SR)))],
  'high-pass missing': ['low', 0, x => { const low = x.dry.map(c => Float32Array.from(lowpass(c))); return map(x, (s, d) => { const all = x.all.filter(v => v.deck === d), on = i => all.some(v => i >= x.t[v.from] * SR && i < x.t[v.to] * SR); return s.map((c, q) => c.map((v, i) => v + (on(i) ? 0.316 * low[q][i] : 0))); }); }],   // a loop off a record keeps the record's lows, 10 dB down
  '6 dB too loud': ['level', 0, x => map(x, s => s.map(c => c.map(v => 2 * v)))],
  '12 dB too quiet': ['level', 0, x => map(x, s => s.map(c => c.map(v => v / 4)))],
  'a semitone up': ['notes', 4, x => map(x, (s, d) => (d === 3 ? s : s.map(c => { const o = new Float32Array(c.length), n = 5760, r = 2 ** (1 / 12); for (let i = 0; i < o.length; i++) { const k = i % n, w = k / n; o[i] = (1 - w) * read(c, i - k + k * r) + w * read(c, i - k + n + (k - n) * r); } return o; })))],   // two heads of 120 ms, the way old pitch shifters do it
  'swung over straight': ['hits', 3, x => map(x, (s, d) => (d === 4 ? s : s.map(c => { const o = new Float32Array(c.length); for (let b = 0; b + 1 < x.t.length; b++) { const a = x.t[b] * SR, n = (x.t[b + 1] * SR - a) / 8; for (let i = Math.ceil(a); i < x.t[b + 1] * SR; i++) { const e = Math.floor((i - a) / n), u = (i - a) / n - e; o[i] = read(c, a + n * (e + (u < 0.66 ? u / 1.32 : 0.5 + (u - 0.66) / 0.68))); } } return o; })))],
  'entry 4 bars off': ['place', 0, x => map(x, s => s.map(c => move(c, Math.round((x.t[4] - x.t[0]) * SR))))],
  'an ND source': ['source', 0, x => ({ ...x, clips: x.clips.map(c => ({ ...c, from: Object.keys(CRATE()).find(id => CRATE()[id].credit) })) })],
};
// Every spoiled version has to fail the test it is made for, on every visit it touches. (kinds go by bar, so a moved layer keeps the kind of the visit it was.)
export function spoiled(x) {
  x.all ??= visits(x); const kind = d => judge(x, []).find(v => v.deck === d)?.kind;
  return Object.fromEntries(Object.entries(SPOIL).map(([name, [test, deck, how]]) => { const now = x.all.filter(v => !deck || v.deck === deck); if (!now.length) return [name, 'no such layer here']; if (judge({ ...x, all: now }, [test]).some(v => v.fails[test])) return [name, 'fails that test as it is']; const y = how(x); y.kinds = { 3: Array(x.t.length).fill(kind(3)), 4: Array(x.t.length).fill(kind(4)) }; const l = judge(y, [test]).filter(v => !deck || v.deck === deck); return [name, l.length > 0 && l.every(v => v.fails[test])]; }));
}

// ---------- made-up sound ----------
const RATE = 125, BAR = 240 / RATE, note = n => 440 * 2 ** ((n - 69) / 12);
// A straight record in G minor, as most of the film's are: kick, off-beat bass, hats, a pad. And an 8-bar shaker and an 8-bar phrase that belong to it.
function made(bars, seed = 1) {
  const rnd = lcg(seed * 7919 + 17), noise = () => 2 * rnd() - 1, blank = n => new Float32Array(Math.round(n * BAR * SR)), rec = blank(bars), perc = blank(8), hook = blank(8), six = BAR / 16 * SR;
  const hit = (o, at, secs, f) => { const a = Math.round(at); for (let i = 0; i < secs * SR && a + i < o.length; i++) o[a + i] += f(i / SR) * Math.min(1, i / 24); }, hiss = (o, at, g, tau) => { let l = 0; hit(o, at, 6 * tau, s => { const v = noise(); l += 0.55 * (v - l); return g * (v - l) * Math.exp(-s / tau); }); };
  for (let k = 0; k < 16 * bars; k++) { const at = k * six; if (k % 4 === 0) { hit(rec, at, 0.25, s => 0.5 * Math.sin(2 * Math.PI * (50 * s + 4 * (1 - Math.exp(-s / 0.02)))) * Math.exp(-s / 0.09)); hiss(rec, at, 0.35, 0.003); } if (k % 4 === 2) { hit(rec, at, 0.2, s => 0.22 * Math.sin(2 * Math.PI * note(31) * s) * Math.exp(-s / 0.12)); hiss(rec, at, 0.12, 0.03); } if (k % 2) hiss(rec, at, 0.06, 0.012); }
  for (let b = 0; b < bars; b++) for (const n of [55, 58, 62, 67]) hit(rec, 16 * b * six, BAR, s => 0.035 * (Math.sin(2 * Math.PI * note(n) * s) + 0.5 * Math.sin(4 * Math.PI * note(n) * s)) * Math.min(1, s / 0.05, (BAR - s) / 0.05));
  for (let k = 0; k < 128; k++) { hiss(perc, k * six, k % 4 === 2 ? 0.2 : 0.12, 0.02); if (k % 2 === 0) { const n = [67, 70, 74, 79, 74, 70, 67, 62][k / 2 % 8]; hit(hook, k * six, 0.22, s => 0.2 * (Math.sin(2 * Math.PI * note(n) * s) + 0.3 * Math.sin(4 * Math.PI * note(n) * s)) * Math.exp(-s / 0.09)); } }
  return { rec, perc, hook };
}
const STEPS = [-24, -18, -12, -6, 0].map(v => 10 ** (v / 20));
export function selftest() {
  const n = 32, { rec, perc, hook } = made(n), t = Array.from({ length: n + 1 }, (_, b) => b * BAR), two = x => [x, Float32Array.from(x)];
  const lay = (clip, from, to, g, fade) => { const o = new Float32Array(rec.length), w = Math.round(BAR * SR); for (let i = from * w; i < to * w; i++) { const p = i / w - from, q = to - from - p, e = Math.min(fade ? p : 9, fade ? q : 9), k = Math.min(3, Math.floor(e)); o[i] = g * clip[(i - from * w) % clip.length] * (e >= 4 ? 1 : STEPS[k] + (STEPS[k + 1] - STEPS[k]) * (e - k)); } return two(o); };
  const own = Object.keys(CRATE()).find(id => !borrowed(id)), x = { dry: two(rec), stems: { 3: lay(perc, 8, 24, 0.6, true), 4: lay(hook, 16, 24, 0.35, false) }, t, bars: t.map((_, b) => ({ id: 'made', tb: b, phrase: 0 })), kinds: { 3: Array(n).fill('perc'), 4: Array(n).fill('hook') }, clips: [{ id: 'shaker', from: own }] };
  const good = judge(x); for (const v of good) console.log(tell(v)); assert.deepEqual(good.map(v => [v.deck, v.from, v.to, v.fails]), [[3, 8, 24, {}], [4, 16, 24, {}]], 'layers that fit have to pass');
  const bad = spoiled(x); for (const [k, v] of Object.entries(bad)) console.log(v ? 'noticed    ' : 'NOT NOTICED', k); assert.ok(Object.values(bad).every(v => v === true)); console.log('ok');
}
const tell = v => 'deck ' + v.deck + ' ' + v.kind + ', bars ' + v.from + '-' + v.to + ': ' + (Object.keys(v.fails).length ? 'FAIL ' + Object.values(v.fails).flat().join('; ') : 'pass') + ' ' + JSON.stringify(Object.fromEntries(['low', 'hits', 'band', 'hz', 'under', 'loud', 'steps', 'notes', 'limiter'].map(k => [k, v[k]])));

// ---------- the render ----------
// In the page. J: { a, b, opt: [out, in, L], start, seed, persona, secs, clips: made-up ones or null }. The lead starts at its bar "start", and the pair's table holds the one mix asked for (as in mix-check.mjs).
// Each deck gets a createLayers() of its own, with the same random numbers and the other deck's clips silent, so that both make the same choices and each can be heard alone.
async function inPage(J) {
  const [E, M, records, mixes] = await Promise.all([import('/dj-engine.js'), import('/dj-mixes.js'), ...['/dj-records.json', '/dj-mixes.json'].map(u => fetch(u).then(r => r.json()))]), sr = 48000, lcg = s => () => (s = (s * 16807) % 2147483647) / 2147483647, tick = () => new Promise(r => setTimeout(r));
  const book = M.openBook(mixes), json = J.clips ? J.made : await fetch('/dj-layers.json').then(r => r.json()), decode = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return new OfflineAudioContext(2, sr, sr).decodeAudioData(await r.arrayBuffer()); };
  const track = m => { const t = { ...m, size: records.records[m.id].size, mtimeMs: records.records[m.id].mtime, bpm: records.records[m.id].bpm, point: E.GENRES[m.genre], url: '/crate/' + encodeURIComponent(m.file), own: !m.title }; M.dress([t], records); return t; };
  const mute = c => { const b = new AudioBuffer({ length: Math.round(8 * 240 / c.bpm * sr) + 1440, numberOfChannels: 2, sampleRate: sr }); return b; }, pcm = new Map(), sound = async c => { if (!pcm.has(c.file)) pcm.set(c.file, J.clips ? (() => { const s = atob(J.clips[c.file]), u = Uint8Array.from(s, x => x.charCodeAt(0)), x = new Float32Array(u.buffer), b = mute(c); b.copyToChannel(x, 0); b.copyToChannel(x, 1); return b; })() : decode('/' + c.file)); return pcm.get(c.file); };
  async function play(secs, layered) {                               // secs 0: the engine alone, without sound
    const ctx = new OfflineAudioContext(secs ? 8 : 2, sr * (secs || 1), sr), bars = []; let eng, L = []; const { createLayers } = layered ? await import('/dj-layers.js') : {};
    eng = await E.createDecks(ctx, { persona: J.persona, book: { ...book, options: () => [[...J.opt, 100]], drops: () => [] }, rnd: lcg(J.seed * 7919 + 17), load: t => (secs ? decode(t.url) : new AudioBuffer({ length: sr, numberOfChannels: 2, sampleRate: sr })),
      onBar(bar, T) { for (const l of L) l.bar(bar, T); const D = eng._decks.find(d => d.track === eng.lead); bars.push({ bar, T, id: D.track.id, tb: bar - D.offset / 4, phrase: D.track.an.phrase, both: eng._decks[1].playing, L: eng.aux.mix?.L }); } });
    if (secs) {
      const to = (node, c) => { const s = ctx.createChannelSplitter(2); node.connect(s); s.connect(all, 0, c); s.connect(all, 1, c + 1); }, all = ctx.createChannelMerger(8); ctx.destination.channelInterpretation = 'discrete'; all.connect(ctx.destination); to(eng.aux.input, 6);
      if (layered) L = [3, 4].map((deck, i) => { const bus = ctx.createGain(); bus.channelCount = 2; bus.channelCountMode = 'explicit'; bus.connect(eng.aux.input); to(bus, 2 + 2 * i); const coat = new Proxy(eng, { get: (e, k) => (k === 'aux' ? { ...e.aux, input: bus } : e[k]) }); return createLayers(ctx, coat, json, { rnd: lcg(J.seed * 7919 + 18), load: async c => (c.deck === deck ? sound(c) : mute(c)) }); });
    }
    const e0 = eng.start.bind(eng), a = track(J.a), b = track(J.b), en = a.an.energy; en.findIndex = () => J.start; await e0(a); delete en.findIndex; eng._decks[0].cameIn = J.start; await eng.cue(b);
    const until = secs || 700; let mix = null; for (let s = 1.5; s < until - 1 && (secs || !mix || eng.mixing); s += 0.5) { eng.run(s); await tick(); await tick(); const m = eng.mixing; if (m && !mix) mix = { T: s }; if (mix && !m) mix.end ??= s; }
    const moves = []; const seen = new Set(); for (let s = 0; s < until; s += 2) for (const m of eng.moves(s)) { const k = [m.deck, m.what, (m.at + s).toFixed(3), m.dur.toFixed(3), m.to].join(' '); if (!seen.has(k)) { seen.add(k); moves.push(k); } }
    const text = t => JSON.stringify([eng.events.filter(e => e.at < t), moves.filter(m => +m.split(' ')[2] < t).sort()]); return { ctx, eng, bars, mix, text, visits: L[0]?.visits ?? [] };
  }
  const alone = await play(0, false); if (!alone.mix?.end) return { failed: 'no mix' }; const bar = 240 / alone.eng.beat(alone.mix.end).bpm, secs = Math.ceil(alone.mix.end + J.tail * bar);
  const r = await play(secs, true), out = globalThis.__pcm = await r.ctx.startRendering(), t = alone.mix.end - 2; let apart = null;
  if (J.twice) { const p = await (await play(secs, false)).ctx.startRendering(); apart = 0; for (const c of [6, 7]) { const [w, a, b, d] = [out.getChannelData(c), out.getChannelData(c - 4), out.getChannelData(c - 2), p.getChannelData(c)]; for (let i = 0; i < w.length; i++) apart = Math.max(apart, Math.abs(w[i] - a[i] - b[i] - d[i])); } }   // the two records with layers taken off again, against a render that never had any
  return { secs, Q: r.bars.findIndex(b => b.both), end: alone.mix.end, bars: r.bars.filter(b => b.T < secs - 0.1), visits: r.visits.map(v => ({ deck: v.deck, id: v.id, kind: v.clip.kind, clip: { id: v.id, from: v.clip.from }, why: v.why, from: v.from / 4, to: Math.min(v.to, v.cut ?? Infinity) / 4 })), same: r.text(t) === alone.text(t), apart };
}
async function pull(page, secs) {                                    // 8 tracks of 48 kHz floats, 10 s at a time
  const n = Math.floor(secs * SR), out = Array.from({ length: 8 }, () => new Float32Array(n));
  for (let c = 0; c < 8; c++) for (let i = 0; i < n; i += 10 * SR) { const b = Buffer.from(await page.evaluate(([c, i, n]) => { const u = new Uint8Array(globalThis.__pcm.getChannelData(c).slice(i, i + n).buffer); let s = ''; for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode(...u.subarray(k, k + 0x8000)); return btoa(s); }, [c, i, Math.min(10 * SR, n - i)]), 'base64'); out[c].set(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), i); }
  return out;
}

const inPageCall = ([src, J]) => (0, eval)('(' + src + ')')(J);
// A browser on a small server of the files here (a free port, this machine only): the page gets its worklets that way, which an intercepted request does not give it.
async function open() {
  const server = http.createServer((q, s) => { const u = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(u.startsWith('/crate/') ? ROOT : PUB, u), ok = u === '/' || fs.existsSync(f); s.writeHead(ok ? 200 : 404, { 'content-type': u === '/' ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'audio/flac', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }); if (u === '/' || !ok) s.end('<!doctype html>'); else fs.createReadStream(f).pipe(s); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); const p = await renderPage('http://localhost:' + server.address().port + '/'); return { ...p, close: async () => { await p.browser.close(); server.close(); } };
}
const gaming = () => { try { execFileSync('pgrep', ['-x', 'dota2']); return true; } catch { return false; } }, b64 = x => Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('base64');
// The best prepared mix of a pair (of L bars, or leaving at bar out, if asked for), if there is one after the 48 bars without layers and the 8 of the glue.
const mixOf = (a, b, L, out) => { const l = BOOK.options(a, b).filter(o => (!L || o[2] === L) && (!out || o[0] === out)), roomy = l.filter(o => o[0] >= 56); return (roomy.length ? roomy : l).reduce((p, o) => (p && p[3] >= o[3] ? p : o), null); };
// Made-up clips, and a table that lets them play anywhere over these two records.
function madeUp(ids) { const { perc, hook } = made(8), facts = JSON.parse(fs.readFileSync(path.join(PUB, 'dj-records.json'))).records, tail = x => { const o = new Float32Array(x.length + 1440); o.set(x); o.set(x.subarray(0, 1440), x.length); return o; }, own = Object.keys(CRATE()).find(id => !borrowed(id));
  const clips = { shaker: { file: 'shaker', deck: 3, kind: 'perc', word: 'Shaker', bpm: RATE, from: own }, tune: { file: 'tune', deck: 4, kind: 'hook', word: 'Melody', bpm: RATE, from: own } }, fits = Object.fromEntries(ids.map(id => { const { an } = facts[id], at = []; for (let b = an.phrase; b + 8 <= an.bars; b += 4) at.push(b); return [id, { first: an.first, bars: an.bars, clips: { shaker: { g: 2.4, at }, tune: { g: 0.5, at } } }]; })); return { sound: { shaker: b64(tail(perc)), tune: b64(tail(hook)) }, json: { v: 1, clips, fits } }; }
function excerpts(x, dir, name, list, broken) {
  const bar = b => x.t[Math.max(0, Math.min(x.t.length - 1, Math.round(b)))], save = (what, y) => {
    for (const v of x.all.filter(v => !(what && v.deck === 3 && x.all.some(o => o.deck === 4)))) {
      const blend = x.Q >= 0 && v.from < x.S && v.to > x.S, a = Math.max(0, v.deck === 4 ? bar(v.from - 2) : blend ? bar(x.S - 6) : bar(v.from + 1)), pad = 1, z = a + 24, [one, two] = [x.dry, plus(plus(cut(x.dry, a - pad, z), cut(y.stems[3], a - pad, z)), cut(y.stems[4], a - pad, z))].map((s, i) => cut(limit(i ? s : cut(s, a - pad, z)).out, a < pad ? a : pad, 99)), d = lufs(two) - lufs(one), g = [10 ** (Math.min(0, d) / 20), 10 ** (Math.min(0, -d) / 20)], n = list.length + 1, order = Math.random() < 0.5 ? [0, 1] : [1, 0];   // the louder one comes down to the other
      order.forEach((k, i) => { const s = [one, two][k], o = new Int16Array(2 * s[0].length); for (let j = 0; j < o.length; j++) o[j] = Math.max(-1, Math.min(1, s[j % 2][j >> 1] * g[k])) * 32767; wav(b64(o), path.join(dir, n + '-' + 'ab'[i] + '.wav'), SR, 2); });
      list.push({ n, mix: name, layers: order[0] ? 'a' : 'b', move: v.why, clip: v.id, spoiled: what ?? null, from: r1(a), louder: r1(d) }); if (what) break;
    } };
  save(null, x); for (const k of broken) if (SPOIL[k][1] !== 4 || x.all.some(v => v.deck === 4)) save(k, SPOIL[k][2](x));
}
async function render(dir) {
  fs.mkdirSync(dir, { recursive: true }); const pairs = opt('--pairs', FILM.slice(1).map((b, i) => FILM[i] + ':' + b).join(',')).split(',').map(s => s.split(':')), seeds = opt('--seeds', '1').split(',').map(Number), lead = +opt('--lead', 72), tail = +opt('--tail', 12), out = [], list = []; let bad = 0, none = 0, first = true;
  for (const [a, b, L, at] of pairs) for (const seed of seeds) {
    while (gaming()) await new Promise(r => setTimeout(r, 30000)); const name = a + ' > ' + b + ', seed ' + seed, o = mixOf(a, b, +L, +at); if (!CRATE()[a] || !CRATE()[b] || !o) { bad++; console.log(name + ': FAIL no prepared mix for this pair'); continue; }
    const m = flag('--made') ? madeUp([a, b]) : null, { page, errors, close } = await open();
    try {
      const r = await page.evaluate(inPageCall, [inPage.toString(), { a: CRATE()[a], b: CRATE()[b], opt: o.slice(0, 3), start: Math.max(0, o[0] - lead), seed, persona: opt('--persona', 'general'), tail, twice: first, clips: m?.sound, made: m?.json }]); if (r.failed) { bad++; console.log(name + ': FAIL ' + r.failed, errors[0] ?? ''); continue; }
      const pcm = await pull(page, r.secs), stems = { 3: [pcm[2], pcm[3]], 4: [pcm[4], pcm[5]] }, dry = [0, 1].map(c => pcm[6 + c].map((v, i) => v - pcm[2 + c][i] - pcm[4 + c][i])), t = r.bars.map(x => x.T), heard = limit([pcm[6], pcm[7]]).out, why = []; first = false;
      const x = { dry, stems, t, bars: r.bars, Q: r.Q, S: r.Q + r.bars[r.Q].L / 2, kinds: { 3: [], 4: [] }, clips: r.visits.map(v => v.clip) }; for (const v of r.visits) for (let b = v.from; b < v.to; b++) x.kinds[v.deck][b] = v.kind;
      x.all = visits(x).map(h => { const v = r.visits.find(v => v.deck === h.deck && v.from <= h.from && v.to >= h.from) ?? {}; if (h.from - v.from > 2 || v.to - h.to > 2 || h.to > v.to || !v.id) why.push('deck ' + h.deck + ' heard in bars ' + h.from + '-' + h.to + ', meant to be ' + v.from + '-' + v.to); return { ...h, from: v.from ?? h.from, to: v.to ?? h.to, why: v.why, id: v.id }; });   // what was heard has to be what was meant; a rest at its start or end is still the phrase
      if (x.all.length < r.visits.filter(v => v.from < t.length - 1).length) why.push('a layer was started but not heard');
      if (!r.same) why.push('the engine mixes differently with layers'); if (r.apart > 1e-4) why.push('the records sound different with layers: ' + r.apart); const off = Math.max(...heard.map((c, k) => c.reduce((s, v, i) => Math.max(s, Math.abs(v - pcm[k][i])), 0))); if (off > 1e-3) why.push('the limiter here is not the one in the page: ' + off.toFixed(4)); why.push(...errors.slice(0, 2)); if (!x.all.length) none++;
      const v = judge(x), sp = x.all.length ? spoiled(x) : {}, deaf = Object.keys(sp).filter(k => sp[k] === false); if (deaf.length) why.push('spoiled layers not noticed: ' + deaf.join(', '));
      excerpts(x, dir, name, list, flag('--spoiled') ? ['15 ms late', 'a semitone up', 'entry 4 bars off'] : []); if (why.length || v.some(q => Object.keys(q.fails).length)) bad++;
      const q = r.bars[r.Q], left = Math.round(r.bars[r.Q - 1].tb + 1), as = left === o[0] && q.L === o[2] ? '' : ' (the engine would not leave at ' + o[0] + ' for ' + o[2] + ')'; console.log(name + ', mix of ' + q.L + ' bars at bar ' + r.Q + ', bar ' + left + ' of ' + a + as + (r.apart == null ? '' : ', records alone apart by ' + r.apart.toExponential(1)) + (why.length ? ': FAIL ' + why.join('; ') : '') + (x.all.length ? '' : ': no layer played, nothing to judge')); for (const q of v) console.log('  ' + tell(q)); out.push({ name, a, b, seed, asked: o, left, L: q.L, Q: r.Q, S: x.S, why, visits: v, spoiled: sp, clips: x.clips });
    } finally { await close(); }
    fs.writeFileSync(path.join(dir, 'layers-ear.json'), JSON.stringify(out, null, 1)); fs.writeFileSync(path.join(dir, 'listen.json'), JSON.stringify(list, null, 1));
  }
  const n = pairs.length * seeds.length; console.log(bad + ' of ' + n + ' mixes fail, ' + none + ' had no layer'); process.exitCode = bad || none === n ? 1 : 0;
}
if (process.argv[1] === import.meta.filename) { if (argv[0] === 'selftest') selftest(); else if (argv[0] === 'render' && argv[1]) await render(path.resolve(argv[1])); else { console.log('usage: node test/layers-ear.mjs selftest | render <dir>'); process.exitCode = 2; } }
