// The setup for new listeners: sounds to judge instead of genre names, on the start screen under Play (body.new shows it by itself), and
// the one cookie that keeps the answers. What is asked, when and why: research/setup-decision.md. A thumb on a sample is a thumb on that record (rate()
// in dj-taste.js), so the learned taste stays in localStorage as before. The parsing and the rules are pure and tested in Node.
import { roleOf } from './dj-taste.js';

// Storage can be full or blocked: a choice is then not kept, and nothing else changes.
export const keep = (key, value) => { try { localStorage[key] = value; } catch { /* not kept */ } };

// ---------- the cookie: mtl_setup, compact JSON with a version. Anything can be in it, so only known values come out. ----------
const COOKIE = 'mtl_setup', V = 1, MAX = 1000, LANES = ['house', 'melodic', 'techno', 'psy', 'trance'];
const keys = a => (Array.isArray(a) ? [...new Set(a.filter(k => typeof k === 'string' && /^[a-z]{1,12}$/.test(k)))].slice(0, 20) : []);
// up, down: the samples with a thumb. null: never set up, another version, or garbage.
export function parseSetup(cookies) {
  const raw = `; ${cookies}`.split(`; ${COOKIE}=`)[1]?.split(';')[0]; if (!raw || raw.length > MAX) return null;
  let a; try { a = JSON.parse(decodeURIComponent(raw)); } catch { return null; }
  if (a?.v !== V) return null;
  const up = keys(a.up); return { style: [...LANES, 'mix'].includes(a.style) ? a.style : null, up, down: keys(a.down).filter(k => !up.includes(k)), work: a.work === 1 };
}
export const setupCookie = a => `${COOKIE}=${encodeURIComponent(JSON.stringify({ v: V, style: a.style ?? undefined, up: a.up, down: a.down, work: +!!a.work }))}; Max-Age=31536000; Path=/; SameSite=Strict`;
export const readSetup = () => parseSetup(document.cookie);
export const saveSetup = patch => { document.cookie = setupCookie({ ...readSetup(), ...patch }); };
export const clearSetup = () => { document.cookie = `${COOKIE}=; Max-Age=0; Path=/; SameSite=Strict`; };

// ---------- what the answers mean ----------
// The style a set starts in, from the liked samples: the one that holds 2 in 3 of them. Else a mix, if one of them is slow enough to open
// it, because a mix starts at the slow end of the crate (warmStart() in dj-taste.js) and climbs 3% a mix: somebody who likes only fast
// music would wait half an hour for it. Those get the style with the most of them; a tie goes to the one earlier in LANES.
export function suggest(liked) {
  if (!liked.length) return null;
  const n = (s, ...roles) => liked.filter(t => roles.includes(roleOf(t, s))).length, fits = s => n(s, 'core', 'edge') + n(s, 'core') / 100, best = LANES.reduce((a, b) => (fits(b) > fits(a) ? b : a));   // of two that fit as many, the one more at home there
  return 3 * n(best, 'core', 'edge') >= 2 * liked.length || liked.every(t => t.bpm > 126) ? best : 'mix';
}
// The thumbs back into a taste that lost them: the cookie holds for every port of localhost, localStorage for one.
export const seed = (taste, a, samples) => { for (const t of samples) { const v = a.up.includes(t.key) ? 1 : a.down.includes(t.key) ? -1 : 0; if (v && !taste.song(t.id)) taste.rate(t, v); } };

// Somebody new (no answers, no taste) sees the samples at once. This file blocks the first paint (dj.html), so nothing jumps.
if (globalThis.document && !readSetup() && !localStorage.mtlTaste) document.body.classList.add('new');

