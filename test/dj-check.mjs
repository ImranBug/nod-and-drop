// Checks the DJ on real records, in headless Chromium (Playwright). No server needed. Live sets: live-sync.mjs.
//   [RENDER_URL=http://localhost:5311/style.css] node test/dj-check.mjs render <outdir>     offline mixes of real crate records: kick alignment of each deck to the master beat
//                                              (from solo renders), loudness through the mix, peaks; writes mix WAVs for listening
// renderPair() is also used by test/ear.mjs, which puts gates on what it measures.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process';
import { kickFront } from '../public/dj-sound.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(import.meta.dirname, '..');
export const PAIRS = [['concrete', 'warehouse-lights', 'blend'], ['glass-rivers', 'night-shift', 'blend'], ['forest-spiral', 'mantra', 'blend'], ['golden-spiral', 'hyperspace', 'cut']];

export function crate(dir = path.join(ROOT, 'crate')) {
  const files = fs.readdirSync(dir), audio = id => files.find(f => f.startsWith(id + '.') && !f.endsWith('.json'));
  let facts = {}; try { facts = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'dj-records.json'))).records; } catch {}   // what prep measured, for the records whose sidecar has no `measured`
  return Object.fromEntries(files.filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), { id: f.slice(0, -5), measured: facts[f.slice(0, -5)]?.an, ...JSON.parse(fs.readFileSync(path.join(dir, f))), file: audio(f.slice(0, -5)) }]));
}

