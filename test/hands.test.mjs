// The hand planner (public/dj-hands.js): today's engine timelines can't be played by two hands; the choreography of
// research/booth-motion.md §3 and the DJ-PLAN §3 startCut kinds can, at 125 and 145 BPM. Then the engine itself (dj-engine.js): in
// simulated sets every move it makes has a hand and takes a hand's time, and a SKIP lands 1.8 s to 1.8 s + a bar after the key.
import test from 'node:test'; import assert from 'node:assert/strict';
import { staysOn, GEAR, FITTS, reach, spot, planHands, minDur, ends } from '../public/dj-hands.js';
import { createDecks, PERSONA } from '../public/dj-engine.js';
import { loadCrate, simulate, defaultPick, fakeContext, lcg } from './set-sim.mjs';

const T = 100, BPMS = [125, 145], CUT_LEAD = 1.8;                    // T: the mix downbeat M, or the cut downbeat Q
const clock = bpm => ({ bar: 240 / bpm, beat: 60 / bpm, at: k => T + k * 240 / bpm });
let id = 0; const mv = (deck, what, at, dur, phase, more) => ({ id: ++id, deck, what, at, dur, phase, ...more });

// Today's bundles, copied from dj-engine.js startBlend / startCut (18 Dec, 17:02). a = deck 0, b = deck 1.
function todayBlend(bpm, L, swap) {
  const { at } = clock(bpm), s0 = at(L / 2 - swap / 2) - (swap ? 0 : .02), sd = swap ? at(L / 2 + swap / 2) - s0 : .04, e = at(L / 2 + L / 8) - at(L / 2), x = at(3 * L / 4);
  return [mv(1, 'play', T - .2, .3, 'mix'), mv(1, 'fader', T, at(L / 4) - T, 'mix', { from: 0, to: 1 }),
    mv(0, 'eq0', s0, sd, 'mix', { from: 0, to: -26 }), mv(1, 'eq0', s0, sd, 'mix', { from: -26, to: 0 }),
    mv(1, 'eq1', at(L / 2), e, 'mix', { from: -8, to: 0 }), mv(0, 'eq1', at(L / 2), e, 'mix', { from: 0, to: -8 }),
    mv(0, 'filter', x, at(L) - x, 'mix', { from: 0, to: .3 }), mv(0, 'fader', x, at(L) - x, 'mix', { from: 1, to: 0 })];
}
function todayCut(bpm) {                                             // cue() left b's low at -26 and its mid at -8
  const { beat } = clock(bpm);
  return [mv(0, 'echo', T - beat, .02, 'mix'), mv(0, 'fader', T, .03, 'mix', { from: 1, to: 0 }), mv(0, 'echo', T + .05, .02, 'mix'),
    mv(1, 'eq0', T - .3, .05, 'mix', { from: -26, to: 0 }), mv(1, 'eq1', T - .3, .05, 'mix', { from: -8, to: 0 }),
    mv(1, 'fader', T, .03, 'mix', { from: 0, to: 1 }), mv(1, 'play', T - .2, .3, 'mix')];
}

