import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { createTaste, W, SAVED_KEYS, lane, roleOf, wantPool, plan, playedLog, riseFrom, levelOf, artistOf, nextRecord, warmStart, wish, landed, asksFor, isFar, acceptDrift, acceptMixNow, farTempoCap, heardIn, toReport, feedbackLine, FEEDBACK_KEYS, subOf } from '../public/dj-taste.js';
import { FAMILY, PERSONA, GENRES, arcAt, createDecks } from '../public/dj-engine.js';
import { loadCrate, simulate, fakeContext, lcg, BOOK } from './set-sim.mjs';

console.warn = () => {};                                             // no audio worklets in Node
const fakeStore = () => { const m = {}; return { m, setItem: (k, v) => { m[k] = String(v); }, getItem: k => m[k] ?? null, removeItem: k => { delete m[k]; } }; };
const rec = (id, genre, bpm, o = {}) => ({ id, title: id, genre, bpm, ...o });
const A = rec('a', 'Full-on psytrance', 142, { sub: 'full-on', energy: 4 }), Bx = rec('b', 'Goa trance', 145, { sub: 'goa', energy: 4 });
const ab = (t, kind, k) => t.toJSON().beta[kind][k];

test('every evidence weight, credited to the right attributes', () => {
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} vs ${y}`);
  for (const [kind, w] of Object.entries(W)) {
    if (kind === 'brain') continue;
    const t = createTaste(null), got = t.evidence(A, kind, { since_mix: 40, bars: 144, bar_in: 50 });
    near(got, w); const [a, b] = ab(t, 'family', 'psy'); near(a - 1 + (b - 1) * -1, w);
    for (const [kk, v] of [['genre', 'Full-on psytrance'], ['sub', 'full-on'], ['bpm', 140]]) near(ab(t, kk, v)[w > 0 ? 0 : 1] - 1, Math.abs(w));
  }
  const t = createTaste(null);
  assert.equal(t.evidence(A, 'SKIP', { since_mix: 8, bars: 144, bar_in: 20 }), -2.25);           // rejecting the new record: ×1.5
  assert.equal(t.evidence(A, 'SKIP', { since_mix: 90, bars: 144, bar_in: 120 }), -0.75);         // past 75%: tired of it, ×0.5
  t.evidence(Bx, 'DOWN', { from: A });                                                            // what changed takes the blame
  assert.equal(ab(t, 'genre', 'Goa trance')[1], 2); assert.equal(ab(t, 'bpm', 144)[1], 2); assert.equal(ab(t, 'family', 'acid')[1], 2);
  const q = createTaste(null); let sum = 0; for (let i = 0; i < 9; i++) sum += q.evidence(A, 'quiet');
  assert.ok(Math.abs(sum - 0.4) < 1e-9, 'silence is capped at +0.4 per record');
  q.mixed(A); near(ab(q, 'family', 'psy')[0], 1.6);                                          // natural mix-out: +0.2
  // ↓ late in a blend from A into Bx: A still went out naturally, and Bx does not when its turn comes.
  q.onKey('DOWN', { t: Bx, from: A, now: 0 }); assert.ok(q.disliked('b') && !q.disliked('a')); q.mixed(A); near(ab(q, 'family', 'psy')[0], 1.8); q.mixed(Bx); near(ab(q, 'family', 'acid')[0], 1); assert.ok(!q.disliked('b'));
  const k = createTaste(null);
  assert.deepEqual(k.onKey('UP', { t: A, bar_in: 30, bars: 144, since_mix: 40 }), { lock: { sub: 'full-on', energy: 4, left: 2 } }); assert.equal(ab(k, 'family', 'psy')[0], 2);
});

test('thumbs: strong evidence, taken back by a second tap, kept over a reload; a 👎 record is not played again', () => {
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} ${y}`);
  const st = fakeStore(), t = createTaste(null, st); assert.equal(t.rate(A, 1), 1); near(ab(t, 'family', 'psy')[0], 2.5); assert.ok(t.loved('a'));
  assert.equal(t.rate(A, -1), -1); near(ab(t, 'family', 'psy')[0], 1); near(ab(t, 'family', 'psy')[1], 2.5); assert.equal(t.rate(A, -1), 0); near(ab(t, 'family', 'psy')[1], 1); assert.equal(t.song('a'), 0);
  t.rate(A, 1); assert.equal(createTaste(JSON.parse(st.m.mtlTaste)).song('a'), 1);
  const q = createTaste(null); q.mixed(A, false); assert.equal(ab(q, 'family', 'psy'), undefined);   // nobody there: no credit
  const psy = lane(C, 'psy', {}).map(x => ({ ...x, title: x.id })), bad = createTaste(null); for (const x of psy.slice(1)) bad.rate(x, -1);
  for (let i = 0; i < 20; i++) assert.equal(bad.song(warmStart(C, 'psy', bad, {}).id), 0);
  bad.rate(psy[0], -1); assert.ok(warmStart(C, 'psy', bad, {}));                                 // all of them down: the music still goes on
  const rec = x => ({ record: `${x.title} (${x.genre}, 138.0 BPM, key 4A)` }); assert.deepEqual(heardIn({ segments: [rec(psy[0]), rec(psy[0]), null, rec(psy[1]), rec(psy[2]), rec(psy[2])] }, psy).map(x => x.id), [psy[0].id, psy[2].id]);
});

test('scores stay in [−1, 1] and n stays at most 30', () => {
  const t = createTaste(null);
  for (let i = 0; i < 200; i++) t.evidence(A, 'UP');
  for (let i = 0; i < 200; i++) t.evidence(Bx, 'SKIP', { since_mix: 1 });
  for (const kind of ['family', 'genre', 'sub', 'bpm']) for (const [a, b] of Object.values(t.toJSON().beta[kind])) assert.ok(a + b <= 30 + 1e-9);
  const s1 = t.score(A), s2 = t.score(Bx); assert.ok(s1 > 0.8 && s1 <= 1 && s2 < -0.8 && s2 >= -1, `${s1} ${s2}`);
  assert.equal(createTaste(null).score(A), 0);
});

test('saved state is whitelisted, survives a reload, and peaks keep the 20 best of 30', () => {
  const st = fakeStore(), t = createTaste(null, st), cues = ['beat', 'NEXT', 'beat', 'UP', 'beat', 'NEXT'];
  for (let i = 0; i < 30; i++) t.peak({ id: `r${i}`, bar: i, cue: cues[i % 6], head_with_beat: 0.9, eyes_closed: 0.5 });
  const j = JSON.parse(st.m.mtlTaste); assert.deepEqual(Object.keys(j).sort(), [...SAVED_KEYS].sort());
  const flat = JSON.stringify(j); for (const f of ['head_with_beat', 'head_motion', 'eyes_closed', 'smiling', 'laughing', 'looking_away', 'pupil', 'blink']) assert.ok(!flat.includes(f), f);
  assert.equal(j.peaks.length, 20);
  const want = Array.from({ length: 30 }, (_, i) => ({ i, s: { UP: 1, NEXT: 0.8, beat: 0.5 }[cues[i % 6]] })).sort((a, b) => b.s - a.s || b.i - a.i).slice(0, 20).map(x => `r${x.i}`);
  assert.deepEqual(j.peaks.map(p => p.id), want);
  for (const p of j.peaks) assert.deepEqual(Object.keys(p).sort(), ['bar', 'cue', 'id']);
  assert.deepEqual(createTaste(j).toJSON(), j);
});

test('close() adds −0.3 only within 32 bars of a mix with no UP, and is in localStorage at once', () => {
  const st = fakeStore(), t = createTaste(null, st);
  t.close({ id: 'a', t: A, bars_in: 20, bars_since_mix: 10, how: 'tab' });                       // what stop('tab') calls in the same tick
  let j = JSON.parse(st.m.mtlTaste); assert.equal(j.beta.family.psy[1], 1.3); assert.deepEqual(j.left.at(-1), { id: 'a', bars_in: 20, bars_since_mix: 10, how: 'tab' });
  const t2 = createTaste(null, st); t2.close({ id: 'a', t: A, bars_in: 90, bars_since_mix: 60, how: 'finish' });
  j = JSON.parse(st.m.mtlTaste); assert.equal(j.beta.family.psy, undefined); assert.equal(j.left.length, 1);
  const t3 = createTaste(null, st); t3.onKey('UP', { t: A, bar_in: 5, since_mix: 5 }); t3.close({ id: 'a', t: A, bars_in: 20, bars_since_mix: 20, how: 'tab' });
  j = JSON.parse(st.m.mtlTaste); assert.deepEqual(j.beta.family.psy, [2, 1]);                    // the UP, and no close penalty
  for (let i = 0; i < 25; i++) t3.close({ id: `x${i}`, t: A, bars_in: 1, bars_since_mix: 99, how: 'tab' });
  assert.equal(JSON.parse(st.m.mtlTaste).left.length, 20);
});

test('faceCheck gives accuracy and base rate; the brain counts only once it beats the base rate', () => {
  const t = createTaste(null);
  for (let i = 0; i < 50; i++) t.faceCheck(i < 31, i < 29 || i >= 48);                          // 29 likes predicted right, 2 wrong; 17 dislikes right, 2 wrong
  const f = t.card().face; assert.equal(f.n, 50); assert.equal(f.hits, 46); assert.equal(f.acc, 0.92); assert.equal(f.base, 31 / 50); assert.equal(f.guess, 'like');
  const fresh = createTaste(null); assert.equal(fresh.evidence(A, 'brain', { v: 1 }), 0, 'no brain evidence before the check passes');
  for (let i = 0; i < 19; i++) fresh.faceCheck(true, true); assert.equal(fresh.faceOK, false, 'always right but always "like": no better than the base rate');
  const good = createTaste(null); for (let i = 0; i < 20; i++) good.faceCheck(i % 2 === 0, i % 2 === 0);
  assert.equal(good.faceOK, true); assert.equal(good.evidence(A, 'brain', { v: -0.5 }), -0.15);
});

