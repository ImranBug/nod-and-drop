// Decks 3 and 4 (dj-layers.js) on a fake clock, with made-up clips over the real crate as prep measured it (dj-records.json: nothing is decoded or rendered).
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { createDecks, PERSONA, GENRES, B } from '../public/dj-engine.js'; import { createLayers } from '../public/dj-layers.js'; import { dress } from '../public/dj-mixes.js'; import { ends } from '../public/dj-hands.js'; import { crateList } from '../crate.mjs';
import { defaultPick, inLane, fakeContext, lcg, BOOK } from './set-sim.mjs';

console.warn = () => {};
const CRATE = crateList().map(t => ({ ...t, bpm: t.measured?.bpm || t.bpm }));
dress(CRATE, JSON.parse(fs.readFileSync(new URL('../public/dj-records.json', import.meta.url), 'utf8'))); for (const t of CRATE) if (t.an) Object.assign(t, { bpm: t.an.bpm, point: { ...(GENRES[t.genre] || GENRES.Techno), ...t.tweak, bpm: B(t.an.bpm) } });
assert.ok(CRATE.every(t => t.an), 'npm run prep has to have run'); const C = CRATE, near = (a, b, d = 1e-6) => Math.abs(a - b) <= d;

// The table: loops every 3 BPM, a melody from every other record, three voices. Each fits the records near it in tempo, over three in four of their lines outside a break and the 8 bars after it.
const TABLE = (() => {
  const r = lcg(77), clips = {}, fits = {}, beat = C.filter(t => !t.beatless), clip = (id, deck, kind, word, bpm, from) => { clips[id] = { file: `loops/${id}.flac`, deck, kind, word, bpm, from }; };
  for (let b = 116; b < 150; b += 3) for (const k of [1, 2]) clip(`perc-${b}-${k}`, 3, 'perc', k > 1 ? 'Drums' : 'Shaker', b, 'made-up');
  beat.forEach((t, i) => i % 2 || clip(`hook-${t.id}`, 4, 'hook', 'Melody', t.an.bpm, t.id)); for (const b of [122, 126, 130]) clip(`voice-${b}`, 4, 'voice', 'Voice', b, 'made-up');
  for (const t of beat) {
    const { an } = t, ok = {}; for (const [id, c] of Object.entries(clips)) {
      if (c.from === t.id || Math.abs(an.bpm / c.bpm - 1) > (c.deck === 3 ? 0.03 : 0.012)) continue; const at = [];
      for (let b = an.phrase; b + 8 <= an.bars; b += 4) if (!an.cues.breaks.some(([s, e]) => b < e + 8 && b + 8 > s) && r() < (c.deck === 3 ? 0.95 : 0.6)) at.push(b); if (at.length) ok[id] = { g: +(0.3 + 0.4 * r()).toFixed(3), at };
    }
    fits[t.id] = { first: an.first, bars: an.bars, clips: ok };
  }
  return { v: 1, clips, fits };
})(), IDS = Object.keys(TABLE.clips);

// What decks 3 and 4 hear of the page: a clock and players that write down what they are told. A clip's samples say which clip and which of its bars they are.
function ear(clock) {
  const out = []; return { out, ctx: { get currentTime() { return clock.t; }, createBuffer(n, len, sr) { const x = Array.from({ length: n }, () => new Float32Array(len)); return { numberOfChannels: n, length: len, sampleRate: sr, getChannelData: c => x[c] }; },
    createGain() { const g = { pts: [], gain: { setValueAtTime(v, t) { g.pts.push([t, v]); }, linearRampToValueAtTime(v, t) { g.pts.push([t, v]); } }, connect: to => { g.to = to; return to; }, disconnect() {} }; return g; },
    createBufferSource() { const p = { rates: [], playbackRate: { value: 1, setValueAtTime(v, t) { p.rates.push([t, v]); } }, connect: g => (p.g = g), disconnect() {}, start(at, from) { const x = p.buffer.getChannelData(0)[40]; out.push(Object.assign(p, { at, from, id: IDS[Math.floor(x)], bar: Math.round((x % 1) * 10) })); }, stop(t) { p.end = t; } }; return p; } } };
}
const load = async c => { const sr = 1000, bar = 240 / c.bpm * sr, n = Math.round(8 * bar + 0.03 * sr), x = Float32Array.from({ length: n }, (_, i) => IDS.indexOf(c.id) + Math.min(7, Math.floor(i / bar)) / 10); return { sampleRate: sr, numberOfChannels: 1, length: n, getChannelData: () => x }; };

