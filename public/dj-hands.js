// The DJ's two hands: where each control sits, how long a hand takes to reach it, the shortest time a control move can take, and
// which hand plays each move, when it sets off and when the eyes go first (research/booth-motion.md §2, §4.2, §4.4, Appendix A).
// Pure functions: the engine plans with them and the booth draws the gear from GEAR.

// Fitts' law, Shannon form: MT = a + b·log2(D/W + 1) s to travel D cm to a target W cm wide. Calibration knobs, fitted to stylus
// tapping and natural reach-to-grasp times (booth-motion §2.1, §7): tune them by eye; reach() reads them on every call.
export const FITTS = { relaxed: [.15, .17], urgent: [.08, .10] };

// The gear turned to face the DJ (decision D1), in the DJ's view: u = cm to the DJ's right, v = cm away from the gear's near edge,
// w = target size along the approach, h = height above the panels (0 if left out). Deck 0 (channel 1) is on the DJ's left.
// Booth world after the turn: x = -u, z = -31 + v. Decks 2 and 3 (the page's decks 3 and 4) are the two small units between mixer and
// CDJs, for loops and for voices: the booth draws them from st.layers = [deck 3, deck 4], each { playing, armed, level: 0..1 (its fader),
// pos: 0..1 through the clip, word: 'Shaker' }, or null while it has nothing; without st.layers there are no units.
export const GEAR = {
  strip: [-8, 8], cdj: [-50, 50], unit: [-25, 25],                   // u of each deck's channel strip, CDJ centre, and unit centre
  // u from the deck's channel strip
  fader: [0, 8.2, 1.5], pfl: [0, 14.9, 2.3], filter: [0, 20, 3.8], eq0: [0, 26, 3.5], eq1: [0, 31.5, 3.5], eq2: [0, 37, 3.5], trim: [0, 42.5, 3.1],
  // u from the deck's CDJ centre (load is a press of the browse knob)
  play: [-12.5, 3.5, 3.4], cue: [-12.5, 7.5, 3.4], jog: [-1, 15, 20], tempo: [13.6, 13, 1.4], sync: [13.6, 26, 1.8],
  jump: [-10.5, 28.5, 1.8], browse: [13.4, 28.5, 2.6], load: [13.4, 28.5, 2.6], hotcue: [-4, 31, 2],
  // u from the unit's centre: the first of its four pads (starts and stops the clip) and its fader
  pad: [-6, 5, 3], level: [5.5, 14.5, 1.5],
  // absolute: ECHO ON by the faders (like the DJM Beat FX ON), the crossfader, and the ear cup on the deck's side (u mirrored)
  echo: [12.5, 6, 2.2], xf: [0, 2.3, 1.6], phones: [22, -14, 6, 45],
};
const ON_STRIP = /^(fader|pfl|filter|eq\d|trim)$/, ON_CDJ = /^(play|cue|jog|tempo|sync|jump|browse|load|hotcue)$/, ON_UNIT = /^(pad|level)$/;
export function spot(deck, what) {                                   // [u, v, w, h] of a deck's control
  const g = GEAR[what]; if (!g || g.length < 3) throw new Error(`no control '${what}'`);
  const u = ON_STRIP.test(what) ? GEAR.strip[deck] + g[0] : ON_CDJ.test(what) ? GEAR.cdj[deck] + g[0] : ON_UNIT.test(what) ? GEAR.unit[deck & 1] + g[0] : what === 'phones' ? (deck ? g[0] : -g[0]) : g[0];
  return [u, g[1], g[2], g[3] || 0];
}

// Seconds to move a hand from spot a to spot b: Fitts, but never faster than the hand's peak speed limit (2.5 m/s; a minimum-jerk
// reach peaks at 1.875 × its mean speed).
export function reach(a, b, urgent = false) {
  const D = Math.hypot(a[0] - b[0], a[1] - b[1], (a[3] || 0) - (b[3] || 0)), [k0, k1] = urgent ? FITTS.urgent : FITTS.relaxed;
  return D < .5 ? 0 : Math.max(k0 + k1 * Math.log2(D / b[2] + 1), 1.875 * D / 250);
}

