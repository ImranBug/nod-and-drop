// The listener's own DJs and their songs. A DJ is a few choices, kept in localStorage (mtlDJs); the songs are files, kept in IndexedDB with what the
// engine measured of them. Nothing leaves the browser. The first half is pure and tested in Node (test/mine.test.mjs); createMaker() is the editor.
import { study } from './dj-engine.js';

// ---------- what can be chosen: [value, words, what it means] ----------
export const STYLES = [['psy', 'Psytrance', 'Full-on psytrance'], ['techno', 'Techno', 'Techno'], ['house', 'House', 'Tech house'], ['melodic', 'Melodic', 'Melodic techno'], ['trance', 'Trance', 'Trance'], ['mix', 'Everything', null]];   // (what: the genre a song of theirs gets)
export const PLAY = {                                                     // the numbers lie inside what the DJs in PERSONA (dj-engine.js) use, so the engine's tests cover them
  mixes: ['Mixes', [['long', 'Long and smooth', { blend: 32, cut: 0.02, play: 0.85, ride: 3 }], ['even', 'In between', { blend: 24, cut: 0.1, play: 0.7 }], ['quick', 'Short and punchy', { blend: 16, cut: 0.25, play: 0.5 }]]],
  build: ['Energy', [['slow', 'Slow build', { arc: [[0, 1], [12, 2.4], [25, 4.2], [36, 3], [52, 4.6], [60, 2.4]] }], ['waves', 'Waves', { arc: [[0, 1.5], [10, 3], [22, 4.5], [30, 3.2], [45, 5], [54, 4], [60, 3]] }], ['fast', 'Early peak', { arc: [[0, 2], [6, 3.5], [18, 4.8], [25, 3.6], [38, 5], [46, 3.5]] }]]],
  range: ['Choice of records', [['steady', 'One sound', { stick: 0.95, risk: 0.15, key: 0.75 }], ['some', 'Some surprises', { stick: 0.7, risk: 0.3, key: 0.5 }], ['wild', 'Goes anywhere', { stick: 0.4, risk: 0.55, key: 0.3 }]]],
  tricks: ['Echoes and loops', [['few', 'Hardly any', { fx: [0.03, 0.3, 0, 0] }], ['some', 'Some', { fx: [0.1, 0.8, 0.3, 0.15] }], ['many', 'Lots', { fx: [0.25, 1.5, 0.5, 0.1] }]]],
};
export const LOOK = {
  figure: ['Figure', [['woman', 'Woman', {}], ['man', 'Man', {}]]],
  hair: ['Hair', [['bald', 'None', { hair: 0 }], ['buzz', 'Buzz cut', { hair: 5 }], ['short', 'Short', { hair: 1 }], ['curls', 'Curls', { hair: 6 }], ['bob', 'Bob', { hair: 2, len: 2 }], ['long', 'Long', { hair: 2, len: 12 }], ['fringe', 'Fringe', { hair: 3, len: 6 }], ['wavy', 'Wavy', { hair: 4, len: 10 }]]],
  hairC: ['Hair colour', ['#1a1210', '#4b2f1f', '#8a5a35', '#d9b36a', '#b4532a', '#c9ccd6', '#e0569a', '#17a58a', '#5b6fe0']],
  skin: ['Skin', ['#f0cdb8', '#e3b08e', '#c98f6b', '#a8714f', '#7a4a34', '#4d2d20']],
  top: ['Top', [['tee', 'T-shirt', { top: 0 }], ['print', 'Print', { top: 1 }], ['collar', 'High collar', { top: 2 }], ['vest', 'Sleeveless', { top: 3 }], ['shirt', 'Open shirt', { top: 4 }]]],
  shirt: ['Top colour', ['#15161c', '#e9e6df', '#c9283e', '#e8762c', '#e2b72f', '#2f8f6b', '#2f7fd0', '#7a3fb0', '#e0569a']],
  extra: ['Extras', [['none', 'None', {}], ['glasses', 'Glasses', { glasses: 1 }], ['frames', 'Big glasses', { glasses: 2 }], ['beard', 'Beard', { beard: 0.9 }], ['both', 'Beard and glasses', { beard: 0.9, glasses: 1 }], ['chain', 'Necklace', { chain: 1 }]]],
};
// The LED wall behind them, by the DJ in STAGE (dj-booth-gl.js) whose wall it is.
export const WALLS = [['otto', 'Sunburst'], ['sol', 'Dunes'], ['nova', 'Light bars'], ['ruby', 'Tunnel'], ['lulu', 'Pop'], ['elio', 'Northern lights'], ['kai', 'Kaleidoscope'], ['bodo', 'Mandala'], ['dizzy', 'Tiles']];

