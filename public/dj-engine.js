// The AI DJ's engine: a map of club styles, the choice of the next record, track analysis (beat grid, phrases, key),
// and two decks that mix real tracks like a club DJ. The pure parts have no DOM and are tested in Node.
import { createMaster, createChannel, createPlayer, share, giveBack, loudnessTrim, kPower, ready as readySamples, AIR_DB } from './dj-sound.js';
import { pick } from './dj-mixes.js';
import { planHands, minDur, ends } from './dj-hands.js';

export const KNOBS = {
  bpm: 'Tempo', kick: 'Kick', rumble: 'Rumble', bass: 'Offbeat bass', roll: 'Rolling bass', acid: 'Acid line',
  hats: 'Hi-hats', ohat: 'Open hats', clap: 'Clap', perc: 'Percussion', pad: 'Pads', stab: 'Dub chords', arp: 'Arpeggio',
  bright: 'Brightness', mood: 'Mood: dark to uplifting', space: 'Space: reverb and echo', swing: 'Swing', drive: 'Drive',
};
export const KEYS = Object.keys(KNOBS);
export const B = bpm => (bpm - 112) / 68;                              // 112..180 BPM -> knob 0..1

// Each style is a point in knob space; tracks sit at their style's point, and steering moves through the space.
const g = (bpm, kick, rumble, bass, roll, acid, hats, ohat, clap, perc, pad, stab, arp, bright, mood, space, swing, drive) =>
  ({ bpm: B(bpm), kick, rumble, bass, roll, acid, hats, ohat, clap, perc, pad, stab, arp, bright, mood, space, swing, drive });
export const GENRES = {
  'Deep house':            g(122, .85, 0,  .75, 0,  0,  .45, .6, .6, .4, .7, .25, 0,  .35, .55, .5, .55, .1),
  'Tech house':            g(126, 1,   .1, .55, .35, .1, .8, .5, .7, .8, .1, .1, 0,  .5, .4, .3, .4, .3),
  'Progressive house':     g(124, .9,  0,  .8, 0,  0,  .6, .6, .6, .3, .6, .2, .6, .55, .7, .6, .15, .1),
  'Minimal':               g(125, .85, .2, .4, 0,  0,  .5, .2, .3, .9, 0,  .2, 0,  .3, .35, .4, .45, .1),
  'Dub techno':            g(122, .85, .5, 0,  0,  0,  .5, .3, .1, .3, .4, .9, 0,  .25, .3, .9, .2, .1),
  'Deep techno':           g(128, .95, .8, 0,  .4, 0,  .6, .2, .1, .5, .3, .3, .1, .2, .2, .75, .1, .3),
  'Detroit techno':        g(128, .95, .2, .5, .2, .1, .8, .5, .5, .5, .6, .4, .3, .55, .6, .4, .25, .3),
  'Melodic techno':        g(124, .9,  .4, .6, .3, 0,  .6, .4, .4, .3, .7, .1, .8, .45, .4, .7, .1, .2),
  'Techno':                g(132, 1,   .85, .1, .2, .15, .8, .35, .3, .5, .25, .15, 0, .3, .15, .6, .1, .5),
  'Acid techno':           g(136, 1,   .4, 0,  .2, 1,  .8, .5, .5, .3, 0,  0,  0,  .6, .2, .4, .1, .7),
  'Industrial techno':     g(138, 1,   .9, 0,  .2, .1, .7, .3, .4, .7, .2, 0,  0,  .35, .05, .55, .05, .9),
  'Hard techno':           g(150, 1,   .7, 0,  .5, .2, .9, .6, .6, .4, .1, 0,  0,  .55, .2, .3, 0, 1),
  'Progressive trance':    g(132, .95, 0,  .7, .3, 0,  .7, .6, .5, .3, .8, 0,  .8, .6, .65, .7, .05, .2),
  'Trance':                g(138, 1,   0,  .9, 0,  .1, .7, .8, .6, .2, .9, 0,  .9, .8, .85, .7, 0, .2),
  'Psytechno':             g(136, 1,   .3, 0,  .85, .4, .7, .3, .3, .5, .2, 0,  .2, .4, .2, .5, 0, .6),
  'Progressive psytrance': g(138, 1,   0,  0,  .9, .3, .7, .3, .3, .3, .5, 0,  .4, .5, .4, .6, 0, .35),
  'Full-on psytrance':     g(145, 1,   0,  0,  1,  .6, .8, .3, .3, .3, .3, 0,  .5, .7, .55, .5, 0, .5),
  'Goa trance':            g(145, 1,   0,  0,  .9, .8, .7, .4, .3, .4, .5, 0,  .7, .7, .6, .6, 0, .4),
  'Dark psytrance':        g(150, 1,   .2, 0,  1,  .7, .8, .3, .2, .6, .2, 0,  .3, .5, .05, .6, 0, .7),
  'Hi-tech psytrance':     g(175, 1,   0,  0,  1,  .7, .9, .3, .2, .6, .2, 0,  .4, .8, .4, .4, 0, .8),
  // Styles for the "A mix" bridges and listeners' own files; each maps onto one of the 9 families, so the brain's inputs stay.
  'Afro house':            g(122, .85, 0,  .6, .3, 0,  .5, .4, .3, 1,  .6, .2, .5, .45, .55, .6, .35, .2),
  'UK garage':             g(132, .8,  .1, .8, 0,  0,  .7, .4, .7, .5, .3, .5, 0,  .6, .6, .3, .9, .3),
  'Pop':                   g(120, .8,  0,  .6, 0,  0,  .6, .5, .8, .3, .7, .3, .5, .8, .9, .4, .2, .2),
  'Breakbeat':             g(130, .7,  .2, .6, 0,  .2, .8, .5, .6, .7, .2, .2, 0,  .6, .4, .3, .4, .6),
  'Gabber':                g(175, 1,   .3, 0,  0,  .1, .7, .3, .3, .3, .1, 0,  .1, .6, .2, .3, 0, 1),
  'Drum & bass':           g(174, .7,  .2, .9, .5, 0,  .9, .3, .5, .6, .5, .1, .3, .6, .5, .5, .1, .7),
  'Ambient':               g(112, 0,   0,  0,  0,  0,  0,  0,  0,  .1, 1,  .2, .4, .4, .6, 1,  0, 0),
};
// Families group the styles for the visuals: each family is its own world.
export const FAMILY = Object.fromEntries(Object.entries({
  house: ['Deep house', 'Tech house', 'Progressive house', 'Afro house', 'UK garage', 'Pop'], minimal: ['Minimal'], dub: ['Dub techno', 'Deep techno', 'Ambient'],
  techno: ['Detroit techno', 'Techno', 'Industrial techno', 'Hard techno', 'Breakbeat', 'Gabber', 'Drum & bass'], melodic: ['Melodic techno', 'Progressive trance'], acid: ['Acid techno', 'Goa trance'],
  trance: ['Trance'], psy: ['Psytechno', 'Progressive psytrance', 'Full-on psytrance', 'Hi-tech psytrance'], darkpsy: ['Dark psytrance'],
}).flatMap(([f, gs]) => gs.map(n => [n, f])));

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const dist = (a, b) => Math.sqrt(KEYS.reduce((s, k) => s + (a[k] - b[k]) ** 2, 0) / KEYS.length);
const lerp = (a, b, f) => Object.fromEntries(KEYS.map(k => [k, a[k] + (b[k] - a[k]) * f]));

export const blend = lerp;

// Mixing styles as parameter sets (research/dj-craft.md §7): one per DJ. bpm: tempo lane; stick: how much
// the pick stays near in style; blend: blend bars; play: share of a record's groove played before
// the mix-out; key: key strictness; risk: exploration; arc:
// [minute, energy] points of the first hour or so: a calm start, a first peak near minute 20, a breath, a higher peak; favor: knob leanings that seed mind.pref; fx: the rates of the decorative
// moves [low kills per 16-bar phrase, echo throws per 10 min, loop rolls per record, teases per main break].
export const PERSONA = {
  // The General DJ: at home at any tempo, the blend length of the style playing (no `blend`), a bit of everything.
  general:     { bpm: [100, 180], stick: .7,  play: .65, key: .5,  risk: .3,  arc: [[0, 1.5], [10, 3], [22, 4.5], [30, 3.2], [45, 5], [54, 4], [60, 3]], fx: [.06, .5, .2, .1], favor: {} },
  otto:     { bpm: [126, 134], stick: .5,  blend: 32, play: .5,  key: .4,  risk: .45, arc: [[0, 2], [8, 3.2], [18, 4.6], [26, 3.6], [42, 5], [50, 4.2], [58, 3.2]], fx: [.1, .8, .3, .15], favor: { perc: .5, hats: .5, swing: .3, bass: .3 } },
  nova:   { bpm: [130, 145], stick: .9,  blend: 32, play: .8,  key: .5,  risk: .15, arc: [[0, 1.5], [12, 3], [24, 4.5], [32, 3.6], [46, 5], [54, 5], [60, 3]], fx: [.06, .4, .2, 0], favor: { acid: .5, rumble: .5, mood: -.5, pad: -.4, arp: -.4 } },
  ruby:      { bpm: [132, 150], stick: .75, blend: 32, play: .6,  key: .3,  risk: .45, arc: [[0, 2], [7, 3.4], [18, 4.7], [24, 3.8], [36, 5], [42, 4], [52, 5], [58, 3.4]], fx: [.15, 1, .5, .15], favor: { acid: .4, drive: .5, bright: .3, mood: .3 } },
  elio:       { bpm: [128, 140], stick: .85, blend: 32, play: .7,  key: .85, risk: .2,  arc: [[0, 1.5], [10, 3], [20, 4.6], [28, 2.8], [45, 5], [55, 3]], fx: [.03, .8, .3, .1], favor: { arp: .5, pad: .5, mood: .5, bright: .4 } },
  kai:      { bpm: [136, 146], stick: .95, blend: 32, play: .8,  key: .75, risk: .25, arc: [[0, 1.5], [12, 3], [25, 4.5], [33, 3.4], [50, 5], [60, 3]], fx: [.08, .4, .2, 0], favor: { roll: .5, arp: .3, acid: .3, mood: .3 } },
  bodo:    { bpm: [138, 145], stick: .75, blend: 32, play: .55, key: .5,  risk: .55, arc: [[0, 2], [6, 3.5], [18, 4.8], [25, 3.6], [38, 5], [46, 3.5]], fx: [.25, 1.5, .5, .1], favor: { roll: .5, perc: .4, mood: .4 } },
  lulu:    { bpm: [120, 132], stick: .5,  blend: 32, play: .7,  key: .4,  risk: .45, arc: [[0, 1.5], [10, 2.8], [20, 4.4], [28, 3], [40, 4.8], [50, 2.8]], fx: [.08, .6, .1, .15], favor: { bass: .5, swing: .4, perc: .3, acid: .3 } },
  sol: { bpm: [118, 124], stick: .9,  blend: 32, play: .85, key: .75, risk: .15, arc: [[0, 1], [12, 2.4], [25, 4.2], [36, 3], [52, 4.6], [60, 2.4]], fx: [.03, .3, 0, 0], favor: { perc: .4, space: .4, pad: .4, mood: .3 } },
  // Two modes, switched at mixes: montage (3-5 short plays, each brought in on its drop) and immersion (long overlaps). He blends like everybody else: no DJ cuts by choice.
  dizzy:   { bpm: [100, 180], stick: .1,  blend: 24, play: .3,  key: .1,  risk: .9,  arc: [[0, 2], [8, 3], [18, 4.8], [24, 2.5], [36, 5], [42, 3]], fx: [.3, 2, 1, .3], favor: {},
    modes: { montage: { play: [.12, .2], records: [3, 5] }, immersion: { play: [.6, .75] } } },
};
// The persona's target energy at a minute of the set. The warm-up, up to the arc's second point, is played once; after the end it goes on from there.
export const arcAt = (p, min) => { const a = p.arc, end = a.at(-1)[0], x = min <= end ? min : a[1][0] + (min - end) % (end - a[1][0]); let i = 1; while (i < a.length - 1 && a[i][0] < x) i++; const [[t0, e0], [t1, e1]] = [a[i - 1], a[i]]; return e0 + (e1 - e0) * Math.min(1, (x - t0) / (t1 - t0 || 1)); };

// Subgenres next to each other (genre-crate §4.3), plus the bridges between styles. The names are the crate's `sub` slugs (library.mjs).
const chain = (...s) => s.slice(1).map((b, i) => [s[i], b]);
export const NEIGHBOURS = {};
for (const [a, b] of [
  ...chain('psytechno', 'progressive-psy', 'driving-psy', 'full-on', 'twilight', 'forest', 'dark-psy', 'hi-tech'), ['goa', 'driving-psy'], ['goa', 'full-on'], ['festival-psy', 'driving-psy'], ['festival-psy', 'full-on'],
  ...chain('dub-techno', 'hypnotic', 'raw', 'peak-time', 'hard-techno'), ['minimal', 'hypnotic'], ['detroit', 'hypnotic'], ['detroit', 'dub-techno'], ['hardgroove', 'raw'], ['acid', 'peak-time'], ['acid', 'raw'],
  ['industrial', 'hard-techno'], ['schranz', 'hard-techno'], ['percussion', 'raw'], ['percussion', 'hardgroove'], ['psytechno', 'hypnotic'], ['psytechno', 'acid'],
  ...chain('deep-house', 'minimal-deep-tech', 'tech-house', 'latin-tech'), ['deep-house', 'afro-house'], ['deep-house', 'progressive-house'], ['uk-garage', 'tech-house'],
  ...chain('organic-house', 'melodic-house', 'progressive-house', 'rolling-melodic', 'cinematic-melodic'), ['melodic-house', 'afro-house'], ['progressive-house', 'progressive-trance'],
  ...chain('progressive-trance', 'raw-trance', 'uplifting', 'tech-trance', 'hard-trance'), ['uplifting', 'vocal-trance'], ['psy-trance', 'progressive-trance'], ['psy-trance', 'progressive-psy'], ['neo-rave', 'tech-trance'], ['neo-rave', 'hard-techno'],
  ['half-time', 'drum-and-bass'], ['breakbeat', 'uk-garage'],
]) { (NEIGHBOURS[a] ??= []).push(b); (NEIGHBOURS[b] ??= []).push(a); }

const P0 = { stick: 1 / 3, risk: 0 };                       // no persona: distance weight 1.2 and exploration 0.15, as before

