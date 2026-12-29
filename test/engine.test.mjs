// The engine's music craft (DJ-PLAN §4.1), checked on synthetic records, on the real crate (decoded once, about 20 s) and in
// simulated one-hour sets (test/set-sim.mjs). Sound itself (levels, kicks, echo tails) is checked by `npm run ear`.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { analyse, createDecks, PERSONA, NEIGHBOURS, FAMILY, GENRES, arcAt } from '../public/dj-engine.js';
import { loadCrate, simulate, defaultPick, inLane, isFar, kin, fakeContext, lcg, barAt, BOOK } from './set-sim.mjs'; import { openBook } from '../public/dj-mixes.js'; import { FITTS } from '../public/dj-hands.js'; import { createChannel } from '../public/dj-sound.js';

console.warn = () => {};                                             // no audio worklets in Node
const C = loadCrate(), by = id => C.find(t => t.id === id), med = a => [...a].sort((x, y) => x - y)[a.length >> 1], LANES = ['psy', 'techno', 'house', 'melodic', 'trance'];
const HOME = Object.fromEntries([...fs.readFileSync(new URL('../public/dj-booth-gl.js', import.meta.url), 'utf8').matchAll(/^  (\w+): +\{ name: .*? genre: '(\w+)'/gm)].map(m => [m[1], m[2]]));   // each DJ's own style, which the start screen uses too

// A 112-bar record at 128 BPM: a kick on every beat and an offbeat bass, silent in the given bars; hats throughout.
const record = quiet => {
  const sr = 22050, bd = 60 / 128, x = new Float32Array(Math.round(112 * 4 * bd * sr + sr / 2)), r = lcg(5);
  for (let k = 0; k < 448; k++) {
    const i0 = Math.round((0.1 + k * bd) * sr), bar = k >> 2;
    for (let j = 0; j < 0.02 * sr; j++) x[i0 + Math.round(bd * sr / 2) + j] += 0.1 * (r() - 0.5);
    if (quiet.some(([s, e]) => bar >= s && bar < e)) continue;
    for (let j = 0; j < 0.25 * sr && i0 + j < x.length; j++) { const t = j / sr; x[i0 + j] += 0.8 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9); }
    for (let j = 0; j < 0.2 * sr; j++) x[i0 + Math.round(bd * sr / 2) + j] += 0.3 * Math.sin(2 * Math.PI * 70 * j / sr);
  }
  return analyse([x], sr, 128);
};
test('cues on synthetic records: an 8-bar break, a 16-bar break, and a lowless intro with no break', () => {
  const a = record([[80, 88]]).cues, b = record([[64, 80]]).cues, c = record([[0, 16]]).cues;
  assert.deepEqual([a.breaks, a.breakStart, a.breakLen, a.drop, a.intro], [[[80, 88]], 80, 8, 88, 0]);
  assert.deepEqual([b.breaks, b.breakStart, b.breakLen, b.drop], [[[64, 80]], 64, 16, 80]);
  assert.deepEqual([c.breaks, c.breakStart, c.breakLen, c.drop, c.intro, c.groove], [[], null, 0, null, 16, 16]);
});

// genre-crate §1's breaks (inclusive bars); a run from bar 0 is an intro. night-shift ("several") is left out.
const REF = { 'acid-rain': [[28, 32], [84, 91]], 'assembly-line': [[80, 87]], 'basement-loop': [[0, 7], [32, 47], [81, 95]], 'chemical-sky': [[80, 95]], concrete: [[81, 87]], 'copper-wire': [[33, 47], [80, 95]],
  'forest-spiral': [[80, 87]], foundry: [], 'glass-rivers': [], 'golden-spiral': [[34, 47]], 'harbour-echo': [[80, 95]], hyperspace: [[80, 87]], 'low-orbit': [[81, 95]], mantra: [[80, 95]], mycelium: [], 'night-drive': [],
  'night-forest': [], 'northern-light': [], pressure: [[81, 87]], 'silver-coast': [], 'sunrise-ritual': [[40, 43], [77, 91]], 'tiny-machines': [[80, 95]], undertow: [[80, 95]], 'warehouse-lights': [], 'warm-rooms': [[0, 15], [92, 95]] };
// Two records have one more bass-free run than the table lists (sig.mjs, its source, found both runs too: hyperspace 33-45, warm-rooms 44-47).
const EXTRA = { hyperspace: [[32, 47]], 'warm-rooms': [[44, 47]] };
test('cues on the crate match the breaks read by hand within 2 bars', () => {
  let exact = 0;
  for (const [id, ref] of Object.entries(REF)) {
    const c = by(id).an.cues, want = [...ref.filter(([s]) => s > 0), ...(EXTRA[id] || [])].sort((a, b) => a[0] - b[0]), intro = ref.find(([s]) => s === 0);
    assert.ok(c.breaks.length === want.length && c.breaks.every(([s, e], i) => Math.abs(s - want[i][0]) <= 2 && Math.abs(e - 1 - want[i][1]) <= 2), `${id}: ${JSON.stringify(c.breaks)}, not ${JSON.stringify(want)}`);
    if (intro) assert.ok(Math.abs(c.intro - 1 - intro[1]) <= 2, `${id} intro ${c.intro}`); if (!EXTRA[id]) exact++;
  }
  const late = Object.keys(REF).filter(id => by(id).an.cues.breaks.some(([s, e]) => s <= 96 && e >= 78)).length;
  console.log(`# cues: ${exact}/25 as the table, ${late} records break in bars 77-96`); assert.ok(late >= 16 && late <= 17, `${late}`);
});

test('the mix-out never lands in a build or a break, for any record and persona', async () => {
  for (const persona of Object.keys(PERSONA)) for (const t of C) for (let seed = 1; seed <= (persona === 'dizzy' ? 5 : 1); seed++) {
    if (t.beatless) continue;
    const { ctx, P } = fakeContext(), eng = await createDecks(ctx, { persona, rnd: lcg(seed) }), tr = { ...t, buffer: P }; await eng.start(tr); eng.stop();
    const w = eng.where(1), out = Math.round(w.bar + w.mixIn), c = t.an.cues, L = PERSONA[persona].blend ?? 16;   // (the General DJ's is the style's, 16 at least)
    assert.ok(!(c.drop != null && out >= c.breakStart - 8 && out < c.drop), `${persona} ${t.id}: out at ${out}, break ${c.breakStart}-${c.drop}`);
    assert.equal(((out - t.an.phrase) % 8 + 8) % 8, 0, `${persona} ${t.id}: ${out} is on a phrase line`); assert.ok(out + L + 4 <= t.an.bars, `${persona} ${t.id}: ${out} + ${L} of ${t.an.bars}`);
  }
});

test('the subgenre graph links only subs both ways, and every lane record has neighbours', () => {
  for (const [a, l] of Object.entries(NEIGHBOURS)) for (const b of l) assert.ok(NEIGHBOURS[b].includes(a) && a !== b, `${a} - ${b}`);
  for (const t of C) if (Object.keys(t.lanes).length) assert.ok(NEIGHBOURS[t.sub], `${t.id}: ${t.sub}`);
});