// ---------- a DJ ----------
const values = list => list.map(o => (Array.isArray(o) ? o[0] : o)), PARTS = { genre: values(STYLES), wall: values(WALLS), ...Object.fromEntries(Object.entries({ ...PLAY, ...LOOK }).map(([k, [, list]]) => [k, values(list)])) };
export const cleanName = s => String(s ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24);
// Anything can be in the storage, so only known values come out. null: not a DJ at all.
export function shapeDJ(d) {
  if (!d || typeof d !== 'object' || !/^my-[\w-]{1,40}$/.test(d.id)) return null;
  return { id: d.id, name: cleanName(d.name) || 'My DJ', only: d.only === true, ...Object.fromEntries(Object.entries(PARTS).map(([k, all]) => [k, all.includes(d[k]) ? d[k] : { genre: 'mix', mixes: 'even', build: 'waves', range: 'some', tricks: 'some' }[k] ?? all[0]])) };
}
export const readDJs = text => { let l; try { l = JSON.parse(text || '[]'); } catch { l = []; } return (Array.isArray(l) ? l : []).map(shapeDJ).filter(Boolean).slice(0, 30); };
export const newDJ = (id, rnd = Math.random) => shapeDJ({ id, ...Object.fromEntries(['wall', ...Object.keys(LOOK)].map(k => [k, PARTS[k][Math.floor(rnd() * PARTS[k].length)]])), extra: 'none' });
const chosen = (table, d) => Object.assign({}, ...Object.entries(table).map(([k, [, list]]) => list.find(o => o[0] === d[k])?.[2]));
export const personaOf = d => ({ bpm: [100, 180], favor: {}, ...chosen(PLAY, d) });                                                  // for PERSONA
const DANCE = { techno: 'tight', house: 'smooth', melodic: 'smooth', trance: 'trance', psy: 'psy' };
export const figureOf = (d, base) => ({ name: d.name, genre: d.genre, dance: DANCE[d.genre], mine: true, look: { ...base[d.figure].look, beard: 0, ...chosen(LOOK, d), hairC: d.hairC, skin: d.skin, shirt: d.shirt, trim: d.shirt } });   // for DJS

// ---------- their songs ----------
export const FEEL = [[2, 'Calm'], [3, 'Medium'], [5, 'Hard']];            // the energy tag 1..5; how loud a file is says too little about it (tried on the crate: r2 0.2), so the listener says it
export const titleOf = file => file.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' ').replace(/^\d{1,3}(?:[.)]\s*|\s*-\s+)(?=\S)/, '').trim().slice(0, 120) || 'Untitled';
const byTempo = bpm => (bpm < 129 ? 'Tech house' : bpm < 137 ? 'Techno' : bpm < 142 ? 'Trance' : 'Full-on psytrance');
// A stored song as a record of the crate, for the DJ it belongs to. Its lane is that DJ's style.
export const recordOf = (s, d) => ({ id: s.id, title: s.title, genre: STYLES.find(x => x[0] === d.genre)?.[2] ?? byTempo(s.bpm), lanes: d.genre === 'mix' ? undefined : { [d.genre]: 'core' }, energy: s.energy, bpm: s.bpm, an: s.an, trim: s.trim, measured: { bpm: s.bpm }, tweak: {}, own: true, dj: s.dj, blob: s.blob });
export const ENOUGH = 4;                                                  // fewer songs than this can't fill a set by themselves
// What a DJ with songs picks from: those not heard in this set, then everything; or only the songs, when there are enough of them.
export function songsFirst(pool, d, heard) {
  const own = pool.filter(t => t.dj); if (!d || !own.length) return pool; if (d.only && own.length >= ENOUGH) return own;
  const left = own.filter(t => !heard.has(t.id)); return left.length ? left : pool;
}