test('"Forget me" empties the taste and the feedback and calls DELETE /api/brain', async () => {
  const st = fakeStore(), calls = [], t = createTaste(null, st);
  t.onKey('UP', { t: A, bar_in: 3 }); st.setItem('mtlFeedback', '[{"vibe":5}]');
  await t.forget({ fetch: async (u, o) => { calls.push([u, o.method]); return { ok: true }; } });
  assert.deepEqual(calls, [['/api/brain', 'DELETE']]); assert.equal(st.m.mtlTaste, undefined); assert.equal(st.m.mtlFeedback, undefined);
  const j = t.toJSON(); assert.deepEqual(j.beta, { family: {}, genre: {}, sub: {}, bpm: {} }); assert.deepEqual(j.peaks, []);
});

// The real crate, as server.mjs crateList() describes it (measured tempo first).
const crate = fs.readdirSync(new URL('../crate/', import.meta.url)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(new URL(`../crate/${f}`, import.meta.url))))
  .map(m => ({ ...m, bpm: m.measured?.bpm || m.bpm }));
const STYLES = ['psy', 'techno', 'house', 'melodic', 'trance'];

test('lane(): never out of lane, gated only after a cue, no repeat within 45 min, an exhausted pool replays the most-liked record', () => {
  assert.ok(crate.length >= 20);
  for (const style of STYLES) {
    const all = lane(crate, style, { edge: true, gated: true }), core = lane(crate, style, {});
    assert.ok(all.length > 0, style);
    for (const t of all) { assert.ok(roleOf(t, style), `${t.id} is not in ${style}`); if (t.lanes) assert.ok(t.lanes[style], `${t.id}: sidecar says not ${style}`); }
    for (const t of core) assert.notEqual(roleOf(t, style), 'gated', `${t.id} gated without a cue`);
    const gated = crate.filter(t => roleOf(t, style) === 'gated');
    for (const t of gated) { assert.ok(!lane(crate, style, { edge: true }).includes(t)); }
  }
  assert.equal(roleOf(rec('h', 'Hi-tech psytrance', 170), 'psy'), 'gated', 'outside the psy tempo window');
  assert.equal(roleOf(rec('m', 'Progressive psytrance', 133), 'psy'), 'edge');
  const now = 1e10, pool = [rec('p1', 'Full-on psytrance', 142), rec('p2', 'Goa trance', 145), rec('p3', 'Full-on psytrance', 140)];
  assert.deepEqual(lane(pool, 'psy', { now, played: { p1: now - 44 * 60000, p2: now - 46 * 60000 }, lead: pool[2] }).map(t => t.id), ['p2']);
  const liked = { p1: 0.9, p2: -0.5, p3: 0.1 }, exhausted = lane(pool, 'psy', { now, played: { p1: now - 60000, p2: now - 120000, p3: now - 30000 }, lead: pool[2], score: t => liked[t.id] });
  assert.deepEqual(exhausted.map(t => t.id), ['p1']);
  assert.deepEqual(lane(pool, 'psy', { whole: true, now, played: { p1: now - 60000 }, lead: pool[2] }).map(t => t.id), ['p1', 'p2'], 'choose() gets the whole allowed lane; recent carries the 45-min plays');
  const edgy = [...pool, rec('e1', 'Progressive psytrance', 133)];
  assert.deepEqual(lane(edgy, 'psy', { whole: true, now, played: { p1: now, p2: now, p3: now }, lead: pool[2] }).map(t => t.id), ['p1', 'p2', 'e1'], 'nothing fresh in the core: edge joins before a repeat');
  for (const style of STYLES) assert.ok(lane([...pool, rec('x', 'Techno', 132)], style, { now, played: { p1: now, p2: now, p3: now }, lead: pool[0] }).every(t => roleOf(t, style)));
  // listener files: the style comes from the name in server.mjs (GUESS); no style means "A mix" only
  const own = rec('X - Y (Psy-Trance)', 'Full-on psytrance', 142, { own: true }), odd = rec('odd', null, 128, { own: true });
  assert.ok(lane([own, odd], 'psy', {}).includes(own)); assert.ok(!lane([own, odd], 'psy', {}).includes(odd));
  for (const style of STYLES) assert.ok(!lane([own, odd, A], style, { edge: true, gated: true }).includes(odd));
  assert.ok(lane([own, odd], 'mix', {}).includes(odd));
  assert.deepEqual(lane([rec('pack', 'Techno', 132, { lanes: {} })], 'techno', {}), [], 'an empty lanes sidecar plays in "A mix" only');
});

test('wantPool(): what each key asks of the next pick', () => {
  const r = (id, sub, energy, bpm, vocal) => ({ id, sub, energy, bpm, vocal, genre: 'Techno' });
  const lead = r('L', 'peak', 3, 132, false), pool = [lead, r('s1', 'peak', 3, 133, false), r('s2', 'peak', 4, 133, false), r('s3', 'peak', 3, 141, false), r('s4', 'peak', 5, 141, true), r('o1', 'raw', 3, 132, false)];
  assert.deepEqual(wantPool(pool, { lock: { sub: 'peak', energy: 3, left: 2 } }, lead).map(t => t.id), ['s1', 's3']);
  assert.deepEqual(wantPool(pool, { next: { not: 'L', sub: 'peak' } }, lead).map(t => t.id), ['s1', 's2', 's3'], 's4 is two energy steps away');
  assert.deepEqual(wantPool(pool, { next: { not: 'L', skipped: { sub: 'peak', energy: 3 } } }, lead).map(t => t.id), ['s2', 'o1']);
  assert.ok(wantPool(pool, {}, lead, [], true).some(t => t.id === 's4'), 'a contrast pick may jump');
  // Seen in a headless set: the wish for the same sub could only be met by the records that had just played.
  assert.deepEqual(wantPool(pool, { lock: { sub: 'peak', energy: 3, left: 2 } }, lead, ['s3', 's1']).map(t => t.id), ['s2'], 'a wish never brings back what just played');
  assert.deepEqual(wantPool(pool, { next: { not: 'L', sub: 'raw' } }, lead, ['o1']).map(t => t.id), ['s1', 's2', 's3'], 'the wish gives way, not the no-repeat');
  assert.deepEqual(wantPool(pool, { next: { not: 'L', sub: 'peak', axis: lead } }, lead).map(t => t.id), ['o1'], 'DOWN: next door first');
  assert.deepEqual(wantPool([...pool, r('n1', 'elsewhere', 3, 132, false)], { next: { not: 'L', sub: 'peak', axis: lead } }, lead, ['o1']).map(t => t.id), ['n1'], 'then any other sub');
  assert.deepEqual(wantPool(pool.filter(t => t.id !== 'o1'), { next: { not: 'L', sub: 'peak', axis: lead } }, lead).map(t => t.id), ['s2', 's3'], 'then the same one with exactly one axis changed (energy one step, or the tempo bin)');
  assert.deepEqual(wantPool([lead, r('only', 'peak', 3, 132, false)], { next: { not: 'L', sub: 'peak', axis: lead } }, lead).map(t => t.id), ['only'], 'relaxed when the lane allows nothing else');
  // Seen in the simulation: ↓ in the first half of a blend is about the record going out, yet the next pick was measured against the one coming in.
  const inc = r('in', 'raw', 4, 133, false); assert.deepEqual(wantPool([lead, inc, r('same', 'peak', 3, 132, false), r('s3', 'peak', 3, 141, false)], { next: { not: 'L', sub: 'peak', axis: lead } }, inc).map(t => t.id), ['s3'], 'nothing just like the disliked record comes back');
  assert.deepEqual(wantPool(pool, { next: { not: 'L', sub: 'peak' } }, lead, [], false, { bpm: 132 }).map(t => t.id), ['s1', 's2'], 'a record the engine can blend (within 4%) goes first');
  const early = wish({}, 'NEXT', { not: 'L', sub: 'peak' }, { k: 0.2 }), late = wish({}, 'NEXT', { not: 'L', sub: 'peak' }, { k: 0.8 }), far = [lead, r('far', 'peak', 3, 139, false), r('raw', 'raw', 3, 132, false)];   // 5.3% off: the DJ can ride there if the key came early in a mix, and if there is time
  assert.deepEqual([[early, 100], [early, 30], [late, 100]].map(([w, left]) => wantPool(far, landed(w), lead, [], false, { bpm: 132, left })[0].id), ['far', 'raw', 'raw']);
  assert.deepEqual(wantPool(pool, { next: { not: 'L', skipped: { sub: 'peak', energy: 3 } } }, lead, ['s2', 'o1']).map(t => t.id), ['s2', 'o1'], 'after a SKIP another sub or energy matters more than what was heard');
  const k = createTaste(null), at = { t: lead, bar_in: 10, now: 0 };
  assert.deepEqual(k.onKey('NEXT', at), { not: 'L', sub: 'peak', neighbour: false }); assert.deepEqual(k.onKey('NEXT', at), { not: 'L', sub: 'peak', neighbour: true });
  assert.deepEqual(k.onKey('DOWN', at), { not: 'L', sub: 'peak', axis: lead }); assert.deepEqual(k.onKey('DOWN', { ...at, now: 200000 }), { not: 'L', sub: 'peak', neighbour: true });
  assert.deepEqual(k.onKey('DOWN', { ...at, now: 500000 }), { not: 'L', sub: 'peak', axis: lead }, 'a DOWN 5 min later is a first DOWN again');
  assert.deepEqual(k.onKey('SKIP', at), { not: 'L', skipped: { sub: 'peak', energy: 3 } });
  assert.equal(subOf({ genre: 'Techno' }), 'Techno', 'no sidecar sub: the style stands in');
});

