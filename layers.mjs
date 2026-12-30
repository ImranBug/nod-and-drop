// Decks 3 and 4's clips: cuts 8-bar loops, melodies and voices from our own records and works out, before any set, which clip fits over which bars
// of which record and how loud. Writes public/loops/*.flac and public/dj-layers.json (played by public/dj-layers.js). Nothing here runs while music plays.
//   node layers.mjs stems [id...]   takes the records in PICKS (or the ones named) apart into data/stems/<id>/{drums,bass,other,vocals}.flac. Needs Demucs
//                                   (pypi.org/project/demucs, not a part of the app): DEMUCS=/path/to/demucs node layers.mjs stems (DEMUCS_ARGS='-d mps' on a Mac)
//   node layers.mjs scan [id...]    measures every 8-bar stretch of those records and prints the best ones: where PICKS come from
//   node layers.mjs                 cuts PICKS, drops what fails a gate, approves each clip against every record (npm run prep has to have run)
//   node layers.mjs check           reads the result back and fails on anything that breaks a rule
// Sources are only records without a credit (made for this project), so the clips may go anywhere.
// dj-layers.json: { v: 1, clips: { id: { file, deck: 3|4, kind: 'perc'|'hook'|'voice', word, bpm, from, bar } }, fits: { recordId: { first, bars, clips: { clipId: { g, at } } } } }
//   file: in public/. from, bar: the record and bar it was cut from. g: the gain (a factor, not dB) into the master, where a record already has its trim.
//   at: the record's bars where the clip's 8 bars may start. mix: 1: its swing is 8 to 12 ms off this record's, so only through a mix, never over the record alone.
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { crate, decode, features, record, misfit, db, pw } from './prep.mjs'; import { kickFront } from './public/dj-sound.js'; import { feat } from './test/dj-check.mjs';

const ROOT = import.meta.dirname, STEMS = path.join(ROOT, 'data', 'stems'), OUT = path.join(ROOT, 'public', 'loops'), TABLE = path.join(ROOT, 'public', 'dj-layers.json'), SR = 48000, BARS = 8, TAIL = 0.03, LUFS = -20;
// Percussion is hats and shakers only: from 300 Hz up, as first built, its toms and claps doubled the records' own (blind A/B with Astra, 30 Dec 2026: 6 to 7.5 against 9).
// Per kind: the deck, its stem, the high-pass (Hz), how far under the record it plays (LU: least, most), how far the tempo may be off, how pure it must be (dB over
// everything else in the record in the same band, where separation has least to do).
const KIND = {
  perc: { deck: 3, stem: 'drums', hz: 2500, under: [8, 18], tempo: 0.04, pure: 6 },
  hook: { deck: 4, stem: 'other', hz: 180, under: [8, 12], tempo: 0.012, pure: 3 },
  voice: { deck: 4, stem: 'vocals', hz: 140, under: [4, 8], tempo: 0.012, pure: -6 },
};
// [kind, record, bar, word], from scan.
export const PICKS = [
  ['perc', 'loose-change', 8, 'Hats'],
  ['perc', 'basement-loop', 12, 'Hats'],
  ['perc', 'elastic-hour', 32, 'Hats'],
  ['perc', 'tiny-machines', 12, 'Hats'],
  ['perc', 'hand-machine', 4, 'Hats'],
  ['perc', 'hand-machine', 40, 'Hats'],
  ['perc', 'hand-machine', 104, 'Hats'],
  ['perc', 'concrete', 8, 'Hats'],
  ['perc', 'acid-rain', 4, 'Hats'],
  ['perc', 'acid-rain', 128, 'Hats'],
  ['hook', 'glass-rivers', 39, 'Melody'],
  ['hook', 'loose-change', 80, 'Melody'],
  ['hook', 'elastic-hour', 96, 'Melody'],
  ['hook', 'basement-loop', 80, 'Melody'],
  ['hook', 'micro-bloom', 80, 'Melody'],
  ['hook', 'mirror-lake', 84, 'Melody'],
  ['hook', 'slow-tide', 74, 'Melody'],
  ['hook', 'ion-drift', 124, 'Melody'],
  ['hook', 'concrete', 80, 'Melody'],
  ['hook', 'steel-anthem', 92, 'Melody'],
  ['voice', 'elastic-hour', 80, 'Voice'],
];
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1), pct = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))], heard = x => 1 / (1 + Math.exp(-(x + 20) / 2.5));   // heard: as in prep.mjs