let opening = null;
const db = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('mtl', 2); r.onupgradeneeded = () => { for (const s of ['songs', 'sets']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };   // sets: the public site's (dj-here.js)
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; ok(r.result); }; r.onerror = () => no(r.error);
}).catch(e => { opening = null; throw e; }));
export const store = async (mode, f, name = 'songs') => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction(name, mode), r = f(t.objectStore(name)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); }); };
export const allSongs = () => store('readonly', s => s.getAll()), putSong = x => store('readwrite', s => s.put(x)), dropSongs = ids => store('readwrite', s => { for (const id of ids) s.delete(id); });

const LONGEST = 15 * 60, BIGGEST = 200e6, lengthOf = file => new Promise(ok => {      // seconds, from the file's head: a two-hour mix must not be decoded to find that out
  const a = new Audio(), url = URL.createObjectURL(file), end = v => { URL.revokeObjectURL(url); a.removeAttribute('src'); ok(v); }; a.preload = 'metadata'; a.onloadedmetadata = () => end(a.duration); a.onerror = () => end(NaN); setTimeout(() => end(NaN), 8000); a.src = url;
});
// One file -> one stored song. Throws in words for the listener.
export async function addSong(file, dj) {
  if (file.size > BIGGEST) throw new Error('too big (200 MB at most)');
  if (await lengthOf(file) > LONGEST) throw new Error('too long (15 minutes at most)');
  const buffer = await file.arrayBuffer().then(b => new OfflineAudioContext(2, 1, 44100).decodeAudioData(b)).catch(() => { throw new Error('not a sound file this browser can read'); });
  if (buffer.duration > LONGEST) throw new Error('too long (15 minutes at most)');
  const { an, trim } = await study([...Array(Math.min(2, buffer.numberOfChannels))].map((_, i) => buffer.getChannelData(i)), buffer.sampleRate);
  if (!(an.bars >= 48)) throw new Error('too short to mix (about 90 seconds at least)');
  const song = { id: `my-${crypto.randomUUID()}`, dj, title: titleOf(file.name), file: file.name, size: file.size, energy: 3, bpm: an.bpm, an, trim, blob: file, at: Date.now() };
  await putSong(song).catch(e => { throw new Error(e?.name === 'QuotaExceededError' ? 'no room left in this browser' : 'could not be kept in this browser'); });
  return song;
}