// The proposed bundles (booth-motion §3), deck 0 playing, deck 1 coming in.
function stageA(bpm, A) {                                            // browse, load, check the cue, SYNC, trim
  const { beat } = clock(bpm);
  return [mv(1, 'browse', A, 2, 'prep'), mv(1, 'load', A + 2.2, .3, 'prep'), mv(1, 'cue', A + 3.4, 2 * beat, 'prep', { hold: .1 }),
    mv(1, 'sync', A + 4.9, .1, 'prep'), mv(1, 'trim', A + 6.2, .5, 'prep', { from: 0, to: 2.5 })];
}
function stageB(bpm) {                                               // cup to the ear, PFL, back-cue, pre-cut low and mid
  const { beat, at } = clock(bpm);
  return [mv(1, 'phones', at(-8), .4, 'prep', { hold: 1 }), mv(1, 'pfl', at(-8) + 1.2, .1, 'prep'), mv(1, 'cue', at(-4), beat, 'prep'),
    mv(1, 'eq0', at(-3), .45, 'prep', { from: 0, to: -26 }), mv(1, 'eq1', at(-3) + 2 * beat, .3, 'prep', { from: 0, to: -8 })];
}
function blend(bpm, L, swap) {                                       // startBlend with the §3.2 fixes, PFL off, cup down, tidy
  const { bar, beat, at } = clock(bpm), hard = !swap, sd = hard ? .17 : swap * bar, s0 = hard ? at(L / 2) - .18 : at(L / 2 - swap / 2);
  // the mids start one bar after the bass swap; at least 1 bar long (§3.2's end, L/2 + L/8, leaves 0 bars at L 16 with a 2-bar swap)
  const m0 = at(L / 2 + swap / 2 + 1), m1 = Math.max(at(L / 2 + L / 8), m0 + bar), x0 = at(3 * L / 4), x1 = at(L);
  return [mv(1, 'play', T - .05, .1, 'mix'), mv(1, 'fader', T, at(L / 4) - T, 'mix', { from: 0, to: 1 }),
    mv(0, 'eq0', s0, sd, 'mix', { from: 0, to: -26, urgent: hard }), mv(1, 'eq0', s0, sd, 'mix', { from: -26, to: 0, urgent: hard }),
    mv(1, 'eq1', m0, m1 - m0, 'mix', { from: -8, to: 0 }), mv(0, 'eq1', m0, m1 - m0, 'mix', { from: 0, to: -8 }),
    mv(1, 'pfl', at(L / 4) + beat, .1, 'tidy'), mv(1, 'phones', at(L / 4) + 2 * beat, .4, 'tidy'),
    mv(0, 'filter', x0, x1 - x0, 'mix', { from: 0, to: .3 }), mv(0, 'fader', x0, x1 - x0, 'mix', { from: 1, to: 0 }),
    mv(0, 'play', x1 + .3, .1, 'tidy'), mv(0, 'eq0', x1 + 1.2, .45, 'tidy', { from: -26, to: 0 }),
    mv(0, 'eq1', x1 + 2.2, .3, 'tidy', { from: -8, to: 0 }), mv(0, 'filter', x1 + 3.1, .4, 'tidy', { from: .3, to: 0 })];
}
const nudges = bpm => [-24, -20, -16, -12].map(k => mv(0, 'tempo', clock(bpm).at(k), clock(bpm).beat, 'ride'));
// Short notice: B4 only, low and mid of b on one hand each, half a beat apart, so even the eyes start inside 2.6 s
const shortB = bpm => [mv(1, 'eq0', T - 1.25, .45, 'prep', { from: 0, to: -26 }), mv(1, 'eq1', T - 1.25 + clock(bpm).beat / 2, .3, 'prep', { from: 0, to: -8 })];
function cut(bpm, kind, a, preCut = false) {                         // §3 startCut; b loaded, synced, paused at its cue
  const { bar, beat } = clock(bpm), b = 1 - a, m = [
    mv(b, 'fader', T - 1, .25, 'mix', { from: 0, to: 1 }),          // up while paused: silent, and done before Q - 1 beat
    mv(b, 'play', T - .05, .1, 'mix'),                               // quantized: b's audio starts on Q
    mv(a, 'fader', T, .05, 'mix', { from: 1, to: 0, urgent: true }),
    mv(a, 'play', T + 2 * bar, .1, 'tidy')];                         // stop the old deck
  if (kind === 'echo') m.push(mv(a, 'echo', T - 2 * beat, .1, 'mix'), mv(a, 'echo', T + 2 * beat, .1, 'tidy'));   // tail ≤ 2 beats
  if (preCut) m.push(mv(b, 'eq0', T - 2, .17, 'mix', { from: -26, to: 0, urgent: true }), mv(b, 'eq1', T - 2 + beat / 2, .13, 'mix', { from: -8, to: 0 }));   // SKIP during Stage B: flatten b first
  return m;
}

// A bundle passes when every move has a hand, none is faster than a hand, mix moves keep their time, prep/tidy/ride slide
// ≤ 16 beats, the eyes lead every hand, and each hand finishes one job before it sets off for the next.
function plays(name, moves, { beat, now, done = [] }) {
  const r = planHands([...done, ...moves], { beat, now }), byId = new Map(moves.map(m => [m.id, m]));
  for (const m of r) {
    const m0 = byId.get(m.id); if (!m0) continue; const tag = `${name}: ${m.what}${m.deck + 1}@${m0.at.toFixed(2)}`;
    assert.ok(m.hand === 0 || m.hand === 1, `${tag} has no free hand`);
    assert.ok(m.dur + 1e-9 >= minDur(m.what, m.from, m.to, m.urgent), `${tag} is faster than a hand`);
    if (m.phase === 'mix') assert.equal(m.at, m0.at, `${tag} slid`); else assert.ok(m.at - m0.at <= 16 * beat + 1e-9, `${tag} slid too far`);
    assert.ok(m.look < m.leave && m.leave <= m.at, `${tag}: eyes, then hand, then contact`);
    if (!/fader|xf|tempo|jog|phones/.test(m.what)) assert.ok(m.look <= m.at - .7, `${tag}: eyes on a knob or button ≥ 0.7 s ahead (M4)`);
  }
  for (const h of [0, 1]) { const L = r.filter(m => m.hand === h).sort((p, q) => p.at - q.at); for (let i = 1; i < L.length; i++) assert.ok(L[i].leave >= ends(L[i - 1]) - 1e-9, `${name}: hand ${h} leaves ${L[i].what} before ${L[i - 1].what} is done`); }
  return r.filter(m => byId.has(m.id));
}