test('lane cues: edge after one cue, gated after two likes at the edge', () => {
  const k = createTaste(null), edgeRec = { id: 'e', genre: 'Techno', bpm: 128 };
  assert.equal(k.cues.gated, false); k.onKey('UP', { t: edgeRec, role: 'edge', now: 1000 }); assert.ok(k.cues.edgeUntil > 1000); assert.equal(k.cues.gated, false);
  k.onKey('NEXT', { t: edgeRec, role: 'edge', now: 2000 }); assert.equal(k.cues.gated, true);
  k.onKey('SKIP', { t: edgeRec, role: 'gated', now: 3000 }); assert.equal(k.cues.gated, false);
});

// One decision of the planner on a few made-up records: plan() without chance.
const r2 = (id, bpm = 132, o = {}) => ({ id, title: id, genre: 'Techno', sub: 'peak', energy: 3, own: true, lanes: { techno: 'core' }, point: GENRES.Techno, bpm, ...o }), MIN = 60000, T9 = 1e12;
const next = (lead, pool, o = {}) => plan({ style: 'techno', lead, bpm: lead.bpm, left: 90, now: T9, minute: 60, persona: 'general', played: {}, log: [{ t: lead, at: T9 - 5 * MIN }], taste: createTaste(null), mind: {}, ...o }, [lead, ...pool], () => 0)?.id;
const ago = (...l) => l.map(([t, min]) => ({ t, at: T9 - min * MIN }));

test('plan(): what always holds', () => {
  const L = r2('L'), eight = Array.from({ length: 7 }, (_, i) => r2('k' + i)), gen = r2('gen', 132, { own: false }), other = r2('other', 132, { sub: 'raw' }), liking = (id, v) => ({ ...createTaste(null), cues: {}, score: t => (t.id === id ? v : 0) });
  assert.equal(next(L, [r2('up2', 132, { energy: 5 }), other]), 'other', 'no energy step over 1');
  // With time to ride the master (1 BPM per 16 bars), a record 4.5% away is within 3% by the mix; with few bars left it is not.
  const far = r2('far', 138), near = r2('near', 133, { sub: 'raw', own: false });
  for (const working of [false, true]) { assert.equal(next(L, [far, near], { working, left: 90 }), 'far'); assert.equal(next(L, [far, near], { working, left: 20 }), 'near', 'the tempo step stays within 3%'); }
  // How long that is: to the table's mix nearest the bar the DJ would like to leave on (near), not to the rules' phrase line (left).
  const pairs = { track: () => ({ bars: 120, stay: 40 }), options: (a, b) => b === 'far' ? [[60, 0, 32, 80], [110, 0, 32, 80]] : [], fit: () => null }; for (const [at, id] of [[110, 'far'], [60, 'near']]) assert.equal(next(L, [far, near], { book: pairs, bar: 20, left: 90, near: at }), id);
  assert.equal(next(L, [gen, other]), 'other', 'a real record not heard in this set comes before a generated one'); assert.equal(next(L, [gen, other], { taste: liking('other', -0.5) }), 'gen', 'but not one the listener clearly dislikes');
  assert.equal(next(L, [gen, other], { log: ago([other, 50], [L, 5]) }), 'gen', 'heard 50 min ago: what was not heard comes first'); assert.equal(next(L, [gen, other], { log: ago([other, 100], ...eight.map((t, i) => [t, 80 - 8 * i]), [r2('k8'), 10], [L, 5]), minute: 110 }), 'other', '90+ min ago: on its merits, and it is a real one');
  // Nothing among the last 8 plays, while working too: rather a record that is not kin.
  const stranger = r2('stranger', 132, { genre: 'Deep house', sub: 'deep-house', lanes: { techno: 'edge' }, own: false });
  for (const working of [false, true]) assert.equal(next(L, [...eight, stranger], { working, log: ago(...eight.map((t, i) => [t, 40 - 4 * i]), [L, 5]) }), 'stranger');
  for (const working of [false, true]) assert.equal(next(L, eight.slice(0, 6), { working, log: ago(...eight.slice(0, 6).map((t, i) => [t, 40 - 4 * i]), [L, 5]) }), 'k0', 'only when nothing else is left: the oldest');
  for (const working of [false, true]) assert.equal(next(L, [eight[0], eight[1]], { working, taste: liking('k1', 1), log: ago([eight[0], 45], [r2('z1'), 40], [r2('z2'), 35], [eight[1], 30], ...[25, 20, 15, 10].map((m, i) => [r2('y' + i), m]), [L, 5]) }), 'k0', '9 plays ago before 6, however much the newer one is liked');
  // The artist: the title's part before " - ".
  const a1 = r2('a1', 132, { title: 'Pettra - Jamil' }), a2 = r2('a2', 132, { title: 'Pettra - Desert' }); assert.equal(artistOf(a1), 'Pettra'); assert.equal(artistOf(gen), null);
  assert.equal(next(L, [a2, gen], { log: ago([a1, 10], [L, 5]) }), 'gen', 'no artist again within 3 records'); assert.equal(next(L, [a2], { log: ago([a1, 10], [L, 5]) }), 'a2', 'unless nothing else fits');
  for (const bpm of [147, 170]) assert.equal(next(L, [r2('odd', bpm, { energy: 5 })]), 'odd', 'there is always a next record'); assert.equal(next(L, []), undefined);
  // On the page's own thread, with the whole real crate and its table.
  const t0 = performance.now(), by0 = C.find(t => t.own); for (let i = 0; i < 20; i++) plan({ style: 'mix', lead: by0, bpm: by0.bpm, left: 90, now: T9, minute: 10, persona: 'dizzy', played: {}, log: [{ t: by0, at: T9 }], taste: createTaste(null), mind: {}, book: BOOK }, C); assert.ok((performance.now() - t0) / 20 < 30, 'under 30 ms a decision');
});

test('plan(): what it weighs', () => {
  const L = r2('L'), x = r2('x'), y = r2('y'), book = (fits = {}, tracks = {}) => ({ track: id => tracks[id] ?? null, options: () => [], fit: (a, b) => fits[a + b] ?? null });
  assert.equal(next(L, [x, y], { book: book({ Lx: 0.7, Ly: 0.9 }) }), 'y', 'the pair that mixes better'); assert.equal(next(L, [y, x], { taste: { ...createTaste(null), score: t => (t === x ? 0.3 : 0) } }), 'x', 'the one the listener likes');
  const trap = r2('trap', 127.5), open = [r2('o1', 133), r2('o2', 134), r2('o3', 135)]; assert.notEqual(next(L, [trap, ...open], { left: 0, book: book({ Ltrap: 0.9, Lo1: 0.8, Lo2: 0.8, Lo3: 0.8 }) }), 'trap', 'a good mix into a corner is not worth it');
  assert.equal(next(L, [x, y], { played: { x: T9 - 20 * 36e5 } }), 'y', 'what was not played yesterday'); assert.equal(next(L, [x, y], { before: { L: T9 - 30 * 36e5, x: T9 - 30 * 36e5 + 5 * MIN } }), 'y', 'and not the same two in a row as last time');
  const e = (l, a, b) => book({}, { L: { e: l, top: 0.5 }, x: { e: a, top: 0.5 }, y: { e: b, top: 0.5 } }); assert.equal(next(L, [x, y], { working: true, book: e(5, 8, 5) }), 'y', 'working: the level stays'); assert.equal(next(L, [x, y], { persona: 'nova', minute: 45, book: e(7, 5, 9) }), 'y', 'else the persona\'s arc: its peak');
  const top = book({}, { x: { e: 5, top: 0.9 }, y: { e: 5, top: 0.2 } }); for (const o of [{ working: true }, { minute: 10 }]) assert.equal(next(L, [x, y], { book: top, ...o }), 'y', 'softer tops while working and in the first half hour');
  assert.equal(next(L, [r2('v', 132, { vocal: true }), r2('g', 132, { own: false })], { working: true }), 'g', 'no vocals while working');
  // "A mix": after 4 records of one world the one next to it, not heard yet; a taste for this one wins.
  const [tr, tr2] = ['tr', 'tr2'].map(id => r2(id, 132, { genre: 'Trance', sub: 'uplifting', lanes: { trance: 'core' } })), log = ago(...['a', 'b', 'c', 'd'].map((id, i) => [r2(id, 132, { sub: id }), 40 - 5 * i]), [L, 5]), mix = o => next(L, [x, y, tr, tr2], { style: 'mix', log, ...o });
  assert.equal(mix(), 'tr'); assert.equal(mix({ log: log.slice(-2) }), 'x', 'not after 2'); assert.equal(mix({ taste: { ...createTaste(null), score: t => (t.genre === 'Techno' ? 0.5 : -0.2) } }), 'x');
  // The DJ's own character, on the measured knobs: Nova likes acid and rumble, Elio pads and arps.
  const kn = book({}, { x: { e: 5, knobs: { acid: 0.9, rumble: 0.8, pad: 0.1, arp: 0.1 } }, y: { e: 5, knobs: { acid: 0.1, rumble: 0.2, pad: 0.9, arp: 0.9 } } });
  for (const [persona, id] of [['nova', 'x'], ['elio', 'y']]) assert.equal(next(L, [x, y], { persona, book: kn, mind: { pref: PERSONA[persona].favor } }), id);
});

