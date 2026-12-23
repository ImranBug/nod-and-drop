// The DJ brain: learning, save and load, resets, and the /api/brain routes (run against the free stub server).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createBrain, VERSION, decide, LABELS, RECENT } from '../public/dj-brain.js';

// Seeded random numbers, so every run is the same.
const seeded = (a = 1) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const names = n => Array.from({ length: n }, (_, i) => `f${i}`);
const F = 12, FEATURES = names(F);

// A trained brain on a known rule: like = x0 + 0.5*x1 > 0; move = x2 > 0, labelled only when it is liked (as with UP and NEXT).
function trained(seed = 7) {
  const r = seeded(seed), brain = createBrain(null, FEATURES, seeded(seed + 1));
  let k = 0;
  for (let press = 0; press < 120; press++) {
    const base = Array.from({ length: F }, () => gauss(r)), like = base[0] + 0.5 * base[1] > 0 ? 1 : 0;
    const ex = [1, 0.75, 0.5, 0.25].map(w => ({ x: base.map(v => v + 0.05 * gauss(r)), like, move: like ? (base[2] > 0 ? 1 : 0) : null, w, k: ++k }));
    for (const e of [...ex].reverse()) brain.observe(e.x);
    brain.learn(ex);
  }
  return { brain, r };
}

test('untrained: confidence 0 and exactly 0.5', () => {
  const b = createBrain(null, FEATURES, seeded());
  assert.deepEqual(b.info(), { examples: 0, presses: 0, conf: { like: 0, move: 0 }, reset: false });
  for (let i = 0; i < 5; i++) b.observe(FEATURES.map(() => Math.random()));
  assert.deepEqual(b.predict(FEATURES.map(() => 3)), { like: 0.5, move: 0.5 });
});

test('learns a synthetic rule well above chance', () => {
  const { brain, r } = trained();
  let like = 0, move = 0;
  for (let i = 0; i < 300; i++) {
    const x = Array.from({ length: F }, () => gauss(r)), p = brain.predict(x);
    like += (p.like > 0.5) === (x[0] + 0.5 * x[1] > 0);
    move += (p.move > 0.5) === (x[2] > 0);
  }
  const info = brain.info();
  console.log(`like accuracy ${like / 300}, move accuracy ${move / 300}, conf ${info.conf.like.toFixed(2)}/${info.conf.move.toFixed(2)}, examples ${info.examples}`);
  assert.ok(like / 300 >= 0.85, `like ${like / 300}`);
  assert.ok(move / 300 >= 0.8, `move ${move / 300}`);
  assert.ok(info.conf.like > 0.5 && info.conf.move > 0.5);
  assert.equal(info.presses, 120);
  assert.equal(info.examples, 480);
  // The drivers of a clear "like" should include the inputs the rule uses.
  const why = brain.explain([3, 3, 0, ...Array(F - 3).fill(0)], 2).map(d => d.name);
  assert.ok(why.includes('f0') || why.includes('f1'), why.join());
});

test('save, stringify, load: same predictions and info', () => {
  const { brain } = trained(3);
  const back = createBrain(JSON.parse(JSON.stringify(brain.toJSON())), FEATURES);
  assert.deepEqual(back.info(), brain.info());
  const r = seeded(99);
  for (let i = 0; i < 50; i++) {
    const x = Array.from({ length: F }, () => (r() < 0.1 ? NaN : gauss(r))), a = brain.predict(x), b = back.predict(x);
    assert.ok(Math.abs(a.like - b.like) < 1e-6 && Math.abs(a.move - b.move) < 1e-6);
  }
  assert.deepEqual(back.toJSON().buffer, brain.toJSON().buffer);
});

