// Hand signs from landmarks, on hands drawn in numbers (no camera, no model needed).
import test from 'node:test'; import assert from 'node:assert/strict';
import { signOf, isUp, createGestures, oneEach } from '../public/gestures.js';
const F = { x: 640, y: 300, eye: 100 };                              // a face in the middle of 1280x720
// wrist at x, y; fingers: which of [index, middle, ring, little] are out, pointing up
const hand = (x, y, fingers = [0, 0, 0, 0], label = 'None', score = 0.9) => { const lm = Array.from({ length: 21 }, () => [x, y]);
  [5, 9, 13, 17].forEach((b, i) => { const X = x + (i - 1.5) * 15; lm[b] = [X, y - 60]; lm[b + 1] = [X, y - 85]; lm[b + 2] = fingers[i] ? [X, y - 105] : [X, y - 70]; lm[b + 3] = fingers[i] ? [X, y - 125] : [X, y - 55]; }); return { lm, label, score }; };
const run = (g, from, to, f) => { const got = []; for (let t = from; t < to - 1e-9; t += 0.125) { const r = g.update(t, f(t).map(h => ({ ...h, face: F })), 720); if (r) got.push({ ...r, t }); } return got; };

test('signs: thumbs from the model, horns and raised hands from the shape', () => {
  assert.equal(signOf(hand(300, 500, [0, 0, 0, 0], 'Thumb_Up'), F), 'thumb_up'); assert.equal(signOf(hand(300, 500, [0, 0, 0, 0], 'Thumb_Up', 0.4), F), null, 'an unsure thumb is no thumb');
  const fist = hand(300, 400), low = hand(300, 400); low.lm[2] = [310, 420]; low.lm[4] = [312, 450]; assert.equal(signOf(fist, F), null, 'a fist'); assert.equal(signOf(low, F), 'thumb_down', 'by its shape, unnamed by the model');
  assert.equal(signOf(hand(300, 500, [1, 0, 0, 1]), F), 'horns'); assert.equal(signOf(hand(300, 500, [1, 1, 0, 0]), F), null); assert.equal(signOf(hand(300, 500, [1, 1, 1, 1]), F), null, 'an open hand at chest height');
  assert.equal(signOf(hand(300, 200, [1, 1, 1, 1]), F), 'hands_up'); assert.ok(isUp(hand(640, 160), F), 'a fist over the head');
  assert.ok(!isUp(hand(700, 290), F), 'in the hair'); assert.ok(!isUp(hand(740, 330), F), 'on the headphones'); assert.ok(!isUp(hand(640, 450), F), 'under the chin'); assert.equal(signOf(hand(300, 200), null), null, 'no face to compare with');
});

test('a sign counts once, when held, and again only after the hands were away', () => {
  const up = () => [hand(300, 500, [0, 0, 0, 0], 'Thumb_Up')], none = () => [], g = createGestures();
  assert.equal(run(g, 0, 0.5, up).length + run(g, 0.5, 2, none).length, 0, 'a passing thumb, also once it is gone');
  const a = run(g, 2, 6, up); assert.equal(a.length, 1); assert.equal(a[0].sign, 'thumb_up'); assert.ok(a[0].t <= 2.8);
  assert.equal(run(g, 6, 6.3, none).length + run(g, 6.3, 9, up).length, 0, 'a flicker is the same thumb'); run(g, 9, 11, none); assert.equal(run(g, 11, 13, up).length, 1);
  const h = createGestures(); run(h, 0, 2, up); assert.equal(run(h, 2, 4, () => [hand(300, 500, [0, 0, 0, 0], 'Thumb_Down')])[0]?.sign, 'thumb_down', 'changing their mind');
});

test('arms up: both hands, out of the top of the picture, and pumping with the beat', () => {
  const g = createGestures(), got = run(g, 0, 1.5, () => [hand(300, 90), hand(980, 90)]); assert.deepEqual(got.map(x => [x.sign, x.both]), [['hands_up', true]]);
  run(g, 1.5, 4, () => []); assert.equal(g.sign, 'hands_up', 'still up, over the edge'); run(g, 4, 8, () => []); assert.equal(g.sign, null);
  const p = createGestures(); run(p, 0, 8, t => [hand(300, 200 + 40 * Math.sin(2 * Math.PI * 138 / 60 * t))]); assert.ok(p.withBeat(138) > 0.5, `${p.withBeat(138)}`);
  const s = createGestures(); run(s, 0, 8, () => [hand(300, 200)]); assert.equal(s.withBeat(138), 0); assert.equal(createGestures().withBeat(138), null);
});

test('a hand seen in both halves of the picture is one hand', () => {
  const a = hand(700, 300), b = hand(712, 306), c = hand(1000, 300); assert.deepEqual(oneEach([a, b, c]), [a, c]);
  const g = createGestures(); assert.deepEqual(run(g, 0, 1.5, () => oneEach([hand(300, 120), hand(310, 125)])).map(x => x.both), [false]);
});

test('looking 4 times a second until a sign is seen, one half of the picture at a time: a held thumb counts once within 1.3 s, a passing one never', () => {
  const go = (from, to) => {                                        // as the page does it: left and right in turn, 15 looks a second while a sign is made
    const g = createGestures(), found = [[], []], got = []; let side = 0;
    for (let t = 0; t < 4; t += g.sign ? 1 / 15 : 0.25) {
      side ^= 1; found[side] = side && t >= from && t < to ? [{ ...hand(300, 500, [0, 0, 0, 0], 'Thumb_Up'), face: F }] : [];
      if (g.update(t, oneEach(found.flat()), 720)) got.push(t - from);
    }
    return got;
  };
  for (let at = 1; at < 1.5; at += 0.03) { const a = go(at, at + 1.5); assert.ok(a.length === 1 && a[0] >= 0.6 && a[0] <= 1.3, `${at}: ${a}`); assert.deepEqual(go(at, at + 0.5), [], `passing at ${at}`); }
});