test('a refused record stays out of the set, and a no to a rise keeps the level for 8 min, or until an UP', () => {
  const L = r2('L'), x = r2('x'), y = r2('y', 135, { sub: 'raw', own: false }), taste = createTaste(null), s = { crate: [L, x, y], style: 'techno', lead: L, bpm: 132, left: 90, now: T9, minute: 30, persona: 'general', played: {}, log: [{ t: L, at: T9 }], taste, mind: {} }, pick = o => nextRecord({ ...s, ...o }, () => 0)?.id;
  assert.equal(pick(), 'x'); taste.onKey('DOWN', { t: x, bar_in: 10, bars: 144, since_mix: 40, now: T9 }); taste.mixed(x);
  for (const working of [false, true]) { assert.equal(pick({ working }), 'y'); assert.equal(pick({ working, crate: [L, x] }), 'x', 'unless nothing at all is left'); }
  assert.equal(pick({ want: { lock: { sub: 'peak', energy: 3, left: 2 } }, mind: { cur: L.point } }), 'y', 'nor does a key bring it back'); taste.newSet(); assert.equal(pick(), 'x', 'a new set asks again');
  const book = { track: id => ({ e: { low: 4, hot: 6.5, x: 7, y: 4 }[id], top: 0.5 }), options: () => [], fit: () => null }, low = r2('low'), hot = r2('hot'), t = createTaste(null); assert.equal(riseFrom(low, hot, book), 4); assert.equal(riseFrom(hot, low, book), null); assert.equal(riseFrom(null, hot, book), null);
  t.onKey('HARDER', { t: low, now: T9 }); assert.equal(t.cues.push, low); t.onKey('DOWN', { t: hot, bar_in: 10, bars: 144, since_mix: 5, from: low, now: T9, rose: 4 }); assert.equal(t.cues.hold.e, 4);
  assert.equal(nextRecord({ ...s, crate: [low, hot, x, y], lead: low, log: [{ t: low, at: T9 }], taste: t, book, push: 1, persona: null }, () => 0).id, 'y', 'a no to what HARDER brought ends the push'); t.onKey('CALMER', { t: hot, now: T9 }); assert.equal(t.cues.hold, null, 'and a new press starts afresh'); t.onKey('DOWN', { t: hot, bar_in: 10, bars: 144, since_mix: 5, from: low, now: T9, rose: 4 });
  const p = now => plan({ ...s, lead: hot, now, log: [{ t: hot, at: now }], taste: t, working: true, book }, [x, y], () => 0).id, y2 = y.own; y.own = true; assert.equal(p(T9 + 5 * MIN), 'y'); assert.equal(p(T9 + 9 * MIN), 'x'); y.own = y2;
});

test('days differ: when each record last played is kept (bounded, and Forget me clears it), and the opener is not yesterday\'s', async () => {
  const day = 864e5, m = playedLog({ old: T9 - 31 * day, ok: T9 - day, odd: T9 + day, ...Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['r' + i, T9 - 2 * day - i])) }, T9);
  assert.equal(Object.keys(m).length, 300); assert.ok(m.ok && !m.old && !m.odd); assert.deepEqual(playedLog(null), {});
  const st = fakeStore(); st.setItem('mtlPlayed', '{}'); await createTaste(null, st).forget({ fetch: async () => {} }); assert.equal(st.getItem('mtlPlayed'), null);
  for (const style of LANES) { const seen = new Set(); let last = null; for (let s = 1; s <= 40; s++) { const t = warmStart(C, style, createTaste(null), last ? { [last]: T9 - day } : {}, lcg(s * 77), BOOK, T9); assert.notEqual(t.id, last, style); seen.add(last = t.id); assert.ok(!t.beatless); } assert.ok(seen.size >= 4, `${style}: ${seen.size} openers`); }
  const all = Object.fromEntries(C.map(t => [t.id, T9 - day])); for (const style of LANES) for (let s = 1; s <= 20; s++) { const one = warmStart(C, style, createTaste(null), all, lcg(s), BOOK, T9); assert.notEqual(warmStart(C, style, createTaste(null), all, lcg(s), BOOK, T9, one.id).id, one.id, `${style}: after a set that played everything too`); }
});

test('crowd-rule gates and the far-tempo cap', () => {
  const now = 1e9, inLane = [rec('x', 'Acid techno', 136)];
  assert.equal(acceptDrift('Acid techno', [{ key: 'DOWN', at: now - 1000 }], inLane, now), false, 'one key is not enough');
  assert.equal(acceptDrift('Acid techno', [{ key: 'DOWN', at: now - 1000 }, { key: 'NEXT', at: now - 5000 }], inLane, now), true);
  assert.equal(acceptDrift('Acid techno', [{ key: 'DOWN', at: now - 700000 }, { key: 'NEXT', at: now - 5000 }], inLane, now), false, 'older than 10 min');
  assert.equal(acceptDrift('Trance', [{ key: 'DOWN', at: now }, { key: 'NEXT', at: now }], inLane, now), false, 'target outside the lane');
  assert.equal(acceptMixNow({ like: 0.2, conf: 0.6 }, false), true); assert.equal(acceptMixNow({ like: 0.2, conf: 0.3 }, false), false);
  assert.equal(acceptMixNow({ like: 0.5, conf: 0.9 }, false), false); assert.equal(acceptMixNow(null, true), true);
  assert.equal(farTempoCap(false), 0.06); assert.equal(farTempoCap(true), Infinity);
});

test('FREE mode: a report holds no face numbers and no brain reading', () => {
  const seg = { seg: 3, record: 'X (Techno, 130 BPM)', knobs: { acid: 0.2 }, face: { seen: 1, eyes_closed: 0.1 }, keys: [], brain: { like: 0.6 } };
  assert.deepEqual(toReport([seg], false), [{ seg: 3, record: seg.record, knobs: seg.knobs, keys: [] }]); assert.deepEqual(toReport([seg], true), [seg]);
});

// dj.js needs a page, so its one-line clock is read from the file. Seen live: one timestamp with performanceTime 0 stopped the booth for 110 s.
test('the display clock survives a bad audio timestamp', () => {
  const src = fs.readFileSync(new URL('../public/dj.js', import.meta.url), 'utf8').match(/^function audioNow\(\).*$/m)[0], ctx = { currentTime: 40 }, perf = { now: () => 120000 + ctx.currentTime * 1000 };
  const now = new Function('ctx', 'performance', `let audioT = 0, pausedAt = 0, heldTs = 0; ${src} return audioNow;`)(ctx, perf), good = () => ({ contextTime: ctx.currentTime - 0.05, performanceTime: perf.now() });
  ctx.getOutputTimestamp = good; assert.equal(now(), 39.95);
  ctx.getOutputTimestamp = () => ({ contextTime: 39.95, performanceTime: 0 }); assert.equal(now(), 40, 'a bad one is not believed');
  ctx.getOutputTimestamp = () => ({ contextTime: 39.95, performanceTime: perf.now() - 110000 }); assert.equal(now(), 40, 'nor one 110 s ahead');
  ctx.getOutputTimestamp = good; ctx.currentTime = 41; assert.equal(now(), 40.95); ctx.currentTime = 40.9; assert.equal(now(), 40.95, 'never backwards');
  ctx.currentTime = 50; ctx.getOutputTimestamp = () => ({ contextTime: 49.3, performanceTime: perf.now() }); assert.equal(now(), 49.3, 'a Bluetooth delay of 0.7 s is real');
});

test('the feedback submit writes one line with whitelisted keys only', () => {
  const line = feedbackLine({ minutes: '41.26', style: 'psy', persona: 'kai', vibe: 9, again: true, text: 'great\nset '.repeat(60), skips_per_h: 2.04, ups_per_h: 6, closes: 1, head_with_beat: 0.8, face: { a: 1 } }, 'T');
  assert.deepEqual(Object.keys(line), FEEDBACK_KEYS);
  assert.equal(line.vibe, 5); assert.equal(line.minutes, 41.3); assert.equal(line.text.length, 280); assert.ok(!line.text.includes('\n'));
  const s = JSON.stringify(line) + '\n'; assert.equal(s.split('\n').length, 2);
  assert.equal(feedbackLine({ again: 'yes', vibe: 'x' }).again, null); assert.equal(feedbackLine({ vibe: 'x' }).vibe, null);
});