// Which record next. m = { cur, bpm, liked: [{p, w}], disliked: [{p, w}], pref: {knob: -1..1}, goal: point|null, recent: [ids],
// and (DJ-PLAN §3) taste(t), sticky (id), persona ({stick, risk, bpm}), sub, energy (the lead's),
// energyTarget, skipped ({sub, energy}), contrast }. Likes pull, dislikes push, knob wishes tilt, a goal attracts, recent records wait,
// the persona sets how near in style it stays (stick) and how much it explores (risk); same and neighbouring subgenres score,
// energy follows the target. Hard rules: an energy step over 1 from the lead (except on a contrast pick), then the persona's tempo
// lane, 3% wider for a fresh record, where one from 4+ plays ago beats leaving it; they give way only when nothing passes. Pass the whole lane, with the
// ids played in the last 45 min in `recent` (oldest first): choose() would rather repeat one than jump energy. A skip (`far`) is
// "different, not distant": the normal score, minus 1 for the skipped sub and energy, with the tempo at half weight. contrast
// (Dizzy in "A mix") rewards distance instead of penalising it.
export function choose(m, tracks, far = false, rnd = Math.random) {
  const K = (a, b) => Math.exp(-(dist(a, b) ** 2) / (2 * 0.12 ** 2)), recent = m.recent || [], p = { ...P0, ...m.persona }, sk = m.skipped, nb = NEIGHBOURS[m.sub] || [];
  const score = t => { const c = t.point, r = recent.lastIndexOf(t.id), d = dist(c, m.cur);
    return (m.liked || []).reduce((s, l) => s + l.w * K(c, l.p), 0) - 1.5 * (m.disliked || []).reduce((s, x) => s + x.w * K(c, x.p), 0)
      + KEYS.reduce((s, k) => s + (m.pref?.[k] || 0) * (c[k] - m.cur[k]), 0) * 1.5 + (m.goal ? 0.8 * K(c, m.goal) : 0)
      + (m.contrast ? 0.5 * d : -(0.6 + 1.8 * p.stick) * d) - (t.beatless ? 0 : (far ? 3 : 6) * Math.max(0, Math.abs(t.bpm / (m.bpm || t.bpm) - 1) - 0.03))
      - (r < 0 ? 0 : 1 + 2 * (r + 1) / recent.length) + (0.15 + 0.5 * p.risk) * rnd()
      + (m.sub && t.sub ? (t.sub === m.sub ? 0.6 : nb.includes(t.sub) ? 0.3 : -0.6) : 0)
      + (m.energyTarget != null && t.energy != null ? -0.4 * Math.abs(t.energy - m.energyTarget) : 0)
      + (m.taste ? m.taste(t) : 0) + (m.sticky != null && t.id === m.sticky ? 0.3 : 0) - (sk && t.sub === sk.sub && t.energy === sk.energy ? 1 : 0); };
  const step = t => m.contrast || m.energy == null || t.energy == null || Math.abs(t.energy - m.energy) <= 1, lane = (t, w = 1) => !p.bpm || t.beatless || (t.bpm * w >= p.bpm[0] && t.bpm <= p.bpm[1] * w), fresh = t => !recent.includes(t.id), old = t => !recent.slice(-3).includes(t.id);
  // The best tier that has a record: fresh in the tempo lane; fresh and within 3% of it (the decks pitch it into the lane); in the lane but
  // played 4+ records ago; fresh outside it; then any within the energy step.
  const pool = [t => step(t) && fresh(t) && lane(t), t => step(t) && fresh(t) && lane(t, 1.03), t => step(t) && lane(t) && old(t), t => step(t) && fresh(t), t => step(t) && lane(t), step, () => true].map(f => tracks.filter(f)).find(a => a.length);
  return pool.map(t => [score(t), t]).reduce((a, b) => (b[0] > a[0] ? b : a))[1];
}

// ---------------------------------------------------------------- track analysis ----------------------------------------------
// Tempo and first beat from kick onsets (a comb over 100-185 BPM, refined to 0.002 BPM); 8-bar phrases from where the energy
// changes; energy and bass per bar; an overview waveform; and the key. Checked on Lyria tracks: their grids hold to about 1 ms.
export function analyse(chans, sr, hint) {
  const x = chans[0], y = chans[1] || x, N = x.length, dur = N / sr, hop = Math.max(1, Math.round(sr / 344)), n = Math.floor(N / hop);
  // The kick's envelope: bass power smoothed over 8 ms. Raw power in short slices ripples with each half cycle of a 50 Hz sub,
  // which put the beat grid 10-50 ms late, by a different amount on every record, so two records' kicks flammed in a mix.
  // bs: the 35-160 Hz band, the bass line without the sub rumble, which tells breaks apart better (genre-crate §1, sig.mjs).
  const lo = new Float32Array(n), rms = new Float32Array(n), bs = new Float32Array(n), a = Math.exp(-2 * Math.PI * 120 / sr), sm = Math.exp(-1 / (0.008 * sr)), a1 = Math.exp(-2 * Math.PI * 160 / sr), a0 = Math.exp(-2 * Math.PI * 35 / sr), s4 = Math.exp(-1 / (0.004 * sr));
  let y1 = 0, y2 = 0, env = 0, l1 = 0, l2 = 0, h1 = 0, h2 = 0, e4 = 0;
  for (let f = 0, i = 0; f < n; f++) {
    let s = 0;
    for (let j = 0; j < hop; j++, i++) { const v = (x[i] + y[i]) / 2; y1 = v + a * (y1 - v); y2 = y1 + a * (y2 - y1); env = y2 * y2 + sm * (env - y2 * y2); s += v * v; l1 = v + a1 * (l1 - v); l2 = l1 + a1 * (l2 - l1); h1 = l2 + a0 * (h1 - l2); h2 = h1 + a0 * (h2 - h1); e4 = (l2 - h2) ** 2 + s4 * (e4 - (l2 - h2) ** 2); }
    lo[f] = Math.sqrt(env); rms[f] = Math.sqrt(s / hop); bs[f] = Math.sqrt(e4);
  }
  const on = new Float32Array(n); for (let f = 1; f < n; f++) on[f] = Math.max(0, lo[f] - lo[f - 1]);
  const fps = sr / hop, at = t => { const p = t * fps, i = p | 0, r = p - i; return i + 1 < n ? on[i] * (1 - r) + on[i + 1] * r : 0; };
  const comb = (bpm, t0) => { const bd = 60 / bpm; let s = 0, c = 0; for (let t = t0; t < dur; t += bd, c++) s += at(t); return s / (c || 1); };
  const phase = (bpm, steps) => { const bd = 60 / bpm; let b = [-1, 0]; for (let i = 0; i < steps; i++) { const s = comb(bpm, bd * i / steps); if (s > b[0]) b = [s, bd * i / steps]; } return b; };
  let bpm = 120, top = -1;
  for (let c = 100; c <= 185; c += 0.25) { const s = phase(c, 48)[0] * (hint ? 0.6 + 0.4 * Math.exp(-(((c - hint) / 8) ** 2)) : 1); if (s > top) { top = s; bpm = c; } }
  for (const step of [0.05, 0.01, 0.002]) { let b = [-1, bpm]; for (let k = -6; k <= 6; k++) { const s = phase(bpm + k * step, 96)[0]; if (s > b[0]) b = [s, bpm + k * step]; } bpm = b[1]; }
  // Records are made at a whole (or half) BPM in nearly every studio, and the search above can't tell tempos 0.03 apart (its score
  // is that noisy), yet 0.02 off drifts 50 ms over a record. So within 0.03 of a whole or half BPM, take it.
  const r = Math.round(bpm * 2) / 2; if (Math.abs(r - bpm) <= 0.03 && phase(r, 96)[0] >= 0.85 * phase(bpm, 96)[0]) bpm = r;
  const bd = 60 / bpm; let t0 = phase(bpm, 256)[1], shift = 0;
  { // Put the grid on the front of the kick, the attack you hear. The comb above locks on where the kick's falling pitch reaches
    // the sub band, which comes 35-110 ms later and differs per record, so two records' kicks would flam. First the bass power
    // (under 250 Hz, 1 ms steps, 10 ms window) averaged around every grid beat: where it first reaches half its peak. Then the
    // click (1.5-5 kHz, 4 ms window) just before that, which is the front you hear: on the crate it leads the bass's half point by
    // 14-33 ms, by a different amount on every record, so grids set on the bass flammed blends by up to 19 ms. Where a click
    // stands out (4x its floor) the grid goes on it. (Tried instead: the steepest rise over the whole beat. It locked onto acid
    // basslines, so no.)
    const s1 = Math.max(1, Math.round(sr / 1000)), m = Math.floor(N / s1), pw = new Float32Array(m), ck = new Float32Array(m), f = hz => Math.exp(-2 * Math.PI * hz / sr), b = f(250), c5 = f(5000), c1 = f(1500);
    let z1 = 0, z2 = 0, p1 = 0, p2 = 0, q1 = 0, q2 = 0;
    for (let k = 0, i = 0; k < m; k++) {
      let s = 0, c = 0;
      for (let j = 0; j < s1; j++, i++) { const v = (x[i] + y[i]) / 2; z1 = v + b * (z1 - v); z2 = z1 + b * (z2 - z1); s += z2 * z2; p1 = v + c5 * (p1 - v); p2 = p1 + c5 * (p2 - p1); q1 = p2 + c1 * (q1 - p2); q2 = q1 + c1 * (q2 - q1); c += (p2 - q2) ** 2; }
      pw[k] = s; ck[k] = c;
    }
    const front = (e, w, d0, d1) => {                                // [seconds from the grid to the half-peak front within d0..d1 ms, peak/floor]
      const prof = new Float64Array(301);
      for (let t = t0; t * sr / s1 + 106 < m; t += bd) { const k0 = Math.round(t * sr / s1); if (k0 >= 206) for (let d = -200; d <= 100; d++) { let s = 0; for (let v = -w; v < w; v++) s += e[k0 + d + v]; prof[d + 200] += s; } }
      let pk = d0 + 200; for (let i = pk; i <= d1 + 200; i++) if (prof[i] > prof[pk]) pk = i;
      let lo = pk; for (let i = pk; i >= 0; i--) if (prof[i] < prof[lo]) lo = i;
      const half = (prof[pk] + prof[lo]) / 2; let h = pk; while (h > lo && prof[h - 1] >= half) h--;
      return [(h - 200) * s1 / sr, prof[pk] / (prof[lo] || 1e-12)];
    };
    t0 += front(pw, 5, -200, 100)[0];
    const [dc, q] = front(ck, 2, -70, 10); if (q >= 4) t0 += dc;
    // A rolling bassline can out-punch the kick in the low band, and the grid then sits off the beat (a sixteenth, mostly: 3 of the first
    // 18 real records, and hypnos-gate and two-step-rain of the generated ones). The kick's click tells them apart: average the click
    // band's attacks over the beat, and where they come twice as hard as on the grid, go there.
    const bm = bd * sr / s1, nb = Math.round(bm), hit = new Float64Array(nb), near = (a, b) => { let v = 0; for (let d = a; d <= b; d++) v = Math.max(v, hit[(d + nb) % nb]); return v; };
    for (let k = 8, A = 0, Z = 0; k + 8 < m; k++) { A = Z = 0; for (let j = 0; j < 8; j++) { A += ck[k - 1 - j]; Z += ck[k + j]; } const v = Math.sqrt(Z) - Math.sqrt(A); if (v > 0) { const p = (k - t0 * sr / s1) / bm; hit[Math.floor((p - Math.floor(p)) * nb) % nb] += v; } }
    const c = hit.indexOf(near(0, nb - 1)); if (c > 15 && c < nb - 15 && hit[c] >= 2 * near(-15, 15)) { t0 += c * s1 / sr; t0 += front(ck, 2, -25, 25)[0]; }
    t0 = ((t0 % bd) + bd) % bd; if (bd - t0 < 0.003) { shift = t0 - bd; t0 = 0; }   // a record bounced from its first beat starts at 0, not a beat later; shift: the up to 3 ms its kicks come before that, for play()
  }
  const beats = f => { const nb = Math.floor((dur - t0) / bd), e = new Float32Array(nb); for (let k = 0; k < nb; k++) { const f0 = Math.round((t0 + k * bd) * fps), f1 = Math.min(n, Math.round((t0 + (k + 1) * bd) * fps)); let s = 0; for (let i = f0; i < f1; i++) s += f(i); e[k] = s / Math.max(1, f1 - f0); } return e; };
  { // The one. Most records start on it, but not all (2 of the 26 Lyria ones start on beat 2), and a mix with its bars a beat
    // apart puts one record's claps on the other's kicks. The bass coming back after a quiet beat lands on the one in this music
    // (on 23 of the 26, every return falls on the first grid beat), so count the returns per beat of the bar and move the first
    // downbeat to a beat that clearly wins.
    const bb = beats(i => lo[i] * lo[i]), med = [...bb].sort((u, v) => u - v)[bb.length >> 1], ret = [0, 0, 0, 0];
    for (let k = 1; k < bb.length; k++) if (bb[k - 1] < 0.25 * med && bb[k] > 0.6 * med) ret[k % 4]++;
    const one = ret.indexOf(Math.max(...ret)); if (one && ret[one] >= 3 && ret[one] >= 2 * ret[0]) t0 += one * bd;
  }
  const eb = beats(i => rms[i] + 2 * lo[i]), nb = eb.length;
  // The first downbeat is set above. Which bar starts the 8-bar phrases: the one where sections change the most,
  // measured as the jump between the two bars before and after each phrase line; bar 0 unless another is clearly better.
  const jump = o => { let s = 0, c = 0; for (let l = o + 32; l + 8 <= nb; l += 32) { let A = 0, Z = 0; for (let i = 0; i < 8; i++) { A += eb[l - 8 + i]; Z += eb[l + i]; } s += Math.abs(Z - A); c++; } return c ? s / c : 0; };
  let o = 0; for (let off = 4; off < 32; off += 4) if (jump(off) > jump(o)) o = off; if (jump(o) <= 1.08 * jump(0)) o = 0;   // the best, if clearly better than bar 0
  const first = t0;
  const phrase = o / 4, bars = Math.floor((dur - first) / (4 * bd)), energy = new Float32Array(bars), low = new Float32Array(bars), bass = new Float32Array(bars);
  for (let b = 0; b < bars; b++) { const f0 = Math.round((first + b * 4 * bd) * fps), f1 = Math.min(n, Math.round((first + (b + 1) * 4 * bd) * fps)); let e = 0, l = 0, q = 0; for (let f = f0; f < f1; f++) { e += rms[f]; l += lo[f]; q += bs[f]; } energy[b] = e / Math.max(1, f1 - f0); low[b] = l / Math.max(1, f1 - f0); bass[b] = q / Math.max(1, f1 - f0); }
  // lk: how loud each bar is to the ear (K-weighted, both channels, as an amplitude 0..1 before the trim). energy counts a heavy sub in full, which is hardly heard.
  const lk = new Float32Array(bars), kp = kPower({ sampleRate: sr, length: N, numberOfChannels: chans.length, getChannelData: c => chans[c] }), hop10 = Math.round(sr / 10);
  for (let b = 0; b < bars; b++) { const i0 = Math.round((first + shift + b * 4 * bd) * sr / hop10), i1 = Math.min(kp.length, Math.round((first + shift + (b + 1) * 4 * bd) * sr / hop10)); let s = 0; for (let i = Math.max(0, i0); i < i1; i++) s += kp[i]; lk[b] = Math.min(1, Math.sqrt(s / Math.max(1, i1 - i0) / hop10 / 2)); }
  // above(): mean power per bar of what a record has over hz (4th-order Butterworth; 0: all of it).
  const above = hz => {
    const out = new Float64Array(bars), from = first + shift, w = 2 * Math.PI * hz / sr, c = Math.cos(w), [p, q] = [0.5411961, 1.3065630].map(Q => { const a = Math.sin(w) / 2 / Q; return [(1 + c) / 2 / (1 + a), -2 * c / (1 + a), (1 - a) / (1 + a)]; });
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0, i = 0;
    for (let b = -1; b < bars; b++) {
      const i0 = i, end = Math.min(N, Math.round((from + (b + 1) * 4 * bd) * sr)); let s = 0;
      for (; i < end; i++) { let v = (x[i] + y[i]) / 2; if (hz) { const u = p[0] * (v - 2 * x1 + x2) - p[1] * y1 - p[2] * y2, z = q[0] * (u - 2 * y1 + y2) - q[1] * z1 - q[2] * z2; x2 = x1; x1 = v; y2 = y1; y1 = u; z2 = z1; z1 = z; v = z; } s += v * v; }
      if (b >= 0) out[b] = s / Math.max(1, end - i0);
    }
    return out;
  };
  // bands: how loud each bar is under 130 Hz, to 500, to 2500 and above, as pressed: 4 numbers a bar, 0..1 for -76.5..0 dB. What the floor would miss if a mix let it go.
  const over = [130, 500, 2500].map(above), all = above(0), bands = Float32Array.from({ length: 4 * bars }, (_, i) => { const b = i >> 2, w = i & 3; return clamp(1 + 10 * Math.log10(Math.max(1e-9, (w ? over[w - 1] : all)[b] - (w < 3 ? over[w][b] : 0))) / 76.5); });
  const peaks = new Float32Array(800); for (let f = 0; f < n; f++) { const i = Math.min(799, (f * 800 / n) | 0); if (rms[f] > peaks[i]) peaks[i] = rms[f]; }
  for (const v of [energy, low, bass, peaks]) { let m = 0; for (const u of v) m = Math.max(m, u); for (let i = 0; i < v.length; i++) v[i] /= m || 1; }
  const med = [...low].sort((u, v) => u - v)[bars >> 1] || 0; let groove = 0;        // the first phrase where the full groove plays
  for (let b = 0; b + 8 <= bars; b++) if ((b - phrase) % 8 === 0 && b >= phrase && low.slice(b, b + 8).reduce((s, v) => s + v, 0) / 8 >= 0.8 * med) { groove = b; break; }
  const an = { bpm: +bpm.toFixed(3), first, shift, bars, phrase, groove, energy, low, bass, lk, bands, peaks, dur, key: keyOf(x, y, sr) };
  an.cues = cuesOf(an); return an;
}