// High-pass without delay: a 4th-order Butterworth forwards, then backwards (48 dB/oct in all).
export function highpass(x, hz) {
  const y = Float32Array.from(x), w = 2 * Math.PI * hz / SR, c = Math.cos(w);
  for (const back of [0, 1]) for (const q of [0.5411961, 1.3065630]) {
    const a = Math.sin(w) / (2 * q), a0 = 1 + a, b0 = (1 + c) / 2 / a0, a1 = -2 * c / a0, a2 = (1 - a) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let k = 0, n = y.length; k < n; k++) { const i = back ? n - 1 - k : k, v = y[i], o = b0 * (v - 2 * x1 + x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
  }
  return y;
}
// Percussion: each beat 12 dB down from 8 ms before it (a loop moved onto its own hits has its kick up to 5 ms early) to 50 ms after, eased over 4 and 15 ms, so that no kick click or second clap lands on the record's own.
function dip(x, { bpm, first }) {
  const beat = 60 / bpm * SR, g = 10 ** (-12 / 20), a = 0.004 * SR, early = 0.008 * SR, hold = 0.05 * SR, z = 0.015 * SR, ease = u => 0.5 - 0.5 * Math.cos(Math.PI * u);
  for (let k = 0, p; (p = first * SR + k * beat) < x.length; k++) for (let i = Math.max(0, Math.ceil(p - early - a)); i < Math.min(x.length, p + hold + z); i++) { const d = i - p, u = d < 0 ? ease(Math.min(1, (d + early + a) / a)) : d < hold ? 1 : ease(1 - (d - hold) / z); x[i] *= 1 + (g - 1) * u; }
  return x;
}
// Percussion peaks no more than 13 dB over its loudness, or they push the master's limiter down on the record: a gain without delay, the least needed within 1.5 ms, averaged over as much.
export function tame(c, max) {
  const n = c[0].length, w = Math.round(0.0015 * SR), need = new Float32Array(n), low = new Float32Array(n), q = []; for (let i = 0; i < n; i++) need[i] = Math.min(1, max / Math.max(1e-9, ...c.map(x => Math.abs(x[i]))));
  for (let i = 0, j = 0; i < n; i++) { for (; j < Math.min(n, i + w + 1); j++) { while (q.length && need[q.at(-1)] >= need[j]) q.pop(); q.push(j); } while (q[0] < i - w) q.shift(); low[i] = need[q[0]]; }
  const sum = new Float64Array(n + 1); for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + low[i]; for (const x of c) for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), z = Math.min(n, i + w + 1); x[i] *= (sum[z] - sum[a]) / (z - a); }
  return c;
}
// Power per ms, and in it the hits near the sixteenths: { s: which sixteenth, off: ms from the grid to where it has risen half way, pk }.
const perMs = chans => { const s1 = SR / 1000, e = new Float32Array(Math.floor(chans[0].length / s1)); for (const x of chans) for (let k = 0, i = 0; k < e.length; k++) for (let j = 0; j < s1; j++, i++) e[k] += x[i] * x[i] / 2 / s1; return e; };
export function hits(e, { bpm, first }, bars) {
  const out = [], p = new Float64Array(91);
  for (let s = 0; s < 16 * bars; s++) {
    const at = 1000 * (first + s * 15 / bpm), k = Math.round(at); if (k < 46 || k + 47 >= e.length) continue;
    for (let d = 0; d <= 90; d++) p[d] = e[k + d - 46] + e[k + d - 45] + e[k + d - 44];
    let pk = 5; for (let d = 5; d <= 90; d++) if (p[d] > p[pk]) pk = d; let lo = pk; for (let d = pk; d >= 0; d--) if (p[d] < p[lo]) lo = d;
    if (p[pk] < 4 * p[lo] || p[pk] < 1e-9) continue; const half = (p[pk] + p[lo]) / 2; let h = pk; while (h > lo && p[h - 1] >= half) h--;
    out.push({ s, off: h - 45 - (h > lo ? (p[h] - half) / (p[h] - p[h - 1] || 1) : 0) + k - at, pk: p[pk] });
  }
  const top = pct(out.map(h => h.pk), 0.9); return out.filter(h => h.pk > top / 20);
}
// How late the off sixteenths come, ms; null: too few to tell.
const swing = H => { const o = H.filter(h => h.s % 2).map(h => h.off), e = H.filter(h => h.s % 2 === 0).map(h => h.off); return o.length < 8 || e.length < 8 ? null : pct(o, 0.5) - pct(e, 0.5); };
// Where the kick sits against the grid in the 8 bars from b, ms; null: no clear kick there.
const kickAt = (clk, an, b, n = BARS) => { const k = kickFront(clk, Array.from({ length: 4 * n }, (_, i) => Math.round(1000 * (an.first + (4 * b + i) * 60 / an.bpm))).filter(k => k >= 102 && k + 102 < clk.length)); return k.q >= 3 && k.steady ? k.off : null; };