test("today's startCut and startBlend can't be played by two hands", () => {
  for (const bpm of BPMS) {
    const beat = 60 / bpm, noHand = ms => planHands(ms, { beat }).filter(m => m.hand < 0).length, tooFast = ms => ms.filter(m => m.dur + 1e-9 < minDur(m.what, m.from, m.to, true)).length;
    assert.ok(noHand(todayCut(bpm)) >= 3 && tooFast(todayCut(bpm)) >= 3, `cut at ${bpm}`);
    for (const [L, swap] of [[16, 0], [32, 0], [32, 2]]) assert.ok(noHand(todayBlend(bpm, L, swap)) > 0, `blend ${L}/${swap} at ${bpm}`);
    for (const L of [16, 32]) assert.ok(tooFast(todayBlend(bpm, L, 0)) > 0, `hard swap ${L} at ${bpm}: 135° in 40 ms`);
  }
});

test('Stage A loads and sets the next record in under 5 bars', () => {
  for (const bpm of BPMS) {
    const { bar, beat } = clock(bpm), r = plays(`stage A ${bpm}`, stageA(bpm, T), { beat, now: T });
    assert.ok(Math.max(...r.map(ends)) - T < 5 * bar, `${bpm}: ${(Math.max(...r.map(ends)) - T).toFixed(2)} s`);
  }
});

test('Stage B and the 16- and 32-bar blends, hard and 2-bar swaps, committed one phrase ahead', () => {
  for (const bpm of BPMS) for (const L of [16, 32]) for (const swap of [0, 2]) {
    const { beat, at } = clock(bpm), done = planHands(nudges(bpm), { beat });   // the tempo nudges were committed bars earlier
    const r = plays(`blend ${L}/${swap} at ${bpm}`, [...stageB(bpm), ...blend(bpm, L, swap)], { beat, done, now: at(-8) - 1.2 });   // doBar(P) runs 1.2 s ahead
    for (const m of r.filter(m => m.phase === 'prep')) assert.ok(ends(m) <= T - beat, `${m.what} of Stage B is done before M - 1 beat`);
    const swaps = r.filter(m => m.what === 'eq0' && m.phase === 'mix');
    assert.notEqual(swaps[0].hand, swaps[1].hand, 'the bass swap is one hand per deck');
    if (!swap) assert.ok(Math.abs(swaps[0].at + swaps[0].dur - at(L / 2)) < .02, 'the hard swap ends on the downbeat');
  }
});

test('short notice: the pre-cut and the blend fit when the request comes 2.6 s before the phrase line', () => {
  for (const bpm of BPMS) for (const [L, swap] of [[16, 0], [32, 2]]) {
    const { beat } = clock(bpm), r = plays(`short ${L}/${swap} at ${bpm}`, [...shortB(bpm).map(m => ({ ...m, by: T - beat })), ...blend(bpm, L, swap)], { beat, now: T - 2.6 });
    assert.ok(r.filter(m => m.phase === 'prep').every(m => ends(m) <= T - beat), 'the pre-cut is done before M - 1 beat');
  }
});

test('startCut one, echo and pivot, either direction, fit inside the 1.8 s CUT_LEAD after a SKIP', () => {
  for (const bpm of BPMS) for (const kind of ['one', 'echo', 'pivot']) for (const a of [0, 1]) {
    const { beat } = clock(bpm), r = plays(`cut ${kind} ${a + 1}→${2 - a} at ${bpm}`, cut(bpm, kind, a), { beat, now: T - CUT_LEAD });
    const up = r.find(m => m.what === 'fader' && m.deck !== a), cutA = r.find(m => m.what === 'fader' && m.deck === a);
    assert.ok(ends({ ...up, hold: 0 }) <= T - beat, "b's fader is up before Q - 1 beat");
    assert.equal(cutA.at, T); assert.ok(cutA.dur <= .05 + 1e-9, 'fader a closes over 0.05 s from Q');
    assert.ok(r.find(m => m.what === 'play' && m.deck !== a).at === T - .05, 'PLAY is pressed at Q - 0.05 s');
  }
});

test('a SKIP during Stage B has to flatten b first, so the cut moves to the next bar', () => {
  for (const bpm of BPMS) for (const a of [0, 1]) {
    const { bar, beat } = clock(bpm), now = T - CUT_LEAD;
    assert.ok(planHands(cut(bpm, 'one', a, true), { beat, now }).some(m => m.hand < 0), `${bpm}: no room at Q`);
    plays(`pre-cut cut at Q + 1 bar, ${bpm}`, cut(bpm, 'one', a, true), { beat, now: now - bar });   // the same bundle one bar later
  }
});

