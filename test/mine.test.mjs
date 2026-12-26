// The listener's own DJs and songs (public/dj-mine.js): what is stored is checked, every choice gives the engine a full set of numbers, and songs come first. No browser.
import test from 'node:test'; import assert from 'node:assert/strict';
import { PLAY, LOOK, STYLES, shapeDJ, readDJs, newDJ, personaOf, figureOf, recordOf, songsFirst, titleOf, cleanName } from '../public/dj-mine.js';
import { PERSONA, FAMILY } from '../public/dj-engine.js'; import { roleOf } from '../public/dj-taste.js'; import { simulate, lcg } from './set-sim.mjs';

test('a stored DJ: a round trip, and nothing unknown comes out', () => {
  const d = newDJ('my-1', lcg(3)); assert.deepEqual(readDJs(JSON.stringify([d])), [d]);
  for (const bad of ['', '{', 'null', '7', '{"a":1}', '[null,1,"x",{"id":"otto"},{"id":"my-<b>"}]']) assert.deepEqual(readDJs(bad), []);
  const odd = shapeDJ({ id: 'my-2', name: ' <img>\t x'.repeat(9), genre: '__proto__', mixes: 'constructor', shirt: 'red;x', only: 1 }); assert.ok(!/[<>\t]/.test(odd.name) && odd.name.length <= 24); assert.equal(odd.genre, 'mix'); assert.equal(odd.mixes, 'even'); assert.equal(odd.shirt, LOOK.shirt[1][0]); assert.equal(odd.only, false);
  assert.equal(cleanName('  '), ''); assert.equal(shapeDJ({ id: 'my-3', name: '' }).name, 'My DJ');
});
test('every choice gives a whole persona and a whole figure', () => {
  const base = { woman: { look: { body: 1, head: 1, beard: 0 } }, man: { look: { body: 2, head: 2, beard: 0.35 } } }, need = Object.keys(PERSONA.general);
  for (const [k, [, list]] of Object.entries(PLAY)) for (const [v] of list) { const p = personaOf({ ...newDJ('my-1', lcg(1)), [k]: v }); for (const n of need) assert.ok(p[n] != null, `${k} ${v}: ${n}`); }
  for (const seed of [1, 2, 3, 4]) { const f = figureOf(newDJ('my-1', lcg(seed)), base); assert.ok(f.look.body && f.look.hair != null && f.look.top != null && /^#/.test(f.look.skin)); assert.equal(f.look.beard, 0); }
});
test('sets by the two most unlike DJs of one\'s own go on without a stop', async () => {
  for (const [i, o] of [{ mixes: 'long', build: 'slow', range: 'steady', tricks: 'few' }, { mixes: 'quick', build: 'fast', range: 'wild', tricks: 'many' }].entries()) {
    PERSONA['my-t'] = personaOf(shapeDJ({ id: 'my-t', ...o })); const { mixes } = await simulate({ persona: 'my-t', style: 'techno', minutes: 60, seed: 5 }); delete PERSONA['my-t'];
    assert.ok(mixes.length >= (i ? 9 : 6), `${mixes.length} mixes`); const n = k => mixes.filter(m => m.type === k).length / mixes.length; assert.ok(n('cut') <= 0.1, `${n('cut')} cuts`);   // nobody cuts by choice
  }
});
test('songs: the DJ\'s own come first, each once, then the crate; alone only when there are enough', () => {
  const s = n => ({ id: `s${n}`, dj: 'my-1' }), c = [{ id: 'a' }, { id: 'b' }], four = [1, 2, 3, 4].map(s), ids = (p, d, h = []) => songsFirst(p, d, new Set(h)).map(t => t.id).join('');
  assert.equal(ids([...c, s(1), s(2)], { only: false }), 's1s2'); assert.equal(ids([...c, s(1), s(2)], { only: false }, ['s1']), 's2'); assert.equal(ids([...c, s(1)], { only: false }, ['s1']), 'abs1');
  assert.equal(ids([...c, ...four], { only: true }, ['s1', 's2', 's3', 's4']), 's1s2s3s4'); assert.equal(ids([...c, s(1)], { only: true }, ['s1']), 'abs1'); assert.equal(ids(c, null), 'ab');
  for (const [style] of STYLES) for (const bpm of [100, 125, 150, 180]) { const r = recordOf({ id: 'x', dj: 'my-1', title: 'T', energy: 3, bpm }, { genre: style }); assert.ok(FAMILY[r.genre]); if (style !== 'mix') assert.ok(roleOf(r, style), `${style} ${bpm}`); }
});
test('a song\'s title from its file name', () => {
  for (const [a, b] of [['01 - Me - Night_Bus.mp3', 'Me - Night Bus'], ['03. Tune.flac', 'Tune'], ['99 Problems.mp3', '99 Problems'], ['.mp3', 'Untitled'], ['a.b.wav', 'a.b']]) assert.equal(titleOf(a), b);
});