// 2,000 picks per style and persona, with no key pressed; on every 10th the pick a first SKIP would get is checked too.
test('picks: an hour with no key never jumps in energy, and a skip stays in its lane and near in tempo', () => {
  const changes = [];
  for (const persona of Object.keys(PERSONA)) for (const style of LANES) {
    const P = PERSONA[persona], rnd = lcg(persona.length * 131 + style.length), pool = C.filter(t => inLane(t, style)), state = { n: 0, farAt: -Infinity }; let lead = pool[0], minute = 0, jumps = 0, subs = 0, far = 0; const played = [{ id: lead.id, min: 0 }];
    for (let i = 0; i < 2000; i++) {
      const arg = { crate: C, lead, style, persona, minute, played: played.slice(-60), key: null, rnd, state };
      if (i % 10 === 0) { const s = defaultPick({ ...arg, key: 'SKIP' }); assert.ok(inLane(s, style), `${s.id} in ${style}`); if (style === 'psy') assert.ok(Math.abs(s.bpm / lead.bpm - 1) <= 0.06, `${lead.id} -> ${s.id}`); }
      const t = defaultPick(arg); if (Math.abs(t.energy - lead.energy) > 1) jumps++; assert.ok(inLane(t, style));
      if (t.sub !== lead.sub) { subs++; if (!NEIGHBOURS[lead.sub]?.includes(t.sub)) far++; }
      const share = P.modes ? 0.67 : P.play; minute += (lead.an.groove + share * (lead.an.bars - lead.an.groove)) * 4 / lead.bpm; lead = t; played.push({ id: t.id, min: minute });
    }
    assert.equal(jumps, 0, `${persona} ${style}: ${jumps} energy jumps`); changes.push([subs / minute * 15, far / minute * 15]);
  }
  console.log(`# sub changes per 15 min: median ${med(changes.map(c => c[0])).toFixed(1)}, most ${Math.max(...changes.map(c => c[0])).toFixed(1)}; to a sub that is no neighbour: median ${med(changes.map(c => c[1])).toFixed(1)}`);
});

// Two records on the decks, on a fake clock: run(t) schedules up to t + 1.2 s, as the live page does.
async function decks(a, b, opts = {}) {
  const { ctx, clock, P } = fakeContext(), moves = [], eng = await createDecks(ctx, { rnd: lcg(9), onMove: m => moves.push(m), ...opts }), buf = t => ({ ...t, buffer: P });
  await eng.start(buf(a)); await eng.cue(buf(b));
  return { eng, moves, starts: clock.starts, buf, run(to) { for (; clock.t < to; clock.t += 0.25) eng.run(clock.t + 1.2); } };
}
const near = (a, b, d = 1e-6) => Math.abs(a - b) <= d, barOff = t => { const e = BOOK.track(t.id); return Math.round((t.an.first - e.first) * t.an.bpm / 240); };   // some records start a bar later at another sample rate
test('a cut: the record starts exactly on the downbeat, its channel is ready a beat before, and SKIP waits 1.8 s at least', async () => {
  const half = { ...by('undertow'), id: 'half', an: { ...by('undertow').an, bpm: 65 } };
  for (const [a, b, kind] of [['concrete', 'warehouse-lights', 'one'], ['golden-spiral', 'hyperspace', 'echo'], ['concrete', half, 'pivot']]) {
    const B = by(b) || b, d = await decks(by(a), B); d.run(20); d.eng.request('cut'); d.run(40);
    const e = d.eng.events.find(e => e.type === 'cut'), Q = e?.at, beat = 60 / d.eng.beat(Q - 0.1).bpm, i = 1, at = (what, t) => d.eng.decks(t)[i][what];
    assert.equal(e?.kind, kind); assert.ok(near(d.eng.beat(Q).pos % 4, 0) || near(d.eng.beat(Q).pos % 4, 4), `downbeat ${d.eng.beat(Q).pos}`); assert.ok(d.starts.some(s => near(s, Q)), `audio at ${Q}`);
    assert.ok(Q - 20 >= 1.8 - 1e-6 && Q - 20 < 1.8 + 4 * beat + 0.25, `${Q - 20} s after the key`);
    assert.ok(d.moves.some(m => m.deck === i && m.what === 'play' && near(m.at, Q - 0.05)), 'PLAY 0.05 s early');
    assert.deepEqual([at('fader', Q - beat + 1e-3), ...at('eq', Q - beat + 1e-3)], [1, 0, 0, 0]); assert.equal(d.eng.decks(Q + 0.051)[0].fader, 0);
    const on = d.moves.find(m => m.deck === 0 && m.what === 'echo' && m.to > 0); assert.equal(!!on, kind === 'echo'); if (on) assert.ok(near(on.at, Q - 2 * beat, 1e-3));
    assert.ok(near(d.eng.beat(Q + 0.1).bpm, kind === 'one' ? d.eng.beat(Q - 0.1).bpm : B.an.bpm, 0.07), `${kind}: ${d.eng.beat(Q + 0.1).bpm} BPM`);
  }
});
test('a cut comes in on a phrase at full level, its first 2 bars as loud as the last 2 before it; the live kick meter is there', async () => {
  const db = (an, b, n) => { const top = [...an.energy].sort((p, q) => q - p).slice(0, an.bars >> 1), m = a => a.reduce((s, v) => s + v, 0) / a.length; return 20 * Math.log10(m(an.energy.slice(b, b + n)) / m(top)); }; let quiet = 0;
  for (const t of C.filter(t => !t.beatless && t.lanes.techno && t.id !== 'concrete')) {
    const d = await decks(by('concrete'), t); assert.ok('meter' in d.eng); d.run(20); d.eng.request('cut'); d.run(30); const e = d.eng.events.find(e => e.type === 'cut'), an = t.an, b = (d.eng.decks(e.at + 1e-3)[1].pos - an.first) * an.bpm / 240;
    assert.ok(near(((b - an.phrase) % 8 + 8.5) % 8, 0.5, 0.01) && b > an.groove - 0.01, `${t.id}: in at bar ${b}`); const l = Math.min(db(an, Math.round(b), 8), db(an, Math.round(b), 2)), g = Math.min(db(an, an.groove, 8), db(an, an.groove, 2));
    quiet += l < -2.5; assert.ok(l >= -2.5 || l >= g, `${t.id}: ${l.toFixed(1)} dB at bar ${b}, ${g.toFixed(1)} at its groove`);
  }
  assert.ok(quiet <= 2, `${quiet} records have no phrase at full level`);
});
test('keys: RIGHT blends at the next phrase over 16 bars, DOWN quickly, with the new record\'s groove on the bass swap; a SKIP to a record not yet loaded still cuts at once', async () => {
  for (const [want, kind, L] of [['blend', 'blend', 16], ['short', 'blend', 16], ['quick', 'quick', 8]]) { const d = await decks(by('concrete'), by('warehouse-lights'), { persona: 'otto' }); d.run(20); d.eng.request(want); d.run(40); const [e] = d.eng.events; assert.deepEqual([e?.type, e?.kind, e?.L], ['blend', kind, L]); assert.ok(e.at - 20 < (want === 'quick' ? 4 : 8) * 240 / 130 + 3);
    if (want === 'quick') { const { an } = by('warehouse-lights'), b = Math.max(4, e.cueBar + 4); assert.ok((b - an.phrase) % 8 === 0 && b >= an.groove, `the swap is on its bar ${b}`); assert.ok(d.moves.some(m => m.deck === 1 && m.what === 'eq0' && m.to === 0 && near(m.at + m.dur, e.at + 4 * 240 / e.bpm, 0.02)), 'the basses swap on bar 4'); } }
  const d = await decks(by('concrete'), by('warehouse-lights')); d.run(20); const c = d.eng.cue(d.buf(by('acid-rain'))); d.eng.request('cut'); await c; d.run(40);
  const [e] = d.eng.events, beat = 60 / 130; assert.equal(e.to, 'acid-rain'); assert.ok(e.at - 20 >= 1.8 && e.at - 20 < 1.8 + 8 * beat, `${e.at - 20} s`); const s = d.eng.decks(e.at - beat + 1e-3)[1]; assert.deepEqual([s.fader, ...s.eq, s.filter], [1, 0, 0, 0, 0]);
});
test('a beatless record comes in and out on 16-bar equal-power crossfades, and the next beat record keeps its own tempo', async () => {
  const pad = C.find(t => t.beatless) || { ...by('warm-rooms'), id: 'pad', beatless: true }, d = await decks(by('concrete'), pad); d.eng.request('blend'); d.run(60);
  const e = d.eng.events[0], mid = e.at + 8 * 240 / by('concrete').an.bpm, f = d.eng.decks(mid).map(x => x.fader); assert.equal(e.type, 'bridge'); assert.ok(f.every(x => near(x, Math.SQRT1_2, 0.01)), `${f}`);
  await d.eng.cue(d.buf(by('sunrise-ritual'))); d.run(70); d.eng.request('blend'); d.run(110);
  const o = d.eng.events.find(x => x.from === pad.id); assert.equal(o?.type, 'bridge'); assert.ok(near(d.eng.beat(o.at + 0.1).bpm, by('sunrise-ritual').an.bpm, 0.1));
});
test('a record that will not load is not the next one any more: a SKIP on the last bars goes round again, and another record takes over', async () => {
  const d = await decks(by('concrete'), by('warehouse-lights')), end = by('concrete').an.bars * 240 / by('concrete').an.bpm; d.run(20); await assert.rejects(d.eng.cue({ ...by('acid-rain'), id: 'gone' })); assert.equal(d.eng.next, null);
  d.run(end - 12); d.eng.request('cut'); d.run(end + 5); assert.ok(d.moves.some(m => m.what === 'jump')); assert.equal(d.eng.events.length, 0); assert.ok(d.eng.where(end + 5).bar < by('concrete').an.bars - 20);
  await d.eng.cue(d.buf(by('acid-rain'))); d.run(end + 15); assert.equal(d.eng.events[0]?.to, 'acid-rain');
});
test('an extend jumps back 32 bars instead of mixing, even when the mix was due', async () => {
  const d = await decks(by('concrete'), by('warehouse-lights'), { persona: 'otto' }), w = d.eng.where(1), due = (w.bar + w.mixIn) * 240 / by('concrete').an.bpm;
  d.run(due - 6); d.eng.request('extend'); d.run(due + 30); assert.ok(d.moves.some(m => m.what === 'jump')); assert.equal(d.eng.events.length, 0); d.run(due + 90); assert.equal(d.eng.events.length, 1);
});
test('a cut, and a mix in a montage, brings a record in on its drop: with half of it left to play, or 40 bars in a montage', async () => {
  const an = by('concrete').an, flat = new Float32Array(200).fill(1), rec = (id, breaks) => ({ ...by('warehouse-lights'), id, an: { ...an, bars: 200, phrase: 0, groove: 8, energy: flat, low: flat, bass: flat, bands: undefined, loud: undefined, mid: undefined, cues: { intro: 0, groove: 8, breaks, breakStart: null, breakLen: 0, drop: breaks.at(-1)?.[1] ?? null, fills: [], outro: 200 } } });
  for (const [breaks, bar] of [[[[32, 36], [80, 96], [128, 152]], 96], [[[128, 152]], 8], [[[80, 92]], 8], [[], 8]]) { const d = await decks(by('undertow'), rec('n', breaks), { persona: 'dizzy' }); d.run(20); d.eng.request('cut'); d.run(30); assert.equal(d.eng.events[0].cueBar, bar, JSON.stringify(breaks)); }
  let n = 0; for (const seed of [1, 2, 3, 4]) for (const m of (await simulate({ persona: 'dizzy', style: 'mix', minutes: 90, seed })).mixes) {
    const b = by(m.to).an, c = b.cues; if (m.mode !== 'montage' || !['one', 'blend'].includes(m.kind) || !c.breaks.some(([s, e]) => e - s >= 16 && (e - b.phrase) % 8 === 0 && e + 40 <= c.outro && b.energy.slice(e, e + 8).every(v => v > 0.8))) continue;
    n++; assert.ok(c.breaks.some(([, e]) => e === m.cueBar + (m.kind === 'one' ? 0 : m.L / 2)), `${m.to}: in on ${m.cueBar}, ${m.kind} of ${m.L}, breaks ${JSON.stringify(c.breaks)}`);
  }
  assert.ok(n > 5, `${n}`);
});