// The shortest time a control move can physically take (booth-motion §2.1); act() clamps every move to it. urgent = a deliberate
// kill, bass swap or fader cut. EQ: 26 dB = 135°; filter: 1 = 135°. A knob turns at most 150° per grip, then regrips in 0.2 s.
const knob = (deg, peak) => 1.875 * deg / peak + .2 * Math.max(0, Math.ceil(deg / 150) - 1);
export function minDur(what, from = 0, to = 1, urgent = false) {
  const d = Math.abs(to - from);
  if (/^eq/.test(what)) return knob(d * 135 / 26, urgent ? 1500 : 600);
  if (what === 'filter') return knob(d * 135, 600);
  if (what === 'trim') return .3;
  if (what === 'fader' || what === 'level') return urgent ? .05 : .2 * d;
  if (what === 'xf') return .03;
  return .08;                                                        // buttons
}

const GRASP = { knob: .15, fader: .10, press: .06, jog: .08, phones: .12 };   // s to settle on a control after arriving (×0.8 when urgent)
const kind = w => /^(eq|filter|trim|browse)/.test(w) ? 'knob' : /fader|level|xf|tempo/.test(w) ? 'fader' : w === 'jog' || w === 'phones' ? w : 'press';
const REST = [[-24, -4, 6], [24, -4, 6]];                            // resting hands, DJ's left / right
const GAZE = .7;   // knobs and buttons are looked at ≥ 0.7 s before contact: a head turn of ≤ 0.3 s, then ≥ 0.4 s on target (M4)
const leaveFrom = (from, j) => j.at - j.g - reach(from, j.p, j.urgent);
const lookOf = (j, leave) => Math.min(leave - .15, j.eyes ? j.at - j.g - GAZE : Infinity);
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// What a careful DJ avoids. One pair of eyes: two knobs or buttons farther apart than 17 cm (both channels' lows are 16) need 0.5 s and
// the head's turn between their contacts, or the head is still on the first one at the second (M4). Two palms: hands on controls less
// than 7 cm apart (neighbouring EQ knobs) at one time lie on top of each other, so one hand does both, one after the other.
const rushed = (j, o) => j.eyes && o.eyes && apart(j.p, o.p) > 17 && Math.abs((j.at - j.g) - (o.at - o.g)) < .5 + apart(j.p, o.p) / 350;
const onTop = (j, o) => j.h !== o.h && apart(j.p, o.p) < 7 && o.at - o.g < j.end && o.end > j.at - j.g;

