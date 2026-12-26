// The listener's taste, kept in this browser only (localStorage mtlTaste, a few KB): Beta counts per family, style, subgenre and
// 4-BPM bin, learned from the keys first and quiet listening second. The face counts only through head-on-the-beat, absorbed closed
// eyes and the brain, and the brain only while its guesses beat the base rate on this listener's own keys. Also here: the lane rule
// (a chosen genre stays that genre), what each key asks of the next pick, the working-mode filter and the crowd-rule gates.
// Pure: no DOM, tested in Node (test/taste.test.mjs). DJ-PLAN §4.2, research/taste-profile.md §2.
import { FAMILY, NEIGHBOURS, PERSONA, arcAt, choose, dist } from './dj-engine.js';
import { pick } from './dj-mixes.js';

const nb = s => NEIGHBOURS[s] || [];
const first = (...lists) => lists.find(l => l.length) || [];
export const subOf = t => t.sub ?? t.genre;                                        // records without a sidecar sub: their style stands in
const bin = t => (t.bpm ? 4 * Math.floor(t.bpm / 4) : null), M20 = 20 * 60000, HOLD = 8 * 60000, DAY = 864e5;

// ---------- the profile ----------
const ATTR = { family: 1, genre: 0.6, sub: 0.6, bpm: 0.6 };                        // score weights per attribute
const valOf = (t, k) => (k === 'family' ? FAMILY[t.genre] : k === 'bpm' ? bin(t) : t[k]) ?? null;
// Evidence, in good (+) or bad (−) pseudo-counts (taste-profile §2.3). Smiles, laughs, gaze, blinks and pupils count for nothing.
// (PEAK.smile only ranks best moments stored before 22 Dec 2026.)
export const W = { UP: 1, NEXT: 0.8, DOWN: -1, SKIP: -1.5, quiet: 0.1, mixout: 0.2, close: -0.3, beat: 0.3, absorbed: 0.2, hands: 0.5, brain: 0.3, rate: 1.5, HARDER: -0.1, CALMER: -0.1 };   // (HARDER and CALMER are about the moment, hardly about the record)
const PEAK = { UP: 1, NEXT: 0.8, hands: 0.8, beat: 0.5, smile: 0.2 }, CAP_N = 30, QUIET_MAX = 0.4;
export const SAVED_KEYS = ['v', 'beta', 'peaks', 'left', 'face', 'health', 'paused', 'songs'];   // everything mtlTaste may hold: no face numbers

// How a learned value reads to the listener. A subgenre already said by its style's name ("full-on" in "Full-on psytrance") is left out.
export const label = v => (v.kind === 'bpm' ? `around ${v.value}–${+v.value + 4} BPM` : v.kind === 'sub' ? v.value.replace(/-/g, ' ') : v.value);
const plain = x => String(x).toLowerCase().replace(/-/g, ' ');
const distinct = vs => vs.filter(v => v.kind !== 'sub' || !vs.some(g => g.kind === 'genre' && plain(g.value).includes(plain(v.value))));
const blank = () => ({ v: 1, beta: { family: {}, genre: {}, sub: {}, bpm: {} }, peaks: [], left: [], face: { hits: 0, n: 0, likes: 0 },
  health: { sets: 0, min: 0, skips: 0, ups: 0, closes: 0, longest: 0 }, paused: false, songs: {} });   // songs: the listener's own thumbs, {record id: 1 | -1}
const newSet = () => ({ min: 0, skips: 0, ups: 0, closes: 0, longest: 0, sinceSkip: 0, keys: { UP: 0, NEXT: 0, DOWN: 0, SKIP: 0, HARDER: 0, CALMER: 0 }, quiet: {}, luck: {},
  upSinceMix: false, bad: new Set(), refused: new Set(), rights: 0, rightsSub: null, lastDown: -1e12, cues: { edgeUntil: 0, edgeLikes: 0, gated: false, nearUntil: 0, hold: null, push: null } });

// What is stored may be damaged or half old: every part that does not have its shape becomes the blank one, so the page always starts.
const isMap = o => !!o && typeof o === 'object' && !Array.isArray(o), only = (o, ok) => Object.fromEntries(Object.entries(isMap(o) ? o : {}).filter(([, v]) => ok(v)));
function shaped(s) {
  const B = blank(); if (s?.v !== 1) return B;
  const rows = l => (Array.isArray(l) ? l.filter(isMap) : []), nums = k => ({ ...B[k], ...only(s[k], x => Number.isFinite(x) && x >= 0) });
  return { v: 1, beta: Object.fromEntries(Object.keys(B.beta).map(k => [k, only(s.beta?.[k], x => Array.isArray(x) && x.length === 2 && x.every(n => n > 0 && Number.isFinite(n)))])),
    peaks: rows(s.peaks), left: rows(s.left), face: nums('face'), health: nums('health'), paused: s.paused === true, songs: only(s.songs, v => v === 1 || v === -1) };
}

