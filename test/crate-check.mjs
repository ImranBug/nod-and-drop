// The crate's QA. Measures records with the DJ's own analysis (tempo, first downbeat, phrases, groove, key) plus their subgenre
// signature (research/genre-crate.md §1), gates them against their label (§3.3), and makes new ones with Lyria.
//   node test/crate-check.mjs [dir]        measure every record in dir (default crate/), write `measured` and `gate` into each sidecar,
//                                          print a table and the unique minutes per lane (needs ffmpeg); exit 1 if a record has no single grid
//   node test/crate-check.mjs make id...   make these library.mjs CRATE records (paid: $0.10 each, budget 'crate'), gate them, file them
//   node test/crate-check.mjs selftest     check gate() on made-up signatures and grid() on made-up kicks
// DATA_DIR (stub dry runs only) moves the ledger, crate/ and crate-hq/ there, as server.mjs does.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { analyse } from '../public/dj-engine.js';
import { kickFront } from '../public/dj-sound.js';
import { CRATE } from '../library.mjs';
import { openLedger, CAP, SONG } from '../ledger.mjs';
import { feat } from './dj-check.mjs';
const ROOT = path.join(import.meta.dirname, '..'), DATA = process.env.DATA_DIR || ROOT, sr = 48000, LINE = 3.80;   // LINE: the crate budget (DJ-PLAN §10)
const CRATE_DIR = path.join(DATA, 'crate'), HQ = path.join(DATA, 'crate-hq'), LEDGER = path.join(DATA, 'ledger.jsonl'), AUDIO = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
const STYLES = ['psy', 'techno', 'house', 'melodic', 'trance'];

// What each subgenre must show (genre-crate §3.3). Subs not listed only need the tempo and a drum intro.
const KBBB = ['driving-psy', 'full-on', 'progressive-psy', 'festival-psy'], OFFBEAT = ['uplifting', 'cinematic-melodic', 'tech-trance'];
const SWUNG = ['tech-house', 'minimal-deep-tech', 'deep-house', 'uk-garage'], BREAK = ['uplifting', 'progressive-trance', 'raw-trance', 'tech-trance', 'cinematic-melodic'];
const NO_INTRO = ['pop', 'percussion'], PULSE = 2;   // PULSE: four-on-the-floor records score 2.5+; an ambient one read 1.2. Broken beats (drum & bass) can read 1.7, so this only catches a 4/4 kick
// ponytail: §3.3's bass thresholds (.6/.6/.3; .8 and 1.4x) were fitted on the grid before S moved it onto the kick's click (18 Dec).
// Re-fitted on the same labelled records so their verdicts hold: KBBB mantra and hyperspace pass, sunrise-ritual, night-forest and
// forest-spiral fail; offbeat northern-light and night-shift pass, concrete and warehouse-lights fail. Slot 2 is dropped (the kick's
// tail masks it: mantra reads .16). Six labels each: a screen, refit if a human ear disagrees.

export const want = spec => spec.bpm < 100 ? spec.bpm * 2 : spec.bpm;   // the beat finder searches 100-185 BPM: half-time 87 reads as 174
export function gate(an, spec) {             // [] = pass, else the reasons
  const s = an.sig, f = [], [, , b3, b4] = s.bass;
  if (spec.beatless) return s.pulse < PULSE ? [] : [`a beat (pulse ${s.pulse})`];
  f.push(...an.grid);
  if (an.drift > 4) f.push(`kick drifts ${an.drift} ms`);
  if (Math.abs(an.bpm / want(spec) - 1) > 0.015) f.push(`tempo ${an.bpm} for ${want(spec)}`);
  if (!NO_INTRO.includes(spec.sub) && (an.groove < 8 || an.groove > 40)) f.push(`groove at bar ${an.groove}`);
  if (KBBB.includes(spec.sub) && !(b3 >= 0.45 && b4 >= 0.6)) f.push(`no KBBB roll (bass ${s.bass.join('/')})`);
  if (OFFBEAT.includes(spec.sub) && !(b3 >= 0.7 && b3 >= 1.3 * b4)) f.push(`no offbeat bass (bass ${s.bass.join('/')})`);
  if (SWUNG.includes(spec.sub) && s.swing < 54) f.push(`swing ${s.swing}`);
  if (BREAK.includes(spec.sub) && s.brk < 8) f.push(`break ${s.brk} bars in 35-80%`);
  return f;
}

