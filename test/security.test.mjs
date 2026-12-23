// Attacks a copy of the server (its own folder, made-up records, no keys, stubbed Astra) the way a broken file, a broken page or another website would.
import test, { before, after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
const ROOT = path.join(import.meta.dirname, '..'), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-sec-')), CRATE = path.join(DIR, 'crate'); let port, child, log = '';
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// node:http and not fetch: fetch won't send a raw path, a foreign Host or Sec-Fetch headers
const ask = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port, path: url, method, headers: { Host: `localhost:${port}`, ...headers } }, res => { let text = ''; res.setEncoding('utf8').on('data', d => { text += d; }).on('end', () => ok({ status: res.statusCode, headers: res.headers, text, get json() { return JSON.parse(text); } })); });
  r.on('error', no).end(body && JSON.stringify(body));
});
const alive = async () => { assert.equal(child.exitCode, null, log); assert.equal((await ask('/api/status')).status, 200); }, clean = r => assert.ok(!/\/(Users|private|var|tmp|home)\/|ENOENT|EACCES|SyntaxError/.test(r.text), `no paths or internals: ${r.text.slice(0, 200)}`);

before(async () => {
  for (const f of ['server.mjs', 'crate.mjs', 'ledger.mjs', 'astra.mjs', 'package.json']) fs.copyFileSync(path.join(ROOT, f), path.join(DIR, f));
  fs.cpSync(path.join(ROOT, 'public'), path.join(DIR, 'public'), { recursive: true, filter: f => !/\.task$|\/samples$/.test(f) }); fs.mkdirSync(CRATE); fs.mkdirSync(path.join(DIR, 'crate-evil')); fs.writeFileSync(path.join(DIR, 'crate-evil/x.mp3'), 'secret');
  fs.writeFileSync(path.join(CRATE, 'Good - One.mp3'), Buffer.alloc(2e7)); fs.writeFileSync(path.join(CRATE, 'Good - One.json'), '{"title":"One","genre":"Techno"}');
  fs.writeFileSync(path.join(CRATE, 'broken.mp3'), 'x'); fs.writeFileSync(path.join(CRATE, 'broken.json'), '{"title": "x",'); fs.writeFileSync(path.join(CRATE, 'locked.mp3'), 'x'); fs.chmodSync(path.join(CRATE, 'locked.mp3'), 0);
  const lab = path.join(DIR, 'sessions/20261217-193614-fb25'); fs.mkdirSync(lab, { recursive: true }); fs.writeFileSync(path.join(lab, 'session.json'), '{"id":"20261217-193614-fb25","plays":[{"n":1}],"queue":[]}'); fs.writeFileSync(path.join(lab, 'eyes.webm'), 'x');
  port = await freePort(); child = spawn(process.execPath, ['--import', path.join(ROOT, 'test/stub-apis.mjs'), 'server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(port), DATA_DIR: DIR } });
  child.stderr.on('data', d => { log += d; }); await new Promise((ok, no) => { child.stdout.on('data', d => /localhost:\d+/.test(d) && ok()); child.on('exit', c => no(new Error(`exited ${c}: ${log}`))); });
});
after(() => { child?.kill(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('the DJ is the front door', async () => { const [a, b] = [await ask('/'), await ask('/dj.html')]; assert.equal(a.status, 200); assert.match(a.text, /dj\.js/); assert.equal(a.text, b.text); });
test('other hosts, other origins and other sites are refused; a link to the page works', async () => {
  for (const Host of ['evil.example', 'localhost', `localhost:${port}@evil`]) assert.equal((await ask('/api/status', { headers: { Host } })).status, 403, Host);
  for (const Origin of ['https://evil.example', 'null', 'http://localhost:1']) assert.equal((await ask('/api/dj', { method: 'POST', headers: { Origin }, body: {} })).status, 403, Origin);
  const from = (site, mode, method) => ask('/crate/Good%20-%20One.json', { method, headers: { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': mode } }).then(r => r.status);
  for (const site of ['cross-site', 'same-site']) { assert.equal(await from(site, 'no-cors'), 403); assert.equal(await from(site, 'navigate', 'POST'), 403); assert.equal(await from(site, 'navigate'), 200); }
  assert.equal(await from('same-origin', 'cors'), 200); assert.equal(await from('none', 'navigate'), 200);
});
test('no path leads out of the folders, and a bad one is a 400', async () => {
  for (const p of ['/../server.mjs', '/%2e%2e/server.mjs', '/%2e%2e%2fserver.mjs', '/crate/..%2fledger.mjs', '/crate/..%2fcrate-evil%2fx.mp3', '/%252e%252e/server.mjs', '//etc/passwd', '/crate/%2fetc%2fpasswd', '/sessions/20261217-193614-fb25/eyes.webm', '/library/pop.mp3', '/crate/', '/api/session/..%2f..', '/api/nothing']) { const r = await ask(p); assert.equal(r.status, 404, p); clean(r); }
  for (const p of ['/%00', '/crate/a%00.mp3', '/api/session/%00', '/%E0%A4%A', '/%']) { const r = await ask(p); assert.equal(r.status, 400, p); clean(r); }
});
test('a broken sidecar costs that record its details, not the whole crate, and the log names it', async () => {
  const r = await ask('/api/crate'), st = fs.statSync(path.join(CRATE, 'Good - One.mp3')); assert.equal(r.status, 200); assert.deepEqual(r.json.map(t => t.id), ['Good - One', 'broken', 'locked']); assert.match(log, /broken\.json/);
  assert.equal(r.json[0].size, st.size); assert.equal(r.json[0].mtimeMs, st.mtimeMs);
});
test('an unreadable record or ledger is an error message, not the end of the server', async () => {
  const r = await ask('/crate/locked.mp3'); assert.equal(r.status, 500); assert.equal(r.headers.etag, undefined); clean(r); await alive();
  const f = path.join(DIR, 'ledger.jsonl'); fs.writeFileSync(f, ''); fs.chmodSync(f, 0); const s = await ask('/api/status'); assert.equal(s.status, 200); assert.equal(s.json.dj, undefined); assert.equal((await ask('/nope')).status, 404); fs.rmSync(f); await alive();
});
test('downloads that are broken off leave no open files', async () => {
  const one = () => new Promise(ok => { const r = http.get({ host: '127.0.0.1', port, path: '/crate/Good%20-%20One.mp3', headers: { Host: `localhost:${port}` }, agent: false }, res => res.once('data', () => { r.destroy(); ok(); })); r.on('error', () => {}); });
  for (let i = 0; i < 40; i++) await one(); await new Promise(r => setTimeout(r, 500)); await alive();
  assert.equal(execFileSync('lsof', ['-p', String(child.pid)], { encoding: 'utf8' }).split('\n').filter(l => l.includes('Good - One.mp3')).length, 0);
});
test('a record the browser already has is not sent again, a changed one is', async () => {
  const url = '/crate/Good%20-%20One.json', a = await ask(url), again = () => ask(url, { headers: { 'If-None-Match': a.headers.etag } }); assert.equal(a.headers['cache-control'], 'no-cache');
  const b = await again(); assert.equal(b.status, 304); assert.equal(b.text, ''); fs.writeFileSync(path.join(CRATE, 'Good - One.json'), '{"title":"Two","genre":"Techno"}'); assert.equal((await again()).status, 200);
});
test('a set takes only sane reports', async () => {
  const set = (await ask('/api/dj', { method: 'POST', body: { persona: 5 } })).json, send = b => ask(`/api/dj/${set.id}/report`, { method: 'POST', body: b }), seg = { seg: 0, record: 'A (Techno, 130 BPM)', face: null, keys: [] };
  assert.equal((await send({ segments: [seg], presses: [{ key: 'UP' }] })).status, 200);
  for (const b of [{ segments: [{ ...seg, seg: 4e9 }] }, { segments: [{ ...seg, seg: -1 }] }, { segments: [{ ...seg, seg: '1' }] }, { segments: [null] }, { segments: [{ ...seg, record: 5 }] }, { segments: [{ ...seg, face: 'x' }] }, { segments: 'x' }, { presses: [null] }, { presses: [{ key: {} }] }].map(b => ({ segments: [], presses: [], ...b })).concat([[], null, {}])) { const r = await send(b); assert.equal(r.status, 400, JSON.stringify(b)); clean(r); }
  const back = (await ask(`/api/session/${set.id}`)).json; assert.equal(back.segments.length, 1); assert.equal(back.presses.length, 1);
});
test('Astra is off: a page that asks gets no reading and no paid call is made; sessions of the old lab are listed, read and deleted, and its routes are gone', async () => {
  const set = (await ask('/api/dj', { method: 'POST', body: {} })).json, segments = Array.from({ length: 8 }, (_, seg) => ({ seg, record: 'A (Techno, 130 BPM)', face: null, keys: [] })), r = await ask(`/api/dj/${set.id}/report`, { method: 'POST', body: { segments, presses: [], ask: true } });
  assert.equal(r.status, 200, r.text.slice(0, 300)); assert.equal(r.json.read, null); assert.equal(r.json.keys.openai, false); assert.doesNotMatch(log, /ASTRA/);  const id = '20261217-193614-fb25', list = (await ask('/api/sessions')).json; assert.equal(list.find(s => s.id === id).kind, 'lab'); assert.equal(list.find(s => s.id === set.id).pieces, 8);
  assert.equal((await ask(`/api/session/${id}`)).status, 200); for (const p of ['next', 'finish', 'light', 'p1/heard']) assert.equal((await ask(`/api/session/${id}/${p}`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await ask(`/api/session/${id}`, { method: 'DELETE' })).status, 200); assert.ok(!(await ask('/api/sessions')).json.some(s => s.id === id)); await alive();
});
test('a mark keeps the id of its set, so that a corrected one counts; anything else in its place is dropped', async () => {
  const id = '20261222-120000-ab12'; for (const set of [id, [id], '../x', 7, null]) assert.equal((await ask('/api/feedback', { method: 'POST', body: { vibe: 4, set } })).status, 200);
  assert.deepEqual(fs.readFileSync(path.join(DIR, 'feedback.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).set), [id, undefined, undefined, undefined, undefined]);
});
test('started twice, the second one says so and stops, without a stack trace', async () => {
  const two = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(port), DATA_DIR: DIR } }); let said = ''; two.stderr.on('data', d => { said += d; });
  assert.equal(await new Promise(ok => two.on('close', ok)), 1); assert.match(said, /already running.*http:\/\/localhost:/); assert.doesNotMatch(said, /\n\s+at /); await alive();
});
