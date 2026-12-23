// Builds the public site into site/ (not in git): the page as it is here, plus only the records whose licence allows sharing altered versions (a DJ mix is
// one), as MP3, with a page of credits. No server, no keys, nothing private: only what is listed here is copied.
//   npm run site        (needs ffmpeg; the first time about 5 minutes, later only new records are encoded)
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { createHash } from 'node:crypto'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
import { crateList, CRATE_DIR } from './crate.mjs';
const ROOT = import.meta.dirname, OUT = path.join(ROOT, 'site'), run = promisify(execFile), read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')), URL_ = 'https://nodanddrop.imranbughio.com', OLD = 'dj.imranbughio.com';
export const mayShare = credit => !credit || (/^CC BY(?!.*ND)/.test(credit.licence ?? '') && /^https:/.test(credit.page ?? ''));   // no credit in the sidecar: generated for this project
export const licenceUrl = text => { const [, kind, v, land] = /^CC (BY(?:-NC)?(?:-SA)?) ([\d.]+)(?: ([A-Z]{2}))?$/.exec(text); return `https://creativecommons.org/licenses/${kind.toLowerCase()}/${v}/${land ? land.toLowerCase() + '/' : ''}`; };
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), swap = (s, a, b) => { if (s.split(a).length !== 2) throw new Error(`dj.html changed: ${a}`); return s.replace(a, () => b); };