test('a changed feature list or version starts fresh', () => {
  const saved = trained(5).brain.toJSON();
  for (const [s, f] of [[saved, names(F + 1)], [{ ...saved, version: VERSION + 1 }, FEATURES], [{ ...saved, features: [...FEATURES].reverse() }, FEATURES]]) {
    const b = createBrain(s, f, seeded());
    assert.deepEqual(b.info(), { examples: 0, presses: 0, conf: { like: 0, move: 0 }, reset: true });
  }
  assert.equal(createBrain(saved, FEATURES).info().reset, false);
});

test('objects shaped like arrays are refused, not crashed on', () => {
  const saved = JSON.parse(JSON.stringify(trained(5).brain.toJSON())), F = FEATURES.length;
  for (const s of [{ ...saved, w1: { length: saved.w1.length } }, { ...saved, norm: { ...saved.norm, n: { length: F } } }])
    assert.equal(createBrain(s, FEATURES).info().reset, true);
  const b = createBrain({ ...saved, buffer: [{ x: { length: F }, y: [1, 0], w: 1, k: 1 }, ...saved.buffer] }, FEATURES);
  assert.equal(b.info().examples, saved.buffer.length);
});

test('labels per key, and when the brain may make its own move', () => {
  assert.deepEqual(LABELS, { UP: [1, 0, 1], NEXT: [1, 1, 1], DOWN: [0, null, 1], SKIP: [0, null, 1.5] });
  assert.deepEqual(RECENT, [1, 0.75, 0.5, 0.25]);
  const read = (like, move, bar = 100) => [97, 98, 99, 100].map(b => ({ bar: b - 100 + bar, like, move }));
  const g = { bar: 100, last: read(0.1, 0.5), conf: { like: 0.6, move: 0.6 }, auto: true, mixing: false, wanted: null, keyBar: -1e9, actBar: -1e9, mixEnd: 0,
    groove: true, nearEnd: true, loopSafe: true, extended: false };
  assert.equal(decide(g), 'short');
  assert.equal(decide({ ...g, last: read(0.5, 0.9) }), 'blend');
  assert.equal(decide({ ...g, last: read(0.9, 0.1) }), 'extend');
  assert.equal(decide({ ...g, last: read(0.9, 0.1), loopSafe: false }), null);       // looping would cut to a record too far in tempo
  assert.equal(decide({ ...g, last: read(0.9, 0.1), extended: true }), null);
  assert.equal(decide({ ...g, conf: { like: 0.4, move: 0.4 } }), null);              // not confident enough
  assert.equal(decide({ ...g, keyBar: 69 }), null); assert.equal(decide({ ...g, keyBar: 68 }), 'short');   // 32 bars after a key or desk command
  assert.equal(decide({ ...g, actBar: 69 }), null);
  assert.equal(decide({ ...g, mixEnd: 94 }), null); assert.equal(decide({ ...g, mixEnd: 93 }), 'short');   // face read only after the mix ended
  assert.equal(decide({ ...g, last: g.last.slice(1) }), null);
  assert.equal(decide({ ...g, last: [{ bar: 90, like: 0.1, move: 0.5 }, ...g.last.slice(1)] }), null);    // a gap: not 4 bars in a row
  for (const k of [{ auto: false }, { mixing: true }, { wanted: 'blend' }]) assert.equal(decide({ ...g, ...k }), null);
});

test('buffer is capped at 2000 and a repeated k relabels the bar', () => {
  const b = createBrain(null, ['a', 'b'], seeded());
  for (let i = 0; i < 2100; i++) b.learn([{ x: [i, 1], like: 1, move: 0, w: 1, k: i }]);
  assert.equal(b.info().examples, 2000);
  assert.equal(b.toJSON().buffer[0].k, 100);
  b.learn([{ x: [0, 0], like: 0, move: null, w: 1.5, k: 2099 }]);
  const buf = b.toJSON().buffer, same = buf.filter(e => e.k === 2099);
  assert.equal(buf.length, 2000);
  assert.deepEqual(same, [{ x: [0, 0], y: [0, null], w: 1.5, k: 2099 }]);
});