// A page that can import the engine: url = a page on a real server (stub, never 5310) so the audio worklets load, or none for a
// blank page whose modules come straight from public/ (no worklets: the built-in source node and compressor stand in).
export async function renderPage(url = process.env.RENDER_URL) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), page = await (await browser.newContext({ bypassCSP: true })).newPage(), errors = [];   // bypassCSP: renderPair evals feat()
  page.on('pageerror', e => errors.push(e.stack || e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (!url) await page.route('http://dj.test/**', r => { const p = new URL(r.request().url()).pathname, f = p.startsWith('/crate/') ? path.join(ROOT, p) : path.join(ROOT, 'public', p);
    if (p === '/') return r.fulfill({ body: '<!doctype html>', contentType: 'text/html' });
    r.fulfill({ path: f, headers: { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'audio/mpeg' } }); });
  await page.goto(url || 'http://dj.test/');
  return { browser, page, errors };
}

// Per ~1 ms bin of a stereo signal: clk = click band power (1.5-5 kHz, the kick's front: the same filter as analyse() and the live
// meter), low = power under 150 Hz, pow = full-band power; with peak, tp = the true peak (linear; 4x windowed-sinc interpolation
// around every loud sample). renderPair adds k: K-weighted energy per 100 ms (kPower() in dj-sound.js). Runs in Node (selftest) and, as source text, in the render page.
export function feat(L, R, sr, peak) {
  const per = Math.round(sr / 1000), m = Math.floor(L.length / per), clk = new Float32Array(m), low = new Float32Array(m), pow = new Float32Array(m), f = hz => Math.exp(-2 * Math.PI * hz / sr), a = f(5000), b = f(1500), c = f(150);
  let p1 = 0, p2 = 0, q1 = 0, q2 = 0, l1 = 0, l2 = 0, tp = 0;
  for (let k = 0, i = 0; k < m; k++) { let s = 0, lo = 0, pw = 0; for (let j = 0; j < per; j++, i++) { const v = (L[i] + R[i]) / 2; p1 = v + a * (p1 - v); p2 = p1 + a * (p2 - p1); q1 = p2 + b * (q1 - p2); q2 = q1 + b * (q2 - q1); s += (p2 - q2) ** 2; l1 = v + c * (l1 - v); l2 = l1 + c * (l2 - l1); lo += l2 * l2; pw += L[i] * L[i] + R[i] * R[i]; } clk[k] = s; low[k] = lo; pow[k] = pw; }
  if (peak) for (const x of [L, R]) {
    let mx = 0; for (const v of x) mx = Math.max(mx, Math.abs(v)); tp = Math.max(tp, mx);
    for (let i = 8; i < x.length - 8; i++) if (Math.abs(x[i]) > 0.7 * mx) for (let ph = 1; ph < 4; ph++) { let s = 0; for (let k = -7; k <= 8; k++) { const d = k - ph / 4; s += x[i + k] * Math.sin(Math.PI * d) / (Math.PI * d) * (0.5 + 0.5 * Math.cos(Math.PI * d / 8.5)); } tp = Math.max(tp, Math.abs(s)); }
  }
  return { clk, low, pow, tp };
}
const f32 = b64 => { const u = Buffer.from(b64, 'base64'); return new Float32Array(u.buffer, u.byteOffset, u.length / 4); };
// Seconds into the record of the phrase line (after the groove starts) with the longest stretch, up to 40 bars, within 4 dB of its
// loudest 8 bars: a groove without a break in it, where a DJ would be when mixing out. Crate records break down around bars 32-48,
// which would otherwise sit under the start of the mix. 0 without a sidecar.
export function grooveAt(meta, dir = path.join(ROOT, 'crate')) {
  const m = meta.measured; if (!m || !meta.file) return 0;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, meta.file), '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { maxBuffer: 2 ** 30 }), x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), bar = 240 / m.bpm;
  const lv = Array.from({ length: m.bars }, (_, b) => { const i0 = Math.round((m.first + b * bar) * 8000), i1 = Math.min(x.length, Math.round((m.first + (b + 1) * bar) * 8000)); let s = 0; for (let i = i0; i < i1; i++) s += x[i] * x[i]; return 10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-9); });
  const mean = (b, n) => lv.slice(b, b + n).reduce((s, v) => s + v, 0) / n, top = Math.max(...Array.from({ length: m.bars - 8 }, (_, b) => mean(b, 8)));
  let best = [-1, 0]; for (let b = m.phrase + 8 * Math.ceil((Math.max(m.groove, 8) - m.phrase) / 8); b + 72 <= m.bars; b += 8) { let n = 0; while (n < 40 && lv[b + n] >= top - 4) n++; if (n > best[0]) best = [n, b]; }
  return m.first + best[1] * bar;
}
// One offline mix of A (from its groove, grooveAt) into B, rendered three times (the mix, A alone, B alone) with one seed. kind 'cut',
// 'short' or 'extend' is asked for at `at` s; a 'blend' is asked for too on engines without personas (the milestone 3 engine), while
// later engines mix it in on their own (their asks land as cuts). 'table': nobody asks, A plays from its first bar and the engine has the
// table of prepared mixes; in working mode with calm. The schedule is worked out first, without audio, so each render
// runs to 10 bars after the mix. Returns per ~1 ms bin for each render (see feat): full, soloA, soloB, sum (the solos added, i.e. the
// mix without a shared master); info: {start (s: where B's player starts), end (A's fader down), M (beat), type, from (A's deck), bpm,
// tbA/tbB (each record's bar at the start), phraseA/B, bpmA/B, breaksA/B (kickless breaks, in each one's bars), drop (a drop mix: bars from its start to the drop), beats: [[s, beat number]], moves}; pcm: the mix, 24 kHz mono.
export async function renderPair(page, A, B, kind, { at = 12, persona, max = kind === 'table' ? 720 : 320, calm = false } = {}) {
  const m = A.measured, bar = 240 / (m?.bpm || 120), late = m?.dur > max ? m.first + bar * (m.phrase + 8 * Math.ceil(((m.dur - max + 40 - m.first) / bar - m.phrase) / 8)) : 0;   // a long record starts late enough to be mixed out within max
  A = { ...A, from: kind === 'table' ? 0 : Math.max(grooveAt(A), late) };
  const r = await page.evaluate(async ({ A, B, kind, at, persona, max, calm, featSrc }) => {
    const book = kind === 'table' ? await Promise.all([import('/dj-mixes.js'), fetch('/dj-mixes.json').then(r => r.json())]).then(([m, j]) => m.openBook(j)).catch(() => null) : null;   // (an older engine has none)
    const E = await import('/dj-engine.js'), { kPower } = await import('/dj-sound.js'), { createDecks, GENRES } = E, sr = 48000, rec = m => ({ ...m, point: GENRES[m.genre], url: `/crate/${m.file}`, own: !m.title });   // own: as the server says it
    const decode = async t => new OfflineAudioContext(2, sr, sr).decodeAudioData(await (await fetch(t.url)).arrayBuffer());
    const bufs = {}; for (const t of [A, B]) bufs[t.id] = await decode(rec(t));
    if (A.from) { const s = bufs[A.id], o = Math.round(A.from * sr), c = new AudioBuffer({ length: s.length - o, numberOfChannels: s.numberOfChannels, sampleRate: sr }); for (let i = 0; i < s.numberOfChannels; i++) c.copyToChannel(s.getChannelData(i).subarray(o), i); bufs[A.id] = c; }
    const b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
    const feat = (0, eval)(`(${featSrc})`), pack = (L, R, peak) => { const f = feat(L, R, sr, peak); return { clk: b64(f.clk), low: b64(f.low), pow: b64(f.pow), k: b64(Float32Array.from(kPower({ sampleRate: sr, length: L.length, numberOfChannels: 2, getChannelData: c => (c ? R : L) }))), tp: f.tp }; };
    const ask = kind !== 'table' && (kind !== 'blend' || !E.PERSONA), lcg = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
    async function play(secs, mute, planOnly = false) {
      const ctx = new OfflineAudioContext(2, sr * secs, sr), info = {};
      const eng = await createDecks(ctx, { persona, book, rnd: lcg(4242), load: async t => { const b = bufs[t.id], c = new AudioBuffer(b); for (let i = 0; i < b.numberOfChannels; i++) c.copyToChannel(b.getChannelData(i), i); return c; }, /* a copy: the engine readies the samples in place */ onBar: () => { const m = eng.mixing; if (!m || info.type != null) return;   // B's player start and both records' places, as the mix is committed
        const D = eng._decks, f = D.findIndex(d => d.track === m.from), M = D[1 - f].start; Object.assign(info, { type: m.type, from: f, M, tbA: (M - D[f].offset) / 4, tbB: (M - D[1 - f].offset) / 4 }); } });
      if (persona) eng.setPersona?.(persona); eng.calm = calm;
      if (mute != null) eng._decks[mute].ch.disconnect();
      const a = rec(A), b = rec(B); await eng.start(a); await eng.cue(b); if (ask) { eng.run(at); eng.request(kind); }
      const until = planOnly ? max : secs; let now = 2; for (; now < until - 1 && (info.type == null || eng.mixing); now += 2) eng.run(now);      // until the mix is over
      if (!planOnly) { now = secs - 1; eng.run(now); }
      const seen = new Map(); for (let t = 0; t <= now; t += 5) for (const m of eng.moves(t)) seen.set(`${m.deck} ${m.what} ${(m.at + t).toFixed(4)}`, { ...m, at: +(m.at + t).toFixed(4) });
      info.moves = [...seen.values()].sort((p, q) => p.at - q.at);
      if (info.type != null) {
        const D = eng._decks, f = info.from, t = 1 - f, timeOf = n => { let a = 0, b = now; while (b - a > 1e-7) { const m = (a + b) / 2; eng.beat(m).pos < n ? a = m : b = m; } return b; };
        const start = timeOf(info.M), fades = info.moves.filter(m => m.deck === f && m.what === 'fader' && m.to === 0 && m.at >= start - 0.5);
        Object.assign(info, { start, end: Math.max(start, ...fades.map(m => m.at + m.dur)), bpm: eng.beat(start + 0.01).bpm, phraseA: D[f].track.an.phrase, phraseB: D[t].track.an.phrase,
          bpmA: D[f].track.an.bpm, bpmB: D[t].track.an.bpm, barsB: D[t].track.an.bars, breaksA: D[f].track.an.cues?.breaks || [], breaksB: D[t].track.an.cues?.breaks || [], drop: info.type === 'swap' ? eng.events.at(-1).L - (E.TAIL ?? 8) : 0 });
      }
      return { ctx, eng, info, now };
    }
    const plan = (await play(1, null, true)).info;                  // the schedule alone: a 1-s context that is never rendered
    if (plan.type == null) return { info: plan };
    const secs = Math.min(max, Math.ceil(plan.end + 10 * 240 / plan.bpm + 2));
    async function render(mute) {
      const { ctx, eng, info } = await play(secs, mute);
      info.beats = []; let prev = eng.beat(0).pos;                     // master beat times (s) and their beat numbers, from the clock
      for (let i = 1; i < secs * 1000; i++) { const p = eng.beat(i / 1000).pos; if (Math.floor(p) > Math.floor(prev)) { const n = Math.floor(p); info.beats.push([+((i - 1 + (n - prev) / (p - prev)) / 1000).toFixed(6), n]); } prev = p; }
      const out = await ctx.startRendering(); return { L: out.getChannelData(0), R: out.getChannelData(1), info };
    }
    const full = await render(), f = full.info.from ?? 0, soloA = await render(1 - f), soloB = await render(f);
    const mono = new Int16Array(Math.floor(full.L.length / 2)); for (let i = 0; i < mono.length; i++) mono[i] = Math.max(-1, Math.min(1, (full.L[2 * i] + full.R[2 * i]) / 2)) * 32767;
    const add = (x, y) => x.map((v, i) => v + y[i]), sum = pack(add(soloA.L, soloB.L), add(soloA.R, soloB.R));
    return { info: full.info, full: pack(full.L, full.R, true), soloA: pack(soloA.L, soloA.R), soloB: pack(soloB.L, soloB.R), sum, pcm: b64(mono) };
  }, { A, B, kind, at, persona, max, calm, featSrc: feat.toString() });
  if (r.full) for (const k of ['full', 'soloA', 'soloB', 'sum']) for (const f of ['clk', 'low', 'pow', 'k']) r[k][f] = f32(r[k][f]);
  return r;
}