const all = crate(), byId = new Map(all.map(t => [t.id, t])), own = t => t && !t.credit;
const rec = t => record(t, JSON.parse(fs.readFileSync(t.cache, 'utf8')));
const demucs = ids => { for (const id of ids) { assert.ok(own(byId.get(id)), id + ' is not ours to cut'); if (fs.existsSync(path.join(STEMS, id, 'vocals.flac'))) continue; const tmp = path.join(STEMS, '.tmp'); execFileSync(process.env.DEMUCS || 'demucs', ['-n', 'htdemucs_ft', '--shifts', '2', '--clip-mode', 'clamp', '--flac', '-j', '1', '-o', tmp, ...(process.env.DEMUCS_ARGS?.split(' ') ?? []), path.join(ROOT, 'crate', byId.get(id).file)], { stdio: 'inherit' }); fs.renameSync(path.join(tmp, 'htdemucs_ft', id), path.join(STEMS, id)); fs.rmSync(tmp, { recursive: true }); } };

// A record as one kind of clip sees it: x, the part wanted, and rest, everything else, both without lows; and per bar how loud x is and how far over the rest.
export function open(id, kind, mix = decode(path.join(ROOT, 'crate', byId.get(id).file))) {
  const t = byId.get(id); assert.ok(own(t), id + ' is not ours to cut'); const r = rec(t), K = KIND[kind], stem = decode(path.join(STEMS, id, K.stem + '.flac')), m = mix.map(x => highpass(x, K.hz)), x = stem.map(s => highpass(s, K.hz)), rest = x.map((s, c) => m[c].map((v, i) => v - (s[i] ?? 0)));
  const bar = 240 / r.bpm * SR, lv = chans => Array.from({ length: r.bars }, (_, b) => { let s = 0; const i0 = Math.round(r.an.first * SR + b * bar), i1 = Math.min(chans[0].length, Math.round(i0 + bar)); for (const y of chans) for (let i = Math.max(0, i0); i < i1; i++) s += y[i] ** 2 / 2 / bar; return s; });
  const p = lv(x), q = lv(rest); return { id, kind, r, t, m, x, lv: p.map(db), pure: p.map((v, b) => db(v) - db(q[b])), clk: feat(...mix, SR).clk };
}
// How far the part is over the rest in these 8 bars, dB: in the worst of them, or for a voice, which comes and goes, all in all.
const over = (o, b) => { const w = o.lv.slice(b, b + BARS), q = o.pure.slice(b, b + BARS); return o.kind === 'voice' ? db(mean(w.map(pw))) - db(mean(w.map((v, i) => pw(v - q[i])))) : Math.min(...q); };
// The 8 bars from bar b as they would be saved, and what is measured on them. Where nothing else sounds in the band the record itself is cut, not the stem.
export function cut(o, b) {
  const { r, kind } = o, K = KIND[kind], bar = 240 / r.bpm, n = Math.round(BARS * bar * SR) + TAIL * SR, pure = over(o, b), raw = pure > 25 ? o.m : o.x, grid = { bpm: r.bpm, first: 1 };
  const kick = kickAt(o.clk, r.an, b), take = ms => raw.map(x => { const i0 = Math.round((r.an.first + b * bar - 1 + ms / 1000) * SR), y = new Float32Array(n + 2 * SR); for (let i = Math.max(0, -i0); i < y.length && i0 + i < x.length; i++) y[i] = x[i0 + i]; return kind === 'perc' ? dip(y, grid) : y; });
  // On time: percussion by its own hits on the eighths, a melody or voice by the kick it was played to.
  const late = y => { const h = hits(perMs(y), grid, BARS).filter(h => h.s % 2 === 0 && (h.s % 4 || kind !== 'perc')); return { h, ms: pct(h.map(h => h.off), 0.5) ?? 0 }; };
  let y = take(0); const shift = kind === 'perc' ? late(y).ms : kick ?? 0; y = take(shift); const { h, ms } = late(y);
  const c = y.map(x => x.slice(SR, SR + n)); if (kind !== 'perc') for (const x of c) { const end = Math.round(BARS * bar * SR), f = Math.round(bar / 2 * SR); for (let i = end - f; i < n; i++) x[i] *= i < end ? 0.5 + 0.5 * Math.cos(Math.PI * (i - end + f) / f) : 0; }
  if (kind === 'perc') { const loud = () => db(mean(record({ id: o.id }, { an: { bpm: r.bpm, bars: BARS, first: 0, phrase: 0 }, trim: 0, ...features(...c, { bpm: r.bpm, first: 0, bars: BARS, phrase: 0 }) }).lk)) - 0.691; for (let i = 0; i < 2; i++) tame(c, 10 ** ((loud() + 13) / 20)); }
  const f = features(...c, { bpm: r.bpm, first: 0, bars: BARS, phrase: 0 }), rr = record({ id: o.id }, { an: { bpm: r.bpm, bars: BARS, first: 0, phrase: 0 }, trim: 0, ...f }), L = db(mean(rr.lk)) - 0.691, H = hits(perMs(y), grid, BARS), e = perMs(c), env = Array.from({ length: Math.floor(e.length / 50) }, (_, i) => mean(e.slice(50 * i, 50 * i + 50)));
  const notes = new Float64Array(36); let lead = 0; for (let k = 0; k < BARS; k++) { const w = heard(f.ton[k] - rr.G); lead += w / BARS; f.ch[k].forEach((v, i) => { notes[i] += w * v; }); }
  // wash: how far the quiet moments of one bar stand over the other bars': a crash that would come back every 8 bars.
  const floor = Array.from({ length: BARS }, (_, i) => db(pct(env.slice(Math.round(i * bar * 20), Math.round((i + 1) * bar * 20)), 0.2)));
  // onBeat: how much of it still falls in the first 120 ms of a beat; same: how alike its bars are (1: a machine's loop), by the level every sixteenth.
  let on = 0, sum = 0; const six = Array.from({ length: BARS }, () => new Float64Array(16)); for (let k = 0; k < e.length; k++) { const q = k / 1000 / (60 / r.bpm), bb = Math.floor(q / 4); sum += e[k]; if (q % 1 < 0.12 * r.bpm / 60) on += e[k]; if (bb < BARS) six[bb][Math.floor(q * 4) % 16] += e[k]; }
  const av = six[0].map((_, i) => mean(six.map(s => s[i]))), cos = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0) / Math.sqrt(u.reduce((s, x) => s + x * x, 0) * v.reduce((s, x) => s + x * x, 0) || 1);
  return { c, r, kind, id: o.id, b, L, f, rr, lead, notes, H, kick, shift, late: ms, off5: mean(h.map(h => +(Math.abs(h.off) > 5))), perBeat: H.length / BARS / 4, even: Math.max(...rr.lk.map(v => Math.abs(db(v) - L - 0.691))), pure, onBeat: on / sum, same: mean(six.map(s => cos(s, av))), swing: swing(H),
    ton: mean(f.ton) - L, air: db(mean(rr.p.filter((_, i) => i % 8 === 7))) - db(mean(rr.p.filter((_, i) => i % 8 > 2)) * 5), gap: db(pct(env, 0.95)) - db(pct(env, 0.15)), wash: Math.max(...floor) - pct(floor, 0.5), notesPerBeat: mean(f.on), peak: Math.max(...c.map(x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0))) };
}
// Why a clip can't be used, [] when it can.
export function faults(k) {
  const K = KIND[k.kind], no = [], bad = (x, why) => x && no.push(why); bad(k.L < -50, 'nothing there'); bad(k.pure < K.pure, 'too much of the rest in its band: ' + k.pure.toFixed(1) + ' dB over it'); bad(Math.abs(k.shift) > 10, 'off the grid by ' + k.shift.toFixed(1) + ' ms');
  if (k.kind === 'perc') { bad(k.off5 > 0.1, (100 * k.off5).toFixed(0) + '% of its hits over 5 ms off'); bad(k.perBeat < 2, 'only ' + k.perBeat.toFixed(1) + ' hits a beat'); bad(k.even > 2, 'a bar ' + k.even.toFixed(1) + ' dB off the rest'); bad(k.ton > -14, 'notes in it'); bad(k.wash > 6, 'a crash in it'); bad(k.onBeat > 0.35, 'too much on the beat'); bad(k.same < 0.8, 'bars unlike each other'); }
  if (k.kind === 'hook') { bad(k.lead < 0.5, 'no clear melody'); bad(k.ton < -12, 'more noise than notes'); bad(k.notesPerBeat < 0.75, 'a pad, not a melody'); }
  if (k.kind === 'voice') bad(k.gap < 35, 'gaps only ' + k.gap.toFixed(0) + ' dB down');
  return no;
}
const show = k => [k.kind.padEnd(5), k.id.padEnd(15), String(k.b).padStart(3), 'L', k.L.toFixed(0), 'pure', k.pure.toFixed(0), 'shift', k.shift.toFixed(1), 'late', k.late.toFixed(1), 'off5', k.off5.toFixed(2), 'hits', k.perBeat.toFixed(1), 'even', k.even.toFixed(1), 'onbeat', k.onBeat.toFixed(2), 'same', k.same.toFixed(2), 'swing', k.swing?.toFixed(0) ?? '-', 'ton', k.ton.toFixed(0), 'lead', k.lead.toFixed(2), 'notes', k.notesPerBeat.toFixed(1), 'air', k.air.toFixed(0), 'gap', k.gap.toFixed(0), 'wash', k.wash.toFixed(0), faults(k).join('; ') || 'OK'].join(' ');
function scan(ids) {
  for (const id of ids) for (const kind of Object.keys(KIND)) {
    const o = open(id, kind), an = o.r.an, ks = []; for (let b = an.phrase; b + BARS <= an.bars - 1; b += 4) { const lv = Math[kind === 'voice' ? 'max' : 'min'](...o.lv.slice(b, b + BARS)); if (over(o, b) > KIND[kind].pure - 3 && lv > -55) ks.push(cut(o, b)); }
    ks.sort((x, y) => faults(x).length - faults(y).length || y.pure - x.pure); console.log(id, kind, ks.length, 'stretches'); for (const k of ks.slice(0, 8)) console.log('  ' + show(k));
  }
}

