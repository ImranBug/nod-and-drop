// The Nod & Drop page: the start screen, the set and what follows it. Real records on two decks (dj-engine.js), the next record from the listener's
// taste (dj-taste.js), steered by keys and, if wanted, the camera (dj-camera.js). Astra, when switched on, only advises in the background.
import { counted, together } from '/people.js';
import { djWindow, barFace, FACE, settle } from '/eyes.js';
import { createBrain, decide, LABELS, RECENT } from '/dj-brain.js';
import { createDecks, GENRES, FAMILY, KEYS, B, blend, PERSONA } from '/dj-engine.js';
import { createTaste, lane, roleOf, levelOf, nextRecord, warmStart, playedLog, riseFrom, wish, landed, asksFor, acceptDrift, acceptMixNow, toReport, heardIn } from '/dj-taste.js';
import * as mixes from '/dj-mixes.js';
import { initSetup, readSetup, clearSetup, keep } from '/dj-setup.js';
import { createCamera } from '/dj-camera.js';
import { drawVisuals, pace } from '/dj-visuals.js';
import { drawBooth } from '/dj-booth.js';
import { DJS, STAGE } from '/dj-booth-gl.js';
import { readDJs, personaOf, figureOf, recordOf, songsFirst, allSongs, createMaker } from '/dj-mine.js';
import { PUBLIC, here, count, tally, heard } from '/dj-here.js';