// The signature on the record's own grid: bass (35-160 Hz) attacks per 16th of the beat with the kick = 1 (KBBB ~ 1/hi/hi/hi, offbeat
// ~ 1/lo/HI/lo); where the 2nd and 4th 16th hats (> 9 kHz) fall (50 = straight); pulse = the kick slot over the mean (low = beatless);
// brk = the most bars of one break inside 35-80% of the record, from the engine's own cuesOf() (breaks the DJ can use). Proxies: a screen.
export function sig(L, R, an) {
  const hop = 24, n = Math.floor(L.length / hop), bass = new Float32Array(n), hi = new Float32Array(n), lp = hz => Math.exp(-2 * Math.PI * hz / sr);
  const a1 = lp(160), a0 = lp(35), h = lp(9000), sb = Math.exp(-1 / (0.004 * sr)), sh = Math.exp(-1 / (0.002 * sr));
  let l1 = 0, l2 = 0, b1 = 0, b2 = 0, q1 = 0, q2 = 0, eb = 0, eh = 0;
  for (let k = 0, i = 0; k < n; k++) {
    for (let j = 0; j < hop; j++, i++) { const v = (L[i] + R[i]) / 2; l1 = v + a1 * (l1 - v); l2 = l1 + a1 * (l2 - l1); b1 = l2 + a0 * (b1 - l2); b2 = b1 + a0 * (b2 - b1); const bb = l2 - b2; q1 = v + h * (q1 - v); q2 = q1 + h * (q2 - q1); const hh = v - q2; eb = bb * bb + sb * (eb - bb * bb); eh = hh * hh + sh * (eh - hh * hh); }
    bass[k] = Math.sqrt(eb); hi[k] = Math.sqrt(eh);
  }
  const fps = sr / hop, bd = 60 / an.bpm, med = [...an.low].sort((p, q) => p - q)[an.bars >> 1], groove = [...an.low.keys()].filter(b => an.low[b] >= 0.8 * med);
  const fold = (env, B) => { const f = new Float64Array(B); for (const b of groove) for (let q = 0; q < 4; q++) { const t0 = an.first + (b * 4 + q) * bd; for (let i = 0; i < B; i++) { const k = Math.round((t0 + i * bd / B) * fps), k2 = Math.round((t0 + (i + 1) * bd / B) * fps); if (k2 < n) f[i] += Math.max(0, env[k2] - env[k]); } } return f; };
  const fb = fold(bass, 48), fh = fold(hi, 96), at = (f, i) => f[(i + f.length) % f.length];
  const slot = s => { let p = 0; for (let i = s * 12 - 3; i < s * 12 + 9; i++) p = Math.max(p, at(fb, i)); return p; };
  const pk = (c, w) => { let best = c - w; for (let i = c - w; i <= c + w; i++) if (at(fh, i) > at(fh, best)) best = i; return best; };
  const brk = Math.max(0, ...(an.cues?.breaks || []).map(([b0, b1]) => Math.min(b1, Math.floor(0.8 * an.bars)) - Math.max(b0, Math.ceil(0.35 * an.bars))));
  const s0 = slot(0);
  return { bass: [0, 1, 2, 3].map(s => +(slot(s) / s0).toFixed(2)), swing: Math.round(100 * (pk(26, 10) - pk(0, 6) + pk(74, 10) - pk(48, 6)) / 96), pulse: +(s0 * 48 / fb.reduce((a, v) => a + v, 0)).toFixed(1), brk };
}