test('the grid sits on the kick, even when a bassline on the next sixteenth is louder in the low band', () => {
  const sr = 22050, bpm = 140, bd = 60 / bpm, t0 = 0.3, x = new Float32Array(90 * sr), add = (t, f, a, d, click) => { for (let i = 0, k = Math.round(t * sr); i < d * 4 * sr && k + i < x.length; i++) x[k + i] += a * Math.sin(2 * Math.PI * f * i / sr) * Math.exp(-i / (d * sr)) + (click && i < 60 ? 0.4 * Math.sin(2 * Math.PI * 3000 * i / sr) : 0); };
  for (let t = t0; t < 89; t += bd) { add(t, 60, 0.25, 0.04, true); add(t + bd / 4, 55, 0.8, 0.04); }   // a bassline can out-punch the kick
  const an = analyse([x], sr, bpm), off = (an.first - t0) / bd; assert.ok(Math.abs(off - Math.round(off)) * bd < 0.006, `grid ${((off - Math.round(off)) * bd * 1000).toFixed(0)} ms off the kick`);
});

// By the engine's rules alone, and with the table, whose good places pull a little away from them: half or double the blend's length, and out somewhat later.
for (const book of [null, BOOK]) test(`personas: three hours each in the home lane keep to the researched numbers${book ? ', loosely with the table' : ''}`, async () => {
  for (const [id, style] of Object.entries(HOME)) {
    const P = PERSONA[id], runs = []; for (const seed of [1, 2, 3]) runs.push(await simulate({ persona: id, style, minutes: 60, seed, book }));   // one hour is a dozen mixes: one cut more or less would decide it
    const [mixes, tempo, picks] = ['mixes', 'tempo', 'picks'].map(k => runs.flatMap(r => r[k])), bl = med(mixes.filter(m => m.type === 'blend').map(m => m.L)), cut = mixes.filter(m => m.type === 'cut' && Math.abs(m.bpm / m.toBpm - 1) <= 0.0399).length / mixes.length, play = med(mixes.map(m => m.share)), bpm = tempo.map(x => x[1]);
    console.log(`# ${id.padEnd(11)} ${style.padEnd(6)} ${String(mixes.length).padStart(2)} mixes: blend ${bl} (${P.blend}), cuts ${cut.toFixed(2)}, play ${play.toFixed(2)} (${P.play}), ${Math.min(...bpm).toFixed(1)}-${Math.max(...bpm).toFixed(1)} BPM (${P.bpm.join('-')}), ${new Set(picks.map(p => p.id)).size} records`);
    for (const { picks } of runs) for (let i = 1; i < picks.length; i++) if (style !== 'mix') assert.ok(Math.abs(picks[i].energy - picks[i - 1].energy) <= 1, `${id}: energy ${picks[i - 1].id} -> ${picks[i].id}`);
    if (P.modes) continue;                                           // Dizzy has two sets of numbers; see the next test
    assert.ok(book ? bl >= P.blend / 2 && bl <= 2 * P.blend : bl === 16, `${id} blends ${bl}`); assert.equal(cut, 0, `${id} cuts between records it could blend`);   // (without the table a record is as good as a song of the listener's own: 16 bars)
    assert.ok(play >= P.play - 0.1 && play <= P.play + (book ? 0.3 : 0.1), `${id} play ${play}`);
    assert.ok(bpm.every(b => b >= P.bpm[0] - 0.01 && b <= P.bpm[1] + 0.01), `${id} tempo`);
  }
});