const $ = id => document.getElementById(id), sleep = ms => new Promise(r => setTimeout(r, ms));
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const byOf = t => nameOf(t)[0] ?? (t.own ? null : 'AI-made');             // who made a record, as far as we know
const pct = x => `${Math.round(x * 100)}%`, r2 = v => Math.round(v * 100) / 100, avg = a => a.reduce((s, v) => s + v, 0) / a.length;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`, stored = key => { try { return JSON.parse(localStorage[key] || 'null'); } catch { return null; } };
const chosen = name => document.querySelector(`input[name=${name}]:checked`)?.value;
const ASTRA = false;                                                     // the paid AI adviser is off, by the owner's wish; the server also refuses it unless started with ASTRA=1
const SEG = 8, MIN20 = 20 * 60000;                                       // bars per segment: one face summary, one line for Astra
const STYLE = { psy: 'psytrance', techno: 'techno', house: 'house', melodic: 'melodic', trance: 'trance', mix: 'everything' };

let ctx, eng, crate = [];
let four = false, layers = null;                                         // this set has decks 3 and 4 (the switch on the start screen); what plays on them (dj-layers.js), once it is here
// The set that is on: null on the start and end screens, else a new object per set. Its state goes loading -> playing -> closing (the last
// record); pausedAt says that it is held. Every async step keeps the set it belongs to, and stops when that is no longer S.
let S = null;
const newSet = () => ({
  state: 'loading', session: null, AI: ASTRA, played: [], before: { ...playedAt }, startedAt: Date.now(), pausedMs: 0, t0: 0,
  mind: { cur: null, liked: [], disliked: [], pref: { ...PERSONA[djChar]?.favor }, goal: null, want: {} }, goalUntil: 0, push: null, final: false, asked: false, away: false,
  picks: 0, lead: null, prev: null, mixEnd: 0, extended: null, changed: false, keyBar: -1e9, keyLog: [], lastUpRight: -1e9, lastSkip: -1e9, lastDown: -1e9, lastPress: null, driftAt: -1e9, workOffBar: -1e9,
  seg: 0, segStart: performance.now() / 1000, segKeys: [], segP: {}, unsent: [], presses: [], askWant: false, asking: false, lastAsk: -1e9, askBar: -1, lastLine: -1e9, lastDrop: -1e9,
  cam: false, faces: [], vecs: [], blog: [], brainNow: null, actBar: -1e9, barSec: 'groove', dropUntil: -1, beatRun: 0, swayed: 0, absorbed: null, handsUp: {},
});
const live = () => !!S && S.state !== 'loading';

const taste = createTaste(stored('mtlTaste'), localStorage);              // in this browser only
let told = [], allSets = false, touched = 0;                              // the DJ's last lines; the short sets are shown too; the last touch of the start screen
let playedAt = playedLog(stored('mtlPlayed')), style = 'mix', djChar = 'general', avatar = 'woman';   // djChar: whose way of mixing (PERSONA); avatar: who stands in the booth (DJS)
let working = false, autoWork = false, awayAt = 0, lastTick = 0, lines = {};
let book = mixes.openBook(null), records = null;                          // the prepared mixes and record facts (npm run prep); without the files everything still works
const file = url => fetch(url, { signal: AbortSignal.timeout(10000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
const booked = Promise.all([file('/dj-mixes.json'), file('/dj-records.json')]).then(([m, r]) => { if (m) book = mixes.openBook(m); records = r; });
file('/dj-lines.json').then(j => { lines = j ?? {}; });                   // the DJ's voice: written once, at dev time

// e.status: the server answered with an error. Without one it could not be reached, or took too long.
async function api(url, method = 'GET', body, ms = 10000) {
  if (PUBLIC) return here(url, method, body);
  const r = await fetch(url, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) }).catch(() => { throw new Error('The music server is not answering. Start it with npm start, then try again.'); });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j;
}
const clock = () => { const s = Math.max(0, Math.round(ctx.currentTime - S.t0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const round = P => Object.fromEntries(KEYS.map(k => [k, +P[k].toFixed(2)]));
const nameOf = t => { const i = t.title.indexOf(' - '); return i < 0 ? [null, t.title] : [t.title.slice(0, i), t.title.slice(i + 3)]; }, called = t => nameOf(t)[1];
let toastT = 0; function tell(text) { const t = $('toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 4500); }
function note(says, button, act) { $('note').hidden = !says; $('noteBar').hidden = true; $('noteGot').textContent = ''; if (!says) return; $('noteSays').replaceChildren(...[says].flat()); $('noteBtn').textContent = button; $('noteBtn').onclick = act; }
// The bar under the note: how much of a record is here. Without a size it only moves: busy, nobody knows how long.
function bar(got, size, secs) {
  const b = $('noteBar'), mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0), left = Math.round(secs * (size - got) / got), done = got >= size; b.hidden = false;
  if (!size || done) b.removeAttribute('value'); else b.value = got / size;
  $('noteGot').textContent = !size ? '' : done ? 'Downloaded. Putting it on the deck' : `${mb(got)} of ${mb(size)} MB${secs > 2 && got && left > 2 ? `, about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left` : ''}`;
}
const view = v => { document.body.dataset.view = v; scrollTo(0, 0); };

// ---------- the crate ----------
let own = readDJs(JSON.stringify(stored('mtlDJs')));                      // the listener's own DJs, and the songs of all of them
const songs = [], ownDJ = () => own.find(d => d.id === djChar), songsRead = allSongs().then(l => { songs.push(...l); }, e => console.warn('Your songs could not be read:', e?.message));
const withPoint = (t, { genre, bpm } = t) => ({ ...t, point: { ...(GENRES[genre] || GENRES.Techno), ...t.tweak, bpm: B(bpm || 128) } });
async function loadCrate() {
  const list = await api('/api/crate');                                   // a file with no style in its name (genre null) plays in "Everything" only: an empty lanes map says so, and its sound is placed as techno
  const all = list.map(t => withPoint({ ...t, genre: t.genre ?? 'Techno', lanes: t.genre ? t.lanes : {}, bpm: t.measured?.bpm || t.bpm || 128 }, t));
  if (records) mixes.dress?.(all, records);
  await songsRead; const d = ownDJ(); if (d) all.push(...songs.filter(s => s.dj === d.id).map(s => withPoint(recordOf(s, d))));   // the songs of the listener's own DJ, for that DJ only
  crate = all;
}
// Fetches and decodes one record. e.away: the server could not be reached, so the record is not to blame. e.slow: no answer in time.
async function load(t) {
  if (t.blob) return ctx.decodeAudioData(await t.blob.arrayBuffer());    // the listener's own song, from this browser
  const no = e => { throw Object.assign(new Error(PUBLIC ? 'The music could not be fetched. Check your internet.' : 'The music server is not answering.'), e?.name === 'TimeoutError' ? { slow: true } : { away: true }); };
  // Too slow means 15 s without a single byte, not 15 s in all: a record is 5 to 65 MB, which takes a slow line minutes. (On the public site t.size is the original's, not the MP3's.)
  const set = S, stop = new AbortController(), late = () => stop.abort(new DOMException('', 'TimeoutError')), parts = [], from = performance.now(); let got = 0, timer = setTimeout(late, 15000);
  try {
    const r = await fetch(t.url, { signal: stop.signal }).catch(no); if (!r.ok) throw new Error(`${t.title} could not be read (${r.status}).`);
    const size = +r.headers.get('content-length') || (!PUBLIC && t.size), body = r.body.getReader();
    for (;;) {
      if (set?.state === 'loading') bar(got, size, (performance.now() - from) / 1000); t.here = size ? Math.min(1, got / size) : 0;
      const { done, value } = await body.read().catch(no); if (done) break;
      if (S !== set) { stop.abort(); throw new Error('The set is over.'); }   // cancelled: the rest is not needed
      parts.push(value); got += value.length; clearTimeout(timer); timer = setTimeout(late, 15000);
    }
    if (set?.state === 'loading') bar(1, 1);
  } finally { clearTimeout(timer); t.here = null; }
  return ctx.decodeAudioData(await new Blob(parts).arrayBuffer());
}
// Not to be played: a record that just failed, and one under 48 bars (about 90 s), which is over before the next one is ready. prep.mjs names those.
const bad = (t, e) => { t.badUntil = Date.now() + (e.slow ? 120000 : 600000); }, fine = l => l.filter(t => !(t.badUntil > Date.now()) && !(t.an?.bars < 48));

// ---------- the next record ----------
const pointNow = () => { const m = eng.mixing; return m ? blend(m.from.point, m.to.point, m.k) : eng.lead.point; };
const pushNow = () => (S.push ? S.push.v * Math.max(0, 1 - (Date.now() - S.push.at) / MIN20) : 0);
function cue(t, far, second) {
  const set = S; set.changed = true;
  eng.cue(t).catch(e => {
    if (S !== set) return; if (e.away) return outage(set);
    bad(t, e); console.warn(e.message); setTimeout(() => S === set && !eng.next && pickNext(far, second), e.slow ? 0 : 3000);
  });
}
// The server is gone: the set goes on with the records that are loaded, and the listener hears about it once.
async function outage(set) {
  if (set.away) return; set.away = true; tell(`${PUBLIC ? 'No connection' : 'The music server is away'}. Playing on with what is loaded.`); pickNext();
  while (S === set && !(await api('/api/status').then(() => true, e => !!e.status))) await sleep(4000);
  if (S !== set) return; set.away = false; tell(PUBLIC ? 'The connection is back.' : 'The music server is back.'); pickNext();
}
function pickNext(far = false, second = false) {
  const lead = eng?.lead, set = S; if (!live() || !lead || eng.mixing || set.final) return;
  for (const t of crate) if (t.an && t.bpm !== t.an.bpm) { t.bpm = t.an.bpm; t.point.bpm = B(t.an.bpm); }   // measured tempo replaces the asked one
  const now = Date.now(), w = eng.where(), inLane = l => l.some(t => t !== lead && (style === 'mix' || ['core', 'edge'].includes(roleOf(t, style)))); set.mind.cur = pointNow();
  const choose = crate => nextRecord({ crate, style, lead, next: eng.next, bpm: eng.beat().bpm, played: playedAt, now, minute: (now - set.startedAt - set.pausedMs) / 60000, persona: djChar, working, picks: set.picks,
    left: w?.mixIn ?? 0, bar: w?.bar ?? 0, came: w?.came ?? 0, near: w?.near, log: set.played, before: set.before, book, want: set.mind.want, taste, mind: set.mind, far, second, push: pushNow(), closing: set.state === 'closing' });
  const pool = set.away ? crate.filter(t => t.buffer) : songsFirst(fine(crate), ownDJ(), new Set(set.played.map(p => p.t.id))), t = (inLane(pool) && choose(pool)) || (set.away ? pool.find(t => t !== lead) : choose(crate));
  if (t && t !== eng.next) cue(t, far, second);
}

// ---------- steering ----------
function remember(list, p, w, tag) {
  const { mind } = S; if (tag) for (const l of ['liked', 'disliked']) mind[l] = mind[l].filter(x => x.tag !== tag);
  mind[list].push({ p: { ...p }, w, tag }); if (mind[list].length > 40) mind[list].shift();
}
// UP: more like this. NEXT: good, but move on. DOWN: not this, get out of it. SKIP: out now. HARDER, CALMER: about the moment, not the record.
const STEERS = { UP: 'More like this', NEXT: 'Next', DOWN: 'Not this', SKIP: 'Skip now', HARDER: 'Harder', CALMER: 'Calmer' };
function press(key, sign = '') {
  if (!live()) return; tally(STEERS[key]); if (pausedAt) return tell('Paused. Press Carry on first.');
  const set = S, P = pointNow(), lead = eng.lead, w = eng.where(), now = Date.now(), bar = eng.beat().bar, m = eng.mixing, say = text => tell(sign + text);
  if (key === 'DOWN' && performance.now() - set.lastDown < 120000) key = 'SKIP';                 // two "not this" in two minutes: get out now
  const energy = key === 'HARDER' ? 1 : key === 'CALMER' ? -1 : 0, no = key === 'DOWN' || key === 'SKIP';
  // A key in the second half of a blend is about the record coming in, and its wish then outlives the mix landing. In the first half it is about
  // the one going out: the running blend is the answer, and asking for a mix would end the new record instead.
  const inc = m && m.k > 0.5, going = m && !inc, about = inc ? m.to : lead, since = inc ? 0 : bar - set.mixEnd;
  set.presses.push({ key, at: clock(), seg: set.seg, record: about.title, style: about.genre, knobs: round(P) }); set.segKeys.push(`${key} at ${clock()}`); set.askWant = true; set.lastPress = { key, at: performance.now() };
  const got = taste.onKey(key, { t: about, bar_in: inc ? 0 : w?.bar ?? 0, bars: w?.bars, since_mix: since, from: inc ? lead : since < 32 ? set.prev : null, role: roleOf(about, style), now, rose: riseFrom(inc ? lead : set.prev, about, book) });
  set.keyLog.push({ key, at: now, genre: about.genre }); if (set.keyLog.length > 40) set.keyLog.shift();
  if (working || autoWork) { set.workOffBar = bar + 32; autoWork = false; }                      // any key: working mode off for 32 bars
  if (no) { if (set.absorbed) set.absorbed.down = true; } else if (!energy) { set.lastUpRight = now; if (now - set.driftAt < 120000) taste.cues.gated = true; }   // (gated: Astra's drift, confirmed by a key)
  set.keyBar = bar; eng.keyed(); teach(key);
  if (set.state === 'closing') return closingKey(no, say);

  if (energy) set.push = { v: energy, at: now }; set.mind.want = wish(set.mind.want, key, got, m);
  if (!energy) remember(no ? 'disliked' : 'liked', P, { UP: 1, NEXT: 0.8, DOWN: 1, SKIP: 1.5 }[key]);
  if (key === 'UP' && w && !m && set.extended !== lead) { const near = w.mixIn < 16; eng.request(near ? 'extend' : 'stay'); if (near) set.extended = lead; }   // the mix is near: hold the record 32 bars longer; bars to spare: play on past its next break
  const second = key === 'SKIP' && now - set.lastSkip < 120000; if (key === 'SKIP') set.lastSkip = now; if (key === 'DOWN') set.lastDown = performance.now();
  pickNext(key === 'SKIP', second);
  const ask = asksFor(key, going); if (ask) eng.request(ask);
  set.asked = key !== 'UP'; answer(key, going, say); paintNext(); voice(key);
}
function answer(key, going, say) {
  const nx = eng.next, t = nx && !eng.mixing ? called(nx) : null, secs = untilMix(), soon = nx?.buffer && secs >= 5 ? `in about ${Math.round(secs / 5) * 5} seconds` : 'coming up';
  if (key === 'UP') return say('Staying in this sound.');
  if (key === 'HARDER') return say(going ? 'Harder after this one.' : t && levelOf(nx, book) <= levelOf(eng.lead, book) ? 'This is as hard as it gets. Staying up here.' : `Going harder with the next record, ${soon}.`);
  if (key === 'CALMER') return say(going ? 'Calmer after this one.' : `Calming down with the next record, ${soon}.`);
  if (going && key !== 'SKIP') return say('This one is already on its way out.');
  if (key === 'NEXT') return say(t ? `Next record: ${t}, ${soon}.` : 'Next record coming up.');
  if (key === 'DOWN') return say('Getting out of this one.');
  say(t ? `Skipping to ${t}.` : 'Skipping.');
}
function closingKey(no, say) {                                           // the last record was asked for
  if (!no) return say('This is the last record.');
  if (S.final && !eng.mixing) return finish('finish', 4);
  eng.request('cut'); say('Straight to the last record.');
}
// The DJ's voice: one line for the moment, at most one every 2 minutes, none while working. It stands in the side panel. A line comes back only
// after 5 others, and the kick is worth a word once in 10 minutes: no line is better than the same one again.
const lineFam = g => (/psy|goa/i.test(g) ? 'psy' : /trance/i.test(g) ? 'trance' : /house/i.test(g) ? 'house' : /melodic/i.test(g) ? 'melodic' : 'techno');
function voice(ev) {
  const now = Date.now(); if (S.AI || working || now - S.lastLine < 120000 || (ev === 'drop' && now - S.lastDrop < 600000)) return;
  const L = lines[ev], opts = L && [...(L.any || []), ...(L[lineFam(eng.lead?.genre || '')] || [])].filter(x => !told.includes(x)); if (!opts?.length) return;
  const says = opts[Math.floor(Math.random() * opts.length)]; S.lastLine = now; if (ev === 'drop') S.lastDrop = now; told = [...told, says].slice(-5); $('said').textContent = says;
}
function onSign({ sign, both }) {
  if (sign === 'thumb_down') return press('DOWN', 'Thumb down. ');
  if (sign === 'hands_up') return vibing(both ? `${camera.people.length > 1 ? 'Hands' : 'Both hands'} up` : 'Hand up');
  press('UP', sign === 'horns' ? 'Rock horns. ' : 'Thumb up. '); if (sign === 'horns') vibing();
}
// Hands in the air say "I'm into this" and ask for nothing: good evidence and a best moment, at most 3 times a record, and the DJ smiles back.
function vibing(words) {
  const m = eng.mixing, inc = m && m.k > 0.5, t = inc ? m.to : eng.lead, h = S.handsUp; if (h.id !== t.id) Object.assign(h, { id: t.id, n: 0 }); if (h.n++ >= 3) return;
  taste.evidence(t, 'hands'); taste.peak({ id: t.id, bar: inc ? 0 : eng.where()?.bar, cue: 'hands' }); S.lastPress = { key: 'UP', at: performance.now() }; if (words) { tell(words); voice('beat'); }
}

// ---------- what the engine reports ----------
// An error in here must never reach the engine: it would stop scheduling the music.
const safe = (set, f) => (...a) => { if (S !== set) return; try { f(...a); } catch (e) { console.error(e); } };
// Silence is approval only from somebody who is there and uses the keys. With the page in the background, or a set with no key at all, it
// said "likes it" about every record alike, so the profile just grew towards whatever the DJ had picked.
const attentive = () => !awayAt && !autoWork && Object.values(taste.health().keys).some(Boolean);
// Decks 3 and 4, when they are wanted: fetched while the first record loads, and in the set from the bar they are here. Without them it goes on with two.
async function addLayers(set) {
  const [m, json] = await Promise.all([import('/dj-layers.js'), file('/dj-layers.json')]).catch(e => { console.warn(e.message); return []; }); if (S !== set) return;
  if (json) layers = m.createLayers(ctx, eng, json, { load: clip }); else { four = false; tell('Decks 3 and 4 could not be loaded. Playing with two.'); }
}
const clip = async c => { const r = await fetch(`/${c.file}`, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`not there (${r.status})`); return ctx.decodeAudioData(await r.arrayBuffer()); };
const paintLayers = () => { const says = layers?.says(audioNow()), p = $('layersSays'); p.hidden = !says; if (says && p.textContent !== says) p.textContent = says; };
function onBar(bar) {
  const w = eng.where();
  if (bar % SEG === 0) closeSegment(bar);
  if (bar % 32 === 0 && bar - S.keyBar >= 32 && attentive()) taste.evidence(eng.lead, 'quiet');   // 32 bars with no key: mild approval
  if (bar === S.askBar) S.askWant = true;                                                          // Astra: ask once a new record has settled
  if (S.mind.goal && bar > S.goalUntil) S.mind.goal = null;
  if ($('auto').checked && S.state === 'playing' && bar % 32 === 0 && w && w.mixIn > 20 && !eng.wanted) pickNext();   // the DJ rethinks the next record now and then: each change of mind is a record to load again
  const sec = w?.section ?? S.barSec; if (S.barSec !== 'groove' && sec === 'groove') { S.dropUntil = bar + 4; voice('drop'); } S.barSec = sec;   // the first 4 bars back in the groove are the drop
  if (camera.live && camera.people[0]?.base && brain) brainBar(bar);
}
function started(t) {                                                    // this set's records, and when each record last played
  S.lead = t; S.played.push({ t, at: Date.now() }); playedAt[t.id] = Date.now(); keep('mtlPlayed', JSON.stringify(playedLog(playedAt)));
}
function onTrack(t) {                                                    // a mix finished: choose what follows the new record
  const set = S, out = set.prev = set.lead; if (t) { started(t); set.picks++; }
  taste.mixed(out, attentive()); set.swayed = 0; set.mind.want = landed(set.mind.want);
  set.changed = true; set.asked = false; set.mixEnd = eng.beat().bar; set.askBar = set.mixEnd + 16; set.extended = null; set.final = eng.final;
  nowPlaying(); voice(out && t && djChar === 'dizzy' && FAMILY[out.genre] !== FAMILY[t.genre] ? 'pivot' : 'mix'); pickNext();
}

// ---------- the listener's face: evidence for the taste, once per segment ----------
const seeing = f => !f ? '' : f.seen < 0.5 ? 'I can\'t see you well' : [f.people && `${f.people} people together`, f.head_with_beat > 0.3 && f.head_motion >= 1 && 'moving with the beat', f.eyes_closed > 0.3 && 'eyes closed', f.laughing > 0.15 && 'laughing',
  !(f.laughing > 0.15) && (f.smiling > 0.2 ? 'smiling' : f.smiling + f.small_smile > 0.1 && 'a small smile'), f.looking_away > 0.4 && 'looking away', f.frowning > 0.3 && 'frowning'].filter(Boolean).join(' · ') || 'still';
const feel = f => !f || f.seen < 0.5 ? 0 : Math.max(-1, Math.min(1, (f.head_motion >= 1 ? 1.2 * f.head_with_beat : 0) + (f.looking_away < 0.2 ? 0.3 * f.eyes_closed : 0) - 0.8 * f.looking_away - 0.3 * f.frowning));
function closeSegment(bar) {
  const set = S, now = performance.now() / 1000, P = pointNow(), bpm = Math.round(eng.beat().bpm * 10) / 10, m = eng.mixing, w = eng.where(), lead = eng.lead, { people } = camera;
  // Everybody counts the same in the reading (together()). The brain stays with person 1: it is learned from their keys.
  const all = camera.live ? counted(people) : []; for (const p of people) p.face = null;
  for (const p of all) { p.face = djWindow(p.samples.filter(s => s.t >= set.segStart), p.base, bpm, now - set.segStart); settle(p.base, p.samples); }
  const face = all.length ? together(all.map(p => p.face)) : null; set.segStart = now; set.segP[set.seg] = P;
  const x = { seg: set.seg, at: clock(), bpm, record: `${lead.title} (${lead.genre}, ${lead.an.bpm.toFixed(1)} BPM, key ${lead.an.key?.camelot ?? '?'})`, where: w && `bar ${Math.floor(w.bar)} of ${w.bars}`,
    section: w?.section, mixing: m ? `${m.type} from ${m.from.title} into ${m.to.title} (${m.to.genre}), ${pct(m.k)}` : undefined, knobs: round(P), face, keys: set.segKeys }; delete x.knobs.bpm;
  const mine = set.blog.filter(b => b.bar >= bar - SEG), c = brain?.info().conf, guess = set.brainNow;   // the brain's reading of this segment, if it saw any of it
  if (brain && guess && mine.length) x.brain = { like: r2(guess.like), move_on: r2(guess.move), confidence: r2(c.like), move_confidence: r2(c.move), examples: brain.info().examples, drivers: guess.drivers.map(d => `${d.name} ${d.like >= 0 ? '+' : ''}${d.like.toFixed(2)}`) };
  set.segKeys = []; set.seg++; set.unsent.push(x);
  // Head locked to the beat for 2 segments running (+0.3, a peak), or absorbed closed eyes with no "not this" in the next 2 segments (+0.2).
  // Smiles, laughs, gaze and blinks count for nothing.
  const seen = face?.seen >= 0.5;
  set.beatRun = seen && face.head_with_beat >= 0.3 && face.head_motion >= 1 ? set.beatRun + 1 : 0;
  if (seen && face.head_with_beat >= 0.25 && face.head_motion >= 0.6) set.swayed++;               // three smaller sways in one record say the same as one long one: some people barely move
  if ((set.beatRun && set.beatRun % 2 === 0) || set.swayed === 3) { set.swayed = 4; taste.evidence(lead, 'beat'); taste.peak({ id: lead.id, bar: w?.bar, cue: 'beat' }); voice('beat'); }
  if (set.absorbed && set.seg - set.absorbed.seg >= 2) { if (!set.absorbed.down) { taste.evidence(set.absorbed.t, 'absorbed'); voice('absorbed'); } set.absorbed = null; }
  if (!set.absorbed && seen && face.eyes_closed >= 0.3 && face.looking_away < 0.2) set.absorbed = { seg: set.seg, t: lead };
  const sure = c?.like >= 0.5 && mine.length, v = sure ? 2 * (avg(mine.map(b => b.like)) - 0.5) : feel(face);
  if (sure) taste.evidence(lead, 'brain', { v });                         // ±0.3, only while the face check passes
  if (taste.faceOK && Math.abs(v) > 0.25) remember(v > 0 ? 'liked' : 'disliked', P, 0.3 * Math.abs(v), `face${x.seg}`);
  report(set, set.AI && !working && !set.asking && set.askWant && ctx.currentTime - set.lastAsk >= 150);   // Astra: at most one ask per 150 s, on a key or 16 bars after a mix lands
  if ($('taste').open) renderTaste($('tasteBox'));
}
// The set's own folder on this Mac: made after the music has started, so that it never holds the music up.
const sessionOf = set => (set.session ??= api('/api/dj', 'POST', { persona: djChar === 'general' ? null : DJS[djChar].name }).catch(e => { set.session = null; throw e; }));
async function report(set, ask) {
  const body = { segments: set.unsent.splice(0), presses: set.presses.splice(0), ask }; if (ask) { set.asking = true; set.lastAsk = ctx.currentTime; set.askWant = false; }
  try { const { id } = await sessionOf(set), r = await api(`/api/dj/${id}/report`, 'POST', { ...body, segments: toReport(body.segments, set.AI) }, ask ? 120000 : 10000); if (r.read && S === set) use(r.read); }
  catch (e) { if (!e.status) { set.unsent.unshift(...body.segments); set.presses.unshift(...body.presses); } else if (S === set) $('said').textContent = e.message; }   // resend only what never arrived
  finally { if (ask) set.asking = false; }
}
// The end of a set. If the server is away, it is sent once it is back, as long as the page is open.
async function sendRest(set) { for (;;) { await report(set, false); if (!set.unsent.length && !set.presses.length) return; await sleep(5000); } }
// Astra's answer: readings of moments become soft likes and dislikes, knob wishes tilt the steering, a move is a DJ function.
function use(read) {
  const set = S, { mind } = set;
  for (const r of read.readings) {
    const P = set.segP[r.seg], good = ['enjoying', 'absorbed'].includes(r.reading), no = ['amused_at_it', 'bored', 'distracted', 'annoyed'].includes(r.reading);
    if (P && (good || no)) remember(good ? 'liked' : 'disliked', P, 0.6 * r.sure, `astra${r.seg}`);
  }
  mind.pref = { ...PERSONA[djChar]?.favor, ...Object.fromEntries(read.knobs.map(k => [k.knob, (k.want === 'more' ? 1 : -1) * Math.min(1, k.strength)])) };
  // The crowd rule: a direction change needs the listener. drift_to: 2+ agreeing keys in 10 min and a target in the lane; mix_now: a confident
  // brain reading under 0.3 or a "not this" on this record. Never while working, nor in the closing record.
  const m = read.move, auto = $('auto').checked && !working && set.state === 'playing', bar = eng.beat().bar, guess = set.brainNow;
  if (auto && m.fn === 'drift_to' && GENRES[m.genre] && acceptDrift(m.genre, set.keyLog, lane(crate, style, { lead: eng.lead, played: playedAt, edge: true, gated: true, whole: true }))) { mind.goal = GENRES[m.genre]; set.goalUntil = bar + 96; set.driftAt = Date.now(); }
  if (auto && !eng.mixing && m.fn === 'extend') eng.request('extend');      // her advice is about the record that was playing, not one just coming in
  if (auto && !eng.mixing && m.fn === 'mix_now' && acceptMixNow(guess && { like: guess.like, conf: brain?.info().conf.like }, taste.disliked(eng.lead.id))) eng.request('blend');
  if (auto) pickNext();
  $('said').textContent = read.say;
  $('hyps').replaceChildren(...[...read.hypotheses].sort((a, b) => b.confidence - a.confidence).slice(0, 4).map(h => el('li', `${h.direction === 'dislikes' ? 'Not: ' : ''}${h.label} ${pct(h.confidence)}`, h.direction)));
}

// ---------- the DJ brain: a small network that learns this listener from their keys against per-bar face numbers (dj-brain.js). Camera only. ----------
const FAMS = ['house', 'minimal', 'dub', 'techno', 'melodic', 'acid', 'trance', 'psy', 'darkpsy'];
const FEATURES = [...FACE, 'energy', 'sec_groove', 'sec_build', 'sec_break', 'sec_drop', ...FAMS.map(f => `fam_${f}`), 'bpm', 'since_mix', 'mixing'];
let brain = null, saveT = 0;
// What it learned in earlier sets. When that can't be read there is no brain this time: an empty one would be saved over it.
async function wakeBrain() { if (!brain) brain = await api('/api/brain').then(r => createBrain(r.brain ?? null, FEATURES), () => null); }
const saveBrain = () => { clearTimeout(saveT); if (brain) api('/api/brain', 'PUT', brain.toJSON()).catch(() => {}); };
function brainBar(bar) {                                                 // once a bar: read the face over the last 4 bars, guess, and maybe act
  const set = S, now = performance.now() / 1000, bpm = eng.beat().bpm, me = camera.people[0], f = barFace(me.samples, me.base, bpm, now - 4 * 240 / bpm, now, set.faces.at(-4) ?? null);
  set.faces.push(f); if (set.faces.length > 8) set.faces.shift(); if (!f) return;
  const w = eng.where(), m = eng.mixing, fam = FAMILY[(m && m.k > 0.5 ? m.to : eng.lead).genre], sec = set.barSec === 'groove' && bar < set.dropUntil ? 'drop' : set.barSec;
  const x = [...FACE.map(k => f[k] ?? NaN), w?.energy ?? NaN, ...['groove', 'build', 'break', 'drop'].map(s => +(sec === s)), ...FAMS.map(f => +(fam === f)), B(bpm), Math.min(1, (bar - set.mixEnd) / 64), m ? 1 : 0];
  brain.observe(x); const p = brain.predict(x);
  set.vecs.push({ x, k: Date.now(), bar }); if (set.vecs.length > 8) set.vecs.shift(); set.blog.push({ bar, ...p }); if (set.blog.length > 16) set.blog.shift();
  set.brainNow = { ...p, drivers: brain.explain(x, 3).filter(d => Math.abs(d.like) + Math.abs(d.move) > 0.01) }; act(bar);
}
// A key labels the last few bars of face numbers, newest first and strongest (only bars from the last 8). Before that: was the brain's confident
// reading right? Its evidence counts only while it beats the base rate.
function teach(key) {
  if (!brain || !LABELS[key]) return; const set = S, [like, move, k] = LABELS[key], recent = set.vecs.filter(v => v.bar >= set.keyBar - 8).slice(-4).reverse();
  if (set.brainNow && brain.info().conf.like >= 0.5) taste.faceCheck(set.brainNow.like > 0.5, key === 'UP' || key === 'NEXT');
  if (!recent.length) return; brain.learn(recent.map((v, i) => ({ x: v.x, like, move, w: RECENT[i] * k, k: v.k }))); clearTimeout(saveT); saveT = setTimeout(saveBrain, 5000);
}
// The brain's own moves: only when it is confident, has read the same thing for 4 bars in a row, and nobody pressed a key for 32 bars.
const BRAIN_SAYS = { short: 'You don\'t seem into this one. Moving on.', blend: 'Looks like time for something new.', extend: 'You seem into this one. Letting it run.' };
function act(bar) {
  const set = S, w = eng.where(), conf = brain.info().conf; if (set.state !== 'playing') return;
  const did = decide({ bar, last: set.blog.slice(-4), conf, auto: $('auto').checked, mixing: !!eng.mixing, wanted: eng.wanted, keyBar: set.keyBar, actBar: set.actBar, mixEnd: set.mixEnd,
    groove: w?.section === 'groove', nearEnd: !!w && w.mixIn < 16, loopSafe: true, extended: set.extended === eng.lead }), b8 = set.blog.slice(-8);
  if (!did || (working && !(did === 'short' && conf.like >= 0.7 && b8.length === 8 && b8[0].bar === bar - 7 && b8.every(b => b.like < 0.15)))) return;   // working: only a strong, sustained "not this"
  if (did === 'short') remember('disliked', pointNow(), 0.6, `brain${bar}`);
  if (did === 'extend') set.extended = eng.lead; else { pickNext(); set.asked = true; }
  eng.request(did); set.actBar = bar; set.presses.push({ key: 'BRAIN', at: clock(), seg: set.seg, did }); tell(BRAIN_SAYS[did]); voice('brain');
}

// ---------- the camera: only when asked for, during a set ----------
const camera = createCamera({ lost: cameraLost, on: () => live() && !pausedAt, beat: () => eng.beat(), sign: onSign, pumped: () => vibing('Hands on the beat'), seeing });
let agreed = false;                                                      // asked once per visit, before the camera is first used
async function consent() { return agreed ||= await ask('consent') === 'yes'; }
async function cameraOn() {
  const set = S; if (!live() || !(await consent()) || S !== set) return;
  set.cam = true; paintCam('Starting the camera.'); await wakeBrain(); if (S !== set || !set.cam) return;
  await camera.open().then(() => { if (S === set && set.cam) paintCam(''); }, e => {
    if (S !== set) return; set.cam = false; const text = e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it next to the page address, then try again.' : 'No camera found. Your keys still work.'; paintCam(text); tell(text);
  });
}
// Unplugged, or taken by the system or another app.
function cameraLost() { if (!S?.cam) return; cameraOff(); const text = 'The camera went away. Your keys still work.'; paintCam(text); tell(text); }
function cameraOff() { if (S) S.cam = false; camera.close(); saveBrain(); paintCam(''); }
function paintCam(says) { $('camBtn').textContent = S?.cam ? 'Turn the camera off' : 'Turn the camera on'; $('camState').textContent = says; }

// ---------- the screen: the DJ booth or the animation, both driven by the music. Between sets the DJ waits in the booth. ----------
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, freq = new Uint8Array(1024), bands = { low: 0, mid: 0, high: 0 };
let screen = localStorage.djView === 'anim' ? 'anim' : 'booth', lastFrame = 0, drawn = 0, prevSection = 'groove', audioT = 0, pausedAt = 0, heldTs = -1, still = '';
// The audio clock, smooth. currentTime moves in big steps with a 'playback' latency (the animation stuttered with it); the output
// timestamp says which moment is being heard now, and performance.now() fills in between, never going backwards. A timestamp more than
// 0.5 s ahead of currentTime is a bad one (seen: performanceTime 0): believed once, it froze the booth until real time had caught up.
// Behind is normal, by the output's latency: 0.3 s here, more over Bluetooth.
function audioNow() { const ts = ctx.getOutputTimestamp?.(); if (pausedAt || (ts && ts.contextTime === heldTs)) return audioT; const c = ctx.currentTime, t = ts?.performanceTime ? ts.contextTime + (performance.now() - ts.performanceTime) / 1000 : c; return audioT = Math.max(audioT, t > c + 0.5 || t < c - 2 ? c : t); }
function canvas(name) {
  const c = $(name), dpr = devicePixelRatio || 1, W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr); $('viz').hidden = name !== 'viz'; $('boothViz').hidden = name !== 'boothViz';
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } return c;
}
function frame(now) {
  requestAnimationFrame(frame); const on = live() && !!eng.lead?.an;
  pace.ms = Math.max(pace.load, !document.hasFocus() ? 66 : !on || working ? 32 : 12);          // at most 15, 30 or (on a 120 Hz screen) 60 pictures a second
  if (now - lastFrame < pace.ms || pace.busy?.()) return; if (!on) return waiting(now);
  const c = canvas(screen === 'booth' ? 'boothViz' : 'viz'), dpr = devicePixelRatio || 1, set = S; drawn++;
  if (pausedAt) { const k = `${screen} ${avatar} ${c.width} ${c.height}`; lastFrame = now; if (still === k && !pace.wait) return; still = k; } else still = '';   // paused: one still picture
  const at = audioNow(), dt = Math.min(0.1, (now - lastFrame) / 1000 || 0), lead = eng.lead, beat = eng.beat(at), w = eng.where(at), m = eng.mixing, P = pointNow(), nx = eng.next, decks = eng.decks(at), inc = m?.to.an && decks.find(d => d.title === m.to.title); lastFrame = now;
  eng.analyser.getByteFrequencyData(freq); const hz = ctx.sampleRate / eng.analyser.fftSize;
  for (const [k, a, b] of [['low', 30, 150], ['mid', 300, 2000], ['high', 5000, 12000]]) { let s = 0, n = 0; for (let i = Math.ceil(a / hz); i <= b / hz; i++) { s += freq[i]; n++; } const v = s / n / 255; bands[k] += (v - bands[k]) * (v > bands[k] ? 0.5 : 0.08); }
  const section = w?.section || 'groove', drop = prevSection !== 'groove' && section === 'groove'; prevSection = section;
  const st = { W: c.width, H: c.height, dpr, dt, calm, beat: calm ? { ...beat, pos: 0, phase: 0, barPhase: 0 } : beat, bands, dj: avatar, spectrum: freq, section, drop,
    build: section === 'build' ? Math.min(1, (w.bar % 4) / 4) : 0, knobs: P, hue: (230 + 110 * P.mood - 110 * P.acid + 360) % 360,
    family: FAMILY[(m ? m.from : lead).genre], familyTo: m ? FAMILY[m.to.genre] : null,
    mixing: m && { k: m.k, type: m.type, from: m.from.point, to: m.to.point, toName: m.to.title, an: m.to.an, bar: inc ? (inc.pos - m.to.an.first) * m.to.an.bpm / 240 : 0 },
    track: { title: lead.title, genre: lead.genre, key: '', bpm: lead.an.bpm, bar: w?.bar || 0, bars: lead.an.bars, energy: lead.an.energy, an: lead.an },
    next: nx && !m ? { genre: nx.genre, inBars: Math.round(w?.mixIn ?? 0) } : null,          // (no title: the line at the top left says it)
    changed: set.changed, press: set.lastPress && { key: set.lastPress.key, age: (now - set.lastPress.at) / 1000 }, decks, xfade: eng.xfade, moves: layers ? [...eng.moves(at), ...layers.moves(at)] : eng.moves(at), layers: four ? layers?.decks(at) ?? [null, null] : undefined };
  set.changed = false; (screen === 'booth' ? drawBooth : drawVisuals)(c, st);   // each view owns its canvas and context (2D or WebGL)
}
// No music: the DJ in the booth, moving slowly. While a set loads this is the chosen view, so its shaders are built before the first beat.
function waiting(now, force) {
  const anim = S && screen === 'anim', hide = !S && scrollY > innerHeight, c = canvas(anim ? 'viz' : 'boothViz'), units = S ? four : $('four').checked, k = `${anim} ${avatar} ${style} ${units} ${c.width} ${c.height}`;
  if (!force && !pace.wait && still === k && (calm || hide || !document.hasFocus() || (!S && now - touched > 60000))) return; still = k;   // nobody there for a minute: a still picture, until the next touch
  const pos = calm ? 0 : now / 1000, dt = Math.min(0.1, (now - lastFrame) / 1000 || 0), beat = { pos, phase: pos % 1, bpm: 60, bar: Math.floor(pos / 4), barPhase: pos / 4 % 1 }, P = GENRES.Techno; lastFrame = now;
  (anim ? drawVisuals : drawBooth)(c, { W: c.width, H: c.height, dpr: devicePixelRatio || 1, dt, calm, beat, bands: { low: 0, mid: 0, high: 0 }, dj: avatar, spectrum: new Uint8Array(1024), section: 'groove', drop: false, build: 0, knobs: P, hue: 230,
    family: style === 'mix' ? 'house' : style, familyTo: null, mixing: null, track: { title: '', genre: '', key: '', bpm: 60, bar: 0, bars: 0 }, next: null, changed: false, press: null, decks: [], xfade: 0.5, moves: [], layers: units ? [null, null] : undefined });
}

// ---------- the words over the picture ----------
const untilMix = () => { const w = eng.where(); return w ? w.mixIn * 240 / eng.beat().bpm : 0; };
// The next record: from 45 s before a mix, or as soon as the listener asks for one, until the mix is done.
function paintNext() {
  const m = eng.mixing, nx = m ? m.to : eng.next, secs = Math.round(untilMix()), box = $('next'), last = S.state === 'closing' && (!m || eng.final), end = S.final && !m; box.hidden = !(m || end || S.asked || (nx && secs <= 45)); if (box.hidden) return;
  if (end) { $('nextSays').textContent = 'Last record,'; $('nextWhat').textContent = ''; $('nextWhen').textContent = secs < 60 ? 'ends in under a minute' : `ends in about ${Math.round(secs / 60)} min`; return; }
  $('nextSays').textContent = last ? 'Last record:' : 'Next:'; $('nextWhat').textContent = nx ? nameOf(nx).filter(Boolean).join(' - ') : 'choosing';
  $('nextWhen').textContent = m ? 'mixing in now' : !nx?.buffer ? (nx?.here < 1 && nx.here != null ? `downloading, ${Math.floor(nx.here * 100)}%` : 'getting it ready') : secs < 2 ? 'now' : secs < 90 ? `in ${secs} s` : `in ${Math.round(secs / 60)} min`;
}
function nowPlaying() {
  const t = live() ? eng?.lead : null; $('who').textContent = DJS[avatar].name; document.title = t ? `${called(t)} · Nod & Drop` : 'Nod & Drop'; if (!t) return $('track').replaceChildren();
  const artist = byOf(t), title = called(t); $('track').replaceChildren(...(artist ? [el('span', artist), ' '] : []), el('b', title), ' ', el('span', t.genre, 'genre'));
  if (navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title, artist: artist ?? 'Nod & Drop', album: t.genre });
}
setInterval(() => {                                                      // once a second
  if (!live() || !eng.lead?.an) return; const now = Date.now(); if (pausedAt) { lastTick = now; awayAt = 0; return; }   // paused time is not listening time
  paintNext(); paintLayers(); if (camera.live) camera.rhythms(eng.beat().bpm);
  if ($('desk').open) {                                                  // how far apart the two decks' kicks land while both play. Nothing reacts to it.
    const q = eng.meter?.last, apart = q && eng.beat().bar - q.bar <= 2 ? q.spreadMs : null; $('meter').textContent = apart == null ? '' : `Beats apart in this mix: ${apart.toFixed(1)} ms`;
  }
  // Working mode: the checkbox, or the page hidden or unfocused for 2+ min. Any key turns it off for 32 bars.
  awayAt = document.hidden || !document.hasFocus() ? awayAt || now : 0; if (awayAt && now - awayAt >= 120000) autoWork = true;
  setWorking(($('working').checked || autoWork) && eng.beat().bar >= S.workOffBar);
  eng.montageOK = !working && (style === 'mix' || now - S.lastUpRight < 240000);   // Dizzy's montage: in a lane only for 4 min after ↑ or →
  taste.tick((now - lastTick) / 60000); heard((now - lastTick) / 60000); lastTick = now;
}, 1000);
function setWorking(on) {
  if (on === working) return; working = eng.calm = on; $('workChip').hidden = !on;
  if (on && $('camOff').checked && camera.live) { camera.close(); paintCam('Off while you work.'); }
  const set = S; if (!on && S.cam && !camera.live) camera.open().then(() => S === set && set.cam && paintCam(''), () => { if (S === set) cameraLost(); });
}
// What it learned: on the start screen and in the side panel.
function renderTaste(box) {
  const c = taste.card(), title = id => { const t = crate.find(t => t.id === id); return t ? called(t) : id; }, inSet = box.id === 'tasteBox', CUE = { UP: '↑', NEXT: '→', beat: 'you moved with the beat', smile: 'you smiled', hands: 'hands in the air' };
  box.replaceChildren(...(inSet ? [] : [el('h2', 'What it learned about you')]));
  if (!c.styles.length) box.append(el('p', 'Nothing yet. It learns from what you press.', 'soft'));
  for (const v of c.styles) { const no = v.mean < 0.5, d = el('div', null, `read${no ? ' dislikes' : ''}`), t = el('div', null, 'track'), i = el('i'); i.style.width = pct(no ? 1 - v.mean : v.mean); t.append(i); d.append(el('span', v.label), t, el('output', `${no ? 'not for you' : 'you like it'}, ${v.sure}`)); box.append(d); }
  if (c.tempo) box.append(el('p', `Best tempo: ${c.tempo}`)); if (c.peaks.length) box.append(el('p', `Best moments: ${c.peaks.slice(0, 3).map(p => `${title(p.id)} (${CUE[p.cue]})`).join(', ')}`));
  const pause = el('label', null, 'row'), cb = el('input'), forget = el('button', 'Forget me', 'danger'); cb.type = 'checkbox'; cb.role = 'switch'; cb.checked = c.paused; cb.onchange = () => { taste.paused = cb.checked; }; pause.append(cb, ' Pause learning'); forget.onclick = forgetMe;
  const row = el('div', null, 'actions'); row.append(pause, forget); box.append(row, el('p', 'Kept in this browser, on this device.', 'soft'));
}

// ---------- the life of a set ----------
// Pause stops the audio clock itself, so both decks, a mix in progress and the tempo carry on exactly where they were. No bars pass meanwhile,
// so nothing is read, learned, sent or paid for.
async function pause() {
  if (!live()) return; if (!pausedAt && ctx.state !== 'running') return ctx.resume();            // the sound was stopped from outside: this brings it back
  if (!pausedAt) { pausedAt = performance.now(); paintPause(); eng.fade(0); await sleep(200); if (pausedAt) await ctx.suspend(); return; }
  const ms = performance.now() - pausedAt; S.pausedMs += ms; S.segStart += ms / 1000; S.lastDown += ms; if (S.lastPress) S.lastPress.at += ms; if (S.push) S.push.at += ms; camera.shift(ms);   // the pause never happened
  heldTs = ctx.getOutputTimestamp?.().contextTime ?? -1; pausedAt = 0; $('toast').classList.remove('show'); paintPause(); await ctx.resume(); if (live() && !pausedAt) eng.fade(1);
}
function paintPause() {
  $('pauseBtn').lastElementChild.textContent = pausedAt ? 'Carry on' : 'Pause'; $('pauseBtn').firstElementChild.className = `ico ${pausedAt ? 'play-i' : 'pause-i'}`; note(pausedAt ? 'Paused' : null, 'Carry on', pause); wake();
  if (navigator.mediaSession) navigator.mediaSession.playbackState = pausedAt ? 'paused' : S ? 'playing' : 'none';
}
async function start() {
  $('homeMsg').textContent = '';
  if (!ctx) { ctx = new AudioContext({ latencyHint: 'playback' }); ctx.onstatechange = () => { if (live() && !pausedAt && ctx.state === 'suspended') ctx.resume(); }; }   // stopped from outside: start again
  ctx.resume(); if (S) return;                                           // (resume: must happen inside the click)
  readChoices(); const set = S = newSet(), gone = () => S !== set; let e = null;
  pausedAt = 0; audioT = 0; heldTs = -1; still = ''; working = autoWork = false; awayAt = 0; eng = null; camera.fresh(); four = $('four').checked; layers = null; $('workChip').hidden = $('next').hidden = $('layersSays').hidden = true; $('said').textContent = ''; $('hyps').replaceChildren();
  for (const i of document.querySelectorAll('#filter, .eq')) i.value = 0; $('lookBtn').hidden = djChar !== 'general'; $('lastBtn').disabled = false;
  document.activeElement?.blur(); view('set'); closePanel(); nowPlaying(); paintCam(''); note('Getting the first record', 'Cancel', cancel); bar(); document.querySelector('.keys').inert = true; wake();
  try {
    await Promise.race([booked, sleep(2000)]); await Promise.all([loadCrate(), sleep(30)]); if (gone()) return;   // (sleep: the words above are painted before the shaders are built)
    if (!crate.length) throw new Error('There are no records yet. Put music files in the crate folder.');
    waiting(performance.now(), true);
    e = await createDecks(ctx, { persona: djChar, book, load, onBar(bar, T) { safe(set, onBar)(bar); safe(set, () => layers?.bar(4 * bar, T))(); }, onTrack: safe(set, onTrack), onEnd: safe(set, () => finish('finish', 0)) }); if (gone()) return e.stop();
    eng = e; e.calm = working = $('working').checked; $('workChip').hidden = !working; e.montageOK = !working && style === 'mix'; if (four) addLayers(set);
    for (let tries = 1; ; tries++) {
      const ok = fine(crate), first = warmStart(songsFirst(ok.length ? ok : crate, ownDJ(), new Set()), style, taste, playedAt, Math.random, book, Date.now(), localStorage.mtlOpen, djChar);
      note(['Getting the first record', el('small', first.title)], 'Cancel', cancel); bar();
      try { await e.start(first); if (gone()) return; begin(set, first); return; }
      catch (x) { if (gone()) return; console.warn(x.message); if (x.away) throw x; bad(first, x); if (tries === 3) throw new Error('Three records could not be read. Press Play to try others.'); }
    }
  } catch (x) {
    if (gone()) return; console.error(x); cancel(x.message);
  }
}
function begin(set, first) {
  tally(`Style: ${style}`); set.state = 'playing'; set.startedAt = lastTick = Date.now(); set.t0 = ctx.currentTime; set.segStart = performance.now() / 1000; taste.newSet(); started(first); keep('mtlOpen', first.id);
  note(null); document.querySelector('.keys').inert = false; mediaKeys(); nowPlaying(); pickNext(); voice('start'); sessionOf(set).catch(() => {});
  $('drift').replaceChildren(el('option', 'Choose a record'), ...crate.map(t => { const o = el('option', `${t.title} · ${t.genre} · ${Math.round(t.bpm)} BPM`); o.value = t.id; return o; }));
  if ($('camWant').checked && !(working && $('camOff').checked)) cameraOn();
  wake(null, 10000);                                                     // the buttons could not be used until now: time to see them
}
function cancel(why) { if (typeof why === 'string') count('Could not play'); S = null; eng?.stop(); note(null); homeAgain(typeof why === 'string' ? why : ''); $('start').focus(); }     // a set that has not begun
// One more record, a calm one, and then the end screen. During a mix the record coming in is the last one.
function lastRecord() {
  if (S?.state !== 'playing') return; if (pausedAt) pause();
  S.state = 'closing'; S.mind.want = {}; $('lastBtn').disabled = true; const mixing = !!eng.mixing;
  if (!mixing) { pickNext(); S.asked = true; } eng.last(); closePanel(); paintNext(); tell('One last record, then we are done.'); voice('last');
}
// The set is over. how: 'finish', or 'tab' when the page closes; both go into the taste profile, written in this same tick.
function finish(how, fade, after = showEnd) {
  const set = S; if (!set) return; if (set.state === 'loading') return cancel();
  const held = pausedAt, w = eng.where(), bar = eng.beat().bar, m = eng.mixing; if (m?.k > 0.5) started(m.to); eng.stop(held ? 0 : fade); layers?.stop(); S = null; pausedAt = 0;
  taste.close({ id: eng.lead.id, t: eng.lead, bars_in: w?.bar ?? 0, bars_since_mix: bar - set.mixEnd, how });
  set.minutes = (Date.now() - set.startedAt - set.pausedMs - (held && performance.now() - held)) / 60000; paintPause(); camera.close(); saveBrain(); silence?.pause(); nowPlaying(); sendRest(set);
  if (how !== 'tab') after(set);
}

// ---------- the media keys: ⏭ ⏮ reach the page from any other window (a game, work), where the arrow keys can't ----------
// Chrome gives them to a page that plays a media element, and the decks are Web Audio, so a silent one loops along.
let silence = null;
function mediaKeys() {
  const ms = navigator.mediaSession; if (!ms) return;
  if (!silence) {
    const n = 8000 * 10, v = new DataView(new ArrayBuffer(44 + n)), put = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));   // 10 s of 8-bit silence: Chrome ignores anything under 5 s
    put(0, 'RIFF'); v.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); put(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(v.buffer, 44).fill(128); silence = new Audio(URL.createObjectURL(new Blob([v], { type: 'audio/wav' }))); silence.loop = true;
    const on = (what, f) => { try { ms.setActionHandler(what, () => { if (live()) f(); }); } catch { /* not in this browser */ } };
    on('nexttrack', () => press('SKIP')); on('previoustrack', () => press('UP'));
    // Play and pause from outside are taken and ignored: a dictation app (superwhisper on alt+space) sends them too, and the page can't tell it from the key.
    // They must have a handler, or Chrome would act by itself. Pausing is P or the button.
    for (const what of ['play', 'pause', 'stop']) on(what, () => {});
  }
  silence.play().catch(() => {}); ms.playbackState = 'playing';
}

// ---------- after a set: thumbs, a mark, and on ----------
// The records with a thumb each: the clearest evidence there is, and it needs no key during the set.
function rateList(box, list, head) {
  const ul = el('ul'), row = t => {
    const li = el('li'), name = el('span'), b = (v, says) => { const x = el('button'); x.append(el('i', null, `ico ${v > 0 ? 'up-i' : 'down-i'}`)); x.ariaLabel = `${says}: ${t.title}`; x.onclick = () => { taste.rate(t, v); paint(); }; return x; };
    const up = b(1, 'Liked'), down = b(-1, 'Not for me'), paint = () => { up.setAttribute('aria-pressed', taste.song(t.id) > 0); down.setAttribute('aria-pressed', taste.song(t.id) < 0); };
    name.append(el('b', called(t)), ' ', el('small', byOf(t) ?? t.genre)); paint(); li.append(name, up, down); return li;
  };
  ul.append(...list.map(row)); box.replaceChildren(el('h2', head), el('p', 'Up plays more like it. Down never plays that record again.', 'soft'), ul); box.hidden = !list.length;
}
function showEnd(set) {
  const list = [...new Set(set.played.map(p => p.t))], old = !!set.old, min = Math.max(1, Math.round(set.minutes));
  view('result'); closePanel(); $('endHead').textContent = many(min, 'minute'); $('endSays').textContent = old ? `${set.when}${list.length ? '' : '. No records to show: they were too short, or are no longer in the crate.'}` : `${many(list.length, 'record')}, mixed by ${djChar === 'general' ? 'the General DJ' : DJS[djChar].name}.`;
  const p = set.profile; $('read').hidden = !p?.headline; if (p?.headline) $('read').replaceChildren(el('h2', p.headline), el('p', p.summary));   // what Astra wrote after some of the older sets
  rateList($('rateResult'), list, 'Which ones did you like?'); $('again').hidden = $('vibe').hidden = old; $('vibeSays').textContent = '';
  for (const b of $('marks').children) if (b.matches('button')) { b.ariaLabel = `${b.textContent} of 5`; b.setAttribute('aria-pressed', false); b.onclick = () => mark(set, b); }
  $('endHead').focus();
}
// One line in this browser (mtlFeedback, the last 20) and one in feedback.jsonl on this Mac: numbers and names of styles only. A later tap corrects
// the mark: here it takes the line's place, in feedback.jsonl the last line with the same `set` counts.
async function mark(set, b) {
  const ts = set.marked ??= new Date().toISOString(); for (const x of $('marks').children) if (x.matches('button')) x.setAttribute('aria-pressed', x === b); const h = taste.health();
  const line = { minutes: +set.minutes.toFixed(1), style, persona: djChar, vibe: +b.textContent, again: null, text: '', skips_per_h: +h.skips_per_h.toFixed(1), ups_per_h: +h.ups_per_h.toFixed(1), closes: h.closes }, all = stored('mtlFeedback');
  keep('mtlFeedback', JSON.stringify([...(Array.isArray(all) ? all.filter(x => x?.ts !== ts) : []), { ts, ...line }].slice(-20)));
  const id = await sessionOf(set).then(s => s.id, () => null);
  $('vibeSays').textContent = await api('/api/feedback', 'POST', { ...line, set: id }).then(() => 'Thanks. Saved.', () => 'Thanks. Saved in this browser.');
}

// ---------- the start screen ----------
const ask = id => new Promise(r => { const d = $(id); d.returnValue = 'no'; d.onclose = () => r(d.returnValue); d.showModal(); });   // (Esc gives '' in Chrome)
const day = id => { const [, y, mo, d, h, mi] = id.match(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)/), at = new Date(y, mo - 1, d, h, mi); return at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
async function home() {
  view('home'); renderTaste($('tasteHome')); const row0 = $('djPick'), dj = row0.querySelector(':checked').parentElement; row0.scrollLeft = dj.offsetLeft - (row0.clientWidth - makeTile.offsetWidth - dj.offsetWidth) / 2;   // the chosen DJ in view
  if (!crate.length) await loadCrate();
  const all = await api('/api/sessions'), short = s => s.kind === 'dj' && s.pieces < 4, last = all.find(s => s.kind === 'dj' && s.pieces >= 4), heard = last ? heardIn(await api(`/api/session/${last.id}`), [...crate, ...songs]) : [];
  rateList($('rateHome'), heard.every(t => taste.song(t.id)) ? [] : heard, 'Your last set: which ones did you like?');        // until all have a thumb
  const row = s => {                                                     // (lab: a session of the old eye lab, which may hold pictures of eyes; it can only be deleted)
    const li = el('li'), lab = s.kind !== 'dj', open = el('button', 'Open'), del = el('button', 'Delete'), when = day(s.id), minutes = s.pieces / 4, long = minutes < 1 ? 'under 1 min' : `${Math.round(minutes)} min`; open.ariaLabel = `Open the set of ${when}`; del.ariaLabel = `Delete the ${lab ? 'old eye lab session' : 'set'} of ${when}`;
    open.onclick = async () => { const x = await api(`/api/session/${s.id}`).catch(e => { $('homeMsg').textContent = e.message; }); if (x) showEnd({ old: true, when, minutes, profile: x.profile, played: heardIn(x, [...crate, ...songs]).map(t => ({ t })) }); };
    del.onclick = async () => { if (await ask('confirmDelete') !== 'yes') return; const err = await api(`/api/session/${s.id}`, 'DELETE').then(() => '', e => e.message); await homeAgain(err); };
    li.append(el('span', `${when} · ${lab ? 'old eye lab' : long}`), ...(lab ? [] : [open]), del); return li;
  }, few = all.filter(short), list = all.filter(s => allSets || !short(s)).map(row), more = el('li'), show = el('button', `Show ${many(few.length, 'short set')}`);
  show.onclick = () => { allSets = true; const l = few.map(row); more.replaceWith(...l); l[0].querySelector('button').focus(); }; more.append(show);
  $('sessions').replaceChildren(...list, ...(few.length && !allSets ? [more] : [])); $('earlier').hidden = !all.length;
}
const homeAgain = (msg = '') => home().then(() => { $('homeMsg').textContent = msg; }, e => { $('homeMsg').textContent = msg || e.message; });
let coin = Math.random() < 0.5 ? 'woman' : 'man';                        // the General DJ, when that is left to chance
// The choices on the start screen: who plays, what, and how that looks. Kept at once.
function readChoices() {
  djChar = chosen('dj') ?? 'general'; style = chosen('style') ?? 'mix'; const look = chosen('look'), pal = STAGE[djChar]?.pal;
  avatar = djChar !== 'general' ? djChar : DJS[look] ? look : coin; $('lookBtn').textContent = `Switch to a ${avatar === 'man' ? 'woman' : 'man'}`;
  keep('djChar', djChar); keep('djStyle', style); keep('djLook', look); keep('working', $('working').checked ? '1' : ''); keep('camOff', $('camOff').checked ? '' : 'no'); keep('four', $('four').checked ? '' : 'no');
  $('heroName').textContent = DJS[avatar].name; $('editDJ').hidden = !ownDJ(); $('lookPick').hidden = djChar !== 'general'; $('camOffRow').hidden = !($('working').checked && $('camWant').checked); $('startSays').textContent = `Play ${STYLE[style]}`; document.body.style.setProperty('--accent', pal?.[0] ?? '#5fd0b0');
}
const pick = (name, value) => { const r = [...document.querySelectorAll(`input[name=${name}]`)].find(r => r.value === value); if (r) r.checked = true; };
// The row of DJs: the General DJ (in dj.html), the listener's own, the rest, and at the right edge, always in view, the button to make one.
const general = $('djPick').querySelector('label'), makeTile = el('button', 'Create a DJ', 'make'); makeTile.type = 'button'; makeTile.prepend(el('i', null, 'ico plus-i'));
function paintDJs() {
  const tile = ([id, d]) => { const l = el('label'), i = el('input'), s = el('span'); i.type = 'radio'; i.name = 'dj'; i.value = id; s.append(el('b', d.name), el('small', STYLE[d.genre])); l.append(i, s); return l; };
  const all = Object.entries(DJS).filter(([, d]) => d.genre), at = chosen('dj'); $('djPick').replaceChildren($('djPick').querySelector('legend'), general, ...all.filter(([, d]) => d.mine).map(tile), ...all.filter(([, d]) => !d.mine).map(tile), makeTile); if (at) pick('dj', at);
}
// The listener's own DJs (dj-mine.js) stand in the same tables as ours: how they mix, how they look, and the wall behind them.
const enlist = d => { PERSONA[d.id] = personaOf(d); DJS[d.id] = figureOf(d, DJS); STAGE[d.id] = STAGE[d.wall]; }, dismiss = id => { delete PERSONA[id]; delete DJS[id]; delete STAGE[id]; };
const maker = createMaker({
  songs: () => songs, sure: async () => await ask('confirmDJ') === 'yes',
  preview(d) {                                                           // d: as it is in the editor now, saved or not
    if (d) { enlist(d); avatar = d.id; $('heroName').textContent = d.name; document.body.style.setProperty('--accent', STAGE[d.id].pal[0]); }
    else { for (const id of Object.keys(DJS)) if (DJS[id].mine) dismiss(id); own.forEach(enlist); readChoices(); }
    still = ''; touched = performance.now();
  },
  saved(d) {
    const i = own.findIndex(x => x.id === d.id); if (i < 0) { own.push(d); count('DJ made', { songs: songs.filter(s => s.dj === d.id).length }); } else own[i] = d; let said = ''; try { localStorage.mtlDJs = JSON.stringify(own); } catch { said = 'This browser has no room to keep your DJ, so it is here until you close the page.'; }
    enlist(d); paintDJs(); pick('dj', d.id); pick('style', d.genre); readChoices(); still = ''; crate = []; homeAgain(said); $('start').focus();
  },
  removed(d) { own = own.filter(x => x.id !== d.id); keep('mtlDJs', JSON.stringify(own)); dismiss(d.id); pick('dj', 'general'); readChoices(); paintDJs(); still = ''; crate = []; homeAgain(`${d.name} is gone.`); $('start').focus(); },
});
makeTile.onclick = () => maker.open(); $('editDJ').onclick = () => maker.open(ownDJ());
own.forEach(enlist); paintDJs();
pick('style', localStorage.djStyle ?? readSetup()?.style); { const all = [...document.querySelectorAll('input[name=dj]')].map(r => r.value).filter(id => id !== localStorage.djChar), id = all[Math.floor(Math.random() * all.length)]; pick('dj', id); }   // each visit opens on another DJ, chosen by chance
pick('look', localStorage.djLook);
$('working').checked = localStorage.working ? localStorage.working === '1' : localStorage.working == null && !!readSetup()?.work; $('camOff').checked = localStorage.camOff !== 'no'; $('four').checked = localStorage.four !== 'no';
if (DJS[chosen('dj')]) pick('style', DJS[chosen('dj')].genre);
$('djPick').onchange = () => { const d = DJS[chosen('dj')]; if (d) pick('style', d.genre); readChoices(); };                   // a chosen DJ plays their own style
$('stylePick').onchange = () => { if (DJS[chosen('dj')] && DJS[chosen('dj')].genre !== chosen('style')) pick('dj', 'general'); readChoices(); };   // another style: the General DJ plays any
$('lookPick').onchange = readChoices;
$('options').onchange = e => { if (e.target.id === 'camWant' && e.target.checked) consent().then(yes => { e.target.checked = yes; }); readChoices(); };
$('start').onclick = $('again').onclick = start; $('back').onclick = () => { homeAgain(); $('start').focus(); };
async function forgetMe() {
  if (await ask('confirmForget') !== 'yes') return; clearSetup(); clearTimeout(saveT);
  const err = await taste.forget({ fetch: u => api(u, 'DELETE') }).then(() => '', e => e.message), said = err ? `Not everything could be forgotten: ${err}` : 'Forgotten.';
  playedAt = {}; if (!err) brain = brain && createBrain(null, FEATURES); if (!S) return homeAgain(said);
  S.before = {}; S.blog = []; S.vecs = []; S.brainNow = null; tell(said); renderTaste($('tasteBox'));
}

// ---------- controls: the bar, the side panel, the keys ----------
const paintView = () => { $('viewBtn').replaceChildren(screen === 'booth' ? 'Animation ' : 'DJ booth ', el('kbd', 'V')); };
let opener = null;                                                       // what had the focus before the panel opened: it gets it back
function openPanel(id) {
  if ($('panel').hidden) opener = document.activeElement;
  const part = id && $(id); if (part && !$('panel').hidden && part.open) return closePanel();
  $('panel').hidden = false; $('moreBtn').setAttribute('aria-expanded', true); if (part) part.open = true; (part?.firstElementChild ?? $('panelHead')).focus({ preventScroll: !part }); wake();
}
function closePanel() { const had = $('panel').contains(document.activeElement); $('panel').hidden = true; $('moreBtn').setAttribute('aria-expanded', false); wake(); if (!had) return; if (opener?.matches('button')) opener.focus(); else document.activeElement.blur(); }
$('taste').ontoggle = () => { if ($('taste').open) renderTaste($('tasteBox')); };
const toggles = {
  pause, taste: () => openPanel('taste'), camera: () => openPanel('camPanel'), desk: () => openPanel('desk'),
  view() { screen = screen === 'booth' ? 'anim' : 'booth'; keep('djView', screen); paintView(); },
  full: () => document.fullscreenElement ? document.exitFullscreen() : (document.documentElement.requestFullscreen?.() ?? Promise.reject()).catch(() => tell('Full screen is not possible here.')),
};
paintView();
// The controls and the pointer go after 4 s without a touch, and come back on any. They stay while the panel is open, while paused, and while one
// of them has the keyboard's focus (style.css). The touch that brings them back presses nothing.
let idleT = 0;
function wake(e, ms = 4000) {
  touched = performance.now();
  const b = document.body, was = b.classList.contains('idle'); b.classList.remove('idle'); clearTimeout(idleT);
  if (was && e?.type === 'pointerdown') { b.classList.add('waking'); setTimeout(() => b.classList.remove('waking'), 400); }
  idleT = setTimeout(() => b.classList.toggle('idle', live() && !pausedAt && $('panel').hidden), ms);
}
for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) addEventListener(type, wake, true);
for (const [id, key] of [['up', 'UP'], ['nextBtn', 'NEXT'], ['down', 'DOWN'], ['calmer', 'CALMER'], ['harder', 'HARDER'], ['skip', 'SKIP']]) $(id).onclick = () => press(key);
$('pauseBtn').onclick = pause; $('moreBtn').onclick = () => ($('panel').hidden ? openPanel() : closePanel()); $('panelClose').onclick = closePanel; $('viewBtn').onclick = toggles.view; $('fullBtn').onclick = toggles.full;
$('camBtn').onclick = () => (S?.cam ? cameraOff() : cameraOn()); $('lastBtn').onclick = lastRecord; $('stopBtn').onclick = () => finish('finish', 4); $('homeBtn').onclick = () => finish('finish', 1.5, () => { closePanel(); homeAgain(); document.querySelector('#djPick :checked').focus({ preventScroll: true }); });
$('fullBtn').hidden = !document.fullscreenEnabled;                        // (an iPhone has no full screen for pages)
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement, b = $('fullBtn'); b.firstChild.className = `ico ${on ? 'small-i' : 'full-i'}`; b.ariaLabel = on ? 'Leave full screen' : 'Full screen'; b.title = `${b.ariaLabel} (F)`; });

const STEER = { ArrowUp: 'UP', ArrowRight: 'NEXT', ArrowDown: 'DOWN', ArrowLeft: 'DOWN', Space: 'SKIP' }, LETTERS = { KeyC: 'camera', KeyV: 'view', KeyF: 'full', KeyD: 'desk', KeyP: 'pause', KeyT: 'taste', KeyI: 'taste' };
// Does the control that has the focus need this key itself? Then the DJ doesn't get it.
const needs = (a, code) => a.matches('select, input[type=text], textarea') || (a.matches('input[type=range]') ? /^Arrow/.test(code) : a.matches('button, summary, input') && code === 'Space');
addEventListener('keydown', e => {
  if (!S || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Escape' && !$('panel').hidden) return closePanel();
  const key = STEER[e.code] ?? { '-': 'CALMER', '_': 'CALMER', '−': 'CALMER', '+': 'HARDER', '=': 'HARDER' }[e.key]; if (!(key || LETTERS[e.code]) || needs(e.target, e.code)) return;
  e.preventDefault(); if (e.repeat) return; if (key) press(key); else if (live()) { tally(NAMED[`${LETTERS[e.code]}Btn`]); toggles[LETTERS[e.code]](); }
});
// A control used with the mouse must not keep the keys: let go of it once it has done its job.
$('set').addEventListener('pointerup', () => setTimeout(() => { const a = document.activeElement; if (a?.matches('button, input, summary') && !a.matches(':focus-visible')) a.blur(); }));
$('set').addEventListener('change', e => { if (!e.target.matches(':focus-visible')) e.target.blur(); });

// ---------- what gets used (counted on the public site only) ----------
const NAMED = { pauseBtn: 'Pause', moreBtn: 'More', viewBtn: 'Booth or animation', fullBtn: 'Full screen', camBtn: 'Camera button', lastBtn: 'One last record', stopBtn: 'Stop now', homeBtn: 'Back to the DJs', setupBtn: 'Hear the styles', editDJ: 'Edit a DJ', again: 'Play another set' };
document.addEventListener('click', e => tally(NAMED[e.target.closest?.('button')?.id]), true);
for (const [id, name] of [['taste', 'Your taste'], ['camPanel', 'Camera panel'], ['desk', 'DJ desk']]) $(id).addEventListener('toggle', () => { if ($(id).open) tally(name); });
for (const [id, name] of [['working', 'Keep it steady'], ['four', 'Four decks'], ['camWant', 'Use my camera'], ['songFiles', 'Add songs']]) $(id).addEventListener('change', e => { if (e.target.type === 'file' || e.target.checked) tally(name); });

// ---------- the DJ desk: the same functions the DJ uses ----------
const desk = (did, f) => { if (S?.state !== 'playing' || pausedAt) return tell(pausedAt ? 'Paused. Press Carry on first.' : 'This is the last record.'); f(); S.keyBar = eng.beat().bar; S.asked = did.did !== 'extend'; S.presses.push({ key: 'DESK', at: clock(), seg: S.seg, ...did }); paintNext(); };
for (const b of document.querySelectorAll('[data-dj]')) b.onclick = () => desk({ did: b.dataset.dj }, () => { if (b.dataset.dj !== 'extend') pickNext(b.dataset.dj === 'cut'); eng.request(b.dataset.dj); });
$('drift').onchange = e => { const t = crate.find(x => x.id === e.target.value); e.target.selectedIndex = 0; if (t && t !== eng.lead) desk({ mix_to: `${t.title} (${t.genre})` }, () => { if (roleOf(t, style) === 'gated') taste.cues.gated = true; cue(t); eng.request('blend'); }); };
$('lookBtn').onclick = () => { pick('look', avatar === 'man' ? 'woman' : 'man'); readChoices(); nowPlaying(); };
$('filter').oninput = e => eng?.filter(+e.target.value); $('filter').ondblclick = e => { e.target.value = 0; eng?.filter(0); };
for (const i of document.querySelectorAll('.eq')) i.oninput = () => eng?.eq(+i.dataset.i, +i.value);

// Another tab learned something: go on from that, or the next key here would write the old copy over it. (key null: everything was cleared)
addEventListener('storage', ({ key }) => {
  if (key === 'mtlPlayed' || !key) playedAt = playedLog(stored('mtlPlayed')); if (key !== 'mtlTaste' && key) return;
  taste.load(stored('mtlTaste')); renderTaste($('tasteHome')); if ($('taste').open) renderTaste($('tasteBox'));
});
addEventListener('pagehide', () => finish('tab', 0)); addEventListener('pageshow', e => { if (e.persisted) homeAgain(); });
if (/[?&]debug\b/.test(location.search)) window.__mtl = { taste, camera, get mind() { return S?.mind; }, get set() { return S; }, get eng() { return eng; }, get layers() { return layers; }, get ctx() { return ctx; }, get crate() { return crate; }, get working() { return working; }, get drawn() { return drawn; }, get AI() { return !!S?.AI; } };   // ?debug: page state for headless checks
readChoices(); requestAnimationFrame(frame);
initSetup({ taste, changed: () => renderTaste($('tasteHome')), choose(s) { if (chosen('dj') !== 'general') return null; pick('style', s); readChoices(); return STYLE[s]; } });
homeAgain();
