// The yardstick for transitions: how natural does each mix sound, measured from the rendered audio of the real engine? (Nobody listens here.)
//   node test/mix-check.mjs plan <dir> [--seeds 2 | --seed 2]  (--seed: that one alone, for a seed nothing was tuned on)
//       whole sets on a fake clock, every DJ, every style, with and without keys -> <dir>/plan.json (every mix), and what can be said without audio
//   node test/mix-check.mjs sample <dir> [--n 90]       a spread of those mixes -> <dir>/jobs.json
//   node test/mix-check.mjs render <dir> [--par 3]      renders <dir>/jobs.json (renderPair() in dj-check.mjs, the real mixer and limiter), judges each -> <dir>/results.jsonl; goes on where it stopped
//   node test/mix-check.mjs report <dir>                the distribution and the worst
//   node test/mix-check.mjs gates <dir> [--old <dir>]   the limits a mix has to keep, on the plan and on the renders if there are any; old: the same of the code before, for "no DJ and no style worse"
//   node test/mix-check.mjs evidence <set.webm> <dir>   judges the mixes of a recorded set (its .json log beside it), and renders the same mixes again for what needs the decks apart
//   node test/mix-check.mjs untouched                   calibration: how often stretches of one record, no mix at all, are flagged
//   node test/mix-check.mjs selftest                    made-up faults have to be flagged, an untouched stretch has to pass
// render and evidence start their own server on a free port (or RENDER_URL, never 5310), make no sound and wait while a game runs. No keys, no paid calls.
// Reused: renderPair (dj-check.mjs), gates (ear.mjs: kicks, flams, two basses), simulate (set-sim.mjs), features and misfit (prep.mjs: pitched part, notes).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import assert from 'node:assert/strict'; import { execFileSync, spawn } from 'node:child_process';
import { renderPage, renderPair, crate, wav } from './dj-check.mjs'; import { gates } from './ear.mjs'; import { features, misfit } from '../prep.mjs'; import { simulate, loadCrate, lcg, BOOK } from './set-sim.mjs';
import { PERSONA, FAMILY } from '../public/dj-engine.js'; import { kPower } from '../public/dj-sound.js'; import { createTaste, nextRecord, asksFor, wish, landed, roleOf } from '../public/dj-taste.js';

