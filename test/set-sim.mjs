// The set simulator (DJ-PLAN §3). It drives the real createDecks() in Node with a fake offline audio context (a Proxy whose every
// method returns itself; nothing is rendered) on the real crate: every record is decoded once (ffmpeg) and run through analyse().
//   simulate({ persona, style, minutes, keys, seed, pick, book }) -> { picks, mixes, moves, eqLog, events, tempo, starts (s: every player), players (see barAt) }
//   book: the table of prepared mixes, as the page has it; null: the engine's rules alone. keys: [{ min, key }] with key UP | RIGHT | DOWN | SKIP. pick(state) chooses the next record; the default is the lane below plus
//   choose(). It is called after every mix and every key: state = { crate, lane, lead, style, persona, minute, played, key, rnd, eng }.
// Level and kick checks need audio: that is `npm run ear`.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { createDecks, choose, analyse, GENRES, FAMILY, B, PERSONA, arcAt } from '../public/dj-engine.js';
import { lane, roleOf, farTempoCap, FAM_NB } from '../public/dj-taste.js';
import { openBook } from '../public/dj-mixes.js'; import { loudnessTrim } from '../public/dj-sound.js';

const ROOT = path.join(import.meta.dirname, '..'), SR = 22050;
const TABLE = path.join(ROOT, 'public', 'dj-mixes.json'); export const BOOK = openBook(fs.existsSync(TABLE) ? JSON.parse(fs.readFileSync(TABLE, 'utf8')) : null);
export const lcg = s => () => (s = (s * 16807) % 2147483647) / 2147483647;

let crate = null;
export function loadCrate() {                                        // once per process, about 4 s
  if (crate) return crate;
  const dir = path.join(ROOT, 'crate'), files = fs.readdirSync(dir);
  crate = files.filter(f => f.endsWith('.json')).sort().flatMap(f => {
    const id = f.slice(0, -5), audio = files.find(x => x.startsWith(id + '.') && !x.endsWith('.json')); if (!audio) return [];
    const meta = { id, ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) };
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, audio), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 30 });
    const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), an = analyse([x], SR, meta.bpm);
    return [{ ...meta, own: !meta.title, asked: meta.key, bpm: an.bpm, point: { ...(GENRES[meta.genre] || GENRES.Techno), ...meta.tweak, bpm: B(an.bpm) }, an, trim: loudnessTrim({ sampleRate: SR, length: x.length, numberOfChannels: 1, getChannelData: () => x }) }];
  });
  return crate;
}

export const inLane = (t, style) => style === 'mix' || ['core', 'edge'].includes(roleOf(t, style));
// "Far" in "A mix": records that share no lane and whose families are not next to each other.
export const kin = (a, b) => FAMILY[a.genre] === FAMILY[b.genre] || Object.keys(a.lanes || {}).some(k => b.lanes?.[k]);
export const isFar = (a, b) => !kin(a, b) && !FAM_NB[FAMILY[a.genre]]?.includes(FAMILY[b.genre]);

// The default pick follows dj.js pickNext() without its taste and key wishes: T's lane() (edge records on the arc's dips and peaks,
// and when no fresh core record fits the persona's tempo lane and the energy step), then choose() with the last 45 min in `recent`. In "mix" it adds DJ-PLAN §1's rules: chapters of 2+ records in one
// lane, at most one far change per 20 min, and contrast on every other pick for Dizzy.
export function defaultPick({ crate, lead, style, persona, minute, played, key, rnd, state }) {
  const P = PERSONA[persona], e = arcAt(P, minute), at = Object.fromEntries(played.map(p => [p.id, p.min * 60000]));
  const recent = played.filter(p => minute - p.min < 45).map(p => p.id), fits = t => !recent.includes(t.id) && Math.abs(t.energy - lead.energy) <= 1 && t.bpm * 1.03 >= P.bpm[0] && t.bpm <= P.bpm[1] * 1.03;
  const from = edge => lane(crate, style, { lead, played: at, now: minute * 60000, edge, whole: true });
  let pool = from(e <= 2.5 || e >= 4.5); if (!pool.some(fits)) pool = from(true);
  if (style === 'mix') {
    const of = p => crate.find(t => t.id === p.id), back = played.slice().reverse().findIndex(p => !kin(of(p), lead)), inLane = pool.filter(t => kin(t, lead)), near = pool.filter(t => !isFar(lead, t));
    if ((back < 0 ? played.length : back) < 2 && inLane.length) pool = inLane; else if (minute - state.farAt < 20 && near.length) pool = near;
  }
  if (key === 'SKIP') pool = [pool, from(true)].map(p => p.filter(t => t !== lead && Math.abs(t.bpm / lead.an.bpm - 1) <= farTempoCap(false))).find(p => p.length) || pool;   // near in tempo, from the edge if the core has none
  return choose({ cur: lead.point, bpm: lead.an.bpm, pref: P.favor, recent, persona: P, sub: lead.sub, energy: lead.energy,
    energyTarget: e, skipped: key === 'SKIP' ? { sub: lead.sub, energy: lead.energy } : null, contrast: persona === 'dizzy' && style === 'mix' && state.n++ % 2 === 1 }, pool, key === 'SKIP', rnd);
}

