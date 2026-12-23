// What is in crate/, for the server (server.mjs) and the public site (site.mjs).
import fs from 'node:fs'; import path from 'node:path';
const ROOT = import.meta.dirname;
// The DJ's records: everything in crate/. Lyria-made ones carry a .json with title, style and asked tempo. Records of your own
// (mp3, wav, m4a, flac, ogg) need nothing: the title comes from the file name ("Artist - Title.mp3"), the style from words in it,
// and tempo, beat grid and key are measured in the browser.
export const CRATE_DIR = path.join(ROOT, 'crate'), AUDIO = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
const GUESS = [[/hi-?tech/i, 'Hi-tech psytrance'], [/dark|forest/i, 'Dark psytrance'], [/goa/i, 'Goa trance'], [/prog.*psy/i, 'Progressive psytrance'], [/psy/i, 'Full-on psytrance'],
  [/acid/i, 'Acid techno'], [/hard/i, 'Hard techno'], [/industrial/i, 'Industrial techno'], [/minimal/i, 'Minimal'], [/dub/i, 'Dub techno'], [/melodic/i, 'Melodic techno'],
  [/trance/i, 'Trance'], [/deep house/i, 'Deep house'], [/tech house/i, 'Tech house'], [/house/i, 'Progressive house'], [/techno/i, 'Techno']];
export function crateList() {
  fs.mkdirSync(CRATE_DIR, { recursive: true });
  return fs.readdirSync(CRATE_DIR).filter(f => AUDIO.test(f)).sort().flatMap(f => {
    const st = fs.statSync(path.join(CRATE_DIR, f), { throwIfNoEntry: false }), id = f.replace(AUDIO, ''); if (!st?.isFile()) return [];
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(CRATE_DIR, `${id}.json`), 'utf8')) ?? {}; } catch (e) { if (e.code !== 'ENOENT') console.error(`crate/${id}.json can't be read, so this record plays without its details: ${e.message}`); }
    // genre null: no style in the name, so the record plays in "A mix" only (dj-taste.js lane()). sub, lanes, energy, vocal, beatless: crate sidecars.
    return { id, title: meta.title || id.replace(/[_]+/g, ' '), genre: meta.genre || GUESS.find(([re]) => re.test(id))?.[1] || null, bpm: meta.bpm || null, tweak: meta.tweak || {}, measured: meta.measured || null,
      sub: meta.sub, lanes: meta.lanes, energy: meta.energy, vocal: meta.vocal, beatless: meta.beatless, own: !meta.title, url: `/crate/${encodeURIComponent(f)}`, size: st.size, mtimeMs: st.mtimeMs };
  });
}