// A set as the page plays it, with real onBar calls. key(state) may press one at every half second; after(state) looks on.
async function play({ seed = 1, persona = 'otto', style = 'techno', minutes = 60, on = true, table = TABLE, key = () => null, after = () => {}, loader = load } = {}) {
  const all = C.map(t => ({ ...t })), rnd = lcg(seed * 7919 + 17), { ctx, clock, P } = fakeContext(), moves = [], played = [], state = { n: 0, farAt: -Infinity }, E = ear(clock), pool = all.filter(t => inLane(t, style)); let layers = null, due = false; for (const t of all) t.buffer = P;
  const eng = await createDecks(ctx, { persona, rnd, book: BOOK, load: async () => P, onMove: m => moves.push(m), onTrack: () => { due = true; }, onBar: (bar, T) => layers?.bar(bar, T) });
  if (on) layers = createLayers(E.ctx, eng, table, { load: loader, rnd: lcg(seed + 99) });
  const S = { eng, layers, clock, moves, played, players: E.out, all, leads: [] };
  const choose = async k => { const lead = eng.lead; if (!lead || eng.mixing) return; const t = defaultPick({ crate: all, lane: pool, lead, style, persona, minute: clock.t / 60, played, key: k, rnd, eng, state }); if (t && t !== eng.next) await eng.cue(t); };
  const fits = pool.filter(t => t.bpm >= PERSONA[persona].bpm[0] && t.bpm <= PERSONA[persona].bpm[1]), first = (fits.length ? fits : pool).sort((a, b) => a.energy - b.energy || a.bpm - b.bpm)[0];
  await eng.start(first); played.push({ id: first.id, genre: first.genre, min: 0 }); await choose(null);
  for (let t = 0, seen = 0; t <= minutes * 60; t += 0.5) {
    clock.t = t; const k = key(S);
    if (k === 'STAY' || k === 'EXTEND') eng.request(k.toLowerCase()); else if (k) { await choose(k); eng.request({ NEXT: 'blend', SHORT: 'short', DOWN: 'quick', SKIP: 'cut' }[k]); }
    eng.run(t + 1.2); await null; if (due) { due = false; await choose(null); }
    for (; seen < eng.events.length; seen++) if (eng.events[seen].to) { const x = all.find(x => x.id === eng.events[seen].to); played.push({ id: x.id, genre: x.genre, min: t / 60 }); }
    after(S);
  }
  return S;
}
const SETS = [['otto', 'techno'], ['general', 'house'], ['sol', 'melodic'], ['bodo', 'techno'], ['dizzy', 'psy']].filter(([p]) => PERSONA[p]);
const text = S => JSON.stringify([S.eng.events, S.moves.map(({ track, ...m }) => ({ ...m, track: track?.id }))]);

test('the two records are mixed the same, to the last digit, with decks 3 and 4 on and off', async () => {
  for (let seed = 1; seed <= 5; seed++) {
    const [persona, style] = SETS[seed % SETS.length], [off, on] = [await play({ seed, persona, style, on: false }), await play({ seed, persona, style, after: S => { S.layers.decks(S.clock.t); S.layers.moves(S.clock.t); S.layers.says(S.clock.t); } })], a = text(off), b = text(on);
    assert.ok(a === b, `seed ${seed}, ${persona}: differs at ${[...a].findIndex((c, i) => c !== b[i])}`); assert.ok(off.eng.events.length > 5 && off.moves.length > 100);
    console.log(`# seed ${seed} ${persona} ${style}: ${on.eng.events.length} events and ${on.moves.length} moves the same; ${on.players.length} bars of layers, ${on.layers.visits.length} visits`);
  }
});