// saved: the parsed mtlTaste (or null); store: where to save after each piece of evidence (localStorage in the page).
export function createTaste(saved, store) {
  let p = shaped(saved), set = newSet();
  const save = () => { try { store?.setItem('mtlTaste', JSON.stringify(api.toJSON())); } catch { /* full or blocked: keep going */ } };
  function add(t, w, from) {                                                       // DOWN passes `from`: what stayed the same gets 0.3 of the blame
    if (p.paused || !t || !w) return 0;
    for (const k in ATTR) {
      const v = valOf(t, k); if (v == null) continue;
      const ab = (p.beta[k][v] ??= [1, 1]); ab[w > 0 ? 0 : 1] += Math.abs(w) * (from && valOf(from, k) === v ? 0.3 : 1);
      const n = ab[0] + ab[1]; if (n > CAP_N) { ab[0] *= CAP_N / n; ab[1] *= CAP_N / n; }   // roughly the last 30 units count
    }
    save(); return w;
  }
  const face = () => { const f = p.face, acc = f.n ? f.hits / f.n : 0, base = f.n ? Math.max(f.likes, f.n - f.likes) / f.n : 0;
    return { ...f, acc, base, guess: f.likes >= f.n - f.likes ? 'like' : 'not like', ok: f.n >= 20 && acc - base >= 0.1 }; };
  const peak = q => { const i = p.peaks.findIndex(x => PEAK[x.cue] <= PEAK[q.cue]); p.peaks.splice(i < 0 ? p.peaks.length : i, 0, q); p.peaks.length = Math.min(p.peaks.length, 20); };
  const values = () => Object.entries(p.beta).flatMap(([kind, m]) => Object.entries(m).map(([value, [a, b]]) => ({ kind, value, a, b, mean: a / (a + b), n: a + b })));

  const api = {
    score(t) {                                                                     // −1..1; a value with little evidence stays near 0
      let s = 0, sw = 0;
      for (const [k, w] of Object.entries(ATTR)) { const v = valOf(t, k); if (v == null) continue; const [a, b] = p.beta[k][v] || [1, 1], n = a + b; s += w * (2 * a / n - 1) * (1 - 2 / (n + 2)); sw += w; }
      return sw ? s / sw : 0;
    },
    // o: { since_mix, bar_in, bars } for SKIP timing; { from } for DOWN; { v: −1..1 } for the brain. Returns the weight applied.
    evidence(t, kind, o = {}) {
      let w = W[kind];
      if (kind === 'SKIP') w *= o.since_mix < 16 ? 1.5 : o.bars && o.bar_in > 0.75 * o.bars ? 0.5 : 1;   // rejecting the new record / just tired of it
      if (kind === 'quiet') { const of = set.quiet, q = of[t.id] || 0; w = Math.min(w, QUIET_MAX - q); if (w < 1e-9) return 0; of[t.id] = q + w; }
      if (kind === 'brain') { if (!face().ok) return 0; w *= Math.max(-1, Math.min(1, +o.v || 0)); }
      return add(t, w, kind === 'DOWN' ? o.from : null);
    },
    // A key on the record playing. o: { t, bar_in, bars, since_mix, from, role, now, rose }. Adds the evidence and returns what the next pick
    // must do (wantPool below): UP locks sub and energy for 2 records; NEXT keeps the sub (a neighbour after 2 in one sub); DOWN goes
    // next door, to another sub; SKIP rules out the skipped {sub, energy}. Both, when the
    // record had just changed lane (from: the one before it), also say `back`: roam() returns to that lane, and no far pick for 20 min.
    // A record refused this way is out for the rest of the set. When it had raised the energy (rose: the level before it), that was too fast:
    // the level stays at the old one for 8 min, or until an UP or NEXT (research/dj-books.md C3; 20 min cost the first peak). HARDER and CALMER ask nothing of the record itself: plan() reads them
    // from the page's s.push, and from cues.push which record they were pressed on (false: a no to a rise has ended the push).
    onKey(key, o) {
      const t = o.t, now = o.now ?? Date.now(), sub = subOf(t), c = set.cues, atEdge = o.role === 'edge' || o.role === 'gated';
      this.evidence(t, key, o); set.keys[key]++;
      if (key === 'HARDER' || key === 'CALMER') { c.push = t; c.hold = null; save(); return {}; }
      if (key === 'UP' || key === 'NEXT') { c.hold = null; set.ups++; p.health.ups++; if (!p.paused) peak({ id: t.id, bar: Math.round(o.bar_in || 0), cue: key }); }
      if (key === 'UP') set.upSinceMix = true;
      if (key === 'DOWN' || key === 'SKIP') {
        set.bad.add(t.id); set.refused.add(t.id);                                 // bad: until it goes out
        if (o.rose != null) c.push = false, c.hold = { e: Math.min(o.rose, c.hold?.until > now ? c.hold.e : Infinity), until: now + HOLD };
      }
      if (key === 'SKIP') { set.skips++; p.health.skips++; set.sinceSkip = 0; }
      if (key === 'NEXT' || key === 'DOWN' || (key === 'UP' && atEdge)) c.edgeUntil = now + 600000;   // edge records open for 10 min after a cue
      c.edgeLikes = (key === 'UP' || key === 'NEXT') && atEdge ? c.edgeLikes + 1 : 0;
      if (c.edgeLikes >= 2) c.gated = true;                                       // two likes at the lane's edge open its gated records
      if ((key === 'DOWN' || key === 'SKIP') && o.role === 'gated') c.gated = false;
      set.rights = key === 'NEXT' ? (set.rightsSub === sub ? set.rights + 1 : 1) : 0; set.rightsSub = sub;
      const again = key === 'DOWN' && now - set.lastDown < 240000; if (key === 'DOWN') set.lastDown = now;
      const back = (key === 'DOWN' || key === 'SKIP') && o.from && !kin(t, o.from) ? { back: o.from } : null; if (back) c.nearUntil = now + M20;
      save();
      if (key === 'UP') return { lock: { sub, energy: t.energy, left: 2 } };
      if (key === 'NEXT') return { not: t.id, sub, neighbour: set.rights >= 2 };
      if (key === 'DOWN') return again ? { not: t.id, sub, neighbour: true, ...back } : { not: t.id, sub, axis: t, ...back };
      return { not: t.id, skipped: { sub, energy: t.energy }, ...back };
    },
    // A thumb on one record, after the set or on the start screen: the clearest evidence there is, and it needs no key during the set.
    // The same thumb again takes it back. Returns what stands.
    rate(t, v) {
      const was = p.songs[t.id] || 0; if (v === was) v = 0;
      if (was && !p.paused) for (const k in ATTR) { const ab = p.beta[k][valOf(t, k)], i = was > 0 ? 0 : 1; if (ab) ab[i] = Math.max(1, ab[i] - W.rate); }
      if (v) { p.songs[t.id] = v; add(t, v * W.rate); } else delete p.songs[t.id];
      save(); return v;
    },
    song: id => p.songs[id] || 0,
    mixed(out, heard = true) {                                                     // a mix landed: credit for the outgoing record, if somebody was there (heard) and nobody complained
      if (out && !set.bad.delete(out.id) && heard) add(out, W.mixout); set.upSinceMix = false;
    },
    luck: (id, rnd) => (set.luck[id] ??= rnd()),                                  // how much a record appeals to the DJ tonight, 0..1: drawn once a set, so his plan does not change its mind
    refused: id => set.refused.has(id),
    disliked: id => set.bad.has(id),                                               // a ↓ or skip on this record, still playing
    close(c) {                                                                     // { id, bars_in, bars_since_mix, t, how }: tab closed or Finish
      if (p.paused) return;
      const near = c.bars_since_mix < 32;
      if (near) { set.closes++; p.health.closes++; if (!set.upSinceMix) add(c.t, W.close); }
      p.left = [...p.left, { id: c.id, bars_in: Math.round(c.bars_in || 0), bars_since_mix: Math.round(c.bars_since_mix || 0), how: c.how }].slice(-20);
      save();
    },
    loved: id => p.songs[id] === 1 || p.peaks.some(x => x.id === id && x.cue === 'UP'),   // a thumb up or an ↑ on this very record, in any set
    peak(q) { peak({ id: q.id, bar: Math.round(q.bar || 0), cue: q.cue }); save(); },
    faceCheck(predLike, liked) { if (p.paused) return; const f = p.face; f.n++; f.hits += +(predLike === liked); f.likes += +liked; save(); },
    get faceOK() { return face().ok; },
    get cues() { return set.cues; },
    get paused() { return p.paused; },
    set paused(v) { p.paused = !!v; save(); },
    tick(min) { set.min += min; p.health.min += min; set.sinceSkip += min; set.longest = Math.max(set.longest, set.sinceSkip); p.health.longest = Math.max(p.health.longest, set.sinceSkip); },
    load(saved) { p = shaped(saved); },                                            // another tab wrote it: take it over, this set's own counts stay
    newSet() { set = newSet(); p.health.sets++; save(); },
    health(all) { const h = all ? p.health : set, hr = Math.max(h.min, 1) / 60; return { min: h.min, skips_per_h: h.skips / hr, ups_per_h: h.ups / hr, longest: h.longest, closes: h.closes, keys: set.keys }; },
    values,
    card() {
      const sure = n => (n > 20 ? 'sure' : n >= 12 ? 'fairly sure' : 'a guess'), vs = values().filter(v => v.n > 2.5);
      const styles = distinct(vs.filter(v => v.kind === 'genre' || v.kind === 'sub')).sort((a, b) => Math.abs(b.mean - 0.5) * b.n - Math.abs(a.mean - 0.5) * a.n).slice(0, 6).map(v => ({ ...v, label: label(v), sure: sure(v.n) }));
      const tempo = vs.filter(v => v.kind === 'bpm' && v.mean > 0.55).sort((a, b) => b.mean - a.mean)[0];
      return { styles, tempo: tempo && `${tempo.value}–${+tempo.value + 4} BPM`, peaks: p.peaks.filter((x, i, l) => l.findIndex(y => y.id === x.id) === i).slice(0, 5), set: api.health(), all: api.health(true), sets: p.health.sets, face: face(), paused: p.paused };
    },
    toJSON() { return Object.fromEntries(SAVED_KEYS.map(k => [k, p[k]])); },
    forget({ storage = store, fetch = globalThis.fetch } = {}) {                   // one "Forget me": taste, feedback and the brain (trained on the face)
      p = blank(); set = newSet(); for (const k of ['mtlTaste', 'mtlFeedback', 'mtlProfiles', 'mtlPlayed', 'mtlOpen']) storage?.removeItem(k);
      return fetch('/api/brain', { method: 'DELETE' });
    },
  };
  return api;
}

