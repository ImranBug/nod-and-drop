// What the music asks of the picture (dj-visuals.js): the plan of a record, the slow values at a bar, and the chapters of a whole set.
import test from 'node:test'; import assert from 'node:assert/strict';
import { plot, feel, vibe, mood } from '../public/dj-visuals.js';

// 176 bars: a 16-bar break into the main drop at 80, a 4-bar fill of a break into 124, energy and bass to match
const record = () => { const quiet = b => b < 8 || b >= 64 && b < 80 || b >= 120 && b < 124, v = (hi, lo) => Float32Array.from({ length: 176 }, (_, b) => quiet(b) ? lo + (b >= 72 && b < 80 ? (b - 68) * .02 : 0) : hi);
  return { bars: 176, bpm: 125, phrase: 0, energy: v(.9, .25), bass: v(.8, .05), cues: { intro: 8, groove: 8, breaks: [[64, 80], [120, 124]], drop: 80, outro: 160, fills: [] } }; };
const scan = (an, f, a = 0, b = an.bars) => { for (let x = a; x < b; x += .02) f(x, feel(an, x)); };

test('a build tightens, a big drop releases and fades, a small one hardly shows', () => {
  const an = record(), at = b => feel(an, b);
  assert.equal(at(40).tension + at(40).release + at(40).open, 0);                                              // a steady groove asks for nothing
  assert.ok(at(68).open > .8 && at(68).tension < .1 && at(79.9).tension > .9 && at(79.9).open < .3);
  let last = 0; scan(an, (x, f) => { assert.ok(f.tension >= last - 1e-6); last = f.tension; }, 64, 80);        // it only ever rises through the build
  assert.ok(at(82).release > .85 && at(84).release > .85 && at(96.1).release === 0 && at(82).tension === 0);
  assert.ok(at(126).release < .45 * at(82).release);
  let p = null; scan(an, (x, f) => { if (p && !plot(an).drops.some(d => x >= d.at && x < d.at + .2)) for (const k of ['tension', 'release', 'open', 'hit']) assert.ok(Math.abs(f[k] - p[k]) < .08, `${k} jumps at ${x}`); p = f; });   // .02 bars is 2 frames: no steps, but for the drops themselves
});

test('chapters come on phrase lines, at big drops, and never inside a build', () => {
  const an = record(), { drops, marks } = plot(an), at = marks.map(m => m.at);
  assert.ok(marks.find(m => m.at === 80)?.big && !marks.some(m => m.big && m.at !== 80));
  for (const b of at) { assert.equal(b % 8, 0); assert.ok(!drops.some(d => b > d.from && b < d.at)); }
  assert.ok(at.every((b, i) => b - (at[i - 1] ?? 0) <= 64));
});

test('over an hour the scene keeps moving, without a hard cut outside a big drop, at 15 fps as at 60', () => {
  const run = fps => { const seen = new Set(); let a = null, set = 0;
    for (let r = 0; r < 12; r++) { const an = record(); for (let b = 8; b < 160; b += 125 / 240 / fps) { set += 125 / 240 / fps;
      const M = vibe({ track: { title: 'r' + r, an, bar: b }, beat: { bar: set, bpm: 125 }, knobs: {} }, 1 / fps);
      if (M.b !== a) { assert.ok(a === null || M.k < .1); a = M.b; seen.add(a.map(x => x.toFixed(2)).join()); } } }
    return [seen.size, mood.k]; };
  const x = run(60), y = run(15); assert.ok(x[0] >= 30, `${x[0]} chapters`); assert.ok(Math.abs(x[0] - y[0]) <= 1);
  vibe({}, .1); vibe({ track: { title: 'x' }, mixing: { toName: 'y', k: 'bad' } }, .1); assert.ok(Object.values(mood).every(v => !Number.isNaN(v)));   // bare states do no harm
});

test('a drop lands on its first beat, harder in a fast record, and also when the record is still being mixed in', () => {
  const an = record(), fast = { ...an, bpm: 150 }; assert.equal(feel(an, 79.9).hit, 0); assert.ok(feel(an, 80.2).hit > .85 && feel(an, 80.2).release > .85); assert.ok(feel(an, 82).hit > .2 && feel(an, 84.1).hit === 0);
  assert.ok(feel(fast, 124.2).hit > 1.15 * feel(an, 124.2).hit); let rings = 0, last = 0; scan(fast, (x, f) => { if (f.ring < last) rings++; last = f.ring; }, 80, 84.1); assert.equal(rings, 8);
  const st = k => ({ track: { title: 'old', an, bar: 40 }, mixing: { toName: 'new', an, bar: 80.2, k, type: 'blend' }, beat: { bar: 900, bpm: 125 }, knobs: {} });
  vibe(st(.6), .016); assert.ok(mood.hit > .85 && mood.release > .85); vibe(st(.1), .016); assert.equal(mood.hit, 0); vibe({ ...st(.6), calm: true }, .016); assert.equal(mood.hit, 0);
});