// Sections, as a DJ marks them: runs of 4+ bars with the bass (35-160 Hz) under 35% of its loudest bar, on 4-bar lines from the
// phrase, merged across a gap of up to 4 bars (a short riser inside one breakdown). A run at the start, or one that ends by bar
// min(groove, 32), is the intro; one that reaches the end is the outro; the rest are breaks. The main break is the longest that starts
// after the groove and ends 8+ bars before the end; the drop is the bar after it. A fill is a 1-bar bass dip just before a phrase line.
// Checked against genre-crate §1 on the crate (test/engine.test.mjs). All values are bars of the record; no break: breakStart null.
export function cuesOf(an) {
  const { bars, phrase, groove } = an, v = an.bass || an.low, runs = [], cues = { intro: 0, groove, breaks: [], breakStart: null, breakLen: 0, drop: null, fills: [], outro: bars };
  for (let b = 0, r = 0; b <= bars; b++) {
    if (b < bars && v[b] < 0.35) { r++; continue; }
    if (r >= 4) { const last = runs.at(-1); if (last && b - r - last[1] <= 4) last[1] = b; else runs.push([b - r, b]); }
    r = 0;
  }
  const snap = b => Math.max(0, Math.min(bars, phrase + 4 * Math.round((b - phrase) / 4)));
  for (const [s, e] of runs.map(([s, e]) => [snap(s), snap(e)])) {
    if (e - s < 4) continue;
    if (s <= 1 || e <= Math.min(groove, 32)) cues.intro = Math.max(cues.intro, e); else if (e >= bars - 1) cues.outro = s; else cues.breaks.push([s, e]);
  }
  for (const [s, e] of cues.breaks) if (s >= groove && e <= bars - 8 && e - s >= cues.breakLen) Object.assign(cues, { breakStart: s, breakLen: e - s, drop: e });
  for (let b = Math.max(1, groove); b + 1 < cues.outro; b++)
    if ((b + 1 - phrase) % 8 === 0 && v[b] < 0.7 * Math.min(v[b - 1], v[b + 1]) && !cues.breaks.some(([s, e]) => b >= s - 1 && b <= e)) cues.fills.push(b);
  return cues;
}

// The key, from a chromagram (Goertzel filters on every semitone from C3 to B5) matched to Krumhansl's key profiles. Camelot codes
// make mixing rules simple: the same number, or one step around the wheel, mix in key. The chroma starts at C3: from C2 the kick and
// sub made up half of it, and 21 of 26 records read as C minor, F minor or C major. conf is the profile's correlation (-1..1).
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function keyOf(x, y, sr) {
  const D = Math.max(1, Math.round(sr / 4000)), r = sr / D, a = Math.exp(-2 * Math.PI * 1500 / sr), m = Math.floor(x.length / D), z = new Float32Array(m); let p1 = 0, p2 = 0;
  for (let k = 0, i = 0; k < m; k++) { for (let j = 0; j < D; j++, i++) { const v = (x[i] + y[i]) / 2; p1 = v + a * (p1 - v); p2 = p1 + a * (p2 - p1); } z[k] = p2; }
  const chroma = new Float64Array(12), L = 4096, blocks = Math.floor(m / L), step = Math.max(1, Math.floor(blocks / 100));
  for (let b = 0; b < blocks; b += step) for (let note = 48; note < 84; note++) {
    const w = 2 * Math.cos(2 * Math.PI * 440 * 2 ** ((note - 69) / 12) / r); let s1 = 0, s2 = 0;
    for (let i = b * L; i < (b + 1) * L; i++) { const s0 = z[i] + w * s1 - s2; s2 = s1; s1 = s0; }
    chroma[note % 12] += Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - w * s1 * s2));
  }
  const corr = (p, rot) => { let mx = 0, mp = 0; for (let i = 0; i < 12; i++) { mx += chroma[(i + rot) % 12] / 12; mp += p[i] / 12; } let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < 12; i++) { const u = chroma[(i + rot) % 12] - mx, v = p[i] - mp; sxy += u * v; sxx += u * u; syy += v * v; } return sxy / (Math.sqrt(sxx * syy) || 1); };
  let best = [-2, 0, true]; for (let pc = 0; pc < 12; pc++) for (const minor of [false, true]) { const c = corr(minor ? MIN : MAJ, pc); if (c > best[0]) best = [c, pc, minor]; }
  const [conf, pc, minor] = best;
  return { conf: +conf.toFixed(3), name: `${NOTES[pc]} ${minor ? 'minor' : 'major'}`, camelot: `${((7 + ((minor ? pc + 3 : pc) * 7) % 12) % 12) + 1}${minor ? 'A' : 'B'}` };
}

// Grid, cues, key and loudness of a decoded record (not again when they are known), and then, in place, its samples made ready for the mixer
// (dj-sound.js): 1-2 s of work, so the live page has it done in a worker (this same file), or the picture and the hands would stop for that
// long each time a record loads. Without workers, on the page's own thread.
const measure = ({ chans, sr, bpm, known, air }) => {
  const r = known ? {} : { an: analyse(chans, sr, bpm), trim: loudnessTrim({ sampleRate: sr, length: chans[0].length, numberOfChannels: chans.length, getChannelData: c => chans[c] }) };
  for (const x of chans) readySamples(x, sr, air); return r;
};
const inWorker = job => new Promise((ok, no) => {
  const w = new Worker(new URL(import.meta.url), { type: 'module' }), end = f => e => { w.terminate(); f(e.data || e); };
  w.onmessage = end(ok); w.onerror = end(no); w.postMessage(job);
});
// A song of the listener's own, before it is ever played (dj-mine.js): { an, trim }.
export const study = async (chans, sr) => { const job = { chans, sr, bpm: null, known: false, air: 0 }, { an, trim } = await inWorker(job).catch(() => measure(job)); return { an, trim }; };
if (typeof WorkerGlobalScope === 'function' && globalThis instanceof WorkerGlobalScope) onmessage = ({ data }) => { const r = measure(data), back = data.chans.filter(x => x.buffer instanceof ArrayBuffer); postMessage({ ...r, back }, back.map(x => x.buffer)); };   // back: samples that came as copies, not in shared memory