// ---------- the lane: a chosen genre plays that genre ----------
// Records without a `lanes` sidecar (the listener's own files, or before the crate is retagged) get one from their style.
const STYLES = {
  psy: ['Psytechno', 'Progressive psytrance', 'Full-on psytrance', 'Goa trance', 'Dark psytrance', 'Hi-tech psytrance'],
  techno: ['Minimal', 'Dub techno', 'Deep techno', 'Detroit techno', 'Techno', 'Acid techno', 'Industrial techno', 'Hard techno'],
  house: ['Deep house', 'Tech house', 'Progressive house'], melodic: ['Melodic techno', 'Progressive trance', 'Progressive house'],
  trance: ['Trance', 'Progressive trance', 'Goa trance', 'Progressive psytrance'],
};
// Tempo windows per lane (genre-crate §4.2): [core lo, core hi, edge lo, edge hi]. Outside the core window a record is at most edge,
// outside the edge window it is gated.
const WIN = { psy: [136, 148, 125, 152], techno: [130, 145, 115, 148], house: [122, 130, 118, 132], melodic: [120, 128, 115, 134], trance: [130, 142, 124, 148] };
const ROLES = ['core', 'edge', 'gated'], DOOR = { house: 'melodic', melodic: 'house' };
export function roleOf(t, style) {
  if (t.genre == null) return undefined;                                           // no style in the name: "A mix" only
  const l = t.lanes ?? Object.fromEntries(Object.keys(STYLES).filter(s => STYLES[s].includes(t.genre)).map(s => [s, 'core'])), w = WIN[style];
  // House and melodic are each other's edge for real records (both lanes are small), but no afro house in melodic. A sidecar that names the lane decides.
  const r = l[style] ?? (t.own && l[DOOR[style]] === 'core' && !(style in l) && t.genre !== 'Afro house' ? 'edge' : undefined);
  if (!ROLES.includes(r) || !w || !t.bpm) return ROLES.includes(r) ? r : undefined;
  return ROLES[Math.max(ROLES.indexOf(r), t.bpm >= w[0] && t.bpm <= w[1] ? 0 : t.bpm >= w[2] && t.bpm <= w[3] ? 1 : 2)];
}
// s: { lead, played: {id: ms last started}, now, edge, gated, score }. Core always; edge when s.edge (an arc dip or peak, or a cue);
// gated only when s.gated (an explicit cue). Nothing replays within 45 min. An exhausted pool replays the most-liked older record.
// s.whole: the whole allowed pool, replays included, for choose(), which gets the 45-min plays in m.recent and only repeats one to avoid an energy jump.
export const NO_REPEAT = 45 * 60000;
export function lane(crate, style, s = {}) {
  const now = s.now ?? Date.now(), played = s.played || {}, mix = style === 'mix';
  const inLane = mix ? crate.slice() : crate.filter(t => roleOf(t, style));
  const role = t => (mix ? 'core' : roleOf(t, style)), ok = t => role(t) === 'core' || (role(t) === 'edge' && s.edge) || (role(t) === 'gated' && s.gated);
  const fresh = t => t !== s.lead && !(now - (played[t.id] ?? -Infinity) < NO_REPEAT);
  const liked = list => list.filter(t => t !== s.lead).sort((a, b) => (s.score?.(b) ?? 0) - (s.score?.(a) ?? 0) || (played[a.id] ?? 0) - (played[b.id] ?? 0)).slice(0, 1);
  const allowed = inLane.filter(ok), open = inLane.filter(t => role(t) !== 'gated');
  if (s.whole) return first((allowed.some(fresh) ? allowed : open).filter(t => t !== s.lead), inLane.filter(t => t !== s.lead), inLane);
  // ponytail: an exhausted core takes fresh edge records before it replays; it never takes gated ones without a cue.
  return first(allowed.filter(fresh), open.filter(fresh), liked(allowed), liked(open), liked(inLane), inLane);
}

// How far apart two records are: kin share a family or a lane; far ones share neither, and their families don't border each other.
const lanesOf = t => Object.keys(WIN).filter(k => roleOf(t, k));
export const FAM_NB = { house: ['minimal', 'melodic', 'dub'], minimal: ['house', 'techno', 'dub'], dub: ['techno', 'minimal', 'house'], techno: ['dub', 'minimal', 'acid', 'psy', 'trance'],
  melodic: ['house', 'trance', 'techno'], acid: ['techno', 'psy'], trance: ['melodic', 'psy', 'techno'], psy: ['trance', 'acid', 'techno', 'darkpsy'], darkpsy: ['psy'] };
export const kin = (a, b) => FAMILY[a.genre] === FAMILY[b.genre] || lanesOf(a).some(k => roleOf(b, k));
export const isFar = (a, b) => !kin(a, b) && !FAM_NB[FAMILY[a.genre]]?.includes(FAMILY[b.genre]);

