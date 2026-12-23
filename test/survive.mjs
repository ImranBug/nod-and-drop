// Sets that go wrong, played for real in a headless Chrome: npm run survive [part of a name ...]. About 8 minutes for all of them, 3 at a time.
// Each one has its own page on a stub server (free port, empty data folder) and a crate of short clips cut here from crate/ with ffmpeg. A
// tap on the master measures every silence by the wall clock. It fails on more than 3 s of silence that nobody asked for, on any page error,
// and when the set does not end up where it should.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import http from 'node:http'; import assert from 'node:assert/strict'; import { spawn, execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(import.meta.dirname, '..'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-survive-')), MOST = 3000, wait = ms => new Promise(r => setTimeout(r, ms));

const all = fs.readdirSync(path.join(ROOT, 'crate')), src = all.filter(f => f.endsWith('.json')).map(f => ({ ...JSON.parse(fs.readFileSync(path.join(ROOT, 'crate', f))), id: f.slice(0, -5) }))
  .filter(t => t.measured?.bars > 120 && !t.beatless && Math.abs(t.measured.bpm - 128) <= 6).slice(0, 8).map(t => ({ ...t, file: all.find(f => !f.endsWith('.json') && f.startsWith(`${t.id}.`)) })).filter(t => t.file);
const clips = src.map((t, i) => {                                          // 40 bars each, from the middle of the record
  const bpm = t.measured.bpm, bar = 240 / bpm; execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t.measured.first + 32 * bar), '-t', String(40 * bar), '-i', path.join(ROOT, 'crate', t.file), '-b:a', '192k', path.join(TMP, `clip${i}.mp3`)]);
  return { id: `clip${i}`, title: `Clip ${i}`, genre: t.genre, lanes: t.lanes, energy: t.energy ?? 5, bpm, measured: { bpm }, url: `/crate/clip${i}.mp3` };
});
const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
// Two sets from before: one of the old eye lab, and one whose records are gone but which has a text by Astra.
const before = (id, s) => { const d = path.join(TMP, 'data', 'sessions', id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'session.json'), JSON.stringify({ id, ...s })); };
before('20261201-200000-aaaa', { plays: [{ eyes: {} }] }); before('20261202-200000-bbbb', { kind: 'dj', presses: [], segments: Array.from({ length: 8 }, (_, seg) => ({ seg, record: 'Gone (Techno, 130.0 BPM, key 8A)' })), profile: { headline: 'You like it deep', summary: 'And long.' } });
const server = spawn(process.execPath, ['--import', './test/stub-apis.mjs', 'server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: port, DATA_DIR: path.join(TMP, 'data') }, stdio: 'ignore' });
const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor {
  process([i]) { let p = 0; for (const c of i) for (const v of c) p = Math.max(p, Math.abs(v)); const now = Date.now();
    if (p > 0.002) { if (this.loud && now - this.loud > 300) this.port.postMessage({ from: this.loud, to: now }); if (!this.loud || now - (this.sent || 0) > 200) this.port.postMessage({ loud: this.sent = now }); this.loud = now; } return true; } });`;
// serve(n, route): what happens to the n-th record that is asked for; true means that it did something else than send the clip.
async function open(serve = () => false) {                                 // (bypassCSP: for the tap's blob)
  const context = await browser.newContext({ viewport: { width: 800, height: 500 }, bypassCSP: true }), page = await context.newPage(), errors = [], w = { page, errors, away: false, asked: [] };
  page.on('pageerror', e => errors.push(e.stack)); page.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.route('**/*', async route => {
    const p = new URL(route.request().url()).pathname; if (w.away) return route.abort('connectionrefused');
    if (p === '/api/crate') return route.fulfill({ json: clips });
    if (!p.startsWith('/crate/')) return route.continue(); w.asked.push(p); if (await serve(w.asked.length, route)) return; await route.fulfill({ path: path.join(TMP, path.basename(p)) }).catch(() => {});
  });
  await page.addInitScript(TAP => {
    const set = MediaSession.prototype.setActionHandler; window.__media = {}; MediaSession.prototype.setActionHandler = function (k, f) { __media[k] = f; return set.call(this, k, f); };
    localStorage.mtlTaste ??= '{"v":1}'; const q = window.__quiet = { gaps: [], loud: 0 };
    const t = setInterval(async () => { const e = window.__mtl?.eng; if (!e || q.ctx === __mtl.ctx && q.eng === e) return; q.eng = e; q.ctx = __mtl.ctx; await q.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }))); const n = new AudioWorkletNode(q.ctx, 'tap', { numberOfOutputs: 0 }); e.analyser.connect(n); n.port.onmessage = m => (m.data.loud ? (q.loud = m.data.loud) : q.gaps.push(m.data)); }, 20);
  }, TAP);
  await page.goto(`http://127.0.0.1:${port}/dj.html?debug`); await page.waitForSelector('#start'); await page.evaluate(() => { for (const v of ['mix', 'general']) { const i = document.querySelector(`#stylePick [value=${v}], #djPick [value=${v}]`); i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); } });   // the page opens on a DJ by chance; the tests always take the same one
  Object.assign(w, {
    view: () => page.evaluate(() => document.body.dataset.view), text: id => page.textContent(id), eval: (f, a) => page.evaluate(f, a),
    play: async () => { await page.click('#start'); await page.waitForFunction(() => __mtl.set?.state === 'playing' && __quiet.loud, null, { timeout: 60000 }); },
    mixes: () => page.evaluate(() => __mtl.set?.played.length - 1),
    toast: t => page.waitForFunction(t => document.getElementById('toast').textContent.includes(t), t, { timeout: 90000 }),
    // the longest silence so far, the one still on included; asked: [from, to] spans that somebody asked for
    quiet: (asked = []) => page.evaluate(asked => Math.max(0, ...[...__quiet.gaps, { from: __quiet.loud, to: Date.now() }].map(g => g.to - g.from - asked.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, g.to) - Math.max(a, g.from)), 0))), asked),
  });
  return w;
}