// What must hold for every set, keys or not: whole bars, one after the other, on the engine's own clock, and never without an end.
function sane(S, tag) {
  const { timeAt, input } = S.eng.aux;
  for (const p of S.players) {
    assert.ok(p.end > p.at && p.end - p.at < 240 / 100 + 0.02, `${tag}: a player without an end`); assert.equal(p.from, 0); assert.equal(p.g.to, input);
    const pts = p.g.pts; assert.ok(pts.length === 4 && pts[0][1] === 0 && pts[3][1] === 0 && pts.every(([t, v], i) => v >= 0 && v < 1 && (!i || t > pts[i - 1][0])), `${tag}: gain ${pts}`); assert.ok(p.end >= pts[3][0]);
    assert.ok([p.playbackRate.value, ...p.rates.map(r => r[1])].every(r => Math.abs(r - 1) <= 0.04 + 1e-9), `${tag}: ${p.id} at ${p.playbackRate.value}`);
  }
  for (const v of S.layers.visits) {
    const end = Math.min(v.to, v.cut ?? Infinity), bars = S.players.filter(p => p.id === v.id && p.at > timeAt(v.from) - 0.1 && p.at < timeAt(end) - 0.1).sort((a, b) => a.at - b.at);
    if (S.clock.t + 1 > timeAt(end)) assert.equal(bars.length, (end - v.from) / 4, `${tag}: ${v.why} ${v.id}`);
    if (v.up && bars.length > 4) for (const [i, dB] of [-24, -18, -12, -6, 0].entries()) if (!v.soft) assert.ok(near(20 * Math.log10(bars[i].g.pts[1][1] / v.g), dB, 1e-6), `${tag}: ${v.why} comes up wrong`);
    bars.forEach((p, i) => { assert.equal(p.bar, i % 8); if (i) { assert.ok(near(p.at, bars[i - 1].g.pts[2][0], 0.004), `${tag}: a hole of ${p.at - bars[i - 1].g.pts[2][0]} s`); assert.ok(20 * Math.log10(p.g.pts[1][1] / bars[i - 1].g.pts[2][1]) < 0.01 && 20 * Math.log10(p.g.pts[1][1] / bars[i - 1].g.pts[2][1]) > -0.01, `${tag}: ${v.why} jumps in level`); } });
  }
}

