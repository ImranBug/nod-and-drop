// The table of prepared mixes: prep.mjs's scoring on two made-up records where the right answer is known, the accessor the page uses, and
// the table itself against the crate. (How well the scores match rendered sound and an independent grader is in prep's report, not here.)
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import { crate, record, schedules, score, options, outs, ins, stayOf, misfit, decode, CODE, LENS, db } from '../prep.mjs'; import { openBook, pick, pack, dress } from '../public/dj-mixes.js'; import { analyse } from '../public/dj-engine.js'; import { loudnessTrim } from '../public/dj-sound.js';

// Measurements of a made-up record at 128 BPM: kick, bass and hats throughout, but no bass in the bars `quiet`, a lead in the bars `lead`, and silence in the bars `stop`.
const near = (x, y) => Math.abs(x - y) < 1e-9, made = (id, bars, quiet, lead, stop = []) => {
  const at = (list, b) => list.some(([s, e]) => b >= s && b < e), each = f => Array.from({ length: bars }, (_, b) => f(b)), breaks = quiet.filter(([s]) => s > 0);
  return record({ id, genre: 'Techno', sub: 'raw', lanes: { techno: 'core' }, energy: 3 }, { trim: 0, an: { bpm: 128, first: 0, bars, phrase: 0, groove: quiet[0]?.[0] === 0 ? quiet[0][1] : 0, cues: { intro: 0, breaks, outro: bars } },
    b8: each(b => stop.includes(b) ? Array(8).fill(-60) : at(quiet, b) ? [-60, -60, -40, -30, -28, -38, -32, -34] : [-22, -18, -26, -28, -27, -37, -32, -34]), ton: each(b => at(lead, b) ? -26 : -60), ch: each(b => Array.from({ length: 36 }, (_, i) => at(lead, b) && i % 12 === 1 ? 99 : 0)), on: each(() => 3), hat: each(() => 3),
    fold: Array.from({ length: bars / 8 }, () => Array.from({ length: 192 }, (_, i) => i % 12 === 0 ? 99 : 0)), low16: [], hf16: [] });
};
// a: an 8-bar break at 96, its lead stops at 104. b: drums only until its bassline comes in on bar 16, a lead from then on.
const a = made('a', 176, [[96, 104]], [[0, 104]]), b = made('b', 144, [[0, 16]], [[16, 144]]), S = schedules(), sch = {}; for (const L of LENS) sch[L] = await S(L);
test('a pair with a known answer: the basses swap where b\'s bassline arrives, and where a\'s stops if it is left early', () => {
  assert.equal(stayOf(a.an), 120);                                   // the break ends on 104, plus 16 bars
  const opts = options(a, b, sch), best = (L, ok) => opts.filter(o => o[2] === L && ok(o[0])).reduce((p, q) => q[3] > p[3] ? q : p).map(Math.round);
  assert.deepEqual([best(16, o => o >= 120)[1], best(32, o => o >= 120)[1], best(16, o => o < 120)[1]], [8, 0, 8]); assert.ok(best(16, o => o >= 120)[3] > 80);
  const good = score(a, b, 120, 8, sch[16]).score, worse = (o, i, s = sch[16]) => good - score(a, b, o, i, s).score; assert.ok(worse(88, 8) < 1, 'early, but the basses swap on the bar where a\'s own bass stops');
  for (const [what, d] of Object.entries({ 'two leads': worse(64, 24), 'a without bass': worse(96, 8), 'b without bass after the swap': worse(120, 0), 'two bars late': worse(122, 8), 'b two bars late': worse(120, 10), 'just after a\'s break': worse(104, 8) })) assert.ok(d > 5, `${what} costs ${d.toFixed(1)}`);
  const open = { ...sch[16], A: sch[16].A.map(g => g.map((v, i) => i < 3 ? g[7] : v)), B: sch[16].B.map(g => g.map((v, i) => i < 3 ? g[7] : v)) };
  assert.ok(worse(120, 24, open) > 8, 'both basses up');
});
test('the exits: phrase lines, not into a break, unless the basses swap on its first bar', () => {
  assert.ok(outs(a, 16).includes(88) && !outs(a, 8).includes(88) && !outs(a, 16).includes(96));
  for (const L of LENS) for (const o of outs(a, L)) assert.ok(o % 8 === 0 && o + L + 4 <= a.bars);
});
test('a record stays until 16 bars after its main drop, if a mix fits after that; and one comes in 96 bars before its outro, where it is long enough', () => {
  const an = (bars, breaks, drop) => ({ bars, phrase: 0, groove: 0, cues: { breaks, drop, outro: bars - 8 } });
  assert.deepEqual([stayOf(an(300, [[60, 76], [150, 182]], 182)), stayOf(an(230, [[60, 76], [150, 182]], 182)), stayOf(an(300, [], null))], [198, 92, 120]);
  assert.equal(ins({ an: an(232, []) }, 16).at(-1), 112); assert.equal(ins({ an: an(168, []) }, 16).at(-1), 64); assert.deepEqual(ins({ an: an(100, []) }, 16), [0, 8, 16]);
});
test('misfit: the same notes are in tune, the same record two semitones or a fraction of one away is not; the book gives it both ways round', () => {
  const at = (id, bpm) => ({ ...made(id, 64, [], [[0, 64]]), bpm }); const x = at('x', 128), y = at('y', 128), z = at('z', 128 * 2 ** (2 / 12)), q = at('q', 128 * 2 ** (0.45 / 12));
  assert.equal(misfit(x, y), 0); assert.ok(misfit(x, z) > 0.9 && misfit(x, q) >= 0.75 && near(misfit(x, z), misfit(z, x))); assert.equal(misfit(x, made('n', 64, [], [])), null);
  const k = openBook({ v: 1, tracks: { a: {}, b: {}, c: {} }, tune: ['', '9', '-0'] }); assert.deepEqual([k.misfit('a', 'b'), k.misfit('b', 'a'), k.misfit('c', 'b'), k.misfit('a', 'c'), k.misfit('a', 'a'), k.misfit('a', 'zzz')], [1, 1, 0, null, null, null]);
});
test('a record whose .json is cut off counts as one without details', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-')), say = console.error; fs.writeFileSync(path.join(dir, 'x.mp3'), 'x'); fs.writeFileSync(path.join(dir, 'x.json'), '{"title": "x",'); console.error = () => {};
  try { assert.deepEqual(crate(dir).map(t => [t.id, t.hint, t.title]), [['x', 128, undefined]]); } finally { console.error = say; fs.rmSync(dir, { recursive: true }); }
});
test('a dressed record is the one the page would have measured; one copied by rsync (whole seconds) too; a changed file, tempo or damaged entry is left alone', () => {
  const all = crate(), J = JSON.parse(fs.readFileSync(new URL('../public/dj-records.json', import.meta.url))); assert.equal(J.code, CODE, 'the analysis has changed since: npm run prep');
  const page = t => ({ id: t.id, bpm: t.hint, size: t.size, mtimeMs: Math.floor(t.mtime / 1000) * 1000 }), list = all.map(page); dress(list, J); const bare = list.filter(t => !t.an).map(t => t.id); assert.ok(!bare.length, `npm run prep: ${bare}`); assert.ok(fs.statSync(new URL('../public/dj-records.json', import.meta.url)).size < 7e5);
  for (const t of [all.find(t => t.file.endsWith('.mp3')), all.find(t => t.file.endsWith('.flac'))]) {
    const chans = decode(path.join(import.meta.dirname, '..', 'crate', t.file)), fresh = analyse(chans, 48000, t.hint), { an, trim } = list.find(x => x.id === t.id), bare = ({ energy, low, bass, lk, bands, peaks, ...x }) => x;
    assert.deepEqual(bare(an), JSON.parse(JSON.stringify(bare(fresh)))); assert.ok(Math.abs(20 * Math.log10(trim / loudnessTrim({ sampleRate: 48000, length: chans[0].length, numberOfChannels: 2, getChannelData: c => chans[c] }))) < 0.01);
    for (const [k, d] of [['energy', 1e-5], ['low', 1e-5], ['bass', 1e-5], ['lk', 1e-5], ['bands', 0.002], ['peaks', 0.002]]) { assert.ok(an[k] instanceof Float32Array && an[k].length === fresh[k].length); assert.ok(an[k].every((v, i) => Math.abs(v - fresh[k][i]) <= d), `${t.id}: ${k}`); }
  }
  const t = page(all[0]), e = J.records[t.id]; for (const x of [{ ...t, size: 1 }, { ...t, mtimeMs: 5 }, { ...t, bpm: 99 }, { ...t, id: 'constructor' }]) { dress([x], J); assert.equal(x.an, undefined); }
  dress([t], { records: { [t.id]: { ...e, an: { ...e.an, low: undefined } } } }); assert.equal(t.an, undefined); dress([t], null); assert.equal(t.an, undefined);
});
test('the schedule is the engine\'s blend(): b rises over 3 bars of 16, the highs trade, half of the mids goes before the basses swap half-way and half after, a is gone at the end; where the leads clash b\'s mids wait shut', async () => {
  for (const L of LENS) {
    const { A, B } = sch[L], dB = (g, k, i) => db(g[k][i]);
    assert.ok(dB(A, 0, 7) > -0.1 && Math.abs(dB(B, 3 * L / 16, 7) + 10) < 3 && A[L].every(v => v === 0), `${L}: faders`);
    assert.ok(dB(A, L / 2 - 2, 1) > -0.5 && dB(A, L / 2 + 1, 1) < -40 && dB(B, L / 2 - 2, 1) < -40 && dB(B, L / 2 + 1, 1) > -0.5, `${L}: basses`);
    assert.ok(Math.abs(dB(B, L / 4, 4) + 8) < 0.3 && Math.abs(dB(B, L / 2 - 1, 4) - dB(A, L / 2 - 1, 4)) < 1 && dB(B, L - 1, 4) > -0.3, `${L}: b's mids wait at -8 dB, then level with a's`); assert.ok(dB(B, L / 2, 7) > -0.3 && Math.abs(dB(A, L / 2, 7) + 10) < 0.3, `${L}: highs`);
    const x = await S(L, true); assert.ok(dB(x.B, L / 2 - 1, 4) < -40 && dB(x.A, L / 2, 4) > -0.5 && dB(x.B, 11 * L / 16 + 1, 4) > -0.3 && dB(x.A, 11 * L / 16 + 1, 4) < -20, `${L}: shut, the mids change hands in 3 bars of 16`);
    for (let k = L / 4 + 1; k < 3 * L / 4; k++) assert.ok(Math.abs(db(A[k][4] + B[k][4]) - db(1 + 10 ** -0.8)) < 0.5, `${L}: the mids add up at bar ${k}`);
  }
});
test('the accessor: a miss is "don\'t know", and fit() counts only unasked exits and the length', () => {
  for (const json of [null, undefined, {}, { v: 2, tracks: { a: {} } }]) { const k = openBook(json); assert.deepEqual([k.track('a'), k.options('a', 'b'), k.fit('a', 'b', 16)], [null, [], null]); }
  const k = openBook({ v: 1, tracks: { a: { stay: 100 } }, mixes: { a: { b: [[64, 8, 16, 99], [104, 8, 8, 80], [104, 0, 16, 70], [136, 0, 32, 90]], c: [[64, 0, 8, 90]] } } });
  assert.equal(k.track('a').stay, 100); assert.equal(k.track('constructor'), null); assert.equal(k.options('a', 'b').length, 4); assert.deepEqual(k.options('b', 'a'), []);
  assert.deepEqual([4, 8, 16, 32, 32].map(L => k.fit('a', 'b', L)), [0.8, 0.8, 0.77, 0.9, 0.9]); assert.equal(k.fit('a', 'c', 32), 0); assert.equal(k.fit('a', 'zzz', 16), null); assert.equal(k.fit('zzz', 'b', 16), null);
});
test('pick(): the score, less a point per 8 bars from where the DJ would leave and 6 for half or double the length; nothing under 55', () => {
  const l = [[64, 0, 16, 80], [96, 0, 16, 78], [96, 0, 32, 83], [128, 0, 16, 54]], at = (near, L, ok = () => true) => l.indexOf(pick(l, near, L, ok));
  assert.deepEqual([at(64, 16), at(96, 16), at(96, 32), at(96, 16, o => o[0] < 96), at(128, 16, o => o[0] > 96)], [0, 1, 2, 0, -1]);
});
test('a record that stops for a single bar after the bass swap leaves a hole, and that costs points', () => {
  const level = stop => score(a, made('b', 144, [[0, 16]], [[16, 144]], stop), 120, 8, sch[16]).cost.level; assert.ok(level([27]) > level([]) + 0.3 && near(level([60]), level([])), `${level([27])}, ${level([60])}, ${level([])}`);
});
test('public/dj-mixes.json fits the crate', t => {
  const file = new URL('../public/dj-mixes.json', import.meta.url); if (!fs.existsSync(file)) return t.skip('no table: npm run prep');
  const T = JSON.parse(fs.readFileSync(file)), ids = new Set(crate().map(x => x.id)); let n = 0; assert.equal(T.v, 1); assert.ok(fs.statSync(file).size < 1.5e6);
  for (const [id, x] of Object.entries(T.tracks)) { assert.ok(ids.has(id), `${id} is not in the crate`); assert.ok(x.e >= 1 && x.e <= 10 && x.top >= 0 && x.top <= 1 && x.stay >= 0 && x.stay < x.bars && Object.values(x.knobs).every(v => v >= 0 && v <= 1), id); }
  for (const [from, to] of Object.entries(T.mixes)) for (const [id, opts] of Object.entries(to)) {
    const A = T.tracks[from], B = T.tracks[id], at = `${from} > ${id}`; n++; assert.ok(A && B && from !== id, at);
    for (const L of LENS) assert.ok(opts.some(o => o[2] === L && o[0] >= A.stay), `${at}: no unasked exit over ${L} bars`);
    for (const [o, i, L, v] of opts) assert.ok(LENS.includes(L) && (o - A.phrase) % 8 === 0 && o >= 0 && o + L + 4 <= A.bars && i >= 0 && i + L + 32 <= B.bars && Number.isInteger(v) && v >= 0 && v <= 100, `${at}: ${[o, i, L, v]}`);
  }
  assert.ok(n > 0); assert.equal(T.tune.length, Object.keys(T.tracks).length);
});
