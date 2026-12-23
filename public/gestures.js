// What the listener's hands say. Pure functions (no DOM): the page feeds in what hands-worker.js found, 4 to 15 times a second.
//   thumb_up / thumb_down  held 0.6 s: the same as the ↑ and ↓ keys
//   horns                  held 0.6 s: a strong ↑
//   hands_up               a hand, or both, above the head and clear of it for 1 s: they are vibing. Good evidence, never a command.
// A hand at the chin, in the hair or on the headphones is none of these. Thresholds are hand-set starting points.
import { axisRhythm } from './eyes.js';

const HOLD = { thumb_up: 0.6, thumb_down: 0.6, horns: 0.6, hands_up: 1 }, GAP = 0.45, REST = 0.8;   // seconds: to hold, a flicker forgiven, hands away before the same sign counts again
const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// The model names only a third of the thumbs down it sees (12 of 36 in a test, against 36 of 36 thumbs up), so the shape counts too: a closed hand whose thumb points down, well below the rest of the hand.
function thumbDown(lm) {
  const w = lm[0], size = d(w, lm[9]), tip = lm[4], rest = Math.max(...lm.filter((_, i) => i < 1 || i > 4).map(p => p[1]));
  return [[8, 6], [12, 10], [16, 14], [20, 18]].every(([a, b]) => d(lm[a], w) < 1.1 * d(lm[b], w)) && tip[1] > rest + 0.25 * size && tip[1] - lm[2][1] > 1.2 * Math.abs(tip[0] - lm[2][0]);
}
// hand: { lm: 21 points [x, y] in video pixels, label, score } of MediaPipe; face: { x, y (between the eyes), eye (distance between the outer eye corners) }.
export function signOf(hand, face) {
  const { lm, label, score } = hand, w = lm[0], out = (tip, pip) => d(lm[tip], w) > 1.15 * d(lm[pip], w), bent = (tip, pip) => d(lm[tip], w) < 1.05 * d(lm[pip], w);
  if (score >= 0.6 && label === 'Thumb_Up') return 'thumb_up'; if ((score >= 0.6 && label === 'Thumb_Down') || thumbDown(lm)) return 'thumb_down';
  if (out(8, 6) && out(20, 18) && bent(12, 10) && bent(16, 14)) return 'horns';          // index and little finger out, the two between them folded; the thumb either way
  return isUp(hand, face) ? 'hands_up' : null;
}
// Above the head and clear of it: the wrist over the eyes, the hand pointing up and the palm either beside the head or well over its top.
export const isUp = ({ lm }, f) => !!f && lm[0][1] < f.y && lm[9][1] < lm[0][1] && (Math.abs(lm[9][0] - f.x) > 1.3 * f.eye || lm[9][1] < f.y - 1.6 * f.eye);

// The camera picture is read as a left and a right square that overlap, because the model misses hands in one wide picture: a hand seen in both counts once.
export const oneEach = hands => hands.filter((h, i) => !hands.slice(0, i).some(o => d(o.lm[9], h.lm[9]) < Math.max(d(h.lm[9], h.lm[0]), d(o.lm[9], o.lm[0]))));

// Frames in, at most one sign out, once per time it is made: { sign, both }.
export function createGestures() {
  let cur = null, since = 0, last = -1e9, fired = false, two = 0, gone = null; const trail = [], rest = {};
  return {
    // hands: [] when none is seen; each with the face it belongs to (ownerOf() in people.js).
    // A raised hand that leaves by the top of the picture is still up: arms all the way up go out of view.
    update(t, hands, height = Infinity) {
      const signs = hands.map(h => (h.sign = signOf(h, h.face))), up = hands.filter(h => isUp(h, h.face));
      if (up.length) { const h = up[0]; gone = Math.min(...up.map(h => h.lm[9][1])) < 0.15 * height ? t : null; if (!h.old) trail.push({ t, ty: -h.lm[0][1] / h.face.eye * 9 }); while (trail[0]?.t < t - 8) trail.shift(); }   // one hand, on its new readings only, in cm: the outer eye corners are about 9 cm apart
      else if (!hands.length && gone != null && t - gone < 4 && cur === 'hands_up') signs.push('hands_up');
      const s = ['thumb_down', 'thumb_up', 'horns', 'hands_up'].find(k => signs.includes(k)) ?? null;
      if (s === cur && s) last = t; else if (s ? !cur || t - last > GAP || cur === 'hands_up' : t - last > GAP) { if (cur) rest[cur] = last; cur = s; since = last = t; fired = false; two = 0; if (s !== 'hands_up') trail.length = 0; }
      two += cur === 'hands_up' && up.length > 1;
      if (!cur || s !== cur || fired || t - since < HOLD[cur] || since - (rest[cur] ?? -1e9) < REST) return null;
      fired = true; return { sign: cur, both: two > 2 };
    },
    get sign() { return cur; }, get counted() { return fired; },                  // the sign being made; whether it was held long enough
    // Are the raised hands pumping with the beat? 0..1, null while there is too little to read.
    withBeat(bpm) { const r = axisRhythm(trail, bpm)?.bounce; return r && r.size >= 1 ? r.beat : r ? 0 : null; },
  };
}