test('every key at a random moment: nothing of decks 3 and 4 outlives a cut, and all but a new glue is gone 2 bars after the other keys', async () => {
  const n = {}, r = lcg(5); let sounding = 0, total = 0;
  for (let i = 0; total < 600; i++) {
    const [persona, style] = SETS[i % SETS.length], presses = []; let at = 200 + r() * 300;
    const S = await play({ seed: 20 + i, persona, style, minutes: 60, key: S => {
      const t = S.clock.t, on = S.layers.decks(t).some(d => d.playing || d.armed); if (t < at || (!(on && (i % 2 || S.eng.aux.mix)) && t < at + 150)) return null;   // (most of them while a layer sounds, half of those in or near a mix: the rest prove little)
      at = t + 120 + r() * 200; const k = ['NEXT', 'SHORT', 'DOWN', 'SKIP', 'EXTEND', 'STAY'][Math.floor(r() * 6)]; presses.push({ k, t, on, mix: S.eng.aux.mix, beat: S.eng.beat(t).pos }); return k;
    } });
    sane(S, `${persona} with keys`); const { visits } = S.layers;
    for (const e of S.eng.events.filter(e => e.to && e.kind !== 'blend')) assert.ok(!S.players.some(p => p.at >= e.at - 0.01 && p.at < e.at + 8), `${persona}: a layer over the ${e.kind} at ${e.at}`);
    for (const p of S.players) for (const e of S.eng.events.filter(e => e.to && e.kind !== 'blend')) assert.ok(!(p.at < e.at && p.end > e.at + 0.02), 'a bar runs on over a cut');
    for (const v of visits) if (v.Q != null && v.cut == null && !v.soft && v.Q < S.eng.beat(3600).pos) assert.ok(S.eng.events.some(e => e.kind === 'blend' && near(e.at, S.eng.aux.timeAt(v.Q), 0.01)), `${persona}: ${v.why} for a mix that never came`);
    for (const { k, t, on, mix, beat } of presses) {
      total++; sounding += on; n[k] = (n[k] || 0) + 1; const bar = 240 / S.eng.beat(t).bpm, late = S.players.filter(p => p.at > t + 1.2 + (k === 'SKIP' || k === 'DOWN' ? 0.5 : 0.5 + 2 * bar) && p.at < t + 60);
      if (k === 'EXTEND' || k === 'STAY') continue;                 // (those only move the mix: a lift may finish)
      if (k !== 'SKIP' && k !== 'DOWN' && mix?.Q > beat && mix.Q - beat <= 8) continue;   // the mix lands before the next bar is planned: the key has what it asked for, and that mix keeps its glue
      for (const p of late) { const v = visits.find(v => v.id === p.id && p.at > S.eng.aux.timeAt(v.from) - 0.1 && p.at < S.eng.aux.timeAt(v.to));
        assert.ok(v && v.from > beat && (v.why === 'glue' || v.from > beat + 32), `${persona}: ${k} at ${t}, but ${v?.why} ${p.id} goes on at ${p.at} (mix ${mix && [mix.kind, mix.Q - beat, mix.L]})`); }
    }
  }
  console.log(`# ${total} keys, ${sounding} while a layer sounded: ${JSON.stringify(n)}`); assert.ok(sounding > 80);
});

test('SKIP and NEXT at every second of one glue: a cut on the very next bar too, and a fade from wherever the fader is', async () => {
  let cuts = 0; for (const [persona, style] of SETS.slice(0, 3)) {
  const o = { seed: 3, persona, style, minutes: 20 }, S = await play(o), v = S.layers.visits.find(v => v.why === 'glue'), { timeAt } = S.eng.aux, [a, b] = [Math.floor(timeAt(v.from)), timeAt(v.to)];
  for (const k of ['SKIP', 'NEXT']) for (let at = a - 4; at < b; at++) {
    const s = await play({ ...o, minutes: at / 60 + 1, key: S => (S.clock.t === at ? k : null) }); sane(s, `${k} at ${at}`); const wait = k === 'SKIP' ? 0.5 : 0.5 + 8 * 60 / s.eng.beat(at).bpm;
    const w = s.layers.visits.find(w => w.why === 'glue' && w.from === v.from), end = w ? Math.min(w.to, w.cut ?? Infinity) : 0; cuts += w?.cut != null;
    if (w) assert.ok(s.eng.aux.timeAt(end) <= Math.max(at + 1.2 + wait + 240 / s.eng.beat(at).bpm, 0) || end === v.to, `${k} at ${at}: the loop goes on to ${s.eng.aux.timeAt(end)}`);
  }
  }
  assert.ok(cuts > 120, `${cuts}`);
});

