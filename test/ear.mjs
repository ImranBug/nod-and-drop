// The ear: QA for the DJ's transitions (DJ-PLAN §4.4, research/astra-ear.md §c). Local DSP runs first on everything and is the hard
// gate for anything measurable; Astra (opt-in, paid, dev budget) listens second, only to clips that already pass locally.
//   RENDER_URL=http://localhost:5311/style.css node test/ear.mjs transitions [outdir] [--astra] [--ab <olddir>] [--persona <id>] [--pairs a:b:kind,...] [--calm]
//     (kind 'table': unasked, where the table of prepared mixes says, with the whole record before it; --calm: as in working mode)
//   node test/ear.mjs selftest [outdir]        synthetic defects built from crate FLACs (Node only, free)
//   RENDER_URL=... node test/ear.mjs meter     the live meter's offline acceptance: 10 ms spread, a clean pair, render-time cost
//   node test/ear.mjs layers <outdir> <dir>:<n>,...   decks 3 and 4: Astra on blind pairs made by layers-ear.mjs (paid)
//   node test/ear.mjs video <clip.mp4>         the one-off Astra video probe (≤ $0.15, dev budget)
// Writes <outdir>/ear-report.json and sets process.exitCode = 1 on any failure. RENDER_URL must be a stub server, never 5310.
// Paid calls: a fresh openLedger() before each one (the $30 cap and the dev budget, re-read), plus EAR_LINE (default $0.80: stream Q's
// dev line, counting every ledger entry whose purpose starts with 'ear' or 'video probe') and a $0.25 cap per --astra run.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { renderPage, renderPair, crate, wav, offset, seconds, feat, PAIRS } from './dj-check.mjs';
import { kickFront, kPower } from '../public/dj-sound.js'; import { openLedger, astraCost, astraEstimate } from '../ledger.mjs';

const ROOT = path.join(import.meta.dirname, '..'), LEDGER = path.join(ROOT, 'ledger.jsonl'), argv = process.argv.slice(2), flag = f => argv.includes(f), opt = f => argv.includes(f) ? argv[argv.indexOf(f) + 1] : null;
const [mode] = argv, out = argv[1] && !argv[1].startsWith('--') ? path.resolve(argv[1]) : path.join(os.tmpdir(), 'ear'), EAR_LINE = +(process.env.EAR_LINE || 0.80), RUN_CAP = 0.25;
// One pair per blend family and the cut. Add E's cut kinds with --pairs a:b:kind.
export const EAR_PAIRS = [...PAIRS, ['undertow', 'basement-loop', 'blend'], ['assembly-line', 'undertow', 'blend'], ['warehouse-lights', 'acid-rain', 'blend'],
  ['basement-loop', 'tiny-machines', 'blend'], ['foundry', 'northern-light', 'blend'], ['pressure', 'night-forest', 'blend'],
  ['concrete', 'warehouse-lights', 'quick'], ['forest-spiral', 'mantra', 'quick'], ['undertow', 'basement-loop', 'quick'], ['concrete', 'warehouse-lights', 'short'], ['glass-rivers', 'night-shift', 'short']];   // and the keys: DOWN, and RIGHT's half length

// ------------------------------------------------------------------ local gates -----------------------------------------------
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const onsets = clk => { const o = new Float32Array(clk.length); for (let k = 1; k < clk.length; k++) o[k] = Math.max(0, Math.sqrt(clk[k]) - Math.sqrt(clk[k - 1])); return o; };
const fold = (on, ks) => { const p = new Float64Array(141); for (const k of ks) for (let d = -40; d <= 100; d++) p[d + 40] += on[k + d]; return p; };
// The strongest second onset 8-80 ms from the main one in a beat-folded profile, as a fraction of the main one.
const grid2 = p => { let a = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[a]) a = i; let b = -1;
  for (let i = Math.max(1, a - 80); i < Math.min(p.length - 1, a + 81); i++) if (Math.abs(i - a) >= 8 && p[i] >= p[i - 1] && p[i] >= p[i + 1] && (b < 0 || p[i] > p[b])) b = i;
  return { lag: b < 0 ? 0 : Math.abs(b - a), ratio: b < 0 || !p[a] ? 0 : p[b] / p[a] }; };
const peakAt = (p, lag) => { let a = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[a]) a = i; let m = 0; for (let d = lag - 2; d <= lag + 2; d++) for (const i of [a - d, a + d]) if (i >= 0 && i < p.length) m = Math.max(m, p[i]); return p[a] ? m / p[a] : 0; };

