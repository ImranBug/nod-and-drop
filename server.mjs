// The local server of Nod & Drop: the page, the records, the stored sets, and Astra with its key and budget (off unless the listener turns it on).
// Run: npm start  ->  http://localhost:5310
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream';
import { openLedger, astraCost, astraEstimate, CAP, BUDGETS } from './ledger.mjs';
import { MODEL, djSystem, DJ_SCHEMA } from './astra.mjs';
import { feedbackLine } from './public/dj-taste.js';
import { crateList, CRATE_DIR } from './crate.mjs';

const ROOT = import.meta.dirname, PORT = +process.env.PORT || 5310;
const DATA = process.env.DATA_DIR || ROOT, SESSIONS = path.join(DATA, 'sessions');   // DATA_DIR is for tests only
fs.mkdirSync(SESSIONS, { recursive: true });
const ledger = openLedger(path.join(DATA, 'ledger.jsonl'));
const ASTRA = process.env.ASTRA === '1';                                             // off: no paid call can be made, whatever a page asks for
const MAX_OUT = 2000, EFFORT = process.env.ASTRA_EFFORT || 'low';
const KEYS = process.env.KEYS_FILE || path.join(ROOT, '.env');
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

// ---------- Astra, the one paid API ----------
// Read only when a paid call is about to be made, and only this one name: free mode needs no key.
function openaiKey() {
  let key; try { key = fs.readFileSync(KEYS, 'utf8').match(/^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*["']?([^"'\s]+)/m)?.[1]; } catch (e) { console.error('keys file:', e.message); }
  if (!key) throw fail(503, 'Astra needs an OpenAI key, and none was found. Free mode works without it.', { unbilled: true });
  return key;
}
async function post(url, headers, body, ms) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })
    .catch(e => { console.error('Astra:', e); throw fail(502, 'Astra did not answer.'); });   // may have been billed, so not marked unbilled
  if (!r.ok) { console.error('Astra:', r.status, (await r.text().catch(() => '')).slice(0, 500)); throw fail(502, `Astra did not answer (error ${r.status}).`, { unbilled: true }); }
  return r.json();
}

async function astra({ system, content, schema, name, meta }) {
  const chars = system.length + JSON.stringify(schema).length + content.reduce((s, c) => s + (c.text?.length || 0), 0);
  const estIn = Math.ceil(chars / 3);
  const { result, cost, usage } = await ledger.paid(astraEstimate(estIn, MAX_OUT), { api: MODEL, est_input: estIn, ...meta }, async () => {
    const j = await post('https://api.openai.com/v1/responses', { Authorization: `Bearer ${openaiKey()}` }, {
      model: MODEL, store: false, max_output_tokens: MAX_OUT, reasoning: { effort: EFFORT },
      prompt_cache_options: { mode: 'explicit' },   // cache only the fixed instructions
      text: { format: { type: 'json_schema', name, strict: true, schema } },
      input: [
        { role: 'developer', content: [{ type: 'input_text', text: system, prompt_cache_breakpoint: { mode: 'explicit' } }] },
        { role: 'user', content },
      ],
    }, 240_000);
    return { cost: astraCost(j.usage), usage: j.usage, result: j };
  });
  const out = result.output.filter(o => o.type === 'message').flatMap(o => o.content);
  const refusal = out.find(c => c.type === 'refusal');
  if (refusal) throw fail(502, 'Astra declined to answer.');
  if (result.status !== 'completed') throw fail(502, `Astra stopped early (${result.incomplete_details?.reason || result.status})`);
  return { read: JSON.parse(out.find(c => c.type === 'output_text').text), cost, usage };
}