// Dizzy in "A mix" (DJ-PLAN §1): chapters of 2-3 kin records, at most one far pick per 20 min, and one story reset per 20 min: from
// energy 4-5 down to 1-2, then straight back up; no other pick drops the energy by 2. A ↓ or skip on a record that had just changed the
// lane returns to the one before (`back`), with no far pick for 20 min. What a key asked for (asked) comes before chapters and story.
// log: this set's records with their start, [{ t, at }], the one playing last.
export function roam(pool, log, { now, nearUntil = 0, back, asked }) {
  const lead = log.at(-1).t, prev = log.at(-2)?.t, falls = (a, b) => a.energy - b.energy >= 2, quiet = f => now - (log.findLast((x, i) => i && f(log[i - 1].t, x.t))?.at ?? -Infinity) >= M20;   // none for 20 min
  if (back) return first(pool.filter(t => kin(t, back)), pool);
  if (now < nearUntil || !quiet(isFar)) pool = first(pool.filter(t => !isFar(lead, t)), pool);
  if (asked) return pool;
  let run = 1; while (run < log.length && kin(log.at(-run).t, log.at(-run - 1).t)) run++;
  const reset = run > 1 && lead.energy >= 4 && now - log[0].at >= M20 && quiet(falls);
  const climb = prev && falls(prev, lead), story = t => (reset ? t.energy <= 2 : climb ? t.energy >= 4 : !falls(lead, t)), chapter = t => (run === 2 || kin(t, lead) === run < 2);
  const both = pool.filter(t => story(t) && chapter(t)), l = [pool.filter(chapter), pool.filter(story)]; return first(both, ...(run < 2 && !climb ? l : l.reverse()), pool);
}

// What has not been heard comes before any wish or colour: in a small subgenre a wish could otherwise only be met by the record that
// just played. recent: the ids of the last 45 min, oldest first. An energy step over 1 is a bigger jolt than an early repeat, so within
// one step it tries fresh records, then those 5+ plays ago, then 3+, then any; only then a jump.
export function freshFirst(pool, lead, recent = []) {
  const near = t => lead?.energy == null || t.energy == null || Math.abs(t.energy - lead.energy) <= 1, but = (list, f = () => true) => pool.filter(t => f(t) && !list.includes(t.id));
  return first(but(recent, near), but(recent.slice(-4), near), but(recent.slice(-2), near), but([], near), but(recent), but(recent.slice(-4)), pool);
}

// What the last key asks of the next pick. want = { lock, next } from onKey; each step relaxes only when nothing passes. A SKIP's rule
// (another sub or energy, and the tempo within `cap`) comes even before what was not heard yet. A mix a key asked for comes at the next
// phrase, so a record within 3.5% of the tempo now, which the engine can blend (up to 4%, and the DJ may still ride a little until then), goes first down the whole list; further away it has to cut.
// (want.ride, see wish(): it comes in its own time, `left` bars from now, and the DJ rides 1 BPM per 16 bars of it, by up to 4%.)
export function wantPool(pool, want = {}, lead, recent, contrast, { bpm, cap, left = 0 } = {}) {      // contrast (Dizzy in "A mix"): any energy step
  const { lock, next: k } = want, ride = mid((left - 23) / 16 / bpm, 0, 0.04) || 0, reach = 0.035 + (want.ride ? ride : 0), sk = k?.skipped, same = s => t => subOf(t) === s, near = s => t => nb(s).includes(subOf(t));
  // Real records (own) come before generated ones, when one fits: not heard yet, close in tempo and energy, and not more of what was just turned down.
  const no = sk || (k?.axis && { sub: k.sub, energy: k.axis.energy }), real = pool.filter(t => t.own && t !== lead && t.id !== k?.not && !recent?.includes(t.id) && (!bpm || Math.abs(t.bpm / bpm - 1) <= (cap || (k ? reach : 0.08)))   // ↑ alone: there is time to ride the tempo
    && (contrast || lead?.energy == null || t.energy == null || Math.abs(t.energy - lead.energy) <= 1) && !(no && subOf(t) === no.sub && t.energy === no.energy && (sk || (bin(t) === bin(k.axis) && !!t.vocal === !!k.axis.vocal))));
  let c = first(real, pool.filter(t => t !== lead && t.id !== k?.not));
  if (sk) c = first(c.filter(t => !(subOf(t) === sk.sub && t.energy === sk.energy)), c);
  if (cap) c = first(c.filter(t => Math.abs(t.bpm / bpm - 1) <= cap), c);
  const within = x => t => t.beatless || Math.abs(t.bpm / bpm - 1) <= x, blends = within(reach);
  if (k && !sk && !k.axis && bpm && !contrast) c = first(c.filter(t => blends(t) && !recent.slice(-4).includes(t.id)), c);      // →: a record from 5+ plays ago that blends comes before a new one at a far tempo
  c = freshFirst(c, contrast ? null : lead, recent);
  const nearest = ok => (...l) => first(...(bpm ? l.map(c => c.filter(ok)) : []), ...l), pick = nearest(blends);
  if (lock) { const e = t => t.energy === lock.energy, s = lock.sub; c = nearest(k ? blends : within(0.035 + ride))(c.filter(t => same(s)(t) && e(t)), c.filter(same(s)), c.filter(t => near(s)(t) && e(t)), c.filter(e), c); }   // ↑ alone: there is time to ride the tempo, but not any distance
  if (!k || sk) return pick(c);
  if (k.neighbour) return pick(c.filter(near(k.sub)), c.filter(same(k.sub)), c);
  if (k.axis) {                                                                    // DOWN: next door, then any other sub; only then the same one with exactly one of energy (one step), tempo bin, vocal changed
    const a = k.axis, de = t => Math.abs((t.energy ?? 0) - (a.energy ?? 0)), one = t => de(t) <= 1 && (de(t) > 0) + (bin(t) !== bin(a)) + (!!t.vocal !== !!a.vocal) === 1;
    return first(pick(c.filter(near(k.sub)), c.filter(t => !same(k.sub)(t)), c.filter(t => same(k.sub)(t) && one(t))), pick(c));
  }
  return pick(c.filter(same(k.sub)), c.filter(near(k.sub)), c);                   // NEXT: another record of the same sub
}

// When each record last played, and nothing else, kept in this browser (localStorage mtlPlayed) so that two days differ: the last 30 days,
// 300 records at most. dj.js reads and writes it through this.
export const playedLog = (m, now = Date.now()) => Object.fromEntries(Object.entries(m || {}).filter(([, at]) => at <= now && now - at < 30 * DAY).sort((a, b) => b[1] - a[1]).slice(0, 300));

