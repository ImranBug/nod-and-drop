// The setup for new listeners (public/dj-setup.js): the cookie, what the answers mean, the seeding, and no emoji. No audio, no browser.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { parseSetup, setupCookie, suggest, seed, keep, passed, span } from '../public/dj-setup.js';
import { createTaste, roleOf, warmStart, W } from '../public/dj-taste.js';
import { FAMILY } from '../public/dj-engine.js'; import { mayShare, licenceUrl } from '../site.mjs';

const at = f => new URL(`../${f}`, import.meta.url), S = JSON.parse(fs.readFileSync(at('public/samples/samples.json'))), of = k => S.find(t => t.key === k);
const C = fs.readdirSync(at('crate/')).filter(f => f.endsWith('.json')).map(f => ({ id: f.slice(0, -5), ...JSON.parse(fs.readFileSync(at(`crate/${encodeURIComponent(f)}`))) })).map(t => ({ ...t, own: !t.title, bpm: t.measured?.bpm ?? t.bpm }));
const cookie = a => setupCookie(a).split(';')[0], put = text => `mtl_setup=${encodeURIComponent(text)}`;

test('counting: every mark of listening time is told once, also when a sleeping page jumps over some', () => {
  assert.deepEqual([passed(0, .9), passed(.9, 1), passed(1, 1.1), passed(4.9, 31)], [[], [1], [], [5, 15, 30]]);
  assert.deepEqual([3, 10, 299, 300, 9999].map(span), ['under 10 s', '10 to 60 s', '1 to 5 min', '5 to 15 min', 'over 1 h']);
});

test('the setup cookie: a round trip, under 1 KB with every sample in it, and only known values come out', () => {
  const a = { style: 'psy', up: ['goa', 'fullon'], down: ['acid'], work: true };
  assert.deepEqual(parseSetup(`x=1; ${cookie(a)}; mtl_setup2=3`), a); assert.match(setupCookie(a), /; Max-Age=31536000; Path=\/; SameSite=Strict$/);
  assert.ok(cookie({ ...a, up: S.map(t => t.key), down: [] }).length < 1000);
  assert.deepEqual(parseSetup(cookie({})), { style: null, up: [], down: [], work: false }, 'skipped: seen, nothing answered');
  for (const bad of ['', 'x=1', 'mtl_setup=', 'mtl_setup=%', 'mtl_setup=%7B', put('null'), put('[]'), put('"v"'), put('7'), put('{"v":0,"style":"psy"}'), put('{"v":2,"style":"psy"}'), put(JSON.stringify({ v: 1, style: 'psy', up: ['x'.repeat(1200)] }))]) assert.equal(parseSetup(bad), null, bad.slice(0, 40));
  assert.deepEqual(parseSetup(put('{"v":1,"style":"<b>","up":["goa","goa","../x",7,null,"acid"],"down":{"a":1},"work":"1","smile":"__proto__","extra":9}')), { style: null, up: ['goa', 'acid'], down: [], work: false });
  assert.deepEqual(parseSetup(put('{"v":1,"up":["goa"],"down":["goa","dub"]}')).down, ['dub'], 'one thumb per sample');
});

test('the page: every id that the scripts ask for is in dj.html, once, and a full storage throws nothing', () => {
  const read = f => fs.readFileSync(at(`public/${f}`), 'utf8'), ids = [...read('dj.html').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length);
  for (const f of ['dj.js', 'dj-setup.js', 'dj-camera.js']) for (const [, id] of read(f).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.includes(id), `${f} asks for #${id}`);
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new Proxy({}, { set() { throw new Error('full'); } }) });
  try { assert.doesNotThrow(() => keep('djStyle', 'psy')); } finally { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete globalThis.localStorage; }
});

test('the samples: every file is there and small, real records wherever the style has one, and they match the crate', () => {
  assert.ok(S.length >= 8 && S.length <= 14);
  for (const t of S) {
    const c = C.find(x => x.id === t.id); assert.ok(c, `${t.id} is in the crate`); assert.deepEqual([t.genre, t.sub, t.bpm, t.lanes], [c.genre, c.sub, c.bpm, c.lanes], t.id);
    assert.ok(fs.statSync(at(`public/samples/${t.key}.m4a`)).size < 500e3); assert.ok(mayShare(c.credit), `${t.id} may be shared`); if (!c.credit) assert.ok(!C.some(x => x.credit && mayShare(x.credit) && x.genre === t.genre), `${t.genre} has a real record`);
  }
});