test('planner rules: committed hands are kept, slid moves never collide, a CDJ is only ever its near hand\'s, and a slow move leaves the head time', () => {
  const beat = .48, [a, b] = planHands([mv(0, 'eq0', 10, .3, 'mix', { hand: 1 }), mv(0, 'eq1', 10, .3, 'mix', { hand: 1 })], { beat });
  assert.equal(a.hand, 1); assert.equal(b.hand, -1, 'a committed hand is not reassigned');
  const r = planHands([mv(0, 'fader', 10, 2, 'mix'), mv(0, 'filter', 10, 2, 'mix'), mv(0, 'play', 12.1, .1, 'tidy')], { beat });
  assert.ok(r[2].hand >= 0 && r[2].at > 12.1 && r[2].at - 12.1 < 16 * beat, 'the stop slides until a hand is free');
  assert.ok((r[2].at - 12.1) / beat % 1 < 1e-9 || (r[2].at - 12.1) / beat % 1 > 1 - 1e-9, 'by whole beats');
  assert.equal(planHands([mv(1, 'play', 10, .1, 'mix', { hand: null })], { beat })[0].hand, 1, 'deck 2 PLAY is the right hand');
  assert.equal(planHands([mv(1, 'fader', 9, 1.2, 'mix', { hand: 1 }), mv(1, 'sync', 10, .1, 'mix')], { beat })[1].hand, -1, 'the left hand never crosses to deck 2 (no arm is that long), not even when the right is busy');
  const [p0, t0] = planHands([mv(0, 'play', 10, .1, 'tidy'), mv(1, 'trim', 10.2, .4, 'prep')], { beat }); assert.ok(t0.at - p0.at >= .5, 'two far-apart controls that need the eyes: the second waits for the head');
  const [q0, q1] = planHands([mv(0, 'eq0', 10, .4, 'prep'), mv(0, 'eq1', 10.1, .4, 'prep')], { beat }); assert.ok(q0.hand === q1.hand || q1.at >= ends(q0), 'neighbouring knobs: one hand after the other, not two palms in one place');
  // the browse slides behind the busy left hand to 12, then a PFL press fits in front of it: the hand sets off from the PFL
  const s = planHands([mv(0, 'fader', 9, 1.5, 'mix'), mv(0, 'filter', 9, 4, 'mix'), mv(0, 'browse', 10, 1, 'prep'), mv(0, 'pfl', 10.95, .08, 'mix', { hold: 0 })], { beat: 1 });
  const [br, pf] = ['browse', 'pfl'].map(w => s.find(m => m.what === w));
  assert.deepEqual([br.hand, br.at, pf.hand], [0, 12, 0]); assert.ok(Math.abs(br.leave - (12 - .15 - reach(spot(0, 'pfl'), spot(0, 'browse')))) < 1e-9, "a slid move's leave comes from the job really before it");
  const before = { ...mv(0, 'eq0', 5, .5, 'prep') }; planHands([before], { beat, now: 6 }); assert.equal(before.at, 5, "the caller's moves are not changed");
  assert.throws(() => spot(0, 'loop'), /no control/);
  // `by`: a move that can't be done in time gets no hand. `after`: one step of a routine waits for the last. Committed moves stay put.
  const busy = [mv(0, 'fader', 9, 4, 'mix'), mv(0, 'filter', 9, 4, 'mix')];
  assert.equal(planHands([...busy, mv(0, 'eq0', 10, .4, 'prep', { by: 13 })], { beat })[2].hand, -1); assert.ok(planHands([...busy, mv(0, 'eq0', 10, .4, 'prep')], { beat })[2].at > 13);
  const [x, y] = planHands([...busy, mv(0, 'browse', 10, 1, 'prep', { after: true }), mv(1, 'load', 11, .3, 'prep', { after: true })], { beat }).slice(2); assert.ok(y.at >= x.at + x.dur, 'LOAD waits for the browse');
  const [c] = planHands([mv(1, 'play', 10, .1, 'mix')], { beat }), [c2, d] = planHands([c, mv(1, 'cue', 10.05, .1, 'prep')], { beat, now: 8 }); assert.deepEqual([c2.at, c2.leave, c2.hand], [10, c.leave, c.hand], 'a committed move keeps its place'); assert.ok(d.hand !== c.hand || d.at > ends(c));
});

