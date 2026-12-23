import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { openLedger, astraCost, CAP, BUDGETS } from '../ledger.mjs';
import { baseline, rhythm, djWindow } from '../public/eyes.js';
import { KEYS, GENRES, B, dist, choose, analyse, keyOf } from '../public/dj-engine.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-')), 'ledger.jsonl');
test('cost splits cached, cache-write and fresh input', () => {
  assert.equal(+astraCost({ input_tokens: 10000, input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 1000 }, output_tokens: 1000 }).toFixed(6), +(7000 * 8e-6 + 2000 * 0.4e-6 + 1000 * 10e-6 + 1000 * 40e-6).toFixed(6));
});
test('the cap blocks a call before it is made, including calls in flight, and survives a restart', async () => {
  const f = tmp(), L = openLedger(f); let ran = 0; const call = c => async () => { ran++; return { cost: c }; };
  await L.paid(CAP - 1, {}, call(CAP - 1));
  const slow = L.paid(0.6, {}, async () => { await new Promise(r => setTimeout(r, 30)); return { cost: 0.5 }; });
  await assert.rejects(L.paid(0.6, {}, call(0.6)), { status: 402 }); await slow;
  assert.equal(ran, 1); assert.equal(openLedger(f).spent, CAP - 0.5);
});
test('rejected calls cost nothing; calls with an unknown outcome are counted in full', async () => {
  const L = openLedger(tmp());
  await assert.rejects(L.paid(0.2, {}, async () => { throw Object.assign(new Error('400'), { unbilled: true }); })); assert.equal(L.spent, 0);
  await assert.rejects(L.paid(0.2, {}, async () => { throw new Error('timeout'); })); assert.equal(L.spent, 0.2);
});
test('the DJ budget stops its own calls at $10, counts towards the $30, and survives a restart', async () => {
  const f = tmp(), L = openLedger(f), call = c => async () => ({ cost: c });
  await L.paid(9, { budget: 'dj' }, call(8.9)); await assert.rejects(L.paid(1.2, { budget: 'dj' }, call(0.1)), { status: 402 }); await L.paid(1, { budget: 'dj' }, call(0.05));
  await L.paid(0.2, {}, call(0.2));                                              // other work is not blocked by the DJ budget
  assert.equal(+openLedger(f).spentOn('dj').toFixed(6), 8.95); assert.equal(+openLedger(f).spent.toFixed(6), 9.15); assert.equal(BUDGETS.dj, 10);
});