async function build() {
  const crate = crateList().map(t => ({ ...t, side: fs.existsSync(path.join(CRATE_DIR, `${t.id}.json`)) ? read(`crate/${t.id}.json`) : null }));
  for (const t of crate) if (!t.side || (t.own && !t.side.credit)) t.no = true;                // a file nobody described stays at home
  const go = crate.filter(t => !t.no && mayShare(t.side.credit)), ids = new Set(go.map(t => t.id));
  fs.mkdirSync(path.join(OUT, 'crate'), { recursive: true }); for (const f of fs.readdirSync(OUT)) if (!['crate', '.vercel'].includes(f)) fs.rmSync(path.join(OUT, f), { recursive: true });
  fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true, filter: f => !/dj-mixes\.json$|dj\.html$|\.DS_Store$/.test(f) });
  for (const s of read('public/samples/samples.json')) if (!ids.has(s.id)) throw new Error(`the sample ${s.key} is cut from ${s.id}, which may not be shared`);

  const names = new Map(go.map(t => [t.id, `${createHash('sha1').update(`${t.id} ${t.size} 160`).digest('hex').slice(0, 16)}.mp3`])), todo = go.filter(t => !fs.existsSync(path.join(OUT, 'crate', names.get(t.id))));
  for (const f of fs.readdirSync(path.join(OUT, 'crate'))) if (![...names.values()].includes(f)) fs.rmSync(path.join(OUT, 'crate', f));
  await Promise.all(Array.from({ length: Math.max(2, os.cpus().length - 2) }, async () => {
    for (let t; (t = todo.pop());) {
      const c = t.side.credit, to = path.join(OUT, 'crate', names.get(t.id));
      await run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(CRATE_DIR, decodeURIComponent(t.url.slice(7))), '-map', '0:a:0', '-map_metadata', '-1', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '160k', '-metadata', `title=${c?.title ?? t.title}`, '-metadata', `artist=${c?.artist ?? 'AI-made'}`, ...(c ? ['-metadata', `copyright=${c.licence} ${c.page}`] : []), '-f', 'mp3', `${to}.part`]); fs.renameSync(`${to}.part`, to);
    }
  }));
  fs.writeFileSync(path.join(OUT, 'crate.json'), JSON.stringify(go.map(({ side, ...t }) => ({ ...t, url: `/crate/${names.get(t.id)}` }))));   // size and date stay the original's: dress() in dj-mixes.js knows a record by them
  const only = o => Object.fromEntries(Object.entries(o).filter(([k]) => ids.has(k))), m = read('public/dj-mixes.json'), pairs = o => Object.fromEntries(Object.entries(only(o)).map(([k, v]) => [k, only(v)]));
  fs.writeFileSync(path.join(OUT, 'dj-mixes.json'), JSON.stringify({ ...m, mixes: pairs(m.mixes), drops: pairs(m.drops) })); const facts = read('public/dj-records.json'); fs.writeFileSync(path.join(OUT, 'dj-records.json'), JSON.stringify({ ...facts, records: only(facts.records) }));

  const mp = path.join(ROOT, 'node_modules/@mediapipe/tasks-vision'); for (const f of ['LICENSE', 'vision_bundle.mjs', 'wasm/vision_wasm_module_internal.js', 'wasm/vision_wasm_module_internal.wasm']) { fs.mkdirSync(path.dirname(path.join(OUT, 'mediapipe', f)), { recursive: true }); fs.copyFileSync(path.join(mp, f), path.join(OUT, 'mediapipe', f)); }

  const about = 'Nod & Drop is a DJ in your browser. Real dance records, mixed live, and it takes requests: harder, calmer, more like this. Free.';
  let h = fs.readFileSync(path.join(ROOT, 'public/dj.html'), 'utf8');
  h = swap(h, '<title>Nod &amp; Drop</title>', `<title>Nod &amp; Drop: the DJ that takes requests</title><meta name="description" content="${esc(about)}"><script type="module" src="/moved.js"></script><meta name="mtl-public"><link rel="canonical" href="${URL_}/">
<meta property="og:title" content="Nod &amp; Drop"><meta property="og:site_name" content="Nod &amp; Drop"><meta property="og:description" content="${esc(about)}"><meta property="og:type" content="website"><meta property="og:url" content="${URL_}/"><meta property="og:image" content="${URL_}/share.jpg"><meta name="twitter:card" content="summary_large_image">
<script defer src="/_vercel/insights/script.js"></script>`);
  h = swap(h, 'You can make your own.</p>', 'You can make your own.</p>\n          <p class="soft"><a href="/credits.html">Music and credits</a>. Visits and plays are counted without cookies or names.</p>');
  fs.writeFileSync(path.join(OUT, 'index.html'), h);

  const real = go.filter(t => t.side.credit).map(t => t.side.credit).sort((a, b) => a.artist.localeCompare(b.artist));
  fs.writeFileSync(path.join(OUT, 'credits.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Music and credits: Nod &amp; Drop</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/credits.css"></head><body><main>
<p><a href="/">Back to the DJ</a></p><h1>Music and credits</h1>
<p>These ${real.length} records are shared by their artists under Creative Commons licences. Thank you. They were converted to MP3 here, and the DJ mixes them live in your browser. The artists have not endorsed this site. This is a free, non-commercial project.</p>
<ul>${real.map(c => `<li><b>${esc(c.artist)}</b>, <a href="${esc(c.page)}" rel="noopener">${esc(c.title)}</a>${c.release ? ` <span>from ${esc(c.release)}${c.year ? `, ${esc(c.year)}` : ''}</span>` : ''} <a href="${licenceUrl(c.licence)}" rel="license noopener">${esc(c.licence)}</a></li>`).join('\n')}</ul>
<p>The other ${go.length - real.length} records were generated with AI for this project, and the page says so while they play.</p>
<p>Your music, and you want it changed or taken off? Reach me through <a href="https://imranbughio.com">imranbughio.com</a>.</p>
<p>Camera features use MediaPipe by Google, under the <a href="/mediapipe/LICENSE">Apache 2.0 licence</a>.</p></main></body></html>`);
  fs.writeFileSync(path.join(OUT, 'credits.css'), '@font-face{font-family:"Familjen Grotesk";src:url(/fonts/FamiljenGrotesk-400-700.woff2);font-weight:400 700}:root{color-scheme:dark}body{margin:0;background:#08080c;color:#efeff5;font:17px/1.6 "Familjen Grotesk",system-ui,sans-serif}main{max-width:46rem;margin:auto;padding:2rem 1.2rem 4rem}a{color:#5fd0b0}ul{padding:0;list-style:none}li{padding:.7rem 0;border-top:1px solid #ffffff1f}li span{color:#b4b4c4}\n');
  // The site used to be at OLD, and a browser keeps DJs, songs and taste per address. On the first visit here, a hidden page there hands them over; nothing leaves the browser.
  // ponytail: to be removed, with the redirect's exception for /move, once nobody has data at the old address any more.
  fs.writeFileSync(path.join(OUT, 'move.html'), '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><script src="/move.js"></script>');
  fs.writeFileSync(path.join(OUT, 'move.js'), `const all = (db, name) => new Promise(ok => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok([]); });
const open = indexedDB.open('mtl'); open.onupgradeneeded = () => open.transaction.abort();   // nothing was ever saved
const send = (songs, sets) => parent.postMessage({ mtl: 1, local: { ...localStorage }, cookie: document.cookie, songs, sets }, '${URL_}');
open.onerror = e => { e.preventDefault(); send([], []); };
open.onsuccess = async () => { const db = open.result, has = n => db.objectStoreNames.contains(n); send(has('songs') ? await all(db, 'songs') : [], has('sets') ? await all(db, 'sets') : []); };
`);
  fs.writeFileSync(path.join(OUT, 'moved.js'), `import { store } from '/dj-mine.js';
if (location.origin === '${URL_}' && !localStorage.mtlMoved) {
  const f = document.createElement('iframe'); f.hidden = true; f.src = 'https://${OLD}/move.html';
  addEventListener('message', async e => {
    if (e.origin !== 'https://${OLD}' || e.data?.mtl !== 1 || document.body.dataset.view !== 'home') return;   // a set is on: the next visit asks again
    const { local, songs, sets, cookie } = e.data; f.remove();
    try {
      for (const x of songs) await store('readwrite', s => s.put(x)); for (const x of sets) await store('readwrite', s => s.put(x), 'sets');
      let n = songs.length + sets.length; for (const [k, v] of Object.entries(local)) if (localStorage[k] == null) { localStorage[k] = v; n++; }
      const setup = /(?:^|; )(mtl_setup=[^;]*)/.exec(cookie)?.[1]; if (setup && !document.cookie.includes('mtl_setup=')) { document.cookie = setup + '; Max-Age=31536000; Path=/; SameSite=Strict'; n++; }
      localStorage.mtlMoved = '1'; if (n && document.body.dataset.view === 'home') location.reload();
    } catch (x) { console.warn('Your DJs could not be brought over yet:', x?.message); }
  });
  document.body.append(f);
}
`);
  const keep = 'public, max-age=31536000, immutable', CSP = (frames, by) => `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src ${frames}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors ${by}`;
  const head = (source, o) => ({ source, headers: Object.entries(o).map(([key, value]) => ({ key, value })) });
  fs.writeFileSync(path.join(OUT, 'vercel.json'), JSON.stringify({
    redirects: [{ source: '/:path((?!move\\.).*)', has: [{ type: 'host', value: OLD }], destination: `${URL_}/:path`, permanent: false }],
    headers: [head('/(.*)', { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()', 'Cross-Origin-Embedder-Policy': 'require-corp' }),
      head('/((?!move\\.html).*)', { 'Content-Security-Policy': CSP(`https://${OLD}`, "'none'"), 'Cross-Origin-Opener-Policy': 'same-origin' }), head('/move.html', { 'Content-Security-Policy': CSP("'none'", URL_), 'Cross-Origin-Resource-Policy': 'same-site' }),
      head('/crate/(.*)', { 'Cache-Control': keep }), head('/fonts/(.*)', { 'Cache-Control': keep })] }, null, 1));
  const size = d => fs.readdirSync(d, { withFileTypes: true }).reduce((s, f) => s + (f.isDirectory() ? size(path.join(d, f.name)) : fs.statSync(path.join(d, f.name)).size), 0);
  console.log(`site/: ${go.length} records (${real.length} real), ${Math.round(size(OUT) / 1e6)} MB. Left out: ${crate.length - go.length}.`);
}
if (process.argv[1] === import.meta.filename) await build();