// ---------- planning ahead: the picks nobody asked for ----------
// A small beam search over paths of DEEP records: the WIDE best are kept at every step and only the first record is played, because after the
// next mix or key it plans again. The points of a step: 60 the energy the moment wants, 50 taste, 30 how well the two records mix (the table, dj-mixes.js), 60 not
// heard in the last days, 50 less for a record of this set, 10 variety, and the DJ's own character; a step further ahead counts 0.85 of the one before it.
const DEEP = 4, WIDE = 24, AHEAD = 0.85, AGAIN = 45 * 60000, LAST = 8, OWN = 35, SOFT = 3, REPLAY = 50;
const mid = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const levelOf = (t, book) => book?.track(t.id)?.e ?? 2 * (t.energy ?? 3) - 1;       // energy 1..10: measured, or from the hand tag 1..5
export const riseFrom = (a, b, book) => (a && levelOf(b, book) - levelOf(a, book) >= 1 ? levelOf(a, book) : null);       // the level before b, when b raised the energy
export const artistOf = t => (t.title?.includes(' - ') ? t.title.split(' - ')[0] : null);
const hardest = t => { const l = lanesOf(t); return l.length > 0 && l.every(k => roleOf(t, k) === 'gated'); };   // these wait for a key in "A mix" too
// When every record last played, this set and before it; and what was heard in this set or the last 90 minutes: id -> how many plays ago.
// How much of the DJ's favourite sound (pref: his knobs) a record has, 0..1, against the others in the list; 0.5 for somebody without one.
const flavour = (list, pref = {}, book) => {
  const point = (t, k) => book?.track(t.id)?.knobs?.[k] ?? t.point?.[k] ?? 0.5, ks = Object.entries(pref).filter(([, w]) => w), n = list.length || 1, wide = Math.hypot(...ks.map(([, w]) => w)) || 1;
  const stat = ks.map(([k, w]) => { const l = list.map(t => point(t, k)), m = l.reduce((a, v) => a + v, 0) / n; return [k, w, m, Math.sqrt(l.reduce((a, v) => a + (v - m) ** 2, 0) / n) + 0.03]; });
  return t => mid(0.5 + stat.reduce((a, [k, w, m, sd]) => a + w * (point(t, k) - m) / sd, 0) / wide / 4, 0, 1);
};
const heardAt = s => { const h = { ...s.played }; for (const x of s.log || []) h[x.t.id] = x.at; return h; };
const playsAgo = (s, h) => { const here = new Set(s.log?.map(x => x.t.id)); return new Map(Object.entries(h).filter(([id, at]) => here.has(id) || s.now - at < AGAIN).sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i])); };

