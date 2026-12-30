// Decks 3 and 4: loops and percussion on deck 3, melodies and voices on deck 4, over the two records the engine mixes. They stand beside the engine: it calls
// bar() for every bar it schedules, 1.2 s ahead, and they start one-bar players for that bar alone, so nothing here outlives a cut and nothing here changes a mix.
// They only read the engine (eng.aux), have their own random numbers and keep their own list of moves. The clips, and where each may play, come from layers.mjs.
//   createLayers(ctx, eng, json, { load, rnd }): json: dj-layers.json; load(clip) gives the AudioBuffer of { id, file, ... }: 8 bars and 30 ms
//   .bar(M, T)   from the engine's onBar
//   .decks(t)    [deck 3, deck 4] for the booth: { playing, armed, level (its fader, 0..1), pos (0..1 through the clip), word }
//   .moves(t)    their moves, as eng.moves(t) has the engine's; .says(t): what they play, in words, or null
//   .stop()      no bar after the ones already scheduled
import { createPlayer } from './dj-sound.js'; import { planHands, ends } from './dj-hands.js';

const BAR = 4, PHRASE = 32, AHEAD = 1.2, JOIN = 0.005, TAIL = 0.03, KEEP = 4, NEAR = 0.035;   // beats, beats, s, s, s, clips kept decoded, how far the clock may be from a clip's tempo at the start (it is stopped at 4%)
const FLOOR = -24, SHARE = { 3: 0.45, 4: 0.12 }, OPENING = 48 * BAR;             // dB a fade starts from; the most of a set each deck sounds; the set's first 48 bars are the records' own
const REST = 3, MOMENTS = [3, 1500, 240];                                       // a clip stays away for 3 records; all four decks: three times in 25 min at most, 4 min apart