// ---------------------------------------------------------------- the decks ---------------------------------------------------
// Two decks play real tracks. One master tempo clock drives both through playbackRate, so beats cannot drift apart. Every mix starts
// on a bar line, blends start on 8-bar phrase lines, and every knob, fader or button that changes is a move one of the DJ's two hands
// makes: commit() plans a whole bundle of them (dj-hands.js), all or nothing, before any of it sounds. So the next record is loaded,
// checked and pre-cut first (stage A, stage B), mixes are settled 8 bars ahead, and what hands can't do in time comes a bar or a phrase
// later. The booth draws exactly these moves. A track is { id, title, genre, bpm (asked), point, url }; analysis is added to it.
const CUT_LEAD = 1.8;                                                // a SKIP lands on the first bar line at least 1.8 s away (DJ-PLAN decision 3)
const QUICK = 8;                                                     // bars of a ↓'s mix: at 128 BPM the old record is gone 15 s after it starts
const SHORT = 2.6;                                                   // the shortest notice for a blend: pre-cut, PLAY, fader
// A hard bass swap: the hands turn both lows in 0.17 s and finish on the downbeat. The sound still swaps in 40 ms around it: the 170 ms
// version needs `ear --ab` with Astra first (DJ-PLAN §4.5). When that passes, set SWAP_S to 0.17 and the sound follows the hands.
const SWAP_S = 0.04;
const MOMENT = /^(browse|load|cue|jump|hotcue)$/;                     // buttons that act when pressed; play, pfl, sync, phones and echo stay on or off
const mv = (deck, what, to, at, dur, phase, more) => ({ deck, what, to, at, dur, phase, ...more });
const along = (m, x) => { if (m.curve !== 'pow') return m.from + (m.to - m.from) * shape(m, x); const a = 10 ** (m.from / 10), b = 10 ** (m.to / 10); return Math.max(-26, 10 * Math.log10(a + (b - a) * x)); };
const shape = (m, x) => m.curve === 'sin' ? Math.sin(x * Math.PI / 2) : m.curve === 'cos' ? 1 - Math.cos(x * Math.PI / 2) : x;   // equal-power fades
const HATS = -10;                                                   // dB the highs of the record that hasn't got the floor sit at
const HALFWAY = 10 * Math.log10((1 + 10 ** -0.8) / 2);               // dB the mids of both sit at while the basses swap: half the power between 0 and -8
const NONE = { play: 0.85 };                                         // no persona: blends only, mixed out late, as before personas
export async function createDecks(ctx, { onBar = () => {}, onTrack = () => {}, onMove = () => {}, onEnd = () => {}, load, ahead = 1.2, persona, rnd = Math.random, book = null } = {}) {   // book: openBook() of dj-mixes.js, or null. onEnd: the closing record has rung out (last())
  const master = await createMaster(ctx, { beatAt: t => beatAt(t) }), live = typeof ctx.startRendering !== 'function';
  let sim = 0; const now = () => Math.max(+ctx.currentTime || 0, sim);   // offline, "now" trails the schedule by `ahead`, as it does live
  let clocks = [{ t: 0, beat: 0, bpm: 128 }], lead = 0, next = null, mix = null, want = null, wantAt = 0, nextBarBeat = 0, timer = 0, stopped = false;
  // The persona, Dizzy's mode (montage spells: `spell` records, started at modeAt), and the play
  // share of the lead record and of the one coming in.
  let P = PERSONA[persona] || NONE, mode = 'immersion', spell = 0, spellN = 0, modeAt = -Infinity, play0 = 0, play1 = 0;
  // The committed change (a mix, a jump back or a tease) that starts at master beat plan.beat; the choices drawn for it, kept while its
  // hands don't fit yet; the record a SKIP is loading; the last key, echo throw, tempo nudge and change of lead; no nudge before `hush`.
  // hold: the bar of the lead record before which a "keep it up" wants no mix.
  let plan = null, draft = null, rushed = null, keyBeat = -Infinity, throwAt = -Infinity, nudged = -Infinity, leadAt = 0, hush = 0, ids = 0, hold = 0;
  // closing: last() was called, the next record mixed in is the final one; final: it is in; end: { beat: the phrase line its ending starts on, set, at: silence }.
  let closing = false, final = false, end = null, late = false;       // late: the record on its way in was too loud to end on, so the one after it is the last
  const clockAt = t => { let c = clocks[0]; for (const k of clocks) if (k.t <= t) c = k; return c; };
  const beatAt = t => { const c = clockAt(t); return c.beat + (t - c.t) * c.bpm / 60; };
  const timeAt = b => { let c = clocks[0]; for (const k of clocks) if (k.beat <= b) c = k; return c.t + (b - c.beat) * 60 / c.bpm; };
  const decks = [0, 1].map(() => ({ ch: createChannel(ctx, master.input), track: null, src: null, gain: null, offset: 0, was: null, start: 0, playing: false, cueBar: 0, setAt: 0 }));
  // log: every move per control, the future ones too; moves: the same in one list; pending: those whose sound isn't scheduled yet.
  let log = [{}, {}], moves = [], pending = []; const events = [], fam = t => FAMILY[t?.genre];
  const ev = e => { events.push({ ...e, bar: Math.round(beatAt(e.at) / 4) }); if (events.length > 1000) events.shift(); };
  const dbg = live && /[?&]debug\b/.test(globalThis.location?.search || '') ? (globalThis.__dj = { ctx, decks, bars: [], get clocks() { return clocks; }, get mix() { return mix; } }) : null;   // ?debug: deck state for live timing checks
  const valueAt = (d, what, t) => { let v = what === 'tempo' ? 1 : 0; for (const m of log[d][what] || []) { if (m.at > t) break; v = t >= m.at + m.dur ? m.to : along(m, (t - m.at) / m.dur); } return v; };
  const lastOf = (d, what, t = Infinity) => (log[d][what] || []).findLast(m => m.at <= t), lit = (d, what, t) => lastOf(d, what, t)?.to > 0;
  const trimDb = t => 20 * Math.log10(t.trim || 1);

  // ---- moves: planned, committed all or nothing, then sounded 1.2 s ahead ----
  function note(m) { const L = (log[m.deck][m.what] ??= []); L.push(m); L.sort((p, q) => p.at - q.at); if (L.length > 30) L.shift(); moves.push(m); if (moves.length > 400) moves.splice(0, 100); }
  function sound(m) {
    const D = decks[m.deck], { ch } = D, { at, dur } = m.audio || m;
    if (m.what === 'fader') { ch.fader.setValueAtTime(m.from, at); for (let i = 1, n = m.curve ? 4 : 1; i <= n; i++) ch.fader.linearRampToValueAtTime(m.from + (m.to - m.from) * shape(m, i / n), at + dur * i / n); }
    // Echo repeats every beat, on the grid (dj-sound's echo takes 3/4 of the beat it is given), with a short tail (feedback 0.3): a cut's echo
    // is gone 2 beats after the cut. The last echo of the night (tail 0.6) rings on.
    else if (m.what === 'echo') ch.echo(m.to, at, 80 / clockAt(at).bpm, 0.02, m.tail ?? 0.3);
    else if (m.what === 'filter') ch.filter(m.to, at, dur); else if (m.what.startsWith('eq')) ch.eq(+m.what[2], m.to, at, dur, m.curve === 'pow' ? m.from : null);
    else if (m.what === 'trim') ch.trim.setTargetAtTime(D.trim = 10 ** (m.to / 20), at, dur / 3); else if ((m.what === 'play' ? !m.to : m.what === 'load' && !D.playing) && m.deck !== lead) D.src?.stop(at);   // (LOAD too: a SKIP can have taken back the stop)
    else if (m.what === 'hotcue') roll(m.deck, m.beat);
  }
  // Commit a bundle of moves (mv()), all or nothing: each starts from where its control is by then (a control already there needs no
  // move), takes at least a hand's time (minDur) and gets a hand next to everything committed before. Returns the moves, or null.
  function commit(list, { slack = 16, force = false } = {}) {
    const t = now(), id = ++ids, was = {}, bundle = [];
    for (const { ...m } of list.filter(Boolean).sort((p, q) => p.at - q.at)) {
      const k = `${m.deck} ${m.what}`; m.from = MOMENT.test(m.what) ? 0 : was[k] ?? valueAt(m.deck, m.what, m.at);
      if (Math.abs(m.from - m.to) < (m.what === 'tempo' ? 1e-5 : 1e-3)) continue;
      was[k] = m.to; m.dur = Math.max(m.dur, minDur(m.what, m.from, m.to, m.urgent)); bundle.push(Object.assign(m, { id: ++ids, plan: id, hold: m.hold ?? 0.12 }));
    }
    const all = planHands([...moves.filter(m => m.leave != null && ends(m) > t - 2), ...bundle], { beat: 60 / clockAt(t).bpm, slack, now: t }), fresh = all.filter(m => m.plan === id);
    if (!force && fresh.some(m => m.hand < 0)) return null;
    const old = new Map(moves.map(m => [m.id, m])); for (const m of all) if (m.plan !== id) Object.assign(old.get(m.id), { leave: m.leave, look: m.look });
    for (const m of fresh) { if (m.hand < 0) Object.assign(m, { hand: m.deck, leave: m.at - 0.5, look: m.at - 0.7 }); note(m); pending.push(m); }   // forced: the music can't wait
    pending.sort((p, q) => p.at - q.at); return fresh;
  }
  // Take back the committed moves the hand hasn't set off for yet; a decorative move that has begun is finished.
  function drop(keep = () => false, all = false, off = null) {      // all: those too; off: a plan of which every move goes, hand on its way or not
    const t = now(), gone = new Set(pending.filter(m => (m.leave > t || m.plan === off) && !keep(m) && !(m.phase === 'fx' && !all && moves.some(o => o.plan === m.plan && o.phase === 'fx' && (o.leave <= t || !pending.includes(o)))))), left = m => !gone.has(m);
    for (const m of gone) if (m.phase === 'ride') { clocks = clocks.filter(c => c.t !== m.at); for (const D of decks) D.src?.playbackRate.cancelScheduledValues(m.at); }   // a tempo step the hand hasn't reached for
    pending = pending.filter(left); moves = moves.filter(left); for (const L of log) for (const k in L) L[k] = L[k].filter(left);
    for (const m of gone) if (m.what === 'load') decks[m.deck].setAt = (lastOf(m.deck, 'load')?.at ?? -0.5) + 0.5;   // the record on it is ready again when it was before: a SKIP waited 8 s for a LOAD that had been taken back
  }
  const grab = () => [mode, spell, spellN, modeAt], give = s => { [mode, spell, spellN, modeAt] = s; };
  // Call the committed change off: all of it, and the other moves but those keep() says.
  function cancel(keep = () => false) {
    const p = plan, id = p?.id; if (p?.before) give(p.before); plan = null; drop(m => m.plan !== id && keep(m), false, p?.evs ? id : null);   // half a mix is worse than none: the old fader would go down with nothing coming in
    if (p?.type === 'tease' && !moves.some(m => m.plan === id)) decks[p.to].setAt = p.was;   // it never began: its deck is free now (a SKIP waited up to 11 s for it)
  }
  function desk(what, to, dur) {                                    // the listener's own hand on the desk
    const at = ctx.currentTime + 0.02, from = valueAt(lead, what, at); if (Math.abs(from - to) < 1e-3) return;
    const m = mv(lead, what, to, at, Math.max(dur, minDur(what, from, to)), 'desk', { id: ++ids, from, hand: null, leave: null, look: null }); note(m); sound(m); onMove(m);
  }

  // Where bar tb of a record is, in seconds. Just under 0 for the first bar of one that is cut right on its first kick (see analyse()).
  const secs = (an, tb) => an.first + (an.shift || 0) + tb * 240 / an.bpm;
  function play(d, track, tb, M, trim = track.trim) {               // track bar tb starts on master beat M (a bar line)
    const D = decks[d], T = timeAt(M), late = live ? Math.max(0, ctx.currentTime + 0.005 - T) : 0, rate = clockAt(T).bpm / track.an.bpm;
    // A windowed-sinc player, not a buffer source: Chrome's source resamples linearly off rate 1, which dulled and aliased the highs.
    const s = createPlayer(ctx, track.buffer), g = ctx.createGain(); s.playbackRate.value = rate; s.connect(g).connect(D.ch.input);
    if (!track.beatless) for (const c of clocks) if (c.t > T) s.playbackRate.setValueAtTime(c.bpm / track.an.bpm, c.t);   // tempo steps already settled for later
    s.onended = () => { s.disconnect(); g.disconnect(); if (stopped) for (const { track: t } of decks) if (t?.buffer) letGo(t); };   // each player holds its own copy of the record: free it
    g.gain.setValueAtTime(0, T + late); g.gain.linearRampToValueAtTime(1, T + late + 0.005);
    const from = secs(track.an, tb) + late * rate; s.start(T + late + Math.max(0, -from / rate), Math.max(0, from));
    if (D.src) { D.gain.gain.setValueAtTime(1, T + late); D.gain.gain.linearRampToValueAtTime(0, T + late + 0.005); D.src.stop(T + late + 0.01); }
    // ponytail: the gain is right at once, as with a CDJ's auto gain; after a SKIP the DJ turns the knob to match it only later (tidy)
    Object.assign(D, { track, src: s, gain: g, was: D.playing ? D.offset : null, offset: M - tb * 4, start: M, playing: true, trim }); D.ch.trim.value = trim;
  }
  function tempo(bpm, T) {                                          // a beatless record keeps its own speed
    if (Math.abs(bpm - clockAt(T).bpm) < 1e-6) return;
    clocks.push({ t: T, beat: beatAt(T), bpm }); if (clocks.length > 512) clocks.shift();
    for (const D of decks) if (D.playing && !D.track.beatless) D.src.playbackRate.setValueAtTime(bpm / D.track.an.bpm, T);
  }
  // A record's tempo inside the persona's range, when that is within 3% of it: pitched in, as a DJ does. Farther out (Otto Brisk playing
  // psytrance) it keeps its own: dragging the master there put the next record a jump away.
  const inLane = bpm => { const r = P.bpm ? Math.min(P.bpm[1], Math.max(P.bpm[0], bpm)) : bpm; return Math.abs(r / bpm - 1) <= 0.03 ? r : bpm; };
  // Where this play of the record counts from: its groove, or where it came in if that was later, so that it is heard as long either way.
  const inBar = d => Math.max(0, decks[d].track.an.groove || 0, decks[d].cameIn || 0);
  const tbar = (d, M) => (M - decks[d].offset) / 4, onPhrase = (d, tb) => ((tb - decks[d].track.an.phrase) % 8 + 8) % 8 === 0;
  const ready = () => next?.an && decks[1 - lead].track === next && !decks[1 - lead].playing;
  const loaded = () => { const m = lastOf(1 - lead, 'load'); return m?.track === next ? m : null; };   // the LOAD press of the next record, done or on its way
  const blendable = () => Math.abs(clockAt(Infinity).bpm / next.an.bpm - 1) <= 0.04;   // past 4% the pitch shift is heard: cut instead
  const drawPlay = () => { const r = P.modes?.[mode].play; return r ? r[0] + (r[1] - r[0]) * rnd() : P.play; };
  const blendLen = () => P.blend || 32;
  // Would the two leads clash, or can't we tell (a listener's own song)? Then the new one's mids stay shut until the old one's are out.
  // In a break the old lead stands alone, so there half of that is enough.
  const clashes = (Q = null) => { const A = decks[lead].track, on = [A, next].every(t => book?.track(t.id)), off = on && book.misfit?.(A.id, next.id); return !on || (Q != null && inBreak(tbar(lead, Q)) ? (off ?? 1) > 0.25 : off > 0.5) || !!(A.vocal && next.vocal); };
  const inBreak = tb => (decks[lead].track.an.cues?.breaks || []).some(([s, e]) => tb >= s && tb < e);
  const ruleLen = () => (hasty() || blendLen() < 32 || !known(next) ? 16 : 32);
  const planL = () => (P.modes && mode === 'montage' ? 0 : blendLen());   // by the lead's style, so that the rules' exit stays where it was said to be when the next record arrives
  // The first bar line not yet scheduled, from tMin on, where the lead's bar number passes ok(); null past the end of the record.
  function lineAt(tMin, ok = () => true) { for (let M = nextBarBeat; tbar(lead, M) <= decks[lead].track.an.bars; M += 4) if (timeAt(M) >= tMin && ok(tbar(lead, M))) return M; return null; }
  // ---- where to mix: the table of prepared mixes (dj-mixes.js), and rules for what is not in it ----
  // What the table knows of a record, if its bars are the ones measured here; else null, and the rules decide. k: the table's bar that is bar 0 here. (A record
  // that starts right on its first beat counts from that beat or from a bar later, by the sample rate it was measured at: 2 real ones in the crate.)
  function known(t) {
    const { an } = t || {}, e = an && !t.beatless && book?.track(t.id); if (!e) return null; const bar = 240 / an.bpm, k = Math.round((an.first - e.first) / bar);
    return Math.abs(an.bars + k - e.bars) < 2 && Math.abs(an.first - e.first - k * bar) < 0.05 && (an.phrase + k - e.phrase) % 8 === 0 ? { k, stay: e.stay - k } : null;
  }
  // No mix nobody asked for before this bar of the lead: where it has made its point (`stay`; a montage doesn't wait for that), or `hold`.
  const floor = () => Math.max(hold, mode === 'montage' ? 0 : Math.max((decks[lead].cameIn || 0) + Math.ceil(120 * decks[lead].track.an.bpm / 240), known(decks[lead].track)?.stay ?? 0));
  // Is the bass gone (under f of the record's median bar) in more than `most` of the n bars from b?
  const thin = (an, b, n, f, most) => { const m = (an.mid ??= [...an.bass].sort((p, q) => p - q)[an.bars >> 1]); return an.bass.slice(b, b + n).filter(v => v < f * m).length > most; };
  // May deck d's record mix out on bar b: on a phrase line, not in the 8 bars before a break nor inside one; firm: and its bass holds until an L-bar mix swaps the basses.
  const free = (d, b) => onPhrase(d, b) && !(decks[d].track.an.cues?.breaks || []).some(([s, e]) => b >= s - 8 && b < e), firm = (d, b, L) => free(d, b) && !thin(decks[d].track.an, b, L / 2, 0.6, 0);
  const enough = () => (decks[lead].cameIn || 0) + 0.45 * decks[lead].track.an.bars;
  const target = L => inBar(lead) + play0 * Math.max(0, decks[lead].track.an.bars - Math.max(0, decks[lead].track.an.groove || 0) - L);
  // The rule for where the lead record mixes out: the persona's share of its groove, `groove + play * (bars - groove - L)`, at the first phrase line
  // at or after it; never in the 8 bars before a break nor inside one (a build is never cut; real records have several), by the start
  // of a quiet outro at the latest, and the mix ends 4+ bars before the end. When the break pushes it a phrase or more, the nearer side wins.
  // Its bass has to hold until the swap, every bar of it, or the floor drops: cuesOf() marks no break under 4 bars. If no line does all that, one without that last part; and
  // if floor() asks for more than the record has, the last line there is.
  function outBar(d, L = planL()) {
    const an = decks[d].track.an, c = an.cues || {}, last = Math.min(an.bars - 4 - L, c.outro ?? an.bars), g = Math.max(inBar(d), floor()), t = Math.max(g, target(L));
    const seek = ok => {
      let up = Math.ceil(t); while (up <= last && !ok(up)) up++;
      let dn = Math.min(Math.floor(t), last); while (dn > 0 && !ok(dn)) dn--;
      return up > last || (up - t > 8 && dn > g && t - dn < up - t) ? Math.max(0, dn) : up;
    };
    const b = seek(b => firm(d, b, L)); return b >= g ? b : seek(b => free(d, b));
  }
  // Where a record comes in for an L-bar blend: the first phrase line from which it plays at full level, past its intro, from the bass
  // swap (L/2) to 8 bars after the blend. So the swap lands on its groove, and the floor is never handed to a quiet section (most
  // records thin out around bars 32-48, which is where a 32-bar blend from bar 0 ended: 6-10 dB down). None: the least quiet line.
  // A bar where a band is missing that both records have in their groove (hollow()) counts as quiet too, and it looks up to a third of the way in for a place without.
  function entry(an, L) {
    const drop = mode === 'montage' ? dropBar(an) : null; if (drop != null) return drop - L / 2;   // the swap lands on it
    const full = 0.7 * [...an.energy].sort((a, b) => a - b)[an.bars >> 1]; let p0 = an.phrase + L / 2 % 8, best = [Infinity, p0];   // (8 bars, at a record's end: the swap on the phrase line, not the start)
    for (let b = p0; b <= Math.max(48, an.bars / 3) && b + L + 8 <= an.bars; b += 8) {
      let quiet = 0; for (let i = b + L / 2; i < b + L + 8; i++) if (i < an.groove || an.energy[i] < full || thin(an, i, 1, 0.6, 0) || hollow(an, i)) quiet++;
      if (quiet + b / 32 < best[0]) best = [quiet + b / 32, b]; if (quiet <= 1) break;
    }
    return best[1];
  }
  // dB of band w (0 to 3, see `bands` in analyse()) over n bars from b, as pressed; its groove: the level it keeps over in three bars out of ten.
  const inBand = (an, w, b, n) => { let s = 0, c = 0; for (let i = Math.max(0, b); i < Math.min(an.bars, b + n); i++, c++) s += 10 ** (7.65 * (an.bands[4 * i + w] - 1)); return 10 * Math.log10(s / c + 1e-9); };
  const groove = an => (an.own ??= [0, 1, 2, 3].map(w => Array.from({ length: an.bars }, (_, b) => inBand(an, w, b, 1)).sort((p, q) => p - q)[Math.floor(0.7 * an.bars)]));
  // Is a band missing on bar i of the next record that both it and the lead have in their groove? The mids and lows of a bare intro, the hats of a kick alone: what a listener hears
  // drain away when the old record goes. (which: only those bands. Without `bands`, a song kept by an older version until it is loaded, nobody knows.)
  const hollow = (an, i, which = [0, 1, 2, 3], less = 0) => { const A = decks[lead].track; if (!an.bands || !A.an.bands) return false; const a = groove(A.an), b = groove(an), d = trimDb(A) - trimDb(next); return which.some(w => inBand(an, w, i, 1) < Math.min(b[w], a[w] + d) - [6, 8, 8, 10][w] + less); };
  const holes = (an, b, n, which, less) => { let c = 0; for (let i = b; i < b + n; i++) c += hollow(an, i, which, less); return c; };
  // Levels against the mean of a record's own louder half.
  const loud = an => (an.loud ??= [...an.energy].sort((p, q) => q - p).slice(0, an.bars >> 1).reduce((s, v) => s + v, 0) / (an.bars >> 1)), dbAt = (an, b, n) => { const e = an.energy.slice(Math.max(0, b), b + n); return 20 * Math.log10(e.reduce((s, v) => s + v, 0) / e.length / loud(an)); };
  const full = (an, b) => Math.min(dbAt(an, b, 2), dbAt(an, b, 8));   // the level a record comes in with on bar b
  // The drop a short play should not miss: the one after the longest break of 8+ bars, on a phrase line and at full level, that leaves half of the record to play. In a
  // montage 40 bars before the outro will do. null: none.
  function dropBar(an) {
    const l = (an.cues?.breaks || []).filter(([s, e]) => e - s >= 8 && (e - an.phrase) % 8 === 0 && (mode === 'montage' ? e + 40 <= an.cues.outro : e <= an.bars / 2) && full(an, e) >= -2.5);
    return l.length ? l.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p))[1] : null;
  }
  // Where a cut comes in: on such a drop, or else on the first phrase line from the groove on where the first 2 bars and the whole phrase play within 2.5 dB of the
  // record's full level (some thin out right after the first groove) with no band missing for more than a bar of it (a kick alone is loud too; stricter by 3 dB than a blend, which has the old record to lean on); if none does up to the middle, the
  // fullest, a missing bar counting as 1 dB.
  function cutBar(an) {
    const drop = dropBar(an); if (drop != null) return drop; let best = [-Infinity, an.groove];
    for (let b = an.groove; b < Math.max(an.groove + 64, an.bars / 2) && b + 40 <= an.bars; b += 8) { const l = full(an, b), n = holes(an, b, 8, undefined, 3); if (Math.min(0, l + 2.5) - n > best[0]) best = [Math.min(0, l + 2.5) - n, b]; if (l >= -2.5 && n <= 1) break; }
    return best[1];
  }
  // The next record's trim for a mix, in dB: its own, less (by up to 2 dB) or more (up to 1.5) so that its n bars from b on are as loud to the ear as the lead's
  // last n before its bar out; one that leaves in a break is judged by what it was before that. tidy() lets the trim drift back.
  const loudAt = (an, b, n) => { const e = (an.lk ?? an.energy).slice(Math.max(0, b), b + n); return 10 * Math.log10(e.reduce((s, v) => s + v * v, 0) / e.length); };
  const before = out => (decks[lead].track.an.cues?.breaks || []).find(([s, e]) => out > s && out <= e)?.[0] ?? out;
  const evenTrim = (out, b, n) => { const D = decks[lead], o = before(out), d = loudAt(next.an, b, n) + trimDb(next) - loudAt(D.track.an, o - n, n) - trimDb(D); return trimDb(next) - (Math.abs(d) > 0.5 ? Math.max(-1.5, Math.min(2, d)) : 0); };   // (trimDb(D): the lead's trim may still be off its own, see commitMix)
  // Two records as loud as each other can still be far apart in the bass, and at the swap the floor sags. So a DJ opens a thin low a little further: by up to 4 dB, less the 2 nobody
  // misses. For the part from b on, where that has its bass; tidy() turns it back.
  function lift(out, b, trim) {
    const D = decks[lead], A = D.track.an, B = next.an; if (!A.bands || !B.bands) return 0; const o = before(out), own = groove(B)[0], d = inBand(A, 0, o - 8, 8) + trimDb(D) - inBand(B, 0, b, 8) - trim - 2;
    return d < 0.5 || inBand(B, 0, b, 8) < own - 4 ? 0 : Math.min(4, d);
  }
  function kindFor(skip) {                                          // how the next record comes in; null: free to blend
    const A = decks[lead].track, r = next.an.bpm / clockAt(Infinity).bpm;
    if (A.beatless || next.beatless) return 'bridge';
    if (!blendable()) return Math.abs(r - 2) <= 0.08 || Math.abs(r - 0.5) <= 0.02 ? 'pivot' : 'echo';
    return skip ? (api.calm ? 'echo' : 'one') : null;
  }
  // A key's mix takes 16 bars whoever is playing (hasty), so its bass comes 8 bars after it starts; the closing record gets the DJ's own length.
  const asking = () => want === 'blend' || want === 'short', hasty = () => asking() && !closing, hurry = () => want === 'cut' || want === 'quick';
  // The table's best mix of the two records, [out, in, L, score], of those that pass ok() (pick() in dj-mixes.js). Never under half the DJ's own length when
  // nobody asked: 8 bars are no Sol Marrow. null: not in the table, or no blend.
  function listed(near, ok) {
    const A = decks[lead].track, a = known(A), b = known(next); if (!a || !b || kindFor()) return null;
    const L = hasty() ? 16 : blendLen();
    return pick(book.options(A.id, next.id).map(([o, i, L, score]) => [o - a.k, i - b.k, L, score]), near, L, o => o[1] >= 0 && (hasty() ? o[2] <= L : asking() || o[2] >= L / 2) && ok(o));
  }
  // The next mix as things stand, from time t0 on: { M: the master beat it starts on, opt: [out, in, L, score] from the table, kind }, or null past the
  // record's end. Nobody asked: the table's best from floor() on, near the persona's share of the record, once 45% of the record has been heard since it came
  // in (rule C5), or else before that (a montage: within 16 bars of that share); without one the rules' phrase line, with the bar and length of the table's mix nearest to it (no score then). A
  // key (NEXT, HARDER, CALMER): the listener is waiting, but a blend is worth a few bars, so the table's best within 8 bars of it, or 16 where no phrase line before that will do (48 for the closing
  // record); else the first phrase line up to 16 bars after the key (24 in a break, to get out of it) that is firm() or whose bass swap lands on the edge of a break; else the first one. It echoes out only with under 12 bars of the record left, or too far off in tempo.
  function aim(t0 = Math.max(now() + SHORT, decks[1 - lead].setAt + 2.3)) {
    const { track: { an }, offset } = decks[lead], pressed = tbar(lead, beatAt(wantAt)), ahead = o => offset + 4 * o[0] >= nextBarBeat && timeAt(offset + 4 * o[0]) >= t0;
    const L = ruleLen(), first = asking() ? lineAt(t0, tb => onPhrase(lead, tb)) : null, wait = closing ? 48 : first != null && inBreak(tbar(lead, first)) ? 24 : 16, fits = tb => tb + L + 4 <= an.bars, line = first == null ? null : lineAt(t0, tb => tb <= Math.max(tbar(lead, first), (closing ? tbar(lead, first) : pressed) + wait) && fits(tb) && (firm(lead, tb, L) || (onPhrase(lead, tb) && (an.cues?.breaks || []).some(([s, e]) => tb + L / 2 === s || tb + L / 2 === e)))) ?? first;
    const from = b => listed(target(blendLen()), o => ahead(o) && o[0] >= b), near = line === first ? 8 : wait, opt = asking() ? listed(pressed, o => ahead(o) && o[0] <= pressed + (closing ? wait : near)) : mode === 'montage' ? listed(target(16), o => ahead(o) && o[0] >= hold && o[0] <= target(16) + 16) : from(Math.max(floor(), enough())) ?? from(floor());
    if (opt) return { M: offset + 4 * opt[0], opt };
    if (first != null && tbar(lead, line) + 12 > an.bars) return { M: line, kind: kindFor() ?? 'echo' };
    const M = line ?? lineAt(t0, tb => onPhrase(lead, tb) && tb >= outBar(lead)), tb = tbar(lead, M), o = M != null && listed(tb, o => tb + o[2] + 4 <= an.bars);
    return M == null ? null : { M, opt: o && [tb, o[1], o[2]] };
  }
  const outBeat = () => (ready() && aim()?.M) || decks[lead].offset + 4 * outBar(lead);   // the same, or the rule while there is no next record yet
  function modeAtMix(T, evs) {                                      // Dizzy: montage spells start at mixes, 4-8 min apart, only while
    if (!P.modes) return;                                           // montageOK (the crowd rule) and never calm
    if (mode === 'montage') { if (--spell > 0 && !(spellN - spell >= 3 && T - modeAt > 180)) return; mode = 'immersion'; }   // 3-5 records, over about 3-4 min
    else if (api.montageOK && !api.calm && T - modeAt >= 240 && (T - modeAt + (next.an.groove + 0.75 * (next.an.bars - next.an.groove) + 28) * 250 / next.an.bpm > 480 || rnd() < 0.5)) {   // or the next chance comes after 8 min
      const [lo, hi] = P.modes.montage.records; mode = 'montage'; modeAt = T; spell = spellN = lo + Math.floor(rnd() * (hi - lo + 1));
    } else return;
    evs.push({ type: 'mode', mode, at: T });
  }
  // Commit the mix that lands on master beat Q. The choices (mode, kind, length) are drawn once per landing point and take effect only
  // when the hands fit; a plan that is cancelled gives them back.
  function commitMix(Q, keyed, kind, force, opt) {                // opt: the table's [out, in, L, score] (aim())
    drop(m => (m.phase !== 'ride' || m.at < timeAt(Q)) && (m.phase !== 'tidy' || m.what !== 'trim'));   // tempo steps settled for after it; a trim still drifting back stays where it is, the hands are needed
    const id = [Q, keyed, kind, want, next.id].join(' '), before = grab();
    if (draft?.id !== id) {
      const T = timeAt(Q), a = decks[lead], an = a.track.an, pL = planL(), evs = []; if (!keyed) modeAtMix(T, evs);
      kind ??= kindFor(want === 'cut'); if (!kind && mode === 'montage' && dropBar(next.an) != null) opt = null;   // a short play comes in on its drop
      const tb = tbar(lead, Q), left = an.bars - tb - 4, L = !kind ? (opt ? opt[2] : left < 16 ? 8 : left < 32 ? 16 : ruleLen()) : kind === 'quick' ? QUICK : kind === 'bridge' ? (want === 'quick' ? 4 : 16) : 0;
      evs.push({ type: !kind || kind === 'quick' ? 'blend' : kind === 'bridge' ? kind : 'cut', kind: kind || 'blend', at: T, from: a.track.id, to: next.id, L, keyed: !!keyed, mode: P.modes ? mode : null,
        fromBar: tb, phrase: an.phrase, groove: an.groove, bars: an.bars, play: play0, share: (tb - inBar(lead)) / Math.max(1, an.bars - an.groove - pL), score: kind ? null : opt?.[3] ?? null, bpm: clockAt(T).bpm, toBpm: next.an.bpm });
      draft = { id, kind, L, cue: opt ? opt[1] : kind === 'quick' ? (c => (c < 4 ? c + 4 : c - 4))(cutBar(next.an)) : entry(next.an, L), evs, play1: drawPlay(), after: grab() };
    }
    give(draft.after);
    for (const tight of [0, 1, 2]) {                                // with the whole preparation first, then with only what the mix needs, as late as it can be
      const { kind, L, cue } = draft, r = !kind || kind === 'quick' ? blend(Q, L, cue, tight, kind) : kind === 'bridge' ? bridge(Q, L, tight) : cut(Q, kind, keyed && hurry(), tight);
      const done = commit(r.moves, { force: force && tight > 1 }); if (!done) continue;
      draft.evs.at(-1).cueBar = r.cueBar;                             // the bar the new record comes in on
      plan = { id: done[0].plan, beat: Q, kind: kind || 'blend', keyed, skip: hurry() && want, from: lead, to: 1 - lead, ...r, before, evs: draft.evs, play1: draft.play1 }; decks[1 - lead].cueBar = r.cueBar; draft = null; return true;
    }
    give(before); return false;
  }

  // ---- the hands' choreography (research/booth-motion.md §3), as bundles for commit() ----
  // Stage A, once the old record is off the deck: browse, load, check the cue point, SYNC, trim, and the channel flat with its fader down.
  // It starts over 2 bars from now, so that the booth has the hands down in time. brisk (a key is waiting, or Dizzy's montage): at once, no
  // cue check, and the other hand may still be resetting the channel.
  // SYNC stays lit when another record is loaded, as on a CDJ, so it is pressed only when that has to change: off for a record more than 4%
  // away, which plays at its own tempo.
  function stageA(brisk) {
    const b = 1 - lead, beat = 60 / clockAt(Infinity).bpm, tidied = Math.max(0, ...pending.filter(m => m.deck === b && (m.phase === 'fx' || (m.phase === 'tidy' && (!brisk || m.what === 'play')))).map(ends)), A = Math.max(now() + (brisk ? 1 : 8 * beat + 2), tidied + (brisk ? 0.6 : 4 * beat)), w = brisk ? 0.8 : 2, L = A + w + 0.35, S = L + (brisk ? 1.2 : 2.7), p = (what, to, at, dur, more) => mv(b, what, to, at, dur, 'prep', { after: true, ...more });
    const r = commit([p('browse', 1, A, w, { hold: 0 }), p('load', 1, L, 0.3, { track: next }), !brisk && p('cue', 1, L + 1.2, 2 * beat, { hold: 0.1 }), p('sync', +(!next.beatless && blendable()), S, 0.1), p('trim', trimDb(next), S + 1.3, 0.5),
      ...['fader', 'eq0', 'eq1', 'eq2', 'filter'].map((c, i) => p(c, 0, S + 2.5 + 0.8 * i, 0.4))]);
    if (r) decks[b].setAt = Math.max(r.find(m => m.what === 'load').at + 0.5, ...r.map(ends));
    return r;
  }
  // A key waits for a record that isn't loaded: straight to browse and load, while it still decodes. Nothing else: stage B sets what the sound needs. For a
  // SKIP the other hand pushes its fader up if it's free (the deck is silent).
  function rushLoad() {
    const b = 1 - lead, t = now();
    for (let t0 = Math.max(t + 1, ...['fader', 'play'].flatMap(w => log[b][w] || []).map(m => m.at + m.dur)); t0 < t + 8; t0 += 0.1) {
      const stop = lit(b, 'play', t0), t1 = t0 + (stop ? 0.75 : 0), L = t1 + 0.4, p = (what, to, at, dur, hold, more) => mv(b, what, to, at, dur, 'mix', { hold, ...more });
      for (const up of want === 'cut' ? [true, false] : [false]) if (commit([stop && p('play', 0, t0, 0.08, 0.05), p('browse', 1, t1, 0.1, 0), p('load', 1, L, 0.08, 0.1, { track: next }), up && p('fader', 1, stop ? L : t1, 0.2, 0.05)])) { decks[b].setAt = L + 0.5; return true; }
    }
    return false;
  }
  // (The mix is settled 10 bars and 3 s ahead, so that the booth knows every move 2 bars before the hand sets off.)
  // Stage B, from 8 bars before the mix: the cup to the ear, PFL, a back-cue check on the master's bar line, then the pre-cut of low and mid
  // and high (pre), of low and mid ('mid'), of the low alone ('low'), or a flat channel. short: only what the mix needs, from 1.25 s before it (2: blend() does the rest).
  function stageB(b, Q, pre, short, trim = trimDb(next)) {
    const T = timeAt(Q), beat = 60 / clockAt(T).bpm, bar = 4 * beat, by = T - beat, t0 = Math.max(T - 8 * bar, now() + 0.95, decks[b].setAt + 0.4), full = !short && T - t0 > 6, c = !short && T - 3 * bar > t0 + (full ? 2.4 : 0) ? T - 3 * bar : short < 2 && t0 < T - 2.1 ? T - 2.1 : T - 1.25;   // (the last: two hands, side by side)
    const p = (what, to, at, dur, more) => mv(b, what, to, at, dur, 'prep', { by, ...more });
    return [...(full ? [p('phones', 1, t0, 0.4, { hold: 0.4 }), p('pfl', 1, t0 + 1.2, 0.1), T - 4 * bar > t0 + 2.4 && p('cue', 1, T - 4 * bar, beat)] : []), p('sync', +(!next.beatless && blendable()), c - 1.2, 0.1), !short && p('trim', trim, c - 2.2, 0.3),
      ...['fader', 'filter', 'eq2'].map((w, i) => p(w, w === 'eq2' && pre === true && short < 2 ? HATS : 0, c - 0.9 + 0.2 * i, 0.2)), p('eq0', pre ? -26 : 0, c, 0.45), p('eq1', !pre || pre === 'low' ? 0 : clashes(Q) && short < 2 ? -26 : -8, c + (c > T - 2 ? beat / 2 : 2 * beat), 0.3)];
  }
  // Both lows swap at time D: over `len` seconds around it, or hard (len 0).
  const lows = (a, b, D, to = 0) => [[a, -26], [b, to]].map(([d, v]) => mv(d, 'eq0', v, D - 0.18, 0.17, 'mix', { urgent: true, hold: 0.05, ...(SWAP_S < 0.17 && { audio: { at: D - SWAP_S / 2, dur: SWAP_S } }) }));
  // After a mix: PFL off and the cup down once b is up (from `free`); then stop the old deck (x1: its fader is down) and bring its channel
  // back to rest, take over b's pitch, light its SYNC again if it came in at its own tempo (it is the master now), and turn its trim, set to
  // `trim` for the mix, back to its own, in steps of half a dB or less over 16 bars (if a SKIP left no time to set it, it is right after the first), and its low, opened by `up` dB, in steps of 1.
  function tidy(a, b, free, x1, bpm = clockAt(Infinity).bpm, trim = trimDb(next), up = 0) {
    const p = (d, what, to, at, dur, more) => mv(d, what, to, at, dur, 'tidy', { more }), own = trimDb(next), n = Math.max(1, Math.ceil(Math.abs(own - trim) / 0.5 - 1e-6)), m = Math.ceil(up);
    return [p(b, 'pfl', 0, free, 0.1), p(b, 'phones', 0, free + 0.5, 0.4), p(a, 'play', 0, x1 + 0.3, 0.1), p(a, 'echo', 0, x1 + 0.7, 0.1), p(a, 'eq0', 0, x1 + 1.2, 0.45), p(a, 'eq1', 0, x1 + 2.2, 0.3), p(a, 'filter', 0, x1 + 3.1, 0.4), p(a, 'eq2', 0, x1 + 3.6, 0.3),
      !next.beatless && p(b, 'tempo', bpm / next.an.bpm, x1 + 4.4, 0.4), p(b, 'sync', 1, x1 + 5.3, 0.1), ...Array.from({ length: n }, (_, i) => p(b, 'trim', trim + (own - trim) * (i + 1) / n, x1 + 6.3 + 16 * i / n * 240 / bpm, 0.4, n > 3 && i < n - 1)), ...Array.from({ length: m }, (_, i) => p(b, 'eq0', up * (1 - (i + 1) / m), x1 + 8.5 + 16 * i / m * 240 / bpm, 0.4)), p(a, 'pfl', 0, x1 + 7, 0.1), p(a, 'phones', 0, x1 + 7.5, 0.4)];   // (a's own cue, if a SKIP cut its tidying short)
  }
  // The classic, one band after the other: bring it in, trade the highs, swap the basses on the one, trade the mids, take the old one out. Where the leads would clash
  // the mids change hands in 3 bars, from shut to open: never two of them fully open, nor a cut. And only what is there can take over: where the new record's own mids or highs aren't in
  // yet, the old one's stay up until its fader goes. quick (↓, "not this"): in over one bar while the old mids go down, swapped on bar 4 (with no hand free the old mids stay), and the old one goes over the next bars.
  function blend(Q, L, cueBar, tight, quick) {
    const a = lead, b = 1 - lead, at = k => timeAt(Q + 4 * k), T = at(0), trim = evenTrim(Math.round(tbar(a, Q)), cueBar + L, 8), [up, S, out] = quick ? [1.5, 4, 5] : [3 * L / 16, L / 2, 3 * L / 4], x0 = at(out), x1 = at(L), shut = clashes(Q), up0 = lift(Math.round(tbar(a, Q)), cueBar + S, trim), takes = (...w) => 2 * holes(next.an, cueBar + S, L - S, w) <= L - S;
    const trade = (d, w, to, k0, k1) => mv(d, w, to, at(k0), at(k1) - at(k0), 'mix', { curve: 'pow', hold: 0.05 }), m1 = shut ? S + 3 * L / 16 + 0.5 : out - 0.5, hi = shut ? S - 0.5 : 5 * L / 16;   // hi: the highs are traded by then; where the leads fit, half of the mids goes before the bass swap and half after it, so that the bass never changes hands with the tune
    return { L, cueBar, type: 'blend', marks: [[Q, 'Coming in'], [Q + 4 * S, 'Bass swap'], [Q + 4 * out, 'Old record out']],
      moves: [...stageB(b, Q, quick ? 'low' : true, tight, trim), mv(b, 'play', 1, T - 0.05, 0.1, 'mix'), mv(b, 'fader', 1, T, at(up) - T, 'mix'), ...lows(a, b, at(S), up0),
        ...(quick ? [tight < 2 && takes(1, 2) && trade(a, 'eq1', -8, Math.max(0.5, 0.9 / (at(1) - T)), 3.4)] : [mv(b, 'eq2', HATS, at(0.75), 0.25, 'mix', { hold: 0.05 }), mv(b, 'eq1', shut ? -26 : -8, at(1.5), 0.45, 'mix', { hold: 0.05 }),   // (on short notice the pre-cut ends here, under a fader still low; else they are there already)
          trade(b, 'eq2', 0, up + 0.5, hi), takes(3) && trade(a, 'eq2', HATS, up + 0.5, hi), ...(shut ? [] : [trade(b, 'eq1', HALFWAY, hi + 0.5, S - 0.5), takes(1, 2) && trade(a, 'eq1', HALFWAY, hi + 0.5, S - 0.5)]), trade(b, 'eq1', 0, S + 0.5, m1), takes(1, 2) && trade(a, 'eq1', shut ? -26 : -8, S + 0.5, m1)]), mv(a, 'fader', 0, x0, x1 - x0, 'mix'), ...tidy(a, b, x0 + 0.5, x1, undefined, trim, up0)],
      start() { play(b, next, cueBar, Q, 10 ** (trim / 20)); } };
  }
  // DJ-PLAN §3: b's player starts exactly at timeAt(Q), the downbeat; the PLAY press shows 0.05 s early, as with CDJ quantize.
  // 'one': b's EQ flat and fader up while it waits, done by Q - 1 beat; a's fader to 0 over 0.05 s from Q. 'echo': as 'one', with a's
  // echo on from Q - 2 beats (1-beat repeats); 'echo' and 'pivot' (2:1) take b's own tempo at Q when it is more than 4% away.
  // skip: no stage B. tight: the hands work as late and as fast as they can.
  function cut(Q, kind, skip, tight) {
    const a = lead, b = 1 - lead, T = timeAt(Q), beat = 60 / clockAt(T).bpm, own = kind !== 'one' && !blendable(), bpm = !own ? clockAt(Infinity).bpm : kind === 'pivot' ? next.an.bpm : inLane(next.an.bpm);
    // The knobs still turned, one after the other; with no time left (tight 2) in pairs, two hands at once.
    const off = ['eq0', 'eq1', 'filter', 'eq2'].filter(w => Math.abs(valueAt(b, w, T - beat)) > 1e-3), n = off.length, f = i => tight > 1 ? 0.73 + 0.65 * (i >> 1) - 0.05 * (i % 2) : [1.65, 1.01][tight] + 0.56 * (n - 1 - i), cueBar = cutBar(next.an), trim = evenTrim(Math.round(tbar(a, Q)), cueBar, 2);
    return { L: 1, cueBar, type: 'cut', marks: [[Q, kind === 'echo' ? 'Echo out' : 'Cut']],
      moves: [...(skip ? [] : stageB(b, Q, false, tight, trim).filter(m => m.what !== 'fader')), ...off.map((w, i) => mv(b, w, 0, T - f(i), 0.17, 'mix', { urgent: true, hold: 0.03 })),
        mv(b, 'sync', +!own, T - [n ? 2.3 + 0.56 * n : 2.4, 0.97, 0.55][tight], 0.08, 'mix', { hold: 0.03 }), mv(b, 'fader', 1, T - (tight ? 0.75 : kind === 'echo' ? 2 * beat + 0.35 : 1), tight ? 0.1 : 0.2, 'mix', { hold: 0.04 }),
        kind === 'echo' && mv(a, 'echo', 0.6, T - 2 * beat, 0.08, 'mix', { hold: 0.05, tail: skip ? 0.3 : 0.5 }), kind === 'echo' && !skip && !tight && mv(a, 'filter', 0.45, T - 8 * beat, 4 * beat, 'mix', { hold: 0.05 }), mv(b, 'play', 1, T - 0.05, 0.1, 'mix'), mv(a, 'fader', 0, T, 0.05, 'mix', { urgent: true }),
        ...tidy(a, b, T + 4 * beat, T + 8 * beat - 0.3, bpm, trim)],
      start() { if (own) tempo(bpm, T); play(b, next, cueBar, Q, 10 ** (trim / 20)); } };
  }
  function bridge(Q, L, tight) {                                    // a beatless record in or out: a 16-bar equal-power crossfade (4 for a ↓), no beatmatch;
    const a = lead, b = 1 - lead, out = decks[a].track.beatless, T = timeAt(Q), bpm = out && !next.beatless ? next.an.bpm : clockAt(Infinity).bpm, cueBar = entry(next.an, 16);   // out of one, the beat record cuts in at its own tempo
    const x0 = T + 1.2, len = L * 240 / bpm - 2.4;                  // the hand that presses PLAY needs up to 1.2 s to reach the fader: both fades wait for it
    return { L, cueBar, type: 'bridge', marks: [[Q, out ? 'Out of the quiet' : 'Into the quiet']],
      moves: [...stageB(b, Q, false, tight), out && mv(b, 'fader', 1, T - 1, 0.25, 'mix'), mv(b, 'play', 1, T - 0.05, 0.1, 'mix'), mv(a, 'fader', 0, x0, len, 'mix', { curve: 'cos' }), !out && mv(b, 'fader', 1, x0, len, 'mix', { curve: 'sin' }), ...tidy(a, b, x0 + len, x0 + len, bpm)],
      start() { tempo(bpm, T); play(b, next, cueBar, Q); } };
  }
  function jump(X, force) {                                         // BEAT JUMP: the lead goes back 32 bars on a phrase line. force: the last chance before the record ends, hands or no hands
    const d = lead, T = timeAt(X);
    const done = commit([mv(d, 'jump', 1, T - 0.3, 0.1, 'mix'), mv(1 - d, 'pfl', 0, T + 1, 0.1, 'tidy'), mv(1 - d, 'phones', 0, T + 1.5, 0.4, 'tidy')], { force }); if (!done) return;
    plan = { id: done[0].plan, beat: X, kind: 'jump', type: 'jump', from: d, to: d, L: 0, marks: [[X, 'Back 32 bars']], start() { play(d, decks[d].track, Math.max(0, tbar(d, X) - 32), X, decks[d].trim); if (want === 'extend') want = null; } };
  }

  // A SKIP (or a ↓) while a mix runs doesn't sit the blend out. On the first bar line CUT_LEAD away the incoming record takes over as in a cut: its
  // fader and mids come up before it, its lows on the downbeat, where the old fader drops. In the first half of the mix that is all: the key
  // was about the record going out. Later it was about the one coming in, which then leads and is skipped like any other.
  function finish() {
    const { from: a, to: b } = mix, t = now(), Q0 = lineAt(t + CUT_LEAD), L = mix.L; if (beatAt(t) <= mix.beat + 2 * L) want = null;
    if (mix.short || Q0 == null || Q0 >= mix.beat + 4 * L) return;
    drop(undefined, true); mix.short = true;
    for (const m of moves) if (m.leave != null && m.dur > 0.5 && m.at + m.dur > t + 0.1) {   // the slow moves in hand end here
      const at = Math.max(m.at, t + 0.05), v = valueAt(m.deck, m.what, at), p = decks[m.deck].ch.fader;
      if (m.what === 'fader') { (p.cancelAndHoldAtTime || p.cancelScheduledValues).call(p, at); p.linearRampToValueAtTime(v, at); } else { if (m.curve === 'pow') decks[m.deck].ch.hold?.(+m.what[2], at); sound({ ...m, at, to: v, dur: 0.05, curve: null }); }
      Object.assign(m, { to: v, dur: Math.max(minDur(m.what, m.from, v, m.urgent), at - m.at) });
    }
    for (let Q = Q0; ; Q += 4) {                                     // hands full, or the new record stops for that one bar (a fill): a bar later
      const [q0, q1] = [0, 1].map(i => dbAt(decks[b].track.an, Math.round(tbar(b, Q)) + i, 1)); if (Q === Q0 && q0 < -10 && q1 > -10) continue;
      const T = timeAt(Q), beat = 60 / clockAt(T).bpm, low = valueAt(b, 'eq0', T) < -1, off = ['eq1', 'eq2', 'filter'].filter(w => Math.abs(valueAt(b, w, T)) > 1e-3);
      if (!commit([mv(b, 'fader', 1, low ? T - 0.95 : T, 0.2, 'mix', { hold: 0.04 }), ...off.map((w, i) => mv(b, w, 0, T - 0.97 - 0.6 * (off.length - 1 - i), 0.17, 'mix', { urgent: true, hold: 0.03 })), ...lows(a, b, T).slice(1),
        mv(a, 'fader', 0, T, 0.05, 'mix', { urgent: true }), ...tidy(a, b, T + beat, T + 2 * beat, undefined, trimDb(decks[b]))], { force: Q >= Q0 + 12 })) continue;
      mix.L = (Q - mix.beat) / 4; mix.marks = [[Q, 'Cut']]; return;
    }
  }

  // "Good, keep it up" (rule E1): no mix before this record's next break past the bar where it was to leave is over, nor for 32 bars more than planned, as far as
  // the record goes. What was asked for is off, and so is a planned mix, unless it is about to start or there is no later bar to leave on.
  function keep() {
    want = null; rushed = null; api.keyed(); if (mix || final || landing()) return;
    const p = isMix(plan) && plan, out = tbar(lead, p ? p.beat : outBeat()), br = (decks[lead].track.an.cues?.breaks || []).find(([, e]) => e > out), was = grab(); if (p) give(p.before);
    for (hold = Math.max(out + 32, br ? br[1] : 0); hold > out && tbar(lead, outBeat()) < hold;) hold = Math.max(out, hold - 8);   // a phrase less while no exit is that late
    if (p && hold > out) cancel(m => m.phase === 'tidy'); else give(was); decide();
  }
  // The planned mix is about to start: its PLAY press is already scheduled, so nothing calls it off any more.
  const landing = () => isMix(plan) && !pending.some(m => m.plan === plan.id && m.what === 'play' && m.to);
  // ---- decisions: every bar, and at once after a key or a load ----
  function decide() {
    if (mix && hurry()) finish();
    const A = decks[lead], b = 1 - lead; if (mix || final || landing() || stopped || !A.playing) return;
    const t = now(), an = A.track.an, bar = 240 / clockAt(Infinity).bpm, again = tb => onPhrase(lead, tb) && tb - 32 >= Math.max(an.groove, 0);
    if (hurry()) {                                                  // a SKIP or a ↓: everything else gives way
      if (plan?.type === 'jump' || (plan && (plan.skip === want || (plan.type === 'cut' && timeAt(plan.beat) - t < CUT_LEAD + bar)))) return;   // (a cut that was coming anyway is soon enough)
      if (next && (rushed !== next || plan)) { cancel(m => m.what === 'echo'); rushed = next; if (!loaded() && !rushLoad()) rushed = null; }
      if (!ready() || !loaded()) {                                  // not here yet, or it would not load: the last 4 bars go round again before the music stops
        const X = an.bars - tbar(lead, nextBarBeat) <= 4 ? lineAt(t + 0.1, tb => tb >= 32) : null; if (X != null) jump(X, true); return;
      }
      // A SKIP cuts on the next bar line, a bar later if the hands are full. A ↓ blends so that its bass swap, 2 bars in, lands on a 4-bar line of the old record; with that
      // one's end near, it echoes out there onto the new one's groove.
      const quick = want === 'quick', Q = lineAt(Math.max(wantAt + CUT_LEAD, decks[b].setAt + 0.05), tb => !quick || (tb - an.phrase) % 4 === 0);
      for (let i = 0, M = Q; Q != null && i < 4 && tbar(lead, M) < an.bars; i++, M += quick ? 16 : 4) if (commitMix(M, true, quick ? kindFor() ?? (tbar(lead, M) + QUICK > an.bars ? 'echo' : 'quick') : undefined)) return;
    }
    if (want === 'extend') {                                        // an extend never turns into a mix, unless it's too late to go back 32 bars
      if (plan?.type === 'jump') return; if (plan) cancel(m => m.phase === 'tidy');
      const X = lineAt(t + 1.35, again); if (X == null) want = null; else { if (timeAt(X) - t < 2 * bar + ahead) jump(X); return; }
    }
    if (want === 'short' && plan?.type === 'blend' && !plan.keyed && timeAt(plan.beat) > t + SHORT) cancel(m => m.phase === 'tidy');
    if (plan) return;
    const left = an.bars - tbar(lead, nextBarBeat);
    if (asking() && next && !loaded() && rushed !== next) rushed = rushLoad() ? next : null;
    // Nothing to mix in yet, or only just: go round again. The last phrase line before the end is taken whether the hands are free or not.
    if (!ready() || (!loaded() && left <= 12)) { const X = left <= 36 ? lineAt(t + 1.35, again) : null; if (X != null && timeAt(X) - t < 2 * bar + ahead) jump(X, tbar(lead, X) + 8 > an.bars); return; }
    if (!loaded()) { if (!asking()) stageA(mode === 'montage'); return; }
    const sync = !next.beatless && blendable();                     // the tempo has come within 4% since the load, or has left it
    if (lit(b, 'sync', Infinity) !== sync && t > decks[b].setAt) commit([mv(b, 'sync', +sync, t + ahead, 0.1, 'prep')]);
    if (left <= 5) { const Q = lineAt(Math.max(t + (left > 2 ? CUT_LEAD : 0), decks[b].setAt + 0.05)) ?? nextBarBeat; commitMix(Q, false, kindFor(false) || 'echo', left <= 2); return; }   // the record is about to end
    const x = aim(); if (!x) return;
    decks[b].cueBar = x.opt ? x.opt[1] : x.kind === 'echo' || kindFor() ? cutBar(next.an) : entry(next.an, blendLen());   // (a bridge's: from the commit on)
    if (timeAt(x.M) - t < 10 * bar + 3) commitMix(x.M, asking(), x.kind, false, x.opt);
  }
  function nudge(M) {                                               // (M: 3 bars ahead) toward the next record's tempo like a DJ: a touch of the pitch fader, up to 1/4 BPM,
    const { an, beatless } = decks[lead].track, tb = tbar(lead, M), c = clockAt(Infinity).bpm, T = timeAt(M + 1); if (beatless || plan || (want && want !== 'extend') || T < hush) return;   // every 4 bars (a bar later if the hands are full), or every bar in a break, within 4%
    if (M - nudged < 16 && !(an.cues?.breaks || []).some(([s, e]) => tb >= s && tb < e)) return;
    const target = Math.min(an.bpm * 1.04, Math.max(an.bpm * 0.96, inLane((next?.an || an).bpm))), to = c + Math.max(-1 / 4, Math.min(1 / 4, target - c));
    // A step that is already late (the page was throttled or busy past the lookahead) is skipped: the players would take it late
    // while the clock counts it on time, and the playing record slid off the beat grid (68 ms, measured, in one hidden-tab set).
    if (Math.abs(target - c) > 0.01 && (!live || T > ctx.currentTime + 0.05) && commit([mv(lead, 'tempo', to / an.bpm, T, 60 / c, 'ride', { more: Math.abs(target - to) > 0.01 })], { slack: 0 })) { tempo(to, T); nudged = M; }
  }
  // The closing record, once it is in: it plays about 80 bars alone, or to its outro if that comes first, and ends on a phrase line, best where a break of its own
  // begins; a key (want) asks for the next one. The ending takes 8 bars: the highs close slowly, the bass goes halfway, and the downbeat after them rings out on the echo.
  function close(M) {
    const d = lead, { an } = decks[d].track, { breaks = [], outro = an.bars } = an.cues || {};
    if (!end || (want && !end.set)) {
      const cost = m => { const b = tbar(d, m), n = (m - M) / 4; return want ? n : Math.abs(n - 80) + (b > outro ? 200 : 0) + (breaks.some(([s]) => s === b || s === b + 4) ? -16 : free(d, b) ? 0 : 50); };
      let beat = M + 12; for (let m = M + 12, low = Infinity; tbar(d, m) + 8 <= an.bars; m += 4) if (onPhrase(d, tbar(d, m)) && cost(m) < low) { low = cost(m); beat = m; }
      end = { beat }; want = null;
    }
    if (end.set || M < end.beat - 12) return;
    const T = timeAt(end.beat), X = timeAt(end.beat + 32), beat = (X - T) / 32;
    end.set = commit([mv(d, 'filter', -0.4, T, X - T - beat, 'mix'), mv(d, 'eq0', -26, timeAt(end.beat + 16), 8 * beat, 'mix'), mv(d, 'echo', 0.6, X - 2 * beat, 0.08, 'mix', { tail: 0.6 }), mv(d, 'fader', 0, X + beat / 2, 0.05, 'mix', { urgent: true })], { force: M >= end.beat - 4 });
    if (end.set) end.at = X + 10 * beat;                             // the echo is 40 dB down by then
  }
  // Decorative moves, settled 2 bars ahead (M), at the persona's rates (PERSONA.fx), on the lead alone: never calm, in a mix or its
  // preparation, or within 32 bars of a key.
  function decorate(M) {
    const d = lead, b = 1 - d, { track } = decks[d], { an } = track, c = an.cues, tb = tbar(d, M + 4), T = timeAt(M + 4), beat = 60 / clockAt(T).bpm, fx = (dd, what, to, at, dur, more) => mv(dd, what, to, at, dur, 'fx', more);
    if (!P.fx || api.calm || plan || want || track.beatless || !c || M - keyBeat < 128) return;
    // Tease: 4 bars into the main break the next record peeks in for 2 bars, lows killed, and goes again.
    if (c.breakStart != null && tb === c.breakStart + 4 && c.breakLen >= 8 && ready() && loaded() && !next.beatless && blendable() && now() > decks[b].setAt && tbar(d, outBeat()) >= c.drop + 8 && rnd() < P.fx[3]) {
      const end = T + 8 * beat, cueBar = next.an.groove;
      const done = commit([mv(b, 'eq0', -26, T - 1.25, 0.45, 'prep', { by: T - beat }), fx(b, 'play', 1, T - 0.05, 0.1), fx(b, 'fader', 0.7, T, beat), fx(b, 'fader', 0, end - beat, beat), fx(b, 'play', 0, end + 0.7, 0.1), mv(b, 'eq0', 0, end + 2, 0.45, 'tidy')]);
      if (done) {
        const was = decks[b].setAt; decks[b].setAt = end + 2.6; decks[b].cueBar = cueBar; hush = end + 1; plan = { id: done[0].plan, was, beat: M + 4, kind: 'tease', type: 'tease', from: d, to: b, L: 0, marks: [[M + 4, 'A taste of the next one']], start() { play(b, next, cueBar, M + 4); decks[b].playing = false; } };
      }
      return;
    }
    if (!onPhrase(d, tb) || tb < an.groove + 8 || tb > c.outro - 4 || c.breaks.some(([s, e]) => tb > s - 4 && tb < e + 8)) return;
    const long = (tb - an.phrase) % 16 === 0;
    if (long && rnd() < P.fx[2] * 16 / Math.max(16, tbar(d, outBeat()) - an.groove)) { commit([fx(d, 'hotcue', 1, timeAt(M), 4 * beat - 0.1, { hold: 0.05, beat: M })]); }
    else if (long && rnd() < P.fx[0]) commit(lows(d, b, T - beat).slice(0, 1).concat(lows(b, d, T).slice(1)).map(m => ({ ...m, phase: 'fx' })));   // low kill: no bass on beat 4, back on the one
    else if (T - throwAt > 120 && rnd() < P.fx[1] * 32 * beat / 600 && commit([fx(d, 'echo', 0.6, T - beat, 0.08, { hold: 0.05 }), fx(d, 'echo', 0, T, 0.08)])) throwAt = T;   // echo throw on the phrase's last beat
  }
  // A loop roll over the bar from master beat M, with slip: its first beat twice, then that beat's first half four times. The record runs on
  // muted underneath and is back on the one.
  function roll(d, M) {
    const { track, gain, ch } = decks[d], { buffer, an } = track, sr = buffer.sampleRate, n = Math.round(60 / an.bpm * sr), from = Math.round(secs(an, tbar(d, M)) * sr), T = timeAt(M), end = timeAt(M + 4);
    const cut = ctx.createBuffer(buffer.numberOfChannels, Math.max(1, 4 * n), sr), fade = Math.round(sr * 0.002);
    for (let c = 0; c < buffer.numberOfChannels; c++) { const x = buffer.getChannelData(c), y = cut.getChannelData(c); for (let i = 0; i < 4 * n; i++) { const len = i < 2 * n ? n : n >> 1, j = i % len; y[i] = (x[from + j] || 0) * Math.min(1, j / fade, (len - 1 - j) / fade); } }
    const s = createPlayer(ctx, cut); s.playbackRate.value = clockAt(T).bpm / an.bpm; s.connect(ch.input); s.onended = () => s.disconnect(); s.start(T, 0); s.stop(end);
    gain.gain.setValueAtTime(1, T); gain.gain.linearRampToValueAtTime(0, T + 0.003); gain.gain.setValueAtTime(0, end - 0.003); gain.gain.linearRampToValueAtTime(1, end);
  }
  function doBar(M) {
    const T = timeAt(M), A = decks[lead];
    dbg?.bars.push([T, ctx.currentTime]);
    if (plan?.beat === M) {                                         // the committed change lands here; its moves are already on their way
      const p = plan, { from, to, L, type, kind, marks } = p; plan = null; p.start();
      if (p.evs) { p.evs.forEach(ev); play1 = p.play1; decks[to].cameIn = p.cueBar; rushed = null; final = closing && !late; if (!hurry() || p.skip === want || type === 'cut') want = null; mix = { from, to, beat: M, L, type, kind, marks }; }
    } else if (mix && M >= mix.beat + 4 * mix.L) {                   // the mix is done: the new record leads, the old one stops when the hand gets to it
      decks[mix.from].playing = false; lead = mix.to; leadAt = T; mix = null; hold = 0; const old = next; next = null; play0 = play1; onTrack(old); if (late) { late = false; if (!want) api.request('blend'); }
    } else if (mix) decide();
    else if (A.playing) {
      if (!plan?.evs && !end?.set && lastOf(lead, 'fader')?.to !== 1) desk('fader', 1, 0.1);   // whatever keys crossed: with no mix on its way the lead is up,
      if (!end) for (const w of ['eq0', 'eq1', 'eq2', 'filter']) { const m = (log[lead][w] || []).findLast(m => m.plan !== plan?.id); if (m?.to && m.phase !== 'desk') [0, 1, 2, 3].some(k => commit([mv(lead, w, 0, timeAt(M + k), 0.5, 'tidy')], { slack: 0 })); }   // and full, whatever is planned next (tried on every beat until a hand is free): an echo-out or a low kill that was called off had begun to thin it. (The listener's own hand on the desk stays.)
      if (final) close(M); else { decide(); nudge(M + 12); decorate(M + 8); }
      if (tbar(lead, M) >= A.track.an.bars) play(lead, A.track, A.track.an.groove, M, A.trim);   // it ran out (the page was held up, or nothing would load): round from its groove, never silence
    }
    onBar(M / 4, T);
  }
  function pump(h) {
    while (!stopped && timeAt(nextBarBeat) < h) { const M = nextBarBeat; if (!live) sim = Math.max(sim, timeAt(M) - ahead); nextBarBeat += 4; doBar(M); }
    if (!live) sim = Math.max(sim, h - ahead);
    while (!stopped && pending[0]?.at < h) { const m = pending.shift(); sound(m); onMove(m); }
    if (!stopped && end?.at <= h - ahead) { api.stop(); onEnd(); }
  }
  // A record that has its buffer is ready to play. Its samples are made ready exactly once per load: calls at the same moment share one
  // load, and after a worker that failed, maybe halfway through them, the record is decoded again and done here.
  const loads = new Map(), letGo = t => { giveBack(t.buffer); t.buffer = null; };
  async function prepare(t) {
    if (!t.buffer) { if (!loads.has(t)) loads.set(t, fill(t, live && typeof Worker === 'function').finally(() => loads.delete(t))); await loads.get(t); }
    return t;
  }
  async function fill(t, worker) {                                  // (t.own: not one of Lyria's, so mastered already. No `bands`: a song stored before 25 Dec 2026, measured again)
    const buffer = await share(await load(t), ctx), chans = [...Array(buffer.numberOfChannels)].map((_, i) => buffer.getChannelData(i));
    const job = { chans, sr: buffer.sampleRate, bpm: t.bpm, known: t.an?.bands !== undefined, air: t.own ? 0 : AIR_DB }, r = worker ? await inWorker(job).catch(() => null) : measure(job);
    if (!r) return fill(t, false); const { back, ...found } = r; back?.forEach((x, i) => chans[i].set(x)); Object.assign(t, found, { buffer });
  }
  function beatless(t) {                                            // a beatless record's grid is invented: lay it on the master tempo, so it plays at
    t.an0 ??= t.an; const { an0 } = t, bpm = clockAt(Infinity).bpm, bars = Math.floor((an0.dur - 0.1) * bpm / 240);       // its own speed and keeps bars
    const onto = v => Float32Array.from({ length: bars }, (_, b) => v[Math.max(0, Math.min(an0.bars - 1, Math.round(b * an0.bpm / bpm - an0.first * an0.bpm / 240)))]);
    t.an = { ...an0, bands: null, bpm, first: 0, phrase: 0, groove: 0, bars, energy: onto(an0.energy), low: onto(an0.low), bass: onto(an0.bass), lk: an0.lk && onto(an0.lk), cues: { intro: 0, groove: 0, breaks: [], breakStart: null, breakLen: 0, drop: null, fills: [], outro: bars } };
  }
  const isMix = p => p?.evs, offsetAt = (D, b) => b >= D.start ? D.offset : D.was ?? D.offset;   // a jump is scheduled 1.2 s before it sounds
  const api = {
    analyser: master.analyser, xfade: 0.5, fade(v) { master.input.gain.setTargetAtTime(v, ctx.currentTime, 0.04); }, prepare, _decks: decks, events,
    calm: false,                                                     // working mode (T sets it): blends only, no montage, rides within 3 dB
    montageOK: false,                                                // the crowd rule allows Dizzy's montage (T sets it)
    setPersona(id) { P = PERSONA[id] || NONE; mode = 'immersion'; spell = 0; play0 = drawPlay(); },
    get persona() { return P; }, get mode() { return P.modes ? mode : null; },
    async start(track) {
      await prepare(track); if (stopped) return letGo(track); hold = 0; const T = now() + 1.2; clocks = [{ t: T, beat: 0, bpm: track.an.bpm }]; nextBarBeat = 0; play0 = drawPlay();   // 1.2 s: the hand goes to PLAY first
      decks[0].track = track; log[0].load = [{ at: T - 9, dur: 0.1, from: 0, to: 1, track }]; log[0].trim = [{ at: T - 9, dur: 0, from: 0, to: trimDb(track) }];
      commit([mv(0, 'play', 1, T - 0.05, 0.1, 'mix'), mv(0, 'fader', 1, T, 240 / track.an.bpm, 'mix')], { force: true }); for (const m of pending.splice(0)) { sound(m); onMove(m); }   // done at once, so that no key takes the opening back
      const b0 = Math.max(0, track.an.energy.findIndex(v => v > 0.02)); decks[0].cueBar = b0; play(0, track, b0, 0);   // some files start with seconds of silence
      if (live) { timer = setInterval(() => pump(ctx.currentTime + ahead), 50); pump(ctx.currentTime + ahead); }
    },
    run: until => pump(until),                                       // offline renders: schedule everything up to a time
    async cue(track) {                                               // pick the next record and load it on the free deck
      if (mix || final || landing() || !track || stopped) return; next = track; rushed = null; if (plan && plan.type !== 'jump') cancel(m => m.phase === 'tidy');   // another record: the planned mix is off
      const decoded = prepare(track).catch(e => { if (next === track) next = null; throw e; }); decoded.catch(() => {}); await null;   // one that won't load is not the next record any more. A key asks for its mix right after cue(): a tick later we know whether one is waiting
      if ((hurry() || asking()) && next === track) decide();        // a key waits: the hands load it while it decodes
      await decoded; const B = decks[1 - lead]; if (stopped) return letGo(track);
      if (next !== track && track.buffer && !decks.some(D => D.track === track)) letGo(track);   // the DJ changed his mind while it loaded
      if (next !== track || mix || B.playing || B.track === track) return;
      if (track.beatless) beatless(track);
      if (B.track?.buffer && B.track !== decks[lead].track) letGo(B.track);          // let the decoded audio of the old record go
      B.track = track; B.cueBar = track.an.phrase; if (want !== 'cut' && !loaded()) drop(m => m.phase !== 'prep'); decide();
      if (want !== 'cut' && !plan && !loaded()) stageA(want || mode === 'montage');
    },
    request(kind) {                                                  // 'blend' | 'short' | 'quick' | 'cut' | 'extend' | 'stay'
      if (final && !mix) { if (kind !== 'stay' && kind !== 'extend') want = kind; return; }   // the closing record: only its ending can come sooner
      if (kind === 'stay') return keep();
      if (kind === 'extend' && !mix && decks[lead].playing) hold = Math.max(hold, Math.round(tbar(lead, isMix(plan) ? plan.beat : outBeat())));   // 32 bars more: the record picked after the key must not leave on an earlier bar
      want = kind; wantAt = now(); rushed = null; api.keyed();
      if (kind !== 'extend' && !plan && !mix) drop(m => m.phase !== 'ride' && !(m.phase === 'prep' && loaded()?.at > wantAt + 2.5));   // the next record was picked for the tempo now; a leisurely stage A: again, briskly
      decide();
    },
    // The set is closing: the next record mixed in, or the one a running mix brings in, is the last one; but a loud one (level over 6.5) lands first, and the one after it closes. It comes like an asked-for blend, of the DJ's full length.
    // With nothing cued yet it waits for cue(). onEnd() is called once the last record has rung out.
    last() { if (closing) return; const p = mix || (landing() && plan); closing = true; late = !!p && book?.track(decks[p.to].track.id)?.e > 6.5; if (mix) final = !late; else if (!late) api.request('blend'); },
    get closing() { return closing; }, get final() { return final; },   // final: the record playing, or coming in, is the last one
    keyed() { keyBeat = beatAt(now()); if (plan?.type === 'tease') cancel(m => m.phase !== 'fx'); else drop(m => m.phase !== 'fx'); },   // a key was pressed: no decorative move for 32 bars
    get wanted() { return want; },
    // For decks 3 and 4 (dj-layers.js), which only read: where the lead's bars and the clock are, what is asked for, and the mix that is running or committed (Q: the master beat it starts on). out: the beat it is expected on.
    get aux() {
      const p = mix || (isMix(plan) ? plan : null);
      return { input: master.input, clocks, timeAt, moves, want, final, stopped, next, lead: decks[lead], tb: M => tbar(lead, M), get out() { return p ? p.beat : outBeat(); },
        mix: p && { Q: p.beat, L: p.L, kind: p.kind, short: !!p.short, to: decks[p.to], cue: p.cueBar ?? decks[p.to].cameIn } };
    },
    // What the DJ is getting ready, from the commit (8 bars ahead) to the end of the mix: { kind, from, to (tracks), bars until it lands
    // (below 0 once it runs), L, next: { text, bars } | null }, e.g. next = { text: 'Bass swap', bars: 8 }. null: nothing committed.
    plan(t = now()) {
      const p = mix || plan, b = beatAt(t), n = p?.marks.find(([k]) => k >= b);
      return p ? { kind: p.kind, from: decks[p.from].track, to: decks[p.to].track, bars: (p.beat - b) / 4, L: p.L, next: n ? { text: n[1], bars: (n[0] - b) / 4 } : null } : null;
    },
    stop(fade = 0.3) {                                               // seconds; safe at any moment, also while start() loads, and again with a shorter fade
      const t = ctx.currentTime, g = master.input.gain, v = g.value; stopped = true; clearInterval(timer);
      g.cancelScheduledValues(t); g.setValueAtTime(v, t); g.linearRampToValueAtTime(0, t + fade); for (const D of decks) D.src?.stop(t + fade + 0.02);   // a hard stop ticks; on the master, so it takes the echoes and a player still waiting for its jump along
      pending.splice(0).forEach(m => onMove(m));                               // what was still to come, e.g. the rest of a running mix: onMove has seen every move that wasn't taken back
    },
    get mixing() { const p = mix || (landing() && plan); if (!p) return null; const k = Math.min(1, Math.max(0, (beatAt(ctx.currentTime) - p.beat) / (4 * p.L))); return { k, type: p.type, from: decks[p.from].track, to: decks[p.to].track }; },
    get lead() { return decks[lead].track; }, get next() { return next; }, get meter() { return master.meter; },   // meter: how far apart the kicks sit, live (dj-sound.js); display only
    where(t = ctx.currentTime) {                                     // the lead record: bar, section, bars until the next mix; near: the bar it would like to leave on
      const D = decks[lead], an = D.track?.an; if (!an) return null; const beat = beatAt(t), tb = (beat - offsetAt(D, beat)) / 4, b = Math.max(0, Math.floor(tb));
      const brk = i => an.low[i] < 0.35, section = brk(b) ? ([1, 2, 3, 4].some(j => b + j < an.bars && !brk(b + j)) ? 'build' : 'break') : 'groove';
      return { bar: tb, bars: an.bars, came: D.cameIn || 0, near: target(planL()), section, energy: an.energy[b] ?? 0, mixIn: mix ? 0 : final ? Math.max(0, end ? (end.beat - beat) / 4 : 80) : Math.max(0, ((isMix(plan) ? plan.beat : outBeat()) - beat) / 4 + (want === 'extend' || plan?.type === 'jump' ? 32 : 0)) };   // (a jump back on its way adds its 32 bars)
    },
    beat(t = ctx.currentTime) { const b = beatAt(t); return { phase: (b % 1 + 1) % 1, bpm: clockAt(t).bpm, pos: b, bar: Math.floor(b / 4), barPhase: (b / 4 % 1 + 1) % 1 }; },
    // Both decks as the hands have left them at time t: a record shows 0.5 s after its LOAD press (loading: 0..1 until then).
    decks(t = ctx.currentTime) {
      const beat = beatAt(t), bpm = clockAt(t).bpm, L = t >= leadAt ? lead : 1 - lead;
      return decks.map((D, i) => {
        const v = w => valueAt(i, w, t), press = lastOf(i, 'load', t), shown = (log[i].load || []).findLast(m => m.at + 0.5 <= t), tr = shown?.track, an = tr?.an, p = lastOf(i, 'play', t), on = p?.to > 0, held = lastOf(i, 'cue', t), preview = !!held && t < held.at + held.dur, synced = lit(i, 'sync', t);
        const b = on ? beat : beatAt(p?.at ?? t), paused = p && !on && p.at > shown?.at && !(held?.at > p.at), own = tr === D.track && b >= D.start - 0.2, spb = 60 / (an?.bpm || 120);
        const pos = !an ? 0 : (on || paused) && (own || D.was != null) ? an.first + (b - offsetAt(D, b)) * spb : an.first + D.cueBar * 4 * spb * (tr === D.track) + (preview ? t - held.at : 0);
        return { title: tr?.title || '', name: tr ? `${tr.title} · ${tr.genre}` : '', genre: tr?.genre || '', bpm: an?.bpm || 0, rate: an && (on || synced) ? bpm / an.bpm : v('tempo'), pos, first: an?.first || 0, dur: an?.dur || 0, peaks: an?.peaks || null,
          playing: on, cue: lit(i, 'pfl', t), pfl: lit(i, 'pfl', t), sync: synced, master: i === L, pitch: v('tempo'), preview, loading: press && press !== shown ? (t - press.at) / 0.5 : 1, trim: v('trim'),
          fader: v('fader'), eq: [0, 1, 2].map(k => v(`eq${k}`)), filter: v('filter'), echo: v('echo'), level: D.ch.level() };
      });
    },
    // The moves around time t, with at, leave (the hand sets off) and look (the eyes go) in seconds from t: from 6 s before the
    // eyes go, so that the booth keeps the arms down when a job is 2 bars away.
    moves(t = ctx.currentTime) { return moves.filter(m => ends(m) > t - 4 && (m.look ?? m.at) < t + 6).map(({ track, audio, ...m }) => ({ ...m, at: m.at - t, leave: m.leave == null ? null : m.leave - t, look: m.look == null ? null : m.look - t })); },
    filter(v) { desk('filter', v, 0.15); },
    eq(i, db) { desk(`eq${i}`, db, 0.1); },
  };
  if (dbg) dbg.eng = api;
  return api;
}