// What always holds: an energy step of at most 1, and at most 3% of tempo at the mix. The engine rides the master towards the next record
// (nudge() in dj-engine.js: 1 BPM per 16 bars, up to 4% off the one playing, into the persona's tempo range when that is within 3% of the
// record), so there() is where it will be when the mix comes: settled 8+ bars ahead, and a breakdown swap can come 8 bars early, or 16 for a
// persona that likes them. No record of the last 8 plays; no artist of the last 3 records when something else fits. Real records (own) not
// heard in this set come first, unless the listener clearly dislikes them; then, on their merits, generated ones not heard and what was heard
// 45+ minutes ago; then the oldest. Of each kind what is kin before what is next door, and what is further off (apart()) only before a repeat.
// Returns null only when the crate has no other record. (AGAIN is 45 minutes, not 90, because the listener prefers real music.)
export function plan(s, crate, rnd = Math.random) {
  const { style, lead, bpm, now, working, taste, book, mind = {}, log = [], edge, closing, push = 0 } = s, P = PERSONA[s.persona] || {}, mix = style === 'mix', cues = taste.cues || {}, range = P.bpm;
  const heard = heardAt(s), ago = playsAgo(s, heard), start = s.minute || 0;
  const own = b => (range && Math.abs(mid(b, ...range) / b - 1) <= 0.03 ? mid(b, ...range) : b);
  const K = (a, b) => Math.exp(-(dist(a, b) ** 2) / 0.0288), ses = t => (!t.point ? 0 : mid((mind.liked || []).reduce((v, l) => v + l.w * K(t.point, l.p), 0) - 1.5 * (mind.disliked || []).reduce((v, l) => v + l.w * K(t.point, l.p), 0), -1, 1));
  const card = t => { const b = book?.track(t.id);
    return { t, e: levelOf(t, book), top: b?.top ?? 0.5, plays: Math.max(b?.stay ?? 0, (P.play ?? 0.8) * ((t.an?.bars ?? b?.bars ?? 160) - 32)), fam: FAMILY[t.genre], sub: subOf(t), lanes: lanesOf(t), core: !mix && roleOf(t, style) === 'core', art: artistOf(t), at: ago.has(t.id) ? heard[t.id] : null, ago: ago.get(t.id) ?? Infinity,
      like: taste.score(t) + (taste.song?.(t.id) > 0 ? 0.3 : 0), loved: !!taste.loved?.(t.id), real: !!t.own }; };
  const L = card(lead), hold = cues.hold?.until > now ? cues.hold : null, others = crate.filter(t => t !== lead), all = first(others.filter(t => (mix ? !hardest(t) : ['core', 'edge', cues.gated && 'gated'].includes(roleOf(t, style)))), others.filter(t => roleOf(t, style)), others).map(card);
  // What a record is worth by itself. The DJ's character is in his favourite knobs against the rest of the pool (without one everybody gets the
  // middle), his tempo range, and how far he lets chance in (risk). Real records are worth OWN more; without a beat, or over in a minute, less.
  const taking = flavour(all.map(x => x.t), mind.pref, book);
  for (const x of all) {
    x.mine = taking(x.t);
    const out = range && !x.t.beatless ? Math.abs(mid(x.t.bpm, ...range) / x.t.bpm - 1) : 0, days = heard[x.t.id] == null ? 5 : (now - heard[x.t.id]) / DAY;
    x.worth = 50 * mid(0.5 + 0.75 * x.like + 0.15 * ses(x.t), 0, 1) + (start < 45 ? 60 : 10) * Math.min(1, days / 5)      - (out > 0.03 ? 10 : out > 0 ? 3 : 0) - (!mix && !x.core && !edge ? 5 : 0) + (x.t.own ? OWN : 0) - (x.t.beatless ? 25 : 0) - Math.max(0, 64 - x.plays) / 2 + (mind.goal && x.t.point ? 25 * K(x.t.point, mind.goal) : 0) + (25 + 8 * (P.risk ?? 0)) * taste.luck(x.t.id, rnd);
  }
  // How far b is from a: 0 kin (or, not working, next door), 1 next door, 2 further, or without a beat. (Dizzy goes next door by a cut
  // only, kindFor() in dj-engine.js: not while working.)
  const apart = (a, b) => { const door = !mix || (FAM_NB[a.fam]?.includes(b.fam) && !(working && P.modes)); return b.t.beatless ? 2 : a.fam === b.fam || (mix ? a.lanes.some(k => b.lanes.includes(k)) : b.core) || (door && !working) ? 0 : door ? 1 : 2; };
  // Two records that followed each other in this set, or the last time they played (before: mtlPlayed as it was when the set began), go together
  // again only when little else fits: days and hours that share their records can still differ in order.
  const order = [...Object.entries(s.before || {}).sort((x, y) => x[1] - y[1]), ...log.map(x => [x.t.id, x.at])], went = new Set(order.slice(1).flatMap(([id, at], i) => (at - order[i][1] < M20 ? [`${order[i][0]}>${id}`] : [])));
  // How long the engine would blend into b, and how many bars from now: it leaves the record playing where the table's best mix of the two starts
  // (aim() in dj-engine.js), which can be well before s.left says; for two that are not in the table its rules may come a phrase early. s.bar: the bar playing now;
  // s.came: the one this record came in on; s.near: the one the DJ would like to leave on, which is not s.left's: that has found its phrase line already.
  const len = b => P.blend || (['psy', 'darkpsy'].includes(b.fam) ? 16 : 32), leave = b => {
    const bar = s.bar || 0, left = s.left || 0, known = book?.track(lead.id), stay = Math.max(known?.stay ?? 0, bar + 4), list = book?.options(lead.id, b.t.id) || [];
    const from = x => pick(list, s.near ?? bar + left, len(b), o => o[0] >= x && o[2] >= len(b) / 2), o = from(Math.max(stay, (s.came || 0) + 0.45 * (known?.bars ?? 0))) ?? from(stay); return o ? Math.min(left, o[0] - bar) : left - 16;
  };
  // HARDER or CALMER (push, from the page: 1 or -1 at the press, 0 again after 20 minutes): the level wanted moves by up to 2.5 from the record it was
  // pressed on. Until that record is gone the mix is coming at once (the closing one too): no time to ride the tempo, and a cut or a bigger step rather than no answer.
  const way = Math.sign(push), hard = Math.abs(push), said = cues.push ?? lead, base = levelOf(said, book), now4 = hard > 0 && said.id === lead.id;
  // What can follow a, and the points of the pair itself. The master has until the mix to travel: 1 BPM per 16 bars, settled 8 bars ahead. plays: how
  // many bars a record is heard, from its mix in to the next one; about 24 of them are gone when its own mix has landed.
  const follow = (a, bpm) => all.flatMap(b => {
    const asked = (now4 || closing) && a === L; if (b === a || (a.t.energy != null && b.t.energy != null && Math.abs(a.t.energy - b.t.energy) > (asked ? 2 : 1))) return [];
    const far = asked ? 0 : Math.max(0, (a === L ? leave(b) : a.plays - 24) - 23) / 16, there = bpm + mid(mid(own(b.t.bpm), a.t.bpm * 0.96, a.t.bpm * 1.04) - bpm, -far, far); if (!(a.t.beatless || b.t.beatless) && Math.abs(b.t.bpm / there - 1) > (asked ? 0.08 : 0.03)) return [];
    const fit = book?.fit(a.t.id, b.t.id, len(b)), near = a.sub === b.sub ? 1 : nb(a.sub).includes(b.sub) ? 0.7 : a.fam === b.fam ? 0.5 : 0, level = a === L && hold ? Math.min(a.e, hold.e) : a.e, off = book?.misfit?.(a.t.id, b.t.id);   // off: how out of tune the two are, 0..1; null: unknown
    return [{ b, apart: apart(a, b), v: 30 * (fit == null ? 0.5 : mid((fit - 0.62) / 0.3, 0, 1)) + 10 * (P.stick ?? 0.5) * near - (off == null ? 0 : 30 * (P.key ?? 0.5) * (off - 0.5)) - (hard ? 0 : Math.min(12, 6 * Math.max(0, Math.abs(b.e - level) - 1.5))) - (a.t.beatless || b.t.beatless ? 0 : 100 * Math.abs(b.t.bpm / a.t.bpm - 1)) - (went.has(`${a.t.id}>${b.t.id}`) ? 10 : 0) }];
  });
  const rows = new Map(), ways = p => rows.get(p.a) ?? rows.set(p.a, follow(p.a, p.n ? own(p.a.t.bpm) : bpm)).get(p.a);
  // The records that may come after path p, best tier only. gap: how many plays ago a record must have been at least.
  // What the moment asks for comes before all of that: the way a HARDER or CALMER points, a calm record to close with (a loved one if there is one),
  // and while working nothing loud and no vocals. A real record that is too hard for now waits its turn with the generated ones, so the peak still has some.
  const soon = x => Math.abs(x.b.t.bpm / bpm - 1) <= 0.035, asks = closing ? [...['loved', 'real'].map(k => x => soon(x) && x.b[k] && x.b.at == null && Math.abs(x.b.e - 4) <= 2), x => soon(x) && Math.abs(x.b.e - 4) <= 1.5, x => Math.abs(x.b.e - 4) <= 2, x => x.b.e < 6.5]
    : [...(hard > 0.5 ? [...(way > 0 ? [1.5, 1, 0.5] : [1.5, 1]).map(d => x => soon(x) && (x.b.e - base) * way >= d), ...[1.5, 0.5, -1.5].map(d => x => (x.b.e - base) * way >= d)] : []), ...(working ? [x => !x.b.t.vocal && (push > 0 || x.b.e <= 7.5), x => !x.b.t.vocal] : [])];
  const next = (p, gap) => {
    const free = ways(p).filter(x => x.b.ago + p.n >= gap && !p.path.includes(x.b)), calm = first(...asks.map(f => free.filter(f)), free), aim = target(start + (p.at - now) / 60000, p.at), tier = x => (x.b.at == null ? (x.b.t.own && x.b.like > -0.3 && x.b.e - aim <= 2 && aim - x.b.e <= SOFT ? 0 : 1) : p.at - x.b.at >= AGAIN ? 1 : 2), lists = l => [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [2, 1]].map(([d, n]) => l.filter(x => x.apart <= d && tier(x) === n));
    const olds = calm.filter(x => tier(x) === 2).sort((x, y) => x.b.at - y.b.at); return first(...lists(calm.filter(x => !x.b.art || !p.arts.includes(x.b.art))), ...lists(calm), olds.slice(0, Math.ceil(olds.length / 3)));
  };
  // The energy wanted at a minute of the set: the persona's arc, or while working the level playing, never far from the middle; after a no to a rise (hold)
  // not above the old one; moved by a push; and calm for the last record.
  const target = (min, at) => { const t = Math.min(working ? mid(L.e, 3, 6) : P.arc ? 2 * arcAt(P, min) - 1 : L.e, hold && at < hold.until ? hold.e : 99);
    return closing ? 4 : mid((1 - hard) * t + hard * (way * Math.max(way * t, way * base) + 2.5 * way), 1, 10); };
  const worth = (p, { b, v }) => {
    const min = start + (p.at - now) / 60000, aim = target(min, p.at), peak = aim >= 7.5, stay = (p.at - p.since) / 60000, same = b.sub === p.a.sub, side = nb(p.a.sub).includes(b.sub);
    // Variety. Working: one colour for 20-30 minutes, then the one next door. "A mix": 4-6 records in one world, then one next to it not heard yet
    // in this set, if the listener has nothing against it. A lane: not more than 3 of one subgenre in a row.
    const change = working ? (stay < 20 ? (same ? 1 : side ? 0.5 : 0) : side ? 1 : same ? Math.max(0, (30 - stay) / 10) : 0.4)
      : mix ? 2 * (p.fams < 4 ? (b.fam === p.a.fam ? 0.6 : 0.2) : b.fam === p.a.fam ? 0 : !p.seen.includes(b.fam) && b.like > -0.1 ? 1 : 0.3) : !same || p.subs < 3 ? 1 : p.subs < 4 ? 0.4 : 0;
    // His favourite sound counts most where a set is remembered: in the first 6 records and at the peak, which is also where a loved record goes.
    return b.worth + v + 60 * Math.max(0, 1 - Math.abs(b.e - aim) / 5) + 10 * change + (log.length + p.n < 6 || peak ? 30 : 12) * b.mine + (peak && b.loved && b.e >= 7 ? 15 : 0) - (b.at == null ? 0 : REPLAY) - (working || min < 15 ? 8 * b.top : 0);   // softer tops while working and in the warm-up
  };
  const run = f => { let n = 1; while (n < log.length && f(log.at(-n - 1).t) === f(lead)) n++; return n; }, subs = run(subOf);
  const begin = { a: L, n: 0, path: [], v: 0, at: now + (s.left || 0) * 240000 / bpm, since: log.at(-subs)?.at ?? now, subs, fams: run(t => FAMILY[t.genre]), seen: [...new Set(log.map(x => FAMILY[x.t.genre])), L.fam], arts: [...log.slice(-3).map(x => artistOf(x.t)), L.art] };
  const near = x => L.t.energy == null || x.t.energy == null || Math.abs(x.t.energy - L.t.energy) <= 1, off = x => Math.abs(x.t.bpm / bpm - 1), by = (f, l) => l.sort((x, y) => f(x) - f(y))[0]?.t;
  const deep = closing ? 1 : DEEP, search = gap => {
    let paths = [begin], best = null;
    for (let k = 0; k < deep && paths.length; k++) {
      paths = paths.flatMap(p => next(p, gap).map(x => { const { b } = x, same = b.sub === p.a.sub, w = worth(p, x) + (!k && b.t === s.next ? 6 : 0);      // the record on the deck stays there unless another is clearly better
        return { a: b, n: k + 1, path: [...p.path, b], v: p.v + AHEAD ** k * w, at: p.at + b.plays * 240000 / b.t.bpm, since: same ? p.since : p.at, subs: same ? p.subs + 1 : 1, fams: b.fam === p.a.fam ? p.fams + 1 : 1, seen: [...p.seen, b.fam], arts: [...p.arts.slice(-2), b.art] }; })).sort((x, y) => y.v - x.v).slice(0, WIDE);
      if (k === DEEP - 1) for (const p of paths) p.v += 5 / 3 * Math.min(3, next(p, gap).filter(x => x.b.at == null && x.v > 15).length);   // 3 good ways on
      for (const p of paths) if (!best || p.v > best.v) best = p;
    }
    return best?.path[0].t;
  };
  // Where nothing fits that is 8 plays old: the nearest tempo the engine can still blend, then what is 5 plays old, then 3, then any tempo.
  return search(LAST) ?? by(off, all.filter(x => x.ago >= LAST && near(x) && off(x) <= 0.04)) ?? search(5) ?? search(3) ?? by(off, all.filter(x => x.ago >= LAST && near(x))) ?? by(off, all.filter(near)) ?? by(off, all) ?? null;
}