test('NaN inputs give finite outputs', () => {
  const b = createBrain(null, FEATURES, seeded());
  const nan = FEATURES.map(() => NaN), some = FEATURES.map((_, i) => (i % 2 ? NaN : i));
  b.observe(nan); b.observe(some); b.observe(some.map(v => v * 2));
  b.learn([{ x: nan, like: 1, move: 0, w: 1, k: 1 }, { x: some, like: 1, move: 0, w: 0.75, k: 2 }]);
  b.learn([{ x: some, like: 0, move: null, w: 1.5, k: 3 }]);
  for (const x of [nan, some]) {
    const p = b.predict(x);
    assert.ok(Number.isFinite(p.like) && Number.isFinite(p.move));
    for (const d of b.explain(x, 3)) assert.ok(Number.isFinite(d.like) && Number.isFinite(d.move));
  }
  const saved = b.toJSON();
  assert.ok(saved.buffer[0].x.every(v => v === null) && JSON.stringify(saved).indexOf('NaN') === -1);
  assert.equal(createBrain(JSON.parse(JSON.stringify(saved)), FEATURES).toJSON().buffer[0].x[0], null);   // null -> NaN on load -> null on save
});

// ---------- routes, on a stub server with its own port and data folder ----------
const ROOT = path.join(import.meta.dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-test-'));
const PORT = 20000 + Math.floor(Math.random() * 20000);   // never 0: the server would fall back to the live set's port
let child;
after(() => { child?.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('GET, PUT, validation, size cap, DELETE on /api/brain', async () => {
  child = spawn(process.execPath, ['--import', './test/stub-apis.mjs', 'server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, no) => { child.stdout.on('data', d => /localhost:\d+/.test(d) && ok()); child.on('exit', c => no(new Error(`server exited ${c}`))); });
  const url = `http://127.0.0.1:${PORT}/api/brain`;
  const call = async (method, body) => { const r = await fetch(url, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };

  assert.deepEqual(await call('GET'), { status: 200, json: { brain: null } });
  const saved = JSON.parse(JSON.stringify(trained(11).brain.toJSON()));
  assert.deepEqual(await call('PUT', saved), { status: 200, json: { ok: true } });
  assert.deepEqual((await call('GET')).json.brain, saved);
  assert.ok(fs.existsSync(path.join(DATA, 'brain', 'brain.json')));

  const bad = structuredClone(saved); bad.buffer[0].x[0] = 'hello';
  for (const b of [bad, { ...saved, features: ['Bad Name'] }, { ...saved, version: 1.5 }, { ...saved, buffer: Array(2001).fill({ x: [] }) }, null, [1, 2], { ...saved, w1: [true] }, { ...saved, norm: { n: '5' } }, { ...saved, w1: { length: 3 } }, { ...saved, buffer: [{ x: { length: 2 }, y: [1, 0], w: 1, k: 1 }] }])
    assert.equal((await call('PUT', b === null ? 'null' : b)).status, 400, JSON.stringify(b)?.slice(0, 80));
  assert.equal((await call('PUT', '{not json')).status, 400);
  const deep = `{"version":1,"features":[],"buffer":[],"d":${'['.repeat(1e6)}${']'.repeat(1e6)}}`;
  assert.equal((await call('PUT', deep)).status, 400);   // nested too deep to check: refused, not a crash
  assert.equal((await call('PUT', JSON.stringify({ ...saved, pad: 'x'.repeat(4e6) }))).status, 413);
  assert.deepEqual((await call('GET')).json.brain, saved);   // nothing bad got written

  assert.deepEqual(await call('DELETE'), { status: 200, json: { deleted: true } });
  assert.deepEqual(await call('GET'), { status: 200, json: { brain: null } });
  assert.deepEqual(await call('DELETE'), { status: 200, json: { deleted: true } });   // deleting twice is fine
});