// ---------- which clip fits over which bars ----------
// Of every record we may play a loop over (ours, and those whose licence allows altered versions): its kick against its grid in the 8 bars from every fourth bar, and its swing. Decoding
// takes a few seconds each, so it's kept in data/stems/timing.json.
const SEEN = path.join(STEMS, 'timing.json'), mayChange = t => own(t) || /^CC BY(?!.*ND)/.test(t.credit.licence ?? '');
function timing(t, r, seen) {
  if (seen[t.id]?.key === t.key) return seen[t.id]; const ch = decode(path.join(ROOT, 'crate', t.file)), clk = feat(...ch, SR).clk, kick = {};
  for (let b = r.an.phrase; b + BARS <= r.bars; b += 4) kick[b] = kickAt(clk, r.an, b);
  seen[t.id] = { key: t.key, kick, swing: swing(hits(perMs(ch.map(x => highpass(x, 5000))), r.an, r.bars)) }; fs.writeFileSync(SEEN, JSON.stringify(seen)); return seen[t.id];
}
// One clip over one record: { g, at } or the reason why not. Levels are power per band and bar at the master, as prep.mjs has them.
export function approve(r, tm, k) {
  const K = KIND[k.kind], bpm = k.bpm ?? k.r.bpm; if (r.id === k.id) return 'its own record'; if (r.beatless) return 'no beat'; if (Math.abs(r.bpm / bpm - 1) > K.tempo) return 'tempo'; if (k.kind === 'voice' && r.vocal) return 'two voices';
  if (k.swing != null && tm.swing != null && Math.abs(k.swing - tm.swing) > 12) return 'swing';
  if (k.kind === 'perc' && mean(k.H.map(h => +(r.hf16[h.s % 16] < pct(r.hf16, 0.5)))) < 0.3) return 'nothing new in its rhythm';
  const C = db(mean(k.rr.lk)), c = Array.from({ length: 8 }, (_, i) => mean(k.rr.lk.map((_, b) => k.rr.p[8 * b + i]))), full = [...r.lk.keys()].filter(b => db(r.lk[b]) > r.G - 3), ref = c.map((_, i) => mean(full.map(b => r.p[8 * b + i])));
  // As loud as makes its strongest band rise 2 dB, within the table, but no thicker at 220-500 Hz (1.5 dB) nor sharper over 6 kHz (2.5 dB) than the record's groove bears.
  const main = c.map((v, i) => (v > Math.max(...c) / 10 ? v / ref[i] : 0)), most = db(Math.min((pw(1.5) - 1) * ref[3] / c[3], (pw(2.5) - 1) * ref[7] / c[7])) + C - r.G; if (most < -K.under[1]) return 'mud or sharp';
  const dB = Math.min(most, Math.max(-K.under[1], Math.min(-K.under[0], db((pw(2) - 1) / Math.max(...main)) + C - r.G))), g2 = pw(r.G + dB - C);
  const at = [], open = pct(r.ton, 0.8) - (k.kind === 'voice' ? 1.5 : 3), why = {};
  for (let b = r.an.phrase; b + BARS <= r.bars; b += 4) {
    const w = [...Array(BARS).keys()].map(i => b + i), no = x => { why[x] = (why[x] ?? 0) + 1; };
    if (r.an.cues.breaks.some(([s, e]) => b < e + 8 && b + BARS > s)) { no('break'); continue; }
    if (tm.kick[b] == null ? k.kind === 'perc' : Math.abs(tm.kick[b]) > 5) { no('kick'); continue; }
    // Not over 1 LU louder. Before its groove a record plays under the one it follows, so there a phrase is held against a groove's level.
    if (db(1 + g2 * mean(k.rr.lk) / Math.max(mean(w.map(q => r.lk[q])), K.deck === 4 && b < r.an.groove ? pw(r.G) : 0)) > 1) { no('loud'); continue; }
    if (K.deck === 4) {
      if (db(mean(w.map(q => pw(r.ton[q])))) > open) { no('busy'); continue; }
      const notes = new Float64Array(36); let lead = 0; for (const q of w) { const h = heard(r.ton[q] + r.trim - r.G); lead += h / BARS; r.ch[q].forEach((v, i) => { notes[i] += h * v; }); }
      const off = misfit(lead < 0.1 ? r : { lead, notes, bpm: r.bpm }, { lead: k.lead, notes: k.notes, bpm }); if (off == null || off > 0.25) { no('notes'); continue; }   // bars without notes: the whole record's count
    }
    at.push(b);
  }
  const apart = k.swing != null && tm.swing != null && Math.abs(k.swing - tm.swing) > 8;   // that far apart it may only help two records through a mix
  return at.length ? { g: +Math.sqrt(g2).toFixed(3), at, dB, apart } : 'no bars: ' + Object.entries(why).map(x => x.join(' ')).join(', ');
}