test('20 sets read back: every rule of when, where and how often', async () => {
  const sum = {}, shares = { 3: [], 4: [] }; let presses = 0, rides = 0, handed = 0, minutes = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const [persona, style] = SETS[seed % SETS.length], tag = `${persona} ${seed}`, len = 40 + seed; let lead = null; const hold = [];   // hold: when each record took over
    const S = await play({ seed, persona, style, minutes: len, after: S => { const a = S.eng.aux; if (a.lead !== lead) { lead = a.lead; hold.push({ t: a.lead.track, from: Math.max(0, hold.length ? (S.last.Q + 4 * S.last.L) : 0), offset: -4 * a.tb(0) }); } if (a.mix) S.last = a.mix; hold.at(-1).to = Infinity; if (hold.length > 1) hold.at(-2).to = hold.at(-1).from; } });
    sane(S, tag); minutes += len; const V = S.layers.visits, { timeAt } = S.eng.aux, end = v => Math.min(v.to, v.cut ?? Infinity), total = S.eng.beat(len * 60).pos;
    for (const v of V) {
      const h = hold.findLast(h => h.from <= v.from), an = h.t.an, b = (v.from - h.offset) / 4, f = TABLE.fits[h.t.id].clips[v.id], bars = (v.to - v.from) / 4, say = `${tag}: ${v.why} ${v.id} at bar ${b} of ${h.t.id}`; sum[v.why] = (sum[v.why] || 0) + 1;
      assert.ok(v.from >= 192, `${say}: too early`); assert.ok((b - an.phrase) % 8 === 0, `${say}: off the line`); assert.ok(f && f.at.includes(b), `${say}: not approved`); assert.equal(v.deck, TABLE.clips[v.id].deck);
      assert.ok(!an.cues.breaks.some(([s, e]) => b >= s && b < e + 8), `${say}: in a break`);
      const pad = v.jobs[0]; assert.ok(pad.what === 'pad' && pad.deck === v.deck - 1 && pad.hand === pad.deck % 2 && pad.at <= timeAt(v.from) + 1e-6, `${say}: no hand on the pad`); presses++;
      assert.ok(v.why === 'four' && bars === 8 || pad.at >= timeAt(v.from - 8) - 0.06, `${say}: pressed ${timeAt(v.from) - pad.at} s early`);
      if (v.Q != null) {
        const e = S.eng.events.find(e => e.to && near(e.at, timeAt(v.Q), 0.01)); if (v.cut == null && !v.soft && v.Q < total) assert.ok(e?.kind === 'blend' && e.L === v.L, `${say}: its mix ${JSON.stringify(e)}`);
        const nb = v.into.an, g = TABLE.fits[v.into.id].clips[v.id]; assert.ok(g && v.g === Math.min(f.g, g.g), `${say}: gain`);
        for (let k = 0; k < bars; k += 8) assert.ok(e && v.from + 4 * k >= v.Q + 2 * v.L ? g.at.includes(e.cueBar + k + (v.from - v.Q) / 4) : f.at.includes(b + k), `${say}: not approved ${k} bars on`);
        if (v.why === 'glue') { assert.equal(v.from, v.Q - 32); if (!v.soft) assert.equal(v.to, v.Q + 4 * v.L + 32); if (e) assert.ok(!nb.cues.breaks.some(([s, x]) => x > e.cueBar && s < e.cueBar + v.L + 12), `${say}: runs into a break`); }
        else { assert.equal(v.from + 32, v.Q + 2 * v.L); assert.ok(V.some(o => o.why === 'glue' && o.Q === v.Q && o.from < v.from && end(o) >= v.to), `${say}: no glue under it`); if (v.clip.kind === 'voice') assert.ok(!h.t.vocal && !v.into.vocal); }
      } else {
        assert.equal(v.g, f.g); assert.ok(!an.cues.breaks.some(([s, e]) => b + bars > s && b < e + 8), `${say}: runs into a break`); if (v.clip.kind === 'voice') assert.ok(!h.t.vocal);
        if (v.why === 'lift') { assert.ok(f.at.includes(b + 8), say); assert.ok(v.from >= h.from + 128, `${say}: too soon`); if (!v.down) assert.ok(an.cues.breaks.some(([s]) => s === b + 16), say); if (v.down) assert.equal(v.down, 4, say); }
      }
    }
    for (const d of [3, 4]) {
      const L = V.filter(v => v.deck === d); for (let i = 1; i < L.length; i++) assert.ok(L[i].from >= end(L[i - 1]), `${tag}: two at once on deck ${d}`);
      for (let at = 192; at < total; at += 32) assert.ok(L.reduce((s, v) => s + Math.max(0, Math.min(at, end(v)) - v.from), 0) <= (d === 3 ? 0.45 : 0.12) * at + 8 * 4 * 8, `${tag}: deck ${d} too busy`);
      const share = L.reduce((s, v) => s + Math.min(total, end(v)) - v.from, 0) / total; assert.ok(share <= (d === 3 ? 0.45 : 0.12), `${tag}: deck ${d} ${share}`); shares[d].push(share);
    }
    assert.equal(new Set(V.map(v => v.from)).size, V.length, `${tag}: decks 3 and 4 start together`);
    const L3 = V.filter(v => v.deck === 3); for (let i = 1; i < L3.length; i++) assert.ok(L3[i].from - end(L3[i - 1]) >= 64 || L3[i].why === L3[i - 1].why, `${tag}: a lift near glue`);
    const four = V.filter(v => v.why === 'four'); four.forEach((v, i) => { assert.ok(!V.some(o => o.from > v.from && o.from < v.to + 128), `${tag}: no rest after all four decks`); if (i) assert.ok(timeAt(v.from) - timeAt(four[i - 1].from) >= 240); if (i > 2) assert.ok(timeAt(v.from) - timeAt(four[i - 3].from) >= 1500); });
    for (const v of V) for (const o of V) if (o !== v && o.id === v.id && o.from < v.from) assert.ok(v.clip.kind !== 'voice' && v.n - o.n > 3, `${tag}: ${v.id} again after ${v.n - o.n}`);
    const mixes = S.eng.events.filter(e => e.to).map(e => V.some(v => v.why === 'glue' && near(timeAt(v.Q), e.at, 0.01))); assert.ok(!mixes.some((g, i) => g && mixes[i - 1] && mixes[i - 2]), `${tag}: glue three times running`);
    // The hands: each move of decks 3 and 4 has the near hand, and it is nobody else's meanwhile.
    const J = V.flatMap(v => v.jobs), H = J.filter(j => j.leave != null); rides += J.length; handed += H.length;
    for (const j of H) for (const m of [...S.moves.filter(m => m.leave != null), ...H]) if (m !== j && m.id !== j.id && m.hand === j.hand) assert.ok(m.at >= ends(j) - 1e-6 || ends(m) <= j.at + 1e-6, `${tag}: ${j.what} at ${j.at} while the hand is on ${m.what} at ${m.at}`);
  }
  const pc = a => `${Math.round(100 * a.reduce((s, v) => s + v, 0) / a.length)}% (most ${Math.round(100 * Math.max(...a))}%)`;
  console.log(`# ${minutes} min: ${JSON.stringify(sum)}; deck 3 sounds ${pc(shares[3])}, deck 4 ${pc(shares[4])}; ${presses} visits, each with a hand on its pad; ${handed} of ${rides} moves by hand`); assert.ok(['glue', 'lift', 'four', 'taste', 'voice'].every(k => sum[k] > 3));
});

test('no table, a wrong one, a record it does not know, calm mode, a clip that will not load: two decks and no sound from 3 and 4', async () => {
  const none = async (o, tag) => { const S = await play({ minutes: 20, ...o }); assert.equal(S.players.length, 0, tag); assert.ok(S.eng.events.length > 2); assert.deepEqual(S.layers.moves(1000), []); assert.equal(S.layers.says(1000), null); assert.ok(S.layers.decks(1000).every(d => !d.playing && !d.armed)); };
  await none({ table: null }, 'none'); await none({ table: { ...TABLE, v: 2 } }, 'another version');
  await none({ table: { ...TABLE, fits: Object.fromEntries(Object.entries(TABLE.fits).map(([k, f]) => [k, { ...f, first: f.first + 0.06 }])) } }, 'measured differently'); await none({ loader: async () => { throw new Error('gone'); } }, 'no clips');
  await none({ after: S => { S.eng.calm = true; } }, 'calm');
  const S = await play({ minutes: 20, after: S => { if (S.clock.t === 500) { S.layers.stop(); S.at = S.players.length; } } }); assert.ok(S.at > 0); assert.equal(S.players.length, S.at);
});