test('reach, minDur and the DJ-facing gear match booth-motion §1.2 and §2', () => {
  const near = (x, y, tol, what) => assert.ok(Math.abs(x - y) <= tol, `${what}: ${x.toFixed(3)} vs ${y}`);
  near(reach([24, -4, 6], spot(1, 'fader'), true), .46, .01, 'rest to fader, urgent'); near(reach([24, -4, 6], spot(1, 'fader')), .80, .01, 'relaxed');
  near(reach(spot(1, 'echo'), spot(1, 'play'), true), .39, .01, 'ECHO ON to PLAY b');
  near(minDur('eq0', 0, -26, true), .17, .005, 'bass kill, urgent'); near(minDur('eq0', 0, -26), .42, .005, 'bass kill, relaxed');
  near(minDur('filter', -1, 1), 1.875 * 270 / 600 + .2, 1e-9, 'a 270° sweep needs a regrip'); assert.equal(minDur('fader', 1, 0, true), .05); assert.equal(minDur('play'), .08);
  // shoulders 18.6 cm either side, 19 cm behind the gear's near edge, 30 cm above the panels: the gear faces the DJ (D1)
  const sh = (deck, what) => { const p = spot(deck, what); return Math.hypot(p[0] - (deck ? 18.6 : -18.6), p[1] + 19, 30); };
  near(sh(1, 'fader'), 40, 2.5, 'near fader'); near(sh(0, 'fader'), 40, 2.5, 'near fader, left'); near(Math.hypot(18.6, GEAR.xf[1] + 19, 30), 39, 2.5, 'crossfader');
  near(sh(1, 'play'), 43, 2.5, 'deck 2 PLAY'); assert.ok(sh(1, 'trim') > 66, 'trim on the far edge');
  // no reach asks for more than 2.5 m/s at the peak of a minimum-jerk path
  const all = [0, 1].flatMap(d => Object.keys(GEAR).filter(w => GEAR[w].length > 2).map(w => spot(d, w)));
  for (const p of all) for (const q of all) { const D = Math.hypot(p[0] - q[0], p[1] - q[1], p[3] - q[3]); if (D >= .5) assert.ok(1.875 * D / reach(p, q, true) <= 250 + 1e-9); }
  const was = FITTS.urgent; FITTS.urgent = [.1, .12]; assert.ok(reach([24, -4, 6], spot(1, 'fader'), true) > .5, 'FITTS is a live calibration knob'); FITTS.urgent = was;
});

// ---- the engine ----
console.warn = () => {};                                             // no audio worklets in Node
const C = loadCrate(), by = i => C.find(t => t.id === i), HOME = { otto: 'techno', nova: 'techno', ruby: 'techno', elio: 'trance', kai: 'psy', bodo: 'psy', lulu: 'house', sol: 'house', dizzy: 'mix' };
C.forEach((t, i) => t.trim = .6 + .13 * (i % 6));                    // loadCrate() leaves every trim at 1; real ones differ, and the DJ turns the knob
// every move has a hand and a hand's time, and no hand is in two places
function human(tag, moves) {
  for (const m of moves) { assert.ok(m.hand === 0 || m.hand === 1, `${tag}: ${m.what}${m.deck + 1}@${m.at.toFixed(2)} has no hand`); assert.ok(m.dur + 1e-9 >= minDur(m.what, m.from, m.to, m.urgent), `${tag}: ${m.what}${m.deck + 1}@${m.at.toFixed(2)} is faster than a hand`); assert.ok(m.look < m.leave && m.leave <= m.at); const x = spot(m.deck, m.what)[0]; assert.ok(Math.abs(x) <= 30 || x > 0 === (m.hand === 1), `${tag}: ${m.what}${m.deck + 1}@${m.at.toFixed(2)} crosses to the far CDJ`); }
  for (const h of [0, 1]) { const L = moves.filter(m => m.hand === h).sort((p, q) => p.at - q.at); for (let i = 1; i < L.length; i++) assert.ok(L[i].leave >= ends(L[i - 1]) - 1e-6, `${tag}: hand ${h} leaves for ${L[i].what}@${L[i].at.toFixed(2)} before ${L[i - 1].what}@${L[i - 1].at.toFixed(2)} is done`); }
}
async function set(a, b, opts) {                                     // two records on a fake clock; run(t) schedules up to t + 1.2 s, as the page does
  const { ctx, clock, P } = fakeContext(), buf = t => ({ ...t, buffer: P }), moves = [], eng = await createDecks(ctx, { rnd: lcg(9), onMove: m => moves.push(m), ...opts });
  await eng.start(buf(by(a))); await eng.cue(buf(by(b))); return { eng, buf, moves, run(to, each = () => {}) { for (; clock.t < to; clock.t += .25) { eng.run(clock.t + 1.2); each(clock.t); } } };
}

test('an hour by every persona: no move without a hand, none faster than a hand, decorations only away from keys', async () => {
  for (const [persona, style] of Object.entries(HOME)) {
    const keys = [7, 19, 33, 48].map((min, i) => ({ min, key: ['RIGHT', 'SKIP', 'DOWN', 'UP'][i] })), r = await simulate({ persona, style, minutes: 60, seed: 4, keys }), n = {};
    human(persona, r.moves); assert.ok(r.mixes.length >= 12, `${persona}: ${r.mixes.length} mixes`);
    for (const m of r.moves.filter(m => m.phase === 'fx' && !(m.to === 0 && /fader|play/.test(m.what)))) {   // (a teaser that is already heard when the key comes still has to go out)
      n[m.what] = (n[m.what] || 0) + 1; assert.ok(!keys.some(k => k.key !== 'UP' && m.at > k.min * 60 + 3 && m.at < k.min * 60 + 48), `${persona}: ${m.what} right after a key`); }
    console.log(`# ${persona.padEnd(11)} ${r.mixes.length} mixes, ${r.moves.length} moves, 0 without a hand, 0 too fast; decorative ${JSON.stringify(n)}`);
  }
});