function build() {
  const clips = {}, ks = [];
  for (const [kind, id, b, word] of PICKS) {
    const o = open(id, kind), k = cut(o, b), no = faults(k); console.log(show(k)); if (no.length) continue;
    const name = kind + '-' + id + '-' + b, up = Math.min(10 ** ((LUFS - k.L) / 20), 0.89 / k.peak), pcm = new Float32Array(2 * k.c[0].length); for (let i = 0; i < k.c[0].length; i++) { pcm[2 * i] = k.c[0][i] * up; pcm[2 * i + 1] = k.c[1][i] * up; }
    for (const v of [k.rr.lk, k.rr.p]) for (let i = 0; i < v.length; i++) v[i] *= up * up;   // from here on as saved
    fs.mkdirSync(OUT, { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', '-', '-threads', '1', '-sample_fmt', 's16', '-compression_level', '10', path.join(OUT, name + '.flac')], { input: Buffer.from(pcm.buffer) });
    clips[name] = { file: 'loops/' + name + '.flac', deck: KIND[kind].deck, kind, word, bpm: k.r.bpm, from: id, bar: b }; delete k.c; ks.push([name, k]);
  }
  for (const f of fs.readdirSync(OUT)) if (!clips[f.replace('.flac', '')]) fs.rmSync(path.join(OUT, f));
  const fits = {}, seen = fs.existsSync(SEEN) ? JSON.parse(fs.readFileSync(SEEN, 'utf8')) : {}, tally = Object.fromEntries(ks.map(([n]) => [n, {}]));
  for (const t of all.filter(mayChange)) {
    const r = rec(t); if (t.beatless || r.bars < 48) continue; const tm = timing(t, r, seen), ok = {};
    for (const [n, k] of ks) { const f = approve(r, tm, k), no = typeof f === 'string', why = no ? f.split(':')[0] : 'ok'; tally[n][why] = (tally[n][why] ?? 0) + 1; if (!no) ok[n] = { g: f.g, at: f.at, ...(f.apart && { mix: 1 }) }; }
    if (Object.keys(ok).length) fits[t.id] = { first: +r.an.first.toFixed(4), bars: r.bars, clips: ok };
  }
  for (const n in tally) console.log(n.padEnd(28), JSON.stringify(tally[n])); fs.writeFileSync(TABLE, JSON.stringify({ v: 1, clips, fits })); console.log(Object.keys(clips).length + ' clips, ' + Object.keys(fits).length + ' records');
}
// What is on the disk now, read as the page reads it.
export function check() {
  const { v, clips, fits } = JSON.parse(fs.readFileSync(TABLE, 'utf8')); assert.equal(v, 1);
  for (const [id, c] of Object.entries(clips)) {
    assert.ok(own(byId.get(c.from)), id + ': its source must be ours'); assert.equal(c.deck, KIND[c.kind].deck); const ch = decode(path.join(ROOT, 'public', c.file)), n = Math.round(BARS * 240 / c.bpm * SR) + TAIL * SR; assert.equal(ch[0].length, n, id + ': length');
    const low = ch.map(x => { const h = highpass(x, 120); return x.map((v, i) => v - h[i]); }), pow = x => mean(x.map(y => mean(y.map(v => v * v)))); assert.ok(db(pow(low)) - db(pow(ch)) < -20, id + ': lows ' + (db(pow(low)) - db(pow(ch))).toFixed(1) + ' dB');
    assert.ok(ch.every(x => x.every(v => Math.abs(v) < 0.95)), id + ': too hot'); if (c.kind !== 'perc') assert.ok(ch.every(x => x.slice(-TAIL * SR).every(v => Math.abs(v) < 1e-3)), id + ': does not end');
  }
  for (const [id, f] of Object.entries(fits)) {
    const t = byId.get(id), an = rec(t).an; assert.ok(mayChange(t)); assert.ok(Math.abs(an.first - f.first) < 0.001 && an.bars === f.bars, id + ': grid');
    for (const [n, { g, at }] of Object.entries(f.clips)) { const c = clips[n]; assert.ok(c && c.from !== id && g > 0 && g < 4 && at.length, id + ' ' + n); assert.ok(Math.abs(an.bpm / c.bpm - 1) <= KIND[c.kind].tempo + 1e-9); assert.ok(at.every(b => (b - an.phrase) % 4 === 0 && b >= 0 && b + BARS <= f.bars && !an.cues.breaks.some(([s, e]) => b < e && b + BARS > s)), id + ' ' + n + ': bars'); }
  }
  console.log(Object.keys(clips).length + ' clips and ' + Object.keys(fits).length + ' records hold');
}

if (process.argv[1] === import.meta.filename) {
  const [what, ...ids] = process.argv.slice(2), from = ids.length ? ids : [...new Set(PICKS.map(p => p[1]))];
  if (what === 'stems') demucs(from); else if (what === 'scan') scan(from); else if (what === 'check') check(); else build();
}