// x = {beats: [[t, beatNo]], full/soloA/soloB: feat(), start, moves, info}. Returns {local, reasons: [{gate, t, detail}]}.
// Times are seconds into the render; a deck-related fault is timed at the moment the second deck became audible.
export function gates({ beats, full, soloA, soloB, sum: both, start, moves = null, info = {}, noLows = false }) {
  const bd = info.bpm ? 60 / info.bpm : beats[1][0] - beats[0][0], bar = 4 * bd, len = full.pow.length / 1000, R = [], add = (gate, t, detail) => R.push({ gate, t: +t.toFixed(2), detail });
  const from = info.from ?? 0, fades = (moves || []).filter(m => m.deck === from && m.what === 'fader' && m.to === 0 && m.at >= start - 0.5);
  const end = Math.max(start, ...fades.map(m => m.at + m.dur)), cut = end - start < 2 * bar, ms = t => Math.round(t * 1000);
  const sum = (x, a, b) => { let s = 0; for (let k = Math.max(0, ms(a)); k < Math.min(x.length, ms(b)); k++) s += x[k]; return s; };
  // A drop mix starts inside a break of A's and most of B's build, where no kick is there to time: A is judged on the 8 bars before its break, B from the drop on.
  const lost = info.drop ? info.tbA - (info.breaksA.find(([s, e]) => info.tbA >= s && info.tbA < e)?.[0] ?? info.tbA) : 0, sure = start + (info.drop || 0) * bar;
  const refA = [Math.max(0.5, start - (lost + 8) * bar), start - lost * bar], aLvl = med(Array.from({ length: Math.floor((refA[1] - refA[0]) * 10) }, (_, i) => sum(soloA.pow, refA[0] + i / 10, refA[0] + (i + 1) / 10)));
  let onsetB = start; for (let k = Math.max(0, ms(start - 2)); k + 5 < soloB.pow.length; k++) if (sum(soloB.pow, k / 1000, k / 1000 + 0.005) >= 1e-4 * aLvl / 20) { onsetB = k / 1000; break; }   // deck B becomes audible (-40 dB of A, 5 ms window)
  // B's kick front per 4 bars through the mix (for a cut or a quick mix: the 8 bars from its start). Windows after a blend, and windows inside a break of
  // B's, are left out: there the click band's loudest onset is not a kick. So are windows whose single beats don't agree (kickFront's
  // `steady`: a break's edges that cuesOf didn't mark), unless no window agrees (a broken beat: timed as a whole, as it repeats per bar).
  // `judged` says how many windows were timed, `unsteady` which bars of the mix were not.
  let A; for (let i = 0; i < 4 && !A?.steady; i++) { const o = offset(soloA.clk, beats, ...refA.map(t => t - 8 * i * bar)); if (!A || o.steady) A = o; }   // the last 8 bars whose beats agree: a bassline's click can sit 50 ms off the kick
  const wins = [], loose = []; let nWin = 0; for (let t = sure; t + 4 * bar <= Math.min(end - sure < 8 * bar ? sure + 8 * bar : end, len - 0.2) + 0.01; t += 4 * bar) { nWin++; const b = (info.tbB ?? 0) + (t - start) / bar; if ((info.breaksB || []).some(([s, e]) => b < e - 0.01 && b + 4 > s + 0.01)) continue; const o = offset(soloB.clk, beats, t, t + 4 * bar); if (o.q >= 3) (o.steady ? wins : loose).push([(t - start) / bar + 2, o.off, o.q]); }
  const unsteady = wins.length ? loose.map(w => Math.round(w[0] - 2)) : (wins.push(...loose), []);
  const offB = wins.length ? med(wins.map(w => w[1])) : null, local = { start: +start.toFixed(2), end: +end.toFixed(2), onsetB: +onsetB.toFixed(3), offA: A.q >= 3 ? A.off : null, offB: offB && +offB.toFixed(2), judged: `${wins.length}/${nWin}`, unsteady };
  if (!wins.length || A.q < 3) add('kick', onsetB, 'not measured: no clear kick to time on both decks');
  if (A.q >= 3 && offB != null && Math.abs(A.off - offB) > 5) add('kick', onsetB, `kicks ${Math.abs(A.off - offB).toFixed(1)} ms apart (A ${A.off}, B ${offB.toFixed(2)} ms vs the master beat)`);
  // Drift: a line through B's windows, and each window against A's kick before the mix.
  if (wins.length) {
    const n = wins.length, mx = wins.reduce((s, w) => s + w[0], 0) / n, my = wins.reduce((s, w) => s + w[1], 0) / n, sxx = wins.reduce((s, w) => s + (w[0] - mx) ** 2, 0);
    const slope = n >= 3 && sxx ? wins.reduce((s, w) => s + (w[0] - mx) * (w[1] - my), 0) / sxx : 0, worst = A.q >= 3 ? Math.max(...wins.map(w => Math.abs(w[1] - A.off))) : 0;
    Object.assign(local, { drift_ms_per_bar: +slope.toFixed(3), drift_worst_ms: +worst.toFixed(1), windows: wins.map(w => [w[0] - 2, +w[1].toFixed(1), w[2]]) });
    if (Math.abs(slope) > 0.25 || worst > 5) add('drift', onsetB, `B drifts ${slope.toFixed(2)} ms/bar, worst 4-bar window ${worst.toFixed(1)} ms off A`);
  }
  // Second grid: in each 4-bar window where both decks sound, a second onset 8-80 ms after the main one in the mix that neither deck has alone.
  const [oM, oA, oB] = [full, soloA, soloB].map(x => onsets(x.clk)); let flam = null;
  for (let t = start; t + 4 * bar <= Math.max(end, start + 4 * bar) + 0.01; t += 4 * bar) {
    const ks = beats.filter(([u]) => u >= t && u < t + 4 * bar).map(([u]) => ms(u)).filter(k => k > 102 && k + 102 < oM.length), fa = kickFront(soloA.clk, ks), fb = kickFront(soloB.clk, ks);
    if (ks.length < 8 || fa.q < 3 || fb.q < 3 || Math.min(fa.pk, fb.pk) < 0.01 * Math.max(fa.pk, fb.pk)) continue;
    const g = grid2(fold(oM, ks)), own = Math.max(peakAt(fold(oA, ks), g.lag), peakAt(fold(oB, ks), g.lag));
    if (g.ratio >= 0.5 && g.ratio - own > 0.3 && (!flam || g.ratio > flam.ratio)) flam = { t, lag: g.lag, ratio: +g.ratio.toFixed(2), own: +own.toFixed(2) };
  }
  local.flam = flam; if (flam) add('flam', onsetB, `a second grid ${flam.lag} ms after the beat at ${flam.t.toFixed(1)} s (${flam.ratio} of the main onset; ${flam.own} in either deck alone)`);
  // Loudness, measured where the DJ is responsible for it (the records' own breaks, drops and fills step 2-4 dB off the beat on clean
  // blends, so a 1.5 dB gate on the bare mix fails real music). Steps compare neighbouring windows of 2 beats (~1 s; a whole number of
  // beats, or the kick count in a sliding window alone moves it ~1.7 dB), at 10 ms hops, each timed at its peak:
  //  - the mix against the two decks' solo renders summed: a step there is the master path (limiter, gain), not the music;
  //  - across a cut: the 2 bars it lands on against the 2 bars it left, as the ear weighs them (K-weighted). Two beats of plain power (cutBeats) are only told:
  //    a fill before the cut or a heavier sub after it reads as a jump there.
  // Level: the 4 bars before the mix (A alone) against 4 bars from 1 s after it (B alone), K-weighted: where the mix lands the floor.
  const cumOf = f => { const c = new Float64Array(full.pow.length + 1); for (let k = 0; k < full.pow.length; k++) c[k + 1] = c[k] + f(k); return c; };
  const cum = cumOf(k => full.pow[k]), cs = cumOf(k => both.pow[k] || 0), at = (c, t) => c[Math.min(c.length - 1, Math.max(0, ms(t)))];
  const P = (a, b) => at(cum, b) - at(cum, a), S = (a, b) => at(cs, b) - at(cs, a), [w0, w1] = cut ? [start - 4, start + 4] : [start - 1, end + 1], W = 2 * bd, db = x => 10 * Math.log10(x + 1e-12);
  const js = []; for (let t = Math.max(W, w0 + W); t <= Math.min(len - W, w1 - W) + 1e-6; t += 0.01) js.push([t, db(P(t, t + W) / S(t, t + W)) - db(P(t - W, t) / S(t - W, t))]);
  let jump = 0; for (const [i, [t, j]] of js.entries()) if (js.slice(Math.max(0, i - 5), i + 6).every(([, v]) => Math.abs(v) <= Math.abs(j)) && Math.abs(j) > 1.5) add('loudness', t, `the mix steps ${j.toFixed(1)} dB where the decks alone don't (master path)`);
  // Mean power between master beats i and i + n.
  const beatsP = (i, n) => { const a = beats[Math.max(0, i)], b = beats[Math.min(beats.length - 1, i + n)]; return a && b && b[0] > a[0] ? P(a[0], b[0]) / (b[0] - a[0]) : 1e-12; }, idx = t => { const i = beats.findIndex(([u]) => u >= t - 0.02); return i < 0 ? beats.length - 1 : i; };
  const ck = [0]; for (const v of full.k) ck.push(ck.at(-1) + v); const kAt = t => { const p = Math.min(ck.length - 1, Math.max(0, t * 10)), i = Math.floor(p); return ck[i] + (p - i) * ((ck[i + 1] ?? ck[i]) - ck[i]); };
  const beatsK = (i, n) => { const a = beats[Math.max(0, i)], b = beats[Math.min(beats.length - 1, i + n)]; return a && b && b[0] > a[0] ? (kAt(b[0]) - kAt(a[0])) / (b[0] - a[0]) : 1e-12; };
  if (cut) { const i = idx(start); local.cutBeats_info = +(db(beatsP(i, 2)) - db(beatsP(i - 2, 2))).toFixed(2); jump = db(beatsK(i, 8)) - db(beatsK(i - 8, 8)); if (Math.abs(jump) > 1.5) add('loudness', start, `the cut lands ${jump.toFixed(1)} LU ${jump > 0 ? 'louder' : 'quieter'} (2 bars after against 2 before)`); }
  if (cut && start + 16 * bd < len) {                               // DJ-PLAN §10: a cut's echo tail is gone 2 beats after the cut (25 dB under B's groove)
    const tail = db(sum(soloA.pow, start + 2 * bd, start + 3 * bd) / bd) - db(sum(soloB.pow, start, start + 16 * bd) / (16 * bd)); local.tail_dB = +tail.toFixed(1);
    if (tail > -25) add('echo', start + 2 * bd, `A still rings ${(-tail).toFixed(1)} dB under B in the third beat after the cut`);
  }
  const lv = seconds(full.pow, cut ? start - 4 : start, cut ? start + 4 : end), range = lv.length ? Math.max(...lv) - Math.min(...lv) : 0;
  const level = db(beatsK(idx(end + 1), 16)) - db(beatsK(idx(refA[1]) - 16, 16));
  Object.assign(local, { cutJump: +jump.toFixed(2), level_dB: +level.toFixed(2), range_info: +range.toFixed(2), peak_dBTP: +(20 * Math.log10(full.tp || 1e-9)).toFixed(2) });
  if (Math.abs(level) > 3) add('loudness', end, `B comes out ${level.toFixed(1)} LU ${level > 0 ? 'louder' : 'quieter'} than A went in (4 bars each)`);
  if (full.tp > 10 ** (-0.95 / 20)) add('peak', start, `true peak ${local.peak_dBTP} dBTP (limit -1, measured to 0.05 dB)`);   // ponytail: no time for the peak
  if (moves && !noLows) {                                          // two low ends: both decks' lows within 12 dB of their own full bass, per beat
    const bt = beats.map(b => b[0]).filter(t => t >= start - 2 * bar && t < end + 2 * bar), lowOf = x => beats.map(([t], i) => i + 1 < beats.length ? sum(x.low, t, beats[i + 1][0]) : 0);
    const la = lowOf(soloA), lb = lowOf(soloB), p90 = a => { const s = a.filter(v => v > 0).sort((x, y) => x - y); return s[Math.floor(s.length * 0.9)] || 0; }, ra = p90(la) * 10 ** -1.2, rb = p90(lb) * 10 ** -1.2;
    const bothLow = beats.map(([t], i) => t >= bt[0] && t <= bt.at(-1) && la[i] > ra && lb[i] > rb), nBoth = bothLow.filter(Boolean).length;
    const swap = Math.max(0, ...moves.filter(m => m.deck === 1 - from && m.what === 'eq0' && m.to >= 0 && m.at >= start - 0.5 && m.at <= end).map(m => m.dur));
    Object.assign(local, { lowsOverlap_s: +(nBoth * bd).toFixed(2), swap_s: +swap.toFixed(2) });
    if (nBoth * bd > swap + bd + 1e-3) add('lows', beats[bothLow.indexOf(true)][0], `both low ends up for ${(nBoth * bd).toFixed(1)} s; the recipe's swap takes ${swap.toFixed(2)} s`);
  }
  {                                                                  // the floor needs a bass: no more than 2 bars of the mix 8 dB under both the 4 bars before it and the 4 after it
    const i0 = idx(sure), n = Math.round((end - sure) / bar) + 1, lowAt = b => { const a = beats[i0 + 4 * b], z = beats[i0 + 4 * b + 4]; return a && z ? db(sum(full.low, a[0], z[0])) : null; }, side = b => med([0, 1, 2, 3].map(k => lowAt(b + k)).filter(v => v != null));
    const ref = Math.min(info.drop ? side(-4 - info.drop - lost) : side(-4), side(n)) - 8; let run = 0, worst = 0, at = start; for (let b = 0; b < n; b++) { const v = lowAt(b); run = v != null && v < ref ? run + 1 : 0; if (run > worst) { worst = run; at = beats[i0 + 4 * (b - run + 1)][0]; } }
    local.noBass_bars = worst; if (worst > 2) add('bass', at, `no bass for ${worst} bars`);
  }
  if (info.M != null) {
    const ph = (tb, p) => ((tb - p) % 8 + 8) % 8 === 0;
    if (info.M % 4) add('placement', start, 'the mix starts off a bar line');
    else if (info.quick && !cut) { if (!ph(info.tbB + 2, info.phraseB)) add('placement', start, `the basses swap off a phrase line of B's (bar ${info.tbB + 2}, phrases from ${info.phraseB})`); }
    else if (!cut && !info.drop && !(ph(info.tbA, info.phraseA) && ph(info.tbB, info.phraseB))) add('placement', start, `blend off a phrase line (A at bar ${info.tbA}, phrases from ${info.phraseA}; B at bar ${info.tbB}, phrases from ${info.phraseB})`);
    else if (cut && (info.tbB % 1 || Math.abs(onsetB - start) > 0.015)) add('placement', onsetB, `cut off the downbeat (B at bar ${info.tbB}, heard ${((onsetB - start) * 1000).toFixed(0)} ms from it)`);
  }
  local.cut = cut; return { local, reasons: R };
}