// ---------- the next record. dj.js and the crowd simulation (test/taste.test.mjs) both run exactly this ----------
// Nobody asked for anything: plan(). A key did (want: UP's lock, NEXT, DOWN, SKIP), or Dizzy roams "A mix": inside the lane chosen at the
// start (lane(): core, edge on a cue or an arc dip or peak, gated only after an explicit cue), what the key asked for (wantPool), and choose()
// scores what is left. There too nothing of the last 8 plays, and no artist of the last 3 records, while something else answers the key.
// s: { crate, style, lead, next (cued now), bpm (the master's), played: {id: ms}, before (the same, as the set began), now, minute (of the
// set), persona (id), working, closing (the last record of the set: a calm one), push (-1..1: calmer or harder, see plan()), picks (mixes so far),
// left (bars to the next mix), bar (of the lead), came (the bar it came in on), near (the bar the DJ would like to leave on), log (this set's records, see roam()),
// book (dj-mixes.js), want, taste, mind (liked, disliked, pref, goal, cur), far (a SKIP), second (the 2nd in 2 min) }
// A record with a thumb down is not played again, nor one refused (a DOWN or SKIP) in this set, unless nothing else in the lane is left.
const welcome = (crate, taste, left) => { const ok = crate.filter(t => !(taste.song?.(t.id) < 0)), set = ok.filter(t => !taste.refused?.(t.id)); return [set, ok].find(l => left(l).length) ?? crate; };
export function nextRecord(s, rnd) {
  const { style, lead, bpm, played, now, working, taste, want = {} } = s, crate = welcome(s.crate, taste, c => lane(c, style, { lead, played, now }).filter(t => t !== lead)), P = PERSONA[s.persona] ?? null, book = s.book, push = taste.cues.push === false ? 0 : s.push || 0;
  const arc = working || !P?.arc ? null : arcAt(P, s.minute);                  // the persona's energy arc now; none while working
  const edge = taste.cues.edgeUntil > now || (arc != null && (arc <= 2.5 || arc >= 4.5)), pool0 = o => lane(crate, style, { lead, played, now, edge, gated: taste.cues.gated, score: taste.score, whole: true, ...o });
  const recent = Object.entries(played).filter(([, at]) => now - at < NO_REPEAT).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  // What a key asked for holds in working mode too: there as well the next record is the answer to the key.
  const asked = want.next || want.lock, roams = !working && s.persona === 'dizzy' && style === 'mix', contrast = roams && s.picks % 2 === 1;
  if (s.closing || (!asked && (!roams || Math.abs(push) > 0.5))) return plan({ ...s, edge, push }, crate, rnd);
  const ago = playsAgo(s, heardAt(s)), rested = l => first(l.filter(t => !(ago.get(t.id) < LAST)), l), arts = (s.log || []).slice(-3).map(x => artistOf(x.t)); let pool = rested(pool0());
  if (roams && !asked) pool = first(pool.filter(t => !ago.has(t.id)), pool);        // the whole crate is open here: nothing twice
  if (roams) pool = roam(pool, s.log, { now, nearUntil: taste.cues.nearUntil, back: want.next?.back, asked });
  if (roams && !asked && push >= 0 && !(taste.cues.hold?.until > now) && arcAt(P, s.minute + (s.left || 0) * 4 / bpm + 2) >= 4.5) pool = first(pool.filter(t => levelOf(t, book) >= 6), pool);   // when the record comes near the peak of his arc, it is one, unless a key just asked for less
  pool = wantPool(want.lock ? [...new Set([...pool, ...rested(pool0({ edge: true })).filter(t => subOf(t) === want.lock.sub)])] : pool, want, lead, recent, contrast, { bpm, left: s.left, cap: s.far && farTempoCap(s.second) });
  if (s.far && pool.includes(s.next)) return s.next;                               // a SKIP takes the record already on the deck when it will do: it lands sooner
  if (!pool.length) return null;
  pool = first(pool.filter(t => !artistOf(t) || !arts.includes(artistOf(t))), pool);
  if (working) pool = first(pool.filter(t => levelOf(t, book) <= 7.5), pool);
  if (!contrast) { const fit = t => (book?.fit?.(lead.id, t.id, 16) ?? 0.6) >= 0.6; pool = first(pool.filter(t => fit(t) && !(book?.misfit?.(lead.id, t.id) > 0.35)), pool.filter(fit), pool); }
  return choose({ ...s.mind, bpm, recent, sticky: s.next?.id, persona: P, sub: lead.sub, energy: lead.energy,
    taste: t => (working ? 1.5 : 0.8) * taste.score(t) + (taste.song?.(t.id) > 0 ? 0.3 : 0), skipped: want.next?.skipped, energyTarget: 1.25 * push + Math.min(arc ?? lead.energy ?? 3, taste.cues.hold?.until > now ? (taste.cues.hold.e + 1) / 2 : 5), contrast }, pool, s.far, rnd);   // without an arc: a plateau at the playing record
}
// The record that opens a set: a calm one (level 5 or less) of the lane, core or edge; real ones first, and generated ones only to have 5 to choose from.
// Taste decides first, a record the listener loved itself most of all; then what was not played in the last 3 days, the DJ's favourite sound, and a
// little chance. Never the one that opened the last set (last: its id): after a 2-hour set nearly the whole lane was played yesterday.
export function warmStart(all, style, taste, played, rnd = Math.random, book = null, now = Date.now(), last = null, persona = null) {
  const crate = welcome(all, taste, c => lane(c, style, { played, now })), calm = t => levelOf(t, book) + (style === 'mix' ? (t.bpm - 120) / 6 : 0), other = l => first(l.filter(t => t.id !== last), l);
  const open = other(first(crate.filter(t => !t.beatless && (t.an?.bars ?? book?.track(t.id)?.bars ?? 999) >= 120 && (style === 'mix' ? !hardest(t) : ['core', 'edge'].includes(roleOf(t, style)))), crate)).sort((a, b) => calm(a) - calm(b)), soft = open.filter(t => levelOf(t, book) <= 5), real = soft.filter(t => t.own);
  const pool = first([...real.filter((t, i) => i < Math.max(5, Math.ceil(real.length / 2)) || taste.loved(t.id)), ...soft.filter(t => !t.own).slice(0, Math.max(0, 5 - real.length))], open.slice(0, 1)), mine = flavour(pool, PERSONA[persona]?.favor, book), lately = t => Math.max(0, 1 - (now - (played[t.id] ?? -Infinity)) / (3 * DAY));
  return pool.map((t, i, l) => [taste.score(t) + (taste.loved(t.id) ? 0.5 : 0) - 0.5 * lately(t) + 0.3 * mine(t) - 0.1 * i / l.length + 0.2 * rnd(), t]).reduce((a, b) => (b[0] > a[0] ? b : a))[1];
}
// What a key asks of the engine. going: it is about a record that a running blend is already taking out, so nothing; a SKIP ends that
// blend at the next bar (finish() in dj-engine.js), and the new record plays on.
export const asksFor = (key, going) => (going && key !== 'SKIP' ? null : { NEXT: 'blend', DOWN: 'quick', SKIP: 'cut', HARDER: 'blend', CALMER: 'blend' }[key] ?? null);
// The wish a key leaves for the next picks (got: onKey's answer; mixing: pressed during a mix, so it is for the record after it), and
// what is left of it once a mix has landed: a wish covers the record it brought in, an UP's lock covers 2. ride: pressed in the first half
// of a mix, which goes on; the next one then comes in its own time, and the DJ can ride the tempo there.
export const wish = (want, key, got, mixing) => (key === 'HARDER' || key === 'CALMER' ? {} : { ...(key === 'UP' ? { lock: got.lock } : { lock: key === 'NEXT' ? want.lock : null, next: got }), landing: !!mixing, ride: mixing?.k <= 0.5 });
export function landed(want) {
  if (want.landing) return { ...want, landing: false };
  return { lock: want.lock?.left > 1 ? { ...want.lock, left: want.lock.left - 1 } : null };
}