test('Dizzy: montage and immersion in "A mix"; in a chosen lane only after a key, and never out of it', async () => {
  const keys = [{ min: 10, key: 'UP' }, { min: 35, key: 'RIGHT' }], row = [], gaps = []; let inStyle = 0;   // a real record can outlast the 4 min after a key, so not every hour has one
  for (const [style, seed] of [['mix', 1], ['mix', 2], ['mix', 3], ['psy', 1], ['psy', 2], ['psy', 3]]) {
    const r = await simulate({ persona: 'dizzy', style, minutes: 60, seed, keys: style === 'psy' ? keys : [] }), tag = `${style} ${seed}`;
    const starts = r.events.filter(e => e.type === 'mode' && e.mode === 'montage').map(e => e.at / 60), far = r.mixes.filter(m => isFar(by(m.from), by(m.to)));
    for (const e of r.events.filter(e => e.type === 'mode')) { const m = r.mixes.find(m => near(m.at, e.at)); assert.equal(((m.fromBar - m.phrase) % 8 + 8) % 8, 0, `${tag}: switch on a phrase line`); }
    if (style === 'mix') for (let i = 1; i < starts.length; i++) gaps.push(starts[i] - starts[i - 1]), assert.ok(gaps.at(-1) >= 4 && gaps.at(-1) <= 12, `${tag}: montages ${(starts[i] - starts[i - 1]).toFixed(1)} min apart`);
    else { inStyle += starts.length; for (const s of starts) assert.ok(keys.some(k => s >= k.min && s <= k.min + 4.5), `${tag}: montage at ${s.toFixed(1)}`); }
    for (const m of r.mixes) {
      const [lo, hi] = m.play > 0.5 ? [0.6, 0.75] : [0.12, 0.2], ph = 8 / (m.bars - m.groove - 16), a = by(m.from), b = by(m.to), due = m.fromBar - (m.share - m.play) * (m.bars - m.groove - 16);
      if (!m.keyed && !a.beatless && !a.an.cues.breaks.some(([s, e]) => due > s - 17 && due < e + 1))   // (a mix due in a break, or too close before it, waits for its end) assert.ok(m.share >= lo - ph && m.share <= hi + ph, `${tag}: ${m.from} played ${m.share.toFixed(2)}`);
      if (!m.keyed) assert.notEqual(m.kind, 'one', `${tag}: he cuts to ${m.to}`);   // (an echo-out only where the tempos are over 4% apart)
      if (m.type === 'blend') assert.ok(Math.abs(m.bpm / m.toBpm - 1) <= 0.04, `${tag}: blend ${m.bpm} -> ${m.toBpm}`);
      if (m.type === 'cut') { const n = m.bar * 4; assert.ok(r.starts.some(s => near(s, m.at, 1e-6)) && Number.isInteger(n), `${tag}: cut on the downbeat`); }
    }
    if (style === 'mix') for (let i = 1; i < far.length; i++) assert.ok((far[i].at - far[i - 1].at) / 60 >= 20, `${tag}: far picks ${far[i - 1].at / 60} ${far[i].at / 60}`);
    if (style === 'psy') for (let i = 0; i < r.picks.length; i++) { assert.ok(inLane(by(r.picks[i].id), 'psy')); if (i) assert.ok(Math.abs(r.picks[i].energy - r.picks[i - 1].energy) <= 1); }
    const mt = r.mixes.filter(m => m.mode === 'montage'), im = r.mixes.filter(m => m.mode === 'immersion'), cut = l => (l.filter(m => m.type === 'cut').length / l.length).toFixed(2);
    row.push(`# ${tag}: ${mt.length} montage mixes (cuts ${cut(mt)}), ${im.length} immersion (cuts ${cut(im)}), all cuts ${cut(r.mixes)}, ${starts.length} montages, ${far.length} far picks`);
  }
  assert.ok(gaps.filter(g => g <= 10).length >= 0.8 * gaps.length, `montages apart: ${gaps}`); assert.ok(inStyle >= 1, 'no montage in a chosen lane in 3 hours'); console.log(row.join('\n'));
});
test('working mode: no montage, no cut on the one', async () => {
  const r = await simulate({ persona: 'dizzy', style: 'techno', minutes: 60, keys: [{ min: 10, key: 'UP' }, { min: 20, key: 'DOWN' }], pick: a => { a.eng.calm = true; return defaultPick(a); } });
  assert.ok(!r.events.some(e => e.type === 'mode') && !r.mixes.some(m => m.kind === 'one'), JSON.stringify(r.mixes.map(m => m.kind)));});