test('working mode has no decorative move, and still every move has a hand', async () => {
  const d = await set('concrete', 'warehouse-lights', { persona: 'bodo' }); d.eng.calm = true; d.run(400); human('calm', d.moves); assert.ok(d.eng.events.length && !d.moves.some(m => m.phase === 'fx'));
});

test('SKIP lands 1.8 s to 1.8 s + 1 bar later when the next record is loaded; one that is not, or a channel already set for a blend or a teaser, takes at most 2.5 bars more', async () => {
  const rows = [];
  for (const [persona, style] of [['otto', 'techno'], ['lulu', 'house'], ['elio', 'trance']]) for (const seed of [1, 2]) {
    const rnd = lcg(seed * 31 + 7), keys = [], at = []; for (let min = 1.2; min < 59; min += 1.1 + 1.6 * rnd()) keys.push({ min, key: 'SKIP' });
    const pick = a => {
      const t = defaultPick(a); if (a.key !== 'SKIP') return t; const now = a.minute * 60, d = a.eng.decks(now), b = d.find(x => !x.master);
      at.push({ now, kind: t !== a.eng.next ? 'not loaded' : b.eq.some(v => Math.abs(v) > .01) || Math.abs(b.filter) > .01 ? 'pre-cut' : 'loaded' }); return t;
    };
    const r = await simulate({ persona, style, minutes: 60, seed, keys, pick }); human(`${persona} with SKIPs`, r.moves);
    for (const s of at) { const i = r.mixes.findIndex(m => m.at > s.now), m = r.mixes[i], p = r.mixes[i - 1]; if (m?.keyed && !(p && s.now < p.at + (p.L || 1) * 240 / p.bpm + 9)) rows.push({ ...s, s: m.at - s.now, bar: 240 / m.bpm }); }   // (the first 9 s after a mix: hands still full of it)
  }
  for (const kind of ['loaded', 'not loaded', 'pre-cut']) {
    const L = rows.filter(r => r.kind === kind).sort((a, b) => a.s - b.s), on = L.filter(r => r.s <= 1.8 + r.bar + 1e-6).length;
    if (!L.length && kind === 'pre-cut') continue;   // rare: about 1 key in 90, and some crates have none
    console.log(`# SKIP, ${kind}: ${L.length}, ${L[0].s.toFixed(2)}-${L.at(-1).s.toFixed(2)} s, median ${L[L.length >> 1].s.toFixed(2)}, within 1.8 s + 1 bar ${on}`);
    assert.ok(L[0].s >= 1.8 - 1e-6); assert.ok(L.every(r => r.s <= 1.8 + (kind === 'pre-cut' ? 3.5 : 3) * r.bar), `${kind}: ${L.at(-1).s} s`); if (kind === 'loaded') assert.ok(on >= 0.95 * L.length, `${on} of ${L.length}`);
  }
});

test('a SKIP while a blend runs: the old record is gone within 1.8 s + 1 bar, 2 at most, and every move still has a hand', async () => {
  const gone = [];
  for (const [persona, style, seed] of [['nova', 'techno', 1], ['elio', 'trance', 2], ['kai', 'psy', 3], ['sol', 'house', 1]]) {
    let eng, next = 0, silent = 0; const at = [], rnd = lcg(seed * 77), tag = `${persona}, SKIPs in blends`;
    const pick = a => {
      if (!eng) { eng = a.eng; const { run } = eng; eng.run = h => {
        run(h); const t = h - 1.2, d = eng.decks(t), m = eng.mixing; silent = d.some(x => x.playing && x.fader > .3) ? 0 : silent + .5; if (t > 3) assert.ok(silent < 1, `${tag}: silence at ${t}`);
        if (m?.type === 'blend' && m.k > 0 && t > next) { next = t + 60 + 200 * rnd(); at.push({ t, from: d.findIndex(x => x.master), bar: 240 / eng.beat(t).bpm }); eng.request('cut'); if (Math.abs(m.k - .5) > .05) assert.equal(eng.wanted, m.k < .5 ? null : 'cut', `${tag}: at ${m.k.toFixed(2)} of the blend the key is about the record ${m.k < .5 ? 'going out' : 'coming in'}`); }
      }; }
      return defaultPick({ ...a, key: eng.wanted === 'cut' ? 'SKIP' : a.key });
    };
    const { moves } = await simulate({ persona, style, minutes: 60, seed, pick }); human(tag, moves);
    for (const p of at) { const m = moves.find(m => m.what === 'fader' && m.deck === p.from && m.to === 0 && m.at > p.t); if (m) gone.push((m.at + m.dur - p.t - 1.8) / p.bar); }
  }
  gone.sort((p, q) => p - q); console.log(`# SKIP in a blend: ${gone.length}, the old record gone after 1.8 s + ${gone[0].toFixed(2)} to ${gone.at(-1).toFixed(2)} bars, median ${gone[gone.length >> 1].toFixed(2)}`);
  assert.ok(gone.length > 30 && gone[gone.length >> 1] <= 1.05 && gone.at(-1) <= 2.05, `1.8 s + ${gone.at(-1)} bars`);
});