// ---------- the editor ----------
// songs(): all stored songs, a live array. preview(d): show this DJ in the booth; null: the chosen one again. saved(d), removed(d).
export function createMaker({ songs, preview, saved, removed, sure }) {
  const $ = id => document.getElementById(id), el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const box = $('maker'); let d = null, fresh = false, kept = false, run = 0;
  // One choice: words to press, or colours. A colour has a number for a name; there is nothing better to read out.
  function choice(key, legend, list) {
    const f = el('fieldset', null, 'chips'); f.append(el('legend', legend));
    list.forEach((o, i) => {
      const [v, words] = Array.isArray(o) ? o : [o], l = el('label'), r = el('input'), s = el('span', words); r.type = 'radio'; r.name = `my-${key}`; r.value = v; r.checked = d[key] === v;
      if (!words) { r.ariaLabel = `${legend} ${i + 1}`; l.className = 'swatch'; s.style.background = v; }
      r.onchange = () => { d[key] = v; preview(d); }; l.append(r, s); f.append(l);
    });
    return f;
  }
  function paintSongs() {
    const mine = songs().filter(s => s.dj === d.id);
    $('mySongs').replaceChildren(...mine.map(s => {
      const li = el('li'), name = el('span', s.title), feel = el('select'), del = el('button', 'Remove'); name.append(' ', el('small', `${Math.round(s.bpm)} BPM`));
      feel.ariaLabel = `How hard is ${s.title}?`; feel.append(...FEEL.map(([v, w]) => { const o = el('option', w); o.value = v; o.selected = v === s.energy; return o; })); feel.onchange = () => { s.energy = +feel.value; putSong(s).catch(() => says('That could not be kept in this browser.')); };
      del.ariaLabel = `Remove ${s.title}`; del.onclick = async () => { await dropSongs([s.id]); songs().splice(songs().indexOf(s), 1); paintSongs(); $('songFiles').focus(); }; li.append(name, feel, del); return li;
    }));
    $('onlyRow').hidden = !mine.length; $('myOnly').checked = d.only;
    $('onlySays').textContent = !mine.length ? '' : d.only && mine.length < ENOUGH ? `With fewer than ${ENOUGH} songs, records from the app fill in.` : d.only ? '' : 'Your songs come first, then records from the app.';
  }
  const says = text => { $('songSays').textContent = text; if (text) $('songSays').scrollIntoView({ block: 'nearest' }); };
  async function add(files) {
    const me = ++run, dj = d.id, no = []; let n = 0; $('makerSave').disabled = $('songFiles').disabled = true; navigator.storage?.persist?.().catch(() => {});
    for (const f of files) {
      says(`Listening to ${titleOf(f.name)} (${++n} of ${files.length})`);
      if (songs().some(s => s.dj === dj && s.file === f.name && s.size === f.size)) continue;
      try { const s = await addSong(f, dj); if (me !== run) { await dropSongs([s.id]); return; } songs().push(s); paintSongs(); } catch (e) { if (me !== run) return; no.push(`${titleOf(f.name)}: ${e.message}.`); }
    }
    says(no.length ? `Left out: ${no.join(' ')}` : 'All added.'); $('makerSave').disabled = $('songFiles').disabled = false;
  }
  $('songFiles').onchange = e => { const l = [...e.target.files]; e.target.value = ''; if (l.length) add(l); };
  $('myOnly').onchange = e => { d.only = e.target.checked; paintSongs(); };
  $('myName').oninput = e => { d.name = cleanName(e.target.value) || 'My DJ'; preview(d); };
  $('makerSave').onclick = () => { kept = true; box.close(); saved(shapeDJ(d)); };
  $('makerNo').onclick = () => box.close();
  const clear = async () => { const ids = songs().filter(s => s.dj === d.id).map(s => s.id); if (!ids.length) return; await dropSongs(ids); for (const id of ids) songs().splice(songs().findIndex(s => s.id === id), 1); };
  $('makerDelete').onclick = async () => { if (!await sure(d)) return; await clear().catch(() => {}); kept = true; box.close(); removed(d); };
  box.onclose = async () => { run++; $('makerSave').disabled = $('songFiles').disabled = false; if (kept) return; if (fresh) await clear().catch(() => {}); preview(null); };
  return {
    open(old) {
      fresh = !old; kept = false; scrollTo(0, 0); d = old ? { ...old } : newDJ(`my-${crypto.randomUUID().slice(0, 8)}`);
      $('makerHead').textContent = old ? `Edit ${old.name}` : 'Create your DJ'; $('myName').value = old ? old.name : ''; $('makerDelete').hidden = !old; says('');
      $('myPlay').replaceChildren(choice('genre', 'Style', STYLES), ...Object.entries(PLAY).map(([k, [legend, list]]) => choice(k, legend, list)));
      $('myLook').replaceChildren(...Object.entries(LOOK).map(([k, [legend, list]]) => choice(k, legend, list)), choice('wall', 'Behind them', WALLS));
      paintSongs(); preview(d); box.querySelector('details').open = true; box.showModal(); $('myName').focus();
    },
  };
}