export function wav(pcmB64, file, sr = 24000, ch = 1) {
  const pcm = Buffer.from(pcmB64, 'base64'), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2 * ch, 28); h.writeUInt16LE(2 * ch, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, pcm]));
}
// A deck's kick front against the master beat (ms, + = late) over the beats in [from, to), its clarity (q >= 3: a clear kick), and
// whether the single beats agree (steady; see kickFront).
export function offset(clk, beats, from, to) {
  const ks = beats.filter(([t]) => t >= from && t < to).map(([t]) => Math.round(t * 1000)).filter(k => k >= 102 && k + 101 < clk.length);
  const f = kickFront(clk, ks); return { off: +f.off.toFixed(2), q: +f.q.toFixed(1), pk: f.pk, n: ks.length, steady: f.steady };
}
// Loudness per 1-s window (dB) from per-ms power.
export const seconds = (pow, from, to) => { const out = []; for (let s = Math.max(0, Math.floor(from)); s + 1 <= Math.min(to, pow.length / 1000); s++) { let e = 0; for (let k = s * 1000; k < s * 1000 + 1000; k++) e += pow[k]; out.push(10 * Math.log10(e / 96000 + 1e-12)); } return out; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, out = '/tmp'] = process.argv.slice(2), t0 = Date.now(), say = (...a) => console.log(String(Math.round((Date.now() - t0) / 1000)).padStart(4) + 's', ...a);
  if (mode === 'render') {
    const { browser, page, errors } = await renderPage(), C = crate();
    if (process.env.RENDER_URL) say('worklets:', await page.evaluate(async () => { const { createMaster, createPlayer } = await import('/dj-sound.js'), c = new OfflineAudioContext(2, 48000, 48000); await createMaster(c); return createPlayer(c, c.createBuffer(2, 4800, 48000)).constructor.name; }));
    for (const [a, b, kind] of PAIRS) {
      const r = await renderPair(page, C[a], C[b], kind), { start, bpm, beats, moves } = r.info;
      if (start == null) { say(`${a} -> ${b} (${kind}): no mix`); continue; }
      wav(r.pcm, path.join(out, `${a}--${b}.wav`));
      const A = offset(r.soloA.clk, beats, start - 10, start), b0 = Math.max(start, r.info.end - 10), B = offset(r.soloB.clk, beats, b0, b0 + 10), win = seconds(r.full.pow, start, r.info.end + 2), jumps = win.slice(1).map((v, i) => Math.abs(v - win[i]));
      say(`${a} -> ${b} (${kind}) at ${start?.toFixed(2)}s, ${bpm?.toFixed(3)} BPM: kick start vs master beat: A ${A.off} ms, B ${B.off} ms, apart ${Math.abs(A.off - B.off).toFixed(1)} ms (kick/floor A ${A.q}x, B ${B.q}x); peak ${r.full.tp.toFixed(3)}; loudness through the mix ${Math.min(...win).toFixed(1)}..${Math.max(...win).toFixed(1)} dB, worst 1-s jump ${Math.max(...jumps).toFixed(1)} dB`);
      say('   ', moves.filter(m => (m.what.startsWith('eq0') || m.what === 'fader') && m.at > start - 4).slice(0, 8).map(m => `${m.deck}:${m.what}@${m.at.toFixed(2)}+${m.dur.toFixed(2)}→${m.to}`).join('  '));
    }
    say('page errors:', errors.length ? errors.slice(0, 3).join('\n') : 'none'); await browser.close();
  }
}