export function createLayers(ctx, eng, json, { load, rnd = Math.random } = {}) {
  const { clips = {}, fits = {} } = json?.v === 1 ? json : {}, own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null);
  const salt = Object.fromEntries(Object.keys(clips).map(id => [id, rnd()])), held = new Map(), broken = new Set();   // held: id -> its 8 bars, or null while it loads
  // A visit of a clip: { deck, id, clip, g, from, to, up, down, why, n, jobs }: from and to in master beats, up and down in bars, n: the record it (last) plays over, counted from 0.
  // Q, L, into: the mix it belongs to. cut: the beat a veto ended it on. Its level follows from these alone, so there is no fader to get out of step.
  let visits = [], mixes = [], n = -1, deck = null, zero = 0, ledAt = 0, asked = null, hush = 0, ids = 0, stopped = false;
  const end = v => Math.min(v.to, v.cut ?? Infinity);
  const low = (v, M) => Math.min(1, Math.max(0, v.up && 1 - (M - v.from) / (BAR * v.up), v.down && 1 - (v.to - M) / (BAR * v.down)));   // how far its fader is down: 0..1
  const gain = (v, M) => v.g * 10 ** (FLOOR * low(v, M) / 20);

  // ---- the clips ----
  async function fetchClip(id) {
    held.set(id, null);
    try {
      const { bpm } = clips[id], b = await load({ id, ...clips[id] }), sr = b.sampleRate, bar = 240 / bpm * sr, len = Math.round(bar + TAIL * sr); if (b.length < 8 * bar) throw new Error('shorter than 8 bars');
      held.set(id, Array.from({ length: 8 }, (_, i) => {
        const x = ctx.createBuffer(b.numberOfChannels, len, sr), at = Math.round(i * bar); for (let c = 0; c < b.numberOfChannels; c++) x.getChannelData(c).set(b.getChannelData(c).subarray(at, at + len)); return x;
      }));
    } catch (e) { held.delete(id); broken.add(id); console.warn(`Clip ${id}: ${e.message}`); }
  }
  function preload(want, M) {                                         // the next two; the oldest nobody needs makes room
    for (const id of new Set(want)) {
      if (held.has(id)) continue; const using = new Set([...want, ...visits.filter(v => end(v) > M).map(v => v.id)]);
      while (held.size >= KEEP) { const old = [...held].find(([k, x]) => x && !using.has(k)); if (!old) return; held.delete(old[0]); }
      fetchClip(id);
    }
  }
  function sound(v, M, T, a) {                                      // one bar; the next one's first 5 ms cover this one's last
    const s = createPlayer(ctx, held.get(v.id)[(M - v.from) / BAR % 8]), g = ctx.createGain(), X = a.timeAt(M + BAR), { bpm } = v.clip;
    s.playbackRate.value = a.clocks.findLast(c => c.t <= T).bpm / bpm; for (const c of a.clocks) if (c.t > T && c.t < X) s.playbackRate.setValueAtTime(c.bpm / bpm, c.t);
    g.gain.setValueAtTime(0, T); g.gain.linearRampToValueAtTime(gain(v, M), T + JOIN); g.gain.linearRampToValueAtTime(gain(v, M + BAR), X); g.gain.linearRampToValueAtTime(0, X + JOIN);
    s.connect(g).connect(a.input); s.onended = () => { s.disconnect(); g.disconnect(); }; s.start(T, 0); s.stop(X + 2 * JOIN);
  }

  // ---- the hands: the engine's moves come first, always ----
  const job = (v, what, from, to, beat, beats = 0) => ({ id: `L${++ids}`, deck: v.deck - 1, what, from, to, beat, beats, phase: 'tidy', leave: null });
  const begun = (j, t) => j.leave != null && Math.min(j.leave, j.look ?? Infinity) <= t;   // the eyes are on it, or the hand is on its way
  const taken = (j, a) => a.moves.some(m => m.hand === j.hand && m.leave != null && m.leave < ends(j) && ends(m) > j.leave);
  function hands(list, a, t) {                                      // a hand for each of these, or null
    const at = j => { const T = a.timeAt(j.beat); return { ...j, at: j.beats ? T : T - 0.05, dur: j.beats ? a.timeAt(j.beat + j.beats) - T : 0.1, hand: undefined, leave: null, look: null }; };
    const others = [...a.moves, ...visits.flatMap(v => v.jobs).filter(j => !list.some(k => k.id === j.id))].filter(m => m.leave != null && ends(m) > t - 2);
    const got = planHands([...others, ...list.map(at)], { slack: 0, now: t }).filter(m => list.some(j => j.id === m.id)); return got.every(m => m.hand >= 0) ? got : null;
  }
  // The pad that starts a visit, pressed on its line or up to 2 bars before (then it waits, armed), best where the same hand can take the fader up after it.
  function arm(v, a, t) {
    const [p, up] = v.jobs, ride = up?.beat === v.from && up.beats ? up : null; let done = null;
    for (const both of ride ? [true, false] : [false]) for (let beat = v.last; beat >= v.first && !done; beat--) done = hands(both ? [{ ...p, beat }, ride] : [{ ...p, beat }], a, t);
    for (const m of done || []) Object.assign(v.jobs.find(j => j.id === m.id), m); return !!done;
  }
  function rehand(M, a, t) {                                        // every bar, around what the engine has settled since
    for (const v of [...visits]) {
      const [p] = v.jobs, lost = begun(p, t) ? p.at > t && taken(p, a) : v.cut == null && !arm(v, a, t); if (lost && v.from >= M) { visits = visits.filter(o => o !== v); continue; }   // no hand, no visit
      for (const j of v.jobs.slice(1)) {
        if (begun(j, t)) { if (ends(j) > t && taken(j, a)) j.leave = null, j.beat = -1; }   // the hand is called away: the fader goes on alone
        else if (j.beat >= M && j.beat <= M + 3 * BAR) Object.assign(j, hands([j], a, t)?.[0] ?? { leave: null });
      }
    }
  }

  // ---- what could play next ----
  const fit = t => { const f = t?.an && !t.beatless && own(fits, t.id); return f && Math.abs(t.an.first - f.first) < 0.05 && t.an.bars === f.bars ? f.clips : null; };
  const over = (f, id, b, bars) => { const at = own(f, id)?.at; if (!at) return false; for (let i = 0; i < bars; i += 8) if (!at.includes(b + i)) return false; return true; };   // approved for these bars
  const online = (an, b) => (b - an.phrase) % 8 === 0, clear = (an, b0, b1) => !(an.cues?.breaks || []).some(([s, e]) => s < b1 && e + 8 > b0);   // no break there, nor the 8 bars after its drop
  const rested = (id, k) => { const was = visits.filter(v => v.id === id); return !was.length || (clips[id].kind !== 'voice' && was.every(v => k - v.n > REST)); };   // a voice: once a set
  const best = (d, k, ok, bpm = eng.aux.clocks.at(-1).bpm) => Object.keys(clips).filter(id => clips[id].deck === d && !broken.has(id) && Math.abs(bpm / clips[id].bpm - 1) <= NEAR && rested(id, k) && ok(id)).sort((p, q) => visits.findLastIndex(v => v.id === p) - visits.findLastIndex(v => v.id === q) || salt[p] - salt[q])[0];
  const visit = (d, id, g, from, bars, why, more) => ({ deck: d, id, clip: clips[id], g, from, to: from + bars * BAR, up: 0, down: 0, why, n, first: from - 2 * BAR, last: from, jobs: [], ...more });
  function fair(v, a) {                                             // the restraint: how much, how often, how close together. A phrase alone leaves room for one with all four decks
    const L = visits.filter(o => o.deck === v.deck), four = visits.filter(o => o.why === 'four'), s = o => a.timeAt(v.from) - a.timeAt(o.from);
    return v.from >= OPENING && (v.why === 'glue' || v.from >= hush) && !visits.some(o => o.from === v.from) && !L.some(o => end(o) > v.from) && four.every(o => v.from >= o.to + 4 * PHRASE)
      && L.reduce((h, o) => h + end(o) - o.from, v.to - v.from) + (v.why === 'taste' || v.why === 'voice' ? PHRASE : 0) <= SHARE[v.deck] * v.to && (v.why !== 'four' || (four.every(o => s(o) >= MOMENTS[2]) && four.filter(o => s(o) < MOMENTS[1]).length < MOMENTS[0]));
  }
  // The visits that could come now, as things stand; the first is the one to open, the first two the ones to load. guess: only worth loading for.
  function ideas(M, a) {
    const A = a.lead.track, f = fit(A), out = [], add = v => v && fair(v, a) && out.push(v); if (!f || eng.calm || eng.mode === 'montage' || eng.closing || a.final) return out;
    const { an } = A, X = a.mix, tb = m => Math.round(a.tb(m)), beat = b => M + BAR * (b - tb(M)), gapOk = from => visits.every(v => v.deck !== 3 || from - end(v) >= 2 * PHRASE);
    // Glue: a loop from 8 bars before the mix to 8 after it, through the bass swap. It has to suit whichever record has the floor. Two mixes in three at most.
    if (X?.kind === 'blend' && !X.short && (X.L === 16 || X.L === 32)) {
      const { Q, L, cue } = X, B = X.to.track, h = fit(B), from = Q - PHRASE, half = L / 2, mixOf = { Q, L, into: B, n: n + 1 }, glue = visits.find(v => v.why === 'glue' && v.Q === Q && v.cut == null && !v.soft);
      if (M < from && h && online(an, tb(Q)) && online(B.an, cue) && clear(an, tb(from), tb(Q) + half) && clear(B.an, cue, cue + L + 12) && gapOk(from) && !(mixes.length > 1 && mixes.slice(-2).every(Boolean))) {
        const id = best(3, n + 1, id => over(f, id, tb(from), 8 + half) && over(h, id, cue + half, half + 8)); if (id) add(visit(3, id, Math.min(f[id].g, h[id].g), from, L + 16, 'glue', { up: 4, down: 4, ...mixOf }));
      }
      // All four decks: a phrase that ends on the bass swap, over the glue. In a long mix the hands are free only from bar 3 to 6, so the pad waits.
      const F = Q + 2 * L - PHRASE;
      if (M < F && glue && a.want == null && clear(an, tb(F), tb(F) + 8)) {
        const b = cue + (F - Q) / BAR, id = best(4, n + 1, id => over(f, id, tb(F), 8) && own(h, id) && over(h, id, b, 8) && (clips[id].kind !== 'voice' || !(A.vocal || B.vocal)));
        if (id) add(visit(4, id, Math.min(f[id].g, h[id].g), F, 8, 'four', { ...mixOf, ...(L === 32 && { first: Q + 3 * BAR, last: Q + 6 * BAR }) }));
      }
    }
    if (X || a.want != null) return out.sort((p, q) => p.from - q.from);
    // Lift: 16 bars over the record alone, best up to a break, where it stops with the drums; else in a flat groove. Once a record.
    const Q = a.out, lift = (b, stop) => {
      const from = beat(b), to = from + 2 * PHRASE; if (from < M + 2 * BAR || from < ledAt + 4 * PHRASE || to > Q - 3 * PHRASE || !online(an, b) || !clear(an, b, b + 16) || !gapOk(from)) return null;
      const id = best(3, n, id => over(f, id, b, 16) && !own(f, id).mix), v = id && visit(3, id, f[id].g, from, 16, 'lift', { up: 4, down: stop ? 0 : 4 }); return v && fair(v, a) ? v : null;
    }, lines = []; for (let b = tb(M) + 2; beat(b) < Q; b++) if (online(an, b)) lines.push(b);
    const breaks = (an.cues?.breaks || []).map(([s]) => s), l = !visits.some(v => v.why === 'lift' && v.n === n) && (breaks.map(s => lift(s - 16, true)).find(Boolean) || lines.map(b => lift(b, breaks.includes(b + 16))).find(Boolean)); if (l) out.push(l);
    // A phrase alone: a taste of the next record's melody, 16 to 48 bars before it comes in, or a voice on an open line.
    const p = lines.map(b => {
      const from = beat(b), taste = from >= Q - 6 * PHRASE && from <= Q - 2 * PHRASE; if (from > Q - 2 * PHRASE || from === l?.from || !clear(an, b, b + 8)) return null;
      const id = best(4, n, id => over(f, id, b, 8) && (clips[id].kind === 'voice' ? !(A.vocal || a.next?.vocal) : taste && clips[id].from === a.next?.id)), v = id && visit(4, id, f[id].g, from, 8, clips[id].kind === 'voice' ? 'voice' : 'taste', { next: a.next }); return v && fair(v, a) ? v : null;
    }).find(Boolean); if (p) out.push(p);
    const g = fit(a.next), id = g && best(3, n + 1, id => id !== l?.id && own(f, id) && own(g, id)); if (id) out.push(visit(3, id, 0, Q - PHRASE, 8, 'glue', { guess: true }));
    return out.sort((p, q) => p.from - q.from);
  }
  function open(v, a, t) {
    const last = v.to - BAR * v.down; v.jobs = [job(v, 'pad', 0, 1, v.last), ...(v.up ? [job(v, 'level', 0, 1, v.from, BAR * v.up)] : []), ...(v.down ? [job(v, 'level', 1, 0, last, BAR * v.down)] : v.why === 'lift' ? [job(v, 'pad', 0, 1, v.to)] : [])];
    if (arm(v, a, t)) visits.push(v);
  }

  // ---- what ends a visit early ----
  function hard(v, M) { v.cut = Math.min(end(v), M); v.jobs = v.jobs.slice(0, 1); }          // no bar from M on
  function soft(v, M) {                                             // down over 2 bars from where its fader is
    const at = low(v, M); if (v.from >= M || at >= 1) return hard(v, M); v.soft = true; if (v.to <= M + 2 * BAR) return;
    v.to = M + 2 * BAR; v.down = 2 / (1 - at); v.jobs = v.jobs.slice(0, 1);
  }
  function vetoes(M, T, a, t, jumped) {
    const { mix: X, want } = a, press = want !== asked && (want === 'blend' || want === 'short'); asked = want;   // Next, Harder, Calmer
    const all = want === 'cut' || want === 'quick' || (X && (X.kind !== 'blend' || X.short)) || jumped || T - t < 0.05, quiet = press || eng.calm || eng.mode === 'montage' || eng.closing || a.final, bpms = [a.clocks.findLast(c => c.t <= T), ...a.clocks.filter(c => c.t > T && c.beat < M + BAR)].map(c => c.bpm);
    if (all || press) hush = M + PHRASE;                            // the listener said something: nothing new for 8 bars but the glue of the mix he asked for
    for (const v of visits) {
      if (end(v) <= M) continue;
      const lost = v.Q != null && M < v.Q + BAR * v.L && !(X?.Q === v.Q && X.L === v.L && X.to.track === v.into);   // its mix: called off or moved, or, once it had begun, cut short on this very bar
      if (all || (lost && M > v.Q) || bpms.some(b => Math.abs(b / v.clip.bpm - 1) > 0.04)) hard(v, M);
      else if (!v.soft && (quiet || lost || (v.why === 'taste' && v.from >= M && a.next !== v.next))) soft(v, M);
    }
    visits = visits.filter(v => end(v) > v.from);                   // one that never sounded never was
  }

  const here = (d, t) => { const b = eng.beat(t).pos; return { b, v: visits.findLast(v => v.deck === d && v.from <= b), armed: visits.some(v => v.deck === d && v.from > b && v.jobs[0].at <= t) }; };
  return {
    bar(_, T) {                                                     // (the beat is read off the clock: onBar counts bars, all here is in beats)
      if (stopped) return; const a = eng.aux; if (a.stopped) return;
      const M = Math.round(eng.beat(T).pos / BAR) * BAR, t = Math.max(+ctx.currentTime || 0, T - AHEAD), jumped = deck === a.lead && a.tb(0) !== zero;
      if (deck !== a.lead) { deck = a.lead; n++; ledAt = M; } zero = a.tb(0);
      if (a.mix?.Q === M) mixes.push(visits.some(v => v.why === 'glue' && v.Q === M && end(v) > M));
      vetoes(M, T, a, t, jumped); rehand(M, a, t);
      for (const v of visits) if (v.from <= M && M < end(v)) sound(v, M, T, a);
      const next = ideas(M, a), v = next.find(v => !v.guess && M >= v.first - BAR && M <= v.from - 2 * BAR && held.get(v.id)); if (v) open(v, a, t);
      preload([...new Set(next.map(v => v.id))].slice(0, 2), M);
    },
    decks: t => [3, 4].map(d => {
      const { b, v, armed } = here(d, t), playing = !!v && b < end(v), idle = d - 3;   // (deck 3's fader rests down, deck 4's up)
      const level = !v ? idle : playing ? 1 - low(v, b) : idle || (1 - low(v, end(v))) * Math.max(0, 1 - (b - end(v)) / 8);
      return { playing, armed, level, pos: playing ? (b - v.from) / PHRASE % 1 : 0, word: v && playing ? v.clip.word : '' };
    }),
    moves(t) { const a = eng.aux; return visits.flatMap(v => v.jobs).filter(j => j.leave != null && ends(j) > t - 4 && (j.look ?? j.at) < t + 6 && !taken(j, a)).map(({ beat, beats, ...j }) => ({ ...j, at: j.at - t, leave: j.leave - t, look: j.look == null ? null : j.look - t })); },
    says(t) {
      const [p, q] = [3, 4].map(d => { const { b, v } = here(d, t); return v && b < end(v) ? v : null; });
      return p && q && q.why === 'four' ? 'All four decks' : q ? `Deck 4: ${q.why === 'taste' ? `a taste of ${q.next.title || 'the next record'}` : q.clip.word.toLowerCase()}` : p ? `Deck 3: ${p.clip.word.toLowerCase()}` : null;
    },
    stop() { stopped = true; visits = []; },
    get visits() { return visits; },                                // for the tests
  };
}