// Does one beat grid fit the whole record? [] = yes, else the reasons. Lyria has changed tempo partway and joined sections a few ms short or
// long; every mix over the part that is off the grid is then off beat. Two checks, both on the click band (the kick's front, as in analyse()):
// - tempo: a 25 s section whose own tempo folds its kicks clearly (4x the floor, as in analyse()) and at least twice as well as the record's.
//   A "beat" of 3, 5 or 6 sixteenths is a pattern in a break (hypnos-gate reads 112 for 140), not a tempo.
// - joins: 3+ bars in a row with four clear kicks that agree within 8 ms of each other but sit over 8 ms off the grid.
export function grid(L, R, an) {
  const c = feat(L, R, sr).clk, P = 102, clk = new Float32Array(c.length + 2 * P), N = 25 * sr, bd = 60 / an.bpm, out = [], runs = []; clk.set(c, P);   // padded: kickFront looks 102 ms to each side
  const fold = (t0, beat, end) => { const ks = []; for (let t = t0; t < end; t += beat) if (t >= 0) ks.push(Math.round(t * 1000) + P); return kickFront(clk, ks).q; };
  for (let i = 0; i + N <= L.length; i += N) {
    const a = analyse([L.subarray(i, i + N), R.subarray(i, i + N)], sr), s = i / sr, e = s + N / sr - 0.1, k = 4 * an.bpm / a.bpm, n = Math.round(k);
    if (Math.abs(a.bpm / an.bpm - 1) < 0.001 || (n !== 4 && Math.abs(k - n) < 0.02)) continue;
    const own = fold(s + a.first, 60 / a.bpm, e); if (own >= 4 && own >= 2 * fold(an.first + Math.ceil((s - an.first) / bd) * bd, bd, e)) out.push(`grid: reads ${a.bpm} BPM at ${s}-${s + 25} s`);
  }
  for (let b = 0; b < an.bars; b++) {
    const o = [0, 1, 2, 3].map(q => kickFront(clk, [Math.round((an.first + (b * 4 + q) * bd) * 1000) + P])), v = o.map(x => x.off).sort((p, q) => p - q), m = (v[1] + v[2]) / 2, r = runs.at(-1);
    if (o.some(x => x.q < 20) || v[3] - v[0] > 8 || Math.abs(m) <= 8) continue;
    if (r && r[1] === b && Math.abs(r[2] - m) < 6) r[1] = b + 1; else runs.push([b, b + 1, m]);
  }
  return [...out, ...runs.filter(([a, b]) => b - a >= 3).map(([a, b, m]) => `grid: kicks ${m.toFixed(0)} ms off in bars ${a}-${b - 1}`)];
}
// How far the kick wanders off the record's own beat, in ms: its front per 8 bars where it is clear (12x the floor), single odd ones smoothed out,
// latest minus earliest. A tempo that is off by a hair, or was played by hand, creeps; grid() only sees jumps over 8 ms. null: no clear kick.
export function drift(L, R, an) {
  const c = feat(L, R, sr).clk, P = 102, clk = new Float32Array(c.length + 2 * P), bd = 60 / an.bpm, off = []; clk.set(c, P);
  for (let b = an.phrase; b + 8 <= an.bars; b += 8) { const k = kickFront(clk, Array.from({ length: 32 }, (_, i) => Math.round((an.first + (b * 4 + i) * bd) * 1000) + P)); if (k.q >= 12 && k.steady) off.push(k.off); }
  const mid = off.slice(2).map((_, i) => off.slice(i, i + 3).sort((p, q) => p - q)[1]);
  return mid.length ? +(Math.max(...mid) - Math.min(...mid)).toFixed(1) : null;
}
const offGrid = fails => fails.some(r => r.startsWith('grid'));