// ---------- the crowd rule: nothing changes direction without a cue ----------
// Astra's drift_to: 2+ keys agreeing in the last 10 min (asking for change, or liking the target's family) and the target inside the lane.
export const acceptDrift = (genre, keys, pool, now = Date.now()) => pool.some(t => t.genre === genre)
  && keys.filter(k => now - k.at < 600000 && (['NEXT', 'DOWN', 'SKIP'].includes(k.key) || (k.key === 'UP' && FAMILY[k.genre] === FAMILY[genre]))).length >= 2;
// Astra's mix_now: a confident brain reading of under 0.3, or a DOWN on the record playing.
export const acceptMixNow = (brain, disliked) => !!disliked || (brain?.conf >= 0.5 && brain.like < 0.3);
// A SKIP's tempo step stays within 6%, unless it is the second skip in 2 minutes.
export const farTempoCap = secondSkip => (secondSkip ? Infinity : 0.06);

// ---------- what a set keeps ----------
// The records of a saved set, in order, from what its segments say was playing ("Title (style, 138.0 BPM, key 4A)"); one heard for
// less than about half a minute is left out.
export function heardIn(session, crate) {
  const n = new Map(); for (const x of session?.segments || []) if (x?.record) { const t = x.record.replace(/ \([^()]*, [\d.]+ BPM[^()]*\)$/, ''); n.set(t, (n.get(t) || 0) + 1); }
  return [...n].filter(([, k]) => k >= 2).map(([title]) => crate.find(t => t.title === title)).filter(Boolean);
}
// What a report to the server holds. FREE mode has no use for the face there, so its numbers and the brain's reading stay in the page.
export const toReport = (segments, ai) => (ai ? segments : segments.map(({ face, brain, ...x }) => x));

// ---------- the end-of-set feedback card: the only fields that may reach feedback.jsonl (no face numbers) ----------
export const FEEDBACK_KEYS = ['ts', 'minutes', 'style', 'persona', 'vibe', 'again', 'text', 'skips_per_h', 'ups_per_h', 'closes'];
export function feedbackLine(b = {}, ts = new Date().toISOString()) {
  const num = (x, lo, hi, d = 1) => (Number.isFinite(+x) && x !== null && x !== '' ? Math.round(Math.min(hi, Math.max(lo, +x)) * d) / d : null);
  const word = x => String(x ?? '').replace(/[^\w -]/g, '').slice(0, 24);
  return { ts, minutes: num(b.minutes, 0, 1e4, 10), style: word(b.style), persona: word(b.persona), vibe: num(b.vibe, 1, 5), again: typeof b.again === 'boolean' ? b.again : null,
    text: String(b.text ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 280), skips_per_h: num(b.skips_per_h, 0, 1e3, 10), ups_per_h: num(b.ups_per_h, 0, 1e3, 10), closes: num(b.closes, 0, 1e3) };
}