// ---------- the crowd simulation (DJ-PLAN §4.2): the real crate (decoded once, about 20 s), E's decks on a fake clock, and the page's own
// picks. crowd() stands in for dj.js: press(), onTrack() and pickNext() without the screen. keys: [{ min, key }] as in set-sim.mjs.
const C = loadCrate(), by = id => C.find(t => t.id === id), LANES = [...STYLES, 'mix'], DJ = Object.keys(PERSONA), roams = (p, s) => p === 'dizzy' && s === 'mix';
async function crowd({ persona, style, minutes = 60, seed = 1, keys = [], working = false, taste = createTaste(null) }) {
  const mind = { liked: [], disliked: [], pref: PERSONA[persona].favor, goal: null }, log = [], pressed = [], rem = (l, t, w) => mind[l].push({ p: t.point, w });
  let want = {}, lead = null, prev = null, eng, mixEnd = 0, down = -1e12, skip = -1e12, far = false, second = false, drifts = 0, held = null;
  const ks = keys.map(k => ({ min: k.min, get key() {                                             // simulate() reads it at the moment of the press, mid-mix too
    const s = k.min * 60, now = s * 1000, m = eng.mixing, inc = m && m.k > 0.5, t = inc ? m.to : eng.lead, w = eng.where(s), bar = eng.beat(s).bar, since = inc ? 0 : bar - mixEnd;
    let key = k.key === 'RIGHT' ? 'NEXT' : k.key; if (key === 'DOWN') { if (now - down < 120000) key = 'SKIP'; else down = now; }
    want = wish(want, key, taste.onKey(key, { t, bar_in: inc ? 0 : w.bar, bars: w.bars, since_mix: since, from: inc ? eng.lead : since < 32 ? prev : null, role: roleOf(t, style), now }), m);
    log.push({ key, at: now, genre: t.genre }); pressed.push({ key, s, about: t.id, mixing: !!m, k: m?.k });
    if (key === 'UP' && !m && w.mixIn < 16 && held !== t.id) { held = t.id; eng.request('extend'); }
    rem(key === 'UP' || key === 'NEXT' ? 'liked' : 'disliked', t, { NEXT: 0.8, SKIP: 1.5 }[key] || 1); far = key === 'SKIP'; if (far) { second = now - skip < 120000; skip = now; }
    return key === 'UP' ? key : asksFor(key, m && !inc) && (key === 'NEXT' ? 'RIGHT' : key);   // what simulate() asks of the engine
  } }));
  const pick = a => {
    eng = a.eng; eng.calm = working; const s = a.minute * 60, now = s * 1000, played = Object.fromEntries(a.played.map(p => [p.id, p.min * 60000]));
    if (a.lead !== lead) { if (lead) { prev = lead; taste.mixed(lead); want = landed(want); } lead = a.lead; mixEnd = eng.beat(s).bar; }
    drifts += Object.keys(GENRES).filter(g => acceptDrift(g, log, lane(a.crate, style, { lead, played, now, edge: true, gated: true, whole: true }), now)).length;
    mind.cur = lead.point; const skipNow = far && a.key === 'SKIP';
    return nextRecord({ crate: a.crate, style, lead, next: eng.next, bpm: eng.beat(s).bpm, played, now, minute: a.minute, persona, working, picks: a.played.length - 1, left: eng.where(s)?.mixIn ?? 0, bar: eng.where(s)?.bar ?? 0, came: eng.where(s)?.came ?? 0, near: eng.where(s)?.near, log: a.played.map(p => ({ t: by(p.id), at: p.min * 60000 })), book: BOOK, want, taste, mind, far: skipNow, second }, a.rnd);
  };
  return { ...await simulate({ persona, style, minutes, seed, keys: ks, pick }), persona, style, seed, pressed, drifts, taste };
}
const step = m => (by(m.from).beatless || by(m.to).beatless ? 0 : Math.abs(m.toBpm / m.bpm - 1)), jolt = m => Math.abs(by(m.to).energy - by(m.from).energy), name = r => `${r.persona} ${r.style} ${r.seed}`;
const kin = (a, b, style) => FAMILY[a.genre] === FAMILY[b.genre] || (style === 'mix' ? STYLES.some(k => roleOf(a, k) && roleOf(b, k)) : roleOf(b, style) === 'core');
const heard = (r, t, at, min = 45) => r.picks.some(p => p.id === t.id && p.min * 60 < at - 2 && at / 60 - p.min < min);   // played before the mix at `at` (which is settled 1.2 s ahead)
const hardest = (t, style) => (style === 'mix' ? STYLES.every(k => ['gated', undefined].includes(roleOf(t, k))) && STYLES.some(k => roleOf(t, k)) : !['core', 'edge'].includes(roleOf(t, style)));
// A DJ whose own tempo range holds the whole lane.
const atHome = (p, style) => style !== 'mix' && C.every(t => !['core', 'edge'].includes(roleOf(t, style)) || (t.bpm * 1.03 >= PERSONA[p].bpm[0] && t.bpm <= PERSONA[p].bpm[1] * 1.03));
let hours; const quiet = () => (hours ??= (async () => { const l = []; for (const style of LANES) for (const persona of DJ) for (const seed of [1, 2, 3]) l.push(await crowd({ persona, style, seed })); return l; })());

test('crowd, no key for an hour, every style by every DJ: never out of the lane, no energy jump, no drift; a generated record, a replay or the same artist only when nothing else is left', async () => {
  for (const style of LANES) {
    const n = { own: 0, picks: 0, family: 0, sub: 0, replay: 0, over3: 0, over4: 0 }, seen = [], rs = (await quiet()).filter(r => r.style === style && !roams(r.persona, style));
    for (const r of rs) {
      assert.equal(r.drifts, 0, `${name(r)}: drift_to accepted`); n.picks += r.mixes.length; seen.push(new Set(r.picks.map(p => p.id)).size);
      for (const m of r.mixes) {
        const a = by(m.from), b = by(m.to), tag = `${name(r)}: ${a.id} -> ${b.id}`;
        if (style !== 'mix') assert.ok(['core', 'edge'].includes(roleOf(b, style)), `${tag} is out of the lane`); else assert.ok(!isFar(a, b) || a.beatless || heard(r, b, m.at) || !C.some(t => t !== a && !isFar(a, t) && !r.picks.some(p => p.id === t.id) && Math.abs(t.energy - a.energy) <= 1 && Math.abs(t.bpm / a.bpm - 1) <= 0.03), `${tag}: a far world`);
        assert.ok(jolt(m) <= 1, `${tag}: energy ${a.energy} -> ${b.energy}`); if (atHome(r.persona, style)) assert.ok(step(m) <= 0.0301, `${tag}: ${m.bpm} -> ${m.toBpm} BPM`);
        n.family += FAMILY[a.genre] !== FAMILY[b.genre]; n.over3 += step(m) > 0.0301; n.over4 += step(m) > 0.04; n.replay += heard(r, b, m.at); n.own += !!b.own;
        n.sub += subOf(a) !== subOf(b); if (!atHome(r.persona, style)) continue;
        // Real records (own) not heard in this set come first, nothing of the last 8 plays comes back and no artist within 3 records, as long as something
        // else was in reach: an energy step of 1, and 3% of the record playing and of the master at the mix.
        const i = r.mixes.indexOf(m), before8 = r.picks.slice(Math.max(0, i - 7), i + 1).map(p => p.id), arts = r.picks.slice(Math.max(0, i - 2), i + 1).map(p => artistOf(by(p.id)));
        const left = f => C.find(t => t !== a && f(t) && !hardest(t, style) && Math.abs(t.energy - a.energy) <= 1 && Math.abs(t.bpm / a.bpm - 1) <= 0.029 && Math.abs(t.bpm / m.bpm - 1) <= 0.029 && !r.picks.slice(0, i + 1).some(p => p.id === t.id) && !arts.includes(artistOf(t) ?? ''))?.id;
        if (before8.includes(b.id)) assert.equal(left(() => true), undefined, `${tag}: back within 8 records`);
        if (artistOf(b) && arts.includes(artistOf(b))) assert.equal(left(() => true), undefined, `${tag}: the same artist again`);
        if (!b.own) assert.equal(left(t => t.own && levelOf(t, BOOK) <= 2 * arcAt(PERSONA[r.persona], m.at / 60) && levelOf(t, BOOK) >= 2 * arcAt(PERSONA[r.persona], m.at / 60) - 3 && (style !== 'mix' || kin(a, t, style))), undefined, `${tag}: a generated record while a real one fits, not too hard or too soft for this minute`);
      }
    }
    const h = rs.length; console.log(`# ${style.padEnd(7)} ${(n.picks / h).toFixed(0)} mixes an hour of ${Math.min(...seen)}-${Math.max(...seen)} records; a ${(n.sub / h / 4).toFixed(1)} sub changes per 15 min, b ${(n.family / h).toFixed(1)} FAMILY changes an hour, c ${(100 * n.replay / n.picks).toFixed(0)}% replays within 45 min, d tempo steps over 3%: ${n.over3}, over 4%: ${n.over4}, of ${n.picks}; real records ${(100 * n.own / n.picks).toFixed(0)}%`);
  }
});
// (0.2% more than the pick aims for: a breakdown swap can come 16 bars sooner than announced, before the DJ has ridden the tempo there)
test('crowd, no key: no tempo step over 3% for any DJ in any lane', async () => {
  const bad = (await quiet()).flatMap(r => (roams(r.persona, r.style) ? [] : r.mixes.filter(m => step(m) > 0.032).map(m => `${name(r)}: ${m.from} ${m.bpm.toFixed(1)} -> ${m.to} ${m.toBpm}`))); assert.equal(bad.length, 0, `${bad.length} steps, e.g. ${bad[0]}`);
});
test('crowd, 200 trials per style, half of them in working mode: every key gets what it asked for, or the nearest thing the lane still has unheard', async () => {
  const bin = t => Math.floor(t.bpm / 4), axes = (a, b) => (a.energy !== b.energy) + (bin(a) !== bin(b)) + (!!a.vocal !== !!b.vocal);
  for (const style of LANES) {
    const n = { SKIP: [0, 0], RIGHT: [0, 0], UP: [0, 0], DOWN: [0, 0] }; let alone = 0, used = 0;
    for (let i = 0; i < 200; i++) {
      const key = ['SKIP', 'RIGHT', 'UP', 'DOWN'][i % 4], min = 2 + 28 * lcg(i * 101 + style.length * 7 + 1)(), r = await crowd({ persona: DJ[(i >> 2) % 9], style, seed: i + 1, minutes: min + 14, keys: [{ min, key }], working: i % 8 > 3 });
      const [p] = r.pressed, j = r.mixes.findIndex(m => m.at > p.s + (p.mixing ? 1.25 : 0)), m = r.mixes[j], a = by(p.about), b = by(m?.to), b2 = by(r.mixes[j + 1]?.to), tag = `${name(r)}${i % 8 > 3 ? ' working' : ''} ${key}: ${a.id} -> ${b?.id}, ${b2?.id}`; assert.ok(b, `${tag}: no mix`);
      if (style !== 'mix') assert.ok(roleOf(b, style), `${tag} is out of the lane`);
      const lanes = C.filter(t => t !== a && t.id !== m.from && !t.beatless && (style === 'mix' || ['core', 'edge'].includes(roleOf(t, style)))), same = t => !!t && subOf(t) === subOf(a), left = f => lanes.filter(f), fits = t => Math.abs(t.energy - by(m.from).energy) <= 1, un = f => left(t => (t.own || !b.own) && same(t) && fits(t) && f(t) && !heard(r, t, m.at)), smooth = t => Math.abs(t.bpm / m.bpm - 1) <= 0.03;   // (the pick reaches 3.5% at the press, and the master may have ridden 0.5% since)
      // A mix asked for by → or ↓ comes at once, so one the engine can blend goes before the right subgenre at a tempo it has to cut to (for ↓, not the record's twin).
      if ((key === 'RIGHT' || key === 'DOWN') && m.keyed && step(m) > 0.04) assert.equal(left(t => fits(t) && smooth(t) && !heard(r, t, m.at) && (key === 'RIGHT' || !same(t) || axes(a, t))).length, 0, `${tag}: a cut from ${m.bpm} to ${m.toBpm} BPM`);
      const ok = { SKIP: () => !same(b) || b.energy !== a.energy, RIGHT: () => same(b), UP: () => [b, b2].every(t => same(t) && t.energy === a.energy), DOWN: () => !same(b) }[key]();
      n[key][0] += ok; n[key][1]++; if (ok) continue; assert.notEqual(key, 'SKIP', tag);
      if (key === 'RIGHT') { left(same).length ? used++ : alone++; assert.equal(un(smooth).length, 0, tag); }
      if (key === 'UP') { const t = un(t => t.energy === a.energy && smooth(t));   // (one further off in tempo gives way to one of a neighbouring sub: the DJ would have to cut to it)
        assert.ok(t.length < (same(b) && b.energy === a.energy ? 2 : 1), `${tag}: ${t.map(x => x.id)} unheard`); }
      if (key === 'DOWN') assert.equal(left(t => (t.own || !b.own) && !same(t) && fits(t) && smooth(t) && !heard(r, t, m.at)).length, 0, `${tag}: the same kind again`);
    }
    console.log(`# ${style.padEnd(7)} ${Object.entries(n).map(([k, [o, t]]) => `${k} ${o}/${t}`).join(', ')}; RIGHT without another of its subgenre in the lane: ${alone}, all of them just heard: ${used}`);
  }
});