const SETS = {
  async 'the arrow back to the DJs'() {                                    // from a set, and while the first record still loads; the next set starts as ever
    const w = await open(), p = w.page; await w.play(); await p.click('#homeBtn'); assert.equal(await w.view(), 'home'); assert.equal(await w.eval(() => __mtl.set), null); assert.ok(await p.isVisible('#djPick'));
    await p.click('#start'); await p.click('#homeBtn'); await wait(3000); assert.equal(await w.view(), 'home'); await w.play(); await wait(2000); assert.equal(await w.view(), 'set'); return w;
  },
  async 'a DJ of one\'s own, with songs'() {                                // made, given songs (two of the files are no good), played, found again after a reload, and deleted
    const w = await open(), p = w.page, song = i => { const t = src[i], bar = 240 / t.measured.bpm, f = path.join(TMP, `0${i + 1} - Mine_${i}.mp3`); execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t.measured.first + 32 * bar), '-t', String(56 * bar), '-i', path.join(ROOT, 'crate', t.file), '-b:a', '192k', f]); return f; };
    const files = [0, 1, 2, 3].map(song), bad = path.join(TMP, 'Notes.mp3'); fs.writeFileSync(bad, 'not a song'); await p.click('.make'); await p.fill('#myName', 'Test <b> DJ'); await p.click('#myPlay label:has(input[value=techno])');
    await p.click('#maker summary:has-text("Their songs")'); await p.setInputFiles('#songFiles', [...files, bad, path.join(TMP, 'clip0.mp3')]); await p.waitForFunction(() => /^Left out/.test(document.getElementById('songSays').textContent), null, { timeout: 90000 });
    assert.equal(await p.locator('#mySongs li').count(), 4); assert.match(await w.text('#songSays'), /Notes: not a sound file.*clip0: too short/); await p.check('#myOnly'); const named = () => p.waitForFunction(() => document.getElementById('heroName').textContent === 'Test b DJ' && !document.querySelector('dialog[open]')); await p.click('#makerSave'); await named();
    const again = async () => { await p.reload(); await p.click('#djPick label:has-text("Test b DJ")'); await named(); }; await again(); await w.play(); await p.waitForFunction(() => __mtl.set.played.length > 2, null, { timeout: 200000 });
    assert.deepEqual(await w.eval(() => [__mtl.set.played.every(x => x.t.dj), __mtl.eng.lead.title.startsWith('Mine'), __mtl.crate.filter(t => t.dj).length]), [true, true, 4]); assert.ok(await w.quiet() < MOST, 'no silence');
    await again(); await p.click('#editDJ'); await p.click('#makerNo'); await named(); await p.click('#editDJ'); await p.click('#makerDelete'); await p.click('#confirmDJ button[value=yes]'); await p.waitForFunction(() => /is gone/.test(document.getElementById('homeMsg').textContent));
    assert.deepEqual(await w.eval(async () => [localStorage.mtlDJs, (await (await import('/dj-mine.js')).allSongs()).length, document.querySelectorAll('#djPick label').length]), ['[]', 0, 10]); await w.play(); await wait(3000); return w;
  },
  async 'finish while the first record loads'() {
    const w = await open(async () => { await wait(2500); return false; }); await w.page.click('#start'); await wait(800); await w.page.click('#noteBtn'); assert.equal(await w.view(), 'home'); await wait(5000);
    assert.equal(await w.eval(() => __quiet.loud), 0, 'nothing plays after a cancel'); await w.play(); await wait(3000); return w;
  },
  async 'the first two records are bad'() {
    const w = await open((n, r) => n === 1 ? r.fulfill({ status: 404, body: '' }).then(() => true) : n === 2 && r.fulfill({ body: 'not a record' }).then(() => true)); await w.play(); await wait(5000);
    assert.equal(await w.eval(() => __mtl.crate.filter(t => t.badUntil > Date.now()).length), 2, 'both marked bad'); const idle = () => w.eval(() => document.body.classList.contains('idle'));
    assert.equal(await idle(), false, 'the buttons can be seen for a while once the music plays'); await wait(8000); assert.equal(await idle(), true, 'and then they go'); return w;
  },
  async 'the first three records are bad'() {
    const w = await open((n, r) => n <= 3 && r.fulfill({ status: 404, body: '' }).then(() => true)); await w.page.click('#start'); await w.page.waitForFunction(() => /Press Play/.test(document.getElementById('homeMsg').textContent), null, { timeout: 30000 });
    w.errors.length = 0; await w.play(); await wait(3000); return w;                                     // (the three are in the console)
  },
  async 'stopped while the second record comes in, and a mark corrected'() {
    const w = await open(); await w.play(); await wait(5000); await w.page.keyboard.press('ArrowRight'); await w.page.waitForFunction(() => __mtl.eng.mixing?.k > 0.6, null, { timeout: 90000, polling: 50 }); const q = await w.quiet(); await w.eval(() => document.getElementById('stopBtn').click());
    assert.match(await w.text('#endSays'), /^2 records/); assert.equal(await w.page.locator('#rateResult li').count(), 2); for (const n of [1, 5]) { await w.page.click(`#marks button:nth-of-type(${n})`); await wait(500); }
    assert.deepEqual(await w.eval(() => [[...document.querySelectorAll('#marks button')].map(b => b.getAttribute('aria-pressed') === 'true'), JSON.parse(localStorage.mtlFeedback).map(x => x.vibe)]), [[false, false, false, false, true], [5]]); return { ...w, quiet: () => q };
  },
  async 'the server is away when the set ends'() {
    const w = await open(); await w.play(); await wait(5000); const id = await w.eval(async () => (await __mtl.set.session).id); w.away = true; await w.page.keyboard.press('ArrowUp'); await wait(18000); const q = await w.quiet();
    await w.eval(() => document.getElementById('stopBtn').click()); await wait(6000); w.away = false; await wait(7000); const s = await w.eval(id => fetch(`/api/session/${id}`).then(r => r.json()), id);
    assert.deepEqual(s.presses.map(p => p.key), ['UP']); assert.ok(s.segments.length >= 1); return { ...w, quiet: () => q };
  },
  async 'two tabs, and sets from before'() {
    const w = await open(), two = await w.page.context().newPage(); await two.goto(`http://127.0.0.1:${port}/dj.html?debug`); await two.waitForFunction(() => window.__mtl?.crate.length);
    await w.eval(() => __mtl.taste.rate({ id: 'x', genre: 'Techno', bpm: 130 }, 1)); await wait(300); await two.evaluate(() => __mtl.taste.rate({ id: 'y', genre: 'House', bpm: 124 }, 1)); assert.deepEqual(await two.evaluate(() => JSON.parse(localStorage.mtlTaste).songs), { x: 1, y: 1 }); await two.close();
    const lab = w.page.locator('#sessions li', { hasText: 'old eye lab' }), old = w.page.locator('#sessions li', { hasText: /^2 Dec/ }); assert.equal(await lab.locator('button').count(), 1, 'an old lab session can only be deleted');
    await lab.locator('button').click(); await w.page.click('#confirmDelete button[value=yes]'); await wait(800); assert.equal(await lab.count(), 0); await old.locator('button').first().click(); await w.page.waitForSelector('#read'); assert.match(await w.text('#read'), /You like it deep/); assert.match(await w.text('#endSays'), /no longer in the crate/); return { ...w, quiet: () => 0 };
  },
  async 'records too short to mix are left out'() {                       // (all but one get 44 bars; the crate here is short too, so it is only left out next to a longer one)
    const w = await open(); await w.play(); await w.page.waitForFunction(() => __mtl.eng.next?.buffer); const id = await w.eval(() => { const { crate, eng } = __mtl, long = crate.find(t => t !== eng.lead && t !== eng.next); for (const t of crate) if (t !== eng.lead && t !== long) t.an = { ...(t.an ?? eng.lead.an), bars: 44 }; return long.id; });
    await w.page.keyboard.press('ArrowRight'); assert.equal(await w.eval(() => __mtl.eng.next.id), id); return w;
  },
  async 'the camera goes away'() {
    const w = await open(); await w.play(); const cam = () => w.eval(() => [__mtl.set.cam, document.getElementById('camState').textContent]); await w.eval(() => document.getElementById('camBtn').click()); await w.page.click('#consent button[value=yes]'); await w.page.waitForFunction(() => __mtl.camera.live && !document.getElementById('video').paused);
    await w.eval(() => document.getElementById('video').srcObject.getVideoTracks()[0].dispatchEvent(new Event('ended'))); assert.deepEqual(await cam(), [false, 'The camera went away. Your keys still work.']);
    // Switched off while it starts: play() then fails, which says nothing about the camera.
    await w.eval(() => { const v = document.getElementById('video'); v.play = () => new Promise((_, no) => { setTimeout(() => no(new DOMException('interrupted', 'AbortError')), 800); }); document.getElementById('camBtn').click(); }); await wait(500); await w.eval(() => document.getElementById('camBtn').click()); await wait(800); assert.deepEqual(await cam(), [false, '']); return w;
  },
  async 'a slow line: the first record takes over 15 s, and the bar says how far it is'() {
    const drip = http.createServer(async (q, r) => { const b = fs.readFileSync(path.join(TMP, path.basename(q.url))), n = Math.ceil(b.length / 40); r.writeHead(200, { 'content-length': b.length, 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' }); for (let i = 0; i < b.length; i += n) { r.write(b.subarray(i, i + n)); await wait(500); } r.end(); }).listen(0, '127.0.0.1');
    await new Promise(r => drip.once('listening', r)); const w = await open((n, r) => n === 1 && r.continue({ url: `http://127.0.0.1:${drip.address().port}/${path.basename(new URL(r.request().url()).pathname)}` }).then(() => true)), bar = () => w.eval(() => document.getElementById('noteBar').value);
    await w.page.click('#start'); await wait(8000); const a = await bar(); await wait(6000); const b = await bar(); assert.ok(a > 0.1 && b > a + 0.15 && b < 1, `${a} then ${b}`); assert.match(await w.text('#noteGot'), /^[\d.]+ of [\d.]+ MB, about \d+ s left$/);
    await w.page.waitForFunction(() => __mtl.set?.state === 'playing' && __quiet.loud, null, { timeout: 60000 }); assert.equal(w.asked[0], await w.eval(() => __mtl.eng.lead.url)); assert.equal(await w.page.isVisible('#note'), false); await wait(3000); drip.close(); return w;
  },
  async 'the next record never answers'() {
    const w = await open(n => n === 2); await w.play(); await wait(100000); assert.ok(await w.mixes() >= 1, 'another record was mixed in'); return w;
  },
  async 'the server is gone for a minute and comes back'() {
    const w = await open(); await w.play(); await wait(8000); w.away = true; await w.page.keyboard.press('ArrowRight'); await w.toast('away'); await wait(60000); w.away = false; await w.toast('back'); const n = w.asked.length;
    for (let i = 0; i < 120 && w.asked.length === n; i++) await wait(1000);
    assert.ok(w.asked.length > n, 'new records again'); assert.equal(await w.eval(() => __mtl.crate.filter(t => t.badUntil).length), 0, 'no record is blamed'); assert.ok(await w.mixes() >= 1); return w;
  },
  async 'the storage is full'() {
    const w = await open(); await w.eval(() => { for (let n = 1 << 20; n >= 1; n >>= 1) try { for (let i = 0; ; i++) localStorage[`full${n}.${i}`] = 'x'.repeat(n); } catch { /* full */ } });
    await w.play(); for (const k of ['ArrowUp', '+', 'v', 'v']) { await w.page.keyboard.press(k); await wait(700); } const q = await w.quiet(); await w.page.click('#moreBtn'); await w.page.click('#stopBtn'); assert.equal(await w.view(), 'result');
    await w.page.click('#marks button:nth-of-type(4)'); await w.page.waitForFunction(() => /Thanks/.test(document.getElementById('vibeSays').textContent)); return { ...w, quiet: () => q };
  },
  async 'the sound is stopped from outside'() { const w = await open(); await w.play(); await wait(4000); for (let i = 0; i < 2; i++) { await w.eval(() => { __mtl.ctx.suspend(); }); await wait(4000); }
    for (const k of ['t', 'Escape', ' ']) await w.page.keyboard.press(k); assert.equal(await w.eval(() => __mtl.taste.health().keys.SKIP), 1, 'space still skips after the panel was opened with a key and closed'); await wait(4000); return w; },
  async 'the page is held past the end of a record'() {
    const w = await open(); await w.play(); await wait(6000); const from = Date.now(); await w.eval(() => { const end = Date.now() + 85000; while (Date.now() < end); }); const to = Date.now(); await wait(15000); console.log('     (silence while it was held:', await w.quiet(), 'ms)'); return { ...w, quiet: () => w.quiet([[from, to]]) };
  },
  async 'a pause, and then "not this"'() {
    const w = await open(); await w.play();
    await w.eval(() => { for (const k of ['pause', 'stop', 'play']) __media[k](); }); await wait(500); assert.deepEqual(await w.eval(() => [document.querySelector('#pauseBtn span').textContent, __mtl.ctx.state]), ['Pause', 'running'], 'play and pause from another app change nothing'); await wait(5000); const from = Date.now(), bar = () => w.eval(() => __mtl.eng.beat().bar); await w.page.keyboard.press('p'); await wait(500); const b = await bar(); await wait(12000); assert.equal(await bar(), b, 'no bars pass'); await w.page.keyboard.press('p'); const to = Date.now();
    await wait(6000); await w.page.waitForFunction(() => __mtl.eng.next?.buffer); const t = Date.now(), lead = await w.eval(() => __mtl.eng.lead.id); await w.page.keyboard.press('ArrowDown'); await w.page.waitForFunction(id => __mtl.eng.lead.id !== id, lead, { timeout: 60000 });
    console.log(`     (the old record gone ${((Date.now() - t) / 1000).toFixed(1)} s after the key)`); return { ...w, quiet: () => w.quiet([[from, to]]) };
  },
  async 'one last record, to the end screen'() {
    const w = await open(); await w.play(); await wait(6000); const t = Date.now(); await w.page.mouse.move(300, 300); await w.page.click('#moreBtn'); await w.page.click('#lastBtn'); let q = 0, n = 0, says = '';
    while (await w.view() !== 'result') { if (await w.eval(() => __mtl.set?.state === 'closing' && !__mtl.eng.ended)) { q = await w.quiet(); n = await w.mixes() ?? n; if (/^Last record,\s+ends in/.test((await w.text('#next')).trim())) says = 'last'; } if (Date.now() - t > 240000) throw new Error('the set never ended'); await wait(100); }
    console.log(`     (ended after ${Math.round((Date.now() - t) / 1000)} s)`); assert.equal(n, 1, 'one more record, and no other'); assert.equal(says, 'last', 'the screen says that it is the last one'); return { ...w, quiet: () => q };
  },
};

const want = process.argv.slice(2), jobs = Object.entries(SETS).filter(([n]) => !want.length || want.some(a => n.includes(a))); let failed = 0;
try {
  await Promise.all([0, 1, 2].map(async () => {
    for (let j; (j = jobs.shift());) {
      const [name, f] = j; try { const w = await f(), q = await w.quiet(); assert.deepEqual(w.errors, []); assert.ok(q <= MOST, `${q} ms of silence`); console.log(`ok   ${name}: longest silence ${q} ms`); await w.page.context().close(); }
      catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
    }
  }));
} finally { await browser.close(); server.kill(); fs.rmSync(TMP, { recursive: true, force: true }); }
process.exitCode = failed ? 1 : 0;
