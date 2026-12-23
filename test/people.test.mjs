// Several people in view: who is who, who counts, and the reading for the room. No camera, no model.
import test from 'node:test'; import assert from 'node:assert/strict'; import { follow, counted, together, ownerOf } from '../public/people.js';
const face = (x, blink = 0, y = 300, eye = 100) => ({ s: { blink }, pts: {}, at: { x, y, eye } }), ids = l => l.map(p => p.id), look = l => l.map(p => p.pts && p.at.x);
const run = (l, from, to, f) => { for (let t = from; t < to - 1e-9; t += 1 / 30) l = follow(l, f(t), t); return l; };

test('people keep their number while they move, also when the model lists them in another order', () => {
  let l = run([], 0, 3, t => [face(300 + 40 * t), face(900)]); l = run(l, 3, 4, () => [face(900), face(420)]); assert.deepEqual(ids(l), [1, 2]); assert.deepEqual(look(l), [420, 900]);
  l = run(l, 4, 4.2, () => [face(420), face(900), face(640)]); assert.equal(l.length, 3); l = run(l, 4.2, 7, () => [face(420), face(900)]); assert.deepEqual(ids(l), [1, 2], 'a flicker is nobody');
});
test('leaving and coming back', () => {
  let l = run([], 0, 10, () => [face(300), face(900)]); l = run(l, 10, 30, () => [face(300)]); assert.equal(look(l)[1], null); l = run(l, 30, 31, () => [face(300), face(950)]); assert.deepEqual(ids(l), [1, 2], 'back on the same chair');
  l = run(l, 31, 95, () => [face(300)]); assert.deepEqual(ids(l), [1], 'gone for over a minute'); l = run(l, 95, 300, () => []); l = run(l, 300, 301, () => [face(1100)]); assert.deepEqual(ids(l), [1], 'alone again after a break, in another place: the same listener');
  assert.equal(run([], 0, 1, () => [100, 300, 500, 700, 900, 1100].map(x => face(x))).length, 4);
});
test('somebody in view for 3 s keeps the place for a minute, however often we look', () => {
  for (const hz of [30, 12]) { let l = []; for (let i = 0; i < 10 * hz; i++) l = follow(l, i < 3 * hz ? [face(300), face(900)] : [face(300)], i / hz); assert.deepEqual(ids(l), [1, 2], `${hz} looks a second`); }
});
test('a poster does not count, person 1 always does', () => {
  const l = run([], 0, 6, t => [face(300), face(600, t % 3 < 0.2 ? 0.7 : 0.05), face(900, 0.05)]); for (const p of l) p.base = {}; assert.deepEqual(ids(counted(l)), [1, 2]);
});
test('the room: one person reads as before, more are averaged, who is hardly seen is left out', () => {
  const a = { seen: 1, smiling: 0.4, head_with_beat: 0.6, head_axis: 'nod', looking_away: 0 }, b = { seen: 0.9, smiling: 0, head_with_beat: null, head_axis: null, looking_away: 0.5 }, c = { seen: 0.1 };
  assert.equal(together([a]), a); assert.equal(together([a, c]), a); assert.equal(together([c]), c); assert.equal(together([]), null);
  const r = together([a, b, c]); assert.deepEqual([r.people, r.smiling, r.head_with_beat, r.head_axis, r.looking_away], [2, 0.2, 0.6, 'nod', 0.25]);
});
test('a hand belongs to the nearest face, also just after the arm hid it', () => {
  const l = run([], 0, 2, () => [face(300), face(900)]), hand = x => ({ lm: [[x, 500]] }); assert.equal(ownerOf(hand(420), l, 2).id, 1); assert.equal(ownerOf(hand(1100), l, 4).id, 2); assert.equal(ownerOf(hand(420), l, 9), null);
});