// ------------------------------------------------------------------ Astra (paid) ------------------------------------------------
const env = () => Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE || path.join(import.meta.dirname, '../.env'), 'utf8').split('\n').map(l => l.match(/^\s*(?:export\s+)?(\w+)\s*=\s*["']?([^"'\s]+)/)).filter(Boolean).map(m => [m[1], m[2]]));
const obj = p => ({ type: 'object', additionalProperties: false, required: Object.keys(p), properties: p }), num = { type: 'number' }, str = { type: 'string' }, en = (...v) => ({ type: 'string', enum: v });
const TYPES = en('off_beat_flam', 'phase_clash', 'bass_clash', 'key_clash', 'abrupt_change', 'level_jump', 'harsh_highs', 'mud', 'distortion', 'other');
const RUBRIC = `You are the QA ear for an AI DJ: a veteran club DJ and mastering engineer listening on studio monitors.
You will hear ONE excerpt (20-80 s) of a DJ mix rendered offline. It may be perfectly clean, or it may contain one or more mixing or sound problems. Report only what you actually hear in this audio; an empty issue list is a valid answer.
Issue types:
- off_beat_flam: drum hits that should coincide land slightly apart: doubled, smeared or galloping kicks/hats, two beat grids, a trainwreck.
- phase_clash: hollow, thin, flanging or comb-filtered sound, as when the same or similar material plays twice slightly out of time.
- bass_clash: two basslines or two low ends at once: muddy, rubbing, beating or boomy low end.
- key_clash: harmonic or melodic content in different keys rubbing: sour, detuned, wonky.
- abrupt_change: a sudden cut, jump or switch that is unprepared or not on a musical boundary.
- level_jump: a sudden loudness step up or down.
- harsh_highs: piercing, fizzy, brittle or aliased treble.
- mud: congested low-mids, lack of clarity.
- distortion: clipping, crackle, pumping or other artefacts.
- other.
Timestamps are seconds from the start of this excerpt, to 0.1 s. Scores: smoothness 1-10 (10 = as clean as a top club DJ's mix), crowd_hooked 1-10 (would a club crowd keep dancing through this?).`;
const SPEC = {
  qa: { system: RUBRIC, ask: 'Listen to the whole excerpt and fill in the QA report.', name: 'mix_qa', schema: obj({ tempo_bpm: num, issues: { type: 'array', items: obj({ start_s: num, end_s: num, type: TYPES, severity: en('low', 'medium', 'high'), confidence: num, heard: str }) }, smoothness: num, crowd_hooked: num, summary: str }) },
  pair: { system: RUBRIC.replace('You will hear ONE excerpt (20-80 s)', 'You will hear TWO excerpts (Clip A, then Clip B, about 25 s each)'), ask: 'Clip A and Clip B follow. They may be identical in quality or one may have problems. Compare them as a mix engineer and fill in the report; timestamps are from the start of each clip.', name: 'mix_ab', schema: obj({ better: en('A', 'B', 'same'), a_smoothness: num, b_smoothness: num, differences: { type: 'array', items: obj({ clip: en('A', 'B'), start_s: num, type: TYPES, heard: str }) }, summary: str }) },
};
const FAIL = ['off_beat_flam', 'phase_clash', 'abrupt_change', 'level_jump', 'distortion'];   // bass, key, mud, harsh: advisory; crowd_hooked and tempo ignored
const mine = () => fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(e => /^(ear|video probe)/.test(e.purpose || '')).reduce((s, e) => s + e.cost, 0);
let runSpent = 0;
// One Responses call through the ledger. parts = content items after the ask; secs = seconds of audio (21 tokens/s) for the estimate.
async function astra(kind, parts, secs, purpose, extra = {}) {
  const S = SPEC[kind], MAX_OUT = 1500, estIn = Math.ceil((S.system.length + S.ask.length + JSON.stringify(S.schema).length) / 3 + secs * 21), est = astraEstimate(estIn, MAX_OUT);
  // ponytail: the run cap counts a 400-token answer (the most seen was 350); the ledger itself reserves the full 1500.
  if (runSpent + astraEstimate(estIn, 400) > RUN_CAP) throw new Error(`run cap: $${runSpent.toFixed(3)} spent this run, cap $${RUN_CAP}`);
  if (mine() + est > EAR_LINE) throw new Error(`EAR_LINE: $${mine().toFixed(3)} of $${EAR_LINE} spent, the next call could cost $${est.toFixed(3)}`);
  const key = env().OPENAI_API_KEY, ledger = openLedger(LEDGER);   // opened fresh: the total is re-read
  const { result, cost } = await ledger.paid(est, { api: 'gpt-6.3-astra', budget: 'dev', purpose, audio_s: +secs.toFixed(1), est_input: estIn, ...extra }, async () => {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(240000),
      body: JSON.stringify({ model: 'gpt-6.3-astra', store: false, max_output_tokens: MAX_OUT, reasoning: { effort: 'low' }, text: { format: { type: 'json_schema', name: S.name, strict: true, schema: S.schema } },
        input: [{ role: 'developer', content: [{ type: 'input_text', text: S.system }] }, { role: 'user', content: [{ type: 'input_text', text: S.ask }, ...parts] }] }) });
    const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error?.message || String(r.status)), { unbilled: r.status >= 400 && r.status < 500 });
    return { cost: astraCost(j.usage), usage: j.usage, result: j };
  });
  runSpent += cost;
  const text = result.output.filter(o => o.type === 'message').flatMap(o => o.content).find(c => c.type === 'output_text')?.text;
  return { read: text ? JSON.parse(text) : null, cost: +cost.toFixed(4), usage: result.usage };
}
const audio = f => ({ type: 'input_audio', audio_url: `data:audio/mpeg;base64,${fs.readFileSync(f).toString('base64')}` });
const clip = (src, from, len, dst) => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.max(0, from)), '-t', String(len), '-i', src, '-ac', '1', '-b:a', '64k', dst]); return dst; };
// Intended cuts and swaps, in clip seconds: an abrupt_change within 1 s of one is the move itself, for every persona.
const intended = (moves, from, t0) => moves.filter(m => m.what === 'eq0' || (m.what === 'fader' && m.dur <= 0.1)).map(m => m.at - t0).filter((v, i, a) => a.indexOf(v) === i);
const judge = (read, exempt) => { if (!read) return ['no answer'];
  const bad = read.issues.filter(i => FAIL.includes(i.type) && i.confidence >= 0.8 && !(i.type === 'abrupt_change' && exempt.some(x => Math.abs(x - i.start_s) <= 1)));
  return [...bad.map(i => `astra ${i.type} @${i.start_s}s (${i.confidence}): ${i.heard}`), ...(read.smoothness < 8 ? [`astra smoothness ${read.smoothness}`] : [])]; };