test('random keys all night: the floor never goes silent, no record runs past its end, two basses never play together, every key lands', async () => {
  for (const [persona, style, seed] of [['otto', 'mix', 12], ['kai', 'psy', 11], ['elio', 'trance', 11], ['dizzy', 'mix', 11], ['bodo', 'mix', 12]]) {
    const rnd = lcg(seed * 97 + persona.length), keys = [], tag = `${persona} ${style}`; let eng, silent = 0, basses = 0, dull = 0, low = 0;
    for (let min = .3; min < 59; min += .1 + 2 * rnd() ** 2) keys.push({ min, key: ['UP', 'RIGHT', 'DOWN', 'SKIP'][Math.floor(rnd() * 4)] });
    const pick = a => {
      if (!eng) { eng = a.eng; const { run } = eng; eng.run = h => {    // looks at the decks after every half second of the set
        run(h); const t = h - 1.2, d = eng.decks(t); if (t < 3) return; silent = d.some(x => x.playing && x.fader > .3) ? 0 : silent + .5; basses = eng.events.at(-1)?.type !== 'bridge' && d.every(x => x.playing && x.fader > .6 && x.eq[0] > -6) ? basses + .5 : 0;
        const m = d.find(x => x.master); dull = !eng.mixing && m && (m.eq[1] < -0.5 || m.eq[2] < -0.5 || Math.abs(m.filter) > 0.05) ? dull + .5 : 0; low = !eng.mixing && m?.eq[0] < -3 ? low + .5 : 0; assert.ok(low <= 9, `${tag}: no bass at ${t}`); assert.ok(dull <= 4.5, `${tag}: alone at ${t} with a knob turned down: ${m?.eq}, ${m?.filter}`);
        assert.ok(silent < 1, `${tag}: silence at ${t}`); assert.ok(basses <= 1, `${tag}: two basses at ${t}`); assert.ok(!d.some(x => x.playing && x.fader > .3 && x.pos > x.dur), `${tag}: past the end at ${t}`); }; }
      if (a.key === 'UP') { const r = rnd(); if (r < .8) eng.request(r < .4 ? 'extend' : 'stay'); } return defaultPick(a);
    };
    const r = await simulate({ persona, style, minutes: 60, seed, keys, pick }); human(tag, r.moves); let most = 0;
    keys.forEach((k, i) => { const t = k.min * 60, m = r.mixes.find(m => m.at > t); if (k.key === 'UP' || !m || (keys[i + 1]?.min ?? 60) * 60 < m.at || r.mixes.some(m => m.at <= t && t < m.at + (m.L || 1) * 240 / m.bpm)) return;   // another key came first, or a mix was running
      most = Math.max(most, m.at - t); assert.ok(m.at - t < (k.key === 'SKIP' ? 8 : k.key === 'DOWN' ? 35 : 32 * 240 / m.bpm + 1), `${tag}: ${k.key} at ${t} lands after ${m.at - t} s`); });   // (a NEXT waits for the table's best line within 32 bars)
    console.log(`# ${tag}: ${keys.length} keys, ${r.mixes.length} mixes, longest wait ${most.toFixed(1)} s`);
  }
});