const s = (t, o = {}) => ({ t, open: 0.8, smile: 0.02, jaw: 0.05, frown: 0.05, blink: 0.1, gazeOff: 0.05, pitch: 0, yaw: 0, roll: 0, dist: 60, ...o }), seq = (secs, f = () => ({}), hz = 30) => Array.from({ length: Math.round(secs * hz) }, (_, i) => s(i / hz, f(i / hz))), base = baseline(seq(8));
test('picking the next record: away from dislikes, toward likes, different but not distant on a skip, tilted by knob wishes, near in tempo', () => {
  const lcg = s => () => (s = (s * 16807) % 2147483647) / 2147483647, cur = GENRES['Techno'], M = o => ({ cur, bpm: 132, liked: [], disliked: [], pref: {}, goal: null, ...o });
  const crate = Object.entries(GENRES).map(([g, point]) => ({ id: g, genre: g, point, bpm: 112 + 68 * point.bpm })).filter(t => t.genre !== 'Techno');
  const avg = (f, far, o) => { let s = 0; for (let k = 1; k <= 20; k++) s += f(choose(M(o), crate, far, lcg(k))); return s / 20; }, away = t => dist(t.point, cur);
  assert.ok(avg(away, false, { disliked: [{ p: cur, w: 1 }] }) >= avg(away, false));
  assert.ok(avg(t => dist(t.point, GENRES['Acid techno']) - dist(t.point, GENRES['Dub techno']), false, { liked: [{ p: GENRES['Acid techno'], w: 1 }], disliked: [{ p: GENRES['Dub techno'], w: 1 }] }) < 0);
  // a skip: leave the skipped record's sub and energy for a neighbour, yet stay near (it used to reward distance)
  const sub = { 'Detroit techno': 'peak-time', 'Industrial techno': 'peak-time', 'Acid techno': 'acid', 'Hard techno': 'raw' }, tagged = crate.map(t => ({ ...t, sub: sub[t.genre] || t.genre, energy: 3 })), from = { sub: 'peak-time', energy: 3 };
  for (let k = 1; k <= 20; k++) {
    assert.equal(choose(M(from), tagged, false, lcg(k)).sub, 'peak-time'); const t = choose(M({ ...from, skipped: from }), tagged, true, lcg(k));
    assert.notEqual(t.sub, 'peak-time'); assert.ok(away(t) < 0.3, `${t.id} ${away(t)}`);
  }
  assert.ok(choose(M({ contrast: true }), crate, false, lcg(1)) !== choose(M(), crate, false, lcg(1)) && away(choose(M({ contrast: true }), crate, false, lcg(1))) > away(choose(M(), crate, false, lcg(1))));   // Dizzy's contrast pick
  assert.ok(avg(t => t.point.acid, false, { pref: { acid: 1 } }) > avg(t => t.point.acid, false));
  assert.ok(avg(t => Math.abs(t.bpm - 132), false) < 6);                                                // stays within reach in tempo
  assert.ok(choose(M({ recent: ['Industrial techno', 'Acid techno', 'Psytechno'] }), crate, false, lcg(1)).id !== 'Psytechno');
});
test('track analysis: exact tempo, the first downbeat, phrases from section changes, and the key', () => {
  const sr = 22050, bpm = 131.5, bd = 60 / bpm, dur = 64 * 4 * bd + 1, n = Math.round(dur * sr), x = new Float32Array(n), lead = 0.31;
  const hz = [57, 60, 64].map(m => 440 * 2 ** ((m - 69) / 12));                                         // an A minor chord: A3 C4 E4
  for (let k = 0; lead + k * bd < dur - 0.5; k++) {
    const i0 = Math.round((lead + k * bd) * sr), loud = Math.floor(k / 32) % 2 ? 1 : 0.35;             // sections change every 8 bars
    for (let j = 0; j < 0.25 * sr && i0 + j < n; j++) { const t = j / sr; x[i0 + j] += 0.8 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9); }
    for (let j = 0; j < bd * sr && i0 + j < n; j++) { const t = (i0 + j) / sr; x[i0 + j] += loud * 0.05 * hz.reduce((s, f) => s + Math.sin(2 * Math.PI * f * t), 0); }
  }
  const an = analyse([x], sr, 130);
  assert.ok(Math.abs(an.bpm - bpm) < 0.01, `bpm ${an.bpm}`); assert.ok(Math.abs(an.first - lead) < 0.004, `first ${an.first}`);
  assert.equal(an.phrase, 0); assert.ok(an.bars >= 62 && an.bars <= 64); assert.equal(an.key.camelot, '8A');
  assert.equal(keyOf(x, x, sr).name, 'A minor');
});
test('the beat grid sits on the kick\'s click, not on its slower sub (else two records flam)', () => {
  const sr = 22050, bd = 60 / 128, dur = 32 * 4 * bd + 1, n = Math.round(dur * sr), x = new Float32Array(n), lead = 0.2;
  for (let k = 0; lead + k * bd < dur - 0.5; k++) {
    const i0 = Math.round((lead + k * bd) * sr);
    for (let j = 0; j < 0.003 * sr; j++) x[i0 + j] += 0.3 * Math.sin(2 * Math.PI * 3000 * j / sr);                          // a 3 ms click
    for (let j = 0; j < 0.3 * sr && i0 + j < n; j++) { const t = j / sr; x[i0 + j] += 0.8 * Math.sin(2 * Math.PI * 55 * t) * Math.min(1, t / 0.04) * Math.exp(-t * 6); }   // a sub swelling over 40 ms
  }
  const an = analyse([x], sr, 128); assert.ok(Math.abs(an.first - lead) < 0.003, `first ${an.first}`);
  const cut = analyse([x.subarray(Math.round((lead + 0.002) * sr))], sr, 128); assert.ok(cut.first === 0 && Math.abs(cut.shift + 0.002) < 0.001, `cut 2 ms late: first ${cut.first}, shift ${cut.shift}`);   // play() needs those 2 ms too
});
test('the first downbeat is where the bass comes back, also on a record that starts a beat before the one', () => {
  const sr = 22050, bd = 60 / 128, dur = 48 * 4 * bd + 1, n = Math.round(dur * sr), x = new Float32Array(n), lead = 0.1;
  for (let k = 0; lead + k * bd < dur - 0.5; k++) {                     // the one is beat 1; the kick stops for 3 beats before every 8th bar
    if (k > 0 && [30, 31, 0].includes(k % 32)) continue;
    const i0 = Math.round((lead + k * bd) * sr);
    for (let j = 0; j < 0.25 * sr && i0 + j < n; j++) { const t = j / sr; x[i0 + j] += 0.8 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9); }
  }
  const an = analyse([x], sr, 128); assert.ok(Math.abs(an.first - (lead + bd)) < 0.005, `first ${an.first}`); assert.equal(an.phrase, 0);
});
test('a head nodding on the beat scores; off-beat swaying and jitter do not', () => {
  const bpm = 128, r = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(3), sway = hz => seq(15, t => ({ roll: 3 * Math.sin(2 * Math.PI * hz * t) }));
  assert.ok(rhythm(sway(bpm / 60), bpm).with_beat > 0.5);
  assert.ok(rhythm(sway(bpm / 60 * 0.77), bpm).with_beat < 0.2); assert.ok(rhythm(seq(15, () => ({ roll: (r() * 2 - 1) * 3 })), bpm).with_beat < 0.2);
});
test('DJ window: shut eyes are not blinks, a laugh needs an open jaw', () => {
  const w = djWindow(seq(15, t => t > 5 && t < 8 || t > 11 && t < 11.15 ? { open: 0.1 } : {}), base, 128, 15);
  assert.ok(Math.abs(w.eyes_closed - 0.2) < 0.03); assert.equal(w.blinks_per_min, 4);
  const laugh = djWindow(seq(15, t => t > 5 && t < 8 ? { smile: 0.6, jaw: 0.5 } : {}), base, 128, 15), smile = djWindow(seq(15, t => t > 5 && t < 8 ? { smile: 0.6 } : {}), base, 128, 15);
  assert.ok(laugh.laughing > 0.15); assert.ok(smile.smiling > 0.15); assert.equal(smile.laughing, 0);
});
test('the face reads the same at 30, 15 and 12 looks a second: blinks, laugh, nod, time in view, resting face', () => {
  const act = t => ({ pitch: 3 * Math.sin(2 * Math.PI * 128 / 60 * t), ...(t % 3.07 < 0.12 && { open: 0.2 }), ...(t > 9 && t < 12 && { smile: 0.6, jaw: 0.5 }) });   // a 0.12 s blink every 3 s
  for (const hz of [30, 15, 12]) {
    const w = djWindow(seq(30, act, hz), base, 128, 30), msg = `${hz} a second: ${JSON.stringify(w)}`;
    assert.ok(Math.abs(w.blinks_per_min - 20) <= 1 && Math.abs(w.laughing - 0.1) <= 0.01 && w.head_with_beat > 0.5 && w.head_axis === 'nod' && w.seen >= 0.99, msg);
    const brief = djWindow(seq(1.5, act, hz), base, 128, 15); assert.ok(Object.keys(brief).length === 1 && Math.abs(brief.seen - 0.1) <= 0.011, 'seen too briefly to read');
    assert.equal(baseline(seq(7, act, hz)), null); assert.ok(Math.abs(baseline(seq(8, act, hz)).open - 0.8) < 1e-9);
  }
  const gone = seq(15, t => (t > 4.8 ? { open: 0.1 } : {})).filter(x => x.t < 5 || x.t > 12), w = djWindow(gone, base, 128, 15);
  assert.ok(w.seen < 0.6 && w.eyes_closed < 0.45, `eyes are not shut while nobody is there: ${JSON.stringify(w)}`);
});