// ------------------------------------------------------------------ modes ----------------------------------------------------
const pairsArg = opt('--pairs')?.split(',').map(s => s.split(':')) || EAR_PAIRS;
async function transitions() {
  const url = process.env.RENDER_URL || 'http://localhost:5311/style.css';
  if (new URL(url).port === '5310') throw new Error('RENDER_URL points at 5310, the live app: use a stub server');
  fs.mkdirSync(out, { recursive: true });
  const { browser, page, errors } = await renderPage(url), C = crate(), report = [], persona = opt('--persona') || undefined, t0 = Date.now();
  for (const [a, b, kind] of pairsArg) {
    await page.reload();                                               // frees the last pair's records: a dozen pairs in one page ran out of memory
    const name = `${a}--${b}--${kind}`, r = await renderPair(page, C[a], C[b], kind, { persona, calm: flag('--calm') });
    wav(r.pcm, path.join(out, `${name}.wav`));
    const e = { pair: `${a} -> ${b}`, name, kind, type: r.info.type || null, from: r.info.from, family: C[b].genre, persona: persona || null, moves: r.info.moves, pass: true, reasons: [] };
    if (r.info.start == null) { Object.assign(e, { pass: false, reasons: ['no mix happened in the render'] }); report.push(e); console.log(name, 'FAIL no mix'); continue; }
    const g = gates({ ...r, beats: r.info.beats, start: r.info.start, moves: r.info.moves, info: { ...r.info, quick: kind === 'quick' } });
    Object.assign(e, { local: g.local, reasons: g.reasons.map(x => `${x.gate} @${x.t}s: ${x.detail}`), pass: !g.reasons.length });
    const bar = 240 / r.info.bpm; e.clip = { from: +(r.info.start - 4 * bar).toFixed(2), to: +(g.local.end + 4 * bar).toFixed(2) };
    const swap = r.info.moves.find(m => m.deck !== r.info.from && m.what === 'eq0' && m.to >= 0 && m.at >= r.info.start - 0.5)?.at ?? r.info.start; e.ab = { from: +(swap - 12).toFixed(2), to: +(swap + 12).toFixed(2) };
    clip(path.join(out, `${name}.wav`), e.ab.from, 24, path.join(out, `${name}.ab.mp3`));
    report.push(e); console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s ${name} ${e.pass ? 'pass' : 'FAIL'}`, JSON.stringify(g.local), e.reasons.join(' | '));
  }
  await browser.close(); if (errors.length) console.log('page errors:', errors.slice(0, 3).join('\n'));
  if (flag('--astra')) for (const e of report.filter(e => e.pass && e.clip)) {
    try {
      const f = clip(path.join(out, `${e.name}.wav`), e.clip.from, e.clip.to - e.clip.from, path.join(out, `${e.name}.mp3`)), secs = e.clip.to - Math.max(0, e.clip.from);
      const a = await astra('qa', [audio(f)], secs, 'ear transitions', { clip: e.name, persona: e.persona });
      const why = judge(a.read, intended(e.moves, e.from, Math.max(0, e.clip.from)));
      e.astra = { ...a.read, cost: a.cost }; if (why.length) { e.pass = false; e.reasons.push(...why); }
      console.log(`astra ${e.name} $${a.cost} smooth ${a.read?.smoothness} issues ${JSON.stringify(a.read?.issues.map(i => [i.type, i.start_s, i.confidence]))}`);
    } catch (err) { e.astra = { error: err.message }; console.log(`astra ${e.name}: ${err.message}`); if (/cap|LINE|Budget/.test(err.message)) break; }
  }
  const old = opt('--ab'); if (old) {                             // regression: old and new render of the same pair and kind, in one call
    const base = JSON.parse(fs.readFileSync(path.join(old, 'ear-report.json'))).transitions || [];
    for (const [i, e] of report.entries()) {
      const o = base.find(x => x.name === e.name && x.kind === e.kind && x.type === e.type), fo = o && path.join(old, `${o.name}.ab.mp3`), fn = path.join(out, `${e.name}.ab.mp3`);
      if (!o || !fs.existsSync(fo) || !fs.existsSync(fn)) { e.ab_result = 'no old render of this kind'; continue; }
      const swap = i % 2 === 1, [A, B] = swap ? [fn, fo] : [fo, fn];        // alternate the order: position bias
      try {
        const r = await astra('pair', [{ type: 'input_text', text: 'Clip A:' }, audio(A), { type: 'input_text', text: 'Clip B:' }, audio(B)], 48, 'ear ab', { clip: e.name });
        const d = r.read, nw = swap ? 'A' : 'B', oldS = swap ? d.b_smoothness : d.a_smoothness, newS = swap ? d.a_smoothness : d.b_smoothness;
        const ex = intended(e.moves, e.from, e.ab.from), bad = d.differences.filter(x => x.clip === nw && FAIL.includes(x.type) && !(x.type === 'abrupt_change' && ex.some(t => Math.abs(t - x.start_s) <= 1)));
        const regressed = (d.better === (swap ? 'B' : 'A') && newS < oldS - 1) || bad.length, localNew = e.reasons.filter(x => !x.startsWith('astra')).length && o.pass;
        e.ab_result = { old: oldS, new: newS, better: d.better === 'same' ? 'same' : d.better === nw ? 'new' : 'old', issues: bad, summary: d.summary, cost: r.cost, regressed: !!(regressed || localNew) };
        if (e.ab_result.regressed) { e.pass = false; e.reasons.push(`ab: worse than the old render (${oldS} -> ${newS}) ${bad.map(x => x.type + ' @' + x.start_s).join(', ')}${localNew ? '; a local gate passed before and fails now' : ''}`); }
        console.log(`ab ${e.name} $${r.cost} old ${oldS} new ${newS} better ${e.ab_result.better}`);
      } catch (err) { e.ab_result = { error: err.message }; console.log(`ab ${e.name}: ${err.message}`); if (/cap|LINE|Budget/.test(err.message)) break; }
    }
  }
  return report;
}

// Selftest: blends built in Node from crate FLACs, on the records' measured grids (no engine, no browser). 4 clean blends must pass;
// 6 defects (20, 40 and 80 ms flams, +0.2% drift, a +6 dB step, 4 bars without bass) must each be flagged within 0.1 s of where it starts.
const CRATE = path.join(ROOT, 'crate'), SR = 48000;
const decode = id => { const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(CRATE, id + '.flac'), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 }); return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4); };
function blend(aId, bId, { delayMs = 0, rate = 1, stepAt = null, thinAt } = {}) {
  const C = crate(), ma = C[aId].measured, mb = C[bId].measured, x = decode(aId), y = decode(bId), bd = 60 / ma.bpm, bar = 4 * bd, n = Math.round(40 * bar * SR);
  const ph = m => m.phrase + 8 * Math.ceil((Math.max(m.groove, 8) + 8 - m.phrase) / 8), a0 = Math.round((ma.first + ph(ma) * 240 / ma.bpm) * SR), b0 = (mb.first + ph(mb) * 240 / mb.bpm) * SR;
  const t0 = 8 * bar, A = new Float32Array(n), B = new Float32Array(n), M = new Float32Array(n); let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, ga = t < 24 * bar ? 1 : t < 32 * bar ? Math.cos(Math.PI / 2 * (t - 24 * bar) / (8 * bar)) : 0, gb = t < t0 ? 0 : t < t0 + 4 * bar ? Math.sin(Math.PI / 2 * (t - t0) / (4 * bar)) : 1;
    const p = b0 + ((t - t0) * rate - delayMs / 1000) * SR, j = Math.floor(p), f = p - j, yb = j >= 0 && j + 1 < y.length ? y[j] * (1 - f) + y[j + 1] * f : 0;   // B on A's grid, late by delayMs, at rate
    A[i] = 0.35 * ga * x[a0 + i]; B[i] = 0.35 * gb * yb; M[i] = (A[i] + B[i]) * (stepAt != null && t >= stepAt ? 2 : 1);
    lp += 0.04 * (M[i] - lp); if (t >= thinAt && t < thinAt + 4 * bar) M[i] -= lp;   // about 300 Hz and down
  }
  const beats = Array.from({ length: 160 }, (_, k) => [k * bd, k]), F = s => ({ ...feat(s, s, SR, s === M), k: kPower({ sampleRate: SR, length: s.length, numberOfChannels: 1, getChannelData: () => s }) }), U = A.map((v, i) => v + B[i]);
  return { beats, full: F(M), soloA: F(A), soloB: F(B), sum: F(U), start: t0, info: { bpm: ma.bpm }, moves: [{ deck: 0, what: 'fader', to: 0, at: 24 * bar, dur: 8 * bar }], noLows: true };   // no EQ in these blends
}
function selftest() {
  const clean = [['assembly-line', 'undertow'], ['basement-loop', 'tiny-machines'], ['foundry', 'northern-light'], ['concrete', 'acid-rain']], [da, db] = clean[0], report = [];
  for (const [a, b] of clean) { const g = gates(blend(a, b)), pass = !g.reasons.length; report.push({ case: `clean ${a} -> ${b}`, pass, local: g.local, reasons: g.reasons }); }
  const bar = 240 / crate()[da].measured.bpm, t0 = 8 * bar, step = 13 * bar + 0.37;   // the step off the bar line, as in astra-ear's blind test
  for (const [name, o, want, at] of [['flam 20 ms', { delayMs: 20 }, ['kick', 'flam', 'drift'], t0], ['flam 40 ms', { delayMs: 40 }, ['kick', 'flam', 'drift'], t0], ['flam 80 ms', { delayMs: 80 }, ['kick', 'flam', 'drift'], t0],
    ['drift +0.2%', { rate: 1.002 }, ['drift'], t0], ['step +6 dB', { stepAt: step }, ['loudness'], step], ['no bass for 4 bars', { thinAt: 12 * bar }, ['bass'], 12 * bar]]) {
    const g = gates(blend(da, db, o)), hit = g.reasons.find(r => want.includes(r.gate) && Math.abs(r.t - at) <= 0.1);
    report.push({ case: `${name} (${da} -> ${db}) at ${at.toFixed(2)} s`, pass: !!hit, flagged: hit || null, local: g.local, reasons: g.reasons });
  }
  for (const r of report) console.log(r.pass ? 'pass' : 'FAIL', r.case, r.flagged ? `-> ${r.flagged.gate} @${r.flagged.t}s` : '', r.reasons.map(x => `${x.gate}@${x.t}`).join(' '), JSON.stringify(r.local));
  return report;
}

// The meter's acceptance, offline in the page: two records at one tempo through the real master and channel strips, deck B 0 or
// 10 ms late; the meter's spread per bar, and the render time with and without the meter.
async function meter() {
  const url = process.env.RENDER_URL || 'http://localhost:5311/style.css'; if (new URL(url).port === '5310') throw new Error('not 5310');
  const { browser, page, errors } = await renderPage(url), C = crate(), [a, b] = [C['assembly-line'], C['undertow']];
  const res = await page.evaluate(async ({ a, b }) => {
    const S = await import('/dj-sound.js'), sr = 48000, secs = 40, AWN = window.AudioWorkletNode;
    const dec = async t => new OfflineAudioContext(2, sr, sr).decodeAudioData(await (await fetch(`/crate/${t.file}`)).arrayBuffer()), [ba, bb] = [await dec(a), await dec(b)];
    async function run(late, withMeter) {
      window.AudioWorkletNode = function (c, n, o) { if (n === 'dj-meter' && !withMeter) throw new Error('off'); return new AWN(c, n, o); };
      const ctx = new OfflineAudioContext(2, sr * secs, sr), T0 = 0.5, bd = 60 / a.measured.bpm, rec = [];
      const master = await S.createMaster(ctx, { beatAt: t => (t - T0) / bd }); master.meter.on(m => rec.push(m));
      for (const [buf, m, d] of [[ba, a.measured, 0], [bb, b.measured, late / 1000]]) {
        const ch = S.createChannel(ctx, master.input), p = S.createPlayer(ctx, buf); ch.fader.value = 1; p.playbackRate.value = a.measured.bpm / m.bpm; p.connect(ch.input);
        p.start(T0 + d, m.first + (m.groove + 8) * 240 / m.bpm);
      }
      const w = performance.now(); await ctx.startRendering(); const ms = performance.now() - w; await new Promise(r => setTimeout(r, 500));
      window.AudioWorkletNode = AWN; return { ms, rec };
    }
    const late = await run(10, true), clean = await run(0, true), times = { with: [], without: [] };
    for (let i = 0; i < 5; i++) { times.without.push((await run(0, false)).ms); times.with.push((await run(0, true)).ms); }
    const sp = r => r.rec.filter(m => m.bar >= 4 && m.spreadMs != null).map(m => m.spreadMs);
    return { late: sp(late), clean: sp(clean), bars: clean.rec.length, times };
  }, { a, b });
  await browser.close();
  const m = a => [...a].sort((x, y) => x - y)[a.length >> 1], tw = m(res.times.with), to = m(res.times.without), grow = (tw - to) / to * 100;
  const checks = [['B 10 ms late reads 10 ± 2 ms', res.late.length > 0 && res.late.every(v => Math.abs(v - 10) <= 2), `median ${m(res.late)}, range ${Math.min(...res.late)}..${Math.max(...res.late)} over ${res.late.length} bars`],
    ['clean reads ≤ 2 ms', res.clean.length > 0 && res.clean.every(v => v <= 2), `median ${m(res.clean)}, max ${Math.max(...res.clean)} over ${res.clean.length} bars`],
    ['render time grows < 5%', grow < 5, `${to.toFixed(0)} -> ${tw.toFixed(0)} ms (${grow.toFixed(1)}%, medians of 5)`]];
  for (const [k, ok, d] of checks) console.log(ok ? 'pass' : 'FAIL', k, d);
  if (errors.length) console.log('page errors:', errors.slice(0, 3).join('\n'));
  return checks.map(([check, pass, detail]) => ({ check, pass, detail }));
}

// The video probe (R22): can gpt-6.3-astra take a booth clip through video_read? One call; the uploaded file is deleted after.
async function video(file) {
  const key = env().OPENAI_API_KEY, secs = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString();
  const S = { system: 'You review animation for anatomy and motion defects. Report only what you see; an empty list is valid.', ask: 'This short clip shows an animated DJ at a booth. List every anatomy or motion defect you see with its time in seconds: body parts or clothes that look broken or do not join up; limbs that bend the wrong way, stretch or pop; hands that jump or move faster than a human could; anything that does not look physically real.', name: 'booth_review', schema: obj({ defects: { type: 'array', items: obj({ t_s: num, where: str, what: str, confidence: num }) }, frames_seen: num, summary: str }) };
  const est = 0.15; if (mine() + est > EAR_LINE) throw new Error('EAR_LINE');
  const fd = new FormData(); fd.append('purpose', 'user_data'); fd.append('file', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), 'clip.mp4');   // a neutral name: the file's own can give the defect away
  const up = await (await fetch('https://api.openai.com/v1/files', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd })).json();
  if (!up.id) return { accepted: false, step: 'upload', error: up.error?.message || JSON.stringify(up).slice(0, 300), cost: 0 };
  try {
    const { result, cost, usage } = await openLedger(LEDGER).paid(est, { api: 'gpt-6.3-astra', budget: 'dev', purpose: 'video probe', clip: path.basename(file), video_s: +secs.toFixed(1) }, async () => {
      const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(300000),
        body: JSON.stringify({ model: 'gpt-6.3-astra', store: false, max_output_tokens: 2000, reasoning: { effort: 'low' }, tools: [{ type: 'video_read', execution: 'server' }], text: { format: { type: 'json_schema', name: S.name, strict: true, schema: S.schema } },
          input: [{ role: 'developer', content: [{ type: 'input_text', text: S.system }] }, { role: 'user', content: [{ type: 'input_text', text: S.ask }, { type: 'input_video_reference', execution: 'server', file_id: up.id }] }] }) });
      const j = await r.json(); if (!r.ok) throw Object.assign(new Error(`${r.status} ${j.error?.message || ''}`), { unbilled: r.status >= 400 && r.status < 500 });
      return { cost: astraCost(j.usage), usage: j.usage, result: j };
    });
    const text = result.output.filter(o => o.type === 'message').flatMap(o => o.content).find(c => c.type === 'output_text')?.text;
    return { accepted: true, cost: +cost.toFixed(4), usage, video_s: secs, tokens_per_s: +(usage.input_tokens / secs).toFixed(0), read: text && JSON.parse(text), tools: result.output.filter(o => o.type !== 'message').map(o => o.type) };
  } catch (e) { return { accepted: false, step: 'responses', error: e.message, cost: e.unbilled ? 0 : est }; }
  finally { await fetch(`https://api.openai.com/v1/files/${up.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${key}` } }).catch(() => {}); }
}

// Decks 3 and 4: blind pairs from layers-ear.mjs, <dir>:<n>,... The key (listen.json) is read only after each answer.
async function layers() {
  const list = []; for (const p of argv[2].split(',')) {
    const [dir, n] = p.split(':'), mp3 = ['a', 'b'].map(k => clip(path.join(dir, `${n}-${k}.wav`), 0, 24, path.join(out, `${path.basename(dir)}-${n}-${k}.mp3`)));
    try {
      const r = await astra('pair', [{ type: 'input_text', text: 'Clip A:' }, audio(mp3[0]), { type: 'input_text', text: 'Clip B:' }, audio(mp3[1])], 48, 'ear layers', { clip: path.basename(dir) + '-' + n }), k = JSON.parse(fs.readFileSync(path.join(dir, 'listen.json'))).find(x => x.n === +n), up = k.layers === 'a', d = r.read;
      const e = { pair: p, move: k.move, clip: k.clip, spoiled: k.spoiled, with: up ? d.a_smoothness : d.b_smoothness, without: up ? d.b_smoothness : d.a_smoothness, better: d.better === 'same' ? 'same' : (d.better === 'A') === up ? 'layers' : 'two decks', heard: d.differences.map(x => `${(x.clip === 'A') === up ? 'layers' : 'two decks'} ${x.type} @${x.start_s}: ${x.heard}`), summary: d.summary, cost: r.cost };
      list.push(e); console.log(JSON.stringify(e));
    } catch (err) { console.log(p, err.message); if (/cap|LINE|Budget/.test(err.message)) break; }
  } return list;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = { transitions, selftest, meter, layers, video: () => video(path.resolve(argv[1])) }[mode];
  if (!run) { console.log('usage: node test/ear.mjs transitions|selftest|meter|video ...'); process.exit(2); }
  const res = await run(), list = Array.isArray(res) ? res : [res], fail = list.some(r => r.pass === false || r.accepted === false);
  if (mode !== 'video') { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'ear-report.json'), JSON.stringify({ mode, at: new Date().toISOString(), url: process.env.RENDER_URL || null, astra_cost: +runSpent.toFixed(4), pass: !fail, [mode]: list }, null, 1)); console.log(`${fail ? 'FAIL' : 'pass'}: ${list.filter(r => r.pass !== false).length}/${list.length}; report ${path.join(out, 'ear-report.json')}${runSpent ? `; Astra $${runSpent.toFixed(4)}` : ''}`); }
  else console.log(JSON.stringify(res, null, 1));
  if (fail) process.exitCode = 1;
}