test('stage A and B, and plan(): the title appears 0.5 s after LOAD, the trim stands at its angle, a blend is settled 8 bars ahead', async () => {
  const d = await set('foundry', 'warehouse-lights', { persona: 'otto' }), seen = [], title = by('warehouse-lights').title; d.run(200, t => { const p = d.eng.plan(t); if (p) seen.push({ t, ...p }); });
  const did = w => d.moves.find(m => m.deck === 1 && m.what === w), L = did('load').at, b = t => d.eng.decks(t)[1], e = d.eng.events[0];
  assert.deepEqual([b(L + .45).title, b(L + .55).title], ['', title]); assert.ok(b(L + .25).loading > .4 && b(L + .25).loading < .6);
  assert.ok(did('browse').at < L && did('trim').at > L && Math.abs(b(L + 30).trim - 20 * Math.log10(by('warehouse-lights').trim)) < 1e-6); assert.ok(b(L + 30).sync && !b(L + 30).master);
  assert.equal(e.type, 'blend'); const bar = 240 / e.bpm, before = w => (e.at - did(w).at) / bar; assert.ok(Math.abs(before('phones') - 8) < 1 && before('pfl') > 4 && before('eq0') > 2, 'cup and PFL at M - 8, low cut at M - 3');
  assert.ok(seen[0].bars > 7.5 && seen[0].to.title === title && seen.some(p => p.next?.text === 'Bass swap') && seen.every(p => p.bars > 0 || p.t < e.at + 16 * bar + 1), JSON.stringify(seen[0].bars));
  const t = e.at + 4 * bar; assert.ok(d.eng.moves(t).every(m => m.track === undefined && m.audio === undefined && Number.isFinite(m.at)), 'moves() can be sent to another page');
  const swap = d.moves.filter(m => m.what === 'eq0' && m.phase === 'mix'); assert.ok(swap.length === 2 && swap.every(m => Math.abs(m.at + m.dur - (e.at + 8 * bar)) < .02 && m.audio.dur === .04), 'the hands take 0.17 s up to the downbeat; the sound swaps in 40 ms');
  const x = await set('concrete', 'warehouse-lights'); x.run(125); const bar0 = x.eng.where(125).bar; x.eng.request('extend'); x.run(160); assert.ok(x.moves.some(m => m.what === 'jump') && !x.eng.events.length && x.eng.where(140).bar < bar0, 'an extend jumps back 32 bars');
});

test('a hand stays on a control it will move again, and lets go for anything else', () => {
  const J = (x, contact, bHand = 1, m = {}) => ({ m, c: { tip: [x, 0, 0] }, bHand, contact, end: contact + .5 }), j = J(0, 0, 1);
  assert.equal(staysOn(j, [j], 1, 1, 2), false, 'nothing more to do there');
  assert.equal(staysOn(j, [j, J(0, 7)], 1, 1, 2), true, 'the next step is known'); assert.equal(staysOn(j, [j, J(9, 4), J(0, 7)], 1, 1, 2), false, 'another control comes first');
  assert.equal(staysOn(j, [j, J(0, 7), J(5, 1.8, 0)], 1, 1, 2), false, 'the other hand is about to come next to it');
  const k = J(0, 0, 1, { more: true }); assert.equal(staysOn(k, [k], 1, 4, 2), true, 'more to come, not planned yet'); assert.equal(staysOn(k, [k], 1, 7, 2), false, 'it never came');
});

test('decks 3 and 4: only the near hand works a unit, and never at the cost of a move on the two records', () => {
  assert.deepEqual([spot(2, 'pad'), spot(3, 'pad'), spot(2, 'level'), spot(3, 'level')].map(p => p[0]), [-31, 19, -19.5, 30.5]);
  const M = 240 / 125, one = m => planHands([m], { beat: .48, now: T - 20 })[0];
  for (const deck of [2, 3]) for (const what of ['pad', 'level']) for (const phase of ['prep', 'ride', 'fx']) { const m = one(mv(deck, what, T, what === 'pad' ? .1 : 4 * M, phase)); assert.equal(m.hand, deck - 2, `${what}${deck + 1} ${phase}`); assert.ok(m.look < m.leave && m.leave < m.at); }
  assert.equal(minDur('level', 0, 1), minDur('fader', 0, 1));
  // a layer's moves around a whole committed blend: that mix keeps every hand and contact time it had, and nothing asks for one hand twice
  for (const bpm of BPMS) {
    const { at, bar, beat } = clock(bpm), main = planHands(blend(bpm, 32, 2), { beat }), layer = [mv(2, 'pad', at(-8), .1, 'prep'), mv(2, 'level', at(-8) + 1, 2 * bar, 'ride'), mv(3, 'pad', at(4), .1, 'prep'), mv(3, 'level', at(36), 4 * bar, 'ride')];
    const all = planHands([...main, ...layer], { beat, slack: 8 }), was = new Map(main.map(m => [m.id, m])), mine = all.filter(m => m.deck > 1);
    for (const m of all) if (was.has(m.id)) assert.deepEqual([m.hand, m.at], [was.get(m.id).hand, was.get(m.id).at], m.what);
    assert.equal(mine.length, 4); for (const m of mine) assert.ok(m.hand === -1 || m.hand === m.deck - 2);
    assert.ok(mine[0].hand === 0 && mine[1].hand === 0, 'before the mix the left hand is free for deck 3');
    for (const h of [0, 1]) { const L = all.filter(m => m.hand === h).sort((p, q) => p.at - q.at); for (let i = 1; i < L.length; i++) assert.ok(L[i].leave >= ends(L[i - 1]) - 1e-9, `hand ${h}: ${L[i].what} before ${L[i - 1].what} is done`); }
  }
  // the near hand on a long fader ride: no hand for the unit, although the far one is free
  assert.equal(planHands([{ ...mv(0, 'fader', T - 2, 30, 'mix'), hand: 0 }, mv(2, 'pad', T, .1, 'prep')], { beat: .48, slack: 8 }).find(m => m.what === 'pad').hand, -1);
});
