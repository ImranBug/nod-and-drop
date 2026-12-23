// Everybody in front of the camera, up to 4. People are told apart by where they are in the picture and nothing else: nobody is recognised,
// and nothing about who was here outlives the set. Pure (no DOM): faces-worker.js finds the faces, the page keeps the list.
export const MAX = 4;
export const EYE_IDS = [33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380, 468, 473, 70, 63, 105, 66, 107, 336, 296, 334, 293, 300], LIP_IDS = [61, 291, 0, 17, 13, 14, 37, 267, 84, 314, 78, 308];

// people: the list so far, the longest in view first; she or he is person 1, the one whose keys these are. faces: [{ s: extract()'s numbers,
// pts: { id: [x, y] }, at: { x, y, eye } }] of one picture at time t. Returns the new list; p.pts is null for somebody out of view.
export function follow(people, faces, t) {
  const left = new Set(faces), hit = new Map(), far = (p, f) => Math.hypot(p.at.x - f.at.x, p.at.y - f.at.y) / Math.max(p.at.eye, f.at.eye);
  const pair = (limit, ok) => { for (const { p, f } of people.filter(ok).flatMap(p => faces.map(f => ({ p, f, d: far(p, f) }))).filter(x => x.d < limit).sort((a, b) => a.d - b.d)) if (!hit.has(p) && left.has(f)) { hit.set(p, f); left.delete(f); } };
  pair(1.5, p => t - p.at.t < 1); pair(3, () => true);                             // in view a moment ago; then who came back to about the same place
  if (people.length && !hit.size && left.size) { const f = [...left].sort((a, b) => b.at.eye - a.at.eye)[0]; hit.set(people[0], f); left.delete(f); }   // everybody was gone: the first face back is person 1
  for (const p of people) { const f = hit.get(p); p.s = f?.s ?? null; p.pts = f?.pts ?? null; if (f) seen(p, f, t); }
  const stay = people.filter(p => hit.has(p) || t - p.at.t < (p.at.t - p.from < 2 ? 2 : 60)), list = stay.length ? stay : people.slice(0, 1);   // a flicker goes after 2 s, somebody who left after a minute
  for (const f of left) if (list.length < MAX) { const p = { id: 1 + Math.max(0, ...people.map(x => x.id), ...list.map(x => x.id)), n: 0, from: t, samples: [], base: null, s: f.s, pts: f.pts, lo: 1, hi: 0 }; seen(p, f, t); list.push(p); }
  return list;
}
function seen(p, f, t) { p.at = { ...f.at, t }; p.n++; p.lo = Math.min(p.lo, f.s.blink); p.hi = Math.max(p.hi, f.s.blink); }
// Who counts: person 1, and anybody else whose resting face is known and who has blinked: a poster or a face on a T-shirt never does.
export const counted = people => people.filter((p, i) => p.base && (i === 0 || p.hi - p.lo > 0.2));

// One reading for the room: the mean over everybody seen half the time or more. One of three dancing is a third of a dance floor.
export function together(faces) {
  const here = faces.filter(f => f?.seen >= 0.5 && Number.isFinite(f.smiling)); if (here.length < 2) return here[0] ?? faces[0] ?? null;
  const out = { people: here.length }, keys = new Set(here.flatMap(Object.keys));
  for (const k of keys) { const v = here.map(f => f[k]).filter(Number.isFinite); if (v.length) out[k] = Math.round(100 * v.reduce((a, b) => a + b, 0) / v.length) / 100; else out[k] = null; }
  out.head_axis = here.reduce((a, b) => ((b.head_with_beat ?? -1) > (a.head_with_beat ?? -1) ? b : a)).head_axis; return out;
}
// Whose hand: the nearest face that was there in the last 5 s (raised arms can hide a face for a moment).
export const ownerOf = (hand, people, t) => people.filter(p => t - p.at.t < 5).map(p => ({ p, d: Math.abs(hand.lm[0][0] - p.at.x) / p.at.eye })).sort((a, b) => a.d - b.d)[0]?.p ?? null;