test('a key in the first half of a blend is about the record going out: the blend goes on and the new record plays its part', async () => {
  for (const [persona, style] of [['nova', 'techno'], ['kai', 'psy'], ['elio', 'trance'], ['sol', 'house'], ['lulu', 'melodic']]) {
    const m = (await crowd({ persona, style })).mixes.find(m => m.type === 'blend' && m.at > 240), min = k => (m.at + k * m.L * 240 / m.bpm) / 60;
    for (const key of ['SKIP', 'DOWN', 'RIGHT']) for (const k of [0.2, 0.8]) {
      const r = await crowd({ persona, style, minutes: min(1) + 12, keys: [{ min: min(k), key }] }), next = r.mixes.find(x => x.at > m.at + 1), tag = `${name(r)} ${key} at ${k}`;
      assert.equal(r.pressed[0].about, k < 0.5 ? m.from : m.to, tag); assert.equal(next.from, m.to, tag); assert.equal(!!next.keyed, k > 0.5, `${tag}: ${next.kind} ${((next.at / 60 - min(1)) * 60).toFixed(0)} s after the blend`);
    }
  }
});

test('→ pressed again and again: the DJ plays an older record that blends rather than jump the tempo', async () => {
  const bad = [];
  for (const style of ['psy', 'techno', 'trance', 'house', 'melodic']) for (const persona of DJ) {
    const r = await crowd({ persona, style, minutes: 16, keys: Array.from({ length: 13 }, (_, i) => ({ min: 1 + i * 70 / 60, key: 'RIGHT' })) });
    bad.push(...r.mixes.filter(m => m.keyed && step(m) > 0.08).map(m => `${name(r)}: ${m.from} ${m.bpm.toFixed(0)} -> ${m.to} ${m.toBpm}`));
  }
  assert.equal(bad.length, 0, `${bad.length} jumps over 8%, e.g. ${bad.slice(0, 3).join('; ')}`);
});

test('↑ within 16 bars of the mix holds the record 32 bars longer', async () => {
  let held = 0, n = 0;
  for (const persona of DJ.filter(p => p !== 'dizzy')) for (const seed of [1, 2, 3]) {
    const style = { sol: 'house', lulu: 'house', otto: 'techno', nova: 'techno', ruby: 'techno', elio: 'trance' }[persona] || 'psy', m = (await crowd({ persona, style, seed, minutes: 20 })).mixes.find(m => m.type === 'blend' && m.at > 240);
    const r = await crowd({ persona, style, seed, minutes: m.at / 60 + 6, keys: [{ min: (m.at - 10 * 240 / m.bpm) / 60, key: 'UP' }] }), next = r.mixes.find(x => x.at > r.pressed[0].s);
    n++; held += next.from === m.from && (next.at - m.at) * m.bpm / 240 > 20;
  }
  assert.ok(held >= 0.9 * n, `held ${held} of ${n}`);
});

// What happens without a key in "A mix" with Dizzy is his own way of roaming (DJ-PLAN §1), and it has limits.
test('Dizzy in "A mix": chapters of 2-3 kin records, a far pick and a story reset at most every 20 min; ↓ on a new lane goes back', async () => {
  const falls = m => by(m.from).energy - by(m.to).energy >= 2, far = m => isFar(by(m.from), by(m.to)), leaves = m => !kin(by(m.from), by(m.to), 'mix'), n = { far: 0, resets: 0, backs: 0 }, runs = {};
  for (let seed = 1; seed <= 15; seed++) {
    const r = await crowd({ persona: 'dizzy', style: 'mix', seed }), change = r.mixes.flatMap((m, i) => (leaves(m) ? [i] : []));
    for (const [k, f] of [['far', far], ['resets', falls]]) { const l = r.mixes.filter(f); n[k] += l.length; for (let i = 1; i < l.length; i++) assert.ok(l[i].at - l[i - 1].at >= 1200, `${name(r)}: ${k} ${(l[i].at / 60 - l[i - 1].at / 60).toFixed(1)} min apart`); }
    for (let i = 1; i < change.length; i++) { const len = change[i] - change[i - 1]; runs[len] = (runs[len] || 0) + 1; assert.ok(len > 1 || falls(r.mixes[change[i - 1]]), `${name(r)}: one record of ${r.mixes[change[i - 1]].to}'s lane`); }   // a reset goes straight back up
    const m = r.mixes.find((m, i) => leaves(m) && m.at > 300 && (r.mixes[i + 1]?.at - m.at) * m.toBpm / 240 > m.L + 12); if (!m) continue;
    const d = await crowd({ persona: 'dizzy', style: 'mix', seed, minutes: m.at / 60 + 24, keys: [{ min: (m.at + (m.L + 6) * 240 / m.toBpm) / 60, key: 'DOWN' }] }), j = d.mixes.findIndex(x => x.at > d.pressed[0].s + 1);
    n.backs++; assert.ok(kin(by(d.mixes[j].to), by(m.from), 'mix'), `${name(r)}: ↓ on ${m.to} after ${m.from} went to ${d.mixes[j].to}`); assert.ok(!d.mixes.slice(j + 1).some(x => far(x) && x.at < d.pressed[0].s + 1200), `${name(r)}: a far pick within 20 min of the ↓`);
  }
  const all = Object.values(runs).reduce((a, b) => a + b, 0); assert.ok((runs[2] || 0) + (runs[3] || 0) >= 0.9 * all, JSON.stringify(runs)); assert.ok(n.resets >= 15 && n.backs >= 10, JSON.stringify(n));
  console.log(`# Dizzy in "A mix", 15 hours: ${n.far} far picks, ${n.resets} resets, ${n.backs} ↓ on a new lane, chapter lengths ${JSON.stringify(runs)}`);
});