// ---------- sessions ----------
const idOk = id => /^\d{8}-\d{6}-[0-9a-f]{4}$/.test(id), dirOf = id => { if (!idOk(id)) throw fail(400, 'bad session id'); return path.join(SESSIONS, id); };
const load = id => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(id), 'session.json'), 'utf8')); } catch (e) { throw e.status ? e : fail(404, 'no such session'); } };
const save = s => { const f = path.join(dirOf(s.id), 'session.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(s)); fs.renameSync(f + '.tmp', f); };
const change = (id, fn) => { const s = load(id), r = fn(s); save(s); return r; };       // load-edit-save with no await inside, so edits never collide

// ---------- the AI DJ ----------
// The browser plays the set and sends one line per 8 bars: the knobs, the face numbers and any keys pressed.
// Astra reads them in the background and answers with readings, knob preferences and DJ moves.
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x), MAX_SEG = 5000;   // 5000 x 8 bars: about 20 hours
function djAdd(id, b) {
  const segs = b.segments, okSeg = x => isObj(x) && Number.isInteger(x.seg) && x.seg >= 0 && x.seg < MAX_SEG && ['string', 'undefined'].includes(typeof x.record) && (x.face == null || isObj(x.face));
  if (!Array.isArray(segs) || !Array.isArray(b.presses) || !segs.every(okSeg) || !b.presses.every(p => isObj(p) && typeof p.key === 'string')) throw fail(400, 'bad set data');
  change(id, s => { for (const x of segs) s.segments[x.seg] = x; s.presses.push(...b.presses.slice(0, 200)); s.version++; });
}
// Slimmer segments: knobs only where the record changes, the brain's reading only on the newest `brains`.
const slim = (segs, brains) => segs.map((x, i) => { const y = { ...x }; if (i && segs[i - 1].record === x.record) delete y.knobs; if (i < segs.length - brains) delete y.brain; return y; });
// Kept small to keep it cheap: a 5-line summary, the last 12 segments and only the presses since the last call.
async function djThink(id) {
  const s = load(id), prev = s.log.at(-1), last = prev?.upto ?? -1, segs = s.segments.filter(Boolean), upto = segs.at(-1)?.seg ?? -1, pn = s.presses.length;
  if (upto <= last) return null;
  const count = k => s.presses.filter(p => p.key === k).length, heard = {}, lastKey = s.presses.findLast(p => /^(UP|NEXT|DOWN|SKIP)$/.test(p.key));
  for (const x of segs) { const g = x.record?.match(/\(([^,]+),/)?.[1]; if (g) heard[g] = (heard[g] || 0) + 1; }
  const lines = slim(segs.slice(-12), 4).map(x => JSON.stringify({ ...x, new: x.seg > last || undefined }));
  const text = `SUMMARY
Set so far: ${segs.length} segments of 8 bars (about ${Math.round(segs.length / 4)} min).
Keys so far: ${['UP', 'NEXT', 'DOWN', 'SKIP', 'DESK', 'BRAIN'].map(k => `${k} ${count(k)}`).join(', ')}.
Styles heard, in segments: ${Object.entries(heard).sort((a, b) => b[1] - a[1]).map(([g, n]) => `${g} ${n}`).join(', ') || 'none yet'}.
Last key: ${lastKey ? `${lastKey.key} at ${lastKey.at} on ${lastKey.record}` : 'none yet'}.
Your last move: ${JSON.stringify(prev?.read.move ?? null)}

THE LAST 12 SEGMENTS, oldest first. "new" marks segments since your last call.
${lines.join('\n')}

KEY PRESSES SINCE YOUR LAST CALL:
${JSON.stringify(s.presses.slice(prev?.presses ?? 0))}

YOUR LAST HYPOTHESES:
${JSON.stringify(s.hypotheses)}`;
  const { read, cost, usage } = await astra({ system: djSystem(s.persona), schema: DJ_SCHEMA, name: 'dj_read', content: [{ type: 'input_text', text }], meta: { session: id, budget: 'dj', upto } });
  change(id, s => { s.hypotheses = read.hypotheses; s.log.push({ at: new Date().toISOString(), upto, presses: pn, read, usage, cost }); s.astra_cost = (s.astra_cost || 0) + cost; s.version++; });
  return read;
}
const newId = () => { const t = new Date(), p = x => String(x).padStart(2, '0'); return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}-${randomBytes(2).toString('hex')}`; };


// ---------- http ----------
const busy = new Set();
const once = async (key, fn) => { if (busy.has(key)) throw fail(409, 'Already working on that'); busy.add(key); try { return await fn(); } finally { busy.delete(key); } };
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml' };
const body = (req, max) => new Promise((ok, no) => {
  if (+req.headers['content-length'] > max) return no(fail(413, 'too large'));               // answer before reading, so the 413 reaches the page
  const a = []; let n = 0; req.on('data', c => { n += c.length; if (n > max) { no(fail(413, 'too large')); req.destroy(); } else a.push(c); }).on('end', () => ok(Buffer.concat(a))).on('error', no);
});
const json = async (req, max) => { let b; try { b = JSON.parse(String(await body(req, max)) || '{}'); } catch (e) { throw e.status ? e : fail(400, 'bad JSON'); } if (!isObj(b)) throw fail(400, 'bad JSON'); return b; };
// Goes out with every answer, errors too, so it must never throw: an unreadable ledger only leaves the money out.
function status() {
  const keys = { openai: ASTRA && fs.existsSync(KEYS) };
  try { return { spent: ledger.spent, cap: CAP, dj: { spent: ledger.spentOn('dj'), cap: BUDGETS.dj }, keys }; } catch (e) { console.error('ledger:', e.message); return { keys }; }
}


// The browser may keep a copy of anything here but asks every time whether it is still the same (no-cache + ETag).
function sendFile(req, res, base, rel) {
  if (!/^(GET|HEAD)$/.test(req.method)) throw fail(405, 'GET only');
  const f = path.resolve(base, rel), st = f.startsWith(path.resolve(base) + path.sep) && fs.statSync(f, { throwIfNoEntry: false }); if (!st || !st.isFile()) throw fail(404, 'not found');
  const etag = `"${st.size}-${st.mtimeMs}"`, keep = { ETag: etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === etag) return res.writeHead(304, keep).end();
  const fd = fs.openSync(f);                                                                  // here, so a file that can't be opened is an ordinary error
  res.writeHead(200, { ...keep, 'Content-Type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' });
  pipeline(fs.createReadStream(f, { fd }), res, () => {});                                    // closes the file also when the browser goes away
}

// The DJ brain's memory: one file of numbers (network weights and past examples), never pictures. The page is a trust
// boundary, so a save must be small, have the right shape, and hold nothing but finite numbers and short feature names.
const BRAIN = path.join(DATA, 'brain', 'brain.json');
const numbersOnly = v => v === null || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'object' && Object.values(v).every(numbersOnly));
async function brain(req, m) {
  if (m === 'GET') { try { return { brain: JSON.parse(fs.readFileSync(BRAIN, 'utf8')) }; } catch { return { brain: null }; } }
  if (m === 'DELETE') { fs.rmSync(BRAIN, { force: true }); return { deleted: true }; }
  if (m !== 'PUT') throw fail(405, 'GET, PUT or DELETE');
  const b = await json(req, 3e6);
  let ok = false;
  try {   // a deeply nested body could overflow the stack in numbersOnly: that is bad data too
    ok = Number.isInteger(b.version)
      && Array.isArray(b.features) && b.features.length <= 100 && b.features.every(f => typeof f === 'string' && /^[a-z0-9_]{1,24}$/.test(f))
      && Array.isArray(b.buffer) && b.buffer.length <= 2000 && numbersOnly({ ...b, features: null })
      && [b.w1, b.b1, b.w2, b.b2, b.norm?.n, b.norm?.mean, b.norm?.m2].every(Array.isArray)    // arrays where the brain expects arrays
      && b.buffer.every(e => Array.isArray(e?.x) && e.x.length === b.features.length && Array.isArray(e.y) && e.y.length === 2);
  } catch { /* stays false */ }
  if (!ok) throw fail(400, 'bad brain data');
  fs.mkdirSync(path.dirname(BRAIN), { recursive: true });
  fs.writeFileSync(BRAIN + '.tmp', JSON.stringify(b)); fs.renameSync(BRAIN + '.tmp', BRAIN);
  return { ok: true };
}

async function api(req, parts) {
  const [kind, id, a, b] = parts, m = req.method;
  if (kind === 'status') return status();
  if (kind === 'crate') return crateList();
  // The stored sets. Sessions of the old eye lab (no segments) are listed as 'lab' and can still be read and deleted.
  if (kind === 'sessions') return fs.readdirSync(SESSIONS).filter(x => /^\d{8}-\d{6}-/.test(x)).sort().reverse().flatMap(x => { try { const s = load(x); return [{ id: x, kind: s.kind || 'lab', pieces: s.segments?.filter(Boolean).length ?? 0 }]; } catch { return []; } });
  if (kind === 'dj' && m === 'POST') {
    if (!id) {   // persona: the DJ's name, for one line of Astra's instructions only
      const b = await json(req, 1e4), persona = typeof b.persona === 'string' ? b.persona.replace(/[^\p{L} .'-]/gu, '').slice(0, 40) || null : null;
      const s = { id: newId(), kind: 'dj', created: new Date().toISOString(), version: 0, persona, segments: [], presses: [], hypotheses: [], log: [] }; fs.mkdirSync(dirOf(s.id), { recursive: true }); save(s); return s;
    }
    if (load(id).kind !== 'dj') throw fail(400, 'not a DJ set');
    if (a === 'report') { const b = await json(req, 5e6); djAdd(id, b); return ASTRA && b.ask && !busy.has(id) ? { read: await once(id, () => djThink(id)), ...status() } : { read: null, ...status() }; }
  }
  if (kind === 'brain') return brain(req, m);
  // The end-of-set card: one whitelisted line per submit (dj-taste.js feedbackLine), no face numbers. set: a mark given again counts instead of the one before.
  if (kind === 'feedback' && m === 'POST') { const b = await json(req, 1e4); fs.appendFileSync(path.join(DATA, 'feedback.jsonl'), JSON.stringify({ ...feedbackLine(b), ...(typeof b.set === 'string' && idOk(b.set) && { set: b.set }) }) + '\n'); return { ok: true }; }
  if (kind !== 'session') throw fail(404, 'not found');
  if (a) throw fail(404, 'not found');
  if (m === 'DELETE') { fs.rmSync(dirOf(id), { recursive: true, force: true }); return { deleted: id }; }
  if (m === 'GET') return { ...load(id), ...status() };
  throw fail(405, 'GET or DELETE');
}

http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, async (req, res) => {   // cookies of every app on localhost arrive here: 16 KB leaves room for them
  try {
    // Local only: refuse other hosts (DNS rebinding) and other sites' pages posting here to spend money.
    // Requests without an Origin (audio, images, no-cors fetches) say where they come from in Sec-Fetch-Site; a link to the page is fine.
    const host = req.headers.host || '', origin = req.headers.origin, site = req.headers['sec-fetch-site'], link = req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate';
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || (origin && origin !== `http://${host}`) || (site && site !== 'same-origin' && site !== 'none' && !link)) throw fail(403, 'local use only');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Cross-origin isolated (everything here is same-origin), so the DJ's decks can share decoded audio with the player worklet
    // as a SharedArrayBuffer instead of copying ~100 MB into it on the audio thread at every deck start (dj-sound.js).
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    let p; try { p = decodeURIComponent(new URL(req.url, `http://${host}`).pathname); } catch { /* bad percent code */ }
    if (!p || p.includes('\0')) throw fail(400, 'bad address');
    if (p.startsWith('/api/')) { const out = JSON.stringify(await api(req, p.slice(5).split('/').filter(Boolean))); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(out); }
    if (p.startsWith('/crate/')) return sendFile(req, res, CRATE_DIR, p.slice(7));
    if (p.startsWith('/mediapipe/')) return sendFile(req, res, path.join(ROOT, 'node_modules/@mediapipe/tasks-vision'), p.slice(11));
    sendFile(req, res, path.join(ROOT, 'public'), p === '/' ? 'dj.html' : p.slice(1));
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.status ? e.message : 'Something went wrong. The details are in the window where the app was started.', ...status() }));
  }
}).on('error', e => {
  if (e.code !== 'EADDRINUSE') throw e; console.error(`Nod & Drop is already running, or another program uses port ${PORT}: open http://localhost:${PORT}`); process.exit(1);
}).listen(PORT, '127.0.0.1', () => console.log(`Nod & Drop: http://localhost:${PORT}  (spent $${status().spent?.toFixed(2) ?? '?'} of $${CAP})`));