const ROOT = path.join(import.meta.dirname, '..'), SR = 48000, [mode, dir, ...rest] = process.argv.slice(2), opt = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const RECS = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'dj-records.json'))).records, C = crate(), db = p => 10 * Math.log10(p + 1e-12), med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; }, mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1), r2 = x => (Number.isFinite(x) ? +x.toFixed(2) : null);
const pcm = (file, from, secs) => { const raw = execFileSync('ffmpeg', ['-v', 'fatal', ...(from > 0 ? ['-ss', String(from)] : []), ...(secs ? ['-t', String(secs)] : []), '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 }); return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - raw.length % 4)); };
const audioOf = id => path.join(ROOT, 'crate', C[id].file);

// ---------- the measures ----------
export const BANDS = [[30, 130, 'low'], [130, 500, 'low-mid'], [500, 2500, 'mid'], [2500, 9000, 'high']]; const N = 4096, HOP = 1024, WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N)), REV = Uint32Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0; b < 12; b++) if (i >> b & 1) r |= 1 << (11 - b); return r; });
const LOG = Int8Array.from({ length: N / 2 }, (_, k) => { const f = k * SR / N; return f < 30 || f >= 12000 ? -1 : Math.floor(24 * Math.log(f / 30) / Math.log(400)); }), BAND = Int8Array.from({ length: N / 2 }, (_, k) => { const f = k * SR / N; return BANDS.findIndex(([a, b]) => f >= a && f < b); });
// Power per half-bar (edges: the times of the half-bar lines, s): p[j] = the 4 bands, s[j] = 24 log bands from 30 Hz to 12 kHz.
export function levels(x, edges) {
  const n = edges.length - 1, p = Array.from({ length: n }, () => new Float64Array(4)), s = Array.from({ length: n }, () => new Float64Array(24)), re = new Float64Array(N), im = new Float64Array(N);
  for (let j = 0; j < n; j++) {
    let c = 0;
    for (let q = Math.ceil(edges[j] * SR / HOP); q * HOP < edges[j + 1] * SR; q++) {
      const at = q * HOP - N / 2; if (at < 0 || at + N > x.length) continue; c++;
      for (let i = 0; i < N; i++) { re[i] = x[at + REV[i]] * WIN[REV[i]]; im[i] = 0; }
      for (let len = 2; len <= N; len <<= 1) { const h = len >> 1, st = N / len; for (let a0 = 0; a0 < N; a0 += len) for (let k = 0, t = 0; k < h; k++, t += st) { const a = a0 + k, b = a + h, xr = re[b] * COS[t] - im[b] * SIN[t], xi = re[b] * SIN[t] + im[b] * COS[t]; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
      for (let k = 1; k < N / 2; k++) { const v = (re[k] ** 2 + im[k] ** 2) * 4 / N / N; if (BAND[k] >= 0) p[j][BAND[k]] += v; if (LOG[k] >= 0) s[j][LOG[k]] += v; }
    }
    if (c) { for (let i = 0; i < 4; i++) p[j][i] /= c; for (let i = 0; i < 24; i++) s[j][i] /= c; }
  }
  return { p, s };
}
const soft = (x, half, sharp = 2) => (x > 0 ? x ** sharp / (x ** sharp + half ** sharp) : 0), heard = x => 1 / (1 + Math.exp(-(x + 20) / 2.5));   // heard: how much of a lead a pitched part at x dB against the groove is (as in prep.mjs)
const off8 = b => { const d = ((b % 8) + 8) % 8; return Math.min(d, 8 - d); };
// Points out of 100 for each measure. A measure counts as a fault from half its points on: that is where the threshold (the second number in soft()) sits. HALF was set on
// untouched stretches (mode untouched) and on the faults in the recorded set (mode evidence); the weights are judgement, not learned.
export const WEIGHTS = { step: 20, drain: 18, bassGap: 14, twoBasses: 10, abrupt: 18, clash: 10, clutter: 8, phrase: 12, arrival: 8, short: 8, kicks: 14 };
export const HALF = { step: [6, 5, 4.5, 5.5], fall: [4, 3.5, 3, 4], drain: [5, 8, 8, 10], gapBars: 1, twoBassBars: 1.5, replaceBars: 3, clashBars: 1.5, clutterBars: 8, offBars: 2, level: 3, shortBars: 64, kickMs: 5 };
// One transition. lv: { full, A?, B?, rawA?, rawB? } from levels(), all on the same half-bar lines; i0, i1: the lines the mix starts and ends on. ctx: whatever else is known (see below); what is missing is not judged.
export function judge(lv, i0, i1, ctx = {}) {
  const { p } = lv.full, n = p.length, m = {}, sev = {}, why = [], bar = j => +((j - i0) / 2).toFixed(1), say = (k, s, text) => { sev[k] = Math.max(sev[k] || 0, s); if (s >= 0.5) why.push([k, r2(s), text]); };
  const last = Math.min(n - 2, i1 + 16), groove = [0, 1, 2, 3].map(b => med(p.slice(Math.max(0, i0 - 16), i0).concat(p.slice(i1, i1 + 16)).map(v => v[b])));
  const step = (q, j, b, floor) => { const f = (a, z) => db(Math.max(floor, mean(q.slice(a, z).map(v => v[b])))); return j >= 2 && j + 2 <= q.length ? f(j, j + 2) - f(j - 2, j) : 0; };
  const land = i0 + 2 * (ctx.at?.land ?? (i1 - i0) / 4);             // the line where the new record takes over
  // Steps: one bar against the bar before it, at every half-bar line from the start of the mix to 8 bars past it. Records step by themselves all the time (a fill without kick takes 10-30 dB out of the
  // lows), so own is what the step would have been with the faders and EQs left alone: the records as pressed, at the gains each deck had before the line, or after it. A tenth of that part counts.
  const cell = (l, a, b) => mean(l.p.slice(a, a + 2).map(v => v[b])) + 1e-13, still = (j, b, at) => { let x = 1e-13, y = 1e-13; for (const [s, r] of [[lv.A, lv.rawA], [lv.B, lv.rawB]]) if (s && r) { const g = cell(s, at, b) / Math.max(cell(r, at, b), med(r.p.map(v => v[b])) / 1000); x += g * cell(r, j, b); y += g * cell(r, j - 2, b); } return db(x) - db(y); };
  const steps = []; for (let j = i0; j <= last; j++) for (let b = 0; b < 4; b++) {
    const d = step(p, j, b, groove[b] / 1000), raw = lv.A ? [still(j, b, j - 2), still(j, b, j)] : [lv.rawA && j <= i1 ? step(lv.rawA.p, j, b, med(lv.rawA.p.map(v => v[b])) / 1000) : 0, lv.rawB ? step(lv.rawB.p, j, b, med(lv.rawB.p.map(v => v[b])) / 1000) : 0], own = d > 0 ? Math.min(d, Math.max(0, ...raw)) : Math.max(d, Math.min(0, ...raw)), x = Math.abs(d) - 0.9 * Math.abs(own);
    steps.push({ j, b, d, own, x, s: soft(x, HALF.step[b], 3) });
  }
  const worst = [0, 1, 2, 3].map(b => steps.filter(s => s.b === b).reduce((a, s) => (s.s > a.s ? s : a), { s: -1, d: 0, own: 0, j: i0 }));
  // Falls: a band that drops within a bar and stays down for 4 bars, while the mix runs. Only what the record that has the floor does by itself is excused (the old one before the takeover, the new one from it on):
  // where the old one's lead ends on the bar of the bass swap, and the new one's mids are still held down or never as full, the floor falls in, and the DJ chose the place.
  const floorOf = j => (j < land ? lv.rawA : lv.rawB ?? lv.rawA), drop = (q, j, b, low) => { const at = (a, z) => db(Math.max(low, mean(q.slice(a, z).map(v => v[b])))); return Math.max(0, Math.min(at(j - 8, j) - at(j, j + 8), at(j - 2, j) - at(j, j + 2), at(j - 8, j) - Math.max(...q.slice(j, j + 8).map(v => db(v[b]))) + 2)); };
  const falls = []; for (let j = i0 + 1; j <= Math.min(i1 + 2, n - 8); j++) for (let b = 0; b < 4; b++) { const r = floorOf(j), d = drop(p, j, b, groove[b] / 1000), x = d - (r ? 0.9 * Math.min(d, drop(r.p, j, b, med(r.p.map(v => v[b])) / 1000)) : 0); if (x > 0) falls.push({ j, b, d, s: soft(x, HALF.fall[b], 4) }); }
  const fall = falls.reduce((a, f) => (f.s > a.s ? f : a), { s: 0, d: 0, b: 0, j: i0 }); m.fall = [r2(fall.d), BANDS[fall.b][2], bar(fall.j)]; say('step', fall.s, BANDS[fall.b][2] + ' falls ' + fall.d.toFixed(1) + ' dB at bar ' + bar(fall.j) + ' and stays there');
  // Drains: a band that is gone for 4 bars, however slowly it went (a fall has to happen within a bar), from the first bar of the mix to 4 past it: under what it was before and under the new record's own
  // groove, whichever is less, so that a record which simply has thinner mids is not blamed. What the old one does by itself before the takeover is excused.
  if (ctx.ownB && lv.rawB) { const gain = b => db(mean(p.slice(i1, i1 + 16).map(v => v[b]))) - db(mean(lv.rawB.p.slice(i1, i1 + 16).map(v => v[b]))), g = Math.max(-12, Math.min(12, med([0, 1, 2, 3].map(gain)))); let worstD = { x: 0, s: 0, b: 0, j: i0 };
    for (let b = 0; b < 4; b++) { const was = db(med(p.slice(Math.max(0, i0 - 16), i0).map(v => v[b]))), ref = Math.min(was, ctx.ownB[b] + g), rawWas = lv.rawA && db(med(lv.rawA.p.slice(Math.max(0, i0 - 16), i0).map(v => v[b])));
      for (let j = i0; j <= Math.min(i1 + 8, n - 8); j++) { const l = p.slice(j, j + 8).map(v => v[b]), x = ref - Math.max(db(mean(l)), db(Math.max(...l)) - 3) - (lv.rawA && j < land ? 0.9 * Math.max(0, rawWas - db(mean(lv.rawA.p.slice(j, j + 8).map(v => v[b])))) : 0), s = soft(x, HALF.drain[b], 4); if (s > worstD.s) worstD = { x, s, b, j }; } }
    m.drain = [r2(worstD.x), BANDS[worstD.b][2], bar(worstD.j)]; say('drain', worstD.s, BANDS[worstD.b][2] + ' ' + worstD.x.toFixed(0) + ' dB down for 4 bars from bar ' + bar(worstD.j)); }
  m.steps = worst.map(w => [r2(w.d), r2(w.own), bar(w.j)]); for (const [b, w] of worst.entries()) say('step', w.s, BANDS[b][2] + ' steps ' + w.d.toFixed(1) + ' dB at bar ' + bar(w.j) + (Math.abs(w.own) > 1 ? ' (' + w.own.toFixed(1) + ' of it the record itself)' : ''));
  // Bass: half-bars 8 dB under both sides of the mix; one where the record that has the floor stops its own bass counts a quarter.
  const own0 = j => { const r = j < land ? lv.rawA : lv.rawB ?? lv.rawA; return !!r && db(r.p[j][0]) < db(med(r.p.map(v => v[0]))) - 8; };
  const side = (a, z) => db(med(p.slice(Math.max(0, a), z).map(v => v[0]))), ref = Math.min(side(i0 - 16, i0), side(i1, i1 + 16)) - 8; let run = 0, gap = 0, at = i0; for (let j = i0; j < Math.min(n, i1 + 8); j++) { run = db(p[j][0]) < ref ? run + (own0(j) ? 0.25 : 1) : 0; if (run > gap) { gap = run; at = j; } }
  m.gapBars = gap / 2; m.gapAt = gap ? bar(at) : null; say('bassGap', soft(gap / 2, HALF.gapBars, 2), 'no bass for ' + gap / 2 + ' bars, up to bar ' + bar(at + 1));
  // How fast the old record is replaced: the new one's share of the power, the four bands alike; the bars between 10% and 90%. The steps' timbre says how much there was to replace.
  const nrm = v => { const l = v.map(db), a = mean([...l]); return l.map(x => Math.max(-30, x - a)); }, spec = (a, z) => nrm(Float64Array.from({ length: 24 }, (_, i) => mean(lv.full.s.slice(Math.max(0, a), z).map(v => v[i])))), sa = spec(i0 - 16, i0), sb = spec(i1, i1 + 16);
  m.timbre = r2(Math.sqrt(mean([...sa].map((v, i) => (v - sb[i]) ** 2)))); m.mixBars = (i1 - i0) / 2; let fast = m.mixBars;
  if (lv.A && lv.B) {
    const sh = p.map((_, j) => mean([0, 1, 2, 3].map(b => lv.B.p[j][b] / (lv.A.p[j][b] + lv.B.p[j][b] + 1e-14)))), t = v => { const j = sh.findIndex((x, k) => k >= i0 - 2 && x >= v && sh.slice(k, k + 4).every(y => y >= v - 0.05)); if (j < 1) return j; const d = sh[j] - sh[j - 1]; return j - (d > 0 ? Math.min(1, (sh[j] - v) / d) : 0); };
    const [a, z] = [t(0.1), t(0.9)]; fast = a >= 0 && z >= 0 ? (z - a) / 2 : m.mixBars; m.share = sh.slice(i0, i1 + 2).map(r2);
  }
  m.replaceBars = r2(fast); say('abrupt', 1 / (1 + (Math.max(0.25, fast) / HALF.replaceBars) ** 3), 'the old record is replaced in ' + fast.toFixed(1) + ' bars (timbre ' + m.timbre + ' dB apart)');
  // Two leads at once, and their notes: per bar the level of the quieter one's pitched part decides how much it counts; the notes 4 bars at a time.
  if (ctx.notes) { const { A, B, G } = ctx.notes, L = Math.min(A.ton.length, B.ton.length); let clutter = 0, clash = 0;
    for (let k = 0; k < L; k += 4) { const w = [], a = new Float64Array(36), b = new Float64Array(36); for (let q = k; q < Math.min(L, k + 4); q++) { w.push(heard(Math.min(A.ton[q], B.ton[q]) - G)); for (let i = 0; i < 36; i++) { a[i] += A.ch[q][i]; b[i] += B.ch[q][i]; } } const s = w.reduce((x, y) => x + y, 0); clutter += s; if (s > 0.2) clash += s * misfit({ lead: 1, notes: a, bpm: 1 }, { lead: 1, notes: b, bpm: 1 }); }
    if (ctx.vocals) clutter *= 1.5; m.clutterBars = r2(clutter); m.clashBars = r2(clash); say('clutter', soft(clutter, HALF.clutterBars, 2), (ctx.vocals ? 'two voices' : 'two leads') + ' over each other for ' + clutter.toFixed(1) + ' bars'); say('clash', soft(clash, HALF.clashBars, 2), 'notes that do not fit for ' + clash.toFixed(1) + ' bars'); }
  if (ctx.keyJump != null) m.keyJump = r2(ctx.keyJump);              // told, not judged: a change of key with nothing over it is a matter of taste
  // (Over 25 ms is no flam: ear.mjs then timed another instrument, in a break or at an entry. Checked on Pettra - Jamil, 52 ms, and Moonwalk, 96 ms: their kicks sit within 1 ms of the grid.)
  if (ctx.g && !ctx.beatless) { const { local: l, reasons } = ctx.g, k = l.offA != null && l.offB != null ? Math.abs(l.offA - l.offB) : null, two = Math.max(0, l.lowsOverlap_s - l.swap_s) / ctx.bar; m.kickMs = r2(k); m.flam = !!l.flam; m.twoBassBars = r2(two); m.gates = reasons.filter(r => !/not measured/.test(r.detail)).map(r => r.gate + ': ' + r.detail);
    if (k != null && k < 25) say('kicks', soft(k, HALF.kickMs, 3), 'kicks ' + k.toFixed(1) + ' ms apart'); if (l.flam) say('kicks', 0.8, 'a second grid ' + l.flam.lag + ' ms after the beat'); say('twoBasses', soft(two, HALF.twoBassBars, 2), 'two basses for ' + two.toFixed(1) + ' bars'); }
  // Phrases on both records: where the old one is when the mix starts, and where both are when the new one takes over (the bass swap, or the cut).
  if (ctx.at) { const { a0, b0, land } = ctx.at, o = { oldStart: off8(a0), newStart: off8(b0), oldLand: off8(a0 + land), newLand: off8(b0 + land) }; m.off = o; m.land = land;
    const bad = Math.max(o.newLand, 0.75 * o.oldLand); say('phrase', soft(bad, HALF.offBars, 2), 'takes over ' + o.newLand + ' bars off a phrase of the new record, ' + o.oldLand + ' off one of the old (which was ' + o.oldStart + ' off when the mix began)'); }
  // Arrival: loudness (K-weighted) of 8 bars after against 8 before, by what was asked; and whether the new record is in its groove when it takes over.
  if (ctx.k) { const d = ctx.k.after - ctx.k.before; m.level = r2(d); const wrong = ctx.key === 'HARDER' ? Math.max(-d + 1, d - 1) : ctx.key === 'CALMER' ? Math.max(d + 1, -d - 1) : Math.abs(d); say('arrival', soft(wrong, HALF.level, 3), 'comes out ' + d.toFixed(1) + ' LU ' + (ctx.key ? 'after ' + ctx.key : 'from where it went in')); }
  if (lv.rawB && ctx.at && ctx.grooveB) { const j = i0 + 2 * ctx.at.land, d = db(mean(lv.rawB.p.slice(j, j + 8).map(v => v[0]))) - ctx.grooveB; m.landLow = r2(d); say('arrival', soft(-d, 7, 3), 'the new record has ' + (-d).toFixed(0) + ' dB less bass than its groove where it takes over'); }
  if (ctx.heardBars != null) { m.heardBars = r2(ctx.heardBars); m.heardS = r2(ctx.heardBars * ctx.bar); const short = 1 / (1 + (Math.max(1, ctx.heardBars) / HALF.shortBars) ** 4); say('short', ctx.key ? short / 2 : short, 'the old record was heard for ' + Math.round(ctx.heardBars) + ' bars'); }
  return { score: Math.round(Math.max(0, 100 - Object.entries(sev).reduce((s, [k, v]) => s + WEIGHTS[k] * v, 0))), faults: why.sort((a, b) => WEIGHTS[b[0]] * b[1] - WEIGHTS[a[0]] * a[1]), sev: Object.fromEntries(Object.entries(sev).map(([k, v]) => [k, r2(v)])), m };
}
const kdb = (x, a, z) => { const c = x.subarray(Math.max(0, Math.round(a * SR)), Math.round(z * SR)), e = kPower({ sampleRate: SR, length: c.length, numberOfChannels: 1, getChannelData: () => c }); return 10 * Math.log10(e.reduce((s, v) => s + v, 0) / e.length / (2 * SR / 10) + 1e-12); };
const rawLevels = (id, tb, k0, n) => { const { first, bpm } = RECS[id].an, h = 120 / bpm, x = RAW(id); return levels(x, Array.from({ length: n + 1 }, (_, j) => first + tb * 2 * h + (k0 + j) * h)); };   // half-bars from bar tb + k0 / 2 of the record as it was pressed
const kept = new Map(), RAW = id => { if (!kept.has(id)) { if (kept.size > 5) kept.delete(kept.keys().next().value); kept.set(id, pcm(audioOf(id))); } return kept.get(id); };
const owns = new Map(), ownOf = id => { if (!owns.has(id)) { const { bars } = RECS[id].an, l = rawLevels(id, 0, 0, 2 * bars).p; owns.set(id, [0, 1, 2, 3].map(b => db(l.map(v => v[b]).sort((x, y) => x - y)[Math.floor(0.7 * l.length)]))); } return owns.get(id); };   // a record's groove in each band: the level it keeps over in three half-bars out of ten

// ---------- whole sets on a fake clock: which mixes does the DJ really make? ----------
// The page's own picks (nextRecord) and keys (press() in dj.js), as in the crowd simulation of taste.test.mjs, with HARDER and CALMER too. Every mix comes with what a render needs to make it again.
const ASKED = [];                                                    // every key about the record playing, and how long until a mix began: a key that does nothing makes no mix to look at
async function set({ persona, style, minutes = 60, seed = 1, keys = [], nobook = false }) {
  const taste = createTaste(null), mind = { liked: [], disliked: [], pref: PERSONA[persona].favor, goal: null }, by = id => loadCrate().find(t => t.id === id), presses = []; let want = {}, lead = null, prev = null, eng, mixEnd = 0, push = null, down = -1e12, skip = -1e12, second = false;
  const ks = keys.map(k => ({ min: k.min, get key() {
    const s = k.min * 60, now = s * 1000, m = eng.mixing, inc = m && m.k > 0.5, t = inc ? m.to : eng.lead, w = eng.where(s), since = inc ? 0 : eng.beat(s).bar - mixEnd; let { key } = k; if (key === 'DOWN') { if (now - down < 120000) key = 'SKIP'; else down = now; } if (key === 'SKIP') { second = now - skip < 120000; skip = now; }
    want = wish(want, key, taste.onKey(key, { t, bar_in: inc ? 0 : w.bar, bars: w.bars, since_mix: since, from: inc ? eng.lead : since < 32 ? prev : null, role: roleOf(t, style), now }), m); if (key === 'HARDER' || key === 'CALMER') push = { v: key === 'HARDER' ? 1 : -1, at: s }; else mind[key === 'UP' || key === 'NEXT' ? 'liked' : 'disliked'].push({ p: t.point, w: { NEXT: 0.8, SKIP: 1.5 }[key] || 1 });
    const ask = asksFor(key, m && !inc); presses.push({ key, s, ask, bar: w.bar, early: !!inc, going: !!m && !inc, lead: t.id, had: eng.next?.id });   // early: about the record that is still coming in
    return { blend: 'RIGHT', quick: 'DOWN', cut: 'SKIP' }[ask] ?? 'UP';
  } }));
  const pick = a => { eng = a.eng; const s = a.minute * 60, now = s * 1000, w = eng.where(s); if (a.lead !== lead) { if (lead) { prev = lead; taste.mixed(lead); want = landed(want); } lead = a.lead; mixEnd = eng.beat(s).bar; } mind.cur = lead.point;
    return nextRecord({ crate: a.crate, style, lead, next: eng.next, bpm: eng.beat(s).bpm, played: Object.fromEntries(a.played.map(p => [p.id, p.min * 60000])), now, minute: a.minute, persona, picks: a.played.length - 1, left: w?.mixIn ?? 0, bar: w?.bar ?? 0, came: w?.came ?? 0, near: w?.near, log: a.played.map(p => ({ t: by(p.id), at: p.min * 60000 })), book: BOOK, want, taste, mind, far: a.key === 'SKIP', second, push: push ? push.v * Math.max(0, 1 - (s - push.at) / 1200) : 0 }, a.rnd); };
  const r = await simulate({ persona, style, minutes, seed, keys: ks, pick, ...(nobook && { book: null }) }); let came = Math.max(0, by(r.picks[0].id).an.energy.findIndex(v => v > 0.02)), from = 0;
  const k = id => { const a = by(id).an, e = RECS[id].an; return Math.round((a.first - e.first) * e.bpm / 240); };   // the simulator measures at 22 kHz: two records count their bars from one bar later than the table and the page do
  came += k(r.picks[0].id);
  presses.forEach((p, i) => { const until = Math.min(presses[i + 1]?.s ?? Infinity, minutes * 60); if (!p.early && !p.going && p.ask) ASKED.push({ persona, style, seed, key: p.key, s: p.s, wait: +((r.mixes.find(m => m.at > p.s)?.at ?? Infinity) - p.s).toFixed(1), left: until - p.s }); });
  return r.mixes.map((m, i) => { const p = m.keyed ? presses.findLast(x => x.s < m.at + 1 && x.lead === m.from && asksFor(x.key, false)) : null;
    const j = { persona, style, seed, nobook, n: i, from: m.from, to: m.to, kind: m.kind, type: m.type, L: m.L, fromBar: m.fromBar + k(m.from), cueBar: m.cueBar + k(m.to), came, heardBars: m.fromBar + k(m.from) - came, heardS: +(m.at - from).toFixed(1), bpm: +m.bpm.toFixed(2), toBpm: m.toBpm, score: m.score, mode: m.mode, key: p?.key ?? null, early: !!p?.early, pressBar: p ? +(p.bar + k(m.from)).toFixed(2) : null, fresh: p ? p.had !== m.to : null, wait: p && !p.early ? +(m.at - p.s).toFixed(1) : null, bars: m.bars + k(m.from), misfit: BOOK.misfit(m.from, m.to), min: +(m.at / 60).toFixed(1) }; came = j.cueBar; from = m.at; return j; });
}

// ---------- the render ----------
// renderPair() starts a record at its first bar and has no table when a key is pressed, so its page gets the real engine in a thin coat: it starts the lead late in the record, as if it had come in at bar "came",
// presses the key at its bar and cues the new record then if the key changed it, and keeps the two solo renders. The engine itself is the file in public/, untouched.
const COAT = "export * from '/dj-engine.js?real'; import { createDecks as real } from '/dj-engine.js?real'; import { dress, openBook } from '/dj-mixes.js';" +
  "const rr = OfflineAudioContext.prototype.startRendering; OfflineAudioContext.prototype.startRendering = async function () { const b = await rr.call(this); (globalThis.__out ??= []).push(b); return b; };" +
  "const recs = await fetch('/dj-records.json').then(r => r.json());" +
  "export async function createDecks(ctx, o) { const J = globalThis.__job; let first = J.debt, book = J.nobook ? null : o.book; if (book) book = { ...book, options: (a, b) => (J.force ? [J.force] : book0.options(a, b)), drops: (a, b) => (J.kind === 'swap' ? book0.drops(a, b) : []) }; const book0 = o.book;" +
  " const eng = await real(ctx, { ...o, book, rnd: () => { if (first != null) { const v = first; first = null; return v; } return o.rnd(); } }), { start, cue } = eng; eng.montageOK = J.mode === 'montage';" +
  " const ready = async t => { if (!J.nobook) dress([Object.assign(t, { size: recs.records[t.id].size, mtimeMs: recs.records[t.id].mtime, bpm: recs.records[t.id].bpm })], recs); await eng.prepare(t); };" +
  " eng.start = async t => { await ready(t); const e = t.an.energy; e.findIndex = () => J.startBar; await start(t); delete e.findIndex; eng._decks[0].cameIn = J.came; };" +
  " eng.cue = async t => { await ready(t); if (J.ask == null) return cue(t); const at = 1.2 + (J.pressBar - J.startBar) * 240 / eng.lead.an.bpm; if (!J.fresh) await cue(t); eng.run(Math.max(1.3, at)); const p = J.fresh && cue(t); if (J.key === 'LAST') eng.last(); else eng.request(J.ask); await p; };" +
  " return eng; }";
async function coat(page) { await page.route(/\/dj-engine\.js$/, r => r.fulfill({ body: COAT, contentType: 'text/javascript' })); }
const gaming = async () => { for (;;) { try { execFileSync('pgrep', ['-x', 'dota2']); } catch { return; } await new Promise(r => setTimeout(r, 30000)); } };
async function serve() {
  if (process.env.RENDER_URL) { if (new URL(process.env.RENDER_URL).port === '5310') throw new Error('5310 is the live app: use a stub server'); return { url: process.env.RENDER_URL, stop() {} }; }
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); }), data = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-check-')), url = 'http://localhost:' + port + '/style.css';
  const p = spawn(process.execPath, ['--import', path.join(ROOT, 'test', 'stub-apis.mjs'), path.join(ROOT, 'server.mjs')], { env: { ...process.env, PORT: String(port), DATA_DIR: data }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { if (await fetch(url).then(r => r.ok, () => false)) return { url, stop: () => p.kill() }; await new Promise(r => setTimeout(r, 100)); } p.kill(); throw new Error('the stub server did not start');
}
const LEAD_IN = 16, TAIL = 10, FADE = 2;                                       // bars looked at before and after a mix; the render starts 28 bars before it (or the key), and earlier where the DJ rides the tempo first (1/4 BPM every 4 bars)
export async function check(page, job, keep) {
  const long = job.kind === 'swap' ? job.fromBar - (RECS[job.from].an.cues.breaks.find(([s, e]) => job.fromBar >= s && job.fromBar < e)?.[0] ?? job.fromBar) : 0, startBar = Math.max(job.came, Math.floor(Math.min(job.pressBar ?? Infinity, job.fromBar) - 28 - long - 16 * Math.abs((job.bpm ?? RECS[job.from].an.bpm) - RECS[job.from].an.bpm))), P = PERSONA[job.persona], ask = job.key === 'LAST' ? 'blend' : job.key ? asksFor(job.key, false) : null;
  await page.reload(); await page.evaluate(j => { globalThis.__job = j; }, { ...job, startBar, ask, debt: null });
  const r = await renderPair(page, { ...C[job.from] }, { ...C[job.to] }, 'table', { persona: job.persona }); if (r.info.start == null) return { ...job, failed: 'no mix in the render' };
  if (job.fresh && job.key && job.type && (job.type === 'cut') !== (r.info.type === 'cut')) return check(page, { ...job, fresh: false }, keep);   // the set had ridden the tempo towards another record before the key; with the new one on the deck from the start the render gets there too
  const { info } = r, t = new Map(info.beats.map(([s, b]) => [b, s])), i0 = 2 * LEAD_IN, L = Math.max(0, info.end - info.start), bar = 240 / info.bpm, len = Math.max(0, Math.round(2 * L / bar)), at = j => t.get(info.M + 2 * j) ?? info.start + j * bar / 2, n = i0 + len + 2 * TAIL, edges = Array.from({ length: n + 1 }, (_, j) => Math.max(0, at(j - i0)));
  const parts = []; for (let k = 0; k < 3; k++) { const b = await page.evaluate(k => { const b = globalThis.__out.at(k - 3), L = b.getChannelData(0), R = b.getChannelData(1), o = new Int16Array(b.length); for (let i = 0; i < o.length; i++) o[i] = Math.max(-1, Math.min(1, (L[i] + R[i]) / 2)) * 32767; const u = new Uint8Array(o.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }, k), u = Buffer.from(b, 'base64'); parts.push(Float32Array.from(new Int16Array(u.buffer, u.byteOffset, u.length >> 1), v => v / 32768)); }
  const [full, sA, sB] = parts, lv = { full: levels(full, edges), A: levels(sA, edges), B: levels(sB, edges), rawA: rawLevels(job.from, info.tbA, -i0, n), rawB: rawLevels(job.to, info.tbB, -i0, n) };
  if (keep) wav(await page.evaluate(() => { const b = globalThis.__out.at(-3), c = [0, 1].map(i => b.getChannelData(i)), o = new Int16Array(2 * b.length); for (let i = 0; i < o.length; i++) o[i] = Math.max(-1, Math.min(1, c[i % 2][i >> 1])) * 32767; const u = new Uint8Array(o.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }), keep, SR, 2);   // stereo, 48 kHz: for ears
  const nb = Math.max(1, Math.ceil(len / 2)), grid = { bpm: info.bpm, first: 0, phrase: 0 }, cutTo = (x, a, bars) => x.slice(Math.max(0, Math.round(a * SR)), Math.max(0, Math.round((a + bars * bar) * SR))), f = (x, a, bars) => { const y = cutTo(x, a, bars); return features(y, y, { ...grid, bars }); }, sum = F => { const o = new Float64Array(36); F.ch.forEach((c, b) => c.forEach((v, i) => { o[i] += v * heard(F.ton[b] - G); })); return o; };
  const G = kdb(full, info.start - 8 * bar, info.start), before = f(sA, Math.max(0, info.start - 16 * bar), 16), after = f(sB, info.end, TAIL - 1), [na, nz] = [sum(before), sum(after)], notes = { A: f(sA, info.start, nb), B: f(sB, info.start, nb), G }, some = v => v.reduce((a, b) => a + b, 0) > 50;
  const swap = info.moves.filter(m => m.deck !== info.from && m.what === 'eq0' && m.to >= 0 && m.at >= info.start - 0.5 && m.at < info.end + 1)[0], hit = swap && (swap.audio ? swap.audio.at + swap.audio.dur / 2 : swap.at + swap.dur), land = info.type === 'cut' || !swap ? 0 : Math.round((hit - info.start) / bar), brk = info.drop ? info.breaksA.find(([s, e]) => info.tbA >= s && info.tbA < e) : null, lost = brk ? info.tbA - brk[0] : 0, k0 = Math.max(0, info.start - (8 + lost) * bar);   // a drop mix starts in a break of the old record: its level is judged against the groove before that
  const g = gates({ ...r, beats: info.beats, start: info.start, moves: info.moves, info: { ...info, quick: job.kind === 'quick' } });
  const res = judge(lv, i0, i0 + len, { bar, key: job.key, notes, g, beatless: C[job.from].beatless || C[job.to].beatless, vocals: C[job.from].vocal && C[job.to].vocal, keyJump: some(na) && some(nz) ? misfit({ lead: 1, notes: na, bpm: 1 }, { lead: 1, notes: nz, bpm: 1 }) : null, at: { a0: brk ? info.tbA - brk[1] : info.tbA - info.phraseA, b0: info.tbB - info.phraseB, land }, ownB: ownOf(job.to), grooveB: ownOf(job.to)[0], heardBars: info.tbA - job.came, k: { before: kdb(full, k0, k0 + 8 * bar), after: kdb(full, info.end, info.end + 8 * bar) } });
  const rel = lv.full.p.map(v => [0, 1, 2, 3].map(b => +(db(v[b]) - db(med(lv.full.p.slice(i0 - 16, i0).map(q => q[b])))).toFixed(1)));
  return { ...job, got: { type: info.type, tbA: info.tbA, tbB: info.tbB, bars: r2(L / bar), bpm: r2(info.bpm) }, same: info.tbA === job.fromBar && info.tbB === job.cueBar, ...res, rel, startS: r2(info.start) };
}
async function each(jobs, f, par = 3) {
  const { url, stop } = await serve(), todo = jobs.slice(); try {
    await Promise.all(Array.from({ length: Math.min(par, todo.length) }, async () => { let w = null, n = 0; while (todo.length) { const j = todo.shift(); await gaming(); if (!w) { w = await renderPage(url); await coat(w.page); } try { await f(w.page, j); } catch (e) { console.error(j.from, '->', j.to, e.message.split('\n')[0], w.errors.slice(-2).join(' | ')); await w.browser.close(); w = null; } if (++n % 12 === 0 && w) { await w.browser.close(); w = null; } } await w?.browser.close(); }));
  } finally { stop(); }
}

// ---------- modes ----------
const land = m => (m.type === 'cut' ? 0 : m.kind === 'quick' ? 4 : m.kind === 'swap' ? m.L - FADE : m.L / 2);   // bars from the start of a mix to where the new record takes over
const read = f => JSON.parse(fs.readFileSync(path.join(dir, f))), lines = f => { try { return fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } }, share = (l, f) => (l.length ? (100 * l.filter(f).length / l.length).toFixed(0) : '-') + '%', id = j => [j.persona, j.style, j.seed, j.keys, j.n, j.nobook].join(' ');
const line = r => String(r.score).padStart(3) + '  ' + [r.persona, r.style].join(' ').padEnd(16) + ' ' + (r.key ?? (r.nobook ? 'own songs' : 'unasked')).padEnd(9) + ' ' + String(r.kind).padEnd(6) + ' ' + r.from + ' (' + r.got?.tbA + ') -> ' + r.to + ' (' + r.got?.tbB + ') ' + r.got?.bars + ' bars: ' + (r.faults ?? []).map(f => f[2]).join('; ');
const KEYS = ['NEXT', 'HARDER', 'CALMER', 'DOWN', 'SKIP'];
const modes = {
  async plan() {
    fs.mkdirSync(dir, { recursive: true }); const out = [], only = +opt('--seed', 0), seeds = only || +opt('--seeds', 2), STYLE = ['psy', 'techno', 'house', 'melodic', 'trance', 'mix'], one = async o => out.push(...(await set(o)).map(m => ({ ...m, keys: o.keys?.length ?? 0 })));
    for (const persona of Object.keys(PERSONA)) for (const style of STYLE) for (let seed = only || 1; seed <= seeds; seed++) {
      const rnd = lcg(seed * 131 + persona.length * 17 + style.length * 7 + 3); rnd(); await one({ persona, style, seed }); if (seed === (only || 1)) await one({ persona, style, seed: 8 + seed, nobook: true, minutes: 40 });
      const keys = []; for (let min = 2 + 3 * rnd(), i = seed; min < 58; min += 2.5 + 5 * rnd(), i++) keys.push({ min, key: KEYS[i % 5] }); await one({ persona, style, seed, keys });
    }
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(out)); fs.writeFileSync(path.join(dir, 'asked.json'), JSON.stringify(ASKED)); modes.stats();
  },
  stats() {
    const all = read('plan.json'), rows = { unasked: all.filter(m => !m.key && !m.nobook && !m.keys), 'own songs (no table)': all.filter(m => m.nobook), ...Object.fromEntries(KEYS.map(k => [k, all.filter(m => m.key === k)])) }, an = id => RECS[id].an;
    for (const [k, l] of Object.entries(rows)) { const kinds = {}; for (const m of l) { const q = m.kind + (m.kind === 'blend' ? m.L : ''); kinds[q] = (kinds[q] || 0) + 1; }
      console.log(k.padEnd(21), l.length, 'mixes; in under 1 bar', share(l, m => m.type === 'cut'), '; old record heard under 100 s', share(l, m => m.heardS < 100), 'under 64 bars', share(l, m => m.heardBars < 64), 'median', med(l.map(m => m.heardS)), 's; takes over off an 8-bar line of the new', share(l, m => off8(m.cueBar + land(m) - an(m.to).phrase) > 0), 'of the old', share(l, m => off8(m.fromBar + land(m) - an(m.from).phrase) > 0), '; keys misfit over 0.6', share(l.filter(m => m.misfit != null && m.type !== 'cut'), m => m.misfit > 0.6), JSON.stringify(kinds)); }
  },
  sample() {                                                         // round robin over DJ x style x how it was asked for, so that every one of them is there; a fixed seed
    const all = read('plan.json').filter(m => m.min > 0.5 && !m.early)   // (early: the render can't press a key before its record is in)
     , rnd = lcg(77), by = new Map(); for (const m of all.map(m => [rnd(), m]).sort((a, b) => a[0] - b[0]).map(x => x[1])) { const k = m.key ?? (m.nobook ? 'own' : 'unasked'); if (!by.has(k)) by.set(k, []); by.get(k).push(m); }
    const n = +opt('--n', 90), out = [], used = {}, rare = m => (used[m.persona] || 0) + (used[m.style] || 0) * 0.6 + (used[m.from] || 0) + (used[m.to] || 0), order = ['unasked', 'NEXT', 'unasked', 'HARDER', 'unasked', 'DOWN', 'unasked', 'CALMER', 'own', 'SKIP'];
    for (let i = 0; out.length < n && i < 20 * n; i++) { const l = by.get(order[i % 10]); if (!l?.length) continue; const m = l.reduce((a, b) => (rare(b) < rare(a) ? b : a)); l.splice(l.indexOf(m), 1); out.push(m); for (const k of [m.persona, m.style, m.from, m.to]) used[k] = (used[k] || 0) + 1; }
    fs.writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify(out)); console.log(out.length, 'jobs', JSON.stringify(used));
  },
  async render() {
    const done = new Set(lines('results.jsonl').map(id)), t0 = Date.now(); let n = 0; const jobs = read('jobs.json').filter(j => !done.has(id(j)));
    await each(jobs, async (page, j) => { const r = await check(page, j, process.argv.includes('--wav') ? path.join(dir, id(j).replace(/ /g, '-') + '.wav') : null); fs.appendFileSync(path.join(dir, 'results.jsonl'), JSON.stringify(r) + '\n'); console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', ++n + '/' + jobs.length, r.failed ?? line(r), r.same ? '' : '(planned ' + j.fromBar + ' -> ' + j.cueBar + ')'); }, +opt('--par', 3));
  },
  report() {
    const all = lines('results.jsonl'), ok = all.filter(r => r.m), q = (l, f) => { const s = l.map(f).filter(Number.isFinite).sort((a, b) => a - b); return [0.1, 0.25, 0.5, 0.75, 0.9].map(x => s[Math.floor(x * s.length)]).join(' / '); };
    const groups = { all: ok, unasked: ok.filter(r => !r.key && !r.nobook), 'own songs': ok.filter(r => r.nobook), ...Object.fromEntries(KEYS.map(k => [k, ok.filter(r => r.key === k)])), ...Object.fromEntries(Object.keys(PERSONA).map(k => [k, ok.filter(r => r.persona === k)])), ...Object.fromEntries(['psy', 'techno', 'house', 'melodic', 'trance', 'mix'].map(k => ['in ' + k, ok.filter(r => r.style === k)])) };
    console.log(all.length, 'renders,', all.length - ok.length, 'without a mix; the bars of the simulated set met in', share(ok, r => r.same)); console.log('score: 10 / 25 / 50 / 75 / 90%, no fault, share with each fault');
    for (const [k, l] of Object.entries(groups)) if (l.length) console.log(k.padEnd(12), String(l.length).padStart(3), q(l, r => r.score).padEnd(26), share(l, r => !r.faults.length).padStart(4), Object.keys(WEIGHTS).map(w => w + ' ' + share(l, r => r.sev[w] >= 0.5)).join(', '));
    for (const k of ['replaceBars', 'gapBars', 'twoBassBars', 'clashBars', 'clutterBars', 'kickMs', 'level', 'heardS', 'keyJump', 'timbre']) console.log(k.padEnd(12), q(ok, r => r.m[k])); for (let b = 0; b < 4; b++) console.log(('step ' + BANDS[b][2]).padEnd(12), q(ok, r => Math.abs(r.m.steps[b][0])));
    for (const r of [...ok].sort((a, b) => a.score - b.score).slice(0, +opt('--worst', 20))) console.log(line(r));
  },
  gates() {                                                          // the thresholds are judgement (25 Dec 2026), not learned; SKIP is told, not judged: it is the key that means now
    let bad = 0; const gate = (name, v, max, min, unit = '%') => { const ok = Number.isFinite(v) && (max == null || v <= max) && (min == null || v >= min); if (!ok) bad++; console.log((ok ? 'pass ' : 'FAIL ') + name.padEnd(66) + String(r2(v)).padStart(7) + unit + (max == null ? ', at least ' + min : ', at most ' + max)); }, pc = (l, f) => 100 * l.filter(f).length / l.length, an = id => RECS[id].an;
    const P = read('plan.json'), live = P, rows = { unasked: P.filter(m => !m.key && !m.nobook), 'own songs': P.filter(m => m.nobook), Next: P.filter(m => m.key === 'NEXT'), Harder: P.filter(m => m.key === 'HARDER'), Calmer: P.filter(m => m.key === 'CALMER'), 'Not this': P.filter(m => m.key === 'DOWN') }, beatless = m => C[m.from].beatless || C[m.to].beatless;
    for (const [k, max] of [['Next', 1], ['Calmer', 1], ['Harder', 8], ['Not this', 2], ['unasked', 1], ['own songs', 1]]) gate('replaced in under 1 bar: ' + k, pc(rows[k].filter(m => live.includes(m)), m => m.type === 'cut'), max);
    const why = m => Math.abs(m.bpm / m.toBpm - 1) > 0.0399 || m.bars - m.fromBar < 12.5;
    const odd = P.filter(m => m.type === 'cut' && m.key !== 'SKIP' && !why(m)); gate('cuts without a reason (tempo, record\'s end)', odd.length, 0, null, ''); for (const m of odd.slice(0, 8)) console.log('       ', m.persona, m.style, m.key ?? 'unasked', m.kind, m.from, m.fromBar, '/', m.bars, '->', m.to);
    const blends = live.filter(m => m.type !== 'cut' && !beatless(m)); for (const [k, l] of Object.entries(rows)) gate('takes over off an 8-bar line of the new record: ' + k, pc(l.filter(m => blends.includes(m)), m => off8(m.cueBar + land(m) - an(m.to).phrase) > 0), 0);
    const short = live.filter(m => m.kind === 'blend' && m.L < 16); gate('8-bar blends', pc(live, m => short.includes(m)), 0.5); gate('8-bar blends with 20 bars left or more', short.filter(m => m.bars - m.fromBar >= 20).length, 0, null, '');
    gate('unasked, not a montage: the old record heard under 100 s', pc(rows.unasked.filter(m => m.mode !== 'montage'), m => m.heardS < 100), 2);
    // (Over whole sets, with whatever the hands are doing at that moment. hands.test.mjs presses at set times and holds ↓ to 10 and 18 s.)
    for (const [k, a, b] of [['Next', 30, 45], ['Not this', 11, 19]]) { const l = rows[k].filter(m => m.wait != null), bar = m => 240 / m.bpm; gate(k + ': seconds to the new bass (median)', med(l.map(m => m.wait + land(m) * bar(m))), a, null, ' s'); gate(k + ': seconds until the old record is gone (median)', med(l.map(m => m.wait + m.L * bar(m))), b, null, ' s'); }
    const A = (() => { try { return read('asked.json'); } catch { return []; } })(); for (const [key, k, max] of [['NEXT', 'Next', 45], ['HARDER', 'Harder', 45], ['CALMER', 'Calmer', 45], ['DOWN', 'Not this', 20], ['SKIP', 'Skip', 8]]) { const l = A.filter(a => a.key === key && a.left > max); gate(k + ': no mix within ' + max + ' s, of ' + l.length + ' keys', pc(l, a => a.wait > max), 1); }
    const R = lines('results.jsonl').filter(r => r.m); if (R.length) {
      const J = R.filter(r => r.key !== 'SKIP'), g = { unasked: J.filter(r => !r.key && !r.nobook), 'own songs': J.filter(r => r.nobook), Next: J.filter(r => r.key === 'NEXT'), Harder: J.filter(r => r.key === 'HARDER'), Calmer: J.filter(r => r.key === 'CALMER'), 'Not this': J.filter(r => r.key === 'DOWN') }, mid = l => med(l.map(r => r.score));
      gate('renders, SKIP apart', J.length, null, 100, ''); for (const [k, min] of [['unasked', 85], ['own songs', 83], ['Next', 80], ['Harder', 80], ['Calmer', 80], ['Not this', 74]]) gate('median score: ' + k + ' (' + g[k].length + ')', mid(g[k]), null, min, ''); gate('10th percentile of the score', J.map(r => r.score).sort((a, b) => a - b)[Math.floor(0.1 * J.length)], null, 70, '');
      for (const [k, max] of [['abrupt', 8], ['phrase', 4], ['clash', 12], ['step', 40], ['drain', 8], ['twoBasses', 0], ['kicks', 3]]) gate('fault: ' + k, pc(J, r => r.sev[k] >= 0.5), max);
      const old = opt('--old'), O = old ? fs.readFileSync(path.join(old, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.m && r.key !== 'SKIP') : []; if (O.length) for (const k of ['persona', 'style']) for (const v of [...new Set(J.map(r => r[k]))]) { const now = J.filter(r => r[k] === v), was = O.filter(r => r[k] === v); if (now.length && was.length) gate('median ' + v + ' (' + now.length + ') against the old code (' + was.length + ')', mid(now), null, mid(was), ''); }
    }
    console.log(bad ? bad + ' gates fail' : 'all gates pass'); process.exitCode = bad ? 1 : 0;
  },
  async untouched() {                                                // 24-bar "mixes" that are not there, on phrase lines of single records clear of their breaks
    const rows = []; for (const t of Object.keys(RECS).filter((_, i) => i % 3 === 0)) { const { an } = RECS[t], sp = []; for (let b = an.phrase + 16; b + 32 < Math.min(an.bars, an.cues.outro); b += 8) if (b - 16 >= an.groove && !an.cues.breaks.some(([s, e]) => b + 28 > s && b - 16 < e)) sp.push(b); if (!sp.length) continue; const b = sp[sp.length >> 1], full = rawLevels(t, b, -32, 32 + 32 + 20); rows.push({ t, b, ...judge({ full, A: full, rawA: full }, 32, 64, {}) }); }
    const f = k => share(rows, r => r.sev[k] >= 0.5), q = b => { const s = rows.map(r => Math.abs(r.m.steps[b][0])).sort((x, y) => x - y); return [0.5, 0.9, 0.95].map(x => s[Math.floor(x * s.length)]).join(' / '); };
    console.log(rows.length, 'stretches: a step or fall', f('step'), rows.filter(r => r.faults.length).map(r => r.t + ' ' + r.b + ': ' + r.faults.map(f => f[2])).join(' | '), ', no bass', f('bassGap'), '; largest step per band, 50 / 90 / 95%:', BANDS.map((x, b) => x[2] + ' ' + q(b)).join(', ')); return rows;
  },
  async evidence() {                                                 // both: the recording itself, and the same mixes made again offline (same bars, same keys), which also shows how far a render can be trusted
    const [web, out] = [dir, rest[0]], J = JSON.parse(fs.readFileSync(web.replace('.webm', '.json'))), log = J.log.filter(l => l.id), x = pcm(web), persona = opt('--persona', 'kai'), mixes = []; fs.mkdirSync(out, { recursive: true });
    for (const [i, l] of log.entries()) if (l.mix != null) { const nx = log.slice(i + 1).find(m => m.id !== l.id), bar = 240 / l.bpm, L = Math.round((nx.ctx + 1.2 - l.ctx) / bar), s = l.ctx - l.mix * L * bar, key = J.log.filter(e => e.press && e.t < l.t && e.t > l.t - 30).at(-1); mixes.push({ from: l.id, to: nx.id, bar, L, s, off: l.t - l.ctx - J.info.soundAt, key: key?.press.toUpperCase() ?? null, press: key && (s - (key.t - (l.t - l.ctx))) / bar }); }   // (the engine tells of a new lead 1.2 s before it is one)
    let came = 0, was = 1.2; const res = [];
    await each([0], async page => { for (const m of mixes) {
      const fromBar = came + Math.round((m.s - was) / m.bar), job = { persona, style: 'psy', from: m.from, to: m.to, came, fromBar, kind: m.L === 12 ? 'swap' : 'blend', key: m.key, pressBar: m.key ? fromBar - m.press : null, fresh: true }; let r = await check(page, job, path.join(out, m.from + '--' + m.to + '.wav'));
      const e = m.s + m.off, h = m.bar / 2, len = 2 * m.L, lv = { full: levels(x, Array.from({ length: 53 + len }, (_, j) => Math.max(0, e + (j - 32) * h))) }; if (r.m) { lv.rawA = rawLevels(m.from, r.got.tbA, -32, 52 + len); lv.rawB = rawLevels(m.to, r.got.tbB, -32, 52 + len); }
      const w = judge(lv, 32, 32 + len, { bar: m.bar, key: m.key === 'LAST' ? 'CALMER' : m.key, heardBars: fromBar - came, at: r.m && { a0: r.got.tbA - RECS[m.from].an.phrase, b0: r.got.tbB - RECS[m.to].an.phrase, land: r.m.land }, k: { before: kdb(x, Math.max(0, e - 8 * m.bar), e), after: kdb(x, e + m.L * m.bar, e + (m.L + 8) * m.bar) } }), rel = lv.full.p.map(v => [0, 1, 2, 3].map(b => +(db(v[b]) - db(med(lv.full.p.slice(16, 32).map(q => q[b])))).toFixed(1)));
      const gap = r.rel ? [0, 1, 2, 3].map(b => r2(med(rel.slice(16).map((v, j) => Math.abs(v[b] - (r.rel[j + 16]?.[b] ?? NaN))).filter(Number.isFinite)))) : null;
      console.log('\n' + m.from + ' -> ' + m.to, 'at', (e / 60 | 0) + ':' + (e % 60).toFixed(1).padStart(4, '0'), m.key ?? 'unasked', m.L, 'bars, from bar', fromBar, '\n  recording', w.score, w.faults.map(f => f[2]).join('; '), JSON.stringify(w.m), '\n  render   ', r.failed ?? line(r), JSON.stringify(r.m), '\n  render against recording, dB per band (median half-bar):', JSON.stringify(gap)); res.push({ ...m, fromBar, recording: { ...w, rel }, render: r }); came = r.got?.tbB ?? 0; was = m.s; } }, 1);
    fs.writeFileSync(path.join(out, 'evidence.json'), JSON.stringify(res));
  },
  selftest() {                                                       // Node alone: two records laid side by side by hand, then broken on purpose
    const pick = Object.keys(RECS).filter(t => { const { an } = RECS[t]; return an.bars > 140 && !an.cues.breaks.some(([s, e]) => e > 40 && s < 100) && an.groove <= 40; }).slice(0, 2); assert.equal(pick.length, 2);
    const n = 84, [A, B] = pick.map(t => rawLevels(t, 56, -32, n)), copy = l => ({ p: l.p.map(v => v.slice()), s: l.s.map(v => v.slice()) }), has = (r, k) => r.faults.some(f => f[0] === k), one = judge({ full: A, A, rawA: A }, 32, 64); assert.deepEqual(one.faults, [], 'an untouched stretch of ' + pick[0]);
    const hole = copy(A); for (let j = 48; j < 51; j++) hole.p[j][0] /= 100; assert.ok(has(judge({ full: hole, A: hole, rawA: A }, 32, 64), 'bassGap'));
    const own = [0, 1, 2, 3].map(b => { const l = B.p.map(v => v[b]).sort((x, y) => x - y); return db(l[l.length >> 1]); }), slow = copy(B); slow.p.forEach((v, j) => { if (j > 40 && j < 60) v[2] /= 100 ** Math.min(1, (j - 40) / 8); }); const with_ = l => judge({ full: l, A, B: l, rawA: A, rawB: B }, 32, 64, { ownB: own, at: { a0: 0, b0: 0, land: 0 } }); assert.ok(has(with_(slow), 'drain') && !has(with_(B), 'drain'), 'the mids drain away over 4 bars');
    const loud = copy(A); for (let j = 48; j < n; j++) loud.p[j][2] /= 10 ** 0.7; assert.ok(has(judge({ full: loud, A: loud, rawA: A }, 32, 64), 'step'));
    const g = (l, f) => ({ p: l.p.map((v, j) => v.map(x => x * f(j))), s: l.s.map((v, j) => v.map(x => x * f(j))) }), add = (a, b) => ({ p: a.p.map((v, j) => v.map((x, i) => x + b.p[j][i])), s: a.s.map((v, j) => v.map((x, i) => x + b.s[j][i])) }), mix = (len, d = 0) => { const up = j => Math.max(0, Math.min(1, (j - 32 + 1e-9) / len)), a = g(A, j => 1 - up(j)), b = g(B, up); return judge({ full: add(a, b), A: a, B: b, rawA: A, rawB: B }, 32, 32 + len, { at: { a0: d, b0: d, land: 0 } }); };
    assert.ok(has(mix(1), 'abrupt') && !has(mix(32), 'abrupt')); assert.ok(has(mix(32, 4), 'phrase') && !has(mix(32), 'phrase')); console.log('ok:', pick.join(', '));
  },
};
if (process.argv[1] === import.meta.filename) { if (!modes[mode]) { console.log('usage: node test/mix-check.mjs plan|sample|render|report|gates|stats|evidence|untouched|selftest <dir>'); process.exit(2); } await modes[mode](); }