export function measure(file, hint) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 });
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), L = new Float32Array(x.length / 2), R = new Float32Array(x.length / 2);
  for (let i = 0; i < L.length; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; }
  const an = analyse([L, R], sr, hint); an.sig = sig(L, R, an); an.grid = grid(L, R, an); an.drift = drift(L, R, an); return an;
}
const measured = an => ({ bpm: an.bpm, first: +an.first.toFixed(4), bars: an.bars, phrase: an.phrase, groove: an.groove, key: an.key.camelot, key_name: an.key.name, key_conf: an.key.conf, sig: an.sig, drift: an.drift, dur: +an.dur.toFixed(1) });

// Unique minutes per lane: a record holds the floor for about bars - 40 bars (genre-crate §0). Gated records count apart.
export function minutes(metas) {
  const out = {}; for (const st of STYLES) out[st] = { open: 0, gated: 0, n: 0 };
  for (const m of metas) if (m.measured && m.lanes) for (const [st, role] of Object.entries(m.lanes)) { const o = out[st]; o[role === 'gated' ? 'gated' : 'open'] += (m.measured.bars - 40) * 4 / m.measured.bpm; o.n++; }
  for (const o of Object.values(out)) { o.open = Math.round(o.open); o.gated = Math.round(o.gated); }
  return out;
}