test('working mode, an hour of every style by every DJ: long blends only, the family or the lane\'s core, no energy jump, 3% from the master', async () => {
  let mixes = 0, over = 0, stuck = 0, same = 0; const few = [];
  for (const style of LANES) for (const persona of DJ) {
    const r = await crowd({ persona, style, working: true }); assert.ok(!r.events.some(e => e.type === 'mode'), `${name(r)}: montage`);
    const n = new Set(r.picks.map(p => p.id)).size; assert.ok(n > 2 || (style !== 'mix' && !atHome(persona, style)), `${name(r)}: two records taking turns for an hour`); if (n < 6) few.push(`${name(r)}: ${n}`);   // away from home
    for (const m of r.mixes) {
      const a = by(m.from), b = by(m.to), tag = `${name(r)}: ${a.id} -> ${b.id} ${m.kind}`; mixes++; if (step(m) > 0.032) { over++; assert.ok(!atHome(persona, style), tag); continue; }
      assert.ok(m.type !== 'cut' && m.L >= 8, `${tag} over ${m.L} bars from ${m.fromBar} of ${m.bars}`); assert.ok(jolt(m) <= 1, tag); same += FAMILY[a.genre] === FAMILY[b.genre]; const near = t => kin(a, t, style); if (near(b)) continue;
      stuck++; const i = r.mixes.indexOf(m), arts = r.picks.slice(Math.max(0, i - 2), i + 1).map(p => artistOf(by(p.id))), way = C.find(t => t !== a && near(t) && !t.beatless && !t.vocal && (t.own || !b.own) && levelOf(t, BOOK) <= mid(levelOf(a, BOOK), 3, 5.5) + 2 && levelOf(t, BOOK) >= mid(levelOf(a, BOOK), 3, 6) - 3 && !r.picks.slice(0, i + 1).some(p => p.id === t.id) && !arts.includes(artistOf(t) ?? '') && (style === 'mix' || ['core', 'edge'].includes(roleOf(t, style))) && Math.abs(t.energy - a.energy) <= 1 && Math.abs(t.bpm / a.bpm - 1) <= 0.03 && Math.abs(t.bpm / m.bpm - 1) <= 0.03);
      assert.ok(!way, `${tag}: left its kin, but ${way?.id} fits`);   // the simulator may start on an edge record with no kin in reach; the page starts in the core
    }
  }
  console.log(`# working: ${mixes} mixes, ${over} with a tempo step over 3%, ${(100 * same / (mixes - over)).toFixed(0)}% of the rest in the same family, ${stuck} not even kin because nothing was in reach; under 6 records an hour: ${few.join(', ') || 'none'}`);
});

test('the second set opens on a record the first set\'s ↑ favoured', async () => {
  for (const style of LANES) for (const persona of ['otto', 'kai']) {
    const slow = C.filter(t => t === warmStart(C, style, { score: () => 0, loved: id => id === t.id }, {}, () => 0)), st = fakeStore(), liked = slow.at(-1), taste = createTaste(null, st);   // a record a set may open on
    assert.ok(slow.length >= 1, style); for (const at of [10, 40]) taste.onKey('UP', { t: liked, bar_in: at, bars: 144, since_mix: at });
    for (const t of C.filter(t => t !== liked && roleOf(t, style)).slice(0, 4)) taste.onKey(t.sub === liked.sub ? 'UP' : 'DOWN', { t, bar_in: 20, bars: 144, since_mix: 40 });
    taste.close({ id: liked.id, t: liked, bars_in: 90, bars_since_mix: 60, how: 'tab' }); const again = createTaste(JSON.parse(st.m.mtlTaste));
    for (let s = 1; s <= 20; s++) assert.ok(again.loved(warmStart(C, style, again, {}, lcg(s)).id), `${persona} ${style}`);
  }
});

// ---------- the journey: whole sets from warmStart(), as the page plays them (dj.js), with HARDER, CALMER and the closing record ----------
async function journey({ persona = 'general', style, minutes = 60, seed = 1, working = false, taste = createTaste(null), push = null, closeAt = Infinity, before = {} }) {
  const rnd = lcg(seed * 7919 + 17), { ctx, clock, P } = fakeContext(), T = 1e12, tape = t => new Proxy(P, { get: (_, k) => (k === 'id' ? t.id : P[k]) }), all = C.map(t => ({ ...t, buffer: tape(t) }));
  const log = [], played = { ...before }, mind = { liked: [], disliked: [], pref: PERSONA[persona].favor, goal: null }, now = () => T + clock.t * 1000; let landing = [], lead, want = {}, closing = false, answer = null;
  const eng = await createDecks(ctx, { persona, rnd, book: BOOK, load: async t => tape(t), onTrack: () => landing.push(land()) }); eng.calm = working; eng.montageOK = style === 'mix';
  const mark = t => { lead = t; log.push({ t, at: now(), min: clock.t / 60, e: levelOf(t, BOOK) }); played[t.id] = now(); };
  const cue = async () => { const w = eng.where(clock.t); mind.cur = lead.point;
    const t = nextRecord({ crate: all, style, lead, next: eng.next, bpm: eng.beat(clock.t).bpm, played, now: now(), minute: clock.t / 60, persona, working, picks: log.length - 1, left: w?.mixIn ?? 0, bar: w?.bar ?? 0, came: w?.came ?? 0, near: w?.near, log, book: BOOK, want, taste, mind, closing, push: answer ? (push.key === 'HARDER' ? 1 : -1) * Math.max(0, 1 - (clock.t / 60 - push.min) / 20) : 0 }, rnd);
    if (t !== eng.next) await eng.cue(t); return t; };
  const land = async () => { taste.mixed(lead); want = landed(want); mark(eng.lead); await cue(); };
  const first = warmStart(all, style, taste, before, rnd, BOOK, T, null, persona); await eng.start(first); mark(first); await cue();
  for (let t = 0; t <= minutes * 60; t += 0.5) {
    clock.t = t; if (!eng.mixing && !answer && push && t >= push.min * 60) { answer = { from: lead }; want = wish(want, push.key, taste.onKey(push.key, { t: lead, now: now() }), null); answer.to = await cue(); eng.request(asksFor(push.key, false)); }
    if (!eng.mixing && t >= closeAt * 60) { closing = true; answer = { from: lead, to: await cue(), bpm: eng.beat(t).bpm }; break; }
    eng.run(t + 1.2); while (landing.length) { const l = landing; landing = []; await Promise.all(l); }
  }
  eng.stop(); return { log, answer, on: m => log.findLast(x => x.min <= m) };
}
const mid = (x, lo, hi) => Math.min(hi, Math.max(lo, x)), mean = l => l.reduce((a, b) => a + b, 0) / l.length, seeds = n => Array.from({ length: n }, (_, i) => i + 1), HOUR = Array.from({ length: 60 }, (_, m) => m + 0.5);