// ---- the table of prepared mixes (public/dj-mixes.json) ----
// An option in the bars of this record's own analysis (some records start a bar later at another sample rate), as the engine reads it.
const listed = (a, b) => BOOK.options(a.id, b.id).map(([o, i, L, v]) => [o - barOff(a), i - barOff(b), L, v]);
const noTable = BOOK.track('concrete') ? false : 'no table: npm run prep';
test('the table: an unasked blend is one of its mixes, the players are told exactly its bars, and no record leaves before it has made its point', { skip: noTable }, async () => {
  let n = 0, from = 0;
  for (const [persona, style] of Object.entries(HOME)) for (const calm of [true, false]) {
    const { mixes, players } = await simulate({ persona, style, minutes: 60, seed: 2, pick: a => { a.eng.calm = calm; return defaultPick(a); } });
    for (const m of mixes) {
      const a = by(m.from), b = by(m.to), tag = `${persona}${calm ? ', working' : ''}: ${m.from} > ${m.to}, ${m.type} at ${m.fromBar}`; if (a.beatless || b.beatless) continue;
      assert.ok(near(barAt(players, a, m.at - 1e-6), m.fromBar, 0.01) && near(barAt(players, b, m.at + 0.004), m.cueBar, 0.01), `${tag}: the players are at ${barAt(players, a, m.at)} and ${barAt(players, b, m.at)}, not ${m.cueBar}`);
      if (calm || !PERSONA[persona].modes) { const e = BOOK.track(m.from); assert.ok(!e || m.fromBar >= e.stay - barOff(a), `${tag}: stay is ${e?.stay}`); }   // (a montage doesn't wait for it)
      if (calm && m.score != null) { const p = mixes[mixes.indexOf(m) - 1], soon = (p?.cueBar ?? 0) + 0.45 * a.an.bars, e = BOOK.track(m.from), stay = e ? e.stay - barOff(a) : 0; assert.ok(m.fromBar >= soon || !listed(a, b).some(o => o[0] >= Math.max(soon, stay) && o[2] >= m.L && o[3] >= 55), `${tag}: left before 45% of it was heard`); }
      if (m.type === 'blend' && m.mode !== 'montage' && listed(a, b).length) { n++; if (m.score != null) { from++; assert.ok(listed(a, b).some(o => [m.fromBar, m.cueBar, m.L, m.score].every((v, i) => v === o[i])), `${tag} is not in the table`); } }
    }
  }
  console.log(`# table: ${from} of ${n} unasked blends between records it knows`); assert.ok(from >= 0.95 * n);
});
test('the table counts only if its bars are the ones measured here; a whole bar apart is the same grid', { skip: noTable }, async () => {
  const A = by('Pettra - Middle East'), B = by('Pettra - Jamil'), raw = JSON.parse(fs.readFileSync(new URL('../public/dj-mixes.json', import.meta.url))), e = raw.tracks[A.id], out = async book => { const d = await decks(A, B, { persona: 'kai', book }); d.run(30); const w = d.eng.where(30); return Math.round(w.bar + w.mixIn); };
  const rule = await out(null), table = await out(BOOK), shifted = (first, phrase) => openBook({ ...raw, tracks: { ...raw.tracks, [A.id]: { ...e, first, phrase } } }), bar = 240 / A.an.bpm; assert.notEqual(table, rule);
  assert.equal(await out(shifted(e.first + 0.2, e.phrase)), rule, 'another grid'); assert.equal(await out(shifted(e.first, e.phrase + 1)), rule, 'other phrases');
  assert.equal(await out(shifted(e.first + bar, e.phrase + 7)), table + 1, 'its bar 0 is bar 1 here');
});
test('NEXT: a blend, always: the table\'s best of up to 16 bars within 8 bars of the key, or 16, less a point per 8 bars of waiting; without one a phrase line with no break and the bass on, or the bass swap on the edge of a break, or the next one there is', { skip: noTable }, async () => {
  const n = { table: 0, line: 0 }; for (const [a, b] of [['Pettra - Middle East', 'Pettra - Jamil'], ['Cybered - Nobody', 'concrete'], ['Kay Grove - Night Walk', 'amber-lounge'], ['Pettra - Desert', 'Somnium - The Sequence']]) for (const at of [130, 150, 200]) {
    const d = await decks(by(a), by(b), { persona: 'kai', book: BOOK }); d.run(at); if (!d.eng.next) continue; const t = d.eng.where(at).bar; d.eng.request('blend'); const said = d.eng.where(at), due = Math.round(said.bar + said.mixIn); d.run(at + 80); const [e] = d.eng.events;
    const bar = 240 / by(a).an.bpm, all = listed(by(a), by(b)).filter(o => (o[0] - t) * bar >= 14 && o[0] <= t + 8 && o[2] <= 16), pts = o => o[3] - (o[0] - t) / 8;
    assert.ok(e?.keyed && e.type === 'blend' && e.L === 16 && e.fromBar - t <= 26 && e.fromBar === due, `${a}: at ${e.fromBar}, said ${due}, key at ${t}`); if (all.length) assert.ok(e.score != null && pts([e.fromBar, e.cueBar, e.L, e.score]) >= Math.max(...all.map(pts)) - 0.5, `${a} > ${b} from ${t}: ${[e.fromBar, e.cueBar, e.L, e.score]} of ${JSON.stringify(all)}`);
    n[e.score != null ? 'table' : 'line']++;
  }
  assert.ok(n.table && n.line, JSON.stringify(n));
});
test('3:13 of the psytrance video: Harder at bar 85 of Sunrise Ritual is answered with a 16-bar blend at the next phrase, not a cut', { skip: noTable }, async () => {
  const d = await decks(by('sunrise-ritual'), by('quartz-engine'), { persona: 'kai', book: BOOK }), bar = 240 / by('sunrise-ritual').an.bpm; d.run(85 * bar); d.eng.request('blend'); d.run(130 * bar); const [e] = d.eng.events;
  assert.deepEqual([e.type, e.kind, e.L, e.keyed, e.fromBar], ['blend', 'blend', 16, true, 92]);
});
test('an echo-out, for a key and for no key, finds its hands on a phrase line and does not slide to the record\'s end', async () => {
  for (const key of [true, false]) for (const [a, b] of [['concrete', 'golden-spiral'], ['golden-spiral', 'hyperspace'], ['undertow', 'mantra']]) {
    const d = await decks(by(a), by(b), { persona: 'otto' }), an = by(a).an, tag = `${a} > ${b}`; if (key) { d.run(60); d.eng.request('blend'); } d.run(an.bars * 240 / an.bpm); const [e] = d.eng.events, bar = 240 / e.bpm;
    assert.equal(e.kind, 'echo', tag); assert.ok((e.fromBar - an.phrase) % 8 === 0 && e.fromBar < an.bars - 12, `${tag}: at ${e.fromBar} of ${an.bars}`); if (key) assert.ok(e.at - 60 < 26 * bar, `${tag}: ${e.at - 60} s after the key`);
    assert.ok(d.moves.some(m => m.deck === 0 && m.what === 'filter' && m.to === 0.45 && m.hand != null && m.at < e.at - bar), `${tag}: the high-pass`);
  }
});
test('two knobs that trade a band add up to a steady level, all the way', () => {
  const params = [], P = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 48000 : P), set: () => true, apply: () => P }), ctx = new Proxy({}, { get: (_, k) => (k === 'createGain' ? () => { const p = { pts: [], setValueAtTime(v, t) { p.pts.push([t, v]); }, linearRampToValueAtTime(v, t) { p.pts.push([t, v]); } }; params.push(p); return { gain: p, connect: n => n }; } : k === 'sampleRate' ? 48000 : k === 'currentTime' ? 0 : () => P) });
  const turn = (from, to) => { params.length = 0; const ch = createChannel(ctx, P); ch.eq(1, to, 10, 7, from); return params.find(p => p.pts.length).pts; }, at = (l, t) => { const i = Math.max(1, l.findIndex(p => p[0] >= t - 1e-9)), [t0, a] = l[i - 1], [t1, b] = l[i]; return a + (b - a) * (t - t0) / (t1 - t0); };
  for (const low of [-8, -10, -26]) { const up = turn(low, 0), down = turn(0, low), sum = t => 10 * Math.log10(at(up, t) ** 2 + at(down, t) ** 2); for (let t = 10; t <= 17; t += 0.05) assert.ok(Math.abs(sum(t) - sum(10)) < 0.5, `${low} dB, ${((t - 10) / 7).toFixed(2)} of the way: ${sum(t) - sum(10)}`); }
});
test('"keep it up": the exit moves past the next break, 32 bars at least, a planned mix is taken back, and a record that can give no more keeps its exit', async () => {
  const flat = new Float32Array(320).fill(1), A = { ...by('concrete'), id: 'long', an: { ...by('concrete').an, bars: 320, phrase: 0, groove: 0, dur: 999, energy: flat, low: flat, bass: flat, loud: undefined, mid: undefined, cues: { intro: 0, groove: 0, breaks: [[60, 76], [184, 200]], breakStart: 60, breakLen: 16, drop: 76, fills: [], outro: 320 } } }, d = await decks(A, by('mantra'), { persona: 'otto', book: BOOK }), due = t => { const w = d.eng.where(t); return Math.round(w.bar + w.mixIn); }, brk = b => A.an.cues.breaks.find(([, e]) => e > b)?.[1] ?? 0; let t = 60;
  d.run(t); const outs = [due(t)]; d.eng.request('stay'); outs.push(due(t)); assert.ok(outs[1] >= Math.max(outs[0] + 32, brk(outs[0])), `${outs}`);
  while (!d.eng.plan(t)) d.run(t += 1); assert.equal(Math.round(d.eng.where(t).bar + d.eng.plan(t).bars), outs[1]); d.eng.request('stay'); outs.push(due(t)); assert.ok(outs[2] > outs[1] && !d.eng.plan(t), `${outs}: the planned mix is off`);
  for (let i = 0; i < 12; i++) { d.eng.request('stay'); assert.ok(due(t) >= outs.at(-1), `${outs} then ${due(t)}`); outs.push(due(t)); }
  assert.equal(outs.at(-1), outs.at(-2)); d.run(640); assert.equal(d.eng.events[0].fromBar, outs.at(-1)); assert.ok(outs.at(-1) > A.an.bars - 60, `${outs} of ${A.an.bars}`);
});
test('every mix lands as loud as the record before it (K-weighted, bar against bar): the trim takes out a step over 0.5 dB, within -2 and +1.5, and drifts back in steps of half a dB', async () => {
  const dB = v => 20 * Math.log10(v), loud = (t, b, n) => { const e = t.an.lk.slice(b, b + n); return dB(t.trim) + 10 * Math.log10(e.reduce((s, v) => s + v * v, 0) / e.length); }, n = { cut: 0, blend: 0 }, left = [];
  for (const [persona, style] of [['nova', 'techno'], ['kai', 'psy'], ['sol', 'house'], ['dizzy', 'mix']]) for (const seed of [2, 3, 4]) { const { mixes, moves } = await simulate({ persona, style, minutes: 120, seed }); mixes.forEach((m, i) => {
    const a = by(m.from), b = by(m.to), bar = 240 / m.bpm, end = m.at + m.L * bar, tb = Math.round(m.fromBar), [out, inn, k] = m.type === 'cut' ? [tb, m.cueBar, 2] : [a.an.cues.breaks.find(([s, e]) => tb > s && tb <= e)?.[0] ?? tb, m.cueBar + m.L, 8]; if (!(m.type in n)) return;
    const step = loud(b, inn, k) - loud(a, out - k, k), back = moves.filter(x => x.what === 'trim' && x.phase === 'tidy' && x.at > m.at && x.at < end + 30 * bar); if (Math.abs(step) < 0.9 || (mixes[i - 1]?.at ?? -1e9) > m.at - 45 * bar || (mixes[i + 1]?.at ?? 7200) < end + 35 * bar) return;
    n[m.type]++; const got = back[0].from - dB(b.trim); assert.ok(near(got, -Math.max(-1.5, Math.min(2, step)), 0.3) && near(back.at(-1).to, dB(b.trim), 1e-6), `${m.type} ${m.from} > ${m.to}: ${step.toFixed(1)} dB, trim off by ${got.toFixed(2)}`); left.push(Math.abs(step + got));
    if (back.length > 1 && m.type === 'blend') { for (const x of back) assert.ok(Math.abs(x.to - x.from) <= 0.5 + 1e-9); assert.ok((back.at(-1).at - back[0].at) / bar > (back.length - 1) * 2, `${back.length} steps in ${((back.at(-1).at - back[0].at) / bar).toFixed(1)} bars`); }
  }); } console.log(`# level steps taken out: ${JSON.stringify(n)}`); assert.ok(n.blend >= 3, JSON.stringify(n));
});