function keys() {
  return Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE || path.join(ROOT, '.env'), 'utf8')
    .split('\n').map(l => l.match(/^\s*(?:export\s+)?(\w+)\s*=\s*["']?([^"'\s]+)/)).filter(Boolean).map(m => [m[1], m[2]]));
}

// Makes CRATE records the way server.mjs makeMusic() does, but asks for 48 kHz WAV and keeps it as FLAC. A pass goes into crate/ as asked.
// A fail is retagged to "A mix" only (lanes {}) with the reasons, to be retagged by hand; one whose tempo is off by more than 4%
// or that no single grid fits (retagging is not enough: "A mix" plays every record) or a "beatless" one with a beat goes to crate-hq/rejected/. No rerolls (DJ-PLAN §4.3).
export async function make(ids, log = console.log) {
  const env = keys(), rej = path.join(HQ, 'rejected'); fs.mkdirSync(rej, { recursive: true });
  const todo = CRATE.filter(t => ids.includes(t.id) && ![CRATE_DIR, rej].some(d => fs.existsSync(path.join(d, `${t.id}.flac`)))), out = [];
  let flying = 0;
  const one = async t => {
    const call = (input, extra) => {
      const L = openLedger(LEDGER), need = SONG * (flying + 1);   // fresh: re-reads every process's spend; my own calls in flight aren't in it yet
      if (L.spent + need > CAP + 1e-9 || L.spentOn('crate') + need > LINE + 1e-9)   // 1e-9: 38 x 0.1 sums to 3.8000000000000025
        throw new Error(`budget stop: $${L.spent.toFixed(2)} of $${CAP} spent, crate $${L.spentOn('crate').toFixed(2)} of $${LINE}`);
      flying++;
      return L.paid(SONG, { api: 'lyria-4', budget: 'crate', purpose: `crate record ${t.id} (${t.sub})`, ...extra }, async () => {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', { method: 'POST', signal: AbortSignal.timeout(400_000),   // WAV is ~4x the MP3
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY, 'Api-Revision': '2026-05-20' },
          body: JSON.stringify({ model: 'lyria-4', input, store: false, response_format: { type: 'audio', mime_type: 'audio/wav' } }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(`lyria ${r.status}: ${j.error?.message || JSON.stringify(j).slice(0, 200)}`), { unbilled: true });
        const audio = (j.steps || []).filter(s => s.type === 'model_output').flatMap(s => s.content || []).find(p => p.type === 'audio')?.data;
        return { cost: SONG, usage: j.usage, result: audio && Buffer.from(audio, 'base64') };   // 200 without audio: billing unclear, so counted
      }).finally(() => flying--);
    };
    // Lyria now and then blocks harmless prompts as "recitation" (not billed). One reworded retry usually clears it.
    let sent = t.prompt;
    const { result } = await call(sent).catch(e => { if (!e.unbilled) throw e; sent = `A completely original, newly composed piece. ${sent}`; return call(sent, { retry: true }); });
    if (!result) throw new Error('no audio returned');
    const wav = path.join(HQ, `${t.id}.wav`), flac = path.join(HQ, `${t.id}.flac`); fs.writeFileSync(wav, result);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-ar', String(sr), '-c:a', 'flac', '-compression_level', '8', flac]); fs.unlinkSync(wav);
    const { prompt, ...spec } = t, an = measure(flac, spec.bpm), fails = gate(an, spec), meta = { ...spec, measured: measured(an), gate: fails.length ? fails : 'pass', prompt: sent };   // what was really sent; library.mjs moves on
    const reject = spec.beatless ? fails.length > 0 : offGrid(fails) || Math.abs(an.bpm / want(spec) - 1) > 0.04, dir = reject ? rej : CRATE_DIR;
    if (reject) meta.reason = `rejected: ${fails.join('; ')}`;
    else if (fails.length) Object.assign(meta, { lanes: {}, retag: `failed as ${spec.sub} (${fails.join('; ')}); "A mix" only until retagged`, asked_lanes: spec.lanes });
    fs.writeFileSync(path.join(dir, `${t.id}.json`), JSON.stringify(meta)); fs.renameSync(flac, path.join(dir, `${t.id}.flac`));   // sidecar first: the server lists audio
    const row = { id: t.id, sub: t.sub, gate: meta.gate, filed: reject ? 'rejected' : fails.length ? 'A mix only' : 'crate', min: +(an.dur / 60).toFixed(2), bpm: an.bpm, groove: an.groove, sig: an.sig, cost: SONG };
    log(JSON.stringify(row)); return row;
  };
  await Promise.all([0, 1, 2].map(async () => { for (let t; (t = todo.shift());) out.push(await one(t).catch(e => { const r = { id: t.id, error: e.message }; log(JSON.stringify(r)); return r; })); }));
  return out;
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'make') { await make(rest); console.log('spent overall', openLedger(LEDGER).spent.toFixed(2), 'crate', openLedger(LEDGER).spentOn('crate').toFixed(2)); }
  else if (cmd === 'selftest') {
    const an = (bpm, groove, bass, swing = 50, brk = 0, pulse = 8) => ({ bpm, groove, grid: [], sig: { bass, swing, brk, pulse } });
    assert.deepEqual(gate(an(142, 16, [1, 0.16, 0.52, 0.73]), { sub: 'driving-psy', bpm: 142 }), []);   // mantra
    assert.equal(gate(an(140, 16, [1, 0.25, 0.47, 0.47]), { sub: 'driving-psy', bpm: 140 }).length, 1);   // sunrise-ritual: weak roll
    assert.equal(gate(an(139, 0, [1, 0.43, 0.31, 0.31]), { sub: 'driving-psy', bpm: 142 }).length, 3);   // tempo, no intro, no roll
    assert.deepEqual(gate(an(138, 16, [1, 0.24, 1.14, 0.86], 50, 16), { sub: 'uplifting', bpm: 138 }), []);   // northern-light, with a break
    assert.match(gate(an(138, 16, [1, 0.24, 1.14, 0.86], 50, 4), { sub: 'uplifting', bpm: 138 })[0], /break/);
    assert.match(gate(an(126, 8, [1, 0.2, 0.46, 0.47], 50), { sub: 'tech-house', bpm: 126 })[0], /swing/);
    assert.deepEqual(gate(an(174, 16, [1, 0.5, 0.5, 0.5]), { sub: 'half-time', bpm: 87 }), []);
    assert.deepEqual(gate(an(120, 0, [1, 1, 1, 1], 50, 0, 1.8), { sub: 'ambient', beatless: true }), []);
    assert.equal(gate(an(120, 0, [1, 1, 1, 1], 50, 0, 2.5), { sub: 'ambient', beatless: true }).length, 1);
    const kicks = at => { const x = new Float32Array(100 * sr); for (const t of at) for (let i = 0, k = Math.round(t * sr); i < 0.15 * sr && k + i < x.length; i++) x[k + i] += 0.6 * Math.sin(2 * Math.PI * 60 * i / sr) * Math.exp(-i / (0.04 * sr)) + (i < 150 ? 0.3 * Math.sin(2 * Math.PI * 3000 * i / sr) : 0); return x; };
    const beats = (bpm, t0, t1) => Array.from({ length: Math.ceil((t1 - t0) * bpm / 60) }, (_, i) => t0 + i * 60 / bpm), check = at => { const x = kicks(at); return grid(x, x, analyse([x], sr, 140)); };
    assert.deepEqual(check(beats(140, 0.2, 100)), []);
    assert.match(check([...beats(140, 0.2, 60), ...beats(120, 60.2, 100)])[0], /reads .* BPM at 75-100 s/);   // sun-garden, red-earth (without hats, 120 can read as its multiple 160)
    assert.match(check(beats(140, 0.2, 100).map((t, i) => t + (i < 16 ? 0.016 : 0))).join(), /^grid: kicks 1[4-7] ms off in bars 0-3$/);   // crowd-totem, foundry
    const creep = ms => { const x = kicks(beats(140, 0.2, 100).map(t => t + ms / 1000 * t / 100)); return drift(x, x, { bpm: 140, first: 0.2, phrase: 0, bars: 58 }); };
    assert.ok(creep(0) <= 1 && creep(8) > 4, `steady ${creep(0)} ms, creeping ${creep(8)} ms`);
    console.log('gate, grid and drift selftest ok');
  } else {
    const dir = path.resolve(cmd || CRATE_DIR), metas = [];
    for (const f of fs.readdirSync(dir).filter(f => AUDIO.test(f)).sort()) {
      const id = f.replace(AUDIO, ''), side = path.join(dir, `${id}.json`), meta = fs.existsSync(side) ? JSON.parse(fs.readFileSync(side, 'utf8')) : {};
      const t = Date.now(), an = measure(path.join(dir, f), meta.bpm), ms = Date.now() - t;
      const g = meta.sub ? gate(an, meta) : null; meta.measured = measured(an); if (g) meta.gate = g.length ? g : 'pass';
      fs.writeFileSync(side, JSON.stringify(meta)); metas.push(meta);
      console.log(id.padEnd(18), String(meta.sub || meta.genre || '?').padEnd(19), 'asked', String(meta.bpm || '-').padStart(3), 'measured', an.bpm.toFixed(3).padStart(8), 'first', an.first.toFixed(3), 'bars', String(an.bars).padStart(3), 'phrase', an.phrase, 'groove', String(an.groove).padStart(3), 'key', an.key.camelot.padStart(3), 'bass', an.sig.bass.slice(1).join('/').padEnd(14), 'swing', an.sig.swing, 'pulse', String(an.sig.pulse).padStart(4), 'brk', String(an.sig.brk).padStart(2), `${(an.dur / 60).toFixed(2)} min`, JSON.stringify(meta.gate ?? '-'), `${ms} ms`);
    }
    const off = metas.filter(m => Array.isArray(m.gate) && offGrid(m.gate)); if (off.length) { console.log('NO SINGLE GRID, move to crate-hq/rejected/ or repair:', off.map(m => m.id).join(', ')); process.exitCode = 1; }
    console.log('unique minutes per lane (core+edge / gated, records):', Object.entries(minutes(metas)).map(([k, o]) => `${k} ${o.open} / ${o.gated} (${o.n})`).join(', '));
  }
}