// ---------- the page. changed(): the taste moved. choose(style): the thumbs point to this style; the page says whether it took it. ----------
export async function initSetup({ taste, changed, choose }) {
  const $ = id => document.getElementById(id), el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };
  const audio = new Audio(), tiles = $('samples'), picked = () => document.querySelector('input[name=style]:checked').value;
  let playing = null, own = false, samples = [];                                 // own: the listener picked the style, so the thumbs no longer do
  const a = readSetup();

  // One sample at a time, only on a press. src goes too, or the media keys would bring it back over the set.
  function hush() { if (!playing) return; const p = playing; playing = null; audio.pause(); audio.removeAttribute('src'); audio.load(); p.paint(); }
  audio.onended = hush; audio.ontimeupdate = () => playing?.li.style.setProperty('--at', audio.currentTime / (audio.duration || 1));
  function tile(t) {
    const li = el('li'), play = el('button'), icon = el('span'), glyph = el('i'), credit = t.artist ? `${t.artist} · ${t.title}` : `${t.title} · AI-made`, small = el('small', credit); small.title = credit;
    const me = { li, paint() { const p = playing === me; glyph.className = `ico ${p ? 'stop-i' : 'play-i'}`; li.classList.toggle('on', p); li.style.setProperty('--at', 0); play.ariaLabel = p ? `Stop ${t.name}` : `Play ${t.name}: ${t.words}. ${credit}`; } };
    icon.append(glyph); play.className = 'play'; play.append(icon, el('b', t.name), el('span', t.words), small);
    play.onclick = () => {
      const was = playing; hush(); if (was === me) return; playing = me; me.paint(); audio.src = `/samples/${t.key}.m4a`;
      audio.play().catch(() => { if (playing === me) { hush(); $('setupSays').textContent = `${t.name} did not play.`; } });
    };
    const thumb = (v, name) => { const b = el('button'), i = el('i'); i.className = `ico ${v > 0 ? 'up-i' : 'down-i'}`; b.append(i); b.ariaLabel = `${name}: ${t.name}`; b.paint = () => b.setAttribute('aria-pressed', taste.song(t.id) === v); b.onclick = () => { taste.rate(t, v); up.paint(); down.paint(); answered(); }; b.paint(); return b; };
    const up = thumb(1, 'Liked'), down = thumb(-1, 'Not for me'); li.append(play, up, down); me.paint(); return li;
  }
  const thumbed = v => samples.filter(t => taste.song(t.id) === v), names = l => new Intl.ListFormat('en').format(l.map(t => t.name));
  function answered() {
    const liked = thumbed(1), style = suggest(liked), took = !own && style && choose(style);
    $('setupSays').textContent = !liked.length ? '' : `Noted: ${names(liked)}.${took ? ` The set starts with ${took}.` : ''}`;
    save(); changed();
  }
  const save = () => saveSetup({ style: picked(), up: thumbed(1).map(t => t.key), down: thumbed(-1).map(t => t.key), work: $('working').checked });
  $('stylePick').addEventListener('change', e => { if (e.isTrusted) own = true; });

  const list = async () => { const r = await fetch('/samples/samples.json', { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error('no samples'); return r.json(); };
  async function open() {
    try { samples = samples.length ? samples : await list(); tiles.replaceChildren(...samples.map(tile)); }
    catch { document.body.classList.remove('new'); $('homeMsg').textContent = 'The sound samples could not be loaded.'; }
  }
  $('setupBtn').onclick = async () => { document.body.classList.add('new'); await open(); $('setupHead').focus(); $('setup').scrollIntoView({ block: 'start' }); };
  $('start').addEventListener('click', () => { hush(); if (!readSetup()) saveSetup({}); document.body.classList.remove('new'); });   // seen and skipped counts as answered: it never opens by itself again
  if (a && !localStorage.mtlTaste && a.up.length + a.down.length) await list().then(l => { seed(taste, a, l); changed(); }, () => {});
  if (document.body.classList.contains('new')) await open();
}

// for the counting in dj-here.js: the marks of listening time between two moments, and how long a visit was
export const passed = (before, after) => [1, 5, 15, 30, 60, 120, 240].filter(m => before < m && after >= m), span = s => (s < 10 ? 'under 10 s' : s < 60 ? '10 to 60 s' : s < 300 ? '1 to 5 min' : s < 900 ? '5 to 15 min' : s < 3600 ? '15 to 60 min' : 'over 1 h');