test('the arcs: a calm start, a first peak at minute 15 to 25, a breath, then a higher one; after the first hour it goes on without starting over', () => {
  for (const [id, P] of Object.entries(PERSONA)) {
    const e = m => 2 * arcAt(P, m) - 1, tops = P.arc.filter(([, v], i, a) => i && i < a.length - 1 && v >= a[i - 1][1] && v > a[i + 1][1]), end = P.arc.at(-1)[0];
    assert.ok(e(0) >= 1 && e(0) <= 3, id); assert.ok(tops[0][0] >= 15 && tops[0][0] <= 25 && tops[0][1] >= 4, `${id}: ${tops[0]}`); assert.ok(tops.slice(1).every(t => t[1] > tops[0][1]) && tops.length > 1, id);
    assert.ok(end >= 30 && end <= 60, id); for (let m = 1; m < 240; m++) assert.ok(Math.abs(e(m) - e(m - 1)) <= 1 && (m < P.arc[1][0] || e(m) >= e(P.arc[1][0]) - 1.1), `${id} at ${m}`);
  }
});
for (const style of LANES) test(`a journey in ${style}: opens calm, a first peak by minute 25 and real records there, few repeats, a calm closing record, and HARDER and CALMER are answered`, async () => {
  const sets = []; for (const seed of seeds(8)) sets.push(await journey({ style, seed }));
  const aim = m => 2 * arcAt(PERSONA.general, m) - 1, miss = mean(sets.flatMap(r => HOUR.map(m => Math.abs(r.on(m).e - aim(m))))), top = sets.map(r => r.log.find(x => x.e >= 7)?.min ?? 99).sort((a, b) => a - b)[4], real = mean(sets.flatMap(r => HOUR.filter(m => aim(m) >= 7.5).map(m => +!!r.on(m).t.own))), again = mean(sets.map(r => 1 - new Set(r.log.map(x => x.t.id)).size / r.log.length));
  const ends = []; for (const seed of seeds(12)) ends.push((await journey({ style, seed, minutes: 99, closeAt: 6 + 7 * seed })).answer); const close = ends.map(a => levelOf(a.to, BOOK));
  const moved = {}; for (const key of ['HARDER', 'CALMER']) { const l = []; for (const seed of seeds(12)) { const min = (key === 'HARDER' ? 2 : 8) + 3 * seed, { answer: a } = await journey({ style, seed, minutes: min + 3, push: { key, min } }); if (a) l.push([levelOf(a.from, BOOK), levelOf(a.to, BOOK)]); } moved[key] = l.filter(([a]) => (key === 'HARDER' ? a <= 7 : a >= 3.5)).map(([a, b]) => (key === 'HARDER' ? b - a : a - b)); }
  console.log(`# ${style.padEnd(7)} ${(miss).toFixed(1)} levels from the arc, first peak at minute ${top.toFixed(0)}, ${(100 * real).toFixed(0)}% real at the peaks, ${(100 * again).toFixed(0)}% repeats in the hour, closes at ${Math.min(...close).toFixed(1)}-${Math.max(...close).toFixed(1)}, HARDER +${mean(moved.HARDER).toFixed(1)}, CALMER -${mean(moved.CALMER).toFixed(1)}`);
  for (const r of sets) assert.ok(r.log[0].e <= 5, `opens on ${r.log[0].t.id} at ${r.log[0].e}`);
  assert.ok(miss <= 3, `${miss} levels from the arc`); assert.ok(top <= 26, `first peak at ${top}`); assert.ok(real >= 0.5, `${real} real at the peaks`); assert.ok(again <= 0.25, `${again} repeats`);
  assert.ok(close.every(e => e >= 1.5 && e <= 6.5), `closing at ${close}`);
  for (const [k, l] of Object.entries(moved)) assert.ok(l.length > 2 && l.filter(d => d >= 1).length >= 0.9 * l.length, `${k}: ${l.map(d => d.toFixed(1))}`);
});
test('two hours: at most a quarter is heard twice; and tomorrow opens with other records', async () => {
  for (const style of LANES) {
    let again = 0, same = 0; for (const seed of seeds(20)) {   // (5 sets are too few: the share of repeats moved by 4 points between two versions that are the same over 20)
      const { log } = await journey({ style, seed, minutes: 120 }), ids = log.map(x => x.t.id), before = Object.fromEntries(log.filter(x => x.min < 60).map(x => [x.t.id, x.at - 864e5])), next = await journey({ style, seed: seed + 50, minutes: 25, before });
      again += 1 - new Set(ids).size / ids.length; same += next.log.slice(0, 4).filter(x => before[x.t.id]).length / 4;
    }
    assert.ok(again / 20 <= 0.25, `${style}: ${again / 20} heard twice`); assert.ok(same / 20 <= 0.7, `${style}: ${same / 20} of the first records as yesterday`);
  }
});
test('working: nothing over level 7.5 while something softer fits, in every style', async () => {
  for (const style of LANES) { let loud = 0, n = 0; for (const seed of seeds(6)) { const { log } = await journey({ style, seed, minutes: 90, working: true }); n += log.length; loud += log.filter(x => x.e > 7.5).length; } assert.ok(loud <= 0.05 * n, `${style}: ${loud} of ${n}`); }
});
test('what is loved goes where it is remembered: the opener and the peak; and the last record, if it is calm', () => {
  const soft = C.filter(t => t.own && roleOf(t, 'techno') && levelOf(t, BOOK) <= 5).at(-1), taste = createTaste(null); taste.peak({ id: soft.id, bar: 9, cue: 'UP' });   // an ↑ on it, and nothing about its style
  assert.ok(seeds(20).filter(s => warmStart(C, 'techno', taste, {}, lcg(s), BOOK).id === soft.id).length >= 18);
  const L = r2('L'), x = r2('x'), y = r2('y'), book = (l, a, b) => ({ track: id => ({ e: { L: l, x: a, y: b }[id], top: 0.5 }), options: () => [], fit: () => null }), t = createTaste(null), love = { ...t, cues: {}, loved: id => id === 'y' };
  const peak = { minute: 45, book: book(7, 9, 8.2) }, end = { closing: true, book: book(6, 4, 2.5) }; for (const o of [peak, end]) { assert.equal(next(L, [x, y], o), 'x'); assert.equal(next(L, [x, y], { ...o, taste: love }), 'y'); }
  assert.equal(next(L, [x, y], { closing: true, book: book(6, 4, 8), taste: love }), 'x', 'loved but loud: not to end with');
});
test('house and melodic share their real records as edge, but afro house stays out of melodic', () => {
  const r = (genre, lane, own = true) => rec(genre, genre, 125, { own, lanes: { [lane]: 'core' } });
  assert.equal(roleOf(r('Deep house', 'house'), 'melodic'), 'edge'); assert.equal(roleOf(r('Melodic techno', 'melodic'), 'house'), 'edge'); assert.equal(roleOf(r('Afro house', 'house'), 'melodic'), undefined);
  assert.equal(roleOf(r('Deep house', 'house', false), 'melodic'), undefined); assert.equal(roleOf(r('Techno', 'techno'), 'house'), undefined);
});
test('two records in tune go before two out of tune, more so for a DJ who cares; an unknown pair is neither', () => {
  const L = r2('L'), x = r2('x'), y = r2('y'), book = { track: () => null, options: () => [], fit: () => null, misfit: (a, b) => ({ x: 0.8, y: 0.1, L: 0.5 }[b] ?? null) };
  assert.equal(next(L, [x, y], { book }), 'y'); assert.equal(next(L, [x, y], { book: { ...book, misfit: () => null } }), 'x');
});

// ---- found by the reviewers of the rebuild ----
test('a damaged or half-old taste never stops the page: the wrong part is blank, the rest stays; load() takes over another tab\'s, and the running set keeps its counts', () => {
  const lead = { id: 'a', genre: 'Techno', sub: 'raw', bpm: 132 }, good = createTaste(null); good.rate(lead, 1); good.onKey('UP', { t: lead, bar_in: 3 }); const ok = JSON.parse(JSON.stringify(good.toJSON()));
  for (const bad of [{ beta: { ...ok.beta, genre: null } }, { beta: { ...ok.beta, genre: { Techno: null } } }, { beta: 'x' }, { peaks: {} }, { peaks: [null] }, { left: 5 }, { health: 'x' }, { face: [] }, { songs: null }]) {
    const t = createTaste({ ...ok, ...bad }); t.newSet(); t.score(lead); t.card(); t.loved('a'); t.onKey('SKIP', { t: lead }); t.close({ id: 'a', t: lead, bars_since_mix: 1 }); t.tick(1); assert.ok(Number.isFinite(t.health(true).min) && Array.isArray(t.toJSON().peaks), JSON.stringify(bad)); if (!('songs' in bad)) assert.equal(t.song('a'), 1);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(createTaste(ok).toJSON())), ok, 'a sound one is kept as it is');
  const other = createTaste(null); other.onKey('SKIP', { t: { ...lead, id: 'b' } }); other.load(ok); assert.equal(other.song('a'), 1); assert.ok(other.refused('b')); other.load(null); assert.equal(other.song('a'), 0);
});
test('the card claims little after little: 3 skips and 2 ups are a guess', () => {
  const t = createTaste(null), r = i => ({ id: 'r' + i, genre: 'Dub techno', sub: 'hypnotic', bpm: 128 }); for (let i = 0; i < 3; i++) t.onKey('SKIP', { t: r(i), since_mix: 4 }); for (let i = 3; i < 5; i++) t.onKey('UP', { t: r(i) });
  const c = t.card(); assert.ok(c.styles.length && c.styles.every(s => s.sure === 'a guess'), JSON.stringify(c.styles)); for (let i = 5; i < 25; i++) t.onKey('UP', { t: r(i) }); assert.equal(t.card().styles[0].sure, 'sure');
});
test('an UP or NEXT lifts the hold of a no; HARDER with nothing harder left stays within 1.5 levels', () => {
  for (const key of ['UP', 'NEXT']) { const t = createTaste(null), hot = { id: 'h', genre: 'Techno', sub: 'raw', bpm: 132, energy: 4 }; t.onKey('DOWN', { t: hot, now: 1000, rose: 3 }); assert.ok(t.cues.hold); t.onKey(key, { t: hot, now: 2000 }); assert.equal(t.cues.hold, null); }
  const r = (id, own) => ({ id, own, genre: 'Techno', lanes: { techno: 'core' }, sub: 'raw', energy: 4, bpm: 132 }), e = { L: 9.3, soft: 5, close: 8 }, book = { track: id => ({ e: e[id], bars: 160 }), fit: () => null, options: () => [] }, L = r('L', true);
  const next = push => plan({ style: 'techno', lead: L, bpm: 132, left: 90, now: 1e12, minute: 5, persona: 'general', played: {}, log: [{ t: L, at: 1e12 - 3e5 }], taste: createTaste(null), mind: {}, book, push }, [L, r('soft', true), r('close', false)], () => 0).id;
  assert.equal(next(1), 'close'); assert.equal(next(0), 'soft', 'without the key the arc decides');
});
test('Dizzy goes for a hard record near the peak of his arc, but not right after a no to a rise', () => {
  const lead = r2('lead', 132), hard = r2('hard', 132, { energy: 4 }), soft = r2('soft', 132, { energy: 2 }), book = { track: id => ({ e: { lead: 4, hard: 7, soft: 4 }[id] }), options: () => [], fit: () => null }, t = createTaste(null);
  const next = () => nextRecord({ crate: [lead, hard, soft], style: 'mix', lead, bpm: 132, left: 10, now: T9, minute: 34, persona: 'dizzy', picks: 0, played: {}, log: [{ t: lead, at: T9 }], taste: t, mind: { cur: lead.point }, book }, () => 0).id;
  assert.equal(next(), 'hard'); t.onKey('DOWN', { t: r2('was'), now: T9 - MIN, rose: 3 }); assert.equal(next(), 'soft');
});
test('the second hour does not sag: in 2 hours the DJ rarely plays 3 or more levels under his arc, and repeats at most every fourth record', async () => {
  for (const [persona, style] of [['nova', 'techno'], ['general', 'house'], ['general', 'melodic'], ['elio', 'trance']]) {
    let low = 0, n = 0, again = 0, picks = 0; for (const seed of [1, 2, 3]) { const { picks: l } = await crowd({ persona, style, seed, minutes: 120 }); picks += l.length; again += l.length - new Set(l.map(p => p.id)).size;
      for (let m = 60; m < 120; m++, n++) low += 2 * arcAt(PERSONA[persona], m) - 1 - levelOf(by(l.findLast(p => (p.min ?? p.at / 60) <= m).id), BOOK) >= 3; }
    assert.ok(low / n < 0.35, `${persona} ${style}: ${(100 * low / n).toFixed(0)}% of the second hour`); assert.ok(again / picks <= 0.28, `${persona} ${style}: ${again} of ${picks} played before`); console.log(`# second hour ${persona} ${style}: ${(100 * low / n).toFixed(0)}% too soft, ${(100 * again / picks).toFixed(0)}% repeats`);
  }
});