// ---- never silent, fast answers, a real ending ----
const sounds = (eng, t) => eng.decks(t).some(x => x.playing && x.fader > 0.3 && x.pos >= -0.1 && x.pos < x.dur), clip = (t, bars) => { const { an } = t; return { ...t, an: { ...an, bars, dur: an.first + bars * 240 / an.bpm, energy: an.energy.slice(0, bars), lk: an.lk.slice(0, bars), low: an.low.slice(0, bars), bass: an.bass.slice(0, bars), cues: { intro: 0, groove: an.groove, breaks: [], breakStart: null, breakLen: 0, drop: null, fills: [], outro: bars } } }; };
// Judged by the faders and the players: 15 minutes of a SKIP or a ↓ with a second key 0.2 to 3 s later, records that take up to 1.5 s to load. Seeds 16 and 96 went
// silent for 14 and 17 s before cancel() took a mix back whole.
test('never silent: a second key while the hands are on the first one\'s cut, or a key at the very start; and nothing old keeps running under the mix', async () => {
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise(ok => setImmediate(ok)); }, go = async (persona, rnd, len, key) => {
    const { ctx, clock, P } = fakeContext(), waits = [], all = C.filter(t => t.lanes?.techno && !t.beatless).map(t => ({ ...t, buffer: P })), any = l => l[Math.floor(rnd() * l.length)];
    const eng = await createDecks(ctx, { persona, book: BOOK, rnd, load: () => new Promise(ok => waits.push([clock.t + rnd() * 1.5, ok])) }), pick = () => { eng.cue(any(all.filter(t => t !== eng.lead && t !== eng.next && Math.abs(t.bpm / eng.lead.bpm - 1) < 0.06))); };
    await eng.start({ ...any(all) }); pick(); let two = false, lead = eng.lead, quiet = 0, worst = 0, due = key ? key[0] : 5;
    for (; clock.t < len; clock.t += 0.1) {
      eng.run(clock.t + 1.2); for (let i = 0; i < waits.length;) if (waits[i][0] <= clock.t) { waits.splice(i, 1)[0][1](P); await flush(); } else i++; await null;
      if (clock.t >= due) { two = !two; due = key ? Infinity : clock.t + (two ? 0.2 + 3 * rnd() : 9 + 4 * rnd()); if (!eng.mixing) pick(); eng.request(key ? key[1] : any(two ? ['cut', 'quick'] : ['cut', 'quick', 'blend'])); }
      if (eng.lead !== lead) { lead = eng.lead; pick(); } quiet = clock.t < 2.5 || sounds(eng, clock.t) ? 0 : quiet + 0.1; worst = Math.max(worst, quiet);
    }
    return [worst, clock.players.filter(p => p.end == null).length];
  };
  for (const at of [0, 0.1, 0.25]) for (const k of ['cut', 'quick']) assert.ok((await go('general', lcg(1), 12, [at, k]))[0] < 1, `${k} ${at} s after the start`);
  for (const seed of [16, 96, 1, 2, 3, 4, 5, 6]) { const [worst, running] = await go(['general', 'nova', 'otto', 'dizzy'][seed % 4], lcg(seed * 77), 900); assert.ok(worst < 1.5, `seed ${seed}: ${worst.toFixed(1)} s of silence`); assert.ok(running <= 2, `${running} players running`); }
});
test('a file that starts with silence opens the set on its first bar with sound', async () => {
  const { ctx, clock, P } = fakeContext(), t = by('concrete'), eng = await createDecks(ctx, { rnd: lcg(1), load: async () => P }), an = { ...t.an, energy: t.an.energy.map((v, b) => (b < 2 ? 0 : v)) }; await eng.start({ ...t, an, buffer: P });
  assert.ok(near(clock.players[0].offset, an.first + 2 * 240 / an.bpm, 0.01), `${clock.players[0].offset} s`); eng.run(clock.t = 6); assert.ok(near(eng.where(6).bar, 2 + 4.8 * an.bpm / 240, 0.05));
});
test('never silent: the page held past the record\'s end, and a next record that never loads', async () => {
  for (const cued of [true, false]) {                                // the clock jumps past the end; the music is back at once, mixes on and takes a key
    const { ctx, clock, P } = fakeContext(), eng = await createDecks(ctx, { rnd: lcg(9), load: () => new Promise(() => {}) }); await eng.start({ ...clip(by('concrete'), 60), buffer: P }); if (cued) await eng.cue({ ...by('warehouse-lights'), buffer: P }); else eng.cue({ ...by('acid-rain') });
    const run = to => { for (; clock.t < to; clock.t += 0.25) eng.run(clock.t + 1.2); }; run(30); clock.t = 400; run(410); assert.ok(sounds(eng, 409), `next ${cued ? 'loaded' : 'hanging'}: silent after the page was held up`);
    if (cued) { if (!eng.events.length) eng.request('cut'); run(430); assert.equal(eng.events[0]?.to, 'warehouse-lights'); assert.ok(sounds(eng, 429)); }
  }
  let went = 0; for (const [a, b] of [['concrete', 'warehouse-lights'], ['undertow', 'concrete'], ['acid-rain', 'pressure']]) for (const bars of [57, 59, 60, 62]) {   // right after a mix the hands are busy, and one refused jump back at the last line used to end the set
    const { ctx, clock, P } = fakeContext(), moves = [], eng = await createDecks(ctx, { rnd: lcg(9), onMove: m => moves.push(m), load: () => new Promise(() => {}) }); await eng.start({ ...clip(by(a), bars), buffer: P }); await eng.cue({ ...clip(by(b), bars), buffer: P }); let t0 = 0;
    for (; clock.t < 600; clock.t += 0.25) { eng.run(clock.t + 1.2); if (eng.events.length && !t0) { t0 = clock.t; } if (t0 && !eng.mixing && !eng.next) eng.cue({ ...by('mycelium') }); if (clock.t > 2) assert.ok(sounds(eng, clock.t), `${a} > ${b}, ${bars} bars: silent at ${clock.t}`); }
    went += moves.filter(m => m.what === 'jump').length;
  }
  assert.ok(went > 20, `${went} jumps back`);
});
test('the last jump back is made even when the hands have no time for it, on a phrase line', async () => {
  const was = { ...FITTS }, { ctx, clock, P } = fakeContext(), moves = [], rec = clip(by('warehouse-lights'), 60), eng = await createDecks(ctx, { rnd: lcg(9), onMove: m => moves.push(m) }); await eng.start({ ...rec, buffer: P });
  try { FITTS.urgent = FITTS.relaxed = [30, 0]; for (; clock.t < 300; clock.t += 0.25) { eng.run(clock.t + 1.2); if (clock.t > 2) assert.ok(sounds(eng, clock.t), `silent at ${clock.t}`); } } finally { Object.assign(FITTS, was); }
  const j = moves.filter(m => m.what === 'jump'); assert.ok(j.length >= 3); for (const m of j) assert.ok(near(eng.beat(m.at + 0.3).pos % 32, 0, 0.01) || near(eng.beat(m.at + 0.3).pos % 32, 32, 0.01), `back at beat ${eng.beat(m.at + 0.3).pos}`);
});
test('stop() while the first record loads: nothing plays, then or later; and a second stop is harmless', async () => {
  const { ctx, clock, P } = fakeContext(); let give; const eng = await createDecks(ctx, { load: () => new Promise(r => { give = r; }) }), rec = { ...by('concrete') }, on = eng.start(rec); await null; eng.stop(4); give(P); await on;
  eng.run(20); assert.deepEqual([clock.starts.length, eng.lead, rec.buffer], [0, null, null]); eng.stop();
});
test('seconds from a key to the new bass and to the old record gone', async () => {
  const lim = { RIGHT: [30, 45], DOWN: [13, 20], SKIP: [4, 4] };         // medians
  for (const [key, [bass, gone]] of Object.entries(lim)) {
    const rows = [];
    for (const [persona, style] of [['otto', 'techno'], ['nova', 'techno'], ['elio', 'trance'], ['kai', 'psy'], ['sol', 'house']]) {
      const at = [], keys = Array.from({ length: 11 }, (_, i) => ({ min: 3.3 + 5.17 * i, key })), { mixes, moves } = await simulate({ persona, style, minutes: 60, seed: 3, keys, pick: a => { if (a.key) at.push(a.minute * 60); return a.key && a.eng.next || defaultPick(a); } });   // the record on the deck is the answer
      for (const t of at) {
        const i = mixes.findIndex(m => m.at > t), e = mixes[i], p = mixes[i - 1]; if (!e || (p && t < p.at + (p.L || 1) * 240 / p.bpm + 8)) continue;   // (a key during a mix, or right after one, is another matter)
        const b = moves.find(m => m.what === 'play' && m.to && near(m.at, e.at - 0.05, 0.01)).deck, low = moves.find(m => m.what === 'eq0' && m.deck === b && m.to >= 0 && m.phase === 'mix' && m.at > e.at - 0.5 && m.at < e.at + 80), out = moves.find(m => m.what === 'fader' && m.deck !== b && m.to === 0 && m.at > e.at - 0.1);
        rows.push([(e.type === 'cut' ? e.at : low.at + low.dur) - t, out.at + out.dur - t]);
      }
    }
    const m = [0, 1].map(k => med(rows.map(r => r[k]))); console.log(`# ${key}: ${rows.length} keys, new bass after ${m[0].toFixed(1)} s, old record gone after ${m[1].toFixed(1)} s (medians)`);
    assert.ok(rows.length > 25 && m[0] <= bass && m[1] <= gone, `${key}: ${m}`);
  }
});
test('↓ is answered at any tempo, 118 to 178 BPM: under 2 s a bar the hand still gets from the old mids to the new low', async () => {
  const all = C.filter(t => !t.beatless && t.an.bars > 150).sort((a, b) => a.an.bpm - b.an.bpm); let n = 0;
  for (let i = 0; i + 1 < all.length; i += 5) {
    const [a, b] = [all[i], all[i + 1]]; if (Math.abs(b.an.bpm / a.an.bpm - 1) > 0.03) continue; const { ctx, clock, P } = fakeContext(), eng = await createDecks(ctx, { rnd: lcg(i), book: BOOK, load: async () => P });
    const run = to => { for (; clock.t < to; clock.t += 0.25) eng.run(clock.t + 1.2); }; await eng.start({ ...a }); await eng.cue({ ...b }); run(41 + i % 7); if (eng.mixing || eng.plan()) continue;
    const t = clock.t; eng.request('quick'); run(t + 16); n++; assert.ok(eng.events.length && eng.events[0].at - t < 14, `${a.id} (${a.an.bpm}) > ${b.id}: ${eng.events[0]?.at - t} s`);
  } assert.ok(n > 15, n);
});
test('the desk is the listener\'s, and nothing a called-off mix or low kill began stays on it', async () => {
  const on = async (a, b, persona, seed = 5) => { const { ctx, clock, P } = fakeContext(), eng = await createDecks(ctx, { persona, rnd: lcg(seed), book: BOOK, load: async () => P }), run = to => { for (; clock.t < to; clock.t += 0.25) eng.run(clock.t + 1.2); }; await eng.start({ ...by(a) }); await eng.cue({ ...by(b) }); return { eng, clock, run }; };
  { const { eng, clock, run } = await on('concrete', 'warehouse-lights', 'nova'); run(30); eng.filter(0.4); run(36); assert.ok(near(eng.decks(clock.t)[0].filter, 0.4, 0.01), 'the slider holds a high-pass'); }
  let echo = 0; for (let d = 1; d <= 6; d += 0.5) { const { eng, clock, run } = await on('concrete', 'golden-spiral', 'otto', 3); run(60); eng.request('blend'); while (eng.plan()?.kind !== 'echo' && clock.t < 120) run(clock.t + 0.25);
    run(clock.t + eng.plan().bars * 240 / eng.beat(clock.t).bpm - d); if (eng.mixing) continue; const p = eng.cue({ ...by('undertow') }); eng.request('blend'); await p; let thin = 0;
    for (let i = 0; i < 80 && !eng.events.length; i++) { run(clock.t + 0.25); if (eng.decks(clock.t)[0].filter > 0.3) thin += 0.25; } echo++; assert.ok(thin <= 3.5, `key ${d} s before the echo: thin for ${thin} s`); } assert.ok(echo > 5, echo);
  let kills = 0; for (let seed = 1; seed < 40 && kills < 8; seed++) { const { eng, clock, run } = await on('concrete', 'warehouse-lights', 'bodo', seed); let k; while (clock.t < 150 && !k && !eng.mixing) { run(clock.t + 0.25); k = eng.moves(clock.t).find(m => m.phase === 'fx' && m.what === 'eq0' && m.to < -20 && m.at > 0 && m.at <= 1); }
    if (!k || eng.mixing) continue; kills++; eng.request('blend'); let low = 0; for (let i = 0; i < 80 && !eng.events.length; i++) { run(clock.t + 0.25); if (eng.decks(clock.t)[0].eq[0] < -20) low += 0.25; } assert.ok(low <= 9, `seed ${seed}: no bass for ${low} s`); } assert.ok(kills >= 5, kills);
});
test('hollow parts: a blend lands where the new record has all the bands of its groove', async () => {
  const land = async (a, b, kind) => { const { ctx, clock, P } = fakeContext(), eng = await createDecks(ctx, { rnd: lcg(4), load: async () => P }), run = to => { for (; clock.t < to; clock.t += 0.25) eng.run(clock.t + 1.2); }; await eng.start({ ...by(a) }); await eng.cue({ ...by(b) }); run(60); eng.request(kind); run(110); return eng.events[0]; };
  const m = await land('tidewater', 'Luftschmiede - Radius (Syntech Vedeneev Remix)', 'blend'), { an } = by('Luftschmiede - Radius (Syntech Vedeneev Remix)'), own = [...Array(an.bars).keys()].map(b => an.bands[4 * b + 2]).sort((x, y) => x - y)[Math.floor(0.7 * an.bars)], at = an.bands.filter((_, i) => i % 4 === 2).slice(m.cueBar + m.L, m.cueBar + m.L + 8);
  assert.ok(76.5 * (own - med(at)) < 8, `the mids are ${(76.5 * (own - med(at))).toFixed(1)} dB down on bar ${m.cueBar + m.L}`);
});
test('the closing record: the next one in is the last, plays 64 to 96 bars or to its outro, and ends on a phrase line on the echo; then onEnd, once', async () => {
  const seen = { brk: 0, outro: 0, loud: 0 };
  for (const [a, b, bars] of [['concrete', 'warehouse-lights'], ['Pettra - Middle East', 'Pettra - Jamil'], ['mantra', 'forest-spiral'], ['concrete', 'undertow', 62]]) for (const when of ['cued', 'before the cue', 'in the mix']) {
    const { ctx, clock, P } = fakeContext(), moves = [], buf = t => ({ ...t, buffer: P }), tag = `${a} > ${b}, ${when}`; let ends = 0, late = 0, at = 0;
    const eng = await createDecks(ctx, { rnd: lcg(9), book: BOOK, onMove: m => moves.push(m), onEnd: () => { ends++; at = clock.t; }, onTrack: () => { late++; eng.cue(buf(by('acid-rain'))); } }), run = async (to, f = () => {}) => { for (; clock.t < to && !f(); clock.t += 0.25) { eng.run(clock.t + 1.2); await null; } }, coming = bars ? clip(by(b), bars) : by(b), loud = when === 'in the mix' && BOOK.track(b).e > 6.5, final = loud ? by('acid-rain') : coming;   // a loud one on its way in lands first, and the one after it closes
    await eng.start(buf(by(a))); assert.equal(eng.closing, false); if (when !== 'before the cue') await eng.cue(buf(coming)); await run(60);
    if (when === 'in the mix') { eng.request('blend'); await run(200, () => eng.mixing); } eng.last(); eng.last(); assert.equal(eng.closing, true); if (when === 'before the cue') { await run(70); await eng.cue(buf(coming)); }
    await run(900, () => ends); assert.equal(ends, 1, `${tag}: no end`); assert.deepEqual([eng.events.length, eng.events.at(-1).to, eng.next, late, eng.final], [1 + loud, final.id, null, 1 + loud, true], tag); seen.loud += loud;
    const e = eng.events.at(-1), { an } = final, low = moves.find(m => m.what === 'filter' && m.to < 0), out = moves.findLast(m => m.what === 'fader' && m.to === 0), bar = 240 / eng.beat(low.at).bpm, B0 = e.cueBar + (low.at - e.at) / bar, alone = Math.round(B0) - e.cueBar - e.L;
    assert.ok(near((B0 - an.phrase) % 8, 0, 0.05) || near((B0 - an.phrase) % 8, 8, 0.05), `${tag}: the ending starts on bar ${B0}`); assert.ok(alone <= 97 && (alone >= 63 || an.cues.outro - B0 < 8 || an.bars - B0 < 17), `${tag}: ${alone} bars alone, outro at ${an.cues.outro} of ${an.bars}`);
    seen.brk += an.cues.breaks.some(([s]) => Math.abs(s - B0) < 4.5); seen.outro += alone < 63;
    assert.ok(near((out.at - low.at) / bar, 8, 0.4) && moves.some(m => m.what === 'echo' && m.to > 0 && m.tail && m.at < out.at) && moves.some(m => m.what === 'eq0' && m.to === -26 && m.at > low.at), `${tag}: ${(out.at - low.at) / bar} bars`); assert.ok(at - out.at > 3 && at - out.at < 6, `${tag}: onEnd ${at - out.at} s after the last note`);
  }
  console.log(`# endings: ${JSON.stringify(seen)}`); assert.ok(seen.brk && seen.outro && seen.loud);
});
test('a key on the closing record brings its ending forward', async () => {
  const d = await decks(by('concrete'), by('warehouse-lights')); d.run(20); d.eng.last(); let t = 20; while (!d.eng.events.length || d.eng.mixing) d.run(t += 1); d.run(t += 4); const far = d.eng.where(t).mixIn; d.eng.request('cut'); d.run(t += 3); assert.ok(far > 50 && d.eng.where(t).mixIn < 12, `${far}, ${d.eng.where(t).mixIn}`);
});

test('both screens show the same place in the bar all through a mix, however long the silence before a record\'s first beat', async () => {
  const d = await decks(by('concrete'), by('warehouse-lights'), { persona: 'otto' }); d.run(20); d.eng.request('blend'); d.run(60); const [e] = d.eng.events, place = x => (x.pos - x.first) * x.bpm / 60;
  for (let t = e.at + 0.1; t < e.at + 20; t += 0.73) { const [a, b] = d.eng.decks(t).map(place), off = ((a - b) % 4 + 4) % 4; assert.ok(Math.min(off, 4 - off) < 0.02, `${off} beats apart`); }
});
