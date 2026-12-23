// The table of prepared mixes, public/dj-mixes.json, which prep.mjs works out before any set (`npm run prep`): what each record is like, and the
// best places to mix each pair. openBook(json) reads it; without a table, or for a record it doesn't know, every answer is "don't know".
//   track(id)      { bars, first, phrase, stay, e, top, knobs } or null. stay: no exit nobody asked for before this bar. e: energy 1..10 among the
//                  records it can meet. top: how loud and busy its hats and noise are, 0..1. knobs: what could be measured of its style point.
//   options(a, b)  [[out, in, L, score], ...]: leave a on its bar `out`, bring b in on its bar `in`, over L bars; score 0..100
//   drops(a, b)    [[out, in, k, score], ...]: the same for a drop mix: b's drop, k bars after it comes in, lands on a's
//   misfit(a, b)   0..1, 0 in tune: how far apart the notes of the two are at one tempo; null: unknown, or too few notes in one of them
//   fit(a, b, L)   0..1: the best of them with out >= stay for a blend of L bars, or of half that for 3 points less; null: unknown pair
const own = (o, k) => o && Object.hasOwn(o, k) ? o[k] : null;
export const openBook = json => {
  const { tracks = {}, mixes = {}, drops = {}, tune = [] } = json?.v === 1 ? json : {}, fits = new Map(), row = new Map(Object.keys(tracks).map((id, i) => [id, i]));
  const book = {
    track: id => own(tracks, id), options: (a, b) => own(own(mixes, a), b) || [], drops: (a, b) => own(own(drops, a), b) || [],
    misfit(a, b) { const [i, j] = [row.get(a), row.get(b)], v = tune[Math.max(i, j)]?.[Math.min(i, j)]; return v >= '0' ? v / 9 : null; },
    fit(a, b, L) {
      const o = own(own(mixes, a), b); if (!o) return null;
      let m = fits.get(o); if (!m) fits.set(o, m = {}); if (m[L] != null) return m[L];
      const stay = book.track(a)?.stay ?? 0, len = Math.max(8, L); return m[L] = Math.max(0, ...o.filter(x => x[0] >= stay && x[2] <= len && x[2] >= len / 2).map(x => x[3] - 3 * Math.log2(len / x[2]))) / 100;
    },
  };
  return book;
};
// Of a pair's options that pass ok(), the best for leaving near bar `near` with a mix of about L bars: its score, less a point per 8 bars between its out bar
// and `near` and 6 for half or double the length. None under 55, which the engine's own rules do as well. The engine mixes by this and the planner reckons with it.
export const pick = (options, near, L, ok) => {
  const pts = o => o[3] - Math.abs(o[0] - near) / 8 - 6 * Math.abs(Math.log2(o[2] / L));
  return options.filter(o => o[3] >= 55 && ok(o)).reduce((p, o) => (p && pts(p) >= pts(o) ? p : o), null);
};

// What prep measured of every record, public/dj-records.json: { code, records: { id: { size, mtime, bpm, trim, an } } }, so that the page need not (1 s per record).
// an is analyse()'s, its arrays (0..1) packed as text: 16 bits per bar, 8 for the 800 points of the picture.
const ARRAYS = { energy: 65535, low: 65535, bass: 65535, lk: 65535, peaks: 255 };
export const pack = an => Object.fromEntries(Object.entries(ARRAYS).map(([k, top]) => [k, btoa(Array.from(an[k], v => { const n = Math.round(v * top); return top > 255 ? String.fromCharCode(n >> 8, n & 255) : String.fromCharCode(n); }).join(''))]));
const unpack = (text, top) => { const s = atob(text), w = top > 255 ? 2 : 1; return Float32Array.from({ length: s.length / w }, (_, i) => (w > 1 ? s.charCodeAt(2 * i) * 256 + s.charCodeAt(2 * i + 1) : s.charCodeAt(i)) / top); };
// Gives each record its an and trim, if its file (the same size and, to the second, date: rsync drops the rest) and its asked tempo (which analyse() starts from) are the ones measured. The rest the engine measures as it loads them.
export function dress(tracks, json) {
  for (const t of tracks) {
    const r = own(json?.records, t.id); if (!r || r.size !== t.size || !(Math.abs(r.mtime - t.mtimeMs) < 1001) || r.bpm !== t.bpm) continue;
    try { t.an = { ...r.an, ...Object.fromEntries(Object.entries(ARRAYS).map(([k, top]) => [k, unpack(r.an[k], top)])) }; t.trim = r.trim; } catch { delete t.an; }   // a damaged entry is no entry
  }
}