test('the public site: no record whose licence forbids altered versions, or that has no clear one', () => {
  const p = { page: 'https://x.org' }; for (const l of ['CC BY-NC-ND 4.0', 'CC BY-ND 4.0 on archive.org; CC BY 4.0', 'CC BY-NC-SA 3.0 on archive.org; CC BY-NC-ND 3.0 in the file (use the stricter)', 'All rights reserved', '', undefined]) assert.equal(mayShare({ ...p, licence: l }), false, l);
  assert.equal(mayShare({ licence: 'CC BY 4.0' }), false, 'no source page'); assert.equal(mayShare({ ...p, licence: 'CC BY-NC-SA 3.0 US' }), true); assert.equal(licenceUrl('CC BY-NC-SA 3.0 US'), 'https://creativecommons.org/licenses/by-nc-sa/3.0/us/');
  for (const { credit } of C) if (credit && mayShare(credit)) assert.match(licenceUrl(credit.licence), /^https:\/\/creativecommons\.org\/licenses\/by[a-z-]*\/[\d.]+\/([a-z]{2}\/)?$/);
});

test('the style follows the thumbs: 2 in 3 in one style, else a mix, but never a mix for fast music only', () => {
  const s = (...k) => suggest(k.map(of)); assert.equal(s(), null);
  assert.deepEqual([s('goa'), s('goa', 'fullon'), s('goa', 'uplifting'), s('deephouse', 'afro'), s('melodic'), s('techhouse', 'goa', 'fullon'), s('deephouse', 'fullon'), s('deephouse', 'melodic', 'peak'), s('afro', 'melodic', 'peak', 'fullon')], ['psy', 'psy', 'trance', 'house', 'melodic', 'psy', 'mix', 'melodic', 'mix']);
  assert.equal(s('peak', 'fullon'), 'techno');
});

test('a set right after the setup opens on a record like the ones liked, for every one, two or three likes, and never on a 👎', () => {
  const like = (a, b) => FAMILY[a.genre] === FAMILY[b.genre] || ['house', 'melodic', 'techno', 'psy', 'trance'].some(k => roleOf(a, k) && roleOf(b, k)); let n = 0;
  for (let i = 0; i < S.length; i++) for (let j = i; j < S.length; j++) for (let k = j; k < S.length; k++) {
    const up = [...new Set([S[i], S[j], S[k]])], style = suggest(up), a = { up: up.map(t => t.key), down: [] }, taste = createTaste(null); seed(taste, a, S);
    const t = warmStart(C, style, taste, {}, () => 0); n++; assert.ok(up.some(u => like(u, t)), `${a.up} in ${style} opened on ${t.id} (${t.genre})`);
    a.down = [S.find(x => x.id === t.id), ...S.filter(x => x.bpm < 126)].filter(x => x && !up.includes(x)).map(x => x.key); seed(taste, a, S); assert.ok(!a.down.some(k => of(k).id === warmStart(C, style, taste, {}, () => 0).id));
  }
  assert.equal(n, 364);
});

test('seeding: thumbs from the cookie count once, and never over what is there', () => {
  const taste = createTaste(null), a = { up: ['goa'], down: ['acid'] }; taste.rate(of('acid'), 1); seed(taste, a, S); seed(taste, a, S);
  assert.equal(taste.song(of('goa').id), 1); assert.equal(taste.song(of('acid').id), 1); assert.deepEqual(taste.values().find(v => v.value === 'goa').a, 1 + W.rate);
});

test('no emoji or emoji-like symbol anywhere in the page: the icons are ours (.ico in style.css)', () => {
  for (const f of ['dj.html', 'style.css', 'dj-lines.json', ...fs.readdirSync(at('public/')).filter(f => f.endsWith('.js'))]) {
    const code = fs.readFileSync(at(`public/${f}`), 'utf8').replace(/(^|\s)\/\/.*$/gm, '');   // comments may show what they like
    assert.deepEqual(code.match(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{23E9}-\u{23FA}\u{FE0F}]/gu) ?? [], [], f);
  }
});