// The bar of record t that its player is at, at time `at`, worked out from what the player was told (where to start, every speed since), not from the engine's
// own clock. null: t isn't playing by then.
export function barAt(players, t, at) {
  const p = players.findLast(p => p.buffer?.id === t.id && p.at <= at + 1e-9); if (!p) return null;
  let pos = p.offset, u = p.at, v = p.playbackRate.value; for (const [w, r] of [...p.rates.sort((x, y) => x[0] - y[0]), [Infinity, 0]]) { pos += v * Math.max(0, Math.min(w, at) - u); if (w >= at) break; u = Math.max(u, w); v = r; }
  return (pos - t.an.first) * t.an.bpm / 240;
}

export function fakeContext() {
  const player = () => { const p = { rates: [], start(at, offset) { clock.starts.push(at); Object.assign(p, { at, offset }); clock.players.push(p); }, stop(at) { p.end = at; }, disconnect() {}, connect: () => P,
    playbackRate: { value: 1, setValueAtTime(v, t) { p.rates.push([t, v]); }, cancelScheduledValues(t) { p.rates = p.rates.filter(r => r[0] < t); } } }; return p; };
  const clock = { t: 0, starts: [], players: [] }, P = new Proxy(function () {}, {
    get: (_, k) => k === 'then' ? undefined : k === 'createBufferSource' ? player : k === 'start' ? at => { clock.starts.push(at); return P; } : k === 'currentTime' ? clock.t : k === 'sampleRate' ? 48000 : k === 'startRendering' ? async () => P : k === Symbol.toPrimitive ? () => 0 : P,
    set: () => true, apply: () => P, construct: () => P,
  });
  globalThis.BiquadFilterNode ??= function () { return P; };
  return { ctx: P, clock, P };
}

export async function simulate({ persona = 'otto', style = 'techno', minutes = 60, keys = [], seed = 1, pick = defaultPick, book = BOOK } = {}) {
  const all = loadCrate().map(t => ({ ...t })), rnd = lcg(seed * 7919 + 17), { ctx, clock, P } = fakeContext();
  const tape = t => new Proxy(P, { get: (_, k) => k === 'id' ? t.id : P[k] }); for (const t of all) t.buffer = tape(t);   // a buffer that knows its record
  const out = { picks: [], mixes: [], moves: [], eqLog: [], events: [], tempo: [], starts: clock.starts, players: clock.players }, played = [], state = { n: 0, farAt: -Infinity, montageUntil: -Infinity };
  let pending = [];
  const warn = console.warn; console.warn = () => {};
  const eng = await createDecks(ctx, { persona, rnd, book, load: async t => tape(t), onMove: m => out.moves.push(m), onTrack: () => { pending.push(choose_(null)); } });
  console.warn = warn;
  const lane = all.filter(t => inLane(t, style)), P_ = PERSONA[persona];
  const playedNow = t => { const min = clock.t / 60; played.push({ id: t.id, genre: t.genre, min }); out.picks.push({ min, id: t.id, genre: t.genre, family: FAMILY[t.genre], sub: t.sub, energy: t.energy, bpm: t.an.bpm }); };
  async function choose_(key) {                                      // pick the next record and cue it, as dj.js pickNext() does
    const lead = eng.lead; if (!lead || eng.mixing) return;
    const t = pick({ crate: all, lane, lead, style, persona, minute: clock.t / 60, played, key, rnd, eng, state });
    if (t && t !== eng.next) await eng.cue(t);
  }
  // The warm start: the gentlest record of the lane that fits the persona's tempo lane, if one does.
  const fit = lane.filter(t => !P_.bpm || (t.bpm >= P_.bpm[0] && t.bpm <= P_.bpm[1])), first = (fit.length ? fit : lane).slice().sort((a, b) => a.energy - b.energy || a.bpm - b.bpm)[Math.floor(rnd() * 2) % Math.max(1, (fit.length ? fit : lane).length)];
  await eng.start(first); playedNow(first); await choose_(null);
  const ks = keys.slice().sort((a, b) => a.min - b.min);
  let seen = 0;
  for (let t = 0; t <= minutes * 60; t += 0.5) {
    clock.t = t;
    eng.montageOK = style === 'mix' || t < state.montageUntil;
    while (ks.length && ks[0].min * 60 <= t) {
      const { key } = ks.shift();
      if (key === 'UP' || key === 'RIGHT') state.montageUntil = t + 240;
      await choose_(key); const req = { RIGHT: 'blend', DOWN: 'quick', SKIP: 'cut' }[key]; if (req) eng.request(req);
    }
    eng.run(t + 1.2);
    while (pending.length) { const p = pending; pending = []; await Promise.all(p); }
    for (; seen < eng.events.length; seen++) {
      const e = eng.events[seen]; out.events.push(e);
      if (e.type === 'mode') continue;
      out.mixes.push(e); const to = all.find(x => x.id === e.to); playedNow(to);
      if (style === 'mix' && isFar(all.find(x => x.id === e.from), to)) state.farAt = t / 60;
    }
    if (t % 4 === 0) out.tempo.push([t, eng.beat(t).bpm]);
  }
  eng.stop();
  out.eqLog = out.moves.filter(m => m.what.startsWith('eq'));
  return out;
}