// Gives every move a hand (booth-motion §4.4): first the moves whose time is fixed, then the rest around them, each in time order. A move is
// {deck, what, at, dur, hold?, phase, hand?, by?, after?}; phase is 'prep' | 'mix' | 'tidy' | 'ride' | 'fx'. Returns copies, in the order of their
// asked-for times, with hand (0 = DJ's left, 1 = right, -1 = none free), leave (the hand sets off), look (the eyes go) and at: prep, tidy
// and ride moves slide later by whole beats, up to `slack`, until a hand is free and neither eyes nor palms are crowded (rushed, onTop: given up
// only when no beat will do), but never end after `by`, and one with `after` waits until the `after` move before it is done; mix and fx
// moves never slide, and the caller moves the whole mix if one of them gets no hand. A CDJ belongs to the hand on its side: the other arm
// is too short to reach it across the body. A unit too: only the near hand works it.
// Moves that arrive with a hand keep it; with a hand and a leave they are committed already: they keep their place, and the rest fits
// around them. `now`: no other move may need the eyes before this time.
export const ends = m => m.at + Math.max(m.dur, .08) + (m.hold ?? .12);   // when the hand lets go
export function planHands(moves, { beat = .48, slack = 16, now = -Infinity } = {}) {
  let chain = -Infinity; const hands = [[], []], out = [], sorted = [...moves].sort((a, b) => a.at - b.at).map(m => ({ ...m })), held = m => m.hand === 0 || m.hand === 1, set = m => held(m) && m.leave != null, slides = m => ['prep', 'tidy', 'ride'].includes(m.phase);
  for (const m of [...sorted.filter(set), ...sorted.filter(m => !set(m) && !slides(m)), ...sorted.filter(m => !set(m) && slides(m))]) {
    const p = spot(m.deck, m.what), k = kind(m.what), urgent = m.phase === 'mix' || m.phase === 'fx', g = GRASP[k] * (urgent ? .8 : 1);
    const job = h => ({ m, h, p, g, urgent, eyes: k === 'knob' || k === 'press', at: m.at, end: ends(m) });
    if (set(m)) { hands[m.hand].push({ ...job(m.hand), leave: m.leave }); hands[m.hand].sort((a, b) => a.at - b.at); out.push(m); continue; }
    const home = m.what === 'echo' || m.what === 'xf' ? 1 : m.deck & 1, at0 = m.at;
    const tryHand = (h, calm) => {
      const L = hands[h], j = job(h);
      if (Math.abs(p[0]) > 30 && Math.sign(p[0]) !== (h ? 1 : -1)) return null;                  // the far CDJ
      if (L.some(o => (o.m.leave == null ? o.at - o.g : o.leave) < j.end && o.end > m.at - g)) return null;   // the hand is busy then (a move planned just now may still leave later)
      const prev = L.filter(o => o.end <= m.at).at(-1), next = L.find(o => o.at > m.at);
      j.leave = leaveFrom(prev ? prev.p : REST[h], j);
      if (prev && j.leave < prev.end) return null;                                               // it can't get here in time
      if (!held(m) && lookOf(j, j.leave) < now) return null;                                     // it would have to start before now
      if (next && j.end + reach(p, next.p, next.urgent) + next.g > next.at) return null;        // or get on to its next job
      return calm && hands.flat().some(o => rushed(j, o) || onTop(j, o)) ? null : j;
    };
    const order = held(m) ? [m.hand] : m.deck > 1 ? [home] : [home, 1 - home], tries = slides(m) ? slack : 0;
    let done = null;
    for (const calm of [true, false]) for (let s = 0; s <= tries && !done; s++) { m.at = at0 + s * beat; if (ends(m) > m.by) break; if (m.after && m.at < chain) continue; for (const h of order) if ((done = tryHand(h, calm))) break; }
    if (done && m.after) chain = m.at + m.dur;
    if (done) { hands[done.h].push(done); hands[done.h].sort((a, b) => a.at - b.at); } else m.at = at0;
    Object.assign(m, { hand: done ? done.h : -1, leave: null, look: null }); out.push(m);
  }
  // leave and look from each job's real predecessor: a slid move may have landed in front of a job planned before it
  hands.forEach((L, h) => L.forEach((j, i) => { if (j.m.look != null && j.m.look < now) return; j.m.leave = leaveFrom(i ? L[i - 1].p : REST[h], j); j.m.look = lookOf(j, j.m.leave); }));   // (a committed move whose eyes have gone keeps its times)
  return out.sort((a, b) => sorted.indexOf(a) - sorted.indexOf(b));
}

// Does hand i stay on the control its job j is done with? Yes while its next job is on the same one (a tempo ridden in small steps, an EQ dip and back, an echo on and off),
// or while j.m.more says a next step is coming that isn't planned yet (3 bars at most); no when its next job is elsewhere, or when the other hand is about to come there.
// Jobs, as the booth keeps them: { m, c: { tip }, bHand, took, leave, contact, end }, times on T's clock.
export const same = (j, o) => Math.hypot(...j.c.tip.map((v, k) => v - o.c.tip[k])) < 1;
export function staysOn(j, jobs, i, T, bar) {
  const todo = jobs.filter(o => o !== j && o.took == null && o.end > T), next = todo.filter(o => o.bHand === i).sort((a, b) => a.contact - b.contact)[0];
  if (todo.some(o => o.bHand === 1 - i && Math.hypot(...j.c.tip.map((v, k) => v - o.c.tip[k])) < 7 && (o.leave ?? o.contact - .5) - T < .6)) return false;
  return next ? same(j, next) : !!j.m.more && T < j.end + 3 * bar;
}
